import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getShopifyAccessToken } from '@/lib/shopify';
import { writeAuditLog } from '@/lib/server-auth';
import {
  allocateAndDeductFefoBatchesInTx,
  applyTreasuryMutationInTx,
  cleanOptStr,
  formatPowerValue,
  getAvailableOpticalStockInTx,
  nextSequentialNumber,
  normalizeQatarPhone,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';

export interface ShopifyLineItemPayload {
  id: number | string;
  product_id?: number | string | null;
  title?: string | null;
  variant_title?: string | null;
  sku?: string | null;
  quantity?: number | string | null;
  price?: number | string | null;
  total_discount?: number | string | null;
  properties?: Array<{ name?: string | null; value?: string | null }> | null;
}

export interface ShopifyOrderPayload {
  id: number | string;
  order_number?: number | string | null;
  name?: string | null;
  created_at?: string | null;
  cancelled_at?: string | null;
  financial_status?: string | null;
  fulfillment_status?: string | null;
  payment_gateway_names?: string[] | null;
  subtotal_price?: number | string | null;
  total_line_items_price?: number | string | null;
  total_discounts?: number | string | null;
  total_price?: number | string | null;
  total_shipping_price_set?: { shop_money?: { amount?: string | number | null } | null } | null;
  email?: string | null;
  phone?: string | null;
  note?: string | null;
  customer?: {
    id?: number | string | null;
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null;
  shipping_address?: Record<string, unknown> | null;
  billing_address?: Record<string, unknown> | null;
  line_items?: ShopifyLineItemPayload[] | null;
  refunds?: Array<{
    id?: number | string;
    transactions?: Array<{ amount?: string | number; status?: string; kind?: string }>;
  }> | null;
}

export interface ShopifyDiscrepancy {
  orderNumber: string;
  shopifyOrderId: string;
  type: 'SOURCE_MISMATCH' | 'TOTAL_MISMATCH' | 'REFUND_MISMATCH' | 'CANCELLED_ON_SHOPIFY' | 'MISSING_PRODUCT';
  detail: string;
}

function round2(n: unknown): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function parseOpticalDecimal(raw: string): number | null {
  const m = raw.match(/([+-]?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function extractRx(
  props: Array<{ name?: string | null; value?: string | null }> | null | undefined,
  variantTitle?: string | null,
  productType?: string | null
) {
  let power: number | null = null;
  let cylinder: number | null = null;
  let axis: number | null = null;
  let isPlano = true;

  for (const pr of props || []) {
    const k = String(pr?.name || '').trim().toLowerCase();
    const v = String(pr?.value || '').trim();
    if (!v) continue;
    if (k.includes('power') || k.includes('sph')) {
      if (v.toLowerCase().includes('plano')) {
        power = 0;
        isPlano = true;
      } else {
        const parsed = parseOpticalDecimal(v);
        if (parsed !== null) {
          power = parsed;
          isPlano = parsed === 0;
        }
      }
    } else if (k.includes('cyl')) {
      const parsed = parseOpticalDecimal(v);
      if (parsed !== null) {
        cylinder = parsed;
        isPlano = false;
      }
    } else if (k.includes('axis')) {
      const parsed = parseOpticalDecimal(v);
      if (parsed !== null) axis = Math.round(parsed);
    }
  }

  const pType = String(productType || '').toUpperCase();
  const skipVariantFallback = pType === 'LENS_SOLUTION_CARE' || pType === 'LASHES_BEAUTY';
  const vt = String(variantTitle || '').trim();
  if (power === null && vt && vt !== 'Default Title' && !skipVariantFallback) {
    if (/plano|no power|0\.00/i.test(vt)) {
      power = 0;
      isPlano = true;
    } else {
      const parts = vt.split('/').map((s) => s.trim());
      const pParsed = parts[0] ? parseOpticalDecimal(parts[0]) : null;
      if (pParsed !== null) {
        power = pParsed;
        isPlano = pParsed === 0;
      }
      if (parts[1]) {
        const cParsed = parseOpticalDecimal(parts[1]);
        if (cParsed !== null) {
          cylinder = cParsed;
          isPlano = false;
        }
      }
      if (parts[2]) {
        const aParsed = parseOpticalDecimal(parts[2]);
        if (aParsed !== null) axis = Math.round(aParsed);
      }
    }
  }

  return { power, cylinder, axis, isPlano };
}

function extractCustomerInfo(so: ShopifyOrderPayload) {
  const sa = so.shipping_address as Record<string, unknown> | null | undefined;
  const ba = so.billing_address as Record<string, unknown> | null | undefined;
  const cu = so.customer;
  const first = String(sa?.first_name || cu?.first_name || ba?.first_name || '').trim();
  const last = String(sa?.last_name || cu?.last_name || ba?.last_name || '').trim();
  const fullName = `${first} ${last}`.trim() || String(sa?.name || ba?.name || '').trim() || 'Shopify Customer';
  const rawPhone = String(sa?.phone || cu?.phone || so.phone || ba?.phone || '').trim();
  const phone = normalizeQatarPhone(rawPhone) || rawPhone || '00000000';
  const email = cleanOptStr(String(so.email || cu?.email || '')) || null;
  return { fullName, phone, email };
}

function sumShopifyRefunds(so: ShopifyOrderPayload): number {
  let sum = 0;
  for (const rf of so.refunds || []) {
    for (const tx of rf.transactions || []) {
      if (tx.kind === 'refund' && tx.status === 'success') {
        sum += Number(tx.amount || 0);
      }
    }
  }
  return round2(sum);
}

export async function upsertShopifyOrderFromPayload(
  payload: ShopifyOrderPayload,
  opts?: { operatorName?: string; createdFrom?: string }
): Promise<{
  status: 'CREATED' | 'UPDATED' | 'ALREADY_SYNCED' | 'SKIPPED_CANCELLED';
  orderId: string;
  orderNumber: string;
  normalizedSource: boolean;
  discrepancies: ShopifyDiscrepancy[];
}> {
  const shId = String(payload.id || '').trim();
  if (!shId) throw new Error('Shopify payload missing order id');
  const orderId = `ORD-SH-${shId}`;
  const invoiceId = `INV-SH-${shId}`;
  const orderNumber = String(payload.name || (payload.order_number ? `#${payload.order_number}` : `#${shId}`)).trim();
  const operatorName = opts?.operatorName || 'Shopify Sync';
  const isCancelled = Boolean(payload.cancelled_at);
  const shTotal = round2(payload.total_price);
  const shRefund = sumShopifyRefunds(payload);
  const addrObj = (payload.shipping_address || payload.billing_address || null) as Prisma.InputJsonValue | null;

  return prisma.$transaction(async (tx) => {
    // Serialize concurrent Shopify webhooks/sync runs for the same order ID
    await tx.$executeRawUnsafe(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      `shopify-order:${shId}`
    );

    const storeId = await resolveActiveStoreId(tx);
    const existing = await tx.order.findFirst({
      where: { OR: [{ id: orderId }, { orderNumber }] },
      include: { invoice: true },
    });

    const discrepancies: ShopifyDiscrepancy[] = [];
    let normalizedSource = false;

    if (existing) {
      await tx.$queryRawUnsafe(`SELECT "id" FROM "Order" WHERE "id" = $1 FOR UPDATE`, existing.id);
      const inv = existing.invoice?.[0];
      const existingAddrText = existing.shippingAddress ? JSON.stringify(existing.shippingAddress) : '';
      const needsAddrRestore = !existingAddrText || existingAddrText.includes('in_store_pickup');
      const ordUpdateData: Prisma.OrderUpdateInput = {};

      if (existing.orderSource === 'WEBSITE') {
        ordUpdateData.orderSource = 'SHOPIFY_ONLINE';
        normalizedSource = true;
      } else if (existing.orderSource !== 'SHOPIFY_ONLINE') {
        discrepancies.push({
          orderNumber,
          shopifyOrderId: shId,
          type: 'SOURCE_MISMATCH',
          detail: `Order source in POS is ${existing.orderSource} instead of SHOPIFY_ONLINE`,
        });
      }

      if (needsAddrRestore && addrObj) {
        ordUpdateData.shippingAddress = addrObj;
      }

      const finStatus = String(payload.financial_status || '').toLowerCase();
      const fulStatus = String(payload.fulfillment_status || '').toLowerCase();
      const shPaid = finStatus === 'paid' || finStatus === 'authorized';
      const isCodExisting = existing.paymentMethod === 'CASH_ON_DELIVERY' || existing.paymentMethod === 'CASH';
      let transitionedToPaid = false;

      if (shPaid && existing.paymentStatus === 'PENDING' && isCodExisting) {
        ordUpdateData.paymentStatus = 'PAID';
        transitionedToPaid = true;
      }
      if (fulStatus === 'fulfilled' && existing.orderStatus === 'CONFIRMED') {
        ordUpdateData.orderStatus = 'DELIVERED';
      }

      if (Object.keys(ordUpdateData).length > 0) {
        await tx.order.update({ where: { id: existing.id }, data: ordUpdateData });
      }

      if (transitionedToPaid && inv && inv.status !== 'PAID' && inv.status !== 'REFUNDED') {
        await tx.invoice.update({
          where: { id: inv.id },
          data: { status: 'PAID', paidAt: new Date() },
        });
      }

      if (transitionedToPaid && shTotal > 0) {
        const existingLed = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS cnt FROM "FinancialAuditLedger" WHERE "referenceId" = $1 AND "txType" IN ('SHOPIFY_SALE'::"FinancialTxType", 'SALE_REVENUE'::"FinancialTxType")`,
          existing.orderNumber
        );
        if (Number(existingLed[0]?.cnt ?? 0) === 0) {
          const isCod = existing.paymentMethod === 'CASH_ON_DELIVERY' || existing.paymentMethod === 'CASH';
          await applyTreasuryMutationInTx(tx, {
            txType: 'SHOPIFY_SALE',
            cashDelta: isCod ? shTotal : 0,
            bankDelta: isCod ? 0 : shTotal,
            profitImpactQar: round2(shTotal - Number(existing.unitCostQar || 0)),
            paymentChannel: isCod ? 'CASH' : 'BANK',
            referenceType: 'ORDER',
            referenceId: existing.orderNumber,
            operatorName,
            notes: `Online Sale Paid: ${existing.orderNumber} (${existing.paymentMethod} -> ${isCod ? 'CASH' : 'BANK'}) [${existing.customerName}]`,
            enforceSufficiency: false,
          });
        }
      }

      if (Math.abs(round2(existing.totalQar) - shTotal) > 0.05) {
        discrepancies.push({
          orderNumber,
          shopifyOrderId: shId,
          type: 'TOTAL_MISMATCH',
          detail: `Total mismatch: Shopify ${shTotal.toFixed(2)} vs POS ${round2(existing.totalQar).toFixed(2)} QAR`,
        });
      }

      // Automatically reconcile Shopify refunds/cancellations delivered via orders/updated or syncMissingShopifyOrders
      const targetShopifyRefund =
        shRefund > 0.01
          ? shRefund
          : finStatus === 'refunded'
          ? round2(existing.totalQar)
          : 0;

      if (targetShopifyRefund > 0.01 || finStatus === 'refunded' || finStatus === 'partially_refunded' || isCancelled) {
        const retAggRows = await tx.$queryRawUnsafe<{ totalRet: string }[]>(
          `SELECT COALESCE(SUM("refundAmount"), 0)::text AS "totalRet" FROM "OrderReturn" WHERE "orderId" = $1`,
          existing.id
        );
        const existingReturnTotal = round2(retAggRows[0]?.totalRet);

        const netLedRows = await tx.$queryRawUnsafe<{ cash: string; bank: string }[]>(
          `SELECT COALESCE(SUM("cashAmountQar"), 0)::text AS "cash",
                  COALESCE(SUM("bankAmountQar"), 0)::text AS "bank"
           FROM "FinancialAuditLedger"
           WHERE "referenceId" = ANY($1::text[])
             AND "txType"::text IN ('SHOPIFY_SALE', 'SALE_REVENUE', 'REFUND', 'MANUAL_ADJUSTMENT')`,
          [existing.orderNumber, existing.id, ...(inv ? [inv.id, inv.invoiceNumber] : [])]
        );
        const ledCashRemaining = Math.max(0, round2(netLedRows[0]?.cash));
        const ledBankRemaining = Math.max(0, round2(netLedRows[0]?.bank));
        const ledCashOrBankRemaining = round2(ledCashRemaining + ledBankRemaining);

        const unrecordedRefund = round2(targetShopifyRefund - existingReturnTotal);
        if (unrecordedRefund > 0.01 && ledCashOrBankRemaining > 0.01) {
          const refundToDeduct = Math.min(unrecordedRefund, ledCashOrBankRemaining);
          const bankDeduct = Math.min(refundToDeduct, ledBankRemaining);
          const cashDeduct = Math.min(round2(refundToDeduct - bankDeduct), ledCashRemaining);
          const now = new Date();
          const returnNum = `RET-SH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          const creditNoteNo = await nextSequentialNumber(tx, 'credit_note_seq', 'CN', now.getFullYear(), 5);
          const dest = bankDeduct > 0 ? 'BANK' : 'CASH';

          await tx.orderReturn.create({
            data: {
              returnNum,
              creditNoteNo,
              orderId: existing.id,
              storeId,
              reason: isCancelled ? 'SHOPIFY_CANCELLED' : 'SHOPIFY_REFUND',
              customReason: `Shopify sync refund reconciliation (${opts?.createdFrom || 'sync'})`,
              status: 'COMPLETED',
              refundAmount: refundToDeduct,
              returnChannel: 'SHOPIFY',
              refundDestination: dest,
              processedBy: operatorName,
              notes: `Auto-reconciled Shopify refund (${creditNoteNo}) for ${existing.orderNumber}`,
            },
          });

          await applyTreasuryMutationInTx(tx, {
            txType: 'REFUND',
            cashDelta: cashDeduct > 0 ? -cashDeduct : 0,
            bankDelta: bankDeduct > 0 ? -bankDeduct : 0,
            profitImpactQar: -refundToDeduct,
            paymentChannel: bankDeduct > 0 ? 'BANK' : 'CASH',
            referenceType: 'ORDER_RETURN',
            referenceId: existing.orderNumber,
            operatorName,
            notes: `Shopify Refund ${creditNoteNo} for ${existing.orderNumber} (${refundToDeduct.toFixed(2)} QAR via ${dest})`,
          });

          const newInvRefunded = round2(Number(inv?.refundedAmountQar || 0) + refundToDeduct);
          const isFull = isCancelled || finStatus === 'refunded' || newInvRefunded + 0.01 >= round2(existing.totalQar);

          if (inv) {
            await tx.invoice.update({
              where: { id: inv.id },
              data: {
                status: isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
                refundedAmountQar: newInvRefunded,
                updatedAt: now,
              },
            });
          }

          await tx.order.update({
            where: { id: existing.id },
            data: {
              orderStatus: isCancelled ? 'CANCELLED' : isFull ? 'REFUNDED' : existing.orderStatus,
              paymentStatus: isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
              ...(isFull ? { hasInventoryDeficit: false } : {}),
              updatedAt: now,
            },
          });

          await writeAuditLog(tx, {
            action: 'SHOPIFY_ORDER_REFUNDED',
            cashierName: operatorName,
            storeId,
            entityType: 'Order',
            entityId: existing.orderNumber,
            details: `Auto-reconciled Shopify refund (${creditNoteNo}): -${refundToDeduct.toFixed(2)} QAR from ${dest}`,
          });
        } else if (
          (isCancelled || (finStatus === 'refunded' && unrecordedRefund > 0.01 && ledCashOrBankRemaining <= 0.01 && existingReturnTotal <= 0.01)) &&
          !['CANCELLED', 'REFUNDED', 'RTO'].includes(existing.orderStatus)
        ) {
          const now = new Date();
          const voidRefundAmount = Math.max(0, round2(targetShopifyRefund || (finStatus === 'refunded' ? existing.totalQar : 0)));
          if (existingReturnTotal <= 0.01) {
            const returnNum = `RET-SH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
            const creditNoteNo = await nextSequentialNumber(tx, 'credit_note_seq', 'CN', now.getFullYear(), 5);
            await tx.orderReturn.create({
              data: {
                returnNum,
                creditNoteNo,
                orderId: existing.id,
                storeId,
                reason: isCancelled ? 'SHOPIFY_CANCELLED' : 'SHOPIFY_REFUND',
                customReason: `Shopify sync unsettled void (${opts?.createdFrom || 'sync'})`,
                status: 'COMPLETED',
                refundAmount: voidRefundAmount,
                returnChannel: 'SHOPIFY',
                refundDestination: 'PENDING_VOID',
                processedBy: operatorName,
                notes: `Auto-voided unsettled Shopify order (${creditNoteNo}) for ${existing.orderNumber}`,
              },
            });
          }
          const itemsToRelease = await tx.orderItem.findMany({
            where: { orderId: existing.id },
            select: {
              id: true,
              productId: true,
              quantity: true,
              returnedQuantity: true,
              isBackorder: true,
              allocatedBatchId: true,
              batchId: true,
              power: true,
              cylinder: true,
              axis: true,
            },
          });
          for (const oi of itemsToRelease) {
            const rem = Math.max(0, oi.quantity - Number(oi.returnedQuantity || 0));
            if (rem <= 0) continue;
            const batchRef = oi.allocatedBatchId || oi.batchId || null;
            if (!oi.isBackorder && batchRef && batchRef !== 'NON_BATCHED') {
              await restoreStockInTx(tx, {
                productId: oi.productId,
                storeId,
                quantity: rem,
                batchId: batchRef,
                power: oi.power !== null ? String(oi.power) : null,
                cylinder: oi.cylinder !== null ? String(oi.cylinder) : null,
                axis: oi.axis,
              });
              await tx.stockAdjustment.create({
                data: {
                  id: `ADJ-SH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
                  productId: oi.productId,
                  storeId,
                  batchId: batchRef,
                  systemQty: 0,
                  countedQty: 0,
                  deltaQty: rem,
                  reason: 'RETURN',
                  note: `Shopify ${isCancelled ? 'Cancelled' : 'Refunded'} (${existing.orderNumber}) +${rem}`,
                },
              });
            }
            await tx.orderItem.update({
              where: { id: oi.id },
              data: { returnedQuantity: oi.quantity },
            });
          }
          if (inv && !['CANCELLED', 'REFUNDED'].includes(inv.status)) {
            await tx.invoice.update({
              where: { id: inv.id },
              data: {
                status: 'CANCELLED',
                ...(voidRefundAmount > 0 ? { refundedAmountQar: voidRefundAmount } : {}),
                updatedAt: now,
              },
            });
          }
          await tx.order.update({
            where: { id: existing.id },
            data: {
              orderStatus: 'CANCELLED',
              paymentStatus: existing.paymentStatus === 'PAID' ? 'REFUNDED' : 'CANCELLED',
              hasInventoryDeficit: false,
              updatedAt: now,
            },
          });
          await writeAuditLog(tx, {
            action: isCancelled ? 'SHOPIFY_ORDER_CANCELLED' : 'SHOPIFY_ORDER_REFUNDED',
            cashierName: operatorName,
            storeId,
            entityType: 'Order',
            entityId: existing.orderNumber,
            details: `Auto-${isCancelled ? 'cancelled' : 'voided unsettled refund'} via Shopify ${opts?.createdFrom || 'sync'}`,
          });
        } else if (shRefund > 0.01 && Math.abs(round2(inv?.refundedAmountQar) - shRefund) > 0.05 && existingReturnTotal === 0) {
          discrepancies.push({
            orderNumber,
            shopifyOrderId: shId,
            type: 'REFUND_MISMATCH',
            detail: `Refund mismatch: Shopify ${shRefund.toFixed(2)} vs POS ${round2(inv?.refundedAmountQar).toFixed(2)} QAR`,
          });
        }
      }

      return {
        status: Object.keys(ordUpdateData).length > 0 ? 'UPDATED' : 'ALREADY_SYNCED',
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        normalizedSource,
        discrepancies,
      };
    }

    if (isCancelled) {
      return { status: 'SKIPPED_CANCELLED', orderId, orderNumber, normalizedSource: false, discrepancies };
    }

    const { fullName, phone, email } = extractCustomerInfo(payload);
    const localPhone = normalizeQatarPhone(phone);
    const existingCust = await tx.customer.findFirst({
      where: {
        OR: [
          { phone },
          ...(localPhone ? [{ phone: { endsWith: localPhone } }] : []),
          ...(email ? [{ email: { equals: email, mode: 'insensitive' as const } }] : []),
        ],
      },
    });

    const customerId =
      existingCust?.id ||
      (
        await tx.customer.create({
          data: {
            id: `CUST-SH-${shId}`,
            phone,
            fullName,
            email,
          },
        })
      ).id;

    const createdAt = payload.created_at ? new Date(payload.created_at) : new Date();
    const gateways = (payload.payment_gateway_names || []).join(',').toLowerCase();
    const finStatus = String(payload.financial_status || 'pending').toLowerCase();
    const fulStatus = String(payload.fulfillment_status || '').toLowerCase();
    const isCod = gateways.includes('cash') || gateways.includes('cod');
    const isPaid = finStatus === 'paid' || finStatus === 'authorized';
    const paymentMethod = isCod ? 'CASH_ON_DELIVERY' : 'CREDIT_CARD';
    const isPendingBankSettlement = !isCod;
    const paymentStatus = isPendingBankSettlement ? 'PENDING' : isPaid ? 'PAID' : 'PENDING';
    const orderStatus = fulStatus === 'fulfilled' ? 'DELIVERED' : 'CONFIRMED';
    const invoiceStatus = isPendingBankSettlement ? 'PENDING_SETTLEMENT' : isPaid ? 'PAID' : 'ISSUED';
    const discountQar = round2(payload.total_discounts);
    const lineItemsSum = round2(
      (payload.line_items || []).reduce(
        (sum, li) => sum + round2(li.price) * Math.max(1, Number(li.quantity || 1)),
        0
      )
    );
    const totalLineItemsPrice = round2(payload.total_line_items_price);
    const subtotalQar =
      lineItemsSum > 0
        ? lineItemsSum
        : totalLineItemsPrice > 0
          ? totalLineItemsPrice
          : round2(payload.subtotal_price);
    const deliveryFeeQar = round2(payload.total_shipping_price_set?.shop_money?.amount);

    await tx.order.create({
      data: {
        id: orderId,
        orderNumber,
        userId: customerId,
        orderSource: 'SHOPIFY_ONLINE',
        customerName: fullName,
        customerPhone: phone,
        customerEmail: email,
        orderStatus,
        paymentMethod,
        paymentStatus,
        subtotalQar,
        discountQar,
        deliveryFeeQar,
        totalQar: shTotal,
        shippingAddress: addrObj ?? undefined,
        notes: `[${opts?.createdFrom || 'Shopify Sync'}] Imported ${orderNumber}`,
        hasInventoryDeficit: false,
        unitCostQar: 0,
        fulfillmentType: 'HOME_DELIVERY',
        salespersonName: 'Shopify Online',
        createdAt,
        updatedAt: createdAt,
      },
    });

    let anyDeficit = false;
    let totalOrderCost = 0;

    for (const li of payload.line_items || []) {
      const qty = Math.max(1, Number(li.quantity || 1));
      const unitPrice = round2(li.price);
      const liTotal = round2(unitPrice * qty);
      const shProdId = li.product_id ? String(li.product_id).trim() : '';
      const liTitle = String(li.title || '').trim();

      let product = shProdId
        ? await tx.product.findFirst({
            where: {
              OR: [
                { id: shProdId },
                ...( /^\d+$/.test(shProdId) ? [{ shopifyProductId: BigInt(shProdId) }] : [] ),
              ],
            },
            select: { id: true, productType: true, costPriceQar: true },
          })
        : null;

      if (!product && liTitle) {
        product = await tx.product.findFirst({
          where: { titleEn: { equals: liTitle, mode: 'insensitive' } },
          select: { id: true, productType: true, costPriceQar: true },
        });
      }

      if (!product) {
        anyDeficit = true;
        discrepancies.push({
          orderNumber,
          shopifyOrderId: shId,
          type: 'MISSING_PRODUCT',
          detail: `Shopify product '${liTitle}' (${shProdId}) not found in POS Product table`,
        });
        continue;
      }

      const pType = String(product.productType || '').toUpperCase();
      const { power, cylinder, axis, isPlano } = extractRx(li.properties, li.variant_title, pType);
      const isOptical = pType === 'MEDICAL_CONTACT_LENSES' || pType === 'COLORED_CONTACT_LENSES' || power !== null || cylinder !== null;
      const powerStr = isOptical ? formatPowerValue(power, isPlano) : null;
      const cylStr = isOptical && cylinder !== null ? formatPowerValue(cylinder, false) : null;

      const stockCheck = await getAvailableOpticalStockInTx(tx, {
        productId: product.id,
        isContactLensOrder: isOptical,
        isPlano,
        power: powerStr,
        cylinder: cylStr,
        axis,
      });

      let batchId: string | null = null;
      let costPriceQar = round2(product.costPriceQar);
      let isBackorder = false;

      if (stockCheck.available >= qty) {
        const alloc = await allocateAndDeductFefoBatchesInTx(tx, {
          productId: product.id,
          storeId,
          quantity: qty,
          isContactLensOrder: isOptical,
          isPlano,
          power: powerStr,
          cylinder: cylStr,
          axis,
          fallbackCostPriceQar: costPriceQar,
        });
        batchId = alloc.batchId;
        costPriceQar = alloc.costPriceQar > 0 ? round2(alloc.costPriceQar) : costPriceQar;
      } else {
        isBackorder = true;
        anyDeficit = true;
      }

      const itemCostTotal = round2(costPriceQar * qty);
      // Only subtract COGS from ledger profit when stock was actually deducted now;
      // backorder items incur COGS when PO stock is later allocated.
      if (!isBackorder) {
        totalOrderCost = round2(totalOrderCost + itemCostTotal);
      }
      const itemId = `ITEM-SH-${li.id || crypto.randomUUID()}`;

      await tx.orderItem.create({
        data: {
          id: itemId,
          orderId,
          productId: product.id,
          quantity: qty,
          unitPriceQar: unitPrice,
          lensPriceQar: 0,
          totalPriceQar: liTotal,
          isContactLensOrder: isOptical,
          isPlano,
          power: power !== null ? power : null,
          cylinder: cylinder !== null ? cylinder : null,
          axis: axis !== null ? axis : null,
          costPriceQar,
          grossProfitQar: round2(liTotal - itemCostTotal),
          batchId,
          allocatedBatchId: batchId,
          isBackorder,
          isFoc: false,
          returnedQuantity: 0,
          createdAt,
        },
      });
    }

    if (anyDeficit || totalOrderCost > 0) {
      await tx.order.update({
        where: { id: orderId },
        data: { hasInventoryDeficit: anyDeficit, unitCostQar: totalOrderCost },
      });
    }

    await tx.invoice.create({
      data: {
        id: invoiceId,
        invoiceNumber: orderNumber,
        orderId,
        customerName: fullName,
        customerPhone: phone,
        status: invoiceStatus,
        subtotalQar,
        taxRate: 0,
        taxTotalQar: 0,
        discountQar,
        deliveryFeeQar,
        totalQar: shTotal,
        refundedAmountQar: 0,
        issuedAt: createdAt,
        paidAt: !isPendingBankSettlement && isPaid ? createdAt : null,
        createdAt,
        updatedAt: createdAt,
        hasInventoryDeficit: anyDeficit,
        salespersonName: 'Shopify Online',
      },
    });

    if (!isPendingBankSettlement && isPaid && shTotal > 0) {
      await applyTreasuryMutationInTx(tx, {
        txType: 'SHOPIFY_SALE',
        cashDelta: isCod ? shTotal : 0,
        bankDelta: isCod ? 0 : shTotal,
        profitImpactQar: round2(shTotal - totalOrderCost),
        paymentChannel: isCod ? 'CASH' : 'BANK',
        referenceType: 'ORDER',
        referenceId: orderNumber,
        operatorName,
        notes: `Online Sale: ${orderNumber} (${paymentMethod} -> ${isCod ? 'CASH' : 'BANK'}) [${fullName}]`,
        enforceSufficiency: false,
        timestamp: createdAt,
      });
    }

    return {
      status: 'CREATED',
      orderId,
      orderNumber,
      normalizedSource: false,
      discrepancies,
    };
  }, { timeout: 30000 });
}

