import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireSession, verifyManagerPinOverride, writeAuditLog } from '@/lib/server-auth';

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const pinCode = String(body?.pinCode || '').trim();
    const purpose = String(body?.purpose || 'MANAGER_OVERRIDE').trim();

    if (!pinCode) {
      return NextResponse.json({ error: 'Manager PIN is required' }, { status: 400 });
    }

    const result = await verifyManagerPinOverride(pinCode);
    if (!result.ok || !result.manager) {
      await writeAuditLog(prisma, {
        action: 'MANAGER_PIN_DENIED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        details: `Invalid manager PIN override attempted for ${purpose}`,
      });
      return NextResponse.json({ error: 'Invalid Manager / Admin PIN' }, { status: 401 });
    }

    await writeAuditLog(prisma, {
      action: 'MANAGER_PIN_APPROVED',
      userId: result.manager.id,
      cashierName: result.manager.fullName,
      storeId: auth.session.activeStoreId,
      details: `Manager ${result.manager.fullName} authorized ${purpose} requested by ${auth.session.fullName}`,
    });

    return NextResponse.json({ ok: true, manager: result.manager });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to verify PIN';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
