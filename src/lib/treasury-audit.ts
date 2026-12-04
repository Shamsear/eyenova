import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { formatQatarDateTime } from '@/lib/utils';
import { writeAuditLog } from '@/lib/server-auth';

type TxClient = Prisma.TransactionClient;

function round2(n: unknown): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

export interface AuditTypeSummaryRow {
  txType: string;
  rows: number;
  cashIn: number;
  cashOut: number;
  netCash: number;
  bankIn: number;
  bankOut: number;
  netBank: number;
  netTotal: number;
}

export interface AuditIssueItem {
  category: 'VAULT_PARITY' | 'CONTINUITY' | 'PURCHASE_ORDER' | 'EXPENSE' | 'ORDER_LEDGER';
  severity: 'HIGH' | 'WARN';
  referenceId: string;
  title: string;
  detail: string;
  varianceQar?: number;
}

export interface AuditLedgerLineItem {
  seq: number;
  id: string;
  timestamp: string;
  rawTimestamp: string;
  txType: string;
  paymentChannel: string;
  referenceType: string | null;
  referenceId: string | null;
  operator: string;
  notes: string;
  cashDelta: number;
  bankDelta: number;
  netDelta: number;
  balanceBeforeQar: number;
  cashBalanceBeforeQar: number;
  bankBalanceBeforeQar: number;
  cashBalanceAfterQar: number;
  bankBalanceAfterQar: number;
  balanceAfterQar: number;
  continuityOk: boolean;
  sourceStatus: 'MATCHED' | 'INFO' | 'WARNING' | 'ORPHAN';
  sourceLabel: string;
}

export interface FullTreasuryAuditReport {
  checkedAt: string;
  treasury: {
    cashBalanceQar: number;
    bankBalanceQar: number;
    balanceQar: number;
    drawerCashQar: number;
    grandTotalLiquidQar: number;
    lastUpdated: string;
  };
  integrity: {
    rowCount: number;
    ledgerCashSum: number;
    ledgerBankSum: number;
    ledgerTotalSum: number;
    vaultGapQar: number;
    runningJumpsCount: number;
    tiedTimestampsCount: number;
    poPaidCount: number;
    poPaidTotalQar: number;
    supplierPaymentCount: number;
    supplierPaymentTotalQar: number;
    ledgerPoTotalQar: number;
    poMismatchCount: number;
    expenseCount: number;
    expenseTableTotalQar: number;
    ledgerExpenseTotalQar: number;
    expenseDiffQar: number;
    orphanSaleCount: number;
    orderMismatchCount: number;
    overallHealthy: boolean;
  };
  byTypeSummary: AuditTypeSummaryRow[];
  issues: AuditIssueItem[];
  entries: AuditLedgerLineItem[];
}

/**
 * Safely backfills missing confirmed entries (excluding cancelled/refunded/unpaid/stale SPAY rows),
 * spaces any tied millisecond timestamps monotonically if needed, and recomputes all sequential
 * Balance Before, Cash Vault After, Bank Vault After, and Total After values in one atomic SQL pass.
 */
