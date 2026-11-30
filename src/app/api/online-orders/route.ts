import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { requireSession, writeAuditLog } from '@/lib/server-auth';
import {
  allocateAndDeductFefoBatchesInTx,
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  getAvailableOpticalStockInTx,
  resolveActiveStoreId,
} from '@/lib/pos-helpers';
import { fulfillShopifyOrder } from '@/lib/shopify';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get('limit') || '250', 10)));

    const orders = await prisma.order.findMany({
      where: {
        orderSource: { not: 'IN_STORE_POS' },
      },
      take: limit,
      orderBy: { createdAt: 'desc' },
      include: {
        invoice: { take: 1, orderBy: { createdAt: 'desc' } },
        items: {
          include: {
            product: { select: { titleEn: true, titleAr: true, sku: true, stockQuantity: true } },
          },
        },
      },
    });

    const formatted = orders.map((o) => {
      const linkedInv = o.invoice?.[0] || null;
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        orderSource: o.orderSource,
        orderStatus: o.orderStatus,
        paymentStatus: o.paymentStatus,
        paymentMethod: o.paymentMethod || 'CASH_ON_DELIVERY',
        paymentReference: o.paymentReference,
        fulfillmentType: o.fulfillmentType || 'HOME_DELIVERY',
        deliveryZone: o.deliveryZone,
        customerName: o.customerName || 'Online Customer',
        customerPhone: o.customerPhone || '—',
        customerEmail: o.customerEmail || null,
        notes: o.notes,
        hasInventoryDeficit: Boolean(o.hasInventoryDeficit || linkedInv?.hasInventoryDeficit),
        subtotalQar: Number(o.subtotalQar || 0),
        discountQar: Number(o.discountQar || 0),
        deliveryFeeQar: Number(o.deliveryFeeQar || 0),
        totalQar: Number(o.totalQar || 0),
        createdAt: o.createdAt.toISOString(),
        trackingNumber: o.trackingNumber,
        invoiceId: linkedInv?.id || null,
        invoiceNumber: linkedInv?.invoiceNumber || null,
        invoiceStatus: linkedInv?.status || null,
        items: o.items.map((i) => ({
          id: i.id,
          productId: i.productId,
          productTitle: i.product?.titleEn || 'Optical Product',
          productTitleAr: i.product?.titleAr || null,
          sku: i.product?.sku || '',
          power: i.power !== null ? Number(i.power) : null,
          cylinder: i.cylinder !== null ? Number(i.cylinder) : null,
          axis: i.axis,
          isPlano: i.isPlano,
          isBackorder: i.isBackorder,
          batchId: i.allocatedBatchId || i.batchId,
          specs:
            i.addPower ||
            (i.isPlano
              ? 'Plano (0.00)'
              : i.power !== null
              ? `PWR ${Number(i.power).toFixed(2)}${i.cylinder !== null ? ` / CYL ${Number(i.cylinder).toFixed(2)}` : ''}${i.axis !== null ? ` / AX ${i.axis}°` : ''}`
              : '') ||
            '',
          quantity: i.quantity,
          unitPrice: Number(i.unitPriceQar),
          total: Number(i.totalPriceQar),
        })),
      };
    });

    return NextResponse.json({ orders: formatted });
  } catch (error: unknown) {
    console.error('Error fetching online orders:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch online orders';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const {
      orderId,
      action,
      trackingNumber,
      courierName,
      operatorName,
      paymentMethod,
      splitCashAmount,
      splitCardAmount,
      paymentReference,
      notes,
    } = body;

    if (!orderId) {
      return NextResponse.json({ error: 'Order ID is required' }, { status: 400 });
    }

    const opName = cleanOptStr(operatorName) || auth.session.fullName || 'Staff';
    const actUpper = String(action || '').trim().toUpperCase();

    if (!['DISPATCH', 'DELIVER', 'COMPLETE_DELIVERY_PAYMENT'].includes(actUpper)) {
      return NextResponse.json({ error: 'Invalid online order action' }, { status: 400 });
    }

    const txOutcome = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);

      const ordRows = await tx.$queryRawUnsafe<{ id: string }[]>(
        `SELECT "id" FROM "Order" WHERE "id" = $1 FOR UPDATE`,
        orderId
      );
      if (ordRows.length === 0) {
        throw new BusinessValidationError('Order not found.');
      }

      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          invoice: { take: 1 },
          items: { include: { product: { select: { id: true, titleEn: true, costPriceQar: true } } } },
        },
      });
      if (!order) throw new BusinessValidationError('Order not found.');

      // 1. Validate availability for unallocated / backordered items BEFORE allowing status transition
      const missingDescriptions: string[] = [];
      const missingItemIds: string[] = [];
      const unallocatedItems = order.items.filter(
        (it) => !it.allocatedBatchId && (!it.batchId || it.batchId === 'NON_BATCHED' || it.isBackorder)
      );

      for (const item of unallocatedItems) {
        const isOptical = Boolean(item.isContactLensOrder || item.isPlano || item.power !== null || item.cylinder !== null || item.axis !== null);
        const { available } = await getAvailableOpticalStockInTx(tx, {
          productId: item.productId,
          isContactLensOrder: isOptical,
          isPlano: item.isPlano,
          power: item.power !== null ? String(item.power) : null,
          cylinder: item.cylinder !== null ? String(item.cylinder) : null,
          axis: item.axis,
        });
        if (available < item.quantity) {
          missingItemIds.push(item.id);
          missingDescriptions.push(
            `${item.product?.titleEn || 'Item'}${item.power !== null ? ` (PWR ${item.power})` : ''} [need ${item.quantity}, avail ${available}]`
          );
        }
      }

      if (missingItemIds.length > 0) {
        // Flag AWAITING_STOCK & commit flag, returning blocked response outside throw
        await tx.orderItem.updateMany({
          where: { id: { in: missingItemIds } },
          data: { isBackorder: true },
        });
        await tx.order.update({
          where: { id: order.id },
          data: {
            hasInventoryDeficit: true,
            orderStatus: 'AWAITING_STOCK',
            updatedAt: new Date(),
          },
        });
        await tx.invoice.updateMany({
          where: { orderId: order.id },
          data: { hasInventoryDeficit: true, updatedAt: new Date() },
        });

        await writeAuditLog(tx, {
          action: 'DISPATCH_BLOCKED_DEFICIT',
          userId: auth.session.userId,
          cashierName: opName,
          storeId,
          entityType: 'Order',
          entityId: order.orderNumber,
          details: `Blocked dispatch of ${order.orderNumber}: missing stock for ${missingDescriptions.join(', ')}`,
        });

        return {
          blocked: true as const,
          error: `Insufficient shelf stock — cannot fulfill yet: ${missingDescriptions.join(', ')}. Flagged as AWAITING_STOCK.`,
        };
      }

      // 2. Allocate FEFO batches & deduct stock for unallocated items
      const now = new Date();
      let allocatedCostTotal = Number(order.unitCostQar || 0);
      let firstBatchId = order.allocatedBatchId || null;

      for (const item of unallocatedItems) {
        const isOptical = Boolean(item.isContactLensOrder || item.isPlano || item.power !== null || item.cylinder !== null || item.axis !== null);
        const alloc = await allocateAndDeductFefoBatchesInTx(tx, {
          productId: item.productId,
          storeId,
          quantity: item.quantity,
          isContactLensOrder: isOptical,
          isPlano: item.isPlano,
          power: item.power !== null ? String(item.power) : null,
          cylinder: item.cylinder !== null ? String(item.cylinder) : null,
          axis: item.axis,
          fallbackCostPriceQar: Number(item.product?.costPriceQar || 0),
        });

        const unitCost = alloc.isFoc ? 0 : alloc.costPriceQar;
        const grossProfit = Math.round((Number(item.totalPriceQar || 0) - unitCost * item.quantity) * 100) / 100;
        allocatedCostTotal += unitCost * item.quantity;
        if (!firstBatchId && alloc.batchId) firstBatchId = alloc.batchId;

        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            batchId: alloc.batchId || 'NON_BATCHED',
            allocatedBatchId: alloc.batchId || 'NON_BATCHED',
            costPriceQar: unitCost,
            grossProfitQar: grossProfit,
            isFoc: alloc.isFoc,
            isBackorder: false,
          },
        });

        const existingAdj = await tx.stockAdjustment.findFirst({
          where: {
            productId: item.productId,
            note: { contains: order.orderNumber },
          },
        });
        if (!existingAdj) {
          await tx.stockAdjustment.create({
            data: {
              id: `ADJ-WEB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
              productId: item.productId,
              storeId,
              batchId: alloc.batchId,
              systemQty: 0,
              countedQty: 0,
              deltaQty: -item.quantity,
              reason: 'ONLINE_DELIVERY',
              note: `Online Order ${order.orderNumber} fulfilled by ${opName} (Qty: ${item.quantity})`,
            },
          });
        }
      }

      const targetStatus =
        actUpper === 'DELIVER' || actUpper === 'COMPLETE_DELIVERY_PAYMENT'
          ? 'DELIVERED'
          : 'OUT_FOR_DELIVERY';
      const trackingFormatted = trackingNumber
        ? courierName
          ? `${courierName}: ${trackingNumber}`
          : trackingNumber
        : order.trackingNumber || undefined;

      // 3. Payment Collection on Delivery (`COMPLETE_DELIVERY_PAYMENT`)
      let newPaymentStatus = order.paymentStatus;
      let newPaymentMethod = order.paymentMethod;
      let newPayRef = order.paymentReference;

      if (actUpper === 'COMPLETE_DELIVERY_PAYMENT') {
        const payUp = String(paymentMethod || 'CASH').trim().toUpperCase();
        const orderTotal = Number(order.totalQar || 0);
        let cashCollected = 0;
        let bankCollected = 0;
        let channel = 'CASH';

        if (payUp === 'SPLIT') {
          channel = 'SPLIT';
          cashCollected = Math.max(0, Number(splitCashAmount ?? orderTotal / 2));
          bankCollected = Math.max(0, Number(splitCardAmount ?? orderTotal - cashCollected));
          if (Math.abs(cashCollected + bankCollected - orderTotal) > 0.05) {
            throw new BusinessValidationError(
              `Split amounts (${cashCollected.toFixed(2)} + ${bankCollected.toFixed(2)}) must equal order total ${orderTotal.toFixed(2)} QAR.`
            );
          }
          newPaymentMethod = 'SPLIT';
          newPayRef = `SPLIT COD: Cash ${cashCollected.toFixed(2)} + Card ${bankCollected.toFixed(2)}${paymentReference ? ` (${paymentReference})` : ''}`;
        } else if (['CARD', 'CREDIT_CARD', 'DEBIT_CARD_QPAY'].includes(payUp)) {
          channel = 'BANK';
          bankCollected = orderTotal;
          newPaymentMethod = payUp === 'DEBIT_CARD_QPAY' ? 'DEBIT_CARD_QPAY' : 'CREDIT_CARD';
          newPayRef = cleanOptStr(paymentReference) || 'Delivery Terminal Payment';
        } else {
          channel = 'CASH';
          cashCollected = orderTotal;
          newPaymentMethod = 'CASH';
          newPayRef = cleanOptStr(paymentReference) || 'Cash Collected on Delivery';
        }

        const totalProfit = order.items.reduce((s, it) => s + Number(it.grossProfitQar || 0), 0);
        await applyTreasuryMutationInTx(tx, {
          txType: 'SALE_REVENUE',
          cashDelta: cashCollected,
          bankDelta: bankCollected,
          profitImpactQar: totalProfit,
          paymentChannel: channel,
          referenceType: 'ORDER',
          referenceId: order.orderNumber,
          operatorName: opName,
          notes: `Delivery Payment Collected for ${order.orderNumber} (${newPaymentMethod} -> ${channel})${notes ? ` | ${notes}` : ''}`,
          timestamp: now,
        });

        newPaymentStatus = 'PAID';

        await tx.invoice.updateMany({
          where: { orderId: order.id },
          data: {
            status: 'PAID',
            paidAt: now,
            hasInventoryDeficit: false,
            trackingNumber: trackingFormatted,
            updatedAt: now,
          },
        });
      } else {
        await tx.invoice.updateMany({
          where: { orderId: order.id },
          data: {
            hasInventoryDeficit: false,
            ...(trackingFormatted ? { trackingNumber: trackingFormatted } : {}),
            updatedAt: now,
          },
        });
      }

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          orderStatus: targetStatus,
          hasInventoryDeficit: false,
          allocatedBatchId: firstBatchId,
          unitCostQar: allocatedCostTotal,
          paymentStatus: newPaymentStatus,
          paymentMethod: newPaymentMethod,
          paymentReference: newPayRef,
          ...(trackingFormatted ? { trackingNumber: trackingFormatted } : {}),
          ...(notes ? { notes: order.notes ? `${order.notes} | ${notes}` : notes } : {}),
          updatedAt: now,
        },
      });

      await writeAuditLog(tx, {
        action:
          actUpper === 'COMPLETE_DELIVERY_PAYMENT'
            ? 'DELIVERY_PAYMENT_COLLECTED'
            : actUpper === 'DELIVER'
            ? 'ORDER_DELIVERED'
            : 'ORDER_DISPATCHED',
        userId: auth.session.userId,
        cashierName: opName,
        storeId,
        entityType: 'Order',
        entityId: order.orderNumber,
        details: `${actUpper} for ${order.orderNumber}${trackingFormatted ? ` (Tracking: ${trackingFormatted})` : ''}`,
      });

      return { blocked: false as const, order: updatedOrder };
    });

    if (txOutcome.blocked) {
      return NextResponse.json(
        { error: txOutcome.error, blocked: true },
        { status: 409 }
      );
    }

    // Two-way Shopify fulfillment push when dispatched or delivered
    if (orderId.startsWith('ORD-SH-') || orderId.startsWith('SH-')) {
      try {
        await fulfillShopifyOrder(orderId, txOutcome.order.trackingNumber);
      } catch (err) {
        console.warn('[OnlineOrders] Shopify fulfillment push warning:', err);
      }
    }

    return NextResponse.json({ success: true, order: txOutcome.order });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Error updating online order:', error);
    const message = error instanceof Error ? error.message : 'Failed to update order';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
