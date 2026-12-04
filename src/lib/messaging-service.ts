import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { normalizeQatarPhone } from '@/lib/pos-helpers';

export type MessagingProviderMode =
  | 'WHATSAPP_WITH_SMS_FALLBACK'
  | 'WHATSAPP_ONLY'
  | 'SMS_ONLY'
  | 'MANUAL_WA_ME';

export interface MessagingConfig {
  providerMode: MessagingProviderMode;
  waPhoneNumberId: string;
  waAccessToken: string;
  waTemplateReceipt: string;
  waTemplateOrderStatus: string;
  waTemplateReorder: string;
  waTemplateLanguage: string;
  d7ApiToken: string;
  smsSenderId: string;
  autoSendBill: boolean;
  autoSendOrderStatus: boolean;
  autoSendReorderReminders: boolean;
  reorderReminderTimeQatar: string;
  reorderMinCooldownDays: number;
}

export const MESSAGING_SETTING_KEYS = [
  'MSG_PROVIDER_MODE',
  'WA_PHONE_NUMBER_ID',
  'WA_ACCESS_TOKEN',
  'WA_TEMPLATE_RECEIPT',
  'WA_TEMPLATE_ORDER_STATUS',
  'WA_TEMPLATE_REORDER',
  'WA_TEMPLATE_LANG',
  'D7_API_TOKEN',
  'SMS_SENDER_ID',
  'MSG_AUTO_SEND_BILL',
  'MSG_AUTO_SEND_ORDER_STATUS',
  'MSG_AUTO_SEND_REORDER_REMINDERS',
  'MSG_REORDER_TIME_QATAR',
  'MSG_REORDER_COOLDOWN_DAYS',
] as const;

export const DEFAULT_MESSAGING_TEMPLATES = {
  receipt: 'eyenova_invoice_receipt',
  orderStatus: 'eyenova_order_status',
  reorder: 'eyenova_lens_reminder',
  language: 'en',
  senderId: 'EyeNova',
};

