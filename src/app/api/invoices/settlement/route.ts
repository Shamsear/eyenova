import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin, writeAuditLog } from '@/lib/server-auth';
import { applyTreasuryMutationInTx, BusinessValidationError, resolveActiveStoreId } from '@/lib/pos-helpers';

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
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const {
      platform = 'SNOONU',
      invoiceIds,
      netAmountReceived = 0,
      commissionAmount = 0,
      statementRef = '',
      settledDate,
      operatorName,
      bills = [],
    }: {
      platform: string;
      invoiceIds: string[];
      netAmountReceived: number;
      commissionAmount: number;
      statementRef?: string;
      settledDate?: string;
      operatorName?: string;
      bills?: BillSettlementPayload[];
    } = body;

    if (!invoiceIds || !Array.isArray(invoiceIds) || invoiceIds.length === 0) {
      return NextResponse.json({ error: 'Please select at least one bill to settle.' }, { status: 400 });
    }

    const netReceived = Math.max(0, parseFloat(String(netAmountReceived)) || 0);
    const commission = Math.max(0, parseFloat(String(commissionAmount)) || 0);
    const effectiveOperator = operatorName || auth.session.fullName || 'Branch Manager';

    const result = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);

      // Lock target invoices FOR UPDATE and enforce PENDING_SETTLEMENT only (prevent double settlement)
      const lockedInvoices = await tx.$queryRawUnsafe<
        { id: string; invoiceNumber: string; orderId: string | null; status: string; totalQar: string }[]
      >(
        `SELECT "id", "invoiceNumber", "orderId", "status", COALESCE("totalQar", 0)::text AS "totalQar" FROM "Invoice" WHERE "id" = ANY($1::text[]) FOR UPDATE`,
        invoiceIds
      );

      if (lockedInvoices.length === 0) {
        throw new BusinessValidationError('None of the selected invoices were found.');
      }

      const invalidBills = lockedInvoices.filter((i) => i.status !== 'PENDING_SETTLEMENT');
      if (invalidBills.length > 0) {
        throw new BusinessValidationError(
          `Double-settlement blocked: ${invalidBills.map((b) => `${b.invoiceNumber} (${b.status})`).join(', ')} not in PENDING_SETTLEMENT status.`
        );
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

      await tx.invoice.updateMany({
        where: { id: { in: lockedInvoices.map((i) => i.id) } },
        data: {
          status: 'PAID',
          paidAt: settledAt,
          updatedAt: now,
        },
      });

      const billMap = new Map<string, BillSettlementPayload>();
      for (const b of bills) billMap.set(b.invoiceId, b);

      for (const inv of lockedInvoices) {
        if (!inv.orderId) continue;
        const orderRow = await tx.order.findUnique({ where: { id: inv.orderId }, select: { notes: true } });
        const b = billMap.get(inv.id);
        const bNet = b ? Number(b.netReceivedQar) : Number(inv.totalQar);
        const bComm = b ? Number(b.commissionQar) : 0;
        const bGross = b ? Number(b.grossQar) : Number(inv.totalQar);
        const itemsNote =
          b?.items && b.items.length > 0
            ? ` [${b.items
                .map((it) => `${it.title}: Recv ${it.netReceivedQar.toFixed(2)}, Comm ${it.commissionQar.toFixed(2)} QAR`)
                .join(', ')}]`
            : '';
        const noteSnippet = `${platform} Payout: Recv ${bNet.toFixed(2)} QAR, Comm ${bComm.toFixed(2)} QAR (Gross ${bGross.toFixed(2)} QAR)${itemsNote}`;
        const updatedNotes = orderRow?.notes ? `${orderRow.notes} | ${noteSnippet}` : noteSnippet;

        await tx.order.update({
          where: { id: inv.orderId },
          data: {
            paymentStatus: 'PAID',
            paymentReference: statementRef || `${platform} Payout`,
            notes: updatedNotes,
            updatedAt: now,
          },
        });
      }

      // Sequential Treasury + FinancialAuditLedger posting per bill (or summary) with FOR UPDATE running balance
      if (bills.length > 0) {
        for (const b of bills) {
          if (b.netReceivedQar > 0) {
            await applyTreasuryMutationInTx(tx, {
              txType: 'SALE_REVENUE',
              cashDelta: 0,
              bankDelta: b.netReceivedQar,
              profitImpactQar: b.netReceivedQar,
              paymentChannel: 'BANK',
              referenceType: 'AGGREGATOR_PAYOUT',
              referenceId: b.invoiceNumber,
              operatorName: effectiveOperator,
              notes: `${platform} Settlement for ${b.invoiceNumber}: Received ${b.netReceivedQar.toFixed(2)} QAR (Gross ${b.grossQar.toFixed(2)} QAR, Stmt: ${statementRef || 'Auto'})`,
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
              notes: `${platform} Commission for ${b.invoiceNumber}: ${b.commissionQar.toFixed(2)} QAR (Stmt: ${statementRef || 'Auto'})`,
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
            referenceType: 'AGGREGATOR_PAYOUT',
            referenceId: statementRef || platform,
            operatorName: effectiveOperator,
            notes: `${platform} Settlement Payout (${lockedInvoices.length} bills) - Net Bank Deposit`,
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
            referenceId: statementRef || platform,
            operatorName: effectiveOperator,
            notes: `${platform} Commission/Fee (${lockedInvoices.length} bills) Ref #${statementRef || 'Auto'}`,
            timestamp: settledAt,
          });
        }
      }

      await writeAuditLog(tx, {
        action: 'AGGREGATOR_SETTLEMENT',
        userId: auth.session.userId,
        cashierName: effectiveOperator,
        storeId,
        entityType: 'Invoice',
        entityId: statementRef || platform,
        details: `Settled ${lockedInvoices.length} ${platform} invoice(s): Received ${netReceived.toFixed(2)} QAR, Commission ${commission.toFixed(2)} QAR`,
      });

      return {
        settledCount: lockedInvoices.length,
        totalGrossQar: lockedInvoices.reduce((sum, inv) => sum + Number(inv.totalQar || 0), 0),
        netAmountReceived: netReceived,
        commissionAmount: commission,
      };
    });

    return NextResponse.json({
      success: true,
      message: `Successfully reconciled and settled ${result.settledCount} ${platform} bills.`,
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
