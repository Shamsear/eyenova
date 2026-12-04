import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireSession, writeAuditLog } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

function parseOptNum(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const n = parseFloat(String(val));
  return Number.isFinite(n) ? n : null;
}

function parseOptInt(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const n = parseInt(String(val), 10);
  return Number.isFinite(n) ? n : null;
}

function parseBcDiaFromNotes(notes: string | null | undefined) {
  const raw = String(notes || '');
  const bcMatch = raw.match(/\[BC:\s*([^\|\]]+?)(?:\s*\|\s*DIA:\s*([^\]]+))?\]/i);
  const diaOnly = !bcMatch ? raw.match(/\[DIA:\s*([^\]]+)\]/i) : null;
  const parsePair = (txt?: string) => {
    if (!txt) return { od: null, os: null };
    const parts = txt.split('/').map((x) => {
      const n = parseFloat(x.trim());
      return Number.isFinite(n) ? n : null;
    });
    return { od: parts[0] ?? null, os: parts[1] ?? parts[0] ?? null };
  };
  const bc = parsePair(bcMatch?.[1]);
  const dia = parsePair(bcMatch?.[2] ?? diaOnly?.[1]);
  const cleanNotes = raw.replace(/\s*\[(?:BC|DIA):[^\]]+\]\s*/gi, ' ').trim() || null;
  return {
    odBaseCurve: bc.od,
    osBaseCurve: bc.os,
    odDiameter: dia.od,
    osDiameter: dia.os,
    cleanNotes,
  };
}

function formatNotesWithBcDia(
  notes: string | null,
  odBc: number | null,
  osBc: number | null,
  odDia: number | null,
  osDia: number | null
): string | null {
  const tags: string[] = [];
  if (odBc !== null || osBc !== null) {
    const bcStr =
      odBc !== null && osBc !== null && odBc !== osBc
        ? `${odBc.toFixed(2)}/${osBc.toFixed(2)}`
        : `${(odBc ?? osBc)!.toFixed(2)}`;
    tags.push(`BC: ${bcStr}`);
  }
  if (odDia !== null || osDia !== null) {
    const diaStr =
      odDia !== null && osDia !== null && odDia !== osDia
        ? `${odDia.toFixed(2)}/${osDia.toFixed(2)}`
        : `${(odDia ?? osDia)!.toFixed(2)}`;
    tags.push(`DIA: ${diaStr}`);
  }
  const meta = tags.length > 0 ? `[${tags.join(' | ')}]` : '';
  const combined = [notes?.trim() || '', meta].filter(Boolean).join(' ').trim();
  return combined || null;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const customerId = String(id || '').trim();
    if (!customerId) {
      return NextResponse.json({ error: 'Customer ID is required' }, { status: 400 });
    }

    const rows = await prisma.customerRx.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    const rxHistory = rows.map((r) => {
      const parsed = parseBcDiaFromNotes(r.notes);
      return {
        id: r.id,
        customerId: r.customerId,
        odSphere: r.odSphere !== null ? Number(r.odSphere) : null,
        odCyl: r.odCyl !== null ? Number(r.odCyl) : null,
        odAxis: r.odAxis,
        odAdd: r.odAdd !== null ? Number(r.odAdd) : null,
        odBaseCurve: parsed.odBaseCurve,
        odDiameter: parsed.odDiameter,
        osSphere: r.osSphere !== null ? Number(r.osSphere) : null,
        osCyl: r.osCyl !== null ? Number(r.osCyl) : null,
        osAxis: r.osAxis,
        osAdd: r.osAdd !== null ? Number(r.osAdd) : null,
        osBaseCurve: parsed.osBaseCurve,
        osDiameter: parsed.osDiameter,
        pd: r.pd !== null ? Number(r.pd) : null,
        notes: parsed.cleanNotes,
        createdAt: r.createdAt.toISOString(),
      };
    });

    return NextResponse.json({
      rxHistory,
      latest: rxHistory[0] || null,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch customer Rx';
    console.error('Error fetching customer Rx:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    const { id } = await context.params;
    const customerId = String(id || '').trim();
    if (!customerId) {
      return NextResponse.json({ error: 'Customer ID is required' }, { status: 400 });
    }

    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, fullName: true, phone: true },
    });
    if (!customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    const body = await req.json();
    const odSphere = parseOptNum(body.odSphere);
    const odCyl = parseOptNum(body.odCyl);
    const odAxis = parseOptInt(body.odAxis);
    const odAdd = parseOptNum(body.odAdd);
    const osSphere = parseOptNum(body.osSphere);
    const osCyl = parseOptNum(body.osCyl);
    const osAxis = parseOptInt(body.osAxis);
    const osAdd = parseOptNum(body.osAdd);
    const odBaseCurve = parseOptNum(body.odBaseCurve);
    const odDiameter = parseOptNum(body.odDiameter);
    const osBaseCurve = parseOptNum(body.osBaseCurve);
    const osDiameter = parseOptNum(body.osDiameter);
    const pd = parseOptNum(body.pd);
    const rawNotes = body.notes ? String(body.notes).trim() || null : null;
    const notes = formatNotesWithBcDia(rawNotes, odBaseCurve, osBaseCurve, odDiameter, osDiameter);

    if (
      odSphere === null &&
      odCyl === null &&
      osSphere === null &&
      osCyl === null &&
      odBaseCurve === null &&
      odDiameter === null &&
      pd === null &&
      !rawNotes
    ) {
      return NextResponse.json(
        { error: 'Please enter at least one optical prescription measurement (OD/OS sphere, cyl, BC/DIA, PD, or notes).' },
        { status: 400 }
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      const rx = await tx.customerRx.create({
        data: {
          id: `RX_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          customerId,
          odSphere,
          odCyl,
          odAxis,
          odAdd,
          osSphere,
          osCyl,
          osAxis,
          osAdd,
          pd,
          notes,
        },
      });

      await writeAuditLog(tx, {
        action: 'CUSTOMER_RX_SAVED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'CUSTOMER_RX',
        entityId: rx.id,
        details: `Saved optical Rx for ${customer.fullName || customer.phone} (OD: ${odSphere ?? '—'}/${odCyl ?? '—'}x${odAxis ?? '—'}, OS: ${osSphere ?? '—'}/${osCyl ?? '—'}x${osAxis ?? '—'}, BC: ${odBaseCurve ?? '—'}, DIA: ${odDiameter ?? '—'}, PD: ${pd ?? '—'})`,
      });

      return rx;
    });

    const parsedCreated = parseBcDiaFromNotes(created.notes);
    return NextResponse.json({
      success: true,
      rx: {
        id: created.id,
        customerId: created.customerId,
        odSphere: created.odSphere !== null ? Number(created.odSphere) : null,
        odCyl: created.odCyl !== null ? Number(created.odCyl) : null,
        odAxis: created.odAxis,
        odAdd: created.odAdd !== null ? Number(created.odAdd) : null,
        odBaseCurve: parsedCreated.odBaseCurve,
        odDiameter: parsedCreated.odDiameter,
        osSphere: created.osSphere !== null ? Number(created.osSphere) : null,
        osCyl: created.osCyl !== null ? Number(created.osCyl) : null,
        osAxis: created.osAxis,
        osAdd: created.osAdd !== null ? Number(created.osAdd) : null,
        osBaseCurve: parsedCreated.osBaseCurve,
        osDiameter: parsedCreated.osDiameter,
        pd: created.pd !== null ? Number(created.pd) : null,
        notes: parsedCreated.cleanNotes,
        createdAt: created.createdAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save customer Rx';
    console.error('Error saving customer Rx:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
