import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { formatQatarDateTime } from '@/lib/utils';
import { isAdminRole } from '@/lib/auth';
import {
  requireAdmin,
  requireSession,
  verifyManagerPinOverride,
  writeAuditLog,
} from '@/lib/server-auth';
import { applyTreasuryMutationInTx, BusinessValidationError } from '@/lib/pos-helpers';
import { getQatarDateParts, qatarDayToUtc } from '@/lib/finance-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  const canViewBank = isAdminRole(auth.session.role);

  try {
    const url = new URL(req.url);
    const limitParam = parseInt(url.searchParams.get('limit') || '1000', 10);
    const takeLimit = Math.min(Math.max(isNaN(limitParam) ? 1000 : limitParam, 25), 5000);

    let treasury = await prisma.companyTreasury.findUnique({ where: { id: 'COMPANY_MAIN' } });
    if (!treasury) {
      treasury = await prisma.companyTreasury.create({
        data: {
          id: 'COMPANY_MAIN',
          cashBalanceQar: 0,
          bankBalanceQar: 0,
          balanceQar: 0,
        },
      });
    }

    const qParts = getQatarDateParts();
    const todayStartUtc = qatarDayToUtc(qParts.year, qParts.month, qParts.day, false);

    const [movements, activeShift, supplyContacts] = await Promise.all([
      prisma.financialAuditLedger.findMany({
        orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
        take: takeLimit,
      }),
      prisma.cashRegisterShift.findFirst({
        where: { status: 'OPEN' },
        orderBy: { openedAt: 'desc' },
      }),
      prisma.supplyContact.findMany({
        orderBy: { name: 'asc' },
        take: 50,
      }),
    ]);

    let drawerCashQar = 0;
    let drawerCashierName = 'No Active Shift';
    const hasActiveDrawerShift = Boolean(activeShift);

    if (activeShift) {
      drawerCashierName = activeShift.cashierName || 'Active Shift';
      const since = activeShift.openedAt > todayStartUtc ? activeShift.openedAt : activeShift.openedAt;
      const shiftOrders = await prisma.order.findMany({
        where: {
          createdAt: { gte: since },
          paymentStatus: 'PAID',
          orderStatus: { notIn: ['CANCELLED', 'VOIDED'] },
        },
        select: {
          totalQar: true,
          paymentMethod: true,
          orderSource: true,
          salespersonName: true,
          notes: true,
        },
      });

      let liveCash = 0;
      let liveSplitCash = 0;
      for (const ord of shiftOrders) {
        const m = (ord.paymentMethod || '').toUpperCase();
        const src = (ord.orderSource || '').toUpperCase();
        if (src === 'TALABAT' || src === 'SNOONU' || src === 'RAFEEQ') continue;
        if (m === 'IN_STORE_PAYMENT' || m === 'CASH' || m === 'IN_STORE_POS') {
          const splitMatch = (ord.notes || '').match(/\[Split:\s*Cash\s+([0-9.]+)/i);
          if (splitMatch && Number(splitMatch[1]) >= 0) {
            liveSplitCash += Number(splitMatch[1]);
          } else {
            liveCash += Number(ord.totalQar || 0);
          }
        }
      }

      const effCashSales = Math.max(Number(activeShift.cashSales || 0), liveCash);
      const effSplitCash = Math.max(Number(activeShift.splitCashSales || 0), liveSplitCash);
      drawerCashQar = Math.max(
        0,
        Number(activeShift.openingFloat || 0) +
          Number(activeShift.cashIn || 0) +
          effCashSales +
          effSplitCash -
          Number(activeShift.pettyCashOut || 0)
      );
    }

    const formattedMovements = movements.map((m) => {
      const cashAmt = Number(m.cashAmountQar || 0);
      const bankAmt = Number(m.bankAmountQar || 0);
      const rawAmt = Number(m.amountQar || 0);
      const txTypeStr = String(m.txType || '');
      const isTransfer =
        txTypeStr.includes('TRANSFER') || txTypeStr.includes('TRANS');

      let amount = Math.abs(rawAmt);
      if (isTransfer && amount === 0) {
        amount = Math.max(Math.abs(cashAmt), Math.abs(bankAmt));
      }

      const isIncoming =
        !isTransfer &&
        (txTypeStr === 'SALE_REVENUE' ||
          txTypeStr === 'SHOPIFY_SALE' ||
          txTypeStr === 'CAPITAL_TOPUP' ||
          txTypeStr === 'DELIVERY_COLLECTION' ||
          txTypeStr === 'AGGREGATOR_SETTLEMENT' ||
          rawAmt > 0);

      return {
        id: m.id,
        timestamp: formatQatarDateTime(m.timestamp),
        rawTimestamp: m.timestamp.toISOString(),
        type: m.txType,
        channel: m.paymentChannel || 'CASH',
        amount,
        direction: isTransfer ? ('TRANSFER' as const) : isIncoming ? ('IN' as const) : ('OUT' as const),
        cashAmountQar: cashAmt,
        bankAmountQar: bankAmt,
        balanceBeforeQar: Number(m.balanceBeforeQar || 0),
        balanceAfterQar: Number(m.balanceAfterQar || 0),
        cashBalanceAfterQar: Number(m.cashBalanceAfterQar || 0),
        bankBalanceAfterQar: canViewBank ? Number(m.bankBalanceAfterQar || 0) : 0,
        profitImpactQar: Number(m.profitImpactQar || 0),
        referenceType: m.referenceType || null,
        referenceId: m.referenceId || null,
        operator: m.operatorName || 'System Admin',
        notes: m.notes || m.referenceType || 'Financial Transaction',
      };
    });

    const cashBal = Number(treasury.cashBalanceQar || 0);
    const bankBal = canViewBank ? Number(treasury.bankBalanceQar || 0) : 0;
    const totalBal = canViewBank ? Number(treasury.balanceQar || 0) : cashBal;
    const isBalanced = !canViewBank || Math.abs(cashBal + Number(treasury.bankBalanceQar || 0) - Number(treasury.balanceQar || 0)) < 0.01;

    return NextResponse.json({
      treasury: {
        cashBalanceQar: cashBal,
        bankBalanceQar: bankBal,
        balanceQar: totalBal,
        drawerCashQar,
        drawerCashierName,
        hasActiveDrawerShift,
        grandTotalLiquidQar: totalBal + drawerCashQar,
        isBalanced,
        canViewBank,
        lastUpdated: treasury.lastUpdated,
      },
      contacts: supplyContacts.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone || '',
        role: c.role || '',
      })),
      movements: formattedMovements,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch treasury';
    console.error('Error fetching treasury data:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const adminCheck = await requireAdmin();

  let sessionUser = adminCheck.session;
  if (!sessionUser) {
    const sess = await requireSession();
    if (!sess.session) return sess.errorResponse;
    if (body.managerPin) {
      const ov = await verifyManagerPinOverride(String(body.managerPin));
      if (!ov.ok) {
        return NextResponse.json({ error: 'Invalid Manager PIN override' }, { status: 403 });
      }
      sessionUser = sess.session;
    } else {
      return adminCheck.errorResponse!;
    }
  }

  const action = String(body.action || 'TOPUP').trim().toUpperCase();
  const operator = sessionUser.fullName || String(body.operator || 'Admin');

  try {
    if (action === 'TRANSFER') {
      const amount = Number(body.amount);
      const direction = String(body.direction || 'CASH_TO_BANK').trim().toUpperCase();
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: 'Transfer amount must be positive' }, { status: 400 });
      }
      if (direction !== 'CASH_TO_BANK' && direction !== 'BANK_TO_CASH') {
        return NextResponse.json(
          { error: 'Direction must be CASH_TO_BANK or BANK_TO_CASH' },
          { status: 400 }
        );
      }

      const referenceId =
        String(body.referenceId || '').trim() ||
        `TRF-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}`;
      const supervisor = String(body.supervisorOrHandler || '').trim();
      const baseNotes =
        String(body.notes || '').trim() ||
        (direction === 'CASH_TO_BANK' ? 'Cash Safe to Bank Deposit' : 'Bank to Cash Safe Withdrawal');
      const fullNotes = supervisor ? `${baseNotes} [Authorized / Handler: ${supervisor}]` : baseNotes;

      const cashDelta = direction === 'CASH_TO_BANK' ? -amount : amount;
      const bankDelta = direction === 'CASH_TO_BANK' ? amount : -amount;

      const result = await prisma.$transaction(async (tx) => {
        const balances = await applyTreasuryMutationInTx(tx, {
          txType: 'BANK_CASH_TRANSFER',
          cashDelta,
          bankDelta,
          profitImpactQar: 0,
          paymentChannel: direction,
          referenceType: 'TRANSFER',
          referenceId,
          operatorName: operator,
          notes: fullNotes,
          enforceSufficiency: true,
        });

        await writeAuditLog(tx, {
          action: 'TREASURY_TRANSFER',
          userId: sessionUser.userId,
          cashierName: operator,
          storeId: sessionUser.activeStoreId,
          entityType: 'TREASURY',
          entityId: referenceId,
          details: `${direction}: ${amount.toFixed(2)} QAR · ${fullNotes}`,
        });

        return balances;
      });

      return NextResponse.json({
        success: true,
        treasury: {
          cashBalanceQar: result.cashBalance,
          bankBalanceQar: result.bankBalance,
          balanceQar: result.totalBalance,
        },
      });
    }

    if (action === 'SYNC') {
      // Safe sequential ledger reconciliation matching POS SyncTreasuryFromTransactionsAsync
      const balances = await prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRawUnsafe<
          { id: string; cashAmountQar: string; bankAmountQar: string }[]
        >(
          `SELECT "id", COALESCE("cashAmountQar", 0)::text AS "cashAmountQar", COALESCE("bankAmountQar", 0)::text AS "bankAmountQar" FROM "FinancialAuditLedger" ORDER BY "timestamp" ASC, "id" ASC FOR UPDATE`
        );

        let runningCash = 0;
        let runningBank = 0;
        for (const r of rows) {
          const bBefore = runningCash + runningBank;
          runningCash = Math.round((runningCash + Number(r.cashAmountQar || 0)) * 100) / 100;
          runningBank = Math.round((runningBank + Number(r.bankAmountQar || 0)) * 100) / 100;
          const bAfter = Math.round((runningCash + runningBank) * 100) / 100;
          await tx.$executeRawUnsafe(
            `UPDATE "FinancialAuditLedger" SET "balanceBeforeQar" = $1, "balanceAfterQar" = $2, "cashBalanceAfterQar" = $3, "bankBalanceAfterQar" = $4 WHERE "id" = $5`,
            bBefore,
            bAfter,
            runningCash,
            runningBank,
            r.id
          );
        }

        const totalBal = Math.round((runningCash + runningBank) * 100) / 100;
        await tx.companyTreasury.upsert({
          where: { id: 'COMPANY_MAIN' },
          create: {
            id: 'COMPANY_MAIN',
            cashBalanceQar: runningCash,
            bankBalanceQar: runningBank,
            balanceQar: totalBal,
            lastUpdated: new Date(),
          },
          update: {
            cashBalanceQar: runningCash,
            bankBalanceQar: runningBank,
            balanceQar: totalBal,
            lastUpdated: new Date(),
          },
        });

        await writeAuditLog(tx, {
          action: 'TREASURY_RECONCILED',
          userId: sessionUser.userId,
          cashierName: operator,
          storeId: sessionUser.activeStoreId,
          entityType: 'TREASURY',
          entityId: 'COMPANY_MAIN',
          details: `Rebuilt ${rows.length} ledger rows -> Safe: ${runningCash.toFixed(2)}, Bank: ${runningBank.toFixed(2)}, Total: ${totalBal.toFixed(2)} QAR`,
        });

        return { cashBalance: runningCash, bankBalance: runningBank, totalBalance: totalBal };
      });

      return NextResponse.json({
        success: true,
        treasury: {
          cashBalanceQar: balances.cashBalance,
          bankBalanceQar: balances.bankBalance,
          balanceQar: balances.totalBalance,
        },
      });
    }

    // Default: CAPITAL_TOPUP (supports CASH, BANK, SPLIT)
    const amt = Number(body.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return NextResponse.json({ error: 'Valid positive amount is required' }, { status: 400 });
    }

    const channel = String(body.channel || 'BANK').trim().toUpperCase();
    let cashDelta = 0;
    let bankDelta = 0;

    if (channel === 'CASH') {
      cashDelta = amt;
    } else if (channel === 'SPLIT') {
      cashDelta = Number(body.cashAmount ?? amt / 2);
      bankDelta = Number(body.bankAmount ?? amt - cashDelta);
      if (cashDelta < 0 || bankDelta < 0 || Math.abs(cashDelta + bankDelta - amt) > 0.05) {
        return NextResponse.json(
          { error: 'Split Cash + Bank must equal total Top-Up amount' },
          { status: 400 }
        );
      }
    } else {
      bankDelta = amt;
    }

    const notes =
      String(body.notes || '').trim() ||
      (channel === 'CASH'
        ? 'Store safe cash capital top-up'
        : channel === 'SPLIT'
        ? 'Split Cash & Bank capital injection'
        : 'Bank settlement / capital deposit');
    const refId = `TOPUP-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}`;

    const balances = await prisma.$transaction(async (tx) => {
      const updated = await applyTreasuryMutationInTx(tx, {
        txType: 'CAPITAL_TOPUP',
        cashDelta,
        bankDelta,
        profitImpactQar: 0,
        paymentChannel: channel,
        referenceType: 'CAPITAL_TOPUP',
        referenceId: refId,
        operatorName: operator,
        notes,
      });

      await writeAuditLog(tx, {
        action: 'TREASURY_TOPUP',
        userId: sessionUser.userId,
        cashierName: operator,
        storeId: sessionUser.activeStoreId,
        entityType: 'TREASURY',
        entityId: refId,
        details: `Top-up ${amt.toFixed(2)} QAR via ${channel} (${notes})`,
      });

      return updated;
    });

    return NextResponse.json({
      success: true,
      treasury: {
        cashBalanceQar: balances.cashBalance,
        bankBalanceQar: balances.bankBalance,
        balanceQar: balances.totalBalance,
      },
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Treasury operation failed';
    console.error('Error executing treasury movement:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
