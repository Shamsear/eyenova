import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin, writeAuditLog } from '@/lib/server-auth';
import { rebalanceFinancialAuditLedgerInTx } from '@/lib/finance-helpers';
import {
  allocateAndDeductFefoBatchesInTx,
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  isDeferredCodMethod,
  isPendingBankMethod,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';

function computeTargetDistribution(
  method: string,
  total: number,
  paymentReference?: string | null,
  splitCashArg?: number,
  splitCardArg?: number
): { channel: string; cash: number; bank: number } {
  const up = (method || 'CASH').trim().toUpperCase();
  if (['SNOONU', 'TALABAT', 'RAFEEQ', 'AGGREGATOR', 'CASH_ON_DELIVERY', 'COD', 'PAY_ON_DELIVERY', 'STORE_CREDIT'].includes(up)) {
    return { channel: up === 'CASH_ON_DELIVERY' ? 'PAY_ON_DELIVERY' : up, cash: 0, bank: 0 };
  }
  if (up === 'SPLIT') {
    let cash = typeof splitCashArg === 'number' ? splitCashArg : NaN;
    let card = typeof splitCardArg === 'number' ? splitCardArg : NaN;
    if (Number.isNaN(cash) && paymentReference) {
      const m = paymentReference.match(/Cash\s+([\d.]+).*?Card\s+([\d.]+)/i);
      if (m) {
        cash = parseFloat(m[1]);
        card = parseFloat(m[2]);
      }
    }
    if (Number.isNaN(cash)) cash = Math.round((total / 2) * 100) / 100;
    if (Number.isNaN(card)) card = Math.max(0, Math.round((total - cash) * 100) / 100);
    return { channel: 'SPLIT', cash, bank: card };
  }
  if (['CARD', 'CREDIT_CARD', 'DEBIT_CARD_QPAY', 'APPLE_PAY', 'FAWRAN', 'ONLINE', 'ONLINE_CARD', 'BANK', 'TRANSFER'].includes(up)) {
    return { channel: 'BANK', cash: 0, bank: total };
  }
  return { channel: 'CASH', cash: total, bank: 0 };
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await params;
    const body = await req.json();

    const {
      customerName,
      customerPhone,
      status,
      subtotalQar,
      discountQar,
      taxTotalQar,
      deliveryFeeQar,
      totalQar,
      salespersonName,
      issuedAt,
      customerEmail,
      paymentMethod,
      paymentReference,
      orderSource,
      channel,
      notes,
      items,
      splitCashAmount,
      splitCardAmount,
    } = body;

    const result = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);

      const invRows = await tx.$queryRawUnsafe<
        {
          id: string;
          invoiceNumber: string;
          orderId: string | null;
          status: string;
          totalQar: string;
          refundedAmountQar: string;
          paidAt: Date | null;
        }[]
      >(
        `
        SELECT "id", "invoiceNumber", "orderId", "status", COALESCE("totalQar", 0)::text AS "totalQar",
               COALESCE("refundedAmountQar", 0.00)::text AS "refundedAmountQar", "paidAt"
        FROM "Invoice"
        WHERE "id" = $1
        FOR UPDATE
        `,
        id
      );

      if (invRows.length === 0) throw new BusinessValidationError('Invoice not found.');
      const inv = invRows[0];

      if (['REFUNDED', 'CANCELLED', 'VOIDED'].includes(inv.status.toUpperCase())) {
        throw new BusinessValidationError(
          `Cannot edit ${inv.status} invoice '${inv.invoiceNumber}'.`
        );
      }

      if (status && ['REFUNDED', 'CANCELLED', 'VOIDED', 'PARTIALLY_REFUNDED'].includes(String(status).toUpperCase())) {
        throw new BusinessValidationError(
          'Use the Refund workflow rather than directly editing invoice status to REFUNDED/CANCELLED.'
        );
      }

      const oldOrder = inv.orderId
        ? await tx.order.findUnique({ where: { id: inv.orderId }, include: { items: true } })
        : null;

      if (
        oldOrder &&
        ['TALABAT', 'SNOONU', 'RAFEEQ'].includes((oldOrder.orderSource || '').toUpperCase()) &&
        inv.status === 'PAID'
      ) {
        throw new BusinessValidationError(
          `Invoice '${inv.invoiceNumber}' is an already-settled aggregator payout and cannot be altered.`
        );
      }

      const effectiveSource = String(orderSource || channel || oldOrder?.orderSource || 'IN_STORE_POS').toUpperCase();
      const effectivePayment = String(paymentMethod || oldOrder?.paymentMethod || 'CASH').toUpperCase();
      const effectivePayRef = paymentReference !== undefined ? cleanOptStr(paymentReference) : oldOrder?.paymentReference;
      const isAggregator =
        ['SNOONU', 'TALABAT', 'RAFEEQ'].includes(effectiveSource) ||
        ['SNOONU', 'TALABAT', 'RAFEEQ'].includes(effectivePayment);
      const isOnline =
        ['WHATSAPP', 'WEBSITE', 'SHOPIFY_ONLINE'].includes(effectiveSource) ||
        ['WHATSAPP', 'WEBSITE'].includes(effectivePayment);
      const isPendingBank = !isAggregator && isPendingBankMethod(effectivePayment, effectivePayRef);
      const isDeferredCod = !isAggregator && isDeferredCodMethod(effectivePayment);
      const methodChangedToPendingBank =
        isPendingBank && oldOrder && effectivePayment !== (oldOrder.paymentMethod || '').toUpperCase();
      const wasHistoricallySettledBank =
        isPendingBank &&
        oldOrder?.paymentStatus === 'PAID' &&
        inv.status === 'PAID' &&
        inv.paidAt !== null;
      const wasHistoricallySettledCod =
        isDeferredCod &&
        oldOrder?.paymentStatus === 'PAID' &&
        inv.status === 'PAID' &&
        inv.paidAt !== null;

      const newTotal = totalQar !== undefined ? Number(totalQar) : Number(inv.totalQar || 0);
      if (!Number.isFinite(newTotal) || newTotal < 0) {
        throw new BusinessValidationError('Total amount cannot be negative.');
      }

      const invoiceData: Record<string, unknown> = { updatedAt: new Date() };
      if (customerName !== undefined) invoiceData.customerName = String(customerName).trim() || 'Walk-in Customer';
      if (customerPhone !== undefined) invoiceData.customerPhone = String(customerPhone).trim() || '—';
      if (subtotalQar !== undefined) invoiceData.subtotalQar = Number(subtotalQar);
      if (discountQar !== undefined) invoiceData.discountQar = Number(discountQar);
      if (taxTotalQar !== undefined) invoiceData.taxTotalQar = Number(taxTotalQar);
      if (deliveryFeeQar !== undefined) invoiceData.deliveryFeeQar = Number(deliveryFeeQar);
      if (totalQar !== undefined) invoiceData.totalQar = newTotal;
      if (salespersonName !== undefined) invoiceData.salespersonName = cleanOptStr(salespersonName) || 'Cashier';

      let parsedDate: Date | null = null;
      if (issuedAt !== undefined && issuedAt !== null && issuedAt !== '') {
        const d = new Date(issuedAt);
        if (Number.isNaN(d.getTime())) {
          throw new BusinessValidationError('Invalid invoice date.');
        }
        parsedDate = d;
        invoiceData.issuedAt = parsedDate;
        invoiceData.createdAt = parsedDate;
      }

      const requestedStatus = status ? String(status).toUpperCase() : null;
      if (isPendingBank && !wasHistoricallySettledBank && requestedStatus === 'PAID') {
        throw new BusinessValidationError(
          'Pending Card / Bank invoices settle via Bank Settlement (cannot flip directly to PAID here).'
        );
      }
      if (isDeferredCod && !wasHistoricallySettledCod && requestedStatus === 'PAID') {
        throw new BusinessValidationError(
          'Pending COD invoices must be collected via Collect COD Delivery (cannot flip directly to PAID here).'
        );
      }
      const targetInvStatus =
        isAggregator || methodChangedToPendingBank || (isPendingBank && !wasHistoricallySettledBank && requestedStatus !== 'PAID')
          ? 'PENDING_SETTLEMENT'
          : isDeferredCod && !wasHistoricallySettledCod
          ? 'ISSUED'
          : requestedStatus || inv.status;
      invoiceData.status = targetInvStatus;
      if (targetInvStatus === 'PENDING_SETTLEMENT') {
        invoiceData.paidAt = null;
      } else if (targetInvStatus === 'PAID') {
        invoiceData.paidAt = parsedDate || inv.paidAt || new Date();
      }

      if (inv.orderId && oldOrder) {
        const orderData: Record<string, unknown> = { updatedAt: new Date() };
        if (parsedDate) orderData.createdAt = parsedDate;
        if (customerName !== undefined) orderData.customerName = invoiceData.customerName;
        if (customerPhone !== undefined) orderData.customerPhone = invoiceData.customerPhone;
        if (customerEmail !== undefined) {
          const cleaned = typeof customerEmail === 'string' ? customerEmail.trim() : '';
          orderData.customerEmail =
            !cleaned || cleaned === '—' || cleaned === '-' || cleaned.toLowerCase() === 'n/a'
              ? null
              : cleaned;
        }
        if (salespersonName !== undefined) orderData.salespersonName = invoiceData.salespersonName;
        if (paymentReference !== undefined) orderData.paymentReference = cleanOptStr(paymentReference);
        if (notes !== undefined) orderData.notes = cleanOptStr(notes);
        if (subtotalQar !== undefined) orderData.subtotalQar = Number(subtotalQar);
        if (discountQar !== undefined) orderData.discountQar = Number(discountQar);
        if (deliveryFeeQar !== undefined) orderData.deliveryFeeQar = Number(deliveryFeeQar);
        if (totalQar !== undefined) orderData.totalQar = newTotal;

        orderData.orderSource = effectiveSource;
        orderData.paymentMethod = effectivePayment;
        orderData.fulfillmentType = isAggregator || isOnline ? 'HOME_DELIVERY' : 'IN_STORE_TAKEOUT';

        if (targetInvStatus === 'PAID') {
          orderData.paymentStatus = 'PAID';
          orderData.orderStatus = oldOrder.orderStatus === 'DELIVERED' ? 'DELIVERED' : 'CONFIRMED';
        } else if (targetInvStatus === 'PENDING_SETTLEMENT') {
          orderData.paymentStatus = 'PENDING';
          orderData.orderStatus = isAggregator ? 'OUT_FOR_DELIVERY' : oldOrder.orderStatus || 'CONFIRMED';
        } else {
          orderData.paymentStatus = 'PENDING';
        }

        // Reconcile item quantity changes against shelf batches atomically!
        if (Array.isArray(items)) {
          for (const itemEdit of items) {
            if (!itemEdit?.id) continue;
            const existingItem = oldOrder.items.find((oi) => oi.id === itemEdit.id);
            if (!existingItem) continue;

            const newQty = parseInt(String(itemEdit.quantity), 10);
            const newUnit = Number(itemEdit.unitPrice);
            const newLineTotal = Number(itemEdit.total ?? newQty * newUnit);
            if (!Number.isFinite(newQty) || newQty <= 0) {
              throw new BusinessValidationError('Line item quantity must be at least 1.');
            }
            if (!Number.isFinite(newUnit) || newUnit < 0) {
              throw new BusinessValidationError('Line item unit price cannot be negative.');
            }

            const qtyDelta = newQty - existingItem.quantity;
            if (qtyDelta > 0 && !existingItem.isBackorder) {
              const alloc = await allocateAndDeductFefoBatchesInTx(tx, {
                productId: existingItem.productId,
                storeId,
                quantity: qtyDelta,
                isContactLensOrder: existingItem.isContactLensOrder,
                isPlano: existingItem.isPlano,
                power: existingItem.power !== null ? String(existingItem.power) : null,
                cylinder: existingItem.cylinder !== null ? String(existingItem.cylinder) : null,
                axis: existingItem.axis,
                explicitBatchId: existingItem.allocatedBatchId || existingItem.batchId,
              });
              if (alloc.totalAllocated < qtyDelta) {
                throw new BusinessValidationError(
                  `Insufficient shelf stock to increase item quantity by ${qtyDelta}. Use Edit in POS if substituting powers.`
                );
              }
            } else if (qtyDelta < 0 && !existingItem.isBackorder) {
              await restoreStockInTx(tx, {
                productId: existingItem.productId,
                storeId,
                batchId: existingItem.allocatedBatchId || existingItem.batchId,
                quantity: Math.abs(qtyDelta),
                power: existingItem.power !== null ? String(existingItem.power) : null,
                cylinder: existingItem.cylinder !== null ? String(existingItem.cylinder) : null,
                axis: existingItem.axis,
                costPriceQar: Number(existingItem.costPriceQar || 0),
                isFoc: Boolean(existingItem.isFoc),
                restockBatchPrefix: 'EDIT',
              });
            }

            const grossProfit = Math.round((newLineTotal - Number(existingItem.costPriceQar || 0) * newQty) * 100) / 100;
            await tx.orderItem.update({
              where: { id: existingItem.id },
              data: {
                quantity: newQty,
                unitPriceQar: newUnit,
                totalPriceQar: newLineTotal,
                grossProfitQar: grossProfit,
                ...(parsedDate ? { createdAt: parsedDate } : {}),
              },
            });
          }
        } else if (parsedDate) {
          await tx.orderItem.updateMany({
            where: { orderId: inv.orderId },
            data: { createdAt: parsedDate },
          });
        }

        await tx.order.update({ where: { id: inv.orderId }, data: orderData });

        // Reconcile Treasury Cash/Bank distribution if paid status or payment method or total changed
        const wasPaid = oldOrder.paymentStatus === 'PAID' || inv.status === 'PAID';
        const isNowPaid = targetInvStatus === 'PAID';
        const hasSplitCashCollected = targetInvStatus === 'PENDING_SETTLEMENT' && effectivePayment === 'SPLIT';

        if (wasPaid || isNowPaid || hasSplitCashCollected) {
          let oldCash = 0;
          let oldBank = 0;
          if (wasPaid || oldOrder.paymentMethod === 'SPLIT') {
            const ledRows = await tx.$queryRawUnsafe<{ cash: string; bank: string }[]>(
              `
              SELECT COALESCE(SUM("cashAmountQar"), 0)::text AS "cash", COALESCE(SUM("bankAmountQar"), 0)::text AS "bank"
              FROM "FinancialAuditLedger"
              WHERE "referenceId" = $1 OR "referenceId" = $2 OR "referenceId" = $3
              `,
              oldOrder.orderNumber,
              oldOrder.id,
              inv.id
            );
            const ledCash = Number(ledRows[0]?.cash || 0);
            const ledBank = Number(ledRows[0]?.bank || 0);
            if (Math.abs(ledCash) > 0.001 || Math.abs(ledBank) > 0.001) {
              oldCash = ledCash;
              oldBank = ledBank;
            } else if (wasPaid) {
              const fallback = computeTargetDistribution(
                oldOrder.paymentMethod || 'CASH',
                Number(oldOrder.totalQar || inv.totalQar || 0),
                oldOrder.paymentReference
              );
              oldCash = fallback.cash;
              oldBank = fallback.bank;
            }
          }

          let targetDist: { channel: string; cash: number; bank: number };
          if (isNowPaid) {
            targetDist = computeTargetDistribution(
              effectivePayment,
              newTotal,
              effectivePayRef,
              splitCashAmount !== undefined ? Number(splitCashAmount) : undefined,
              splitCardAmount !== undefined ? Number(splitCardAmount) : undefined
            );
          } else if (hasSplitCashCollected) {
            const splitDist = computeTargetDistribution(
              'SPLIT',
              newTotal,
              effectivePayRef,
              splitCashAmount !== undefined ? Number(splitCashAmount) : undefined,
              splitCardAmount !== undefined ? Number(splitCardAmount) : undefined
            );
            targetDist = { channel: 'SPLIT', cash: splitDist.cash, bank: 0 };
          } else {
            targetDist = { channel: 'PENDING', cash: 0, bank: 0 };
          }

          const cashShift = Math.round((targetDist.cash - oldCash) * 100) / 100;
          const bankShift = Math.round((targetDist.bank - oldBank) * 100) / 100;

          if (Math.abs(cashShift) > 0.009 || Math.abs(bankShift) > 0.009) {
            await applyTreasuryMutationInTx(tx, {
              txType: wasPaid ? 'PAYMENT_METHOD_CHANGE' : 'SALE_REVENUE',
              cashDelta: cashShift,
              bankDelta: bankShift,
              paymentChannel: targetDist.channel,
              referenceType: 'ORDER',
              referenceId: oldOrder.orderNumber || inv.invoiceNumber,
              operatorName: auth.session.fullName,
              notes: `Invoice Edit ${inv.invoiceNumber} (${oldOrder.paymentMethod}->${effectivePayment}, Cash ${cashShift >= 0 ? '+' : ''}${cashShift.toFixed(2)}, Bank ${bankShift >= 0 ? '+' : ''}${bankShift.toFixed(2)})`,
              timestamp: parsedDate || new Date(),
            });
          }
        }

        if (parsedDate && oldOrder.orderNumber) {
          await tx.financialAuditLedger.updateMany({
            where: {
              OR: [
                { referenceId: oldOrder.orderNumber },
                { notes: { contains: oldOrder.orderNumber } },
              ],
            },
            data: { timestamp: parsedDate },
          });
          await rebalanceFinancialAuditLedgerInTx(tx);
        }
      }

      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data: invoiceData,
        include: {
          order: {
            include: {
              items: {
                include: {
                  product: { select: { titleEn: true, titleAr: true, sku: true, brandName: true } },
                },
              },
            },
          },
        },
      });

      await writeAuditLog(tx, {
        action: 'INVOICE_EDITED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId,
        entityType: 'Invoice',
        entityId: updatedInvoice.invoiceNumber,
        details: `Edited invoice ${updatedInvoice.invoiceNumber} (Payment: ${effectivePayment}, Status: ${targetInvStatus}, Total: ${newTotal.toFixed(2)} QAR)`,
      });

      const formattedItems = (updatedInvoice.order?.items || []).map((i) => ({
        id: i.id,
        productId: i.productId,
        name: i.product?.titleEn || 'Product Item',
        nameAr: i.product?.titleAr || null,
        specs: i.addPower || (i.power ? `PWR: ${i.power}` : '') || '',
        quantity: i.quantity,
        unitPrice: Number(i.unitPriceQar),
        total: Number(i.totalPriceQar),
      }));

      return {
        id: updatedInvoice.id,
        invoiceNumber: updatedInvoice.invoiceNumber,
        orderNumber: updatedInvoice.order?.orderNumber || '—',
        customerName: updatedInvoice.customerName,
        customerPhone: updatedInvoice.customerPhone || '—',
        customerEmail: updatedInvoice.order?.customerEmail || '',
        status: updatedInvoice.status,
        subtotalQar: Number(updatedInvoice.subtotalQar),
        discountQar: Number(updatedInvoice.discountQar),
        taxTotalQar: Number(updatedInvoice.taxTotalQar),
        deliveryFeeQar: Number(updatedInvoice.deliveryFeeQar),
        totalQar: Number(updatedInvoice.totalQar),
        issuedAt: updatedInvoice.issuedAt ? updatedInvoice.issuedAt.toISOString() : null,
        createdAt: updatedInvoice.createdAt.toISOString(),
        salespersonName: updatedInvoice.salespersonName || 'Cashier',
        paymentMethod: updatedInvoice.order?.paymentMethod || 'CASH',
        paymentReference: updatedInvoice.order?.paymentReference || null,
        channel: updatedInvoice.order?.orderSource || 'IN_STORE_POS',
        orderSource: updatedInvoice.order?.orderSource || 'IN_STORE_POS',
        itemsCount: formattedItems.length,
        items: formattedItems,
      };
    });

    return NextResponse.json({ success: true, invoice: result });
  } catch (err: unknown) {
    if (err instanceof BusinessValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error('PATCH /api/invoices/[id]:', err);
    const message = err instanceof Error ? err.message : 'Failed to update invoice';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await params;

    const deleted = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);

      const invRows = await tx.$queryRawUnsafe<
        { id: string; orderId: string | null; invoiceNumber: string; status: string; refundedAmountQar: string }[]
      >(
        `SELECT "id", "orderId", "invoiceNumber", "status", COALESCE("refundedAmountQar", 0)::text AS "refundedAmountQar" FROM "Invoice" WHERE "id" = $1 FOR UPDATE`,
        id
      );

      if (invRows.length === 0) {
        throw new BusinessValidationError('Invoice not found.');
      }

      const inv = invRows[0];
      const stUpper = (inv.status || '').toUpperCase();
      const refundedAmt = Number(inv.refundedAmountQar || 0);

      if (['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(stUpper) || refundedAmt > 0) {
        throw new BusinessValidationError(
          `Cannot delete invoice '${inv.invoiceNumber}' (status: ${stUpper}, refunded: ${refundedAmt.toFixed(2)} QAR). Process a refund/void instead so Treasury & audit ledgers stay balanced.`
        );
      }

      let orderNumber = '';
      if (inv.orderId) {
        const ordRows = await tx.$queryRawUnsafe<
          { id: string; orderNumber: string; orderStatus: string; paymentStatus: string }[]
        >(
          `SELECT "id", "orderNumber", "orderStatus", "paymentStatus" FROM "Order" WHERE "id" = $1 FOR UPDATE`,
          inv.orderId
        );
        if (ordRows.length > 0) {
          const ord = ordRows[0];
          orderNumber = ord.orderNumber;
          if (ord.paymentStatus.toUpperCase() === 'PAID') {
            throw new BusinessValidationError(
              `Cannot delete invoice '${inv.invoiceNumber}': order '${orderNumber}' is marked PAID.`
            );
          }
          if (['OUT_FOR_DELIVERY', 'SHIPPED', 'DELIVERED', 'COMPLETED'].includes(ord.orderStatus.toUpperCase())) {
            throw new BusinessValidationError(
              `Cannot delete invoice '${inv.invoiceNumber}': order '${orderNumber}' has status '${ord.orderStatus}'.`
            );
          }
        }

        const retCount = await tx.orderReturn.count({ where: { orderId: inv.orderId } });
        if (retCount > 0) {
          throw new BusinessValidationError(
            `Cannot delete invoice '${inv.invoiceNumber}': ${retCount} return record(s) reference this order.`
          );
        }
      }

      const ledgerCount = await tx.financialAuditLedger.count({
        where: {
          referenceId: {
            in: [inv.id, inv.invoiceNumber, ...(inv.orderId ? [inv.orderId] : []), ...(orderNumber ? [orderNumber] : [])],
          },
        },
      });
      if (ledgerCount > 0) {
        throw new BusinessValidationError(
          `Cannot delete invoice '${inv.invoiceNumber}': ${ledgerCount} Financial Audit Ledger entry/entries reference this sale.`
        );
      }

      if (inv.orderId) {
        const items = await tx.orderItem.findMany({ where: { orderId: inv.orderId } });
        for (const item of items) {
          if (!item.isBackorder || item.allocatedBatchId || item.batchId) {
            await restoreStockInTx(tx, {
              productId: item.productId,
              storeId,
              batchId: item.allocatedBatchId || item.batchId,
              quantity: item.quantity,
              power: item.power !== null ? String(item.power) : null,
              cylinder: item.cylinder !== null ? String(item.cylinder) : null,
              axis: item.axis,
              costPriceQar: Number(item.costPriceQar || 0),
              isFoc: Boolean(item.isFoc),
              restockBatchPrefix: 'DEL-INV',
            });
          }
        }
        await tx.orderItem.deleteMany({ where: { orderId: inv.orderId } });
      }

      await tx.invoice.delete({ where: { id: inv.id } });
      if (inv.orderId) {
        await tx.order.delete({ where: { id: inv.orderId } });
      }

      await writeAuditLog(tx, {
        action: 'INVOICE_DELETED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId,
        entityType: 'Invoice',
        entityId: inv.invoiceNumber,
        details: `Deleted unpaid/unposted invoice ${inv.invoiceNumber} (${orderNumber || 'no order'}) and restored non-backorder stock.`,
      });

      return { invoiceNumber: inv.invoiceNumber };
    });

    return NextResponse.json({ success: true, ...deleted });
  } catch (err: unknown) {
    if (err instanceof BusinessValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error('DELETE /api/invoices/[id]:', err);
    const message = err instanceof Error ? err.message : 'Failed to delete invoice';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
