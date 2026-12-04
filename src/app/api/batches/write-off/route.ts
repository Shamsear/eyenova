import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin, writeAuditLog } from '@/lib/server-auth';
import {
  applyTreasuryMutationInTx,
  BusinessValidationError,
  syncProductAndStoreStockFromBatchesInTx,
} from '@/lib/pos-helpers';
import { syncShopifyInventoryItemQuantity } from '@/lib/shopify';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const batchId = String(body.batchId || '').trim();
    const scrapQty = Math.max(0, parseInt(body.quantity || '0', 10) || 0);
    const rawReason = String(body.reason || 'EXPIRED').trim().toUpperCase();
    const notes = String(body.notes || '').trim();

    if (!batchId || scrapQty <= 0) {
      return NextResponse.json(
        { error: 'Batch ID and positive scrap/write-off quantity are required' },
        { status: 400 }
      );
    }

    const dbWriteoffReason =
      rawReason === 'DAMAGED' || rawReason === 'DAMAGED_LEAKAGE' || rawReason === 'LOST'
        ? 'DAMAGED_LEAKAGE'
        : rawReason === 'DEFECTIVE' || rawReason === 'DEFECTIVE_BATCH'
        ? 'DEFECTIVE_BATCH'
        : 'EXPIRED';

    const result = await prisma.$transaction(async (tx) => {
      const batchRows = await tx.$queryRawUnsafe<
        {
          id: string;
          productId: string;
          storeId: string;
          batchNumber: string;
          quantity: number;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          costPriceQar: string;
          isFoc: boolean;
          shopifyInventoryItemId: string | null;
        }[]
      >(
        `SELECT "id", "productId", "storeId", "batchNumber", COALESCE("quantity", 0) AS "quantity", "power", "cylinder", "axis", COALESCE("costPriceQar", 0)::text AS "costPriceQar", COALESCE("isFoc", false) AS "isFoc", "shopifyInventoryItemId"::text AS "shopifyInventoryItemId" FROM "ProductBatch" WHERE "id" = $1 FOR UPDATE`,
        batchId
      );

      if (batchRows.length === 0) {
        throw new BusinessValidationError('Batch record not found.', 404);
      }

      const b = batchRows[0];
      if (b.quantity <= 0) {
        throw new BusinessValidationError(
          `Batch '${b.batchNumber}' already has 0 units on shelf.`,
          409
        );
      }

      const qtyToDeduct = Math.min(scrapQty, b.quantity);
      const newBatchQty = b.quantity - qtyToDeduct;

      const prod = await tx.product.findUnique({
        where: { id: b.productId },
        select: { id: true, titleEn: true, stockQuantity: true, costPriceQar: true },
      });
      const currentProdQty = prod?.stockQuantity || 0;

      // Keep batch row with WRITTEN_OFF status when depleted so Cardex & Audit preserve lot history
      await tx.productBatch.update({
        where: { id: b.id },
        data: {
          quantity: newBatchQty,
          status: newBatchQty === 0 ? 'WRITTEN_OFF' : 'ACTIVE',
          updatedAt: new Date(),
        },
      });

      const newProdQty = await syncProductAndStoreStockFromBatchesInTx(tx, b.productId, b.storeId);

      const unitCostQar = b.isFoc
        ? 0
        : Number(b.costPriceQar || 0) > 0
        ? Number(b.costPriceQar)
        : Number(prod?.costPriceQar || 0);
      const totalLossQar = Math.round(unitCostQar * qtyToDeduct * 100) / 100;

      // Record InventoryWriteOff (tracks financial write-off loss & powers Cardex WriteOff tab)
      await tx.inventoryWriteOff.create({
        data: {
          id: `WO-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          productId: b.productId,
          batchId: b.id,
          power: b.power,
          cylinder: b.cylinder,
          axis: b.axis,
          quantity: qtyToDeduct,
          unitCostQar,
          totalLossQar,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          reason: dbWriteoffReason as any,
          writtenOffBy: auth.session.fullName || 'Admin',
          date: new Date(),
          notes: notes
            ? `${notes} [Lot: ${b.batchNumber}]`
            : `Scrap/Write-off from Lot ${b.batchNumber}`,
        },
      });

      // Record StockAdjustment so Stock Audit ledger stays synchronized
      await tx.stockAdjustment.create({
        data: {
          id: `ADJ-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          productId: b.productId,
          storeId: b.storeId,
          batchId: b.id,
          systemQty: currentProdQty,
          countedQty: newProdQty,
          deltaQty: -qtyToDeduct,
          reason: rawReason,
          note: `Scrap Write-Off: ${qtyToDeduct} unit(s) batch ${b.batchNumber}. By: ${auth.session.fullName}. ${notes}`.trim(),
        },
      });

      await writeAuditLog(tx, {
        action: 'BATCH_WRITE_OFF',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: b.storeId,
        entityType: 'BATCH',
        entityId: b.id,
        details: `Written off ${qtyToDeduct} unit(s) of ${prod?.titleEn || b.productId} (Lot ${b.batchNumber}, Reason: ${rawReason}, Loss: ${totalLossQar.toFixed(2)} QAR)`,
      });

      if (totalLossQar > 0) {
        await applyTreasuryMutationInTx(tx, {
          txType: 'INVENTORY_WRITEOFF',
          cashDelta: 0,
          bankDelta: 0,
          profitImpactQar: -totalLossQar,
          paymentChannel: 'BANK',
          referenceType: 'INVENTORY_WRITEOFF',
          referenceId: b.id,
          operatorName: auth.session.fullName || 'Admin',
          notes: `Batch Write-Off (${dbWriteoffReason}): ${qtyToDeduct} units = -${totalLossQar.toFixed(2)} QAR`,
        });
      }

      let remainingShopifyInvQty: number | null = null;
      if (b.shopifyInventoryItemId) {
        const shRows = await tx.$queryRawUnsafe<{ total: bigint }[]>(
          `
          SELECT COALESCE(SUM("quantity"), 0)::bigint AS "total"
          FROM "ProductBatch"
          WHERE "shopifyInventoryItemId"::text = $1
            AND ("status" IS NULL OR "status" = 'ACTIVE')
            AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
          `,
          b.shopifyInventoryItemId
        );
        remainingShopifyInvQty = Math.max(0, Number(shRows[0]?.total ?? 0));
      }

      return {
        batchId: b.id,
        batchNumber: b.batchNumber,
        deducted: qtyToDeduct,
        remainingBatchQty: newBatchQty,
        newProductStock: newProdQty,
        totalLossQar,
        shopifyInventoryItemId: b.shopifyInventoryItemId,
        remainingShopifyInvQty,
      };
    });

    if (result.shopifyInventoryItemId && result.remainingShopifyInvQty !== null) {
      syncShopifyInventoryItemQuantity(
        result.shopifyInventoryItemId,
        result.remainingShopifyInvQty
      ).catch(() => {});
    }

    return NextResponse.json({ success: true, ...result });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const message = error instanceof Error ? error.message : 'Batch write-off failed';
    console.error('Error writing off batch:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
