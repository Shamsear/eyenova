import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireSession } from '@/lib/server-auth';
import {
  isCloudWhatsAppConfigured,
  isSmsConfigured,
  loadMessagingConfig,
  sendInvoiceBillNotification,
  sendOrderStatusNotification,
} from '@/lib/messaging-service';
import { formatQatarDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/messaging/send -> returns recent NotificationLog history + current provider readiness.
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') || '40', 10)));

    const [cfg, logs] = await Promise.all([
      loadMessagingConfig(),
      prisma.notificationLog.findMany({
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return NextResponse.json({
      configured: {
        whatsapp: isCloudWhatsAppConfigured(cfg),
        sms: isSmsConfigured(cfg),
        providerMode: cfg.providerMode,
      },
      logs,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to load messaging logs';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * POST /api/messaging/send -> manually trigger/resend a bill or order status notification via Cloud API / SMS.
 */
export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const type = String(body.type || 'BILL').trim().toUpperCase();

    if (type === 'BILL') {
      const invoiceNumber = String(body.invoiceNumber || '').trim();
      let phone = body.customerPhone as string | undefined;
      let customerName = body.customerName as string | undefined;
      let totalQar = Number(body.totalQar || 0);
      let dateStr = String(body.dateStr || formatQatarDateTime(new Date()));

      if (invoiceNumber && (!phone || !totalQar)) {
        const inv = await prisma.invoice.findFirst({
          where: { OR: [{ invoiceNumber }, { id: invoiceNumber }] },
          include: { order: { select: { customerName: true, customerPhone: true } } },
        });
        if (inv) {
          phone = phone || inv.customerPhone || inv.order?.customerPhone || undefined;
          customerName = customerName || inv.customerName || inv.order?.customerName || 'Customer';
          totalQar = totalQar || Number(inv.totalQar || 0);
          dateStr = formatQatarDateTime(inv.issuedAt || inv.createdAt);
        }
      }

      const res = await sendInvoiceBillNotification({
        invoiceNumber: invoiceNumber || 'INV',
        customerName,
        customerPhone: phone,
        totalQar,
        dateStr,
        manualOverride: true,
      });

      return NextResponse.json(res, { status: res.sent || res.skippedReason ? 200 : 400 });
    }

    if (type === 'ORDER_STATUS') {
      const res = await sendOrderStatusNotification({
        orderNumber: String(body.orderNumber || ''),
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        orderStatus: String(body.orderStatus || 'OUT_FOR_DELIVERY'),
        trackingNumber: body.trackingNumber,
        manualOverride: true,
      });
      return NextResponse.json(res, { status: res.sent || res.skippedReason ? 200 : 400 });
    }

    return NextResponse.json({ error: `Unsupported message type '${type}'` }, { status: 400 });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to send notification';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
