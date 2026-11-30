import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin, requireSession, writeAuditLog } from '@/lib/server-auth';
import { BusinessValidationError, resolveActiveStoreId } from '@/lib/pos-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() || '';
    const category = searchParams.get('category')?.trim() || 'ALL';
    const brand = searchParams.get('brand')?.trim() || '';
    const inStockOnly =
      searchParams.get('inStock') === 'true' || searchParams.get('inStockOnly') === 'true';
    const limit = parseInt(searchParams.get('limit') || '500', 10);
    const page = parseInt(searchParams.get('page') || '1', 10);
    const skip = (page - 1) * limit;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = { isActive: true };

    if (inStockOnly) {
      where.stockQuantity = { gt: 0 };
    }

    if (q) {
      const trimmedQ = q.trim();
      where.OR = [
        { sku: { contains: trimmedQ, mode: 'insensitive' } },
        { barcode: { contains: trimmedQ, mode: 'insensitive' } },
        { titleEn: { contains: trimmedQ, mode: 'insensitive' } },
        { titleAr: { contains: trimmedQ, mode: 'insensitive' } },
        { brandName: { contains: trimmedQ, mode: 'insensitive' } },
        {
          batches: {
            some: {
              power: { contains: trimmedQ, mode: 'insensitive' },
              quantity: { gt: 0 },
            },
          },
        },
      ];
    }

    if (category && category !== 'ALL') {
      where.productType = category;
    }

    if (brand && brand !== 'ALL') {
      where.brandName = { equals: brand, mode: 'insensitive' };
    }

    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        take: limit,
        skip,
        orderBy: [{ stockQuantity: 'desc' }, { titleEn: 'asc' }],
        select: {
          id: true,
          sku: true,
          barcode: true,
          productType: true,
          titleEn: true,
          titleAr: true,
          brandName: true,
          collectionName: true,
          basePriceQar: true,
          salePriceQar: true,
          costPriceQar: true,
          stockQuantity: true,
          minStockAlert: true,
          lensDuration: true,
          packSize: true,
          colorNameEn: true,
          colorHex: true,
          hasPrescription: true,
          hasPlanoOption: true,
          availablePowers: true,
          imageUrl: true,
          power: true,
          cylinder: true,
          axis: true,
          addPower: true,
          baseCurve: true,
          diameter: true,
          waterContent: true,
          material: true,
          replacementSchedule: true,
          powerPriceTiers: true,
          batches: {
            where: { quantity: { gt: 0 } },
            select: {
              id: true,
              batchNumber: true,
              power: true,
              cylinder: true,
              axis: true,
              addPower: true,
              quantity: true,
              costPriceQar: true,
              isFoc: true,
              manufactureDate: true,
              expiryDate: true,
              status: true,
            },
            orderBy: { expiryDate: 'asc' },
            take: 1000,
          },
        },
      }),
      prisma.product.count({ where }),
    ]);

    const nowMs = Date.now();
    const ninetyDaysMs = nowMs + 90 * 24 * 60 * 60 * 1000;

    const formatted = products.map((p) => {
      let powers: string[] = [];
      if (Array.isArray(p.availablePowers)) {
        powers = p.availablePowers as string[];
      } else if (typeof p.availablePowers === 'string') {
        try {
          powers = JSON.parse(p.availablePowers);
        } catch {
          powers = [];
        }
      }

      const pType = p.productType || '';
      const isContactLens = pType.includes('CONTACT_LENSES') || pType.includes('LENS');

      const firstBatchWithPower = p.batches?.find((b) => b.power);
      const activePower =
        p.power !== null && p.power !== undefined
          ? String(p.power)
          : firstBatchWithPower?.power || (p.hasPlanoOption ? '0.00' : powers[0] || null);

      const activeCyl =
        p.cylinder !== null && p.cylinder !== undefined
          ? String(p.cylinder)
          : p.batches?.find((b) => b.cylinder)?.cylinder || null;

      const activeAxis =
        p.axis !== null && p.axis !== undefined
          ? p.axis
          : p.batches?.find((b) => b.axis)?.axis || null;

      const activeAdd = p.addPower || p.batches?.find((b) => b.addPower)?.addPower || null;

      let expiredBatchCount = 0;
      let expiringSoonBatchCount = 0;
      for (const b of p.batches || []) {
        if (b.expiryDate) {
          const expMs = b.expiryDate.getTime();
          if (expMs < nowMs) expiredBatchCount++;
          else if (expMs <= ninetyDaysMs) expiringSoonBatchCount++;
        }
      }

      return {
        ...p,
        power: activePower,
        cylinder: activeCyl,
        axis: activeAxis,
        addPower: activeAdd,
        batches: (p.batches || []).map((b) => ({
          ...b,
          costPriceQar: Number(b.costPriceQar || 0),
          manufactureDate: b.manufactureDate ? b.manufactureDate.toISOString() : null,
          expiryDate: b.expiryDate ? b.expiryDate.toISOString() : null,
        })),
        imageUrl: p.imageUrl || null,
        basePriceQar: Number(p.basePriceQar || 0),
        salePriceQar: p.salePriceQar !== null ? Number(p.salePriceQar) : null,
        costPriceQar: Number(p.costPriceQar || 0),
        availablePowers: powers,
        requiresOpticalSpecs: isContactLens || pType === 'SPECTACLES',
        expiredBatchCount,
        expiringSoonBatchCount,
      };
    });

    return NextResponse.json({
      products: formatted,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch products';
    console.error('Error fetching products:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const {
      id,
      titleEn,
      titleAr,
      brandName,
      productType,
      sku,
      barcode,
      imageUrl,
      salePriceQar,
      basePriceQar,
      costPriceQar,
      stockQuantity,
      minStockAlert,
      baseCurve,
      diameter,
      waterContent,
      material,
      replacementSchedule,
      isActive,
      powerPriceTiers,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const existingRows = await tx.$queryRawUnsafe<
        { id: string; sku: string; titleEn: string; stockQuantity: number }[]
      >(
        `SELECT "id", "sku", "titleEn", "stockQuantity" FROM "Product" WHERE "id" = $1 FOR UPDATE`,
        id
      );
      if (existingRows.length === 0) {
        throw new BusinessValidationError('Product not found.', 404);
      }
      const existing = existingRows[0];

      // SKU historical guard (cannot change SKU if sales/PO/inbound history exists)
      const nextSku = sku !== undefined ? String(sku).trim() : existing.sku;
      if (nextSku && nextSku !== existing.sku) {
        const dup = await tx.product.findFirst({
          where: { sku: { equals: nextSku, mode: 'insensitive' }, id: { not: id } },
          select: { titleEn: true },
        });
        if (dup) {
          throw new BusinessValidationError(
            `SKU '${nextSku}' is already used by product '${dup.titleEn}'.`,
            409
          );
        }

        const [oi, poi, spi] = await Promise.all([
          tx.orderItem.count({ where: { productId: id } }),
          tx.purchaseOrderItem.count({ where: { productId: id } }),
          tx.supplierPurchaseItem.count({ where: { productId: id } }),
        ]);
        if (oi + poi + spi > 0) {
          throw new BusinessValidationError(
            `Cannot change SKU from '${existing.sku}' to '${nextSku}': ${oi} sale(s), ${poi} PO(s), and ${spi} inbound shipment(s) reference this SKU.`,
            409
          );
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = {};
      if (titleEn !== undefined) data.titleEn = String(titleEn).trim();
      if (titleAr !== undefined) data.titleAr = titleAr ? String(titleAr).trim() : null;
      if (brandName !== undefined) data.brandName = brandName ? String(brandName).trim() : null;
      if (productType !== undefined) data.productType = productType;
      if (sku !== undefined) data.sku = nextSku;
      if (barcode !== undefined) data.barcode = barcode ? String(barcode).trim() : null;
      if (imageUrl !== undefined) data.imageUrl = imageUrl;
      if (salePriceQar !== undefined) data.salePriceQar = Math.max(0, parseFloat(salePriceQar) || 0);
      if (basePriceQar !== undefined) data.basePriceQar = Math.max(0, parseFloat(basePriceQar) || 0);
      if (costPriceQar !== undefined) data.costPriceQar = Math.max(0, parseFloat(costPriceQar) || 0);
      if (minStockAlert !== undefined) data.minStockAlert = Math.max(0, parseInt(minStockAlert, 10) || 3);
      if (baseCurve !== undefined) data.baseCurve = baseCurve ? parseFloat(baseCurve) : null;
      if (diameter !== undefined) data.diameter = diameter ? parseFloat(diameter) : null;
      if (waterContent !== undefined) data.waterContent = waterContent ? String(waterContent).trim() : null;
      if (material !== undefined) data.material = material ? String(material).trim() : null;
      if (replacementSchedule !== undefined)
        data.replacementSchedule = replacementSchedule ? String(replacementSchedule).trim() : null;
      if (isActive !== undefined) data.isActive = Boolean(isActive);
      if (powerPriceTiers !== undefined) {
        data.powerPriceTiers = Array.isArray(powerPriceTiers) ? powerPriceTiers : [];
      }

      const activeBatchCount = await tx.productBatch.count({
        where: { productId: id, quantity: { gt: 0 } },
      });
      const allBatchCount = await tx.productBatch.count({ where: { productId: id } });
      if (activeBatchCount > 0 || allBatchCount > 0) {
        const batchSum = await tx.productBatch.aggregate({
          where: { productId: id, quantity: { gt: 0 } },
          _sum: { quantity: true },
        });
        data.stockQuantity = batchSum._sum.quantity || 0;
      } else if (stockQuantity !== undefined) {
        data.stockQuantity = Math.max(0, parseInt(stockQuantity, 10) || 0);
      }

      const saved = await tx.product.update({
        where: { id },
        data,
      });

      if (data.stockQuantity !== undefined) {
        const activeStoreId = await resolveActiveStoreId(tx, auth.session.activeStoreId);
        const updatedCount = await tx.storeStock.updateMany({
          where: { productId: id },
          data: { stockQuantity: data.stockQuantity },
        });
        if (updatedCount.count === 0) {
          await tx.storeStock.create({
            data: {
              storeId: activeStoreId,
              productId: id,
              stockQuantity: data.stockQuantity,
              minStockAlert: data.minStockAlert ?? 3,
            },
          });
        }
      }

      await writeAuditLog(tx, {
        action: 'PRODUCT_UPDATED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'PRODUCT',
        entityId: saved.id,
        details: `Updated product '${saved.titleEn}' (SKU: ${saved.sku}, Stock: ${saved.stockQuantity}, Cost: ${Number(saved.costPriceQar).toFixed(2)}, Retail: ${Number(saved.salePriceQar).toFixed(2)})`,
      });

      return saved;
    });

    return NextResponse.json({
      success: true,
      product: {
        ...updated,
        basePriceQar: Number(updated.basePriceQar),
        salePriceQar: Number(updated.salePriceQar),
        costPriceQar: Number(updated.costPriceQar),
      },
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to update product';
    console.error('Error updating product:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const {
      titleEn,
      titleAr,
      brandName,
      productType = 'COLORED_CONTACT_LENSES',
      sku,
      barcode,
      imageUrl,
      salePriceQar = 0,
      basePriceQar = 0,
      costPriceQar = 0,
      stockQuantity = 0,
      minStockAlert = 3,
      baseCurve,
      diameter,
      waterContent,
      material,
      replacementSchedule,
    } = body;

    if (!titleEn || !String(titleEn).trim()) {
      return NextResponse.json({ error: 'Product title (English) is required' }, { status: 400 });
    }

    const finalSku = sku && String(sku).trim() ? String(sku).trim() : `EYE-${Date.now()}`;

    const created = await prisma.$transaction(async (tx) => {
      const dup = await tx.product.findFirst({
        where: { sku: { equals: finalSku, mode: 'insensitive' } },
        select: { titleEn: true },
      });
      if (dup) {
        throw new BusinessValidationError(
          `SKU '${finalSku}' already exists on '${dup.titleEn}'.`,
          409
        );
      }

      const initQty = Math.max(0, parseInt(stockQuantity, 10) || 0);
      const minAlert = Math.max(0, parseInt(minStockAlert, 10) || 3);
      const activeStoreId = await resolveActiveStoreId(tx, auth.session.activeStoreId);

      const p = await tx.product.create({
        data: {
          id: `PROD-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          sku: finalSku,
          barcode: barcode ? String(barcode).trim() : finalSku,
          titleEn: String(titleEn).trim(),
          titleAr: titleAr ? String(titleAr).trim() : null,
          brandName: brandName ? String(brandName).trim() : 'EyeNova',
          productType,
          salePriceQar: Math.max(0, parseFloat(salePriceQar) || 0),
          basePriceQar: Math.max(0, parseFloat(basePriceQar || salePriceQar) || 0),
          costPriceQar: Math.max(0, parseFloat(costPriceQar) || 0),
          stockQuantity: initQty,
          minStockAlert: minAlert,
          imageUrl: imageUrl || null,
          baseCurve: baseCurve ? parseFloat(baseCurve) : null,
          diameter: diameter ? parseFloat(diameter) : null,
          waterContent: waterContent ? String(waterContent).trim() : null,
          material: material ? String(material).trim() : null,
          replacementSchedule: replacementSchedule ? String(replacementSchedule).trim() : null,
          isActive: true,
        },
      });

      await tx.storeStock.create({
        data: {
          storeId: activeStoreId,
          productId: p.id,
          stockQuantity: initQty,
          minStockAlert: minAlert,
        },
      });

      await writeAuditLog(tx, {
        action: 'PRODUCT_CREATED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: activeStoreId,
        entityType: 'PRODUCT',
        entityId: p.id,
        details: `Created product '${p.titleEn}' (SKU: ${p.sku}, Retail: ${Number(p.salePriceQar).toFixed(2)}, Cost: ${Number(p.costPriceQar).toFixed(2)})`,
      });

      return p;
    });

    return NextResponse.json({ success: true, product: created });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to create product';
    console.error('Error creating product:', error);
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
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    const deletedInfo = await prisma.$transaction(async (tx) => {
      const prodRows = await tx.$queryRawUnsafe<
        { id: string; titleEn: string; sku: string; stockQuantity: number }[]
      >(
        `SELECT "id", COALESCE("titleEn", "id") AS "titleEn", COALESCE("sku", '') AS "sku", COALESCE("stockQuantity", 0) AS "stockQuantity" FROM "Product" WHERE "id" = $1 FOR UPDATE`,
        id
      );

      if (prodRows.length === 0) {
        throw new BusinessValidationError('Product not found.', 404);
      }

      const prod = prodRows[0];
      const batchAgg = await tx.productBatch.aggregate({
        where: { productId: id, quantity: { gt: 0 } },
        _sum: { quantity: true },
      });
      const batchUnits = Number(batchAgg._sum.quantity || 0);

      if (prod.stockQuantity > 0 || batchUnits > 0) {
        throw new BusinessValidationError(
          `Cannot delete product '${prod.titleEn}' (SKU: ${prod.sku}): ${Math.max(prod.stockQuantity, batchUnits)} unit(s) remain in stock. Deplete or write off inventory first.`,
          409
        );
      }

      // Check all 8 historical POS transaction tables (exact POS DeleteProductAsync parity)
      const [oiCnt, poiCnt, spiCnt, oriCnt, sriCnt, adjCnt, woCnt, xferCnt] = await Promise.all([
        tx.orderItem.count({ where: { productId: id } }),
        tx.purchaseOrderItem.count({ where: { productId: id } }),
        tx.supplierPurchaseItem.count({ where: { productId: id } }),
        tx.orderReturnItem.count({ where: { productId: id } }),
        tx.supplierReturnItem.count({ where: { productId: id } }),
        tx.stockAdjustment.count({ where: { productId: id } }),
        tx.inventoryWriteOff.count({ where: { productId: id } }),
        tx.stockTransferItem.count({ where: { productId: id } }),
      ]);

      if (oiCnt + poiCnt + spiCnt + oriCnt + sriCnt + adjCnt + woCnt + xferCnt > 0) {
        throw new BusinessValidationError(
          `Cannot delete product '${prod.titleEn}' (SKU: ${prod.sku}): referenced by ${oiCnt} sale line(s), ${poiCnt} PO line(s), ${spiCnt} inbound shipment line(s), ${oriCnt + sriCnt} return(s), ${adjCnt + woCnt} adjustment/write-off(s), and ${xferCnt} transfer(s).`,
          409
        );
      }

      await tx.productBatch.deleteMany({ where: { productId: id } });
      await tx.storeStock.deleteMany({ where: { productId: id } });
      await tx.productImage.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });

      await writeAuditLog(tx, {
        action: 'PRODUCT_DELETE',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'PRODUCT',
        entityId: id,
        details: `Permanently deleted product '${prod.titleEn}' (SKU: ${prod.sku})`,
      });

      return prod;
    });

    return NextResponse.json({ success: true, deleted: deletedInfo });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Failed to delete product';
    console.error('Error deleting product:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
