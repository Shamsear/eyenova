import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/server-auth';
import { buildFullTreasuryAuditReport, recalculateTreasuryLedgerInTx } from '@/lib/treasury-audit';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const report = await buildFullTreasuryAuditReport();
    return NextResponse.json(report);
  } catch (error: unknown) {
    console.error('GET /api/treasury/audit error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to load full treasury audit';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST() {
  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const syncStats = await prisma.$transaction(
      async (tx) =>
        recalculateTreasuryLedgerInTx(tx, {
          userId: auth.session.userId,
          operatorName: auth.session.fullName || 'Admin',
          storeId: auth.session.activeStoreId,
        }),
      { timeout: 30000 }
    );

    const report = await buildFullTreasuryAuditReport();
    return NextResponse.json({
      success: true,
      recalculated: true,
      syncStats,
      ...report,
    });
  } catch (error: unknown) {
    console.error('POST /api/treasury/audit error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to recalculate and audit treasury';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
