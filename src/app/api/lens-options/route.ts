import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { requireAdmin, requireSession, writeAuditLog } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireSession();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const options = await prisma.lensOption.findMany({
      where: { isActive: true },
      orderBy: [{ priceQar: 'asc' }, { nameEn: 'asc' }],
    });
    return NextResponse.json({
      options: options.map((o) => ({
        id: o.id,
        nameEn: o.nameEn,
        nameAr: o.nameAr,
        priceQar: Number(o.priceQar || 0),
      })),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load lens options';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const nameEn = String(body?.nameEn || '').trim();
    const nameAr = body?.nameAr ? String(body.nameAr).trim() : null;
    const priceQar = Math.max(0, Number(body?.priceQar || 0));

    if (!nameEn) {
      return NextResponse.json({ error: 'Option name is required' }, { status: 400 });
    }

    const created = await prisma.lensOption.create({
      data: {
        id: crypto.randomUUID(),
        nameEn,
        nameAr,
        priceQar,
        isActive: true,
      },
    });

    await writeAuditLog(prisma, {
      action: 'LENS_OPTION_CREATED',
      userId: auth.session.userId,
      cashierName: auth.session.fullName,
      storeId: auth.session.activeStoreId,
      entityType: 'LensOption',
      entityId: created.id,
      details: `Created optical lens tier ${nameEn} (${priceQar.toFixed(2)} QAR)`,
    });

    return NextResponse.json({
      success: true,
      option: {
        id: created.id,
        nameEn: created.nameEn,
        nameAr: created.nameAr,
        priceQar: Number(created.priceQar || 0),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to create lens option';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
