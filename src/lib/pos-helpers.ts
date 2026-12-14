import crypto from 'crypto';
import {
  BusinessValidationError,
  cleanOptStr,
  normalizePowerKey,
  resolveActiveStoreId,
  TxClient,
} from '@/lib/purchases-helpers';

export { BusinessValidationError, cleanOptStr, resolveActiveStoreId };

/**
 * Normalizes a Qatar phone number cleanly (+974XXXXXXXX -> 974XXXXXXXX or last 8 local digits).
 */
export function normalizeQatarPhone(raw: string | null | undefined): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  let clean = digits.startsWith('00') ? digits.slice(2) : digits;
  if (clean.length === 8 && ['3', '5', '6', '7'].includes(clean[0])) {
    clean = '974' + clean;
  }
  return clean;
}

/**
 * Formats optical power decimal or string consistently with POS (`-1.50`, `+2.00`, `Plano (0.00)`).
 */
export function formatPowerValue(power: string | number | null | undefined, isPlano = false): string | null {
  if (isPlano) return 'Plano (0.00)';
  if (power === undefined || power === null) return null;
  const s = String(power).trim();
  if (!s) return null;
  const norm = normalizePowerKey(s);
  if (norm === '__PLANO__') return 'Plano (0.00)';
  const num = Number(s);
  if (!Number.isNaN(num) && Number.isFinite(num)) {
    return `${num > 0 ? '+' : ''}${num.toFixed(2)}`;
  }
  return s;
}

/**
 * Race-free sequential number generator backed by StoreSetting row locking (`FOR UPDATE`).
 */
export async function nextSequentialNumber(
  tx: TxClient,
  key: string,
  prefix: string,
  year: number,
  padDigits = 5
): Promise<string> {
  const rows = await tx.$queryRawUnsafe<{ value: string }[]>(
    `SELECT "value" FROM "StoreSetting" WHERE "key" = $1 FOR UPDATE`,
    key
  );

  const parsed = rows.length > 0 ? parseInt(rows[0].value, 10) : 0;
  const curSeq = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;

  let tableMax = 0;
  const seqTableMap: Record<string, { table: string; column: string }> = {
    order_seq: { table: '"Order"', column: '"orderNumber"' },
    invoice_seq: { table: '"Invoice"', column: '"invoiceNumber"' },
    expense_seq: { table: '"Expense"', column: '"expenseNumber"' },
    credit_note_seq: { table: '"OrderReturn"', column: '"creditNoteNo"' },
  };
  const seqTarget = seqTableMap[key];
  if (seqTarget) {
    const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = await tx.$queryRawUnsafe<{ seq: number | null }[]>(
      `SELECT COALESCE(MAX(substring(${seqTarget.column} from '([0-9]+)$')::bigint), 0)::int AS "seq" FROM ${seqTarget.table} WHERE ${seqTarget.column} ~ $1`,
      `^${escapedPrefix}-${year}-[0-9]+$`
    );
    tableMax = Number(m[0]?.seq ?? 0);
  }

  const next = Math.max(curSeq, tableMax) + 1;
  await tx.$executeRawUnsafe(
    `INSERT INTO "StoreSetting" ("key", "value", "updatedAt") VALUES ($1, $2, now()) ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now()`,
    key,
    String(next)
  );

  return `${prefix}-${year}-${String(next).padStart(padDigits, '0')}`;
}

/**
 * Checks whether active unexpired batches exist for a product and returns total available qty
 * matching the requested optical specs (or total active product qty if non-optical).
 */
