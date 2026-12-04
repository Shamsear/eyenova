import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import { requireSession, verifyManagerPinOverride, writeAuditLog } from '@/lib/server-auth';
import {
  applyTreasuryMutationInTx,
  BusinessValidationError,
  extractSplitAmounts,
  isAggregatorSourceOrMethod,
  isPendingBankMethod,
  resolveActiveStoreId,
} from '@/lib/pos-helpers';

export const dynamic = 'force-dynamic';

const AGGREGATOR_SOURCES = ['SNOONU', 'TALABAT', 'RAFEEQ'] as const;
const CARD_OR_BANK_METHODS = [
  'CARD',
  'CREDIT_CARD',
  'DEBIT_CARD',
  'DEBIT_CARD_QPAY',
  'POS_CARD',
  'APPLE_PAY',
  'FAWRAN',
  'ONLINE',
  'ONLINE_CARD',
  'BANK',
  'BANK_TRANSFER',
  'TRANSFER',
  'SPLIT',
] as const;

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const platform = (searchParams.get('platform') || '').trim().toUpperCase();
    const isBankFilter = platform === 'BANK' || platform === 'CARD';

    const orderWhere =
      isBankFilter
        ? {
            orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'] },
            paymentStatus: { not: 'PAID' },
            orderSource: { notIn: [...AGGREGATOR_SOURCES] },
            OR: [
              { paymentMethod: { in: [...CARD_OR_BANK_METHODS] } },
              { paymentReference: { contains: 'SPLIT:', mode: 'insensitive' as const } },
            ],
          }
        : platform
        ? {
            orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'] },
            paymentStatus: { not: 'PAID' },
            orderSource: { equals: platform, mode: 'insensitive' as const },
          }
        : {
            orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'] },
            paymentStatus: { not: 'PAID' },
            OR: [
              { orderSource: { in: [...AGGREGATOR_SOURCES] } },
              {
                AND: [
                  { orderSource: { notIn: [...AGGREGATOR_SOURCES] } },
                  {
                    OR: [
                      { paymentMethod: { in: [...CARD_OR_BANK_METHODS] } },
                      { paymentReference: { contains: 'SPLIT:', mode: 'insensitive' as const } },
                    ],
                  },
                ],
              },
            ],
          };

    const statusList =
      platform && !isBankFilter
        ? ['PENDING_SETTLEMENT', 'PARTIALLY_REFUNDED']
        : ['PENDING_SETTLEMENT', 'ISSUED', 'PARTIALLY_REFUNDED'];

    const pendingBillsRaw = await prisma.invoice.findMany({
      where: {
        status: { in: statusList },
        paidAt: null,
        order: orderWhere,
      },
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: {
        order: {
          include: {
            items: {
              include: {
                product: { select: { titleEn: true, titleAr: true } },
              },
            },
            returns: {
              select: { refundDestination: true, refundAmount: true },
            },
          },
        },
      },
    });

    const pendingClawbacksRaw = await prisma.$queryRawUnsafe<
      {
        id: string;
        returnNum: string;
        creditNoteNo: string | null;
        returnChannel: string;
        refundAmount: string;
        commissionReversedQar: string;
        netClawbackQar: string;
        createdAt: Date;
        orderNumber: string | null;
        customerName: string | null;
      }[]
    >(
      `
      SELECT r."id", r."returnNum", r."creditNoteNo", r."returnChannel",
             COALESCE(r."refundAmount", 0)::text AS "refundAmount",
             COALESCE(r."commissionReversedQar", 0)::text AS "commissionReversedQar",
             COALESCE(r."netClawbackQar", 0)::text AS "netClawbackQar",
             r."createdAt", o."orderNumber", o."customerName"
      FROM "OrderReturn" r
      LEFT JOIN "Order" o ON o."id" = r."orderId"
      WHERE r."refundDestination" = 'AGGREGATOR_CLAWBACK'
        AND COALESCE(r."settlementAdjusted", false) = false
        AND ($1 = '' OR UPPER(r."returnChannel") = $1)
      ORDER BY r."createdAt" DESC
      `,
      platform
    );

    const pendingBills = pendingBillsRaw.flatMap((inv) => {
      const isAgg = isAggregatorSourceOrMethod(inv.order?.orderSource, inv.order?.paymentMethod);
      const pmUpper = (inv.order?.paymentMethod || '').trim().toUpperCase();
      const isSplit =
        pmUpper === 'SPLIT' || (inv.order?.paymentReference || '').toUpperCase().includes('SPLIT:');
      const origTotalQar = Number(inv.totalQar || 0);
      const refundedAmountQar = Number(inv.refundedAmountQar || 0);
      const netRemainingTotal = Math.max(0, Math.round((origTotalQar - refundedAmountQar) * 100) / 100);

      let settleableQar = netRemainingTotal;
      if (!isAgg) {
        if (isSplit) {
          const split = extractSplitAmounts(inv.order?.paymentReference, origTotalQar);
          const voidRefundedQar = (inv.order?.returns || [])
            .filter((r) => (r.refundDestination || '').toUpperCase() === 'PENDING_VOID')
            .reduce((s, r) => s + Number(r.refundAmount || 0), 0);
          const remainingSplitCard = Math.max(0, Math.round((split.card - voidRefundedQar) * 100) / 100);
          if (remainingSplitCard <= 0.005) return [];
          settleableQar = Math.min(remainingSplitCard, netRemainingTotal);
        } else if (!isPendingBankMethod(inv.order?.paymentMethod, inv.order?.paymentReference)) {
          return [];
        }
      } else if (inv.status === 'ISSUED') {
        return [];
      }

      if (settleableQar <= 0.005) return [];

      const aggChannel = (inv.order?.orderSource || '').toUpperCase();
      const channel = isAgg
        ? ['SNOONU', 'TALABAT', 'RAFEEQ'].includes(aggChannel)
          ? aggChannel
          : 'SNOONU'
        : inv.order?.orderSource || 'POS';
      const settlementGroup = isAgg ? channel : 'BANK';

      return [
        {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          orderNumber: inv.order?.orderNumber || inv.invoiceNumber,
          customerName: inv.customerName,
          customerPhone: inv.customerPhone,
          status: inv.status,
          originalTotalQar: origTotalQar,
          refundedAmountQar,
          totalQar: Math.round(settleableQar * 100) / 100,
          channel,
          settlementGroup,
          paymentMethod: inv.order?.paymentMethod || 'CASH',
          paymentReference: inv.order?.paymentReference || null,
          createdAt: inv.createdAt.toISOString(),
          items: (inv.order?.items || []).map((it) => {
            const remQty = Math.max(0, it.quantity - (it.returnedQuantity || 0));
            const unitEff = it.quantity > 0 ? Number(it.totalPriceQar || 0) / it.quantity : Number(it.unitPriceQar || 0);
            return {
              id: it.id,
              productId: it.productId,
              name: it.product?.titleEn || 'Item',
              nameAr: it.product?.titleAr || null,
              quantity: remQty > 0 ? remQty : it.quantity,
              unitPrice: unitEff,
              total: Math.round((remQty > 0 ? remQty * unitEff : Number(it.totalPriceQar || 0)) * 100) / 100,
            };
          }),
        },
      ];
    });

    return NextResponse.json({
      pendingBills: pendingBills.filter((b) => b.totalQar > 0),
      pendingClawbacks: pendingClawbacksRaw.map((c) => ({
        id: c.id,
        returnNum: c.returnNum,
        creditNoteNo: c.creditNoteNo,
        platform: c.returnChannel,
        grossRefundQar: Number(c.refundAmount || 0),
        commissionReversedQar: Number(c.commissionReversedQar || 0),
        netClawbackQar: Number(c.netClawbackQar || 0),
        createdAt: c.createdAt.toISOString(),
        orderNumber: c.orderNumber,
        customerName: c.customerName,
      })),
    });
  } catch (error: unknown) {
    console.error('GET /api/invoices/settlement error:', error);
    return NextResponse.json({ error: 'Failed to load pending settlement bills' }, { status: 500 });
  }
}

