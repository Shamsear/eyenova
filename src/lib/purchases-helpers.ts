import type { Prisma } from '@prisma/client';
import crypto from 'crypto';

export type TxClient = Prisma.TransactionClient;

export class BusinessValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'BusinessValidationError';
    this.statusCode = statusCode;
  }
}

const PLANO_EQUIV = new Set([
  '',
  'PLANO',
  'PLANO (0.00)',
  '0',
  '0.00',
  '+0.00',
  '-0.00',
  'NO POWER',
  'WITHOUT POWER',
  'STANDARD',
]);

export function cleanOptStr(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export function normalizePowerKey(power: string | null | undefined): string {
  const s = (power ?? '').trim().toUpperCase();
  if (PLANO_EQUIV.has(s)) return '__PLANO__';
  const num = Number(s);
  if (!Number.isNaN(num) && Number.isFinite(num)) {
    if (Math.abs(num) < 0.0001) return '__PLANO__';
    return (num > 0 ? '+' : '') + num.toFixed(2);
  }
  return s;
}

export function normalizeCylKey(cyl: string | null | undefined): string {
  return (cyl ?? '').trim().toUpperCase();
}

export function parseAxis(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = parseInt(String(val).trim(), 10);
  if (Number.isNaN(n)) return null;
  return n;
}

/**
 * Parses expiry / date input supporting:
 * - DD-MM-YYYY / DD/MM/YYYY
 * - YYYY-MM-DD (or ISO string)
 * - MM/YYYY / MM-YYYY (resolves to last day of month, matching POS SmartDateParser)
 * - YYYY/MM / YYYY-MM (resolves to last day of month)
 */
export function parseSmartDate(raw: unknown): { date: Date | null; error?: string } {
  if (raw === undefined || raw === null) return { date: null };
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { date: null, error: 'Invalid date value.' };
    return { date: new Date(Date.UTC(raw.getUTCFullYear(), raw.getUTCMonth(), raw.getUTCDate())) };
  }
  const s = String(raw).trim();
  if (!s) return { date: null };

  // YYYY-MM-DD or ISO timestamp
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return { date: dt };
    }
    return { date: null, error: `Invalid date '${s}'.` };
  }

  // DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return { date: dt };
    }
    return { date: null, error: `Invalid date '${s}' (expected DD-MM-YYYY).` };
  }

  // MM/YYYY or MM-YYYY -> end of month
  const myMatch = s.match(/^(\d{1,2})[/\-.](\d{4})$/);
  if (myMatch) {
    const m = Number(myMatch[1]);
    const y = Number(myMatch[2]);
    if (m < 1 || m > 12) return { date: null, error: `Invalid month/year '${s}'.` };
    const dt = new Date(Date.UTC(y, m, 0));
    return { date: dt };
  }

  // YYYY/MM or YYYY-MM -> end of month
  const ymMatch = s.match(/^(\d{4})[/\-.](\d{1,2})$/);
  if (ymMatch) {
    const y = Number(ymMatch[1]);
    const m = Number(ymMatch[2]);
    if (m < 1 || m > 12) return { date: null, error: `Invalid year/month '${s}'.` };
    const dt = new Date(Date.UTC(y, m, 0));
    return { date: dt };
  }

  // MM/YY -> end of month 20YY
  const shortMatch = s.match(/^(\d{1,2})[/\-.](\d{2})$/);
  if (shortMatch) {
    const m = Number(shortMatch[1]);
    const y = 2000 + Number(shortMatch[2]);
    if (m < 1 || m > 12) return { date: null, error: `Invalid month/year '${s}'.` };
    const dt = new Date(Date.UTC(y, m, 0));
    return { date: dt };
  }

  return { date: null, error: `Unrecognized date format '${s}'. Use DD-MM-YYYY or MM/YYYY.` };
}

export function normalizeCreditTerm(raw: unknown): 'COD' | 'NET_15' | 'NET_30' | 'NET_60' {
  const s = String(raw || 'COD')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
  if (s === 'NET_15' || s === 'NET15') return 'NET_15';
  if (s === 'NET_30' || s === 'NET30') return 'NET_30';
  if (s === 'NET_60' || s === 'NET60') return 'NET_60';
  return 'COD';
}

