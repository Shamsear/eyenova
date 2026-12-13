import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireSession } from '@/lib/server-auth';

interface CardexRawEntry {
  timestamp: Date | string;
  transactionType: string;
  typeBadgeText: string;
  typeBadgeVariant: string;
  referenceNumber: string;
  documentType: string;
  documentId: string;
  partyName: string;
  operator: string;
  power: string;
  cylinder?: string;
  axis?: number | null;
  quantityDelta: number;
  unitPriceQar?: number;
  batchNumber: string;
  expiryDate?: string | null;
  notes: string;
  status: string;
  runningBalance?: number;
}

export function normalizePower(pwr: string | null | undefined): string {
  if (!pwr) return 'Plano (0.00)';
  const s = pwr.trim();
  const upper = s.toUpperCase();
  if (
    upper === 'PLANO' ||
    upper === 'PLANO (0.00)' ||
    upper === '0.00' ||
    upper === '0' ||
    upper === '0.0'
  ) {
    return 'Plano (0.00)';
  }
  const clean = s.replace(/^[Pp][Ww][Rr]\s*/, '').replace(/^\+/, '');
  const num = parseFloat(clean);
  if (!isNaN(num)) {
    return num >= 0 ? `+${num.toFixed(2)}` : `${num.toFixed(2)}`;
  }
  return s;
}

export function powersMatch(
  p1: string | null | undefined,
  p2: string | null | undefined
): boolean {
  return normalizePower(p1).toLowerCase() === normalizePower(p2).toLowerCase();
}

