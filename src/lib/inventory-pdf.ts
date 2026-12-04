'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_BASE64 } from './logo-base64';

function fmt(n: number): string {
  return Number(n || 0).toFixed(2);
}

/**
 * Generates an A4 Landscape Product Catalog & Valuation Report PDF matching POS ProductsPdf.
 */
export function downloadProductsPdf(
  products: {
    sku: string;
    titleEn: string;
    brandName?: string | null;
    productType: string;
    stockQuantity: number;
    costPriceQar: number;
    salePriceQar?: number | null;
    basePriceQar: number;
  }[],
  opts?: { filterLabel?: string; companyName?: string }
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 12;

  try {
    doc.addImage(LOGO_BASE64, 'PNG', margin, 8, 22, 10);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 76, 129);
  doc.text(opts?.companyName || 'EyeNova Optical Trading', margin + 25, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(95);
  doc.text(
    `Master Product Catalog & Inventory Valuation · ${opts?.filterLabel || 'All Products'} · ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })}`,
    margin + 25,
    18
  );

  const totalUnits = products.reduce((s, p) => s + Number(p.stockQuantity || 0), 0);
  const totalCostVal = products.reduce(
    (s, p) => s + Number(p.stockQuantity || 0) * Number(p.costPriceQar || 0),
    0
  );
  const totalRetailVal = products.reduce(
    (s, p) => s + Number(p.stockQuantity || 0) * Number(p.salePriceQar ?? p.basePriceQar ?? 0),
    0
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30);
  doc.text(
    `SKUs: ${products.length}   |   Total Units: ${totalUnits}   |   Wholesale Cost Value: ${fmt(totalCostVal)} QAR   |   Retail Value: ${fmt(totalRetailVal)} QAR`,
    margin,
    25
  );

  autoTable(doc, {
    startY: 28,
    margin: { left: margin, right: margin },
    head: [
      ['SKU', 'Brand', 'Product Title', 'Category', 'Stock', 'Unit Cost', 'Retail Price', 'Stock Cost Value', 'Stock Retail Value'],
    ],
    body: products.map((p) => {
      const retail = Number(p.salePriceQar ?? p.basePriceQar ?? 0);
      const cost = Number(p.costPriceQar || 0);
      const qty = Number(p.stockQuantity || 0);
      return [
        p.sku,
        p.brandName || 'EyeNova',
        p.titleEn,
        p.productType.replace(/_/g, ' '),
        String(qty),
        fmt(cost),
        fmt(retail),
        fmt(qty * cost),
        fmt(qty * retail),
      ];
    }),
    theme: 'grid',
    styles: { fontSize: 7.2, cellPadding: 1.8 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      4: { halign: 'center' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
  });

  doc.save(`EyeNova_Catalog_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * Generates an A4 Landscape FEFO Batches & Expiry Audit PDF matching POS BatchesPdf.
 */
export function downloadBatchesPdf(
  batches: {
    batchNo: string;
    brand: string;
    product: string;
    specs: string;
    mfgDate: string;
    expDate: string;
    status: string;
    stockQty: number;
    unitCostQar: number;
    retailPriceQar: number;
  }[],
  opts?: { filterLabel?: string; companyName?: string }
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 12;

  try {
    doc.addImage(LOGO_BASE64, 'PNG', margin, 8, 22, 10);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 76, 129);
  doc.text(opts?.companyName || 'EyeNova Optical Trading', margin + 25, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(95);
  doc.text(
    `FEFO Batches & Expiry Radar Audit · ${opts?.filterLabel || 'All Batches'} · ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })}`,
    margin + 25,
    18
  );

  const totalUnits = batches.reduce((s, b) => s + Number(b.stockQty || 0), 0);
  const totalCost = batches.reduce((s, b) => s + Number(b.stockQty || 0) * Number(b.unitCostQar || 0), 0);
  const totalRetail = batches.reduce((s, b) => s + Number(b.stockQty || 0) * Number(b.retailPriceQar || 0), 0);
  const totalMargin = totalRetail - totalCost;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30);
  doc.text(
    `Lots: ${batches.length}   |   Units: ${totalUnits}   |   Cost Value: ${fmt(totalCost)} QAR   |   Retail Value: ${fmt(totalRetail)} QAR   |   Potential Margin: ${fmt(totalMargin)} QAR`,
    margin,
    25
  );

  autoTable(doc, {
    startY: 28,
    margin: { left: margin, right: margin },
    head: [
      ['Batch / Lot #', 'Brand', 'Product Title', 'Specs', 'Mfg Date', 'Expiry Date', 'Status', 'Qty', 'Cost QAR', 'Retail QAR', 'Unit Margin', 'Lot Cost Val'],
    ],
    body: batches.map((b) => [
      b.batchNo,
      b.brand,
      b.product,
      b.specs || 'Plano',
      b.mfgDate || '—',
      b.expDate || '—',
      b.stockQty <= 0 ? 'DEPLETED' : b.status,
      String(b.stockQty),
      fmt(b.unitCostQar),
      fmt(b.retailPriceQar),
      fmt(Number(b.retailPriceQar || 0) - Number(b.unitCostQar || 0)),
      fmt(b.stockQty * b.unitCostQar),
    ]),
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 1.6 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      7: { halign: 'center' },
      8: { halign: 'right' },
      9: { halign: 'right' },
      10: { halign: 'right' },
      11: { halign: 'right' },
    },
  });

  doc.save(`EyeNova_FEFO_Batches_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * Generates an A4 Portrait Physical Stock Audit & Variance Sheet PDF matching POS StockAuditPdf.
 */
export function downloadStockAuditPdf(
  lines: {
    sku: string;
    name: string;
    systemQty: number;
    countedQty: number;
    delta: number;
    reason?: string;
    note?: string;
  }[],
  opts?: { operatorName?: string; companyName?: string }
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 12;

  try {
    doc.addImage(LOGO_BASE64, 'PNG', margin, 8, 22, 10);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 76, 129);
  doc.text(opts?.companyName || 'EyeNova Optical Trading', margin + 25, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(95);
  doc.text(
    `Physical Stock Count & Variance Sheet · Auditor: ${opts?.operatorName || 'Staff'} · ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })}`,
    margin + 25,
    18
  );

  const mismatches = lines.filter((l) => l.delta !== 0).length;
  const netDelta = lines.reduce((s, l) => s + Number(l.delta || 0), 0);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30);
  doc.text(
    `Lines Counted: ${lines.length}   |   Variances: ${mismatches}   |   Net Delta: ${netDelta >= 0 ? `+${netDelta}` : netDelta} units`,
    margin,
    25
  );

  autoTable(doc, {
    startY: 28,
    margin: { left: margin, right: margin },
    head: [['SKU', 'Product Title', 'System', 'Counted', 'Delta', 'Reason', 'Notes']],
    body: lines.map((l) => [
      l.sku,
      l.name,
      String(l.systemQty),
      String(l.countedQty),
      l.delta === 0 ? '0' : l.delta > 0 ? `+${l.delta}` : String(l.delta),
      (l.reason || 'STOCK_COUNT').replace(/_/g, ' '),
      l.note || '—',
    ]),
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      2: { halign: 'center' },
      3: { halign: 'center' },
      4: { halign: 'center' },
    },
  });

  doc.save(`EyeNova_Stock_Audit_${new Date().toISOString().slice(0, 10)}.pdf`);
}
