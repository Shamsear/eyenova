import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireSession } from '@/lib/server-auth';
import { processInvoiceRefund } from '@/lib/invoice-refund-service';
import { BusinessValidationError } from '@/lib/pos-helpers';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() || '';
    const status = searchParams.get('status')?.trim() || 'ALL';
    const channel = searchParams.get('channel')?.trim() || 'ALL';
    const from = searchParams.get('from')?.trim() || '';
    const to = searchParams.get('to')?.trim() || '';
    const limit = Math.min(1000, Math.max(1, parseInt(searchParams.get('limit') || '100', 10)));
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {};

    if (q) {
      where.OR = [
        { invoiceNumber: { contains: q, mode: 'insensitive' } },
        { customerName: { contains: q, mode: 'insensitive' } },
        { customerPhone: { contains: q, mode: 'insensitive' } },
      ];
    }

    if (status && status !== 'ALL') {
      where.status = status;
    }

    if (channel && channel !== 'ALL') {
      where.order = { orderSource: channel };
    }

    if (from || to) {
      const issuedAt: Record<string, Date> = {};
      if (from) issuedAt.gte = new Date(`${from}T00:00:00+03:00`);
      if (to) issuedAt.lte = new Date(`${to}T23:59:59+03:00`);
      where.issuedAt = issuedAt;
    }

    const [invoices, total, companyProfile, activeStore] = await Promise.all([
      prisma.invoice.findMany({
        where,
        take: limit,
        skip,
        orderBy: { createdAt: 'desc' },
        include: {
          order: {
            include: {
              items: {
                include: {
                  product: {
                    select: {
                      titleEn: true,
                      titleAr: true,
                      sku: true,
                      barcode: true,
                      brandName: true,
                      productType: true,
                      basePriceQar: true,
                      salePriceQar: true,
                      costPriceQar: true,
                      stockQuantity: true,
                      minStockAlert: true,
                      hasPrescription: true,
                      hasPlanoOption: true,
                      availablePowers: true,
                      imageUrl: true,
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
                          expiryDate: true,
                        },
                      },
                    },
                  },
                },
              },
              returns: {
                orderBy: { createdAt: 'desc' },
                include: {
                  items: {
                    include: {
                      product: {
                        select: { titleEn: true, sku: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.invoice.count({ where }),
      prisma.companyProfile.findFirst(),
      prisma.store.findFirst({ where: { isActive: true } }),
    ]);

    const formatted = invoices.map((inv) => {
      const items =
        inv.order?.items.map((i) => ({
          id: i.id,
          productId: i.productId,
          sku: i.product?.sku || '',
          name: i.product?.titleEn || 'Product Item',
          nameAr: i.product?.titleAr || null,
          specs:
            i.addPower ||
            (i.isPlano
              ? 'Plano (0.00)'
              : i.power !== null
              ? `PWR ${Number(i.power).toFixed(2)}${i.cylinder !== null ? ` / CYL ${Number(i.cylinder).toFixed(2)}` : ''}${i.axis !== null ? ` / AX ${i.axis}°` : ''}`
              : '') ||
            '',
          quantity: i.quantity,
          returnedQuantity: i.returnedQuantity || 0,
          remainingQuantity: Math.max(0, i.quantity - (i.returnedQuantity || 0)),
          unitPrice: Number(i.unitPriceQar),
          lensPrice: Number(i.lensPriceQar || 0),
          total: Number(i.totalPriceQar),
          power: i.power !== null ? Number(i.power) : null,
          cylinder: i.cylinder !== null ? Number(i.cylinder) : null,
          axis: i.axis,
          isPlano: i.isPlano,
          isBackorder: i.isBackorder,
          batchId: i.allocatedBatchId || i.batchId,
          costPriceQar: Number(i.costPriceQar || 0),
          isFoc: Boolean(i.isFoc),
          product: i.product
            ? {
                id: i.productId,
                sku: i.product.sku,
                barcode: i.product.barcode,
                productType: i.product.productType || 'COLORED_CONTACT_LENSES',
                titleEn: i.product.titleEn,
                titleAr: i.product.titleAr,
                brandName: i.product.brandName,
                basePriceQar: Number(i.product.basePriceQar),
                salePriceQar: Number(i.product.salePriceQar),
                costPriceQar: Number(i.product.costPriceQar),
                stockQuantity: i.product.stockQuantity,
                minStockAlert: i.product.minStockAlert,
                hasPrescription: i.product.hasPrescription,
                hasPlanoOption: i.product.hasPlanoOption,
                availablePowers: i.product.availablePowers,
                imageUrl: i.product.imageUrl,
                batches: i.product.batches.map((b) => ({
                  ...b,
                  expiryDate: b.expiryDate ? b.expiryDate.toISOString() : null,
                })),
              }
            : null,
        })) || [];

      const itemsSum = items.reduce((acc, it) => acc + (it.total || it.quantity * it.unitPrice), 0);
      const discountQar = Number(inv.discountQar);
      const taxTotalQar = Number(inv.taxTotalQar);
      const deliveryFeeQar = Number(inv.deliveryFeeQar);
      const totalQar = Number(inv.totalQar);
      const refundedAmountQar = Number(inv.refundedAmountQar || 0);
      const subtotalQar =
        items.length > 0
          ? itemsSum
          : Number(inv.subtotalQar) || Math.max(0, totalQar + discountQar - deliveryFeeQar - taxTotalQar);

      return {
        id: inv.id,
        orderId: inv.orderId,
        invoiceNumber: inv.invoiceNumber,
        orderNumber: inv.order?.orderNumber || '—',
        orderStatus: inv.order?.orderStatus || inv.status,
        paymentStatus: inv.order?.paymentStatus || inv.status,
        customerId: inv.order?.userId || null,
        customerName: inv.customerName,
        customerPhone: inv.customerPhone || '—',
        customerEmail: inv.order?.customerEmail || '',
        status: inv.status,
        hasInventoryDeficit: Boolean(inv.hasInventoryDeficit || inv.order?.hasInventoryDeficit),
        trackingNumber: inv.trackingNumber || inv.order?.trackingNumber || null,
        notes: inv.order?.notes || null,
        subtotalQar,
        discountQar,
        taxTotalQar,
        deliveryFeeQar,
        totalQar,
        refundedAmountQar,
        issuedAt: inv.issuedAt ? inv.issuedAt.toISOString() : null,
        paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
        createdAt: inv.createdAt.toISOString(),
        salespersonName: inv.salespersonName || 'Cashier',
        paymentMethod: inv.order?.paymentMethod || 'CASH',
        paymentReference: inv.order?.paymentReference || null,
        channel: inv.order?.orderSource || 'IN_STORE_POS',
        orderSource: inv.order?.orderSource || 'IN_STORE_POS',
        itemsCount: items.length,
        items,
        returns:
          inv.order?.returns.map((r) => ({
            id: r.id,
            returnNum: r.returnNum,
            creditNoteNo: r.creditNoteNo,
            reason: r.reason,
            customReason: r.customReason,
            status: r.status,
            refundAmount: Number(r.refundAmount || 0),
            returnChannel: r.returnChannel,
            refundDestination: r.refundDestination,
            commissionReversedQar: Number(r.commissionReversedQar || 0),
            netClawbackQar: Number(r.netClawbackQar || 0),
            settlementAdjusted: Boolean(r.settlementAdjusted),
            processedBy: r.processedBy,
            createdAt: r.createdAt.toISOString(),
            items: r.items.map((ri) => ({
              id: ri.id,
              orderItemId: ri.orderItemId,
              productId: ri.productId,
              title: ri.product?.titleEn || 'Product Item',
              sku: ri.product?.sku || '',
              quantity: ri.quantity,
              refundPrice: Number(ri.refundPrice || 0),
              restocked: ri.restocked,
              condition: ri.condition,
              power: ri.power,
              cylinder: ri.cylinder,
              axis: ri.axis,
            })),
          })) || [],
      };
    });

    return NextResponse.json({
      invoices: formatted,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      companyProfile: companyProfile
        ? {
            nameEn: companyProfile.nameEn,
            nameAr: companyProfile.nameAr,
            phone: companyProfile.phone,
            addressEn: companyProfile.addressEn,
            addressAr: companyProfile.addressAr,
            crNumber: companyProfile.crNumber,
            vatNumber: companyProfile.vatNumber,
            website: companyProfile.website,
          }
        : null,
      store: activeStore
        ? {
            name: activeStore.name,
            code: activeStore.code,
            address: activeStore.address,
            phone: activeStore.phone,
          }
        : null,
    });
  } catch (error: unknown) {
    console.error('Error fetching invoices:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch invoices';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    if (!body?.invoiceId) {
      return NextResponse.json({ error: 'Invoice ID is required' }, { status: 400 });
    }

    const res = await processInvoiceRefund(
      {
        invoiceId: String(body.invoiceId),
        reason: body.reason,
        customReason: body.customReason,
        refundDestination: body.refundDestination,
        refundStock: body.refundStock,
        condition: body.condition,
        cashSource: body.cashSource,
        isCodRefusal: body.isCodRefusal,
        commissionReversedQar:
          body.commissionReversedQar !== undefined ? Number(body.commissionReversedQar) : undefined,
        netClawbackQar:
          body.netClawbackQar !== undefined ? Number(body.netClawbackQar) : undefined,
        managerPin: body.managerPin,
        itemsToReturn: body.itemsToReturn,
      },
      auth.session
    );

    return NextResponse.json({ success: true, ...res });
  } catch (error: unknown) {
    if (error instanceof BusinessValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Error processing refund:', error);
    const message = error instanceof Error ? error.message : 'Failed to process refund';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
