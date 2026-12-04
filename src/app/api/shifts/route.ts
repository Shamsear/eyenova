import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { ensureExtendedSchema, prisma } from '@/lib/prisma';
import { requireSession, writeAuditLog } from '@/lib/server-auth';
import { isAdminRole } from '@/lib/auth';
import {
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  nextSequentialNumber,
  resolveActiveStoreId,
} from '@/lib/pos-helpers';
import type { TxClient } from '@/lib/purchases-helpers';

function qatarDateStr(dt: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Qatar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

async function computeShiftLiveTotals(tx: TxClient, openedAt: Date, cashierName: string) {
  const rows = await tx.$queryRawUnsafe<
    {
      cashSales: string;
      cardSales: string;
      fawranSales: string;
      splitCashSales: string;
      otherSales: string;
      invCount: bigint;
      cogs: string;
      cashRefunds: string;
    }[]
  >(
    `
    SELECT
      COALESCE(SUM(CASE
        WHEN o."paymentMethod" IN ('CASH', 'IN_STORE_PAYMENT', 'IN_STORE_CASH', 'CASH_ON_DELIVERY', 'COD', 'PAY_ON_DELIVERY')
         AND (i."status" = 'PAID' OR (i."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED') AND i."paidAt" IS NOT NULL))
         AND COALESCE(o."notes", '') !~* 'Payout:|Settled'
        THEN i."totalQar" ELSE 0 END), 0)::text AS "cashSales",
      COALESCE(SUM(CASE
        WHEN UPPER(COALESCE(o."paymentMethod", '')) IN ('CREDIT_CARD', 'DEBIT_CARD', 'DEBIT_CARD_QPAY', 'POS_CARD', 'APPLE_PAY', 'CARD', 'ONLINE', 'ONLINE_CARD', 'BANK', 'BANK_TRANSFER', 'TRANSFER')
         AND COALESCE(o."orderSource"::text, '') NOT IN ('SNOONU', 'TALABAT', 'RAFEEQ')
         AND i."status" IN ('PAID', 'PENDING_SETTLEMENT', 'PARTIALLY_REFUNDED')
         AND o."createdAt" >= $1::timestamptz
        THEN i."totalQar"
        WHEN o."paymentMethod" = 'SPLIT' AND COALESCE(o."paymentReference", '') ~ 'Card\\s+[0-9]+(\\.[0-9]+)?'
         AND o."createdAt" >= $1::timestamptz
        THEN COALESCE((regexp_match(o."paymentReference", 'Card\\s+([0-9]+(?:\\.[0-9]+)?)'))[1]::numeric, 0)
        ELSE 0 END), 0)::text AS "cardSales",
      COALESCE(SUM(CASE
        WHEN UPPER(COALESCE(o."paymentMethod", '')) = 'FAWRAN'
         AND COALESCE(o."orderSource"::text, '') NOT IN ('SNOONU', 'TALABAT', 'RAFEEQ')
         AND i."status" IN ('PAID', 'PENDING_SETTLEMENT', 'PARTIALLY_REFUNDED')
         AND o."createdAt" >= $1::timestamptz
        THEN i."totalQar" ELSE 0 END), 0)::text AS "fawranSales",
      COALESCE(SUM(CASE
        WHEN o."paymentMethod" = 'SPLIT'
         AND i."status" IN ('PAID', 'PENDING_SETTLEMENT', 'PARTIALLY_REFUNDED')
         AND COALESCE(o."paymentReference", '') ~ 'Cash\\s+[0-9]+(\\.[0-9]+)?'
         AND COALESCE(o."notes", '') !~* 'Payout:|Settled'
        THEN COALESCE((regexp_match(o."paymentReference", 'Cash\\s+([0-9]+(?:\\.[0-9]+)?)'))[1]::numeric, 0)
        ELSE 0 END), 0)::text AS "splitCashSales",
      COALESCE(SUM(CASE
        WHEN o."paymentMethod" = 'STORE_CREDIT'
         AND (i."status" = 'PAID' OR (i."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED') AND i."paidAt" IS NOT NULL))
        THEN i."totalQar" ELSE 0 END), 0)::text AS "otherSales",
      COUNT(DISTINCT CASE WHEN (i."status" = 'PAID' OR (i."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED') AND i."paidAt" IS NOT NULL) OR (COALESCE(o."orderSource"::text, '') NOT IN ('SNOONU', 'TALABAT', 'RAFEEQ') AND i."status" = 'PENDING_SETTLEMENT' AND o."createdAt" >= $1::timestamptz)) THEN i."id" END)::bigint AS "invCount",
      COALESCE((
        SELECT SUM(
          CASE WHEN COALESCE(oi."isFoc", false) OR COALESCE(pb."isFoc", false) THEN 0
               WHEN COALESCE(oi."costPriceQar", 0) > 0 THEN oi."costPriceQar"
               WHEN COALESCE(pb."costPriceQar", 0) > 0 THEN pb."costPriceQar"
               ELSE COALESCE(p."costPriceQar", 0) END *
          GREATEST(0, oi."quantity" - COALESCE((
            SELECT SUM(ori."quantity")
            FROM "OrderReturnItem" ori
            JOIN "OrderReturn" rt0 ON rt0."id" = ori."returnId"
            WHERE rt0."orderId" = o2."id"
              AND COALESCE(ori."restocked", true) = true
              AND (ori."orderItemId" = oi."id" OR (ori."orderItemId" IS NULL AND ori."productId" = oi."productId"))
          ), 0))
        )
        FROM "OrderItem" oi
        JOIN "Order" o2 ON o2."id" = oi."orderId"
        JOIN "Invoice" i2 ON i2."orderId" = o2."id"
        LEFT JOIN "Product" p ON p."id" = oi."productId"
        LEFT JOIN "ProductBatch" pb ON pb."id" = COALESCE(oi."allocatedBatchId", oi."batchId")
        WHERE (i2."status" = 'PAID' OR (i2."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED') AND i2."paidAt" IS NOT NULL))
          AND COALESCE(i2."paidAt", i2."createdAt") >= $1::timestamptz
      ), 0)::text AS "cogs",
      COALESCE((
        SELECT SUM(r."refundAmount")
        FROM "OrderReturn" r
        WHERE UPPER(COALESCE(r."refundDestination", '')) = 'CASH'
          AND r."createdAt" >= $1::timestamptz
          AND (r."notes" IS NULL OR r."notes" NOT ILIKE '%Safe%')
      ), 0)::text AS "cashRefunds"
    FROM "Invoice" i
    JOIN "Order" o ON o."id" = i."orderId"
    WHERE (
      ((i."status" = 'PAID' OR (i."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED') AND i."paidAt" IS NOT NULL))
        AND COALESCE(i."paidAt", i."createdAt") >= $1::timestamptz)
      OR (COALESCE(o."orderSource"::text, '') NOT IN ('SNOONU', 'TALABAT', 'RAFEEQ')
        AND i."status" IN ('PENDING_SETTLEMENT', 'PARTIALLY_REFUNDED')
        AND o."createdAt" >= $1::timestamptz)
    )
      AND (
        $2::text IS NULL
        OR (SELECT COUNT(*) FROM "CashRegisterShift" WHERE "status" = 'OPEN') <= 1
        OR LOWER(COALESCE(o."salespersonName", '')) = LOWER($2)
        OR LOWER(COALESCE(i."salespersonName", '')) = LOWER($2)
      )
    `,
    openedAt,
    cashierName
  );
  const r = rows[0];
  return {
    cashSales: Number(r?.cashSales || 0),
    cardSales: Number(r?.cardSales || 0),
    fawranSales: Number(r?.fawranSales || 0),
    splitCashSales: Number(r?.splitCashSales || 0),
    otherSales: Number(r?.otherSales || 0),
    invoicesCount: Number(r?.invCount || 0),
    cogs: Number(r?.cogs || 0),
    cashRefunds: Number(r?.cashRefunds || 0),
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    await ensureExtendedSchema();
    const { searchParams } = new URL(req.url);
    const storeId = cleanOptStr(searchParams.get('storeId')) || auth.session.activeStoreId;
    const requestedCashier = cleanOptStr(searchParams.get('cashierName')) || auth.session.fullName;
    const todayQatar = qatarDateStr(new Date());

    const result = await prisma.$transaction(async (tx) => {
      // Find latest open shift scoped to this cashier + store
      const openShifts = await tx.cashRegisterShift.findMany({
        where: {
          status: 'OPEN',
          ...(storeId ? { OR: [{ storeId }, { storeId: null }] } : {}),
          cashierName: { equals: requestedCashier, mode: 'insensitive' },
        },
        orderBy: { openedAt: 'desc' },
        take: 1,
      });

      let activeShift: (typeof openShifts)[number] | null = openShifts[0] || null;
      let autoClosedShiftId: string | null = null;

      // Auto-close stale shift from previous Qatar calendar day (POS AutoCloseStaleShiftAsync parity)
      if (activeShift && qatarDateStr(activeShift.openedAt) < todayQatar) {
        const synced = await computeShiftLiveTotals(tx, activeShift.openedAt, activeShift.cashierName);
        const effCashSales = Math.max(Number(activeShift.cashSales), synced.cashSales);
        const effSplitCash = Math.max(Number(activeShift.splitCashSales), synced.splitCashSales);
        const effCardSales = Math.max(Number(activeShift.cardSales), synced.cardSales);
        const effFawranSales = Math.max(Number(activeShift.fawranSales || 0), synced.fawranSales);
        const effOtherSales = Math.max(Number(activeShift.otherSales), synced.otherSales);
        const effCashRefunds = Math.max(Number(activeShift.cashRefunds || 0), synced.cashRefunds);
        const expected =
          Number(activeShift.openingFloat) +
          Number(activeShift.cashIn) +
          effCashSales +
          effSplitCash -
          Number(activeShift.pettyCashOut) -
          effCashRefunds;

        await tx.cashRegisterShift.update({
          where: { id: activeShift.id },
          data: {
            closedAt: new Date(),
            cashSales: effCashSales,
            cardSales: effCardSales,
            fawranSales: effFawranSales,
            splitCashSales: effSplitCash,
            otherSales: effOtherSales,
            countedCash: expected,
            variance: 0,
            status: 'CLOSED',
            notes: (activeShift.notes ? `${activeShift.notes} | ` : '') + 'Auto-closed on day rollover',
          },
        });

        const returnToSafe = Number(activeShift.openingFloat) + Number(activeShift.cashIn);
        if (returnToSafe > 0) {
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: returnToSafe,
            bankDelta: 0,
            paymentChannel: 'CASH',
            referenceType: 'SHIFT',
            referenceId: activeShift.id,
            operatorName: activeShift.cashierName,
            notes: `Auto-closed shift deposit: ${returnToSafe.toFixed(2)} QAR returned from Drawer to Safe (${activeShift.cashierName})`,
          });
        }

        await writeAuditLog(tx, {
          action: 'SHIFT_AUTO_CLOSED',
          userId: auth.session.userId,
          cashierName: activeShift.cashierName,
          storeId: activeShift.storeId || storeId,
          entityType: 'SHIFT',
          entityId: activeShift.id,
          details: `Shift opened ${activeShift.openedAt.toISOString()} auto-closed on Qatar day rollover. Expected cash: ${expected.toFixed(2)} QAR.`,
        });

        autoClosedShiftId = activeShift.id;
        activeShift = null;
      }

      let liveStats = null;
      if (activeShift) {
        liveStats = await computeShiftLiveTotals(tx, activeShift.openedAt, activeShift.cashierName);
      }

      const treasury = await tx.companyTreasury.findUnique({ where: { id: 'COMPANY_MAIN' } });
      const canViewBank = isAdminRole(auth.session.role);

      return {
        shift: activeShift
          ? {
              ...activeShift,
              openingFloat: Number(activeShift.openingFloat || 0),
              cashSales: Math.max(Number(activeShift.cashSales || 0), liveStats?.cashSales || 0),
              splitCashSales: Math.max(Number(activeShift.splitCashSales || 0), liveStats?.splitCashSales || 0),
              cardSales: Math.max(Number(activeShift.cardSales || 0), liveStats?.cardSales || 0),
              fawranSales: Math.max(Number(activeShift.fawranSales || 0), liveStats?.fawranSales || 0),
              otherSales: Math.max(Number(activeShift.otherSales || 0), liveStats?.otherSales || 0),
              cashIn: Number(activeShift.cashIn || 0),
              pettyCashOut: Number(activeShift.pettyCashOut || 0),
              cashRefunds: Math.max(Number(activeShift.cashRefunds || 0), liveStats?.cashRefunds || 0),
              invoicesCount: liveStats?.invoicesCount || 0,
              cogs: liveStats?.cogs || 0,
            }
          : null,
        autoClosedShiftId,
        treasury: {
          safeCashQar: Number(treasury?.cashBalanceQar || 0),
          bankBalanceQar: canViewBank ? Number(treasury?.bankBalanceQar || 0) : null,
          canViewBank,
        },
      };
    });

    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error('Error fetching shift:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch shift';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    await ensureExtendedSchema();
    const body = await req.json();
    const action = String(body?.action || '').trim().toUpperCase();
    const operatorName = cleanOptStr(body?.userName) || auth.session.fullName;
    const requestedStoreId = cleanOptStr(body?.storeId) || auth.session.activeStoreId;
    const canUseBank = isAdminRole(auth.session.role);
    const now = new Date();

    if (action === 'OPEN') {
      if (auth.session.role === 'SUPER_ADMIN') {
        return NextResponse.json(
          { error: 'Super Admin accounts do not operate physical drawer shifts.' },
          { status: 400 }
        );
      }
      const floatAmt = Math.max(0, Number(body?.openingCash || 0));
      const floatSource = String(body?.floatSource || 'COMPANY_SAFE').toUpperCase();
      if (floatSource === 'BANK' && !canUseBank) {
        return NextResponse.json({ error: 'Bank float allocation requires Admin privileges.' }, { status: 403 });
      }

      const shift = await prisma.$transaction(async (tx) => {
        const storeId = await resolveActiveStoreId(tx, requestedStoreId);
        // Prevent double active open shift for same cashier
        const existingOpen = await tx.cashRegisterShift.findFirst({
          where: { status: 'OPEN', cashierName: { equals: operatorName, mode: 'insensitive' } },
        });
        if (existingOpen) {
          throw new BusinessValidationError(`You already have an open shift (${existingOpen.id}).`);
        }

        const created = await tx.cashRegisterShift.create({
          data: {
            id: `SHIFT_${Date.now()}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
            cashierName: operatorName,
            storeId,
            openedAt: now,
            openingFloat: floatAmt,
            cashSales: 0,
            cardSales: 0,
            fawranSales: 0,
            splitCashSales: 0,
            otherSales: 0,
            cashIn: 0,
            pettyCashOut: 0,
            notes: cleanOptStr(body?.notes) || `Opened register shift (${floatSource})`,
            status: 'OPEN',
          },
        });

        if (floatAmt > 0) {
          if (floatSource === 'CAPITAL_TOPUP') {
            await applyTreasuryMutationInTx(tx, {
              txType: 'CAPITAL_TOPUP',
              cashDelta: 0,
              bankDelta: 0,
              paymentChannel: 'CASH',
              referenceType: 'SHIFT',
              referenceId: created.id,
              operatorName,
              notes: `Owner Capital injection for Register Drawer Float (${operatorName}): ${floatAmt.toFixed(2)} QAR`,
            });
          } else if (floatSource === 'BANK') {
            await applyTreasuryMutationInTx(tx, {
              txType: 'MANUAL_ADJUSTMENT',
              cashDelta: 0,
              bankDelta: -floatAmt,
              paymentChannel: 'BANK',
              referenceType: 'SHIFT',
              referenceId: created.id,
              operatorName,
              notes: `Allocated ${floatAmt.toFixed(2)} QAR Opening Float from Corporate Bank to Drawer for ${operatorName}`,
              enforceSufficiency: true,
            });
          } else {
            await applyTreasuryMutationInTx(tx, {
              txType: 'MANUAL_ADJUSTMENT',
              cashDelta: -floatAmt,
              bankDelta: 0,
              paymentChannel: 'CASH',
              referenceType: 'SHIFT',
              referenceId: created.id,
              operatorName,
              notes: `Allocated ${floatAmt.toFixed(2)} QAR Opening Float from Cash Safe to Drawer for ${operatorName}`,
              enforceSufficiency: true,
            });
          }
        }

        await writeAuditLog(tx, {
          action: 'SHIFT_OPENED',
          userId: auth.session.userId,
          cashierName: operatorName,
          storeId,
          entityType: 'SHIFT',
          entityId: created.id,
          details: `Shift ${created.id} opened with ${floatAmt.toFixed(2)} QAR float (${floatSource})`,
        });

        return created;
      });

      return NextResponse.json({ success: true, shift });
    }

    if (action === 'CASH_IN' || action === 'ADD_FLOAT') {
      const shiftId = cleanOptStr(body?.shiftId);
      const amt = Number(body?.amount || 0);
      const source = String(body?.source || 'COMPANY_SAFE').toUpperCase();
      const reason = cleanOptStr(body?.reason) || 'Mid-shift drawer float top-up';

      if (!shiftId) return NextResponse.json({ error: 'Shift ID is required' }, { status: 400 });
      if (!Number.isFinite(amt) || amt <= 0) {
        return NextResponse.json({ error: 'Top-up amount must be greater than 0.' }, { status: 400 });
      }
      if (source === 'BANK' && !canUseBank) {
        return NextResponse.json({ error: 'Corporate Bank cash-in requires Admin authorization.' }, { status: 403 });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const shiftRows = await tx.$queryRawUnsafe<{ id: string; cashierName: string; storeId: string | null; status: string }[]>(
          `SELECT "id", "cashierName", "storeId", "status" FROM "CashRegisterShift" WHERE "id" = $1 FOR UPDATE`,
          shiftId
        );
        if (shiftRows.length === 0 || shiftRows[0].status !== 'OPEN') {
          throw new BusinessValidationError('Active open shift not found.');
        }

        if (source === 'COMPANY_SAFE') {
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: -amt,
            bankDelta: 0,
            paymentChannel: 'CASH',
            referenceType: 'SHIFT',
            referenceId: shiftId,
            operatorName,
            notes: `Mid-shift Till Top-Up (${amt.toFixed(2)} QAR) from Safe Cash for ${operatorName} (${reason})`,
            enforceSufficiency: true,
          });
        } else if (source === 'BANK') {
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: 0,
            bankDelta: -amt,
            paymentChannel: 'BANK',
            referenceType: 'SHIFT',
            referenceId: shiftId,
            operatorName,
            notes: `Mid-shift Till Top-Up (${amt.toFixed(2)} QAR) from Bank for ${operatorName} (${reason})`,
            enforceSufficiency: true,
          });
        } else {
          await applyTreasuryMutationInTx(tx, {
            txType: 'CAPITAL_TOPUP',
            cashDelta: 0,
            bankDelta: 0,
            paymentChannel: 'CASH',
            referenceType: 'SHIFT',
            referenceId: shiftId,
            operatorName,
            notes: `Owner Capital Top-Up into Drawer (${amt.toFixed(2)} QAR) for ${operatorName} (${reason})`,
          });
        }

        const label = `${source}: ${reason}`;
        const saved = await tx.cashRegisterShift.update({
          where: { id: shiftId },
          data: {
            cashIn: { increment: amt },
            cashInReason: shiftRows[0].cashierName ? label : label,
          },
        });

        await writeAuditLog(tx, {
          action: 'SHIFT_CASH_IN',
          userId: auth.session.userId,
          cashierName: operatorName,
          storeId: shiftRows[0].storeId || requestedStoreId,
          entityType: 'SHIFT',
          entityId: shiftId,
          details: `Added ${amt.toFixed(2)} QAR to drawer (${source}): ${reason}`,
        });

        return saved;
      });

      return NextResponse.json({ success: true, shift: updated });
    }

    if (action === 'SAFE_DROP' || action === 'PETTY_CASH') {
      const shiftId = cleanOptStr(body?.shiftId);
      const amt = Number(body?.amount || 0);
      const reason = cleanOptStr(body?.reason) || (action === 'SAFE_DROP' ? 'Mid-day Safe Drop' : 'Petty Cash Payout');

      if (!shiftId) return NextResponse.json({ error: 'Shift ID is required' }, { status: 400 });
      if (!Number.isFinite(amt) || amt <= 0) {
        return NextResponse.json({ error: 'Amount must be greater than 0.' }, { status: 400 });
      }

      const result = await prisma.$transaction(async (tx) => {
        const sRows = await tx.$queryRawUnsafe<
          {
            id: string;
            storeId: string | null;
            status: string;
            openingFloat: string;
            cashIn: string;
            cashSales: string;
            splitCashSales: string;
            pettyCashOut: string;
            cashRefunds: string;
            pettyCashReason: string | null;
            openedAt: Date;
            cashierName: string;
          }[]
        >(
          `SELECT "id", "storeId", "status", "openingFloat"::text, COALESCE("cashIn", 0)::text AS "cashIn", "cashSales"::text, "splitCashSales"::text, "pettyCashOut"::text, COALESCE("cashRefunds", 0)::text AS "cashRefunds", "pettyCashReason", "openedAt", "cashierName" FROM "CashRegisterShift" WHERE "id" = $1 FOR UPDATE`,
          shiftId
        );
        if (sRows.length === 0 || sRows[0].status !== 'OPEN') {
          throw new BusinessValidationError('Active open shift not found.');
        }

        const s = sRows[0];
        const live = await computeShiftLiveTotals(tx, s.openedAt, s.cashierName);
        const expectedDrawer =
          Number(s.openingFloat) +
          Number(s.cashIn) +
          Math.max(Number(s.cashSales), live.cashSales) +
          Math.max(Number(s.splitCashSales), live.splitCashSales) -
          Number(s.pettyCashOut) -
          Number(s.cashRefunds || 0);

        if (amt > expectedDrawer + 0.01) {
          throw new BusinessValidationError(
            `Insufficient drawer cash (${expectedDrawer.toFixed(2)} QAR available) for ${amt.toFixed(2)} QAR withdrawal.`
          );
        }

        const newReason = s.pettyCashReason ? `${s.pettyCashReason}; ${reason}` : reason;
        const savedShift = await tx.cashRegisterShift.update({
          where: { id: shiftId },
          data: {
            pettyCashOut: { increment: amt },
            pettyCashReason: newReason,
          },
        });

        let expenseNumber: string | null = null;
        if (action === 'SAFE_DROP') {
          // Move cash from drawer to Company Safe vault cleanly
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: amt,
            bankDelta: 0,
            paymentChannel: 'CASH',
            referenceType: 'SHIFT',
            referenceId: shiftId,
            operatorName,
            notes: `Safe Drop from Drawer to Company Safe (${s.cashierName}): ${reason}`,
          });
        } else {
          // Petty Cash Out creates an official Expense voucher & updates Treasury Cash/Ledger
          const qYear = parseInt(
            new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric' }).format(now),
            10
          );
          expenseNumber = await nextSequentialNumber(tx, 'expense_seq', 'EXP', qYear, 4);
          const storeId = s.storeId || (await resolveActiveStoreId(tx, requestedStoreId));
          const cat = String(body?.category || 'MISCELLANEOUS').toUpperCase();
          await tx.$executeRawUnsafe(
            `
            INSERT INTO "Expense"
              ("id", "expenseNumber", "storeId", "category", "title", "amountQar", "paymentSource", "shiftId", "receiptNumber", "paidTo", "recordedBy", "expenseDate", "notes", "createdAt")
            VALUES ($1, $2, $3, $4::"ExpenseCategory", $5, $6, 'CASH_DRAWER'::"ExpensePaymentSource", $7, $8, $9, $10, $11::timestamptz, $12, now())
            `,
            crypto.randomUUID(),
            expenseNumber,
            storeId,
            cat,
            cleanOptStr(body?.title) || reason,
            amt,
            shiftId,
            cleanOptStr(body?.receiptNumber),
            cleanOptStr(body?.paidTo),
            operatorName,
            now,
            cleanOptStr(body?.notes) || 'Petty cash disbursement from register till'
          );

          await applyTreasuryMutationInTx(tx, {
            txType: 'STORE_EXPENSE',
            cashDelta: -amt,
            bankDelta: 0,
            profitImpactQar: -amt,
            paymentChannel: 'CASH_DRAWER',
            referenceType: 'EXPENSE',
            referenceId: expenseNumber,
            operatorName,
            notes: `Petty Cash Expense [${expenseNumber}] ${reason} (${amt.toFixed(2)} QAR)`,
          });
        }

        await writeAuditLog(tx, {
          action: action === 'SAFE_DROP' ? 'SHIFT_SAFE_DROP' : 'SHIFT_PETTY_CASH',
          userId: auth.session.userId,
          cashierName: operatorName,
          storeId: s.storeId || requestedStoreId,
          entityType: 'SHIFT',
          entityId: shiftId,
          details: `${action} ${amt.toFixed(2)} QAR: ${reason}${expenseNumber ? ` (${expenseNumber})` : ''}`,
        });

        return { shift: savedShift, expenseNumber };
      });

      return NextResponse.json({ success: true, ...result });
    }

    if (action === 'CLOSE') {
      const shiftId = cleanOptStr(body?.shiftId);
      const actualCash = Number(body?.actualClosingCash);
      const closeNotes = cleanOptStr(body?.notes);

      if (!shiftId) return NextResponse.json({ error: 'Shift ID is required' }, { status: 400 });
      if (!Number.isFinite(actualCash) || actualCash < 0) {
        return NextResponse.json({ error: 'Please enter a valid counted cash amount (>= 0).' }, { status: 400 });
      }

      const closed = await prisma.$transaction(async (tx) => {
        const existing = await tx.$queryRawUnsafe<
          {
            id: string;
            storeId: string | null;
            cashierName: string;
            openedAt: Date;
            openingFloat: string;
            cashIn: string;
            cashSales: string;
            splitCashSales: string;
            cardSales: string;
            fawranSales: string;
            otherSales: string;
            pettyCashOut: string;
            cashRefunds: string;
            status: string;
            notes: string | null;
          }[]
        >(
          `SELECT "id", "storeId", "cashierName", "openedAt", "openingFloat"::text, COALESCE("cashIn", 0)::text AS "cashIn", "cashSales"::text, "splitCashSales"::text, "cardSales"::text, COALESCE("fawranSales", 0)::text AS "fawranSales", "otherSales"::text, "pettyCashOut"::text, COALESCE("cashRefunds", 0)::text AS "cashRefunds", "status", "notes" FROM "CashRegisterShift" WHERE "id" = $1 FOR UPDATE`,
          shiftId
        );

        if (existing.length === 0) throw new BusinessValidationError('Shift not found');
        const ex = existing[0];
        if (ex.status === 'CLOSED') throw new BusinessValidationError('This shift is already closed.');

        const live = await computeShiftLiveTotals(tx, ex.openedAt, ex.cashierName);
        const effCashSales = Math.max(Number(ex.cashSales), live.cashSales);
        const effSplitCash = Math.max(Number(ex.splitCashSales), live.splitCashSales);
        const effCardSales = Math.max(Number(ex.cardSales), live.cardSales);
        const effFawranSales = Math.max(Number(ex.fawranSales || 0), live.fawranSales);
        const effOtherSales = Math.max(Number(ex.otherSales), live.otherSales);
        const effCashRefunds = Math.max(Number(ex.cashRefunds || 0), live.cashRefunds);

        const expectedCash =
          Math.round(
            (Number(ex.openingFloat) +
              Number(ex.cashIn) +
              effCashSales +
              effSplitCash -
              Number(ex.pettyCashOut) -
              effCashRefunds) *
              100
          ) / 100;
        const diff = Math.round((actualCash - expectedCash) * 100) / 100;

        const saved = await tx.cashRegisterShift.update({
          where: { id: shiftId },
          data: {
            closedAt: now,
            cashSales: effCashSales,
            splitCashSales: effSplitCash,
            cardSales: effCardSales,
            fawranSales: effFawranSales,
            otherSales: effOtherSales,
            cashRefunds: effCashRefunds,
            countedCash: actualCash,
            variance: diff,
            status: 'CLOSED',
            notes:
              (ex.notes ? `${ex.notes} | ` : '') +
              (closeNotes || `Closed with ${diff >= 0 ? '+' : ''}${diff.toFixed(2)} QAR variance`),
          },
        });

        const returnToSafe = Math.round((Number(ex.openingFloat) + Number(ex.cashIn) + diff) * 100) / 100;
        if (returnToSafe > 0) {
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: returnToSafe,
            bankDelta: 0,
            paymentChannel: 'CASH',
            referenceType: 'SHIFT',
            referenceId: shiftId,
            operatorName: ex.cashierName,
            notes: `Shift Close Deposit: ${returnToSafe.toFixed(2)} QAR returned from Drawer to Safe (${ex.cashierName}). [Float: ${Number(ex.openingFloat).toFixed(2)} QAR, Variance: ${diff >= 0 ? '+' : ''}${diff.toFixed(2)} QAR]`,
          });
        }

        await writeAuditLog(tx, {
          action: 'SHIFT_CLOSED',
          userId: auth.session.userId,
          cashierName: ex.cashierName,
          storeId: ex.storeId || requestedStoreId,
          entityType: 'SHIFT',
          entityId: shiftId,
          details: `Shift closed by ${ex.cashierName}. Float: ${Number(ex.openingFloat).toFixed(2)}, Expected: ${expectedCash.toFixed(2)}, Counted: ${actualCash.toFixed(2)}, Variance: ${diff.toFixed(2)} QAR`,
        });

        if (Math.abs(diff) > 0.009) {
          await writeAuditLog(tx, {
            action: 'SHIFT_VARIANCE_DISCREPANCY',
            userId: auth.session.userId,
            cashierName: ex.cashierName,
            storeId: ex.storeId || requestedStoreId,
            entityType: 'SHIFT',
            entityId: shiftId,
            details: `Discrepancy of ${diff.toFixed(2)} QAR detected on shift close (${ex.cashierName}).`,
          });
        }

        return {
          ...saved,
          expectedCash,
          openingFloat: Number(saved.openingFloat),
          cashSales: Number(saved.cashSales),
          splitCashSales: Number(saved.splitCashSales),
          cardSales: Number(saved.cardSales),
          fawranSales: Number(saved.fawranSales || 0),
          otherSales: Number(saved.otherSales),
          cashIn: Number(saved.cashIn),
          pettyCashOut: Number(saved.pettyCashOut),
          cashRefunds: Number(saved.cashRefunds || 0),
          countedCash: Number(saved.countedCash),
          variance: Number(saved.variance),
          invoicesCount: live.invoicesCount,
          cogs: live.cogs,
        };
      });

      return NextResponse.json({ success: true, shift: closed });
    }

    return NextResponse.json({ error: 'Invalid shift action' }, { status: 400 });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Error handling shift:', error);
    const message = error instanceof Error ? error.message : 'Shift operation failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
