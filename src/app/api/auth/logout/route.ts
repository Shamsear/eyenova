import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie, getServerSession, writeAuditLog } from '@/lib/server-auth';
import { prisma } from '@/lib/prisma';

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession();
    let reason = 'LOGOUT';
    try {
      const body = await req.json();
      if (body?.reason) reason = String(body.reason);
    } catch {
      // Optional JSON body
    }

    if (session) {
      await writeAuditLog(prisma, {
        action: reason === 'AUTO_LOCK' ? 'AUTO_LOCK' : reason === 'LOCK' ? 'STATION_LOCK' : 'LOGOUT',
        userId: session.userId,
        cashierName: session.fullName,
        storeId: session.activeStoreId,
        entityType: 'UserAccount',
        entityId: session.userId,
        details: `Operator ${session.fullName} session ended (${reason})`,
      });
    }

    const res = NextResponse.json({ success: true });
    clearSessionCookie(res);
    return res;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Logout failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
