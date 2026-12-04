import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { ensureExtendedSchema, prisma } from '@/lib/prisma';
import { requireAdmin, requireSession, writeAuditLog } from '@/lib/server-auth';
import {
  applyTreasuryMutationInTx,
  restoreStockInTx,
  syncProductAndStoreStockFromBatchesInTx,
} from '@/lib/pos-helpers';
import {
  BusinessValidationError,
  TxClient,
  allocateBackordersForBatchInTx,
  applyPoPaymentInTx,
  buildMergedPoLines,
  cleanOptStr,
  computeDueDateFromTerms,
  extractPoNumberFromNotes,
  generateNextPoNumber,
  incrementProductAndStoreStockInTx,
  lockMatchingBatches,
  normalizeCreditTerm,
  normalizeCylKey,
  normalizePowerKey,
  parseAxis,
  parseSmartDate,
  resolveActiveStoreId,
  upsertBatchAndStoreStockInTx,
  validateBatchLineCanBeRevertedOrMutated,
} from '@/lib/purchases-helpers';

type ApiBody = Record<string, unknown>;

interface MappedPoPaymentDto {
  id: string;
  poId: string;
  poNumber: string;
  supplierName: string;
  amountQar: number;
  discountQar: number;
  commissionQar: number;
  paymentChannel: string;
  referenceNumber: string | null;
  notes: string | null;
  operatorName: string;
  paidAt: string;
}

function asItems(val: unknown): ApiBody[] {
  return Array.isArray(val) ? (val as ApiBody[]) : [];
}

function asBool(val: unknown): boolean | undefined {
  return typeof val === 'boolean' ? val : undefined;
}

export async function GET() {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    await ensureExtendedSchema();
    const now = new Date();
    // Qatar is UTC+3 — derive current month boundary cleanly in UTC+3
    const qatarMs = now.getTime() + 3 * 60 * 60 * 1000;
    const qatarNow = new Date(qatarMs);
    const startOfMonthUtc = new Date(
      Date.UTC(qatarNow.getUTCFullYear(), qatarNow.getUTCMonth(), 1) - 3 * 60 * 60 * 1000
    );

    interface MetaBundleRow {
      treasury: { cashBalanceQar: number; bankBalanceQar: number } | null;
      openShifts: {
        id: string;
        storeId: string;
        cashierName: string;
        openedAt: string;
        drawerCashQar: number;
      }[];
      companyProfile: {
        nameEn: string | null;
        addressEn: string | null;
        phone: string | null;
        email: string | null;
        website: string | null;
      } | null;
      supplyContacts: {
        id: string;
        name: string;
        phone: string | null;
        role: string;
        companyOrSupplier: string | null;
        notes: string | null;
      }[];
      stores: { id: string; name: string }[];
      suppliers: {
        id: string;
        name: string;
        contactPerson: string | null;
        phone: string | null;
        email: string | null;
        currency: string;
        creditTerms: string;
        advanceCreditBalanceQar: number;
        isMultiBrand: boolean;
        notes: string | null;
        shipmentCount: number;
        totalSpendQar: number;
        poCount: number;
        openPoCount: number;
        unpaidBalanceQar: number;
        paymentCount: number;
        returnCount: number;
      }[];
    }

    const metaRows = await prisma.$queryRawUnsafe<MetaBundleRow[]>(`
      WITH sp_stats AS (
        SELECT LOWER(TRIM("supplierName")) AS "keyName",
               COUNT(*)::int AS "cnt",
               COALESCE(SUM("totalCostQar"), 0)::float8 AS "spend"
        FROM "SupplierPurchase"
        GROUP BY LOWER(TRIM("supplierName"))
      ),
      po_stats AS (
        SELECT "supplierId",
               COUNT(*)::int AS "poCount",
               COUNT(*) FILTER (WHERE "receivingStatus"::text IN ('DRAFT','ORDERED','PARTIALLY_RECEIVED'))::int AS "openCount",
               COALESCE(SUM(CASE WHEN "receivingStatus"::text <> 'CANCELLED' THEN GREATEST(0, COALESCE("totalAmountQar",0) - COALESCE("paidAmountQar",0)) ELSE 0 END), 0)::float8 AS "unpaid"
        FROM "PurchaseOrder"
        GROUP BY "supplierId"
      ),
      pay_stats AS (
        SELECT LOWER(TRIM("supplierName")) AS "keyName",
               COUNT(*)::int AS "cnt"
        FROM "SupplierPayment"
        GROUP BY LOWER(TRIM("supplierName"))
      ),
      ret_stats AS (
        SELECT "supplierId",
               COUNT(*)::int AS "cnt"
        FROM "SupplierReturn"
        GROUP BY "supplierId"
      )
      SELECT
        (SELECT json_build_object(
           'cashBalanceQar', COALESCE("cashBalanceQar", 0)::float8,
           'bankBalanceQar', COALESCE("bankBalanceQar", 0)::float8
         ) FROM "CompanyTreasury" WHERE "id" = 'COMPANY_MAIN' LIMIT 1) AS "treasury",
        COALESCE((
          SELECT json_agg(row_to_json(sh_row))
          FROM (
            SELECT "id", "storeId", "cashierName", "openedAt",
                   GREATEST(0, ROUND(("openingFloat" + COALESCE("cashIn", 0) + "cashSales" + "splitCashSales" - "pettyCashOut")::numeric, 2))::float8 AS "drawerCashQar"
            FROM "CashRegisterShift"
            WHERE "status" = 'OPEN'
            ORDER BY "openedAt" DESC
          ) sh_row
        ), '[]'::json) AS "openShifts",
        (SELECT json_build_object(
           'nameEn', "nameEn", 'addressEn', "addressEn", 'phone', "phone", 'email', "email", 'website', "website"
         ) FROM "CompanyProfile" LIMIT 1) AS "companyProfile",
        COALESCE((
          SELECT json_agg(row_to_json(sc_row))
          FROM (
            SELECT "id", "name", "phone", "role", "companyOrSupplier", "notes"
            FROM "SupplyContact"
            WHERE "isActive" = true
            ORDER BY "role" ASC, "name" ASC
          ) sc_row
        ), '[]'::json) AS "supplyContacts",
        COALESCE((
          SELECT json_agg(row_to_json(st_row))
          FROM (
            SELECT "id", "name" FROM "Store" WHERE "isActive" = true ORDER BY "createdAt" ASC
          ) st_row
        ), '[]'::json) AS "stores",
        COALESCE((
          SELECT json_agg(row_to_json(sup_row))
          FROM (
            SELECT s."id", s."name", s."contactPerson", s."phone", s."email", s."currency",
                   s."creditTerms"::text AS "creditTerms",
                   COALESCE(s."advanceCreditBalanceQar", 0)::float8 AS "advanceCreditBalanceQar",
                   s."isMultiBrand", s."notes",
                   COALESCE(sp."cnt", 0) AS "shipmentCount",
                   COALESCE(sp."spend", 0)::float8 AS "totalSpendQar",
                   COALESCE(ps."poCount", 0) AS "poCount",
                   COALESCE(ps."openCount", 0) AS "openPoCount",
                   COALESCE(ps."unpaid", 0)::float8 AS "unpaidBalanceQar",
                   COALESCE(pays."cnt", 0) AS "paymentCount",
                   COALESCE(rets."cnt", 0) AS "returnCount"
            FROM "Supplier" s
            LEFT JOIN sp_stats sp ON sp."keyName" = LOWER(TRIM(s."name"))
            LEFT JOIN po_stats ps ON ps."supplierId" = s."id"
            LEFT JOIN pay_stats pays ON pays."keyName" = LOWER(TRIM(s."name"))
            LEFT JOIN ret_stats rets ON rets."supplierId" = s."id"
            ORDER BY s."name" ASC
          ) sup_row
        ), '[]'::json) AS "suppliers"
    `);

    const meta = metaRows[0] || {
      treasury: null,
      openShifts: [],
      companyProfile: null,
      supplyContacts: [],
      stores: [],
      suppliers: [],
    };
    const treasury = meta.treasury;
    const openShifts = meta.openShifts || [];
    const companyProfile = meta.companyProfile;
    const supplyContacts = meta.supplyContacts || [];
    const storesRaw = meta.stores || [];
    const suppliers = meta.suppliers || [];

    const shipmentsRaw = await prisma.supplierPurchase.findMany({
      orderBy: { receivedAt: 'desc' },
      take: 2000,
      include: { SupplierPurchaseItem: true },
    });
    const ordersRaw = await prisma.purchaseOrder.findMany({
      orderBy: { orderDate: 'desc' },
      take: 2000,
      include: {
        Supplier: true,
        PurchaseOrderItem: {
          orderBy: { createdAt: 'asc' },
          include: {
            Product: {
              select: {
                id: true,
                titleEn: true,
                sku: true,
                barcode: true,
                brandName: true,
                productType: true,
                costPriceQar: true,
                hasPrescription: true,
                hasPlanoOption: true,
                availablePowers: true,
                power: true,
                cylinder: true,
                axis: true,
              },
            },
          },
        },
      },
    });
    const paymentsRaw = await prisma.supplierPayment.findMany({
      orderBy: { paidAt: 'desc' },
      take: 800,
    });
    const [supplierReturnsRaw, supplierReturnItemsRaw] = await Promise.all([
      prisma.$queryRawUnsafe<
        {
          id: string;
          returnNumber: string;
          supplierId: string;
          supplierName: string;
          storeId: string | null;
          purchaseOrderId: string | null;
          poNumber: string | null;
          returnDate: Date;
          totalAmountQar: string;
          originalCostTotalQar: string;
          lossAmountQar: string;
          apReducedQar: string;
          reason: string;
          refundDestination: string;
          operatorName: string;
          notes: string | null;
        }[]
      >(`
        SELECT "id", "returnNumber", "supplierId", "supplierName", "storeId", "purchaseOrderId", "poNumber",
               "returnDate",
               COALESCE("totalAmountQar", 0)::text AS "totalAmountQar",
               COALESCE("originalCostTotalQar", 0)::text AS "originalCostTotalQar",
               COALESCE("lossAmountQar", 0)::text AS "lossAmountQar",
               COALESCE("apReducedQar", 0)::text AS "apReducedQar",
               "reason", "refundDestination", "operatorName", "notes"
        FROM "SupplierReturn"
        ORDER BY "returnDate" DESC
        LIMIT 500
      `),
      prisma.$queryRawUnsafe<
        {
          id: string;
          returnId: string;
          poItemId: string | null;
          productId: string;
          productTitle: string;
          sku: string | null;
          batchId: string | null;
          batchNumber: string | null;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          isFoc: boolean;
          quantity: number;
          unitCostQar: string;
          originalUnitCostQar: string;
          reason: string | null;
        }[]
      >(`
        SELECT "id", "returnId", "poItemId", "productId", "productTitle", "sku", "batchId", "batchNumber",
               "power", "cylinder", "axis", COALESCE("isFoc", false) AS "isFoc", "quantity"::int AS "quantity",
               COALESCE("unitCostQar", 0)::text AS "unitCostQar",
               COALESCE("originalUnitCostQar", 0)::text AS "originalUnitCostQar",
               "reason"
        FROM "SupplierReturnItem"
      `),
    ]);
    const retItemsMap = new Map<
      string,
      {
        id: string;
        returnId: string;
        poItemId: string | null;
        productId: string;
        productTitle: string;
        sku: string | null;
        batchId: string | null;
        batchNumber: string | null;
        power: string | null;
        cylinder: string | null;
        axis: number | null;
        isFoc: boolean;
        quantity: number;
        unitCostQar: number;
        originalUnitCostQar: number;
        reason: string | null;
      }[]
    >();
    for (const ri of supplierReturnItemsRaw) {
      if (!retItemsMap.has(ri.returnId)) retItemsMap.set(ri.returnId, []);
      retItemsMap.get(ri.returnId)!.push({
        id: ri.id,
        returnId: ri.returnId,
        poItemId: ri.poItemId || null,
        productId: ri.productId,
        productTitle: ri.productTitle,
        sku: ri.sku,
        batchId: ri.batchId || null,
        batchNumber: ri.batchNumber || null,
        power: ri.power || null,
        cylinder: ri.cylinder || null,
        axis: ri.axis ?? null,
        isFoc: Boolean(ri.isFoc),
        quantity: ri.quantity,
        unitCostQar: Number(ri.unitCostQar || 0),
        originalUnitCostQar: Number(ri.originalUnitCostQar || 0),
        reason: ri.reason,
      });
    }
    const supplierReturns = supplierReturnsRaw.map((sr) => ({
      id: sr.id,
      returnNumber: sr.returnNumber,
      supplierId: sr.supplierId,
      supplierName: sr.supplierName,
      storeId: sr.storeId || null,
      purchaseOrderId: sr.purchaseOrderId || null,
      poNumber: sr.poNumber,
      returnDate: new Date(sr.returnDate).toISOString(),
      totalAmountQar: Number(sr.totalAmountQar || 0),
      originalCostTotalQar: Number(sr.originalCostTotalQar || 0),
      lossAmountQar: Number(sr.lossAmountQar || 0),
      apReducedQar: Number(sr.apReducedQar || 0),
      reason: sr.reason,
      refundDestination: sr.refundDestination,
      operatorName: sr.operatorName,
      notes: sr.notes,
      items: retItemsMap.get(sr.id) || [],
    }));
    const productsRaw = await prisma.product.findMany({
      where: { isActive: true },
      orderBy: { titleEn: 'asc' },
      select: {
        id: true,
        titleEn: true,
        sku: true,
        barcode: true,
        brandName: true,
        productType: true,
        costPriceQar: true,
        basePriceQar: true,
        stockQuantity: true,
        minStockAlert: true,
        hasPrescription: true,
        hasPlanoOption: true,
        availablePowers: true,
        power: true,
        cylinder: true,
        axis: true,
        batches: {
          where: { quantity: { gt: 0 }, status: 'ACTIVE' },
          orderBy: { expiryDate: 'asc' },
          select: {
            id: true,
            storeId: true,
            batchNumber: true,
            power: true,
            cylinder: true,
            axis: true,
            quantity: true,
            costPriceQar: true,
            isFoc: true,
            expiryDate: true,
          },
        },
      },
    });
    const lowStockRaw = await prisma.$queryRawUnsafe<
      {
        productId: string;
        titleEn: string;
        sku: string | null;
        barcode: string | null;
        brandName: string | null;
        power: string | null;
        currentStock: number;
        minStockAlert: number;
        costPriceQar: number;
        basePriceQar: number;
      }[]
    >(`
      SELECT p."id" AS "productId", p."titleEn", p."sku", p."barcode", p."brandName", pb."power",
             COALESCE(SUM(pb."quantity"), 0)::int AS "currentStock",
             p."minStockAlert",
             COALESCE(p."costPriceQar", 0)::float8 AS "costPriceQar",
             COALESCE(p."basePriceQar", 0)::float8 AS "basePriceQar"
      FROM "ProductBatch" pb
      JOIN "Product" p ON p."id" = pb."productId"
      WHERE p."isActive" = true AND pb."power" IS NOT NULL AND TRIM(pb."power") <> ''
      GROUP BY p."id", p."titleEn", p."sku", p."barcode", p."brandName", pb."power", p."minStockAlert", p."costPriceQar", p."basePriceQar"
      HAVING COALESCE(SUM(pb."quantity"), 0) <= p."minStockAlert"
      UNION ALL
      SELECT p."id" AS "productId", p."titleEn", p."sku", p."barcode", p."brandName",
             p."power"::text AS "power",
             p."stockQuantity"::int AS "currentStock",
             p."minStockAlert",
             COALESCE(p."costPriceQar", 0)::float8 AS "costPriceQar",
             COALESCE(p."basePriceQar", 0)::float8 AS "basePriceQar"
      FROM "Product" p
      WHERE p."isActive" = true
        AND p."stockQuantity" <= p."minStockAlert"
        AND NOT EXISTS (
          SELECT 1 FROM "ProductBatch" pb
          WHERE pb."productId" = p."id" AND pb."power" IS NOT NULL AND TRIM(pb."power") <> ''
        )
    `);

    const safeCashQar = Number(treasury?.cashBalanceQar ?? 0);
    const bankBalanceQar = Number(treasury?.bankBalanceQar ?? 0);
    const drawerCashQar = openShifts.reduce((s, sh) => s + Number(sh.drawerCashQar || 0), 0);

    // Map SupplierPayment history by poId and poNumber
    const paymentsByPoId = new Map<string, MappedPoPaymentDto[]>();
    const paymentsByPoNum = new Map<string, MappedPoPaymentDto[]>();
    const payments: MappedPoPaymentDto[] = [];
    for (const pay of paymentsRaw) {
      const dto: MappedPoPaymentDto = {
        id: pay.id,
        poId: pay.poId,
        poNumber: pay.poNumber,
        supplierName: pay.supplierName,
        amountQar: Number(pay.amountQar || 0),
        discountQar: Number(pay.discountQar || 0),
        commissionQar: Number(pay.commissionQar || 0),
        paymentChannel: pay.paymentChannel,
        referenceNumber: pay.referenceNumber,
        notes: pay.notes,
        operatorName: pay.operatorName,
        paidAt: pay.paidAt.toISOString(),
      };
      payments.push(dto);
      if (!paymentsByPoId.has(pay.poId)) paymentsByPoId.set(pay.poId, []);
      paymentsByPoId.get(pay.poId)!.push(dto);
      if (!paymentsByPoNum.has(pay.poNumber)) paymentsByPoNum.set(pay.poNumber, []);
      paymentsByPoNum.get(pay.poNumber)!.push(dto);
    }

    const shipments = shipmentsRaw.map((s) => ({
      id: s.id,
      supplierName: s.supplierName,
      invoiceNumber: s.invoiceNumber,
      receivedAt: s.receivedAt.toISOString(),
      operatorName: s.operatorName,
      totalCostQar: Number(s.totalCostQar || 0),
      itemsCount: s.itemsCount,
      notes: s.notes,
      deliveredByName: s.deliveredByName,
      supplierRepContact: s.supplierRepContact,
      linkedPoNumber: extractPoNumberFromNotes(s.notes),
      items: s.SupplierPurchaseItem.map((it) => ({
        id: it.id,
        purchaseId: it.purchaseId,
        productId: it.productId,
        productTitle: it.productTitle,
        sku: it.sku,
        quantity: it.quantity,
        unitCostQar: Number(it.unitCostQar || 0),
        isFoc: Boolean(it.isFoc) || Number(it.unitCostQar || 0) === 0,
        batchNumber: it.batchNumber,
        manufactureDate: it.manufactureDate ? it.manufactureDate.toISOString() : null,
        expiryDate: it.expiryDate ? it.expiryDate.toISOString() : null,
        power: it.power,
        cylinder: it.cylinder,
        axis: it.axis,
        addPower: it.addPower,
      })),
    }));

    const orders = ordersRaw.map((po) => {
      const brandSet = new Set<string>();
      for (const it of po.PurchaseOrderItem) {
        if (it.Product?.brandName?.trim()) brandSet.add(it.Product.brandName.trim());
      }
      const brandSummary =
        brandSet.size > 0 ? Array.from(brandSet).join(', ') : po.Supplier?.name || '';

      const payMap = new Map<string, MappedPoPaymentDto>();
      for (const p of paymentsByPoId.get(po.id) || []) payMap.set(p.id, p);
      for (const p of paymentsByPoNum.get(po.poNumber) || []) payMap.set(p.id, p);
      const poPayments = Array.from(payMap.values()).sort(
        (a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime()
      );

      return {
        id: po.id,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        supplierName: po.Supplier?.name || 'Unknown Vendor',
        supplierCreditTerms: po.Supplier?.creditTerms || 'COD',
        supplierAdvanceCreditQar: Number(po.Supplier?.advanceCreditBalanceQar ?? 0),
        supplierInvoiceNumber: po.supplierInvoiceNumber,
        storeId: po.storeId,
        receivingStatus: po.receivingStatus,
        paymentStatus: po.paymentStatus,
        currency: po.currency,
        exchangeRate: Number(po.exchangeRate || 1),
        subtotalQar: Number(po.subtotalQar || 0),
        taxQar: Number(po.taxQar || 0),
        totalAmountQar: Number(po.totalAmountQar || 0),
        paidAmountQar: Number(po.paidAmountQar || 0),
        discountQar: Number(po.discountQar || 0),
        cashPaidQar: Number(po.cashPaidQar ?? 0),
        bankPaidQar: Number(po.bankPaidQar ?? 0),
        creditPaidQar: Number(po.creditPaidQar ?? 0),
        paymentChannel: po.paymentChannel,
        orderDate: po.orderDate.toISOString(),
        expectedDeliveryDate: po.expectedDeliveryDate ? po.expectedDeliveryDate.toISOString() : null,
        receivedDate: po.receivedDate ? po.receivedDate.toISOString() : null,
        paymentDueDate: po.paymentDueDate ? po.paymentDueDate.toISOString() : null,
        notes: po.notes,
        createdByName: po.createdByName,
        deliveredByName: po.deliveredByName,
        supplierRepContact: po.supplierRepContact,
        brandSummary,
        payments: poPayments,
        items: po.PurchaseOrderItem.map((it) => ({
          id: it.id,
          purchaseOrderId: it.purchaseOrderId,
          productId: it.productId,
          productTitle: it.Product?.titleEn || 'Product',
          sku: it.Product?.sku || null,
          barcode: it.Product?.barcode || null,
          brandName: it.Product?.brandName || null,
          productType: it.Product?.productType || 'OTHER',
          power: it.power,
          cylinder: it.cylinder,
          axis: it.axis,
          isFoc: Boolean(it.isFoc),
          orderedQuantity: it.orderedQuantity,
          receivedQuantity: it.receivedQuantity,
          unitCostOriginal: Number(it.unitCostOriginal || 0),
          unitCostQar: Number(it.unitCostQar || 0),
          totalCostQar: Number(it.totalCostQar || 0),
          batchNumber: it.batchNumber,
          manufactureDate: it.manufactureDate ? it.manufactureDate.toISOString() : null,
          expiryDate: it.expiryDate ? it.expiryDate.toISOString() : null,
        })),
      };
    });

    let totalInventoryCostValue = 0;
    const lowStock = [...lowStockRaw].sort(
      (a, b) => a.currentStock - b.currentStock || a.titleEn.localeCompare(b.titleEn)
    );

    const products = productsRaw.map((p) => {
      const prodCost = Number(p.costPriceQar || 0);
      totalInventoryCostValue += Math.max(0, p.stockQuantity) * prodCost;

      return {
        id: p.id,
        titleEn: p.titleEn,
        sku: p.sku,
        barcode: p.barcode,
        brandName: p.brandName,
        productType: p.productType,
        costPriceQar: prodCost,
        basePriceQar: Number(p.basePriceQar || 0),
        stockQuantity: p.stockQuantity,
        minStockAlert: p.minStockAlert,
        hasPrescription: p.hasPrescription,
        hasPlanoOption: p.hasPlanoOption,
        availablePowers: p.availablePowers || [],
        power: p.power != null ? String(p.power) : null,
        cylinder: p.cylinder != null ? String(p.cylinder) : null,
        axis: p.axis,
        batches: (p.batches || []).map((b) => ({
          id: b.id,
          storeId: b.storeId,
          batchNumber: b.batchNumber,
          power: b.power,
          cylinder: b.cylinder,
          axis: b.axis,
          quantity: b.quantity,
          costPriceQar: Number(b.costPriceQar || 0),
          isFoc: Boolean(b.isFoc),
          expiryDate: b.expiryDate ? b.expiryDate.toISOString() : null,
        })),
      };
    });

    const damagedWriteOffsRaw = await prisma.$queryRawUnsafe<
      {
        id: string;
        productId: string;
        productTitle: string;
        sku: string | null;
        brandName: string | null;
        batchId: string | null;
        batchNumber: string | null;
        power: string | null;
        cylinder: string | null;
        axis: number | null;
        quantity: number;
        availableQty: number;
        unitCostQar: string;
        isFoc: boolean;
        reason: string;
        notes: string | null;
        date: Date;
      }[]
    >(`
      SELECT w."id", w."productId",
             COALESCE(p."titleEn", w."productId") AS "productTitle",
             p."sku", p."brandName", w."batchId",
             COALESCE(pb."batchNumber", 'DMG-' || UPPER(LEFT(w."id", 6))) AS "batchNumber",
             w."power"::text AS "power", w."cylinder"::text AS "cylinder", w."axis",
             w."quantity"::int AS "quantity",
             GREATEST(0, w."quantity" - COALESCE((
               SELECT SUM(sri."quantity")
               FROM "SupplierReturnItem" sri
               WHERE sri."batchId" = ('WO:' || w."id")
             ), 0))::int AS "availableQty",
             (CASE WHEN COALESCE(w."unitCostQar", 0) > 0 THEN w."unitCostQar" ELSE COALESCE(p."costPriceQar", 0.00) END)::text AS "unitCostQar",
             (COALESCE(w."unitCostQar", 0) <= 0 AND COALESCE(p."costPriceQar", 0) <= 0) AS "isFoc",
             w."reason"::text AS "reason",
             w."notes",
             w."date"
      FROM "InventoryWriteOff" w
      LEFT JOIN "Product" p ON p."id" = w."productId"
      LEFT JOIN "ProductBatch" pb ON pb."id" = w."batchId"
      WHERE GREATEST(0, w."quantity" - COALESCE((
        SELECT SUM(sri."quantity")
        FROM "SupplierReturnItem" sri
        WHERE sri."batchId" = ('WO:' || w."id")
      ), 0)) > 0
      ORDER BY w."date" DESC, w."createdAt" DESC
      LIMIT 500
    `);

    const damagedWriteOffs = damagedWriteOffsRaw.map((w) => ({
      ...w,
      unitCostQar: Number(w.unitCostQar || 0),
      date: w.date instanceof Date ? w.date.toISOString() : String(w.date),
    }));

    const pendingPosCount = suppliers.reduce((s, sup) => s + Number(sup.openPoCount || 0), 0);
    const totalUnpaidDebtQar = suppliers.reduce((s, sup) => s + Number(sup.unpaidBalanceQar || 0), 0);
    const shipmentsThisMonth = shipmentsRaw.filter((s) => s.receivedAt >= startOfMonthUtc).length;

    return NextResponse.json({
      shipments,
      orders,
      suppliers,
      payments,
      supplierReturns,
      damagedWriteOffs,
      supplyContacts,
      lowStock,
      products,
      stores: storesRaw,
      openShifts,
      companyProfile: companyProfile
        ? {
            nameEn: companyProfile.nameEn,
            addressEn: companyProfile.addressEn,
            phone: companyProfile.phone,
            email: companyProfile.email,
            website: companyProfile.website,
          }
        : null,
      kpis: {
        totalInventoryCostValue: Number(totalInventoryCostValue.toFixed(2)),
        lowStockCount: lowStock.length,
        pendingPosCount,
        totalUnpaidDebtQar: Number(totalUnpaidDebtQar.toFixed(2)),
        shipmentsThisMonth,
        totalSuppliers: suppliers.length,
        treasury: {
          safeCashQar: Number(safeCashQar.toFixed(2)),
          bankBalanceQar: Number(bankBalanceQar.toFixed(2)),
          drawerCashQar: Number(drawerCashQar.toFixed(2)),
          totalLiquidityQar: Number((safeCashQar + bankBalanceQar).toFixed(2)),
        },
      },
    });
  } catch (error) {
    console.error('Error loading purchases data:', error);
    return NextResponse.json({ error: 'Failed to load purchases & procurement data.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    await ensureExtendedSchema();
    const body = await req.json();
    const action = String(body?.action || '').trim().toUpperCase();
    body.operatorName = cleanOptStr(body.operatorName) || auth.session.fullName;

    const isAdminOnlyAction = [
      'DELETE_PO',
      'DELETE_SHIPMENT',
      'DELETE_SUPPLIER',
      'DELETE_SUPPLIER_RETURN',
      'DELETE_SUPPLY_CONTACT',
    ].includes(action);
    const usesBankTreasury =
      String(body?.paymentChannel || '').toUpperCase() === 'BANK' ||
      Number(body?.bankPartQar || 0) > 0 ||
      (action === 'CREATE_SUPPLIER_RETURN' &&
        String(body?.refundDestination || '').toUpperCase() === 'BANK');

    if (isAdminOnlyAction || usesBankTreasury) {
      const adminAuth = await requireAdmin();
      if (!adminAuth.session) return adminAuth.errorResponse;
    }

    switch (action) {
      case 'CREATE_PO':
        return NextResponse.json(await handleCreatePo(body), { status: 201 });
      case 'UPDATE_PO':
        return NextResponse.json(await handleUpdatePo(body));
      case 'DELETE_PO':
        return NextResponse.json(await handleDeletePo(body));
      case 'RECEIVE_PO':
        return NextResponse.json(await handleReceivePo(body));
      case 'PAY_PO':
        return NextResponse.json(await handlePayPo(body));
      case 'ADD_SUPPLY_CONTACT':
        return NextResponse.json(await handleAddSupplyContact(body), { status: 201 });
      case 'DELETE_SUPPLY_CONTACT':
        return NextResponse.json(await handleDeleteSupplyContact(body, auth.session));
      case 'DIRECT_INBOUND':
        return NextResponse.json(await handleDirectInbound(body), { status: 201 });
      case 'UPDATE_SHIPMENT':
        return NextResponse.json(await handleUpdateShipment(body));
      case 'DELETE_SHIPMENT':
        return NextResponse.json(await handleDeleteShipment(body));
      case 'CREATE_SUPPLIER':
        return NextResponse.json(await handleCreateSupplier(body), { status: 201 });
      case 'UPDATE_SUPPLIER':
        return NextResponse.json(await handleUpdateSupplier(body));
      case 'DELETE_SUPPLIER':
        return NextResponse.json(await handleDeleteSupplier(body));
      case 'CREATE_SUPPLIER_RETURN':
        return NextResponse.json(await handleCreateSupplierReturn(body, auth.session), { status: 201 });
      case 'DELETE_SUPPLIER_RETURN':
        return NextResponse.json(await handleDeleteSupplierReturn(body, auth.session));
      default:
        return NextResponse.json({ error: `Unsupported purchases action '${action}'.` }, { status: 400 });
    }
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Operation failed.';
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: msg }, { status: error.statusCode || 400 });
    }
    console.error('Error in POST /api/purchases:', error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

async function handleCreatePo(body: ApiBody) {
  const supplierId = cleanOptStr(body.supplierId);
  if (!supplierId) throw new BusinessValidationError('Please select a supplier.');
  const rawItems = asItems(body.items);
  if (rawItems.length === 0) throw new BusinessValidationError('Purchase Order must contain at least one item.');

  const exchangeRate = Math.max(0.0001, Number(body.exchangeRate || 1));
  const currency = cleanOptStr(body.currency)?.toUpperCase() || 'QAR';
  const requestedStatus = cleanOptStr(body.receivingStatus)?.toUpperCase() === 'DRAFT' ? 'DRAFT' : 'ORDERED';

  const { lines, error: mergeErr } = buildMergedPoLines(rawItems, exchangeRate);
  if (mergeErr) throw new BusinessValidationError(mergeErr);
  if (lines.length === 0) throw new BusinessValidationError('No valid line items supplied.');

  const orderDateParsed = parseSmartDate(body.orderDate);
  if (orderDateParsed.error) throw new BusinessValidationError(orderDateParsed.error);
  const expDelParsed = parseSmartDate(body.expectedDeliveryDate);
  if (expDelParsed.error) throw new BusinessValidationError(expDelParsed.error);

  const taxQar = Math.max(0, Number(body.taxQar || 0));
  const subtotalQar = Number(lines.reduce((s, l) => s + l.totalCostQar, 0).toFixed(2));
  const totalAmountQar = Number((subtotalQar + taxQar).toFixed(2));
  const operatorName = cleanOptStr(body.operatorName) || cleanOptStr(body.createdByName) || 'Admin';

  return prisma.$transaction(
    async (tx: TxClient) => {
      const supplier = await tx.supplier.findUnique({ where: { id: supplierId } });
      if (!supplier) throw new BusinessValidationError('Selected supplier no longer exists.');

      const storeId = await resolveActiveStoreId(tx, cleanOptStr(body.storeId));
      const poNumber = await generateNextPoNumber(tx);
      const poId = crypto.randomUUID();
      const orderDate = orderDateParsed.date ?? new Date();
      const dueParsed = parseSmartDate(body.paymentDueDate);
      const paymentDueDate = dueParsed.date ?? computeDueDateFromTerms(orderDate, supplier.creditTerms);

      await tx.purchaseOrder.create({
        data: {
          id: poId,
          poNumber,
          supplierId: supplier.id,
          supplierInvoiceNumber: cleanOptStr(body.supplierInvoiceNumber),
          storeId,
          receivingStatus: requestedStatus,
          paymentStatus: 'UNPAID',
          currency,
          exchangeRate,
          subtotalQar,
          taxQar,
          totalAmountQar,
          paidAmountQar: 0,
          cashPaidQar: 0,
          bankPaidQar: 0,
          creditPaidQar: 0,
          orderDate,
          expectedDeliveryDate: expDelParsed.date,
          paymentDueDate,
          notes: cleanOptStr(body.notes),
          createdByName: operatorName,
          deliveredByName: cleanOptStr(body.deliveredByName),
          supplierRepContact: cleanOptStr(body.supplierRepContact),
        },
      });

      const productIds = Array.from(new Set(lines.map((l) => l.productId)));
      const foundProducts = await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, titleEn: true },
      });
      const validIds = new Set(foundProducts.map((p) => p.id));
      for (const l of lines) {
        if (!validIds.has(l.productId)) {
          throw new BusinessValidationError(`Product '${l.productId}' was not found in catalog.`);
        }
        await tx.purchaseOrderItem.create({
          data: {
            id: crypto.randomUUID(),
            purchaseOrderId: poId,
            productId: l.productId,
            power: l.power,
            cylinder: l.cylinder,
            axis: l.axis,
            isFoc: l.isFoc,
            orderedQuantity: l.orderedQuantity,
            receivedQuantity: 0,
            unitCostOriginal: l.unitCostOriginal,
            unitCostQar: l.unitCostQar,
            totalCostQar: l.totalCostQar,
            batchNumber: l.batchNumber,
            expiryDate: l.expiryDate,
            manufactureDate: l.manufactureDate,
          },
        });
      }

      return { id: poId, poNumber, receivingStatus: requestedStatus };
    },
    { timeout: 25000 }
  );
}

