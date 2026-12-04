import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { prisma } from '@/lib/prisma';
import { requireAdmin, writeAuditLog } from '@/lib/server-auth';
import { computeEffectiveItemCogs, getQatarDateParts, resolveQatarPeriodRange } from '@/lib/finance-helpers';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(req: NextRequest): boolean {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (!cronSecret) return false;
  const authHeader = req.headers.get('authorization') || '';
  return authHeader === `Bearer ${cronSecret}`;
}

async function loadSmtpConfig() {
  const keys = [
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
    'SMTP_SSL',
    'REPORT_EMAIL_RECIPIENTS',
    'ENABLE_DAILY_EMAIL_REPORT',
    'ENABLE_WEEKLY_EMAIL_REPORT',
    'ENABLE_MONTHLY_EMAIL_REPORT',
  ];
  const rows = await prisma.storeSetting.findMany({ where: { key: { in: keys } } });
  const map = new Map(rows.map((r) => [r.key, r.value]));

  return {
    host: (map.get('SMTP_HOST') || process.env.SMTP_HOST || '').trim(),
    port: Number(map.get('SMTP_PORT') || process.env.SMTP_PORT || 587),
    user: (map.get('SMTP_USER') || process.env.SMTP_USER || '').trim(),
    pass: (map.get('SMTP_PASS') || process.env.SMTP_PASS || '').trim(),
    from: (map.get('SMTP_FROM') || process.env.SMTP_FROM || map.get('SMTP_USER') || '').trim(),
    secure: (map.get('SMTP_SSL') ?? 'false').toLowerCase() === 'true' || Number(map.get('SMTP_PORT') || 587) === 465,
    recipients: (map.get('REPORT_EMAIL_RECIPIENTS') || process.env.REPORT_EMAIL_RECIPIENTS || '').trim(),
    enableDaily: (map.get('ENABLE_DAILY_EMAIL_REPORT') ?? 'true').toLowerCase() !== 'false',
    enableWeekly: (map.get('ENABLE_WEEKLY_EMAIL_REPORT') ?? 'true').toLowerCase() !== 'false',
    enableMonthly: (map.get('ENABLE_MONTHLY_EMAIL_REPORT') ?? 'true').toLowerCase() !== 'false',
  };
}

