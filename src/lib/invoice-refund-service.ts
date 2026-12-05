import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import {
  ServerSessionUser,
  verifyManagerPinOverride,
  writeAuditLog,
} from '@/lib/server-auth';
import {
  adjustShiftCashRefundsInTx,
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  extractSplitAmounts,
  isAggregatorSourceOrMethod,
  isDeferredCodMethod,
  isPendingBankMethod,
  nextSequentialNumber,
  normalizeQatarPhone,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';
import {
  extractOrderSettlementAndCommission,
  getChannelKey,
} from '@/lib/finance-helpers';
import { cancelOrRefundShopifyOrder, resolveShopifyOrderRef } from '@/lib/shopify';

export type RefundDestinationType =
  | 'STORE_CREDIT'
  | 'CASH'
  | 'BANK'
  | 'AGGREGATOR_CLAWBACK'
  | 'PENDING_VOID';

export type ReturnItemCondition = 'RESTOCKED' | 'NOT_AVAILABLE' | 'DAMAGED' | 'EXPIRED' | 'DEFECTIVE';

export interface RefundLineRequest {
  orderItemId?: string;
  productId: string;
  productTitle?: string;
  quantityToReturn: number;
  refundAmountQar: number;
  restockToInventory?: boolean;
  condition?: ReturnItemCondition;
  batchId?: string | null;
  power?: string | number | null;
  cylinder?: string | number | null;
  axis?: number | null;
}

export interface ProcessRefundRequest {
  invoiceId: string;
  reason?: string;
  customReason?: string;
  refundDestination?: RefundDestinationType;
  refundStock?: boolean;
  condition?: ReturnItemCondition;
  cashSource?: 'DRAWER' | 'SAFE';
  isCodRefusal?: boolean;
  commissionReversedQar?: number;
  netClawbackQar?: number;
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
        'Manager PIN is required for staff operators to authorize a refund or return.'
      );
    }
    const check = await verifyManagerPinOverride(pin);
    if (!check.ok || !check.manager) {
      throw new BusinessValidationError('Invalid Manager / Admin PIN override.');
    }
    approverName = `${session.fullName} (Approved by ${check.manager.fullName})`;
  }

  const reason = cleanOptStr(req.reason) || (req.isCodRefusal ? 'COD_REFUSED_RTO' : 'CUSTOMER_RETURN');
  const customReason = cleanOptStr(req.customReason);
  const defaultRestock = req.refundStock ?? true;
  const defaultCondition: ReturnItemCondition =
    req.condition || (defaultRestock ? 'RESTOCKED' : 'DAMAGED');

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
        paidAt: Date | null;
        customerName: string;
        customerPhone: string;
      }[]
    >(
      `
      SELECT "id", "orderId", "invoiceNumber", "status", COALESCE("totalQar", 0)::text AS "totalQar",
             COALESCE("refundedAmountQar", 0.00)::text AS "refundedAmountQar",
             "paidAt", "customerName", "customerPhone"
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

    const orderItemsRaw = inv.orderId
      ? await tx.$queryRawUnsafe<
          {
            id: string;
            productId: string;
            quantity: number;
            returnedQuantity: number;
            unitPriceQar: string;
            totalPriceQar: string;
            power: string | null;
            cylinder: string | null;
            axis: number | null;
            costPriceQar: string;
            batchId: string | null;
            allocatedBatchId: string | null;
            isBackorder: boolean;
            isFoc: boolean;
            sku: string | null;
            titleEn: string | null;
            prodCostPriceQar: string;
          }[]
        >(
          `
          SELECT oi."id", oi."productId", oi."quantity", COALESCE(oi."returnedQuantity", 0) AS "returnedQuantity",
                 COALESCE(oi."unitPriceQar", 0)::text AS "unitPriceQar",
                 COALESCE(oi."totalPriceQar", 0)::text AS "totalPriceQar",
                 oi."power"::text AS "power", oi."cylinder"::text AS "cylinder", oi."axis",
                 COALESCE(oi."costPriceQar", 0)::text AS "costPriceQar",
                 oi."batchId", oi."allocatedBatchId", COALESCE(oi."isBackorder", false) AS "isBackorder",
                 COALESCE(oi."isFoc", false) AS "isFoc",
                 p."sku", p."titleEn", COALESCE(p."costPriceQar", 0)::text AS "prodCostPriceQar"
          FROM "OrderItem" oi
          LEFT JOIN "Product" p ON p."id" = oi."productId"
          WHERE oi."orderId" = $1
          FOR UPDATE OF oi
          `,
          inv.orderId
        )
      : [];

    const orderRecord = inv.orderId
      ? await tx.order.findUnique({ where: { id: inv.orderId } })
      : null;

    const channelKey = getChannelKey(orderRecord?.orderSource, orderRecord?.paymentMethod);
    const isAggregator = isAggregatorSourceOrMethod(orderRecord?.orderSource, orderRecord?.paymentMethod);
    const isPendingBank = !isAggregator && isPendingBankMethod(orderRecord?.paymentMethod, orderRecord?.paymentReference);
    const isDeferredCod = !isAggregator && isDeferredCodMethod(orderRecord?.paymentMethod);
    const isSplitOrder =
      (orderRecord?.paymentMethod || '').toUpperCase() === 'SPLIT' ||
      (orderRecord?.paymentReference || '').toUpperCase().includes('SPLIT:');

    const totalPaid = Number(inv.totalQar || 0);
    const alreadyRefunded = Number(inv.refundedAmountQar || 0);
    const maxRefundable = Math.max(0, Math.round((totalPaid - alreadyRefunded) * 100) / 100);

    const cashOrAggSettled = Boolean(
      inv.paidAt !== null ||
        orderRecord?.paymentStatus === 'PAID' ||
        /payout|settled/i.test(orderRecord?.notes || '')
    );

    let splitCashPaidRemaining = 0;
    let splitCardPendingRemaining = 0;
    let splitPriorPaidRefunds = 0;
    if (!isAggregator && isSplitOrder && !cashOrAggSettled) {
      const splitAmounts = extractSplitAmounts(orderRecord?.paymentReference, totalPaid);
      if (inv.orderId) {
        const retSums = await tx.$queryRawUnsafe<{ paidSum: string; voidSum: string }[]>(
          `SELECT
             COALESCE(SUM(CASE WHEN "refundDestination" <> 'PENDING_VOID' THEN "refundAmount" ELSE 0 END), 0)::text AS "paidSum",
             COALESCE(SUM(CASE WHEN "refundDestination" = 'PENDING_VOID' THEN "refundAmount" ELSE 0 END), 0)::text AS "voidSum"
           FROM "OrderReturn" WHERE "orderId" = $1`,
          inv.orderId
        );
        splitPriorPaidRefunds = Number(retSums[0]?.paidSum || 0);
        const priorVoidRefunds = Number(retSums[0]?.voidSum || 0);
        splitCashPaidRemaining = Math.max(0, Math.round((splitAmounts.cash - splitPriorPaidRefunds) * 100) / 100);
        splitCardPendingRemaining = Math.max(0, Math.round((splitAmounts.card - priorVoidRefunds) * 100) / 100);
      } else {
        splitCashPaidRemaining = splitAmounts.cash;
        splitCardPendingRemaining = splitAmounts.card;
      }
    }

    const settledAggregator = isAggregator && cashOrAggSettled;
    const paidRegularOrder =
      !isAggregator &&
      (isPendingBank || isDeferredCod
        ? Boolean(inv.status === 'PAID' || cashOrAggSettled)
        : isSplitOrder
        ? Boolean(inv.status === 'PAID' || cashOrAggSettled || splitCashPaidRemaining > 0.005)
        : Boolean(
            inv.status === 'PAID' ||
              inv.paidAt !== null ||
              orderRecord?.paymentStatus === 'PAID' ||
              orderRecord?.paymentStatus === 'PARTIALLY_REFUNDED'
          ));

    const wasPaid = isAggregator ? settledAggregator : paidRegularOrder;

    // Resolve and enforce Refund Destination
    let dest = cleanOptStr(req.refundDestination)?.toUpperCase() || '';
    if (!wasPaid) {
      if (!dest) {
        dest = 'PENDING_VOID';
      } else if (dest !== 'PENDING_VOID') {
        throw new BusinessValidationError(
          `Cannot issue ${dest} refund on an unpaid / ${isAggregator ? 'pending-settlement' : 'pending Bank-settlement / COD'} invoice. Use PENDING_VOID to cancel/return unpaid goods without cash/credit payout.`
        );
      }
    } else if (!isAggregator && isSplitOrder && !cashOrAggSettled) {
      if (!dest) dest = splitCashPaidRemaining > 0.005 ? 'STORE_CREDIT' : 'PENDING_VOID';
      if (!['STORE_CREDIT', 'CASH', 'BANK', 'PENDING_VOID'].includes(dest)) {
        throw new BusinessValidationError(
          'Refund destination must be STORE_CREDIT, CASH, BANK, or PENDING_VOID for unsettled Split invoices.'
        );
      }
    } else {
      if (!dest) dest = 'STORE_CREDIT';
      if (dest === 'PENDING_VOID') {
        throw new BusinessValidationError(
          `Paid invoices cannot use PENDING_VOID. Choose STORE_CREDIT, CASH, BANK${isAggregator ? ', or AGGREGATOR_CLAWBACK' : ''}.`
        );
      }
      if (dest === 'AGGREGATOR_CLAWBACK' && !isAggregator) {
        throw new BusinessValidationError(
          'AGGREGATOR_CLAWBACK is only available for settled Snoonu, Talabat, or Rafeeq orders.'
        );
      }
      if (!['STORE_CREDIT', 'CASH', 'BANK', 'AGGREGATOR_CLAWBACK'].includes(dest)) {
        throw new BusinessValidationError(
          'Refund destination must be STORE_CREDIT, CASH, BANK, or AGGREGATOR_CLAWBACK.'
        );
      }
    }

    let activeItems: RefundLineRequest[] = (req.itemsToReturn || []).filter(
      (i) => Number(i.quantityToReturn) > 0
    );

    // Full remaining-balance fallback when line array is omitted
    if (activeItems.length === 0 && orderItemsRaw.length > 0 && maxRefundable > 0) {
      const returnableLines = orderItemsRaw
        .map((oi) => ({
          ...oi,
          remainingQty: Math.max(0, Number(oi.quantity) - Number(oi.returnedQuantity || 0)),
        }))
        .filter((oi) => oi.remainingQty > 0);

      if (returnableLines.length === 0) {
        throw new BusinessValidationError('All items on this invoice have already been returned.');
      }

      const remSubtotal = returnableLines.reduce((s, oi) => {
        const unitVal =
          Number(oi.quantity) > 0
            ? Number(oi.totalPriceQar || 0) / Number(oi.quantity)
            : Number(oi.unitPriceQar || 0);
        return s + unitVal * oi.remainingQty;
      }, 0);

      activeItems = returnableLines.map((oi, idx) => {
        const unitVal =
          Number(oi.quantity) > 0
            ? Number(oi.totalPriceQar || 0) / Number(oi.quantity)
            : Number(oi.unitPriceQar || 0);
        const lineWeight =
          remSubtotal > 0 ? (unitVal * oi.remainingQty) / remSubtotal : 1 / returnableLines.length;
        const prevSum = returnableLines.slice(0, idx).reduce((acc, prev) => {
          const pUnit =
            Number(prev.quantity) > 0
              ? Number(prev.totalPriceQar || 0) / Number(prev.quantity)
              : Number(prev.unitPriceQar || 0);
          const w =
            remSubtotal > 0 ? (pUnit * prev.remainingQty) / remSubtotal : 1 / returnableLines.length;
          return acc + Math.round(maxRefundable * w * 100) / 100;
        }, 0);

        const share =
          idx === returnableLines.length - 1
            ? Math.max(0, Math.round((maxRefundable - prevSum) * 100) / 100)
            : Math.round(maxRefundable * lineWeight * 100) / 100;

        return {
          orderItemId: oi.id,
          productId: oi.productId,
          productTitle: oi.titleEn || undefined,
          quantityToReturn: oi.remainingQty,
          refundAmountQar: share,
          restockToInventory: defaultRestock,
          condition: defaultCondition,
          batchId: oi.allocatedBatchId || oi.batchId,
          power: oi.power,
          cylinder: oi.cylinder,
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

    if (!isAggregator && isSplitOrder && !cashOrAggSettled) {
      if (dest !== 'PENDING_VOID' && totalReturnRefund > splitCashPaidRemaining + 0.01) {
        throw new BusinessValidationError(
          `Unsettled Split invoice has only ${splitCashPaidRemaining.toFixed(2)} QAR remaining from the Cash payment (${splitCardPendingRemaining.toFixed(2)} QAR Card is pending Bank settlement). Refund up to ${splitCashPaidRemaining.toFixed(2)} QAR via Cash/Store Credit/Bank, settle the Card portion first, or use PENDING_VOID for up to ${splitCardPendingRemaining.toFixed(2)} QAR of the unpaid Card portion.`
        );
      }
      if (dest === 'PENDING_VOID' && totalReturnRefund > splitCardPendingRemaining + 0.01) {
        throw new BusinessValidationError(
          `Pending Card void (${totalReturnRefund.toFixed(2)} QAR) exceeds remaining unpaid Card portion (${splitCardPendingRemaining.toFixed(2)} QAR).`
        );
      }
    }

    const now = new Date();
    const qYear = parseInt(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric' }).format(now),
      10
    );
    const returnNum = `RET-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()
      .slice(0, 5)}`;
    const creditNoteNo = await nextSequentialNumber(tx, 'credit_note_seq', 'CN', qYear, 5);
    const returnId = crypto.randomUUID();

    // Compute aggregator commission reversal & net clawback if applicable
    let commissionReversedQar = 0;
    let netClawbackQar = 0;
    if (isAggregator && wasPaid) {
      const origNetSold = Math.max(0, Number(orderRecord?.subtotalQar || totalPaid) - Number(orderRecord?.discountQar || 0));
      const { commPct } = extractOrderSettlementAndCommission({
        channelKey,
        paymentStatus: orderRecord?.paymentStatus,
        notes: orderRecord?.notes,
        netSoldQar: origNetSold > 0 ? origNetSold : totalPaid,
      });

      if (typeof req.commissionReversedQar === 'number' && Number.isFinite(req.commissionReversedQar)) {
        commissionReversedQar = Math.max(0, Math.min(totalReturnRefund, Math.round(req.commissionReversedQar * 100) / 100));
      } else {
        commissionReversedQar = Math.round(totalReturnRefund * (commPct / 100) * 100) / 100;
      }

      if (typeof req.netClawbackQar === 'number' && Number.isFinite(req.netClawbackQar)) {
        netClawbackQar = Math.max(0, Math.min(totalReturnRefund, Math.round(req.netClawbackQar * 100) / 100));
      } else {
        netClawbackQar = Math.max(0, Math.round((totalReturnRefund - commissionReversedQar) * 100) / 100);
      }
    }

    const settlementAdjusted = dest !== 'AGGREGATOR_CLAWBACK';
    const shopifySyncLines: { sku?: string | null; title?: string | null; quantity: number; refundAmountQar: number }[] = [];
    let anyRestocked = false;
    let totalWriteOffLoss = 0;

    if (inv.orderId) {
      await tx.$executeRawUnsafe(
        `
        INSERT INTO "OrderReturn"
          ("id", "returnNum", "creditNoteNo", "orderId", "storeId", "reason", "customReason", "status", "refundAmount",
           "returnChannel", "refundDestination", "commissionReversedQar", "netClawbackQar", "settlementAdjusted",
           "notes", "processedBy", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'COMPLETED', $8, $9, $10, $11, $12, $13, $14, $15, now(), now())
        `,
        returnId,
        returnNum,
        creditNoteNo,
        inv.orderId,
        storeId,
        reason,
        customReason,
        totalReturnRefund,
        channelKey,
        dest,
        commissionReversedQar,
        netClawbackQar,
        settlementAdjusted,
        `Return for Invoice #${inv.invoiceNumber} (${creditNoteNo}) via ${dest}${customReason ? ` — ${customReason}` : ''}`,
        approverName
      );

      for (const item of activeItems) {
        const matchedOi = item.orderItemId
          ? orderItemsRaw.find((o) => o.id === item.orderItemId)
          : orderItemsRaw.find(
              (o) =>
                o.productId === item.productId &&
                Math.max(0, Number(o.quantity) - Number(o.returnedQuantity || 0)) >= item.quantityToReturn
            ) || orderItemsRaw.find((o) => o.productId === item.productId);

        if (matchedOi) {
          const remainingQty = Math.max(0, Number(matchedOi.quantity) - Number(matchedOi.returnedQuantity || 0));
          if (item.quantityToReturn > remainingQty) {
            throw new BusinessValidationError(
              `Cannot return ${item.quantityToReturn} of '${matchedOi.titleEn || item.productId}': only ${remainingQty} unreturned unit(s) remain (sold: ${matchedOi.quantity}, already returned: ${matchedOi.returnedQuantity}).`
            );
          }
          matchedOi.returnedQuantity += item.quantityToReturn;
          await tx.$executeRawUnsafe(
            `UPDATE "OrderItem" SET "returnedQuantity" = COALESCE("returnedQuantity", 0) + $1 WHERE "id" = $2`,
            item.quantityToReturn,
            matchedOi.id
          );
        }

        const shouldRestock = item.restockToInventory ?? defaultRestock;
        const itemCondition: ReturnItemCondition = shouldRestock
          ? 'RESTOCKED'
          : item.condition && item.condition !== 'RESTOCKED'
            ? item.condition
            : defaultCondition !== 'RESTOCKED'
              ? defaultCondition
              : 'DAMAGED';

        const retPower =
          item.power !== undefined && item.power !== null
            ? String(item.power)
            : matchedOi?.power ?? null;
        const retCyl =
          item.cylinder !== undefined && item.cylinder !== null
            ? String(item.cylinder)
            : matchedOi?.cylinder ?? null;
        const retAxis = item.axis ?? matchedOi?.axis ?? null;
        const sourceBatchId = item.batchId ?? matchedOi?.allocatedBatchId ?? matchedOi?.batchId ?? null;
        let finalBatchId = sourceBatchId;

        if (shouldRestock && (!matchedOi || !matchedOi.isBackorder)) {
          anyRestocked = true;
          finalBatchId = await restoreStockInTx(tx, {
            productId: item.productId,
            storeId,
            batchId: sourceBatchId,
            quantity: item.quantityToReturn,
            power: retPower,
            cylinder: retCyl,
            axis: retAxis,
            costPriceQar: Number(matchedOi?.costPriceQar || 0),
            isFoc: Boolean(matchedOi?.isFoc),
            restockBatchPrefix: 'RET',
          });
        } else if (!shouldRestock && (!matchedOi || !matchedOi.isBackorder)) {
          if (itemCondition === 'NOT_AVAILABLE') {
            await tx.stockAdjustment.create({
              data: {
                id: crypto.randomUUID(),
                productId: item.productId,
                storeId,
                batchId: sourceBatchId,
                systemQty: 0,
                countedQty: 0,
                deltaQty: 0,
                reason: 'RETURN_UNFULFILLED',
                note: `${returnNum} (${creditNoteNo}): ${item.quantityToReturn}x refunded as NOT_AVAILABLE (no restock or write-off)`,
              },
            });
          } else {
            // Record damaged/expired/defective write-off cleanly instead of silently discarding
            const unitCost = matchedOi?.isFoc
              ? 0
              : Number(matchedOi?.costPriceQar || 0) > 0
                ? Number(matchedOi?.costPriceQar || 0)
                : Number(matchedOi?.prodCostPriceQar || 0);
            const itemLoss = Math.round(unitCost * item.quantityToReturn * 100) / 100;
            totalWriteOffLoss += itemLoss;

            const writeOffReason =
              itemCondition === 'EXPIRED'
                ? 'EXPIRED'
                : itemCondition === 'DEFECTIVE'
                  ? 'DEFECTIVE_BATCH'
                  : 'DAMAGED_LEAKAGE';

            await tx.$executeRawUnsafe(
              `
              INSERT INTO "InventoryWriteOff"
                ("id", "productId", "batchId", "power", "cylinder", "axis", "quantity", "unitCostQar", "totalLossQar", "reason", "writtenOffBy", "date", "notes", "createdAt")
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::"WriteoffReason", $11, now(), $12, now())
              `,
              crypto.randomUUID(),
              item.productId,
              sourceBatchId,
              retPower,
              retCyl,
              retAxis,
              item.quantityToReturn,
              unitCost,
              itemLoss,
              writeOffReason,
              approverName,
              `Non-restocked return ${returnNum} (${creditNoteNo}) for ${inv.invoiceNumber} — Condition: ${itemCondition}`
            );

            await tx.stockAdjustment.create({
              data: {
                id: crypto.randomUUID(),
                productId: item.productId,
                storeId,
                batchId: sourceBatchId,
                systemQty: 0,
                countedQty: 0,
                deltaQty: 0,
                reason: 'RETURN_SCRAP',
                note: `${returnNum} (${creditNoteNo}): ${item.quantityToReturn}x returned as ${itemCondition} (not restocked to shelf)`,
              },
            });
          }
        }

        await tx.$executeRawUnsafe(
          `
          INSERT INTO "OrderReturnItem"
            ("id", "returnId", "orderItemId", "productId", "batchId", "power", "cylinder", "axis", "quantity", "refundPrice", "restocked", "condition")
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          `,
          crypto.randomUUID(),
          returnId,
          matchedOi?.id ?? null,
          item.productId,
          finalBatchId,
          retPower,
          retCyl,
          retAxis,
          item.quantityToReturn,
          item.refundAmountQar,
          shouldRestock,
          itemCondition
        );

        shopifySyncLines.push({
          sku: matchedOi?.sku ?? null,
          title: item.productTitle || matchedOi?.titleEn || null,
          quantity: item.quantityToReturn,
          refundAmountQar: item.refundAmountQar,
        });
      }
    }

    if (totalWriteOffLoss > 0) {
      await applyTreasuryMutationInTx(tx, {
        txType: 'INVENTORY_WRITEOFF',
        cashDelta: 0,
        bankDelta: 0,
        profitImpactQar: -totalWriteOffLoss,
        paymentChannel: 'BANK',
        referenceType: 'ORDER_RETURN',
        referenceId: creditNoteNo,
        operatorName: approverName,
        notes: `Damaged / Scrapped Return ${returnNum} (${creditNoteNo}): ${totalWriteOffLoss.toFixed(2)} QAR inventory write-off`,
      });
    }

    const newTotalRefunded = Math.round((alreadyRefunded + totalReturnRefund) * 100) / 100;
    const isFullRefund = newTotalRefunded + 0.01 >= totalPaid;
    const newInvoiceStatus = isFullRefund
      ? req.isCodRefusal || dest === 'PENDING_VOID'
        ? 'CANCELLED'
        : 'REFUNDED'
      : 'PARTIALLY_REFUNDED';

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
          ...(isFullRefund
            ? {
                orderStatus: req.isCodRefusal ? 'RTO' : 'CANCELLED',
                paymentStatus:
                  wasPaid && (dest !== 'PENDING_VOID' || splitPriorPaidRefunds > 0) ? 'REFUNDED' : 'CANCELLED',
                hasInventoryDeficit: false,
              }
            : {
                paymentStatus: 'PARTIALLY_REFUNDED',
              }),
          updatedAt: now,
        },
      });
    }

    // Track COD Refusal & auto-block repeat offenders (>= 2 refusals)
    if (req.isCodRefusal) {
      let codCustId = orderRecord?.userId || null;
      const cleanPhone = cleanOptStr(inv.customerPhone);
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
              blockReason: `Auto-blocked after ${cust.codRefusalCount} refused COD deliveries (latest: ${inv.invoiceNumber})`,
            },
          });
        }
      }
    }

    // Refund Destination Accounting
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
        notes: `Store Credit Issued (${creditNoteNo}): Return #${returnNum} for Invoice ${inv.invoiceNumber} (+${totalReturnRefund.toFixed(2)} QAR)`,
      });
    } else if (dest === 'AGGREGATOR_CLAWBACK') {
      // Deferred deduction against next Snoonu / Talabat / Rafeeq payout statement (handled by AggregatorSettlementModal)
      await applyTreasuryMutationInTx(tx, {
        txType: 'AGGREGATOR_CLAWBACK',
        cashDelta: 0,
        bankDelta: 0,
        profitImpactQar: -netClawbackQar,
        paymentChannel: channelKey,
        referenceType: 'ORDER_RETURN',
        referenceId: creditNoteNo,
        operatorName: approverName,
        notes: `${channelKey} Pending Payout Clawback (${creditNoteNo}) for ${inv.invoiceNumber}: Gross ${totalReturnRefund.toFixed(2)} QAR, Comm Reversal ${commissionReversedQar.toFixed(2)} QAR, Net Deduction ${netClawbackQar.toFixed(2)} QAR`,
      });
    } else if (dest === 'PENDING_VOID') {
      // Unpaid / Pending-settlement void — 0 cash/bank/store-credit impact
      await applyTreasuryMutationInTx(tx, {
        txType: 'MANUAL_ADJUSTMENT',
        cashDelta: 0,
        bankDelta: 0,
        profitImpactQar: 0,
        paymentChannel: channelKey,
        referenceType: 'ORDER_RETURN',
        referenceId: creditNoteNo,
        operatorName: approverName,
        notes: `${req.isCodRefusal ? 'COD Refused / RTO' : 'Unpaid / Pre-Settlement Return'} (${creditNoteNo}) for ${inv.invoiceNumber}: ${totalReturnRefund.toFixed(2)} QAR receivable cancelled cleanly`,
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
        notes: `Return #${returnNum} (${creditNoteNo}) for Invoice ${inv.invoiceNumber} - Refunded ${totalReturnRefund.toFixed(2)} QAR from ${isCash ? 'Cash Safe/Drawer' : 'Corporate Bank'}`,
        enforceSufficiency: true,
      });

      if (isCash && (req.cashSource ?? 'DRAWER') !== 'SAFE') {
        await adjustShiftCashRefundsInTx(tx, {
          storeId,
          cashierName: session.fullName,
          cashRefundDelta: totalReturnRefund,
        });
      }

      if (isAggregator && commissionReversedQar > 0) {
        await applyTreasuryMutationInTx(tx, {
          txType: 'AGGREGATOR_COMMISSION',
          cashDelta: 0,
          bankDelta: 0,
          profitImpactQar: commissionReversedQar,
          paymentChannel: 'BANK',
          referenceType: 'ORDER_RETURN',
          referenceId: creditNoteNo,
          operatorName: approverName,
          notes: `${channelKey} Commission Reversal (${creditNoteNo}) for ${inv.invoiceNumber}: +${commissionReversedQar.toFixed(2)} QAR`,
        });
      }
    }

    await writeAuditLog(tx, {
      action: req.isCodRefusal
        ? 'COD_REFUSED_RTO'
        : isFullRefund
          ? 'INVOICE_REFUNDED'
          : 'INVOICE_PARTIAL_REFUND',
      userId: session.userId,
      cashierName: approverName,
      storeId,
      entityType: 'Invoice',
      entityId: inv.invoiceNumber,
      details: `Return ${returnNum} (${creditNoteNo}, ${dest}): ${totalReturnRefund.toFixed(2)} QAR across ${activeItems.length} item(s). Channel: ${channelKey}. Reason: ${reason}`,
    });

    return {
      invoice: updatedInvoice,
      returnNum,
      creditNoteNo,
      returnId,
      refundedAmountQar: totalReturnRefund,
      totalRefundedQar: newTotalRefunded,
      destination: dest,
      returnChannel: channelKey,
      commissionReversedQar,
      netClawbackQar,
      orderId: inv.orderId,
      orderNumber: orderRecord?.orderNumber || null,
      paymentReference: orderRecord?.paymentReference || null,
      isShopifyOrder:
        channelKey === 'SHOPIFY' ||
        (inv.orderId || '').startsWith('ORD-SH-') ||
        (inv.orderId || '').startsWith('SH-') ||
        (orderRecord?.orderNumber || '').startsWith('SH-') ||
        (orderRecord?.orderNumber || '').startsWith('ORD-SH-'),
      isFullRefund,
      anyRestocked,
      shopifySyncLines,
    };
  });

  let shopifySync = {
    attempted: false,
    synced: false,
    action: 'none',
    message: '',
  };

  if (result.isShopifyOrder) {
    shopifySync.attempted = true;
    const shopifyRef = resolveShopifyOrderRef(
      result.orderId,
      result.orderNumber,
      result.paymentReference
    );
    try {
      const shRes = await cancelOrRefundShopifyOrder(shopifyRef, {
        reason,
        isFullRefund: result.isFullRefund,
        restock: result.anyRestocked,
        refundAmountQar: result.destination === 'PENDING_VOID' ? undefined : result.refundedAmountQar,
        items: result.shopifySyncLines,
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
      console.warn('[Refund Service] Shopify cancel/refund warning:', err);
    }
  }

  return { ...result, shopifySync };
}