function sortPowers(powers: string[]): string[] {
  return [...powers].sort((a, b) => {
    const aIsPlano = a.toLowerCase().includes('plano');
    const bIsPlano = b.toLowerCase().includes('plano');
    if (aIsPlano && !bIsPlano) return -1;
    if (!aIsPlano && bIsPlano) return 1;

    const numA = parseFloat(a.replace(/^\+/, ''));
    const numB = parseFloat(b.replace(/^\+/, ''));

    if (!isNaN(numA) && !isNaN(numB)) {
      return numA - numB;
    }
    return a.localeCompare(b);
  });
}

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get('mode')?.trim();
    const productId = searchParams.get('productId')?.trim();
    const powerFilter = searchParams.get('power')?.trim() || 'ALL';
    const fromDateStr = searchParams.get('fromDate')?.trim();
    const toDateStr = searchParams.get('toDate')?.trim();

    // Mode: BRAND LEDGER AUDIT
    if (mode === 'brand') {
      const brandParam = searchParams.get('brand')?.trim() || 'All Brands';
      const isAllBrands = !brandParam || brandParam.toLowerCase() === 'all brands' || brandParam.toUpperCase() === 'ALL';

      const brandProductsRaw = await prisma.product.findMany({
        where: {
          isActive: true,
          ...(!isAllBrands ? { brandName: { equals: brandParam, mode: 'insensitive' } } : {}),
        },
        include: {
          batches: {
            select: { quantity: true, costPriceQar: true, isFoc: true },
          },
        },
        orderBy: [{ brandName: 'asc' }, { titleEn: 'asc' }],
      });

      const prodIds = brandProductsRaw.map((p) => p.id);
      if (prodIds.length === 0) {
        return NextResponse.json({
          brandSummary: {
            brandName: brandParam,
            totalProductsCount: 0,
            physicalShelfStock: 0,
            totalShelfValueQar: 0,
            totalReceivedUnits: 0,
            totalSoldUnits: 0,
            totalReturnedUnits: 0,
            totalAdjustedUnits: 0,
            totalWrittenOffUnits: 0,
          },
          brandProducts: [],
          entries: [],
        });
      }

      const [poItems, spItems, orderItems, returns, supplierReturnItems, adjs, writeOffs] = await Promise.all([
        prisma.purchaseOrderItem.findMany({
          where: { productId: { in: prodIds }, receivedQuantity: { gt: 0 } },
          include: { PurchaseOrder: { include: { Supplier: true } } },
        }),
        prisma.supplierPurchaseItem.findMany({
          where: { productId: { in: prodIds } },
          include: { SupplierPurchase: true },
        }),
        prisma.orderItem.findMany({
          where: { productId: { in: prodIds } },
          include: { order: true },
        }),
        prisma.orderReturnItem.findMany({
          where: { productId: { in: prodIds } },
          include: { orderReturn: { include: { order: true } } },
        }),
        prisma.supplierReturnItem.findMany({
          where: { productId: { in: prodIds } },
          include: { SupplierReturn: true },
        }),
        prisma.stockAdjustment.findMany({ where: { productId: { in: prodIds } } }),
        prisma.inventoryWriteOff.findMany({ where: { productId: { in: prodIds } } }),
      ]);

      const prodLookup = new Map(brandProductsRaw.map((p) => [p.id, p]));
      const prodStats = new Map<string, { rec: number; sold: number; ret: number }>();
      prodIds.forEach((id) => prodStats.set(id, { rec: 0, sold: 0, ret: 0 }));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rawBrandEntries: any[] = [];
      let totRec = 0;
      let totSold = 0;
      let totRet = 0;
      let totAdj = 0;
      let totWo = 0;

      for (const poi of poItems) {
        const p = prodLookup.get(poi.productId);
        totRec += poi.receivedQuantity;
        prodStats.get(poi.productId)!.rec += poi.receivedQuantity;
        rawBrandEntries.push({
          timestamp: poi.PurchaseOrder.receivedDate || poi.createdAt,
          productTitle: p?.titleEn || '',
          productSku: p?.sku || '',
          transactionType: 'INBOUND_PO',
          typeBadgeText: 'INBOUND PO',
          typeBadgeVariant: 'success',
          referenceNumber: poi.PurchaseOrder.poNumber,
          documentType: 'PURCHASE_ORDER',
          documentId: poi.id,
          partyName: poi.PurchaseOrder.Supplier?.name || 'Supplier',
          operator: poi.PurchaseOrder.createdByName || 'Procurement',
          power: normalizePower(poi.power),
          cylinder: poi.cylinder || '',
          axis: poi.axis,
          quantityDelta: poi.receivedQuantity,
          unitPriceQar: Number(poi.unitCostQar || 0),
          batchNumber: poi.batchNumber || '',
          expiryDate: poi.expiryDate ? poi.expiryDate.toISOString() : null,
          notes: poi.PurchaseOrder.notes || `PO ${poi.PurchaseOrder.poNumber}`,
          status: 'RECEIVED',
        });
      }

      for (const spi of spItems) {
        if (spi.SupplierPurchase.notes?.includes('Received against PO')) continue;
        const p = prodLookup.get(spi.productId);
        totRec += spi.quantity;
        prodStats.get(spi.productId)!.rec += spi.quantity;
        rawBrandEntries.push({
          timestamp: spi.SupplierPurchase.receivedAt,
          productTitle: p?.titleEn || spi.productTitle,
          productSku: p?.sku || spi.sku || '',
          transactionType: 'INBOUND_RECEIPT',
          typeBadgeText: 'INBOUND RECEIPT',
          typeBadgeVariant: 'success',
          referenceNumber: spi.SupplierPurchase.invoiceNumber || 'GRN',
          documentType: 'SUPPLIER_PURCHASE',
          documentId: spi.id,
          partyName: spi.SupplierPurchase.supplierName,
          operator: spi.SupplierPurchase.operatorName || 'Staff',
          power: normalizePower(spi.power),
          cylinder: spi.cylinder || '',
          axis: spi.axis,
          quantityDelta: spi.quantity,
          unitPriceQar: Number(spi.unitCostQar || 0),
          batchNumber: spi.batchNumber || '',
          expiryDate: spi.expiryDate ? spi.expiryDate.toISOString() : null,
          notes: spi.SupplierPurchase.notes || 'Supplier Invoice Receipt',
          status: 'RECEIVED',
        });
      }

      for (const oi of orderItems) {
        const ordStatus = String(oi.order.orderStatus || '').toUpperCase();
        const returnedQty = Number(oi.returnedQuantity || 0);
        if (oi.isBackorder) continue;
        if ((ordStatus === 'CANCELLED' || ordStatus === 'VOIDED' || ordStatus === 'REFUNDED') && returnedQty <= 0) continue;
        const p = prodLookup.get(oi.productId);
        totSold += oi.quantity;
        prodStats.get(oi.productId)!.sold += oi.quantity;
        rawBrandEntries.push({
          timestamp: oi.order.createdAt,
          productTitle: p?.titleEn || '',
          productSku: p?.sku || '',
          transactionType: oi.order.orderSource?.includes('SHOPIFY') ? 'ONLINE_SALE' : 'POS_SALE',
          typeBadgeText: oi.order.orderSource || 'SALE',
          typeBadgeVariant: 'info',
          referenceNumber: oi.order.orderNumber,
          documentType: 'ORDER',
          documentId: oi.orderId,
          partyName: oi.order.customerName || 'Walk-in',
          operator: oi.order.salespersonName || 'Cashier',
          power: normalizePower(oi.power?.toString()),
          cylinder: oi.cylinder?.toString() || '',
          axis: oi.axis,
          quantityDelta: -oi.quantity,
          unitPriceQar: Number(oi.unitPriceQar || 0),
          batchNumber: '',
          expiryDate: null,
          notes: oi.order.notes || '',
          status: oi.order.orderStatus,
        });
      }

      for (const ri of returns) {
        if (ri.restocked === false) continue;
        const p = prodLookup.get(ri.productId);
        totRet += ri.quantity;
        prodStats.get(ri.productId)!.ret += ri.quantity;
        rawBrandEntries.push({
          timestamp: ri.orderReturn.createdAt,
          productTitle: p?.titleEn || '',
          productSku: p?.sku || '',
          transactionType: 'RETURN',
          typeBadgeText: ri.condition === 'EXCHANGE_IN' ? 'EXCHANGE IN' : 'RETURN',
          typeBadgeVariant: 'warning',
          referenceNumber: ri.orderReturn.creditNoteNo || ri.orderReturn.returnNum,
          documentType: 'ORDER_RETURN',
          documentId: ri.returnId,
          partyName: ri.orderReturn.order?.customerName || 'Customer',
          operator: ri.orderReturn.processedBy || 'Staff',
          power: normalizePower(ri.power),
          cylinder: '',
          axis: null,
          quantityDelta: ri.quantity,
          unitPriceQar: Number(ri.refundPrice || 0),
          batchNumber: '',
          expiryDate: null,
          notes: ri.orderReturn.reason || 'Return',
          status: ri.orderReturn.status,
        });
      }

      for (const sri of supplierReturnItems) {
        const rtv = sri.SupplierReturn;
        const p = prodLookup.get(sri.productId);
        totAdj -= sri.quantity;
        rawBrandEntries.push({
          timestamp: rtv.returnDate || rtv.createdAt,
          productTitle: p?.titleEn || sri.productTitle || '',
          productSku: p?.sku || '',
          transactionType: 'RTV',
          typeBadgeText: 'RTV RETURN',
          typeBadgeVariant: 'danger',
          referenceNumber: rtv.returnNumber,
          documentType: 'SUPPLIER_RETURN',
          documentId: sri.id,
          partyName: rtv.supplierName || 'Vendor',
          operator: rtv.operatorName || 'Admin',
          power: normalizePower(sri.power),
          cylinder: sri.cylinder || '',
          axis: sri.axis,
          quantityDelta: -sri.quantity,
          unitPriceQar: sri.isFoc ? 0 : Number(sri.unitCostQar || 0),
          batchNumber: sri.batchNumber || '',
          expiryDate: null,
          notes: `Return to Vendor (${rtv.refundDestination}): ${sri.reason || rtv.reason}${rtv.poNumber ? ` · PO ${rtv.poNumber}` : ''}`,
          status: rtv.refundDestination || 'SUPPLIER_CREDIT',
        });
      }

      for (const adj of adjs) {
        if (
          adj.reason === 'SHOPIFY_SALE' ||
          adj.reason === 'ONLINE_DELIVERY' ||
          adj.reason === 'RETURN_SCRAP' ||
          adj.reason === 'RTV' ||
          adj.reason === 'RETURN_TO_VENDOR' ||
          adj.reason === 'SALE' ||
          adj.reason === 'RETURN' ||
          (adj.reason === 'DAMAGED' && (adj.note || '').startsWith('Returned to vendor '))
        ) {
          continue;
        }
        const p = prodLookup.get(adj.productId);
        totAdj += adj.deltaQty;
        rawBrandEntries.push({
          timestamp: adj.createdAt,
          productTitle: p?.titleEn || '',
          productSku: p?.sku || '',
          transactionType: 'ADJUSTMENT',
          typeBadgeText: 'ADJUSTMENT',
          typeBadgeVariant: 'neutral',
          referenceNumber: 'AUDIT',
          documentType: 'STOCK_ADJUSTMENT',
          documentId: adj.id,
          partyName: 'Inventory Count',
          operator: 'Auditor',
          power: 'Standard',
          cylinder: '',
          axis: null,
          quantityDelta: adj.deltaQty,
          unitPriceQar: 0,
          batchNumber: '',
          expiryDate: null,
          notes: `${adj.reason}: ${adj.note || ''}`,
          status: 'APPLIED',
        });
      }

      for (const wo of writeOffs) {
        const p = prodLookup.get(wo.productId);
        const isNonRestockedReturn = (wo.notes || '').startsWith('Non-restocked return ');
        if (!isNonRestockedReturn) {
          totWo += wo.quantity;
        }
        rawBrandEntries.push({
          timestamp: wo.date || wo.createdAt,
          productTitle: p?.titleEn || '',
          productSku: p?.sku || '',
          transactionType: isNonRestockedReturn ? 'ADJUSTMENT' : 'WRITEOFF',
          typeBadgeText: isNonRestockedReturn ? 'RETURN SCRAP' : 'WRITE-OFF',
          typeBadgeVariant: 'danger',
          referenceNumber: isNonRestockedReturn ? 'RET-SCRAP' : 'WRITE-OFF',
          documentType: 'INVENTORY_WRITEOFF',
          documentId: wo.id,
          partyName: isNonRestockedReturn ? 'Damaged Return' : 'Inventory Loss',
          operator: wo.writtenOffBy || 'Staff',
          power: normalizePower(wo.power),
          cylinder: wo.cylinder || '',
          axis: wo.axis,
          quantityDelta: isNonRestockedReturn ? 0 : -wo.quantity,
          unitPriceQar: Number(wo.unitCostQar || 0),
          batchNumber: '',
          expiryDate: null,
          notes: `${wo.reason}: ${wo.notes || ''}`,
          status: isNonRestockedReturn ? 'SCRAP_ON_RETURN' : 'WRITTEN_OFF',
        });
      }

      rawBrandEntries.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      let rb = 0;
      for (const e of rawBrandEntries) {
        rb += e.quantityDelta;
        e.runningBalance = rb;
      }

      let brandFiltered = rawBrandEntries;
      if (fromDateStr) {
        const fd = new Date(fromDateStr);
        fd.setHours(0, 0, 0, 0);
        brandFiltered = brandFiltered.filter((e) => new Date(e.timestamp) >= fd);
      }
      if (toDateStr) {
        const td = new Date(toDateStr);
        td.setHours(23, 59, 59, 999);
        brandFiltered = brandFiltered.filter((e) => new Date(e.timestamp) <= td);
      }

      let physShelfTotal = 0;
      let shelfValueTotal = 0;
      const brandProducts = brandProductsRaw.map((p) => {
        const bSum = p.batches.reduce((s, b) => s + Math.max(0, b.quantity || 0), 0);
        const shelfQty = p.batches.length > 0 ? bSum : p.stockQuantity;
        const val =
          p.batches.length > 0
            ? p.batches.reduce(
                (s, b) =>
                  s + Math.max(0, b.quantity || 0) * (b.isFoc ? 0 : Number(b.costPriceQar || p.costPriceQar || 0)),
                0
              )
            : shelfQty * Number(p.costPriceQar || 0);
        physShelfTotal += shelfQty;
        shelfValueTotal += val;
        const st = prodStats.get(p.id)!;
        return {
          productId: p.id,
          titleEn: p.titleEn,
          sku: p.sku,
          barcode: p.barcode || '',
          brandName: p.brandName || '',
          physicalShelfStock: shelfQty,
          activeBatchesCount: p.batches.filter((b) => (b.quantity || 0) > 0).length,
          basePriceQar: Number(p.basePriceQar || 0),
          costPriceQar: Number(p.costPriceQar || 0),
          totalShelfValueQar: Math.round(val * 100) / 100,
          totalReceived: st.rec,
          totalSold: st.sold,
          totalReturned: st.ret,
        };
      });

      const calculatedBalance = totRec - totSold + totRet + totAdj - totWo;
      const discrepancyDelta = physShelfTotal - calculatedBalance;

      return NextResponse.json({
        brandSummary: {
          brandName: brandParam,
          totalProductsCount: brandProducts.length,
          physicalShelfStock: physShelfTotal,
          totalShelfValueQar: Math.round(shelfValueTotal * 100) / 100,
          totalReceivedUnits: totRec,
          totalSoldUnits: totSold,
          totalReturnedUnits: totRet,
          totalAdjustedUnits: totAdj,
          totalWrittenOffUnits: totWo,
          calculatedBalance,
          discrepancyDelta,
          isBalanced: discrepancyDelta === 0,
        },
        brandProducts,
        entries: [...brandFiltered].reverse(),
      });
    }

    // ──────────────────────────────────────────────
    // Mode: BRANDS LIST
    // ──────────────────────────────────────────────
    if (mode === 'brands') {
      const distinctBrands = await prisma.product.findMany({
        where: {
          isActive: true,
          brandName: { not: null },
        },
        select: { brandName: true },
        distinct: ['brandName'],
        orderBy: { brandName: 'asc' },
      });

      const brands = ['All Brands'];
      distinctBrands.forEach((b) => {
        if (b.brandName && b.brandName.trim()) {
          brands.push(b.brandName.trim());
        }
      });
      return NextResponse.json({ brands });
    }

    // ──────────────────────────────────────────────
    // Mode: PRODUCTS SEARCH
    // ──────────────────────────────────────────────
    if (mode === 'products') {
      const q = searchParams.get('q')?.trim() || '';
      const brand = searchParams.get('brand')?.trim();

      const where: Prisma.ProductWhereInput = { isActive: true };
      if (brand && brand !== 'All Brands' && brand !== 'ALL') {
        where.brandName = { equals: brand, mode: 'insensitive' };
      }
      if (q) {
        where.OR = [
          { titleEn: { contains: q, mode: 'insensitive' } },
          { sku: { contains: q, mode: 'insensitive' } },
          { barcode: { contains: q, mode: 'insensitive' } },
          { brandName: { contains: q, mode: 'insensitive' } },
        ];
      }

      const products = await prisma.product.findMany({
        where,
        take: 5000,
        orderBy: [{ brandName: 'asc' }, { titleEn: 'asc' }],
        select: {
          id: true,
          sku: true,
          barcode: true,
          titleEn: true,
          brandName: true,
          collectionName: true,
          productType: true,
          stockQuantity: true,
          basePriceQar: true,
          costPriceQar: true,
        },
      });

      return NextResponse.json({
        products: products.map((p) => ({
          ...p,
          basePriceQar: Number(p.basePriceQar),
          costPriceQar: Number(p.costPriceQar),
        })),
      });
    }

    // ──────────────────────────────────────────────
    // Mode: POWERS FOR PRODUCT
    // ──────────────────────────────────────────────
    if (mode === 'powers') {
      if (!productId) {
        return NextResponse.json(
          { error: 'productId is required for powers mode' },
          { status: 400 }
        );
      }

      const powerSet = new Set<string>();

      // 1. Batches
      const batchPowers = await prisma.productBatch.findMany({
        where: { productId, power: { not: null } },
        select: { power: true },
        distinct: ['power'],
      });
      batchPowers.forEach((b) => {
        if (b.power) powerSet.add(normalizePower(b.power));
      });

      // 2. PO items
      const poPowers = await prisma.purchaseOrderItem.findMany({
        where: { productId, power: { not: null } },
        select: { power: true },
        distinct: ['power'],
      });
      poPowers.forEach((p) => {
        if (p.power) powerSet.add(normalizePower(p.power));
      });

      // 3. Order items
      const orderPowers = await prisma.orderItem.findMany({
        where: { productId, power: { not: null } },
        select: { power: true },
        distinct: ['power'],
      });
      orderPowers.forEach((o) => {
        if (o.power !== null) powerSet.add(normalizePower(o.power.toString()));
      });

      // 4. Product availablePowers
      const prod = await prisma.product.findUnique({
        where: { id: productId },
        select: { availablePowers: true, power: true },
      });
      if (prod?.power !== null && prod?.power !== undefined) {
        powerSet.add(normalizePower(prod.power.toString()));
      }
      if (prod?.availablePowers && Array.isArray(prod.availablePowers)) {
        prod.availablePowers.forEach((p) => {
          if (p) powerSet.add(normalizePower(p));
        });
      }

      const sorted = sortPowers(Array.from(powerSet));
      return NextResponse.json({ powers: ['All Powers', ...sorted] });
    }

    // ──────────────────────────────────────────────
    // Default: FULL CARDEX REPORT
    // ──────────────────────────────────────────────
    if (!productId) {
      return NextResponse.json(
        { error: 'productId parameter is required' },
        { status: 400 }
      );
    }

    const isPowerSpecific =
      Boolean(powerFilter) &&
      powerFilter !== 'All Powers' &&
      powerFilter !== 'ALL';
    const targetPower = isPowerSpecific ? normalizePower(powerFilter) : null;

    // 1. Fetch Product
    const product = await prisma.product.findUnique({
      where: { id: productId },
    });

    if (!product) {
      return NextResponse.json(
        { error: 'Product not found' },
        { status: 404 }
      );
    }

    // 2. Fetch Active Batches
    const batches = await prisma.productBatch.findMany({
      where: { productId },
      orderBy: [{ expiryDate: 'asc' }],
    });

    let shelfCount = 0;
    const activeBatches: Record<string, unknown>[] = [];
    const now = new Date();
    const ninetyDays = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);

    batches.forEach((b) => {
      const bPower = b.power || null;
      if (isPowerSpecific && !powersMatch(bPower, targetPower)) {
        return;
      }

      const qty = b.quantity || 0;
      shelfCount += qty;

      let expiryBadgeVariant: 'success' | 'warning' | 'danger' = 'success';
      let expiryBadgeText = 'HEALTHY';
      if (b.expiryDate) {
        const exp = new Date(b.expiryDate);
        if (exp < now) {
          expiryBadgeVariant = 'danger';
          expiryBadgeText = 'EXPIRED';
        } else if (exp <= ninetyDays) {
          expiryBadgeVariant = 'warning';
          expiryBadgeText = 'NEAR EXPIRY';
        }
      }

      activeBatches.push({
        batchId: b.id,
        batchNumber: b.batchNumber || 'LOT-UNASSIGNED',
        power: normalizePower(bPower),
        cylinder: b.cylinder || '',
        axis: b.axis,
        quantity: qty,
        costPriceQar: Number(b.costPriceQar),
        isFoc: Boolean(b.isFoc),
        totalValueQar: qty * (b.isFoc ? 0 : Number(b.costPriceQar)),
        expiryDate: b.expiryDate ? b.expiryDate.toISOString() : null,
        status: b.status,
        expiryBadgeText,
        expiryBadgeVariant,
      });
    });

    // 3. Raw Timeline Entries Collector
    const rawEntries: CardexRawEntry[] = [];

    // 3a. Inbound: Purchase Orders (Received Lines)
    const poItems = await prisma.purchaseOrderItem.findMany({
      where: {
        productId,
        receivedQuantity: { gt: 0 },
      },
      include: {
        PurchaseOrder: {
          include: { Supplier: true },
        },
      },
    });

    poItems.forEach((poi) => {
      if (isPowerSpecific && !powersMatch(poi.power, targetPower)) {
        return;
      }

      const po = poi.PurchaseOrder;
      const transDate = po.receivedDate || poi.createdAt;
      const recQty = poi.receivedQuantity;
      const supplierName = po.Supplier?.name || 'Supplier';

      rawEntries.push({
        timestamp: transDate,
        transactionType: 'INBOUND_PO',
        typeBadgeText: 'INBOUND PO',
        typeBadgeVariant: 'success',
        referenceNumber: po.poNumber,
        documentType: 'PURCHASE_ORDER',
        documentId: poi.id,
        partyName: supplierName,
        operator: po.createdByName || 'Admin',
        power: normalizePower(poi.power),
        cylinder: poi.cylinder || '',
        axis: poi.axis,
        quantityDelta: recQty,
        unitPriceQar: Number(poi.unitCostQar),
        batchNumber: poi.batchNumber || '',
        expiryDate: poi.expiryDate ? poi.expiryDate.toISOString() : null,
        notes: `Received against ${po.poNumber} (${recQty} boxes)`,
        status: po.receivingStatus,
      });
    });

    // 3b. Inbound: SupplierPurchase direct shipments (without linked PO)
    const spItems = await prisma.supplierPurchaseItem.findMany({
      where: { productId },
      include: { SupplierPurchase: true },
    });

    spItems.forEach((spi) => {
      if (isPowerSpecific && !powersMatch(spi.power, targetPower)) {
        return;
      }
      const sp = spi.SupplierPurchase;
      if (sp.notes && sp.notes.includes('Received against PO')) {
        return; // Avoid double count
      }

      rawEntries.push({
        timestamp: sp.receivedAt,
        transactionType: 'INBOUND_RECEIPT',
        typeBadgeText: 'DIRECT SHIPMENT',
        typeBadgeVariant: 'teal',
        referenceNumber: sp.invoiceNumber || 'VOUCHER',
        documentType: 'SUPPLIER_PURCHASE',
        documentId: spi.id,
        partyName: sp.supplierName || 'Supplier',
        operator: sp.operatorName || 'Admin',
        power: normalizePower(spi.power),
        cylinder: spi.cylinder || '',
        axis: spi.axis,
        quantityDelta: spi.quantity,
        unitPriceQar: Number(spi.unitCostQar),
        batchNumber: spi.batchNumber || '',
        expiryDate: spi.expiryDate ? spi.expiryDate.toISOString() : null,
        notes: `Ad-hoc stock-in (Inv #${sp.invoiceNumber || 'VOUCHER'})`,
        status: 'RECEIVED',
      });
    });

    // 3c. Outbound: POS & Online Sales Orders (exclude unallocated backorders and non-returned cancelled/voided/refunded orders)
    const orderItems = await prisma.orderItem.findMany({
      where: {
        productId,
        isBackorder: false,
        OR: [
          { order: { orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED'] } } },
          { returnedQuantity: { gt: 0 } },
        ],
      },
      include: {
        order: true,
      },
    });

    // Pre-fetch batches for allocated batch mapping if any
    const batchMap = new Map<string, (typeof batches)[number]>();
    batches.forEach((b) => batchMap.set(b.id, b));

    orderItems.forEach((oi) => {
      const pwr = oi.power !== null ? oi.power.toString() : null;
      if (isPowerSpecific && !powersMatch(pwr, targetPower)) {
        return;
      }

      const ord = oi.order;
      const isOnline =
        ord.orderSource?.toUpperCase() === 'SHOPIFY' ||
        ord.orderNumber.startsWith('#');
      const party = ord.customerName || 'Walk-in Guest';
      const staff = ord.salespersonName || 'Cashier';
      const linkedBatch = oi.batchId ? batchMap.get(oi.batchId) : null;

      rawEntries.push({
        timestamp: oi.createdAt,
        transactionType: isOnline ? 'ONLINE_SALE' : 'POS_SALE',
        typeBadgeText: isOnline ? 'ONLINE SALE' : 'POS SALE',
        typeBadgeVariant: isOnline ? 'purple' : 'info',
        referenceNumber: ord.orderNumber,
        documentType: 'ORDER',
        documentId: oi.id,
        partyName: party,
        operator: staff,
        power: normalizePower(pwr),
        cylinder: oi.cylinder ? oi.cylinder.toString() : '',
        axis: oi.axis,
        quantityDelta: -oi.quantity,
        unitPriceQar: Number(oi.unitPriceQar),
        batchNumber: linkedBatch?.batchNumber || 'AUTO-ALLOC',
        expiryDate: linkedBatch?.expiryDate
          ? linkedBatch.expiryDate.toISOString()
          : null,
        notes: `Sold via ${ord.orderSource || 'POS'} (${ord.orderNumber}) to ${party}`,
        status: ord.orderStatus,
      });
    });

    // 3d. Returns: Order Returns
    const returnItems = await prisma.orderReturnItem.findMany({
      where: { productId },
      include: {
        orderReturn: {
          include: {
            order: {
              include: {
                items: {
                  where: { productId },
                },
              },
            },
          },
        },
      },
    });

    returnItems.forEach((ori) => {
      const condUpper = String(ori.condition || '').toUpperCase();
      const isCancelledUnshipped =
        condUpper === 'CANCELLED_UNSHIPPED' ||
        condUpper === 'UNSHIPPED_REFUND' ||
        condUpper === 'UNFULFILLED_CANCELLED';
      if (ori.restocked === false && !isCancelledUnshipped) return;
      const ret = ori.orderReturn;
      const firstOrderItem = ret?.order?.items?.[0];
      const linkedBatch = ori.batchId ? batchMap.get(ori.batchId) : null;
      const pwr =
        ori.power ??
        linkedBatch?.power ??
        (firstOrderItem?.power !== null && firstOrderItem?.power !== undefined
          ? firstOrderItem.power.toString()
          : null);

      if (isPowerSpecific && !powersMatch(pwr, targetPower)) {
        return;
      }

      rawEntries.push({
        timestamp: ret.createdAt,
        transactionType: 'RETURN',
        typeBadgeText: isCancelledUnshipped ? 'UNSHIPPED REFUND' : ori.condition === 'EXCHANGE_IN' ? 'EXCHANGE IN' : 'RETURN',
        typeBadgeVariant: 'warning',
        referenceNumber: ret.creditNoteNo || ret.returnNum,
        documentType: 'ORDER_RETURN',
        documentId: ori.id,
        partyName: 'Customer Return',
        operator: ret.processedBy || 'Staff',
        power: normalizePower(pwr),
        cylinder: ori.cylinder || linkedBatch?.cylinder || (firstOrderItem?.cylinder ? firstOrderItem.cylinder.toString() : ''),
        axis: ori.axis ?? linkedBatch?.axis ?? firstOrderItem?.axis,
        quantityDelta: ori.quantity,
        unitPriceQar: Number(ori.refundPrice),
        batchNumber: linkedBatch?.batchNumber || '',
        expiryDate: linkedBatch?.expiryDate ? linkedBatch.expiryDate.toISOString() : null,
        notes: `${ori.condition || 'RESTOCKED'}: ${ret.reason || 'Customer Return'} (${ret.creditNoteNo || ret.returnNum})`,
        status: ori.condition || 'RESTOCKED',
      });
    });

    // 3d-bis. Supplier Returns (RTV)
    const supplierReturnItems = await prisma.supplierReturnItem.findMany({
      where: { productId },
      include: { SupplierReturn: true },
    });

    supplierReturnItems.forEach((sri) => {
      const rtv = sri.SupplierReturn;
      const linkedBatch = sri.batchId ? batchMap.get(sri.batchId) : null;
      const pwr = sri.power ?? linkedBatch?.power ?? null;

      if (isPowerSpecific && !powersMatch(pwr, targetPower)) {
        return;
      }

      rawEntries.push({
        timestamp: rtv.returnDate || rtv.createdAt,
        transactionType: 'RTV',
        typeBadgeText: 'RTV RETURN',
        typeBadgeVariant: 'danger',
        referenceNumber: rtv.returnNumber,
        documentType: 'SUPPLIER_RETURN',
        documentId: sri.id,
        partyName: rtv.supplierName || 'Vendor',
        operator: rtv.operatorName || 'Admin',
        power: normalizePower(pwr),
        cylinder: sri.cylinder || linkedBatch?.cylinder || '',
        axis: sri.axis ?? linkedBatch?.axis ?? null,
        quantityDelta: -sri.quantity,
        unitPriceQar: Number(sri.unitCostQar),
        batchNumber: sri.batchNumber || linkedBatch?.batchNumber || '',
        expiryDate: linkedBatch?.expiryDate ? linkedBatch.expiryDate.toISOString() : null,
        notes: `Return to Vendor (${rtv.refundDestination}): ${sri.reason || rtv.reason}${rtv.poNumber ? ` · PO ${rtv.poNumber}` : ''}`,
        status: rtv.refundDestination || 'SUPPLIER_CREDIT',
      });
    });

    // 3e. Stock Adjustments
    const adjustments = await prisma.stockAdjustment.findMany({
      where: { productId },
    });

    adjustments.forEach((adj) => {
      // Ignore online sales, return scraps (logged separately), and vendor RTVs (rendered directly above)
      if (
        adj.reason === 'SHOPIFY_SALE' ||
        adj.reason === 'ONLINE_DELIVERY' ||
        adj.reason === 'RETURN_SCRAP' ||
        adj.reason === 'RTV' ||
        adj.reason === 'RETURN_TO_VENDOR' ||
        adj.reason === 'SALE' ||
        adj.reason === 'RETURN' ||
        (adj.reason === 'DAMAGED' && (adj.note || '').startsWith('Returned to vendor '))
      ) {
        return;
      }

      const linkedBatch = adj.batchId ? batchMap.get(adj.batchId) : null;
      const pwr = linkedBatch?.power || null;

      if (isPowerSpecific && !powersMatch(pwr, targetPower)) {
        return;
      }

      rawEntries.push({
        timestamp: adj.createdAt,
        transactionType: 'ADJUSTMENT',
        typeBadgeText: 'CALIBRATION',
        typeBadgeVariant: 'neutral',
        referenceNumber: 'AUDIT',
        documentType: 'STOCK_ADJUSTMENT',
        documentId: adj.id,
        partyName: 'Inventory Count',
        operator: 'Auditor',
        power: normalizePower(pwr),
        cylinder: linkedBatch?.cylinder || '',
        axis: linkedBatch?.axis,
        quantityDelta: adj.deltaQty,
        unitPriceQar: 0,
        batchNumber: linkedBatch?.batchNumber || '',
        expiryDate: linkedBatch?.expiryDate
          ? linkedBatch.expiryDate.toISOString()
          : null,
        notes: `${adj.reason || 'Audit Calibration'}: ${adj.note || ''}`,
        status: 'APPLIED',
      });
    });

    // 3f. Inventory Write-offs
    const writeOffs = await prisma.inventoryWriteOff.findMany({
      where: { productId },
    });

    writeOffs.forEach((wo) => {
      if (isPowerSpecific && !powersMatch(wo.power, targetPower)) {
        return;
      }

      const isNonRestockedReturn = (wo.notes || '').startsWith('Non-restocked return ');
      const linkedBatch = wo.batchId ? batchMap.get(wo.batchId) : null;

      rawEntries.push({
        timestamp: wo.date || wo.createdAt,
        transactionType: isNonRestockedReturn ? 'ADJUSTMENT' : 'WRITEOFF',
        typeBadgeText: isNonRestockedReturn ? 'RETURN SCRAP' : 'WRITE-OFF',
        typeBadgeVariant: 'danger',
        referenceNumber: isNonRestockedReturn ? 'RET-SCRAP' : 'WRITE-OFF',
        documentType: 'INVENTORY_WRITEOFF',
        documentId: wo.id,
        partyName: isNonRestockedReturn ? 'Damaged Return' : 'Inventory Loss',
        operator: wo.writtenOffBy || 'Staff',
        power: normalizePower(wo.power),
        cylinder: wo.cylinder || '',
        axis: wo.axis,
        quantityDelta: isNonRestockedReturn ? 0 : -wo.quantity,
        unitPriceQar: Number(wo.unitCostQar),
        batchNumber: linkedBatch?.batchNumber || '',
        expiryDate: linkedBatch?.expiryDate ? linkedBatch.expiryDate.toISOString() : null,
        notes: `Written-off: ${wo.reason} - ${wo.notes || ''}`,
        status: isNonRestockedReturn ? 'SCRAP_ON_RETURN' : 'WRITTEN_OFF',
      });
    });

    // 4. Chronological Sorting & Balance Equation Calculation
    rawEntries.sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );

    let runningBal = 0;
    let totRec = 0;
    let totSold = 0;
    let totRet = 0;
    let totAdj = 0;
    let totWo = 0;

    rawEntries.forEach((entry) => {
      const delta = entry.quantityDelta;
      if (delta > 0) {
        if (entry.transactionType === 'RETURN') {
          totRet += delta;
        } else if (entry.transactionType === 'ADJUSTMENT') {
          totAdj += delta;
        } else {
          totRec += delta;
        }
      } else if (delta < 0) {
        if (entry.transactionType === 'WRITEOFF') {
          totWo += Math.abs(delta);
        } else if (entry.transactionType === 'ADJUSTMENT' || entry.transactionType === 'RTV') {
          totAdj += delta;
        } else {
          totSold += Math.abs(delta);
        }
      }

      runningBal += delta;
      entry.runningBalance = runningBal;
    });

    const calculatedBalance =
      totRec - totSold + totRet + totAdj - totWo;
    const physicalShelfStock = shelfCount;
    const discrepancyDelta = physicalShelfStock - calculatedBalance;
    const isBalanced = discrepancyDelta === 0;

    // Apply Date Range Filter if provided
    let filteredEntries = rawEntries;
    if (fromDateStr) {
      const fromDate = new Date(fromDateStr);
      fromDate.setHours(0, 0, 0, 0);
      filteredEntries = filteredEntries.filter(
        (e) => new Date(e.timestamp) >= fromDate
      );
    }
    if (toDateStr) {
      const toDate = new Date(toDateStr);
      toDate.setHours(23, 59, 59, 999);
      filteredEntries = filteredEntries.filter(
        (e) => new Date(e.timestamp) <= toDate
      );
    }

    // Newest first for display
    const finalEntries = [...filteredEntries].reverse();

    const summary = {
      productId: product.id,
      sku: product.sku || '',
      barcode: product.barcode || '',
      titleEn: product.titleEn,
      titleAr: product.titleAr || '',
      brandName: product.brandName || '',
      collectionName: product.collectionName || '',
      productType: product.productType || '',
      catalogStockQuantity: product.stockQuantity,
      basePriceQar: Number(product.basePriceQar),
      costPriceQar: Number(product.costPriceQar),
      selectedPowerFilter: isPowerSpecific ? targetPower! : 'All Powers',
      totalReceivedUnits: totRec,
      totalSoldUnits: totSold,
      totalReturnedUnits: totRet,
      totalAdjustedUnits: totAdj,
      totalWrittenOffUnits: totWo,
      calculatedBalance,
      physicalShelfStock,
      discrepancyDelta,
      isBalanced,
    };

    // 5. Aggregate Available Powers & Physical Stock Matrix
    const powerMap = new Map<string, { power: string; shelfQuantity: number; activeBatchCount: number; earliestExpiry: Date | null }>();

    if (product.availablePowers) {
      try {
        const rawP = typeof product.availablePowers === 'string' ? JSON.parse(product.availablePowers as string) : product.availablePowers;
        if (Array.isArray(rawP)) {
          rawP.forEach((p: unknown) => {
            const rawStr =
              typeof p === 'string'
                ? p
                : p && typeof p === 'object' && 'power' in p
                ? String((p as { power?: unknown }).power ?? '')
                : '';
            const norm = normalizePower(rawStr);
            if (!powerMap.has(norm)) {
              powerMap.set(norm, { power: norm, shelfQuantity: 0, activeBatchCount: 0, earliestExpiry: null });
            }
          });
        }
      } catch {}
    }

    batches.forEach((b) => {
      const norm = normalizePower(b.power);
      const existing = powerMap.get(norm) || { power: norm, shelfQuantity: 0, activeBatchCount: 0, earliestExpiry: null };
      const qty = b.quantity || 0;
      existing.shelfQuantity += qty;
      if (qty > 0) {
        existing.activeBatchCount += 1;
        if (b.expiryDate) {
          const exp = new Date(b.expiryDate);
          if (!existing.earliestExpiry || exp < existing.earliestExpiry) {
            existing.earliestExpiry = exp;
          }
        }
      }
      powerMap.set(norm, existing);
    });

    const costPrice = Number(product.costPriceQar) || 0;
    const powerStockSummaries = sortPowers(Array.from(powerMap.keys())).map((pKey) => {
      const item = powerMap.get(pKey)!;
      const expDate = item.earliestExpiry;
      let statusBadgeText = item.shelfQuantity === 0 ? 'OUT OF STOCK' : item.shelfQuantity <= 2 ? 'LOW STOCK' : 'IN STOCK';
      let statusBadgeVariant: 'success' | 'warning' | 'danger' | 'default' = item.shelfQuantity === 0 ? 'default' : item.shelfQuantity <= 2 ? 'warning' : 'success';

      if (expDate && item.shelfQuantity > 0) {
        if (expDate < now) {
          statusBadgeText = 'EXPIRED LOT';
          statusBadgeVariant = 'danger';
        } else if (expDate <= ninetyDays) {
          statusBadgeText = 'NEAR EXPIRY';
          statusBadgeVariant = 'warning';
        }
      }

      return {
        power: item.power,
        shelfQuantity: item.shelfQuantity,
        activeBatchCount: item.activeBatchCount,
        unitCostQar: costPrice,
        totalValueQar: item.shelfQuantity * costPrice,
        earliestExpiry: expDate ? expDate.toISOString() : null,
        isInStock: item.shelfQuantity > 0,
        statusBadgeText,
        statusBadgeVariant,
      };
    });

    return NextResponse.json({
      summary,
      activeBatches,
      entries: finalEntries,
      powerStockSummaries,
    });
  } catch (error: unknown) {
    console.error('Cardex API Error:', error);
    const message = error instanceof Error ? error.message : 'Failed to generate cardex';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
