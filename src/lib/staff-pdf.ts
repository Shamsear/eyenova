'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_BASE64 } from './logo-base64';

export interface PayslipPdfInput {
  id: string;
  staffName: string;
  designation?: string;
  qid?: string;
  periodMonth: number;
  periodYear: number;
  baseSalaryQar: number;
  allowancesQar: number;
  commissionQar: number;
  advancesDeductedQar: number;
  penaltiesDeductedQar: number;
  netPayableQar: number;
  paymentMethod?: string | null;
  paymentChannel?: string | null;
  bankName?: string | null;
  iban?: string | null;
  transactionRef?: string | null;
  paidAt?: string | null;
  notes?: string | null;
  companyName?: string;
}

function qar(n: number): string {
  return `${Number(n || 0).toFixed(2)} QAR`;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * Generates an official A4 Salary Payslip PDF matching WPS & EyeNova payroll records.
 */
export function downloadPayslipPdf(slip: PayslipPdfInput): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 15;

  try {
    doc.addImage(LOGO_BASE64, 'PNG', margin, 10, 24, 11);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 76, 129);
  doc.text(slip.companyName || 'EyeNova Optical Trading W.L.L.', margin + 28, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(95);
  doc.text('Doha, State of Qatar · Employee Payroll & WPS Salary Statement', margin + 28, 20.5);

  const periodName = `${MONTH_NAMES[(slip.periodMonth - 1) % 12] || slip.periodMonth} ${slip.periodYear}`;
  doc.setFillColor(15, 76, 129);
  doc.roundedRect(pageWidth - margin - 52, 10, 52, 11, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(255);
  doc.text('SALARY PAYSLIP', pageWidth - margin - 26, 15, { align: 'center' });
  doc.setFontSize(7.5);
  doc.text(periodName, pageWidth - margin - 26, 19.2, { align: 'center' });

  doc.setDrawColor(210);
  doc.line(margin, 25, pageWidth - margin, 25);

  // Employee Details Box
  doc.setTextColor(30);
  doc.setFontSize(9);
  autoTable(doc, {
    startY: 29,
    margin: { left: margin, right: margin },
    body: [
      ['Employee Name', slip.staffName, 'Payslip Reference', slip.id],
      ['Designation', slip.designation || 'Staff Member', 'Qatar ID (QID)', slip.qid || '—'],
      ['Salary Period', periodName, 'Paid Timestamp', slip.paidAt ? new Date(slip.paidAt).toLocaleString('en-GB', { timeZone: 'Asia/Qatar' }) : '—'],
      ['Payment Method', (slip.paymentMethod || 'ONLINE_BANK_TRANSFER').replace(/_/g, ' '), 'Payment Channel', slip.paymentChannel || 'BANK'],
      ['Bank Name', slip.bankName || '—', 'IBAN / Ref #', slip.iban || slip.transactionRef || '—'],
    ],
    theme: 'plain',
    styles: { fontSize: 8.2, cellPadding: 2 },
    columnStyles: {
      0: { fontStyle: 'bold', textColor: [90, 90, 90], cellWidth: 32 },
      1: { fontStyle: 'bold', cellWidth: 58 },
      2: { fontStyle: 'bold', textColor: [90, 90, 90], cellWidth: 32 },
      3: { cellWidth: 58 },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = ((doc as any).lastAutoTable?.finalY || 72) + 8;

  const grossEarnings = Number(slip.baseSalaryQar) + Number(slip.allowancesQar) + Number(slip.commissionQar);
  const totalDeductions = Number(slip.advancesDeductedQar) + Number(slip.penaltiesDeductedQar);

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Earnings & Additions', 'Amount (QAR)', 'Deductions & Recoveries', 'Amount (QAR)']],
    body: [
      ['Basic Monthly Salary', qar(slip.baseSalaryQar), 'Salary Advances Deducted', qar(slip.advancesDeductedQar)],
      ['Fixed Allowances', qar(slip.allowancesQar), 'Penalties / Other Deductions', qar(slip.penaltiesDeductedQar)],
      ['Sales Commission / Bonus', qar(slip.commissionQar), '', ''],
      [
        { content: 'TOTAL GROSS EARNINGS', styles: { fontStyle: 'bold', fillColor: [240, 253, 244] } },
        { content: qar(grossEarnings), styles: { fontStyle: 'bold', fillColor: [240, 253, 244] } },
        { content: 'TOTAL DEDUCTIONS', styles: { fontStyle: 'bold', fillColor: [255, 241, 242] } },
        { content: qar(totalDeductions), styles: { fontStyle: 'bold', fillColor: [255, 241, 242] } },
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.8 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'right' },
      3: { halign: 'right' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((doc as any).lastAutoTable?.finalY || y + 40) + 8;

  // Net Payable Banner
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 16, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(6, 95, 70);
  doc.text('NET SALARY PAID', margin + 5, y + 7);
  doc.setFontSize(14);
  doc.text(qar(slip.netPayableQar), pageWidth - margin - 5, y + 10.5, { align: 'right' });
  if (slip.transactionRef) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(`Ref: ${slip.transactionRef}`, margin + 5, y + 12.5);
  }

  y += 28;
  doc.setDrawColor(180);
  doc.line(margin, y + 12, margin + 65, y + 12);
  doc.line(pageWidth - margin - 65, y + 12, pageWidth - margin, y + 12);
  doc.setFontSize(8);
  doc.setTextColor(90);
  doc.text('Authorized Signatory (Employer)', margin, y + 17);
  doc.text('Employee Signature / Confirmation', pageWidth - margin - 65, y + 17);

  doc.save(`Payslip_${slip.staffName.replace(/\s+/g, '_')}_${slip.periodYear}_${String(slip.periodMonth).padStart(2, '0')}.pdf`);
}