async function sendExecutiveReportEmail(opts: {
  preset: string;
  from?: string;
  to?: string;
  recipient?: string;
  aiInsights?: string;
  triggeredBy: string;
  userId?: string | null;
  storeId?: string | null;
}) {
  const smtp = await loadSmtpConfig();
  const targetRecipient = String(opts.recipient || smtp.recipients).trim();
  if (!smtp.host || !smtp.user || !smtp.pass || !targetRecipient) {
    throw new Error(
      'SMTP Host, Username, Password, or Admin Email Recipient is not configured yet. Configure them in Settings -> AI, SMTP & Reports.'
    );
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: { user: smtp.user, pass: smtp.pass },
  });

  const company = await prisma.companyProfile.findFirst();
  const companyName = company?.nameEn || 'EyeNova Optical Trading';
  const { fromDate, toDate, rangeLabel } = resolveQatarPeriodRange(opts.preset, opts.from, opts.to);

  const [orders, expenses] = await Promise.all([
    prisma.order.findMany({
      where: {
        paymentStatus: { in: ['PAID', 'PARTIALLY_REFUNDED'] },
        orderStatus: { notIn: ['CANCELLED', 'VOIDED', 'REFUNDED', 'RTO', 'DRAFT'] },
        ...(fromDate && toDate ? { createdAt: { gte: fromDate, lte: toDate } } : fromDate ? { createdAt: { gte: fromDate } } : {}),
      },
      include: {
        items: { include: { product: true } },
        invoice: { select: { refundedAmountQar: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.expense.findMany({
      where:
        fromDate && toDate ? { expenseDate: { gte: fromDate, lte: toDate } } : fromDate ? { expenseDate: { gte: fromDate } } : {},
    }),
  ]);

  const revenue = orders.reduce(
    (s, o) => s + Math.max(0, Number(o.totalQar || 0) - Number(o.invoice?.[0]?.refundedAmountQar || 0)),
    0
  );
  const cogs = orders.reduce(
    (s, o) => s + o.items.reduce((is, it) => is + computeEffectiveItemCogs(it), 0),
    0
  );
  const opex = expenses.reduce((s, e) => s + Number(e.amountQar || 0), 0);
  const grossProfit = revenue - cogs;
  const netProfit = grossProfit - opex;
  const aiHtml = opts.aiInsights
    ? `<div style="margin-top:16px;padding:14px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;white-space:pre-line;font-size:13px;">${String(opts.aiInsights).replace(/</g, '&lt;')}</div>`
    : '';

  const csvRows = [
    'Order #,Date (Qatar),Customer,Channel,Payment,Total QAR',
    ...orders.map((o) =>
      `"${o.orderNumber}","${o.createdAt.toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })}","${(o.customerName || 'Guest').replace(/"/g, '""')}","${o.orderSource}","${o.paymentMethod}",${Number(o.totalQar).toFixed(2)}`
    ),
  ].join('\n');

  await transporter.sendMail({
    from: `"${companyName}" <${smtp.from || smtp.user}>`,
    to: targetRecipient,
    subject: `[${companyName}] Executive Sales & P&L Report · ${rangeLabel}`,
    html: `<div style="font-family:'Public Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:640px;margin:0 auto;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;">
      <div style="background:#0B1220;color:#ffffff;padding:18px 22px;">
        <h2 style="margin:0;font-size:18px;">${companyName} · Executive Financial Report</h2>
        <p style="margin:4px 0 0;color:#CBD5E1;font-size:12px;">Period: ${rangeLabel} | Generated by ${opts.triggeredBy}</p>
      </div>
      <div style="padding:18px 22px;background:#F8FAFC;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <tr><td style="padding:6px 0;color:#475569;">Paid Orders</td><td style="text-align:right;font-weight:bold;color:#0B1220;">${orders.length}</td></tr>
          <tr><td style="padding:6px 0;color:#475569;">Gross Sales Revenue</td><td style="text-align:right;font-weight:bold;color:#1D4ED8;">${revenue.toFixed(2)} QAR</td></tr>
          <tr><td style="padding:6px 0;color:#475569;">Wholesale Product COGS</td><td style="text-align:right;color:#D97706;">-${cogs.toFixed(2)} QAR</td></tr>
          <tr><td style="padding:6px 0;color:#475569;">Gross Trading Profit</td><td style="text-align:right;font-weight:bold;color:#0B1220;">${grossProfit.toFixed(2)} QAR</td></tr>
          <tr><td style="padding:6px 0;color:#475569;">Operating Expenses (OPEX)</td><td style="text-align:right;color:#DC2626;">-${opex.toFixed(2)} QAR</td></tr>
          <tr style="border-top:2px solid #CBD5E1;"><td style="padding:8px 0;font-weight:bold;color:#0B1220;">Net Operating Profit</td><td style="text-align:right;font-weight:bold;font-size:15px;color:#059669;">${netProfit.toFixed(2)} QAR</td></tr>
        </table>
        ${aiHtml}
      </div>
    </div>`,
    attachments: [
      {
        filename: `EyeNova_Orders_${rangeLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`,
        content: csvRows,
        contentType: 'text/csv',
      },
    ],
  });

  await writeAuditLog(prisma, {
    action: 'EXECUTIVE_REPORT_EMAILED',
    userId: opts.userId || null,
    cashierName: opts.triggeredBy,
    storeId: opts.storeId || null,
    entityType: 'EMAIL_REPORT',
    entityId: targetRecipient,
    details: `Dispatched ${rangeLabel} executive report (${orders.length} orders, ${revenue.toFixed(2)} QAR) to ${targetRecipient}`,
  });

  return { rangeLabel, recipient: targetRecipient, ordersCount: orders.length, revenue };
}

/**
 * GET /api/reports/email -> Automated Vercel Cron / scheduler dispatch (daily/weekly/monthly per StoreSettings).
 */
export async function GET(req: NextRequest) {
  let triggeredBy = 'Scheduled Report Cron';
  let userId: string | null = null;
  let storeId: string | null = null;

  if (!isAuthorizedCron(req)) {
    const auth = await requireAdmin();
    if (!auth.session) return auth.errorResponse;
    triggeredBy = `${auth.session.fullName} (Manual Cron Trigger)`;
    userId = auth.session.userId;
    storeId = auth.session.activeStoreId;
  }

  try {
    const { searchParams } = new URL(req.url);
    const mode = (searchParams.get('mode') || 'AUTO').trim().toUpperCase();
    const smtp = await loadSmtpConfig();
    if (!smtp.host || !smtp.user || !smtp.pass || !smtp.recipients) {
      return NextResponse.json({
        success: false,
        skipped: true,
        reason: 'SMTP credentials or recipients not configured.',
      });
    }

    const qatarToday = getQatarDateParts();
    const presetsToSend: string[] = [];
    if (mode === 'DAILY') presetsToSend.push('TODAY');
    else if (mode === 'WEEKLY') presetsToSend.push('THIS_WEEK');
    else if (mode === 'MONTHLY') presetsToSend.push('THIS_MONTH');
    else {
      if (smtp.enableDaily) presetsToSend.push('TODAY');
      if (smtp.enableWeekly && qatarToday.weekday === 5) presetsToSend.push('THIS_WEEK'); // Friday Qatar week end
      if (smtp.enableMonthly && qatarToday.day === 1) presetsToSend.push('LAST_MONTH'); // 1st of month summarizes prev month
    }

    if (presetsToSend.length === 0) {
      return NextResponse.json({ success: true, dispatched: [], reason: 'No scheduled reports due.' });
    }

    const dispatched = [];
    for (const preset of presetsToSend) {
      const res = await sendExecutiveReportEmail({ preset, triggeredBy, userId, storeId });
      dispatched.push({ preset, ...res });
    }

    return NextResponse.json({ success: true, dispatched });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Scheduled report email failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const action = String(body.action || 'SEND_REPORT').trim().toUpperCase();

    if (action === 'TEST') {
      const smtp = await loadSmtpConfig();
      const targetRecipient = String(body.recipient || smtp.recipients).trim();
      if (!smtp.host || !smtp.user || !smtp.pass || !targetRecipient) {
        return NextResponse.json(
          {
            error:
              'SMTP Host, Username, Password, or Admin Email Recipient is not configured yet. Configure them in Settings -> AI, SMTP & Reports.',
          },
          { status: 400 }
        );
      }
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass },
      });
      const company = await prisma.companyProfile.findFirst();
      const companyName = company?.nameEn || 'EyeNova Optical Trading';
      await transporter.sendMail({
        from: `"${companyName}" <${smtp.from || smtp.user}>`,
        to: targetRecipient,
        subject: `EyeNova POS - SMTP Email Connection Verified`,
        html: `<div style="font-family:'Public Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:20px;color:#0B1220;">
          <h2 style="color:#1D4ED8;">${companyName} — SMTP Active</h2>
          <p>Your executive report delivery configuration is verified and ready.</p>
          <p><b>Verified by:</b> ${auth.session.fullName} · ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })} (Qatar)</p>
        </div>`,
      });

      await writeAuditLog(prisma, {
        action: 'SMTP_TEST_SENT',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'EMAIL_REPORT',
        entityId: targetRecipient,
        details: `Verified SMTP delivery to ${targetRecipient}`,
      });

      return NextResponse.json({
        success: true,
        message: `Test email sent successfully to ${targetRecipient}`,
      });
    }

    const sent = await sendExecutiveReportEmail({
      preset: String(body.preset || 'TODAY'),
      from: body.from,
      to: body.to,
      recipient: body.recipient,
      aiInsights: body.aiInsights,
      triggeredBy: auth.session.fullName,
      userId: auth.session.userId,
      storeId: auth.session.activeStoreId,
    });

    return NextResponse.json({
      success: true,
      message: `Executive report (${sent.rangeLabel}) emailed to ${sent.recipient}`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to send email report';
    console.error('Email report error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