async function handleUpdatePo(body: ApiBody) {
  const poId = cleanOptStr(body.poId);
  if (!poId) throw new BusinessValidationError('Purchase Order ID is required.');
  const supplierId = cleanOptStr(body.supplierId);
  if (!supplierId) throw new BusinessValidationError('Supplier must be selected.');
  const rawItems = asItems(body.items);
  if (rawItems.length === 0) throw new BusinessValidationError('Purchase Order must contain at least one item.');

  const exchangeRate = Math.max(0.0001, Number(body.exchangeRate || 1));
  const currency = cleanOptStr(body.currency)?.toUpperCase() || 'QAR';
  const requestedStatusRaw = cleanOptStr(body.receivingStatus)?.toUpperCase();
  const orderDateParsed = parseSmartDate(body.orderDate);
  if (orderDateParsed.error) throw new BusinessValidationError(orderDateParsed.error);
  const expDelParsed = parseSmartDate(body.expectedDeliveryDate);
  if (expDelParsed.error) throw new BusinessValidationError(expDelParsed.error);

  const { lines, error: mergeErr } = buildMergedPoLines(rawItems, exchangeRate);
  if (mergeErr) throw new BusinessValidationError(mergeErr);
  if (lines.length === 0) throw new BusinessValidationError('Purchase Order must contain at least one valid item.');

  const taxQar = Math.max(0, Number(body.taxQar || 0));
  const subtotalQar = Number(lines.reduce((s, l) => s + l.totalCostQar, 0).toFixed(2));
  const totalAmountQar = Number((subtotalQar + taxQar).toFixed(2));

  return prisma.$transaction(
    async (tx: TxClient) => {
      const poRows = await tx.$queryRawUnsafe<
        {
          id: string;
          poNumber: string;
          receivingStatus: string;
          paidAmountQar: string;
          supplierId: string;
          storeId: string | null;
        }[]
      >(
        `SELECT "id", "poNumber", "receivingStatus"::text AS "receivingStatus", COALESCE("paidAmountQar", 0)::text AS "paidAmountQar", "supplierId", "storeId"
         FROM "PurchaseOrder" WHERE "id" = $1 FOR UPDATE`,
        poId
      );
      if (poRows.length === 0) throw new BusinessValidationError('Purchase Order record no longer exists.');
      const dbPo = poRows[0];
      const dbPaidAmount = Number(dbPo.paidAmountQar || 0);

      if (requestedStatusRaw === 'DRAFT' && dbPo.receivingStatus !== 'DRAFT') {
        throw new BusinessValidationError(
          `Cannot revert Purchase Order '${dbPo.poNumber}' from '${dbPo.receivingStatus}' back to 'DRAFT'.`
        );
      }

      const payRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
        `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierPayment" WHERE "poId" = $1 OR "poNumber" = $2`,
        poId,
        dbPo.poNumber
      );
      const payCount = Number(payRows[0]?.cnt ?? 0);

      const retRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
        `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierReturn" WHERE "poNumber" = $1`,
        dbPo.poNumber
      );
      const retCount = Number(retRows[0]?.cnt ?? 0);

      const existingRows = await tx.$queryRawUnsafe<
        {
          id: string;
          orderedQuantity: number;
          receivedQuantity: number;
          productId: string;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          batchNumber: string | null;
          expiryDate: Date | null;
          unitCostQar: string;
          isFoc: boolean;
        }[]
      >(
        `SELECT "id", "orderedQuantity", "receivedQuantity", "productId", "power", "cylinder", "axis", "batchNumber", "expiryDate", COALESCE("unitCostQar", 0)::text AS "unitCostQar", COALESCE("isFoc", false) AS "isFoc"
         FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1 FOR UPDATE`,
        poId
      );
      const existingMap = new Map(existingRows.map((r) => [r.id, r]));

      const productIds = Array.from(
        new Set([...lines.map((l) => l.productId), ...existingRows.map((r) => r.productId)])
      );
      const prodRows = await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, titleEn: true, sku: true, stockQuantity: true },
      });
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));

      const hasReceived = existingRows.some((r) => r.receivedQuantity > 0);
      if (hasReceived && requestedStatusRaw === 'DRAFT') {
        throw new BusinessValidationError(
          `Cannot save Purchase Order '${dbPo.poNumber}' as DRAFT because units have already been received.`
        );
      }
      if (dbPo.supplierId !== supplierId && (hasReceived || dbPaidAmount > 0 || payCount > 0 || retCount > 0)) {
        throw new BusinessValidationError(
          `Cannot change supplier on Purchase Order '${dbPo.poNumber}' after items have been received or payments/returns recorded.`
        );
      }

      const submittedIds = new Set(lines.filter((l) => l.id).map((l) => l.id!));
      for (const old of existingRows) {
        if (!submittedIds.has(old.id) && old.receivedQuantity > 0) {
          const title = prodMap.get(old.productId)?.titleEn || old.productId;
          throw new BusinessValidationError(
            `Cannot remove '${title}' because ${old.receivedQuantity} unit(s) have already been received.`
          );
        }
      }

      for (const l of lines) {
        if (l.id && existingMap.has(l.id)) {
          const old = existingMap.get(l.id)!;
          if (l.orderedQuantity < old.receivedQuantity) {
            const title = prodMap.get(l.productId)?.titleEn || l.productId;
            throw new BusinessValidationError(
              `Ordered quantity for '${title}' (${l.orderedQuantity}) cannot be less than already received quantity (${old.receivedQuantity}).`
            );
          }
        } else if (!l.id) {
          l.id = crypto.randomUUID();
        }
      }

      if (totalAmountQar + 0.01 < dbPaidAmount) {
        throw new BusinessValidationError(
          `Cannot reduce Purchase Order total (${totalAmountQar.toFixed(2)} QAR) below already paid amount (${dbPaidAmount.toFixed(2)} QAR).`
        );
      }

      const targetStoreId = await resolveActiveStoreId(tx, cleanOptStr(body.storeId) ?? dbPo.storeId);
      const hasPaymentsOrReturns = dbPaidAmount > 0 || payCount > 0 || retCount > 0;

      if (hasReceived) {
        for (const l of lines) {
          const old = l.id ? existingMap.get(l.id) : undefined;
          if (old && old.receivedQuantity > 0) {
            const title = prodMap.get(l.productId)?.titleEn || prodMap.get(old.productId)?.titleEn || 'item';
            const prodChanged = old.productId !== l.productId;
            const powerChanged = normalizePowerKey(old.power) !== normalizePowerKey(l.power);
            const cylChanged = normalizeCylKey(old.cylinder) !== normalizeCylKey(l.cylinder);
            const axChanged = (old.axis ?? null) !== (l.axis ?? null);
            const focChanged = old.isFoc !== l.isFoc;
            const batchChanged =
              (old.batchNumber?.trim() || '').toUpperCase() !== (l.batchNumber?.trim() || '').toUpperCase();
            const costChanged = Math.abs(Number(old.unitCostQar) - l.unitCostQar) > 0.001;

            if (hasPaymentsOrReturns && (prodChanged || costChanged || focChanged)) {
              throw new BusinessValidationError(
                `Cannot change product, unit cost, or FOC status on received item '${title}' because PO '${dbPo.poNumber}' already has recorded payment(s) or return note(s).`
              );
            }

            const requiresBatchShift = prodChanged || powerChanged || cylChanged || axChanged || focChanged || batchChanged;
            if (requiresBatchShift || costChanged) {
              await validateBatchLineCanBeRevertedOrMutated(tx, {
                productId: old.productId,
                batchNumber: old.batchNumber,
                power: old.power,
                cylinder: old.cylinder,
                axis: old.axis,
                isFoc: old.isFoc,
                storeId: targetStoreId,
                requiredRevertQty: requiresBatchShift && old.batchNumber?.trim() ? old.receivedQuantity : 0,
                blockOnLinkedSalesOrWriteOff: true,
                itemLabel: `'${title}'`,
                actionDescription: 'edit received PO line',
              });

              if (prodChanged) {
                const oldProdStock = prodMap.get(old.productId)?.stockQuantity ?? 0;
                if (oldProdStock < old.receivedQuantity) {
                  throw new BusinessValidationError(
                    `Cannot reassign product on received item '${title}': only ${oldProdStock} unit(s) remain in stock vs ${old.receivedQuantity} received.`
                  );
                }
              }
            }
          }
        }
      }

      // Compute appropriate receivingStatus
      let nextRecStatus = requestedStatusRaw || dbPo.receivingStatus;
      if (hasReceived) {
        const totOrd = lines.reduce((s, l) => s + l.orderedQuantity, 0);
        const totRec = existingRows.reduce(
          (s, r) => (submittedIds.has(r.id) ? s + r.receivedQuantity : s),
          0
        );
        nextRecStatus = totRec === 0 ? 'ORDERED' : totRec >= totOrd ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED';
      } else if (nextRecStatus !== 'DRAFT' && nextRecStatus !== 'CANCELLED') {
        nextRecStatus = 'ORDERED';
      }

      // Delete removed unreceived items
      const keepIds = Array.from(submittedIds);
      await tx.$executeRawUnsafe(
        `DELETE FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1 AND "receivedQuantity" = 0 AND NOT ("id" = ANY($2::text[]))`,
        poId,
        keepIds
      );

      // Update PO header
      const supplier = await tx.supplier.findUnique({ where: { id: supplierId } });
      if (!supplier) throw new BusinessValidationError('Selected supplier no longer exists.');
      const nextPayStatus =
        totalAmountQar > 0 && dbPaidAmount >= totalAmountQar
          ? 'PAID'
          : dbPaidAmount > 0
          ? 'PARTIALLY_PAID'
          : 'UNPAID';

      await tx.$executeRawUnsafe(
        `
        UPDATE "PurchaseOrder"
        SET "supplierId" = $1,
            "supplierInvoiceNumber" = $2,
            "receivingStatus" = $3::"PoReceivingStatus",
            "paymentStatus" = $4::"PoPaymentStatus",
            "currency" = $5,
            "exchangeRate" = $6,
            "subtotalQar" = $7,
            "taxQar" = $8,
            "totalAmountQar" = $9,
            "orderDate" = COALESCE($10::timestamptz, "orderDate"),
            "expectedDeliveryDate" = $11::timestamptz,
            "notes" = $12,
            "updatedAt" = now()
        WHERE "id" = $13
        `,
        supplierId,
        cleanOptStr(body.supplierInvoiceNumber),
        nextRecStatus,
        nextPayStatus,
        currency,
        exchangeRate,
        subtotalQar,
        taxQar,
        totalAmountQar,
        orderDateParsed.date,
        expDelParsed.date,
        cleanOptStr(body.notes),
        poId
      );

      // Upsert PO items
      for (const l of lines) {
        if (l.id && existingMap.has(l.id)) {
          await tx.$executeRawUnsafe(
            `
            UPDATE "PurchaseOrderItem"
            SET "productId" = $1,
                "power" = $2,
                "cylinder" = $3,
                "axis" = $4::int,
                "isFoc" = $5,
                "orderedQuantity" = $6,
                "unitCostOriginal" = $7,
                "unitCostQar" = $8,
                "totalCostQar" = $9,
                "batchNumber" = COALESCE($10, "batchNumber"),
                "expiryDate" = COALESCE($11::date, "expiryDate"),
                "manufactureDate" = COALESCE($12::date, "manufactureDate")
            WHERE "id" = $13
            `,
            l.productId,
            l.power,
            l.cylinder,
            l.axis,
            l.isFoc,
            l.orderedQuantity,
            l.unitCostOriginal,
            l.unitCostQar,
            l.totalCostQar,
            l.batchNumber,
            l.expiryDate,
            l.manufactureDate,
            l.id
          );
        } else {
          await tx.purchaseOrderItem.create({
            data: {
              id: l.id || crypto.randomUUID(),
              purchaseOrderId: poId,
              productId: l.productId,
              power: l.power,
              cylinder: l.cylinder,
              axis: l.axis,
              isFoc: l.isFoc,
              orderedQuantity: l.orderedQuantity,
              receivedQuantity: 0,
              unitCostOriginal: l.unitCostOriginal,
              unitCostQar: l.unitCostQar,
              totalCostQar: l.totalCostQar,
              batchNumber: l.batchNumber,
              expiryDate: l.expiryDate,
              manufactureDate: l.manufactureDate,
            },
          });
        }
      }

      // Cascade received item spec/lot/cost updates to SupplierPurchaseItem & ProductBatch
      if (hasReceived) {
        const spRows = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT "id" FROM "SupplierPurchase" WHERE "notes" LIKE '%' || $1 || '%' ORDER BY "receivedAt" DESC LIMIT 1`,
          dbPo.poNumber
        );
        const supPurchaseId = spRows[0]?.id ?? null;

        for (const l of lines) {
          const old = l.id ? existingMap.get(l.id) : undefined;
          if (!old || old.receivedQuantity <= 0) continue;

          const prodChanged = old.productId !== l.productId;
          const powerChanged = normalizePowerKey(old.power) !== normalizePowerKey(l.power);
          const cylChanged = normalizeCylKey(old.cylinder) !== normalizeCylKey(l.cylinder);
          const axChanged = (old.axis ?? null) !== (l.axis ?? null);
          const focChanged = old.isFoc !== l.isFoc;
          const batchChanged =
            (old.batchNumber?.trim() || '').toUpperCase() !== (l.batchNumber?.trim() || '').toUpperCase();
          const expChanged =
            (old.expiryDate ? old.expiryDate.toISOString().slice(0, 10) : '') !==
            (l.expiryDate ? l.expiryDate.toISOString().slice(0, 10) : '');
          const costChanged = Math.abs(Number(old.unitCostQar) - l.unitCostQar) > 0.001;

          const newProd = prodMap.get(l.productId);
          if (prodChanged || powerChanged || cylChanged || axChanged || focChanged) {
            if (supPurchaseId) {
              await tx.$executeRawUnsafe(
                `
                UPDATE "SupplierPurchaseItem"
                SET "productId" = $1, "productTitle" = $2, "sku" = $3,
                    "power" = $4, "cylinder" = $5, "axis" = $6::int, "isFoc" = $7,
                    "batchNumber" = COALESCE($8, "batchNumber"),
                    "expiryDate" = COALESCE($9::timestamptz, "expiryDate"),
                    "unitCostQar" = $10
                WHERE "purchaseId" = $11
                  AND "productId" = $12
                  AND COALESCE(TRIM("power"), '') = COALESCE(TRIM($13), '')
                  AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($14), '')
                  AND COALESCE("axis", -1) = COALESCE($15::int, -1)
                  AND COALESCE("isFoc", false) = $16
                  AND (COALESCE(TRIM("batchNumber"), '') = COALESCE(TRIM($17), '') OR $17 IS NULL)
                `,
                l.productId,
                newProd?.titleEn || 'Product',
                newProd?.sku || null,
                l.power,
                l.cylinder,
                l.axis,
                l.isFoc,
                l.batchNumber,
                l.expiryDate,
                l.isFoc ? 0 : l.unitCostQar,
                supPurchaseId,
                old.productId,
                old.power,
                old.cylinder,
                old.axis,
                old.isFoc,
                old.batchNumber
              );
            }

            if (old.batchNumber?.trim()) {
              await tx.$executeRawUnsafe(
                `
                UPDATE "ProductBatch"
                SET "quantity" = "quantity" - $1,
                    "status" = CASE WHEN "quantity" - $1 <= 0 THEN 'DEPLETED' ELSE "status" END,
                    "updatedAt" = now()
                WHERE "productId" = $2
                  AND TRIM(UPPER("batchNumber")) = TRIM(UPPER($3))
                  AND (
                    COALESCE(TRIM("power"), '') = COALESCE(TRIM($4), '')
                    OR (
                      COALESCE(TRIM("power"), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
                      AND COALESCE(TRIM($4), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
                    )
                  )
                  AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($5), '')
                  AND COALESCE("axis", -1) = COALESCE($6::int, -1)
                  AND COALESCE("isFoc", false) = $7
                  AND ("storeId" = $8 OR "storeId" IS NULL)
                `,
                old.receivedQuantity,
                old.productId,
                old.batchNumber.trim(),
                old.power,
                old.cylinder,
                old.axis,
                old.isFoc,
                targetStoreId
              );
            }

            await upsertBatchAndStoreStockInTx(tx, {
              productId: l.productId,
              storeId: targetStoreId,
              batchNumber: l.batchNumber || old.batchNumber || '',
              quantity: old.receivedQuantity,
              unitCostQar: l.isFoc ? 0 : l.unitCostQar,
              isFoc: l.isFoc,
              power: l.power,
              cylinder: l.cylinder,
              axis: l.axis,
              manufactureDate: l.manufactureDate,
              expiryDate: l.expiryDate ?? old.expiryDate,
            });

            if (prodChanged) {
              await incrementProductAndStoreStockInTx(tx, {
                productId: old.productId,
                storeId: targetStoreId,
                quantityDelta: -old.receivedQuantity,
              });
              await incrementProductAndStoreStockInTx(tx, {
                productId: l.productId,
                storeId: targetStoreId,
                quantityDelta: old.receivedQuantity,
                unitCostQar: l.unitCostQar,
                isFoc: l.isFoc,
              });
            }
          } else if (batchChanged || expChanged || costChanged) {
            if (supPurchaseId) {
              await tx.$executeRawUnsafe(
                `
                UPDATE "SupplierPurchaseItem"
                SET "batchNumber" = COALESCE($1, "batchNumber"),
                    "expiryDate" = COALESCE($2::timestamptz, "expiryDate"),
                    "unitCostQar" = $3
                WHERE "purchaseId" = $4
                  AND "productId" = $5
                  AND COALESCE(TRIM("power"), '') = COALESCE(TRIM($6), '')
                  AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($7), '')
                  AND COALESCE("axis", -1) = COALESCE($8::int, -1)
                  AND COALESCE("isFoc", false) = $9
                `,
                l.batchNumber,
                l.expiryDate,
                l.isFoc ? 0 : l.unitCostQar,
                supPurchaseId,
                l.productId,
                l.power,
                l.cylinder,
                l.axis,
                l.isFoc
              );
            }
            if (old.batchNumber?.trim()) {
              await tx.$executeRawUnsafe(
                `
                UPDATE "ProductBatch"
                SET "batchNumber" = COALESCE($1, "batchNumber"),
                    "expiryDate" = COALESCE($2::date, "expiryDate"),
                    "costPriceQar" = CASE WHEN $3 THEN 0.00 WHEN $4 > 0 THEN $4 ELSE "costPriceQar" END,
                    "updatedAt" = now()
                WHERE "productId" = $5
                  AND TRIM(UPPER("batchNumber")) = TRIM(UPPER($6))
                  AND (
                    COALESCE(TRIM("power"), '') = COALESCE(TRIM($7), '')
                    OR (
                      COALESCE(TRIM("power"), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
                      AND COALESCE(TRIM($7), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
                    )
                  )
                  AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($8), '')
                  AND COALESCE("axis", -1) = COALESCE($9::int, -1)
                  AND COALESCE("isFoc", false) = $3
                `,
                l.batchNumber,
                l.expiryDate,
                l.isFoc,
                l.unitCostQar,
                l.productId,
                old.batchNumber.trim(),
                l.power,
                l.cylinder,
                l.axis
              );
            }
          }
        }
      }

      return { id: poId, poNumber: dbPo.poNumber, receivingStatus: nextRecStatus };
    },
    { timeout: 25000 }
  );
}

async function handleDeletePo(body: ApiBody) {
  const poId = cleanOptStr(body.poId);
  if (!poId) throw new BusinessValidationError('Purchase Order ID is required.');

  return prisma.$transaction(
    async (tx: TxClient) => {
      const poRows = await tx.$queryRawUnsafe<
        { id: string; poNumber: string; paidAmountQar: string; receivingStatus: string }[]
      >(
        `SELECT "id", "poNumber", COALESCE("paidAmountQar", 0)::text AS "paidAmountQar", "receivingStatus"::text AS "receivingStatus"
         FROM "PurchaseOrder" WHERE "id" = $1 FOR UPDATE`,
        poId
      );
      if (poRows.length === 0) return { success: true };
      const po = poRows[0];

      const paidAmt = Number(po.paidAmountQar || 0);
      if (paidAmt > 0.01) {
        throw new BusinessValidationError(
          `Cannot delete Purchase Order '${po.poNumber}': ${paidAmt.toFixed(2)} QAR in payments is already recorded.`
        );
      }

      const payCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
        `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierPayment" WHERE "poId" = $1 OR "poNumber" = $2`,
        poId,
        po.poNumber
      );
      const spCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
        `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierPurchase" WHERE "notes" LIKE '%' || $1 || '%'`,
        po.poNumber
      );
      const retCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
        `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierReturn" WHERE "poNumber" = $1`,
        po.poNumber
      );
      const recItems = await tx.$queryRawUnsafe<{ recSum: bigint }[]>(
        `SELECT COALESCE(SUM("receivedQuantity"), 0)::bigint AS "recSum" FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1`,
        poId
      );

      if (Number(payCnt[0]?.cnt ?? 0) > 0) {
        throw new BusinessValidationError(
          `Cannot delete Purchase Order '${po.poNumber}': linked supplier payment record(s) exist.`
        );
      }
      if (Number(spCnt[0]?.cnt ?? 0) > 0 || Number(recItems[0]?.recSum ?? 0) > 0) {
        throw new BusinessValidationError(
          `Cannot delete Purchase Order '${po.poNumber}': items have already been received (${Number(recItems[0]?.recSum ?? 0)} units). Delete the inbound shipment(s) first.`
        );
      }
      if (Number(retCnt[0]?.cnt ?? 0) > 0) {
        throw new BusinessValidationError(
          `Cannot delete Purchase Order '${po.poNumber}': linked supplier return note(s) exist.`
        );
      }

      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: poId } });
      await tx.purchaseOrder.delete({ where: { id: poId } });
      return { success: true, deletedPoNumber: po.poNumber };
    },
    { timeout: 15000 }
  );
}

