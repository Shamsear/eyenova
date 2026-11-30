import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/server-auth';
import { callGeminiGenerateContent, type GeminiPart } from '@/lib/gemini-service';
import { formatPowerValue } from '@/lib/pos-helpers';

export const dynamic = 'force-dynamic';

const INVOICE_OCR_PROMPT = `You are the Optical Procurement & Inventory OCR Specialist for EyeNova Optical in Qatar.
Analyze the attached supplier invoice image(s) or PDF document.

TASK:
1. Extract header details:
   - supplierName
   - invoiceNumber
   - invoiceDate (YYYY-MM-DD)
   - currency (default QAR)
   - totalAmountQar (numeric grand total)
   - totalUnits (numeric total boxes/units)
2. Extract EVERY line item across all pages in sequential order:
   - rawDescription
   - brand (e.g. Lensme, Bella, Acuvue, Freshlook, Solotica, Biotrue, Alcon)
   - variantOrColor (shade or model)
   - power (optical power e.g. Plano (0.00), -1.50, +2.00)
   - cylinder (toric cylinder or null)
   - axis (toric integer axis or null)
   - quantity (number)
   - unitCost (unit cost in QAR)
   - totalCost (line total in QAR)

Cross-check each row so quantity * unitCost == totalCost and sum(totalCost) matches totalAmountQar.
Output ONLY valid JSON matching:
{"supplierName":"","invoiceNumber":"","invoiceDate":"YYYY-MM-DD","currency":"QAR","totalAmountQar":0,"totalUnits":0,"items":[{"rawDescription":"","brand":"","variantOrColor":"","power":"","cylinder":null,"axis":null,"quantity":1,"unitCost":0,"totalCost":0}]}`;

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const body = await req.json();
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) {
      return NextResponse.json(
        { error: 'Please upload at least one supplier invoice photo or PDF.' },
        { status: 400 }
      );
    }

    const parts: GeminiPart[] = [];
    for (const f of files.slice(0, 6)) {
      const mimeType = String(f.mimeType || 'image/jpeg');
      const rawB64 = String(f.base64Data || '').replace(/^data:[^;]+;base64,/, '');
      if (rawB64) {
        parts.push({ inlineData: { mimeType, data: rawB64 } });
      }
    }
    if (parts.length === 0) {
      return NextResponse.json({ error: 'Invalid base64 file payload' }, { status: 400 });
    }
    parts.push({ text: INVOICE_OCR_PROMPT });

    const { text, modelUsed } = await callGeminiGenerateContent({
      parts,
      temperature: 0.1,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      timeoutMs: 60000,
    });

    const cleaned = text
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    const parsedJson = JSON.parse(cleaned);
    const catalog = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        id: true,
        sku: true,
        titleEn: true,
        brandName: true,
        colorNameEn: true,
        costPriceQar: true,
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawItems: any[] = Array.isArray(parsedJson.items) ? parsedJson.items : [];
    const matchedItems = rawItems.map((it) => {
      const brand = String(it.brand || '').trim();
      const variant = String(it.variantOrColor || '').trim();
      const desc = String(it.rawDescription || '').trim();
      const fullText = `${brand} ${variant} ${desc}`.toLowerCase();

      let match =
        brand && variant
          ? catalog.find(
              (p) =>
                p.brandName?.toLowerCase().includes(brand.toLowerCase()) &&
                (p.titleEn.toLowerCase().includes(variant.toLowerCase()) ||
                  p.colorNameEn?.toLowerCase().includes(variant.toLowerCase()))
            )
          : undefined;

      if (!match && variant) {
        match = catalog.find(
          (p) =>
            p.titleEn.toLowerCase().includes(variant.toLowerCase()) ||
            p.colorNameEn?.toLowerCase().includes(variant.toLowerCase())
        );
      }

      if (!match && desc) {
        match = catalog.find(
          (p) =>
            fullText.includes(p.titleEn.toLowerCase()) ||
            (p.sku && fullText.includes(p.sku.toLowerCase()))
        );
      }

      const qty = Math.max(1, Number(it.quantity || 1));
      const unitCost = Math.max(0, Number(it.unitCost || 0));
      const totalCost = Number(it.totalCost || 0) > 0 ? Number(it.totalCost) : qty * unitCost;
      const normalizedPower =
        formatPowerValue(it.power ? String(it.power) : null, !it.power || /plano/i.test(String(it.power))) ||
        'Plano (0.00)';

      return {
        rawDescription: desc,
        brand,
        variantOrColor: variant,
        power: normalizedPower,
        cylinder: it.cylinder ? String(it.cylinder).trim() : null,
        axis: it.axis ? Number(it.axis) : null,
        quantity: qty,
        unitCostQar: unitCost,
        totalCostQar: Math.round(totalCost * 100) / 100,
        matchedProductId: match?.id || null,
        matchedProductTitle: match?.titleEn || null,
        matchedSku: match?.sku || null,
        isCatalogMatched: Boolean(match),
      };
    });

    const extractedTotal = Number(parsedJson.totalAmountQar || 0);
    const calculatedTotal = matchedItems.reduce((s, x) => s + x.totalCostQar, 0);

    return NextResponse.json({
      success: true,
      modelUsed,
      parsed: {
        supplierName: String(parsedJson.supplierName || ''),
        invoiceNumber: String(parsedJson.invoiceNumber || ''),
        invoiceDate: parsedJson.invoiceDate ? String(parsedJson.invoiceDate) : null,
        currency: String(parsedJson.currency || 'QAR'),
        extractedTotalAmountQar: extractedTotal,
        calculatedItemsTotalQar: Math.round(calculatedTotal * 100) / 100,
        isMathVerified: Math.abs(extractedTotal - calculatedTotal) < 0.05,
        items: matchedItems,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Invoice OCR parsing failed';
    console.error('OCR Error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
