import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import { requireSession, verifyManagerPinOverride, writeAuditLog } from '@/lib/server-auth';
import {
  allocateAndDeductFefoBatchesInTx,
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  extractSplitAmounts,
  getAvailableOpticalStockInTx,
  isPendingBankMethod,
  normalizeQatarPhone,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';
import {
  cancelOrRefundShopifyOrder,
  fulfillShopifyOrder,
  resolveShopifyOrderRef,
} from '@/lib/shopify';
import { sendOrderStatusNotification } from '@/lib/messaging-service';
import {
  processInvoiceRefund,
  RefundDestinationType,
  ReturnItemCondition,
} from '@/lib/invoice-refund-service';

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
      const itemsSum = Math.round(
        o.items.reduce((acc, i) => acc + Number(i.totalPriceQar || 0), 0) * 100
      ) / 100;
      const discountQar = Number(o.discountQar || 0);
      const deliveryFeeQar = Number(o.deliveryFeeQar || 0);
      const totalQar = Number(o.totalQar || 0);
      const subtotalQar =
        itemsSum > 0
          ? itemsSum
          : Number(o.subtotalQar || 0) || Math.max(0, totalQar + discountQar - deliveryFeeQar);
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
        subtotalQar,
        discountQar,
        deliveryFeeQar,
        totalQar,
        createdAt: o.createdAt.toISOString(),
        trackingNumber: o.trackingNumber,
        invoiceId: linkedInv?.id || null,
        invoiceNumber: linkedInv?.invoiceNumber || null,
        invoiceStatus: linkedInv?.status || null,
        invoicePaidAt: linkedInv?.paidAt ? linkedInv.paidAt.toISOString() : null,
        refundedAmountQar: Number(linkedInv?.refundedAmountQar || 0),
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

    if (
      ![
        'DISPATCH',
        'DELIVER',
        'COMPLETE_DELIVERY_PAYMENT',
        'SWITCH_PAYMENT',
        'CANCEL_RETURN',
        'MARK_COD_REFUSED',
      ].includes(actUpper)
    ) {
      return NextResponse.json({ error: 'Invalid online order action' }, { status: 400 });
    }

    if (actUpper === 'SWITCH_PAYMENT') {
      const targetRaw = String(paymentMethod || '').trim().toUpperCase();
      if (!targetRaw) {
        return NextResponse.json({ error: 'Target payment method is required' }, { status: 400 });
      }

      const switchRes = await prisma.$transaction(async (tx) => {
        const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);
        const ordRows = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT "id" FROM "Order" WHERE "id" = $1 FOR UPDATE`,
          orderId
        );
        if (ordRows.length === 0) throw new BusinessValidationError('Order not found.');

        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { invoice: { take: 1, orderBy: { createdAt: 'desc' } } },
        });
        if (!order) throw new BusinessValidationError('Order not found.');

        const stUp = (order.orderStatus || '').toUpperCase();
        if (['CANCELLED', 'REFUNDED', 'RTO'].includes(stUp)) {
          throw new BusinessValidationError(
            `Cannot change payment method on ${stUp} order ${order.orderNumber}.`
          );
        }

        const totalQar = Number(order.totalQar || 0);
        const oldPm = (order.paymentMethod || 'CASH').toUpperCase();
        const wasPaid = order.paymentStatus === 'PAID' || order.invoice?.[0]?.status === 'PAID';
        const now = new Date();

        // Determine cumulative prior Treasury impact from FinancialAuditLedger
        const ledRows = await tx.$queryRawUnsafe<{ cash: string; bank: string }[]>(
          `
          SELECT COALESCE(SUM("cashAmountQar"), 0)::text AS "cash",
                 COALESCE(SUM("bankAmountQar"), 0)::text AS "bank"
          FROM "FinancialAuditLedger"
          WHERE "referenceId" = $1 OR "referenceId" = $2
          `,
          order.orderNumber,
          order.id
        );
        let oldCash = Number(ledRows[0]?.cash || 0);
        let oldBank = Number(ledRows[0]?.bank || 0);

        if (Math.abs(oldCash) < 0.001 && Math.abs(oldBank) < 0.001 && (wasPaid || oldPm === 'SPLIT')) {
          if (oldPm === 'SPLIT') {
            const sp = extractSplitAmounts(order.paymentReference, totalQar);
            oldCash = sp.cash;
            oldBank = wasPaid ? sp.card : 0;
          } else if (['CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'DEBIT_CARD_QPAY', 'POS_CARD', 'APPLE_PAY', 'FAWRAN', 'ONLINE', 'ONLINE_CARD', 'BANK', 'BANK_TRANSFER', 'TRANSFER'].includes(oldPm)) {
            oldBank = wasPaid ? totalQar : 0;
          } else if (wasPaid && oldPm !== 'STORE_CREDIT' && !['SNOONU', 'TALABAT', 'RAFEEQ'].includes(oldPm)) {
            oldCash = totalQar;
          }
        }

        let newDbMethod = 'CASH_ON_DELIVERY';
        let newCashTarget = 0;
        const newBankTarget = 0;
        let splitCashVal = 0;
        let splitCardVal = 0;
        let newPayRef = cleanOptStr(paymentReference);
        let targetChan = 'PAY_ON_DELIVERY';

        let newOrderSource = order.orderSource;
        if (['CASH_ON_DELIVERY', 'COD', 'PAY_ON_DELIVERY'].includes(targetRaw)) {
          newDbMethod = 'CASH_ON_DELIVERY';
          targetChan = 'PAY_ON_DELIVERY';
          newPayRef = newPayRef || 'Cash on Delivery (COD)';
          if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes((order.orderSource || '').toUpperCase())) {
            newOrderSource =
              order.id.startsWith('ORD-SH-') || order.orderNumber.startsWith('SH-')
                ? 'SHOPIFY_ONLINE'
                : 'WHATSAPP';
          }
        } else if (targetRaw === 'CASH') {
          newDbMethod = 'CASH';
          targetChan = 'CASH';
          newCashTarget = totalQar;
          newPayRef = newPayRef || 'Cash (Cash Safe)';
          if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes((order.orderSource || '').toUpperCase())) {
            newOrderSource =
              order.id.startsWith('ORD-SH-') || order.orderNumber.startsWith('SH-')
                ? 'SHOPIFY_ONLINE'
                : 'WHATSAPP';
          }
        } else if (targetRaw === 'FAWRAN') {
          newDbMethod = 'FAWRAN';
          targetChan = 'BANK';
          newPayRef = newPayRef || 'FAWRAN (Pending Bank Settlement)';
          if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes((order.orderSource || '').toUpperCase())) {
            newOrderSource =
              order.id.startsWith('ORD-SH-') || order.orderNumber.startsWith('SH-')
                ? 'SHOPIFY_ONLINE'
                : 'WHATSAPP';
          }
        } else if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes(targetRaw)) {
          newDbMethod = targetRaw;
          targetChan = targetRaw;
          newOrderSource = targetRaw;
          newPayRef = newPayRef || `${targetRaw} Platform Delivery (Pending Settlement)`;
        } else if (['CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'DEBIT_CARD_QPAY', 'POS_CARD', 'APPLE_PAY', 'ONLINE_CARD', 'BANK', 'BANK_TRANSFER', 'TRANSFER'].includes(targetRaw)) {
          newDbMethod = targetRaw === 'CARD' ? 'CREDIT_CARD' : targetRaw;
          targetChan = 'BANK';
          newPayRef = newPayRef || `${newDbMethod} (Pending Bank Settlement)`;
          if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes((order.orderSource || '').toUpperCase())) {
            newOrderSource =
              order.id.startsWith('ORD-SH-') || order.orderNumber.startsWith('SH-')
                ? 'SHOPIFY_ONLINE'
                : 'WHATSAPP';
          }
        } else if (targetRaw === 'SPLIT') {
          newDbMethod = 'SPLIT';
          targetChan = 'SPLIT';
          splitCashVal = Math.max(0, Number(splitCashAmount ?? totalQar / 2));
          splitCardVal = Math.max(0, Number(splitCardAmount ?? totalQar - splitCashVal));
          if (Math.abs(splitCashVal + splitCardVal - totalQar) > 0.05) {
            throw new BusinessValidationError(
              `Split amounts (${splitCashVal.toFixed(2)} + ${splitCardVal.toFixed(2)}) must match order total ${totalQar.toFixed(2)} QAR.`
            );
          }
          newCashTarget = splitCashVal;
          newPayRef = `SPLIT: Cash ${splitCashVal.toFixed(2)} QAR + Card ${splitCardVal.toFixed(2)} QAR (Pending Bank Settlement)${
            newPayRef ? ` (${newPayRef})` : ''
          }`;
          if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes((order.orderSource || '').toUpperCase())) {
            newOrderSource =
              order.id.startsWith('ORD-SH-') || order.orderNumber.startsWith('SH-')
                ? 'SHOPIFY_ONLINE'
                : 'WHATSAPP';
          }
        } else {
          throw new BusinessValidationError(`Unsupported payment method '${targetRaw}' for online order switch.`);
        }

        const isTargetAggregator = ['SNOONU', 'TALABAT', 'RAFEEQ'].includes(newDbMethod);
        const isTargetBankDeferred = isPendingBankMethod(newDbMethod);
        const isTargetDeferred =
          isTargetAggregator ||
          newDbMethod === 'CASH_ON_DELIVERY' ||
          isTargetBankDeferred ||
          (newDbMethod === 'SPLIT' && splitCardVal > 0.005);
        const newPayStatus = isTargetDeferred ? 'PENDING' : 'PAID';
        const isDeliveredAlready = stUp === 'DELIVERED' || stUp === 'COMPLETED';
        const newInvStatus =
          isTargetAggregator
            ? 'PENDING_SETTLEMENT'
            : newDbMethod === 'CASH_ON_DELIVERY' && !isDeliveredAlready
            ? 'ISSUED'
            : isTargetDeferred
            ? 'PENDING_SETTLEMENT'
            : 'PAID';

        const cashShift = Math.round((newCashTarget - oldCash) * 100) / 100;
        const bankShift = Math.round((newBankTarget - oldBank) * 100) / 100;

        if (Math.abs(cashShift) > 0.009 || Math.abs(bankShift) > 0.009) {
          await applyTreasuryMutationInTx(tx, {
            txType: wasPaid ? 'PAYMENT_METHOD_CHANGE' : 'SALE_REVENUE',
            cashDelta: cashShift,
            bankDelta: bankShift,
            paymentChannel: targetChan,
            referenceType: 'ORDER',
            referenceId: order.orderNumber,
            operatorName: opName,
            notes: `Online Order Payment Switch ${order.orderNumber} (${oldPm} -> ${newDbMethod}, Bank ${
              bankShift >= 0 ? '+' : ''
            }${bankShift.toFixed(2)}, Cash ${cashShift >= 0 ? '+' : ''}${cashShift.toFixed(2)})${
              notes ? ` | ${notes}` : ''
            }`,
            timestamp: now,
          });
        }

        const updated = await tx.order.update({
          where: { id: order.id },
          data: {
            orderSource: newOrderSource,
            paymentMethod: newDbMethod,
            paymentStatus: newPayStatus,
            paymentReference: newPayRef,
            ...(notes ? { notes: order.notes ? `${order.notes} | ${notes}` : notes } : {}),
            updatedAt: now,
          },
        });

        await tx.invoice.updateMany({
          where: { orderId: order.id },
          data: {
            status: newInvStatus,
            paidAt: newInvStatus === 'PAID' ? now : null,
            updatedAt: now,
          },
        });

        await writeAuditLog(tx, {
          action: 'ONLINE_ORDER_PAYMENT_SWITCHED',
          userId: auth.session.userId,
          cashierName: opName,
          storeId,
          entityType: 'Order',
          entityId: order.orderNumber,
          details: `Switched ${order.orderNumber} payment: ${oldPm} -> ${newDbMethod} (Status: ${newInvStatus}, Bank shift: ${bankShift.toFixed(2)} QAR)`,
        });

        return updated;
      });

      return NextResponse.json({ success: true, action: actUpper, order: switchRes });
    }

    if (actUpper === 'CANCEL_RETURN' || actUpper === 'MARK_COD_REFUSED') {
      const isCodRefusal = actUpper === 'MARK_COD_REFUSED' || Boolean(body.isCodRefusal);
      const restockToInventory = body.restockToInventory ?? true;
      const condRaw = String(body.condition || (restockToInventory ? 'RESTOCKED' : 'DAMAGED'))
        .trim()
        .toUpperCase();
      const validCond: ReturnItemCondition = (
        ['RESTOCKED', 'NOT_AVAILABLE', 'DAMAGED', 'EXPIRED', 'DEFECTIVE'].includes(condRaw)
          ? condRaw
          : restockToInventory
          ? 'RESTOCKED'
          : 'DAMAGED'
      ) as ReturnItemCondition;

      const linkedInvoice = await prisma.invoice.findFirst({
        where: { orderId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true },
      });

      if (linkedInvoice && !['REFUNDED', 'CANCELLED'].includes(linkedInvoice.status)) {
        const refundRes = await processInvoiceRefund(
          {
            invoiceId: linkedInvoice.id,
            reason:
              cleanOptStr(body.reason) || (isCodRefusal ? 'COD_REFUSED_RTO' : 'ONLINE_RETURN'),
            customReason: cleanOptStr(notes) || undefined,
            refundDestination:
              (cleanOptStr(body.refundDestination) as RefundDestinationType | undefined) ||
              undefined,
            refundStock: restockToInventory,
            condition: validCond,
            cashSource: body.cashSource,
            isCodRefusal,
            managerPin: body.managerPin,
            itemsToReturn: Array.isArray(body.itemsToReturn) ? body.itemsToReturn : undefined,
          },
          auth.session
        );
        return NextResponse.json({
          success: true,
          action: actUpper,
          creditNoteNo: refundRes.creditNoteNo,
          returnNum: refundRes.returnNum,
          refundedAmountQar: refundRes.refundedAmountQar,
          destination: refundRes.destination,
          shopifySync: refundRes.shopifySync,
        });
      }

      // Fallback when online order has no active Invoice row yet (e.g. un-invoiced web/backorder order)
      let approverName = opName;
      if (!isAdminRole(auth.session.role)) {
        const pin = cleanOptStr(body.managerPin);
        if (!pin) {
          throw new BusinessValidationError(
            'Manager PIN is required for staff operators to cancel or return an online order.'
          );
        }
        const check = await verifyManagerPinOverride(pin);
        if (!check.ok || !check.manager) {
          throw new BusinessValidationError('Invalid Manager / Admin PIN override.');
        }
        approverName = `${opName} (Approved by ${check.manager.fullName})`;
      }

      const fallbackOutcome = await prisma.$transaction(async (tx) => {
        const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);
        const ordRows = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT "id" FROM "Order" WHERE "id" = $1 FOR UPDATE`,
          orderId
        );
        if (ordRows.length === 0) throw new BusinessValidationError('Order not found.');

        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            items: {
              include: {
                product: { select: { id: true, sku: true, titleEn: true, costPriceQar: true } },
              },
            },
          },
        });
        if (!order) throw new BusinessValidationError('Order not found.');
        if (['CANCELLED', 'REFUNDED', 'RTO'].includes((order.orderStatus || '').toUpperCase())) {
          throw new BusinessValidationError(`Order ${order.orderNumber} is already ${order.orderStatus}.`);
        }

        const now = new Date();
        let totalWriteOffLoss = 0;

        for (const it of order.items) {
          const allocated = it.allocatedBatchId || it.batchId;
          const remaining = Math.max(0, it.quantity - (it.returnedQuantity || 0));
          if (remaining <= 0) continue;

          if (!it.isBackorder && allocated && allocated !== 'NON_BATCHED') {
            if (restockToInventory) {
              await restoreStockInTx(tx, {
                productId: it.productId,
                storeId,
                quantity: remaining,
                batchId: allocated,
                power: it.power !== null ? String(it.power) : null,
                cylinder: it.cylinder !== null ? String(it.cylinder) : null,
                axis: it.axis,
              });
              await tx.stockAdjustment.create({
                data: {
                  id: `ADJ-RTO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
                  productId: it.productId,
                  storeId,
                  batchId: allocated,
                  systemQty: 0,
                  countedQty: 0,
                  deltaQty: remaining,
                  reason: isCodRefusal ? 'RTO' : 'ONLINE_RETURN',
                  note: `${actUpper} for ${order.orderNumber} (+${remaining}) by ${approverName}`,
                },
              });
            } else {
              const unitCost =
                Number(it.costPriceQar || 0) || Number(it.product?.costPriceQar || 0);
              const writeOffCost = Math.round(unitCost * remaining * 100) / 100;
              totalWriteOffLoss += writeOffCost;
              const writeoffReason =
                validCond === 'EXPIRED'
                  ? 'EXPIRED'
                  : validCond === 'DEFECTIVE'
                  ? 'DEFECTIVE_BATCH'
                  : 'DAMAGED_LEAKAGE';
              await tx.inventoryWriteOff.create({
                data: {
                  id: `WO-RTO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
                  productId: it.productId,
                  batchId: allocated,
                  power: it.power !== null ? String(it.power) : null,
                  cylinder: it.cylinder !== null ? String(it.cylinder) : null,
                  axis: it.axis,
                  quantity: remaining,
                  unitCostQar: unitCost,
                  totalLossQar: writeOffCost,
                  reason: writeoffReason,
                  notes: `${actUpper} non-restocked return for ${order.orderNumber} (${it.product?.titleEn || it.productId})`,
                  writtenOffBy: approverName,
                },
              });
            }
          }

          await tx.orderItem.update({
            where: { id: it.id },
            data: { returnedQuantity: it.quantity },
          });
        }

        if (totalWriteOffLoss > 0) {
          await applyTreasuryMutationInTx(tx, {
            txType: 'INVENTORY_WRITEOFF',
            cashDelta: 0,
            bankDelta: 0,
            profitImpactQar: -totalWriteOffLoss,
            paymentChannel: 'BANK',
            referenceType: 'ORDER_RETURN',
            referenceId: order.orderNumber,
            operatorName: approverName,
            notes: `Online ${actUpper} non-restocked write-off for ${order.orderNumber}: ${totalWriteOffLoss.toFixed(2)} QAR`,
          });
        }

        if (isCodRefusal) {
          let codCustId = order.userId || null;
          const cleanPhone = cleanOptStr(order.customerPhone);
          const normPhone = normalizeQatarPhone(cleanPhone);
          if (!codCustId && cleanPhone && normPhone.length >= 6) {
            const custRows = await tx.$queryRawUnsafe<{ id: string }[]>(
              `SELECT "id" FROM "Customer" WHERE "phone" = $1 OR regexp_replace("phone", '\\D', '', 'g') = $2 LIMIT 1 FOR UPDATE`,
              cleanPhone,
              normPhone
            );
            if (custRows.length > 0) codCustId = custRows[0].id;
          }
          if (codCustId) {
            const cust = await tx.customer.update({
              where: { id: codCustId },
              data: { codRefusalCount: { increment: 1 } },
            });
            if (cust.codRefusalCount >= 2 && !cust.isCodBlocked) {
              await tx.customer.update({
                where: { id: codCustId },
                data: {
                  isCodBlocked: true,
                  blockReason: `Auto-blocked after ${cust.codRefusalCount} refused COD deliveries (latest: ${order.orderNumber})`,
                },
              });
            }
          }
        }

        const updatedOrder = await tx.order.update({
          where: { id: order.id },
          data: {
            orderStatus: isCodRefusal ? 'RTO' : 'CANCELLED',
            paymentStatus: 'CANCELLED',
            hasInventoryDeficit: false,
            notes: order.notes
              ? `${order.notes} | ${actUpper}${notes ? `: ${notes}` : ''}`
              : `${actUpper}${notes ? `: ${notes}` : ''}`,
            updatedAt: now,
          },
        });

        await writeAuditLog(tx, {
          action: actUpper,
          userId: auth.session.userId,
          cashierName: approverName,
          storeId,
          entityType: 'Order',
          entityId: order.orderNumber,
          details: `${actUpper} for ${order.orderNumber} (Restock: ${restockToInventory ? 'Yes' : `No/${validCond}`})`,
        });

        return {
          order: updatedOrder,
          isShopify:
            (order.orderSource || '').toUpperCase().includes('SHOPIFY') ||
            order.id.startsWith('ORD-SH-') ||
            order.id.startsWith('SH-') ||
            order.orderNumber.startsWith('SH-'),
          shopifyRef: resolveShopifyOrderRef(order.id, order.orderNumber, order.paymentReference),
        };
      });

      let shopifySync = {
        attempted: false,
        synced: false,
        action: 'none',
        message: '',
      };

      if (fallbackOutcome.isShopify) {
        shopifySync.attempted = true;
        try {
          const shRes = await cancelOrRefundShopifyOrder(fallbackOutcome.shopifyRef, {
            reason: isCodRefusal ? 'declined' : 'customer',
            isFullRefund: true,
            restock: restockToInventory,
          });
          shopifySync = {
            attempted: true,
            synced: shRes.success,
            action: shRes.action,
            message: shRes.message || (shRes.success ? 'Updated in Shopify' : 'Shopify sync failed'),
          };
        } catch (err) {
          shopifySync = {
            attempted: true,
            synced: false,
            action: 'error',
            message: err instanceof Error ? err.message : String(err),
          };
          console.warn('[OnlineOrders] Shopify cancel warning:', err);
        }
      }

      return NextResponse.json({
        success: true,
        action: actUpper,
        order: fallbackOutcome.order,
        shopifySync,
      });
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
          newPayRef = `SPLIT COD: Cash ${cashCollected.toFixed(2)} QAR + Card ${bankCollected.toFixed(2)} QAR (Pending Bank Settlement)${paymentReference ? ` (${paymentReference})` : ''}`;
        } else if (payUp === 'FAWRAN') {
          channel = 'BANK';
          bankCollected = orderTotal;
          newPaymentMethod = 'FAWRAN';
          newPayRef = cleanOptStr(paymentReference) || 'Fawran Instant Bank Transfer (Pending Settlement)';
        } else if (['CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'DEBIT_CARD_QPAY', 'POS_CARD', 'APPLE_PAY', 'BANK', 'BANK_TRANSFER'].includes(payUp)) {
          channel = 'BANK';
          bankCollected = orderTotal;
          newPaymentMethod = payUp === 'DEBIT_CARD_QPAY' ? 'DEBIT_CARD_QPAY' : payUp === 'BANK' || payUp === 'BANK_TRANSFER' ? 'BANK' : 'CREDIT_CARD';
          newPayRef = cleanOptStr(paymentReference) || 'Delivery Terminal Payment (Pending Settlement)';
        } else {
          channel = 'CASH';
          cashCollected = orderTotal;
          newPaymentMethod = 'CASH';
          newPayRef = cleanOptStr(paymentReference) || 'Cash Collected on Delivery (Cash Safe)';
        }

        const hasPendingBankPart = bankCollected > 0.005;
        const totalProfit = order.items.reduce((s, it) => s + Number(it.grossProfitQar || 0), 0);

        // Cash collected on delivery posts immediately to Cash Safe; Card/Bank portions stay 0 in Bank until settled in Bank Settlement.
        if (cashCollected > 0) {
          const cashRatio = orderTotal > 0 ? cashCollected / orderTotal : 1;
          await applyTreasuryMutationInTx(tx, {
            txType: 'SALE_REVENUE',
            cashDelta: cashCollected,
            bankDelta: 0,
            profitImpactQar: Math.round(totalProfit * cashRatio * 100) / 100,
            paymentChannel: channel,
            referenceType: 'ORDER',
            referenceId: order.orderNumber,
            operatorName: opName,
            notes: `Delivery Cash Collected for ${order.orderNumber} (${newPaymentMethod}${hasPendingBankPart ? `, Card ${bankCollected.toFixed(2)} QAR Pending Settlement` : ''})${notes ? ` | ${notes}` : ''}`,
            timestamp: now,
          });
        }

        newPaymentStatus = hasPendingBankPart ? 'PENDING' : 'PAID';

        await tx.invoice.updateMany({
          where: { orderId: order.id },
          data: {
            status: hasPendingBankPart ? 'PENDING_SETTLEMENT' : 'PAID',
            paidAt: hasPendingBankPart ? null : now,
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

    // Automated customer notification (WhatsApp Cloud API + D7 SMS fallback)
    if (txOutcome.order.customerPhone) {
      try {
        await sendOrderStatusNotification({
          orderNumber: txOutcome.order.orderNumber,
          customerName: txOutcome.order.customerName,
          customerPhone: txOutcome.order.customerPhone,
          orderStatus: txOutcome.order.orderStatus,
          trackingNumber: txOutcome.order.trackingNumber,
        });
      } catch (notifyErr) {
        console.warn('[OnlineOrders] Non-fatal customer notification warning:', notifyErr);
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