interface BillItemSettlement {
  productId?: string;
  title: string;
  grossQar: number;
  netReceivedQar: number;
  commissionQar: number;
}

interface BillSettlementPayload {
  invoiceId: string;
  invoiceNumber: string;
  orderNumber?: string;
  grossQar: number;
  netReceivedQar: number;
  commissionQar: number;
  items?: BillItemSettlement[];
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const {
      platform = 'SNOONU',
      invoiceIds,
      clawbackReturnIds = [],
      netAmountReceived = 0,
      commissionAmount = 0,
      statementRef = '',
      settledDate,
      operatorName,
      managerPin,
      bills = [],
    }: {
      platform: string;
      invoiceIds: string[];
      clawbackReturnIds?: string[];
      netAmountReceived: number;
      commissionAmount: number;
      statementRef?: string;
      settledDate?: string;
      operatorName?: string;
      managerPin?: string;
      bills?: BillSettlementPayload[];
    } = body;

    let approvedOperatorName = operatorName || auth.session.fullName || 'Branch Manager';
    if (!isAdminRole(auth.session.role)) {
      const pin = (managerPin || '').trim();
      if (!pin) {
        return NextResponse.json(
          { error: 'Manager / Admin PIN is required for staff operators to settle payments to Bank.' },
          { status: 403 }
        );
      }
      const check = await verifyManagerPinOverride(pin);
      if (!check.ok || !check.manager) {
        return NextResponse.json({ error: 'Invalid Manager / Admin PIN override.' }, { status: 403 });
      }
      approvedOperatorName = `${auth.session.fullName} (Approved by ${check.manager.fullName})`;
    }

