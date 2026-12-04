import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { formatQatarDate } from '@/lib/utils';
import { requireAdmin } from '@/lib/server-auth';
import { callGeminiGenerateContent } from '@/lib/gemini-service';
import {
  computeEffectiveItemCogs,
  extractOrderSettlementAndCommission,
  getChannelKey,
  resolveQatarPeriodRange,
} from '@/lib/finance-helpers';

export const dynamic = 'force-dynamic';

async function buildAdvisorContext(preset: string) {
  const { fromDate, toDate, rangeLabel } = resolveQatarPeriodRange(preset);
  const sixMonthsFromNow = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);

  const [orders, expenses, expiringBatches, lowStockProducts, healthyStockCount] = await Promise.all([
    prisma.order.findMany({
      where: {
        paymentStatus: { in: ['PAID', 'PARTIALLY_REFUNDED'] },
        orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'] },
        ...(fromDate && toDate
          ? { createdAt: { gte: fromDate, lte: toDate } }
          : fromDate
          ? { createdAt: { gte: fromDate } }
          : {}),
      },
      include: {
        items: { include: { product: true } },
        invoice: { select: { refundedAmountQar: true } },
        returns: { include: { items: true } },
      },
    }),
    prisma.expense.findMany({
      where:
        fromDate && toDate
          ? { expenseDate: { gte: fromDate, lte: toDate } }
          : fromDate
          ? { expenseDate: { gte: fromDate } }
          : {},
    }),
    prisma.productBatch.findMany({
      where: { status: 'ACTIVE', quantity: { gt: 0 }, expiryDate: { lte: sixMonthsFromNow } },
      include: { product: { select: { titleEn: true, sku: true, brandName: true } } },
      take: 12,
      orderBy: { expiryDate: 'asc' },
    }),
    prisma.product.findMany({
      where: { isActive: true, stockQuantity: { lte: 5 } },
      select: {
        id: true,
        titleEn: true,
        sku: true,
        brandName: true,
        stockQuantity: true,
        minStockAlert: true,
      },
      take: 12,
      orderBy: { stockQuantity: 'asc' },
    }),
    prisma.product.count({ where: { isActive: true, stockQuantity: { gt: 5 } } }),
  ]);

  const batchIds = new Set<string>();
  for (const o of orders) {
    for (const it of o.items) {
      if (it.allocatedBatchId) batchIds.add(it.allocatedBatchId);
      if (it.batchId) batchIds.add(it.batchId);
    }
  }
  const batchMap = new Map<string, { isFoc: boolean; costPriceQar: unknown }>();
  if (batchIds.size > 0) {
    const batches = await prisma.productBatch.findMany({
      where: { id: { in: Array.from(batchIds) } },
      select: { id: true, isFoc: true, costPriceQar: true },
    });
    for (const b of batches) batchMap.set(b.id, { isFoc: b.isFoc, costPriceQar: b.costPriceQar });
  }

  let revenue = 0;
  let cogs = 0;
  let commissions = 0;
  let discounts = 0;
  let posRevenue = 0;
  let onlineRevenue = 0;
  const catMap = new Map<string, { category: string; units: number; revenue: number; cost: number }>();
  const prodMap = new Map<string, { name: string; qty: number; revenue: number; cost: number }>();

  for (const o of orders) {
    const rev = Math.max(
      0,
      Math.round((Number(o.totalQar || 0) - Number(o.invoice?.[0]?.refundedAmountQar || 0)) * 100) / 100
    );
    const chKey = getChannelKey(o.orderSource, o.paymentMethod);
    const { commQar: rawCommQar } = extractOrderSettlementAndCommission({
      channelKey: chKey,
      paymentStatus: o.paymentStatus,
      notes: o.notes,
      netSoldQar: Number(o.totalQar || 0),
    });
    const commReversed = (o.returns || []).reduce((s, r) => s + Number(r.commissionReversedQar || 0), 0);
    const commQar = Math.max(0, Math.round((rawCommQar - commReversed) * 100) / 100);

    revenue += rev;
    commissions += commQar;
    discounts += Number(o.discountQar || 0);
    if (chKey === 'IN_STORE_POS') posRevenue += rev;
    else onlineRevenue += rev;

    const restockedQtyByItem = new Map<string, number>();
    const restockedQtyByProduct = new Map<string, number>();
    for (const ret of o.returns || []) {
      for (const ri of ret.items || []) {
        if (ri.restocked === false) continue;
        if (ri.orderItemId) {
          restockedQtyByItem.set(ri.orderItemId, (restockedQtyByItem.get(ri.orderItemId) || 0) + ri.quantity);
        } else {
          restockedQtyByProduct.set(ri.productId, (restockedQtyByProduct.get(ri.productId) || 0) + ri.quantity);
        }
      }
    }

    for (const it of o.items) {
      let retQty = restockedQtyByItem.get(it.id) || 0;
      if (retQty === 0) {
        const prodRem = restockedQtyByProduct.get(it.productId) || 0;
        if (prodRem > 0) {
          retQty = Math.min(it.quantity, prodRem);
          restockedQtyByProduct.set(it.productId, prodRem - retQty);
        }
      }
      const netQty = Math.max(0, it.quantity - retQty);
      const ratio = it.quantity > 0 ? netQty / it.quantity : 0;
      const netLineRev = Math.round(Number(it.totalPriceQar || 0) * ratio * 100) / 100;

      const lc = computeEffectiveItemCogs({
        quantity: netQty,
        isFoc: it.isFoc,
        costPriceQar: it.costPriceQar,
        allocatedBatch: it.allocatedBatchId ? batchMap.get(it.allocatedBatchId) || null : null,
        batch: it.batchId ? batchMap.get(it.batchId) || null : null,
        product: it.product,
      });
      cogs += lc;

      const catKey = it.product?.productType || 'OTHER';
      const cEntry = catMap.get(catKey) || { category: catKey, units: 0, revenue: 0, cost: 0 };
      cEntry.units += netQty;
      cEntry.revenue += netLineRev;
      cEntry.cost += lc;
      catMap.set(catKey, cEntry);

      if (it.product) {
        const pEntry = prodMap.get(it.product.id) || {
          name: it.product.titleEn,
          qty: 0,
          revenue: 0,
          cost: 0,
        };
        pEntry.qty += netQty;
        pEntry.revenue += netLineRev;
        pEntry.cost += lc;
        prodMap.set(it.product.id, pEntry);
      }
    }
  }

  const totalOpex = expenses.reduce((s, e) => s + Number(e.amountQar || 0), 0);
  const grossProfit = revenue - cogs - commissions;
  const grossMargin = revenue > 0 ? Math.round((grossProfit / revenue) * 1000) / 10 : 0;
  const netProfit = grossProfit - totalOpex;
  const netMargin = revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : 0;
  const avgBasket = orders.length > 0 ? Math.round((revenue / orders.length) * 100) / 100 : 0;

  return {
    rangeLabel,
    summary: {
      ordersCount: orders.length,
      revenue: Math.round(revenue * 100) / 100,
      cogs: Math.round(cogs * 100) / 100,
      commissions: Math.round(commissions * 100) / 100,
      grossProfit: Math.round(grossProfit * 100) / 100,
      grossMargin,
      totalOpex: Math.round(totalOpex * 100) / 100,
      netProfit: Math.round(netProfit * 100) / 100,
      netMargin,
      avgBasket,
      discounts: Math.round(discounts * 100) / 100,
      posRevenue: Math.round(posRevenue * 100) / 100,
      onlineRevenue: Math.round(onlineRevenue * 100) / 100,
    },
    categoryBreakdown: Array.from(catMap.values())
      .map((c) => {
        const p = c.revenue - c.cost;
        return {
          category: c.category.replace(/_/g, ' '),
          units: c.units,
          revenue: Math.round(c.revenue * 100) / 100,
          profit: Math.round(p * 100) / 100,
          marginPercent: c.revenue > 0 ? Math.round((p / c.revenue) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue),
    topProducts: Array.from(prodMap.values())
      .map((p) => ({
        name: p.name,
        qty: p.qty,
        revenue: Math.round(p.revenue * 100) / 100,
        profit: Math.round((p.revenue - p.cost) * 100) / 100,
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8),
    insights: {
      expiringBatches: expiringBatches.map((b) => ({
        id: b.id,
        batchNumber: b.batchNumber,
        productName: b.product?.titleEn || 'Contact Lens',
        brand: b.product?.brandName || 'EyeNova',
        power: b.power ? Number(b.power).toFixed(2) : 'Plano',
        quantity: b.quantity,
        expiryDate: b.expiryDate ? formatQatarDate(b.expiryDate) : 'Unknown',
        daysUntilExpiry: b.expiryDate
          ? Math.ceil((b.expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
          : 0,
      })),
      lowStockSuggestions: lowStockProducts.map((p) => ({
        id: p.id,
        title: p.titleEn,
        sku: p.sku,
        brand: p.brandName || 'EyeNova',
        stockQuantity: p.stockQuantity,
        suggestedReorder: Math.max(20, (p.minStockAlert || 5) * 4),
      })),
      healthyStockCount,
    },
  };
}

function buildFallbackBriefing(ctx: Awaited<ReturnType<typeof buildAdvisorContext>>): string {
  const s = ctx.summary;
  return [
    `**1. Executive Commercial Diagnosis (${ctx.rangeLabel})**`,
    `- **Paid Revenue:** ${s.revenue.toFixed(2)} QAR across ${s.ordersCount} completed orders (AOV: ${s.avgBasket.toFixed(2)} QAR).`,
    `- **Profitability:** Trading Gross Profit is ${s.grossProfit.toFixed(2)} QAR (${s.grossMargin}% margin) after ${s.cogs.toFixed(2)} QAR COGS and ${s.commissions.toFixed(2)} QAR platform fees. After ${s.totalOpex.toFixed(2)} QAR OPEX, Net Profit is ${s.netProfit.toFixed(2)} QAR (${s.netMargin}%).`,
    '',
    `**2. Channel & Category Velocity**`,
    `- **In-Store POS:** ${s.posRevenue.toFixed(2)} QAR | **Online & Apps:** ${s.onlineRevenue.toFixed(2)} QAR.`,
    ...(ctx.categoryBreakdown.slice(0, 3).map((c) => `- **${c.category}:** ${c.units} pcs | ${c.revenue.toFixed(2)} QAR (${c.marginPercent}% margin).`)),
    '',
    `**3. Revenue Growth & Basket Size Actions**`,
    `- Bundle multi-purpose lens solutions (+35 QAR) with every contact lens order to push AOV from ${s.avgBasket.toFixed(2)} QAR above 220 QAR.`,
    `- Promote 3-month / 6-month multi-box lens packs cleanly at checkout.`,
    '',
    `**4. Inventory Priorities**`,
    `- Restock **${ctx.insights.lowStockSuggestions.length} low-stock SKU(s)** and rotate **${ctx.insights.expiringBatches.length} FEFO expiring batch(es)** via front-of-shelf merchandising.`,
  ].join('\n');
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const preset = searchParams.get('preset') || 'LAST_14_DAYS';
    const ctx = await buildAdvisorContext(preset);

    let aiBriefing = '';
    let aiSource: 'GEMINI' | 'DETERMINISTIC' = 'DETERMINISTIC';

    const promptText = [
      `Audit Period: ${ctx.rangeLabel}`,
      `Paid Revenue: ${ctx.summary.revenue.toFixed(2)} QAR across ${ctx.summary.ordersCount} orders (AOV: ${ctx.summary.avgBasket.toFixed(2)} QAR)`,
      `Wholesale COGS: ${ctx.summary.cogs.toFixed(2)} QAR | Commissions: ${ctx.summary.commissions.toFixed(2)} QAR`,
      `Trading Profit: ${ctx.summary.grossProfit.toFixed(2)} QAR (${ctx.summary.grossMargin}%)`,
      `OPEX: ${ctx.summary.totalOpex.toFixed(2)} QAR | Net Profit: ${ctx.summary.netProfit.toFixed(2)} QAR (${ctx.summary.netMargin}%)`,
      `POS Split: ${ctx.summary.posRevenue.toFixed(2)} QAR | Online: ${ctx.summary.onlineRevenue.toFixed(2)} QAR`,
      `Top Categories: ${ctx.categoryBreakdown.slice(0, 5).map((c) => `${c.category} (${c.units}u, ${c.revenue} QAR, ${c.marginPercent}%)`).join('; ')}`,
      `Top Products: ${ctx.topProducts.slice(0, 5).map((p) => `${p.name} (${p.qty}u, ${p.profit} QAR profit)`).join('; ')}`,
      `Low Stock Count: ${ctx.insights.lowStockSuggestions.length} | Expiring Batches (<180d): ${ctx.insights.expiringBatches.length}`,
    ].join('\n');

    try {
      const res = await callGeminiGenerateContent({
        parts: [{ text: promptText }],
        systemInstruction:
          'You are the Senior Retail Commercial Advisor for EyeNova Optical Trading in Qatar (ready-made contact lenses, frames, sunglasses, solutions). Analyze exact figures into 4 concise markdown sections: Executive Diagnosis, Product Velocity, AOV Boosters, Strategic Priorities.',
        maxOutputTokens: 900,
      });
      aiBriefing = res.text;
      aiSource = 'GEMINI';
    } catch {
      aiBriefing = buildFallbackBriefing(ctx);
      aiSource = 'DETERMINISTIC';
    }

    return NextResponse.json({
      ...ctx,
      aiBriefing,
      aiSource,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch advisor data';
    console.error('Advisor API error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const question = String(body.question || '').trim();
    const preset = String(body.preset || 'LAST_14_DAYS');
    if (!question) {
      return NextResponse.json({ error: 'Question is required' }, { status: 400 });
    }

    const ctx = await buildAdvisorContext(preset);
    const s = ctx.summary;

    const liveContext = [
      `Period: ${ctx.rangeLabel}`,
      `Revenue: ${s.revenue.toFixed(2)} QAR (${s.ordersCount} orders, AOV ${s.avgBasket.toFixed(2)} QAR)`,
      `Gross Profit: ${s.grossProfit.toFixed(2)} QAR (${s.grossMargin}%), OPEX: ${s.totalOpex.toFixed(2)} QAR, Net Profit: ${s.netProfit.toFixed(2)} QAR (${s.netMargin}%)`,
      `POS: ${s.posRevenue.toFixed(2)} QAR | Online: ${s.onlineRevenue.toFixed(2)} QAR`,
      `Categories: ${ctx.categoryBreakdown.map((c) => `${c.category}: ${c.units}u ${c.revenue.toFixed(0)} QAR`).join(', ')}`,
      `Top Products: ${ctx.topProducts.map((p) => `${p.name} (${p.qty}u, ${p.profit.toFixed(0)} QAR profit)`).join(', ')}`,
      `Question: ${question}`,
    ].join('\n');

    try {
      const res = await callGeminiGenerateContent({
        parts: [{ text: liveContext }],
        systemInstruction:
          'You are EyeNova Optical Trading Qatar Copilot. Answer directly using provided QAR numbers, margins, optical strategies (contact lenses, frames, solutions). Concise bullet points.',
        maxOutputTokens: 700,
      });
      return NextResponse.json({ answer: res.text, source: 'GEMINI' });
    } catch {
      const q = question.toLowerCase();
      let answer = '';
      if (q.includes('aov') || q.includes('basket') || q.includes('boost')) {
        answer = `Current AOV is **${s.avgBasket.toFixed(2)} QAR** across **${s.ordersCount} orders**.\n\n1. Bundle a 360ml lens solution (+35 QAR) with every 2-box contact lens purchase.\n2. Offer multi-pack quarterly discounts (4+ boxes) to raise ticket size towards 230 QAR.\n3. Add impulse eye-drops / cases at the checkout counter.`;
      } else if (q.includes('margin') || q.includes('profit') || q.includes('cost')) {
        answer = `Paid Revenue: **${s.revenue.toFixed(2)} QAR** | COGS: **${s.cogs.toFixed(2)} QAR** | Trading Margin: **${s.grossMargin}%**.\nOPEX: **${s.totalOpex.toFixed(2)} QAR** -> Net Profit: **${s.netProfit.toFixed(2)} QAR (${s.netMargin}%)**.`;
      } else if (q.includes('power') || q.includes('reorder') || q.includes('stock')) {
        const lowList = ctx.insights.lowStockSuggestions
          .slice(0, 5)
          .map((x) => `- **${x.title}**: ${x.stockQuantity} pcs left -> reorder +${x.suggestedReorder}`)
          .join('\n');
        answer = `**Immediate Low Stock Priorities (${ctx.insights.lowStockSuggestions.length} SKUs):**\n${lowList || 'All catalog SKUs are above alert levels.'}\n\nKeep buffer safety stock on core Qatar contact lens powers (-1.50 to -4.00) and rotate expiring batches using FEFO.`;
      } else {
        answer = `For **${ctx.rangeLabel}**, EyeNova generated **${s.revenue.toFixed(2)} QAR** (${s.ordersCount} orders, **${s.netProfit.toFixed(2)} QAR** net profit). Focus on replenishing ${ctx.insights.lowStockSuggestions.length} low-stock SKUs, promoting ${ctx.insights.expiringBatches.length} near-expiry FEFO batches, and using 1-click WhatsApp reorder reminders for lens buyers.`;
      }
      return NextResponse.json({ answer, source: 'DETERMINISTIC' });
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Advisor Q&A failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
