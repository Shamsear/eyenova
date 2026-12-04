import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdminRole } from '@/lib/auth';
import { requireAdmin, requireSession, writeAuditLog } from '@/lib/server-auth';
import { callGeminiGenerateContent } from '@/lib/gemini-service';
import {
  DEFAULT_MESSAGING_TEMPLATES,
  MESSAGING_SETTING_KEYS,
  sendTestMessagingConnection,
} from '@/lib/messaging-service';

export const dynamic = 'force-dynamic';

const SYSTEM_SETTING_KEYS = [
  'GEMINI_API_KEY',
  'AI_MODEL_NAME',
  'ENABLE_AI_INSIGHTS',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'SMTP_SSL',
  'REPORT_EMAIL_RECIPIENTS',
  'ENABLE_DAILY_EMAIL_REPORT',
  'DAILY_REPORT_TIME_QATAR',
  'ENABLE_WEEKLY_EMAIL_REPORT',
  'ENABLE_MONTHLY_EMAIL_REPORT',
  'AUTO_LOCK_MINUTES',
  'TALABAT_COMMISSION_PERCENT',
  'SNOONU_COMMISSION_PERCENT',
  'RAFEEQ_COMMISSION_PERCENT',
  'DEFAULT_DELIVERY_FEE_QAR',
  'SHOPIFY_LOCATION_ID',
  ...MESSAGING_SETTING_KEYS,
] as const;