export async function loadMessagingConfig(): Promise<MessagingConfig> {
  const rows = await prisma.storeSetting.findMany({
    where: { key: { in: [...MESSAGING_SETTING_KEYS] } },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const modeRaw = (
    map.get('MSG_PROVIDER_MODE') ||
    process.env.MSG_PROVIDER_MODE ||
    'WHATSAPP_WITH_SMS_FALLBACK'
  )
    .trim()
    .toUpperCase();
  const providerMode: MessagingProviderMode = (
    ['WHATSAPP_WITH_SMS_FALLBACK', 'WHATSAPP_ONLY', 'SMS_ONLY', 'MANUAL_WA_ME'].includes(modeRaw)
      ? modeRaw
      : 'WHATSAPP_WITH_SMS_FALLBACK'
  ) as MessagingProviderMode;

  return {
    providerMode,
    waPhoneNumberId: (map.get('WA_PHONE_NUMBER_ID') || process.env.WA_PHONE_NUMBER_ID || '').trim(),
    waAccessToken: (map.get('WA_ACCESS_TOKEN') || process.env.WA_ACCESS_TOKEN || '').trim(),
    waTemplateReceipt:
      (map.get('WA_TEMPLATE_RECEIPT') || process.env.WA_TEMPLATE_RECEIPT || '').trim() ||
      DEFAULT_MESSAGING_TEMPLATES.receipt,
    waTemplateOrderStatus:
      (map.get('WA_TEMPLATE_ORDER_STATUS') || process.env.WA_TEMPLATE_ORDER_STATUS || '').trim() ||
      DEFAULT_MESSAGING_TEMPLATES.orderStatus,
    waTemplateReorder:
      (map.get('WA_TEMPLATE_REORDER') || process.env.WA_TEMPLATE_REORDER || '').trim() ||
      DEFAULT_MESSAGING_TEMPLATES.reorder,
    waTemplateLanguage:
      (map.get('WA_TEMPLATE_LANG') || process.env.WA_TEMPLATE_LANG || '').trim() ||
      DEFAULT_MESSAGING_TEMPLATES.language,
    d7ApiToken: (map.get('D7_API_TOKEN') || process.env.D7_API_TOKEN || '').trim(),
    smsSenderId:
      (map.get('SMS_SENDER_ID') || process.env.SMS_SENDER_ID || '').trim() ||
      DEFAULT_MESSAGING_TEMPLATES.senderId,
    autoSendBill: (map.get('MSG_AUTO_SEND_BILL') ?? 'true').toLowerCase() !== 'false',
    autoSendOrderStatus:
      (map.get('MSG_AUTO_SEND_ORDER_STATUS') ?? 'true').toLowerCase() !== 'false',
    autoSendReorderReminders:
      (map.get('MSG_AUTO_SEND_REORDER_REMINDERS') ?? 'true').toLowerCase() !== 'false',
    reorderReminderTimeQatar: (map.get('MSG_REORDER_TIME_QATAR') || '11:00').trim(),
    reorderMinCooldownDays: Math.max(
      1,
      parseInt(map.get('MSG_REORDER_COOLDOWN_DAYS') || '14', 10) || 14
    ),
  };
}

export function isCloudWhatsAppConfigured(cfg: MessagingConfig): boolean {
  return Boolean(cfg.waPhoneNumberId && cfg.waAccessToken);
}

export function isSmsConfigured(cfg: MessagingConfig): boolean {
  return Boolean(cfg.d7ApiToken);
}

interface ProviderSendResult {
  ok: boolean;
  channel: 'WHATSAPP' | 'SMS';
  providerMessageId?: string;
  error?: string;
  shouldFallbackToSms?: boolean;
}

/**
 * Sends a pre-approved Utility template via Meta Official WhatsApp Cloud API (v21.0).
 * Cost in Qatar (+974): ~$0.0120 (~0.044 QAR) per delivered Utility message, 0 QAR monthly fee.
 */
async function sendMetaWhatsAppTemplate(
  cfg: MessagingConfig,
  toDigits: string,
  templateName: string,
  bodyParameters: string[]
): Promise<ProviderSendResult> {
  if (!isCloudWhatsAppConfigured(cfg)) {
    return {
      ok: false,
      channel: 'WHATSAPP',
      error: 'Meta WhatsApp Cloud API credentials are not configured.',
      shouldFallbackToSms: true,
    };
  }

  const cleanParams = bodyParameters.map((p) =>
    String(p ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 1024) || '-'
  );

  const payload: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toDigits,
    type: 'template',
    template: {
      name: templateName,
      language: { code: cfg.waTemplateLanguage || 'en' },
      ...(cleanParams.length > 0
        ? {
            components: [
              {
                type: 'body',
                parameters: cleanParams.map((text) => ({ type: 'text', text })),
              },
            ],
          }
        : {}),
    },
  };

  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.waPhoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.waAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string; code?: number; error_subcode?: number };
    };

    if (res.ok && json.messages?.[0]?.id) {
      return {
        ok: true,
        channel: 'WHATSAPP',
        providerMessageId: json.messages[0].id,
      };
    }

    const code = json.error?.code;
    const errMsg = json.error?.message || `Meta HTTP ${res.status}`;
    // 131026 = Undeliverable (no WhatsApp), 131030 = Recipient not allowed, 132001 = Template missing
    const shouldFallbackToSms =
      code === 131026 || code === 131030 || code === 132001 || res.status >= 500;
    return {
      ok: false,
      channel: 'WHATSAPP',
      error: code ? `[Meta #${code}] ${errMsg}` : errMsg,
      shouldFallbackToSms,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      channel: 'WHATSAPP',
      error: err instanceof Error ? err.message : 'Network error calling Meta Cloud API',
      shouldFallbackToSms: true,
    };
  }
}

