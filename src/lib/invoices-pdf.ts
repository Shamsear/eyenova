'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_BASE64 } from './logo-base64';
import { CustomerRxItem } from './types';

function qar(n: number): string {
  return `${Number(n || 0).toFixed(2)} QAR`;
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
      i.paymentMethod || 'CASH',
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
    `Payment: ${order.paymentMethod} (${order.paymentStatus})`,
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