export async function getAvailableOpticalStockInTx(
  tx: TxClient,
  opts: {
    productId: string;
    isContactLensOrder: boolean;
    isPlano: boolean;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
  }
): Promise<{ available: number; hasBatches: boolean }> {
  const batchCountRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
    `SELECT COUNT(*)::bigint AS cnt FROM "ProductBatch" WHERE "productId" = $1`,
    opts.productId
  );
  const hasBatches = Number(batchCountRows[0]?.cnt ?? 0) > 0;

  if (!hasBatches) {
    const pRows = await tx.$queryRawUnsafe<{ stockQuantity: number }[]>(
      `SELECT "stockQuantity" FROM "Product" WHERE "id" = $1 FOR UPDATE`,
      opts.productId
    );
    return { available: Number(pRows[0]?.stockQuantity ?? 0), hasBatches: false };
  }

  const pwrStr = opts.isContactLensOrder
    ? formatPowerValue(opts.power, opts.isPlano)
    : null;
  const cylStr = opts.isContactLensOrder && opts.cylinder ? formatPowerValue(opts.cylinder, false) : null;
  const axisVal = opts.isContactLensOrder ? opts.axis : null;

  const rows = await tx.$queryRawUnsafe<{ total: bigint | string | null }[]>(
    `
    SELECT COALESCE(SUM("quantity"), 0)::bigint AS "total"
    FROM "ProductBatch"
    WHERE "productId" = $1
      AND ("status" IS NULL OR "status" = 'ACTIVE')
      AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
      AND "quantity" > 0
      AND (
        $2::text IS NULL
        OR (
          $2::text IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
          AND (
            "power" IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
            OR "power" IS NULL
            OR TRIM("power") = ''
          )
        )
        OR "power" = $2
        OR (
          $2::text NOT IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
          AND "power" ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND $2 ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND "power"::numeric = $2::numeric
        )
      )
      AND (
        $3::text IS NULL
        OR "cylinder" = $3
        OR (
          "cylinder" ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND $3 ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND "cylinder"::numeric = $3::numeric
        )
      )
      AND ($4::int IS NULL OR "axis" = $4::int)
    `,
    opts.productId,
    pwrStr,
    cylStr,
    axisVal
  );

  return { available: Number(rows[0]?.total ?? 0), hasBatches: true };
}

/**
 * Synchronizes Product.stockQuantity and the target store's StoreStock from active unexpired batches.
 */
export async function syncProductAndStoreStockFromBatchesInTx(
  tx: TxClient,
  productId: string,
  storeId: string
): Promise<number> {
  const sumRows = await tx.$queryRawUnsafe<{ total: bigint }[]>(
    `
    SELECT COALESCE(SUM("quantity"), 0)::bigint AS "total"
    FROM "ProductBatch"
    WHERE "productId" = $1
      AND ("status" IS NULL OR "status" = 'ACTIVE')
      AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
    `,
    productId
  );
  const totalProductQty = Math.max(0, Number(sumRows[0]?.total ?? 0));

  await tx.$executeRawUnsafe(
    `UPDATE "Product" SET "stockQuantity" = $1, "updatedAt" = now() WHERE "id" = $2`,
    totalProductQty,
    productId
  );

  const storeSumRows = await tx.$queryRawUnsafe<{ total: bigint }[]>(
    `
    SELECT COALESCE(SUM("quantity"), 0)::bigint AS "total"
    FROM "ProductBatch"
    WHERE "productId" = $1
      AND ("storeId" = $2 OR "storeId" IS NULL)
      AND ("status" IS NULL OR "status" = 'ACTIVE')
      AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
    `,
    productId,
    storeId
  );
  const storeQty = Math.max(0, Number(storeSumRows[0]?.total ?? 0));

  await tx.$executeRawUnsafe(
    `
    INSERT INTO "StoreStock" ("storeId", "productId", "stockQuantity", "minStockAlert", "updatedAt")
    VALUES ($1, $2, $3, 3, now())
    ON CONFLICT ("storeId", "productId")
    DO UPDATE SET "stockQuantity" = EXCLUDED."stockQuantity", "updatedAt" = now()
    `,
    storeId,
    productId,
    storeQty
  );

  return totalProductQty;
}

/**
 * Allocates & deducts FEFO batches atomically (`FOR UPDATE`), splitting across multiple batches
 * when needed, computing weighted unit COGS & FOC status, and syncing Product + active StoreStock.
 */
