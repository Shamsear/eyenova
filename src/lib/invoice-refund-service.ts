import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import {
  ServerSessionUser,
  verifyManagerPinOverride,
  writeAuditLog,
} from '@/lib/server-auth';
import {
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  normalizeQatarPhone,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';
import { cancelOrRefundShopifyOrder } from '@/lib/shopify';

export interface RefundLineRequest {
  orderItemId?: string;
  productId: string;
  productTitle?: string;
  quantityToReturn: number;
  refundAmountQar: number;
  restockToInventory?: boolean;
  batchId?: string | null;
  power?: string | number | null;
  cylinder?: string | number | null;
  axis?: number | null;
}

export interface ProcessRefundRequest {
  invoiceId: string;
  reason?: string;
  customReason?: string;
  refundDestination?: 'STORE_CREDIT' | 'CASH' | 'BANK';
  refundStock?: boolean;
  managerPin?: string;
  itemsToReturn?: RefundLineRequest[];
}

export async function processInvoiceRefund(
  req: ProcessRefundRequest,
  session: ServerSessionUser
) {
  let approverName = session.fullName;
  if (!isAdminRole(session.role)) {
    const pin = cleanOptStr(req.managerPin);
    if (!pin) {
      throw new BusinessValidationError(
        'Manager PIN is required for staff operators to authorize a refund.'
      );
    }
    const check = await verifyManagerPinOverride(pin);
    if (!check.ok || !check.manager) {
      throw new BusinessValidationError('Invalid Manager / Admin PIN override.');
    }
    approverName = `${session.fullName} (Approved by ${check.manager.fullName})`;
  }

  const dest = String(req.refundDestination || 'STORE_CREDIT').toUpperCase();
  if (!['STORE_CREDIT', 'CASH', 'BANK'].includes(dest)) {
    throw new BusinessValidationError('Refund destination must be STORE_CREDIT, CASH, or BANK.');
  }

  const reason = cleanOptStr(req.reason) || 'CUSTOMER_RETURN';
  const customReason = cleanOptStr(req.customReason);
  const defaultRestock = req.refundStock ?? true;

  const result = await prisma.$transaction(async (tx) => {
    const storeId = await resolveActiveStoreId(tx, session.activeStoreId);

    const invRows = await tx.$queryRawUnsafe<
      {
        id: string;
        orderId: string | null;
        invoiceNumber: string;
        status: string;
        totalQar: string;
        refundedAmountQar: string;
        customerName: string;
        customerPhone: string;
      }[]
    >(
      `
      SELECT "id", "orderId", "invoiceNumber", "status", COALESCE("totalQar", 0)::text AS "totalQar",
             COALESCE("refundedAmountQar", 0.00)::text AS "refundedAmountQar",
             "customerName", "customerPhone"
      FROM "Invoice"
      WHERE "id" = $1
      FOR UPDATE
      `,
      req.invoiceId
    );

    if (invRows.length === 0) {
      throw new BusinessValidationError('Invoice not found.');
    }

    const inv = invRows[0];
    if (inv.status === 'REFUNDED' || inv.status === 'CANCELLED') {
      throw new BusinessValidationError(`Invoice '${inv.invoiceNumber}' is already ${inv.status}.`);
    }

    const orderItems = inv.orderId
      ? await tx.orderItem.findMany({ where: { orderId: inv.orderId } })
      : [];
    const orderRecord = inv.orderId
      ? await tx.order.findUnique({ where: { id: inv.orderId } })
      : null;

    const totalPaid = Number(inv.totalQar || 0);
    const alreadyRefunded = Number(inv.refundedAmountQar || 0);
    const maxRefundable = Math.max(0, Math.round((totalPaid - alreadyRefunded) * 100) / 100);

    let activeItems: RefundLineRequest[] = (req.itemsToReturn || []).filter(
      (i) => Number(i.quantityToReturn) > 0
    );

    // Full invoice refund fallback if itemized list was omitted
    if (activeItems.length === 0 && orderItems.length > 0 && maxRefundable > 0) {
      const itemsSubtotal = orderItems.reduce((s, oi) => s + Number(oi.totalPriceQar || 0), 0);
      activeItems = orderItems.map((oi, idx) => {
        const ratio = itemsSubtotal > 0 ? Number(oi.totalPriceQar || 0) / itemsSubtotal : 1 / orderItems.length;
        const share =
          idx === orderItems.length - 1
            ? Math.max(
                0,
                Math.round(
                  (maxRefundable -
                    orderItems
                      .slice(0, idx)
                      .reduce(
                        (prev, p) =>
                          prev +
                          Math.round(
                            maxRefundable *
                              (itemsSubtotal > 0 ? Number(p.totalPriceQar || 0) / itemsSubtotal : 1 / orderItems.length) *
                              100
                          ) /
                            100,
                        0
                      )) *
                    100
                ) / 100
              )
            : Math.round(maxRefundable * ratio * 100) / 100;

        return {
          orderItemId: oi.id,
          productId: oi.productId,
          quantityToReturn: oi.quantity,
          refundAmountQar: share,
          restockToInventory: defaultRestock,
          batchId: oi.allocatedBatchId || oi.batchId,
          power: oi.power !== null ? String(oi.power) : null,
          cylinder: oi.cylinder !== null ? String(oi.cylinder) : null,
          axis: oi.axis,
        };
      });
    }

    const totalReturnRefund =
      activeItems.length > 0
        ? Math.round(activeItems.reduce((s, i) => s + Math.max(0, Number(i.refundAmountQar || 0)), 0) * 100) / 100
        : maxRefundable;

    if (totalReturnRefund <= 0 || totalReturnRefund > maxRefundable + 0.01) {
      throw new BusinessValidationError(
        `Refund amount ${totalReturnRefund.toFixed(2)} QAR exceeds refundable balance ${maxRefundable.toFixed(2)} QAR.`
      );
    }

    const now = new Date();
    const returnNum = `RET-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()
      .slice(0, 5)}`;
    const returnId = crypto.randomUUID();

    if (inv.orderId) {
      await tx.$executeRawUnsafe(
        `
        INSERT INTO "OrderReturn"
          ("id", "returnNum", "orderId", "storeId", "reason", "customReason", "status", "refundAmount", "notes", "processedBy", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, 'COMPLETED', $7, $8, $9, now(), now())
        `,
        returnId,
        returnNum,
        inv.orderId,
        storeId,
        reason,
        customReason,
        totalReturnRefund,
        `Return for Invoice #${inv.invoiceNumber} via ${dest}${customReason ? ` (${customReason})` : ''}`,
        approverName
      );

      for (const item of activeItems) {
        const matchedOi = item.orderItemId
          ? orderItems.find((o) => o.id === item.orderItemId)
          : orderItems.find((o) => o.productId === item.productId);

        const maxQty = matchedOi ? matchedOi.quantity : item.quantityToReturn;
        if (item.quantityToReturn > maxQty) {
          throw new BusinessValidationError(
            `Return quantity (${item.quantityToReturn}) exceeds purchased quantity (${maxQty}).`
          );
        }

        await tx.orderReturnItem.create({
          data: {
            id: crypto.randomUUID(),
            returnId,
            productId: item.productId,
            quantity: item.quantityToReturn,
            refundPrice: item.refundAmountQar,
          },
        });

        const shouldRestock = item.restockToInventory ?? defaultRestock;
        if (shouldRestock && (!matchedOi || !matchedOi.isBackorder)) {
          await restoreStockInTx(tx, {
            productId: item.productId,
            storeId,
            batchId: item.batchId ?? matchedOi?.allocatedBatchId ?? matchedOi?.batchId ?? null,
            quantity: item.quantityToReturn,
            power: item.power !== undefined && item.power !== null ? String(item.power) : matchedOi?.power !== null && matchedOi?.power !== undefined ? String(matchedOi.power) : null,
            cylinder: item.cylinder !== undefined && item.cylinder !== null ? String(item.cylinder) : matchedOi?.cylinder !== null && matchedOi?.cylinder !== undefined ? String(matchedOi.cylinder) : null,
            axis: item.axis ?? matchedOi?.axis ?? null,
            costPriceQar: Number(matchedOi?.costPriceQar || 0),
            isFoc: Boolean(matchedOi?.isFoc),
            restockBatchPrefix: 'RET',
          });
        }
      }
    }

    const newTotalRefunded = Math.round((alreadyRefunded + totalReturnRefund) * 100) / 100;
    const isFullRefund = newTotalRefunded + 0.01 >= totalPaid;
    const newInvoiceStatus = isFullRefund ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

    const updatedInvoice = await tx.invoice.update({
      where: { id: inv.id },
      data: {
        status: newInvoiceStatus,
        refundedAmountQar: newTotalRefunded,
        updatedAt: now,
      },
    });

    if (inv.orderId) {
      await tx.order.update({
        where: { id: inv.orderId },
        data: {
          ...(isFullRefund ? { orderStatus: 'CANCELLED', paymentStatus: 'REFUNDED' } : { paymentStatus: 'PARTIALLY_REFUNDED' }),
          updatedAt: now,
        },
      });
    }

    // Refund Destination Accounting (skip Treasury deduction if order was never paid — e.g. unpaid PENDING_SETTLEMENT / ISSUED COD)
    const wasPaid = orderRecord ? orderRecord.paymentStatus === 'PAID' || inv.status === 'PAID' || inv.status === 'PARTIALLY_REFUNDED' : true;

    if (dest === 'STORE_CREDIT') {
      let customerId = orderRecord?.userId || null;
      const cleanPhone = cleanOptStr(inv.customerPhone);
      const normPhone = normalizeQatarPhone(cleanPhone);

      if (!customerId && cleanPhone && normPhone.length >= 6) {
        const existing = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT "id" FROM "Customer" WHERE "phone" = $1 OR regexp_replace("phone", '\\D', '', 'g') = $2 LIMIT 1 FOR UPDATE`,
          cleanPhone,
          normPhone
        );
        if (existing.length > 0) customerId = existing[0].id;
      }

      if (!customerId) {
        const createdCust = await tx.customer.create({
          data: {
            id: `CUST_${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
            phone: cleanPhone && cleanPhone !== '—' ? cleanPhone : `9740000${Date.now().toString().slice(-4)}`,
            fullName: inv.customerName || 'Customer',
            storeCreditQar: totalReturnRefund,
          },
        });
        customerId = createdCust.id;
      } else {
        await tx.customer.update({
          where: { id: customerId },
          data: { storeCreditQar: { increment: totalReturnRefund } },
        });
      }

      await applyTreasuryMutationInTx(tx, {
        txType: 'REFUND',
        cashDelta: 0,
        bankDelta: 0,
        profitImpactQar: -totalReturnRefund,
        paymentChannel: 'STORE_CREDIT',
        referenceType: 'INVOICE',
        referenceId: inv.id,
        operatorName: approverName,
        notes: `Store Credit Issued: Return #${returnNum} for Invoice ${inv.invoiceNumber} (+${totalReturnRefund.toFixed(2)} QAR credit)`,
      });
    } else if (wasPaid) {
      const isCash = dest === 'CASH';
      await applyTreasuryMutationInTx(tx, {
        txType: 'REFUND',
        cashDelta: isCash ? -totalReturnRefund : 0,
        bankDelta: isCash ? 0 : -totalReturnRefund,
        profitImpactQar: -totalReturnRefund,
        paymentChannel: isCash ? 'CASH' : 'BANK',
        referenceType: 'INVOICE',
        referenceId: inv.id,
        operatorName: approverName,
        notes: `Return #${returnNum} for Invoice ${inv.invoiceNumber} - Refunded ${totalReturnRefund.toFixed(2)} QAR from ${isCash ? 'Cash Safe/Drawer' : 'Corporate Bank'}`,
        enforceSufficiency: true,
      });
    }

    await writeAuditLog(tx, {
      action: isFullRefund ? 'INVOICE_REFUNDED' : 'INVOICE_PARTIAL_REFUND',
      userId: session.userId,
      cashierName: approverName,
      storeId,
      entityType: 'Invoice',
      entityId: inv.invoiceNumber,
      details: `Return ${returnNum} (${dest}): ${totalReturnRefund.toFixed(2)} QAR refunded across ${activeItems.length} item(s). Reason: ${reason}`,
    });

    return {
      invoice: updatedInvoice,
      returnNum,
      returnId,
      refundedAmountQar: totalReturnRefund,
      totalRefundedQar: newTotalRefunded,
      destination: dest,
      orderId: inv.orderId,
    };
  });

  if (
    result.orderId &&
    (result.orderId.startsWith('ORD-SH-') || result.orderId.startsWith('SH-'))
  ) {
    try {
      await cancelOrRefundShopifyOrder(result.orderId, reason);
    } catch (err) {
      console.warn('[Refund Service] Shopify cancel/refund warning:', err);
    }
  }

  return result;
}
