'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_BASE64 } from './logo-base64';
import { CustomerRxItem } from './types';

function qar(n: number): string {
  return `${Number(n || 0).toFixed(2)} QAR`;
}

function formatPdfPaymentMethod(method?: string | null): string {
  const up = (method || 'CASH').trim().toUpperCase();
  if (up === 'FAWRAN') return 'Fawran (Bank)';
  if (up === 'CREDIT_CARD' || up === 'CARD' || up === 'DEBIT_CARD') return 'Card (POS)';
  if (up === 'DEBIT_CARD_QPAY') return 'QPay Debit Card';
  if (up === 'IN_STORE_PAYMENT' || up === 'CASH') return 'Cash';
  if (up === 'CASH_ON_DELIVERY' || up === 'COD') return 'Cash on Delivery';
  return method || 'Cash';
}

/**
 * Generates an A4 Portrait Filtered Invoices Summary PDF (matching POS InvoicesListPdf).
 */
export function downloadInvoicesListPdf(
  invoices: {
    invoiceNumber: string;
    createdAt: string;
    issuedAt?: string | null;
    customerName: string;
    customerPhone: string;
    channel?: string;
    paymentMethod: string;
    status: string;
    totalQar: number;
    refundedAmountQar?: number;
  }[],
  opts?: { filterLabel?: string; companyName?: string }
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  try {
    doc.addImage(LOGO_BASE64, 'PNG', 12, 8, 22, 10);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(opts?.companyName || 'EyeNova Optical Trading', 38, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(
    `Invoices Registry Report · ${opts?.filterLabel || 'All Invoices'} · Generated ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })}`,
    38,
    18
  );

  const paidSum = invoices
    .filter((i) => i.status === 'PAID' || i.status === 'PARTIALLY_REFUNDED')
    .reduce((s, i) => s + Number(i.totalQar || 0), 0);
  const pendingSum = invoices
    .filter((i) => i.status === 'PENDING_SETTLEMENT' || i.status === 'ISSUED')
    .reduce((s, i) => s + Number(i.totalQar || 0), 0);
  const refundedSum = invoices.reduce((s, i) => s + Number(i.refundedAmountQar || 0), 0);

  doc.setTextColor(30);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    `Count: ${invoices.length}   |   Collected/Paid: ${qar(paidSum)}   |   Pending: ${qar(pendingSum)}   |   Refunded: ${qar(refundedSum)}`,
    12,
    26
  );

  autoTable(doc, {
    startY: 30,
    head: [['Invoice #', 'Date', 'Customer', 'Phone', 'Channel', 'Payment', 'Status', 'Total (QAR)']],
    body: invoices.map((i) => [
      i.invoiceNumber,
      new Date(i.issuedAt || i.createdAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Qatar' }),
      i.customerName || 'Walk-in',
      i.customerPhone || '—',
      i.channel || 'IN_STORE_POS',
      formatPdfPaymentMethod(i.paymentMethod),
      i.status,
      Number(i.totalQar || 0).toFixed(2),
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
    columnStyles: { 7: { halign: 'right', fontStyle: 'bold' } },
  });

  doc.save(`Invoices_Summary_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * Generates an A4 Optical Delivery Note PDF (matching POS InvoicePdf Delivery Note).
 */
export function downloadDeliveryNotePdf(order: {
  orderNumber: string;
  invoiceNumber?: string | null;
  orderSource: string;
  customerName: string;
  customerPhone: string;
  deliveryZone?: string | null;
  trackingNumber?: string | null;
  paymentMethod: string;
  paymentStatus: string;
  totalQar: number;
  notes?: string | null;
  createdAt: string;
  items: { productTitle?: string; name?: string; specs?: string; quantity: number; unitPrice: number; total: number }[];
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  try {
    doc.addImage(LOGO_BASE64, 'PNG', 14, 12, 28, 13);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('DELIVERY NOTE / إشعار تسليم', 196, 18, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(90);
  doc.text('EyeNova Optical Trading · Doha, Qatar', 196, 24, { align: 'right' });

  doc.setDrawColor(210);
  doc.line(14, 30, 196, 30);

  doc.setTextColor(25);
  doc.setFontSize(10);
  const leftMeta = [
    `Order #: ${order.orderNumber}`,
    `Invoice #: ${order.invoiceNumber || order.orderNumber}`,
    `Platform / Source: ${order.orderSource}`,
    `Date: ${new Date(order.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })}`,
  ];
  const rightMeta = [
    `Recipient: ${order.customerName}`,
    `Phone: ${order.customerPhone || '—'}`,
    `Tracking / Rider: ${order.trackingNumber || 'Pending Assignment'}`,
    `Payment: ${formatPdfPaymentMethod(order.paymentMethod)} (${order.paymentStatus})`,
  ];

  leftMeta.forEach((line, idx) => doc.text(line, 14, 38 + idx * 5.5));
  rightMeta.forEach((line, idx) => doc.text(line, 110, 38 + idx * 5.5));

  autoTable(doc, {
    startY: 66,
    head: [['#', 'Optical Item & Prescription Specs', 'Qty', 'Unit Price', 'Line Total']],
    body: order.items.map((it, idx) => [
      String(idx + 1),
      `${it.productTitle || it.name || 'Item'}${it.specs ? `\n${it.specs}` : ''}`,
      String(it.quantity),
      `${Number(it.unitPrice || 0).toFixed(2)} QAR`,
      `${Number(it.total || 0).toFixed(2)} QAR`,
    ]),
    styles: { fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [28, 25, 23], textColor: 255 },
    columnStyles: {
      0: { cellWidth: 10 },
      2: { halign: 'center', cellWidth: 16 },
      3: { halign: 'right', cellWidth: 28 },
      4: { halign: 'right', cellWidth: 30, fontStyle: 'bold' },
    },
  });

  const endY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 120) + 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`Amount Payable / Total: ${qar(order.totalQar)}`, 196, endY, { align: 'right' });

  if (order.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Notes: ${order.notes}`, 14, endY + 10, { maxWidth: 180 });
  }

  doc.setDrawColor(180);
  doc.line(14, 260, 85, 260);
  doc.line(125, 260, 196, 260);
  doc.setFontSize(8.5);
  doc.setTextColor(110);
  doc.text('Dispatched By (Store Staff Signature)', 14, 265);
  doc.text('Received By (Customer Signature)', 125, 265);

  doc.save(`DeliveryNote_${order.orderNumber}.pdf`);
}

/**
 * Generates an Optical Prescription Card PDF (matching POS RxCardPdf).
 */
export function downloadRxCardPdf(
  customer: { fullName?: string | null; phone: string; email?: string | null },
  rx: CustomerRxItem,
  companyName?: string
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [148, 105] }); // A6 Prescription Card
  try {
    doc.addImage(LOGO_BASE64, 'PNG', 8, 7, 22, 10);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 118, 110);
  doc.text(companyName || 'EyeNova Optical Trading', 140, 12, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90);
  doc.text('OPTICAL PRESCRIPTION CARD (RX)', 140, 17, { align: 'right' });

  doc.setDrawColor(210);
  doc.line(8, 21, 140, 21);

  doc.setTextColor(30);
  doc.setFontSize(9);
  doc.text(`Patient: ${customer.fullName || 'Valued Client'}`, 8, 28);
  doc.text(`Phone: ${customer.phone}`, 8, 33);
  doc.text(
    `Rx Date: ${new Date(rx.createdAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Qatar' })}`,
    140,
    28,
    { align: 'right' }
  );
  if (rx.pd !== null && rx.pd !== undefined) {
    doc.text(`PD: ${Number(rx.pd).toFixed(1)} mm`, 140, 33, { align: 'right' });
  }

  autoTable(doc, {
    startY: 39,
    margin: { left: 8, right: 8 },
    head: [['Eye', 'SPH (Sphere)', 'CYL (Cylinder)', 'AXIS (°)', 'ADD']],
    body: [
      [
        'OD (Right)',
        rx.odSphere !== null ? (Number(rx.odSphere) > 0 ? `+${Number(rx.odSphere).toFixed(2)}` : Number(rx.odSphere).toFixed(2)) : '0.00',
        rx.odCyl !== null ? (Number(rx.odCyl) > 0 ? `+${Number(rx.odCyl).toFixed(2)}` : Number(rx.odCyl).toFixed(2)) : '—',
        rx.odAxis !== null ? `${rx.odAxis}°` : '—',
        rx.odAdd !== null ? `+${Number(rx.odAdd).toFixed(2)}` : '—',
      ],
      [
        'OS (Left)',
        rx.osSphere !== null ? (Number(rx.osSphere) > 0 ? `+${Number(rx.osSphere).toFixed(2)}` : Number(rx.osSphere).toFixed(2)) : '0.00',
        rx.osCyl !== null ? (Number(rx.osCyl) > 0 ? `+${Number(rx.osCyl).toFixed(2)}` : Number(rx.osCyl).toFixed(2)) : '—',
        rx.osAxis !== null ? `${rx.osAxis}°` : '—',
        rx.osAdd !== null ? `+${Number(rx.osAdd).toFixed(2)}` : '—',
      ],
    ],
    styles: { fontSize: 9, cellPadding: 3, halign: 'center' },
    headStyles: { fillColor: [15, 118, 110], textColor: 255 },
  });

  if (rx.notes) {
    doc.setFontSize(8.5);
    doc.setTextColor(70);
    doc.text(`Optometrist Notes: ${rx.notes}`, 8, 76, { maxWidth: 132 });
  }

  doc.setFontSize(7.5);
  doc.setTextColor(130);
  doc.text('EyeNova Optical · Doha, Qatar · Valid Prescription Record', 74, 98, { align: 'center' });

  doc.save(`RxCard_${customer.phone.replace(/\W/g, '')}.pdf`);
}

/**
 * Generates an official A4 Return Credit Note PDF (`CN-YYYY-XXXXX`).
 */
export function downloadCreditNotePdf(data: {
  creditNoteNo: string;
  returnNum: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string | null;
  channel: string;
  refundDestination: string;
  reason: string;
  customReason?: string | null;
  refundAmount: number;
  commissionReversedQar?: number;
  netClawbackQar?: number;
  processedBy?: string | null;
  createdAt: string;
  companyName?: string;
  items: {
    title: string;
    sku?: string;
    specs?: string;
    quantity: number;
    refundPrice: number;
    restocked: boolean;
    condition: string;
  }[];
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  try {
    doc.addImage(LOGO_BASE64, 'PNG', 14, 12, 26, 12);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(185, 28, 28);
  doc.text('CREDIT NOTE / إشعار دائن', 196, 17, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90);
  doc.text(`${data.companyName || 'EyeNova Optical Trading'} · Doha, Qatar`, 196, 23, { align: 'right' });

  doc.setDrawColor(210);
  doc.line(14, 29, 196, 29);

  doc.setTextColor(20);
  doc.setFontSize(9.5);
  const leftMeta = [
    `Credit Note #: ${data.creditNoteNo || data.returnNum}`,
    `Return Ref: ${data.returnNum}`,
    `Original Invoice #: ${data.invoiceNumber}`,
    `Channel: ${data.channel}`,
  ];
  const rightMeta = [
    `Customer: ${data.customerName || 'Walk-in Client'}`,
    `Phone: ${data.customerPhone || '—'}`,
    `Destination: ${data.refundDestination}`,
    `Date: ${new Date(data.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })}`,
  ];
  leftMeta.forEach((line, idx) => doc.text(line, 14, 36 + idx * 5.2));
  rightMeta.forEach((line, idx) => doc.text(line, 112, 36 + idx * 5.2));

  autoTable(doc, {
    startY: 62,
    head: [['#', 'Returned Item', 'Qty', 'Stock Disposition', 'Refund (QAR)']],
    body:
      data.items.length > 0
        ? data.items.map((it, idx) => [
            String(idx + 1),
            `${it.title}${it.specs ? ` (${it.specs})` : ''}${it.sku ? `\nSKU: ${it.sku}` : ''}`,
            String(it.quantity),
            it.restocked ? 'RESTOCKED TO BATCH' : `WRITTEN OFF (${it.condition})`,
            Number(it.refundPrice || 0).toFixed(2),
          ])
        : [['1', `Full / Balance Return (${data.reason})`, '1', 'See Invoice', Number(data.refundAmount).toFixed(2)]],
    styles: { fontSize: 8.8, cellPadding: 2.8 },
    headStyles: { fillColor: [185, 28, 28], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 10 },
      2: { halign: 'center', cellWidth: 16 },
      4: { halign: 'right', cellWidth: 32, fontStyle: 'bold' },
    },
  });

  const endY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 110) + 9;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(20);
  doc.text(`Total Credit / Refund Amount: ${qar(data.refundAmount)}`, 196, endY, { align: 'right' });

  let metaY = endY + 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  if ((data.commissionReversedQar || 0) > 0 || (data.netClawbackQar || 0) > 0) {
    doc.text(
      `Platform Settlement Breakdown — Commission Reversed: ${qar(data.commissionReversedQar || 0)} | Net Clawback: ${qar(data.netClawbackQar || 0)}`,
      196,
      metaY,
      { align: 'right' }
    );
    metaY += 6;
  }

  doc.setTextColor(70);
  doc.text(`Reason: ${data.reason}${data.customReason ? ` — ${data.customReason}` : ''}`, 14, metaY, {
    maxWidth: 180,
  });
  doc.text(`Processed By: ${data.processedBy || 'POS Staff'}`, 14, metaY + 6);

  doc.setDrawColor(190);
  doc.line(14, 260, 82, 260);
  doc.line(125, 260, 196, 260);
  doc.setFontSize(8.2);
  doc.setTextColor(115);
  doc.text('Authorized Store Manager / Cashier', 14, 265);
  doc.text('Customer Acknowledgment', 125, 265);

  doc.save(`CreditNote_${data.creditNoteNo || data.returnNum}.pdf`);
}
