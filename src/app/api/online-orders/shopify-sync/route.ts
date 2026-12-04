import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/server-auth';
import { syncMissingShopifyOrders } from '@/lib/shopify-order-sync';

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  const force = req.nextUrl.searchParams.get('force') === '1';
  const result = await syncMissingShopifyOrders({
    force,
    initiatedBy: auth.session.fullName || auth.session.username || 'Staff',
  });
  return NextResponse.json(result);
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  let force = false;
  try {
    const body = (await req.json()) as { force?: boolean };
    force = Boolean(body?.force);
  } catch {
    force = false;
  }

  const result = await syncMissingShopifyOrders({
    force,
    initiatedBy: auth.session.fullName || auth.session.username || 'Staff',
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