async function handleReceivePo(body: ApiBody) {
  const poId = cleanOptStr(body.poId);
  if (!poId) throw new BusinessValidationError('Purchase Order ID is required.');
  const rawItems = asItems(body.items);

  const activeLines: {
    poItemId: string | null;
    productId: string;
    receivingNowQuantity: number;
    unitCostQar: number;
    isFoc: boolean;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
    batchNumber: string;
    expiryDate: Date | null;
    manufactureDate: Date | null;
  }[] = [];

  for (const raw of rawItems) {
    const qty = Number(raw.receivingNowQuantity ?? 0);
    if (!Number.isFinite(qty) || qty < 0) {
      throw new BusinessValidationError('Receiving quantity cannot be negative.');
    }
    if (qty === 0) continue;

    const expParsed = parseSmartDate(raw.expiryDate);
    if (expParsed.error) throw new BusinessValidationError(expParsed.error);
    const mfgParsed = parseSmartDate(raw.manufactureDate);
    if (mfgParsed.error) throw new BusinessValidationError(mfgParsed.error);

    const productId = cleanOptStr(raw.productId);
    if (!productId) throw new BusinessValidationError('Each received item must specify a product.');

    const isFoc = Boolean(raw.isFoc);
    const unitCostQar = isFoc ? 0 : Math.max(0, Number(raw.unitCostQar || 0));
    const batchNum =
      cleanOptStr(raw.batchNumber) || `LOT-${new Date().toISOString().slice(0, 7).replace('-', '')}`;

    activeLines.push({
      poItemId: cleanOptStr(raw.poItemId) || cleanOptStr(raw.id),
      productId,
      receivingNowQuantity: Math.floor(qty),
      unitCostQar,
      isFoc,
      power: cleanOptStr(raw.power),
      cylinder: cleanOptStr(raw.cylinder),
      axis: parseAxis(raw.axis),
      batchNumber: batchNum,
      expiryDate: expParsed.date,
      manufactureDate: mfgParsed.date,
    });
  }

  const paymentStatusInput = (cleanOptStr(body.paymentStatus) || 'UNPAID').toUpperCase() as
    | 'UNPAID'
    | 'PARTIALLY_PAID'
    | 'PAID';
  const dueParsed = parseSmartDate(body.paymentDueDate);
  if (dueParsed.error) throw new BusinessValidationError(dueParsed.error);

  const operatorName = cleanOptStr(body.operatorName) || 'Admin';
  const invoiceNumber = cleanOptStr(body.supplierInvoiceNumber) || cleanOptStr(body.invoiceNumber);
  const deliveredByName = cleanOptStr(body.deliveredByName);
  const supplierRepContact = cleanOptStr(body.supplierRepContact);

  return prisma.$transaction(
    async (tx: TxClient) => {
      const poRows = await tx.$queryRawUnsafe<
        {
          id: string;
          poNumber: string;
          supplierId: string;
          storeId: string | null;
          receivingStatus: string;
          supplierName: string;
        }[]
      >(
        `SELECT po."id", po."poNumber", po."supplierId", po."storeId", po."receivingStatus"::text AS "receivingStatus", s."name" AS "supplierName"
         FROM "PurchaseOrder" po
         JOIN "Supplier" s ON s."id" = po."supplierId"
         WHERE po."id" = $1 FOR UPDATE OF po`,
        poId
      );
      if (poRows.length === 0) throw new BusinessValidationError('Purchase Order record no longer exists.');
      const po = poRows[0];
      if (po.receivingStatus === 'CANCELLED') {
        throw new BusinessValidationError(`Cannot receive stock for cancelled PO '${po.poNumber}'.`);
      }

      const existingItems = await tx.$queryRawUnsafe<{ id: string }[]>(
        `SELECT "id" FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1 FOR UPDATE`,
        poId
      );
      const validPoItemIds = new Set(existingItems.map((e) => e.id));

      const storeId = await resolveActiveStoreId(tx, cleanOptStr(body.storeId) ?? po.storeId);
      const prodIds = Array.from(new Set(activeLines.map((l) => l.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: prodIds } },
        select: { id: true, titleEn: true, sku: true },
      });
      const prodMap = new Map(products.map((p) => [p.id, p]));

      let totalReceivedUnits = 0;
      let totalReceivedCostQar = 0;
      const allocatedBatches: {
        line: (typeof activeLines)[number];
        batchId: string;
        title: string;
        sku: string | null;
      }[] = [];

      for (const line of activeLines) {
        const prod = prodMap.get(line.productId);
        if (!prod) throw new BusinessValidationError(`Product '${line.productId}' was not found.`);

        totalReceivedUnits += line.receivingNowQuantity;
        if (!line.isFoc) {
          totalReceivedCostQar += line.receivingNowQuantity * line.unitCostQar;
        }

        if (line.poItemId && validPoItemIds.has(line.poItemId)) {
          await tx.$executeRawUnsafe(
            `
            UPDATE "PurchaseOrderItem"
            SET "receivedQuantity" = "receivedQuantity" + $1,
                "batchNumber" = COALESCE($2, "batchNumber"),
                "expiryDate" = COALESCE($3::date, "expiryDate"),
                "manufactureDate" = COALESCE($4::date, "manufactureDate")
            WHERE "id" = $5
            `,
            line.receivingNowQuantity,
            line.batchNumber,
            line.expiryDate,
            line.manufactureDate,
            line.poItemId
          );
        }

        const batchId = await upsertBatchAndStoreStockInTx(tx, {
          productId: line.productId,
          storeId,
          batchNumber: line.batchNumber,
          quantity: line.receivingNowQuantity,
          unitCostQar: line.unitCostQar,
          isFoc: line.isFoc,
          power: line.power,
          cylinder: line.cylinder,
          axis: line.axis,
          manufactureDate: line.manufactureDate,
          expiryDate: line.expiryDate,
        });

        await incrementProductAndStoreStockInTx(tx, {
          productId: line.productId,
          storeId,
          quantityDelta: line.receivingNowQuantity,
          unitCostQar: line.unitCostQar,
          isFoc: line.isFoc,
        });

        allocatedBatches.push({
          line,
          batchId,
          title: prod.titleEn,
          sku: prod.sku,
        });
      }

      for (const alloc of allocatedBatches) {
        await allocateBackordersForBatchInTx(tx, {
          productId: alloc.line.productId,
          productTitle: alloc.title,
          batchId: alloc.batchId,
          batchNumber: alloc.line.batchNumber,
          storeId,
          availableQty: alloc.line.receivingNowQuantity,
          unitCostQar: alloc.line.unitCostQar,
          isFoc: alloc.line.isFoc,
          power: alloc.line.power,
          cylinder: alloc.line.cylinder,
          axis: alloc.line.axis,
          poNumber: po.poNumber,
        });
      }

      const sumRows = await tx.$queryRawUnsafe<{ totalOrd: bigint; totalRec: bigint }[]>(
        `SELECT COALESCE(SUM("orderedQuantity"), 0)::bigint AS "totalOrd", COALESCE(SUM("receivedQuantity"), 0)::bigint AS "totalRec"
         FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1`,
        poId
      );
      const totalOrd = Number(sumRows[0]?.totalOrd ?? 0);
      const totalRec = Number(sumRows[0]?.totalRec ?? 0);
      const newRecStatus =
        totalRec === 0 ? po.receivingStatus : totalRec >= totalOrd ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED';

      await tx.$executeRawUnsafe(
        `
        UPDATE "PurchaseOrder"
        SET "receivingStatus" = $1::"PoReceivingStatus",
            "receivedDate" = CASE WHEN $2 > 0 THEN now() ELSE "receivedDate" END,
            "supplierInvoiceNumber" = COALESCE($3, "supplierInvoiceNumber"),
            "deliveredByName" = COALESCE($4, "deliveredByName"),
            "supplierRepContact" = COALESCE($5, "supplierRepContact"),
            "updatedAt" = now()
        WHERE "id" = $6
        `,
        newRecStatus,
        totalReceivedUnits,
        invoiceNumber,
        deliveredByName,
        supplierRepContact,
        poId
      );

      let supPurchaseId: string | null = null;
      if (totalReceivedUnits > 0 && allocatedBatches.length > 0) {
        supPurchaseId = crypto.randomUUID();
        await tx.supplierPurchase.create({
          data: {
            id: supPurchaseId,
            supplierName: po.supplierName,
            invoiceNumber,
            receivedAt: new Date(),
            operatorName,
            totalCostQar: Number(totalReceivedCostQar.toFixed(2)),
            itemsCount: totalReceivedUnits,
            notes: `Received against PO ${po.poNumber}`,
            deliveredByName,
            supplierRepContact,
          },
        });

        for (const item of allocatedBatches) {
          await tx.supplierPurchaseItem.create({
            data: {
              id: crypto.randomUUID(),
              purchaseId: supPurchaseId,
              productId: item.line.productId,
              productTitle: item.title,
              sku: item.sku,
              quantity: item.line.receivingNowQuantity,
              unitCostQar: item.line.isFoc ? 0 : item.line.unitCostQar,
              isFoc: item.line.isFoc,
              batchNumber: item.line.batchNumber,
              manufactureDate: item.line.manufactureDate,
              expiryDate: item.line.expiryDate,
              power: item.line.power,
              cylinder: item.line.cylinder,
              axis: item.line.axis,
            },
          });
        }
      }

      if (deliveredByName) {
        await tx.$executeRawUnsafe(
          `
          INSERT INTO "SupplyContact" ("id", "name", "phone", "role", "companyOrSupplier", "isActive", "createdAt", "updatedAt")
          SELECT $1, $2, $3, 'DELIVERY_REP', $4, true, now(), now()
          WHERE NOT EXISTS (
            SELECT 1 FROM "SupplyContact" WHERE LOWER(TRIM("name")) = LOWER(TRIM($2))
          )
          `,
          crypto.randomUUID(),
          deliveredByName,
          supplierRepContact,
          po.supplierName
        );
      }

      const paymentAmt =
        Number(body.paymentAmountQar || 0) > 0
          ? Number(body.paymentAmountQar)
          : paymentStatusInput === 'PAID'
          ? Number(totalReceivedCostQar.toFixed(2))
          : 0;

      if ((paymentStatusInput === 'PAID' || paymentStatusInput === 'PARTIALLY_PAID') && paymentAmt > 0) {
        await applyPoPaymentInTx(tx, {
          poId,
          poNumber: po.poNumber,
          supplierId: po.supplierId,
          supplierName: po.supplierName,
          targetPaymentStatus: paymentStatusInput,
          paymentAmountQar: paymentAmt,
          paymentChannel: cleanOptStr(body.paymentChannel) || 'BANK',
          drawerPartQar: Number(body.drawerPartQar || 0),
          safePartQar: Number(body.safePartQar || 0),
          bankPartQar: Number(body.bankPartQar || 0),
          creditPartQar: Number(body.creditPartQar || 0),
          cashPartQar: Number(body.cashPartQar || 0),
          cashSource: cleanOptStr(body.cashSource) ?? undefined,
          deductFromTreasury: asBool(body.payFromTreasury) ?? asBool(body.deductFromTreasury),
          shiftId: cleanOptStr(body.shiftId),
          referenceNumber: cleanOptStr(body.paymentReference) || cleanOptStr(body.referenceNumber),
          notes: cleanOptStr(body.paymentNotes),
          paymentDueDate: dueParsed.date,
          operatorName,
          auditPrefix: `Inbound receipt payment (${totalReceivedUnits} units)`,
          paymentRecordNote: 'Inbound Receipt Settlement',
        });
      } else if (dueParsed.date) {
        await tx.$executeRawUnsafe(
          `UPDATE "PurchaseOrder" SET "paymentDueDate" = $1::timestamptz, "updatedAt" = now() WHERE "id" = $2`,
          dueParsed.date,
          poId
        );
      }

      return {
        id: poId,
        poNumber: po.poNumber,
        receivingStatus: newRecStatus,
        supPurchaseId,
        totalReceivedUnits,
        totalReceivedCostQar: Number(totalReceivedCostQar.toFixed(2)),
      };
    },
    { timeout: 25000 }
  );
}

