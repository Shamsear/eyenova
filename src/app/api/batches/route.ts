import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { formatQatarDate } from '@/lib/utils';
import { requireAdmin, requireSession, writeAuditLog } from '@/lib/server-auth';
import {
  BusinessValidationError,
  formatPowerValue,
  resolveActiveStoreId,
  syncProductAndStoreStockFromBatchesInTx,
} from '@/lib/pos-helpers';
import { countBatchLinkedActivity, parseSmartDate } from '@/lib/purchases-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() || '';

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};
    if (q) {
      where.OR = [
        { batchNumber: { contains: q, mode: 'insensitive' } },
        { power: { contains: q, mode: 'insensitive' } },
        { product: { titleEn: { contains: q, mode: 'insensitive' } } },
        { product: { brandName: { contains: q, mode: 'insensitive' } } },
        { product: { sku: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const batches = await prisma.productBatch.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            titleEn: true,
            brandName: true,
            sku: true,
            salePriceQar: true,
            basePriceQar: true,
            costPriceQar: true,
          },
        },
      },
      orderBy: [{ expiryDate: 'asc' }, { quantity: 'desc' }],
      take: 5000,
    });

    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    let healthyCount = 0;
    let warningCount = 0;
    let criticalCount = 0;
    let expiredCount = 0;
    let totalUnits = 0;
    let totalCostValueQar = 0;
    let totalRetailValueQar = 0;

    const formatted = batches.map((b) => {
      let riskStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'EXPIRED' = 'HEALTHY';
      let daysUntilExpiry: number | null = null;
      if (b.expiryDate) {
        const expMs = b.expiryDate.getTime();
        daysUntilExpiry = Math.ceil((expMs - nowMs) / dayMs);
        if (daysUntilExpiry <= 0) {
          riskStatus = 'EXPIRED';
          if (b.quantity > 0) expiredCount++;
        } else if (daysUntilExpiry <= 30) {
          riskStatus = 'CRITICAL';
          if (b.quantity > 0) criticalCount++;
        } else if (daysUntilExpiry <= 90) {
          riskStatus = 'WARNING';
          if (b.quantity > 0) warningCount++;
        } else {
          if (b.quantity > 0) healthyCount++;
        }
      } else {
        if (b.quantity > 0) healthyCount++;
      }

      const qty = Math.max(0, b.quantity || 0);
      const unitCostQar = b.isFoc
        ? 0
        : Number(b.costPriceQar || 0) > 0
        ? Number(b.costPriceQar)
        : Number(b.product?.costPriceQar || 0);
      const retailPriceQar = Number(b.product?.salePriceQar ?? b.product?.basePriceQar ?? 0);

      totalUnits += qty;
      totalCostValueQar += qty * unitCostQar;
      totalRetailValueQar += qty * retailPriceQar;

      let specs = b.power ? `${b.power}` : 'Plano';
      if (b.cylinder) specs += ` / CYL ${b.cylinder}`;
      if (b.axis) specs += ` / AX ${b.axis}°`;

      return {
        id: b.id,
        productId: b.productId,
        sku: b.product?.sku || '',
        brand: b.product?.brandName || 'EyeNova',
        product: b.product?.titleEn || 'Contact Lens',
        batchNo: b.batchNumber,
        mfgDate: b.manufactureDate ? formatQatarDate(b.manufactureDate) : '—',
        mfgDateIso: b.manufactureDate ? b.manufactureDate.toISOString().slice(0, 10) : '',
        expDate: b.expiryDate ? formatQatarDate(b.expiryDate) : 'No Expiry',
        expDateIso: b.expiryDate ? b.expiryDate.toISOString().slice(0, 10) : '',
        daysUntilExpiry,
        status: riskStatus,
        batchStatus: b.status,
        stockQty: b.quantity,
        specs,
        power: b.power || '',
        cylinder: b.cylinder || '',
        axis: b.axis,
        isFoc: b.isFoc,
        unitCostQar,
        retailPriceQar,
        totalCostQar: Math.round(qty * unitCostQar * 100) / 100,
        totalRetailQar: Math.round(qty * retailPriceQar * 100) / 100,
      };
    });

    totalCostValueQar = Math.round(totalCostValueQar * 100) / 100;
    totalRetailValueQar = Math.round(totalRetailValueQar * 100) / 100;
    const totalProfitMarginQar = Math.round((totalRetailValueQar - totalCostValueQar) * 100) / 100;
    const averageMarginPercent =
      totalRetailValueQar > 0
        ? Math.round((totalProfitMarginQar / totalRetailValueQar) * 1000) / 10
        : 0;

    // Fetch Damaged / Write-Offs log separately from active shelf batches
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const woWhere: any = {};
    if (q) {
      woWhere.OR = [
        { power: { contains: q, mode: 'insensitive' } },
        { writtenOffBy: { contains: q, mode: 'insensitive' } },
        { notes: { contains: q, mode: 'insensitive' } },
        { Product: { titleEn: { contains: q, mode: 'insensitive' } } },
        { Product: { brandName: { contains: q, mode: 'insensitive' } } },
        { Product: { sku: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const writeOffRows = await prisma.inventoryWriteOff.findMany({
      where: woWhere,
      include: {
        Product: {
          select: {
            id: true,
            titleEn: true,
            brandName: true,
            sku: true,
          },
        },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });

    const woBatchIds = Array.from(
      new Set(writeOffRows.map((w) => w.batchId).filter((id): id is string => Boolean(id)))
    );
    const woBatches =
      woBatchIds.length > 0
        ? await prisma.productBatch.findMany({
            where: { id: { in: woBatchIds } },
            select: { id: true, batchNumber: true },
          })
        : [];
    const batchNumberById = new Map(woBatches.map((b) => [b.id, b.batchNumber]));

    let damagedTotalUnits = 0;
    let damagedTotalLossQar = 0;

    const writeOffs = writeOffRows.map((w) => {
      const qty = Math.max(0, w.quantity || 0);
      const loss = Number(w.totalLossQar || 0);
      damagedTotalUnits += qty;
      damagedTotalLossQar += loss;

      let specs = w.power ? `${w.power}` : 'Standard';
      if (w.cylinder) specs += ` / CYL ${w.cylinder}`;
      if (w.axis) specs += ` / AX ${w.axis}°`;

      return {
        id: w.id,
        productId: w.productId,
        sku: w.Product?.sku || '',
        brand: w.Product?.brandName || 'EyeNova',
        product: w.Product?.titleEn || w.productId,
        batchId: w.batchId || null,
        batchNo: w.batchId ? batchNumberById.get(w.batchId) || w.batchId : '—',
        specs,
        power: w.power || '',
        cylinder: w.cylinder || '',
        axis: w.axis,
        quantity: qty,
        unitCostQar: Number(w.unitCostQar || 0),
        totalLossQar: Math.round(loss * 100) / 100,
        reason: w.reason,
        writtenOffBy: w.writtenOffBy,
        dateFormatted: formatQatarDate(w.date),
        dateIso: w.date.toISOString(),
        notes: w.notes || '',
      };
    });

    return NextResponse.json({
      batches: formatted,
      kpis: {
        healthyCount,
        warningCount,
        criticalCount,
        expiredCount,
        totalBatchesCount: healthyCount + warningCount + criticalCount + expiredCount,
        totalUnits,
        totalCostValueQar,
        totalRetailValueQar,
        totalProfitMarginQar,
        averageMarginPercent,
      },
      writeOffs,
      damagedKpis: {
        count: writeOffs.length,
        totalUnits: damagedTotalUnits,
        totalLossQar: Math.round(damagedTotalLossQar * 100) / 100,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch batches';
    console.error('Error fetching batches:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const {
      productId,
      productTitle,
      batchNo,
      power,
      specs,
      cylinder,
      axis,
      mfgDate,
      expDate,
      stockQty,
      costPriceQar,
      isFoc,
    } = body;

    if (!batchNo || !String(batchNo).trim()) {
      return NextResponse.json({ error: 'Batch / Lot number is required' }, { status: 400 });
    }

    const expResult = expDate ? parseSmartDate(String(expDate)) : null;
    if (!expResult?.date) {
      return NextResponse.json({ error: 'Valid expiry date is required' }, { status: 400 });
    }
    const mfgResult = mfgDate ? parseSmartDate(String(mfgDate)) : null;
    const parsedExp = expResult.date;
    const parsedMfg = mfgResult?.date || null;

    // Require explicit product match — NEVER fall back silently to an arbitrary product!
    let targetProduct = productId
      ? await prisma.product.findUnique({ where: { id: String(productId) } })
      : null;

    if (!targetProduct && productTitle) {
      const term = String(productTitle).trim();
      targetProduct = await prisma.product.findFirst({
        where: {
          isActive: true,
          OR: [
            { titleEn: { equals: term, mode: 'insensitive' } },
            { sku: { equals: term, mode: 'insensitive' } },
            { titleEn: { contains: term, mode: 'insensitive' } },
          ],
        },
      });
    }

    if (!targetProduct) {
      return NextResponse.json(
        { error: 'Please select an exact valid product from the catalog.' },
        { status: 404 }
      );
    }

    const qty = Math.max(0, parseInt(stockQty || '1', 10) || 1);
    const effFoc = Boolean(isFoc);
    const effCost = effFoc ? 0 : Math.max(0, Number(costPriceQar ?? targetProduct.costPriceQar ?? 0));
    const normPower =
      formatPowerValue(power || specs || null, /plano/i.test(String(power || specs || ''))) ||
      null;
    const normCyl = cylinder ? String(cylinder).trim() || null : null;
    const normAxis = axis !== undefined && axis !== null && String(axis).trim() !== '' ? Number(axis) : null;

    const newBatch = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, auth.session.activeStoreId);
      const created = await tx.productBatch.create({
        data: {
          id: `B-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          productId: targetProduct!.id,
          storeId,
          batchNumber: String(batchNo).trim(),
          quantity: qty,
          manufactureDate: parsedMfg,
          expiryDate: parsedExp,
          power: normPower,
          cylinder: normCyl,
          axis: normAxis,
          costPriceQar: effCost,
          isFoc: effFoc,
          status: 'ACTIVE',
        },
      });

      await syncProductAndStoreStockFromBatchesInTx(tx, targetProduct!.id, storeId);

      await writeAuditLog(tx, {
        action: 'BATCH_ADDED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId,
        entityType: 'BATCH',
        entityId: created.id,
        details: `Registered batch ${created.batchNumber} for '${targetProduct!.titleEn}' (${normPower || 'Standard'}, qty: ${qty})`,
      });

      return created;
    });

    return NextResponse.json({ success: true, batch: newBatch });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to create batch';
    console.error('Error creating batch:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const id = String(body.id || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'Batch ID is required' }, { status: 400 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<
        {
          id: string;
          productId: string;
          storeId: string;
          batchNumber: string;
          costPriceQar: string;
          isFoc: boolean;
          quantity: number;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
        }[]
      >(
        `SELECT "id", "productId", "storeId", "batchNumber", COALESCE("costPriceQar", 0)::text AS "costPriceQar", COALESCE("isFoc", false) AS "isFoc", "quantity", "power", "cylinder", "axis" FROM "ProductBatch" WHERE "id" = $1 FOR UPDATE`,
        id
      );

      if (rows.length === 0) {
        throw new BusinessValidationError('Batch record no longer exists.', 404);
      }

      const old = rows[0];
      const newBatchNum = body.batchNumber ? String(body.batchNumber).trim() : old.batchNumber;
      const newIsFoc = body.isFoc !== undefined ? Boolean(body.isFoc) : old.isFoc;
      const newCost = newIsFoc
        ? 0
        : body.costPriceQar !== undefined
        ? Math.max(0, Number(body.costPriceQar) || 0)
        : Number(old.costPriceQar || 0);
      const newQty =
        body.quantity !== undefined ? Math.max(0, parseInt(body.quantity, 10) || 0) : old.quantity;

      const parsedExpDate =
        body.expiryDate !== undefined
          ? body.expiryDate
            ? parseSmartDate(String(body.expiryDate))?.date
            : null
          : undefined;
      if (body.expiryDate && !parsedExpDate) {
        throw new BusinessValidationError(`Invalid expiry date '${body.expiryDate}'.`, 400);
      }
      const parsedMfgDate =
        body.manufactureDate !== undefined
          ? body.manufactureDate
            ? parseSmartDate(String(body.manufactureDate))?.date
            : null
          : undefined;

      // Exact POS Products.cs historical lock check
      const activity = await countBatchLinkedActivity(tx, old.productId, [old.id]);
      if (activity.salesCount > 0 || activity.writeOffCount > 0) {
        const lotChanged = newBatchNum.toUpperCase() !== old.batchNumber.trim().toUpperCase();
        const costChanged = Math.abs(newCost - Number(old.costPriceQar || 0)) > 0.005;
        const focChanged = newIsFoc !== old.isFoc;
        const qtyChanged = newQty !== old.quantity;

        if (lotChanged || costChanged || focChanged || qtyChanged) {
          throw new BusinessValidationError(
            `Cannot modify lot number, unit cost, FOC status, or quantity for batch '${old.batchNumber}' because it already has ${activity.salesCount} sale(s) and ${activity.writeOffCount} write-off(s). Use Scrap / Write-Off to adjust quantity, or only update expiry/manufacture dates.`,
            409
          );
        }
      }

      const saved = await tx.productBatch.update({
        where: { id: old.id },
        data: {
          batchNumber: newBatchNum,
          costPriceQar: newCost,
          isFoc: newIsFoc,
          quantity: newQty,
          ...(parsedExpDate !== undefined ? { expiryDate: parsedExpDate } : {}),
          ...(parsedMfgDate !== undefined ? { manufactureDate: parsedMfgDate } : {}),
          updatedAt: new Date(),
        },
      });

      await syncProductAndStoreStockFromBatchesInTx(tx, old.productId, old.storeId);

      await writeAuditLog(tx, {
        action: 'BATCH_UPDATED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: old.storeId,
        entityType: 'BATCH',
        entityId: old.id,
        details: `Updated batch '${newBatchNum}' (Qty: ${old.quantity} -> ${newQty}, Cost: ${newCost.toFixed(2)})`,
      });

      return saved;
    });

    return NextResponse.json({ success: true, batch: updated });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to update batch';
    console.error('Error updating batch:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id')?.trim();

    if (!id) {
      return NextResponse.json({ error: 'Batch ID is required' }, { status: 400 });
    }

    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<
        { id: string; productId: string; storeId: string; batchNumber: string; quantity: number }[]
      >(
        `SELECT "id", "productId", "storeId", "batchNumber", COALESCE("quantity", 0) AS "quantity" FROM "ProductBatch" WHERE "id" = $1 FOR UPDATE`,
        id
      );

      if (rows.length === 0) {
        throw new BusinessValidationError('Batch record not found', 404);
      }

      const b = rows[0];
      if (b.quantity > 0) {
        throw new BusinessValidationError(
          `Cannot delete batch '${b.batchNumber}': ${b.quantity} unit(s) remain in stock. Use Scrap / Write-Off instead.`,
          409
        );
      }

      const activity = await countBatchLinkedActivity(tx, b.productId, [b.id]);
      if (activity.salesCount > 0) {
        throw new BusinessValidationError(
          `Cannot delete batch '${b.batchNumber}': ${activity.salesCount} customer sale(s) reference this batch.`,
          409
        );
      }
      if (activity.writeOffCount > 0) {
        throw new BusinessValidationError(
          `Cannot delete batch '${b.batchNumber}': ${activity.writeOffCount} write-off/adjustment record(s) reference this batch.`,
          409
        );
      }

      await tx.productBatch.delete({ where: { id: b.id } });
      await syncProductAndStoreStockFromBatchesInTx(tx, b.productId, b.storeId);

      await writeAuditLog(tx, {
        action: 'BATCH_DELETE',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: b.storeId,
        entityType: 'BATCH',
        entityId: b.id,
        details: `Deleted empty batch '${b.batchNumber}'`,
      });
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to delete batch';
    console.error('Error deleting batch:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
