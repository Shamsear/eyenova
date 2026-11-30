import crypto from 'crypto';
import { writeAuditLog } from '@/lib/server-auth';
import { applyTreasuryMutationInTx, BusinessValidationError } from '@/lib/pos-helpers';
import { TxClient } from '@/lib/purchases-helpers';
import {
  adjustShiftPettyCashInTx,
  getQatarDateParts,
  nextExpenseVoucherNumberInTx,
  resolveOpenShiftForDrawerInTx,
} from '@/lib/finance-helpers';

/**
 * Reverts a monthly salary settlement inside an active Prisma transaction:
 * restores REPAID_PAYROLL advances back to DISBURSED, refunds Treasury,
 * deletes the auto-booked STAFF_SALARY expense, deletes StaffSalaryRecord, and logs AuditLog.
 */
export async function revertSalaryPayoutInTx(
  tx: TxClient,
  opts: {
    salaryRecordId: string;
    operatorName: string;
    actorUserId: string;
    storeId: string;
  }
): Promise<{
  id: string;
  staffName: string;
  periodMonth: number;
  periodYear: number;
  netPayableQar: number;
  restoredAdvancesCount: number;
}> {
  const rows = await tx.$queryRawUnsafe<
    {
      id: string;
      userId: string;
      staffName: string;
      periodMonth: number;
      periodYear: number;
      netPayableQar: string;
      status: string;
      paymentChannel: string;
      cashPaidQar: string;
      bankPaidQar: string;
      transactionRef: string | null;
    }[]
  >(
    `SELECT s."id", s."userId", u."fullName" AS "staffName", s."periodMonth", s."periodYear",
            s."netPayableQar"::text AS "netPayableQar", s."status"::text AS "status",
            COALESCE(s."paymentChannel", 'BANK') AS "paymentChannel",
            COALESCE(s."cashPaidQar", 0)::text AS "cashPaidQar",
            COALESCE(s."bankPaidQar", 0)::text AS "bankPaidQar",
            s."transactionRef"
     FROM "StaffSalaryRecord" s
     JOIN "UserAccount" u ON u."id" = s."userId"
     WHERE s."id" = $1
     FOR UPDATE OF s`,
    opts.salaryRecordId
  );

  if (rows.length === 0) {
    throw new BusinessValidationError(
      'Salary settlement record was not found or has already been reverted.',
      404
    );
  }

  const rec = rows[0];
  const netPay = Number(rec.netPayableQar || 0);

  // 1. Restore any advances deducted during this period
  const advRes = await tx.staffAdvance.updateMany({
    where: {
      userId: rec.userId,
      status: 'REPAID_PAYROLL',
      deductedPeriodMonth: rec.periodMonth,
      deductedPeriodYear: rec.periodYear,
    },
    data: {
      status: 'DISBURSED',
      deductedPeriodMonth: null,
      deductedPeriodYear: null,
    },
  });

  // 2. If PAID, refund Treasury & remove linked Expense row
  if (rec.status === 'PAID') {
    let cashRestore = Number(rec.cashPaidQar || 0);
    let bankRestore = Number(rec.bankPaidQar || 0);
    if (cashRestore === 0 && bankRestore === 0 && netPay > 0) {
      if ((rec.paymentChannel || '').toUpperCase() === 'CASH') cashRestore = netPay;
      else bankRestore = netPay;
    }

    const revChan = cashRestore > 0 && bankRestore > 0 ? 'SPLIT' : bankRestore > 0 ? 'BANK' : 'CASH';
    await applyTreasuryMutationInTx(tx, {
      txType: 'MANUAL_ADJUSTMENT',
      cashDelta: cashRestore,
      bankDelta: bankRestore,
      profitImpactQar: netPay,
      paymentChannel: revChan,
      referenceType: 'SALARY_REVERSAL',
      referenceId: rec.id,
      operatorName: opts.operatorName,
      notes: `Reverted Salary Payout ${rec.id} for ${rec.staffName} (${String(rec.periodMonth).padStart(2, '0')}/${rec.periodYear}) [${(cashRestore + bankRestore).toFixed(2)} QAR restored to ${revChan}]`,
    });

    await tx.$executeRawUnsafe(
      `DELETE FROM "Expense"
       WHERE "id" IN (
         SELECT "id" FROM "Expense"
         WHERE "category" = 'STAFF_SALARY'::"ExpenseCategory"
           AND ("notes" LIKE $1 OR ($2 <> '' AND "notes" LIKE $3))
         ORDER BY "createdAt" DESC
         LIMIT 1
       )`,
      `%${rec.id}%`,
      rec.transactionRef || '',
      `%${rec.transactionRef || '__NONE__'}%`
    );
  }

  // 3. Delete StaffSalaryRecord
  await tx.staffSalaryRecord.delete({ where: { id: rec.id } });

  await writeAuditLog(tx, {
    action: 'SALARY_PAYOUT_REVERTED',
    userId: opts.actorUserId,
    cashierName: opts.operatorName,
    storeId: opts.storeId,
    entityType: 'PAYROLL',
    entityId: rec.id,
    details: `Reverted salary ${rec.id} (${rec.staffName}, ${rec.periodMonth}/${rec.periodYear}, ${netPay.toFixed(2)} QAR); restored ${advRes.count} advance(s).`,
  });

  return {
    id: rec.id,
    staffName: rec.staffName,
    periodMonth: rec.periodMonth,
    periodYear: rec.periodYear,
    netPayableQar: netPay,
    restoredAdvancesCount: advRes.count,
  };
}