export async function allocateAndDeductFefoBatchesInTx(
  tx: TxClient,
  opts: {
    productId: string;
    storeId: string;
    quantity: number;
    isContactLensOrder: boolean;
    isPlano: boolean;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
    explicitBatchId?: string | null;
    fallbackCostPriceQar?: number;
  }
): Promise<{ batchId: string | null; costPriceQar: number; isFoc: boolean; totalAllocated: number }> {
  if (opts.quantity <= 0) {
    return { batchId: null, costPriceQar: 0, isFoc: false, totalAllocated: 0 };
  }

  const batchCountRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
    `SELECT COUNT(*)::bigint AS cnt FROM "ProductBatch" WHERE "productId" = $1`,
    opts.productId
  );
  const hasBatches = Number(batchCountRows[0]?.cnt ?? 0) > 0;

  if (!hasBatches) {
    // Non-batched product (frames, sunglasses, solutions, accessories)
    const prodRows = await tx.$queryRawUnsafe<{ stockQuantity: number; costPriceQar: string }[]>(
      `SELECT "stockQuantity", COALESCE("costPriceQar", 0)::text AS "costPriceQar" FROM "Product" WHERE "id" = $1 FOR UPDATE`,
      opts.productId
    );
    const curStock = Number(prodRows[0]?.stockQuantity ?? 0);
    const deduct = Math.min(curStock, opts.quantity);

    if (deduct > 0) {
      await tx.$executeRawUnsafe(
        `UPDATE "Product" SET "stockQuantity" = GREATEST(0, "stockQuantity" - $1), "updatedAt" = now() WHERE "id" = $2`,
        deduct,
        opts.productId
      );
      await tx.$executeRawUnsafe(
        `
        INSERT INTO "StoreStock" ("storeId", "productId", "stockQuantity", "minStockAlert", "updatedAt")
        VALUES ($1, $2, 0, 3, now())
        ON CONFLICT ("storeId", "productId")
        DO UPDATE SET "stockQuantity" = GREATEST(0, "StoreStock"."stockQuantity" - $3), "updatedAt" = now()
        `,
        opts.storeId,
        opts.productId,
        deduct
      );
    }

    const prodCost = Number(prodRows[0]?.costPriceQar ?? opts.fallbackCostPriceQar ?? 0);
    return {
      batchId: null,
      costPriceQar: Math.max(0, prodCost),
      isFoc: false,
      totalAllocated: deduct,
    };
  }

  const pwrStr = opts.isContactLensOrder
    ? formatPowerValue(opts.power, opts.isPlano)
    : null;
  const cylStr = opts.isContactLensOrder && opts.cylinder ? formatPowerValue(opts.cylinder, false) : null;
  const axisVal = opts.isContactLensOrder ? opts.axis : null;

  const candidates = await tx.$queryRawUnsafe<
    { id: string; quantity: number; costPriceQar: string; isFoc: boolean }[]
  >(
    `
    SELECT "id", "quantity", COALESCE("costPriceQar", 0.00)::text AS "costPriceQar", COALESCE("isFoc", false) AS "isFoc"
    FROM "ProductBatch"
    WHERE "productId" = $1
      AND ("status" IS NULL OR "status" = 'ACTIVE')
      AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
      AND "quantity" > 0
      AND (
        $2::text IS NULL
        OR (
          $2::text IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
          AND (
            "power" IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
            OR "power" IS NULL
            OR TRIM("power") = ''
          )
        )
        OR "power" = $2
        OR (
          $2::text NOT IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
          AND "power" ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND $2 ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND "power"::numeric = $2::numeric
        )
      )
      AND (
        $3::text IS NULL
        OR "cylinder" = $3
        OR (
          "cylinder" ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND $3 ~ '^[+-]?[0-9]+(\\.[0-9]+)?$'
          AND "cylinder"::numeric = $3::numeric
        )
      )
      AND ($4::int IS NULL OR "axis" = $4::int)
    ORDER BY (CASE WHEN $5::text IS NOT NULL AND "id" = $5::text THEN 0 ELSE 1 END) ASC,
             "expiryDate" ASC NULLS LAST,
             "createdAt" ASC
    FOR UPDATE
    `,
    opts.productId,
    pwrStr,
    cylStr,
    axisVal,
    opts.explicitBatchId ?? null
  );

  let remaining = opts.quantity;
  let primaryBatchId: string | null = null;
  let weightedTotalCost = 0;
  let totalTaken = 0;
  let allFoc = candidates.length > 0;

  for (const b of candidates) {
    if (remaining <= 0) break;
    const avail = Number(b.quantity || 0);
    if (avail <= 0) continue;

    const take = Math.min(avail, remaining);
    if (!primaryBatchId) primaryBatchId = b.id;

    const unitCost = b.isFoc ? 0 : Number(b.costPriceQar || 0);
    if (!b.isFoc) allFoc = false;
    weightedTotalCost += take * unitCost;
    totalTaken += take;
    remaining -= take;

    await tx.$executeRawUnsafe(
      `UPDATE "ProductBatch"
       SET "quantity" = GREATEST(0, "quantity" - $1),
           "status" = CASE WHEN ("quantity" - $1) <= 0 THEN 'DEPLETED' ELSE 'ACTIVE' END,
           "updatedAt" = now()
       WHERE "id" = $2`,
      take,
      b.id
    );
  }

  if (totalTaken > 0) {
    await syncProductAndStoreStockFromBatchesInTx(tx, opts.productId, opts.storeId);
  }

  let effectiveUnitCost = 0;
  if (allFoc && totalTaken > 0) {
    effectiveUnitCost = 0;
  } else if (totalTaken > 0 && weightedTotalCost > 0) {
    effectiveUnitCost = Math.round((weightedTotalCost / totalTaken) * 100) / 100;
  } else if (!allFoc) {
    const pCostRows = await tx.$queryRawUnsafe<{ costPriceQar: string }[]>(
      `SELECT COALESCE("costPriceQar", 0.00)::text AS "costPriceQar" FROM "Product" WHERE "id" = $1`,
      opts.productId
    );
    effectiveUnitCost = Number(pCostRows[0]?.costPriceQar ?? opts.fallbackCostPriceQar ?? 0);
  }

  return {
    batchId: primaryBatchId,
    costPriceQar: Math.max(0, effectiveUnitCost),
    isFoc: allFoc && totalTaken > 0,
    totalAllocated: totalTaken,
  };
}