export async function recalculateTreasuryLedgerInTx(
  tx: TxClient,
  opts: {
    userId?: string | null;
    operatorName: string;
    storeId?: string | null;
  }
): Promise<{ cashBalance: number; bankBalance: number; totalBalance: number; rowCount: number }> {
  await tx.$queryRawUnsafe(
    `SELECT "id" FROM "CompanyTreasury" WHERE "id" = 'COMPANY_MAIN' FOR UPDATE`
  );

  // 1. Collect existing logged references & return-covered order IDs
  const existingLedger = await tx.$queryRawUnsafe<
    { referenceId: string | null; txType: string; notes: string | null }[]
  >(
    `SELECT "referenceId", COALESCE("txType"::text, '') AS "txType", COALESCE("notes", '') AS "notes" FROM "FinancialAuditLedger"`
  );
  const existingRefs = new Set(
    existingLedger.map((r) => (r.referenceId || '').toUpperCase()).filter(Boolean)
  );
  const existingPoNotes = existingLedger
    .filter((r) => r.txType === 'PO_PAYMENT' && r.notes)
    .map((r) => String(r.notes));

  const retOrderRows = await tx.$queryRawUnsafe<{ orderId: string }[]>(
    `SELECT DISTINCT "orderId" FROM "OrderReturn"`
  );
  const ordersWithReturns = new Set(retOrderRows.map((r) => r.orderId));

  // 2. Backfill any missing active paid non-refunded orders
  const missingOrders = await tx.$queryRawUnsafe<
    {
      id: string;
      orderNumber: string;
      totalQar: string;
      paymentMethod: string;
      paymentReference: string | null;
      paymentStatus: string;
      orderSource: string;
      createdAt: Date;
      salespersonName: string | null;
      notes: string | null;
      invId: string | null;
      invNumber: string | null;
      paidAt: Date | null;
    }[]
  >(
    `SELECT o."id", o."orderNumber", COALESCE(o."totalQar", 0)::text AS "totalQar",
            COALESCE(o."paymentMethod"::text, 'IN_STORE_PAYMENT') AS "paymentMethod",
            o."paymentReference", COALESCE(o."paymentStatus"::text, 'PAID') AS "paymentStatus",
            COALESCE(o."orderSource"::text, 'IN_STORE_POS') AS "orderSource",
            o."createdAt", o."salespersonName", o."notes",
            i."id" AS "invId", i."invoiceNumber" AS "invNumber", i."paidAt"
     FROM "Order" o
     LEFT JOIN "Invoice" i ON i."orderId" = o."id"
     WHERE COALESCE(o."orderStatus"::text, '') NOT IN ('CANCELLED', 'VOIDED', 'REFUNDED', 'RTO')
       AND COALESCE(o."paymentStatus"::text, '') NOT IN ('REFUNDED', 'CANCELLED')
       AND COALESCE(i."status"::text, '') NOT IN ('REFUNDED', 'CANCELLED', 'VOIDED')
       AND (
         COALESCE(o."paymentStatus"::text, 'PAID') = 'PAID'
         OR i."paidAt" IS NOT NULL
         OR COALESCE(o."paymentMethod"::text, '') = 'SPLIT'
       )
     ORDER BY o."createdAt" ASC`
  );

  for (const o of missingOrders) {
    if (ordersWithReturns.has(o.id)) continue;
    const ordUp = o.orderNumber.toUpperCase();
    const invUp = (o.invNumber || '').toUpperCase();
    const invIdUp = (o.invId || '').toUpperCase();
    if (
      existingRefs.has(ordUp) ||
      existingRefs.has(o.id.toUpperCase()) ||
      (invUp && existingRefs.has(invUp)) ||
      (invIdUp && existingRefs.has(invIdUp))
    ) {
      continue;
    }

    const payUp = (o.paymentMethod || '').toUpperCase();
    const srcUp = (o.orderSource || '').toUpperCase();
    const payRef = o.paymentReference || '';
    const noteStr = o.notes || '';
    const hasPayout = /payout:|settled/i.test(noteStr);
    const isAgg =
      ['SNOONU', 'TALABAT', 'RAFEEQ'].includes(srcUp) ||
      ['SNOONU', 'TALABAT', 'RAFEEQ', 'AGGREGATOR'].includes(payUp);
    const isSplit = payUp === 'SPLIT' || /SPLIT:/i.test(payRef);
    const isCashLike = [
      'CASH',
      'IN_STORE_PAYMENT',
      'IN_STORE_POS',
      'IN_STORE_CASH',
      'CASH_ON_DELIVERY',
      'COD',
      'PAY_ON_DELIVERY',
    ].includes(payUp);
    const isPaid = o.paymentStatus.toUpperCase() === 'PAID' || Boolean(o.paidAt);

    if (isAgg && !hasPayout && !isPaid) continue;
    if (!isSplit && isCashLike && !hasPayout && !isPaid) continue;

    let chan = 'BANK';
    let cDelta = 0;
    let bDelta = 0;
    const tot = Number(o.totalQar || 0);
    if (hasPayout) {
      const mRecv = noteStr.match(/Recv\s+([0-9.]+)\s*QAR/i);
      const recv = mRecv ? Number(mRecv[1]) || tot : tot;
      if (isSplit) {
        const mCard = payRef.match(/Card\s+([0-9]+(?:\.[0-9]+)?)/i);
        const sk = mCard ? Number(mCard[1]) || 0 : 0;
        chan = 'SPLIT';
        bDelta = sk + recv;
      } else {
        bDelta = recv;
      }
    } else if (isSplit) {
      const mCash = payRef.match(/Cash\s+([0-9]+(?:\.[0-9]+)?)/i);
      const mCard = payRef.match(/Card\s+([0-9]+(?:\.[0-9]+)?)/i);
      const sc = mCash ? Number(mCash[1]) || 0 : 0;
      const sk = mCard ? Number(mCard[1]) || 0 : Math.max(0, tot - sc);
      chan = 'SPLIT';
      cDelta = isPaid ? sc : 0;
      bDelta = sk;
      if (cDelta + bDelta <= 0) continue;
    } else if (payUp === 'STORE_CREDIT') {
      chan = 'STORE_CREDIT';
    } else if (
      [
        'CREDIT_CARD',
        'CARD',
        'DEBIT_CARD',
        'DEBIT_CARD_QPAY',
        'APPLE_PAY',
        'FAWRAN',
        'ONLINE',
        'ONLINE_CARD',
      ].includes(payUp)
    ) {
      chan = 'BANK';
      bDelta = tot;
    } else {
      chan = 'CASH';
      cDelta = tot;
    }

    await tx.$executeRawUnsafe(
      `INSERT INTO "FinancialAuditLedger"
         ("id", "timestamp", "txType", "amountQar", "balanceBeforeQar", "balanceAfterQar", "profitImpactQar",
          "paymentChannel", "cashAmountQar", "bankAmountQar", "cashBalanceAfterQar", "bankBalanceAfterQar",
          "referenceType", "referenceId", "operatorName", "notes")
       VALUES (gen_random_uuid()::text, $1, 'SALE_REVENUE'::"FinancialTxType", $2, 0, 0, 0,
               $3, $4, $5, 0, 0, 'ORDER', $6, $7, $8)`,
      o.createdAt,
      round2(cDelta + bDelta),
      chan,
      round2(cDelta),
      round2(bDelta),
      o.orderNumber,
      o.salespersonName || 'POS Cashier',
      noteStr || `POS Sale / Order ${o.orderNumber} (${o.paymentMethod})`
    );
    existingRefs.add(ordUp);
  }

  // 3. Backfill missing SupplierPayments ONLY when PurchaseOrder actually has paidAmountQar > 0 (never stale SPAY-*)
  const missingSupplierPays = await tx.$queryRawUnsafe<
    {
      id: string;
      poNumber: string;
      supplierName: string;
      amountQar: string;
      paymentChannel: string;
      paidAt: Date;
      notes: string | null;
      operatorName: string | null;
      poId: string | null;
      commissionQar: string;
    }[]
  >(
    `SELECT sp."id", sp."poNumber", sp."supplierName", sp."amountQar"::text,
            COALESCE(sp."paymentChannel", 'BANK') AS "paymentChannel",
            sp."paidAt", sp."notes", sp."operatorName",
            po."id" AS "poId", COALESCE(sp."commissionQar", 0)::text AS "commissionQar"
     FROM "SupplierPayment" sp
     JOIN "PurchaseOrder" po ON (po."id" = sp."poId" OR po."poNumber" = sp."poNumber")
     WHERE COALESCE(po."paidAmountQar", 0.00) > 0.00
       AND sp."id" NOT LIKE 'SPAY-%'
     ORDER BY sp."paidAt" ASC`
  );
  for (const p of missingSupplierPays) {
    const poUp = (p.poNumber || '').toUpperCase();
    const alreadyNote = poUp && existingPoNotes.some((n) => n.toUpperCase().includes(poUp));
    if (
      existingRefs.has(p.id.toUpperCase()) ||
      existingRefs.has(poUp) ||
      (p.poId && existingRefs.has(p.poId.toUpperCase())) ||
      alreadyNote
    ) {
      continue;
    }
    const totalOut = round2(Number(p.amountQar || 0) + Math.max(0, Number(p.commissionQar || 0)));
    const ch = (p.paymentChannel || 'BANK').toUpperCase();
    const cDelta = ['CASH', 'CASH_DRAWER', 'COMPANY_SAFE', 'COMPANY_TREASURY'].includes(ch)
      ? -totalOut
      : 0;
    const bDelta = cDelta === 0 ? -totalOut : 0;
    await tx.$executeRawUnsafe(
      `INSERT INTO "FinancialAuditLedger"
         ("id", "timestamp", "txType", "amountQar", "balanceBeforeQar", "balanceAfterQar", "profitImpactQar",
          "paymentChannel", "cashAmountQar", "bankAmountQar", "cashBalanceAfterQar", "bankBalanceAfterQar",
          "referenceType", "referenceId", "operatorName", "notes")
       VALUES (gen_random_uuid()::text, $1, 'PO_PAYMENT'::"FinancialTxType", $2, 0, 0, 0,
               $3, $4, $5, 0, 0, 'PURCHASE', $6, $7, $8)`,
      p.paidAt,
      -totalOut,
      ch,
      cDelta,
      bDelta,
      p.id,
      p.operatorName || 'Procurement',
      p.notes || `PO Payment ${p.poNumber} (${p.supplierName})`
    );
    existingRefs.add(p.id.toUpperCase());
  }

  // 4. Backfill missing Expenses
  const missingExpenses = await tx.$queryRawUnsafe<
    {
      id: string;
      expenseNumber: string;
      category: string;
      amountQar: string;
      paymentSource: string;
      expenseDate: Date;
      notes: string | null;
      recordedBy: string | null;
      title: string;
    }[]
  >(
    `SELECT "id", "expenseNumber", "category"::text AS "category", "amountQar"::text,
            COALESCE("paymentSource"::text, 'CASH_DRAWER') AS "paymentSource",
            "expenseDate", "notes", "recordedBy", "title"
     FROM "Expense"
     ORDER BY "expenseDate" ASC`
  );
  for (const e of missingExpenses) {
    if (
      existingRefs.has(e.id.toUpperCase()) ||
      existingRefs.has((e.expenseNumber || '').toUpperCase())
    ) {
      continue;
    }
    const amt = round2(e.amountQar);
    const ch = (e.paymentSource || 'CASH_DRAWER').toUpperCase();
    const isBank = ch === 'BANK' || ch === 'CORPORATE_CARD';
    await tx.$executeRawUnsafe(
      `INSERT INTO "FinancialAuditLedger"
         ("id", "timestamp", "txType", "amountQar", "balanceBeforeQar", "balanceAfterQar", "profitImpactQar",
          "paymentChannel", "cashAmountQar", "bankAmountQar", "cashBalanceAfterQar", "bankBalanceAfterQar",
          "referenceType", "referenceId", "operatorName", "notes")
       VALUES (gen_random_uuid()::text, $1, 'STORE_EXPENSE'::"FinancialTxType", $2, 0, 0, $2,
               $3, $4, $5, 0, 0, 'EXPENSE', $6, $7, $8)`,
      e.expenseDate,
      -amt,
      isBank ? 'BANK' : 'CASH',
      isBank ? 0 : -amt,
      isBank ? -amt : 0,
      e.expenseNumber || e.id,
      e.recordedBy || 'Admin',
      e.notes || `Store Expense: ${e.title} (${e.category})`
    );
    existingRefs.add((e.expenseNumber || e.id).toUpperCase());
  }

  // 5. Disambiguate any tied timestamps by +1ms per duplicate index so chronological ordering is strictly unique
  await tx.$executeRawUnsafe(`
    WITH ranked AS (
      SELECT "id", "timestamp",
             ROW_NUMBER() OVER (PARTITION BY "timestamp" ORDER BY "id" ASC) - 1 AS dup_idx
      FROM "FinancialAuditLedger"
    )
    UPDATE "FinancialAuditLedger" f
    SET "timestamp" = r."timestamp" + (r.dup_idx * interval '1 millisecond')
    FROM ranked r
    WHERE f."id" = r."id" AND r.dup_idx > 0
  `);

  // 6. Recompute sequential running balances across ALL rows in ONE atomic SQL window pass
  await tx.$executeRawUnsafe(`
    WITH ordered AS (
      SELECT "id",
        ROUND(COALESCE("cashAmountQar", 0)::numeric, 2) AS c,
        ROUND(COALESCE("bankAmountQar", 0)::numeric, 2) AS b,
        ROUND(SUM(COALESCE("cashAmountQar", 0)) OVER (ORDER BY "timestamp" ASC, "id" ASC)::numeric, 2) AS run_c,
        ROUND(SUM(COALESCE("bankAmountQar", 0)) OVER (ORDER BY "timestamp" ASC, "id" ASC)::numeric, 2) AS run_b,
        ROUND(SUM(COALESCE("cashAmountQar", 0) + COALESCE("bankAmountQar", 0)) OVER (ORDER BY "timestamp" ASC, "id" ASC)::numeric, 2) AS after_tot
      FROM "FinancialAuditLedger"
    )
    UPDATE "FinancialAuditLedger" f
    SET "amountQar" = o.c + o.b,
        "balanceBeforeQar" = o.after_tot - (o.c + o.b),
        "balanceAfterQar" = o.after_tot,
        "cashBalanceAfterQar" = o.run_c,
        "bankBalanceAfterQar" = o.run_b
    FROM ordered o
    WHERE f."id" = o."id"
  `);

  const sumRows = await tx.$queryRawUnsafe<
    { cnt: number; cash_sum: string; bank_sum: string }[]
  >(
    `SELECT COUNT(*)::int AS cnt,
            ROUND(COALESCE(SUM("cashAmountQar"), 0)::numeric, 2)::text AS cash_sum,
            ROUND(COALESCE(SUM("bankAmountQar"), 0)::numeric, 2)::text AS bank_sum
     FROM "FinancialAuditLedger"`
  );

  const runningCash = round2(sumRows[0]?.cash_sum);
  const runningBank = round2(sumRows[0]?.bank_sum);
  const totalBal = round2(runningCash + runningBank);
  const rowCount = Number(sumRows[0]?.cnt || 0);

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
    userId: opts.userId || null,
    cashierName: opts.operatorName,
    storeId: opts.storeId || null,
    entityType: 'TREASURY',
    entityId: 'COMPANY_MAIN',
    details: `Recalculated ${rowCount} ledger rows -> Safe: ${runningCash.toFixed(2)}, Bank: ${runningBank.toFixed(2)}, Total: ${totalBal.toFixed(2)} QAR`,
  });

  return { cashBalance: runningCash, bankBalance: runningBank, totalBalance: totalBal, rowCount };
}

