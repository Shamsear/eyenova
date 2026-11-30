import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin, requireSession, writeAuditLog } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const [brands, productCounts] = await Promise.all([
      prisma.brand.findMany({ orderBy: { nameEn: 'asc' } }),
      prisma.product.groupBy({
        by: ['brandName'],
        where: { isActive: true },
        _count: { id: true },
      }),
    ]);

    const countMap = new Map<string, number>();
    for (const row of productCounts) {
      const k = (row.brandName || '').trim().toLowerCase();
      if (k) countMap.set(k, (countMap.get(k) || 0) + row._count.id);
    }

    return NextResponse.json({
      brands: brands.map((b) => ({
        ...b,
        productCount: countMap.get(b.nameEn.trim().toLowerCase()) || 0,
      })),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load brands';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const nameEn = String(body.nameEn || '').trim();
    if (!nameEn) {
      return NextResponse.json({ error: 'Brand name (English) is required' }, { status: 400 });
    }
    const nameAr = body.nameAr ? String(body.nameAr).trim() : null;
    const countryOfOrigin = body.countryOfOrigin ? String(body.countryOfOrigin).trim() : null;

    const brand = await prisma.$transaction(async (tx) => {
      const saved = await tx.brand.upsert({
        where: { nameEn },
        create: {
          id: crypto.randomUUID(),
          nameEn,
          nameAr,
          countryOfOrigin,
          isActive: true,
        },
        update: {
          ...(nameAr !== null ? { nameAr } : {}),
          ...(countryOfOrigin !== null ? { countryOfOrigin } : {}),
          isActive: true,
        },
      });

      await writeAuditLog(tx, {
        action: 'BRAND_CREATE',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'BRAND',
        entityId: saved.id,
        details: `Created/updated brand '${saved.nameEn}'`,
      });

      return saved;
    });

    return NextResponse.json({ success: true, brand });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to create brand';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ error: 'Brand ID is required' }, { status: 400 });
    }

    const brand = await prisma.brand.findUnique({ where: { id } });
    if (!brand) {
      return NextResponse.json({ error: 'Brand not found' }, { status: 404 });
    }

    const linkedCount = await prisma.product.count({
      where: {
        brandName: { equals: brand.nameEn.trim(), mode: 'insensitive' },
      },
    });

    if (linkedCount > 0) {
      return NextResponse.json(
        {
          error: `Cannot delete brand '${brand.nameEn}': ${linkedCount} product(s) are linked to this brand. Reassign or remove those products first.`,
        },
        { status: 409 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.brand.delete({ where: { id } });
      await writeAuditLog(tx, {
        action: 'BRAND_DELETE',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'BRAND',
        entityId: id,
        details: `Deleted brand '${brand.nameEn}'`,
      });
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete brand';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