export async function GET() {
  const auth = await requireSession();
  if (!auth.session) return auth.errorResponse;

  try {
    let profile = await prisma.companyProfile.findFirst();

    if (!profile) {
      profile = await prisma.companyProfile.create({
        data: {
          nameEn: 'EyeNova Optical - 02 Mall, Al Kheesa',
          nameAr: 'آي نوفا للتجارة البصرية',
          phone: '+974 6633 7371',
          addressEn: '02 Mall, 79 Street 773, Al Kheesa',
          currency: 'QAR',
          taxRate: 0,
          website: 'eyenova.com.qa',
        },
      });
    }

    const admin = isAdminRole(auth.session.role);
    const posRows = await prisma.storeSetting.findMany({
      where: {
        key: {
          in: [
            'TALABAT_COMMISSION_PERCENT',
            'SNOONU_COMMISSION_PERCENT',
            'RAFEEQ_COMMISSION_PERCENT',
            'DEFAULT_DELIVERY_FEE_QAR',
          ],
        },
      },
    });
    const posMap = new Map(posRows.map((r) => [r.key, r.value]));
    const posConfig = {
      talabatCommissionPercent: Number(posMap.get('TALABAT_COMMISSION_PERCENT') ?? 18) || 18,
      snoonuCommissionPercent: Number(posMap.get('SNOONU_COMMISSION_PERCENT') ?? 15) || 15,
      rafeeqCommissionPercent: Number(posMap.get('RAFEEQ_COMMISSION_PERCENT') ?? 12) || 12,
      defaultDeliveryFeeQar: Number(posMap.get('DEFAULT_DELIVERY_FEE_QAR') ?? 10) || 10,
    };
    let systemSettings: Record<string, string> | undefined;

    if (admin) {
      const rows = await prisma.storeSetting.findMany({
        where: { key: { in: [...SYSTEM_SETTING_KEYS] } },
      });
      const map = new Map(rows.map((r) => [r.key, r.value]));
      systemSettings = {
        geminiApiKey: map.get('GEMINI_API_KEY') ?? process.env.GEMINI_API_KEY ?? '',
        aiModelName: map.get('AI_MODEL_NAME') ?? process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
        enableAiInsights: map.get('ENABLE_AI_INSIGHTS') ?? 'true',
        smtpHost: map.get('SMTP_HOST') ?? process.env.SMTP_HOST ?? 'smtp.zoho.com',
        smtpPort: map.get('SMTP_PORT') ?? process.env.SMTP_PORT ?? '587',
        smtpUser: map.get('SMTP_USER') ?? process.env.SMTP_USER ?? '',
        smtpPass: map.get('SMTP_PASS') ?? process.env.SMTP_PASS ?? '',
        smtpFrom: map.get('SMTP_FROM') ?? process.env.SMTP_FROM ?? map.get('SMTP_USER') ?? '',
        smtpSsl: map.get('SMTP_SSL') ?? 'true',
        reportEmailRecipients:
          map.get('REPORT_EMAIL_RECIPIENTS') ?? process.env.REPORT_EMAIL_RECIPIENTS ?? '',
        enableDailyEmailReport: map.get('ENABLE_DAILY_EMAIL_REPORT') ?? 'true',
        dailyReportTimeQatar: map.get('DAILY_REPORT_TIME_QATAR') ?? '23:00',
        enableWeeklyEmailReport: map.get('ENABLE_WEEKLY_EMAIL_REPORT') ?? 'true',
        enableMonthlyEmailReport: map.get('ENABLE_MONTHLY_EMAIL_REPORT') ?? 'true',
        autoLockMinutes: map.get('AUTO_LOCK_MINUTES') ?? '60',
        talabatCommissionPercent: map.get('TALABAT_COMMISSION_PERCENT') ?? '18',
        snoonuCommissionPercent: map.get('SNOONU_COMMISSION_PERCENT') ?? '15',
        rafeeqCommissionPercent: map.get('RAFEEQ_COMMISSION_PERCENT') ?? '12',
        defaultDeliveryFeeQar: map.get('DEFAULT_DELIVERY_FEE_QAR') ?? '10',
        shopifyLocationId: map.get('SHOPIFY_LOCATION_ID') ?? process.env.SHOPIFY_LOCATION_ID ?? '',
        msgProviderMode: map.get('MSG_PROVIDER_MODE') ?? 'WHATSAPP_WITH_SMS_FALLBACK',
        waPhoneNumberId: map.get('WA_PHONE_NUMBER_ID') ?? process.env.WA_PHONE_NUMBER_ID ?? '',
        waAccessToken: map.get('WA_ACCESS_TOKEN') ?? process.env.WA_ACCESS_TOKEN ?? '',
        waTemplateReceipt: map.get('WA_TEMPLATE_RECEIPT') ?? DEFAULT_MESSAGING_TEMPLATES.receipt,
        waTemplateOrderStatus:
          map.get('WA_TEMPLATE_ORDER_STATUS') ?? DEFAULT_MESSAGING_TEMPLATES.orderStatus,
        waTemplateReorder: map.get('WA_TEMPLATE_REORDER') ?? DEFAULT_MESSAGING_TEMPLATES.reorder,
        waTemplateLanguage: map.get('WA_TEMPLATE_LANG') ?? DEFAULT_MESSAGING_TEMPLATES.language,
        d7ApiToken: map.get('D7_API_TOKEN') ?? process.env.D7_API_TOKEN ?? '',
        smsSenderId: map.get('SMS_SENDER_ID') ?? DEFAULT_MESSAGING_TEMPLATES.senderId,
        msgAutoSendBill: map.get('MSG_AUTO_SEND_BILL') ?? 'true',
        msgAutoSendOrderStatus: map.get('MSG_AUTO_SEND_ORDER_STATUS') ?? 'true',
        msgAutoSendReorderReminders: map.get('MSG_AUTO_SEND_REORDER_REMINDERS') ?? 'true',
        msgReorderTimeQatar: map.get('MSG_REORDER_TIME_QATAR') ?? '11:00',
        msgReorderCooldownDays: map.get('MSG_REORDER_COOLDOWN_DAYS') ?? '14',
      };
    }

    return NextResponse.json({
      profile: {
        id: profile.id,
        nameEn: profile.nameEn,
        nameAr: profile.nameAr || '',
        email: profile.email || '',
        phone: profile.phone || '',
        addressEn: profile.addressEn || '',
        addressAr: profile.addressAr || '',
        crNumber: profile.crNumber || '',
        vatNumber: profile.vatNumber || '',
        currency: profile.currency || 'QAR',
        taxRate: Number(profile.taxRate || 0),
        website: profile.website || 'eyenova.com.qa',
        invoiceFooter: profile.invoiceFooter || '',
      },
      isAdmin: admin,
      posConfig,
      ...(systemSettings ? { systemSettings } : {}),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch settings';
    console.error('Error fetching company profile:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const action = String(body.action || 'SAVE').trim().toUpperCase();

    if (action === 'TEST_AI') {
      // Save key/model first if sent
      if (typeof body.geminiApiKey === 'string') {
        await prisma.storeSetting.upsert({
          where: { key: 'GEMINI_API_KEY' },
          update: { value: body.geminiApiKey.trim(), updatedAt: new Date() },
          create: { key: 'GEMINI_API_KEY', value: body.geminiApiKey.trim() },
        });
      }
      if (typeof body.aiModelName === 'string' && body.aiModelName.trim()) {
        await prisma.storeSetting.upsert({
          where: { key: 'AI_MODEL_NAME' },
          update: { value: body.aiModelName.trim(), updatedAt: new Date() },
          create: { key: 'AI_MODEL_NAME', value: body.aiModelName.trim() },
        });
      }

      const res = await callGeminiGenerateContent({
        parts: [{ text: 'Confirm EyeNova POS AI connection in one concise sentence.' }],
        maxOutputTokens: 80,
      });

      await writeAuditLog(prisma, {
        action: 'AI_CONNECTION_TESTED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'SETTINGS',
        entityId: 'GEMINI_AI',
        details: `Verified Gemini AI connection using model ${res.modelUsed}`,
      });

      return NextResponse.json({
        success: true,
        modelUsed: res.modelUsed,
        message: `Connected (${res.modelUsed}): ${res.text}`,
      });
    }

    if (action === 'TEST_MESSAGING') {
      const testPhone = String(body.testPhone || '').trim();
      const testMode = String(body.testMode || 'WHATSAPP_TEMPLATE').trim().toUpperCase() as
        | 'WHATSAPP_TEMPLATE'
        | 'WHATSAPP_TEXT'
        | 'SMS';
      // Persist any inline credentials provided during test
      const inlineMap: Record<string, string | undefined> = {
        WA_PHONE_NUMBER_ID: typeof body.waPhoneNumberId === 'string' ? body.waPhoneNumberId.trim() : undefined,
        WA_ACCESS_TOKEN: typeof body.waAccessToken === 'string' ? body.waAccessToken.trim() : undefined,
        D7_API_TOKEN: typeof body.d7ApiToken === 'string' ? body.d7ApiToken.trim() : undefined,
        SMS_SENDER_ID: typeof body.smsSenderId === 'string' ? body.smsSenderId.trim() : undefined,
      };
      for (const [k, v] of Object.entries(inlineMap)) {
        if (v !== undefined) {
          await prisma.storeSetting.upsert({
            where: { key: k },
            update: { value: v, updatedAt: new Date() },
            create: { key: k, value: v },
          });
        }
      }

      const outcome = await sendTestMessagingConnection({
        phone: testPhone,
        mode: testMode,
      });

      if (!outcome.sent) {
        return NextResponse.json(
          { error: outcome.error || outcome.skippedReason || 'Messaging test failed.' },
          { status: 400 }
        );
      }

      return NextResponse.json({
        success: true,
        channel: outcome.channel,
        providerMessageId: outcome.providerMessageId,
        message: `✓ Test ${outcome.channel} sent to ${testPhone} (ID: ${outcome.providerMessageId})`,
      });
    }

    const {
      nameEn,
      nameAr,
      email,
      phone,
      addressEn,
      addressAr,
      crNumber,
      vatNumber,
      currency,
      taxRate,
      website,
      invoiceFooter,
      systemSettings,
    } = body;

    const result = await prisma.$transaction(async (tx) => {
      let profile = await tx.companyProfile.findFirst();

      const hasCompanyPayload =
        nameEn !== undefined ||
        email !== undefined ||
        phone !== undefined ||
        addressEn !== undefined ||
        website !== undefined ||
        invoiceFooter !== undefined;

      if (hasCompanyPayload) {
        if (profile) {
          profile = await tx.companyProfile.update({
            where: { id: profile.id },
            data: {
              nameEn: nameEn?.trim() || profile.nameEn,
              nameAr: nameAr !== undefined ? nameAr?.trim() || null : profile.nameAr,
              email: email !== undefined ? email?.trim() || null : profile.email,
              phone: phone !== undefined ? phone?.trim() || null : profile.phone,
              addressEn: addressEn !== undefined ? addressEn?.trim() || null : profile.addressEn,
              addressAr: addressAr !== undefined ? addressAr?.trim() || null : profile.addressAr,
              crNumber: crNumber !== undefined ? crNumber?.trim() || null : profile.crNumber,
              vatNumber: vatNumber !== undefined ? vatNumber?.trim() || null : profile.vatNumber,
              currency: currency || profile.currency,
              taxRate: taxRate !== undefined ? parseFloat(taxRate) || 0 : profile.taxRate,
              website: website !== undefined ? website?.trim() || 'eyenova.com.qa' : profile.website,
              invoiceFooter:
                invoiceFooter !== undefined ? invoiceFooter?.trim() || null : profile.invoiceFooter,
            },
          });
        } else {
          profile = await tx.companyProfile.create({
            data: {
              nameEn: nameEn?.trim() || 'EyeNova Optical - 02 Mall, Al Kheesa',
              nameAr: nameAr?.trim() || 'آي نوفا للتجارة البصرية',
              email: email?.trim() || null,
              phone: phone?.trim() || null,
              addressEn: addressEn?.trim() || null,
              addressAr: addressAr?.trim() || null,
              crNumber: crNumber?.trim() || null,
              vatNumber: vatNumber?.trim() || null,
              currency: currency || 'QAR',
              taxRate: taxRate !== undefined ? parseFloat(taxRate) || 0 : 0,
              website: website?.trim() || 'eyenova.com.qa',
              invoiceFooter: invoiceFooter?.trim() || null,
            },
          });
        }
      }

      if (systemSettings && typeof systemSettings === 'object') {
        const keyMap: Record<string, string> = {
          geminiApiKey: 'GEMINI_API_KEY',
          aiModelName: 'AI_MODEL_NAME',
          enableAiInsights: 'ENABLE_AI_INSIGHTS',
          smtpHost: 'SMTP_HOST',
          smtpPort: 'SMTP_PORT',
          smtpUser: 'SMTP_USER',
          smtpPass: 'SMTP_PASS',
          smtpFrom: 'SMTP_FROM',
          smtpSsl: 'SMTP_SSL',
          reportEmailRecipients: 'REPORT_EMAIL_RECIPIENTS',
          enableDailyEmailReport: 'ENABLE_DAILY_EMAIL_REPORT',
          dailyReportTimeQatar: 'DAILY_REPORT_TIME_QATAR',
          enableWeeklyEmailReport: 'ENABLE_WEEKLY_EMAIL_REPORT',
          enableMonthlyEmailReport: 'ENABLE_MONTHLY_EMAIL_REPORT',
          autoLockMinutes: 'AUTO_LOCK_MINUTES',
          talabatCommissionPercent: 'TALABAT_COMMISSION_PERCENT',
          snoonuCommissionPercent: 'SNOONU_COMMISSION_PERCENT',
          rafeeqCommissionPercent: 'RAFEEQ_COMMISSION_PERCENT',
          defaultDeliveryFeeQar: 'DEFAULT_DELIVERY_FEE_QAR',
          shopifyLocationId: 'SHOPIFY_LOCATION_ID',
          msgProviderMode: 'MSG_PROVIDER_MODE',
          waPhoneNumberId: 'WA_PHONE_NUMBER_ID',
          waAccessToken: 'WA_ACCESS_TOKEN',
          waTemplateReceipt: 'WA_TEMPLATE_RECEIPT',
          waTemplateOrderStatus: 'WA_TEMPLATE_ORDER_STATUS',
          waTemplateReorder: 'WA_TEMPLATE_REORDER',
          waTemplateLanguage: 'WA_TEMPLATE_LANG',
          d7ApiToken: 'D7_API_TOKEN',
          smsSenderId: 'SMS_SENDER_ID',
          msgAutoSendBill: 'MSG_AUTO_SEND_BILL',
          msgAutoSendOrderStatus: 'MSG_AUTO_SEND_ORDER_STATUS',
          msgAutoSendReorderReminders: 'MSG_AUTO_SEND_REORDER_REMINDERS',
          msgReorderTimeQatar: 'MSG_REORDER_TIME_QATAR',
          msgReorderCooldownDays: 'MSG_REORDER_COOLDOWN_DAYS',
        };

        for (const [field, dbKey] of Object.entries(keyMap)) {
          if (systemSettings[field] !== undefined) {
            const val = String(systemSettings[field] ?? '').trim();
            await tx.storeSetting.upsert({
              where: { key: dbKey },
              update: { value: val, updatedAt: new Date() },
              create: { key: dbKey, value: val },
            });
          }
        }
      }

      await writeAuditLog(tx, {
        action: 'SETTINGS_UPDATED',
        userId: auth.session.userId,
        cashierName: auth.session.fullName,
        storeId: auth.session.activeStoreId,
        entityType: 'SETTINGS',
        entityId: 'SYSTEM_CONFIG',
        details: `Updated system settings & store profile (${profile?.nameEn || 'EyeNova'})`,
      });

      return profile;
    });

    return NextResponse.json({ success: true, profile: result });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save settings';
    console.error('Error saving company profile:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