export function computeDueDateFromTerms(
  baseDate: Date,
  creditTerms: string | null | undefined
): Date {
  const days =
    creditTerms === 'NET_60'
      ? 60
      : creditTerms === 'NET_30'
      ? 30
      : creditTerms === 'NET_15'
      ? 15
      : 0;
  const d = new Date(baseDate.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function extractPoNumberFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const m = notes.match(/(PO-\d{8}-\d+|PO-[A-Za-z0-9-]+)/);
  return m ? m[1] : null;
}

export interface NormalizedPoDraftLine {
  id?: string;
  productId: string;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  isFoc: boolean;
  orderedQuantity: number;
  unitCostOriginal: number;
  unitCostQar: number;
  totalCostQar: number;
  batchNumber: string | null;
  expiryDate: Date | null;
  manufactureDate: Date | null;
}

export function buildMergedPoLines(
  rawItems: Record<string, unknown>[],
  exchangeRate: number
): { lines: NormalizedPoDraftLine[]; error?: string } {
  const merged = new Map<string, NormalizedPoDraftLine>();

  for (const raw of rawItems) {
    const productId = cleanOptStr(raw.productId);
    if (!productId) return { lines: [], error: 'Every line item must have a valid product.' };

    const orderedQty = Number(raw.orderedQuantity ?? raw.quantity ?? 0);
    const focQty = Number(raw.focQuantity ?? 0);
    if (!Number.isFinite(orderedQty) || orderedQty < 0) {
      return { lines: [], error: 'Ordered quantity cannot be negative.' };
    }
    if (!Number.isFinite(focQty) || focQty < 0) {
      return { lines: [], error: 'FOC quantity cannot be negative.' };
    }
    if (orderedQty === 0 && focQty === 0) {
      return { lines: [], error: 'Each line must have a quantity or FOC quantity greater than 0.' };
    }

    const expParsed = parseSmartDate(raw.expiryDate);
    if (expParsed.error) return { lines: [], error: expParsed.error };
    const mfgParsed = parseSmartDate(raw.manufactureDate);
    if (mfgParsed.error) return { lines: [], error: mfgParsed.error };

    const power = cleanOptStr(raw.power);
    const cylinder = cleanOptStr(raw.cylinder);
    const axis = parseAxis(raw.axis);
    const batchNumber = cleanOptStr(raw.batchNumber);
    const explicitFoc = Boolean(raw.isFoc);

    const rawOrigCost = Number(raw.unitCostOriginal ?? raw.unitCostQar ?? 0);
    const unitCostOriginal = explicitFoc ? 0 : Math.max(0, Number.isFinite(rawOrigCost) ? rawOrigCost : 0);
    const rawQarCost =
      raw.unitCostQar !== undefined && raw.unitCostQar !== null
        ? Number(raw.unitCostQar)
        : unitCostOriginal * exchangeRate;
    const unitCostQar = explicitFoc ? 0 : Math.max(0, Number.isFinite(rawQarCost) ? rawQarCost : 0);

    const pushRow = (qty: number, isFoc: boolean, lineId?: string) => {
      if (qty <= 0) return;
      const effOrig = isFoc ? 0 : unitCostOriginal;
      const effQar = isFoc ? 0 : unitCostQar;
      // Only merge lines that have no explicit DB id (or keep explicit id distinct during edits)
      const mergeKey = lineId
        ? `ID::${lineId}`
        : `${productId}|${normalizePowerKey(power)}|${normalizeCylKey(cylinder)}|${axis ?? ''}|${isFoc ? '1' : '0'}`;

      const existing = merged.get(mergeKey);
      if (existing) {
        existing.orderedQuantity += qty;
        if (!isFoc && effQar > 0) {
          existing.unitCostOriginal = effOrig;
          existing.unitCostQar = effQar;
        }
        existing.totalCostQar = existing.isFoc ? 0 : Number((existing.orderedQuantity * existing.unitCostQar).toFixed(2));
        if (!existing.batchNumber && batchNumber) existing.batchNumber = batchNumber;
        if (!existing.expiryDate && expParsed.date) existing.expiryDate = expParsed.date;
        if (!existing.manufactureDate && mfgParsed.date) existing.manufactureDate = mfgParsed.date;
      } else {
        merged.set(mergeKey, {
          id: lineId,
          productId,
          power,
          cylinder,
          axis,
          isFoc,
          orderedQuantity: qty,
          unitCostOriginal: effOrig,
          unitCostQar: effQar,
          totalCostQar: isFoc ? 0 : Number((qty * effQar).toFixed(2)),
          batchNumber,
          expiryDate: expParsed.date,
          manufactureDate: mfgParsed.date,
        });
      }
    };

    if (explicitFoc) {
      pushRow(orderedQty || focQty, true, cleanOptStr(raw.id) ?? undefined);
    } else {
      if (orderedQty > 0) {
        pushRow(orderedQty, false, cleanOptStr(raw.id) ?? undefined);
      }
      if (focQty > 0) {
        pushRow(focQty, true, undefined);
      }
    }
  }

  return { lines: Array.from(merged.values()) };
}

export async function resolveActiveStoreId(tx: TxClient, requested?: string | null): Promise<string> {
  if (requested?.trim()) return requested.trim();
  const store = await tx.store.findFirst({
    where: { isActive: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  return store?.id ?? 'STORE-MAIN';
}

export interface LockedBatchRow {
  id: string;
  quantity: number;
  batchNumber: string;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  isFoc: boolean;
}

export async function lockMatchingBatches(
  tx: TxClient,
  params: {
    productId: string;
    batchNumber: string;
    power?: string | null;
    cylinder?: string | null;
    axis?: number | null;
    isFoc?: boolean | null;
    storeId?: string | null;
  }
): Promise<LockedBatchRow[]> {
  const rows = await tx.$queryRawUnsafe<LockedBatchRow[]>(
    `
    SELECT "id", "quantity", "batchNumber", "power", "cylinder", "axis", COALESCE("isFoc", false) AS "isFoc"
    FROM "ProductBatch"
    WHERE "productId" = $1
      AND TRIM(UPPER("batchNumber")) = TRIM(UPPER($2))
      AND (
        COALESCE(TRIM("power"), '') = COALESCE(TRIM($3), '')
        OR (
          COALESCE(TRIM("power"), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
          AND COALESCE(TRIM($3), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
        )
      )
      AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($4), '')
      AND COALESCE("axis", -1) = COALESCE($5::int, -1)
      AND ($6::boolean IS NULL OR COALESCE("isFoc", false) = $6::boolean)
      AND ($7::text IS NULL OR "storeId" = $7 OR "storeId" IS NULL)
    ORDER BY "createdAt" ASC
    FOR UPDATE
    `,
    params.productId,
    params.batchNumber.trim(),
    params.power?.trim() || null,
    params.cylinder?.trim() || null,
    params.axis ?? null,
    params.isFoc ?? null,
    params.storeId ?? null
  );
  return rows;
}

export async function countBatchLinkedActivity(
  tx: TxClient,
  productId: string,
  batchIds: string[]
): Promise<{ salesCount: number; writeOffCount: number }> {
  if (batchIds.length === 0) return { salesCount: 0, writeOffCount: 0 };

  const salesRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
    `
    SELECT COUNT(*)::bigint AS cnt
    FROM "OrderItem" oi
    JOIN "Order" o ON o."id" = oi."orderId"
    WHERE (oi."batchId" = ANY($1::text[]) OR oi."allocatedBatchId" = ANY($1::text[]))
      AND COALESCE(o."orderStatus"::text, '') NOT IN ('CANCELLED', 'VOIDED')
    `,
    batchIds
  );
  const salesCount = Number(salesRows[0]?.cnt ?? 0);

  const woRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
    `
    SELECT COUNT(*)::bigint AS cnt
    FROM "InventoryWriteOff"
    WHERE "batchId" = ANY($1::text[])
    `,
    batchIds
  );
  let writeOffCount = Number(woRows[0]?.cnt ?? 0);

  const adjRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
    `
    SELECT COUNT(*)::bigint AS cnt
    FROM "StockAdjustment"
    WHERE "batchId" = ANY($1::text[])
       OR (
         "productId" = $2
         AND EXISTS (SELECT 1 FROM unnest($1::text[]) b WHERE "note" LIKE '%' || b || '%')
       )
    `,
    batchIds,
    productId
  );
  writeOffCount += Number(adjRows[0]?.cnt ?? 0);

  return { salesCount, writeOffCount };
}

export async function validateBatchLineCanBeRevertedOrMutated(
  tx: TxClient,
  opts: {
    productId: string;
    batchNumber?: string | null;
    power?: string | null;
    cylinder?: string | null;
    axis?: number | null;
    isFoc?: boolean | null;
    storeId?: string | null;
    requiredRevertQty: number;
    blockOnLinkedSalesOrWriteOff: boolean;
    itemLabel: string;
    actionDescription: string;
  }
): Promise<void> {
  if (!opts.batchNumber?.trim()) return;
  const matches = await lockMatchingBatches(tx, {
    productId: opts.productId,
    batchNumber: opts.batchNumber,
    power: opts.power,
    cylinder: opts.cylinder,
    axis: opts.axis,
    isFoc: opts.isFoc,
    storeId: opts.storeId,
  });
  const batchIds = matches.map((m) => m.id);

  if (opts.blockOnLinkedSalesOrWriteOff && batchIds.length > 0) {
    const { salesCount, writeOffCount } = await countBatchLinkedActivity(tx, opts.productId, batchIds);
    if (salesCount > 0) {
      throw new BusinessValidationError(
        `Cannot ${opts.actionDescription} ${opts.itemLabel}: batch '${opts.batchNumber}' already has ${salesCount} active customer sale(s). Process a return/refund first instead of altering inbound stock.`
      );
    }
    if (writeOffCount > 0) {
      throw new BusinessValidationError(
        `Cannot ${opts.actionDescription} ${opts.itemLabel}: batch '${opts.batchNumber}' has ${writeOffCount} write-off/adjustment record(s).`
      );
    }
  }

  if (opts.requiredRevertQty > 0) {
    if (matches.length === 0) {
      throw new BusinessValidationError(
        `Cannot ${opts.actionDescription} ${opts.itemLabel}: matching batch '${opts.batchNumber}' was not found in remaining shelf stock (already sold, transferred, or written off).`
      );
    }
    const totalBatchQty = matches.reduce((s, m) => s + Number(m.quantity || 0), 0);
    if (totalBatchQty < opts.requiredRevertQty) {
      throw new BusinessValidationError(
        `Cannot ${opts.actionDescription} ${opts.itemLabel}: requires reverting ${opts.requiredRevertQty} unit(s) from batch '${opts.batchNumber}', but only ${totalBatchQty} unit(s) remain in stock.`
      );
    }
  }
}

export async function upsertBatchAndStoreStockInTx(
  tx: TxClient,
  opts: {
    productId: string;
    storeId: string;
    batchNumber: string;
    quantity: number;
    unitCostQar: number;
    isFoc: boolean;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
    manufactureDate: Date | null;
    expiryDate: Date | null;
  }
): Promise<string> {
  const effectiveBatch = opts.batchNumber.trim() || `LOT-${new Date().toISOString().slice(0, 7).replace('-', '')}`;
  const existing = await lockMatchingBatches(tx, {
    productId: opts.productId,
    batchNumber: effectiveBatch,
    power: opts.power,
    cylinder: opts.cylinder,
    axis: opts.axis,
    isFoc: opts.isFoc,
    storeId: opts.storeId,
  });

  if (existing.length > 0) {
    const targetId = existing[0].id;
    await tx.$executeRawUnsafe(
      `
      UPDATE "ProductBatch"
      SET "quantity" = "quantity" + $1,
          "costPriceQar" = CASE WHEN $2 THEN 0.00 WHEN $3 > 0 THEN $3 ELSE "costPriceQar" END,
          "isFoc" = $2,
          "expiryDate" = COALESCE($4::date, "expiryDate"),
          "manufactureDate" = COALESCE($5::date, "manufactureDate"),
          "status" = 'ACTIVE',
          "updatedAt" = now()
      WHERE "id" = $6
      `,
      opts.quantity,
      opts.isFoc,
      opts.unitCostQar,
      opts.expiryDate,
      opts.manufactureDate,
      targetId
    );
    return targetId;
  }

  const newId = crypto.randomUUID();
  await tx.$executeRawUnsafe(
    `
    INSERT INTO "ProductBatch"
      ("id", "productId", "storeId", "batchNumber", "costPriceQar", "isFoc", "manufactureDate", "expiryDate", "quantity", "power", "cylinder", "axis", "status", "createdAt", "updatedAt")
    VALUES
      ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9, $10, $11, $12::int, 'ACTIVE', now(), now())
    `,
    newId,
    opts.productId,
    opts.storeId,
    effectiveBatch,
    opts.isFoc ? 0 : opts.unitCostQar,
    opts.isFoc,
    opts.manufactureDate,
    opts.expiryDate,
    opts.quantity,
    opts.power,
    opts.cylinder,
    opts.axis
  );
  return newId;
}

export async function incrementProductAndStoreStockInTx(
  tx: TxClient,
  opts: {
    productId: string;
    storeId: string;
    quantityDelta: number;
    unitCostQar?: number;
    isFoc?: boolean;
  }
) {
  if (opts.quantityDelta !== 0 || (!opts.isFoc && (opts.unitCostQar ?? 0) > 0)) {
    await tx.$executeRawUnsafe(
      `
      UPDATE "Product"
      SET "stockQuantity" = GREATEST(0, "stockQuantity" + $1),
          "costPriceQar" = CASE WHEN NOT $2 AND $3 > 0 THEN $3 ELSE "costPriceQar" END,
          "updatedAt" = now()
      WHERE "id" = $4
      `,
      opts.quantityDelta,
      Boolean(opts.isFoc),
      opts.unitCostQar ?? 0,
      opts.productId
    );
  }

  if (opts.quantityDelta > 0) {
    await tx.$executeRawUnsafe(
      `
      INSERT INTO "StoreStock" ("storeId", "productId", "stockQuantity", "minStockAlert", "updatedAt")
      VALUES ($1, $2, $3, 3, now())
      ON CONFLICT ("storeId", "productId")
      DO UPDATE SET "stockQuantity" = "StoreStock"."stockQuantity" + EXCLUDED."stockQuantity", "updatedAt" = now()
      `,
      opts.storeId,
      opts.productId,
      opts.quantityDelta
    );
  } else if (opts.quantityDelta < 0) {
    await tx.$executeRawUnsafe(
      `
      UPDATE "StoreStock"
      SET "stockQuantity" = GREATEST(0, "stockQuantity" + $1), "updatedAt" = now()
      WHERE "storeId" = $2 AND "productId" = $3
      `,
      opts.quantityDelta,
      opts.storeId,
      opts.productId
    );
  }
}

export async function allocateBackordersForBatchInTx(
  tx: TxClient,
  opts: {
    productId: string;
    productTitle: string;
    batchId: string;
    batchNumber: string;
    storeId: string;
    availableQty: number;
    unitCostQar: number;
    isFoc: boolean;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
    poNumber: string;
  }
): Promise<void> {
  if (opts.availableQty <= 0) return;

  await tx.$executeRawUnsafe('SAVEPOINT sp_po_backorder_alloc');
  try {
    const colRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
      `SELECT COUNT(*)::bigint AS cnt FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'OrderItem' AND column_name = 'allocatedQty'`
    );
    if (Number(colRows[0]?.cnt ?? 0) === 0) {
      await tx.$executeRawUnsafe(`ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "allocatedQty" INTEGER NOT NULL DEFAULT 0`);
    }

    const backorders = await tx.$queryRawUnsafe<
      { orderId: string; orderNumber: string; itemId: string; qty: number; allocatedQty: number; totalPrice: string }[]
    >(
      `
      SELECT o."id" AS "orderId", o."orderNumber", oi."id" AS "itemId", oi."quantity" AS "qty", COALESCE(oi."allocatedQty", 0) AS "allocatedQty", COALESCE(oi."totalPriceQar", 0)::text AS "totalPrice"
      FROM "Order" o
      JOIN "OrderItem" oi ON oi."orderId" = o."id"
      WHERE oi."productId" = $1
        AND (
          oi."allocatedBatchId" IS NULL
          OR ((oi."isBackorder" = true OR o."hasInventoryDeficit" = true) AND COALESCE(oi."allocatedQty", 0) < oi."quantity")
        )
        AND (
          (
            (o."hasInventoryDeficit" = true OR oi."isBackorder" = true OR oi."batchId" = 'NON_BATCHED' OR oi."batchId" IS NULL)
            AND o."orderStatus" IN ('AWAITING_STOCK', 'CONFIRMED', 'PAID', 'PAYMENT_CONFIRMED', 'PENDING', 'ORDER_PLACED', 'PROCESSING')
          )
          OR (
            (o."hasInventoryDeficit" = true OR oi."isBackorder" = true)
            AND o."orderStatus" IN ('OUT_FOR_DELIVERY', 'SHIPPED', 'DELIVERED', 'COMPLETED')
          )
        )
        AND (
          $2::text IS NULL
          OR (
            $2::text IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', 'No Power', 'Without Power', 'Standard')
            AND (oi."power" IS NULL OR oi."isPlano" = true)
          )
          OR (oi."power"::text = $2::text)
          OR (
            oi."power" IS NOT NULL
            AND $2::text ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
            AND oi."power" = $2::numeric
          )
        )
        AND (
          ($3::text IS NULL AND oi."cylinder" IS NULL)
          OR COALESCE(TRIM(oi."cylinder"::text), '') = COALESCE(TRIM($3::text), '')
          OR (
            oi."cylinder" IS NOT NULL
            AND $3::text ~ '^[+-]?[0-9]+(\.[0-9]+)?$'
            AND oi."cylinder" = $3::numeric
          )
        )
        AND (($4::int IS NULL AND oi."axis" IS NULL) OR oi."axis" = $4::int)
      ORDER BY o."createdAt" ASC
      FOR UPDATE OF oi
      `,
      opts.productId,
      opts.power,
      opts.cylinder,
      opts.axis
    );

    let remaining = opts.availableQty;
    for (const bo of backorders) {
      if (remaining <= 0) break;
      const totalQty = Number(bo.qty || 0);
      const prevAllocated = Number(bo.allocatedQty || 0);
      const remainingNeed = Math.max(0, totalQty - prevAllocated);
      const allocQty = Math.min(remainingNeed, remaining);
      if (allocQty <= 0) continue;
      remaining -= allocQty;
      const newAllocatedQty = prevAllocated + allocQty;
      const fullyAllocated = newAllocatedQty >= totalQty;

      const itemCost = opts.isFoc ? 0 : opts.unitCostQar;
      const grossProfit = Number(bo.totalPrice || 0) - itemCost * totalQty;

      await tx.$executeRawUnsafe(
        `
        UPDATE "OrderItem"
        SET "batchId" = $1,
            "allocatedBatchId" = CASE WHEN $2 THEN $1 ELSE "allocatedBatchId" END,
            "allocatedQty" = $3,
            "isFoc" = $4,
            "costPriceQar" = CASE WHEN $4 THEN 0.00 WHEN $5 > 0 THEN $5 ELSE "costPriceQar" END,
            "grossProfitQar" = $6,
            "isBackorder" = CASE WHEN $2 THEN false ELSE true END
        WHERE "id" = $7
        `,
        opts.batchId,
        fullyAllocated,
        newAllocatedQty,
        opts.isFoc,
        itemCost,
        grossProfit,
        bo.itemId
      );

      await tx.$executeRawUnsafe(
        `
        UPDATE "ProductBatch"
        SET "quantity" = GREATEST(0, "quantity" - $1),
            "status" = CASE WHEN "quantity" - $1 <= 0 THEN 'DEPLETED' ELSE "status" END,
            "updatedAt" = now()
        WHERE "id" = $2
        `,
        allocQty,
        opts.batchId
      );

      if (fullyAllocated) {
        const remRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS cnt FROM "OrderItem" WHERE "orderId" = $1 AND "isBackorder" = true`,
          bo.orderId
        );
        if (Number(remRows[0]?.cnt ?? 0) === 0) {
          const allocNote = ` [Stock Fulfilled: ${opts.productTitle} from PO ${opts.poNumber} LOT ${opts.batchNumber} @ ${itemCost.toFixed(2)} QAR]`;
          await tx.$executeRawUnsafe(
            `
            UPDATE "Order"
            SET "hasInventoryDeficit" = false,
                "allocatedBatchId" = $1,
                "unitCostQar" = $2,
                "orderStatus" = CASE WHEN "orderStatus" IN ('OUT_FOR_DELIVERY', 'SHIPPED', 'DELIVERED', 'COMPLETED') THEN "orderStatus" ELSE 'READY_TO_DISPATCH' END,
                "notes" = COALESCE("notes", '') || $3,
                "updatedAt" = now()
            WHERE "id" = $4
            `,
            opts.batchId,
            itemCost,
            allocNote,
            bo.orderId
          );
          await tx.$executeRawUnsafe(
            `UPDATE "Invoice" SET "hasInventoryDeficit" = false, "updatedAt" = now() WHERE "orderId" = $1`,
            bo.orderId
          );
        }
      }
    }

    if (remaining !== opts.availableQty) {
      await tx.$executeRawUnsafe(
        `
        UPDATE "StoreStock"
        SET "stockQuantity" = COALESCE((
          SELECT SUM("quantity")
          FROM "ProductBatch"
          WHERE "productId" = $1 AND ("storeId" = $2 OR "storeId" IS NULL)
            AND (status IS NULL OR status = 'ACTIVE')
            AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
        ), 0), "updatedAt" = now()
        WHERE "storeId" = $2 AND "productId" = $1
        `,
        opts.productId,
        opts.storeId
      );
      await tx.$executeRawUnsafe(
        `
        UPDATE "Product"
        SET "stockQuantity" = COALESCE((
          SELECT SUM("quantity")
          FROM "ProductBatch"
          WHERE "productId" = $1
            AND (status IS NULL OR status = 'ACTIVE')
            AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
        ), 0), "updatedAt" = now()
        WHERE "id" = $1
        `,
        opts.productId
      );
    }

    await tx.$executeRawUnsafe('RELEASE SAVEPOINT sp_po_backorder_alloc');
  } catch (err) {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_po_backorder_alloc');
    console.warn('[Backorder Allocation] Savepoint rolled back:', err);
  }
}

export interface PoPaymentPayload {
  poId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  targetPaymentStatus: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID';
  paymentAmountQar: number;
  discountQar?: number;
  commissionQar?: number;
  paymentChannel: string;
  drawerPartQar?: number;
  safePartQar?: number;
  bankPartQar?: number;
  creditPartQar?: number;
  cashPartQar?: number;
  cashSource?: string;
  deductFromTreasury?: boolean;
  shiftId?: string | null;
  referenceNumber?: string | null;
  notes?: string | null;
  paymentDueDate?: Date | null;
  operatorName: string;
  auditPrefix?: string;
  paymentRecordNote?: string;
}

export async function applyPoPaymentInTx(tx: TxClient, req: PoPaymentPayload): Promise<void> {
  const poRows = await tx.$queryRawUnsafe<
    { totalAmountQar: string; paidAmountQar: string }[]
  >(
    `SELECT COALESCE("totalAmountQar", 0)::text AS "totalAmountQar", COALESCE("paidAmountQar", 0)::text AS "paidAmountQar" FROM "PurchaseOrder" WHERE "id" = $1 FOR UPDATE`,
    req.poId
  );
  if (poRows.length === 0) {
    throw new BusinessValidationError('Purchase Order record no longer exists.');
  }
  const curTotal = Number(poRows[0].totalAmountQar || 0);
  const curPaid = Number(poRows[0].paidAmountQar || 0);
  const remainingBeforeDiscount = Math.max(0, Number((curTotal - curPaid).toFixed(2)));

  let targetStatus = req.targetPaymentStatus;
  let discountAmt = Math.max(0, Number((Number(req.discountQar || 0)).toFixed(2)));
  let commissionAmt = Math.max(0, Number((Number(req.commissionQar || 0)).toFixed(2)));
  let payAmt = Number(req.paymentAmountQar || 0);
  const pChan = (req.paymentChannel || 'BANK').trim().toUpperCase();
  const deductFromTreasury = req.deductFromTreasury ?? pChan !== 'EXTERNAL';

  if (targetStatus === 'UNPAID') {
    if (curPaid > 0.01) {
      throw new BusinessValidationError(
        `Cannot reset Purchase Order '${req.poNumber}' to UNPAID while ${curPaid.toFixed(2)} QAR in payments is recorded.`
      );
    }
    payAmt = 0;
    discountAmt = 0;
    commissionAmt = 0;
  } else {
    if (payAmt < 0) throw new BusinessValidationError('Payment amount cannot be negative.');
    if (discountAmt > remainingBeforeDiscount + 0.01) {
      throw new BusinessValidationError(
        `Discount (${discountAmt.toFixed(2)} QAR) cannot exceed remaining balance due (${remainingBeforeDiscount.toFixed(2)} QAR).`
      );
    }
    if (commissionAmt > 0 && (pChan === 'EXTERNAL' || pChan === 'SUPPLIER_CREDIT' || payAmt <= 0)) {
      throw new BusinessValidationError(
        'Commission requires a live cash/bank settlement payment amount and cannot be applied to External or Vendor Credit.'
      );
    }
  }

  const effectivePoTotal = Math.max(0, Number((curTotal - discountAmt).toFixed(2)));

  let drawerDed = 0;
  let safeDed = 0;
  let bankDed = 0;
  let creditDed = 0;
  let drawerComm = 0;
  let safeComm = 0;
  let bankComm = 0;

  if ((payAmt > 0 || commissionAmt > 0) && pChan !== 'EXTERNAL') {
    if (pChan === 'SUPPLIER_CREDIT') {
      creditDed = payAmt;
    } else if (pChan === 'SPLIT') {
      drawerDed = Math.max(0, Number(req.drawerPartQar || 0));
      safeDed = Math.max(0, Number(req.safePartQar || 0));
      bankDed = Math.max(0, Number(req.bankPartQar || 0));
      creditDed = Math.max(0, Number(req.creditPartQar || 0));

      if (drawerDed === 0 && safeDed === 0 && Number(req.cashPartQar || 0) > 0) {
        if (req.cashSource === 'CASH_DRAWER') drawerDed = Number(req.cashPartQar);
        else safeDed = Number(req.cashPartQar);
      }

      const splitSum = drawerDed + safeDed + bankDed + creditDed;
      if (Math.abs(splitSum - payAmt) > 0.05) {
        throw new BusinessValidationError(
          `Split amounts (Till ${drawerDed.toFixed(2)} + Safe ${safeDed.toFixed(2)} + Bank ${bankDed.toFixed(2)} + Credit ${creditDed.toFixed(2)} = ${splitSum.toFixed(2)} QAR) must match payment amount ${payAmt.toFixed(2)} QAR.`
        );
      }
      if (commissionAmt > 0) {
        if (bankDed > 0) bankComm = commissionAmt;
        else if (safeDed > 0) safeComm = commissionAmt;
        else if (drawerDed > 0) drawerComm = commissionAmt;
        else {
          throw new BusinessValidationError(
            'Split commission requires at least one Bank, Safe, or Cash Drawer funding portion.'
          );
        }
      }
    } else if (pChan === 'BANK') {
      bankDed = payAmt;
      bankComm = commissionAmt;
    } else if (pChan === 'CASH_DRAWER') {
      drawerDed = payAmt;
      drawerComm = commissionAmt;
    } else {
      safeDed = payAmt;
      safeComm = commissionAmt;
    }

    const totalDrawerOut = Number((drawerDed + drawerComm).toFixed(2));
    const totalSafeOut = Number((safeDed + safeComm).toFixed(2));
    const totalCashOut = Number((totalDrawerOut + totalSafeOut).toFixed(2));
    const totalBankOut = Number((bankDed + bankComm).toFixed(2));

    if (creditDed > 0) {
      const supRows = await tx.$queryRawUnsafe<{ id: string; bal: string }[]>(
        `SELECT "id", COALESCE("advanceCreditBalanceQar", 0)::text AS "bal" FROM "Supplier" WHERE "id" = $1 FOR UPDATE`,
        req.supplierId
      );
      if (supRows.length === 0) throw new BusinessValidationError('Supplier record no longer exists.');
      const curCredit = Number(supRows[0].bal || 0);
      if (curCredit + 0.001 < creditDed) {
        throw new BusinessValidationError(
          `Insufficient Vendor Advance Credit balance (${curCredit.toFixed(2)} QAR) for payment portion of ${creditDed.toFixed(2)} QAR.`
        );
      }
      await tx.$executeRawUnsafe(
        `UPDATE "Supplier" SET "advanceCreditBalanceQar" = "advanceCreditBalanceQar" - $1, "updatedAt" = now() WHERE "id" = $2`,
        creditDed,
        req.supplierId
      );
    }

    if (deductFromTreasury && (totalCashOut > 0 || totalBankOut > 0)) {
      let treasuryRows = await tx.$queryRawUnsafe<
        { balanceQar: string; cashBalanceQar: string; bankBalanceQar: string }[]
      >(
        `SELECT COALESCE("balanceQar", 0)::text AS "balanceQar", COALESCE("cashBalanceQar", 0)::text AS "cashBalanceQar", COALESCE("bankBalanceQar", 0)::text AS "bankBalanceQar" FROM "CompanyTreasury" WHERE "id" = 'COMPANY_MAIN' FOR UPDATE`
      );
      if (treasuryRows.length === 0) {
        await tx.$executeRawUnsafe(
          `INSERT INTO "CompanyTreasury" ("id", "cashBalanceQar", "bankBalanceQar", "balanceQar", "lastUpdated") VALUES ('COMPANY_MAIN', 0, 0, 0, now())`
        );
        treasuryRows = [{ balanceQar: '0', cashBalanceQar: '0', bankBalanceQar: '0' }];
      }

      const curTotal = Number(treasuryRows[0].balanceQar || 0);
      const curCash = Number(treasuryRows[0].cashBalanceQar || 0);
      const curBank = Number(treasuryRows[0].bankBalanceQar || 0);

      if (totalBankOut > 0 && curBank + 0.001 < totalBankOut) {
        throw new BusinessValidationError(
          `Insufficient Bank balance (${curBank.toFixed(2)} QAR) for PO payment + commission (${totalBankOut.toFixed(2)} QAR).`
        );
      }
      if (totalCashOut > 0 && curCash + 0.001 < totalCashOut) {
        throw new BusinessValidationError(
          `Insufficient Company Cash balance (${curCash.toFixed(2)} QAR) for PO payment + commission (${totalCashOut.toFixed(2)} QAR).`
        );
      }

      const newCash = curCash - totalCashOut;
      const newBank = curBank - totalBankOut;
      const newTotal = newCash + newBank;

      await tx.$executeRawUnsafe(
        `UPDATE "CompanyTreasury" SET "balanceQar" = $1, "cashBalanceQar" = $2, "bankBalanceQar" = $3, "lastUpdated" = now() WHERE "id" = 'COMPANY_MAIN'`,
        newTotal,
        newCash,
        newBank
      );

      const parts: string[] = [];
      if (totalDrawerOut > 0) parts.push(`Till: ${totalDrawerOut.toFixed(2)}`);
      if (totalSafeOut > 0) parts.push(`Safe: ${totalSafeOut.toFixed(2)}`);
      if (totalBankOut > 0) parts.push(`Bank: ${totalBankOut.toFixed(2)}`);
      if (creditDed > 0) parts.push(`Credit: ${creditDed.toFixed(2)}`);
      const srcLabel =
        pChan === 'SPLIT'
          ? `Split (${parts.join(', ')})`
          : pChan === 'CASH_DRAWER'
          ? 'POS Cash Drawer'
          : pChan === 'COMPANY_SAFE'
          ? 'Company Safe Cash'
          : pChan === 'SUPPLIER_CREDIT'
          ? 'Vendor Advance Credit'
          : pChan;

      const feeMeta = [
        discountAmt > 0 ? `Discount: -${discountAmt.toFixed(2)} QAR` : null,
        commissionAmt > 0 ? `Fee/Comm: ${commissionAmt.toFixed(2)} QAR (${pChan})` : null,
      ]
        .filter(Boolean)
        .join(' | ');
      const auditNotes =
        `${req.auditPrefix || 'PO Payment'} for ${req.poNumber} (${req.supplierName}) [${srcLabel}]` +
        (feeMeta ? ` [${feeMeta}]` : '') +
        (req.referenceNumber?.trim() ? ` Ref: ${req.referenceNumber.trim()}` : '');

      await tx.$executeRawUnsafe(
        `
        INSERT INTO "FinancialAuditLedger"
          ("id", "timestamp", "txType", "amountQar", "balanceBeforeQar", "balanceAfterQar", "profitImpactQar",
           "paymentChannel", "cashAmountQar", "bankAmountQar", "cashBalanceAfterQar", "bankBalanceAfterQar",
           "referenceType", "referenceId", "operatorName", "notes")
        VALUES ($1, now(), 'PO_PAYMENT'::"FinancialTxType", $2, $3, $4, 0.00,
                $5, $6, $7, $8, $9, 'PURCHASE_ORDER', $10, $11, $12)
        `,
        crypto.randomUUID(),
        -(totalCashOut + totalBankOut),
        curTotal,
        newTotal,
        pChan,
        -totalCashOut,
        -totalBankOut,
        newCash,
        newBank,
        req.poId,
        req.operatorName,
        auditNotes
      );

      if (totalDrawerOut > 0) {
        let targetShiftId = cleanOptStr(req.shiftId);
        let drawerCash = 0;

        if (targetShiftId) {
          const sRows = await tx.$queryRawUnsafe<{ cash: string }[]>(
            `SELECT ("openingFloat" + COALESCE("cashIn", 0.00) + "cashSales" + "splitCashSales" - "pettyCashOut")::text AS "cash" FROM "CashRegisterShift" WHERE "id" = $1 FOR UPDATE`,
            targetShiftId
          );
          if (sRows.length > 0) {
            drawerCash = Number(sRows[0].cash || 0);
          } else {
            targetShiftId = null;
          }
        }

        if (!targetShiftId) {
          const openShifts = await tx.$queryRawUnsafe<{ id: string; cash: string }[]>(
            `SELECT "id", ("openingFloat" + COALESCE("cashIn", 0.00) + "cashSales" + "splitCashSales" - "pettyCashOut")::text AS "cash"
             FROM "CashRegisterShift"
             WHERE "status" = 'OPEN'
             ORDER BY (CASE WHEN LOWER("cashierName") = LOWER($1) THEN 0 ELSE 1 END), "openedAt" DESC
             LIMIT 1 FOR UPDATE`,
            req.operatorName
          );
          if (openShifts.length > 0) {
            targetShiftId = openShifts[0].id;
            drawerCash = Number(openShifts[0].cash || 0);
          }
        }

        if (!targetShiftId) {
          throw new BusinessValidationError(
            'Cannot pay from Cash Drawer: No active register shift is open. Please open a register shift with float first or pay from Safe / Bank.'
          );
        }

        if (drawerCash + 0.001 < totalDrawerOut) {
          throw new BusinessValidationError(
            `Insufficient cash in register drawer (${drawerCash.toFixed(2)} QAR) for PO payment + fee drawer portion of ${totalDrawerOut.toFixed(2)} QAR.`
          );
        }

        const shiftReason = `PO Payment: ${req.poNumber} (${req.supplierName})${commissionAmt > 0 ? ` incl. Fee ${commissionAmt.toFixed(2)}` : ''}`;
        await tx.$executeRawUnsafe(
          `
          UPDATE "CashRegisterShift"
          SET "pettyCashOut" = "pettyCashOut" + $1,
              "pettyCashReason" = CASE WHEN "pettyCashReason" IS NULL OR "pettyCashReason" = '' THEN $2 ELSE "pettyCashReason" || '; ' || $2 END
          WHERE "id" = $3
          `,
          totalDrawerOut,
          shiftReason,
          targetShiftId
        );
      }
    }
  }

  let newPaid = curPaid;
  if (targetStatus === 'UNPAID') {
    newPaid = 0;
  } else if (targetStatus === 'PAID') {
    newPaid = payAmt > 0 ? curPaid + payAmt : effectivePoTotal;
    if (effectivePoTotal > 0 && newPaid < effectivePoTotal && payAmt >= effectivePoTotal - curPaid) {
      newPaid = effectivePoTotal;
    }
    if (effectivePoTotal > 0 && newPaid + 0.01 < effectivePoTotal) {
      targetStatus = 'PARTIALLY_PAID';
    }
  } else {
    newPaid = curPaid + payAmt;
    if (effectivePoTotal > 0 && newPaid + 0.01 >= effectivePoTotal) {
      targetStatus = 'PAID';
    }
  }

  const cashDedTotal = drawerDed + safeDed;
  const noteParts: string[] = [];
  if (discountAmt > 0) noteParts.push(`[Discount: -${discountAmt.toFixed(2)} QAR]`);
  if (commissionAmt > 0) noteParts.push(`[Commission (${pChan}): ${commissionAmt.toFixed(2)} QAR]`);
  if (req.referenceNumber?.trim()) noteParts.push(`[Payment Ref: ${req.referenceNumber.trim()}]`);
  if (req.notes?.trim()) noteParts.push(req.notes.trim());
  const noteToAppend =
    noteParts.length > 0
      ? `[${new Date().toISOString().slice(0, 16).replace('T', ' ')} - ${req.operatorName}] ${noteParts.join(' ')}`
      : null;

  await tx.$executeRawUnsafe(
    `
    UPDATE "PurchaseOrder"
    SET "paymentStatus" = $1::"PoPaymentStatus",
        "totalAmountQar" = $10,
        "discountQar" = COALESCE("discountQar", 0) + $11,
        "paidAmountQar" = $2,
        "paymentChannel" = $3,
        "bankPaidQar" = COALESCE("bankPaidQar", 0) + $4,
        "cashPaidQar" = COALESCE("cashPaidQar", 0) + $5,
        "creditPaidQar" = COALESCE("creditPaidQar", 0) + $6,
        "paymentDueDate" = CASE WHEN $7::timestamptz IS NOT NULL THEN $7::timestamptz ELSE "paymentDueDate" END,
        "notes" = CASE WHEN $8::text IS NOT NULL THEN COALESCE("notes" || E'\n', '') || $8::text ELSE "notes" END,
        "updatedAt" = now()
    WHERE "id" = $9
    `,
    targetStatus,
    newPaid,
    pChan,
    bankDed,
    cashDedTotal,
    creditDed,
    req.paymentDueDate ?? null,
    noteToAppend,
    req.poId,
    effectivePoTotal,
    discountAmt
  );

  if (payAmt > 0 || discountAmt > 0 || commissionAmt > 0) {
    await tx.supplierPayment.create({
      data: {
        id: crypto.randomUUID(),
        poId: req.poId,
        poNumber: req.poNumber,
        supplierName: req.supplierName,
        amountQar: payAmt,
        discountQar: discountAmt,
        commissionQar: commissionAmt,
        paymentChannel: pChan,
        referenceNumber: cleanOptStr(req.referenceNumber),
        notes: cleanOptStr(req.notes) ?? req.paymentRecordNote ?? 'PO Settlement',
        operatorName: req.operatorName,
        paidAt: new Date(),
      },
    });
  }
}

export async function generateNextPoNumber(tx: TxClient): Promise<string> {
  const year = new Date().getUTCFullYear();
  const rows = await tx.$queryRawUnsafe<{ maxSeq: number | null }[]>(
    `SELECT COALESCE(MAX(SUBSTRING("poNumber" FROM 9)::int), 0) AS "maxSeq" FROM "PurchaseOrder" WHERE "poNumber" LIKE $1`,
    `PO-${year}-%`
  );
  const nextSeq = Number(rows[0]?.maxSeq ?? 0) + 1;
  return `PO-${year}-${String(nextSeq).padStart(4, '0')}`;
}