    if (!invoiceIds || !Array.isArray(invoiceIds) || invoiceIds.length === 0) {
      return NextResponse.json({ error: 'Please select at least one bill to settle.' }, { status: 400 });
    }

    const normalizedPlatform = (platform || 'SNOONU').trim().toUpperCase();
    const isBankSettlement = normalizedPlatform === 'BANK' || normalizedPlatform === 'CARD';
    const platformLabel = isBankSettlement ? 'Card / Bank' : normalizedPlatform;
    const payoutRefType = isBankSettlement ? 'CARD_BANK_SETTLEMENT' : 'AGGREGATOR_PAYOUT';
    const auditAction = isBankSettlement ? 'CARD_BANK_SETTLEMENT' : 'AGGREGATOR_SETTLEMENT';

    const netReceived = Math.max(0, parseFloat(String(netAmountReceived)) || 0);
    const commission = Math.max(0, parseFloat(String(commissionAmount)) || 0);
    const effectiveOperator = approvedOperatorName;

    const result = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);

      // Lock target invoices FOR UPDATE and allow PENDING_SETTLEMENT, unpaid PARTIALLY_REFUNDED, and (for Card/Bank) ISSUED bills
      const lockedInvoices = await tx.$queryRawUnsafe<
        {
          id: string;
          invoiceNumber: string;
          orderId: string | null;
          status: string;
          paidAt: Date | null;
          totalQar: string;
          refundedAmountQar: string;
        }[]
      >(
        `SELECT "id", "invoiceNumber", "orderId", "status", "paidAt",
                COALESCE("totalQar", 0)::text AS "totalQar",
                COALESCE("refundedAmountQar", 0.00)::text AS "refundedAmountQar"
         FROM "Invoice"
         WHERE "id" = ANY($1::text[])
         FOR UPDATE`,
        invoiceIds
      );

      if (lockedInvoices.length === 0) {
        throw new BusinessValidationError('None of the selected invoices were found.');
      }

      const invalidBills = lockedInvoices.filter(
        (i) =>
          (i.status !== 'PENDING_SETTLEMENT' &&
            i.status !== 'PARTIALLY_REFUNDED' &&
            !(isBankSettlement && i.status === 'ISSUED')) ||
          i.paidAt !== null
      );
      if (invalidBills.length > 0) {
        throw new BusinessValidationError(
          `Double-settlement blocked: ${invalidBills.map((b) => `${b.invoiceNumber} (${b.status})`).join(', ')} is already settled or invalid.`
        );
      }

      const orderRowsById = new Map<
        string,
        {
          orderNumber: string;
          notes: string | null;
          orderSource: string;
          paymentMethod: string;
          paymentReference: string | null;
          paymentStatus: string;
          orderStatus: string;
        }
      >();
      for (const inv of lockedInvoices) {
        if (!inv.orderId) continue;
        const orderRow = await tx.order.findUnique({
          where: { id: inv.orderId },
          select: {
            orderNumber: true,
            notes: true,
            orderSource: true,
            paymentMethod: true,
            paymentReference: true,
            paymentStatus: true,
            orderStatus: true,
          },
        });
        if (orderRow) {
          const dupLedger = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
            `SELECT COUNT(*)::bigint AS "cnt"
             FROM "FinancialAuditLedger"
             WHERE "txType"::text IN ('SALE_REVENUE', 'SHOPIFY_SALE')
               AND "referenceId" = ANY($1::text[])
               AND ("cashAmountQar" > 0 OR "bankAmountQar" > 0)`,
            [inv.invoiceNumber, inv.id, inv.orderId, orderRow.orderNumber].filter(Boolean)
          );
          if (Number(dupLedger[0]?.cnt ?? 0) > 0) {
            throw new BusinessValidationError(
              `Double-settlement blocked: Invoice ${inv.invoiceNumber} (${orderRow.orderNumber}) already has a SALE_REVENUE ledger entry.`
            );
          }
          if (
            ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO'].includes((orderRow.orderStatus || '').toUpperCase()) ||
            orderRow.paymentStatus === 'PAID'
          ) {
            throw new BusinessValidationError(
              `Invoice ${inv.invoiceNumber} cannot be settled (${orderRow.orderStatus} / ${orderRow.paymentStatus}).`
            );
          }
          const isAggOrder = isAggregatorSourceOrMethod(orderRow.orderSource, orderRow.paymentMethod);
          const isSplit =
            (orderRow.paymentMethod || '').toUpperCase() === 'SPLIT' ||
            (orderRow.paymentReference || '').toUpperCase().includes('SPLIT:');
          const splitCard = isSplit
            ? extractSplitAmounts(orderRow.paymentReference, Number(inv.totalQar || 0)).card
            : 0;
          if (
            isBankSettlement &&
            (isAggOrder ||
              (!isPendingBankMethod(orderRow.paymentMethod, orderRow.paymentReference) &&
                !(isSplit && splitCard > 0.005)))
          ) {
            throw new BusinessValidationError(
              `Invoice ${inv.invoiceNumber} is not a pending Card/Bank/Split-Card bill.`
            );
          }
          orderRowsById.set(inv.orderId, orderRow);
        }
      }

      const now = new Date();
      const todayQatar = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });
      let settledAt = now;
      if (settledDate && /^\d{4}-\d{2}-\d{2}$/.test(settledDate) && settledDate !== todayQatar) {
        const parsed = new Date(`${settledDate}T12:00:00+03:00`);
        if (!Number.isNaN(parsed.getTime())) {
          settledAt = parsed;
        }
      }

      for (const inv of lockedInvoices) {
        const nextStatus = inv.status === 'PARTIALLY_REFUNDED' ? 'PARTIALLY_REFUNDED' : 'PAID';
        await tx.invoice.update({
          where: { id: inv.id },
          data: {
            status: nextStatus,
            paidAt: settledAt,
            updatedAt: now,
          },
        });
      }

      const billMap = new Map<string, BillSettlementPayload>();
      for (const b of bills) billMap.set(b.invoiceId, b);

      let totalSettleableGrossQar = 0;
      for (const inv of lockedInvoices) {
        const netRemainingTotal = Math.max(
          0,
          Number(inv.totalQar || 0) - Number(inv.refundedAmountQar || 0)
        );
        const orderRow = inv.orderId ? orderRowsById.get(inv.orderId) : undefined;
        const isSplit =
          (orderRow?.paymentMethod || '').toUpperCase() === 'SPLIT' ||
          (orderRow?.paymentReference || '').toUpperCase().includes('SPLIT:');
        const splitCardRaw = isSplit
          ? extractSplitAmounts(orderRow?.paymentReference, Number(inv.totalQar || 0)).card
          : 0;
        let splitCard = splitCardRaw;
        if (isSplit && inv.orderId) {
          const voidRows = await tx.$queryRawUnsafe<{ voidSum: string }[]>(
            `SELECT COALESCE(SUM("refundAmount"), 0)::text AS "voidSum" FROM "OrderReturn" WHERE "orderId" = $1 AND "refundDestination" = 'PENDING_VOID'`,
            inv.orderId
          );
          const voidSum = Number(voidRows[0]?.voidSum || 0);
          splitCard = Math.max(0, Math.round((splitCardRaw - voidSum) * 100) / 100);
        }
        const settleableGross = isSplit ? Math.min(splitCard, netRemainingTotal) : netRemainingTotal;
        totalSettleableGrossQar += settleableGross;

        if (!inv.orderId) continue;
        const b = billMap.get(inv.id);
        const bNet = b ? Number(b.netReceivedQar) : settleableGross;
        const bComm = b ? Number(b.commissionQar) : 0;
        const bGross = b ? Number(b.grossQar) : settleableGross;
        const itemsNote =
          b?.items && b.items.length > 0
            ? ` [${b.items
                .map((it) => `${it.title}: Recv ${it.netReceivedQar.toFixed(2)}, Comm ${it.commissionQar.toFixed(2)} QAR`)
                .join(', ')}]`
            : '';
        const refTag = statementRef ? ` [Ref: ${statementRef}]` : '';
        const noteSnippet = `${platformLabel} Payout: Recv ${bNet.toFixed(2)} QAR, Comm ${bComm.toFixed(2)} QAR (Gross ${bGross.toFixed(2)} QAR)${refTag}${itemsNote}`;
        const updatedNotes = orderRow?.notes ? `${orderRow.notes} | ${noteSnippet}` : noteSnippet;

        const nextOrderData: {
          paymentStatus: string;
          paymentReference?: string;
          notes: string;
          updatedAt: Date;
        } = {
          paymentStatus: inv.status === 'PARTIALLY_REFUNDED' ? 'PARTIALLY_REFUNDED' : 'PAID',
          notes: updatedNotes,
          updatedAt: now,
        };
        if (!isSplit) {
          nextOrderData.paymentReference =
            statementRef || orderRow?.paymentReference || `${platformLabel} Payout`;
        }

        await tx.order.update({
          where: { id: inv.orderId },
          data: nextOrderData,
        });
      }

      // Process & mark any selected Pending Aggregator Clawbacks as settled against this statement
      let totalClawbackNet = 0;
      let totalClawbackCommRev = 0;
      const settledClawbackRefs: string[] = [];
      if (Array.isArray(clawbackReturnIds) && clawbackReturnIds.length > 0) {
        const lockedClawbacks = await tx.$queryRawUnsafe<
          {
            id: string;
            returnNum: string;
            creditNoteNo: string | null;
            netClawbackQar: string;
            commissionReversedQar: string;
            settlementAdjusted: boolean;
          }[]
        >(
          `SELECT "id", "returnNum", "creditNoteNo", COALESCE("netClawbackQar", 0)::text AS "netClawbackQar",
                  COALESCE("commissionReversedQar", 0)::text AS "commissionReversedQar",
                  COALESCE("settlementAdjusted", false) AS "settlementAdjusted"
           FROM "OrderReturn" WHERE "id" = ANY($1::text[]) FOR UPDATE`,
          clawbackReturnIds
        );

        for (const cb of lockedClawbacks) {
          if (cb.settlementAdjusted) continue;
          const cbNet = Number(cb.netClawbackQar || 0);
          const cbComm = Number(cb.commissionReversedQar || 0);
          totalClawbackNet += cbNet;
          totalClawbackCommRev += cbComm;
          settledClawbackRefs.push(cb.creditNoteNo || cb.returnNum);

          await tx.$executeRawUnsafe(
            `UPDATE "OrderReturn" SET "settlementAdjusted" = true, "updatedAt" = now() WHERE "id" = $1`,
            cb.id
          );
          await applyTreasuryMutationInTx(tx, {
            txType: 'AGGREGATOR_CLAWBACK',
            cashDelta: 0,
            bankDelta: 0,
            profitImpactQar: cbComm,
            paymentChannel: 'BANK',
            referenceType: 'ORDER_RETURN',
            referenceId: cb.creditNoteNo || cb.returnNum,
            operatorName: effectiveOperator,
            notes: `${platformLabel} Return Clawback Reconciled (${cb.creditNoteNo || cb.returnNum}) on Stmt ${statementRef || 'Auto'}: Deducted ${cbNet.toFixed(2)} QAR from gross payout (Comm reversed: +${cbComm.toFixed(2)} QAR)`,
            timestamp: settledAt,
          });
        }
      }

      const invNumsList = lockedInvoices.map((i) => i.invoiceNumber);
      const invNumsSnippet =
        invNumsList.slice(0, 8).join(', ') + (invNumsList.length > 8 ? ` (+${invNumsList.length - 8} more)` : '');

      // Sequential Treasury + FinancialAuditLedger posting matching actual net bank deposit
      if (bills.length > 0 && totalClawbackNet <= 0) {
        for (const b of bills) {
          if (b.netReceivedQar > 0) {
            await applyTreasuryMutationInTx(tx, {
              txType: 'SALE_REVENUE',
              cashDelta: 0,
              bankDelta: b.netReceivedQar,
              profitImpactQar: b.netReceivedQar,
              paymentChannel: 'BANK',
              referenceType: payoutRefType,
              referenceId: b.invoiceNumber,
              operatorName: effectiveOperator,
              notes: `${platformLabel} Settlement for ${b.invoiceNumber}: Received ${b.netReceivedQar.toFixed(2)} QAR (Gross ${b.grossQar.toFixed(2)} QAR, Stmt: ${statementRef || 'Auto'})`,
              timestamp: settledAt,
            });
          }
          if (b.commissionQar > 0) {
            await applyTreasuryMutationInTx(tx, {
              txType: 'AGGREGATOR_COMMISSION',
              cashDelta: 0,
              bankDelta: 0,
              profitImpactQar: -b.commissionQar,
              paymentChannel: 'BANK',
              referenceType: 'AGGREGATOR_COMMISSION',
              referenceId: b.invoiceNumber,
              operatorName: effectiveOperator,
              notes: `${platformLabel} Commission for ${b.invoiceNumber}: ${b.commissionQar.toFixed(2)} QAR (Stmt: ${statementRef || 'Auto'})`,
              timestamp: settledAt,
            });
          }
        }
      } else {
        if (netReceived > 0) {
          await applyTreasuryMutationInTx(tx, {
            txType: 'SALE_REVENUE',
            cashDelta: 0,
            bankDelta: netReceived,
            profitImpactQar: netReceived,
            paymentChannel: 'BANK',
            referenceType: payoutRefType,
            referenceId: statementRef || normalizedPlatform,
            operatorName: effectiveOperator,
            notes: `${platformLabel} Settlement Payout (${lockedInvoices.length} bills: ${invNumsSnippet}${
              settledClawbackRefs.length > 0 ? `, minus ${settledClawbackRefs.length} clawback(s): ${settledClawbackRefs.join(', ')}` : ''
            }) - Net Bank Deposit`,
            timestamp: settledAt,
          });
        }
        if (commission > 0) {
          await applyTreasuryMutationInTx(tx, {
            txType: 'AGGREGATOR_COMMISSION',
            cashDelta: 0,
            bankDelta: 0,
            profitImpactQar: -commission,
            paymentChannel: 'BANK',
            referenceType: 'AGGREGATOR_COMMISSION',
            referenceId: statementRef || normalizedPlatform,
            operatorName: effectiveOperator,
            notes: `${platformLabel} Commission/Fee (${lockedInvoices.length} bills: ${invNumsSnippet}) Ref #${statementRef || 'Auto'}`,
            timestamp: settledAt,
          });
        }
      }

      await writeAuditLog(tx, {
        action: auditAction,
        userId: auth.session.userId,
        cashierName: effectiveOperator,
        storeId,
        entityType: 'Invoice',
        entityId: statementRef || normalizedPlatform,
        details: `Settled ${lockedInvoices.length} ${platformLabel} invoice(s) [${invNumsSnippet}]: Received ${netReceived.toFixed(2)} QAR, Commission ${commission.toFixed(2)} QAR${
          totalClawbackNet > 0 ? `, Clawbacks Deducted ${totalClawbackNet.toFixed(2)} QAR (Comm Rev: ${totalClawbackCommRev.toFixed(2)} QAR)` : ''
        }`,
      });

      return {
        settledCount: lockedInvoices.length,
        clawbacksSettledCount: settledClawbackRefs.length,
        clawbackDeductedQar: totalClawbackNet,
        totalGrossQar: Math.round(totalSettleableGrossQar * 100) / 100,
        netAmountReceived: netReceived,
        commissionAmount: commission,
      };
    });

    return NextResponse.json({
      success: true,
      message: `Successfully reconciled and settled ${result.settledCount} ${platformLabel} bill(s) to Bank.`,
      result,
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Error settling aggregator bills:', error);
    const message = error instanceof Error ? error.message : 'Settlement failed. Please try again.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
