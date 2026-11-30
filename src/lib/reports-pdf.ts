'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_BASE64 } from './logo-base64';

export interface ReportsPdfPayload {
  groupingLabel: string;
  rangeLabel: string;
  summary: {
    periodOrders: number;
    grossRevenue: number;
    totalCost: number;
    totalCommission: number;
    grossProfit: number;
    grossMargin: number;
    avgBasket: number;
    totalOpex: number;
    netProfit: number;
    netMargin: number;
  };
  timeGroupedSales: {
    periodLabel: string;
    ordersCount: number;
    revenue: number;
    cost: number;
    commission: number;
    profit: number;
    marginPercent: number;
  }[];
  periodOrdersList: {
    createdAtDisplay: string;
    orderNumber: string;
    channelName: string;
    customerName: string;
    netSoldQar: number;
    totalCogsQar: number;
    commissionQar: number;
    netProfitQar: number;
    profitMarginPercent: number;
  }[];
  channelBreakdown: {
    channel: string;
    channelLabel: string;
    count: number;
    total: number;
    netProfit: number;
  }[];
  paymentBreakdown: {
    method: string;
    count: number;
    total: number;
  }[];
  company?: {
    nameEn?: string;
    nameAr?: string;
    crNumber?: string;
    phone?: string;
    addressEn?: string;
  };
}

function fmt(n: number): string {
  return Number(n || 0).toFixed(2);
}

/**
 * Generates an A4 Portrait Executive Sales & Profit Audit PDF matching POS ReportsPdf.cs.
 */
