'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CustomerItem, CustomerRxItem } from './types';
import { LOGO_BASE64 } from './logo-base64';
import { formatQatarDateTime } from './utils';

function fmtRxVal(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (v === 0) return '0.00';
  return v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2);
}

/**
 * Generates an A5 Landscape Optical Prescription Card PDF matching POS RxCardPdf.cs.
 */
export function downloadRxCardPdf(
  customer: Pick<CustomerItem, 'fullName' | 'phone'>,
  rx: CustomerRxItem | null,
  opts?: {
    companyName?: string;
    phone?: string;
    website?: string;
    addressEn?: string;
    examinerName?: string;
  }
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a5' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const margin = 14;

  try {
    doc.addImage(LOGO_BASE64, 'PNG', margin, 10, 24, 11);
  } catch {}

  const companyName = opts?.companyName || 'EYENOVA OPTICAL TRADING';
  const companyPhone = opts?.phone || '+974 6633 7371';
  const companyWeb = opts?.website || 'eyenova.com.qa';
  const companyAddress = opts?.addressEn || '02 Mall, Al Kheesa, Doha, Qatar';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(companyName.toUpperCase(), margin + 27, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90);
  doc.text(`Tel: ${companyPhone}   |   Web: ${companyWeb}`, margin + 27, 20.5);

  // Right Rx Badge box
  const badgeW = 54;
  const badgeX = pageWidth - margin - badgeW;
  doc.setDrawColor(15, 23, 42);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(badgeX, 10, badgeW, 13, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('OPTICAL PRESCRIPTION', badgeX + badgeW / 2, 16, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100);
  doc.text('OFFICIAL CLINICAL RX CARD', badgeX + badgeW / 2, 20.5, { align: 'center' });

  doc.setDrawColor(214, 211, 209);
  doc.line(margin, 26, pageWidth - margin, 26);

  // Patient Meta Card
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, 30, pageWidth - margin * 2, 19, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100);
  doc.text('PATIENT NAME:', margin + 4, 37);
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(customer.fullName || 'Customer', margin + 32, 37);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100);
  doc.text('MOBILE PHONE:', margin + 4, 44.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30);
  doc.text(customer.phone || '—', margin + 32, 44.5);

  const rightColX = pageWidth / 2 + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100);
  doc.text('DATE:', rightColX, 37);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30);
  doc.text(formatQatarDateTime(rx?.createdAt || new Date()), rightColX + 18, 37);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100);
  doc.text('EXAMINER:', rightColX, 44.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30);
  doc.text(opts?.examinerName || 'Optometrist', rightColX + 20, 44.5);

  // OD / OS Table
  autoTable(doc, {
    startY: 54,
    margin: { left: margin, right: margin },
    head: [['EYE', 'POWER (SPH)', 'CYLINDER (CYL)', 'AXIS', 'ADD POWER', 'B.C.', 'DIA']],
    body: [
      [
        'OD (Right Eye)',
        fmtRxVal(rx?.odSphere),
        fmtRxVal(rx?.odCyl),
        rx?.odAxis !== null && rx?.odAxis !== undefined ? `${rx.odAxis}°` : '—',
        fmtRxVal(rx?.odAdd),
        fmtRxVal(rx?.odBaseCurve),
        fmtRxVal(rx?.odDiameter),
      ],
      [
        'OS (Left Eye)',
        fmtRxVal(rx?.osSphere),
        fmtRxVal(rx?.osCyl),
        rx?.osAxis !== null && rx?.osAxis !== undefined ? `${rx.osAxis}°` : '—',
        fmtRxVal(rx?.osAdd),
        fmtRxVal(rx?.osBaseCurve ?? rx?.odBaseCurve),
        fmtRxVal(rx?.osDiameter ?? rx?.odDiameter),
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2.8, halign: 'center' },
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold', fontSize: 8 },
    columnStyles: {
      0: { halign: 'left', fontStyle: 'bold', cellWidth: 34 },
    },
  });

  // Pupillary Distance & Notes
  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 86;
  let cursorY = finalY + 8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Pupillary Distance (PD):', margin, cursorY);
  doc.setFont('helvetica', 'normal');
  doc.text(
    rx?.pd !== null && rx?.pd !== undefined ? `${Number(rx.pd).toFixed(1)} mm` : '—',
    margin + 42,
    cursorY
  );

  if (rx?.notes) {
    cursorY += 7;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(80);
    doc.text('Clinical Notes:', margin, cursorY);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(50);
    doc.text(rx.notes.slice(0, 140), margin + 26, cursorY, { maxWidth: pageWidth - margin * 2 - 28 });
  }

  // Footer
  const footerY = doc.internal.pageSize.getHeight() - 10;
  doc.setDrawColor(214, 211, 209);
  doc.line(margin, footerY - 4, pageWidth - margin, footerY - 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(120);
  doc.text('EyeNova Optical — Official Computer Generated Rx', margin, footerY);
  doc.text(companyAddress, pageWidth - margin, footerY, { align: 'right' });

  const safeName = (customer.fullName || customer.phone || 'Customer').replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`EyeNova_Rx_${safeName}.pdf`);
}
