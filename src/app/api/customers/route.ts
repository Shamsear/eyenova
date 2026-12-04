import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import { requireSession, verifyManagerPinOverride, writeAuditLog } from '@/lib/server-auth';
import { BusinessValidationError } from '@/lib/pos-helpers';
import { getQatarDateParts } from '@/lib/finance-helpers';

export const dynamic = 'force-dynamic';

function normalizePhoneDigits(phone?: string | null): string {
  if (!phone) return '';
  let digits = String(phone).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('974') && digits.length > 8) {
    digits = digits.slice(3);
  }
  return digits;
}

function mapRxRow(r: {
  id: string;
  customerId: string;
  odSphere: unknown;
  odCyl: unknown;
  odAxis: number | null;
  odAdd: unknown;
  osSphere: unknown;
  osCyl: unknown;
  osAxis: number | null;
  osAdd: unknown;
  pd: unknown;
  notes: string | null;
  createdAt: Date;
}) {
  const rawNotes = String(r.notes || '');
  const bcMatch = rawNotes.match(/\[BC:\s*([^\|\]]+?)(?:\s*\|\s*DIA:\s*([^\]]+))?\]/i);
  const diaOnly = !bcMatch ? rawNotes.match(/\[DIA:\s*([^\]]+)\]/i) : null;
  const parsePair = (txt?: string) => {
    if (!txt) return { od: null, os: null };
    const parts = txt.split('/').map((x) => {
      const n = parseFloat(x.trim());
      return Number.isFinite(n) ? n : null;
    });
    return { od: parts[0] ?? null, os: parts[1] ?? parts[0] ?? null };
  };
  const bc = parsePair(bcMatch?.[1]);
  const dia = parsePair(bcMatch?.[2] ?? diaOnly?.[1]);
  const cleanNotes = rawNotes.replace(/\s*\[(?:BC|DIA):[^\]]+\]\s*/gi, ' ').trim() || null;

  return {
    id: r.id,
    customerId: r.customerId,
    odSphere: r.odSphere !== null && r.odSphere !== undefined ? Number(r.odSphere) : null,
    odCyl: r.odCyl !== null && r.odCyl !== undefined ? Number(r.odCyl) : null,
    odAxis: r.odAxis ?? null,
    odAdd: r.odAdd !== null && r.odAdd !== undefined ? Number(r.odAdd) : null,
    odBaseCurve: bc.od,
    odDiameter: dia.od,
    osSphere: r.osSphere !== null && r.osSphere !== undefined ? Number(r.osSphere) : null,
    osCyl: r.osCyl !== null && r.osCyl !== undefined ? Number(r.osCyl) : null,
    osAxis: r.osAxis ?? null,
    osAdd: r.osAdd !== null && r.osAdd !== undefined ? Number(r.osAdd) : null,
    osBaseCurve: bc.os,
    osDiameter: dia.os,
    pd: r.pd !== null && r.pd !== undefined ? Number(r.pd) : null,
    notes: cleanNotes,
    createdAt: r.createdAt.toISOString(),
  };
}

function computeSupplyDaysPerUnit(title: string): number {
  const lower = title.toLowerCase();
  if (
    lower.includes('daily') ||
    lower.includes('1-day') ||
    lower.includes('1 day') ||
    lower.includes('30 pack') ||
    lower.includes('30 lenses')
  ) {
    return 15;
  }
  if (
    lower.includes('monthly') ||
    lower.includes('biofinity') ||
    lower.includes('air optix') ||
    lower.includes('ultra')
  ) {
    return 45;
  }
  if (lower.includes('bi-weekly') || lower.includes('2-week') || lower.includes('oasys')) {
    return 28;
  }
  return 30;
}