async function handlePayPo(body: ApiBody) {
  const poId = cleanOptStr(body.poId);
  if (!poId) throw new BusinessValidationError('Purchase Order ID is required.');

  const targetStatusRaw = (cleanOptStr(body.targetPaymentStatus) || 'PAID').toUpperCase();
  const targetPaymentStatus: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' =
    targetStatusRaw === 'UNPAID'
      ? 'UNPAID'
      : targetStatusRaw === 'PARTIALLY_PAID'
      ? 'PARTIALLY_PAID'
      : 'PAID';

  const dueParsed = parseSmartDate(body.paymentDueDate);
  if (dueParsed.error) throw new BusinessValidationError(dueParsed.error);
  const operatorName = cleanOptStr(body.operatorName) || 'Admin';

  return prisma.$transaction(
    async (tx: TxClient) => {
      const po = await tx.purchaseOrder.findUnique({
        where: { id: poId },
        include: { Supplier: true },
      });
      if (!po) throw new BusinessValidationError('Purchase Order record no longer exists.');

      const remainingDue = Math.max(0, Number(po.totalAmountQar) - Number(po.paidAmountQar));
      const discountAmt =
        targetPaymentStatus === 'UNPAID' ? 0 : Math.max(0, Number(body.discountQar || 0));
      const commissionAmt =
        targetPaymentStatus === 'UNPAID' ? 0 : Math.max(0, Number(body.commissionQar || 0));
      const effectiveRemaining = Math.max(0, Number((remainingDue - discountAmt).toFixed(2)));
      const payAmt =
        targetPaymentStatus === 'UNPAID'
          ? 0
          : body.paymentAmountQar !== undefined && body.paymentAmountQar !== null
          ? Number(body.paymentAmountQar)
          : effectiveRemaining;

      if (
        targetPaymentStatus !== 'UNPAID' &&
        (!Number.isFinite(payAmt) || payAmt < 0 || (payAmt <= 0 && discountAmt <= 0))
      ) {
        throw new BusinessValidationError('Payment amount or discount must be greater than 0.00 QAR.');
      }

      await applyPoPaymentInTx(tx, {
        poId: po.id,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        supplierName: po.Supplier?.name || 'Supplier',
        targetPaymentStatus,
        paymentAmountQar: payAmt,
        discountQar: discountAmt,
        commissionQar: commissionAmt,
        paymentChannel: cleanOptStr(body.paymentChannel) || 'BANK',
        drawerPartQar: Number(body.drawerPartQar || 0),
        safePartQar: Number(body.safePartQar || 0),
        bankPartQar: Number(body.bankPartQar || 0),
        creditPartQar: Number(body.creditPartQar || 0),
        cashPartQar: Number(body.cashPartQar || 0),
        cashSource: cleanOptStr(body.cashSource) ?? undefined,
        deductFromTreasury: asBool(body.deductFromTreasury),
        shiftId: cleanOptStr(body.shiftId),
        referenceNumber: cleanOptStr(body.referenceNumber),
        notes: cleanOptStr(body.notes),
        paymentDueDate: dueParsed.date,
        operatorName,
        auditPrefix: 'PO Payment',
        paymentRecordNote: 'PO Settlement',
      });

      return { success: true, poId: po.id, poNumber: po.poNumber };
    },
    { timeout: 25000 }
  );
}

async function handleAddSupplyContact(body: ApiBody) {
  const name = cleanOptStr(body.name);
  if (!name) throw new BusinessValidationError('Contact name is required.');
  const phone = cleanOptStr(body.phone);
  const role = cleanOptStr(body.role) || 'DELIVERY_REP';
  const companyOrSupplier = cleanOptStr(body.companyOrSupplier);
  const notes = cleanOptStr(body.notes);

  const contact = await prisma.supplyContact.create({
    data: {
      id: crypto.randomUUID(),
      name,
      phone,
      role,
      companyOrSupplier,
      notes,
      isActive: true,
    },
  });
  return { contact };
}

