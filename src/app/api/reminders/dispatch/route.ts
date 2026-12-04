import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/server-auth';
import { runDueLensReorderReminders } from '@/lib/messaging-service';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(req: NextRequest): boolean {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (!cronSecret) return false;
  const authHeader = req.headers.get('authorization') || '';
  return authHeader === `Bearer ${cronSecret}`;
}

/**
 * GET /api/reminders/dispatch -> callable by Vercel Cron (`Authorization: Bearer $CRON_SECRET`) or Admin preview (`dryRun=1`).
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const dryRun = searchParams.get('dryRun') === '1' || searchParams.get('dryRun') === 'true';

  if (!isAuthorizedCron(req)) {
    const auth = await requireAdmin();
    if (auth.errorResponse) return auth.errorResponse;
  }

  try {
    const result = await runDueLensReorderReminders({ dryRun });
    return NextResponse.json(result);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to dispatch reminders';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * POST /api/reminders/dispatch -> Admin manual trigger ("Send Due Contact Lens Reminders Now").
 */
export async function POST(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    const auth = await requireAdmin();
    if (auth.errorResponse) return auth.errorResponse;
  }

  try {
    const body = await req.json().catch(() => ({}));
    const result = await runDueLensReorderReminders({
      dryRun: Boolean(body.dryRun),
      ignoreAutoToggle: Boolean(body.manualTrigger ?? true),
      limit: body.limit ? Number(body.limit) : undefined,
    });
    return NextResponse.json(result);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to dispatch reminders';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