export function downloadReportsPdf(data: ReportsPdfPayload): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const company = data.company || {};
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;

  // Header Left
  try {
    doc.addImage(LOGO_BASE64, 'PNG', margin, 8, 22, 10);
  } catch {}

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 76, 129);
  doc.text(company.nameEn || 'EyeNova Optical Trading', margin + 25, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(95);
  const subParts = [
    company.crNumber ? `CR: ${company.crNumber}` : null,
    company.phone ? `Tel: ${company.phone}` : null,
    company.addressEn || 'Doha, State of Qatar',
  ].filter(Boolean);
  doc.text(subParts.join(' · '), margin + 25, 18);

  // Header Right Badge
  const badgeText = `${(data.groupingLabel || 'DAILY').toUpperCase()} SALES & PROFIT REPORT`;
  doc.setFillColor(15, 76, 129);
  doc.roundedRect(pageWidth - margin - 68, 8, 68, 7, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(255);
  doc.text(badgeText, pageWidth - margin - 34, 12.8, { align: 'center' });

  doc.setTextColor(80);
  doc.setFontSize(7.5);
  doc.text(`Audit Period: ${data.rangeLabel}`, pageWidth - margin, 19, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text(
    `Printed: ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })} · QAR`,
    pageWidth - margin,
    23,
    { align: 'right' }
  );

  doc.setDrawColor(15, 76, 129);
  doc.setLineWidth(0.5);
  doc.line(margin, 25.5, pageWidth - margin, 25.5);

  // 5 Executive KPI Cards
  const cards = [
    {
      label: 'TOTAL SOLD',
      val: `${fmt(data.summary.grossRevenue)} QAR`,
      sub: `${data.summary.periodOrders} paid orders`,
      bg: [239, 246, 255] as [number, number, number],
      fg: [30, 64, 175] as [number, number, number],
    },
    {
      label: 'TOTAL COST (COGS)',
      val: `${fmt(data.summary.totalCost)} QAR`,
      sub: 'Wholesale costs',
      bg: [255, 251, 235] as [number, number, number],
      fg: [146, 64, 14] as [number, number, number],
    },
    {
      label: 'COMMISSIONS',
      val: `-${fmt(data.summary.totalCommission)} QAR`,
      sub: 'Delivery apps',
      bg: [255, 247, 237] as [number, number, number],
      fg: [154, 52, 18] as [number, number, number],
    },
    {
      label: 'TRADING PROFIT',
      val: `${fmt(data.summary.grossProfit)} QAR`,
      sub: `Margin: ${data.summary.grossMargin.toFixed(1)}%`,
      bg: [240, 253, 244] as [number, number, number],
      fg: [22, 101, 52] as [number, number, number],
    },
    {
      label: 'AVG BASKET',
      val: `${fmt(data.summary.avgBasket)} QAR`,
      sub: `OPEX: -${fmt(data.summary.totalOpex)}`,
      bg: [245, 245, 244] as [number, number, number],
      fg: [41, 37, 36] as [number, number, number],
    },
  ];

  const usableW = pageWidth - margin * 2;
  const gap = 2;
  const cardW = (usableW - gap * 4) / 5;
  let y = 28;

  cards.forEach((c, idx) => {
    const x = margin + idx * (cardW + gap);
    doc.setFillColor(...c.bg);
    doc.setDrawColor(214, 211, 209);
    doc.setLineWidth(0.2);
    doc.roundedRect(x, y, cardW, 16, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(...c.fg);
    doc.text(c.label, x + 2.5, y + 4.5);

    doc.setFontSize(8.5);
    doc.text(c.val, x + 2.5, y + 10);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(90);
    doc.text(c.sub, x + 2.5, y + 13.8);
  });

  y += 20;

  // Section 1: Grouped Sales & Profit
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 76, 129);
  doc.text(`1. ${data.groupingLabel} Sales, Cost & Profit Breakdown`, margin, y);

  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin, right: margin },
    head: [['Timeline Period', 'Orders', 'Sold (QAR)', 'Cost (QAR)', 'Comm (QAR)', 'Profit (QAR)', 'Margin %']],
    body: [
      ...data.timeGroupedSales.map((r) => [
        r.periodLabel,
        String(r.ordersCount),
        fmt(r.revenue),
        fmt(r.cost),
        r.commission > 0 ? `-${fmt(r.commission)}` : '0.00',
        fmt(r.profit),
        `${r.marginPercent.toFixed(1)}%`,
      ]),
      [
        `TOTAL (${data.timeGroupedSales.length} Periods)`,
        String(data.summary.periodOrders),
        `${fmt(data.summary.grossRevenue)} QAR`,
        `${fmt(data.summary.totalCost)} QAR`,
        data.summary.totalCommission > 0 ? `-${fmt(data.summary.totalCommission)} QAR` : '0.00 QAR',
        `${fmt(data.summary.grossProfit)} QAR`,
        `${data.summary.grossMargin.toFixed(1)}%`,
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 1.8 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.row.index === data.timeGroupedSales.length) {
        hookData.cell.styles.fillColor = [239, 246, 255];
        hookData.cell.styles.fontStyle = 'bold';
      }
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;

  // Section 2: Complete Orders Ledger
  if (data.periodOrdersList.length > 0) {
    if (y > 240) {
      doc.addPage();
      y = 14;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 76, 129);
    doc.text(`2. Complete Sales Orders Ledger (${data.periodOrdersList.length} Transactions)`, margin, y);

    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [['Date / Time', 'Order #', 'Channel', 'Customer', 'Sold', 'Cost', 'Comm', 'Profit', 'Margin']],
      body: data.periodOrdersList.slice(0, 300).map((o) => [
        o.createdAtDisplay,
        o.orderNumber,
        o.channelName,
        o.customerName || 'Walk-in',
        fmt(o.netSoldQar),
        fmt(o.totalCogsQar),
        o.commissionQar > 0 ? `-${fmt(o.commissionQar)}` : '0.00',
        fmt(o.netProfitQar),
        `${o.profitMarginPercent.toFixed(1)}%`,
      ]),
      theme: 'grid',
      styles: { fontSize: 6.5, cellPadding: 1.5 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: {
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;
  }

  // Section 3 & 4: Channels & Payment Tenders
  if (y > 235) {
    doc.addPage();
    y = 14;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 76, 129);
  doc.text('3. Performance by Sales Channel', margin, y);
  doc.text('4. Payment Tenders', margin + usableW * 0.56 + 4, y);

  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin, right: pageWidth - margin - usableW * 0.54 },
    head: [['Channel', 'Orders', 'Sold (QAR)', 'Real Profit']],
    body: data.channelBreakdown.map((ch) => [
      ch.channelLabel,
      String(ch.count),
      fmt(ch.total),
      fmt(ch.netProfit),
    ]),
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 1.6 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right' },
      3: { halign: 'right' },
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leftEndY = (doc as any).lastAutoTable?.finalY || y + 20;

  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin + usableW * 0.56 + 4, right: margin },
    head: [['Tender', 'Tx', 'Total (QAR)']],
    body: data.paymentBreakdown.map((p) => [p.method, String(p.count), fmt(p.total)]),
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 1.6 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right' },
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rightEndY = (doc as any).lastAutoTable?.finalY || y + 20;
  y = Math.max(leftEndY, rightEndY) + 8;

  // Sign-off footer block
  if (y > 265) {
    doc.addPage();
    y = 14;
  }
  const boxW = (usableW - 6) / 2;
  doc.setDrawColor(210);
  doc.setLineWidth(0.3);
  doc.rect(margin, y, boxW, 18);
  doc.rect(margin + boxW + 6, y, boxW, 18);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(100);
  doc.text('Prepared By / Cashier:', margin + 3, y + 5);
  doc.text('Reviewed & Approved By:', margin + boxW + 9, y + 5);

  doc.line(margin + 3, y + 12.5, margin + boxW - 3, y + 12.5);
  doc.line(margin + boxW + 9, y + 12.5, margin + boxW * 2 + 3, y + 12.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Store Associate / Authorized Staff', margin + 3, y + 16);
  doc.text('Optometrist / Branch Manager', margin + boxW + 9, y + 16);

  // Page numbers
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(
      `${company.nameEn || 'EyeNova Optical Trading'} · Official Sales & Profit Audit · Page ${p} of ${pageCount}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 6,
      { align: 'center' }
    );
  }

  doc.save(`SalesReport_${data.groupingLabel}_${new Date().toISOString().slice(0, 10)}.pdf`);
}
