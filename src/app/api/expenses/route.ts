import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import {
  requireSession,
  verifyManagerPinOverride,
  writeAuditLog,
} from '@/lib/server-auth';
import {
  applyTreasuryMutationInTx,
  BusinessValidationError,
  resolveActiveStoreId,
} from '@/lib/pos-helpers';
import {
  adjustShiftPettyCashInTx,
  buildExpenseSourceLabel,
  extractLinkedSalaryId,
  getQatarDateParts,
  nextExpenseVoucherNumberInTx,
  normalizeExpenseCategory,
  normalizeExpensePaymentSource,
  parseQatarDateTimeInput,
  qatarDayToUtc,
  rebalanceFinancialAuditLedgerInTx,
  resolveOpenShiftForDrawerInTx,
} from '@/lib/finance-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const url = new URL(req.url);
    const limitParam = parseInt(url.searchParams.get('limit') || '1000', 10);
    const takeLimit = Math.min(Math.max(isNaN(limitParam) ? 1000 : limitParam, 50), 5000);
    const fromParam = url.searchParams.get('from');
    const toParam = url.searchParams.get('to');
    const categoryParam = url.searchParams.get('category');

    const qParts = getQatarDateParts();
    const todayStart = qatarDayToUtc(qParts.year, qParts.month, qParts.day, false);
    const monthStart = qatarDayToUtc(qParts.year, qParts.month, 1, false);

    const where: Record<string, unknown> = {};
    if (categoryParam && categoryParam !== 'ALL') {
      where.category = normalizeExpenseCategory(categoryParam);
    }
    if (fromParam || toParam) {
      const dateRange: Record<string, Date> = {};
      if (fromParam && /^\d{4}-\d{2}-\d{2}$/.test(fromParam.trim())) {
        const [fy, fm, fd] = fromParam.trim().split('-').map(Number);
        dateRange.gte = qatarDayToUtc(fy, fm - 1, fd, false);
      }
      if (toParam && /^\d{4}-\d{2}-\d{2}$/.test(toParam.trim())) {
        const [ty, tm, td] = toParam.trim().split('-').map(Number);
        dateRange.lte = qatarDayToUtc(ty, tm - 1, td, true);
      }
      if (Object.keys(dateRange).length > 0) {
        where.expenseDate = dateRange;
      }
    }

    const [expenses, openShift, treasury] = await Promise.all([
      prisma.expense.findMany({
        where,
        take: takeLimit,
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.cashRegisterShift.findFirst({
        where: { status: 'OPEN' },
        orderBy: { openedAt: 'desc' },
      }),
      prisma.companyTreasury.findUnique({
        where: { id: 'COMPANY_MAIN' },
        select: { cashBalanceQar: true, bankBalanceQar: true },
      }),
    ]);

    let todayTotal = 0;
    let monthTotal = 0;
    let cashDrawerTotal = 0;

    const formatted = expenses.map((e) => {
      const amt = Number(e.amountQar || 0);
      if (e.expenseDate >= todayStart) todayTotal += amt;
      if (e.expenseDate >= monthStart) monthTotal += amt;
      if (e.paymentSource === 'CASH_DRAWER') cashDrawerTotal += amt;

      return {
        id: e.id,
        expenseNumber: e.expenseNumber,
        storeId: e.storeId,
        title: e.title,
        category: e.category,
        amountQar: amt,
        paymentSource: e.paymentSource,
        shiftId: e.shiftId,
        receiptNumber: e.receiptNumber,
        paidTo: e.paidTo,
        vendorName: e.paidTo,
        recordedBy: e.recordedBy,
        userName: e.recordedBy,
        notes: e.notes,
        expenseDate: e.expenseDate.toISOString(),
        linkedSalaryId: extractLinkedSalaryId(e.notes),
      };
    });

    const activeShiftCashAvailable = openShift
      ? Math.max(
          0,
          Number(openShift.openingFloat || 0) +
            Number(openShift.cashIn || 0) +
            Number(openShift.cashSales || 0) +
            Number(openShift.splitCashSales || 0) -
            Number(openShift.pettyCashOut || 0)
        )
      : 0;

    return NextResponse.json({
      expenses: formatted,
      summary: {
        todayTotal: Math.round(todayTotal * 100) / 100,
        monthTotal: Math.round(monthTotal * 100) / 100,
        cashDrawerTotal: Math.round(cashDrawerTotal * 100) / 100,
        totalCount: formatted.length,
      },
      canPayFromBank: isAdminRole(auth.session.role),
      canEditDelete: isAdminRole(auth.session.role),
      activeShiftId: openShift?.id || null,
      activeShiftCashAvailable,
      availableSafeCash: Number(treasury?.cashBalanceQar || 0),
      availableBankBalance: isAdminRole(auth.session.role)
        ? Number(treasury?.bankBalanceQar || 0)
        : null,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch expenses';
    console.error('Error fetching expenses:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const title = String(body.title || '').trim();
    const amount = Math.round((parseFloat(body.amountQar) || 0) * 100) / 100;
    if (!title || amount <= 0) {
      return NextResponse.json({ error: 'Expense title and positive amount are required' }, { status: 400 });
    }

    const expSource = normalizeExpensePaymentSource(body.paymentSource);
    const expCat = normalizeExpenseCategory(body.category);
    const operator = auth.session.fullName || String(body.userName || 'Store Cashier');

    // Enforce Admin/Manager authorization for Bank/Corporate Card expenses
    if (expSource === 'CORPORATE_CARD' && !isAdminRole(auth.session.role)) {
      if (!body.managerPin) {
        return NextResponse.json(
          { error: 'Bank / Corporate Card expenses require Admin or Manager PIN authorization' },
          { status: 403 }
        );
      }
      const ov = await verifyManagerPinOverride(String(body.managerPin));
      if (!ov.ok) {
        return NextResponse.json({ error: 'Invalid Manager PIN authorization' }, { status: 403 });
      }
    }

    const now = new Date();
    const expDate = parseQatarDateTimeInput(body.expenseDate, now);
    const year = getQatarDateParts(expDate).year;
    const requestedStoreId = body.storeId || auth.session.activeStoreId || 'STORE-MAIN';

    const expense = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, requestedStoreId);
      const expenseNumber = await nextExpenseVoucherNumberInTx(tx, year);

      let resolvedShiftId: string | null = null;
      if (expSource === 'CASH_DRAWER') {
        const shiftInfo = await resolveOpenShiftForDrawerInTx(tx, body.shiftId, amount);
        resolvedShiftId = shiftInfo.shiftId;
      }

      const cashDelta = expSource === 'CORPORATE_CARD' ? 0 : -amount;
      const bankDelta = expSource === 'CORPORATE_CARD' ? -amount : 0;
      const chan = expSource === 'CORPORATE_CARD' ? 'BANK' : 'CASH';

      await applyTreasuryMutationInTx(tx, {
        txType: 'STORE_EXPENSE',
        cashDelta,
        bankDelta,
        profitImpactQar: -amount,
        paymentChannel: chan,
        referenceType: 'EXPENSE',
        referenceId: expenseNumber,
        operatorName: operator,
        notes: `${title} (${expCat.replace(/_/g, ' ')}) ${buildExpenseSourceLabel(expSource)}`,
        enforceSufficiency: true,
        timestamp: expDate,
      });

      const created = await tx.expense.create({
        data: {
          id: `EXP_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          expenseNumber,
          title,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          category: expCat as any,
          amountQar: amount,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          paymentSource: expSource as any,
          receiptNumber: body.receiptNumber ? String(body.receiptNumber).trim() || null : null,
          paidTo: body.vendorName || body.paidTo ? String(body.vendorName || body.paidTo).trim() || null : null,
          recordedBy: operator,
          storeId,
          shiftId: resolvedShiftId,
          notes: body.notes ? String(body.notes).trim() || null : null,
          expenseDate: expDate,
          createdAt: now,
        },
      });

      if (Math.abs(expDate.getTime() - now.getTime()) > 2000) {
        await rebalanceFinancialAuditLedgerInTx(tx);
      }

      if (expSource === 'CASH_DRAWER' && resolvedShiftId) {
        await adjustShiftPettyCashInTx(
          tx,
          resolvedShiftId,
          amount,
          `${title} (${expCat.replace(/_/g, ' ')})`
        );
      }

      await writeAuditLog(tx, {
        action: 'EXPENSE_CREATED',
        userId: auth.session.userId,
        cashierName: operator,
        storeId,
        entityType: 'EXPENSE',
        entityId: created.id,
        details: `Recorded ${expenseNumber}: ${title} (${expCat}), ${amount.toFixed(2)} QAR via ${expSource}`,
      });

      return created;
    });

    return NextResponse.json({
      success: true,
      expense: { ...expense, amountQar: Number(expense.amountQar) },
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to record expense';
    console.error('Error recording expense:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const id = String(body.id || '').trim();
    const title = String(body.title || '').trim();
    const newAmount = Math.round((parseFloat(body.amountQar) || 0) * 100) / 100;

    if (!id || !title || newAmount <= 0) {
      return NextResponse.json(
        { error: 'Expense ID, title, and valid positive amount are required' },
        { status: 400 }
      );
    }

    let approver = auth.session.fullName || 'Admin';
    if (!isAdminRole(auth.session.role)) {
      if (!body.managerPin) {
        return NextResponse.json(
          { error: 'Editing expenses requires Admin role or Manager PIN override', requiresPin: true },
          { status: 403 }
        );
      }
      const ov = await verifyManagerPinOverride(String(body.managerPin));
      if (!ov.ok || !ov.manager) {
        return NextResponse.json({ error: 'Invalid Manager PIN override' }, { status: 403 });
      }
      approver = `${auth.session.fullName} (Approved: ${ov.manager.fullName})`;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const existingRows = await tx.$queryRawUnsafe<
        {
          id: string;
          expenseNumber: string;
          category: string;
          title: string;
          amountQar: string;
          paymentSource: string;
          shiftId: string | null;
          notes: string | null;
          storeId: string | null;
          expenseDate: Date;
        }[]
      >(
        `SELECT "id", "expenseNumber", "category"::text AS "category", "title", "amountQar"::text AS "amountQar", "paymentSource"::text AS "paymentSource", "shiftId", "notes", "storeId", "expenseDate" FROM "Expense" WHERE "id" = $1 FOR UPDATE`,
        id
      );

      if (existingRows.length === 0) {
        throw new BusinessValidationError('Expense voucher was not found or has already been deleted.', 404);
      }

      const old = existingRows[0];
      const oldDate = old.expenseDate instanceof Date ? old.expenseDate : new Date(old.expenseDate);
      const newExpenseDate =
        body.expenseDate !== undefined && body.expenseDate !== null && String(body.expenseDate).trim() !== ''
          ? parseQatarDateTimeInput(body.expenseDate, oldDate)
          : oldDate;
      const oldAmt = Number(old.amountQar || 0);
      const oldSource = normalizeExpensePaymentSource(old.paymentSource);
      const newSource = normalizeExpensePaymentSource(body.paymentSource || old.paymentSource);
      const newCategory = normalizeExpenseCategory(body.category || old.category);
      const receiptNumber = body.receiptNumber !== undefined ? String(body.receiptNumber || '').trim() || null : undefined;
      const paidTo =
        body.vendorName !== undefined || body.paidTo !== undefined
          ? String(body.vendorName ?? body.paidTo ?? '').trim() || null
          : undefined;
      const rawNotes = body.notes !== undefined ? String(body.notes || '').trim() || null : undefined;

      // Payroll-linked protection (matching POS ExpensesRepo.UpdateExpenseAsync)
      const linkedSalId = extractLinkedSalaryId(old.notes);
      if (linkedSalId) {
        if (Math.abs(newAmount - oldAmt) > 0.005 || newSource !== oldSource || newCategory !== old.category) {
          throw new BusinessValidationError(
            `Voucher ${old.expenseNumber} is linked to Payroll Settlement [${linkedSalId}]. Revert the salary settlement in Staff & Payroll to change its amount or payment source.`,
            409
          );
        }

        let cleanNotes = rawNotes !== undefined ? rawNotes || '' : old.notes || '';
        if (!cleanNotes.toUpperCase().includes(`[${linkedSalId.toUpperCase()}]`)) {
          cleanNotes = cleanNotes
            ? `${cleanNotes} [${linkedSalId}]`
            : `Auto-booked from Payroll Settlement [${linkedSalId}]`;
        }

        const safeUpdated = await tx.expense.update({
          where: { id: old.id },
          data: {
            title,
            expenseDate: newExpenseDate,
            ...(paidTo !== undefined ? { paidTo } : {}),
            ...(receiptNumber !== undefined ? { receiptNumber } : {}),
            notes: cleanNotes,
          },
        });

        if (Math.abs(newExpenseDate.getTime() - oldDate.getTime()) > 500) {
          await tx.$executeRawUnsafe(
            `UPDATE "FinancialAuditLedger" SET "timestamp" = $1 WHERE ("referenceType" = 'EXPENSE' AND ("referenceId" = $2 OR "referenceId" = $3)) OR ("referenceType" = 'PAYROLL' AND "referenceId" = $4)`,
            newExpenseDate,
            old.expenseNumber,
            old.id,
            linkedSalId
          );
          await rebalanceFinancialAuditLedgerInTx(tx);
        }

        await writeAuditLog(tx, {
          action: 'EXPENSE_UPDATED',
          userId: auth.session.userId,
          cashierName: approver,
          storeId: old.storeId,
          entityType: 'EXPENSE',
          entityId: old.id,
          details: `Updated payroll-linked voucher ${old.expenseNumber} metadata (${title}, date: ${newExpenseDate.toISOString()})`,
        });

        return safeUpdated;
      }

      // 1. Lock CompanyTreasury and find original ledger row so reversal is exact
      const trRows = await tx.$queryRawUnsafe<
        { cashBalanceQar: string; bankBalanceQar: string; balanceQar: string }[]
      >(
        `SELECT COALESCE("cashBalanceQar", 0)::text AS "cashBalanceQar", COALESCE("bankBalanceQar", 0)::text AS "bankBalanceQar", COALESCE("balanceQar", 0)::text AS "balanceQar" FROM "CompanyTreasury" WHERE "id" = 'COMPANY_MAIN' FOR UPDATE`
      );
      if (trRows.length === 0) {
        throw new BusinessValidationError('CompanyTreasury record is missing.', 500);
      }

      const curCash = Number(trRows[0].cashBalanceQar || 0);
      const curBank = Number(trRows[0].bankBalanceQar || 0);

      const falRows = await tx.$queryRawUnsafe<
        { id: string; cashAmountQar: string; bankAmountQar: string }[]
      >(
        `SELECT "id", COALESCE("cashAmountQar", 0)::text AS "cashAmountQar", COALESCE("bankAmountQar", 0)::text AS "bankAmountQar" FROM "FinancialAuditLedger" WHERE "referenceType" = 'EXPENSE' AND ("referenceId" = $1 OR "referenceId" = $2) ORDER BY "timestamp" DESC LIMIT 1 FOR UPDATE`,
        old.expenseNumber,
        old.id
      );

      let oldCashRestored = oldSource === 'CORPORATE_CARD' ? 0 : oldAmt;
      let oldBankRestored = oldSource === 'CORPORATE_CARD' ? oldAmt : 0;
      const existingLedgerId = falRows[0]?.id || null;
      if (falRows.length > 0) {
        oldCashRestored = -Number(falRows[0].cashAmountQar || 0);
        oldBankRestored = -Number(falRows[0].bankAmountQar || 0);
      }

      const cashAfterRev = curCash + oldCashRestored;
      const bankAfterRev = curBank + oldBankRestored;

      // 2. Shift drawer updates & balance checks
      let newShiftId: string | null = null;
      if (newSource === 'CASH_DRAWER') {
        const sameShiftCredit = oldSource === 'CASH_DRAWER' && old.shiftId ? oldAmt : 0;
        const shiftRes = await resolveOpenShiftForDrawerInTx(
          tx,
          body.shiftId || old.shiftId,
          newAmount,
          sameShiftCredit
        );
        newShiftId = shiftRes.shiftId;
        if (cashAfterRev < newAmount) {
          throw new BusinessValidationError(
            `Insufficient Company Cash Safe balance (${cashAfterRev.toFixed(2)} QAR) for expense of ${newAmount.toFixed(2)} QAR.`,
            400
          );
        }
        if (oldSource === 'CASH_DRAWER' && old.shiftId) {
          await adjustShiftPettyCashInTx(tx, old.shiftId, -oldAmt, null);
        }
        await adjustShiftPettyCashInTx(
          tx,
          newShiftId,
          newAmount,
          `${title} (${newCategory.replace(/_/g, ' ')}) [Edited]`
        );
      } else {
        if (oldSource === 'CASH_DRAWER' && old.shiftId) {
          await adjustShiftPettyCashInTx(tx, old.shiftId, -oldAmt, null);
        }
        if (newSource === 'COMPANY_TREASURY' && cashAfterRev < newAmount) {
          throw new BusinessValidationError(
            `Insufficient Company Cash Safe balance (${cashAfterRev.toFixed(2)} QAR) for expense of ${newAmount.toFixed(2)} QAR.`,
            400
          );
        }
        if (newSource === 'CORPORATE_CARD' && bankAfterRev < newAmount) {
          throw new BusinessValidationError(
            `Insufficient Corporate Bank balance (${bankAfterRev.toFixed(2)} QAR) for expense of ${newAmount.toFixed(2)} QAR.`,
            400
          );
        }
      }

      // 3. Apply new treasury balances
      const newCashDeduct = newSource === 'CORPORATE_CARD' ? 0 : newAmount;
      const newBankDeduct = newSource === 'CORPORATE_CARD' ? newAmount : 0;
      const finalCash = Math.round((cashAfterRev - newCashDeduct) * 100) / 100;
      const finalBank = Math.round((bankAfterRev - newBankDeduct) * 100) / 100;
      const finalBal = Math.round((finalCash + finalBank) * 100) / 100;

      await tx.companyTreasury.update({
        where: { id: 'COMPANY_MAIN' },
        data: {
          cashBalanceQar: finalCash,
          bankBalanceQar: finalBank,
          balanceQar: finalBal,
          lastUpdated: new Date(),
        },
      });

      const saved = await tx.expense.update({
        where: { id: old.id },
        data: {
          title,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          category: newCategory as any,
          amountQar: newAmount,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          paymentSource: newSource as any,
          shiftId: newShiftId,
          expenseDate: newExpenseDate,
          ...(receiptNumber !== undefined ? { receiptNumber } : {}),
          ...(paidTo !== undefined ? { paidTo } : {}),
          ...(rawNotes !== undefined ? { notes: rawNotes } : {}),
        },
      });

      const chan = newSource === 'CORPORATE_CARD' ? 'BANK' : 'CASH';
      const falNotes = `${title} (${newCategory.replace(/_/g, ' ')}) ${buildExpenseSourceLabel(newSource)}`;

      if (existingLedgerId) {
        await tx.$executeRawUnsafe(
          `UPDATE "FinancialAuditLedger"
           SET "timestamp" = $1, "amountQar" = $2, "balanceAfterQar" = $3, "profitImpactQar" = $4,
               "paymentChannel" = $5, "cashAmountQar" = $6, "bankAmountQar" = $7,
               "cashBalanceAfterQar" = $8, "bankBalanceAfterQar" = $9, "notes" = $10
           WHERE "id" = $11`,
          newExpenseDate,
          -newAmount,
          finalBal,
          -newAmount,
          chan,
          -newCashDeduct,
          -newBankDeduct,
          finalCash,
          finalBank,
          falNotes,
          existingLedgerId
        );
      } else {
        await tx.financialAuditLedger.create({
          data: {
            id: crypto.randomUUID(),
            timestamp: newExpenseDate,
            txType: 'STORE_EXPENSE',
            amountQar: -newAmount,
            balanceBeforeQar: curCash + curBank,
            balanceAfterQar: finalBal,
            profitImpactQar: -newAmount,
            paymentChannel: chan,
            cashAmountQar: -newCashDeduct,
            bankAmountQar: -newBankDeduct,
            cashBalanceAfterQar: finalCash,
            bankBalanceAfterQar: finalBank,
            referenceType: 'EXPENSE',
            referenceId: old.expenseNumber,
            operatorName: approver,
            notes: falNotes,
          },
        });
      }

      await rebalanceFinancialAuditLedgerInTx(tx);

      await writeAuditLog(tx, {
        action: 'EXPENSE_UPDATED',
        userId: auth.session.userId,
        cashierName: approver,
        storeId: old.storeId,
        entityType: 'EXPENSE',
        entityId: old.id,
        details: `Edited ${old.expenseNumber}: ${oldAmt.toFixed(2)} (${oldSource}) -> ${newAmount.toFixed(2)} QAR (${newSource}) [${title}] · Date: ${newExpenseDate.toISOString()}`,
      });

      return saved;
    });

    return NextResponse.json({
      success: true,
      expense: { ...updated, amountQar: Number(updated.amountQar) },
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to update expense';
    console.error('Error updating expense:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const id = String(searchParams.get('id') || body.id || '').trim();
    const managerPin = String(body.managerPin || '').trim();

    if (!id) {
      return NextResponse.json({ error: 'Expense ID is required' }, { status: 400 });
    }

    let approver = auth.session.fullName || 'Admin';
    if (!isAdminRole(auth.session.role)) {
      if (!managerPin) {
        return NextResponse.json(
          { error: 'Deleting expenses requires Admin role or Manager PIN override', requiresPin: true },
          { status: 403 }
        );
      }
      const ov = await verifyManagerPinOverride(managerPin);
      if (!ov.ok || !ov.manager) {
        return NextResponse.json({ error: 'Invalid Manager PIN override' }, { status: 403 });
      }
      approver = `${auth.session.fullName} (Approved: ${ov.manager.fullName})`;
    }

    const result = await prisma.$transaction(async (tx) => {
      const existingRows = await tx.$queryRawUnsafe<
        {
          id: string;
          expenseNumber: string;
          category: string;
          title: string;
          amountQar: string;
          paymentSource: string;
          shiftId: string | null;
          notes: string | null;
          storeId: string | null;
        }[]
      >(
        `SELECT "id", "expenseNumber", "category"::text AS "category", "title", "amountQar"::text AS "amountQar", "paymentSource"::text AS "paymentSource", "shiftId", "notes", "storeId" FROM "Expense" WHERE "id" = $1 OR "expenseNumber" = $1 FOR UPDATE`,
        id
      );

      if (existingRows.length === 0) {
        throw new BusinessValidationError('Expense voucher was not found or has already been deleted.', 404);
      }

      const exp = existingRows[0];
      const linkedSalId = extractLinkedSalaryId(exp.notes);
      if (linkedSalId) {
        const salExists = await tx.staffSalaryRecord.findUnique({
          where: { id: linkedSalId },
          select: { id: true },
        });
        if (salExists) {
          throw new BusinessValidationError(
            `Voucher ${exp.expenseNumber} is tied to Payroll Settlement [${linkedSalId}]. Please revert the salary payout in Staff & Payroll so salary status & advances stay balanced.`,
            409
          );
        }
      }

      const amt = Number(exp.amountQar || 0);
      const src = normalizeExpensePaymentSource(exp.paymentSource);

      const trRows = await tx.$queryRawUnsafe<
        { cashBalanceQar: string; bankBalanceQar: string }[]
      >(
        `SELECT COALESCE("cashBalanceQar", 0)::text AS "cashBalanceQar", COALESCE("bankBalanceQar", 0)::text AS "bankBalanceQar" FROM "CompanyTreasury" WHERE "id" = 'COMPANY_MAIN' FOR UPDATE`
      );
      const curCash = Number(trRows[0]?.cashBalanceQar || 0);
      const curBank = Number(trRows[0]?.bankBalanceQar || 0);

      let restoreCash = src === 'CORPORATE_CARD' ? 0 : amt;
      let restoreBank = src === 'CORPORATE_CARD' ? amt : 0;

      const falSums = await tx.$queryRawUnsafe<{ sumCash: string; sumBank: string }[]>(
        `SELECT COALESCE(SUM("cashAmountQar"), 0)::text AS "sumCash", COALESCE(SUM("bankAmountQar"), 0)::text AS "sumBank" FROM "FinancialAuditLedger" WHERE "referenceType" = 'EXPENSE' AND ("referenceId" = $1 OR "referenceId" = $2)`,
        exp.expenseNumber,
        exp.id
      );
      const fc = Number(falSums[0]?.sumCash || 0);
      const fb = Number(falSums[0]?.sumBank || 0);
      if (fc !== 0 || fb !== 0) {
        restoreCash = -fc;
        restoreBank = -fb;
      }

      const newCash = Math.round((curCash + restoreCash) * 100) / 100;
      const newBank = Math.round((curBank + restoreBank) * 100) / 100;
      const newBal = Math.round((newCash + newBank) * 100) / 100;

      await tx.companyTreasury.update({
        where: { id: 'COMPANY_MAIN' },
        data: {
          cashBalanceQar: newCash,
          bankBalanceQar: newBank,
          balanceQar: newBal,
          lastUpdated: new Date(),
        },
      });

      if (src === 'CASH_DRAWER' && exp.shiftId) {
        await adjustShiftPettyCashInTx(tx, exp.shiftId, -amt, null);
      }

      await tx.$executeRawUnsafe(
        `DELETE FROM "FinancialAuditLedger" WHERE "referenceType" = 'EXPENSE' AND ("referenceId" = $1 OR "referenceId" = $2)`,
        exp.expenseNumber,
        exp.id
      );

      await rebalanceFinancialAuditLedgerInTx(tx);

      await tx.expense.delete({ where: { id: exp.id } });

      await writeAuditLog(tx, {
        action: 'EXPENSE_DELETED',
        userId: auth.session.userId,
        cashierName: approver,
        storeId: exp.storeId,
        entityType: 'EXPENSE',
        entityId: exp.id,
        details: `Deleted ${exp.expenseNumber} ('${exp.title}', ${exp.category}, ${amt.toFixed(2)} QAR, ${src}). Treasury restored: Cash ${curCash.toFixed(2)} -> ${newCash.toFixed(2)}, Bank ${curBank.toFixed(2)} -> ${newBank.toFixed(2)}`,
      });

      return { deletedExpenseNumber: exp.expenseNumber, cashBalance: newCash, bankBalance: newBank };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to delete expense';
    console.error('Error deleting expense:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