/**
 * Sends a direct free-form WhatsApp text (valid inside 24h customer care window).
 */
async function sendMetaWhatsAppText(
  cfg: MessagingConfig,
  toDigits: string,
  textBody: string
): Promise<ProviderSendResult> {
  if (!isCloudWhatsAppConfigured(cfg)) {
    return {
      ok: false,
      channel: 'WHATSAPP',
      error: 'Meta WhatsApp Cloud API credentials are not configured.',
      shouldFallbackToSms: true,
    };
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.waPhoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.waAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toDigits,
          type: 'text',
          text: { preview_url: false, body: textBody.slice(0, 4096) },
        }),
      }
    );

    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string; code?: number };
    };

    if (res.ok && json.messages?.[0]?.id) {
      return { ok: true, channel: 'WHATSAPP', providerMessageId: json.messages[0].id };
    }
    return {
      ok: false,
      channel: 'WHATSAPP',
      error: json.error?.message || `Meta HTTP ${res.status}`,
      shouldFallbackToSms: true,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      channel: 'WHATSAPP',
      error: err instanceof Error ? err.message : 'Meta network error',
      shouldFallbackToSms: true,
    };
  }
}

/**
 * Sends a transactional SMS via D7 Networks (cheapest Pay-As-You-Go in Qatar: ~$0.025 / ~0.091 QAR per SMS, 0 monthly fee).
 * Keeps SMS ASCII/concise to avoid multi-segment Unicode billing surprises.
 */
async function sendD7Sms(
  cfg: MessagingConfig,
  toDigits: string,
  smsContent: string
): Promise<ProviderSendResult> {
  if (!isSmsConfigured(cfg)) {
    return {
      ok: false,
      channel: 'SMS',
      error: 'D7 Networks SMS API token is not configured.',
    };
  }

  const recipient = toDigits.startsWith('+') ? toDigits : `+${toDigits}`;
  try {
    const res = await fetch('https://api.d7networks.com/messages/v1/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.d7ApiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            channel: 'sms',
            recipients: [recipient],
            content: smsContent.slice(0, 306),
            msg_type: 'text',
            data_coding: 'text',
          },
        ],
        message_globals: {
          originator: cfg.smsSenderId || 'EyeNova',
        },
      }),
    });

    const json = (await res.json().catch(() => ({}))) as {
      request_id?: string;
      status?: string;
      detail?: string;
      message?: string;
    };

    if (res.ok) {
      return {
        ok: true,
        channel: 'SMS',
        providerMessageId: json.request_id || 'accepted',
      };
    }

    return {
      ok: false,
      channel: 'SMS',
      error: json.detail || json.message || `D7 HTTP ${res.status}`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      channel: 'SMS',
      error: err instanceof Error ? err.message : 'Network error calling D7 SMS API',
    };
  }
}

async function logNotification(params: {
  recipient: string;
  channel: 'WHATSAPP' | 'SMS';
  message: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  referenceId?: string | null;
}) {
  try {
    await prisma.notificationLog.create({
      data: {
        id: crypto.randomUUID(),
        recipient: params.recipient,
        channel: params.channel,
        message: params.message.slice(0, 4000),
        status: params.status,
        referenceId: params.referenceId || null,
        sentAt: params.status === 'SENT' ? new Date() : null,
      },
    });
  } catch (err) {
    console.warn('[Messaging] Failed to write NotificationLog:', err);
  }
}

export interface DispatchOutcome {
  sent: boolean;
  channel?: 'WHATSAPP' | 'SMS';
  providerMessageId?: string;
  error?: string;
  skippedReason?: string;
}

/**
 * Core unified dispatcher: chooses Meta WhatsApp Cloud API first, optionally falling back to D7 SMS.
 */
