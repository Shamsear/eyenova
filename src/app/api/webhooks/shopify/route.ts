import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { writeAuditLog } from '@/lib/server-auth';
import {
  applyTreasuryMutationInTx,
  cleanOptStr,
  nextSequentialNumber,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';
import { upsertShopifyOrderFromPayload, type ShopifyOrderPayload } from '@/lib/shopify-order-sync';

export const dynamic = 'force-dynamic';

function verifyShopifyHmacSignature(
  rawBody: string,
  hmacHeader: string | null,
  secrets: (string | undefined)[]
): boolean {
  const sig = hmacHeader?.trim();
  if (!rawBody || !sig) return false;

  const sigBuf = Buffer.from(sig, 'utf8');
  for (const s of secrets) {
    const trimmed = s?.trim();
    if (!trimmed) continue;
    try {
      const digest = crypto
        .createHmac('sha256', trimmed)
        .update(rawBody, 'utf8')
        .digest('base64');
      const digestBuf = Buffer.from(digest, 'utf8');
      if (digestBuf.length === sigBuf.length && crypto.timingSafeEqual(digestBuf, sigBuf)) {
        return true;
      }
    } catch {
      // Try next secret
    }
  }
  return false;
}

interface ShopifyRefundLinePayload {
  quantity?: number;
  restock_type?: string;
  subtotal?: number | string;
  line_item?: {
    sku?: string | null;
    title?: string | null;
    variant_title?: string | null;
  } | null;
}

interface ShopifyWebhookPayload {
  id?: number | string;
  order_id?: number | string;
  name?: string;
  cancel_reason?: string | null;
  note?: string | null;
  restock?: boolean;
  total_price?: number | string;
  refund_line_items?: ShopifyRefundLinePayload[];
  transactions?: { kind?: string; status?: string; amount?: number | string }[];
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const hmacHeader = req.headers.get('x-shopify-hmac-sha256');
    const topic = (req.headers.get('x-shopify-topic') || '').trim().toLowerCase();
    const webhookId = req.headers.get('x-shopify-webhook-id')?.trim() || '';

    const secrets = [
      process.env.SHOPIFY_WEBHOOK_SECRET,
      process.env.SHOPIFY_CLIENT_SECRET,
      process.env.SHOPIFY_PREVIOUS_WEBHOOK_SECRET,
    ];
    if (!secrets.some((s) => Boolean(s?.trim()))) {
      console.error('[Shopify Webhook] Missing SHOPIFY_WEBHOOK_SECRET / SHOPIFY_CLIENT_SECRET');
      return NextResponse.json(
        { error: 'Shopify webhook secret not configured on server' },
        { status: 503 }
      );
    }

    if (!verifyShopifyHmacSignature(rawBody, hmacHeader, secrets)) {
      return NextResponse.json({ error: 'Invalid Shopify HMAC signature' }, { status: 401 });
    }

    const isOrderSyncTopic = ['orders/create', 'orders/updated', 'orders/paid'].includes(topic);
    const isCancelOrRefundTopic = topic === 'orders/cancelled' || topic === 'refunds/create';

    if (!isOrderSyncTopic && !isCancelOrRefundTopic) {
      await prisma.webhookLog.create({
        data: {
          provider: 'SHOPIFY',
          status: 'IGNORED_TOPIC',
          payload: { topic, webhookId },
        },
      });
      return NextResponse.json({ ok: true, ignored: true, topic });
    }

    if (isOrderSyncTopic) {
      if (webhookId) {
        const dup = await prisma.$queryRawUnsafe<{ id: string }[]>(
          `SELECT "id" FROM "WebhookLog"
           WHERE "provider" = 'SHOPIFY' AND "status" = 'PROCESSED'
             AND "payload"->>'webhookId' = $1
           LIMIT 1`,
          webhookId
        );
        if (dup.length > 0) {
          return NextResponse.json({ ok: true, deduplicated: true, topic, webhookId });
        }
      }

      const orderPayload = JSON.parse(rawBody) as ShopifyOrderPayload;
      const syncRes = await upsertShopifyOrderFromPayload(orderPayload, {
        operatorName: 'Shopify Webhook',
        createdFrom: `Shopify Webhook (${topic})`,
      });

      await prisma.webhookLog.create({
        data: {
          provider: 'SHOPIFY',
          status: 'PROCESSED',
          payload: {
            topic,
            webhookId,
            shopifyOrderId: String(orderPayload.id || ''),
            orderNumber: syncRes.orderNumber,
            syncStatus: syncRes.status,
            normalizedSource: syncRes.normalizedSource,
            discrepancies: syncRes.discrepancies.length,
          },
        },
      });

      return NextResponse.json({ ok: true, topic, ...syncRes });
    }

    const payload = JSON.parse(rawBody) as ShopifyWebhookPayload;
    const rawShopifyOrderId = String(
      topic === 'orders/cancelled' ? payload.id || '' : payload.order_id || ''
    ).trim();
    const shopifyRefundId = topic === 'refunds/create' ? String(payload.id || '').trim() : '';
    const orderName = String(payload.name || '').trim();
    const orderNameNoHash = orderName.replace(/^#/, '');

    // Idempotency guard via WebhookLog JSON payload check
    if (webhookId || shopifyRefundId) {
      const existingDup = await prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT "id" FROM "WebhookLog"
         WHERE "provider" = 'SHOPIFY'
           AND "status" = 'PROCESSED'
           AND (
             ($1 <> '' AND "payload"->>'webhookId' = $1)
             OR ($2 <> '' AND "payload"->>'shopifyRefundId' = $2)
           )
         LIMIT 1`,
        webhookId,
        shopifyRefundId
      );
      if (existingDup.length > 0) {
        return NextResponse.json({ ok: true, deduplicated: true });
      }
    }

    const candidateRefs = Array.from(
      new Set(
        [
          rawShopifyOrderId,
          rawShopifyOrderId ? `ORD-SH-${rawShopifyOrderId}` : '',
          rawShopifyOrderId ? `SH-${rawShopifyOrderId}` : '',
          orderName,
          orderNameNoHash,
          orderNameNoHash ? `SH-${orderNameNoHash}` : '',
          orderNameNoHash ? `ORD-SH-${orderNameNoHash}` : '',
        ].filter(Boolean)
      )
    );

    if (candidateRefs.length === 0) {
      return NextResponse.json({ error: 'Missing Shopify order identifier' }, { status: 400 });
    }

    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        `shopify-order:${rawShopifyOrderId}`
      );

      const matchedOrder = await tx.order.findFirst({
        where: {
          OR: [
            { id: { in: candidateRefs } },
            { orderNumber: { in: candidateRefs } },
            { paymentReference: { in: candidateRefs } },
          ],
        },
        include: {
          invoice: { take: 1, orderBy: { createdAt: 'desc' } },
        },
      });

      if (!matchedOrder) {
        await tx.webhookLog.create({
          data: {
            provider: 'SHOPIFY',
            status: 'IGNORED_NOT_FOUND',
            payload: {
              topic,
              webhookId,
              shopifyOrderId: rawShopifyOrderId,
              shopifyRefundId,
              orderName,
            },
          },
        });
        return { status: 'NOT_FOUND' as const };
      }

      // Lock Order & Items row-level FOR UPDATE
      await tx.$queryRawUnsafe(`SELECT "id" FROM "Order" WHERE "id" = $1 FOR UPDATE`, matchedOrder.id);
      const lockedInv = matchedOrder.invoice?.[0]
        ? await tx.$queryRawUnsafe<
            {
              id: string;
              invoiceNumber: string;
              status: string;
              totalQar: string;
              refundedAmountQar: string;
              paidAt: Date | null;
            }[]
          >(
            `SELECT "id", "invoiceNumber", "status", COALESCE("totalQar", 0)::text AS "totalQar",
                    COALESCE("refundedAmountQar", 0.00)::text AS "refundedAmountQar", "paidAt"
             FROM "Invoice"
             WHERE "id" = $1
             FOR UPDATE`,
            matchedOrder.invoice[0].id
          )
        : [];

      const inv = lockedInv[0] || null;
      const existingRetRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
        `SELECT COUNT(*)::bigint AS "cnt" FROM "OrderReturn" WHERE "orderId" = $1`,
        matchedOrder.id
      );
      const hasExistingReturn = Number(existingRetRows[0]?.cnt ?? 0) > 0;
      const isPosOriginRefundEcho =
        topic === 'refunds/create' &&
        hasExistingReturn &&
        /EyeNova POS/i.test(String(payload.note || ''));
      if (
        isPosOriginRefundEcho ||
        (hasExistingReturn &&
          (['CANCELLED', 'REFUNDED', 'RTO'].includes((matchedOrder.orderStatus || '').toUpperCase()) ||
            (inv && ['CANCELLED', 'REFUNDED'].includes(inv.status)))) ||
        matchedOrder.orderStatus === 'CANCELLED'
      ) {
        await tx.webhookLog.create({
          data: {
            provider: 'SHOPIFY',
            status: 'ALREADY_PROCESSED',
            payload: {
              topic,
              webhookId,
              shopifyOrderId: rawShopifyOrderId,
              shopifyRefundId,
              orderNumber: matchedOrder.orderNumber,
            },
          },
        });
        return { status: 'ALREADY_PROCESSED' as const };
      }

      const storeId = await resolveActiveStoreId(tx, null);
      const itemsRaw = await tx.$queryRawUnsafe<
        {
          id: string;
          productId: string;
          quantity: number;
          returnedQuantity: number;
          totalPriceQar: string;
          costPriceQar: string;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          batchId: string | null;
          allocatedBatchId: string | null;
          isBackorder: boolean;
          isFoc: boolean;
          sku: string | null;
          titleEn: string | null;
          prodCostPriceQar: string;
        }[]
      >(
        `SELECT oi."id", oi."productId", oi."quantity", COALESCE(oi."returnedQuantity", 0) AS "returnedQuantity",
                COALESCE(oi."totalPriceQar", 0)::text AS "totalPriceQar",
                COALESCE(oi."costPriceQar", 0)::text AS "costPriceQar",
                oi."power"::text AS "power", oi."cylinder"::text AS "cylinder", oi."axis",
                oi."batchId", oi."allocatedBatchId", COALESCE(oi."isBackorder", false) AS "isBackorder",
                COALESCE(oi."isFoc", false) AS "isFoc",
                p."sku", p."titleEn", COALESCE(p."costPriceQar", 0)::text AS "prodCostPriceQar"
         FROM "OrderItem" oi
         LEFT JOIN "Product" p ON p."id" = oi."productId"
         WHERE oi."orderId" = $1
         FOR UPDATE OF oi`,
        matchedOrder.id
      );

      const wasPaid = Boolean(
        inv?.paidAt ||
          inv?.status === 'PAID' ||
          matchedOrder.paymentStatus === 'PAID' ||
          matchedOrder.paymentStatus === 'PARTIALLY_REFUNDED'
      );

      const alreadyRefunded = inv ? Number(inv.refundedAmountQar || 0) : 0;
      const totalOrderQar = inv ? Number(inv.totalQar || 0) : Number(matchedOrder.totalQar || 0);
      const maxRefundable = Math.max(0, Math.round((totalOrderQar - alreadyRefunded) * 100) / 100);

      // Build target lines
      type ResolvedReturnLine = {
        orderItem: (typeof itemsRaw)[number];
        qty: number;
        refundAmount: number;
        restock: boolean;
      };
      const resolvedLines: ResolvedReturnLine[] = [];

      if (topic === 'orders/cancelled') {
        const defaultRestock = Boolean(payload.restock ?? true);
        for (const oi of itemsRaw) {
          const rem = Math.max(0, oi.quantity - Number(oi.returnedQuantity || 0));
          if (rem <= 0) continue;
          const unitVal = oi.quantity > 0 ? Number(oi.totalPriceQar || 0) / oi.quantity : 0;
          resolvedLines.push({
            orderItem: oi,
            qty: rem,
            refundAmount: Math.round(unitVal * rem * 100) / 100,
            restock: defaultRestock,
          });
        }
      } else {
        const refLines = Array.isArray(payload.refund_line_items) ? payload.refund_line_items : [];
        const usedPerItem = new Map<string, number>();

        for (const rl of refLines) {
          const reqQty = Math.max(0, Math.floor(Number(rl.quantity || 0)));
          if (reqQty <= 0) continue;
          const sku = (rl.line_item?.sku || '').trim().toLowerCase();
          const title = (rl.line_item?.title || '').trim().toLowerCase();

          const matched = itemsRaw.find((oi) => {
            const rem = Math.max(
              0,
              oi.quantity - Number(oi.returnedQuantity || 0) - (usedPerItem.get(oi.id) || 0)
            );
            if (rem <= 0) return false;
            if (sku && (oi.sku || '').trim().toLowerCase() === sku) return true;
            if (title && (oi.titleEn || '').trim().toLowerCase().includes(title)) return true;
            return false;
          });

          if (!matched) continue;
          const rem = Math.max(
            0,
            matched.quantity - Number(matched.returnedQuantity || 0) - (usedPerItem.get(matched.id) || 0)
          );
          const qty = Math.min(reqQty, rem);
          if (qty <= 0) continue;

          usedPerItem.set(matched.id, (usedPerItem.get(matched.id) || 0) + qty);
          const unitVal =
            matched.quantity > 0 ? Number(matched.totalPriceQar || 0) / matched.quantity : 0;
          const lineSub = Number(rl.subtotal ?? unitVal * qty) || unitVal * qty;
          const restockType = (rl.restock_type || 'return').toLowerCase();
          resolvedLines.push({
            orderItem: matched,
            qty,
            refundAmount: Math.round(lineSub * 100) / 100,
            restock: restockType !== 'no_restock',
          });
        }
      }

      const txRefundSum = Array.isArray(payload.transactions)
        ? payload.transactions
            .filter((t) => t.kind === 'refund' && (!t.status || t.status === 'success'))
            .reduce((s, t) => s + Number(t.amount || 0), 0)
        : 0;
      const lineSum = resolvedLines.reduce((s, l) => s + l.refundAmount, 0);
      const requestedRefund =
        topic === 'orders/cancelled'
          ? maxRefundable
          : txRefundSum > 0
          ? txRefundSum
          : lineSum > 0
          ? lineSum
          : Number(payload.total_price || 0);
      const refundTotalQar = Math.min(
        maxRefundable,
        Math.max(0, Math.round(requestedRefund * 100) / 100)
      );

      const now = new Date();
      const returnNum = `RET-SH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const creditNoteNo = await nextSequentialNumber(
        tx,
        'credit_note_seq',
        'CN',
        now.getFullYear(),
        5
      );
      const dest = wasPaid ? 'BANK' : 'PENDING_VOID';
      const returnReason =
        cleanOptStr(payload.cancel_reason) ||
        cleanOptStr(payload.note) ||
        (topic === 'orders/cancelled' ? 'SHOPIFY_CANCELLED' : 'SHOPIFY_REFUND');

      const createdReturn = await tx.orderReturn.create({
        data: {
          returnNum,
          creditNoteNo,
          orderId: matchedOrder.id,
          storeId,
          reason: returnReason,
          customReason: `Shopify webhook ${topic}`,
          status: 'COMPLETED',
          refundAmount: refundTotalQar,
          returnChannel: 'SHOPIFY',
          refundDestination: dest,
          processedBy: 'Shopify Webhook',
          notes: `Webhook ${topic}${shopifyRefundId ? ` (Refund #${shopifyRefundId})` : ''}`,
        },
      });

      let restockedCogsTotal = 0;
      let writeOffLossTotal = 0;

      for (const rl of resolvedLines) {
        const oi = rl.orderItem;
        const unitCost = oi.isFoc
          ? 0
          : Number(oi.costPriceQar || 0) || Number(oi.prodCostPriceQar || 0);
        const batchRef = oi.allocatedBatchId || oi.batchId || null;
        const canRestock =
          rl.restock && !oi.isBackorder && Boolean(batchRef) && batchRef !== 'NON_BATCHED';

        if (canRestock && batchRef) {
          await restoreStockInTx(tx, {
            productId: oi.productId,
            storeId,
            quantity: rl.qty,
            batchId: batchRef,
            power: oi.power,
            cylinder: oi.cylinder,
            axis: oi.axis,
          });
          restockedCogsTotal += unitCost * rl.qty;
          await tx.stockAdjustment.create({
            data: {
              id: `ADJ-SH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
              productId: oi.productId,
              storeId,
              batchId: batchRef,
              systemQty: 0,
              countedQty: 0,
              deltaQty: rl.qty,
              reason: 'RETURN',
              note: `Shopify Webhook Return ${creditNoteNo} (${matchedOrder.orderNumber}) +${rl.qty}`,
            },
          });
        } else if (!rl.restock && !oi.isBackorder) {
          const loss = Math.round(unitCost * rl.qty * 100) / 100;
          writeOffLossTotal += loss;
          await tx.inventoryWriteOff.create({
            data: {
              id: `WO-SH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
              productId: oi.productId,
              batchId: batchRef,
              power: oi.power,
              cylinder: oi.cylinder,
              axis: oi.axis,
              quantity: rl.qty,
              unitCostQar: unitCost,
              totalLossQar: loss,
              reason: 'DAMAGED_LEAKAGE',
              notes: `Shopify Webhook non-restocked return (${creditNoteNo})`,
              writtenOffBy: 'Shopify Webhook',
            },
          });
        }

        await tx.orderReturnItem.create({
          data: {
            returnId: createdReturn.id,
            orderItemId: oi.id,
            productId: oi.productId,
            batchId: batchRef,
            power: oi.power,
            cylinder: oi.cylinder,
            axis: oi.axis,
            quantity: rl.qty,
            refundPrice: rl.refundAmount,
            restocked: canRestock,
            condition: canRestock ? 'RESTOCKED' : 'DAMAGED',
          },
        });

        await tx.orderItem.update({
          where: { id: oi.id },
          data: {
            returnedQuantity: Math.min(oi.quantity, Number(oi.returnedQuantity || 0) + rl.qty),
          },
        });
      }

      if (writeOffLossTotal > 0) {
        await applyTreasuryMutationInTx(tx, {
          txType: 'INVENTORY_WRITEOFF',
          cashDelta: 0,
          bankDelta: 0,
          profitImpactQar: -Math.round(writeOffLossTotal * 100) / 100,
          paymentChannel: 'BANK',
          referenceType: 'ORDER_RETURN',
          referenceId: creditNoteNo,
          operatorName: 'Shopify Webhook',
          notes: `Shopify non-restocked return write-off (${creditNoteNo}): ${writeOffLossTotal.toFixed(2)} QAR`,
        });
      }

      if (wasPaid && refundTotalQar > 0) {
        await applyTreasuryMutationInTx(tx, {
          txType: 'REFUND',
          cashDelta: 0,
          bankDelta: -refundTotalQar,
          profitImpactQar: -Math.round((refundTotalQar - restockedCogsTotal) * 100) / 100,
          paymentChannel: 'BANK',
          referenceType: 'ORDER_RETURN',
          referenceId: creditNoteNo,
          operatorName: 'Shopify Webhook',
          notes: `Shopify ${topic} refund ${creditNoteNo} for ${matchedOrder.orderNumber}`,
        });
      }

      const newRefundedTotal = Math.round((alreadyRefunded + refundTotalQar) * 100) / 100;
      const isFullRefund =
        topic === 'orders/cancelled' || newRefundedTotal + 0.01 >= totalOrderQar;

      if (inv) {
        await tx.invoice.update({
          where: { id: inv.id },
          data: {
            status: isFullRefund ? (wasPaid ? 'REFUNDED' : 'CANCELLED') : 'PARTIALLY_REFUNDED',
            refundedAmountQar: newRefundedTotal,
            updatedAt: now,
          },
        });
      }

      await tx.order.update({
        where: { id: matchedOrder.id },
        data: {
          orderStatus: isFullRefund ? 'CANCELLED' : matchedOrder.orderStatus,
          paymentStatus: isFullRefund
            ? wasPaid
              ? 'REFUNDED'
              : 'CANCELLED'
            : 'PARTIALLY_REFUNDED',
          ...(isFullRefund ? { hasInventoryDeficit: false } : {}),
          updatedAt: now,
        },
      });

      await writeAuditLog(tx, {
        action: topic === 'orders/cancelled' ? 'SHOPIFY_ORDER_CANCELLED' : 'SHOPIFY_ORDER_REFUNDED',
        cashierName: 'Shopify Webhook',
        storeId,
        entityType: 'Order',
        entityId: matchedOrder.orderNumber,
        details: `Processed ${topic} (${creditNoteNo}): ${refundTotalQar.toFixed(2)} QAR`,
      });

      await tx.webhookLog.create({
        data: {
          provider: 'SHOPIFY',
          status: 'PROCESSED',
          payload: {
            topic,
            webhookId,
            shopifyOrderId: rawShopifyOrderId,
            shopifyRefundId,
            orderNumber: matchedOrder.orderNumber,
            creditNoteNo,
            refundTotalQar,
          },
        },
      });

      return { status: 'PROCESSED' as const, creditNoteNo, refundTotalQar };
    });

    return NextResponse.json({ ok: true, ...outcome });
  } catch (err: unknown) {
    console.error('[Shopify Webhook] Error:', err);
    const message = err instanceof Error ? err.message : 'Shopify webhook handler error';
    try {
      await prisma.webhookLog.create({
        data: {
          provider: 'SHOPIFY',
          status: 'FAILED',
          payload: {
            topic: req.headers.get('x-shopify-topic') || '',
            webhookId: req.headers.get('x-shopify-webhook-id') || '',
            error: message,
          },
        },
      });
    } catch {
      // ignore logging errors
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
