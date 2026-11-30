import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getServerSession } from '@/lib/server-auth';
import { getRoleBadge, getUserInitials, isSuperAdminRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    const [store, autoLockSetting] = await Promise.all([
      prisma.store.findUnique({
        where: { id: session.activeStoreId },
        select: { id: true, name: true, code: true, address: true, phone: true, isActive: true },
      }),
      prisma.storeSetting.findUnique({ where: { key: 'AUTO_LOCK_MINUTES' } }),
    ]);

    const autoLockMinutes = autoLockSetting ? parseInt(autoLockSetting.value, 10) : 60;
    const isSuper = isSuperAdminRole(session.role);

    return NextResponse.json({
      authenticated: true,
      autoLockMinutes: Number.isFinite(autoLockMinutes) ? autoLockMinutes : 60,
      user: {
        id: session.userId,
        username: session.username,
        fullName: session.fullName,
        role: session.role,
        roleBadge: getRoleBadge(session.role),
        initials: getUserInitials(session.fullName),
        storeId: isSuper ? null : session.userStoreId,
        storeName: isSuper ? 'All Stores (Enterprise)' : store?.name || '02 Mall, Al Kheesa',
      },
      store: store || null,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to validate session';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