export async function dispatchCustomerMessage(params: {
  phone: string | null | undefined;
  templateName: string;
  templateParams: string[];
  smsFallbackText: string;
  referenceId?: string;
  preferTextMode?: boolean;
  textMessageBody?: string;
}): Promise<DispatchOutcome> {
  const digits = normalizeQatarPhone(params.phone);
  if (!digits || digits.length < 8) {
    return { sent: false, skippedReason: 'Invalid or missing customer phone number.' };
  }

  const cfg = await loadMessagingConfig();
  if (cfg.providerMode === 'MANUAL_WA_ME') {
    return { sent: false, skippedReason: 'Messaging mode set to Manual (wa.me).' };
  }

  const hasWa = isCloudWhatsAppConfigured(cfg);
  const hasSms = isSmsConfigured(cfg);
  if (!hasWa && !hasSms) {
    return {
      sent: false,
      skippedReason: 'No automated messaging provider configured yet (add Meta WhatsApp or D7 token in Settings).',
    };
  }

  let primaryResult: ProviderSendResult | null = null;

  // 1. Try WhatsApp Cloud API unless SMS_ONLY
  if (cfg.providerMode !== 'SMS_ONLY' && hasWa) {
    primaryResult =
      params.preferTextMode && params.textMessageBody
        ? await sendMetaWhatsAppText(cfg, digits, params.textMessageBody)
        : await sendMetaWhatsAppTemplate(
            cfg,
            digits,
            params.templateName,
            params.templateParams
          );

    if (primaryResult.ok) {
      await logNotification({
        recipient: digits,
        channel: 'WHATSAPP',
        message: `[Template:${params.templateName}] ${params.smsFallbackText}`,
        status: 'SENT',
        referenceId: params.referenceId,
      });
      return {
        sent: true,
        channel: 'WHATSAPP',
        providerMessageId: primaryResult.providerMessageId,
      };
    }
  }

  // 2. Try D7 SMS if SMS_ONLY OR fallback allowed & configured
  const allowSms =
    cfg.providerMode === 'SMS_ONLY' ||
    (cfg.providerMode === 'WHATSAPP_WITH_SMS_FALLBACK' &&
      (primaryResult?.shouldFallbackToSms ?? !hasWa));

  if (allowSms && hasSms) {
    const smsRes = await sendD7Sms(cfg, digits, params.smsFallbackText);
    if (smsRes.ok) {
      await logNotification({
        recipient: digits,
        channel: 'SMS',
        message: params.smsFallbackText,
        status: 'SENT',
        referenceId: params.referenceId,
      });
      return {
        sent: true,
        channel: 'SMS',
        providerMessageId: smsRes.providerMessageId,
      };
    }

    const combinedErr = [
      primaryResult?.error ? `WA: ${primaryResult.error}` : null,
      `SMS: ${smsRes.error}`,
    ]
      .filter(Boolean)
      .join(' | ');

    await logNotification({
      recipient: digits,
      channel: 'SMS',
      message: `${params.smsFallbackText} [ERR: ${combinedErr}]`,
      status: 'FAILED',
      referenceId: params.referenceId,
    });
    return { sent: false, error: combinedErr };
  }

  // Log failure if WhatsApp failed and SMS was not configured/enabled
  const finalErr = primaryResult?.error || 'Messaging provider not configured.';
  await logNotification({
    recipient: digits,
    channel: 'WHATSAPP',
    message: `[Template:${params.templateName}] [ERR: ${finalErr}]`,
    status: 'FAILED',
    referenceId: params.referenceId,
  });
  return { sent: false, error: finalErr };
}

/**
 * Workflow 1: Automatically send invoice / bill notification right after POS / Online / Shopify checkout.
 */