let lastShopifySyncAtMs = 0;
let inFlightSyncPromise: Promise<SyncMissingResult> | null = null;

export interface SyncMissingResult {
  ok: boolean;
  skipped?: boolean;
  importedCount: number;
  normalizedCount: number;
  discrepancies: ShopifyDiscrepancy[];
  checkedAt: string;
  totalShopifyOrders: number;
  message: string;
}

export async function syncMissingShopifyOrders(opts?: {
  force?: boolean;
  initiatedBy?: string;
}): Promise<SyncMissingResult> {
  const now = Date.now();
  if (!opts?.force && now - lastShopifySyncAtMs < 30_000) {
    return {
      ok: true,
      skipped: true,
      importedCount: 0,
      normalizedCount: 0,
      discrepancies: [],
      checkedAt: new Date(lastShopifySyncAtMs).toISOString(),
      totalShopifyOrders: 0,
      message: 'Recently synced with Shopify (< 30s cooldown).',
    };
  }

  if (inFlightSyncPromise) return inFlightSyncPromise;

  inFlightSyncPromise = (async (): Promise<SyncMissingResult> => {
    try {
      const domain = (process.env.SHOPIFY_STORE_DOMAIN || '').trim();
      const token = await getShopifyAccessToken();
      if (!domain || !token) {
        return {
          ok: false,
          importedCount: 0,
          normalizedCount: 0,
          discrepancies: [],
          checkedAt: new Date().toISOString(),
          totalShopifyOrders: 0,
          message: 'Shopify Admin API credentials not configured.',
        };
      }

      const res = await fetch(`https://${domain}/admin/api/2024-01/orders.json?status=any&limit=250`, {
        headers: { 'X-Shopify-Access-Token': token, Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) {
        return {
          ok: false,
          importedCount: 0,
          normalizedCount: 0,
          discrepancies: [],
          checkedAt: new Date().toISOString(),
          totalShopifyOrders: 0,
          message: `Shopify Admin API returned HTTP ${res.status}`,
        };
      }

      const json = (await res.json()) as { orders?: ShopifyOrderPayload[] };
      const orders = json.orders || [];
      let importedCount = 0;
      let normalizedCount = 0;
      const allDiscrepancies: ShopifyDiscrepancy[] = [];

      for (const so of orders) {
        const resItem = await upsertShopifyOrderFromPayload(so, {
          operatorName: opts?.initiatedBy || 'Shopify Auto-Reconciler',
          createdFrom: 'Shopify Reconciler',
        });
        if (resItem.status === 'CREATED') importedCount++;
        if (resItem.normalizedSource) normalizedCount++;
        if (resItem.discrepancies.length > 0) allDiscrepancies.push(...resItem.discrepancies);
      }

      lastShopifySyncAtMs = Date.now();
      return {
        ok: true,
        importedCount,
        normalizedCount,
        discrepancies: allDiscrepancies,
        checkedAt: new Date(lastShopifySyncAtMs).toISOString(),
        totalShopifyOrders: orders.length,
        message: `Checked ${orders.length} Shopify orders: ${importedCount} imported, ${normalizedCount} source-fixed, ${allDiscrepancies.length} alerts.`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown Shopify sync error';
      return {
        ok: false,
        importedCount: 0,
        normalizedCount: 0,
        discrepancies: [],
        checkedAt: new Date().toISOString(),
        totalShopifyOrders: 0,
        message: msg,
      };
    } finally {
      inFlightSyncPromise = null;
    }
  })();

  return inFlightSyncPromise;
}
