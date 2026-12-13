import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { formatQatarDateTime } from '@/lib/utils';
import { requireSession } from '@/lib/server-auth';
import {
  computeEffectiveItemCogs,
  extractOrderSettlementAndCommission,
  getChannelInfo,
  getChannelKey,
  getQatarDateParts,
  qatarDayToUtc,
  resolveQatarPeriodRange,
} from '@/lib/finance-helpers';

export const dynamic = 'force-dynamic';

function formatCategoryLabel(cat: string): string {
  switch (cat) {
    case 'SPECTACLES':
      return 'Spectacles';
    case 'MEDICAL_CONTACT_LENSES':
      return 'Medical Lenses';
    case 'COLORED_CONTACT_LENSES':
      return 'Colored Lenses';
    case 'SUNGLASSES':
      return 'Sunglasses';
    case 'LENS_SOLUTION_CARE':
      return 'Solutions & Care';
    case 'LASHES_BEAUTY':
      return 'Lashes & Beauty';
    case 'ACCESSORY':
      return 'Accessories';
    default:
      return cat.replace(/_/g, ' ');
  }
}

function groupPeriodInfo(
  date: Date,
  grouping: string
): { key: string; label: string; sortKey: string } {
  const parts = getQatarDateParts(date);
  const pad = (n: number) => String(n).padStart(2, '0');
  const g = grouping.toUpperCase();

  if (g === 'WEEKLY') {
    const diffToSat = (7 + (parts.weekday - 6)) % 7;
    const wk = new Date(Date.UTC(parts.year, parts.month, parts.day - diffToSat));
    const key = `${wk.getUTCFullYear()}-${pad(wk.getUTCMonth() + 1)}-${pad(wk.getUTCDate())}`;
    const label = `Week of ${wk.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })}`;
    return { key, label, sortKey: key };
  }

  if (g === 'MONTHLY') {
    const key = `${parts.year}-${pad(parts.month + 1)}`;
    const d = new Date(Date.UTC(parts.year, parts.month, 1));
    const label = d.toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return { key, label, sortKey: key };
  }

  if (g === 'YEARLY' || g === 'ANNUAL') {
    const key = `${parts.year}`;
    return { key, label: key, sortKey: key };
  }

  const key = `${parts.year}-${pad(parts.month + 1)}-${pad(parts.day)}`;
  const d = new Date(Date.UTC(parts.year, parts.month, parts.day));
  const label = d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  });
  return { key, label, sortKey: key };
}

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const presetParam = searchParams.get('preset') || 'LAST_14_DAYS';
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    const groupingParam = (searchParams.get('grouping') || 'Daily').trim();

    const { fromDate, toDate, rangeLabel, preset } = resolveQatarPeriodRange(
      presetParam,
      fromParam,
      toParam
    );

    const qParts = getQatarDateParts();
    const todayStartUtc = qatarDayToUtc(qParts.year, qParts.month, qParts.day, false);

    // Fetch period paid/partially-refunded orders + today orders + dashboard operational queries in parallel
    const periodWhere = {
      paymentStatus: { in: ['PAID', 'PARTIALLY_REFUNDED'] },
      orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'] },
      ...(fromDate && toDate
        ? { createdAt: { gte: fromDate, lte: toDate } }
        : fromDate
        ? { createdAt: { gte: fromDate } }
        : {}),
    };

    const [
      periodOrders,
      todayOrders,
      unpaidCount,
      allActiveProducts,
      periodExpensesRaw,
      treasuryRow,
      companyRow,
      stuckOrdersRaw,
      recentInvoicesRaw,
      poStatsRows,
      expiringSoonCount,
      lensReorderRows,
      rtvLossRows,
    ] = await Promise.all([
      prisma.order.findMany({
        where: periodWhere,
        include: {
          items: { include: { product: true } },
          invoice: { select: { invoiceNumber: true, refundedAmountQar: true } },
          returns: { include: { items: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.order.findMany({
        where: {
          createdAt: { gte: todayStartUtc },
          paymentStatus: { in: ['PAID', 'PARTIALLY_REFUNDED'] },
          orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'] },
        },
        include: {
          items: { include: { product: true } },
          invoice: { select: { invoiceNumber: true, refundedAmountQar: true } },
          returns: { include: { items: true } },
        },
      }),
      prisma.invoice.count({
        where: { status: { in: ['DRAFT', 'ISSUED', 'PENDING_SETTLEMENT'] } },
      }),
      prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          titleEn: true,
          sku: true,
          brandName: true,
          stockQuantity: true,
          minStockAlert: true,
          costPriceQar: true,
        },
      }),
      prisma.expense.findMany({
        where:
          fromDate && toDate
            ? { expenseDate: { gte: fromDate, lte: toDate } }
            : fromDate
            ? { expenseDate: { gte: fromDate } }
            : {},
        orderBy: { expenseDate: 'desc' },
        take: 500,
      }),
      prisma.companyTreasury.findUnique({ where: { id: 'COMPANY_MAIN' } }),
      prisma.companyProfile.findFirst(),
      prisma.order.findMany({
        where: {
          orderStatus: { notIn: ['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'VOIDED', 'DRAFT'] },
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
        select: {
          id: true,
          orderNumber: true,
          customerName: true,
          customerPhone: true,
          orderStatus: true,
          orderSource: true,
          totalQar: true,
          createdAt: true,
          updatedAt: true,
          hasInventoryDeficit: true,
        },
      }),
      prisma.invoice.findMany({
        where: {
          status: { notIn: ['DRAFT', 'CANCELLED', 'VOIDED'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          invoiceNumber: true,
          customerName: true,
          status: true,
          totalQar: true,
          createdAt: true,
        },
      }),
      prisma.$queryRawUnsafe<{ pendingPoCount: number; unpaidPoAmountQar: number }[]>(`
        SELECT
          COUNT(*) FILTER (WHERE "receivingStatus"::text IN ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED'))::int AS "pendingPoCount",
          COALESCE(SUM(CASE WHEN "receivingStatus"::text <> 'CANCELLED' THEN GREATEST(0, COALESCE("totalAmountQar", 0) - COALESCE("paidAmountQar", 0)) ELSE 0 END), 0)::float8 AS "unpaidPoAmountQar"
        FROM "PurchaseOrder"
      `),
      prisma.productBatch.count({
        where: {
          status: 'ACTIVE',
          quantity: { gt: 0 },
          expiryDate: { lte: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) },
        },
      }),
      prisma.$queryRawUnsafe<{ cnt: bigint }[]>(`
        SELECT COUNT(DISTINCT c."id")::bigint AS "cnt"
        FROM "OrderItem" oi
        JOIN "Order" o ON o."id" = oi."orderId"
        LEFT JOIN "Product" p ON p."id" = oi."productId"
        JOIN "Customer" c ON (
          c."id" = o."userId"
          OR (
            length(regexp_replace(COALESCE(o."customerPhone", ''), '[^0-9]', '', 'g')) >= 6
            AND regexp_replace(regexp_replace(COALESCE(c."phone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '')
              = regexp_replace(regexp_replace(COALESCE(o."customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '')
          )
        )
        WHERE o."orderStatus" IN ('DELIVERED', 'COMPLETED', 'PAID', 'CONFIRMED')
          AND (
            oi."power" IS NOT NULL
            OR oi."cylinder" IS NOT NULL
            OR p."productType" IN ('MEDICAL_CONTACT_LENSES', 'COLORED_CONTACT_LENSES')
          )
          AND o."createdAt" >= (now() - interval '180 days')
      `),
      prisma.$queryRawUnsafe<{ cnt: number; loss: number }[]>(
        `
        SELECT
          COUNT(*)::int AS "cnt",
          COALESCE(SUM(COALESCE("lossAmountQar", 0)), 0)::float8 AS "loss"
        FROM "SupplierReturn"
        WHERE COALESCE("lossAmountQar", 0) <> 0
          AND ($1::timestamptz IS NULL OR "returnDate" >= $1::timestamptz)
          AND ($2::timestamptz IS NULL OR "returnDate" <= $2::timestamptz)
        `,
        fromDate || null,
        toDate || null
      ),
    ]);

    // Preload referenced batches for exact POS EffectiveUnitCostSql parity
    const batchIds = new Set<string>();
    for (const o of [...periodOrders, ...todayOrders]) {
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

    const lowStockProducts = allActiveProducts
      .filter((p) => p.stockQuantity <= (p.minStockAlert ?? 3))
      .sort((a, b) => a.stockQuantity - b.stockQuantity);

    const calcNetOrderRevenue = (o: (typeof periodOrders)[number]) =>
      Math.max(0, Math.round((Number(o.totalQar || 0) - Number(o.invoice?.[0]?.refundedAmountQar || 0)) * 100) / 100);

    const calcNetOrderCost = (o: (typeof periodOrders)[number]) => {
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
      let c = 0;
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
        c += computeEffectiveItemCogs({
          quantity: netQty,
          isFoc: it.isFoc,
          costPriceQar: it.costPriceQar,
          allocatedBatch: it.allocatedBatchId ? batchMap.get(it.allocatedBatchId) || null : null,
          batch: it.batchId ? batchMap.get(it.batchId) || null : null,
          product: it.product,
        });
      }
      return Math.round(c * 100) / 100;
    };

    // Today stats
    const todayRevenue = Math.round(todayOrders.reduce((s, o) => s + calcNetOrderRevenue(o), 0) * 100) / 100;
    const todayCost = Math.round(todayOrders.reduce((s, o) => s + calcNetOrderCost(o), 0) * 100) / 100;
    const todayProfit = Math.round((todayRevenue - todayCost) * 100) / 100;
    const todayMargin = todayRevenue > 0 ? Math.round((todayProfit / todayRevenue) * 1000) / 10 : 0;

    // Aggregations for Selected Period
    const timeGroupMap = new Map<
      string,
      {
        label: string;
        sortKey: string;
        ordersCount: number;
        revenue: number;
        cost: number;
        commission: number;
      }
    >();
    const paymentMap = new Map<string, { count: number; total: number }>();
    const channelMap = new Map<
      string,
      { channel: string; channelLabel: string; count: number; total: number; cost: number; comm: number }
    >();
    const categoryMap = new Map<
      string,
      { category: string; label: string; units: number; revenue: number; cost: number }
    >();
    const topProductMap = new Map<
      string,
      { name: string; brand: string; qty: number; revenue: number; cost: number }
    >();

    const periodOrdersList: {
      id: string;
      orderNumber: string;
      invoiceNumber: string;
      createdAt: string;
      createdAtDisplay: string;
      channelKey: string;
      channelName: string;
      customerName: string;
      paymentMethod: string;
      paymentStatus: string;
      settlementStatus: 'SETTLED' | 'PENDING_PAYOUT';
      paymentReference: string;
      itemsSummary: string;
      netSoldQar: number;
      totalCogsQar: number;
      commissionQar: number;
      netProfitQar: number;
      profitMarginPercent: number;
    }[] = [];

    let periodRevenue = 0;
    let periodCost = 0;
    let periodCommission = 0;
    let periodDiscount = 0;
    const periodTax = 0;
    let posRevenueQar = 0;
    let shopifyRevenueQar = 0;

    for (const o of periodOrders) {
      const rev = calcNetOrderRevenue(o);
      const cogs = calcNetOrderCost(o);
      const chKey = getChannelKey(o.orderSource, o.paymentMethod);
      const chInfo = getChannelInfo(chKey);
      const { commQar: rawCommQar, settlementStatus } = extractOrderSettlementAndCommission({
        channelKey: chKey,
        paymentStatus: o.paymentStatus,
        notes: o.notes,
        netSoldQar: Number(o.totalQar || 0),
      });
      const commReversed = (o.returns || []).reduce((s, r) => s + Number(r.commissionReversedQar || 0), 0);
      const commQar = Math.max(0, Math.round((rawCommQar - commReversed) * 100) / 100);

      const netOrderProfit = Math.round((rev - cogs - commQar) * 100) / 100;
      const orderMargin = rev > 0 ? Math.round((netOrderProfit / rev) * 1000) / 10 : 0;

      periodRevenue += rev;
      periodCost += cogs;
      periodCommission += commQar;
      periodDiscount += Number(o.discountQar || 0);

      if (chKey === 'IN_STORE_POS') posRevenueQar += rev;
      else shopifyRevenueQar += rev;

      const itemsSummary = (o.items || [])
        .map((it) => {
          const title = it.product?.titleEn || 'Item';
          const pwr = it.power ? ` (${it.power})` : '';
          return `${title}${pwr} x${it.quantity}`;
        })
        .join(', ') || 'Optical items';

      periodOrdersList.push({
        id: o.id,
        orderNumber: o.orderNumber,
        invoiceNumber: o.invoice?.[0]?.invoiceNumber || '',
        createdAt: o.createdAt.toISOString(),
        createdAtDisplay: formatQatarDateTime(o.createdAt),
        channelKey: chKey,
        channelName: chInfo.name,
        customerName: o.customerName || 'Walk-in Customer',
        paymentMethod: o.paymentMethod || 'CASH',
        paymentStatus: o.paymentStatus || 'PAID',
        settlementStatus,
        paymentReference: o.paymentReference || '',
        itemsSummary,
        netSoldQar: rev,
        totalCogsQar: cogs,
        commissionQar: commQar,
        netProfitQar: netOrderProfit,
        profitMarginPercent: orderMargin,
      });

      const grp = groupPeriodInfo(o.createdAt, groupingParam);
      const tg = timeGroupMap.get(grp.key) || {
        label: grp.label,
        sortKey: grp.sortKey,
        ordersCount: 0,
        revenue: 0,
        cost: 0,
        commission: 0,
      };
      tg.ordersCount += 1;
      tg.revenue += rev;
      tg.cost += cogs;
      tg.commission += commQar;
      timeGroupMap.set(grp.key, tg);

      const payKey = o.paymentMethod || 'CASH';
      const pm = paymentMap.get(payKey) || { count: 0, total: 0 };
      pm.count += 1;
      pm.total += rev;
      paymentMap.set(payKey, pm);

      const ch = channelMap.get(chKey) || {
        channel: chKey,
        channelLabel: chInfo.name,
        count: 0,
        total: 0,
        cost: 0,
        comm: 0,
      };
      ch.count += 1;
      ch.total += rev;
      ch.cost += cogs;
      ch.comm += commQar;
      channelMap.set(chKey, ch);

      for (const it of o.items) {
        const lineRev = Number(it.totalPriceQar || 0);
        const lineCost = computeEffectiveItemCogs({
          quantity: it.quantity,
          isFoc: it.isFoc,
          costPriceQar: it.costPriceQar,
          allocatedBatch: it.allocatedBatchId ? batchMap.get(it.allocatedBatchId) || null : null,
          batch: it.batchId ? batchMap.get(it.batchId) || null : null,
          product: it.product,
        });

        const pType = it.product?.productType || 'ACCESSORY';
        const cat = categoryMap.get(pType) || {
          category: pType,
          label: formatCategoryLabel(pType),
          units: 0,
          revenue: 0,
          cost: 0,
        };
        cat.units += it.quantity;
        cat.revenue += lineRev;
        cat.cost += lineCost;
        categoryMap.set(pType, cat);

        if (it.product) {
          const tp = topProductMap.get(it.product.id) || {
            name: it.product.titleEn,
            brand: it.product.brandName || 'Standard',
            qty: 0,
            revenue: 0,
            cost: 0,
          };
          tp.qty += it.quantity;
          tp.revenue += lineRev;
          tp.cost += lineCost;
          topProductMap.set(it.product.id, tp);
        }
      }
    }

    periodRevenue = Math.round(periodRevenue * 100) / 100;
    periodCost = Math.round(periodCost * 100) / 100;
    periodCommission = Math.round(periodCommission * 100) / 100;
    const periodTradingProfit = Math.round((periodRevenue - periodCost - periodCommission) * 100) / 100;
    const periodTradingMargin =
      periodRevenue > 0 ? Math.round((periodTradingProfit / periodRevenue) * 1000) / 10 : 0;

    const periodExpenses = periodExpensesRaw.map((e) => ({
      id: e.id,
      expenseNumber: e.expenseNumber,
      title: e.title,
      category: e.category,
      paymentSource: e.paymentSource,
      amountQar: Number(e.amountQar || 0),
      expenseDate: e.expenseDate.toISOString(),
      recordedBy: e.recordedBy,
    }));

    const totalOpex = Math.round(periodExpenses.reduce((s, e) => s + e.amountQar, 0) * 100) / 100;
    const rtvLossCount = Number(rtvLossRows[0]?.cnt ?? 0);
    const totalRtvLoss = Math.round(Number(rtvLossRows[0]?.loss ?? 0) * 100) / 100;
    const netProfitAfterOpex = Math.round((periodTradingProfit - totalOpex - totalRtvLoss) * 100) / 100;
    const netMarginAfterOpex =
      periodRevenue > 0 ? Math.round((netProfitAfterOpex / periodRevenue) * 1000) / 10 : 0;

    const cashBal = Number(treasuryRow?.cashBalanceQar || 0);
    const bankBal = Number(treasuryRow?.bankBalanceQar || 0);
    const totalTreasury = Number(treasuryRow?.balanceQar || 0);

    const timeGroupedSales = Array.from(timeGroupMap.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .map((tg) => {
        const profit = Math.round((tg.revenue - tg.cost - tg.commission) * 100) / 100;
        const marginPercent = tg.revenue > 0 ? Math.round((profit / tg.revenue) * 1000) / 10 : 0;
        return {
          periodLabel: tg.label,
          ordersCount: tg.ordersCount,
          revenue: Math.round(tg.revenue * 100) / 100,
          cost: Math.round(tg.cost * 100) / 100,
          commission: Math.round(tg.commission * 100) / 100,
          profit,
          marginPercent,
        };
      });

    const paymentBreakdown = Array.from(paymentMap.entries())
      .map(([method, val]) => ({ method, count: val.count, total: Math.round(val.total * 100) / 100 }))
      .sort((a, b) => b.total - a.total);

    const channelBreakdown = Array.from(channelMap.values())
      .map((ch) => ({
        channel: ch.channel,
        channelLabel: ch.channelLabel,
        count: ch.count,
        total: Math.round(ch.total * 100) / 100,
        cost: Math.round(ch.cost * 100) / 100,
        commission: Math.round(ch.comm * 100) / 100,
        netProfit: Math.round((ch.total - ch.cost - ch.comm) * 100) / 100,
      }))
      .sort((a, b) => b.total - a.total);

    const categoryBreakdown = Array.from(categoryMap.values())
      .map((c) => {
        const profit = Math.round((c.revenue - c.cost) * 100) / 100;
        return {
          category: c.category,
          categoryLabel: c.label,
          unitsSold: c.units,
          revenue: Math.round(c.revenue * 100) / 100,
          cost: Math.round(c.cost * 100) / 100,
          profit,
          marginPercent: c.revenue > 0 ? Math.round((profit / c.revenue) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);

    const topProducts = Array.from(topProductMap.values())
      .map((tp) => {
        const profit = Math.round((tp.revenue - tp.cost) * 100) / 100;
        return {
          name: tp.name,
          brand: tp.brand,
          qty: tp.qty,
          revenue: Math.round(tp.revenue * 100) / 100,
          cost: Math.round(tp.cost * 100) / 100,
          profit,
          marginPercent: tp.revenue > 0 ? Math.round((profit / tp.revenue) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 30);

    // Aged / Stuck orders (discrepancy banner for Dashboard)
    const nowMs = Date.now();
    const agedStuckOrders = stuckOrdersRaw
      .map((o) => {
        const hoursOld = Math.floor((nowMs - o.createdAt.getTime()) / (1000 * 60 * 60));
        return {
          id: o.id,
          orderNumber: o.orderNumber,
          customerName: o.customerName || 'Guest',
          orderStatus: o.orderStatus,
          orderSource: o.orderSource,
          totalQar: Number(o.totalQar || 0),
          hoursOld,
          hasInventoryDeficit: Boolean(o.hasInventoryDeficit),
        };
      })
      .filter((o) => o.hasInventoryDeficit || o.hoursOld >= 24);

    // Backwards-compatible recentSales for simple callers
    const recentSales = [
      {
        period: "Today's Counter",
        orders: todayOrders.length,
        revenue: todayRevenue,
        cost: todayCost,
        profit: todayProfit,
        margin: todayMargin,
      },
      {
        period: rangeLabel,
        orders: periodOrders.length,
        revenue: periodRevenue,
        cost: periodCost,
        profit: periodTradingProfit,
        margin: periodTradingMargin,
      },
    ];

    return NextResponse.json({
      preset,
      grouping: groupingParam,
      rangeLabel,
      summary: {
        periodOrders: periodOrders.length,
        grossRevenue: periodRevenue,
        totalCost: periodCost,
        totalCommission: periodCommission,
        grossProfit: periodTradingProfit,
        grossMargin: periodTradingMargin,
        avgBasket:
          periodOrders.length > 0
            ? Math.round((periodRevenue / periodOrders.length) * 100) / 100
            : 0,
        totalDiscount: Math.round(periodDiscount * 100) / 100,
        totalTax: Math.round(periodTax * 100) / 100,
        totalOpex,
        totalRtvLoss,
        rtvLossCount,
        netProfit: netProfitAfterOpex,
        netMargin: netMarginAfterOpex,
        posRevenue: Math.round(posRevenueQar * 100) / 100,
        shopifyRevenue: Math.round(shopifyRevenueQar * 100) / 100,
      },
      treasurySnapshot: {
        cashBalanceQar: cashBal,
        bankBalanceQar: bankBal,
        treasuryTotalQar: totalTreasury,
        isPnlBalanced: Math.abs(cashBal + bankBal - totalTreasury) < 0.01,
      },
      timeGroupedSales,
      periodOrdersList,
      periodExpenses,
      topProducts,
      paymentBreakdown,
      channelBreakdown,
      categoryBreakdown,
      company: companyRow
        ? {
            nameEn: companyRow.nameEn,
            nameAr: companyRow.nameAr || undefined,
            crNumber: companyRow.crNumber || undefined,
            phone: companyRow.phone || undefined,
            addressEn: companyRow.addressEn || undefined,
          }
        : undefined,
      // Dashboard metrics block
      stats: {
        todayRevenue,
        todayCount: todayOrders.length,
        todayCost,
        todayProfit,
        todayMargin,
        totalRevenue: periodRevenue,
        totalCount: periodOrders.length,
        unpaidCount,
        pendingPoCount: Number(poStatsRows[0]?.pendingPoCount ?? 0),
        unpaidPoAmountQar: Math.round(Number(poStatsRows[0]?.unpaidPoAmountQar ?? 0) * 100) / 100,
        expiringSoonCount,
        lensReorderCustomerCount: Number(lensReorderRows[0]?.cnt ?? 0),
        lowStockCount: lowStockProducts.length,
        lowStockProducts: lowStockProducts.slice(0, 12).map((p) => ({
          id: p.id,
          titleEn: p.titleEn,
          sku: p.sku,
          brandName: p.brandName,
          stockQuantity: p.stockQuantity,
          minStockAlert: p.minStockAlert,
        })),
        agedStuckOrders,
        recentInvoices: recentInvoicesRaw.map((inv) => ({
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          customerName: inv.customerName,
          status: inv.status,
          totalQar: Number(inv.totalQar || 0),
          createdAt: inv.createdAt.toISOString(),
        })),
        recentSales,
        paymentBreakdown,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch reports';
    console.error('Reports API error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
