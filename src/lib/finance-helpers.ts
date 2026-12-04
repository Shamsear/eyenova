import { BusinessValidationError, TxClient } from '@/lib/purchases-helpers';

const QATAR_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * Returns { year, month (0-based), day, weekday (0=Sun..6=Sat) } in Asia/Qatar (UTC+3).
 */
export function getQatarDateParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  weekday: number;
} {
  const shifted = new Date(date.getTime() + QATAR_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
}

/**
 * Constructs a UTC Date corresponding to Qatar midnight (00:00:00.000) or end-of-day (23:59:59.999).
 */
export function qatarDayToUtc(year: number, month: number, day: number, endOfDay = false): Date {
  const utcMs = endOfDay
    ? Date.UTC(year, month, day, 23, 59, 59, 999) - QATAR_OFFSET_MS
    : Date.UTC(year, month, day, 0, 0, 0, 0) - QATAR_OFFSET_MS;
  return new Date(utcMs);
}

/**
 * Parses an HTML datetime-local ("YYYY-MM-DDTHH:mm" / "YYYY-MM-DD HH:mm"),
 * date ("YYYY-MM-DD"), or ISO-8601 string into a UTC Date treating timezone-less
 * wall-clock inputs as Asia/Qatar (+03:00).
 */
export function parseQatarDateTimeInput(
  raw: unknown,
  fallback: Date = new Date()
): Date {
  if (raw === undefined || raw === null) return fallback;
  const s = String(raw).trim();
  if (!s) return fallback;

  // Date-only "YYYY-MM-DD": preserve the Qatar time-of-day from fallback so same-day ordering remains sensible
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const fbShifted = new Date(fallback.getTime() + QATAR_OFFSET_MS);
    const hh = String(fbShifted.getUTCHours()).padStart(2, '0');
    const mm = String(fbShifted.getUTCMinutes()).padStart(2, '0');
    const ss = String(fbShifted.getUTCSeconds()).padStart(2, '0');
    const parsed = new Date(`${s}T${hh}:${mm}:${ss}+03:00`);
    if (isNaN(parsed.getTime())) {
      throw new BusinessValidationError(`Invalid Qatar date input: ${s}`, 400);
    }
    return parsed;
  }

  // Timezone-less datetime ("YYYY-MM-DDTHH:mm" or "YYYY-MM-DD HH:mm:ss") -> Asia/Qatar (+03:00)
  const localIsoMatch = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?$/);
  if (localIsoMatch) {
    const sec = localIsoMatch[3] || '00';
    const parsed = new Date(`${localIsoMatch[1]}T${localIsoMatch[2]}:${sec}+03:00`);
    if (isNaN(parsed.getTime())) {
      throw new BusinessValidationError(`Invalid Qatar date/time input: ${s}`, 400);
    }
    return parsed;
  }

  const parsed = new Date(s);
  if (isNaN(parsed.getTime())) {
    throw new BusinessValidationError(`Invalid date/time input: ${s}`, 400);
  }
  return parsed;
}

/**
 * Recomputes chronological running balances across FinancialAuditLedger using
 * each entry's true cash/bank delta so backdated or date-edited entries keep
 * exact chronological balances without altering CompanyTreasury.
 */
export async function rebalanceFinancialAuditLedgerInTx(tx: TxClient): Promise<void> {
  await tx.$executeRawUnsafe(
    `WITH ordered AS (
       SELECT
         "id",
         SUM(COALESCE("cashAmountQar", 0)) OVER (ORDER BY "timestamp" ASC, "id" ASC) AS "runCash",
         SUM(COALESCE("bankAmountQar", 0)) OVER (ORDER BY "timestamp" ASC, "id" ASC) AS "runBank",
         COALESCE("cashAmountQar", 0) + COALESCE("bankAmountQar", 0) AS "netDelta"
       FROM "FinancialAuditLedger"
     )
     UPDATE "FinancialAuditLedger" f
     SET
       "cashBalanceAfterQar" = ROUND(o."runCash"::numeric, 2),
       "bankBalanceAfterQar" = ROUND(o."runBank"::numeric, 2),
       "balanceAfterQar" = ROUND((o."runCash" + o."runBank")::numeric, 2),
       "balanceBeforeQar" = ROUND(((o."runCash" + o."runBank") - o."netDelta")::numeric, 2)
     FROM ordered o
     WHERE f."id" = o."id"`
  );
}

