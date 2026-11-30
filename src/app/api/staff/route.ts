import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hashPin } from '@/lib/auth';
import { requireAdmin, writeAuditLog } from '@/lib/server-auth';
import {
  applyTreasuryMutationInTx,
  BusinessValidationError,
} from '@/lib/pos-helpers';
import {
  adjustShiftPettyCashInTx,
  getQatarDateParts,
} from '@/lib/finance-helpers';
import {
  disburseAdvanceInTx,
  processSalaryPayoutInTx,
  revertSalaryPayoutInTx,
} from '@/lib/payroll-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const qParts = getQatarDateParts();
    const curMonth = qParts.month + 1;
    const curYear = qParts.year;

    const [users, advances, salaries, stores, treasury] = await Promise.all([
      prisma.userAccount.findMany({
        include: { store: { select: { id: true, name: true, code: true } } },
        orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
      }),
      prisma.staffAdvance.findMany({
        include: { UserAccount: { select: { fullName: true, username: true } } },
        orderBy: { requestDate: 'desc' },
        take: 2000,
      }),
      prisma.staffSalaryRecord.findMany({
        include: {
          UserAccount: {
            select: { fullName: true, username: true, designation: true, qid: true },
          },
        },
        orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }, { createdAt: 'desc' }],
        take: 2000,
      }),
      prisma.store.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      }),
      prisma.companyTreasury.findUnique({ where: { id: 'COMPANY_MAIN' } }),
    ]);

    const pendingAdvByUser = new Map<string, number>();
    for (const a of advances) {
      if (a.status === 'DISBURSED') {
        pendingAdvByUser.set(
          a.userId,
          (pendingAdvByUser.get(a.userId) || 0) + Number(a.amountQar || 0)
        );
      }
    }

    const paidThisMonthSet = new Set<string>();
    let monthPaidSalariesQar = 0;
    for (const s of salaries) {
      if (s.periodMonth === curMonth && s.periodYear === curYear && s.status === 'PAID') {
        paidThisMonthSet.add(s.userId);
        monthPaidSalariesQar += Number(s.netPayableQar || 0);
      }
    }

    const staffList = users.map((u) => {
      const base = Number(u.baseSalaryQar || 0);
      const allow = Number(u.allowancesQar || 0);
      return {
        id: u.id,
        username: u.username,
        fullName: u.fullName,
        role: u.role,
        storeId: u.role === 'SUPER_ADMIN' ? null : u.storeId,
        storeName:
          u.role === 'SUPER_ADMIN' || !u.store
            ? 'All Stores (Global Access)'
            : u.store.name,
        isActive: u.isActive,
        phone: u.phone || '',
        qid: u.qid || '',
        designation: u.designation || '',
        baseSalaryQar: base,
        allowancesQar: allow,
        grossSalaryQar: base + allow,
        bankName: u.bankName || '',
        iban: u.iban || '',
        pendingAdvanceQar: Math.round((pendingAdvByUser.get(u.id) || 0) * 100) / 100,
        isPaidThisMonth: paidThisMonthSet.has(u.id),
        createdAt: u.createdAt.toISOString(),
      };
    });

    const activeStaff = staffList.filter((s) => s.isActive);
    const kpis = {
      totalActiveStaff: activeStaff.length,
      monthlyPayrollCommitmentQar:
        Math.round(activeStaff.reduce((s, u) => s + u.grossSalaryQar, 0) * 100) / 100,
      totalOutstandingAdvancesQar:
        Math.round(staffList.reduce((s, u) => s + u.pendingAdvanceQar, 0) * 100) / 100,
      monthPaidSalariesQar: Math.round(monthPaidSalariesQar * 100) / 100,
      currentMonth: curMonth,
      currentYear: curYear,
    };

    return NextResponse.json({
      staff: staffList,
      advances: advances.map((a) => ({
        id: a.id,
        userId: a.userId,
        staffName: a.UserAccount?.fullName || 'Employee',
        amountQar: Number(a.amountQar || 0),
        status: a.status,
        paymentSource: a.paymentSource || 'CASH_DRAWER',
        requestDate: a.requestDate.toISOString(),
        disbursedDate: a.disbursedDate?.toISOString() || null,
        disbursedBy: a.disbursedBy || '',
        deductedPeriodMonth: a.deductedPeriodMonth,
        deductedPeriodYear: a.deductedPeriodYear,
        notes: a.notes || '',
      })),
      salaryHistory: salaries.map((s) => ({
        id: s.id,
        userId: s.userId,
        staffName: s.UserAccount?.fullName || 'Employee',
        designation: s.UserAccount?.designation || '',
        qid: s.UserAccount?.qid || '',
        periodMonth: s.periodMonth,
        periodYear: s.periodYear,
        baseSalaryQar: Number(s.baseSalaryQar || 0),
        allowancesQar: Number(s.allowancesQar || 0),
        commissionQar: Number(s.commissionQar || 0),
        advancesDeductedQar: Number(s.advancesDeductedQar || 0),
        penaltiesDeductedQar: Number(s.penaltiesDeductedQar || 0),
        netPayableQar: Number(s.netPayableQar || 0),
        status: s.status,
        paymentMethod: s.paymentMethod,
        paymentChannel: s.paymentChannel || 'BANK',
        bankName: s.bankName || '',
        iban: s.iban || '',
        transactionRef: s.transactionRef || '',
        paidAt: s.paidAt?.toISOString() || null,
        notes: s.notes || '',
      })),
      stores,
      kpis,
      treasury: {
        cashBalanceQar: Number(treasury?.cashBalanceQar || 0),
        bankBalanceQar: Number(treasury?.bankBalanceQar || 0),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch staff & payroll';
    console.error('Error in GET /api/staff:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const action = String(body.action || '').trim().toUpperCase();
    const operatorName = auth.session.fullName || 'Admin';

    if (action === 'SAVE_STAFF') {
      const id = String(body.id || '').trim();
      const fullName = String(body.fullName || '').trim();
      const usernameRaw = String(body.username || '').trim();
      const username = usernameRaw || fullName.toLowerCase().replace(/\s+/g, '');
      const role = ['SUPER_ADMIN', 'STORE_ADMIN', 'STAFF'].includes(String(body.role))
        ? String(body.role)
        : 'STAFF';
      const baseSalaryQar = Math.max(0, Number(body.baseSalaryQar || 0));
      const allowancesQar = Math.max(0, Number(body.allowancesQar || 0));
      const rawPin = String(body.pinCode || '').trim();

      if (!fullName || !username) {
        return NextResponse.json(
          { error: 'Full name and username are required' },
          { status: 400 }
        );
      }

      const dup = await prisma.userAccount.findFirst({
        where: {
          username: { equals: username, mode: 'insensitive' },
          ...(id ? { id: { not: id } } : {}),
        },
        select: { fullName: true },
      });
      if (dup) {
        return NextResponse.json(
          { error: `Username '${username}' is already used by ${dup.fullName}` },
          { status: 409 }
        );
      }

      const storeIdVal =
        role === 'SUPER_ADMIN'
          ? null
          : body.storeId
          ? String(body.storeId).trim()
          : auth.session.activeStoreId;

      const saved = await prisma.$transaction(async (tx) => {
        if (id) {
          const updated = await tx.userAccount.update({
            where: { id },
            data: {
              fullName,
              username,
              role,
              storeId: storeIdVal,
              phone: body.phone ? String(body.phone).trim() : null,
              qid: body.qid ? String(body.qid).trim() : null,
              designation: body.designation ? String(body.designation).trim() : null,
              baseSalaryQar,
              allowancesQar,
              bankName: body.bankName ? String(body.bankName).trim() : null,
              iban: body.iban ? String(body.iban).replace(/\s+/g, '').trim() : null,
              isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
              ...(rawPin ? { pinCode: hashPin(rawPin) } : {}),
            },
          });

          await writeAuditLog(tx, {
            action: 'STAFF_UPDATED',
            userId: auth.session.userId,
            cashierName: operatorName,
            storeId: auth.session.activeStoreId,
            entityType: 'USER',
            entityId: updated.id,
            details: `Updated employee ${fullName} (${role}, Base ${baseSalaryQar.toFixed(2)} + Allow ${allowancesQar.toFixed(2)} QAR)`,
          });
          return updated;
        } else {
          const pinToStore = hashPin(rawPin || '1234');
          const newId = `USR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
          const created = await tx.userAccount.create({
            data: {
              id: newId,
              username,
              fullName,
              pinCode: pinToStore,
              role,
              storeId: storeIdVal,
              phone: body.phone ? String(body.phone).trim() : null,
              qid: body.qid ? String(body.qid).trim() : null,
              designation: body.designation ? String(body.designation).trim() : null,
              baseSalaryQar,
              allowancesQar,
              bankName: body.bankName ? String(body.bankName).trim() : null,
              iban: body.iban ? String(body.iban).replace(/\s+/g, '').trim() : null,
              isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
            },
          });

          await writeAuditLog(tx, {
            action: 'STAFF_CREATED',
            userId: auth.session.userId,
            cashierName: operatorName,
            storeId: auth.session.activeStoreId,
            entityType: 'USER',
            entityId: created.id,
            details: `Created employee ${fullName} (${role}, Base ${baseSalaryQar.toFixed(2)} QAR)`,
          });
          return created;
        }
      });

      return NextResponse.json({ success: true, staffId: saved.id });
    }

    if (action === 'DISBURSE_ADVANCE') {
      const userId = String(body.userId || '').trim();
      const amountQar = Math.round((Number(body.amountQar) || 0) * 100) / 100;
      const paymentSource = String(body.paymentSource || 'CASH_DRAWER').trim();
      const notes = body.notes ? String(body.notes).trim() : null;
      const shiftId = body.shiftId ? String(body.shiftId).trim() : null;

      if (!userId || amountQar <= 0) {
        return NextResponse.json(
          { error: 'Employee and positive advance amount are required' },
          { status: 400 }
        );
      }

      const advance = await prisma.$transaction(async (tx) => {
        return disburseAdvanceInTx(tx, {
          userId,
          amountQar,
          paymentSource,
          notes,
          authorizedBy: operatorName,
          actorUserId: auth.session.userId,
          storeId: auth.session.activeStoreId,
          shiftId,
        });
      });

      return NextResponse.json({ success: true, advanceId: advance.id });
    }

    if (action === 'REVERT_ADVANCE') {
      const advanceId = String(body.advanceId || '').trim();
      if (!advanceId) {
        return NextResponse.json({ error: 'Advance ID is required' }, { status: 400 });
      }

      const result = await prisma.$transaction(async (tx) => {
        const advRows = await tx.$queryRawUnsafe<
          {
            id: string;
            userId: string;
            staffName: string;
            amountQar: string;
            status: string;
            paymentSource: string | null;
            disbursedDate: Date | null;
            deductedPeriodMonth: number | null;
            deductedPeriodYear: number | null;
          }[]
        >(
          `SELECT a."id", a."userId", u."fullName" AS "staffName", a."amountQar"::text AS "amountQar",
                  a."status"::text AS "status", COALESCE(a."paymentSource", 'CASH_DRAWER') AS "paymentSource",
                  a."disbursedDate", a."deductedPeriodMonth", a."deductedPeriodYear"
           FROM "StaffAdvance" a
           JOIN "UserAccount" u ON u."id" = a."userId"
           WHERE a."id" = $1 FOR UPDATE OF a`,
          advanceId
        );

        if (advRows.length === 0) {
          throw new BusinessValidationError(
            'Salary advance record was not found or has already been reverted.',
            404
          );
        }

        const adv = advRows[0];
        const amt = Number(adv.amountQar || 0);
        if (adv.status === 'REPAID_PAYROLL' && adv.deductedPeriodMonth && adv.deductedPeriodYear) {
          const paidSal = await tx.staffSalaryRecord.findFirst({
            where: {
              userId: adv.userId,
              periodMonth: adv.deductedPeriodMonth,
              periodYear: adv.deductedPeriodYear,
              status: 'PAID',
            },
            select: { id: true },
          });
          if (paidSal) {
            throw new BusinessValidationError(
              `Advance ${adv.id} was already deducted in ${String(adv.deductedPeriodMonth).padStart(2, '0')}/${adv.deductedPeriodYear} salary settlement. Revert that salary settlement first.`,
              409
            );
          }
        }

        const normSrc = (adv.paymentSource || 'CASH_DRAWER').toUpperCase();
        const isBank = normSrc === 'BANK' || normSrc === 'CORPORATE_CARD';

        if (amt > 0 && adv.status !== 'PENDING') {
          if (normSrc === 'CASH_DRAWER' && adv.disbursedDate) {
            const openShifts = await tx.$queryRawUnsafe<{ id: string }[]>(
              `SELECT "id" FROM "CashRegisterShift" WHERE "status" = 'OPEN' AND "openedAt" <= $1::timestamptz + interval '5 seconds' AND COALESCE("pettyCashOut", 0) >= $2 ORDER BY "openedAt" DESC LIMIT 1 FOR UPDATE`,
              adv.disbursedDate.toISOString(),
              amt
            );
            if (openShifts.length > 0) {
              await adjustShiftPettyCashInTx(tx, openShifts[0].id, -amt, null);
            }
          }

          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: isBank ? 0 : amt,
            bankDelta: isBank ? amt : 0,
            profitImpactQar: amt,
            paymentChannel: isBank ? 'BANK' : 'CASH',
            referenceType: 'ADVANCE_REVERSAL',
            referenceId: adv.id,
            operatorName,
            notes: `Reverted Salary Advance ${adv.id} for ${adv.staffName} (${amt.toFixed(2)} QAR restored to ${isBank ? 'BANK' : normSrc})`,
          });
        }

        await tx.staffAdvance.delete({ where: { id: adv.id } });

        await writeAuditLog(tx, {
          action: 'SALARY_ADVANCE_REVERTED',
          userId: auth.session.userId,
          cashierName: operatorName,
          storeId: auth.session.activeStoreId,
          entityType: 'STAFF_ADVANCE',
          entityId: adv.id,
          details: `Reverted advance ${adv.id} for ${adv.staffName} (${amt.toFixed(2)} QAR)`,
        });

        return adv;
      });

      return NextResponse.json({ success: true, revertedId: result.id });
    }

    if (action === 'PROCESS_PAYOUT') {
      const userId = String(body.userId || '').trim();
      const month = Number(body.month);
      const year = Number(body.year);
      const baseSalaryQar = Math.max(0, Number(body.baseSalaryQar || 0));
      const allowancesQar = Math.max(0, Number(body.allowancesQar || 0));
      const commissionQar = Math.max(0, Number(body.commissionQar || 0));
      const advancesDeductedQar = Math.max(0, Number(body.advancesDeductedQar || 0));
      const penaltiesDeductedQar = Math.max(0, Number(body.penaltiesDeductedQar || 0));
      const computedNet = Math.max(
        0,
        Math.round(
          (baseSalaryQar + allowancesQar + commissionQar - advancesDeductedQar - penaltiesDeductedQar) *
            100
        ) / 100
      );

      if (!userId || !month || !year) {
        return NextResponse.json(
          { error: 'Employee, month, and year are required' },
          { status: 400 }
        );
      }

      const saved = await prisma.$transaction(async (tx) => {
        return processSalaryPayoutInTx(tx, {
          userId,
          month,
          year,
          baseSalaryQar,
          allowancesQar,
          commissionQar,
          advancesDeductedQar,
          penaltiesDeductedQar,
          netPayableQar: computedNet,
          paymentMethod: String(body.paymentMethod || 'ONLINE_BANK_TRANSFER'),
          paymentChannel: String(body.paymentChannel || 'BANK'),
          transactionRef: body.transactionRef ? String(body.transactionRef).trim() : null,
          notes: body.notes ? String(body.notes).trim() : null,
          authorizedBy: operatorName,
          actorUserId: auth.session.userId,
          storeId: auth.session.activeStoreId,
        });
      });

      return NextResponse.json({ success: true, salaryRecordId: saved.id });
    }

    if (action === 'REVERT_SALARY') {
      const salaryRecordId = String(body.salaryRecordId || '').trim();
      if (!salaryRecordId) {
        return NextResponse.json({ error: 'Salary record ID is required' }, { status: 400 });
      }

      const reverted = await prisma.$transaction(async (tx) => {
        return revertSalaryPayoutInTx(tx, {
          salaryRecordId,
          operatorName,
          actorUserId: auth.session.userId,
          storeId: auth.session.activeStoreId,
        });
      });

      return NextResponse.json({ success: true, ...reverted });
    }

    return NextResponse.json({ error: 'Unknown payroll action' }, { status: 400 });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Payroll action failed';
    console.error('Error in POST /api/staff:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
