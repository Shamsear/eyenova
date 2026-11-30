import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import {
  requireSession,
  verifyManagerPinOverride,
  writeAuditLog,
} from '@/lib/server-auth';
import { BusinessValidationError, resolveActiveStoreId } from '@/lib/pos-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const mode = (searchParams.get('mode') || 'SHEET').toUpperCase();
    const q = searchParams.get('q')?.trim() || '';

    if (mode === 'HISTORY') {
      const historyRows = await prisma.stockAdjustment.findMany({
        orderBy: { createdAt: 'desc' },
        take: 2000,
      });
      const prodIds = Array.from(new Set(historyRows.map((h) => h.productId)));
      const prods = await prisma.product.findMany({
        where: { id: { in: prodIds } },
        select: { id: true, titleEn: true, sku: true, brandName: true },
      });
      const prodMap = new Map(prods.map((p) => [p.id, p]));

      return NextResponse.json({
        history: historyRows.map((h) => {
          const p = prodMap.get(h.productId);
          return {
            id: h.id,
            productId: h.productId,
            title: p?.titleEn || 'Unknown Product',
            sku: p?.sku || '—',
            brand: p?.brandName || '',
            systemQty: h.systemQty,
            countedQty: h.countedQty,
            deltaQty: h.deltaQty,
            reason: h.reason,
            note: h.note || '',
            createdAt: h.createdAt.toISOString(),
          };
        }),
      });
    }

    if (mode === 'SEARCH') {
      const prods = await prisma.product.findMany({
        where: {
          isActive: true,
          ...(q
            ? {
                OR: [
                  { titleEn: { contains: q, mode: 'insensitive' } },
                  { sku: { contains: q, mode: 'insensitive' } },
                  { barcode: { contains: q, mode: 'insensitive' } },
                  { brandName: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          titleEn: true,
          sku: true,
          barcode: true,
          brandName: true,
          stockQuantity: true,
          minStockAlert: true,
        },
        orderBy: { titleEn: 'asc' },
        take: 30,
      });
      return NextResponse.json({
        results: prods.map((p) => ({
          id: p.id,
          name: p.titleEn,
          sku: p.sku || p.barcode || 'NO-SKU',
          barcode: p.barcode || '',
          brandName: p.brandName || 'EyeNova',
          systemQty: p.stockQuantity,
          countedQty: p.stockQuantity,
          delta: 0,
        })),
      });
    }

    // SHEET | STORE | LOW_STOCK
    const allProds = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        id: true,
        titleEn: true,
        sku: true,
        barcode: true,
        brandName: true,
        stockQuantity: true,
        minStockAlert: true,
      },
      orderBy: [{ stockQuantity: 'desc' }, { titleEn: 'asc' }],
      take: 500,
    });

    const filtered =
      mode === 'LOW_STOCK'
        ? allProds.filter((p) => p.stockQuantity <= (p.minStockAlert ?? 3))
        : allProds;

    return NextResponse.json({
      sheet: filtered.map((p) => ({
        id: p.id,
        name: p.titleEn,
        sku: p.sku || p.barcode || 'NO-SKU',
        barcode: p.barcode || '',
        brandName: p.brandName || 'EyeNova',
        systemQty: p.stockQuantity,
        countedQty: p.stockQuantity,
        delta: 0,
        reason: 'STOCK_COUNT',
        note: '',
      })),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch stock audit data';
    console.error('Error fetching stock audit sheet:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const adjustments: {
      id: string;
      name?: string;
      countedQty: number;
      reason?: string;
      note?: string;
    }[] = Array.isArray(body.adjustments) ? body.adjustments : [];

    if (adjustments.length === 0) {
      return NextResponse.json(
        { error: 'The count sheet is empty — add products first.' },
        { status: 400 }
      );
    }

    const seen = new Set<string>();
    for (const line of adjustments) {
      if (!line.id) {
        return NextResponse.json({ error: 'Invalid product ID in count sheet' }, { status: 400 });
      }
      if (Number(line.countedQty) < 0 || !Number.isFinite(Number(line.countedQty))) {
        return NextResponse.json(
          { error: `Counted quantity for '${line.name || line.id}' cannot be negative` },
          { status: 400 }
        );
      }
      if (seen.has(line.id)) {
        return NextResponse.json(
          { error: 'A product appears more than once on the count sheet' },
          { status: 400 }
        );
      }
      seen.add(line.id);
    }

    let approverName = auth.session.fullName || 'Staff';
    if (!isAdminRole(auth.session.role)) {
      const pin = String(body.managerPin || '').trim();
      if (!pin) {
        return NextResponse.json(
          { error: 'Manager or Admin PIN is required to commit a physical stock count', requiresPin: true },
          { status: 403 }
        );
      }
      const ov = await verifyManagerPinOverride(pin);
      if (!ov.ok || !ov.manager) {
        return NextResponse.json({ error: 'Invalid Manager PIN override' }, { status: 403 });
      }
      approverName = `${auth.session.fullName} (Verified by ${ov.manager.fullName})`;
    }

    const summary = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);
      const ids = adjustments.map((a) => a.id);

      const lockedProducts = await tx.$queryRawUnsafe<
        { id: string; titleEn: string; stockQuantity: number }[]
      >(
        `SELECT "id", "titleEn", "stockQuantity" FROM "Product" WHERE "id" = ANY($1::text[]) FOR UPDATE`,
        ids
      );
      const liveMap = new Map(lockedProducts.map((p) => [p.id, p]));

      let adjustedCount = 0;
      let totalDelta = 0;

      for (const line of adjustments) {
        const prod = liveMap.get(line.id);
        if (!prod) {
          throw new BusinessValidationError(
            `Product '${line.name || line.id}' no longer exists in catalog.`,
            404
          );
        }

        const systemQty = prod.stockQuantity;
        const countedQty = Math.round(Number(line.countedQty));
        const delta = countedQty - systemQty;
        const reason = String(line.reason || 'STOCK_COUNT').trim() || 'STOCK_COUNT';
        const customNote = line.note ? String(line.note).trim() : '';

        if (delta !== 0) {
          adjustedCount++;
          await tx.product.update({
            where: { id: prod.id },
            data: { stockQuantity: countedQty, updatedAt: new Date() },
          });

          const updStore = await tx.storeStock.updateMany({
            where: { productId: prod.id, storeId },
            data: { stockQuantity: countedQty },
          });
          if (updStore.count === 0) {
            await tx.storeStock.create({
              data: { storeId, productId: prod.id, stockQuantity: countedQty },
            });
          }
        }

        // Record EVERY counted line (including delta === 0, matching POS StockRepo.ApplyCountAsync)
        await tx.stockAdjustment.create({
          data: {
            id: `ADJ-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
            productId: prod.id,
            storeId,
            systemQty,
            countedQty,
            deltaQty: delta,
            reason,
            note: customNote
              ? `${customNote} (Audit by ${approverName})`
              : `Physical Audit by ${approverName} (System: ${systemQty}, Counted: ${countedQty})`,
          },
        });

        totalDelta += delta;
      }

      await writeAuditLog(tx, {
        action: 'PHYSICAL_STOCK_AUDIT',
        userId: auth.session.userId,
        cashierName: approverName,
        storeId,
        entityType: 'STOCK_AUDIT',
        entityId: storeId,
        details: `Committed ${adjustments.length} count line(s): ${adjustedCount} adjusted, net variance ${totalDelta >= 0 ? `+${totalDelta}` : totalDelta}`,
      });

      return { linesApplied: adjustments.length, adjustedCount, totalDelta };
    });

    return NextResponse.json({
      success: true,
      ...summary,
      message: `Committed ${summary.linesApplied} count line(s) (${summary.adjustedCount} variance adjusted, net Δ ${summary.totalDelta}).`,
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to commit stock count';
    console.error('Error committing stock count:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
