'use client';

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LOGO_BASE64 } from './logo-base64';

export interface ReportsPdfExpenseRow {
  expenseNumber: string;
  title: string;
  category: string;
  paymentSource: string;
  amountQar: number;
  expenseDate: string;
}

export interface ReportsPdfOptions {
  reportTitle?: string;
  channelFilter?: string;
  channelFilterLabel?: string;
  statusFilter?: string;
  statusFilterLabel?: string;
  landscape?: boolean;
  includeSummaryCards: boolean;
  includeTimelineBreakdown: boolean;
  includeOrdersLedger: boolean;
  includeChannelsSummary: boolean;
  includePaymentsSummary: boolean;
  includePnlAndOpex: boolean;
  includeSignOff: boolean;
  // Timeline columns (Period always shown)
  colTimelineOrders: boolean;
  colTimelineSold: boolean;
  colTimelineCost: boolean;
  colTimelineComm: boolean;
  colTimelineProfit: boolean;
  colTimelineMargin: boolean;
  // Orders columns (Order # always shown)
  colOrderDate: boolean;
  colOrderChannel: boolean;
  colOrderCustomer: boolean;
  colOrderStatus: boolean;
  colOrderSold: boolean;
  colOrderCost: boolean;
  colOrderComm: boolean;
  colOrderProfit: boolean;
  colOrderMargin: boolean;
  // Channels columns (Channel always shown)
  colChannelOrders: boolean;
  colChannelSettled: boolean;
  colChannelSold: boolean;
  colChannelCost: boolean;
  colChannelComm: boolean;
  colChannelProfit: boolean;
  colChannelMargin: boolean;
  // Payment columns (Tender always shown)
  colPaymentCount: boolean;
  colPaymentTotal: boolean;
  // P&L & OPEX
  includePnlCogs: boolean;
  includePnlCommissions: boolean;
  includePnlOpex: boolean;
  includePnlRtvLoss: boolean;
  includeOpexCategorySummary: boolean;
  includeOpexVouchersTable: boolean;
  colOpexDate: boolean;
  colOpexRef: boolean;
  colOpexCategory: boolean;
  colOpexSource: boolean;
  colOpexAmount: boolean;
}

export const DEFAULT_REPORTS_PDF_OPTIONS: ReportsPdfOptions = {
  reportTitle: '',
  channelFilter: 'ALL',
  channelFilterLabel: 'All Sales Channels',
  statusFilter: 'ALL',
  statusFilterLabel: 'All Statuses',
  landscape: false,
  includeSummaryCards: true,
  includeTimelineBreakdown: true,
  includeOrdersLedger: true,
  includeChannelsSummary: true,
  includePaymentsSummary: true,
  includePnlAndOpex: false,
  includeSignOff: true,
  colTimelineOrders: true,
  colTimelineSold: true,
  colTimelineCost: true,
  colTimelineComm: true,
  colTimelineProfit: true,
  colTimelineMargin: true,
  colOrderDate: true,
  colOrderChannel: true,
  colOrderCustomer: true,
  colOrderStatus: false,
  colOrderSold: true,
  colOrderCost: true,
  colOrderComm: true,
  colOrderProfit: true,
  colOrderMargin: true,
  colChannelOrders: true,
  colChannelSettled: true,
  colChannelSold: true,
  colChannelCost: true,
  colChannelComm: true,
  colChannelProfit: true,
  colChannelMargin: true,
  colPaymentCount: true,
  colPaymentTotal: true,
  includePnlCogs: true,
  includePnlCommissions: true,
  includePnlOpex: true,
  includePnlRtvLoss: true,
  includeOpexCategorySummary: true,
  includeOpexVouchersTable: true,
  colOpexDate: true,
  colOpexRef: true,
  colOpexCategory: true,
  colOpexSource: false,
  colOpexAmount: true,
};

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
    totalRtvLoss?: number;
    rtvLossCount?: number;
    posRevenue?: number;
    shopifyRevenue?: number;
    netProfit: number;
    netMargin: number;
  };
  periodExpenses?: ReportsPdfExpenseRow[];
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
    invoiceNumber?: string;
    channelKey?: string;
    channelName: string;
    customerName: string;
    paymentMethod?: string;
    paymentStatus?: string;
    settlementStatus?: string;
    paymentReference?: string;
    itemsSummary?: string;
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
    cost?: number;
    commission?: number;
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

