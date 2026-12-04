import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_BASE64 } from './logo-base64';

export interface PurchasePdfCompanyProfile {
  nameEn?: string | null;
  addressEn?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
}

export interface PurchasePdfLineItem {
  description: string;
  quantity: number;
  unitPriceQar: number;
  totalCostQar: number;
  remarks?: string | null;
}

export interface PurchasePdfModel {
  documentTitle: string;
  documentNo: string;
  date: string | Date;
  warehouse?: string;
  brand?: string | null;
  supplier: string;
  receiverName?: string | null;
  notes?: string | null;
  items: PurchasePdfLineItem[];
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function convertHundreds(num: number): string {
  const n = Math.floor(num);
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const o = n % 10;
    return o ? `${TENS[t]} ${ONES[o]}` : TENS[t];
  }
  const h = Math.floor(n / 100);
  const rem = n % 100;
  return rem ? `${ONES[h]} Hundred ${convertHundreds(rem)}` : `${ONES[h]} Hundred`;
}

function integerToWords(num: number): string {
  const n = Math.floor(Math.abs(num));
  if (n === 0) return 'Zero';
  const scales: [number, string][] = [
    [1_000_000_000, 'Billion'],
    [1_000_000, 'Million'],
    [1_000, 'Thousand'],
  ];
  let rem = n;
  const parts: string[] = [];
  for (const [val, label] of scales) {
    if (rem >= val) {
      const chunk = Math.floor(rem / val);
      parts.push(`${convertHundreds(chunk)} ${label}`);
      rem %= val;
    }
  }
  if (rem > 0) parts.push(convertHundreds(rem));
  return parts.join(' ').trim();
}

export function toQatariRiyalsWords(amount: number): string {
  const clean = Math.max(0, Number(amount) || 0);
  const whole = Math.floor(clean);
  const dirhams = Math.round((clean - whole) * 100);
  const finalWhole = dirhams >= 100 ? whole + 1 : whole;
  const finalDirhams = dirhams >= 100 ? 0 : dirhams;
  const riyalText = `Qatari Riyal ${integerToWords(finalWhole)}`;
  if (finalDirhams > 0) {
    return `${riyalText} and ${integerToWords(finalDirhams)} Dirhams Only`;
  }
  return `${riyalText} Only`;
}

