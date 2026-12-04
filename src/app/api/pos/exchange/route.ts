import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { requireSession, writeAuditLog } from '@/lib/server-auth';
import {
  adjustShiftCashRefundsInTx,
  allocateAndDeductFefoBatchesInTx,
  applyTreasuryMutationInTx,
  BusinessValidationError,
  cleanOptStr,
  formatPowerValue,
  getAvailableOpticalStockInTx,
  nextSequentialNumber,
  normalizeQatarPhone,
  resolveActiveStoreId,
  restoreStockInTx,
} from '@/lib/pos-helpers';

const LENS_PRODUCT_TYPES = new Set(['MEDICAL_CONTACT_LENSES', 'COLORED_CONTACT_LENSES']);

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const originalRef = cleanOptStr(body?.originalRef) || '';
    const returnedProductId = cleanOptStr(body?.returnedProductId) || cleanOptStr(body?.productId);
    const replacementProductId = cleanOptStr(body?.replacementProductId) || returnedProductId;
    const returnedPowerRaw = cleanOptStr(body?.returnedPower);
    const returnedCylRaw = cleanOptStr(body?.returnedCyl);
    const returnedAxis =
      body?.returnedAxis !== undefined && body?.returnedAxis !== null && body?.returnedAxis !== ''
        ? parseInt(String(body.returnedAxis), 10)
        : null;
    const replacementPowerRaw = cleanOptStr(body?.replacementPower);
    const replacementCylRaw = cleanOptStr(body?.replacementCyl);
    const replacementAxis =
      body?.replacementAxis !== undefined && body?.replacementAxis !== null && body?.replacementAxis !== ''
        ? parseInt(String(body.replacementAxis), 10)
        : null;
    const quantity = parseInt(String(body?.quantity ?? 1), 10);
    const reason = cleanOptStr(body?.reason) || 'Customer product / power exchange';
    const deltaPaymentMethod = (cleanOptStr(body?.deltaPaymentMethod) || 'CASH').toUpperCase();
    const deltaRefundDestination = (cleanOptStr(body?.deltaRefundDestination) || 'STORE_CREDIT').toUpperCase();
    const customerPhone = cleanOptStr(body?.customerPhone);
    const customerName = cleanOptStr(body?.customerName);
    const requestedStoreId = cleanOptStr(body?.storeId) || auth.session.activeStoreId;

    if (!returnedProductId || !replacementProductId) {
      return NextResponse.json(
        { error: 'Please select returned and replacement products to exchange.' },
        { status: 400 }
      );
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return NextResponse.json({ error: 'Exchange quantity must be at least 1.' }, { status: 400 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const storeId = await resolveActiveStoreId(tx, requestedStoreId);
      const [retProduct, repProduct] = await Promise.all([
        tx.product.findUnique({
          where: { id: returnedProductId },
          select: { id: true, titleEn: true, sku: true, productType: true, costPriceQar: true, salePriceQar: true },
        }),
        tx.product.findUnique({
          where: { id: replacementProductId },
          select: { id: true, titleEn: true, sku: true, productType: true, costPriceQar: true, salePriceQar: true },
        }),
      ]);
      if (!retProduct || !repProduct) {
        throw new BusinessValidationError('Selected product no longer exists.');
      }

      const retIsLens = LENS_PRODUCT_TYPES.has(String(retProduct.productType || '').toUpperCase());
      const repIsLens = LENS_PRODUCT_TYPES.has(String(repProduct.productType || '').toUpperCase());

      if (retIsLens && !returnedPowerRaw) {
        throw new BusinessValidationError('Returned power must be specified for contact lens exchanges.');
      }
      if (repIsLens && !replacementPowerRaw) {
        throw new BusinessValidationError('Replacement power must be specified for contact lens exchanges.');
      }

      // 1. Resolve optional original Order/Invoice reference and validate sold item when linked
      let linkedOrder: {
        id: string;
        orderNumber: string;
        orderStatus: string;
        paymentStatus: string;
        orderSource: string;
        userId: string | null;
        customerPhone: string;
        customerName: string;
      } | null = null;
      let matchedOrderItem: {
        id: string;
        quantity: number;
        returnedQuantity: number;
        unitPriceQar: number;
        costPriceQar: number;
      } | null = null;

      if (originalRef) {
        const orderMatches = await tx.$queryRawUnsafe<
          {
            id: string;
            orderNumber: string;
            orderStatus: string;
            paymentStatus: string;
            orderSource: string;
            userId: string | null;
            customerPhone: string;
            customerName: string;
          }[]
        >(
          `
          SELECT o."id", o."orderNumber", o."orderStatus", o."paymentStatus", o."orderSource", o."userId", o."customerPhone", o."customerName"
          FROM "Order" o
          WHERE o."id" = $1 OR UPPER(o."orderNumber") = UPPER($1)
          UNION ALL
          SELECT o."id", o."orderNumber", o."orderStatus", o."paymentStatus", o."orderSource", o."userId", o."customerPhone", o."customerName"
          FROM "Invoice" i
          JOIN "Order" o ON o."id" = i."orderId"
          WHERE i."id" = $1 OR UPPER(i."invoiceNumber") = UPPER($1)
          LIMIT 1
          `,
          originalRef
        );
        if (orderMatches.length === 0) {
          throw new BusinessValidationError(`Original order or invoice '${originalRef}' was not found.`);
        }
        linkedOrder = orderMatches[0];
        if (['CANCELLED', 'REFUNDED', 'VOIDED', 'RTO'].includes(linkedOrder.orderStatus.toUpperCase())) {
          throw new BusinessValidationError(
            `Cannot exchange against ${linkedOrder.orderNumber}: status is ${linkedOrder.orderStatus}.`
          );
        }

        const oiRows = await tx.$queryRawUnsafe<
          { id: string; quantity: number; returnedQuantity: number; unitPriceQar: string; costPriceQar: string }[]
        >(
          `
          SELECT "id", "quantity", COALESCE("returnedQuantity", 0) AS "returnedQuantity",
                 COALESCE("unitPriceQar", 0)::text AS "unitPriceQar", COALESCE("costPriceQar", 0)::text AS "costPriceQar"
          FROM "OrderItem"
          WHERE "orderId" = $1 AND "productId" = $2
          FOR UPDATE
          `,
          linkedOrder.id,
          returnedProductId
        );
        if (oiRows.length === 0) {
          throw new BusinessValidationError(
            `Product '${retProduct.titleEn}' was not found on order ${linkedOrder.orderNumber}.`
          );
        }
        const availLine = oiRows.find((r) => r.quantity - r.returnedQuantity >= quantity);
        if (!availLine) {
          throw new BusinessValidationError(
            `Insufficient unreturned quantity of '${retProduct.titleEn}' on ${linkedOrder.orderNumber} for ${quantity}x exchange.`
          );
        }
        matchedOrderItem = {
          id: availLine.id,
          quantity: availLine.quantity,
          returnedQuantity: availLine.returnedQuantity,
          unitPriceQar: Number(availLine.unitPriceQar || 0),
          costPriceQar: Number(availLine.costPriceQar || 0),
        };
      }

      const retPower = retIsLens ? formatPowerValue(returnedPowerRaw, false) || returnedPowerRaw : null;
      const repPower = repIsLens ? formatPowerValue(replacementPowerRaw, false) || replacementPowerRaw : null;
      const retCyl = retIsLens && returnedCylRaw ? formatPowerValue(returnedCylRaw, false) : null;
      const repCyl = repIsLens && replacementCylRaw ? formatPowerValue(replacementCylRaw, false) : null;

      // 2. Validate replacement stock (optical specs or general shelf stock)
      const stockCheck = await getAvailableOpticalStockInTx(tx, {
        productId: replacementProductId,
        isContactLensOrder: repIsLens,
        isPlano: repPower === 'Plano (0.00)',
        power: repPower,
        cylinder: repCyl,
        axis: Number.isFinite(replacementAxis ?? NaN) ? replacementAxis : null,
      });

      if (stockCheck.available < quantity) {
        throw new BusinessValidationError(
          `Insufficient stock for replacement ${repProduct.titleEn}${repPower ? ` PWR ${repPower}` : ''}: ${stockCheck.available} available, ${quantity} requested.`
        );
      }

      // 3. Deduct replacement batch(es) in FEFO order
      const deducted = await allocateAndDeductFefoBatchesInTx(tx, {
        productId: replacementProductId,
        storeId,
        quantity,
        isContactLensOrder: repIsLens,
        isPlano: repPower === 'Plano (0.00)',
        power: repPower,
        cylinder: repCyl,
        axis: Number.isFinite(replacementAxis ?? NaN) ? replacementAxis : null,
        fallbackCostPriceQar: Number(repProduct.costPriceQar || 0),
      });

      if (deducted.totalAllocated < quantity) {
        throw new BusinessValidationError(
          `Could not allocate full replacement quantity (${deducted.totalAllocated}/${quantity}) from shelf batches.`
        );
      }

      // 4. Restock returned sealed item into matching batch or RESTOCK batch
      const restockedBatchId = await restoreStockInTx(tx, {
        productId: returnedProductId,
        storeId,
        quantity,
        power: retPower,
        cylinder: retCyl,
        axis: Number.isFinite(returnedAxis ?? NaN) ? returnedAxis : null,
        costPriceQar: matchedOrderItem?.costPriceQar || Number(retProduct.costPriceQar || 0),
        isFoc: false,
        restockBatchPrefix: 'RESTOCK',
      });

      // 5. Generate EXC-YYYY-NNNNN
      const qYear = parseInt(
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric' }).format(new Date()),
        10
      );
      const exchangeId = await nextSequentialNumber(tx, 'exchange_seq', 'EXC', qYear, 5);

      // 6. Compute optional price difference for upgrade/downgrade product exchange
      const retUnitVal = matchedOrderItem?.unitPriceQar ?? Number(retProduct.salePriceQar || 0);
      const repUnitVal = Number(repProduct.salePriceQar || 0);
      const returnedTotalQar = Math.round(retUnitVal * quantity * 100) / 100;
      const replacementTotalQar = Math.round(repUnitVal * quantity * 100) / 100;
      const overrideDelta =
        body?.priceDifferenceQar !== undefined && body?.priceDifferenceQar !== null
          ? Math.round(Number(body.priceDifferenceQar) * 100) / 100
          : null;
      const priceDifferenceQar =
        overrideDelta !== null && Number.isFinite(overrideDelta)
          ? overrideDelta
          : returnedProductId === replacementProductId
            ? 0
            : Math.round((replacementTotalQar - returnedTotalQar) * 100) / 100;

      // 7. Insert OrderReturn + OrderReturnItem + update OrderItem.returnedQuantity if linked
      if (linkedOrder) {
        const returnRowId = crypto.randomUUID();
        if (matchedOrderItem) {
          await tx.$executeRawUnsafe(
            `UPDATE "OrderItem" SET "returnedQuantity" = COALESCE("returnedQuantity", 0) + $1 WHERE "id" = $2`,
            quantity,
            matchedOrderItem.id
          );
        }

        await tx.$executeRawUnsafe(
          `
          INSERT INTO "OrderReturn"
            ("id", "returnNum", "creditNoteNo", "orderId", "storeId", "reason", "customReason", "status", "refundAmount",
             "returnChannel", "refundDestination", "settlementAdjusted", "notes", "processedBy", "createdAt", "updatedAt")
          VALUES ($1, $2, $3, $4, $5, 'CUSTOMER_EXCHANGE', $6, 'COMPLETED', $7, $8, $9, true, $10, $11, now(), now())
          `,
          returnRowId,
          exchangeId,
          exchangeId,
          linkedOrder.id,
          storeId,
          `${retProduct.titleEn}${retPower ? ` (${retPower})` : ''} -> ${repProduct.titleEn}${repPower ? ` (${repPower})` : ''}`,
          priceDifferenceQar < 0 ? Math.abs(priceDifferenceQar) : 0.0,
          linkedOrder.orderSource || 'IN_STORE_POS',
          priceDifferenceQar < 0 ? deltaRefundDestination : priceDifferenceQar > 0 ? deltaPaymentMethod : 'EXCHANGE',
          reason,
          auth.session.fullName
        );

        await tx.$executeRawUnsafe(
          `
          INSERT INTO "OrderReturnItem"
            ("id", "returnId", "orderItemId", "productId", "batchId", "power", "cylinder", "axis", "quantity", "refundPrice", "restocked", "condition")
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, 'EXCHANGE_IN')
          `,
          crypto.randomUUID(),
          returnRowId,
          matchedOrderItem?.id ?? null,
          returnedProductId,
          restockedBatchId,
          retPower,
          retCyl,
          Number.isFinite(returnedAxis ?? NaN) ? returnedAxis : null,
          quantity,
          returnedTotalQar
        );
      }

      // 8. Financial Ledger + Treasury + Customer Credit settlement
      const effPhone = customerPhone || linkedOrder?.customerPhone || '';
      const effName = customerName || linkedOrder?.customerName || 'Walk-in Customer';
      const resolveCustId = async (createMissing = false): Promise<string | null> => {
        if (linkedOrder?.userId) return linkedOrder.userId;
        const normPhone = normalizeQatarPhone(effPhone);
        if (normPhone.length >= 6) {
          const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
            `SELECT "id" FROM "Customer" WHERE "phone" = $1 OR regexp_replace("phone", '\\D', '', 'g') = $2 LIMIT 1 FOR UPDATE`,
            effPhone,
            normPhone
          );
          if (rows.length > 0) return rows[0].id;
        }
        if (createMissing) {
          const created = await tx.customer.create({
            data: {
              id: `CUST_${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
              phone: effPhone && effPhone !== '—' ? effPhone : `9740000${Date.now().toString().slice(-4)}`,
              fullName: effName,
              storeCreditQar: 0,
            },
          });
          return created.id;
        }
        return null;
      };

      if (priceDifferenceQar > 0) {
        // Customer pays difference for upgraded item
        if (deltaPaymentMethod === 'STORE_CREDIT') {
          const custId = await resolveCustId(false);
          if (!custId) {
            throw new BusinessValidationError('Customer account required to pay upgrade difference using Store Credit.');
          }
          const cRow = await tx.$queryRawUnsafe<{ storeCreditQar: string }[]>(
            `SELECT COALESCE("storeCreditQar", 0)::text AS "storeCreditQar" FROM "Customer" WHERE "id" = $1 FOR UPDATE`,
            custId
          );
          const curCredit = Number(cRow[0]?.storeCreditQar || 0);
          if (curCredit + 0.01 < priceDifferenceQar) {
            throw new BusinessValidationError(
              `Insufficient store credit (${curCredit.toFixed(2)} QAR) for ${priceDifferenceQar.toFixed(2)} QAR upgrade balance.`
            );
          }
          await tx.customer.update({
            where: { id: custId },
            data: { storeCreditQar: { decrement: priceDifferenceQar } },
          });
          await applyTreasuryMutationInTx(tx, {
            txType: 'SALE_REVENUE',
            cashDelta: 0,
            bankDelta: 0,
            profitImpactQar: priceDifferenceQar,
            paymentChannel: 'STORE_CREDIT',
            referenceType: 'EXCHANGE',
            referenceId: exchangeId,
            operatorName: auth.session.fullName,
            notes: `Exchange Upgrade Difference (${exchangeId}) paid via Store Credit (+${priceDifferenceQar.toFixed(2)} QAR)`,
          });
        } else {
          const isCash = deltaPaymentMethod === 'CASH';
          const isFawran = deltaPaymentMethod === 'FAWRAN';
          await applyTreasuryMutationInTx(tx, {
            txType: 'SALE_REVENUE',
            cashDelta: isCash ? priceDifferenceQar : 0,
            bankDelta: isCash ? 0 : priceDifferenceQar,
            profitImpactQar: priceDifferenceQar,
            paymentChannel: isCash ? 'CASH' : 'BANK',
            referenceType: 'EXCHANGE',
            referenceId: exchangeId,
            operatorName: auth.session.fullName,
            notes: `Exchange Upgrade Difference (${exchangeId}): ${retProduct.titleEn} -> ${repProduct.titleEn} (+${priceDifferenceQar.toFixed(2)} QAR via ${isFawran ? 'FAWRAN (Instant Bank)' : deltaPaymentMethod})`,
          });
          if (isCash) {
            await adjustShiftCashRefundsInTx(tx, {
              storeId,
              cashierName: auth.session.fullName,
              cashSalesDelta: priceDifferenceQar,
            });
          } else if (isFawran) {
            await adjustShiftCashRefundsInTx(tx, {
              storeId,
              cashierName: auth.session.fullName,
              fawranSalesDelta: priceDifferenceQar,
            });
          } else if (deltaPaymentMethod === 'CARD') {
            await adjustShiftCashRefundsInTx(tx, {
              storeId,
              cashierName: auth.session.fullName,
              cardSalesDelta: priceDifferenceQar,
            });
          }
        }
      } else if (priceDifferenceQar < 0) {
        // Customer receives downgrade balance refund
        const refundDelta = Math.abs(priceDifferenceQar);
        if (deltaRefundDestination === 'STORE_CREDIT') {
          const custId = await resolveCustId(true);
          if (custId) {
            await tx.customer.update({
              where: { id: custId },
              data: { storeCreditQar: { increment: refundDelta } },
            });
          }
          await applyTreasuryMutationInTx(tx, {
            txType: 'REFUND',
            cashDelta: 0,
            bankDelta: 0,
            profitImpactQar: -refundDelta,
            paymentChannel: 'STORE_CREDIT',
            referenceType: 'EXCHANGE',
            referenceId: exchangeId,
            operatorName: auth.session.fullName,
            notes: `Exchange Downgrade Balance (${exchangeId}): +${refundDelta.toFixed(2)} QAR to Store Credit`,
          });
        } else {
          const isCash = deltaRefundDestination === 'CASH';
          const isFawran = deltaRefundDestination === 'FAWRAN';
          await applyTreasuryMutationInTx(tx, {
            txType: 'REFUND',
            cashDelta: isCash ? -refundDelta : 0,
            bankDelta: isCash ? 0 : -refundDelta,
            profitImpactQar: -refundDelta,
            paymentChannel: isCash ? 'CASH' : 'BANK',
            referenceType: 'EXCHANGE',
            referenceId: exchangeId,
            operatorName: auth.session.fullName,
            notes: `Exchange Downgrade Refund (${exchangeId}): -${refundDelta.toFixed(2)} QAR from ${isCash ? 'Cash Till' : isFawran ? 'Fawran (Bank)' : 'Bank'}`,
            enforceSufficiency: true,
          });
          if (isCash) {
            await adjustShiftCashRefundsInTx(tx, {
              storeId,
              cashierName: auth.session.fullName,
              cashRefundDelta: refundDelta,
            });
          }
        }
      } else {
        // Zero-cash exchange audit row
        await applyTreasuryMutationInTx(tx, {
          txType: 'MANUAL_ADJUSTMENT',
          cashDelta: 0,
          bankDelta: 0,
          profitImpactQar: 0,
          paymentChannel: 'EXCHANGE',
          referenceType: 'EXCHANGE',
          referenceId: exchangeId,
          operatorName: auth.session.fullName,
          notes: `EXCHANGE: Swap ${quantity}x ${retProduct.titleEn}${retPower ? ` (${retPower})` : ''} -> ${repProduct.titleEn}${repPower ? ` (${repPower})` : ''}. Ref: ${exchangeId}${linkedOrder ? ` (Orig: ${linkedOrder.orderNumber})` : ''}. Reason: ${reason}`,
        });
      }

      // 9. StockAdjustment trail (out & in)
      await tx.stockAdjustment.createMany({
        data: [
          {
            id: crypto.randomUUID(),
            productId: replacementProductId,
            storeId,
            batchId: deducted.batchId,
            systemQty: stockCheck.available,
            countedQty: stockCheck.available - quantity,
            deltaQty: -quantity,
            reason: 'POWER_EXCHANGE_OUT',
            note: `${exchangeId}: Issued ${quantity}x ${repProduct.titleEn}${repPower ? ` (${repPower})` : ''} by ${auth.session.fullName}`,
          },
          {
            id: crypto.randomUUID(),
            productId: returnedProductId,
            storeId,
            batchId: restockedBatchId,
            systemQty: 0,
            countedQty: quantity,
            deltaQty: quantity,
            reason: 'POWER_EXCHANGE_IN',
            note: `${exchangeId}: Returned ${quantity}x ${retProduct.titleEn}${retPower ? ` (${retPower})` : ''} by ${auth.session.fullName}`,
          },
        ],
      });

      await writeAuditLog(tx, {
        action: 'PRODUCT_EXCHANGE',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId,
        entityType: 'OrderReturn',
        entityId: exchangeId,
        details: `Exchange ${exchangeId}: ${quantity}x ${retProduct.titleEn}${retPower ? ` (${retPower})` : ''} -> ${repProduct.titleEn}${repPower ? ` (${repPower})` : ''} | Delta: ${priceDifferenceQar.toFixed(2)} QAR`,
      });

      return {
        exchangeId,
        productTitle: retProduct.titleEn,
        replacementProductTitle: repProduct.titleEn,
        quantity,
        returnedPower: retPower || 'Standard',
        replacementPower: repPower || 'Standard',
        priceDifferenceQar,
        deltaMethod: priceDifferenceQar > 0 ? deltaPaymentMethod : priceDifferenceQar < 0 ? deltaRefundDestination : 'ZERO_SWAP',
        linkedOrderNumber: linkedOrder?.orderNumber || null,
        deductedBatchId: deducted.batchId,
        restockedBatchId,
      };
    });

    return NextResponse.json({
      success: true,
      message: `Exchange completed. Slip: ${result.exchangeId}`,
      ...result,
    });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : 'Exchange failed';
    console.error('POS Exchange Error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