export async function sendInvoiceBillNotification(params: {
  invoiceNumber: string;
  customerName?: string | null;
  customerPhone?: string | null;
  totalQar: number;
  dateStr: string;
  paymentMethod?: string | null;
  manualOverride?: boolean;
}): Promise<DispatchOutcome> {
  const cfg = await loadMessagingConfig();
  if (!params.manualOverride && !cfg.autoSendBill) {
    return { sent: false, skippedReason: 'Auto-send bill on checkout is disabled.' };
  }

  const custName = (params.customerName || 'Valued Customer').trim();
  const totalStr = `${Number(params.totalQar || 0).toFixed(2)} QAR`;
  const smsText = `EyeNova Optical: Thank you ${custName}! Invoice ${params.invoiceNumber} (${totalStr}) on ${params.dateStr}. Inquiries: +974 6633 7371`;

  return dispatchCustomerMessage({
    phone: params.customerPhone,
    templateName: cfg.waTemplateReceipt,
    templateParams: [custName, params.invoiceNumber, totalStr, params.dateStr],
    smsFallbackText: smsText,
    referenceId: `BILL:${params.invoiceNumber}`,
  });
}

/**
 * Workflow 2: Automatically send order status / delivery tracking alert when order progresses.
 */
export async function sendOrderStatusNotification(params: {
  orderNumber: string;
  customerName?: string | null;
  customerPhone?: string | null;
  orderStatus: string;
  trackingNumber?: string | null;
  manualOverride?: boolean;
}): Promise<DispatchOutcome> {
  const cfg = await loadMessagingConfig();
  if (!params.manualOverride && !cfg.autoSendOrderStatus) {
    return { sent: false, skippedReason: 'Auto-send order status alerts is disabled.' };
  }

  const st = (params.orderStatus || '').toUpperCase();
  const statusLabel =
    st === 'PACKED'
      ? 'Packed & Ready'
      : st === 'READY_FOR_PICKUP'
      ? 'Ready for Store Pickup'
      : st === 'OUT_FOR_DELIVERY' || st === 'SHIPPED'
      ? 'Out for Delivery'
      : st === 'DELIVERED' || st === 'COMPLETED'
      ? 'Delivered'
      : st;

  const custName = (params.customerName || 'Valued Customer').trim();
  const trackingInfo = params.trackingNumber ? `Tracking: ${params.trackingNumber}` : 'EyeNova Express Delivery';
  const smsText = `EyeNova Optical: Hi ${custName}, your order ${params.orderNumber} is now ${statusLabel}${params.trackingNumber ? ` (${params.trackingNumber})` : ''}. Helpline: +974 6633 7371`;

  return dispatchCustomerMessage({
    phone: params.customerPhone,
    templateName: cfg.waTemplateOrderStatus,
    templateParams: [custName, params.orderNumber, statusLabel, trackingInfo],
    smsFallbackText: smsText,
    referenceId: `STATUS:${params.orderNumber}:${st}`,
  });
}

/**
 * Workflow 3: Automated Contact Lens Reorder Reminders with duplicate-prevention cooldown.
 */