function formatDdMmYyyy(input: string | Date | null | undefined): string {
  if (!input) return '—';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function sanitizeFilenameSegment(val: string): string {
  return (val || 'DOC')
    .trim()
    .replace(/[/\\:*?"<>|#]+/g, '-')
    .replace(/-+/g, '-');
}

export function downloadPurchasePdf(
  model: PurchasePdfModel,
  company?: PurchasePdfCompanyProfile | null,
  customFilename?: string
) {
  const compName = company?.nameEn?.trim() || 'Golden Eyes Boutique For Glasses W.L.L';
  const addr = company?.addressEn?.trim() || 'Doha, Qatar.';
  const phone = company?.phone?.trim() || '+974 50313127';
  const email = company?.email?.trim() || 'customerservice@goldeyes.com';
  const web = company?.website?.trim() || 'www.goldeyes.com';

  const cleanTitle = (model.documentTitle || 'PURCHASE ORDER').split('/')[0].trim().toUpperCase();
  const isPoDoc = cleanTitle.includes('PURCHASE');
  const docLabel = isPoDoc ? 'PO No.' : 'Doc No.';
  const dateFormatted = formatDdMmYyyy(model.date);

  const totalAmount = model.items.reduce(
    (s, it) => s + (Number.isFinite(it.totalCostQar) ? it.totalCostQar : it.quantity * it.unitPriceQar),
    0
  );
  const totalQty = model.items.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
  const hasLens = model.items.some((i) => /lens|box/i.test(i.description));
  const primaryUnit = hasLens ? 'Box' : 'Pcs';

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 28;
  const contentWidth = pageWidth - marginX * 2;
  let y = 26;

  // Top Header Left (Doc No, Ref No, Logo)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(17, 24, 39);
  doc.text(docLabel, marginX, y);
  doc.text(model.documentNo || '—', marginX + 48, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(75, 85, 99);
  doc.text('Ref. No.', marginX, y + 12);
  doc.setTextColor(17, 24, 39);
  doc.text(model.brand?.trim() || '—', marginX + 48, y + 12);

  try {
    doc.addImage(LOGO_BASE64, 'PNG', marginX, y + 18, 38, 38);
  } catch {
    // Ignore image errors cleanly if logo cannot be embedded
  }

  // Top Header Center (Company Details)
  const centerX = pageWidth / 2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(75, 85, 99);
  doc.text('(Original)', centerX, y, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(17, 24, 39);
  doc.text(compName, centerX, y + 14, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(55, 65, 81);
  let cy = y + 25;
  if (addr) {
    doc.text(addr, centerX, cy, { align: 'center' });
    cy += 10;
  }
  if (phone) {
    doc.text(`Contact : ${phone}`, centerX, cy, { align: 'center' });
    cy += 10;
  }
  if (email) {
    doc.text(`E-Mail : ${email}`, centerX, cy, { align: 'center' });
    cy += 10;
  }
  if (web) {
    doc.text(web, centerX, cy, { align: 'center' });
    cy += 10;
  }

  // Top Header Right (Dated)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(17, 24, 39);
  doc.text(`Dated   ${dateFormatted}`, pageWidth - marginX, y, { align: 'right' });

  y = Math.max(y + 66, cy + 12);

  // Centered Document Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(17, 24, 39);
  doc.text(cleanTitle, centerX, y, { align: 'center' });
  y += 12;

  // Supplier & Delivery Info Box
  const leftW = contentWidth * 0.58;
  const rightW = contentWidth - leftW;
  const boxHeight = 46;
  doc.setDrawColor(156, 163, 175);
  doc.setLineWidth(0.75);
  doc.rect(marginX, y, contentWidth, boxHeight);
  doc.line(marginX + leftW, y, marginX + leftW, y + boxHeight);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Supplier : ', marginX + 6, y + 13);
  doc.text(model.supplier || 'VENDOR', marginX + 56, y + 13, { maxWidth: leftW - 62 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Warehouse: ${model.warehouse || 'Main Store'}`, marginX + 56, y + 25);
  if (model.receiverName) {
    doc.text(`Attn / Receiver: ${model.receiverName}`, marginX + 56, y + 36, { maxWidth: leftW - 62 });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Delivery / Notes', marginX + leftW + 8, y + 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(55, 65, 81);
  const noteStr = model.notes?.trim() ? `* ${model.notes.trim()}` : '* Main Store Receiving';
  doc.text(noteStr, marginX + leftW + 8, y + 25, { maxWidth: rightW - 14 });

  y += boxHeight + 8;

  // Itemized Table
  const rows = model.items.map((it, idx) => {
    const unit = /lens|box/i.test(it.description) ? 'Box' : 'Pcs';
    const desc = it.remarks?.trim() ? `${it.description}\n${it.remarks.trim()}` : it.description;
    const rate = Number(it.unitPriceQar || 0).toFixed(2);
    const total = Number(it.totalCostQar || 0).toFixed(2);
    return [
      String(idx + 1),
      desc,
      `${Number(it.quantity || 0).toFixed(2)} ${unit}`,
      rate,
      unit,
      '',
      total,
    ];
  });

  rows.push([
    '',
    'Total',
    `${totalQty.toFixed(2)} ${primaryUnit}`,
    '',
    '',
    '',
    `QAR ${totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Sl No.', 'Description of Goods', 'Quantity', 'Rate', 'per', 'Disc. %', 'Amount']],
    body: rows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      textColor: [17, 24, 39],
      lineColor: [156, 163, 175],
      lineWidth: 0.75,
      cellPadding: 4,
    },
    headStyles: {
      fillColor: [249, 250, 251],
      textColor: [17, 24, 39],
      fontStyle: 'bold',
      fontSize: 8,
    },
    columnStyles: {
      0: { cellWidth: 32, halign: 'center' },
      1: { cellWidth: 'auto', fontStyle: 'bold' },
      2: { cellWidth: 64, halign: 'right' },
      3: { cellWidth: 54, halign: 'right' },
      4: { cellWidth: 32, halign: 'center' },
      5: { cellWidth: 42, halign: 'right' },
      6: { cellWidth: 72, halign: 'right' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === rows.length - 1) {
        data.cell.styles.fillColor = [249, 250, 251];
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = 8.5;
        if (data.column.index === 1) {
          data.cell.styles.halign = 'right';
        }
      }
    },
  });

  const tableEndY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 120;
  let fy = tableEndY + 10;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(107, 114, 128);
  doc.text('E. & O.E.', pageWidth - marginX - 4, fy, { align: 'right' });

  fy += 12;
  doc.setFontSize(7.5);
  doc.setTextColor(75, 85, 99);
  doc.text('Amount Chargeable (in words)', marginX, fy);
  fy += 11;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(17, 24, 39);
  doc.text(toQatariRiyalsWords(totalAmount), marginX, fy, { maxWidth: contentWidth });

  fy += 20;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Declaration', marginX, fy);
  fy += 11;
  doc.setFont('helvetica', 'normal');
  doc.text('Received Items In Good Condition.', marginX, fy);

  fy += 14;
  doc.setFont('helvetica', 'bold');
  doc.text('Terms & Conditions;', marginX, fy);
  fy += 10;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`${compName} standard goods receipt and purchasing inspection guidelines apply.`, marginX, fy);

  fy += 42;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text("Supplier / Receiver's Seal and Signature", marginX, fy);
  doc.text(`for ${compName}`, pageWidth - marginX, fy - 24, { align: 'right' });
  doc.text('Authorised Signatory', pageWidth - marginX, fy, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(107, 114, 128);
  doc.text('This is a Computer Generated Document', centerX, doc.internal.pageSize.getHeight() - 20, {
    align: 'center',
  });

  const safeDoc = sanitizeFilenameSegment(model.documentNo);
  const fileName = customFilename || `${isPoDoc ? 'PurchaseOrder' : 'ReceiveNote'}-${safeDoc}.pdf`;
  doc.save(fileName);
}

export function buildPdfModelFromShipment(shipment: {
  id: string;
  invoiceNumber?: string | null;
  receivedAt: string;
  supplierName: string;
  operatorName?: string | null;
  deliveredByName?: string | null;
  supplierRepContact?: string | null;
  notes?: string | null;
  items: {
    productTitle: string;
    quantity: number;
    unitCostQar: number;
    isFoc?: boolean;
    power?: string | null;
    cylinder?: string | null;
    axis?: number | null;
    batchNumber?: string | null;
    expiryDate?: string | null;
  }[];
}): PurchasePdfModel {
  let notes = shipment.notes?.trim() || '';
  if (shipment.deliveredByName?.trim()) {
    const rep = `Delivered by: ${shipment.deliveredByName.trim()}${
      shipment.supplierRepContact?.trim() ? ` (${shipment.supplierRepContact.trim()})` : ''
    }`;
    notes = notes ? `${notes} | ${rep}` : rep;
  }

  return {
    documentTitle: 'GOODS RECEIVE NOTE',
    documentNo:
      shipment.invoiceNumber?.trim() || `REC-${shipment.id.slice(0, 8).toUpperCase()}`,
    date: shipment.receivedAt,
    warehouse: 'Main Store',
    brand: shipment.supplierName,
    supplier: shipment.supplierName,
    receiverName: shipment.operatorName || 'System Administrator',
    notes,
    items: shipment.items.map((it) => {
      const specs: string[] = [];
      if (it.power) specs.push(`PWR ${it.power}`);
      if (it.cylinder) specs.push(`CYL ${it.cylinder}`);
      if (it.axis != null) specs.push(`AX ${it.axis}°`);
      let desc = it.productTitle;
      if (specs.length > 0) desc += ` (${specs.join(' | ')})`;
      if (it.isFoc || Number(it.unitCostQar) === 0) desc += ' (FOC)';

      const remParts: string[] = [];
      if (it.batchNumber) remParts.push(`LOT: ${it.batchNumber}`);
      if (it.expiryDate) remParts.push(`EXP: ${formatDdMmYyyy(it.expiryDate)}`);

      const cost = it.isFoc ? 0 : Number(it.unitCostQar || 0);
      return {
        description: desc,
        quantity: Number(it.quantity || 0),
        unitPriceQar: cost,
        totalCostQar: Number(it.quantity || 0) * cost,
        remarks: remParts.join(' '),
      };
    }),
  };
}

export function buildPdfModelFromPo(po: {
  poNumber: string;
  supplierInvoiceNumber?: string | null;
  orderDate: string;
  supplierName: string;
  createdByName?: string | null;
  deliveredByName?: string | null;
  supplierRepContact?: string | null;
  notes?: string | null;
  items: {
    productTitle?: string;
    product?: { titleEn?: string };
    orderedQuantity: number;
    receivedQuantity?: number;
    unitCostQar: number;
    isFoc?: boolean;
    power?: string | null;
    cylinder?: string | null;
    axis?: number | null;
    batchNumber?: string | null;
    expiryDate?: string | null;
  }[];
}): PurchasePdfModel {
  let notes = po.notes?.trim() || '';
  if (po.deliveredByName?.trim()) {
    const rep = `Delivered by: ${po.deliveredByName.trim()}${
      po.supplierRepContact?.trim() ? ` (${po.supplierRepContact.trim()})` : ''
    }`;
    notes = notes ? `${notes} | ${rep}` : rep;
  }

  return {
    documentTitle: 'OFFICIAL PURCHASE ORDER',
    documentNo: po.supplierInvoiceNumber?.trim() || po.poNumber,
    date: po.orderDate,
    warehouse: 'Main Store',
    brand: po.supplierName,
    supplier: po.supplierName,
    receiverName: po.createdByName || 'System Administrator',
    notes,
    items: po.items.map((it) => {
      const title = it.productTitle || it.product?.titleEn || 'Product';
      const specs: string[] = [];
      if (it.power) specs.push(`PWR ${it.power}`);
      if (it.cylinder) specs.push(`CYL ${it.cylinder}`);
      if (it.axis != null) specs.push(`AX ${it.axis}°`);
      let desc = title;
      if (specs.length > 0) desc += ` (${specs.join(' | ')})`;
      if (it.isFoc) desc += ' (FOC)';

      const qty = (it.receivedQuantity ?? 0) > 0 ? Number(it.receivedQuantity) : Number(it.orderedQuantity || 0);
      const cost = it.isFoc ? 0 : Number(it.unitCostQar || 0);
      const remParts: string[] = [];
      if (it.batchNumber) remParts.push(`LOT: ${it.batchNumber}`);
      if (it.expiryDate) remParts.push(`EXP: ${formatDdMmYyyy(it.expiryDate)}`);

      return {
        description: desc,
        quantity: qty,
        unitPriceQar: cost,
        totalCostQar: qty * cost,
        remarks: remParts.join(' '),
      };
    }),
  };
}

export interface RtvPdfModel {
  returnNumber: string;
  returnDate: string | Date;
  supplierName: string;
  poNumber?: string | null;
  reason: string;
  refundDestination: string;
  operatorName: string;
  notes?: string | null;
  totalAmountQar: number;
  items: {
    productTitle: string;
    sku?: string | null;
    quantity: number;
    unitCostQar: number;
    reason?: string | null;
  }[];
}

/**
 * Downloads an Official Return-to-Vendor (RTV) / Debit Note PDF (A4).
 */
export function downloadRtvPdf(
  rtv: RtvPdfModel,
  companyProfile?: PurchasePdfCompanyProfile | null
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 12;
  const rightX = 210 - margin;

  try {
    doc.addImage(LOGO_BASE64, 'PNG', margin, 8, 22, 10);
  } catch {}

  const compName = companyProfile?.nameEn || 'EyeNova Optical Trading';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 76, 129);
  doc.text(compName, margin + 25, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(95);
  const subParts = [companyProfile?.addressEn, companyProfile?.phone, companyProfile?.email]
    .filter(Boolean)
    .join(' · ');
  doc.text(subParts || 'Doha, Qatar', margin + 25, 18);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(185, 28, 28);
  doc.text('RETURN TO VENDOR (RTV) / DEBIT NOTE', rightX, 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(50);
  doc.text(`Debit Note #: ${rtv.returnNumber}`, rightX, 18, { align: 'right' });

  doc.setDrawColor(210);
  doc.line(margin, 23, rightX, 23);

  doc.setFontSize(8.5);
  doc.setTextColor(35);
  doc.text(`Supplier: ${rtv.supplierName}`, margin, 29);
  doc.text(`Return Date: ${formatDdMmYyyy(rtv.returnDate)}`, margin, 34);
  doc.text(`PO Reference: ${rtv.poNumber || 'General Stock Return'}`, margin, 39);

  doc.text(`Reason: ${rtv.reason.replace(/_/g, ' ')}`, rightX, 29, { align: 'right' });
  const destLabel =
    rtv.refundDestination === 'SUPPLIER_CREDIT'
      ? 'Vendor Advance Credit'
      : rtv.refundDestination === 'AP_REDUCTION'
      ? 'AP Reduction (Unpaid PO Deduction)'
      : rtv.refundDestination === 'CASH_SAFE'
      ? 'Cash Refund to Company Safe'
      : rtv.refundDestination === 'NO_REFUND'
      ? 'Without Refund (No Credit / Full Loss)'
      : 'Bank Transfer Refund';
  doc.text(`Settlement: ${destLabel}`, rightX, 34, { align: 'right' });
  doc.text(`Prepared By: ${rtv.operatorName}`, rightX, 39, { align: 'right' });

  if (rtv.notes) {
    doc.setFontSize(8);
    doc.setTextColor(90);
    doc.text(`Notes: ${rtv.notes}`, margin, 45);
  }

  autoTable(doc, {
    startY: rtv.notes ? 49 : 44,
    margin: { left: margin, right: margin },
    head: [['#', 'SKU', 'Product Description', 'Item Note', 'Qty', 'Unit Cost', 'Debit Total (QAR)']],
    body: rtv.items.map((it, idx) => {
      const qty = Number(it.quantity || 0);
      const cost = Number(it.unitCostQar || 0);
      return [
        String(idx + 1),
        it.sku || '—',
        it.productTitle,
        it.reason || '—',
        String(qty),
        cost.toFixed(2),
        (qty * cost).toFixed(2),
      ];
    }),
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [185, 28, 28], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { cellWidth: 26 },
      4: { halign: 'center', cellWidth: 14 },
      5: { halign: 'right', cellWidth: 24 },
      6: { halign: 'right', cellWidth: 28 },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const finalY = ((doc as any).lastAutoTable?.finalY || 90) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(`Total Debit / Return Value: ${Number(rtv.totalAmountQar || 0).toFixed(2)} QAR`, rightX, finalY, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(75);
  doc.text(`In Words: ${toQatariRiyalsWords(rtv.totalAmountQar)}`, margin, finalY + 6);

  const sigY = Math.min(272, finalY + 24);
  doc.setDrawColor(160);
  doc.line(margin, sigY, margin + 62, sigY);
  doc.line(rightX - 62, sigY, rightX, sigY);
  doc.setFontSize(7.5);
  doc.text('Authorized Store Signatory', margin, sigY + 4);
  doc.text('Supplier Representative Acknowledgment', rightX, sigY + 4, { align: 'right' });

  doc.save(`RTV_${rtv.returnNumber}.pdf`);
}