async function handleDirectInbound(body: ApiBody) {
  const supplierName = cleanOptStr(body.supplierName);
  if (!supplierName) throw new BusinessValidationError('Supplier / Vendor name is required.');

  const invoiceNumber = cleanOptStr(body.invoiceNumber);
  const notes = cleanOptStr(body.notes);
  const deliveredByName = cleanOptStr(body.deliveredByName);
  const supplierRepContact = cleanOptStr(body.supplierRepContact);
  const operatorName = cleanOptStr(body.operatorName) || 'Admin';
  const payFromTreasury = Boolean(body.payFromTreasury);
  const paymentChannel = (cleanOptStr(body.paymentChannel) || 'BANK').toUpperCase();
  const shiftId = cleanOptStr(body.shiftId);

  const rawItemsInput: ApiBody[] =
    Array.isArray(body.items) && body.items.length > 0 ? (body.items as ApiBody[]) : [body];
  const expandedLines: {
    productId: string;
    quantity: number;
    unitCostQar: number;
    isFoc: boolean;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
    batchNumber: string;
    manufactureDate: Date | null;
    expiryDate: Date | null;
  }[] = [];

  for (const raw of rawItemsInput) {
    const productId = cleanOptStr(raw.productId);
    if (!productId) throw new BusinessValidationError('Product is required for each inbound item.');

    const billedQty = Number(raw.quantity ?? 0);
    const focQty = Number(raw.focQuantity ?? 0);
    const explicitFoc = Boolean(raw.isFoc);
    if (billedQty < 0 || focQty < 0 || (billedQty === 0 && focQty === 0)) {
      throw new BusinessValidationError('Each inbound line must have a positive quantity.');
    }

    const expParsed = parseSmartDate(raw.expiryDate);
    if (expParsed.error) throw new BusinessValidationError(expParsed.error);
    const mfgParsed = parseSmartDate(raw.manufactureDate);
    if (mfgParsed.error) throw new BusinessValidationError(mfgParsed.error);

    const unitCostQar = Math.max(0, Number(raw.unitCostQar || 0));
    const batchNumber =
      cleanOptStr(raw.batchNumber) || `LOT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
    const power = cleanOptStr(raw.power);
    const cylinder = cleanOptStr(raw.cylinder);
    const axis = parseAxis(raw.axis);

    if (explicitFoc) {
      expandedLines.push({
        productId,
        quantity: Math.floor(billedQty || focQty),
        unitCostQar: 0,
        isFoc: true,
        power,
        cylinder,
        axis,
        batchNumber,
        manufactureDate: mfgParsed.date,
        expiryDate: expParsed.date,
      });
    } else {
      if (billedQty > 0) {
        expandedLines.push({
          productId,
          quantity: Math.floor(billedQty),
          unitCostQar,
          isFoc: false,
          power,
          cylinder,
          axis,
          batchNumber,
          manufactureDate: mfgParsed.date,
          expiryDate: expParsed.date,
        });
      }
      if (focQty > 0) {
        expandedLines.push({
          productId,
          quantity: Math.floor(focQty),
          unitCostQar: 0,
          isFoc: true,
          power,
          cylinder,
          axis,
          batchNumber,
          manufactureDate: mfgParsed.date,
          expiryDate: expParsed.date,
        });
      }
    }
  }

  const totalUnits = expandedLines.reduce((s, l) => s + l.quantity, 0);
  const totalCostQar = Number(
    expandedLines.reduce((s, l) => s + (l.isFoc ? 0 : l.quantity * l.unitCostQar), 0).toFixed(2)
  );

  return prisma.$transaction(
    async (tx: TxClient) => {
      const storeId = await resolveActiveStoreId(tx, cleanOptStr(body.storeId));
      const prodIds = Array.from(new Set(expandedLines.map((l) => l.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: prodIds } },
        select: { id: true, titleEn: true, sku: true },
      });
      const prodMap = new Map(products.map((p) => [p.id, p]));

      const purchaseId = crypto.randomUUID();
      await tx.supplierPurchase.create({
        data: {
          id: purchaseId,
          supplierName,
          invoiceNumber,
          receivedAt: new Date(),
          operatorName,
          totalCostQar,
          itemsCount: totalUnits,
          notes,
          deliveredByName,
          supplierRepContact,
        },
      });

      for (const l of expandedLines) {
        const prod = prodMap.get(l.productId);
        if (!prod) throw new BusinessValidationError(`Product '${l.productId}' was not found.`);

        await tx.supplierPurchaseItem.create({
          data: {
            id: crypto.randomUUID(),
            purchaseId,
            productId: l.productId,
            productTitle: prod.titleEn,
            sku: prod.sku,
            quantity: l.quantity,
            unitCostQar: l.isFoc ? 0 : l.unitCostQar,
            isFoc: l.isFoc,
            batchNumber: l.batchNumber,
            manufactureDate: l.manufactureDate,
            expiryDate: l.expiryDate,
            power: l.power,
            cylinder: l.cylinder,
            axis: l.axis,
          },
        });

        await incrementProductAndStoreStockInTx(tx, {
          productId: l.productId,
          storeId,
          quantityDelta: l.quantity,
          unitCostQar: l.unitCostQar,
          isFoc: l.isFoc,
        });

        await upsertBatchAndStoreStockInTx(tx, {
          productId: l.productId,
          storeId,
          batchNumber: l.batchNumber,
          quantity: l.quantity,
          unitCostQar: l.unitCostQar,
          isFoc: l.isFoc,
          power: l.power,
          cylinder: l.cylinder,
          axis: l.axis,
          manufactureDate: l.manufactureDate,
          expiryDate: l.expiryDate,
        });
      }

      if (deliveredByName) {
        await tx.$executeRawUnsafe(
          `
          INSERT INTO "SupplyContact" ("id", "name", "phone", "role", "companyOrSupplier", "isActive", "createdAt", "updatedAt")
          SELECT $1, $2, $3, 'DELIVERY_REP', $4, true, now(), now()
          WHERE NOT EXISTS (SELECT 1 FROM "SupplyContact" WHERE LOWER(TRIM("name")) = LOWER(TRIM($2)))
          `,
          crypto.randomUUID(),
          deliveredByName,
          supplierRepContact,
          supplierName
        );
      }

      if (payFromTreasury && totalCostQar > 0) {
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

        const isBank = paymentChannel === 'BANK';
        const isDrawer = paymentChannel === 'CASH_DRAWER';
        const cashDeduct = isBank ? 0 : totalCostQar;
        const bankDeduct = isBank ? totalCostQar : 0;

        if (bankDeduct > curBank + 0.001) {
          throw new BusinessValidationError(
            `Insufficient Bank balance (${curBank.toFixed(2)} QAR) for direct inbound total ${bankDeduct.toFixed(2)} QAR.`
          );
        }
        if (cashDeduct > curCash + 0.001) {
          throw new BusinessValidationError(
            `Insufficient Company Cash balance (${curCash.toFixed(2)} QAR) for direct inbound total ${cashDeduct.toFixed(2)} QAR.`
          );
        }

        const newCash = curCash - cashDeduct;
        const newBank = curBank - bankDeduct;
        const balAfter = newCash + newBank;

        await tx.$executeRawUnsafe(
          `UPDATE "CompanyTreasury" SET "balanceQar" = $1, "cashBalanceQar" = $2, "bankBalanceQar" = $3, "lastUpdated" = now() WHERE "id" = 'COMPANY_MAIN'`,
          balAfter,
          newCash,
          newBank
        );

        if (isDrawer) {
          let targetShiftId = shiftId;
          let drawerCash = 0;
          if (!targetShiftId) {
            const shifts = await tx.$queryRawUnsafe<{ id: string; cash: string }[]>(
              `SELECT "id", ("openingFloat" + COALESCE("cashIn", 0.00) + "cashSales" + "splitCashSales" - "pettyCashOut")::text AS "cash"
               FROM "CashRegisterShift" WHERE "status" = 'OPEN' ORDER BY "openedAt" DESC LIMIT 1 FOR UPDATE`
            );
            if (shifts.length > 0) {
              targetShiftId = shifts[0].id;
              drawerCash = Number(shifts[0].cash || 0);
            }
          } else {
            const shifts = await tx.$queryRawUnsafe<{ cash: string }[]>(
              `SELECT ("openingFloat" + COALESCE("cashIn", 0.00) + "cashSales" + "splitCashSales" - "pettyCashOut")::text AS "cash"
               FROM "CashRegisterShift" WHERE "id" = $1 FOR UPDATE`,
              targetShiftId
            );
            if (shifts.length > 0) drawerCash = Number(shifts[0].cash || 0);
          }
          if (!targetShiftId) {
            throw new BusinessValidationError('Cannot pay from Cash Drawer: no open register shift found.');
          }
          if (drawerCash + 0.001 < cashDeduct) {
            throw new BusinessValidationError(
              `Insufficient Cash Drawer balance (${drawerCash.toFixed(2)} QAR) for ${cashDeduct.toFixed(2)} QAR.`
            );
          }
          await tx.$executeRawUnsafe(
            `UPDATE "CashRegisterShift" SET "pettyCashOut" = "pettyCashOut" + $1, "pettyCashReason" = CASE WHEN COALESCE("pettyCashReason",'') = '' THEN $2 ELSE "pettyCashReason" || '; ' || $2 END WHERE "id" = $3`,
            cashDeduct,
            `Direct Inbound: ${invoiceNumber || purchaseId}`,
            targetShiftId
          );
        }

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
          -totalCostQar,
          curTotal,
          balAfter,
          paymentChannel,
          -cashDeduct,
          -bankDeduct,
          newCash,
          newBank,
          invoiceNumber || purchaseId,
          operatorName,
          `Supplier Inbound: ${supplierName} (Inv: ${invoiceNumber || 'Direct'})`
        );
      }

      return { id: purchaseId, totalUnits, totalCostQar };
    },
    { timeout: 25000 }
  );
}

async function handleUpdateShipment(body: ApiBody) {
  const shipmentId = cleanOptStr(body.shipmentId) || cleanOptStr(body.id);
  if (!shipmentId) throw new BusinessValidationError('Shipment ID is required.');

  const receivedAtParsed = parseSmartDate(body.receivedAt);
  if (receivedAtParsed.error) throw new BusinessValidationError(receivedAtParsed.error);

  const hasItemsPayload = Array.isArray(body.items);
  const rawShipItems = asItems(body.items);
  const parsedItems: {
    id: string;
    isNew: boolean;
    productId: string;
    productTitle: string;
    sku: string | null;
    quantity: number;
    unitCostQar: number;
    isFoc: boolean;
    batchNumber: string | null;
    manufactureDate: Date | null;
    expiryDate: Date | null;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
  }[] = [];

  if (hasItemsPayload) {
    if (rawShipItems.length === 0) {
      throw new BusinessValidationError(
        'Shipment must contain at least one item. Delete the shipment instead if there are no items.'
      );
    }
    for (const raw of rawShipItems) {
      const titleLabel = cleanOptStr(raw.productTitle) || 'item';
      const qty = Number(raw.quantity ?? 0);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new BusinessValidationError(`Quantity for '${titleLabel}' must be greater than 0.`);
      }
      const isFoc = Boolean(raw.isFoc);
      const cost = isFoc ? 0 : Number(raw.unitCostQar ?? 0);
      if (!Number.isFinite(cost) || cost < 0) {
        throw new BusinessValidationError(`Unit cost for '${titleLabel}' cannot be negative.`);
      }
      const expParsed = parseSmartDate(raw.expiryDate);
      if (expParsed.error) throw new BusinessValidationError(expParsed.error);
      const mfgParsed = parseSmartDate(raw.manufactureDate);
      if (mfgParsed.error) throw new BusinessValidationError(mfgParsed.error);

      const rawId = cleanOptStr(raw.id);
      parsedItems.push({
        id: rawId || crypto.randomUUID(),
        isNew: !rawId || raw.isNew === true,
        productId: cleanOptStr(raw.productId) || '',
        productTitle: cleanOptStr(raw.productTitle) || 'Product',
        sku: cleanOptStr(raw.sku),
        quantity: Math.floor(qty),
        unitCostQar: cost,
        isFoc,
        batchNumber: cleanOptStr(raw.batchNumber),
        manufactureDate: mfgParsed.date,
        expiryDate: expParsed.date,
        power: cleanOptStr(raw.power),
        cylinder: cleanOptStr(raw.cylinder),
        axis: parseAxis(raw.axis),
      });
    }
  }

  return prisma.$transaction(
    async (tx: TxClient) => {
      const spRows = await tx.$queryRawUnsafe<
        { notes: string | null; invoiceNumber: string | null; totalCostQar: string; supplierName: string }[]
      >(
        `SELECT "notes", "invoiceNumber", COALESCE("totalCostQar", 0)::text AS "totalCostQar", "supplierName"
         FROM "SupplierPurchase" WHERE "id" = $1 FOR UPDATE`,
        shipmentId
      );
      if (spRows.length === 0) throw new BusinessValidationError('Inbound shipment record no longer exists.');
      const orig = spRows[0];

      const poNum = extractPoNumberFromNotes(`${orig.notes ?? ''} ${body.notes ?? ''}`);
      let linkedPoId: string | null = null;
      let poPaidAmount = 0;
      let linkedPoStoreId: string | null = null;

      if (poNum) {
        const poRows = await tx.$queryRawUnsafe<{ id: string; paid: string; storeId: string | null }[]>(
          `SELECT "id", COALESCE("paidAmountQar", 0)::text AS "paid", "storeId" FROM "PurchaseOrder" WHERE "poNumber" = $1 LIMIT 1 FOR UPDATE`,
          poNum
        );
        if (poRows.length > 0) {
          linkedPoId = poRows[0].id;
          poPaidAmount = Number(poRows[0].paid || 0);
          linkedPoStoreId = poRows[0].storeId;
        }
      }

      const activeStoreId = await resolveActiveStoreId(tx, linkedPoStoreId);
      const nextInvoice =
        body.invoiceNumber !== undefined ? cleanOptStr(body.invoiceNumber) : orig.invoiceNumber;
      const nextSupplierName = cleanOptStr(body.supplierName) || orig.supplierName;
      let preservedNotes = body.notes !== undefined ? cleanOptStr(body.notes) || '' : orig.notes || '';
      if (poNum && !preservedNotes.toUpperCase().includes(`RECEIVED AGAINST PO ${poNum.toUpperCase()}`)) {
        preservedNotes = preservedNotes
          ? `Received against PO ${poNum} | ${preservedNotes}`
          : `Received against PO ${poNum}`;
      }

      // Metadata-only fast path if caller didn't submit items[]
      if (!hasItemsPayload) {
        await tx.$executeRawUnsafe(
          `
          UPDATE "SupplierPurchase"
          SET "supplierName" = $1,
              "invoiceNumber" = $2,
              "receivedAt" = COALESCE($3::timestamptz, "receivedAt"),
              "deliveredByName" = $4,
              "supplierRepContact" = $5,
              "notes" = $6
          WHERE "id" = $7
          `,
          nextSupplierName,
          nextInvoice,
          receivedAtParsed.date,
          cleanOptStr(body.deliveredByName),
          cleanOptStr(body.supplierRepContact),
          preservedNotes || null,
          shipmentId
        );
        return { success: true, shipmentId };
      }

      // Full item-level update with POS parity
      let paymentCount = 0;
      if (linkedPoId) {
        const pCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierPayment" WHERE "poId" = $1 OR "poNumber" = $2`,
          linkedPoId,
          poNum
        );
        paymentCount = Number(pCnt[0]?.cnt ?? 0);
      } else {
        const lCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS "cnt" FROM "FinancialAuditLedger"
           WHERE "txType"::text = 'PO_PAYMENT' AND "referenceType" = 'PURCHASE_ORDER'
             AND ("referenceId" = $1 OR ($2::text IS NOT NULL AND "referenceId" = $2 AND "notes" LIKE 'Supplier Inbound:%'))`,
          shipmentId,
          orig.invoiceNumber
        );
        paymentCount = Number(lCnt[0]?.cnt ?? 0);
      }

      let supplierReturnCount = 0;
      if (poNum) {
        const rCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierReturn" WHERE "poNumber" = $1`,
          poNum
        );
        supplierReturnCount = Number(rCnt[0]?.cnt ?? 0);
      }

      const oldRows = await tx.$queryRawUnsafe<
        {
          id: string;
          productId: string;
          quantity: number;
          power: string | null;
          batchNumber: string | null;
          expiryDate: Date | null;
          unitCostQar: string;
          isFoc: boolean;
          cylinder: string | null;
          axis: number | null;
          productTitle: string;
        }[]
      >(
        `SELECT "id", "productId", "quantity", "power", "batchNumber", "expiryDate",
                COALESCE("unitCostQar", 0)::text AS "unitCostQar", COALESCE("isFoc", false) AS "isFoc",
                "cylinder", "axis", COALESCE("productTitle", "productId") AS "productTitle"
         FROM "SupplierPurchaseItem" WHERE "purchaseId" = $1 FOR UPDATE`,
        shipmentId
      );
      const oldMap = new Map(oldRows.map((o) => [o.id, o]));

      const totalUnits = parsedItems.reduce((s, i) => s + i.quantity, 0);
      const totalCost = Number(
        parsedItems.reduce((s, i) => s + (i.isFoc ? 0 : i.quantity * i.unitCostQar), 0).toFixed(2)
      );

      const hasRecordedPayments = poPaidAmount > 0 || paymentCount > 0;
      let hasFinancialOrQtyChange =
        Math.abs(totalCost - Number(orig.totalCostQar || 0)) > 0.01 || parsedItems.length !== oldRows.length;
      if (!hasFinancialOrQtyChange) {
        for (const it of parsedItems) {
          const old = oldMap.get(it.id);
          if (
            !old ||
            old.quantity !== it.quantity ||
            Math.abs(Number(old.unitCostQar) - it.unitCostQar) > 0.001 ||
            old.isFoc !== it.isFoc ||
            old.productId !== it.productId ||
            normalizePowerKey(old.power) !== normalizePowerKey(it.power)
          ) {
            hasFinancialOrQtyChange = true;
            break;
          }
        }
      }

      if (hasRecordedPayments && hasFinancialOrQtyChange) {
        throw new BusinessValidationError(
          'Cannot modify quantities, unit costs, FOC status, or items on an inbound shipment that already has recorded payment(s).'
        );
      }

      const netProductDelta = new Map<string, number>();
      const batchDecreaseTotals = new Map<
        string,
        {
          qty: number;
          productId: string;
          batchNumber: string;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          isFoc: boolean;
          label: string;
        }
      >();

      const addBatchRevert = (
        productId: string,
        batchNumber: string | null,
        power: string | null,
        cylinder: string | null,
        axis: number | null,
        isFoc: boolean,
        qty: number,
        label: string
      ) => {
        if (qty <= 0 || !batchNumber?.trim()) return;
        const key = `${productId}|${batchNumber.trim().toUpperCase()}|${normalizePowerKey(power)}|${normalizeCylKey(cylinder)}|${axis ?? -1}|${isFoc ? 1 : 0}`;
        const prev = batchDecreaseTotals.get(key);
        if (prev) prev.qty += qty;
        else {
          batchDecreaseTotals.set(key, {
            qty,
            productId,
            batchNumber: batchNumber.trim(),
            power,
            cylinder,
            axis,
            isFoc,
            label,
          });
        }
      };

      const submittedIds = new Set<string>();
      for (const it of parsedItems) {
        if (oldMap.has(it.id)) {
          submittedIds.add(it.id);
          const old = oldMap.get(it.id)!;
          it.isNew = false;
          const deltaQty = it.quantity - old.quantity;
          netProductDelta.set(it.productId, (netProductDelta.get(it.productId) || 0) + deltaQty);

          const batchChanged =
            (old.batchNumber?.trim() || '').toUpperCase() !== (it.batchNumber?.trim() || '').toUpperCase();
          const costOrFocChanged =
            Math.abs(Number(old.unitCostQar) - it.unitCostQar) > 0.001 || old.isFoc !== it.isFoc;
          const prodOrSpecChanged =
            old.productId !== it.productId ||
            normalizePowerKey(old.power) !== normalizePowerKey(it.power) ||
            normalizeCylKey(old.cylinder) !== normalizeCylKey(it.cylinder) ||
            (old.axis ?? null) !== (it.axis ?? null);

          if (supplierReturnCount > 0 && (deltaQty < 0 || prodOrSpecChanged)) {
            throw new BusinessValidationError(
              `Cannot reduce quantity or change item '${old.productTitle}': linked PO already has ${supplierReturnCount} supplier return note(s).`
            );
          }

          if (deltaQty < 0) {
            addBatchRevert(
              old.productId,
              old.batchNumber,
              old.power,
              old.cylinder,
              old.axis,
              old.isFoc,
              -deltaQty,
              `'${old.productTitle}'`
            );
          }

          if (deltaQty < 0 || batchChanged || costOrFocChanged || prodOrSpecChanged) {
            await validateBatchLineCanBeRevertedOrMutated(tx, {
              productId: old.productId,
              batchNumber: old.batchNumber,
              power: old.power,
              cylinder: old.cylinder,
              axis: old.axis,
              isFoc: old.isFoc,
              storeId: activeStoreId,
              requiredRevertQty: batchChanged ? old.quantity : 0,
              blockOnLinkedSalesOrWriteOff: true,
              itemLabel: `'${old.productTitle}'`,
              actionDescription: 'edit inbound line',
            });
          }
        } else {
          it.isNew = true;
          netProductDelta.set(it.productId, (netProductDelta.get(it.productId) || 0) + it.quantity);
        }
      }

      for (const old of oldRows) {
        if (!submittedIds.has(old.id)) {
          if (supplierReturnCount > 0) {
            throw new BusinessValidationError(
              `Cannot remove '${old.productTitle}': linked PO already has ${supplierReturnCount} supplier return note(s).`
            );
          }
          netProductDelta.set(old.productId, (netProductDelta.get(old.productId) || 0) - old.quantity);
          addBatchRevert(
            old.productId,
            old.batchNumber,
            old.power,
            old.cylinder,
            old.axis,
            old.isFoc,
            old.quantity,
            `'${old.productTitle}'`
          );
          await validateBatchLineCanBeRevertedOrMutated(tx, {
            productId: old.productId,
            batchNumber: old.batchNumber,
            power: old.power,
            cylinder: old.cylinder,
            axis: old.axis,
            isFoc: old.isFoc,
            storeId: activeStoreId,
            requiredRevertQty: 0,
            blockOnLinkedSalesOrWriteOff: true,
            itemLabel: `'${old.productTitle}'`,
            actionDescription: 'remove inbound line',
          });
        }
      }

      for (const grp of batchDecreaseTotals.values()) {
        await validateBatchLineCanBeRevertedOrMutated(tx, {
          productId: grp.productId,
          batchNumber: grp.batchNumber,
          power: grp.power,
          cylinder: grp.cylinder,
          axis: grp.axis,
          isFoc: grp.isFoc,
          storeId: activeStoreId,
          requiredRevertQty: grp.qty,
          blockOnLinkedSalesOrWriteOff: true,
          itemLabel: grp.label,
          actionDescription: 'reduce or remove inbound line',
        });
      }

      for (const [pid, delta] of netProductDelta.entries()) {
        if (delta < 0) {
          const prodRows = await tx.$queryRawUnsafe<{ titleEn: string; stockQuantity: number }[]>(
            `SELECT "titleEn", COALESCE("stockQuantity", 0) AS "stockQuantity" FROM "Product" WHERE "id" = $1 FOR UPDATE`,
            pid
          );
          if (prodRows.length > 0 && prodRows[0].stockQuantity < -delta) {
            throw new BusinessValidationError(
              `Cannot reduce or remove '${prodRows[0].titleEn}': requires reverting ${-delta} unit(s), but only ${prodRows[0].stockQuantity} unit(s) remain in product stock.`
            );
          }
        }
      }

      // Apply updates
      await tx.$executeRawUnsafe(
        `
        UPDATE "SupplierPurchase"
        SET "supplierName" = $1,
            "invoiceNumber" = $2,
            "receivedAt" = COALESCE($3::timestamptz, "receivedAt"),
            "deliveredByName" = $4,
            "supplierRepContact" = $5,
            "notes" = $6,
            "itemsCount" = $7,
            "totalCostQar" = $8
        WHERE "id" = $9
        `,
        nextSupplierName,
        nextInvoice,
        receivedAtParsed.date,
        cleanOptStr(body.deliveredByName),
        cleanOptStr(body.supplierRepContact),
        preservedNotes || null,
        totalUnits,
        totalCost,
        shipmentId
      );

      for (const it of parsedItems) {
        const old = oldMap.get(it.id);
        const deltaQty = old ? it.quantity - old.quantity : it.quantity;

        if (!old) {
          await tx.supplierPurchaseItem.create({
            data: {
              id: it.id,
              purchaseId: shipmentId,
              productId: it.productId,
              productTitle: it.productTitle,
              sku: it.sku,
              quantity: it.quantity,
              unitCostQar: it.isFoc ? 0 : it.unitCostQar,
              isFoc: it.isFoc,
              batchNumber: it.batchNumber,
              expiryDate: it.expiryDate,
              manufactureDate: it.manufactureDate,
              power: it.power,
              cylinder: it.cylinder,
              axis: it.axis,
            },
          });

          if (it.batchNumber || it.expiryDate || it.power) {
            await upsertBatchAndStoreStockInTx(tx, {
              productId: it.productId,
              storeId: activeStoreId,
              batchNumber: it.batchNumber || `LOT-${new Date().toISOString().slice(0, 7).replace('-', '')}`,
              quantity: it.quantity,
              unitCostQar: it.unitCostQar,
              isFoc: it.isFoc,
              power: it.power,
              cylinder: it.cylinder,
              axis: it.axis,
              manufactureDate: it.manufactureDate,
              expiryDate: it.expiryDate,
            });
          }

          await incrementProductAndStoreStockInTx(tx, {
            productId: it.productId,
            storeId: activeStoreId,
            quantityDelta: it.quantity,
            unitCostQar: it.unitCostQar,
            isFoc: it.isFoc,
          });
        } else {
          await tx.$executeRawUnsafe(
            `
            UPDATE "SupplierPurchaseItem"
            SET "quantity" = $1,
                "unitCostQar" = $2,
                "isFoc" = $3,
                "batchNumber" = $4,
                "expiryDate" = $5::timestamptz,
                "manufactureDate" = $6::timestamptz
            WHERE "id" = $7
            `,
            it.quantity,
            it.isFoc ? 0 : it.unitCostQar,
            it.isFoc,
            it.batchNumber,
            it.expiryDate,
            it.manufactureDate,
            it.id
          );

          const batchChanged =
            (old.batchNumber?.trim() || '').toUpperCase() !== (it.batchNumber?.trim() || '').toUpperCase();
          const specOrFocChanged =
            old.isFoc !== it.isFoc ||
            old.productId !== it.productId ||
            normalizePowerKey(old.power) !== normalizePowerKey(it.power);

          if ((batchChanged || specOrFocChanged) && old.batchNumber?.trim()) {
            const oldMatches = await lockMatchingBatches(tx, {
              productId: old.productId,
              batchNumber: old.batchNumber,
              power: old.power,
              cylinder: old.cylinder,
              axis: old.axis,
              isFoc: old.isFoc,
              storeId: activeStoreId,
            });
            const oldBatchQty = oldMatches.reduce((s, b) => s + Number(b.quantity || 0), 0);

            if (oldMatches.length > 0 && oldBatchQty <= old.quantity && !specOrFocChanged) {
              // Dedicated batch row owned by this line — safe to rename in place
              await tx.$executeRawUnsafe(
                `
                UPDATE "ProductBatch"
                SET "quantity" = GREATEST(0, "quantity" + $1),
                    "batchNumber" = COALESCE($2, "batchNumber"),
                    "expiryDate" = $3::date,
                    "manufactureDate" = $4::date,
                    "costPriceQar" = CASE WHEN $5 THEN 0.00 ELSE $6 END,
                    "isFoc" = $5,
                    "status" = CASE WHEN "quantity" + $1 <= 0 THEN 'DEPLETED' ELSE 'ACTIVE' END,
                    "updatedAt" = now()
                WHERE "id" = $7
                `,
                deltaQty,
                it.batchNumber?.trim() || old.batchNumber,
                it.expiryDate,
                it.manufactureDate,
                it.isFoc,
                it.unitCostQar,
                oldMatches[0].id
              );
            } else {
              // Shared batch or FOC/spec shift — revert old qty from old batch and add new qty into target batch
              await tx.$executeRawUnsafe(
                `
                UPDATE "ProductBatch"
                SET "quantity" = GREATEST(0, "quantity" - $1),
                    "status" = CASE WHEN "quantity" - $1 <= 0 THEN 'DEPLETED' ELSE "status" END,
                    "updatedAt" = now()
                WHERE "productId" = $2
                  AND TRIM(UPPER("batchNumber")) = TRIM(UPPER($3))
                  AND COALESCE(TRIM("power"), '') = COALESCE(TRIM($4), '')
                  AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($5), '')
                  AND COALESCE("axis", -1) = COALESCE($6::int, -1)
                  AND COALESCE("isFoc", false) = $7
                  AND ("storeId" = $8 OR "storeId" IS NULL)
                `,
                old.quantity,
                old.productId,
                old.batchNumber.trim(),
                old.power,
                old.cylinder,
                old.axis,
                old.isFoc,
                activeStoreId
              );
              await upsertBatchAndStoreStockInTx(tx, {
                productId: it.productId,
                storeId: activeStoreId,
                batchNumber: it.batchNumber || old.batchNumber,
                quantity: it.quantity,
                unitCostQar: it.unitCostQar,
                isFoc: it.isFoc,
                power: it.power,
                cylinder: it.cylinder,
                axis: it.axis,
                manufactureDate: it.manufactureDate,
                expiryDate: it.expiryDate,
              });
            }
          } else if (old.batchNumber?.trim() || it.batchNumber?.trim()) {
            const effBatch = it.batchNumber?.trim() || old.batchNumber?.trim() || '';
            const matches = await lockMatchingBatches(tx, {
              productId: it.productId,
              batchNumber: effBatch,
              power: it.power,
              cylinder: it.cylinder,
              axis: it.axis,
              isFoc: it.isFoc,
              storeId: activeStoreId,
            });
            if (matches.length > 0) {
              await tx.$executeRawUnsafe(
                `
                UPDATE "ProductBatch"
                SET "quantity" = GREATEST(0, "quantity" + $1),
                    "expiryDate" = COALESCE($2::date, "expiryDate"),
                    "manufactureDate" = COALESCE($3::date, "manufactureDate"),
                    "costPriceQar" = CASE WHEN $4 THEN 0.00 WHEN $5 > 0 THEN $5 ELSE "costPriceQar" END,
                    "status" = CASE WHEN "quantity" + $1 <= 0 THEN 'DEPLETED' ELSE 'ACTIVE' END,
                    "updatedAt" = now()
                WHERE "id" = $6
                `,
                deltaQty,
                it.expiryDate,
                it.manufactureDate,
                it.isFoc,
                it.unitCostQar,
                matches[0].id
              );
            } else {
              await upsertBatchAndStoreStockInTx(tx, {
                productId: it.productId,
                storeId: activeStoreId,
                batchNumber: effBatch,
                quantity: it.quantity,
                unitCostQar: it.unitCostQar,
                isFoc: it.isFoc,
                power: it.power,
                cylinder: it.cylinder,
                axis: it.axis,
                manufactureDate: it.manufactureDate,
                expiryDate: it.expiryDate,
              });
            }
          }

          if (deltaQty !== 0) {
            await incrementProductAndStoreStockInTx(tx, {
              productId: it.productId,
              storeId: activeStoreId,
              quantityDelta: deltaQty,
              unitCostQar: it.unitCostQar,
              isFoc: it.isFoc,
            });

            if (linkedPoId) {
              await tx.$executeRawUnsafe(
                `
                UPDATE "PurchaseOrderItem"
                SET "receivedQuantity" = GREATEST(0, "receivedQuantity" + $1)
                WHERE "purchaseOrderId" = $2
                  AND "productId" = $3
                  AND COALESCE(TRIM("power"), '') = COALESCE(TRIM($4), '')
                  AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($5), '')
                  AND COALESCE("axis", -1) = COALESCE($6::int, -1)
                  AND COALESCE("isFoc", false) = $7
                `,
                deltaQty,
                linkedPoId,
                it.productId,
                it.power,
                it.cylinder,
                it.axis,
                it.isFoc
              );
            }
          }
        }
      }

      // Remove deleted lines and revert their stock/batches
      for (const old of oldRows) {
        if (submittedIds.has(old.id)) continue;

        await incrementProductAndStoreStockInTx(tx, {
          productId: old.productId,
          storeId: activeStoreId,
          quantityDelta: -old.quantity,
        });

        if (old.batchNumber?.trim()) {
          await tx.$executeRawUnsafe(
            `
            UPDATE "ProductBatch"
            SET "quantity" = GREATEST(0, "quantity" - $1),
                "status" = CASE WHEN "quantity" - $1 <= 0 THEN 'DEPLETED' ELSE "status" END,
                "updatedAt" = now()
            WHERE "productId" = $2
              AND TRIM(UPPER("batchNumber")) = TRIM(UPPER($3))
              AND (
                COALESCE(TRIM("power"), '') = COALESCE(TRIM($4), '')
                OR (
                  COALESCE(TRIM("power"), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
                  AND COALESCE(TRIM($4), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
                )
              )
              AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($5), '')
              AND COALESCE("axis", -1) = COALESCE($6::int, -1)
              AND COALESCE("isFoc", false) = $7
              AND ("storeId" = $8 OR "storeId" IS NULL)
            `,
            old.quantity,
            old.productId,
            old.batchNumber.trim(),
            old.power,
            old.cylinder,
            old.axis,
            old.isFoc,
            activeStoreId
          );
        }

        if (linkedPoId) {
          await tx.$executeRawUnsafe(
            `
            UPDATE "PurchaseOrderItem"
            SET "receivedQuantity" = GREATEST(0, "receivedQuantity" - $1)
            WHERE "purchaseOrderId" = $2
              AND "productId" = $3
              AND COALESCE(TRIM("power"), '') = COALESCE(TRIM($4), '')
              AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($5), '')
              AND COALESCE("axis", -1) = COALESCE($6::int, -1)
              AND COALESCE("isFoc", false) = $7
            `,
            old.quantity,
            linkedPoId,
            old.productId,
            old.power,
            old.cylinder,
            old.axis,
            old.isFoc
          );
        }

        await tx.supplierPurchaseItem.delete({ where: { id: old.id } });
      }

      if (linkedPoId) {
        const sumRows = await tx.$queryRawUnsafe<{ totalOrd: bigint; totalRec: bigint }[]>(
          `SELECT COALESCE(SUM("orderedQuantity"), 0)::bigint AS "totalOrd", COALESCE(SUM("receivedQuantity"), 0)::bigint AS "totalRec"
           FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1`,
          linkedPoId
        );
        const totalOrd = Number(sumRows[0]?.totalOrd ?? 0);
        const totalRec = Number(sumRows[0]?.totalRec ?? 0);
        const newPoStatus = totalRec === 0 ? 'ORDERED' : totalRec >= totalOrd ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED';
        await tx.$executeRawUnsafe(
          `UPDATE "PurchaseOrder" SET "receivingStatus" = $1::"PoReceivingStatus", "updatedAt" = now() WHERE "id" = $2`,
          newPoStatus,
          linkedPoId
        );
      }

      return { success: true, shipmentId };
    },
    { timeout: 25000 }
  );
}