export async function runDueLensReorderReminders(options?: {
  limit?: number;
  dryRun?: boolean;
  ignoreAutoToggle?: boolean;
}) {
  const cfg = await loadMessagingConfig();
  if (!options?.ignoreAutoToggle && !cfg.autoSendReorderReminders && !options?.dryRun) {
    return {
      ok: true,
      skipped: true,
      reason: 'Auto-send reorder reminders is disabled.',
      dueCount: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCooldownCount: 0,
    };
  }

  const limit = Math.min(300, Math.max(1, options?.limit ?? 150));

  // Query recent lens orders matching WPF CustomersRepo logic
  const rows = await prisma.$queryRawUnsafe<
    {
      customerId: string;
      customerName: string;
      customerPhone: string | null;
      productTitle: string;
      power: string | null;
      cylinder: string | null;
      axis: number | null;
      lastPurchaseDate: Date;
      quantity: number;
    }[]
  >(
    `SELECT c."id" AS "customerId",
            COALESCE(c."fullName", 'Valued Customer') AS "customerName",
            c."phone" AS "customerPhone",
            COALESCE(p."titleEn", 'Contact Lens') AS "productTitle",
            oi."power",
            oi."cylinder",
            oi."axis",
            o."createdAt" AS "lastPurchaseDate",
            oi."quantity"
     FROM "OrderItem" oi
     JOIN "Order" o ON o."id" = oi."orderId"
     LEFT JOIN "Product" p ON p."id" = oi."productId"
     JOIN "Customer" c ON (c."id" = o."userId" OR translate(c."phone", ' +-()', '') = translate(o."customerPhone", ' +-()', ''))
     WHERE o."orderStatus" IN ('DELIVERED', 'COMPLETED', 'PAID', 'CONFIRMED')
       AND (oi."power" IS NOT NULL OR oi."cylinder" IS NOT NULL OR p."titleEn" ILIKE '%Lens%' OR p."titleEn" ILIKE '%Daily%' OR p."titleEn" ILIKE '%Monthly%')
       AND o."createdAt" >= (now() - interval '180 days')
     ORDER BY o."createdAt" DESC
     LIMIT $1`,
    limit * 2
  );

  const nowMs = Date.now();
  const seenCustomers = new Set<string>();
  const dueList: {
    customerId: string;
    customerName: string;
    customerPhone: string;
    productSpec: string;
    daysDiff: number;
  }[] = [];

  for (const r of rows) {
    if (seenCustomers.has(r.customerId)) continue;
    const phoneDigits = normalizeQatarPhone(r.customerPhone);
    if (!phoneDigits || phoneDigits.length < 8) continue;

    const title = r.productTitle || 'Contact Lens';
    const lower = title.toLowerCase();
    let supplyDaysPerUnit = 30;
    if (
      lower.includes('daily') ||
      lower.includes('1-day') ||
      lower.includes('1 day') ||
      lower.includes('30 pack') ||
      lower.includes('30 lenses')
    ) {
      supplyDaysPerUnit = 15;
    } else if (
      lower.includes('monthly') ||
      lower.includes('biofinity') ||
      lower.includes('air optix') ||
      lower.includes('ultra')
    ) {
      supplyDaysPerUnit = 45;
    } else if (lower.includes('bi-weekly') || lower.includes('2-week') || lower.includes('oasys')) {
      supplyDaysPerUnit = 28;
    }

    const totalSupplyDays = Math.max(14, supplyDaysPerUnit * Math.max(1, Number(r.quantity || 1)));
    const runOutMs = new Date(r.lastPurchaseDate).getTime() + totalSupplyDays * 86400000;
    const daysDiff = (nowMs - runOutMs) / 86400000;

    if (daysDiff >= -7 && daysDiff <= 60) {
      seenCustomers.add(r.customerId);
      const specParts = [
        title,
        r.power ? `PWR ${r.power}` : null,
        r.cylinder ? `CYL ${r.cylinder}` : null,
        r.axis !== null && r.axis !== undefined ? `AX ${r.axis}°` : null,
      ].filter(Boolean);

      dueList.push({
        customerId: r.customerId,
        customerName: r.customerName || 'Valued Customer',
        customerPhone: phoneDigits,
        productSpec: specParts.join(' · '),
        daysDiff: Math.round(daysDiff),
      });
    }
  }

  // Cooldown guard: do not re-send to customers already sent within cooldown window
  const cutoff = new Date(Date.now() - cfg.reorderMinCooldownDays * 86400000);
  const recentSent = await prisma.notificationLog.findMany({
    where: {
      status: 'SENT',
      referenceId: { startsWith: 'REORDER:' },
      createdAt: { gte: cutoff },
    },
    select: { referenceId: true },
  });
  const cooledDownIds = new Set(
    recentSent.map((x) => (x.referenceId || '').replace(/^REORDER:/, ''))
  );

  const company = await prisma.companyProfile.findFirst();
  const storePhone = company?.phone || '+974 6633 7371';

  let sentCount = 0;
  let failedCount = 0;
  let skippedCooldownCount = 0;
  const details: { customerName: string; phone: string; status: string; error?: string }[] = [];

  for (const item of dueList) {
    if (cooledDownIds.has(item.customerId)) {
      skippedCooldownCount++;
      continue;
    }

    if (options?.dryRun) {
      details.push({ customerName: item.customerName, phone: item.customerPhone, status: 'DUE' });
      continue;
    }

    const smsText = `EyeNova Optical: Hi ${item.customerName}, friendly reminder that your ${item.productSpec} supply is due for refill. Reply or call ${storePhone} to reorder for same-day Qatar delivery!`;
    const res = await dispatchCustomerMessage({
      phone: item.customerPhone,
      templateName: cfg.waTemplateReorder,
      templateParams: [item.customerName, item.productSpec, storePhone],
      smsFallbackText: smsText,
      referenceId: `REORDER:${item.customerId}`,
    });

    if (res.sent) {
      sentCount++;
      details.push({
        customerName: item.customerName,
        phone: item.customerPhone,
        status: `SENT_${res.channel}`,
      });
    } else {
      failedCount++;
      details.push({
        customerName: item.customerName,
        phone: item.customerPhone,
        status: 'FAILED',
        error: res.error || res.skippedReason,
      });
    }
  }

  return {
    ok: true,
    skipped: false,
    dryRun: Boolean(options?.dryRun),
    dueCount: dueList.length,
    sentCount,
    failedCount,
    skippedCooldownCount,
    details: details.slice(0, 50),
  };
}