function renderBrandHeader(doc: jsPDF, data: ReportsPdfPayload, badgeText: string): number {
  const company = data.company || {};
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;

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

  const badgeW = Math.max(68, badgeText.length * 1.9 + 10);
  doc.setFillColor(15, 76, 129);
  doc.roundedRect(pageWidth - margin - badgeW, 8, badgeW, 7, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(255);
  doc.text(badgeText, pageWidth - margin - badgeW / 2, 12.8, { align: 'center' });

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
  return 29;
}

function addPdfFooter(doc: jsPDF, companyName: string, subtitle: string): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(
      `${companyName} · ${subtitle} · Page ${p} of ${pageCount}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 6,
      { align: 'center' }
    );
  }
}

export const REPORT_STATUS_CHOICES: { key: string; label: string }[] = [
  { key: 'ALL', label: 'All Statuses (Settled & Pending)' },
  { key: 'SETTLED', label: 'Settled / Completed Only' },
  { key: 'PENDING', label: 'Pending / Unsettled Payout Only' },
  { key: 'PARTIALLY_REFUNDED', label: 'Partially Refunded Only' },
  { key: 'PAID', label: 'Full Paid (No Partial Refund)' },
  { key: 'HAS_COMM', label: 'With Recorded Commission Only' },
];

export function isOrderSettled(o: { settlementStatus?: string; paymentStatus?: string }): boolean {
  if (o.settlementStatus) {
    return String(o.settlementStatus).toUpperCase() === 'SETTLED';
  }
  return String(o.paymentStatus || '').toUpperCase() === 'PAID';
}

export function matchesStatusFilter(
  o: { settlementStatus?: string; paymentStatus?: string; commissionQar?: number },
  statusFilter?: string
): boolean {
  const sf = (statusFilter || 'ALL').trim().toUpperCase();
  if (!sf || sf === 'ALL') return true;
  if (sf === 'SETTLED') return isOrderSettled(o);
  if (sf === 'PENDING' || sf === 'PENDING_PAYOUT' || sf === 'UNSETTLED') return !isOrderSettled(o);
  if (sf === 'PARTIALLY_REFUNDED') return String(o.paymentStatus || '').toUpperCase() === 'PARTIALLY_REFUNDED';
  if (sf === 'PAID') return String(o.paymentStatus || '').toUpperCase() === 'PAID';
  if (sf === 'HAS_COMM') return Number(o.commissionQar || 0) > 0;
  return true;
}

/**
 * Generates an A4 Executive Sales & Profit / Custom Section Audit PDF matching POS ReportsPdf.cs.
 */
export function downloadReportsPdf(
  data: ReportsPdfPayload,
  customOptions?: Partial<ReportsPdfOptions>
): void {
  const opt: ReportsPdfOptions = { ...DEFAULT_REPORTS_PDF_OPTIONS, ...(customOptions || {}) };
  const doc = new jsPDF({
    orientation: opt.landscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  const company = data.company || {};
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const usableW = pageWidth - margin * 2;

  const chFilter = (opt.channelFilter || 'ALL').trim().toUpperCase();
  const stFilter = (opt.statusFilter || 'ALL').trim().toUpperCase();
  const hasChannelFilter = Boolean(chFilter && chFilter !== 'ALL');
  const hasStatusFilter = Boolean(stFilter && stFilter !== 'ALL');
  const hasOrderFilter = hasChannelFilter || hasStatusFilter;

  const ordersSource = data.periodOrdersList
    .filter((o) => {
      if (!hasChannelFilter) return true;
      const key = (o.channelKey || '').toUpperCase();
      return key === chFilter || o.channelName.toUpperCase() === (opt.channelFilterLabel || '').toUpperCase();
    })
    .filter((o) => !hasStatusFilter || matchesStatusFilter(o, stFilter));

  const channelsSource = data.channelBreakdown
    .filter((c) => !hasChannelFilter || c.channel.toUpperCase() === chFilter)
    .filter(
      (c) =>
        !hasOrderFilter ||
        ordersSource.some(
          (o) =>
            (o.channelKey || '').toUpperCase() === c.channel.toUpperCase() ||
            o.channelName.toUpperCase() === c.channelLabel.toUpperCase()
        )
    );

  const paymentsSource = hasOrderFilter
    ? Array.from(
        ordersSource.reduce((map, o) => {
          const m = o.paymentMethod || 'OTHER';
          const prev = map.get(m) || { count: 0, total: 0 };
          prev.count += 1;
          prev.total += Number(o.netSoldQar || 0);
          map.set(m, prev);
          return map;
        }, new Map<string, { count: number; total: number }>())
      )
        .map(([method, v]) => ({ method, count: v.count, total: v.total }))
        .sort((a, b) => b.total - a.total)
    : data.paymentBreakdown;

  const timelineSource = hasOrderFilter
    ? Array.from(
        ordersSource.reduce((map, o) => {
          const dayKey = (o.createdAtDisplay || '').slice(0, 10) || 'Period';
          const cur = map.get(dayKey) || {
            periodLabel: dayKey,
            ordersCount: 0,
            revenue: 0,
            cost: 0,
            commission: 0,
            profit: 0,
          };
          cur.ordersCount += 1;
          cur.revenue += Number(o.netSoldQar || 0);
          cur.cost += Number(o.totalCogsQar || 0);
          cur.commission += Number(o.commissionQar || 0);
          cur.profit += Number(o.netProfitQar || 0);
          map.set(dayKey, cur);
          return map;
        }, new Map<string, { periodLabel: string; ordersCount: number; revenue: number; cost: number; commission: number; profit: number }>())
      ).map(([, v]) => ({
        ...v,
        marginPercent: v.revenue > 0 ? (v.profit / v.revenue) * 100 : 0,
      }))
    : data.timeGroupedSales;

  const kpiOrders = hasOrderFilter ? ordersSource.length : data.summary.periodOrders;
  const kpiSold = hasOrderFilter ? ordersSource.reduce((s, o) => s + o.netSoldQar, 0) : data.summary.grossRevenue;
  const kpiCost = hasOrderFilter ? ordersSource.reduce((s, o) => s + o.totalCogsQar, 0) : data.summary.totalCost;
  const kpiComm = hasOrderFilter ? ordersSource.reduce((s, o) => s + o.commissionQar, 0) : data.summary.totalCommission;
  const kpiProfit = hasOrderFilter ? ordersSource.reduce((s, o) => s + o.netProfitQar, 0) : data.summary.grossProfit;
  const kpiMargin = kpiSold > 0 ? (kpiProfit / kpiSold) * 100 : 0;
  const kpiAvg = kpiOrders > 0 ? kpiSold / kpiOrders : 0;

  const chLabelUpper = (opt.channelFilterLabel || chFilter).toUpperCase();
  const stLabelUpper = (opt.statusFilterLabel || stFilter).toUpperCase();
  const filterTitleParts = [
    hasChannelFilter ? chLabelUpper : null,
    hasStatusFilter ? stLabelUpper : null,
  ].filter(Boolean);
  const badgeTitle =
    (opt.reportTitle || '').trim().toUpperCase() ||
    (hasOrderFilter
      ? `${filterTitleParts.join(' · ')} — ${(data.groupingLabel || 'DAILY').toUpperCase()} AUDIT`
      : `${(data.groupingLabel || 'DAILY').toUpperCase()} SALES & PROFIT REPORT`);
  renderBrandHeader(doc, data, badgeTitle);

  let y = 28;
  let secNum = 0;

  if (hasOrderFilter) {
    const bannerParts = [
      hasChannelFilter ? `Channel: ${opt.channelFilterLabel || chFilter}` : null,
      hasStatusFilter ? `Status: ${opt.statusFilterLabel || stFilter}` : null,
    ].filter(Boolean);
    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(191, 219, 254);
    doc.roundedRect(margin, y, usableW, 6.5, 1, 1, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 64, 175);
    doc.text(
      `Active Filters: ${bannerParts.join(' · ')} (${ordersSource.length} orders in period)`,
      margin + 3,
      y + 4.3
    );
    y += 9;
  }

  if (opt.includeSummaryCards) {
    const cards = [
      {
        label: 'TOTAL SOLD',
        val: `${fmt(kpiSold)} QAR`,
        sub: `${kpiOrders} paid orders`,
        bg: [239, 246, 255] as [number, number, number],
        fg: [30, 64, 175] as [number, number, number],
      },
      {
        label: 'TOTAL COST (COGS)',
        val: `${fmt(kpiCost)} QAR`,
        sub: 'Wholesale costs',
        bg: [255, 251, 235] as [number, number, number],
        fg: [146, 64, 14] as [number, number, number],
      },
      {
        label: 'COMMISSIONS',
        val: `-${fmt(kpiComm)} QAR`,
        sub: 'Settled app / card fees',
        bg: [255, 247, 237] as [number, number, number],
        fg: [154, 52, 18] as [number, number, number],
      },
      {
        label: 'TRADING PROFIT',
        val: `${fmt(kpiProfit)} QAR`,
        sub: `Margin: ${kpiMargin.toFixed(1)}%`,
        bg: [240, 253, 244] as [number, number, number],
        fg: [22, 101, 52] as [number, number, number],
      },
      {
        label: 'AVG BASKET',
        val: `${fmt(kpiAvg)} QAR`,
        sub: hasOrderFilter
          ? [hasChannelFilter ? (opt.channelFilterLabel || chFilter) : null, hasStatusFilter ? (opt.statusFilterLabel || stFilter) : null].filter(Boolean).join(' · ')
          : `OPEX: -${fmt(data.summary.totalOpex)}`,
        bg: [245, 245, 244] as [number, number, number],
        fg: [41, 37, 36] as [number, number, number],
      },
    ];

    const gap = 2;
    const cardW = (usableW - gap * 4) / 5;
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
  }

  // Timeline Breakdown
  if (opt.includeTimelineBreakdown) {
    secNum += 1;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 76, 129);
    doc.text(`${secNum}. ${data.groupingLabel} Sales, Cost & Profit Breakdown`, margin, y);

    const tlHead: string[] = ['Timeline Period'];
    const tlColStyles: Record<number, { halign?: 'left' | 'center' | 'right' }> = {};
    let ci = 1;
    if (opt.colTimelineOrders) { tlHead.push('Orders'); tlColStyles[ci++] = { halign: 'center' }; }
    if (opt.colTimelineSold) { tlHead.push('Sold (QAR)'); tlColStyles[ci++] = { halign: 'right' }; }
    if (opt.colTimelineCost) { tlHead.push('Cost (QAR)'); tlColStyles[ci++] = { halign: 'right' }; }
    if (opt.colTimelineComm) { tlHead.push('Comm (QAR)'); tlColStyles[ci++] = { halign: 'right' }; }
    if (opt.colTimelineProfit) { tlHead.push('Profit (QAR)'); tlColStyles[ci++] = { halign: 'right' }; }
    if (opt.colTimelineMargin) { tlHead.push('Margin %'); tlColStyles[ci++] = { halign: 'right' }; }

    const tlBody = timelineSource.map((r) => {
      const row: string[] = [r.periodLabel];
      if (opt.colTimelineOrders) row.push(String(r.ordersCount));
      if (opt.colTimelineSold) row.push(fmt(r.revenue));
      if (opt.colTimelineCost) row.push(fmt(r.cost));
      if (opt.colTimelineComm) row.push(r.commission > 0 ? `-${fmt(r.commission)}` : '0.00');
      if (opt.colTimelineProfit) row.push(fmt(r.profit));
      if (opt.colTimelineMargin) row.push(`${r.marginPercent.toFixed(1)}%`);
      return row;
    });
    const tlTotal: string[] = [`TOTAL (${timelineSource.length} Periods)`];
    if (opt.colTimelineOrders) tlTotal.push(String(kpiOrders));
    if (opt.colTimelineSold) tlTotal.push(`${fmt(kpiSold)} QAR`);
    if (opt.colTimelineCost) tlTotal.push(`${fmt(kpiCost)} QAR`);
    if (opt.colTimelineComm) tlTotal.push(kpiComm > 0 ? `-${fmt(kpiComm)} QAR` : '0.00 QAR');
    if (opt.colTimelineProfit) tlTotal.push(`${fmt(kpiProfit)} QAR`);
    if (opt.colTimelineMargin) tlTotal.push(`${kpiMargin.toFixed(1)}%`);
    tlBody.push(tlTotal);

    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [tlHead],
      body: tlBody,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: tlColStyles,
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.row.index === timelineSource.length) {
          hookData.cell.styles.fillColor = [239, 246, 255];
          hookData.cell.styles.fontStyle = 'bold';
        }
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;
  }

  // Orders Ledger
  if (opt.includeOrdersLedger && ordersSource.length > 0) {
    if (y > pageHeight - 50) {
      doc.addPage();
      y = 14;
    }
    secNum += 1;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 76, 129);
    doc.text(`${secNum}. Sales Orders Ledger (${ordersSource.length} Transactions)`, margin, y);

    const ordHead: string[] = [];
    const ordColStyles: Record<number, { halign?: 'left' | 'center' | 'right' }> = {};
    let oci = 0;
    if (opt.colOrderDate) { ordHead.push('Date / Time'); oci++; }
    ordHead.push('Order #'); oci++;
    if (opt.colOrderChannel) { ordHead.push('Channel'); oci++; }
    if (opt.colOrderCustomer) { ordHead.push('Customer'); oci++; }
    if (opt.colOrderStatus) { ordHead.push('Settle'); ordColStyles[oci++] = { halign: 'center' }; }
    if (opt.colOrderSold) { ordHead.push('Sold'); ordColStyles[oci++] = { halign: 'right' }; }
    if (opt.colOrderCost) { ordHead.push('Cost'); ordColStyles[oci++] = { halign: 'right' }; }
    if (opt.colOrderComm) { ordHead.push('Comm'); ordColStyles[oci++] = { halign: 'right' }; }
    if (opt.colOrderProfit) { ordHead.push('Profit'); ordColStyles[oci++] = { halign: 'right' }; }
    if (opt.colOrderMargin) { ordHead.push('Margin'); ordColStyles[oci++] = { halign: 'right' }; }

    const slicedOrders = ordersSource.slice(0, 400);
    const ordBody = slicedOrders.map((o) => {
      const settled = isOrderSettled(o);
      const row: string[] = [];
      if (opt.colOrderDate) row.push(o.createdAtDisplay);
      row.push(o.orderNumber);
      if (opt.colOrderChannel) row.push(o.channelName);
      if (opt.colOrderCustomer) row.push(o.customerName || 'Walk-in');
      if (opt.colOrderStatus) row.push(settled ? 'SETTLED' : 'PENDING');
      if (opt.colOrderSold) row.push(fmt(o.netSoldQar));
      if (opt.colOrderCost) row.push(fmt(o.totalCogsQar));
      if (opt.colOrderComm) row.push(o.commissionQar > 0 ? `-${fmt(o.commissionQar)}` : '0.00');
      if (opt.colOrderProfit) row.push(fmt(o.netProfitQar));
      if (opt.colOrderMargin) row.push(`${o.profitMarginPercent.toFixed(1)}%`);
      return row;
    });

    const ordSoldTot = slicedOrders.reduce((s, o) => s + o.netSoldQar, 0);
    const ordCostTot = slicedOrders.reduce((s, o) => s + o.totalCogsQar, 0);
    const ordCommTot = slicedOrders.reduce((s, o) => s + o.commissionQar, 0);
    const ordProfitTot = slicedOrders.reduce((s, o) => s + o.netProfitQar, 0);
    const ordMarginTot = ordSoldTot > 0 ? (ordProfitTot / ordSoldTot) * 100 : 0;

    const ordTotalRow: string[] = [];
    if (opt.colOrderDate) ordTotalRow.push(`TOTAL (${slicedOrders.length})`);
    ordTotalRow.push(opt.colOrderDate ? '' : `TOTAL (${slicedOrders.length})`);
    if (opt.colOrderChannel) ordTotalRow.push('');
    if (opt.colOrderCustomer) ordTotalRow.push('');
    if (opt.colOrderStatus) ordTotalRow.push('');
    if (opt.colOrderSold) ordTotalRow.push(fmt(ordSoldTot));
    if (opt.colOrderCost) ordTotalRow.push(fmt(ordCostTot));
    if (opt.colOrderComm) ordTotalRow.push(ordCommTot > 0 ? `-${fmt(ordCommTot)}` : '0.00');
    if (opt.colOrderProfit) ordTotalRow.push(fmt(ordProfitTot));
    if (opt.colOrderMargin) ordTotalRow.push(`${ordMarginTot.toFixed(1)}%`);
    ordBody.push(ordTotalRow);

    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [ordHead],
      body: ordBody,
      theme: 'grid',
      styles: { fontSize: 6.5, cellPadding: 1.5 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: ordColStyles,
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.row.index === slicedOrders.length) {
          hookData.cell.styles.fillColor = [239, 246, 255];
          hookData.cell.styles.fontStyle = 'bold';
        }
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;
  }

  // Channels Summary (with Cost, Commission, Net Profit & Margin %)
  if (opt.includeChannelsSummary) {
    if (y > pageHeight - 55) {
      doc.addPage();
      y = 14;
    }
    secNum += 1;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 76, 129);
    doc.text(`${secNum}. Performance by Sales Channel`, margin, y);

    const chHead: string[] = ['Channel'];
    const chStyles: Record<number, { halign?: 'left' | 'center' | 'right' }> = {};
    let chi = 1;
    if (opt.colChannelOrders) { chHead.push('Orders'); chStyles[chi++] = { halign: 'center' }; }
    if (opt.colChannelSettled) { chHead.push('Settled/Pend'); chStyles[chi++] = { halign: 'center' }; }
    if (opt.colChannelSold) { chHead.push('Sold (QAR)'); chStyles[chi++] = { halign: 'right' }; }
    if (opt.colChannelCost) { chHead.push('Cost (COGS)'); chStyles[chi++] = { halign: 'right' }; }
    if (opt.colChannelComm) { chHead.push('Commission'); chStyles[chi++] = { halign: 'right' }; }
    if (opt.colChannelProfit) { chHead.push('Net Profit'); chStyles[chi++] = { halign: 'right' }; }
    if (opt.colChannelMargin) { chHead.push('Margin'); chStyles[chi++] = { halign: 'right' }; }

    let totCnt = 0, totSet = 0, totPend = 0, totSold = 0, totCost = 0, totComm = 0, totProfit = 0;
    const chBody = channelsSource.map((ch) => {
      const chOrders = ordersSource.filter((o) => (o.channelKey || '').toUpperCase() === ch.channel.toUpperCase());
      const ordCnt = hasOrderFilter ? chOrders.length : (chOrders.length > 0 ? chOrders.length : ch.count);
      const setCnt = chOrders.filter((o) => isOrderSettled(o)).length;
      const pendCnt = chOrders.length - setCnt;
      const sold = hasOrderFilter ? chOrders.reduce((s, o) => s + o.netSoldQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.netSoldQar, 0) : ch.total);
      const cost = hasOrderFilter ? chOrders.reduce((s, o) => s + o.totalCogsQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.totalCogsQar, 0) : Number(ch.cost || 0));
      const comm = hasOrderFilter ? chOrders.reduce((s, o) => s + o.commissionQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.commissionQar, 0) : Number(ch.commission || 0));
      const profit = hasOrderFilter ? chOrders.reduce((s, o) => s + o.netProfitQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.netProfitQar, 0) : ch.netProfit);
      const mPct = sold > 0 ? (profit / sold) * 100 : 0;

      totCnt += ordCnt; totSet += setCnt; totPend += pendCnt;
      totSold += sold; totCost += cost; totComm += comm; totProfit += profit;

      const row: string[] = [ch.channelLabel];
      if (opt.colChannelOrders) row.push(String(ordCnt));
      if (opt.colChannelSettled) row.push(`${setCnt} / ${pendCnt}`);
      if (opt.colChannelSold) row.push(fmt(sold));
      if (opt.colChannelCost) row.push(fmt(cost));
      if (opt.colChannelComm) row.push(comm > 0 ? `-${fmt(comm)}` : '0.00');
      if (opt.colChannelProfit) row.push(fmt(profit));
      if (opt.colChannelMargin) row.push(`${mPct.toFixed(1)}%`);
      return row;
    });

    const totMargin = totSold > 0 ? (totProfit / totSold) * 100 : 0;
    const chTotRow: string[] = ['TOTAL'];
    if (opt.colChannelOrders) chTotRow.push(String(totCnt));
    if (opt.colChannelSettled) chTotRow.push(`${totSet} / ${totPend}`);
    if (opt.colChannelSold) chTotRow.push(fmt(totSold));
    if (opt.colChannelCost) chTotRow.push(fmt(totCost));
    if (opt.colChannelComm) chTotRow.push(totComm > 0 ? `-${fmt(totComm)}` : '0.00');
    if (opt.colChannelProfit) chTotRow.push(fmt(totProfit));
    if (opt.colChannelMargin) chTotRow.push(`${totMargin.toFixed(1)}%`);
    chBody.push(chTotRow);

    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [chHead],
      body: chBody,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.6 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: chStyles,
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.row.index === channelsSource.length) {
          hookData.cell.styles.fillColor = [239, 246, 255];
          hookData.cell.styles.fontStyle = 'bold';
        }
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 20) + 4;

    const pendingOrders = ordersSource.filter((o) => !isOrderSettled(o));
    if (pendingOrders.length > 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(100);
      const pendSum = pendingOrders.reduce((s, o) => s + o.netSoldQar, 0);
      doc.text(
        `Note: ${pendingOrders.length} unsettled/pending-payout order(s) (${fmt(pendSum)} QAR) carry 0.00 recorded commission until settled.`,
        margin,
        y + 1
      );
      y += 5;
    } else {
      y += 2;
    }
  }

  // Payment Tenders Summary
  if (opt.includePaymentsSummary) {
    if (y > pageHeight - 45) {
      doc.addPage();
      y = 14;
    }
    secNum += 1;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 76, 129);
    doc.text(`${secNum}. Payment Tenders`, margin, y);

    const payHead: string[] = ['Tender'];
    const payStyles: Record<number, { halign?: 'left' | 'center' | 'right' }> = {};
    let pi = 1;
    if (opt.colPaymentCount) { payHead.push('Tx'); payStyles[pi++] = { halign: 'center' }; }
    if (opt.colPaymentTotal) { payHead.push('Total (QAR)'); payStyles[pi++] = { halign: 'right' }; }

    const pCntTot = paymentsSource.reduce((s, p) => s + p.count, 0);
    const pValTot = paymentsSource.reduce((s, p) => s + p.total, 0);
    const payBody = paymentsSource.map((p) => {
      const row: string[] = [p.method];
      if (opt.colPaymentCount) row.push(String(p.count));
      if (opt.colPaymentTotal) row.push(fmt(p.total));
      return row;
    });
    const payTotRow: string[] = ['TOTAL'];
    if (opt.colPaymentCount) payTotRow.push(String(pCntTot));
    if (opt.colPaymentTotal) payTotRow.push(`${fmt(pValTot)} QAR`);
    payBody.push(payTotRow);

    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [payHead],
      body: payBody,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.6 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: payStyles,
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.row.index === paymentsSource.length) {
          hookData.cell.styles.fillColor = [239, 246, 255];
          hookData.cell.styles.fontStyle = 'bold';
        }
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 20) + 8;
  }

  // P&L Income Statement & OPEX Breakdown
  if (opt.includePnlAndOpex) {
    if (y > pageHeight - 70) {
      doc.addPage();
      y = 14;
    }
    secNum += 1;
    const expenses = data.periodExpenses || [];
    const effCogs = opt.includePnlCogs ? data.summary.totalCost : 0;
    const effComm = opt.includePnlCommissions ? data.summary.totalCommission : 0;
    const effGross = data.summary.grossRevenue - effCogs - effComm;
    const effOpex = opt.includePnlOpex ? data.summary.totalOpex : 0;
    const effRtv = opt.includePnlRtvLoss ? (data.summary.totalRtvLoss || 0) : 0;
    const effNet = effGross - effOpex - effRtv;
    const effMargin = data.summary.grossRevenue > 0 ? (effNet / data.summary.grossRevenue) * 100 : 0;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 76, 129);
    doc.text(`${secNum}. Income Statement (P&L) & OPEX Breakdown`, margin, y);

    const pnlRows: [string, string][] = [
      ['Gross Sales Revenue', `${fmt(data.summary.grossRevenue)} QAR`],
      ['  In-Store Counter (POS)', `${fmt(data.summary.posRevenue || 0)} QAR`],
      ['  Online / Shopify & Delivery', `${fmt(data.summary.shopifyRevenue || 0)} QAR`],
    ];
    if (opt.includePnlCogs) pnlRows.push(['Less: Product COGS', `-${fmt(effCogs)} QAR`]);
    if (opt.includePnlCommissions) pnlRows.push(['Less: Platform & Gateway Fees', `-${fmt(effComm)} QAR`]);
    pnlRows.push(['Gross Profit After Fees', `${fmt(effGross)} QAR`]);
    if (opt.includePnlOpex) pnlRows.push([`Less: Operating Expenses (${expenses.length} OPEX)`, `-${fmt(effOpex)} QAR`]);
    if (opt.includePnlRtvLoss) pnlRows.push([`Less: Supplier Return Losses (${data.summary.rtvLossCount || 0} RTVs)`, `-${fmt(effRtv)} QAR`]);
    pnlRows.push([`NET OPERATING PROFIT (Net Margin: ${effMargin.toFixed(1)}%)`, `${fmt(effNet)} QAR`]);

    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [['Income Statement Line Item', 'Amount (QAR)']],
      body: pnlRows,
      theme: 'grid',
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right' } },
      didParseCell: (hookData) => {
        if (hookData.section === 'body') {
          const raw = hookData.row.raw;
          const lbl = Array.isArray(raw) ? String(raw[0] || '') : '';
          if (lbl.startsWith('Gross Profit') || lbl.startsWith('NET OPERATING')) {
            hookData.cell.styles.fillColor = [239, 246, 255];
            hookData.cell.styles.fontStyle = 'bold';
          }
        }
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;

    if (opt.includeOpexCategorySummary && expenses.length > 0) {
      if (y > pageHeight - 45) {
        doc.addPage();
        y = 14;
      }
      const catMap = new Map<string, { count: number; total: number }>();
      for (const e of expenses) {
        const key = (e.category || 'OTHER').replace(/_/g, ' ');
        const cur = catMap.get(key) || { count: 0, total: 0 };
        cur.count += 1;
        cur.total += Number(e.amountQar || 0);
        catMap.set(key, cur);
      }
      const cats = Array.from(catMap.entries())
        .map(([cat, v]) => ({ cat, ...v }))
        .sort((a, b) => b.total - a.total);
      const catSum = cats.reduce((acc, c) => acc + c.total, 0);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 76, 129);
      doc.text(`OPEX Category Summary (${cats.length} Categories · ${fmt(catSum)} QAR)`, margin, y);

      autoTable(doc, {
        startY: y + 2,
        margin: { left: margin, right: margin },
        head: [['OPEX Category', 'Entries', 'Total (QAR)', '% Share']],
        body: [
          ...cats.map((c) => [
            c.cat,
            String(c.count),
            fmt(c.total),
            `${(catSum > 0 ? (c.total / catSum) * 100 : 0).toFixed(1)}%`,
          ]),
          ['TOTAL OPEX', String(expenses.length), `${fmt(catSum)} QAR`, '100.0%'],
        ],
        theme: 'grid',
        styles: { fontSize: 7, cellPadding: 1.6 },
        headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
        columnStyles: { 1: { halign: 'center' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;
    }

    if (opt.includeOpexVouchersTable && expenses.length > 0) {
      if (y > pageHeight - 45) {
        doc.addPage();
        y = 14;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 76, 129);
      doc.text(`Itemized Operating Expenses (${expenses.length} Vouchers)`, margin, y);

      const opHead: string[] = [];
      const opStyles: Record<number, { halign?: 'left' | 'center' | 'right' }> = {};
      let opi = 0;
      if (opt.colOpexDate) { opHead.push('Date'); opi++; }
      if (opt.colOpexRef) { opHead.push('Ref #'); opi++; }
      opHead.push('Description'); opi++;
      if (opt.colOpexCategory) { opHead.push('Category'); opi++; }
      if (opt.colOpexSource) { opHead.push('Source'); opi++; }
      if (opt.colOpexAmount) { opHead.push('Amount (QAR)'); opStyles[opi++] = { halign: 'right' }; }

      autoTable(doc, {
        startY: y + 2,
        margin: { left: margin, right: margin },
        head: [opHead],
        body: expenses.map((e) => {
          const row: string[] = [];
          if (opt.colOpexDate) row.push(new Date(e.expenseDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Qatar' }));
          if (opt.colOpexRef) row.push(e.expenseNumber);
          row.push(e.title);
          if (opt.colOpexCategory) row.push(e.category.replace(/_/g, ' '));
          if (opt.colOpexSource) row.push(e.paymentSource.replace(/_/g, ' '));
          if (opt.colOpexAmount) row.push(fmt(e.amountQar));
          return row;
        }),
        theme: 'grid',
        styles: { fontSize: 6.8, cellPadding: 1.5 },
        headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
        columnStyles: opStyles,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      y = ((doc as any).lastAutoTable?.finalY || y + 20) + 6;
    }
  }

  // Sign-off footer block
  if (opt.includeSignOff) {
    if (y > pageHeight - 28) {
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
  }

  addPdfFooter(doc, company.nameEn || 'EyeNova Optical Trading', 'Official Sales & Profit Audit');

  const chTag = hasChannelFilter ? (opt.channelFilterLabel || chFilter).replace(/[^A-Za-z0-9]+/g, '_') : '';
  const stTag = hasStatusFilter ? stFilter.replace(/[^A-Za-z0-9]+/g, '_') : '';
  const filterTag = [chTag, stTag].filter(Boolean).join('_');
  const fileTag = filterTag
    ? filterTag
    : opt.includePnlAndOpex && !opt.includeTimelineBreakdown && !opt.includeOrdersLedger
    ? 'PnL_OPEX'
    : opt.includeOrdersLedger && !opt.includeTimelineBreakdown
    ? 'OrdersLedger'
    : data.groupingLabel;
  doc.save(`SalesReport_${fileTag}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

function getOrdersForChannel(
  orders: ReportsPdfPayload['periodOrdersList'],
  channelKey: string,
  channelLabel: string
) {
  return orders.filter((o) =>
    o.channelKey
      ? o.channelKey.toUpperCase() === channelKey.toUpperCase()
      : o.channelName.toLowerCase() === channelLabel.toLowerCase()
  );
}

function renderChannelOrdersTable(
  doc: jsPDF,
  startY: number,
  orders: ReportsPdfPayload['periodOrdersList'],
  totalSold: number,
  totalProfit: number
): number {
  const margin = 12;
  const totCogs = orders.reduce((s, o) => s + Number(o.totalCogsQar || 0), 0);
  const totComm = orders.reduce((s, o) => s + Number(o.commissionQar || 0), 0);
  const rows = orders.map((o, i) => [
    String(i + 1),
    o.createdAtDisplay,
    o.orderNumber,
    o.invoiceNumber || o.orderNumber,
    o.customerName,
    o.paymentMethod || '-',
    o.paymentStatus || 'PAID',
    o.itemsSummary || '-',
    fmt(o.netSoldQar),
    fmt(o.totalCogsQar),
    fmt(o.commissionQar),
    fmt(o.netProfitQar),
  ]);
  rows.push(['', '', 'TOTAL', `${orders.length} Orders`, '', '', '', '', fmt(totalSold), fmt(totCogs), fmt(totComm), fmt(totalProfit)]);

  autoTable(doc, {
    startY,
    margin: { left: margin, right: margin },
    head: [['#', 'Date (QAT)', 'Order #', 'Invoice #', 'Customer', 'Method', 'Status', 'Items', 'Sold', 'COGS', 'Comm', 'Net Profit']],
    body: rows,
    theme: 'grid',
    styles: { fontSize: 6.8, cellPadding: 1.4, overflow: 'linebreak' },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      8: { halign: 'right' },
      9: { halign: 'right' },
      10: { halign: 'right' },
      11: { halign: 'right', fontStyle: 'bold' },
    },
    didParseCell(hook) {
      if (hook.row.index === rows.length - 1 && hook.section === 'body') {
        hook.cell.styles.fontStyle = 'bold';
        hook.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (doc as any).lastAutoTable?.finalY || startY + 20;
}

/**
 * Generates an A4 Landscape PDF containing only Section 3 (Channels) & Section 4 (Payment Tenders) details.
 */
export function downloadChannelAndTendersPdf(data: ReportsPdfPayload): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 12;
  const pageW = doc.internal.pageSize.getWidth();
  let y = renderBrandHeader(doc, data, 'CHANNELS & PAYMENT TENDERS DETAIL') + 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 76, 129);
  doc.text('3. Performance by Sales Channel (Summary)', margin, y);
  doc.text('4. Payment Tenders (Summary)', pageW * 0.62, y);

  let tCnt = 0, tSold = 0, tCogs = 0, tComm = 0, tProfit = 0;
  const chBody = data.channelBreakdown.map((ch) => {
    const chOrders = getOrdersForChannel(data.periodOrdersList, ch.channel, ch.channelLabel);
    const cogs = chOrders.reduce((s, o) => s + Number(o.totalCogsQar || 0), 0);
    const comm = chOrders.reduce((s, o) => s + Number(o.commissionQar || 0), 0);
    tCnt += ch.count; tSold += ch.total; tCogs += cogs; tComm += comm; tProfit += ch.netProfit;
    const mPct = ch.total > 0 ? ((ch.netProfit / ch.total) * 100).toFixed(1) : '0.0';
    return [ch.channelLabel, String(ch.count), fmt(ch.total), fmt(cogs), fmt(comm), fmt(ch.netProfit), `${mPct}%`];
  });
  chBody.push(['TOTAL', String(tCnt), fmt(tSold), fmt(tCogs), fmt(tComm), fmt(tProfit), `${tSold > 0 ? ((tProfit / tSold) * 100).toFixed(1) : '0.0'}%`]);

  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin, right: pageW - pageW * 0.6 + 4 },
    head: [['Channel', 'Orders', 'Sold (QAR)', 'COGS', 'Comm', 'Net Profit', 'Margin']],
    body: chBody,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.6 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' }, 6: { halign: 'right' },
    },
    didParseCell(hook) {
      if (hook.row.index === chBody.length - 1 && hook.section === 'body') {
        hook.cell.styles.fontStyle = 'bold';
        hook.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  let pCnt = 0, pTot = 0;
  const payBody = data.paymentBreakdown.map((p) => {
    pCnt += p.count; pTot += p.total;
    return [p.method, String(p.count), fmt(p.total)];
  });
  payBody.push(['TOTAL', String(pCnt), fmt(pTot)]);

  autoTable(doc, {
    startY: y + 2,
    margin: { left: pageW * 0.62, right: margin },
    head: [['Tender', 'Tx', 'Total (QAR)']],
    body: payBody,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.6 },
    headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'center' }, 2: { halign: 'right', fontStyle: 'bold' } },
    didParseCell(hook) {
      if (hook.row.index === payBody.length - 1 && hook.section === 'body') {
        hook.cell.styles.fontStyle = 'bold';
        hook.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  // Per-channel detail pages
  for (const ch of data.channelBreakdown) {
    const chOrders = getOrdersForChannel(data.periodOrdersList, ch.channel, ch.channelLabel);
    if (!chOrders.length) continue;
    doc.addPage();
    y = renderBrandHeader(doc, data, `SECTION 3 DETAIL — ${ch.channelLabel.toUpperCase()}`);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 76, 129);
    doc.text(`${ch.channelLabel} (${chOrders.length} Orders · Sold: ${fmt(ch.total)} QAR · Net Profit: ${fmt(ch.netProfit)} QAR)`, margin, y + 1);
    renderChannelOrdersTable(doc, y + 3, chOrders, ch.total, ch.netProfit);
  }

  // Payment tenders detail page
  if (data.paymentBreakdown.length > 0) {
    doc.addPage();
    y = renderBrandHeader(doc, data, 'SECTION 4 DETAIL — PAYMENT TENDERS');
    const tRows: string[][] = [];
    for (const p of data.paymentBreakdown) {
      const sub = data.periodOrdersList.filter((o) => (o.paymentMethod || 'CASH').toUpperCase() === p.method.toUpperCase());
      sub.forEach((o, i) => {
        tRows.push([
          p.method, String(i + 1), o.createdAtDisplay, o.orderNumber, o.invoiceNumber || o.orderNumber,
          o.channelName, o.customerName, o.paymentStatus || 'PAID', o.paymentReference || '-', fmt(o.netSoldQar),
        ]);
      });
      tRows.push([p.method, '', 'SUBTOTAL', `${p.count} Tx`, '', '', '', '', '', fmt(p.total)]);
    }
    tRows.push(['ALL TENDERS', '', 'GRAND TOTAL', `${pCnt} Tx`, '', '', '', '', '', fmt(pTot)]);

    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [['Tender', '#', 'Date (QAT)', 'Order #', 'Invoice #', 'Channel', 'Customer', 'Status', 'Payment Ref', 'Tender QAR']],
      body: tRows,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.5 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'center', cellWidth: 8 }, 9: { halign: 'right', fontStyle: 'bold' } },
      didParseCell(hook) {
        const tag = (hook.row.raw as string[] | undefined)?.[2];
        if ((tag === 'SUBTOTAL' || tag === 'GRAND TOTAL') && hook.section === 'body') {
          hook.cell.styles.fontStyle = 'bold';
          hook.cell.styles.fillColor = tag === 'GRAND TOTAL' ? [226, 232, 240] : [241, 245, 249];
        }
      },
    });
  }

  addPdfFooter(doc, data.company?.nameEn || 'EyeNova Optical Trading', 'Channels & Payment Tenders Detail');
  doc.save(`ChannelAndTenders_Detail_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * Generates a standalone A4 Landscape PDF containing one single sales channel only.
 */
export function downloadSingleChannelPdf(data: ReportsPdfPayload, channelKey: string): void {
  const ch = data.channelBreakdown.find((c) => c.channel.toUpperCase() === channelKey.toUpperCase());
  if (!ch) return;
  const orders = getOrdersForChannel(data.periodOrdersList, ch.channel, ch.channelLabel);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 12;

  let y = renderBrandHeader(doc, data, `CHANNEL DETAIL: ${ch.channelLabel.toUpperCase()}`) + 1;
  const totCogs = orders.reduce((s, o) => s + Number(o.totalCogsQar || 0), 0);
  const totComm = orders.reduce((s, o) => s + Number(o.commissionQar || 0), 0);
  const mPct = ch.total > 0 ? ((ch.netProfit / ch.total) * 100).toFixed(1) : '0.0';

  y = (() => {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Channel', 'Orders', 'Sold (QAR)', 'COGS (QAR)', 'Comm (QAR)', 'Net Profit (QAR)', 'Margin %']],
      body: [[ch.channelLabel, String(ch.count), fmt(ch.total), fmt(totCogs), fmt(totComm), fmt(ch.netProfit), `${mPct}%`]],
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 76, 129], textColor: 255, fontStyle: 'bold' },
      columnStyles: {
        1: { halign: 'center' },
        2: { halign: 'right', fontStyle: 'bold' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold', textColor: [22, 101, 52] },
        6: { halign: 'right' },
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return ((doc as any).lastAutoTable?.finalY || y + 18) + 6;
  })();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 76, 129);
  doc.text(`Order-by-Order Breakdown (${orders.length} Orders)`, margin, y);
  renderChannelOrdersTable(doc, y + 2, orders, ch.total, ch.netProfit);

  addPdfFooter(doc, data.company?.nameEn || 'EyeNova Optical Trading', `${ch.channelLabel} Sales Channel Audit`);
  const safeName = ch.channelLabel.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Channel';
  doc.save(`${safeName}_Only_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function downloadAllChannelsSeparatelyPdf(data: ReportsPdfPayload): void {
  for (const ch of data.channelBreakdown) {
    if (ch.count > 0) downloadSingleChannelPdf(data, ch.channel);
  }
}