async function handleDeleteShipment(body: ApiBody) {
  const shipmentId = cleanOptStr(body.shipmentId) || cleanOptStr(body.id);
  if (!shipmentId) throw new BusinessValidationError('Shipment ID is required.');

  return prisma.$transaction(
    async (tx: TxClient) => {
      const spRows = await tx.$queryRawUnsafe<
        { notes: string | null; supplierName: string; invoiceNumber: string | null }[]
      >(
        `SELECT "notes", "supplierName", "invoiceNumber" FROM "SupplierPurchase" WHERE "id" = $1 FOR UPDATE`,
        shipmentId
      );
      if (spRows.length === 0) return { success: true };
      const sp = spRows[0];

      const poNumber = extractPoNumberFromNotes(sp.notes);
      let linkedPoId: string | null = null;
      let poPaidAmount = 0;
      let linkedPoStoreId: string | null = null;

      if (poNumber) {
        const poRows = await tx.$queryRawUnsafe<{ id: string; paid: string; storeId: string | null }[]>(
          `SELECT "id", COALESCE("paidAmountQar", 0)::text AS "paid", "storeId" FROM "PurchaseOrder" WHERE "poNumber" = $1 LIMIT 1 FOR UPDATE`,
          poNumber
        );
        if (poRows.length > 0) {
          linkedPoId = poRows[0].id;
          poPaidAmount = Number(poRows[0].paid || 0);
          linkedPoStoreId = poRows[0].storeId;
        }
      }

      if (poPaidAmount > 0.01) {
        throw new BusinessValidationError(
          `Cannot delete inbound shipment: linked Purchase Order '${poNumber}' already has recorded payment(s) of ${poPaidAmount.toFixed(2)} QAR.`
        );
      }

      if (linkedPoId && poNumber) {
        const payCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierPayment" WHERE "poId" = $1 OR "poNumber" = $2`,
          linkedPoId,
          poNumber
        );
        const retCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS "cnt" FROM "SupplierReturn" WHERE "poNumber" = $1`,
          poNumber
        );
        if (Number(payCnt[0]?.cnt ?? 0) > 0) {
          throw new BusinessValidationError(
            `Cannot delete inbound shipment: linked Purchase Order '${poNumber}' has ${Number(payCnt[0].cnt)} supplier payment record(s).`
          );
        }
        if (Number(retCnt[0]?.cnt ?? 0) > 0) {
          throw new BusinessValidationError(
            `Cannot delete inbound shipment: linked Purchase Order '${poNumber}' has ${Number(retCnt[0].cnt)} supplier return note(s).`
          );
        }
      } else {
        const ledCnt = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
          `SELECT COUNT(*)::bigint AS "cnt" FROM "FinancialAuditLedger"
           WHERE "txType"::text = 'PO_PAYMENT' AND "referenceType" = 'PURCHASE_ORDER'
             AND ("referenceId" = $1 OR ($2::text IS NOT NULL AND "referenceId" = $2 AND "notes" LIKE 'Supplier Inbound:%'))`,
          shipmentId,
          sp.invoiceNumber
        );
        if (Number(ledCnt[0]?.cnt ?? 0) > 0) {
          throw new BusinessValidationError(
            'Cannot delete inbound shipment because it was paid directly from Company Treasury. Create a Supplier Return or reverse via Treasury instead.'
          );
        }
      }

      const items = await tx.$queryRawUnsafe<
        {
          id: string;
          productId: string;
          productTitle: string;
          quantity: number;
          batchNumber: string | null;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          isFoc: boolean;
        }[]
      >(
        `SELECT "id", "productId", COALESCE("productTitle", "productId") AS "productTitle", "quantity",
                "batchNumber", "power", "cylinder", "axis", COALESCE("isFoc", false) AS "isFoc"
         FROM "SupplierPurchaseItem" WHERE "purchaseId" = $1 FOR UPDATE`,
        shipmentId
      );

      const productTotals = new Map<string, { title: string; qty: number }>();
      const batchTotals = new Map<
        string,
        {
          productId: string;
          batch: string;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          isFoc: boolean;
          title: string;
          qty: number;
        }
      >();

      for (const it of items) {
        const prevP = productTotals.get(it.productId);
        if (prevP) prevP.qty += it.quantity;
        else productTotals.set(it.productId, { title: it.productTitle, qty: it.quantity });

        if (it.batchNumber?.trim()) {
          const bKey = `${it.productId}|${it.batchNumber.trim().toUpperCase()}|${normalizePowerKey(it.power)}|${normalizeCylKey(it.cylinder)}|${it.axis ?? -1}|${it.isFoc ? 1 : 0}`;
          const prevB = batchTotals.get(bKey);
          if (prevB) prevB.qty += it.quantity;
          else {
            batchTotals.set(bKey, {
              productId: it.productId,
              batch: it.batchNumber.trim(),
              power: it.power,
              cylinder: it.cylinder,
              axis: it.axis,
              isFoc: it.isFoc,
              title: it.productTitle,
              qty: it.quantity,
            });
          }
        }
      }

      for (const [pid, pt] of productTotals.entries()) {
        if (pt.qty <= 0) continue;
        const prodRows = await tx.$queryRawUnsafe<{ titleEn: string; stockQuantity: number }[]>(
          `SELECT COALESCE("titleEn", $2) AS "titleEn", COALESCE("stockQuantity", 0) AS "stockQuantity" FROM "Product" WHERE "id" = $1 FOR UPDATE`,
          pid,
          pt.title
        );
        if (prodRows.length > 0 && prodRows[0].stockQuantity < pt.qty) {
          throw new BusinessValidationError(
            `Cannot delete inbound shipment: '${prodRows[0].titleEn}' requires reverting ${pt.qty} unit(s), but only ${prodRows[0].stockQuantity} unit(s) remain in stock (units were already sold or adjusted).`
          );
        }
      }

      const activeStoreId = await resolveActiveStoreId(tx, linkedPoStoreId);
      for (const bt of batchTotals.values()) {
        if (bt.qty <= 0) continue;
        await validateBatchLineCanBeRevertedOrMutated(tx, {
          productId: bt.productId,
          batchNumber: bt.batch,
          power: bt.power,
          cylinder: bt.cylinder,
          axis: bt.axis,
          isFoc: bt.isFoc,
          storeId: activeStoreId,
          requiredRevertQty: bt.qty,
          blockOnLinkedSalesOrWriteOff: true,
          itemLabel: `'${bt.title}'`,
          actionDescription: 'delete inbound shipment',
        });
      }

      // Execute reversals
      for (const [pid, pt] of productTotals.entries()) {
        if (pt.qty <= 0) continue;
        await incrementProductAndStoreStockInTx(tx, {
          productId: pid,
          storeId: activeStoreId,
          quantityDelta: -pt.qty,
        });
      }

      for (const bt of batchTotals.values()) {
        if (bt.qty <= 0) continue;
        await tx.$executeRawUnsafe(
          `
          UPDATE "ProductBatch"
          SET "quantity" = "quantity" - $1,
              "status" = CASE WHEN "quantity" - $1 <= 0 THEN 'DEPLETED' ELSE "status" END,
              "updatedAt" = now()
          WHERE "productId" = $2
            AND TRIM(UPPER("batchNumber")) = TRIM(UPPER($3))
            AND (
              COALESCE(TRIM("power"), '') = COALESCE(TRIM($4), '')
              OR (
                COALESCE(TRIM("power"), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
                AND COALESCE(TRIM($4), '') IN ('Plano (0.00)', 'Plano', '0.00', '0', '+0.00', '')
              )
            )
            AND COALESCE(TRIM("cylinder"), '') = COALESCE(TRIM($5), '')
            AND COALESCE("axis", -1) = COALESCE($6::int, -1)
            AND COALESCE("isFoc", false) = $7
            AND ("storeId" = $8 OR "storeId" IS NULL)
          `,
          bt.qty,
          bt.productId,
          bt.batch,
          bt.power,
          bt.cylinder,
          bt.axis,
          bt.isFoc,
          activeStoreId
        );
      }

      if (linkedPoId) {
        const poItems = await tx.$queryRawUnsafe<
          {
            id: string;
            productId: string;
            power: string | null;
            cylinder: string | null;
            axis: number | null;
            isFoc: boolean;
            receivedQuantity: number;
          }[]
        >(
          `SELECT "id", "productId", "power", "cylinder", "axis", COALESCE("isFoc", false) AS "isFoc", "receivedQuantity"
           FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1 FOR UPDATE`,
          linkedPoId
        );

        for (const it of items) {
          if (it.quantity <= 0) continue;
          let rem = it.quantity;
          let matches = poItems.filter(
            (p) =>
              p.productId === it.productId &&
              normalizePowerKey(p.power) === normalizePowerKey(it.power) &&
              normalizeCylKey(p.cylinder) === normalizeCylKey(it.cylinder) &&
              (p.axis ?? null) === (it.axis ?? null) &&
              p.isFoc === it.isFoc
          );
          if (matches.length === 0) {
            matches = poItems.filter(
              (p) =>
                p.productId === it.productId &&
                normalizePowerKey(p.power) === normalizePowerKey(it.power) &&
                p.isFoc === it.isFoc
            );
          }
          if (matches.length === 0) {
            matches = poItems.filter((p) => p.productId === it.productId);
          }

          for (const m of matches) {
            if (rem <= 0) break;
            const deduct = Math.min(rem, m.receivedQuantity);
            if (deduct > 0) {
              await tx.$executeRawUnsafe(
                `UPDATE "PurchaseOrderItem" SET "receivedQuantity" = GREATEST(0, "receivedQuantity" - $1) WHERE "id" = $2`,
                deduct,
                m.id
              );
              m.receivedQuantity -= deduct;
              rem -= deduct;
            }
          }
        }
      }

      await tx.supplierPurchaseItem.deleteMany({ where: { purchaseId: shipmentId } });
      await tx.supplierPurchase.delete({ where: { id: shipmentId } });

      if (linkedPoId) {
        const sumRows = await tx.$queryRawUnsafe<{ totalOrd: bigint; totalRec: bigint }[]>(
          `SELECT COALESCE(SUM("orderedQuantity"), 0)::bigint AS "totalOrd", COALESCE(SUM("receivedQuantity"), 0)::bigint AS "totalRec"
           FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1`,
          linkedPoId
        );
        const totalOrd = Number(sumRows[0]?.totalOrd ?? 0);
        const totalRec = Number(sumRows[0]?.totalRec ?? 0);
        const newPoStatus =
          totalRec === 0 ? 'ORDERED' : totalRec >= totalOrd ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED';
        await tx.$executeRawUnsafe(
          `UPDATE "PurchaseOrder" SET "receivingStatus" = $1::"PoReceivingStatus", "updatedAt" = now() WHERE "id" = $2`,
          newPoStatus,
          linkedPoId
        );
      }

      return { success: true, shipmentId };
    },
    { timeout: 25000 }
  );
}

async function handleCreateSupplier(body: ApiBody) {
  const name = cleanOptStr(body.name);
  if (!name) throw new BusinessValidationError('Supplier / Vendor name is required.');
  const creditTerms = normalizeCreditTerm(body.creditTerms);
  const advanceCredit = Math.max(0, Number(body.advanceCreditBalanceQar || 0));

  const supplier = await prisma.supplier.upsert({
    where: { name },
    create: {
      id: crypto.randomUUID(),
      name,
      contactPerson: cleanOptStr(body.contactPerson),
      phone: cleanOptStr(body.phone),
      email: cleanOptStr(body.email),
      currency: cleanOptStr(body.currency)?.toUpperCase() || 'QAR',
      creditTerms,
      advanceCreditBalanceQar: advanceCredit,
      isMultiBrand: Boolean(body.isMultiBrand),
      notes: cleanOptStr(body.notes),
    },
    update: {
      contactPerson: cleanOptStr(body.contactPerson),
      phone: cleanOptStr(body.phone),
      email: cleanOptStr(body.email),
      currency: cleanOptStr(body.currency)?.toUpperCase() || 'QAR',
      creditTerms,
      isMultiBrand: Boolean(body.isMultiBrand),
      notes: cleanOptStr(body.notes),
    },
  });

  return { supplier };
}

async function handleUpdateSupplier(body: ApiBody) {
  const id = cleanOptStr(body.id) || cleanOptStr(body.supplierId);
  if (!id) throw new BusinessValidationError('Supplier ID is required.');
  const cleanName = cleanOptStr(body.name);
  if (!cleanName) throw new BusinessValidationError('Supplier name is required.');
  const nextCreditBal = Number(body.advanceCreditBalanceQar ?? 0);
  if (!Number.isFinite(nextCreditBal) || nextCreditBal < 0) {
    throw new BusinessValidationError('Supplier advance credit balance cannot be negative.');
  }
  const creditTerms = normalizeCreditTerm(body.creditTerms);

  return prisma.$transaction(
    async (tx: TxClient) => {
      const existingRows = await tx.$queryRawUnsafe<{ name: string; bal: string }[]>(
        `SELECT "name", COALESCE("advanceCreditBalanceQar", 0)::text AS "bal" FROM "Supplier" WHERE "id" = $1 FOR UPDATE`,
        id
      );
      if (existingRows.length === 0) throw new BusinessValidationError('Supplier record no longer exists.');
      const oldName = existingRows[0].name;
      const oldCreditBal = Number(existingRows[0].bal || 0);

      const dup = await tx.$queryRawUnsafe<{ id: string }[]>(
        `SELECT "id" FROM "Supplier" WHERE LOWER(TRIM("name")) = LOWER(TRIM($1)) AND "id" <> $2 LIMIT 1`,
        cleanName,
        id
      );
      if (dup.length > 0) {
        throw new BusinessValidationError(`Another supplier named '${cleanName}' already exists.`);
      }

      const counts = await tx.$queryRawUnsafe<
        { poCount: bigint; spCount: bigint; payCount: bigint; retCount: bigint }[]
      >(
        `
        SELECT
          (SELECT COUNT(*)::bigint FROM "PurchaseOrder" WHERE "supplierId" = $1) AS "poCount",
          (SELECT COUNT(*)::bigint FROM "SupplierPurchase" WHERE LOWER(TRIM("supplierName")) = LOWER(TRIM($2))) AS "spCount",
          (SELECT COUNT(*)::bigint FROM "SupplierPayment" WHERE LOWER(TRIM("supplierName")) = LOWER(TRIM($2))) AS "payCount",
          (SELECT COUNT(*)::bigint FROM "SupplierReturn" WHERE "supplierId" = $1 OR LOWER(TRIM("supplierName")) = LOWER(TRIM($2))) AS "retCount"
        `,
        id,
        oldName
      );
      const { poCount, spCount, payCount, retCount } = counts[0];
      const hasHistory =
        Number(poCount) > 0 || Number(spCount) > 0 || Number(payCount) > 0 || Number(retCount) > 0;

      if (hasHistory && oldName.trim().toLowerCase() !== cleanName.toLowerCase()) {
        throw new BusinessValidationError(
          `Cannot rename supplier '${oldName}' to '${cleanName}' because ${poCount} PO(s), ${spCount} inbound shipment(s), ${payCount} payment(s), and ${retCount} return note(s) are linked to this supplier name.`
        );
      }

      if (hasHistory && Math.abs(oldCreditBal - nextCreditBal) > 0.01) {
        throw new BusinessValidationError(
          `Cannot manually overwrite advance credit balance (${oldCreditBal.toFixed(2)} QAR -> ${nextCreditBal.toFixed(2)} QAR) once POs, payments, or supplier returns exist. Use Supplier Return / Payment settlements instead.`
        );
      }

      const supplier = await tx.supplier.update({
        where: { id },
        data: {
          name: cleanName,
          contactPerson: cleanOptStr(body.contactPerson),
          phone: cleanOptStr(body.phone),
          email: cleanOptStr(body.email),
          currency: cleanOptStr(body.currency)?.toUpperCase() || 'QAR',
          creditTerms,
          advanceCreditBalanceQar: nextCreditBal,
          isMultiBrand: Boolean(body.isMultiBrand),
          notes: cleanOptStr(body.notes),
        },
      });
      return { supplier };
    },
    { timeout: 15000 }
  );
}

async function handleDeleteSupplier(body: ApiBody) {
  const id = cleanOptStr(body.id) || cleanOptStr(body.supplierId);
  if (!id) throw new BusinessValidationError('Supplier ID is required.');

  return prisma.$transaction(
    async (tx: TxClient) => {
      const existingRows = await tx.$queryRawUnsafe<{ name: string; bal: string }[]>(
        `SELECT "name", COALESCE("advanceCreditBalanceQar", 0)::text AS "bal" FROM "Supplier" WHERE "id" = $1 FOR UPDATE`,
        id
      );
      if (existingRows.length === 0) return { success: true };
      const dbName = existingRows[0].name;
      const creditBal = Number(existingRows[0].bal || 0);

      if (creditBal > 0.01) {
        throw new BusinessValidationError(
          `Cannot delete supplier '${dbName}': has remaining advance credit balance of ${creditBal.toFixed(2)} QAR.`
        );
      }

      const counts = await tx.$queryRawUnsafe<
        { poCount: bigint; spCount: bigint; payCount: bigint; retCount: bigint }[]
      >(
        `
        SELECT
          (SELECT COUNT(*)::bigint FROM "PurchaseOrder" WHERE "supplierId" = $1) AS "poCount",
          (SELECT COUNT(*)::bigint FROM "SupplierPurchase" WHERE LOWER(TRIM("supplierName")) = LOWER(TRIM($2))) AS "spCount",
          (SELECT COUNT(*)::bigint FROM "SupplierPayment" WHERE LOWER(TRIM("supplierName")) = LOWER(TRIM($2))) AS "payCount",
          (SELECT COUNT(*)::bigint FROM "SupplierReturn" WHERE "supplierId" = $1 OR LOWER(TRIM("supplierName")) = LOWER(TRIM($2))) AS "retCount"
        `,
        id,
        dbName
      );
      const { poCount, spCount, payCount, retCount } = counts[0];
      if (Number(poCount) > 0 || Number(spCount) > 0 || Number(payCount) > 0 || Number(retCount) > 0) {
        throw new BusinessValidationError(
          `Cannot delete supplier '${dbName}': linked to ${poCount} Purchase Order(s), ${spCount} inbound shipment(s), ${payCount} payment(s), and ${retCount} return note(s).`
        );
      }

      await tx.supplier.delete({ where: { id } });
      return { success: true };
    },
    { timeout: 15000 }
  );
}

async function handleDeleteSupplyContact(
  body: ApiBody,
  session: { userId: string; fullName: string; activeStoreId: string }
) {
  const id = cleanOptStr(body.id) || cleanOptStr(body.contactId);
  if (!id) throw new BusinessValidationError('Contact ID is required.');

  return prisma.$transaction(async (tx: TxClient) => {
    const existing = await tx.supplyContact.findUnique({ where: { id } });
    if (!existing) throw new BusinessValidationError('Supply contact not found.', 404);

    await tx.supplyContact.update({
      where: { id },
      data: { isActive: false, updatedAt: new Date() },
    });

    await writeAuditLog(tx, {
      action: 'SUPPLY_CONTACT_DELETE',
      userId: session.userId,
      cashierName: session.fullName,
      storeId: session.activeStoreId,
      entityType: 'SUPPLY_CONTACT',
      entityId: id,
      details: `Archived supply contact '${existing.name}'`,
    });

    return { success: true };
  });
}

async function handleCreateSupplierReturn(
  body: ApiBody,
  session: { userId: string; fullName: string; activeStoreId: string }
) {
  const supplierId = cleanOptStr(body.supplierId);
  if (!supplierId) throw new BusinessValidationError('Supplier ID is required.');

  const rawItems = asItems(body.items);
  if (rawItems.length === 0) {
    throw new BusinessValidationError('Return manifest cannot be empty. Add at least one item.');
  }

  const reason = cleanOptStr(body.reason)?.toUpperCase() || 'DAMAGED_OR_DEFECTIVE';
  const destRaw = cleanOptStr(body.refundDestination)?.toUpperCase() || 'SUPPLIER_CREDIT';
  const refundDestination =
    destRaw === 'CASH_SAFE' || destRaw === 'BANK' || destRaw === 'AP_REDUCTION' || destRaw === 'NO_REFUND'
      ? destRaw
      : 'SUPPLIER_CREDIT';
  const isNoRefund = refundDestination === 'NO_REFUND';
  const poNumber = cleanOptStr(body.poNumber);
  const purchaseOrderIdParam = cleanOptStr(body.purchaseOrderId);
  const requestedStoreId = cleanOptStr(body.storeId) || session.activeStoreId;
  const notes = cleanOptStr(body.notes);
  const operatorName = cleanOptStr(body.operatorName) || session.fullName;

  return prisma.$transaction(
    async (tx: TxClient) => {
      const supRows = await tx.$queryRawUnsafe<{ id: string; name: string }[]>(
        `SELECT "id", "name" FROM "Supplier" WHERE "id" = $1 FOR UPDATE`,
        supplierId
      );
      if (supRows.length === 0) {
        throw new BusinessValidationError('Selected supplier does not exist.', 404);
      }
      const supplier = supRows[0];
      const activeStoreId = await resolveActiveStoreId(tx, requestedStoreId);

      // Lock optional linked Purchase Order if poNumber / purchaseOrderId provided
      let linkedPo: {
        id: string;
        poNumber: string;
        supplierId: string;
        subtotalQar: number;
        taxQar: number;
        totalAmountQar: number;
        paidAmountQar: number;
        receivingStatus: string;
        paymentStatus: string;
      } | null = null;

      if (purchaseOrderIdParam || poNumber) {
        const poRows = await tx.$queryRawUnsafe<
          {
            id: string;
            poNumber: string;
            supplierId: string;
            subtotalQar: string;
            taxQar: string;
            totalAmountQar: string;
            paidAmountQar: string;
            receivingStatus: string;
            paymentStatus: string;
          }[]
        >(
          `
          SELECT "id", "poNumber", "supplierId",
                 COALESCE("subtotalQar", 0)::text AS "subtotalQar",
                 COALESCE("taxQar", 0)::text AS "taxQar",
                 COALESCE("totalAmountQar", 0)::text AS "totalAmountQar",
                 COALESCE("paidAmountQar", 0)::text AS "paidAmountQar",
                 "receivingStatus"::text AS "receivingStatus",
                 "paymentStatus"::text AS "paymentStatus"
          FROM "PurchaseOrder"
          WHERE ($1::text IS NOT NULL AND "id" = $1) OR ($2::text IS NOT NULL AND UPPER("poNumber") = UPPER($2))
          LIMIT 1
          FOR UPDATE
          `,
          purchaseOrderIdParam,
          poNumber
        );
        if (poRows.length > 0) {
          const r = poRows[0];
          if (r.supplierId !== supplier.id) {
            throw new BusinessValidationError(`PO '${r.poNumber}' belongs to a different vendor.`);
          }
          linkedPo = {
            id: r.id,
            poNumber: r.poNumber,
            supplierId: r.supplierId,
            subtotalQar: Number(r.subtotalQar || 0),
            taxQar: Number(r.taxQar || 0),
            totalAmountQar: Number(r.totalAmountQar || 0),
            paidAmountQar: Number(r.paidAmountQar || 0),
            receivingStatus: r.receivingStatus,
            paymentStatus: r.paymentStatus,
          };
        }
      }

      if (refundDestination === 'AP_REDUCTION' && !linkedPo) {
        throw new BusinessValidationError('Select an unpaid / partially-paid Purchase Order to apply AP Payable Reduction.');
      }

      const linkedPoItems = linkedPo
        ? await tx.$queryRawUnsafe<
            { id: string; productId: string; power: string | null; cylinder: string | null; axis: number | null; isFoc: boolean; receivedQuantity: number }[]
          >(
            `SELECT "id", "productId", "power", "cylinder", "axis", COALESCE("isFoc", false) AS "isFoc", COALESCE("receivedQuantity", 0) AS "receivedQuantity" FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = $1 FOR UPDATE`,
            linkedPo.id
          )
        : [];

      // Generate collision-safe sequential SR-YYYY-XXXX return number
      const year = new Date().getUTCFullYear();
      const seqRows = await tx.$queryRawUnsafe<{ maxSeq: number | null }[]>(
        `SELECT COALESCE(MAX(SUBSTRING("returnNumber" FROM 9)::int), 0) AS "maxSeq" FROM "SupplierReturn" WHERE "returnNumber" LIKE $1`,
        `SR-${year}-%`
      );
      const nextSeq = Number(seqRows[0]?.maxSeq || 0) + 1;
      const returnNumber = `SR-${year}-${String(nextSeq).padStart(4, '0')}`;
      const returnId = crypto.randomUUID();

      const uniqueProdIds = Array.from(
        new Set(rawItems.map((it) => cleanOptStr(it.productId)).filter((x): x is string => Boolean(x)))
      ).sort();

      if (uniqueProdIds.length === 0) {
        throw new BusinessValidationError('No valid products provided in return manifest.');
      }

      const prodRows = await tx.$queryRawUnsafe<
        { id: string; titleEn: string; sku: string | null; stockQuantity: number; costPriceQar: string }[]
      >(
        `SELECT "id", "titleEn", "sku", COALESCE("stockQuantity", 0) AS "stockQuantity", COALESCE("costPriceQar", 0)::text AS "costPriceQar"
         FROM "Product" WHERE "id" = ANY($1::text[]) FOR UPDATE`,
        uniqueProdIds
      );
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));

      const preparedItems: {
        id: string;
        poItemId: string | null;
        productId: string;
        productTitle: string;
        sku: string | null;
        batchId: string | null;
        batchNumber: string | null;
        power: string | null;
        cylinder: string | null;
        axis: number | null;
        isFoc: boolean;
        quantity: number;
        unitCostQar: number;
        originalUnitCostQar: number;
        reason: string | null;
      }[] = [];

      let totalAmountQar = 0;
      let originalCostTotalQar = 0;
      let nonWoCreditTotal = 0;
      let nonWoOrigTotal = 0;
      let woCreditTotal = 0;

      for (const raw of rawItems) {
        const productId = cleanOptStr(raw.productId);
        if (!productId) throw new BusinessValidationError('Each return row must specify a product.');
        const prod = prodMap.get(productId);
        if (!prod) throw new BusinessValidationError(`Product '${productId}' not found.`, 404);

        const qty = parseInt(String(raw.quantity || '0'), 10);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new BusinessValidationError(`Quantity for '${prod.titleEn}' must be at least 1.`);
        }
        const itemIsFoc = Boolean(raw.isFoc);
        const unitCost =
          itemIsFoc || isNoRefund
            ? 0
            : raw.unitCostQar !== undefined
              ? Math.max(0, Number(raw.unitCostQar) || 0)
              : Number(prod.costPriceQar || 0);
        let origUnitCost = itemIsFoc
          ? 0
          : raw.originalUnitCostQar !== undefined && Number(raw.originalUnitCostQar) > 0
            ? Number(raw.originalUnitCostQar)
            : Number(prod.costPriceQar || unitCost || 0);
        const itemPower = cleanOptStr(raw.power);
        const itemCyl = cleanOptStr(raw.cylinder);
        const itemAxis = parseAxis(raw.axis);
        const requestedBatchId = cleanOptStr(raw.batchId);
        const requestedPoItemId = cleanOptStr(raw.poItemId);
        const itemReason = cleanOptStr(raw.reason) || reason;

        const isWriteOffClaim = Boolean(requestedBatchId && requestedBatchId.startsWith('WO:'));

        let primaryBatchId: string | null = null;
        let primaryBatchNumber: string | null = null;
        const sysQtyBefore = prod.stockQuantity;

        if (isWriteOffClaim && requestedBatchId) {
          const woId = requestedBatchId.slice(3);
          const woRows = await tx.$queryRawUnsafe<
            {
              quantity: number;
              claimedQty: number;
              batchNumber: string | null;
              power: string | null;
              cylinder: string | null;
              axis: number | null;
              origCost: string;
            }[]
          >(
            `
            SELECT w."quantity"::int AS "quantity",
                   COALESCE((SELECT SUM(sri."quantity") FROM "SupplierReturnItem" sri WHERE sri."batchId" = $1), 0)::int AS "claimedQty",
                   pb."batchNumber",
                   w."power"::text AS "power",
                   w."cylinder"::text AS "cylinder",
                   w."axis",
                   COALESCE(NULLIF(w."unitCostQar", 0), p."costPriceQar", 0)::text AS "origCost"
            FROM "InventoryWriteOff" w
            LEFT JOIN "Product" p ON p."id" = w."productId"
            LEFT JOIN "ProductBatch" pb ON pb."id" = w."batchId"
            WHERE w."id" = $2
            FOR UPDATE OF w
            `,
            requestedBatchId,
            woId
          );
          if (woRows.length === 0) {
            throw new BusinessValidationError(`Damaged write-off record '${woId}' was not found.`, 404);
          }
          const wr = woRows[0];
          const availWo = Math.max(0, Number(wr.quantity || 0) - Number(wr.claimedQty || 0));
          if (availWo < qty) {
            throw new BusinessValidationError(
              `Only ${availWo} unclaimed damaged unit(s) available for '${prod.titleEn}' (${qty} requested).`,
              409
            );
          }
          if (!itemIsFoc && Number(wr.origCost || 0) > 0) {
            origUnitCost = Number(wr.origCost);
          }
          primaryBatchId = requestedBatchId;
          primaryBatchNumber = wr.batchNumber || `DMG-${woId.slice(0, 6).toUpperCase()}`;
        } else {
          const allBatchCntRows = await tx.$queryRawUnsafe<{ cnt: bigint }[]>(
            `SELECT COUNT(*)::bigint AS "cnt" FROM "ProductBatch" WHERE "productId" = $1`,
            productId
          );
          const hasAnyBatches = Number(allBatchCntRows[0]?.cnt ?? 0) > 0;

          if (hasAnyBatches) {
            // Strictly scope to active batches in target store & FOC state, matching optical specs cleanly
            const candidateBatches = await tx.$queryRawUnsafe<
              {
                id: string;
                storeId: string;
                quantity: number;
                batchNumber: string;
                power: string | null;
                cylinder: string | null;
                axis: number | null;
                isFoc: boolean;
                costPriceQar: string;
              }[]
            >(
              `
              SELECT "id", "storeId", COALESCE("quantity", 0) AS "quantity", "batchNumber",
                     "power", "cylinder", "axis", COALESCE("isFoc", false) AS "isFoc",
                     COALESCE("costPriceQar", 0)::text AS "costPriceQar"
              FROM "ProductBatch"
              WHERE "productId" = $1
                AND ("status" IS NULL OR "status" = 'ACTIVE')
                AND "quantity" > 0
                AND ("storeId" = $2 OR $2 IS NULL)
                AND COALESCE("isFoc", false) = $3
              ORDER BY
                (CASE WHEN $4::text IS NOT NULL AND "id" = $4 THEN 0 ELSE 1 END) ASC,
                COALESCE("expiryDate", '2999-12-31'::timestamptz) ASC,
                "createdAt" ASC
              FOR UPDATE
              `,
              productId,
              activeStoreId,
              itemIsFoc,
              requestedBatchId
            );

            const pKey = normalizePowerKey(itemPower);
            const cKey = normalizeCylKey(itemCyl);

            const matchingBatches = candidateBatches.filter((b) => {
              if (requestedBatchId) return b.id === requestedBatchId;
              if (itemPower && normalizePowerKey(b.power) !== pKey) return false;
              if (itemCyl && normalizeCylKey(b.cylinder) !== cKey) return false;
              if (itemAxis !== null && b.axis !== itemAxis) return false;
              return true;
            });

            const totalBatchAvail = matchingBatches.reduce((s, b) => s + Number(b.quantity || 0), 0);
            if (totalBatchAvail < qty) {
              throw new BusinessValidationError(
                `Cannot return ${qty} of '${prod.titleEn}'${itemPower ? ` (${itemPower})` : ''}: only ${totalBatchAvail} matching unit(s) available in active store batches.`,
                409
              );
            }

            let remaining = qty;
            let batchOrigCostSum = 0;
            for (const b of matchingBatches) {
              if (remaining <= 0) break;
              const take = Math.min(b.quantity, remaining);
              if (take <= 0) continue;
              if (!primaryBatchId) {
                primaryBatchId = b.id;
                primaryBatchNumber = b.batchNumber;
              }
              const bUnitCost = Number(b.costPriceQar || 0) > 0 ? Number(b.costPriceQar) : Number(prod.costPriceQar || 0);
              batchOrigCostSum += take * bUnitCost;

              await tx.$executeRawUnsafe(
                `
                UPDATE "ProductBatch"
                SET "quantity" = "quantity" - $1,
                    "status" = CASE WHEN ("quantity" - $1) <= 0 THEN 'DEPLETED' ELSE 'ACTIVE' END,
                    "updatedAt" = now()
                WHERE "id" = $2
                `,
                take,
                b.id
              );
              remaining -= take;
            }
            if (!itemIsFoc && batchOrigCostSum > 0) {
              origUnitCost = Math.round((batchOrigCostSum / qty) * 100) / 100;
            }
            await syncProductAndStoreStockFromBatchesInTx(tx, productId, activeStoreId);
            prod.stockQuantity = Math.max(0, prod.stockQuantity - qty);
          } else {
            if (prod.stockQuantity < qty) {
              throw new BusinessValidationError(
                `Cannot return ${qty} of '${prod.titleEn}': only ${prod.stockQuantity} unit(s) remaining in stock.`,
                409
              );
            }
            await tx.$executeRawUnsafe(
              `UPDATE "Product" SET "stockQuantity" = GREATEST(0, "stockQuantity" - $1), "updatedAt" = now() WHERE "id" = $2`,
              qty,
              productId
            );
            await tx.$executeRawUnsafe(
              `
              INSERT INTO "StoreStock" ("storeId", "productId", "stockQuantity", "minStockAlert", "updatedAt")
              VALUES ($1, $2, 0, 3, now())
              ON CONFLICT ("storeId", "productId")
              DO UPDATE SET "stockQuantity" = GREATEST(0, "StoreStock"."stockQuantity" - $3), "updatedAt" = now()
              `,
              activeStoreId,
              productId,
              qty
            );
            prod.stockQuantity = Math.max(0, prod.stockQuantity - qty);
          }
        }

        // Match linked PO Item if PO is attached
        const matchedPoItem = linkedPo
          ? (requestedPoItemId
              ? linkedPoItems.find((pi) => pi.id === requestedPoItemId)
              : linkedPoItems.find(
                  (pi) =>
                    pi.productId === productId &&
                    Boolean(pi.isFoc) === itemIsFoc &&
                    (!itemPower || normalizePowerKey(pi.power) === normalizePowerKey(itemPower))
                )) || null
          : null;

        if (matchedPoItem && matchedPoItem.receivedQuantity > 0) {
          const decQty = Math.min(matchedPoItem.receivedQuantity, qty);
          await tx.$executeRawUnsafe(
            `UPDATE "PurchaseOrderItem" SET "receivedQuantity" = GREATEST(0, "receivedQuantity" - $1) WHERE "id" = $2`,
            decQty,
            matchedPoItem.id
          );
          matchedPoItem.receivedQuantity -= decQty;
        }

        await tx.stockAdjustment.create({
          data: {
            id: crypto.randomUUID(),
            productId,
            storeId: activeStoreId,
            batchId: isWriteOffClaim ? null : primaryBatchId,
            systemQty: sysQtyBefore,
            countedQty: isWriteOffClaim ? sysQtyBefore : Math.max(0, sysQtyBefore - qty),
            deltaQty: isWriteOffClaim ? 0 : -qty,
            reason: isWriteOffClaim ? 'RTV_DAMAGED_CLAIM' : 'RTV',
            note: isWriteOffClaim
              ? `RTV Damaged Claim ${supplier.name} (${returnNumber}) — ${qty}x already out of stock`
              : `Return to vendor ${supplier.name} (${returnNumber})${linkedPo ? ` · PO ${linkedPo.poNumber}` : ''}`,
          },
        });

        const effOrigUnitCost = itemIsFoc ? 0 : Math.max(0, Math.round(origUnitCost * 100) / 100);
        const lineCreditTotal = qty * unitCost;
        const lineOrigTotal = qty * effOrigUnitCost;
        totalAmountQar += lineCreditTotal;
        originalCostTotalQar += lineOrigTotal;
        if (isWriteOffClaim) {
          woCreditTotal += lineCreditTotal;
        } else {
          nonWoCreditTotal += lineCreditTotal;
          nonWoOrigTotal += lineOrigTotal;
        }
        preparedItems.push({
          id: crypto.randomUUID(),
          poItemId: matchedPoItem?.id || null,
          productId,
          productTitle: prod.titleEn,
          sku: prod.sku,
          batchId: primaryBatchId,
          batchNumber: primaryBatchNumber,
          power: itemPower,
          cylinder: itemCyl,
          axis: itemAxis,
          isFoc: itemIsFoc,
          quantity: qty,
          unitCostQar: unitCost,
          originalUnitCostQar: effOrigUnitCost,
          reason: itemReason,
        });
      }

      totalAmountQar = Math.round(totalAmountQar * 100) / 100;
      originalCostTotalQar = Math.round(originalCostTotalQar * 100) / 100;
      const lossAmountQar = Math.round((originalCostTotalQar - totalAmountQar) * 100) / 100;
      const rtvProfitImpact = Math.round(((nonWoCreditTotal - nonWoOrigTotal) + woCreditTotal) * 100) / 100;
      const lossAuditMeta =
        lossAmountQar > 0.005
          ? ` · Bought Cost: ${originalCostTotalQar.toFixed(2)} QAR, Return Loss: -${lossAmountQar.toFixed(2)} QAR`
          : lossAmountQar < -0.005
            ? ` · Bought Cost: ${originalCostTotalQar.toFixed(2)} QAR, Return Gain: +${(-lossAmountQar).toFixed(2)} QAR`
            : '';

      // Apply AP Payable Reduction against linked unpaid PO if requested (overflow credits Vendor Advance Credit matching WPF)
      let apReducedQar = 0;
      let overflowCreditQar = 0;
      if (refundDestination === 'AP_REDUCTION' && linkedPo && totalAmountQar > 0) {
        const unpaidAp = Math.max(0, Math.round((linkedPo.totalAmountQar - linkedPo.paidAmountQar) * 100) / 100);
        apReducedQar = Math.min(totalAmountQar, unpaidAp);
        overflowCreditQar = Math.max(0, Math.round((totalAmountQar - apReducedQar) * 100) / 100);

        if (apReducedQar > 0.005) {
          const newTotalPo = Math.max(0, Math.round((linkedPo.totalAmountQar - apReducedQar) * 100) / 100);
          const newSubPo = Math.max(0, Math.round((linkedPo.subtotalQar - apReducedQar) * 100) / 100);
          const newPayStatus =
            linkedPo.paidAmountQar >= newTotalPo - 0.01
              ? 'PAID'
              : linkedPo.paidAmountQar > 0
                ? 'PARTIALLY_PAID'
                : 'UNPAID';

          await tx.$executeRawUnsafe(
            `
            UPDATE "PurchaseOrder"
            SET "subtotalQar" = $1, "totalAmountQar" = $2, "paymentStatus" = $3::"PoPaymentStatus", "updatedAt" = now()
            WHERE "id" = $4
            `,
            newSubPo,
            newTotalPo,
            newPayStatus,
            linkedPo.id
          );
        }
      }

      await tx.$executeRawUnsafe(
        `
        INSERT INTO "SupplierReturn"
          ("id", "returnNumber", "supplierId", "supplierName", "storeId", "purchaseOrderId", "poNumber",
           "returnDate", "totalAmountQar", "originalCostTotalQar", "lossAmountQar", "apReducedQar", "reason", "refundDestination", "operatorName", "notes", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, $9, $10, $11, $12, $13, $14, $15, now())
        `,
        returnId,
        returnNumber,
        supplier.id,
        supplier.name,
        activeStoreId,
        linkedPo?.id || null,
        linkedPo?.poNumber || poNumber || null,
        totalAmountQar,
        originalCostTotalQar,
        lossAmountQar,
        apReducedQar,
        reason,
        refundDestination,
        operatorName,
        notes
      );

      for (const pi of preparedItems) {
        await tx.$executeRawUnsafe(
          `
          INSERT INTO "SupplierReturnItem"
            ("id", "returnId", "poItemId", "productId", "productTitle", "sku", "batchId", "batchNumber", "power", "cylinder", "axis", "isFoc", "quantity", "unitCostQar", "originalUnitCostQar", "reason")
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
          `,
          pi.id,
          returnId,
          pi.poItemId,
          pi.productId,
          pi.productTitle,
          pi.sku,
          pi.batchId,
          pi.batchNumber,
          pi.power,
          pi.cylinder,
          pi.axis,
          pi.isFoc,
          pi.quantity,
          pi.unitCostQar,
          pi.originalUnitCostQar,
          pi.reason
        );
      }

      if (totalAmountQar > 0) {
        if (refundDestination === 'SUPPLIER_CREDIT') {
          await tx.$executeRawUnsafe(
            `UPDATE "Supplier" SET "advanceCreditBalanceQar" = COALESCE("advanceCreditBalanceQar", 0) + $1, "updatedAt" = now() WHERE "id" = $2`,
            totalAmountQar,
            supplier.id
          );
          await applyTreasuryMutationInTx(tx, {
            txType: 'RTV_CREDIT',
            cashDelta: 0,
            bankDelta: 0,
            profitImpactQar: rtvProfitImpact,
            paymentChannel: 'SUPPLIER_CREDIT',
            referenceType: 'SUPPLIER_RETURN',
            referenceId: returnNumber,
            operatorName,
            notes: `Vendor Advance Credit Note issued for ${supplier.name} (${returnNumber}): +${totalAmountQar.toFixed(2)} QAR${lossAuditMeta}`,
          });
        } else if (refundDestination === 'AP_REDUCTION') {
          let profitImpactPosted = false;
          if (apReducedQar > 0.005) {
            profitImpactPosted = true;
            await applyTreasuryMutationInTx(tx, {
              txType: 'RTV_CREDIT',
              cashDelta: 0,
              bankDelta: 0,
              profitImpactQar: rtvProfitImpact,
              paymentChannel: 'AP_REDUCTION',
              referenceType: 'PURCHASE_ORDER',
              referenceId: linkedPo?.poNumber || returnNumber,
              operatorName,
              notes: `AP Payable Reduction (${returnNumber}) applied to PO ${linkedPo?.poNumber || ''} (-${apReducedQar.toFixed(2)} QAR debt)${lossAuditMeta}`,
            });
          }
          if (overflowCreditQar > 0.005) {
            await tx.$executeRawUnsafe(
              `UPDATE "Supplier" SET "advanceCreditBalanceQar" = COALESCE("advanceCreditBalanceQar", 0) + $1, "updatedAt" = now() WHERE "id" = $2`,
              overflowCreditQar,
              supplier.id
            );
            await applyTreasuryMutationInTx(tx, {
              txType: 'RTV_CREDIT',
              cashDelta: 0,
              bankDelta: 0,
              profitImpactQar: profitImpactPosted ? 0 : rtvProfitImpact,
              paymentChannel: 'SUPPLIER_CREDIT',
              referenceType: 'SUPPLIER_RETURN',
              referenceId: returnNumber,
              operatorName,
              notes: `RTV Excess over PO Balance credited to ${supplier.name} Advance Credit (${returnNumber}): +${overflowCreditQar.toFixed(2)} QAR${!profitImpactPosted ? lossAuditMeta : ''}`,
            });
          }
        } else {
          await applyTreasuryMutationInTx(tx, {
            txType: 'RTV_CREDIT',
            cashDelta: refundDestination === 'CASH_SAFE' ? totalAmountQar : 0,
            bankDelta: refundDestination === 'BANK' ? totalAmountQar : 0,
            profitImpactQar: rtvProfitImpact,
            paymentChannel: refundDestination === 'CASH_SAFE' ? 'CASH' : 'BANK',
            referenceType: 'SUPPLIER_RETURN',
            referenceId: returnNumber,
            operatorName,
            notes: `Vendor Cash/Bank Refund for ${supplier.name} (${returnNumber})${lossAuditMeta}`,
          });
        }
      } else if (refundDestination === 'NO_REFUND' || Math.abs(rtvProfitImpact) > 0.005) {
        await applyTreasuryMutationInTx(tx, {
          txType: 'RTV_CREDIT',
          cashDelta: 0,
          bankDelta: 0,
          profitImpactQar: rtvProfitImpact,
          paymentChannel: refundDestination,
          referenceType: 'SUPPLIER_RETURN',
          referenceId: returnNumber,
          operatorName,
          notes: `Vendor Return (${refundDestination === 'NO_REFUND' ? 'Without Refund' : 'Zero Credit'}) ${supplier.name} (${returnNumber})${lossAuditMeta}`,
        });
      }

      await writeAuditLog(tx, {
        action: 'SUPPLIER_RETURN_CREATED',
        userId: session.userId,
        cashierName: operatorName,
        storeId: activeStoreId,
        entityType: 'SUPPLIER_RETURN',
        entityId: returnId,
        details: `Created RTV ${returnNumber} for ${supplier.name}: ${totalAmountQar.toFixed(2)} QAR -> ${refundDestination}${linkedPo ? ` (PO: ${linkedPo.poNumber})` : ''}${lossAuditMeta}`,
      });

      return {
        success: true,
        supplierReturn: {
          id: returnId,
          returnNumber,
          supplierId: supplier.id,
          supplierName: supplier.name,
          storeId: activeStoreId,
          purchaseOrderId: linkedPo?.id || null,
          poNumber: linkedPo?.poNumber || poNumber || null,
          totalAmountQar,
          originalCostTotalQar,
          lossAmountQar,
          apReducedQar,
          reason,
          refundDestination,
          operatorName,
          notes,
        },
        items: preparedItems,
      };
    },
    { timeout: 25000 }
  );
}

async function handleDeleteSupplierReturn(
  body: ApiBody,
  session: { userId: string; fullName: string; activeStoreId: string }
) {
  const id = cleanOptStr(body.id) || cleanOptStr(body.returnId);
  if (!id) throw new BusinessValidationError('Supplier Return ID is required.');

  return prisma.$transaction(
    async (tx: TxClient) => {
      const rows = await tx.$queryRawUnsafe<
        {
          id: string;
          returnNumber: string;
          supplierId: string;
          supplierName: string;
          storeId: string | null;
          purchaseOrderId: string | null;
          totalAmountQar: string;
          apReducedQar: string;
          refundDestination: string;
        }[]
      >(
        `SELECT "id", "returnNumber", "supplierId", "supplierName", "storeId", "purchaseOrderId",
                COALESCE("totalAmountQar", 0)::text AS "totalAmountQar",
                COALESCE("apReducedQar", 0)::text AS "apReducedQar",
                "refundDestination"
         FROM "SupplierReturn" WHERE "id" = $1 FOR UPDATE`,
        id
      );

      if (rows.length === 0) {
        throw new BusinessValidationError('Supplier Return note not found.', 404);
      }
      const sr = rows[0];
      const totalAmt = Number(sr.totalAmountQar || 0);
      const apReduced = Number(sr.apReducedQar || 0);
      const activeStoreId = sr.storeId || (await resolveActiveStoreId(tx, session.activeStoreId));
      const items = await tx.$queryRawUnsafe<
        {
          id: string;
          poItemId: string | null;
          productId: string;
          batchId: string | null;
          power: string | null;
          cylinder: string | null;
          axis: number | null;
          isFoc: boolean;
          quantity: number;
          unitCostQar: string;
          originalUnitCostQar: string;
        }[]
      >(
        `
        SELECT "id", "poItemId", "productId", "batchId", "power", "cylinder", "axis",
               COALESCE("isFoc", false) AS "isFoc", "quantity"::int AS "quantity",
               COALESCE("unitCostQar", 0)::text AS "unitCostQar",
               COALESCE("originalUnitCostQar", 0)::text AS "originalUnitCostQar"
        FROM "SupplierReturnItem"
        WHERE "returnId" = $1
        `,
        sr.id
      );

      let revProfitImpact = 0;
      for (const it of items) {
        if (!it.isFoc) {
          const lineCredit = it.quantity * Number(it.unitCostQar || 0);
          const origU = Number(it.originalUnitCostQar || 0) > 0 ? Number(it.originalUnitCostQar) : Number(it.unitCostQar || 0);
          const lineOrig = it.quantity * origU;
          if (it.batchId && it.batchId.startsWith('WO:')) {
            revProfitImpact -= lineCredit;
          } else {
            revProfitImpact -= lineCredit - lineOrig;
          }
        }
      }
      revProfitImpact = Math.round(revProfitImpact * 100) / 100;

      // 1. Reverse financial settlement safely
      if (totalAmt > 0.005) {
        if (sr.refundDestination === 'AP_REDUCTION') {
          let revProfitPosted = false;
          const overflowCredit = Math.max(0, Math.round((totalAmt - apReduced) * 100) / 100);
          if (overflowCredit > 0.005) {
            const supRows = await tx.$queryRawUnsafe<{ bal: string }[]>(
              `SELECT COALESCE("advanceCreditBalanceQar", 0)::text AS "bal" FROM "Supplier" WHERE "id" = $1 FOR UPDATE`,
              sr.supplierId
            );
            const curCredit = Number(supRows[0]?.bal || 0);
            if (curCredit + 0.01 < overflowCredit) {
              throw new BusinessValidationError(
                `Cannot delete return '${sr.returnNumber}': ${overflowCredit.toFixed(2)} QAR overflow vendor advance credit has already been spent (remaining balance: ${curCredit.toFixed(2)} QAR).`,
                409
              );
            }
            await tx.$executeRawUnsafe(
              `UPDATE "Supplier" SET "advanceCreditBalanceQar" = GREATEST(0, COALESCE("advanceCreditBalanceQar", 0) - $1), "updatedAt" = now() WHERE "id" = $2`,
              overflowCredit,
              sr.supplierId
            );
            revProfitPosted = true;
            await applyTreasuryMutationInTx(tx, {
              txType: 'MANUAL_ADJUSTMENT',
              cashDelta: 0,
              bankDelta: 0,
              profitImpactQar: revProfitImpact,
              paymentChannel: 'SUPPLIER_CREDIT',
              referenceType: 'SUPPLIER_RETURN_REVERSAL',
              referenceId: sr.returnNumber,
              operatorName: session.fullName,
              notes: `Reversed Supplier Return overflow Advance Credit ${sr.returnNumber} (-${overflowCredit.toFixed(2)} QAR)`,
            });
          }
          if (sr.purchaseOrderId && apReduced > 0) {
            const poRows = await tx.$queryRawUnsafe<
              { id: string; subtotalQar: string; totalAmountQar: string; paidAmountQar: string }[]
            >(
              `SELECT "id", COALESCE("subtotalQar", 0)::text AS "subtotalQar", COALESCE("totalAmountQar", 0)::text AS "totalAmountQar", COALESCE("paidAmountQar", 0)::text AS "paidAmountQar" FROM "PurchaseOrder" WHERE "id" = $1 FOR UPDATE`,
              sr.purchaseOrderId
            );
            if (poRows.length > 0) {
              const po = poRows[0];
              const restoredSub = Math.round((Number(po.subtotalQar) + apReduced) * 100) / 100;
              const restoredTot = Math.round((Number(po.totalAmountQar) + apReduced) * 100) / 100;
              const paid = Number(po.paidAmountQar || 0);
              const newPayStatus = paid >= restoredTot - 0.01 ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'UNPAID';
              await tx.$executeRawUnsafe(
                `UPDATE "PurchaseOrder" SET "subtotalQar" = $1, "totalAmountQar" = $2, "paymentStatus" = $3::"PoPaymentStatus", "updatedAt" = now() WHERE "id" = $4`,
                restoredSub,
                restoredTot,
                newPayStatus,
                po.id
              );
            }
            await applyTreasuryMutationInTx(tx, {
              txType: 'MANUAL_ADJUSTMENT',
              cashDelta: 0,
              bankDelta: 0,
              profitImpactQar: revProfitPosted ? 0 : revProfitImpact,
              paymentChannel: 'AP_REDUCTION',
              referenceType: 'SUPPLIER_RETURN_REVERSAL',
              referenceId: sr.returnNumber,
              operatorName: session.fullName,
              notes: `Reversed AP Reduction from Supplier Return ${sr.returnNumber} (+${apReduced.toFixed(2)} QAR AP restored)`,
            });
          }
        } else if (sr.refundDestination === 'SUPPLIER_CREDIT') {
          const supRows = await tx.$queryRawUnsafe<{ bal: string }[]>(
            `SELECT COALESCE("advanceCreditBalanceQar", 0)::text AS "bal" FROM "Supplier" WHERE "id" = $1 FOR UPDATE`,
            sr.supplierId
          );
          const curCredit = Number(supRows[0]?.bal || 0);
          if (curCredit + 0.01 < totalAmt) {
            throw new BusinessValidationError(
              `Cannot delete return '${sr.returnNumber}': ${totalAmt.toFixed(2)} QAR vendor advance credit has already been spent (remaining balance: ${curCredit.toFixed(2)} QAR).`,
              409
            );
          }
          await tx.$executeRawUnsafe(
            `UPDATE "Supplier" SET "advanceCreditBalanceQar" = GREATEST(0, COALESCE("advanceCreditBalanceQar", 0) - $1), "updatedAt" = now() WHERE "id" = $2`,
            totalAmt,
            sr.supplierId
          );
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: 0,
            bankDelta: 0,
            profitImpactQar: revProfitImpact,
            paymentChannel: 'SUPPLIER_CREDIT',
            referenceType: 'SUPPLIER_RETURN_REVERSAL',
            referenceId: sr.returnNumber,
            operatorName: session.fullName,
            notes: `Reversed Supplier Advance Credit ${sr.returnNumber} (-${totalAmt.toFixed(2)} QAR vendor credit)`,
          });
        } else {
          await applyTreasuryMutationInTx(tx, {
            txType: 'MANUAL_ADJUSTMENT',
            cashDelta: sr.refundDestination === 'CASH_SAFE' ? -totalAmt : 0,
            bankDelta: sr.refundDestination === 'BANK' ? -totalAmt : 0,
            profitImpactQar: revProfitImpact,
            paymentChannel: sr.refundDestination === 'CASH_SAFE' ? 'CASH' : 'BANK',
            referenceType: 'SUPPLIER_RETURN_REVERSAL',
            referenceId: sr.returnNumber,
            operatorName: session.fullName,
            notes: `Reversed Supplier Return ${sr.returnNumber} (${sr.supplierName})`,
            enforceSufficiency: true,
          });
        }
      } else if (sr.refundDestination === 'NO_REFUND' || Math.abs(revProfitImpact) > 0.005) {
        await applyTreasuryMutationInTx(tx, {
          txType: 'MANUAL_ADJUSTMENT',
          cashDelta: 0,
          bankDelta: 0,
          profitImpactQar: revProfitImpact,
          paymentChannel: sr.refundDestination,
          referenceType: 'SUPPLIER_RETURN_REVERSAL',
          referenceId: sr.returnNumber,
          operatorName: session.fullName,
          notes: `Reversed ${sr.refundDestination === 'NO_REFUND' ? 'Without-Refund' : 'Zero-Credit'} Supplier Return ${sr.returnNumber} (${sr.supplierName})`,
        });
      }

      // 2. Restore exact batch, optical specs & linked PO received qty
      for (const it of items) {
        if (it.poItemId) {
          await tx.$executeRawUnsafe(
            `UPDATE "PurchaseOrderItem" SET "receivedQuantity" = "receivedQuantity" + $1 WHERE "id" = $2`,
            it.quantity,
            it.poItemId
          );
        }

        if (it.batchId && it.batchId.startsWith('WO:')) {
          await tx.stockAdjustment.create({
            data: {
              id: crypto.randomUUID(),
              productId: it.productId,
              storeId: activeStoreId,
              batchId: null,
              systemQty: 0,
              countedQty: 0,
              deltaQty: 0,
              reason: 'RTV_REVERSAL',
              note: `Reverted RTV Damaged Claim ${sr.returnNumber} (${it.quantity}x remains out of stock in Damage)`,
            },
          });
          continue;
        }

        const prodRows = await tx.$queryRawUnsafe<{ stockQuantity: number }[]>(
          `SELECT COALESCE("stockQuantity", 0) AS "stockQuantity" FROM "Product" WHERE "id" = $1 FOR UPDATE`,
          it.productId
        );
        if (prodRows.length > 0) {
          const sysBefore = prodRows[0].stockQuantity;
          const restoredBatchId = await restoreStockInTx(tx, {
            productId: it.productId,
            storeId: activeStoreId,
            batchId: it.batchId,
            quantity: it.quantity,
            power: it.power,
            cylinder: it.cylinder,
            axis: it.axis,
            costPriceQar: Number(
              (Number(it.originalUnitCostQar || 0) > 0 ? it.originalUnitCostQar : it.unitCostQar) || 0
            ),
            isFoc: Boolean(it.isFoc),
            restockBatchPrefix: 'RTV-REV',
          });
          await tx.stockAdjustment.create({
            data: {
              id: crypto.randomUUID(),
              productId: it.productId,
              storeId: activeStoreId,
              batchId: restoredBatchId,
              systemQty: sysBefore,
              countedQty: sysBefore + it.quantity,
              deltaQty: it.quantity,
              reason: 'COUNT_CORRECTION',
              note: `Reverted Supplier Return ${sr.returnNumber} (${sr.supplierName})`,
            },
          });
        }
      }

      await tx.supplierReturnItem.deleteMany({ where: { returnId: sr.id } });
      await tx.supplierReturn.delete({ where: { id: sr.id } });

      await writeAuditLog(tx, {
        action: 'SUPPLIER_RETURN_DELETED',
        userId: session.userId,
        cashierName: session.fullName,
        storeId: activeStoreId,
        entityType: 'SUPPLIER_RETURN',
        entityId: sr.id,
        details: `Deleted & reverted Supplier Return ${sr.returnNumber} (${sr.supplierName}, ${totalAmt.toFixed(2)} QAR)`,
      });

      return { success: true, deletedReturnNumber: sr.returnNumber };
    },
    { timeout: 25000 }
  );
}
