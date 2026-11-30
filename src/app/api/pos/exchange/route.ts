import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { requireSession, writeAuditLog } from '@/lib/server-auth';
import {
  allocateAndDeductFefoBatchesInTx,
  BusinessValidationError,
  cleanOptStr,
  formatPowerValue,
  getAvailableOpticalStockInTx,
  nextSequentialNumber,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const originalRef = cleanOptStr(body?.originalRef) || '';
    const productId = cleanOptStr(body?.productId);
    const returnedPowerRaw = cleanOptStr(body?.returnedPower);
    const returnedCylRaw = cleanOptStr(body?.returnedCyl);
    const returnedAxis = body?.returnedAxis !== undefined && body?.returnedAxis !== null && body?.returnedAxis !== ''
      ? parseInt(String(body.returnedAxis), 10)
      : null;
    const replacementPowerRaw = cleanOptStr(body?.replacementPower);
    const replacementCylRaw = cleanOptStr(body?.replacementCyl);
    const replacementAxis = body?.replacementAxis !== undefined && body?.replacementAxis !== null && body?.replacementAxis !== ''
      ? parseInt(String(body.replacementAxis), 10)
      : null;
    const quantity = parseInt(String(body?.quantity ?? 1), 10);
    const reason = cleanOptStr(body?.reason) || 'Unopened sealed box power exchange';
    const requestedStoreId = cleanOptStr(body?.storeId) || auth.session.activeStoreId;

    if (!productId) {
      return NextResponse.json({ error: 'Please select a contact lens product to exchange.' }, { status: 400 });
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return NextResponse.json({ error: 'Exchange quantity must be at least 1.' }, { status: 400 });
    }
    if (!returnedPowerRaw || !replacementPowerRaw) {
      return NextResponse.json(
        { error: 'Both returned power and replacement power must be specified.' },
        { status: 400 }
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, requestedStoreId);
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { id: true, titleEn: true, costPriceQar: true },
      });
      if (!product) {
        throw new BusinessValidationError('Selected product no longer exists.');
      }

      // 1. Resolve optional original Order/Invoice reference
      let linkedOrder: { id: string; orderNumber: string } | null = null;
      if (originalRef) {
        const orderMatches = await tx.$queryRawUnsafe<{ id: string; orderNumber: string }[]>(
          `
          SELECT o."id", o."orderNumber"
          FROM "Order" o
          WHERE o."id" = $1 OR UPPER(o."orderNumber") = UPPER($1)
          UNION ALL
          SELECT o."id", o."orderNumber"
          FROM "Invoice" i
          JOIN "Order" o ON o."id" = i."orderId"
          WHERE i."id" = $1 OR UPPER(i."invoiceNumber") = UPPER($1)
          LIMIT 1
          `,
          originalRef
        );
        if (orderMatches.length > 0) {
          linkedOrder = orderMatches[0];
        }
      }

      const retPower = formatPowerValue(returnedPowerRaw, false) || returnedPowerRaw;
      const repPower = formatPowerValue(replacementPowerRaw, false) || replacementPowerRaw;
      const retCyl = returnedCylRaw ? formatPowerValue(returnedCylRaw, false) : null;
      const repCyl = replacementCylRaw ? formatPowerValue(replacementCylRaw, false) : null;

      // 2. Validate replacement power stock
      const stockCheck = await getAvailableOpticalStockInTx(tx, {
        productId,
        isContactLensOrder: true,
        isPlano: repPower === 'Plano (0.00)',
        power: repPower,
        cylinder: repCyl,
        axis: Number.isFinite(replacementAxis ?? NaN) ? replacementAxis : null,
      });

      if (stockCheck.available < quantity) {
        throw new BusinessValidationError(
          `Insufficient stock for replacement ${product.titleEn} PWR ${repPower}: ${stockCheck.available} available, ${quantity} requested.`
        );
      }

      // 3. Deduct replacement batch(es) in FEFO order
      const deducted = await allocateAndDeductFefoBatchesInTx(tx, {
        productId,
        storeId,
        quantity,
        isContactLensOrder: true,
        isPlano: repPower === 'Plano (0.00)',
        power: repPower,
        cylinder: repCyl,
        axis: Number.isFinite(replacementAxis ?? NaN) ? replacementAxis : null,
        fallbackCostPriceQar: Number(product.costPriceQar || 0),
      });

      if (deducted.totalAllocated < quantity) {
        throw new BusinessValidationError(
          `Could not allocate full replacement quantity (${deducted.totalAllocated}/${quantity}) from shelf batches.`
        );
      }

      // 4. Restock returned sealed box into matching batch or RESTOCK batch
      const restockedBatchId = await restoreStockInTx(tx, {
        productId,
        storeId,
        quantity,
        power: retPower,
        cylinder: retCyl,
        axis: Number.isFinite(returnedAxis ?? NaN) ? returnedAxis : null,
        costPriceQar: deducted.costPriceQar,
        isFoc: deducted.isFoc,
        restockBatchPrefix: 'RESTOCK',
      });

      // 5. Generate EXC-YYYY-NNNNN
      const qYear = parseInt(
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric' }).format(new Date()),
        10
      );
      const exchangeId = await nextSequentialNumber(tx, 'exchange_seq', 'EXC', qYear, 5);

      // 6. Insert OrderReturn if linked to an order
      if (linkedOrder) {
        await tx.$executeRawUnsafe(
          `
          INSERT INTO "OrderReturn"
            ("id", "returnNum", "orderId", "storeId", "reason", "customReason", "status", "refundAmount", "notes", "processedBy", "createdAt", "updatedAt")
          VALUES ($1, $2, $3, $4, 'CUSTOMER_EXCHANGE', $5, 'COMPLETED', 0.00, $6, $7, now(), now())
          `,
          crypto.randomUUID(),
          exchangeId,
          linkedOrder.id,
          storeId,
          `Optical Power Exchange: ${retPower} -> ${repPower}`,
          reason,
          auth.session.fullName
        );
      }

      // 7. Zero-cash FinancialAuditLedger note matching POS ExchangePowerAsync
      const trRows = await tx.$queryRawUnsafe<
        { balanceQar: string; cashBalanceQar: string; bankBalanceQar: string }[]
      >(
        `SELECT COALESCE("balanceQar", 0)::text AS "balanceQar", COALESCE("cashBalanceQar", 0)::text AS "cashBalanceQar", COALESCE("bankBalanceQar", 0)::text AS "bankBalanceQar" FROM "CompanyTreasury" WHERE "id" = 'COMPANY_MAIN'`
      );
      const curTotal = Number(trRows[0]?.balanceQar || 0);
      const curCash = Number(trRows[0]?.cashBalanceQar || 0);
      const curBank = Number(trRows[0]?.bankBalanceQar || 0);

      await tx.$executeRawUnsafe(
        `
        INSERT INTO "FinancialAuditLedger"
          ("id", "timestamp", "txType", "amountQar", "balanceBeforeQar", "balanceAfterQar", "profitImpactQar",
           "paymentChannel", "cashAmountQar", "bankAmountQar", "cashBalanceAfterQar", "bankBalanceAfterQar",
           "referenceType", "referenceId", "operatorName", "notes")
        VALUES ($1, now(), 'MANUAL_ADJUSTMENT'::"FinancialTxType", 0.00, $2, $2, 0.00,
                'EXCHANGE', 0.00, 0.00, $3, $4,
                'EXCHANGE', $5, $6, $7)
        `,
        crypto.randomUUID(),
        curTotal,
        curCash,
        curBank,
        exchangeId,
        auth.session.fullName,
        `POWER_EXCHANGE: Swap ${quantity}x ${product.titleEn} (Returned: ${retPower} -> Issued: ${repPower}). Ref: ${exchangeId}${linkedOrder ? ` (Orig: ${linkedOrder.orderNumber})` : ''}. Reason: ${reason}`
      );

      // 8. StockAdjustment trail (rebalance out & in)
      await tx.stockAdjustment.createMany({
        data: [
          {
            id: crypto.randomUUID(),
            productId,
            storeId,
            batchId: deducted.batchId,
            systemQty: stockCheck.available,
            countedQty: stockCheck.available - quantity,
            deltaQty: -quantity,
            reason: 'POWER_EXCHANGE_OUT',
            note: `${exchangeId}: Issued replacement ${repPower} (${quantity}x) by ${auth.session.fullName}`,
          },
          {
            id: crypto.randomUUID(),
            productId,
            storeId,
            batchId: restockedBatchId,
            systemQty: 0,
            countedQty: quantity,
            deltaQty: quantity,
            reason: 'POWER_EXCHANGE_IN',
            note: `${exchangeId}: Returned sealed box ${retPower} (${quantity}x) by ${auth.session.fullName}`,
          },
        ],
      });

      await writeAuditLog(tx, {
        action: 'POWER_EXCHANGE',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId,
        entityType: 'OrderReturn',
        entityId: exchangeId,
        details: `Power exchange ${exchangeId}: ${quantity}x ${product.titleEn} (${retPower} -> ${repPower})`,
      });

      return {
        exchangeId,
        productTitle: product.titleEn,
        quantity,
        returnedPower: retPower,
        replacementPower: repPower,
        linkedOrderNumber: linkedOrder?.orderNumber || null,
        deductedBatchId: deducted.batchId,
        restockedBatchId,
      };
    });

    return NextResponse.json({
      success: true,
      message: `Power exchange completed. Slip: ${result.exchangeId}`,
      ...result,
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : 'Power exchange failed';
    console.error('POS Exchange Error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
