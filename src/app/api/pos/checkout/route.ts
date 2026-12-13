import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { ensureExtendedSchema, prisma } from '@/lib/prisma';
import { CartLineItem, ReceiptPayload } from '@/lib/types';
import { formatQatarDate, formatQatarTime, formatOpticalSpecs } from '@/lib/utils';
import { requireSession, writeAuditLog } from '@/lib/server-auth';
import { sendInvoiceBillNotification } from '@/lib/messaging-service';
import {
  allocateAndDeductFefoBatchesInTx,
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  formatPowerValue,
  getAvailableOpticalStockInTx,
  isAggregatorSourceOrMethod,
  isDeferredCodMethod,
  isPendingBankMethod,
  mapDbOrderSource,
  mapDbPaymentMethod,
  nextSequentialNumber,
  normalizeQatarPhone,
  resolveActiveStoreId,
  restoreStockInTx,
  buildSplitPaymentReference,
} from '@/lib/pos-helpers';

function parseOpticalNumber(raw: string | number | null | undefined, isPlano = false): number | null {
  if (isPlano) return 0;
  if (raw === undefined || raw === null) return null;
  const s = String(raw).replace('+', '').trim();
  if (!s || s.toLowerCase().includes('plano')) return 0;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    await ensureExtendedSchema();
    const body = await req.json();
    const {
      lines,
      customerName,
      customerPhone,
      customerEmail,
      customerId,
      paymentMethod,
      paymentReference,
      cashTendered,
      changeDue,
      splitCash,
      splitCard,
      splitFawran,
      splitCredit,
      discountAmount,
      deliveryFee,
      taxRate,
      cashierName,
      salespersonName,
      storeId,
      shiftId,
      notes,
      orderSource,
      isTestMode,
      editOrderId,
      editInvoiceId,
    }: {
      lines: CartLineItem[];
      customerName: string;
      customerPhone: string;
      customerEmail?: string;
      customerId?: string | null;
      paymentMethod: string;
      paymentReference?: string;
      cashTendered?: number;
      changeDue?: number;
      splitCash?: number;
      splitCard?: number;
      splitFawran?: number;
      splitCredit?: number;
      discountAmount: number;
      deliveryFee: number;
      taxRate: number;
      cashierName?: string;
      salespersonName?: string;
      storeId?: string;
      shiftId?: string;
      notes?: string;
      orderSource?: string;
      isTestMode?: boolean;
      editOrderId?: string | null;
      editInvoiceId?: string | null;
    } = body;

    if (!Array.isArray(lines) || lines.length === 0) {
      return NextResponse.json({ error: 'Cart is empty' }, { status: 400 });
    }

    for (const item of lines) {
      if (!item.productId || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0) {
        return NextResponse.json({ error: 'Each line item must have a valid product and positive quantity.' }, { status: 400 });
      }
      if (Number(item.unitPrice) < 0 || Number(item.lensPrice || 0) < 0) {
        return NextResponse.json({ error: 'Item prices cannot be negative.' }, { status: 400 });
      }
    }

    const subtotal = Math.round(
      lines.reduce((sum, item) => sum + (Number(item.unitPrice) + Number(item.lensPrice || 0)) * Number(item.quantity), 0) * 100
    ) / 100;
    const discount = Math.min(subtotal, Math.max(0, Number(discountAmount || 0)));
    const taxable = Math.max(0, subtotal - discount);
    const effTaxRate = Math.max(0, Number(taxRate || 0));
    const taxTotal = Math.round(((taxable * effTaxRate) / 100) * 100) / 100;
    const delFee = Math.max(0, Number(deliveryFee || 0));
    const grandTotal = Math.max(0, Math.round((subtotal - discount + taxTotal + delFee) * 100) / 100);
    const now = new Date();
    const operatorName = cleanOptStr(cashierName) || auth.session.fullName;
    const effectiveSalesperson = cleanOptStr(salespersonName) || operatorName;

    // Training / Simulation Test Mode (zero DB/stock/ledger mutations)
    if (isTestMode) {
      const company = await prisma.companyProfile.findFirst();
      const testNum = `TEST-${Date.now().toString().slice(-6)}`;
      const testReceipt: ReceiptPayload = {
        invoiceNumber: testNum,
        orderNumber: testNum,
        status: 'TRAINING_TEST',
        isTestMode: true,
        date: formatQatarDate(now),
        time: formatQatarTime(now),
        storeNameEn: company?.nameEn || 'EyeNova Optical - 02 Mall, Al Kheesa',
        storeNameAr: company?.nameAr || 'آي نوفا للتجارة البصرية',
        addressEn: company?.addressEn || '02 Mall, 79 Street 773, Al Kheesa',
        addressAr: company?.addressAr || '',
        phone: company?.phone || '+974 6633 7371',
        crNumber: company?.crNumber || '',
        vatNumber: '',
        cashierName: operatorName,
        customerName: `${customerName || 'Walk-in Customer'} [TRAINING MODE]`,
        customerPhone: customerPhone || '',
        paymentMethod: paymentMethod || 'CASH',
        paymentReference: paymentReference || undefined,
        subtotal,
        discount,
        taxRate: effTaxRate,
        taxAmount: taxTotal,
        deliveryFee: delFee,
        total: grandTotal,
        cashTendered: cashTendered !== undefined ? Number(cashTendered) : undefined,
        changeDue: changeDue !== undefined ? Number(changeDue) : undefined,
        notes: notes ? `[TEST] ${notes}` : 'Training Mode Simulation (No stock/cash deducted)',
        items: lines.map((l) => ({
          name: l.titleEn,
          specs: formatOpticalSpecs(l),
          quantity: l.quantity,
          unitPrice: Number(l.unitPrice) + Number(l.lensPrice || 0),
          total: (Number(l.unitPrice) + Number(l.lensPrice || 0)) * l.quantity,
        })),
      };
      return NextResponse.json({
        success: true,
        isTestMode: true,
        order: { id: testNum, orderNumber: testNum, paymentStatus: 'TEST' },
        invoice: { id: testNum, invoiceNumber: testNum, status: 'TEST' },
        receipt: testReceipt,
      });
    }

    const qYear = parseInt(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric' }).format(now),
      10
    );

    const isAggregator = isAggregatorSourceOrMethod(orderSource, paymentMethod);
    const isPayOnDelivery = !isAggregator && isDeferredCodMethod(paymentMethod);
    const dbOrderSource = mapDbOrderSource(orderSource, paymentMethod);
    const dbPaymentMethod = mapDbPaymentMethod(paymentMethod, isAggregator, orderSource);
    const isOnlineChannel = ['WHATSAPP', 'WEBSITE', 'SHOPIFY_ONLINE', 'INSTAGRAM', 'PHONE_ORDER', 'TALABAT', 'SNOONU', 'RAFEEQ'].includes(
      dbOrderSource
    );
    const allowDeficit = isOnlineChannel;

    const txResult = await prisma.$transaction(async (tx) => {
      const effectiveStoreId = await resolveActiveStoreId(tx, storeId || auth.session.activeStoreId);

      // 1. Resolve / create Customer + COD Block validation
      let finalCustomerId = cleanOptStr(customerId);
      const cleanPhone = cleanOptStr(customerPhone);
      const normPhone = normalizeQatarPhone(cleanPhone);

      if (!finalCustomerId && cleanPhone && normPhone.length >= 6) {
        const candidates = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT "id" FROM "Customer" WHERE "phone" = $1 OR regexp_replace("phone", '\\D', '', 'g') = $2 OR right(regexp_replace("phone", '\\D', '', 'g'), 8) = right($2, 8) LIMIT 1 FOR UPDATE`,
          cleanPhone,
          normPhone
        );
        if (candidates.length > 0) {
          finalCustomerId = candidates[0].id;
        } else {
          const newCust = await tx.customer.create({
            data: {
              id: `CUST_${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
              phone: cleanPhone,
              fullName: cleanOptStr(customerName) || 'Walk-in Customer',
              email: cleanOptStr(customerEmail),
            },
          });
          finalCustomerId = newCust.id;
        }
      }

      const round2Split = (n: number) => Math.max(0, Math.round(n * 100) / 100);
      const isSplitReq = dbPaymentMethod === 'SPLIT';
      const cleanSplitCash = isSplitReq ? round2Split(Number(splitCash ?? cashTendered ?? 0) || 0) : 0;
      const cleanSplitFawran = isSplitReq ? round2Split(Number(splitFawran ?? 0) || 0) : 0;
      const cleanSplitCredit = isSplitReq ? round2Split(Number(splitCredit ?? 0) || 0) : 0;
      const cleanSplitCard = isSplitReq
        ? splitCard !== undefined && splitCard !== null
          ? round2Split(Number(splitCard) || 0)
          : round2Split(Math.max(0, grandTotal - cleanSplitCash - cleanSplitFawran - cleanSplitCredit))
        : 0;
      if (isSplitReq) {
        const splitSum = round2Split(cleanSplitCash + cleanSplitCard + cleanSplitFawran + cleanSplitCredit);
        if (Math.abs(splitSum - grandTotal) > 0.02) {
          throw new BusinessValidationError(
            `Split tenders (${splitSum.toFixed(2)} QAR) must equal the invoice total (${grandTotal.toFixed(2)} QAR).`
          );
        }
      }
      const requiredStoreCredit =
        dbPaymentMethod === 'STORE_CREDIT' ? grandTotal : isSplitReq ? cleanSplitCredit : 0;

      if (finalCustomerId) {
        const custRows = await tx.$queryRawUnsafe<
          { id: string; storeCreditQar: string; isCodBlocked: boolean; blockReason: string | null }[]
        >(
          `SELECT "id", COALESCE("storeCreditQar", 0)::text AS "storeCreditQar", COALESCE("isCodBlocked", false) AS "isCodBlocked", "blockReason" FROM "Customer" WHERE "id" = $1 FOR UPDATE`,
          finalCustomerId
        );
        if (custRows.length === 0) {
          finalCustomerId = null;
        } else {
          const cust = custRows[0];
          if (isPayOnDelivery && cust.isCodBlocked) {
            throw new BusinessValidationError(
              `Customer is blocked from Cash on Delivery${cust.blockReason ? ` (${cust.blockReason})` : ''}. Please collect Card or Store Credit.`
            );
          }
          if (requiredStoreCredit > 0.005) {
            const avail = Number(cust.storeCreditQar || 0);
            if (avail + 0.001 < requiredStoreCredit) {
              throw new BusinessValidationError(
                `Insufficient store credit. Available: ${avail.toFixed(2)} QAR, Required: ${requiredStoreCredit.toFixed(2)} QAR.`
              );
            }
            await tx.customer.update({
              where: { id: finalCustomerId },
              data: { storeCreditQar: { decrement: requiredStoreCredit } },
            });
          }
        }
      }
      if (!finalCustomerId && requiredStoreCredit > 0.005) {
        throw new BusinessValidationError('Store Credit payment requires selecting a registered customer.');
      }

      // 2. If editing an existing invoice/order in POS, validate & reverse old items & financial impact first
      let targetOrderId = cleanOptStr(editOrderId);
      let targetInvoiceId = cleanOptStr(editInvoiceId);
      let existingOrderNum: string | null = null;
      let existingInvoiceNum: string | null = null;

      if (targetOrderId || targetInvoiceId) {
        const oldOrderRows = await tx.$queryRawUnsafe<
          {
            orderId: string;
            orderNumber: string;
            orderStatus: string;
            paymentStatus: string;
            paymentMethod: string;
            totalQar: string;
            invoiceId: string | null;
            invoiceNumber: string | null;
            invoiceStatus: string | null;
          }[]
        >(
          `
          SELECT o."id" AS "orderId", o."orderNumber", o."orderStatus", o."paymentStatus", o."paymentMethod",
                 COALESCE(o."totalQar", 0)::text AS "totalQar",
                 i."id" AS "invoiceId", i."invoiceNumber", i."status" AS "invoiceStatus"
          FROM "Order" o
          LEFT JOIN "Invoice" i ON i."orderId" = o."id"
          WHERE ($1::text IS NOT NULL AND o."id" = $1) OR ($2::text IS NOT NULL AND i."id" = $2)
          LIMIT 1
          FOR UPDATE OF o
          `,
          targetOrderId,
          targetInvoiceId
        );

        if (oldOrderRows.length === 0) {
          throw new BusinessValidationError('Original order to edit no longer exists.');
        }

        const old = oldOrderRows[0];
        const oldOrderMeta = await tx.order.findUnique({
          where: { id: old.orderId },
          select: { orderSource: true },
        });
        const oldSourceUp = String(oldOrderMeta?.orderSource || '').toUpperCase();
        if (
          old.orderId.startsWith('ORD-SH-') ||
          ['SHOPIFY_ONLINE', 'SHOPIFY_SYNC', 'WEBSITE'].includes(oldSourceUp)
        ) {
          throw new BusinessValidationError(
            `Shopify online order ${old.orderNumber} cannot be overwritten in POS edit mode. Use Online Orders -> Switch Payment or Process Return.`
          );
        }
        if (['REFUNDED', 'CANCELLED', 'VOIDED'].includes((old.invoiceStatus || old.orderStatus).toUpperCase())) {
          throw new BusinessValidationError('Cannot edit a cancelled or refunded invoice.');
        }

        targetOrderId = old.orderId;
        targetInvoiceId = old.invoiceId;
        existingOrderNum = old.orderNumber;
        existingInvoiceNum = old.invoiceNumber;

        // Restore stock for prior non-backorder items
        const oldItems = await tx.orderItem.findMany({ where: { orderId: old.orderId } });
        for (const oi of oldItems) {
          if (!oi.isBackorder) {
            await restoreStockInTx(tx, {
              productId: oi.productId,
              storeId: effectiveStoreId,
              batchId: oi.allocatedBatchId || oi.batchId,
              quantity: oi.quantity,
              power: oi.power !== null ? String(oi.power) : null,
              cylinder: oi.cylinder !== null ? String(oi.cylinder) : null,
              axis: oi.axis,
              costPriceQar: Number(oi.costPriceQar || 0),
              isFoc: Boolean(oi.isFoc),
              restockBatchPrefix: 'EDIT-REV',
            });
          }
        }
        await tx.orderItem.deleteMany({ where: { orderId: old.orderId } });

        // Reverse prior Treasury ledger entry if prior order posted revenue
        const prevLedger = await tx.$queryRawUnsafe<
          { cashAmountQar: string; bankAmountQar: string }[]
        >(
          `
          SELECT COALESCE(SUM("cashAmountQar"), 0)::text AS "cashAmountQar",
                 COALESCE(SUM("bankAmountQar"), 0)::text AS "bankAmountQar"
          FROM "FinancialAuditLedger"
          WHERE "referenceId" = $1 AND "txType" IN ('SALE_REVENUE'::"FinancialTxType", 'SHOPIFY_SALE'::"FinancialTxType", 'MANUAL_ADJUSTMENT'::"FinancialTxType", 'PAYMENT_METHOD_CHANGE'::"FinancialTxType")
          `,
          old.orderNumber
        );
        const prevCash = Number(prevLedger[0]?.cashAmountQar || 0);
        const prevBank = Number(prevLedger[0]?.bankAmountQar || 0);
        if (Math.abs(prevCash) > 0.001 || Math.abs(prevBank) > 0.001) {
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: -prevCash,
            bankDelta: -prevBank,
            paymentChannel: prevCash > 0 && prevBank > 0 ? 'SPLIT' : prevCash > 0 ? 'CASH' : 'BANK',
            referenceType: 'ORDER',
            referenceId: old.orderNumber,
            operatorName,
            notes: `Edit-in-POS reversal of prior sale ${old.orderNumber}`,
            enforceSufficiency: false,
          });
        }
      }

      // 3. Validate stock availability across lines before mutating
      let hasDeficit = false;
      const lineDeficits: boolean[] = [];
      const allocationTracker = new Map<string, number>();

      for (const line of lines) {
        const isOptical = Boolean(line.power || line.isPlano || line.eye !== '' || line.cylinder || line.axis);
        const pwrFmt = formatPowerValue(line.power, Boolean(line.isPlano));
        const cylFmt = line.cylinder ? formatPowerValue(line.cylinder, false) : null;
        const trackKey = isOptical
          ? `${line.productId}|${pwrFmt ?? ''}|${cylFmt ?? ''}|${line.axis ?? ''}`
          : line.productId;
        const priorUsed = allocationTracker.get(trackKey) || 0;
        const { available } = await getAvailableOpticalStockInTx(tx, {
          productId: line.productId,
          isContactLensOrder: isOptical,
          isPlano: Boolean(line.isPlano),
          power: line.power ?? null,
          cylinder: line.cylinder ?? null,
          axis: line.axis ?? null,
        });

        const needed = priorUsed + Number(line.quantity);
        if (available < needed) {
          if (allowDeficit) {
            hasDeficit = true;
            lineDeficits.push(true);
          } else {
            const specLabel = line.isPlano
              ? 'Plano (0.00)'
              : pwrFmt
              ? `PWR ${pwrFmt}${cylFmt ? ` / CYL ${cylFmt}` : ''}${line.axis ? ` / AX ${line.axis}°` : ''}`
              : '';
            throw new BusinessValidationError(
              `Insufficient stock for ${line.titleEn}${specLabel ? ` (${specLabel})` : ''}: ${available} available, ${needed} requested.`
            );
          }
        } else {
          lineDeficits.push(false);
          allocationTracker.set(trackKey, needed);
        }
      }

      // 4. Generate or keep numbers & status
      const orderNumber = existingOrderNum || (await nextSequentialNumber(tx, 'order_seq', 'EN', qYear, 5));
      const invoiceNumber = existingInvoiceNum || (await nextSequentialNumber(tx, 'invoice_seq', 'INV', qYear, 5));

      const cleanSplitBankPending = round2Split(cleanSplitCard + cleanSplitFawran);
      const isPendingBank = !isAggregator && !isPayOnDelivery && dbPaymentMethod !== 'SPLIT' && isPendingBankMethod(dbPaymentMethod);
      const isSplitWithPendingCard = !isAggregator && dbPaymentMethod === 'SPLIT' && cleanSplitBankPending > 0.005;
      const hasPendingSettlement = isAggregator || isPayOnDelivery || isPendingBank || isSplitWithPendingCard;

      const orderStatus = hasDeficit
        ? 'AWAITING_STOCK'
        : isAggregator
        ? 'OUT_FOR_DELIVERY'
        : isOnlineChannel
        ? 'CONFIRMED'
        : hasPendingSettlement
        ? 'CONFIRMED'
        : 'PAYMENT_CONFIRMED';
      const fulfillmentType = isAggregator || isOnlineChannel ? 'HOME_DELIVERY' : 'IN_STORE_TAKEOUT';
      const paymentStatus = hasPendingSettlement ? 'PENDING' : 'PAID';
      const invoiceStatus = isAggregator
        ? 'PENDING_SETTLEMENT'
        : isPayOnDelivery
        ? 'ISSUED'
        : isPendingBank || isSplitWithPendingCard
        ? 'PENDING_SETTLEMENT'
        : 'PAID';
      const paidAt = hasPendingSettlement ? null : now;

      let finalPayRef = cleanOptStr(paymentReference);
      if (isSplitReq) {
        if (!finalPayRef || !finalPayRef.includes('SPLIT')) {
          finalPayRef = buildSplitPaymentReference(
            cleanSplitCash,
            cleanSplitCard,
            cleanSplitFawran,
            cleanSplitCredit,
            finalPayRef
          );
        }
      }

      const finalCustomerName =
        cleanOptStr(customerName) || (isAggregator ? `${dbOrderSource} Customer` : 'Walk-in Customer');
      const finalCustomerPhone = cleanPhone || '—';

      let orderRecord;
      if (targetOrderId) {
        orderRecord = await tx.order.update({
          where: { id: targetOrderId },
          data: {
            userId: finalCustomerId,
            orderSource: dbOrderSource,
            fulfillmentType,
            orderStatus,
            paymentStatus,
            paymentMethod: dbPaymentMethod,
            paymentReference: finalPayRef,
            subtotalQar: subtotal,
            discountQar: discount,
            deliveryFeeQar: delFee,
            totalQar: grandTotal,
            customerName: finalCustomerName,
            customerPhone: finalCustomerPhone,
            customerEmail: cleanOptStr(customerEmail),
            salespersonName: effectiveSalesperson,
            hasInventoryDeficit: hasDeficit,
            notes: cleanOptStr(notes) || (isAggregator ? `[${dbOrderSource} Delivery]` : null),
            updatedAt: now,
          },
        });
      } else {
        orderRecord = await tx.order.create({
          data: {
            id: `ORD_${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
            orderNumber,
            userId: finalCustomerId,
            orderSource: dbOrderSource,
            fulfillmentType,
            orderStatus,
            paymentStatus,
            paymentMethod: dbPaymentMethod,
            paymentReference: finalPayRef,
            subtotalQar: subtotal,
            discountQar: discount,
            deliveryFeeQar: delFee,
            totalQar: grandTotal,
            customerName: finalCustomerName,
            customerPhone: finalCustomerPhone,
            customerEmail: cleanOptStr(customerEmail),
            salespersonName: effectiveSalesperson,
            hasInventoryDeficit: hasDeficit,
            shippingAddress: isOnlineChannel || isAggregator ? { type: 'home_delivery' } : { type: 'in_store_pickup' },
            notes: cleanOptStr(notes) || (isAggregator ? `[${dbOrderSource} Delivery]` : null),
            createdAt: now,
            updatedAt: now,
          },
        });
      }

      // 5. Deduct FEFO batches & create OrderItem rows with COGS & gross profit snapshots
      let totalGrossProfit = 0;
      let totalUnitCostSum = 0;
      let firstAllocatedBatchId: string | null = null;

      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        const isDeficit = lineDeficits[idx];
        const isOptical = Boolean(line.power || line.isPlano || line.eye !== '' || line.cylinder || line.axis);
        const unitSellPrice = Number(line.unitPrice || 0);
        const unitLensPrice = Number(line.lensPrice || 0);
        const qty = Number(line.quantity);
        const lineTotal = Math.round((unitSellPrice + unitLensPrice) * qty * 100) / 100;

        let alloc = { batchId: null as string | null, costPriceQar: 0, isFoc: false, totalAllocated: 0 };
        if (!isDeficit) {
          alloc = await allocateAndDeductFefoBatchesInTx(tx, {
            productId: line.productId,
            storeId: effectiveStoreId,
            quantity: qty,
            isContactLensOrder: isOptical,
            isPlano: Boolean(line.isPlano),
            power: line.power ?? null,
            cylinder: line.cylinder ?? null,
            axis: line.axis ?? null,
            explicitBatchId: cleanOptStr(line.batchId),
          });
        } else {
          const pRow = await tx.product.findUnique({
            where: { id: line.productId },
            select: { costPriceQar: true },
          });
          alloc.costPriceQar = Number(pRow?.costPriceQar || 0);
        }

        if (!firstAllocatedBatchId && alloc.batchId) firstAllocatedBatchId = alloc.batchId;

        const lineCost = alloc.isFoc ? 0 : alloc.costPriceQar;
        const lineGrossProfit = Math.round((lineTotal - lineCost * qty) * 100) / 100;
        totalGrossProfit += lineGrossProfit;
        totalUnitCostSum += lineCost * qty;

        await tx.orderItem.create({
          data: {
            id: `ITEM_${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
            orderId: orderRecord.id,
            productId: line.productId,
            quantity: qty,
            unitPriceQar: unitSellPrice,
            lensPriceQar: unitLensPrice,
            totalPriceQar: lineTotal,
            costPriceQar: lineCost,
            grossProfitQar: lineGrossProfit,
            isFoc: alloc.isFoc,
            batchId: alloc.batchId,
            allocatedBatchId: alloc.batchId,
            isBackorder: isDeficit,
            isContactLensOrder: isOptical,
            isPlano: Boolean(line.isPlano),
            power: parseOpticalNumber(line.power, Boolean(line.isPlano)),
            cylinder: parseOpticalNumber(line.cylinder, false),
            axis: line.axis ?? null,
            lensOptionId: cleanOptStr(line.lensOptionId),
            addPower:
              cleanOptStr(line.addPower) ||
              cleanOptStr(line.lensOptionName) ||
              (line.lensSummary && line.lensSummary !== 'Standard' ? line.lensSummary : null),
            createdAt: now,
          },
        });
      }

      if (firstAllocatedBatchId || totalUnitCostSum > 0) {
        await tx.order.update({
          where: { id: orderRecord.id },
          data: {
            allocatedBatchId: firstAllocatedBatchId,
            unitCostQar: Math.round(totalUnitCostSum * 100) / 100,
          },
        });
      }

      // 6. Create or Update Invoice
      let invoiceRecord;
      if (targetInvoiceId) {
        invoiceRecord = await tx.invoice.update({
          where: { id: targetInvoiceId },
          data: {
            customerName: finalCustomerName,
            customerPhone: finalCustomerPhone,
            status: invoiceStatus,
            subtotalQar: subtotal,
            taxRate: effTaxRate,
            taxTotalQar: taxTotal,
            discountQar: discount,
            deliveryFeeQar: delFee,
            totalQar: grandTotal,
            hasInventoryDeficit: hasDeficit,
            salespersonName: effectiveSalesperson,
            paidAt,
            updatedAt: now,
          },
        });
      } else {
        invoiceRecord = await tx.invoice.create({
          data: {
            id: `INV_${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
            invoiceNumber,
            orderId: orderRecord.id,
            customerName: finalCustomerName,
            customerPhone: finalCustomerPhone,
            status: invoiceStatus,
            subtotalQar: subtotal,
            taxRate: effTaxRate,
            taxTotalQar: taxTotal,
            discountQar: discount,
            deliveryFeeQar: delFee,
            totalQar: grandTotal,
            hasInventoryDeficit: hasDeficit,
            issuedAt: now,
            paidAt,
            salespersonName: effectiveSalesperson,
            createdAt: now,
            updatedAt: now,
          },
        });
      }

      // 7. Post to CompanyTreasury + FinancialAuditLedger for immediately collected Cash / Split (Cash + Credit) / Store Credit
      if (
        !isAggregator &&
        !isPayOnDelivery &&
        !isPendingBank &&
        !(dbPaymentMethod === 'SPLIT' && cleanSplitCash <= 0.005 && cleanSplitCredit <= 0.005)
      ) {
        let ledgerChannel = 'CASH';
        let cashDelta = 0;
        let bankDelta = 0;
        let profitDelta = totalGrossProfit;

        if (dbPaymentMethod === 'SPLIT') {
          ledgerChannel = 'SPLIT';
          cashDelta = cleanSplitCash;
          bankDelta = 0;
          const immediatePortion = cleanSplitCash + cleanSplitCredit;
          const immediateRatio = grandTotal > 0 ? Math.min(1, immediatePortion / grandTotal) : 1;
          profitDelta = Math.round(totalGrossProfit * immediateRatio * 100) / 100;
        } else if (dbPaymentMethod === 'STORE_CREDIT') {
          ledgerChannel = 'STORE_CREDIT';
        } else {
          ledgerChannel = 'CASH';
          cashDelta = grandTotal;
        }

        if (bankDelta > 0 || cashDelta > 0 || ledgerChannel === 'STORE_CREDIT' || (ledgerChannel === 'SPLIT' && cleanSplitCredit > 0.005)) {
          const splitNoteParts: string[] = [];
          if (cleanSplitCard > 0.005) splitNoteParts.push(`Card ${cleanSplitCard.toFixed(2)} QAR`);
          if (cleanSplitFawran > 0.005) splitNoteParts.push(`Fawran ${cleanSplitFawran.toFixed(2)} QAR`);
          if (cleanSplitCredit > 0.005) splitNoteParts.push(`Credit ${cleanSplitCredit.toFixed(2)} QAR`);
          await applyTreasuryMutationInTx(tx, {
            txType: 'SALE_REVENUE',
            cashDelta,
            bankDelta,
            profitImpactQar: profitDelta,
            paymentChannel: ledgerChannel,
            referenceType: 'ORDER',
            referenceId: orderNumber,
            operatorName,
            notes: `${targetOrderId ? 'Edited ' : ''}POS Sale ${orderNumber} (${dbPaymentMethod} -> ${ledgerChannel}${
              dbPaymentMethod === 'SPLIT' && splitNoteParts.length > 0 ? `, ${splitNoteParts.join(' + ')}` : ''
            }) - ${lines.length} items`,
            timestamp: now,
          });
        }
      }

      // 8. Update open CashRegisterShift (Cash/Split-Cash hits drawer immediately; Card/Fawran tracks shift terminal slips)
      if (!isAggregator && !isPayOnDelivery) {
        let activeShiftId = cleanOptStr(shiftId);
        if (activeShiftId === 'SHIFT-AUTO') activeShiftId = null;

        if (!activeShiftId) {
          const openShifts = await tx.$queryRawUnsafe<{ id: string }[]>(
            `SELECT "id" FROM "CashRegisterShift" WHERE "status" = 'OPEN' AND ("storeId" = $1 OR "storeId" IS NULL) ORDER BY (CASE WHEN LOWER("cashierName") = LOWER($2) THEN 0 ELSE 1 END), "openedAt" DESC LIMIT 1 FOR UPDATE`,
            effectiveStoreId,
            operatorName
          );
          if (openShifts.length > 0) activeShiftId = openShifts[0].id;
        }

        if (activeShiftId && !targetOrderId) {
          if (dbPaymentMethod === 'SPLIT') {
            if (cleanSplitCash > 0 || cleanSplitCard > 0 || cleanSplitFawran > 0 || cleanSplitCredit > 0) {
              await tx.cashRegisterShift.update({
                where: { id: activeShiftId },
                data: {
                  ...(cleanSplitCash > 0 ? { splitCashSales: { increment: cleanSplitCash } } : {}),
                  ...(cleanSplitCard > 0 ? { cardSales: { increment: cleanSplitCard } } : {}),
                  ...(cleanSplitFawran > 0 ? { fawranSales: { increment: cleanSplitFawran } } : {}),
                  ...(cleanSplitCredit > 0 ? { otherSales: { increment: cleanSplitCredit } } : {}),
                },
              });
            }
          } else if (['CASH', 'IN_STORE_PAYMENT', 'IN_STORE_CASH'].includes(dbPaymentMethod)) {
            await tx.cashRegisterShift.update({
              where: { id: activeShiftId },
              data: { cashSales: { increment: grandTotal } },
            });
          } else if (dbPaymentMethod === 'FAWRAN') {
            await tx.cashRegisterShift.update({
              where: { id: activeShiftId },
              data: { fawranSales: { increment: grandTotal } },
            });
          } else if (['CREDIT_CARD', 'DEBIT_CARD_QPAY', 'APPLE_PAY', 'BANK', 'ONLINE_CARD'].includes(dbPaymentMethod)) {
            await tx.cashRegisterShift.update({
              where: { id: activeShiftId },
              data: { cardSales: { increment: grandTotal } },
            });
          } else if (dbPaymentMethod === 'STORE_CREDIT') {
            await tx.cashRegisterShift.update({
              where: { id: activeShiftId },
              data: { otherSales: { increment: grandTotal } },
            });
          }
        }
      }

      await writeAuditLog(tx, {
        action: targetOrderId ? 'SALE_EDITED' : 'SALE_COMPLETED',
        userId: auth.session.userId,
        cashierName: operatorName,
        storeId: effectiveStoreId,
        entityType: 'Invoice',
        entityId: invoiceRecord.invoiceNumber,
        details: `${targetOrderId ? 'Updated' : 'Completed'} sale ${orderNumber} / ${invoiceRecord.invoiceNumber} (${dbOrderSource}, ${dbPaymentMethod}, ${grandTotal.toFixed(2)} QAR${hasDeficit ? ', AWAITING_STOCK' : ''})`,
      });

      const company = await tx.companyProfile.findFirst();
      return { order: orderRecord, invoice: invoiceRecord, company };
    });

    const receipt: ReceiptPayload = {
      invoiceNumber: txResult.invoice.invoiceNumber,
      orderNumber: txResult.order.orderNumber,
      status: txResult.invoice.status || 'PAID',
      date: formatQatarDate(now),
      time: formatQatarTime(now),
      storeNameEn: txResult.company?.nameEn || 'EyeNova Optical - 02 Mall, Al Kheesa',
      storeNameAr: txResult.company?.nameAr || 'آي نوفا للتجارة البصرية',
      addressEn: txResult.company?.addressEn || '02 Mall, 79 Street 773, Al Kheesa',
      addressAr: txResult.company?.addressAr || '',
      phone: txResult.company?.phone || '+974 6633 7371',
      crNumber: txResult.company?.crNumber || '',
      vatNumber: '',
      cashierName: effectiveSalesperson,
      customerName: txResult.order.customerName,
      customerPhone: txResult.order.customerPhone || '',
      customerEmail: txResult.order.customerEmail || undefined,
      paymentMethod: dbPaymentMethod,
      paymentReference: txResult.order.paymentReference || undefined,
      subtotal,
      discount,
      taxRate: effTaxRate,
      taxAmount: taxTotal,
      deliveryFee: delFee,
      total: grandTotal,
      cashTendered: cashTendered !== undefined ? Number(cashTendered) : undefined,
      changeDue: changeDue !== undefined ? Number(changeDue) : undefined,
      notes: txResult.order.notes || undefined,
      items: lines.map((l) => ({
        name: l.titleEn,
        specs: formatOpticalSpecs(l),
        quantity: l.quantity,
        unitPrice: Number(l.unitPrice) + Number(l.lensPrice || 0),
        total: (Number(l.unitPrice) + Number(l.lensPrice || 0)) * l.quantity,
      })),
    };

    if (!editOrderId && receipt.customerPhone) {
      try {
        await sendInvoiceBillNotification({
          invoiceNumber: receipt.invoiceNumber,
          customerName: receipt.customerName,
          customerPhone: receipt.customerPhone,
          totalQar: receipt.total,
          dateStr: `${receipt.date} ${receipt.time}`,
          paymentMethod: receipt.paymentMethod,
        });
      } catch (notifyErr) {
        console.warn('[POS Checkout] Non-fatal auto-bill notification warning:', notifyErr);
      }
    }

    return NextResponse.json({
      success: true,
      order: txResult.order,
      invoice: txResult.invoice,
      receipt,
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('POS Checkout Transaction Error:', error);
    const message = error instanceof Error ? error.message : 'Transaction failed. Please check stock or database connection.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