/**
 * Builds the comprehensive 1-by-1 cross-check audit report across CompanyTreasury, FinancialAuditLedger,
 * PurchaseOrders, SupplierPayments, Expenses, Orders, Invoices, and OrderReturns.
 */
export async function buildFullTreasuryAuditReport(): Promise<FullTreasuryAuditReport> {
  const [
    treasuryRow,
    activeShift,
    ledgerRows,
    orders,
    pos,
    supplierPayments,
    expenses,
  ] = await Promise.all([
    prisma.companyTreasury.findUnique({ where: { id: 'COMPANY_MAIN' } }),
    prisma.cashRegisterShift.findFirst({
      where: { status: 'OPEN' },
      orderBy: { openedAt: 'desc' },
    }),
    prisma.$queryRawUnsafe<
      {
        id: string;
        timestamp: Date;
        txType: string;
        paymentChannel: string | null;
        referenceType: string | null;
        referenceId: string | null;
        operatorName: string | null;
        notes: string | null;
        cashAmountQar: string;
        bankAmountQar: string;
        amountQar: string;
        balanceBeforeQar: string;
        balanceAfterQar: string;
        cashBalanceAfterQar: string;
        bankBalanceAfterQar: string;
      }[]
    >(
      `SELECT "id", "timestamp", "txType"::text AS "txType", "paymentChannel", "referenceType", "referenceId",
              "operatorName", "notes",
              COALESCE("cashAmountQar", 0)::text AS "cashAmountQar",
              COALESCE("bankAmountQar", 0)::text AS "bankAmountQar",
              COALESCE("amountQar", 0)::text AS "amountQar",
              COALESCE("balanceBeforeQar", 0)::text AS "balanceBeforeQar",
              COALESCE("balanceAfterQar", 0)::text AS "balanceAfterQar",
              COALESCE("cashBalanceAfterQar", 0)::text AS "cashBalanceAfterQar",
              COALESCE("bankBalanceAfterQar", 0)::text AS "bankBalanceAfterQar"
       FROM "FinancialAuditLedger"
       ORDER BY "timestamp" ASC, "id" ASC`
    ),
    prisma.$queryRawUnsafe<
      {
        id: string;
        orderNumber: string;
        orderSource: string;
        orderStatus: string;
        paymentStatus: string;
        paymentMethod: string;
        totalQar: string;
        customerName: string;
        invNumber: string | null;
        invId: string | null;
        refundedQar: string;
        returnCount: number;
        returnSumQar: string;
      }[]
    >(
      `SELECT o."id", o."orderNumber", COALESCE(o."orderSource"::text, 'IN_STORE_POS') AS "orderSource",
              COALESCE(o."orderStatus"::text, '') AS "orderStatus",
              COALESCE(o."paymentStatus"::text, '') AS "paymentStatus",
              COALESCE(o."paymentMethod"::text, '') AS "paymentMethod",
              COALESCE(o."totalQar", 0)::text AS "totalQar",
              COALESCE(o."customerName", 'Customer') AS "customerName",
              i."invoiceNumber" AS "invNumber", i."id" AS "invId",
              COALESCE(i."refundedAmountQar", 0)::text AS "refundedQar",
              COALESCE(ret."cnt", 0)::int AS "returnCount",
              COALESCE(ret."retSum", 0)::text AS "returnSumQar"
       FROM "Order" o
       LEFT JOIN "Invoice" i ON i."orderId" = o."id"
       LEFT JOIN (
         SELECT "orderId", COUNT(*)::int AS "cnt", COALESCE(SUM("refundAmount"), 0) AS "retSum"
         FROM "OrderReturn" GROUP BY "orderId"
       ) ret ON ret."orderId" = o."id"`
    ),
    prisma.$queryRawUnsafe<
      { id: string; poNumber: string; supplierName: string; totalAmountQar: string; paidAmountQar: string; receivingStatus: string }[]
    >(
      `SELECT "id", "poNumber", "supplierName", COALESCE("totalAmountQar", 0)::text AS "totalAmountQar",
              COALESCE("paidAmountQar", 0)::text AS "paidAmountQar", COALESCE("receivingStatus"::text, '') AS "receivingStatus"
       FROM "PurchaseOrder"`
    ),
    prisma.$queryRawUnsafe<
      { id: string; poId: string | null; poNumber: string; supplierName: string; amountQar: string }[]
    >(
      `SELECT "id", "poId", "poNumber", "supplierName", COALESCE("amountQar", 0)::text AS "amountQar"
       FROM "SupplierPayment"`
    ),
    prisma.$queryRawUnsafe<
      { id: string; expenseNumber: string; title: string; amountQar: string; paymentSource: string }[]
    >(
      `SELECT "id", "expenseNumber", "title", COALESCE("amountQar", 0)::text AS "amountQar", COALESCE("paymentSource"::text, '') AS "paymentSource"
       FROM "Expense"`
    ),
  ]);

  let drawerCashQar = 0;
  if (activeShift) {
    drawerCashQar = Math.max(0, round2(activeShift.openingFloat) + round2(activeShift.cashSales) + round2(activeShift.splitCashSales) + round2(activeShift.cashIn) - round2(activeShift.pettyCashOut) - round2(activeShift.cashRefunds));
  }

  // Lookup maps for source cross-checking
  const orderByRef = new Map<string, (typeof orders)[number]>();
  for (const o of orders) {
    orderByRef.set(o.orderNumber, o);
    orderByRef.set(o.id, o);
    if (o.invNumber) orderByRef.set(o.invNumber, o);
    if (o.invId) orderByRef.set(o.invId, o);
    if (o.orderNumber.startsWith('EN-')) orderByRef.set(o.orderNumber.replace('EN-', 'INV-'), o);
    if (o.id.startsWith('ORD-SH-')) orderByRef.set(o.id.replace('ORD-SH-', 'INV-SH-'), o);
  }

  const poByRef = new Map<string, (typeof pos)[number]>();
  for (const p of pos) {
    poByRef.set(p.id, p);
    poByRef.set(p.poNumber, p);
  }
  const spById = new Map(supplierPayments.map((sp) => [sp.id, sp]));
  const expByRef = new Map<string, (typeof expenses)[number]>();
  for (const e of expenses) {
    expByRef.set(e.id, e);
    if (e.expenseNumber) expByRef.set(e.expenseNumber, e);
  }

  // Walk ledger chronologically for running continuity, timestamp ties, type summary, and source tags
  const issues: AuditIssueItem[] = [];
  const typeMap = new Map<string, AuditTypeSummaryRow>();
  const seenTimestamps = new Set<string>();
  let tiedTimestampsCount = 0;
  let runningJumpsCount = 0;
  let orphanSaleCount = 0;

  let prevRunCash = 0;
  let prevRunBank = 0;
  let ledgerCashSum = 0;
  let ledgerBankSum = 0;
  let ledgerPoTotalQar = 0;
  let ledgerExpenseTotalQar = 0;

  const ordLedgerNet = new Map<string, { o: (typeof orders)[number]; cash: number; bank: number }>();

  const entries: AuditLedgerLineItem[] = ledgerRows.map((row, idx) => {
    const seq = idx + 1;
    const tsIso = row.timestamp.toISOString();
    if (seenTimestamps.has(tsIso)) tiedTimestampsCount++;
    seenTimestamps.add(tsIso);

    const cashDelta = round2(row.cashAmountQar);
    const bankDelta = round2(row.bankAmountQar);
    const netDelta = round2(cashDelta + bankDelta);

    ledgerCashSum = round2(ledgerCashSum + cashDelta);
    ledgerBankSum = round2(ledgerBankSum + bankDelta);

    if (row.txType === 'PO_PAYMENT') ledgerPoTotalQar = round2(ledgerPoTotalQar - netDelta);
    if (row.txType === 'STORE_EXPENSE') ledgerExpenseTotalQar = round2(ledgerExpenseTotalQar - netDelta);

    // Group by txType
    const cat = typeMap.get(row.txType) || {
      txType: row.txType,
      rows: 0,
      cashIn: 0,
      cashOut: 0,
      netCash: 0,
      bankIn: 0,
      bankOut: 0,
      netBank: 0,
      netTotal: 0,
    };
    cat.rows += 1;
    if (cashDelta >= 0) cat.cashIn = round2(cat.cashIn + cashDelta);
    else cat.cashOut = round2(cat.cashOut + cashDelta);
    cat.netCash = round2(cat.netCash + cashDelta);
    if (bankDelta >= 0) cat.bankIn = round2(cat.bankIn + bankDelta);
    else cat.bankOut = round2(cat.bankOut + bankDelta);
    cat.netBank = round2(cat.netBank + bankDelta);
    cat.netTotal = round2(cat.netCash + cat.netBank);
    typeMap.set(row.txType, cat);

    const expBefore = round2(prevRunCash + prevRunBank);
    const cashAfterComputed = round2(prevRunCash + cashDelta);
    const bankAfterComputed = round2(prevRunBank + bankDelta);
    const totAfterComputed = round2(cashAfterComputed + bankAfterComputed);

    const dbBefore = round2(row.balanceBeforeQar);
    const dbAfter = round2(row.balanceAfterQar);
    const dbCashAfter = round2(row.cashBalanceAfterQar);
    const dbBankAfter = round2(row.bankBalanceAfterQar);

    const continuityOk =
      Math.abs(expBefore - dbBefore) < 0.02 &&
      Math.abs(totAfterComputed - dbAfter) < 0.02 &&
      Math.abs(cashAfterComputed - dbCashAfter) < 0.02 &&
      Math.abs(bankAfterComputed - dbBankAfter) < 0.02;

    if (!continuityOk) {
      runningJumpsCount++;
    }

    // Source match check
    let sourceStatus: AuditLedgerLineItem['sourceStatus'] = 'INFO';
    let sourceLabel = row.referenceType || row.txType;
    const ref = (row.referenceId || '').trim();

    if (row.txType === 'SALE_REVENUE' || row.txType === 'SHOPIFY_SALE' || row.txType === 'REFUND') {
      const o = ref ? orderByRef.get(ref) : undefined;
      if (!o) {
        sourceStatus = 'ORPHAN';
        sourceLabel = 'Missing Order/Invoice';
        if (row.txType === 'SALE_REVENUE' || row.txType === 'SHOPIFY_SALE') {
          orphanSaleCount++;
          issues.push({
            category: 'ORDER_LEDGER',
            severity: 'HIGH',
            referenceId: ref || row.id,
            title: `Orphan ${row.txType} (${ref || row.id})`,
            detail: `Ledger row (${netDelta.toFixed(2)} QAR) has no matching Order or Invoice in database.`,
            varianceQar: netDelta,
          });
        }
      } else {
        sourceStatus = 'MATCHED';
        sourceLabel = `${o.orderSource} · ${o.orderNumber} (${round2(o.totalQar).toFixed(2)} QAR)`;
        const agg = ordLedgerNet.get(o.orderNumber) || { o, cash: 0, bank: 0 };
        agg.cash = round2(agg.cash + cashDelta);
        agg.bank = round2(agg.bank + bankDelta);
        ordLedgerNet.set(o.orderNumber, agg);
      }
    } else if (row.txType === 'MANUAL_ADJUSTMENT') {
      const o = ref ? orderByRef.get(ref) : undefined;
      if (o) {
        sourceStatus = 'MATCHED';
        sourceLabel = `Adj for ${o.orderNumber}`;
        const agg = ordLedgerNet.get(o.orderNumber) || { o, cash: 0, bank: 0 };
        agg.cash = round2(agg.cash + cashDelta);
        agg.bank = round2(agg.bank + bankDelta);
        ordLedgerNet.set(o.orderNumber, agg);
      } else {
        sourceStatus = 'INFO';
        sourceLabel = row.referenceType || 'Adjustment';
      }
    } else if (row.txType === 'PO_PAYMENT') {
      const sp = ref ? spById.get(ref) : undefined;
      const po = sp ? poByRef.get(sp.poNumber) || (sp.poId ? poByRef.get(sp.poId) : undefined) : ref ? poByRef.get(ref) : undefined;
      if (po) {
        sourceStatus = 'MATCHED';
        sourceLabel = `${po.poNumber} · ${po.supplierName}`;
      } else {
        sourceStatus = 'WARNING';
        sourceLabel = 'Unlinked PO Payment';
      }
    } else if (row.txType === 'STORE_EXPENSE') {
      const exp = ref ? expByRef.get(ref) : undefined;
      if (exp) {
        sourceStatus = 'MATCHED';
        sourceLabel = `${exp.expenseNumber} · ${exp.title}`;
      } else {
        sourceStatus = 'WARNING';
        sourceLabel = 'Missing Expense';
      }
    } else if (row.txType === 'CAPITAL_TOPUP' || row.txType === 'BANK_CASH_TRANSFER') {
      sourceStatus = 'MATCHED';
      sourceLabel = row.txType === 'CAPITAL_TOPUP' ? 'Owner Capital Deposit' : 'Internal Vault Transfer';
    }

    const cashBefore = prevRunCash;
    const bankBefore = prevRunBank;
    prevRunCash = cashAfterComputed;
    prevRunBank = bankAfterComputed;

    return {
      seq,
      id: row.id,
      timestamp: formatQatarDateTime(row.timestamp),
      rawTimestamp: tsIso,
      txType: row.txType,
      paymentChannel: row.paymentChannel || 'BANK',
      referenceType: row.referenceType,
      referenceId: row.referenceId,
      operator: row.operatorName || 'System',
      notes: row.notes || '—',
      cashDelta,
      bankDelta,
      netDelta,
      balanceBeforeQar: dbBefore,
      cashBalanceBeforeQar: cashBefore,
      bankBalanceBeforeQar: bankBefore,
      cashBalanceAfterQar: dbCashAfter,
      bankBalanceAfterQar: dbBankAfter,
      balanceAfterQar: dbAfter,
      continuityOk,
      sourceStatus,
      sourceLabel,
    };
  });

  // Cross-check POs vs SupplierPayment vs Ledger
  const poPaidOrders = pos.filter((p) => round2(p.paidAmountQar) > 0.005);
  const poPaidTotalQar = round2(pos.reduce((s, p) => s + round2(p.paidAmountQar), 0));
  const supplierPaymentTotalQar = round2(supplierPayments.reduce((s, sp) => s + round2(sp.amountQar), 0));

  const spByPo = new Map<string, number>();
  for (const sp of supplierPayments) {
    const k = sp.poNumber || sp.poId || sp.id;
    spByPo.set(k, round2((spByPo.get(k) || 0) + round2(sp.amountQar)));
  }

  let poMismatchCount = 0;
  for (const po of pos) {
    const paid = round2(po.paidAmountQar);
    const spSum = spByPo.get(po.poNumber) ?? spByPo.get(po.id) ?? 0;
    if (Math.abs(paid - spSum) > 0.01) {
      poMismatchCount++;
      issues.push({
        category: 'PURCHASE_ORDER',
        severity: 'HIGH',
        referenceId: po.poNumber,
        title: `PO vs SupplierPayment Mismatch (${po.poNumber})`,
        detail: `PO paidAmount=${paid.toFixed(2)} vs SupplierPayment sum=${spSum.toFixed(2)} QAR`,
        varianceQar: round2(spSum - paid),
      });
    }
  }
  if (Math.abs(poPaidTotalQar - ledgerPoTotalQar) > 0.01) {
    poMismatchCount++;
    issues.push({
      category: 'PURCHASE_ORDER',
      severity: 'HIGH',
      referenceId: 'PO_LEDGER_SUM',
      title: 'PO Paid Total vs PO_PAYMENT Ledger Drift',
      detail: `Paid POs sum=${poPaidTotalQar.toFixed(2)} vs PO_PAYMENT ledger=${ledgerPoTotalQar.toFixed(2)} QAR`,
      varianceQar: round2(poPaidTotalQar - ledgerPoTotalQar),
    });
  }

  // Expense total check
  const expenseTableTotalQar = round2(expenses.reduce((s, e) => s + round2(e.amountQar), 0));
  const expenseDiffQar = round2(expenseTableTotalQar - ledgerExpenseTotalQar);
  if (Math.abs(expenseDiffQar) > 0.01) {
    issues.push({
      category: 'EXPENSE',
      severity: 'HIGH',
      referenceId: 'EXPENSE_SUM',
      title: 'Expense Table vs STORE_EXPENSE Ledger Drift',
      detail: `Expenses total=${expenseTableTotalQar.toFixed(2)} vs Ledger=${ledgerExpenseTotalQar.toFixed(2)} QAR`,
      varianceQar: expenseDiffQar,
    });
  }

  // Order vs Ledger Bank/Refund check (allowing Store Credit where returnDestination = STORE_CREDIT or Cash historical offset)
  let orderMismatchCount = 0;
  for (const [num, agg] of ordLedgerNet) {
    const o = agg.o;
    const tot = round2(o.totalQar);
    const net = round2(agg.cash + agg.bank);
    const isAgg = ['SNOONU', 'TALABAT', 'RAFEEQ'].includes(o.orderSource);

    if (isAgg) {
      // Flag Bank double-counts (where net > tot or bank > tot)
      if (agg.bank > tot + 0.05 || (net > tot + 0.05 && Math.abs(agg.bank) > 0.01)) {
        orderMismatchCount++;
        issues.push({
          category: 'ORDER_LEDGER',
          severity: 'HIGH',
          referenceId: num,
          title: `Aggregator Double-Count (${num})`,
          detail: `Order total=${tot.toFixed(2)}, Ledger Bank=${agg.bank.toFixed(2)}, Cash=${agg.cash.toFixed(2)} QAR`,
          varianceQar: round2(net - tot),
        });
      }
    } else if (o.orderStatus === 'REFUNDED' || o.paymentStatus === 'REFUNDED' || o.orderStatus === 'CANCELLED') {
      // Check if store credit explains positive ledger balance
      if (Math.abs(net) > 0.05 && o.returnCount === 0) {
        orderMismatchCount++;
        issues.push({
          category: 'ORDER_LEDGER',
          severity: 'HIGH',
          referenceId: num,
          title: `Refunded/Cancelled Order Still Credited (${num})`,
          detail: `Status=${o.paymentStatus}/${o.orderStatus}, Ledger still holds Bank=${agg.bank.toFixed(2)}, Cash=${agg.cash.toFixed(2)} QAR`,
          varianceQar: net,
        });
      }
    } else if (Math.abs(net - tot) > 0.05) {
      orderMismatchCount++;
      issues.push({
        category: 'ORDER_LEDGER',
        severity: 'WARN',
        referenceId: num,
        title: `Order Total vs Ledger Mismatch (${num})`,
        detail: `Order total=${tot.toFixed(2)} vs Ledger net=${net.toFixed(2)} QAR`,
        varianceQar: round2(net - tot),
      });
    }
  }

  const cashBalanceQar = round2(treasuryRow?.cashBalanceQar);
  const bankBalanceQar = round2(treasuryRow?.bankBalanceQar);
  const balanceQar = round2(treasuryRow?.balanceQar);
  const ledgerTotalSum = round2(ledgerCashSum + ledgerBankSum);
  const vaultGapQar = round2(balanceQar - ledgerTotalSum);

  if (Math.abs(vaultGapQar) > 0.01 || Math.abs(cashBalanceQar - ledgerCashSum) > 0.01 || Math.abs(bankBalanceQar - ledgerBankSum) > 0.01) {
    issues.unshift({
      category: 'VAULT_PARITY',
      severity: 'HIGH',
      referenceId: 'COMPANY_MAIN',
      title: 'CompanyTreasury vs FinancialAuditLedger Drift',
      detail: `Vault (${cashBalanceQar.toFixed(2)} Cash / ${bankBalanceQar.toFixed(2)} Bank) differs from Ledger (${ledgerCashSum.toFixed(2)} Cash / ${ledgerBankSum.toFixed(2)} Bank). Click "Recalculate All Balances".`,
      varianceQar: vaultGapQar,
    });
  }

  if (runningJumpsCount > 0 || tiedTimestampsCount > 0) {
    issues.unshift({
      category: 'CONTINUITY',
      severity: 'WARN',
      referenceId: 'LEDGER_SEQUENCE',
      title: `Running Balance Sequence Out of Date (${runningJumpsCount} jumps, ${tiedTimestampsCount} tied timestamps)`,
      detail: 'Usually caused by changing an invoice/expense date. Click "Recalculate All Balances" to rebuild.',
    });
  }

  const byTypeSummary = Array.from(typeMap.values()).sort((a, b) => a.txType.localeCompare(b.txType));
  const overallHealthy =
    Math.abs(vaultGapQar) < 0.01 &&
    runningJumpsCount === 0 &&
    poMismatchCount === 0 &&
    Math.abs(expenseDiffQar) < 0.01 &&
    orphanSaleCount === 0 &&
    orderMismatchCount === 0;

  return {
    checkedAt: new Date().toISOString(),
    treasury: {
      cashBalanceQar,
      bankBalanceQar,
      balanceQar,
      drawerCashQar,
      grandTotalLiquidQar: round2(balanceQar + drawerCashQar),
      lastUpdated: (treasuryRow?.lastUpdated || new Date()).toISOString(),
    },
    integrity: {
      rowCount: ledgerRows.length,
      ledgerCashSum,
      ledgerBankSum,
      ledgerTotalSum,
      vaultGapQar,
      runningJumpsCount,
      tiedTimestampsCount,
      poPaidCount: poPaidOrders.length,
      poPaidTotalQar,
      supplierPaymentCount: supplierPayments.length,
      supplierPaymentTotalQar,
      ledgerPoTotalQar,
      poMismatchCount,
      expenseCount: expenses.length,
      expenseTableTotalQar,
      ledgerExpenseTotalQar,
      expenseDiffQar,
      orphanSaleCount,
      orderMismatchCount,
      overallHealthy,
    },
    byTypeSummary,
    issues,
    entries,
  };
}