/**
 * Restores sold / cancelled / exchanged stock back to original or restock batch,
 * or back to Product + StoreStock when no batches exist.
 */
export async function restoreStockInTx(
  tx: TxClient,
  opts: {
    productId: string;
    storeId: string;
    batchId?: string | null;
    quantity: number;
    power?: string | null;
    cylinder?: string | null;
    axis?: number | null;
    costPriceQar?: number;
    isFoc?: boolean;
    restockBatchPrefix?: string;
  }
): Promise<string | null> {
  if (opts.quantity <= 0) return null;

  const batchCountRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
    `SELECT COUNT(*)::bigint AS cnt FROM "ProductBatch" WHERE "productId" = $1`,
    opts.productId
  );
  const hasBatches = Number(batchCountRows[0]?.cnt ?? 0) > 0;

  if (!hasBatches) {
    await tx.$executeRawUnsafe(
      `UPDATE "Product" SET "stockQuantity" = "stockQuantity" + $1, "updatedAt" = now() WHERE "id" = $2`,
      opts.quantity,
      opts.productId
    );
    await tx.$executeRawUnsafe(
      `
      INSERT INTO "StoreStock" ("storeId", "productId", "stockQuantity", "minStockAlert", "updatedAt")
      VALUES ($1, $2, $3, 3, now())
      ON CONFLICT ("storeId", "productId")
      DO UPDATE SET "stockQuantity" = "StoreStock"."stockQuantity" + EXCLUDED."stockQuantity", "updatedAt" = now()
      `,
      opts.storeId,
      opts.productId,
      opts.quantity
    );
    return null;
  }

  let restoredBatchId: string | null = null;
  if (opts.batchId) {
    const existing = await tx.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "ProductBatch" WHERE "id" = $1 FOR UPDATE`,
      opts.batchId
    );
    if (existing.length > 0) {
      await tx.$executeRawUnsafe(
        `UPDATE "ProductBatch" SET "quantity" = "quantity" + $1, "status" = 'ACTIVE', "updatedAt" = now() WHERE "id" = $2`,
        opts.quantity,
        existing[0].id
      );
      restoredBatchId = existing[0].id;
    }
  }

  if (!restoredBatchId) {
    const pwrStr = opts.power ? formatPowerValue(opts.power, false) : null;
    const cylStr = opts.cylinder ? formatPowerValue(opts.cylinder, false) : null;
    const matchRows = await tx.$queryRawUnsafe<{ id: string }[]>(
      `
      SELECT "id" FROM "ProductBatch"
      WHERE "productId" = $1
        AND ("status" IS NULL OR "status" = 'ACTIVE')
        AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
        AND (
          $2::text IS NULL
          OR (
            $2::text IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
            AND ("power" IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard') OR "power" IS NULL OR TRIM("power") = '')
          )
          OR "power" = $2
          OR ("power" ~ '^[+-]?[0-9]+(\\.[0-9]+)?$' AND $2 ~ '^[+-]?[0-9]+(\\.[0-9]+)?$' AND "power"::numeric = $2::numeric)
        )
        AND ($3::text IS NULL OR COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($3), ''))
        AND ($4::int IS NULL OR "axis" = $4::int)
      ORDER BY "expiryDate" ASC NULLS LAST
      LIMIT 1
      FOR UPDATE
      `,
      opts.productId,
      pwrStr,
      cylStr,
      opts.axis ?? null
    );

    if (matchRows.length > 0) {
      await tx.$executeRawUnsafe(
        `UPDATE "ProductBatch" SET "quantity" = "quantity" + $1, "status" = 'ACTIVE', "updatedAt" = now() WHERE "id" = $2`,
        opts.quantity,
        matchRows[0].id
      );
      restoredBatchId = matchRows[0].id;
    } else {
      const nowTag = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
      const batchNo = `${opts.restockBatchPrefix || 'RESTOCK'}-${nowTag}`;
      const newId = crypto.randomUUID();
      await tx.$executeRawUnsafe(
        `
        INSERT INTO "ProductBatch"
          ("id", "productId", "storeId", "batchNumber", "quantity", "power", "cylinder", "axis", "status", "costPriceQar", "isFoc", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::int, 'ACTIVE', $9, $10, now(), now())
        `,
        newId,
        opts.productId,
        opts.storeId,
        batchNo,
        opts.quantity,
        pwrStr,
        cylStr,
        opts.axis ?? null,
        opts.isFoc ? 0 : Math.max(0, opts.costPriceQar ?? 0),
        Boolean(opts.isFoc)
      );
      restoredBatchId = newId;
    }
  }

  await syncProductAndStoreStockFromBatchesInTx(tx, opts.productId, opts.storeId);
  return restoredBatchId;
}

export type TreasuryTxType = string;

/**
 * Atomically locks `CompanyTreasury` (`FOR UPDATE`), applies cash/bank deltas, checks non-negative balance
 * when `enforceSufficiency` is enabled, and writes a `FinancialAuditLedger` row.
 */
export async function applyTreasuryMutationInTx(
  tx: TxClient,
  opts: {
    txType: string;
    cashDelta: number;
    bankDelta: number;
    profitImpactQar?: number;
    paymentChannel: string;
    referenceType?: string | null;
    referenceId?: string | null;
    operatorName: string;
    notes: string;
    receiptUrl?: string | null;
    enforceSufficiency?: boolean;
    timestamp?: Date;
  }
): Promise<{ cashBalance: number; bankBalance: number; totalBalance: number }> {
  let rows = await tx.$queryRawUnsafe<
    { balanceQar: string; cashBalanceQar: string; bankBalanceQar: string }[]
  >(
    `SELECT COALESCE("balanceQar", 0)::text AS "balanceQar", COALESCE("cashBalanceQar", 0)::text AS "cashBalanceQar", COALESCE("bankBalanceQar", 0)::text AS "bankBalanceQar" FROM "CompanyTreasury" WHERE "id" = 'COMPANY_MAIN' FOR UPDATE`
  );

  if (rows.length === 0) {
    await tx.$executeRawUnsafe(
      `INSERT INTO "CompanyTreasury" ("id", "balanceQar", "cashBalanceQar", "bankBalanceQar", "lastUpdated") VALUES ('COMPANY_MAIN', 0, 0, 0, now())`
    );
    rows = [{ balanceQar: '0', cashBalanceQar: '0', bankBalanceQar: '0' }];
  }

  const curCash = Number(rows[0].cashBalanceQar || 0);
  const curBank = Number(rows[0].bankBalanceQar || 0);
  const curTotal = curCash + curBank;

  const cashDelta = Math.round((opts.cashDelta || 0) * 100) / 100;
  const bankDelta = Math.round((opts.bankDelta || 0) * 100) / 100;

  const newCash = Math.round((curCash + cashDelta) * 100) / 100;
  const newBank = Math.round((curBank + bankDelta) * 100) / 100;
  const newTotal = Math.round((newCash + newBank) * 100) / 100;
  const netDelta = Math.round((cashDelta + bankDelta) * 100) / 100;

  if (cashDelta < 0 && newCash < 0) {
    throw new BusinessValidationError(
      `Insufficient Company Safe Cash (${curCash.toFixed(2)} QAR) for deduction of ${Math.abs(cashDelta).toFixed(2)} QAR. Safe cash balance cannot go negative.`
    );
  }
  if (bankDelta < 0 && newBank < 0) {
    throw new BusinessValidationError(
      `Insufficient Corporate Bank balance (${curBank.toFixed(2)} QAR) for deduction of ${Math.abs(bankDelta).toFixed(2)} QAR. Bank balance cannot go negative.`
    );
  }

  await tx.$executeRawUnsafe(
    `UPDATE "CompanyTreasury" SET "balanceQar" = $1, "cashBalanceQar" = $2, "bankBalanceQar" = $3, "lastUpdated" = now() WHERE "id" = 'COMPANY_MAIN'`,
    newTotal,
    newCash,
    newBank
  );

  const ts = opts.timestamp || new Date();
  await tx.$executeRawUnsafe(
    `
    INSERT INTO "FinancialAuditLedger"
      ("id", "timestamp", "txType", "amountQar", "balanceBeforeQar", "balanceAfterQar", "profitImpactQar",
       "paymentChannel", "cashAmountQar", "bankAmountQar", "cashBalanceAfterQar", "bankBalanceAfterQar",
       "referenceType", "referenceId", "operatorName", "notes", "receiptUrl")
    VALUES ($1, $2::timestamptz, $3::"FinancialTxType", $4, $5, $6, $7,
            $8, $9, $10, $11, $12,
            $13, $14, $15, $16, $17)
    `,
    crypto.randomUUID(),
    ts,
    opts.txType,
    netDelta,
    curTotal,
    newTotal,
    Math.round((opts.profitImpactQar || 0) * 100) / 100,
    opts.paymentChannel,
    cashDelta,
    bankDelta,
    newCash,
    newBank,
    opts.referenceType ?? null,
    opts.referenceId ?? null,
    opts.operatorName || 'System',
    opts.notes,
    opts.receiptUrl ?? null
  );

  return { cashBalance: newCash, bankBalance: newBank, totalBalance: newTotal };
}

/**
 * Updates the active open CashRegisterShift when cash is paid out for a cash refund
 * or collected during an upgrade exchange from/to the register drawer.
 */
export async function adjustShiftCashRefundsInTx(
  tx: TxClient,
  opts: {
    storeId: string;
    cashierName?: string | null;
    cashRefundDelta?: number;
    cashSalesDelta?: number;
    cardSalesDelta?: number;
    fawranSalesDelta?: number;
  }
): Promise<string | null> {
  const refundDelta = Math.round((opts.cashRefundDelta || 0) * 100) / 100;
  const salesDelta = Math.round((opts.cashSalesDelta || 0) * 100) / 100;
  const cardDelta = Math.round((opts.cardSalesDelta || 0) * 100) / 100;
  const fawranDelta = Math.round((opts.fawranSalesDelta || 0) * 100) / 100;
  if (refundDelta === 0 && salesDelta === 0 && cardDelta === 0 && fawranDelta === 0) return null;

  const shiftRows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `
    SELECT "id"
    FROM "CashRegisterShift"
    WHERE "status" = 'OPEN'
      AND ($1::text IS NULL OR "storeId" = $1 OR "storeId" IS NULL)
    ORDER BY
      CASE WHEN $2::text IS NOT NULL AND LOWER("cashierName") = LOWER($2) THEN 0 ELSE 1 END ASC,
      "openedAt" DESC
    LIMIT 1
    FOR UPDATE
    `,
    opts.storeId || null,
    opts.cashierName || null
  );

  if (shiftRows.length === 0) return null;

  await tx.$executeRawUnsafe(
    `
    UPDATE "CashRegisterShift"
    SET "cashRefunds" = GREATEST(0, COALESCE("cashRefunds", 0) + $1),
        "cashSales" = GREATEST(0, COALESCE("cashSales", 0) + $2),
        "cardSales" = GREATEST(0, COALESCE("cardSales", 0) + $3),
        "fawranSales" = GREATEST(0, COALESCE("fawranSales", 0) + $4)
    WHERE "id" = $5
    `,
    refundDelta,
    salesDelta,
    cardDelta,
    fawranDelta,
    shiftRows[0].id
  );

  return shiftRows[0].id;
}

export function isAggregatorSourceOrMethod(orderSource?: string | null, paymentMethod?: string | null): boolean {
  const src = (orderSource || '').trim().toUpperCase();
  const pm = (paymentMethod || '').trim().toUpperCase();
  return (
    ['TALABAT', 'SNOONU', 'RAFEEQ'].includes(src) ||
    ['TALABAT', 'SNOONU', 'RAFEEQ', 'AGGREGATOR'].includes(pm)
  );
}

export function isDeferredCodMethod(paymentMethod?: string | null): boolean {
  const pm = (paymentMethod || '').trim().toUpperCase();
  return pm === 'CASH_ON_DELIVERY' || pm === 'COD' || pm === 'PAY_ON_DELIVERY';
}

export function isPendingBankMethod(
  paymentMethod?: string | null,
  paymentReference?: string | null
): boolean {
  const pm = (paymentMethod || '').trim().toUpperCase();
  const ref = (paymentReference || '').trim().toUpperCase();
  if (pm === 'SPLIT' || ref.includes('SPLIT:')) return false;
  return [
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
  ].includes(pm);
}

export interface SplitTenders {
  cash: number;
  card: number;
  fawran: number;
  credit: number;
}

export function extractSplitTenders(
  paymentReference?: string | null,
  totalQar = 0
): SplitTenders {
  const ref = paymentReference || '';
  const mCash = ref.match(/Cash\s+([\d.]+)/i);
  const mCard = ref.match(/Card\s+([\d.]+)/i);
  const mFawran = ref.match(/Fawran\s+([\d.]+)/i);
  const mCredit = ref.match(/(?:Store\s*)?Credit\s+([\d.]+)/i);
  if (mCash || mCard || mFawran || mCredit) {
    const r = (v: number) => Math.max(0, Math.round(v * 100) / 100);
    return {
      cash: mCash ? r(parseFloat(mCash[1]) || 0) : 0,
      card: mCard ? r(parseFloat(mCard[1]) || 0) : 0,
      fawran: mFawran ? r(parseFloat(mFawran[1]) || 0) : 0,
      credit: mCredit ? r(parseFloat(mCredit[1]) || 0) : 0,
    };
  }
  const half = Math.max(0, Math.round((totalQar / 2) * 100) / 100);
  return {
    cash: half,
    card: Math.max(0, Math.round((totalQar - half) * 100) / 100),
    fawran: 0,
    credit: 0,
  };
}

export function buildSplitPaymentReference(
  cash: number,
  card: number,
  fawran: number,
  credit: number,
  extraRef?: string | null
): string {
  const parts: string[] = [];
  if (cash > 0.005) parts.push(`Cash ${cash.toFixed(2)} QAR`);
  if (card > 0.005) parts.push(`Card ${card.toFixed(2)} QAR`);
  if (fawran > 0.005) parts.push(`Fawran ${fawran.toFixed(2)} QAR`);
  if (credit > 0.005) parts.push(`Credit ${credit.toFixed(2)} QAR`);
  if (parts.length === 0) {
    parts.push(`Cash ${cash.toFixed(2)} QAR`);
  }
  const base = `SPLIT: ${parts.join(' + ')}`;
  const cleanExtra = (extraRef || '').trim();
  return cleanExtra ? `${base} (${cleanExtra})` : base;
}

export function extractSplitAmounts(
  paymentReference?: string | null,
  totalQar = 0
): { cash: number; card: number } {
  const t = extractSplitTenders(paymentReference, totalQar);
  return {
    cash: t.cash,
    card: Math.max(0, Math.round((t.card + t.fawran) * 100) / 100),
  };
}

export function mapDbPaymentMethod(
  paymentMethod?: string | null,
  isAggregator = false,
  orderSource?: string | null
): string {
  const pm = (paymentMethod || '').trim().toUpperCase();
  const src = (orderSource || '').trim().toUpperCase();
  if (isAggregator) {
    return ['TALABAT', 'SNOONU', 'RAFEEQ'].includes(src)
      ? src
      : ['TALABAT', 'SNOONU', 'RAFEEQ'].includes(pm)
      ? pm
      : 'AGGREGATOR';
  }
  if (pm === 'STORE_CREDIT') return 'STORE_CREDIT';
  if (pm === 'FAWRAN') return 'FAWRAN';
  if (pm === 'BANK' || pm === 'BANK_TRANSFER' || pm === 'TRANSFER') return 'BANK';
  if (pm === 'CARD' || pm === 'CREDIT_CARD') return 'CREDIT_CARD';
  if (pm === 'QPAY' || pm === 'DEBIT_CARD_QPAY') return 'DEBIT_CARD_QPAY';
  if (pm === 'APPLE_PAY') return 'APPLE_PAY';
  if (pm === 'CASH_ON_DELIVERY' || pm === 'COD' || pm === 'PAY_ON_DELIVERY') return 'CASH_ON_DELIVERY';
  if (pm === 'SPLIT') return 'SPLIT';
  if (pm === 'CASH') return 'CASH';
  return 'IN_STORE_PAYMENT';
}

export function mapDbOrderSource(orderSource?: string | null, paymentMethod?: string | null): string {
  const src = (orderSource || '').trim().toUpperCase();
  const pm = (paymentMethod || '').trim().toUpperCase();
  if (['TALABAT', 'SNOONU', 'RAFEEQ'].includes(src)) return src;
  if (['TALABAT', 'SNOONU', 'RAFEEQ'].includes(pm)) return pm;
  if (['WHATSAPP', 'WEBSITE', 'SHOPIFY_ONLINE', 'SHOPIFY_SYNC', 'INSTAGRAM', 'PHONE_ORDER', 'IN_STORE_POS'].includes(src)) {
    return src === 'SHOPIFY_SYNC' ? 'SHOPIFY_ONLINE' : src;
  }
  return 'IN_STORE_POS';
}