async function fetchReorderReminders(limit = 300) {
  const rows = await prisma.$queryRawUnsafe<
    {
      customerId: string;
      customerName: string;
      customerPhone: string;
      productTitle: string;
      power: string | null;
      cylinder: string | null;
      axis: number | null;
      lastPurchaseDate: Date;
      quantity: number;
    }[]
  >(
    `SELECT c."id" AS "customerId",
            COALESCE(c."fullName", 'Valued Customer') AS "customerName",
            c."phone" AS "customerPhone",
            COALESCE(p."titleEn", 'Contact Lens') AS "productTitle",
            oi."power"::text AS "power",
            oi."cylinder"::text AS "cylinder",
            oi."axis",
            o."createdAt" AS "lastPurchaseDate",
            oi."quantity"::int AS "quantity"
     FROM "OrderItem" oi
     JOIN "Order" o ON o."id" = oi."orderId"
     LEFT JOIN "Product" p ON p."id" = oi."productId"
     JOIN "Customer" c ON (
       c."id" = o."userId"
       OR (
         length(regexp_replace(COALESCE(o."customerPhone", ''), '[^0-9]', '', 'g')) >= 6
         AND regexp_replace(regexp_replace(COALESCE(c."phone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '')
           = regexp_replace(regexp_replace(COALESCE(o."customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '')
       )
     )
     WHERE o."orderStatus" IN ('DELIVERED', 'COMPLETED', 'PAID', 'CONFIRMED')
       AND (
         oi."power" IS NOT NULL
         OR oi."cylinder" IS NOT NULL
         OR p."productType" IN ('MEDICAL_CONTACT_LENSES', 'COLORED_CONTACT_LENSES')
         OR p."titleEn" ILIKE '%Lens%'
         OR p."titleEn" ILIKE '%Daily%'
         OR p."titleEn" ILIKE '%Monthly%'
       )
       AND o."createdAt" >= (now() - interval '180 days')
     ORDER BY o."createdAt" DESC
     LIMIT $1`,
    limit * 2
  );

  const qToday = getQatarDateParts();
  const qatarTodayUtcMs = Date.UTC(qToday.year, qToday.month, qToday.day);
  const seenCustomers = new Set<string>();

  const reminders: {
    customerId: string;
    customerName: string;
    customerPhone: string;
    productTitle: string;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
    specDisplay: string;
    lastPurchaseDate: string;
    quantityPurchased: number;
    estimatedSupplyDays: number;
    estimatedRunOutDate: string;
    daysOverdue: number;
    daysRemaining: number;
    isOverdue: boolean;
    statusBadge: string;
  }[] = [];

  for (const r of rows) {
    const custKey = r.customerId.toLowerCase();
    if (seenCustomers.has(custKey)) continue;

    const supplyDaysPerUnit = computeSupplyDaysPerUnit(r.productTitle || '');
    const qty = Math.max(1, Number(r.quantity || 1));
    const totalSupplyDays = Math.max(14, supplyDaysPerUnit * qty);

    const lastQ = getQatarDateParts(new Date(r.lastPurchaseDate));
    const lastDayUtcMs = Date.UTC(lastQ.year, lastQ.month, lastQ.day);
    const runOutUtcMs = lastDayUtcMs + totalSupplyDays * 86400000;
    const daysDiff = Math.floor((qatarTodayUtcMs - runOutUtcMs) / 86400000);

    // Match POS window: due within next 7 days OR overdue up to 60 days
    if (daysDiff >= -7 && daysDiff <= 60) {
      seenCustomers.add(custKey);
      const isOverdue = daysDiff >= 0;
      const daysOverdue = isOverdue ? daysDiff : 0;
      const daysRemaining = isOverdue ? 0 : Math.abs(daysDiff);

      const parts: string[] = [];
      if (r.power) parts.push(`PWR ${r.power}`);
      if (r.cylinder) parts.push(`CYL ${r.cylinder}`);
      if (r.axis !== null && r.axis !== undefined) parts.push(`AX ${r.axis}°`);

      reminders.push({
        customerId: r.customerId,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        productTitle: r.productTitle,
        power: r.power,
        cylinder: r.cylinder,
        axis: r.axis,
        specDisplay: parts.length > 0 ? parts.join(' | ') : 'Standard',
        lastPurchaseDate: new Date(r.lastPurchaseDate).toISOString(),
        quantityPurchased: qty,
        estimatedSupplyDays: totalSupplyDays,
        estimatedRunOutDate: new Date(runOutUtcMs).toISOString(),
        daysOverdue,
        daysRemaining,
        isOverdue,
        statusBadge: isOverdue
          ? daysOverdue === 0
            ? 'DUE TODAY'
            : `${daysOverdue}d OVERDUE`
          : `${daysRemaining}d remaining`,
      });
    }
  }

  reminders.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    if (a.isOverdue) return b.daysOverdue - a.daysOverdue;
    return a.daysRemaining - b.daysRemaining;
  });

  return reminders;
}

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const detailId = searchParams.get('detailId')?.trim();

    if (detailId) {
      const customer = await prisma.customer.findUnique({
        where: { id: detailId },
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          storeCreditQar: true,
          tag: true,
          codRefusalCount: true,
          isCodBlocked: true,
          blockReason: true,
          createdAt: true,
        },
      });
      if (!customer) {
        return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
      }

      const normDigits = normalizePhoneDigits(customer.phone);
      const [rxRows, recentOrdersRaw, countsRows] = await Promise.all([
        prisma.customerRx.findMany({
          where: { customerId: detailId },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        prisma.order.findMany({
          where: {
            OR: [
              { userId: detailId },
              ...(customer.phone ? [{ customerPhone: customer.phone }] : []),
              ...(normDigits.length >= 6 ? [{ customerPhone: { endsWith: normDigits } }] : []),
            ],
            orderStatus: { notIn: ['CANCELLED', 'VOIDED'] },
          },
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            invoice: { select: { id: true, invoiceNumber: true, status: true } },
            items: {
              include: {
                product: {
                  include: {
                    batches: { where: { status: 'ACTIVE', quantity: { gt: 0 } } },
                  },
                },
              },
            },
          },
        }),
        prisma.$queryRawUnsafe<{ ordCnt: bigint; invCnt: bigint; rxCnt: bigint }[]>(
          `SELECT
             (SELECT COUNT(*) FROM "Order" WHERE "userId" = $1 OR ($2 <> '' AND regexp_replace(regexp_replace(COALESCE("customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $2))::bigint AS "ordCnt",
             (SELECT COUNT(*) FROM "Invoice" WHERE ($2 <> '' AND regexp_replace(regexp_replace(COALESCE("customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $2))::bigint AS "invCnt",
             (SELECT COUNT(*) FROM "CustomerRx" WHERE "customerId" = $1)::bigint AS "rxCnt"`,
          detailId,
          normDigits
        ),
      ]);

      const cRow = countsRows[0];
      const historyStats = {
        orderCount: Number(cRow?.ordCnt ?? 0),
        invoiceCount: Number(cRow?.invCnt ?? 0),
        rxCount: Number(cRow?.rxCnt ?? 0),
      };

      const mapOrderItem = (it: (typeof recentOrdersRaw)[number]['items'][number]) => ({
        id: it.id,
        productId: it.productId,
        productTitle: it.product?.titleEn || 'Item',
        power: it.power !== null && it.power !== undefined ? Number(it.power) : null,
        cylinder: it.cylinder !== null && it.cylinder !== undefined ? Number(it.cylinder) : null,
        axis: it.axis ?? null,
        addPower: it.addPower || null,
        isPlano: Boolean(it.isPlano),
        quantity: it.quantity,
        unitPriceQar: Number(it.unitPriceQar || 0),
        totalPriceQar: Number(it.totalPriceQar || 0),
        product: it.product
          ? {
              ...it.product,
              shopifyProductId: it.product.shopifyProductId ? it.product.shopifyProductId.toString() : null,
              basePriceQar: Number(it.product.basePriceQar || 0),
              salePriceQar: it.product.salePriceQar !== null ? Number(it.product.salePriceQar) : null,
              costPriceQar: Number(it.product.costPriceQar || 0),
              batches: (it.product.batches || []).map((b) => ({
                ...b,
                costPriceQar: Number(b.costPriceQar || 0),
              })),
            }
          : null,
      });

      const recentOrder = recentOrdersRaw[0];
      const lastOrderItems = (recentOrder?.items || []).map(mapOrderItem);
      const recentOrders = recentOrdersRaw.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        orderStatus: o.orderStatus,
        paymentStatus: o.paymentStatus,
        paymentMethod: o.paymentMethod,
        orderSource: o.orderSource,
        subtotalQar: Number(o.subtotalQar || 0),
        discountQar: Number(o.discountQar || 0),
        deliveryFeeQar: Number(o.deliveryFeeQar || 0),
        totalQar: Number(o.totalQar || 0),
        createdAt: o.createdAt.toISOString(),
        invoiceNumber: o.invoice?.[0]?.invoiceNumber || null,
        items: o.items.map(mapOrderItem),
      }));

      return NextResponse.json({
        customer: {
          ...customer,
          storeCreditQar: Number(customer.storeCreditQar || 0),
          createdAt: customer.createdAt.toISOString(),
        },
        rxHistory: rxRows.map(mapRxRow),
        lastOrderItems,
        recentOrders,
        historyStats,
      });
    }

    const q = searchParams.get('q')?.trim() || '';
    const includeReorder = searchParams.get('includeReorder') === '1' || searchParams.get('includeReorder') === 'true';
    const digits = normalizePhoneDigits(q);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};
    if (q) {
      where.OR = [
        { phone: { contains: q, mode: 'insensitive' } },
        { fullName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        ...(digits.length >= 6 ? [{ phone: { contains: digits, mode: 'insensitive' } }] : []),
      ];
    }

    const [customers, reorderReminders] = await Promise.all([
      prisma.customer.findMany({
        where,
        take: 5000,
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          storeCreditQar: true,
          tag: true,
          codRefusalCount: true,
          isCodBlocked: true,
          blockReason: true,
          createdAt: true,
        },
      }),
      includeReorder ? fetchReorderReminders(300) : Promise.resolve(undefined),
    ]);

    const formatted = customers.map((c) => ({
      ...c,
      storeCreditQar: Number(c.storeCreditQar || 0),
      createdAt: c.createdAt.toISOString(),
    }));

    return NextResponse.json({
      customers: formatted,
      ...(reorderReminders !== undefined ? { reorderReminders } : {}),
      isAdmin: isAdminRole(auth.session.role),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch customers';
    console.error('Error fetching customers:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const { phone, fullName, email, tag, storeCreditQar, managerPin } = body;

    if (!phone || !String(phone).trim()) {
      return NextResponse.json({ error: 'Phone number is required' }, { status: 400 });
    }

    const cleanPhone = String(phone).trim();
    const cleanDigits = normalizePhoneDigits(cleanPhone);
    const requestedCredit = Math.max(0, Number(storeCreditQar || 0));

    if (requestedCredit > 0 && !isAdminRole(auth.session.role)) {
      if (!managerPin) {
        return NextResponse.json(
          { error: 'Setting initial store credit requires Admin role or Manager PIN', requiresPin: true },
          { status: 403 }
        );
      }
      const ov = await verifyManagerPinOverride(String(managerPin));
      if (!ov.ok) {
        return NextResponse.json({ error: 'Invalid Manager PIN authorization' }, { status: 403 });
      }
    }

    const customer = await prisma.$transaction(async (tx) => {
      // Normalized digit lookup first (matches POS FindByPhoneAsync)
      let existing = await tx.customer.findUnique({ where: { phone: cleanPhone } });
      if (!existing && cleanDigits.length >= 6) {
        const matched = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT "id" FROM "Customer"
           WHERE regexp_replace(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $1
           ORDER BY "createdAt" DESC LIMIT 1`,
          cleanDigits
        );
        if (matched[0]?.id) {
          existing = await tx.customer.findUnique({ where: { id: matched[0].id } });
        }
      }

      if (existing) {
        const nextName =
          fullName && String(fullName).trim() && (!existing.fullName || existing.fullName !== String(fullName).trim())
            ? String(fullName).trim()
            : existing.fullName;
        const nextEmail = email && String(email).trim() ? String(email).trim() : existing.email;
        if (nextName !== existing.fullName || nextEmail !== existing.email) {
          return tx.customer.update({
            where: { id: existing.id },
            data: { fullName: nextName, email: nextEmail, updatedAt: new Date() },
          });
        }
        return existing;
      }

      const cleanTag = ['REGULAR', 'VIP', 'COD_BLOCKED'].includes(String(tag || '').toUpperCase())
        ? String(tag).toUpperCase()
        : 'REGULAR';

      const created = await tx.customer.create({
        data: {
          id: `CUST_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          phone: cleanPhone,
          fullName: fullName && String(fullName).trim() ? String(fullName).trim() : 'Walk-in Customer',
          email: email && String(email).trim() ? String(email).trim() : null,
          tag: cleanTag,
          storeCreditQar: requestedCredit,
          isCodBlocked: cleanTag === 'COD_BLOCKED',
        },
      });

      await writeAuditLog(tx, {
        action: 'CUSTOMER_CREATED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'CUSTOMER',
        entityId: created.id,
        details: `Created customer '${created.fullName}' (${created.phone}, Tag: ${created.tag}, Credit: ${requestedCredit.toFixed(2)} QAR)`,
      });

      return created;
    });

    return NextResponse.json({
      success: true,
      customer: {
        ...customer,
        storeCreditQar: Number(customer.storeCreditQar || 0),
        createdAt: customer.createdAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to create customer';
    console.error('Error creating customer:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const id = String(body.id || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'Customer ID is required' }, { status: 400 });
    }

    const action = String(body.action || 'UPDATE_CUSTOMER').trim().toUpperCase();
    const managerPin = String(body.managerPin || '').trim();
    let operatorName = auth.session.fullName || 'Staff';

    const verifyElevated = async (reason: string) => {
      if (isAdminRole(auth.session.role)) return;
      if (!managerPin) {
        throw new BusinessValidationError(`${reason} requires Admin role or Manager PIN override`, 403);
      }
      const ov = await verifyManagerPinOverride(managerPin);
      if (!ov.ok || !ov.manager) {
        throw new BusinessValidationError('Invalid Manager PIN override', 403);
      }
      operatorName = `${auth.session.fullName} (Approved: ${ov.manager.fullName})`;
    };

    if (action === 'TOGGLE_COD_BLOCK') {
      await verifyElevated('Updating customer COD block status');

      const isCodBlocked = Boolean(body.isCodBlocked);
      const blockReason = isCodBlocked
        ? String(body.blockReason || 'Blocked by Store Admin').trim() || null
        : null;
      const requestedTag = String(body.tag || '').trim().toUpperCase();
      const nextTag = isCodBlocked
        ? 'COD_BLOCKED'
        : requestedTag && requestedTag !== 'COD_BLOCKED'
        ? requestedTag
        : 'REGULAR';

      const updated = await prisma.$transaction(async (tx) => {
        const cur = await tx.customer.findUnique({ where: { id } });
        if (!cur) throw new BusinessValidationError('Customer not found.', 404);

        const res = await tx.customer.update({
          where: { id },
          data: {
            isCodBlocked,
            blockReason,
            tag: cur.tag === 'VIP' && !isCodBlocked ? 'VIP' : nextTag,
            ...(body.resetRefusalCount ? { codRefusalCount: 0 } : {}),
            updatedAt: new Date(),
          },
        });

        await writeAuditLog(tx, {
          action: 'CUSTOMER_TAG_UPDATED',
          userId: auth.session.userId,
          cashierName: operatorName,
          storeId: auth.session.activeStoreId,
          entityType: 'CUSTOMER',
          entityId: id,
          details: `Updated COD Blocked: ${isCodBlocked} (Tag: ${res.tag}, Reason: ${blockReason || 'None'})`,
        });

        return res;
      });

      return NextResponse.json({
        success: true,
        customer: {
          ...updated,
          storeCreditQar: Number(updated.storeCreditQar || 0),
          createdAt: updated.createdAt.toISOString(),
        },
      });
    }

    // Standard UPDATE_CUSTOMER (matching POS CustomersRepo.UpdateCustomerAsync)
    const cleanPhone = String(body.phone || '').trim();
    if (!cleanPhone) {
      return NextResponse.json({ error: 'Customer phone number is required.' }, { status: 400 });
    }
    const newDigits = normalizePhoneDigits(cleanPhone);
    const fullName = body.fullName !== undefined ? String(body.fullName || '').trim() || null : undefined;
    const email = body.email !== undefined ? String(body.email || '').trim() || null : undefined;
    const tagRaw = body.tag !== undefined ? String(body.tag || '').trim().toUpperCase() : undefined;
    const hasCreditChange = body.storeCreditQar !== undefined;
    const requestedCredit = hasCreditChange ? Math.max(0, Number(body.storeCreditQar || 0)) : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRawUnsafe<
        { id: string; phone: string; fullName: string | null; storeCreditQar: string; tag: string; isCodBlocked: boolean }[]
      >(
        `SELECT "id", COALESCE("phone", '') AS "phone", "fullName", COALESCE("storeCreditQar", 0)::text AS "storeCreditQar", COALESCE("tag", 'REGULAR') AS "tag", COALESCE("isCodBlocked", false) AS "isCodBlocked"
         FROM "Customer" WHERE "id" = $1 FOR UPDATE`,
        id
      );

      if (locked.length === 0) {
        throw new BusinessValidationError('Customer not found.', 404);
      }

      const old = locked[0];
      const oldCredit = Number(old.storeCreditQar || 0);

      if (requestedCredit !== undefined && Math.abs(requestedCredit - oldCredit) > 0.005) {
        await verifyElevated('Adjusting customer store credit');
      }

      // Duplicate normalized phone check on OTHER customers
      if (newDigits.length >= 6) {
        const dups = await tx.$queryRawUnsafe<{ ownerName: string }[]>(
          `SELECT COALESCE("fullName", "phone") AS "ownerName"
           FROM "Customer"
           WHERE "id" <> $1
             AND regexp_replace(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $2
           LIMIT 1`,
          id,
          newDigits
        );
        if (dups.length > 0) {
          throw new BusinessValidationError(
            `Phone number '${cleanPhone}' is already registered to another customer ('${dups[0].ownerName}').`,
            409
          );
        }
      }

      // Historical phone-change lock guard (matching POS UpdateCustomerAsync)
      const oldDigits = normalizePhoneDigits(old.phone);
      if (oldDigits && oldDigits !== newDigits) {
        const counts = await tx.$queryRawUnsafe<{ ordCnt: bigint; invCnt: bigint; rxCnt: bigint }[]>(
          `SELECT
             (SELECT COUNT(*) FROM "Order" WHERE "userId" = $1 OR regexp_replace(regexp_replace(COALESCE("customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $2)::bigint AS "ordCnt",
             (SELECT COUNT(*) FROM "Invoice" WHERE regexp_replace(regexp_replace(COALESCE("customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $2)::bigint AS "invCnt",
             (SELECT COUNT(*) FROM "CustomerRx" WHERE "customerId" = $1)::bigint AS "rxCnt"`,
          id,
          oldDigits
        );
        const ordCnt = Number(counts[0]?.ordCnt ?? 0);
        const invCnt = Number(counts[0]?.invCnt ?? 0);
        const rxCnt = Number(counts[0]?.rxCnt ?? 0);
        if (ordCnt > 0 || invCnt > 0 || rxCnt > 0 || oldCredit > 0) {
          throw new BusinessValidationError(
            `Cannot change phone number (${old.phone} -> ${cleanPhone}): customer already has ${ordCnt} order(s), ${invCnt} invoice(s), ${rxCnt} Rx record(s), and ${oldCredit.toFixed(2)} QAR store credit linked to this phone.`,
            409
          );
        }
      }

      const nextTag = tagRaw && ['REGULAR', 'VIP', 'COD_BLOCKED'].includes(tagRaw) ? tagRaw : old.tag;
      const saved = await tx.customer.update({
        where: { id },
        data: {
          phone: cleanPhone,
          ...(fullName !== undefined ? { fullName: fullName || 'Walk-in Customer' } : {}),
          ...(email !== undefined ? { email } : {}),
          tag: nextTag,
          ...(nextTag === 'COD_BLOCKED' ? { isCodBlocked: true } : {}),
          ...(requestedCredit !== undefined ? { storeCreditQar: requestedCredit } : {}),
          updatedAt: new Date(),
        },
      });

      await writeAuditLog(tx, {
        action: 'CUSTOMER_UPDATE',
        userId: auth.session.userId,
        cashierName: operatorName,
        storeId: auth.session.activeStoreId,
        entityType: 'CUSTOMER',
        entityId: id,
        details: `Updated customer '${saved.fullName || saved.phone}' (${saved.phone}, Tag: ${saved.tag}, Credit: ${Number(saved.storeCreditQar).toFixed(2)} QAR)`,
      });

      return saved;
    });

    return NextResponse.json({
      success: true,
      customer: {
        ...updated,
        storeCreditQar: Number(updated.storeCreditQar || 0),
        createdAt: updated.createdAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to update customer';
    console.error('Error updating customer:', error);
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
      return NextResponse.json({ error: 'Customer ID is required' }, { status: 400 });
    }

    let approver = auth.session.fullName || 'Admin';
    if (!isAdminRole(auth.session.role)) {
      if (!managerPin) {
        return NextResponse.json(
          { error: 'Deleting customers requires Admin role or Manager PIN override', requiresPin: true },
          { status: 403 }
        );
      }
      const ov = await verifyManagerPinOverride(managerPin);
      if (!ov.ok || !ov.manager) {
        return NextResponse.json({ error: 'Invalid Manager PIN override' }, { status: 403 });
      }
      approver = `${auth.session.fullName} (Approved: ${ov.manager.fullName})`;
    }

    const deleted = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRawUnsafe<
        { id: string; phone: string; name: string; storeCreditQar: string }[]
      >(
        `SELECT "id", COALESCE("phone", '') AS "phone", COALESCE("fullName", "phone", $1) AS "name", COALESCE("storeCreditQar", 0)::text AS "storeCreditQar"
         FROM "Customer" WHERE "id" = $1 FOR UPDATE`,
        id
      );
      if (locked.length === 0) {
        throw new BusinessValidationError('Customer was not found or already deleted.', 404);
      }

      const cust = locked[0];
      const storeCredit = Number(cust.storeCreditQar || 0);
      if (storeCredit > 0) {
        throw new BusinessValidationError(
          `Cannot delete customer '${cust.name}': customer still has ${storeCredit.toFixed(2)} QAR store credit balance.`,
          409
        );
      }

      const digits = normalizePhoneDigits(cust.phone);
      const counts = await tx.$queryRawUnsafe<{ ordCnt: bigint; invCnt: bigint; rxCnt: bigint }[]>(
        `SELECT
           (SELECT COUNT(*) FROM "Order" WHERE "userId" = $1 OR ($2 <> '' AND regexp_replace(regexp_replace(COALESCE("customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $2))::bigint AS "ordCnt",
           (SELECT COUNT(*) FROM "Invoice" WHERE ($2 <> '' AND regexp_replace(regexp_replace(COALESCE("customerPhone", ''), '[^0-9]', '', 'g'), '^974(?=[0-9]{8}$)', '') = $2))::bigint AS "invCnt",
           (SELECT COUNT(*) FROM "CustomerRx" WHERE "customerId" = $1)::bigint AS "rxCnt"`,
        id,
        digits
      );

      const orderCount = Number(counts[0]?.ordCnt ?? 0);
      const invoiceCount = Number(counts[0]?.invCnt ?? 0);
      const rxCount = Number(counts[0]?.rxCnt ?? 0);

      if (orderCount > 0 || invoiceCount > 0 || rxCount > 0) {
        throw new BusinessValidationError(
          `Cannot delete customer '${cust.name}': linked to ${orderCount} order(s), ${invoiceCount} invoice(s), and ${rxCount} optical prescription record(s).`,
          409
        );
      }

      await tx.customer.delete({ where: { id } });

      await writeAuditLog(tx, {
        action: 'CUSTOMER_DELETE',
        userId: auth.session.userId,
        cashierName: approver,
        storeId: auth.session.activeStoreId,
        entityType: 'CUSTOMER',
        entityId: id,
        details: `Deleted customer '${cust.name}' (${cust.phone})`,
      });

      return cust;
    });

    return NextResponse.json({ success: true, deleted });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to delete customer';
    console.error('Error deleting customer:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
