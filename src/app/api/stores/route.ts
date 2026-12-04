import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import { requireAdmin, requireSession, writeAuditLog } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const stores = await prisma.store.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            users: true,
            stocks: true,
            batches: true,
          },
        },
      },
    });

    return NextResponse.json({
      stores,
      isAdmin: isAdminRole(auth.session.role),
      isSuperAdmin: auth.session.role === 'SUPER_ADMIN',
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to list store branches';
    console.error('Error fetching stores:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : null;
    const name = String(body.name || '').trim();
    const code = String(body.code || '').trim().toUpperCase();
    const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;
    const address = typeof body.address === 'string' && body.address.trim() ? body.address.trim() : null;
    const isActive = body.isActive !== false;

    if (!name || !code) {
      return NextResponse.json({ error: 'Branch Name and Branch Code are required.' }, { status: 400 });
    }

    const existingWithCode = await prisma.store.findFirst({
      where: {
        code,
        ...(id ? { id: { not: id } } : {}),
      },
    });
    if (existingWithCode) {
      return NextResponse.json({ error: `Branch code '${code}' is already in use.` }, { status: 409 });
    }

    const saved = await prisma.$transaction(async (tx) => {
      const store = id
        ? await tx.store.update({
            where: { id },
            data: { name, code, phone, address, isActive },
          })
        : await tx.store.create({
            data: {
              id: `STORE-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
              name,
              code,
              phone,
              address,
              isActive,
            },
          });

      await writeAuditLog(tx, {
        action: id ? 'STORE_BRANCH_UPDATED' : 'STORE_BRANCH_CREATED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: store.id,
        entityType: 'STORE',
        entityId: store.id,
        details: `${id ? 'Updated' : 'Created'} branch '${store.name}' (${store.code})`,
      });

      return store;
    });

    return NextResponse.json({ success: true, store: saved });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save store branch';
    console.error('Error saving store:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  return POST(req);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ error: 'Store id is required.' }, { status: 400 });
    }

    const store = await prisma.store.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            users: true,
            stocks: true,
            batches: true,
            OrderReturn: true,
          },
        },
      },
    });

    if (!store) {
      return NextResponse.json({ error: 'Store branch not found.' }, { status: 404 });
    }

    const activeCount = await prisma.store.count({ where: { isActive: true } });
    if (store.isActive && activeCount <= 1) {
      return NextResponse.json({ error: 'Cannot delete the only active store branch.' }, { status: 400 });
    }

    const refs = store._count.users + store._count.stocks + store._count.batches + store._count.OrderReturn;
    if (refs > 0) {
      const deactivated = await prisma.$transaction(async (tx) => {
        const res = await tx.store.update({
          where: { id },
          data: { isActive: false },
        });
        await writeAuditLog(tx, {
          action: 'STORE_BRANCH_DEACTIVATED',
          userId: auth.session.userId,
          cashierName: auth.session.fullName,
          storeId: auth.session.activeStoreId,
          entityType: 'STORE',
          entityId: id,
          details: `Deactivated store branch '${store.name}' (${store.code}) instead of deleting due to ${refs} linked records`,
        });
        return res;
      });
      return NextResponse.json({
        success: true,
        deactivated: true,
        store: deactivated,
        message: 'Store has linked inventory/staff records so it was marked Inactive instead of deleted.',
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.store.delete({ where: { id } });
      await writeAuditLog(tx, {
        action: 'STORE_BRANCH_DELETED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'STORE',
        entityId: id,
        details: `Deleted unused store branch '${store.name}' (${store.code})`,
      });
    });

    return NextResponse.json({ success: true, deleted: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to remove store branch';
    console.error('Error deleting store:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