/**
 * Formats a UTC Date as a readable Qatar date label (e.g., "30 Nov 2026").
 */
export function formatQatarDateLabel(d: Date): string {
  return d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Qatar',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Resolves exact Qatar-timezone UTC date boundaries for POS report/channel presets.
 */
export function resolveQatarPeriodRange(
  presetRaw: string | null | undefined,
  fromStr?: string | null,
  toStr?: string | null
): {
  preset: string;
  fromDate: Date | null;
  toDate: Date | null;
  rangeLabel: string;
} {
  const preset = (presetRaw || 'LAST_14_DAYS').trim().toUpperCase().replace(/\s+/g, '_');
  const today = getQatarDateParts();
  const baseDay = (offsetDays: number) => {
    const dt = new Date(Date.UTC(today.year, today.month, today.day + offsetDays));
    return {
      y: dt.getUTCFullYear(),
      m: dt.getUTCMonth(),
      d: dt.getUTCDate(),
    };
  };

  if (preset === 'ALL' || preset === 'ALL_TIME') {
    return { preset: 'ALL', fromDate: null, toDate: null, rangeLabel: 'All Time' };
  }

  let startUtc: Date;
  let endUtc: Date = qatarDayToUtc(today.year, today.month, today.day, true);

  switch (preset) {
    case 'TODAY': {
      startUtc = qatarDayToUtc(today.year, today.month, today.day, false);
      break;
    }
    case 'YESTERDAY': {
      const yest = baseDay(-1);
      startUtc = qatarDayToUtc(yest.y, yest.m, yest.d, false);
      endUtc = qatarDayToUtc(yest.y, yest.m, yest.d, true);
      break;
    }
    case 'THIS_WEEK': {
      // Qatar week runs Saturday (6) -> Friday (5), matching POS ReportsViewModel
      const diff = (7 + (today.weekday - 6)) % 7;
      const start = baseDay(-diff);
      startUtc = qatarDayToUtc(start.y, start.m, start.d, false);
      break;
    }
    case 'LAST_7_DAYS': {
      const start = baseDay(-7);
      startUtc = qatarDayToUtc(start.y, start.m, start.d, false);
      break;
    }
    case 'LAST_WEEK': {
      const diffToSat = (7 + (today.weekday - 6)) % 7;
      const lastSat = baseDay(-diffToSat - 7);
      const lastFri = baseDay(-diffToSat - 1);
      startUtc = qatarDayToUtc(lastSat.y, lastSat.m, lastSat.d, false);
      endUtc = qatarDayToUtc(lastFri.y, lastFri.m, lastFri.d, true);
      break;
    }
    case 'LAST_14_DAYS': {
      const start = baseDay(-14);
      startUtc = qatarDayToUtc(start.y, start.m, start.d, false);
      break;
    }
    case 'LAST_30_DAYS': {
      const start = baseDay(-30);
      startUtc = qatarDayToUtc(start.y, start.m, start.d, false);
      break;
    }
    case 'THIS_MONTH': {
      startUtc = qatarDayToUtc(today.year, today.month, 1, false);
      break;
    }
    case 'LAST_MONTH': {
      const firstPrev = new Date(Date.UTC(today.year, today.month - 1, 1));
      const lastPrev = new Date(Date.UTC(today.year, today.month, 0));
      startUtc = qatarDayToUtc(firstPrev.getUTCFullYear(), firstPrev.getUTCMonth(), 1, false);
      endUtc = qatarDayToUtc(lastPrev.getUTCFullYear(), lastPrev.getUTCMonth(), lastPrev.getUTCDate(), true);
      break;
    }
    case 'THIS_QUARTER': {
      const qtrMonth = Math.floor(today.month / 3) * 3;
      startUtc = qatarDayToUtc(today.year, qtrMonth, 1, false);
      break;
    }
    case 'THIS_YEAR': {
      startUtc = qatarDayToUtc(today.year, 0, 1, false);
      break;
    }
    case 'CUSTOM':
    case 'CUSTOM_DATE_RANGE': {
      if (fromStr && toStr) {
        const [fy, fm, fd] = fromStr.slice(0, 10).split('-').map(Number);
        const [ty, tm, td] = toStr.slice(0, 10).split('-').map(Number);
        if (fy && fm && fd && ty && tm && td) {
          startUtc = qatarDayToUtc(fy, fm - 1, fd, false);
          endUtc = qatarDayToUtc(ty, tm - 1, td, true);
          break;
        }
      }
      const start = baseDay(-14);
      startUtc = qatarDayToUtc(start.y, start.m, start.d, false);
      break;
    }
    default: {
      const start = baseDay(-14);
      startUtc = qatarDayToUtc(start.y, start.m, start.d, false);
      break;
    }
  }

  const fromLabel = formatQatarDateLabel(startUtc);
  const toLabel = formatQatarDateLabel(endUtc);
  return {
    preset,
    fromDate: startUtc,
    toDate: endUtc,
    rangeLabel: fromLabel === toLabel ? fromLabel : `${fromLabel} - ${toLabel}`,
  };
}

export function getChannelKey(orderSource: string | null | undefined, paymentMethod: string | null | undefined): string {
  const s = (orderSource || '').toUpperCase();
  const m = (paymentMethod || '').toUpperCase();

  if (s === 'SNOONU' || m === 'SNOONU') return 'SNOONU';
  if (s === 'TALABAT' || m === 'TALABAT') return 'TALABAT';
  if (s === 'RAFEEQ' || m === 'RAFEEQ') return 'RAFEEQ';
  if (s === 'IN_STORE_POS' || s === 'POS' || m === 'IN_STORE_POS' || m === 'IN_STORE_PAYMENT') return 'IN_STORE_POS';
  if (s.includes('SHOPIFY')) return 'SHOPIFY';
  if (s.includes('WEBSITE') || s.includes('WEB')) return 'WEBSITE';
  if (s.includes('WHATSAPP')) return 'WHATSAPP';
  return 'ONLINE_OTHER';
}

export function getChannelInfo(key: string) {
  switch (key) {
    case 'IN_STORE_POS':
      return { name: 'In-Store Shop (POS)', badgeBg: 'bg-blue-50 text-blue-700 border-blue-200', icon: 'store' };
    case 'SNOONU':
      return { name: 'Snoonu Delivery', badgeBg: 'bg-red-50 text-red-600 border-red-200', icon: 'truck' };
    case 'TALABAT':
      return { name: 'Talabat Delivery', badgeBg: 'bg-orange-50 text-orange-600 border-orange-200', icon: 'truck' };
    case 'RAFEEQ':
      return { name: 'Rafeeq Delivery', badgeBg: 'bg-rose-50 text-rose-800 border-rose-200', icon: 'truck' };
    case 'SHOPIFY':
      return { name: 'Shopify Store', badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: 'shopping-bag' };
    case 'WEBSITE':
      return { name: 'Online Website', badgeBg: 'bg-purple-50 text-purple-700 border-purple-200', icon: 'globe' };
    case 'WHATSAPP':
      return { name: 'WhatsApp Orders', badgeBg: 'bg-teal-50 text-teal-700 border-teal-200', icon: 'message-circle' };
    default:
      return { name: 'Website & Online', badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: 'globe' };
  }
}

export function isCashPaymentMethod(method?: string | null): boolean {
  if (!method) return true;
  const m = method.trim().toUpperCase();
  if (['CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'POS_CARD', 'VISA', 'MASTERCARD', 'AMEX', 'APPLE_PAY', 'FAWRAN'].includes(m)) {
    return false;
  }
  if (m.includes('CARD') && !m.includes('CASH')) return false;
  return (
    ['CASH', 'IN_STORE_PAYMENT', 'IN_STORE_POS', 'CASH_ON_DELIVERY', 'TILL', 'COD'].includes(m) ||
    m.includes('CASH') ||
    m.includes('TILL')
  );
}

export function isFawranPaymentMethod(method?: string | null): boolean {
  return (method || '').trim().toUpperCase() === 'FAWRAN';
}

export function isCardPaymentMethod(method?: string | null): boolean {
  if (!method) return false;
  const m = method.trim().toUpperCase();
  if (['IN_STORE_PAYMENT', 'IN_STORE_POS', 'CASH', 'CASH_ON_DELIVERY', 'COD', 'FAWRAN'].includes(m)) return false;
  return (
    ['CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'DEBIT_CARD_QPAY', 'POS_CARD', 'VISA', 'MASTERCARD', 'AMEX', 'APPLE_PAY'].includes(m) ||
    m.includes('CARD') ||
    m.includes('CREDIT')
  );
}

export function computeEffectiveItemCogs(item: {
  quantity: number;
  isFoc?: boolean | null;
  costPriceQar?: unknown;
  allocatedBatch?: { isFoc?: boolean | null; costPriceQar?: unknown } | null;
  batch?: { isFoc?: boolean | null; costPriceQar?: unknown } | null;
  product?: { costPriceQar?: unknown } | null;
}): number {
  const isFoc = Boolean(item.isFoc || item.allocatedBatch?.isFoc || item.batch?.isFoc);
  if (isFoc) return 0;

  const allocCost = Number(item.allocatedBatch?.costPriceQar || 0);
  const directBatchCost = Number(item.batch?.costPriceQar || 0);
  const snapCost = Number(item.costPriceQar || 0);
  const prodCost = Number(item.product?.costPriceQar || 0);

  const unitCost = allocCost > 0 ? allocCost : directBatchCost > 0 ? directBatchCost : snapCost > 0 ? snapCost : prodCost > 0 ? prodCost : 0;
  return Math.round(unitCost * Math.max(0, Number(item.quantity || 0)) * 100) / 100;
}

const PAYOUT_COMM_REGEX = /Comm\s+([0-9.]+)\s*QAR/i;
const NOTE_COMM_PCT_REGEX = /Comm:\s*([0-9.]+)%/i;

export function extractOrderSettlementAndCommission(order: {
  channelKey: string;
  paymentStatus: string | null | undefined;
  notes: string | null | undefined;
  netSoldQar: number;
}): {
  commQar: number;
  commPct: number;
  settlementStatus: 'SETTLED' | 'PENDING_PAYOUT';
} {
  const netSold = order.netSoldQar;
  const note = order.notes || '';
  const payStatus = (order.paymentStatus || 'PAID').toUpperCase();
  const isAgg = order.channelKey === 'SNOONU' || order.channelKey === 'TALABAT' || order.channelKey === 'RAFEEQ';
  const hasPayoutNote = /payout/i.test(note) || /settled/i.test(note);

  if (isAgg) {
    const isPaidAndSettled = payStatus === 'PAID' && hasPayoutNote;
    const commMatch = note.match(PAYOUT_COMM_REGEX);
    if (isPaidAndSettled && commMatch && parseFloat(commMatch[1]) >= 0) {
      const commQar = parseFloat(commMatch[1]) || 0;
      const commPct = netSold > 0 ? Math.round((commQar / netSold) * 1000) / 10 : 0;
      return { commQar, commPct, settlementStatus: 'SETTLED' };
    }
    if (isPaidAndSettled) {
      const pctMatch = note.match(NOTE_COMM_PCT_REGEX);
      const commPct = pctMatch ? parseFloat(pctMatch[1]) || 0 : 0;
      const commQar = commPct > 0 ? Math.round(netSold * (commPct / 100) * 100) / 100 : 0;
      return { commQar, commPct, settlementStatus: 'SETTLED' };
    }
    return { commQar: 0, commPct: 0, settlementStatus: 'PENDING_PAYOUT' };
  }

  const commMatch = note.match(PAYOUT_COMM_REGEX);
  if (payStatus === 'PAID' && hasPayoutNote && commMatch && parseFloat(commMatch[1]) >= 0) {
    const commQar = parseFloat(commMatch[1]) || 0;
    const commPct = netSold > 0 ? Math.round((commQar / netSold) * 1000) / 10 : 0;
    return { commQar, commPct, settlementStatus: 'SETTLED' };
  }
  if (payStatus === 'PAID') {
    const pctMatch = note.match(NOTE_COMM_PCT_REGEX);
    const commPct = pctMatch ? parseFloat(pctMatch[1]) || 0 : 0;
    const commQar = commPct > 0 ? Math.round(netSold * (commPct / 100) * 100) / 100 : 0;
    return { commQar, commPct, settlementStatus: 'SETTLED' };
  }

  return {
    commQar: 0,
    commPct: 0,
    settlementStatus: 'PENDING_PAYOUT',
  };
}

export function extractLinkedSalaryId(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const m = String(notes).match(/\[(SAL-[A-Za-z0-9-]+)\]/i);
  return m ? m[1] : null;
}

export function normalizeExpenseCategory(raw: string | null | undefined): string {
  const cat = (raw || 'PANTRY_TEA').trim().toUpperCase();
  switch (cat) {
    case 'STORE_RENT':
    case 'RENT':
      return 'RENT';
    case 'KAHRAMAA_UTILITIES':
    case 'UTILITIES_KAHRAMAA':
      return 'UTILITIES_KAHRAMAA';
    case 'PANTRY_TEA':
      return 'PANTRY_TEA';
    case 'PACKAGING':
    case 'PACKAGING_BAGS':
      return 'PACKAGING_BAGS';
    case 'LOGISTICS_DELIVERY':
      return 'LOGISTICS_DELIVERY';
    case 'CLEANING':
    case 'STORE_MAINTENANCE':
    case 'CLEANING_MAINTENANCE':
      return 'CLEANING_MAINTENANCE';
    case 'MARKETING_LOCAL':
    case 'MARKETING_ADS':
      return 'MARKETING_ADS';
    case 'OFFICE_SUPPLIES':
    case 'POS_ROLLS':
      return 'POS_ROLLS';
    case 'STAFF_SALARY':
    case 'STAFF_ADVANCE':
      return 'STAFF_SALARY';
    case 'OTHER_OPEX':
    case 'MISCELLANEOUS':
      return 'MISCELLANEOUS';
    default:
      return 'MISCELLANEOUS';
  }
}

export function normalizeExpensePaymentSource(raw: string | null | undefined): 'CASH_DRAWER' | 'COMPANY_TREASURY' | 'CORPORATE_CARD' {
  const src = (raw || 'CASH_DRAWER').trim().toUpperCase();
  if (src === 'COMPANY_SAFE' || src === 'CASH' || src === 'COMPANY_TREASURY') return 'COMPANY_TREASURY';
  if (src === 'BANK' || src === 'CORPORATE_CARD') return 'CORPORATE_CARD';
  return 'CASH_DRAWER';
}

export function buildExpenseSourceLabel(source: string): string {
  if (source === 'CASH_DRAWER') return '[Paid from Register Cash Drawer (Till)]';
  if (source === 'COMPANY_TREASURY') return '[Paid from Company Cash Safe (Vault)]';
  return '[Paid from Corporate Bank Account]';
}

export async function nextExpenseVoucherNumberInTx(tx: TxClient, year: number): Promise<string> {
  const prefix = `EXP-${year}-`;
  const existing = await tx.$queryRawUnsafe<{ expenseNumber: string }[]>(
    `SELECT "expenseNumber" FROM "Expense" WHERE "expenseNumber" LIKE $1`,
    `${prefix}%`
  );
  let maxSeq = 0;
  for (const row of existing) {
    const num = row.expenseNumber || '';
    if (num.length > prefix.length) {
      const tail = num.slice(prefix.length);
      if (/^\d+$/.test(tail)) {
        const parsed = parseInt(tail, 10);
        if (parsed < 100000 && parsed > maxSeq) maxSeq = parsed;
      }
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

export async function resolveOpenShiftForDrawerInTx(
  tx: TxClient,
  preferredShiftId: string | null | undefined,
  requiredAmount: number,
  sameShiftCredit = 0
): Promise<{ shiftId: string; expectedCash: number }> {
  let target:
    | { id: string; expectedCash: string }[]
    = [];

  if (preferredShiftId && preferredShiftId !== 'SHIFT-AUTO') {
    target = await tx.$queryRawUnsafe<{ id: string; expectedCash: string }[]>(
      `SELECT "id", (COALESCE("openingFloat", 0) + COALESCE("cashIn", 0) + COALESCE("cashSales", 0) + COALESCE("splitCashSales", 0) - COALESCE("pettyCashOut", 0))::text AS "expectedCash" FROM "CashRegisterShift" WHERE "id" = $1 AND "status" = 'OPEN' FOR UPDATE`,
      preferredShiftId
    );
  }

  if (target.length === 0) {
    target = await tx.$queryRawUnsafe<{ id: string; expectedCash: string }[]>(
      `SELECT "id", (COALESCE("openingFloat", 0) + COALESCE("cashIn", 0) + COALESCE("cashSales", 0) + COALESCE("splitCashSales", 0) - COALESCE("pettyCashOut", 0))::text AS "expectedCash" FROM "CashRegisterShift" WHERE "status" = 'OPEN' ORDER BY "openedAt" DESC LIMIT 1 FOR UPDATE`
    );
  }

  if (target.length === 0) {
    throw new BusinessValidationError(
      'Cannot record store expense from Cash Drawer: No active register shift is open. Please open a shift with starting float first or select Company Cash Safe.',
      400
    );
  }

  const shiftId = target[0].id;
  const expectedCash = Number(target[0].expectedCash || 0);
  const effectiveAvailable = expectedCash + (shiftId === preferredShiftId ? sameShiftCredit : 0);
  if (effectiveAvailable < requiredAmount) {
    throw new BusinessValidationError(
      `Insufficient cash in register drawer! Available cash in drawer is ${effectiveAvailable.toFixed(2)} QAR, but expense is ${requiredAmount.toFixed(2)} QAR.`,
      400
    );
  }

  return { shiftId, expectedCash };
}

export async function adjustShiftPettyCashInTx(
  tx: TxClient,
  shiftId: string,
  delta: number,
  reasonAppend?: string | null
): Promise<void> {
  await tx.$executeRawUnsafe(
    `UPDATE "CashRegisterShift"
     SET "pettyCashOut" = GREATEST(0.00, COALESCE("pettyCashOut", 0.00) + $1::numeric),
         "pettyCashReason" = CASE
           WHEN $1::numeric <= 0 OR COALESCE($2, '') = '' THEN "pettyCashReason"
           WHEN "pettyCashReason" IS NULL OR "pettyCashReason" = '' THEN $2
           ELSE "pettyCashReason" || '; ' || $2
         END
     WHERE "id" = $3`,
    delta,
    reasonAppend || '',
    shiftId
  );
}