/**
 * Connection test helper for Settings UI (tests Meta hello_world or custom text + optional D7 SMS).
 */
export async function sendTestMessagingConnection(params: {
  phone: string;
  mode?: 'WHATSAPP_TEMPLATE' | 'WHATSAPP_TEXT' | 'SMS';
}): Promise<DispatchOutcome> {
  const digits = normalizeQatarPhone(params.phone);
  if (!digits || digits.length < 8) {
    return { sent: false, error: 'Please enter a valid Qatar phone number (e.g. +974 6633 7371).' };
  }

  const cfg = await loadMessagingConfig();

  if (params.mode === 'SMS') {
    const smsRes = await sendD7Sms(
      cfg,
      digits,
      'EyeNova Billing: Your D7 Networks SMS integration test is verified and active.'
    );
    await logNotification({
      recipient: digits,
      channel: 'SMS',
      message: '[TEST] D7 SMS test',
      status: smsRes.ok ? 'SENT' : 'FAILED',
      referenceId: 'TEST_SMS',
    });
    return {
      sent: smsRes.ok,
      channel: 'SMS',
      providerMessageId: smsRes.providerMessageId,
      error: smsRes.error,
    };
  }

  if (params.mode === 'WHATSAPP_TEXT') {
    const res = await sendMetaWhatsAppText(
      cfg,
      digits,
      'EyeNova Optical Billing: Your Meta WhatsApp Cloud API connection is active!'
    );
    await logNotification({
      recipient: digits,
      channel: 'WHATSAPP',
      message: '[TEST] WhatsApp text test',
      status: res.ok ? 'SENT' : 'FAILED',
      referenceId: 'TEST_WA_TEXT',
    });
    return {
      sent: res.ok,
      channel: 'WHATSAPP',
      providerMessageId: res.providerMessageId,
      error: res.error,
    };
  }

  // Default: Meta's universal built-in `hello_world` template (en_US) works immediately on every new Meta app!
  const res = await sendMetaWhatsAppTemplate(
    { ...cfg, waTemplateLanguage: 'en_US' },
    digits,
    'hello_world',
    []
  );
  await logNotification({
    recipient: digits,
    channel: 'WHATSAPP',
    message: '[TEST] Meta hello_world template',
    status: res.ok ? 'SENT' : 'FAILED',
    referenceId: 'TEST_WA_HELLO',
  });
  return {
    sent: res.ok,
    channel: 'WHATSAPP',
    providerMessageId: res.providerMessageId,
    error: res.error,
  };
}
