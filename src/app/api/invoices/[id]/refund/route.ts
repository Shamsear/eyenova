import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/server-auth';
import { processInvoiceRefund } from '@/lib/invoice-refund-service';
import { BusinessValidationError } from '@/lib/pos-helpers';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));

    const res = await processInvoiceRefund(
      {
        invoiceId: id,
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
    console.error('POST /api/invoices/[id]/refund:', error);
    const message = error instanceof Error ? error.message : 'Failed to process refund';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