/**
 * Disburses a mid-month salary advance atomically inside a transaction.
 */
export async function disburseAdvanceInTx(
  tx: TxClient,
  opts: {
    userId: string;
    amountQar: number;
    paymentSource: string;
    notes?: string | null;
    authorizedBy: string;
    actorUserId: string;
    storeId: string;
    shiftId?: string | null;
  }
) {
  const user = await tx.userAccount.findUnique({
    where: { id: opts.userId },
    select: { id: true, fullName: true },
  });
  if (!user) throw new BusinessValidationError('Employee profile not found', 404);

  const src = (opts.paymentSource || 'CASH_DRAWER').toUpperCase();
  const isBank = src === 'BANK' || src === 'CORPORATE_CARD';
  const cashDelta = isBank ? 0 : -opts.amountQar;
  const bankDelta = isBank ? -opts.amountQar : 0;

  let resolvedShiftId: string | null = null;
  if (src === 'CASH_DRAWER') {
    const shiftRes = await resolveOpenShiftForDrawerInTx(tx, opts.shiftId, opts.amountQar);
    resolvedShiftId = shiftRes.shiftId;
  }

  const nowParts = getQatarDateParts();
  const ymd = `${nowParts.year}${String(nowParts.month + 1).padStart(2, '0')}${String(nowParts.day).padStart(2, '0')}`;
  const advanceId = `ADV-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  await applyTreasuryMutationInTx(tx, {
    txType: 'SALARY_ADVANCE',
    cashDelta,
    bankDelta,
    profitImpactQar: -opts.amountQar,
    paymentChannel: isBank ? 'BANK' : 'CASH',
    referenceType: 'ADVANCE',
    referenceId: advanceId,
    operatorName: opts.authorizedBy,
    notes: `Salary Advance to ${user.fullName} (${opts.amountQar.toFixed(2)} QAR) via ${src}. ${opts.notes || ''}`.trim(),
    enforceSufficiency: true,
  });

  if (src === 'CASH_DRAWER' && resolvedShiftId) {
    await adjustShiftPettyCashInTx(
      tx,
      resolvedShiftId,
      opts.amountQar,
      `Salary Advance: ${user.fullName}`
    );
  }

  const created = await tx.staffAdvance.create({
    data: {
      id: advanceId,
      userId: user.id,
      amountQar: opts.amountQar,
      status: 'DISBURSED',
      requestDate: new Date(),
      disbursedDate: new Date(),
      disbursedBy: opts.authorizedBy,
      paymentSource: src,
      notes: opts.notes || null,
    },
  });

  await writeAuditLog(tx, {
    action: 'SALARY_ADVANCE_DISBURSED',
    userId: opts.actorUserId,
    cashierName: opts.authorizedBy,
    storeId: opts.storeId,
    entityType: 'STAFF_ADVANCE',
    entityId: created.id,
    details: `Disbursed ${opts.amountQar.toFixed(2)} QAR advance to ${user.fullName} via ${src}`,
  });

  return created;
}

/**
 * Processes monthly salary payout atomically: locks duplicates, settles advances, updates Treasury,
 * creates StaffSalaryRecord, and auto-books STAFF_SALARY Expense with [SAL-...] reference.
 */
export async function processSalaryPayoutInTx(
  tx: TxClient,
  opts: {
    userId: string;
    month: number;
    year: number;
    baseSalaryQar: number;
    allowancesQar: number;
    commissionQar: number;
    advancesDeductedQar: number;
    penaltiesDeductedQar: number;
    netPayableQar: number;
    paymentMethod: string;
    paymentChannel: string;
    transactionRef?: string | null;
    notes?: string | null;
    authorizedBy: string;
    actorUserId: string;
    storeId: string;
  }
) {
  const user = await tx.userAccount.findUnique({
    where: { id: opts.userId },
    select: {
      id: true,
      fullName: true,
      designation: true,
      storeId: true,
      bankName: true,
      iban: true,
    },
  });
  if (!user) throw new BusinessValidationError('Employee not found', 404);

  const dupRows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT "id" FROM "StaffSalaryRecord" WHERE "userId" = $1 AND "periodMonth" = $2 AND "periodYear" = $3 AND "status" = 'PAID'::"PayrollStatus" FOR UPDATE`,
    opts.userId,
    opts.month,
    opts.year
  );
  if (dupRows.length > 0) {
    throw new BusinessValidationError(
      `Salary for ${user.fullName} (${String(opts.month).padStart(2, '0')}/${opts.year}) is already marked PAID. Revert the existing settlement first.`,
      409
    );
  }

  if (opts.advancesDeductedQar > 0) {
    await tx.staffAdvance.updateMany({
      where: { userId: opts.userId, status: 'DISBURSED' },
      data: {
        status: 'REPAID_PAYROLL',
        deductedPeriodMonth: opts.month,
        deductedPeriodYear: opts.year,
      },
    });
  }

  const normChan = (opts.paymentChannel || 'BANK').toUpperCase() === 'CASH' ? 'CASH' : 'BANK';
  const cashDelta = normChan === 'CASH' ? -opts.netPayableQar : 0;
  const bankDelta = normChan === 'BANK' ? -opts.netPayableQar : 0;

  const existingRecord = await tx.staffSalaryRecord.findUnique({
    where: {
      userId_periodMonth_periodYear: {
        userId: opts.userId,
        periodMonth: opts.month,
        periodYear: opts.year,
      },
    },
    select: { id: true },
  });

  const recordId =
    existingRecord?.id ||
    `SAL-${opts.year}-${String(opts.month).padStart(2, '0')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const dbMethod =
    opts.paymentMethod === 'CASH'
      ? 'CASH'
      : opts.paymentMethod === 'CHEQUE'
      ? 'CHEQUE'
      : 'ONLINE_BANK_TRANSFER';

  const savedSalary = await tx.staffSalaryRecord.upsert({
    where: {
      userId_periodMonth_periodYear: {
        userId: opts.userId,
        periodMonth: opts.month,
        periodYear: opts.year,
      },
    },
    create: {
      id: recordId,
      userId: opts.userId,
      periodMonth: opts.month,
      periodYear: opts.year,
      baseSalaryQar: opts.baseSalaryQar,
      allowancesQar: opts.allowancesQar,
      commissionQar: opts.commissionQar,
      advancesDeductedQar: opts.advancesDeductedQar,
      penaltiesDeductedQar: opts.penaltiesDeductedQar,
      netPayableQar: opts.netPayableQar,
      status: 'PAID',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      paymentMethod: dbMethod as any,
      bankName: user.bankName || null,
      iban: user.iban || null,
      transactionRef: opts.transactionRef || null,
      paidAt: new Date(),
      notes: opts.notes || null,
      paymentChannel: normChan,
      cashPaidQar: normChan === 'CASH' ? opts.netPayableQar : 0,
      bankPaidQar: normChan === 'BANK' ? opts.netPayableQar : 0,
    },
    update: {
      baseSalaryQar: opts.baseSalaryQar,
      allowancesQar: opts.allowancesQar,
      commissionQar: opts.commissionQar,
      advancesDeductedQar: opts.advancesDeductedQar,
      penaltiesDeductedQar: opts.penaltiesDeductedQar,
      netPayableQar: opts.netPayableQar,
      status: 'PAID',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      paymentMethod: dbMethod as any,
      transactionRef: opts.transactionRef || null,
      paidAt: new Date(),
      notes: opts.notes || null,
      updatedAt: new Date(),
      paymentChannel: normChan,
      cashPaidQar: normChan === 'CASH' ? opts.netPayableQar : 0,
      bankPaidQar: normChan === 'BANK' ? opts.netPayableQar : 0,
    },
  });

  if (opts.netPayableQar > 0) {
    await applyTreasuryMutationInTx(tx, {
      txType: 'SALARY_PAYOUT',
      cashDelta,
      bankDelta,
      profitImpactQar: -opts.netPayableQar,
      paymentChannel: normChan,
      referenceType: 'SALARY',
      referenceId: savedSalary.id,
      operatorName: opts.authorizedBy,
      notes: `Salary Payout - ${user.fullName} (${opts.month}/${opts.year}) [Net: ${opts.netPayableQar.toFixed(2)} QAR via ${normChan}]`,
      enforceSufficiency: true,
    });
  }

  // Book auto expense so P&L and Expenses reflect payroll
  const monthLabel = new Date(Date.UTC(opts.year, opts.month - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const expNum = await nextExpenseVoucherNumberInTx(tx, opts.year);

  await tx.expense.create({
    data: {
      id: `EXP_${crypto.randomBytes(6).toString('hex')}`,
      expenseNumber: expNum,
      storeId: user.storeId || opts.storeId,
      category: 'STAFF_SALARY',
      title: `Staff Salary: ${user.fullName} (${monthLabel})`,
      amountQar: opts.netPayableQar,
      paymentSource: normChan === 'CASH' ? 'COMPANY_TREASURY' : 'CORPORATE_CARD',
      paidTo: user.fullName,
      recordedBy: opts.authorizedBy,
      notes: `Auto-booked from Payroll Settlement [${savedSalary.id}]. Net: ${opts.netPayableQar.toFixed(2)} QAR (Ref: ${opts.transactionRef || savedSalary.id})`,
    },
  });

  await writeAuditLog(tx, {
    action: 'SALARY_PAYOUT_PROCESSED',
    userId: opts.actorUserId,
    cashierName: opts.authorizedBy,
    storeId: opts.storeId,
    entityType: 'PAYROLL',
    entityId: savedSalary.id,
    details: `Settled ${user.fullName} (${opts.month}/${opts.year}): Net ${opts.netPayableQar.toFixed(2)} QAR via ${normChan}, Adv Deducted ${opts.advancesDeductedQar.toFixed(2)} QAR`,
  });

  return savedSalary;
}
