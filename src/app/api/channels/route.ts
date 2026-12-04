import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireSession } from '@/lib/server-auth';
import {
  computeEffectiveItemCogs,
  extractOrderSettlementAndCommission,
  getChannelInfo,
  getChannelKey,
  isCardPaymentMethod,
  isCashPaymentMethod,
  isFawranPaymentMethod,
  resolveQatarPeriodRange,
} from '@/lib/finance-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const preset = searchParams.get('preset') || 'ALL';
    const fromDateStr = searchParams.get('from');
    const toDateStr = searchParams.get('to');

    const { fromDate, toDate } = resolveQatarPeriodRange(preset, fromDateStr, toDateStr);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const whereOrder: any = {
      orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'] },
    };

    if (fromDate && toDate) {
      whereOrder.createdAt = { gte: fromDate, lte: toDate };
    } else if (fromDate) {
      whereOrder.createdAt = { gte: fromDate };
    } else if (toDate) {
      whereOrder.createdAt = { lte: toDate };
    }

    const orders = await prisma.order.findMany({
      where: whereOrder,
      include: {
        items: {
          include: {
            product: true,
          },
        },
        invoice: {
          select: {
            refundedAmountQar: true,
            paidAt: true,
          },
        },
        returns: {
          include: {
            items: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Bulk load referenced ProductBatch rows so batch.isFoc / batch.costPriceQar is resolved accurately without N+1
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
      for (const b of batches) {
        batchMap.set(b.id, { isFoc: b.isFoc, costPriceQar: b.costPriceQar });
      }
    }

    const orderRows: {
      id: string;
      orderNumber: string;
      createdAt: string;
      channelKey: string;
      channelName: string;
      badgeBg: string;
      orderSource: string;
      paymentMethod: string;
      paymentStatus: string;
      paymentReference: string;
      customerName: string;
      salespersonName: string;
      notes: string;
      grossSoldQar: number;
      discountQar: number;
      refundedQar: number;
      netSoldQar: number;
      commissionQar: number;
      commissionPercent: number;
      netPayoutQar: number;
      totalCogsQar: number;
      netProfitQar: number;
      profitMarginPercent: number;
      settlementStatus: 'SETTLED' | 'PENDING_PAYOUT';
      itemsSummary: string;
    }[] = [];

    const productStatsMap = new Map<
      string,
      { id: string; title: string; brand: string; units: number; rev: number; cogs: number }
    >();

    for (const o of orders) {
      const chKey = getChannelKey(o.orderSource, o.paymentMethod);
      const chInfo = getChannelInfo(chKey);

      const returnsList = o.returns || [];
      const linkedInv = o.invoice?.[0] || null;
      const invoiceRefunded = Number(linkedInv?.refundedAmountQar || 0);
      const returnsSum = returnsList.reduce((acc, r) => acc + Number(r.refundAmount || 0), 0);
      const refundedQar = Math.round(Math.max(invoiceRefunded, returnsSum) * 100) / 100;
      const orderCommReversed = returnsList.reduce(
        (acc, r) => acc + Number(r.commissionReversedQar || 0),
        0
      );

      const restockedByOrderItemId = new Map<string, number>();
      const restockedByKey = new Map<string, number>();
      for (const r of returnsList) {
        for (const ri of r.items || []) {
          if (!ri.restocked) continue;
          if (ri.orderItemId) {
            restockedByOrderItemId.set(
              ri.orderItemId,
              (restockedByOrderItemId.get(ri.orderItemId) || 0) + ri.quantity
            );
          } else {
            const k = `${ri.productId}::${ri.power || ''}`;
            restockedByKey.set(k, (restockedByKey.get(k) || 0) + ri.quantity);
          }
        }
      }

      let orderCogs = 0;
      const itemDescriptions: string[] = [];

      for (const it of o.items) {
        const allocatedBatch = it.allocatedBatchId ? batchMap.get(it.allocatedBatchId) || null : null;
        const directBatch = it.batchId ? batchMap.get(it.batchId) || null : null;

        const lineCost = computeEffectiveItemCogs({
          quantity: it.quantity,
          isFoc: it.isFoc,
          costPriceQar: it.costPriceQar,
          allocatedBatch,
          batch: directBatch,
          product: it.product,
        });

        let restockedQty = 0;
        if (restockedByOrderItemId.has(it.id)) {
          restockedQty = Math.min(it.quantity, restockedByOrderItemId.get(it.id) || 0);
        } else {
          const k = `${it.productId}::${it.power || ''}`;
          const avail = restockedByKey.get(k) || 0;
          restockedQty = Math.min(it.quantity, avail);
          if (restockedQty > 0) restockedByKey.set(k, avail - restockedQty);
        }

        const unitCost = it.quantity > 0 ? lineCost / it.quantity : 0;
        const restockedCogs = Math.round(unitCost * restockedQty * 100) / 100;
        const netItemCogs = Math.max(0, Math.round((lineCost - restockedCogs) * 100) / 100);
        orderCogs += netItemCogs;

        const returnedQty = Math.min(it.quantity, Number(it.returnedQuantity || 0));
        const netUnits = Math.max(0, it.quantity - returnedQty);
        const netItemRev =
          it.quantity > 0
            ? Math.round(Number(it.totalPriceQar || 0) * (netUnits / it.quantity) * 100) / 100
            : 0;

        const pwr = it.power ? ` (${it.power})` : '';
        itemDescriptions.push(`${it.product?.titleEn || 'Item'}${pwr} x${it.quantity}`);

        if (it.product) {
          const pid = it.product.id;
          const existing = productStatsMap.get(pid) || {
            id: pid,
            title: it.product.titleEn,
            brand: it.product.brandName || 'Standard',
            units: 0,
            rev: 0,
            cogs: 0,
          };
          existing.units += netUnits;
          existing.rev += netItemRev;
          existing.cogs += netItemCogs;
          productStatsMap.set(pid, existing);
        }
      }

      orderCogs = Math.round(orderCogs * 100) / 100;
      const originalNetSold = Number(o.totalQar || 0);
      const netSold = Math.max(0, Math.round((originalNetSold - refundedQar) * 100) / 100);
      const discount = Number(o.discountQar || 0);
      const grossSold = originalNetSold + discount;

      const effectivePayStatus =
        o.paymentStatus === 'PARTIALLY_REFUNDED' &&
        (/payout|settled/i.test(o.notes || '') || Boolean(linkedInv?.paidAt))
          ? 'PAID'
          : o.paymentStatus;

      const extracted = extractOrderSettlementAndCommission({
        channelKey: chKey,
        paymentStatus: effectivePayStatus,
        notes: o.notes,
        netSoldQar: netSold,
      });
      const hasExplicitQarComm = /Comm\s+[0-9.]+\s*QAR/i.test(o.notes || '');
      const commQar = hasExplicitQarComm
        ? Math.max(0, Math.round((extracted.commQar - orderCommReversed) * 100) / 100)
        : extracted.commQar;
      const commPct = netSold > 0 ? Math.round((commQar / netSold) * 1000) / 10 : extracted.commPct;
      const settlementStatus = extracted.settlementStatus;

      const netPayout = settlementStatus === 'SETTLED' ? Math.max(0, netSold - commQar) : netSold;
      const netProfit = Math.round((netPayout - orderCogs) * 100) / 100;
      const profitMargin = netSold > 0 ? Math.round((netProfit / netSold) * 1000) / 10 : 0;

      orderRows.push({
        id: o.id,
        orderNumber: o.orderNumber,
        createdAt: o.createdAt.toISOString(),
        channelKey: chKey,
        channelName: chInfo.name,
        badgeBg: chInfo.badgeBg,
        orderSource: o.orderSource || 'IN_STORE_POS',
        paymentMethod: o.paymentMethod || 'CASH',
        paymentStatus: o.paymentStatus || 'PAID',
        paymentReference: o.paymentReference || '',
        customerName: o.customerName || 'Walk-in Guest',
        salespersonName: o.salespersonName || 'Store Cashier',
        notes: o.notes || '',
        grossSoldQar: grossSold,
        discountQar: discount,
        refundedQar,
        netSoldQar: netSold,
        commissionQar: commQar,
        commissionPercent: commPct,
        netPayoutQar: netPayout,
        totalCogsQar: orderCogs,
        netProfitQar: netProfit,
        profitMarginPercent: profitMargin,
        settlementStatus,
        itemsSummary: itemDescriptions.join(', ') || 'Contact lenses',
      });
    }

    // Channel Comparison Matrix
    const channelOrderMap = new Map<string, typeof orderRows>();
    for (const r of orderRows) {
      const arr = channelOrderMap.get(r.channelKey) || [];
      arr.push(r);
      channelOrderMap.set(r.channelKey, arr);
    }

    const channelComparisons = Array.from(channelOrderMap.entries())
      .map(([key, list]) => {
        const chInfo = getChannelInfo(key);
        const count = list.length;
        const gross = list.reduce((acc, x) => acc + x.grossSoldQar, 0);
        const disc = list.reduce((acc, x) => acc + x.discountQar, 0);
        const refunded = list.reduce((acc, x) => acc + x.refundedQar, 0);
        const net = list.reduce((acc, x) => acc + x.netSoldQar, 0);
        const cogs = list.reduce((acc, x) => acc + x.totalCogsQar, 0);
        const comm = list
          .filter((x) => x.settlementStatus === 'SETTLED')
          .reduce((acc, x) => acc + x.commissionQar, 0);
        const profit = net - cogs - comm;
        const margin = net > 0 ? Math.round((profit / net) * 1000) / 10 : 0;
        const profitWithoutComm = net - cogs;
        const marginWithoutComm = net > 0 ? Math.round((profitWithoutComm / net) * 1000) / 10 : 0;
        const settled = list
          .filter((x) => x.settlementStatus === 'SETTLED')
          .reduce((acc, x) => acc + x.netPayoutQar, 0);
        const pending = list
          .filter((x) => x.settlementStatus === 'PENDING_PAYOUT')
          .reduce((acc, x) => acc + x.netSoldQar, 0);

        return {
          channelKey: key,
          channelName: chInfo.name,
          badgeBg: chInfo.badgeBg,
          ordersCount: count,
          grossSalesQar: gross,
          discountsQar: disc,
          refundedQar: refunded,
          netSalesQar: net,
          totalCogsQar: cogs,
          commissionQar: comm,
          profitWithoutCommQar: profitWithoutComm,
          marginWithoutCommPercent: marginWithoutComm,
          netProfitQar: profit,
          profitMarginPercent: margin,
          settledAmountQar: settled,
          pendingPayoutQar: pending,
        };
      })
      .sort((a, b) => b.netSalesQar - a.netSalesQar);

    const settledOrders = orderRows.filter((x) => x.settlementStatus === 'SETTLED');
    const pendingOrders = orderRows.filter((x) => x.settlementStatus === 'PENDING_PAYOUT');

    const totalOrders = orderRows.length;
    const grossSales = orderRows.reduce((acc, x) => acc + x.grossSoldQar, 0);
    const totalDiscounts = orderRows.reduce((acc, x) => acc + x.discountQar, 0);
    const totalRefunded = orderRows.reduce((acc, x) => acc + x.refundedQar, 0);
    const netSales = orderRows.reduce((acc, x) => acc + x.netSoldQar, 0);
    const totalCogs = orderRows.reduce((acc, x) => acc + x.totalCogsQar, 0);
    const totalCommission = settledOrders.reduce((acc, x) => acc + x.commissionQar, 0);
    const profitWithoutComm = netSales - totalCogs;
    const netProfit = profitWithoutComm - totalCommission;
    const profitMargin = netSales > 0 ? Math.round((netProfit / netSales) * 1000) / 10 : 0;
    const marginWithoutComm = netSales > 0 ? Math.round((profitWithoutComm / netSales) * 1000) / 10 : 0;

    const settledGross = settledOrders.reduce((acc, x) => acc + x.netSoldQar, 0);
    const settledCogs = settledOrders.reduce((acc, x) => acc + x.totalCogsQar, 0);
    const settledProfit = settledGross - totalCommission - settledCogs;
    const pendingGross = pendingOrders.reduce((acc, x) => acc + x.netSoldQar, 0);
    const pendingCogs = pendingOrders.reduce((acc, x) => acc + x.totalCogsQar, 0);

    const cashSales = orderRows
      .filter((x) => isCashPaymentMethod(x.paymentMethod))
      .reduce((acc, x) => acc + x.netSoldQar, 0);
    const cardSales = orderRows
      .filter((x) => isCardPaymentMethod(x.paymentMethod))
      .reduce((acc, x) => acc + x.netSoldQar, 0);
    const fawranSales = orderRows
      .filter((x) => isFawranPaymentMethod(x.paymentMethod))
      .reduce((acc, x) => acc + x.netSoldQar, 0);

    const overallSummary = {
      totalOrders,
      grossSalesQar: grossSales,
      discountsQar: totalDiscounts,
      refundedQar: totalRefunded,
      netSalesQar: netSales,
      totalCogsQar: totalCogs,
      totalCommissionQar: totalCommission,
      profitWithoutCommQar: profitWithoutComm,
      marginWithoutCommPercent: marginWithoutComm,
      netProfitQar: netProfit,
      profitMarginPercent: profitMargin,
      settledAmountQar: settledOrders.reduce((acc, x) => acc + x.netPayoutQar, 0),
      pendingPayoutQar: pendingGross,
      settledOrdersCount: settledOrders.length,
      settledGrossSalesQar: settledGross,
      settledCogsQar: settledCogs,
      settledNetProfitQar: settledProfit,
      pendingOrdersCount: pendingOrders.length,
      pendingGrossSalesQar: pendingGross,
      pendingCogsQar: pendingCogs,
      cashSalesQar: cashSales,
      cardSalesQar: cardSales,
      fawranSalesQar: fawranSales,
    };

    // Return ALL products sorted by profitMarginPercent DESC, then netProfitQar DESC (POS ChannelProfitRepo parity)
    const topProducts = Array.from(productStatsMap.values())
      .map((p) => {
        const profit = Math.round((p.rev - p.cogs) * 100) / 100;
        const margin = p.rev > 0 ? Math.round((profit / p.rev) * 1000) / 10 : 0;
        return {
          productId: p.id,
          productTitle: p.title,
          brandName: p.brand,
          unitsSold: p.units,
          grossSalesQar: p.rev,
          totalCogsQar: p.cogs,
          totalCommissionQar: 0,
          netProfitQar: profit,
          profitMarginPercent: margin,
          avgUnitCostQar: p.units > 0 ? Math.round((p.cogs / p.units) * 100) / 100 : 0,
          avgSellingPriceQar: p.units > 0 ? Math.round((p.rev / p.units) * 100) / 100 : 0,
        };
      })
      .sort((a, b) =>
        b.profitMarginPercent !== a.profitMarginPercent
          ? b.profitMarginPercent - a.profitMarginPercent
          : b.netProfitQar - a.netProfitQar
      );

    return NextResponse.json({
      success: true,
      overallSummary,
      channelComparisons,
      allOrders: orderRows,
      topProducts,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch sales channel audit data';
    console.error('Error in channels API:', err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
