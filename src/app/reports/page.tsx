'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Shell } from '@/components/layout/shell';
import { formatQar } from '@/lib/utils';
import {
  downloadReportsPdf,
  downloadChannelAndTendersPdf,
  downloadSingleChannelPdf,
  downloadAllChannelsSeparatelyPdf,
  DEFAULT_REPORTS_PDF_OPTIONS,
  isOrderSettled,
  matchesStatusFilter,
  type ReportsPdfOptions,
  type ReportsPdfPayload,
} from '@/lib/reports-pdf';
import { CustomPdfModal } from '@/components/reports/custom-pdf-modal';
import { DataTable, Column } from '@/components/shared/data-table';
import { KpiCard } from '@/components/ui/kpi-card';
import { KpiStripSkeleton } from '@/components/ui/skeletons';
import {
  TrendingUp,
  Download,
  FileText,
  Wallet,
  Receipt,
  RefreshCw,
  BarChart3,
  Scale,
  ListChecks,
  CreditCard,
  Package,
  ShieldCheck,
  AlertTriangle,
  Mail,
} from 'lucide-react';

interface TimeGroupedRow {
  periodLabel: string;
  ordersCount: number;
  revenue: number;
  cost: number;
  commission: number;
  profit: number;
  marginPercent: number;
}

interface OrderLedgerRow {
  id: string;
  orderNumber: string;
  invoiceNumber?: string;
  createdAt: string;
  createdAtDisplay: string;
  channelKey?: string;
  channelName: string;
  customerName: string;
  paymentMethod: string;
  paymentStatus?: string;
  settlementStatus?: string;
  paymentReference?: string;
  itemsSummary?: string;
  netSoldQar: number;
  totalCogsQar: number;
  commissionQar: number;
  netProfitQar: number;
  profitMarginPercent: number;
}

interface ExpenseRow {
  id: string;
  expenseNumber: string;
  title: string;
  category: string;
  paymentSource: string;
  amountQar: number;
  expenseDate: string;
}

interface ReportResponse {
  preset: string;
  grouping: string;
  rangeLabel: string;
  summary: {
    periodOrders: number;
    grossRevenue: number;
    totalCost: number;
    totalCommission: number;
    grossProfit: number;
    grossMargin: number;
    avgBasket: number;
    totalDiscount: number;
    totalTax: number;
    totalOpex: number;
    totalRtvLoss?: number;
    rtvLossCount?: number;
    netProfit: number;
    netMargin: number;
    posRevenue: number;
    shopifyRevenue: number;
  };
  treasurySnapshot: {
    cashBalanceQar: number;
    bankBalanceQar: number;
    treasuryTotalQar: number;
    isPnlBalanced: boolean;
  };
  timeGroupedSales: TimeGroupedRow[];
  periodOrdersList: OrderLedgerRow[];
  periodExpenses: ExpenseRow[];
  topProducts: {
    name: string;
    brand: string;
    qty: number;
    revenue: number;
    cost: number;
    profit: number;
    marginPercent: number;
  }[];
  paymentBreakdown: { method: string; count: number; total: number }[];
  channelBreakdown: {
    channel: string;
    channelLabel: string;
    count: number;
    total: number;
    cost: number;
    commission: number;
    netProfit: number;
  }[];
  categoryBreakdown: {
    category: string;
    categoryLabel: string;
    unitsSold: number;
    revenue: number;
    cost: number;
    profit: number;
    marginPercent: number;
  }[];
  company?: {
    nameEn?: string;
    nameAr?: string;
    crNumber?: string;
    phone?: string;
    addressEn?: string;
  };
}

const PERIOD_PRESETS = [
  { id: 'TODAY', label: 'Today' },
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'THIS_WEEK', label: 'This Week' },
  { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
  { id: 'LAST_WEEK', label: 'Last Week' },
  { id: 'LAST_14_DAYS', label: 'Last 14 Days' },
  { id: 'LAST_30_DAYS', label: 'Last 30 Days' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'LAST_MONTH', label: 'Last Month' },
  { id: 'THIS_QUARTER', label: 'This Quarter' },
  { id: 'THIS_YEAR', label: 'This Year' },
  { id: 'CUSTOM', label: 'Custom Range' },
];

const GROUPING_OPTIONS = ['Daily', 'Weekly', 'Monthly', 'Yearly'] as const;

type ReportTab = 'TIMELINE' | 'PNL' | 'ORDERS' | 'CHANNELS' | 'PRODUCTS';

export default function ReportsPage() {
  const [preset, setPreset] = useState('LAST_14_DAYS');
  const [grouping, setGrouping] = useState<(typeof GROUPING_OPTIONS)[number]>('Daily');
  const [customFrom, setCustomFrom] = useState(() =>
    new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10)
  );
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [activeTab, setActiveTab] = useState<ReportTab>('TIMELINE');
  const [orderSearch, setOrderSearch] = useState('');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [emailingReport, setEmailingReport] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [includeOpexInPnl, setIncludeOpexInPnl] = useState(true);
  const [includeRtvLossInPnl, setIncludeRtvLossInPnl] = useState(true);
  const [isCustomPdfOpen, setIsCustomPdfOpen] = useState(false);
  const [pdfOptions, setPdfOptions] = useState<ReportsPdfOptions>(DEFAULT_REPORTS_PDF_OPTIONS);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ preset, grouping });
      if (preset === 'CUSTOM') {
        qs.set('from', customFrom);
        qs.set('to', customTo);
      }
      const res = await fetch(`/api/reports?${qs.toString()}`);
      const data = await res.json();
      if (data.summary) setReport(data);
    } catch (err) {
      console.error('Error fetching reports:', err);
    } finally {
      setLoading(false);
    }
  }, [preset, grouping, customFrom, customTo]);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ preset, grouping });
    if (preset === 'CUSTOM') {
      qs.set('from', customFrom);
      qs.set('to', customTo);
    }
    fetch(`/api/reports?${qs.toString()}`)
      .then((res) => res.json())
      .then((data) => {
        if (active && data.summary) setReport(data);
      })
      .catch((err) => console.error('Error fetching reports:', err))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [preset, grouping, customFrom, customTo]);

  const buildPdfPayload = (): ReportsPdfPayload | null => {
    if (!report) return null;
    return {
      groupingLabel: grouping,
      rangeLabel: report.rangeLabel,
      summary: report.summary,
      periodExpenses: report.periodExpenses,
      timeGroupedSales: report.timeGroupedSales,
      periodOrdersList: report.periodOrdersList,
      channelBreakdown: report.channelBreakdown,
      paymentBreakdown: report.paymentBreakdown,
      company: report.company,
    };
  };

  const handleExportPdf = () => {
    setPdfOptions((prev) => ({
      ...prev,
      includePnlOpex: includeOpexInPnl,
      includePnlRtvLoss: includeRtvLossInPnl,
    }));
    setIsCustomPdfOpen(true);
  };

  const handleGenerateCustomPdf = (opts: ReportsPdfOptions) => {
    setPdfOptions(opts);
    const payload = buildPdfPayload();
    if (payload) downloadReportsPdf(payload, opts);
  };

  const handleExportPnlOpexPdf = () => {
    const payload = buildPdfPayload();
    if (!payload) return;
    downloadReportsPdf(payload, {
      ...DEFAULT_REPORTS_PDF_OPTIONS,
      includeSummaryCards: false,
      includeTimelineBreakdown: false,
      includeOrdersLedger: false,
      includeChannelsSummary: false,
      includePaymentsSummary: false,
      includePnlAndOpex: true,
      includePnlOpex: includeOpexInPnl,
      includePnlRtvLoss: includeRtvLossInPnl,
      reportTitle: 'P&L & OPEX BREAKDOWN REPORT',
    });
  };

  const handleExportChannelTendersPdf = () => {
    const payload = buildPdfPayload();
    if (payload) downloadChannelAndTendersPdf(payload);
  };

  const handleExportSingleChannelPdf = (channelKey: string) => {
    const payload = buildPdfPayload();
    if (payload) downloadSingleChannelPdf(payload, channelKey);
  };

  const handleExportEachChannelPdfs = () => {
    const payload = buildPdfPayload();
    if (payload) downloadAllChannelsSeparatelyPdf(payload);
  };

  const handleEmailReport = async () => {
    if (!report) return;
    setEmailingReport(true);
    setEmailFeedback(null);
    try {
      const res = await fetch('/api/reports/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SEND_REPORT',
          preset,
          from: preset === 'CUSTOM' ? customFrom : undefined,
          to: preset === 'CUSTOM' ? customTo : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setEmailFeedback({ ok: false, text: data.error || 'Email dispatch failed' });
      } else {
        setEmailFeedback({ ok: true, text: data.message || 'Executive report emailed!' });
      }
    } catch {
      setEmailFeedback({ ok: false, text: 'Network error dispatching report email' });
    } finally {
      setEmailingReport(false);
    }
  };

  const handleExportCsv = () => handleExportCustomCsv(DEFAULT_REPORTS_PDF_OPTIONS);

  const handleExportCustomCsv = (opt: ReportsPdfOptions) => {
    if (!report) return;
    const lines: string[] = [];
    const chFilter = (opt.channelFilter || 'ALL').toUpperCase();
    const stFilter = (opt.statusFilter || 'ALL').toUpperCase();
    const hasCh = Boolean(chFilter && chFilter !== 'ALL');
    const hasSt = Boolean(stFilter && stFilter !== 'ALL');
    const hasAnyFilter = hasCh || hasSt;

    const ordersSrc = report.periodOrdersList
      .filter((o) =>
        !hasCh
          ? true
          : (o.channelKey || '').toUpperCase() === chFilter ||
            o.channelName.toUpperCase() === (opt.channelFilterLabel || '').toUpperCase()
      )
      .filter((o) => !hasSt || matchesStatusFilter(o, stFilter));

    const channelsSrc = report.channelBreakdown
      .filter((c) => !hasCh || c.channel.toUpperCase() === chFilter)
      .filter(
        (c) =>
          !hasAnyFilter ||
          ordersSrc.some(
            (o) =>
              (o.channelKey || '').toUpperCase() === c.channel.toUpperCase() ||
              o.channelName.toUpperCase() === c.channelLabel.toUpperCase()
          )
      );

    if (opt.includeTimelineBreakdown && !hasAnyFilter) {
      const hdr = ['Period'];
      if (opt.colTimelineOrders) hdr.push('Orders');
      if (opt.colTimelineSold) hdr.push('Sold QAR');
      if (opt.colTimelineCost) hdr.push('Product Cost QAR');
      if (opt.colTimelineComm) hdr.push('Commission QAR');
      if (opt.colTimelineProfit) hdr.push('Net Profit QAR');
      if (opt.colTimelineMargin) hdr.push('Profit Margin %');
      lines.push(hdr.join(','));
      for (const s of report.timeGroupedSales) {
        const row = [`"${s.periodLabel}"`];
        if (opt.colTimelineOrders) row.push(String(s.ordersCount));
        if (opt.colTimelineSold) row.push(s.revenue.toFixed(2));
        if (opt.colTimelineCost) row.push(s.cost.toFixed(2));
        if (opt.colTimelineComm) row.push(s.commission.toFixed(2));
        if (opt.colTimelineProfit) row.push(s.profit.toFixed(2));
        if (opt.colTimelineMargin) row.push(`${s.marginPercent.toFixed(1)}%`);
        lines.push(row.join(','));
      }
      lines.push('');
    }
    if (opt.includeOrdersLedger) {
      const hdr: string[] = [];
      if (opt.colOrderDate) hdr.push('Order Date');
      hdr.push('Order #');
      if (opt.colOrderChannel) hdr.push('Channel');
      if (opt.colOrderCustomer) hdr.push('Customer');
      if (opt.colOrderStatus) hdr.push('Settlement');
      if (opt.colOrderSold) hdr.push('Sold QAR');
      if (opt.colOrderCost) hdr.push('Product Cost QAR');
      if (opt.colOrderComm) hdr.push('Commission QAR');
      if (opt.colOrderProfit) hdr.push('Net Profit QAR');
      if (opt.colOrderMargin) hdr.push('Margin %');
      lines.push(hdr.join(','));
      for (const o of ordersSrc) {
        const row: string[] = [];
        if (opt.colOrderDate) row.push(`"${o.createdAtDisplay}"`);
        row.push(`"${o.orderNumber}"`);
        if (opt.colOrderChannel) row.push(`"${o.channelName}"`);
        if (opt.colOrderCustomer) row.push(`"${o.customerName.replace(/"/g, '""')}"`);
        if (opt.colOrderStatus) row.push(isOrderSettled(o) ? 'SETTLED' : 'PENDING');
        if (opt.colOrderSold) row.push(o.netSoldQar.toFixed(2));
        if (opt.colOrderCost) row.push(o.totalCogsQar.toFixed(2));
        if (opt.colOrderComm) row.push(o.commissionQar.toFixed(2));
        if (opt.colOrderProfit) row.push(o.netProfitQar.toFixed(2));
        if (opt.colOrderMargin) row.push(`${o.profitMarginPercent.toFixed(1)}%`);
        lines.push(row.join(','));
      }
      lines.push('');
    }
    if (opt.includePaymentsSummary && !hasAnyFilter) {
      const hdr = ['Payment Method'];
      if (opt.colPaymentTotal) hdr.push('Total QAR');
      if (opt.colPaymentCount) hdr.push('Order Count');
      lines.push(hdr.join(','));
      for (const p of report.paymentBreakdown) {
        const row = [`"${p.method}"`];
        if (opt.colPaymentTotal) row.push(p.total.toFixed(2));
        if (opt.colPaymentCount) row.push(String(p.count));
        lines.push(row.join(','));
      }
      lines.push('');
    }
    if (opt.includeChannelsSummary) {
      const hdr = ['Sales Channel', 'Channel Label'];
      if (opt.colChannelOrders) hdr.push('Orders');
      if (opt.colChannelSettled) hdr.push('Settled / Pending');
      if (opt.colChannelSold) hdr.push('Sold QAR');
      if (opt.colChannelCost) hdr.push('Cost QAR');
      if (opt.colChannelComm) hdr.push('Commission QAR');
      if (opt.colChannelProfit) hdr.push('Net Profit QAR');
      if (opt.colChannelMargin) hdr.push('Margin %');
      lines.push(hdr.join(','));
      for (const c of channelsSrc) {
        const chOrders = ordersSrc.filter((o) => (o.channelKey || '').toUpperCase() === c.channel.toUpperCase());
        const ordCnt = hasAnyFilter ? chOrders.length : (chOrders.length > 0 ? chOrders.length : c.count);
        const setCnt = chOrders.filter((o) => isOrderSettled(o)).length;
        const pendCnt = chOrders.length - setCnt;
        const sold = hasAnyFilter ? chOrders.reduce((s, o) => s + o.netSoldQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.netSoldQar, 0) : c.total);
        const cost = hasAnyFilter ? chOrders.reduce((s, o) => s + o.totalCogsQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.totalCogsQar, 0) : Number(c.cost || 0));
        const comm = hasAnyFilter ? chOrders.reduce((s, o) => s + o.commissionQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.commissionQar, 0) : Number(c.commission || 0));
        const profit = hasAnyFilter ? chOrders.reduce((s, o) => s + o.netProfitQar, 0) : (chOrders.length > 0 ? chOrders.reduce((s, o) => s + o.netProfitQar, 0) : c.netProfit);
        const marginPct = sold > 0 ? ((profit / sold) * 100).toFixed(1) : '0.0';
        const row = [`"${c.channel}"`, `"${c.channelLabel}"`];
        if (opt.colChannelOrders) row.push(String(ordCnt));
        if (opt.colChannelSettled) row.push(`${setCnt} / ${pendCnt}`);
        if (opt.colChannelSold) row.push(sold.toFixed(2));
        if (opt.colChannelCost) row.push(cost.toFixed(2));
        if (opt.colChannelComm) row.push(comm.toFixed(2));
        if (opt.colChannelProfit) row.push(profit.toFixed(2));
        if (opt.colChannelMargin) row.push(`${marginPct}%`);
        lines.push(row.join(','));
      }
      lines.push('');
    }
    if (opt.includePnlAndOpex && opt.includeOpexVouchersTable && report.periodExpenses.length > 0) {
      const hdr: string[] = [];
      if (opt.colOpexDate) hdr.push('Date');
      if (opt.colOpexRef) hdr.push('Ref #');
      hdr.push('Description');
      if (opt.colOpexCategory) hdr.push('Category');
      if (opt.colOpexSource) hdr.push('Source');
      if (opt.colOpexAmount) hdr.push('Amount QAR');
      lines.push(hdr.join(','));
      for (const e of report.periodExpenses) {
        const row: string[] = [];
        if (opt.colOpexDate) row.push(`"${new Date(e.expenseDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Qatar' })}"`);
        if (opt.colOpexRef) row.push(`"${e.expenseNumber}"`);
        row.push(`"${e.title.replace(/"/g, '""')}"`);
        if (opt.colOpexCategory) row.push(`"${e.category.replace(/_/g, ' ')}"`);
        if (opt.colOpexSource) row.push(`"${e.paymentSource}"`);
        if (opt.colOpexAmount) row.push(Number(e.amountQar || 0).toFixed(2));
        lines.push(row.join(','));
      }
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const fileFilterTag = [
      hasCh ? (opt.channelFilterLabel || chFilter).replace(/[^A-Za-z0-9]+/g, '_') : '',
      hasSt ? stFilter.replace(/[^A-Za-z0-9]+/g, '_') : '',
    ].filter(Boolean).join('_');
    a.download = `EyeNova_SalesAudit_${fileFilterTag ? `${fileFilterTag}_` : ''}${grouping}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const timeColumns: Column<TimeGroupedRow>[] = [
    {
      key: 'periodLabel',
      header: 'Timeline Period',
      className: 'font-medium text-[#0B1220] whitespace-nowrap',
      render: (r) => <span className="text-xs">{r.periodLabel}</span>,
    },
    {
      key: 'ordersCount',
      header: 'Orders',
      className: 'w-20 text-center font-mono text-xs tabular-nums',
      render: (r) => <span>{r.ordersCount}</span>,
    },
    {
      key: 'revenue',
      header: 'Sold',
      className: 'w-32 text-right font-mono text-xs font-semibold text-[#0B1220] tabular-nums',
      render: (r) => <span>{formatQar(r.revenue)}</span>,
    },
    {
      key: 'cost',
      header: 'Cost (COGS)',
      className: 'w-32 text-right font-mono text-xs text-amber-700 tabular-nums',
      render: (r) => <span>{formatQar(r.cost)}</span>,
    },
    {
      key: 'commission',
      header: 'Commission',
      priority: 'standard',
      className: 'w-28 text-right font-mono text-xs text-orange-600 tabular-nums',
      render: (r) => <span>{r.commission > 0 ? `-${formatQar(r.commission)}` : '0.00'}</span>,
    },
    {
      key: 'profit',
      header: 'Real Profit',
      className: 'w-32 text-right font-mono text-xs font-bold text-emerald-700 tabular-nums',
      render: (r) => <span>{formatQar(r.profit)}</span>,
    },
    {
      key: 'marginPercent',
      header: 'Margin %',
      className: 'w-24 text-right font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums',
      render: (r) => <span>{r.marginPercent.toFixed(1)}%</span>,
    },
  ];

  const orderColumns: Column<OrderLedgerRow>[] = [
    {
      key: 'createdAtDisplay',
      header: 'Date / Time',
      className: 'w-36 font-mono text-[11px] text-slate-500 whitespace-nowrap',
      render: (o) => <span>{o.createdAtDisplay}</span>,
    },
    {
      key: 'orderNumber',
      header: 'Order #',
      className: 'w-32 font-mono text-xs font-bold text-[#0B1220] whitespace-nowrap',
      render: (o) => <span>{o.orderNumber}</span>,
    },
    {
      key: 'channelName',
      header: 'Channel',
      className: 'w-36 text-xs text-slate-700 whitespace-nowrap',
      render: (o) => <span>{o.channelName}</span>,
    },
    {
      key: 'customerName',
      header: 'Customer',
      className: 'min-w-[130px] text-xs text-[#0B1220]',
      render: (o) => <span className="truncate block">{o.customerName}</span>,
    },
    {
      key: 'netSoldQar',
      header: 'Sold',
      className: 'w-28 text-right font-mono text-xs font-semibold tabular-nums',
      render: (o) => <span>{formatQar(o.netSoldQar)}</span>,
    },
    {
      key: 'totalCogsQar',
      header: 'Cost',
      className: 'w-28 text-right font-mono text-xs text-amber-700 tabular-nums',
      render: (o) => <span>{formatQar(o.totalCogsQar)}</span>,
    },
    {
      key: 'commissionQar',
      header: 'Comm',
      priority: 'standard',
      className: 'w-24 text-right font-mono text-xs text-orange-600 tabular-nums',
      render: (o) => <span>{o.commissionQar > 0 ? `-${formatQar(o.commissionQar)}` : '0.00'}</span>,
    },
    {
      key: 'netProfitQar',
      header: 'Real Profit',
      className: 'w-28 text-right font-mono text-xs font-bold text-emerald-700 tabular-nums',
      render: (o) => <span>{formatQar(o.netProfitQar)}</span>,
    },
    {
      key: 'profitMarginPercent',
      header: 'Margin',
      className: 'w-20 text-right font-mono text-xs text-[#1D4ED8] tabular-nums',
      render: (o) => <span>{o.profitMarginPercent.toFixed(1)}%</span>,
    },
  ];

  const sum = report?.summary;
  const trSnap = report?.treasurySnapshot;

  return (
    <Shell
      title="Financial Reports & Real-Time P&L"
      subtitle="True batch COGS margins, aggregator commissions, OPEX income statement & audit exports"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* Controls Toolbar */}
        <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-mono font-semibold text-slate-500 uppercase mr-1">
                Period:
              </span>
              {PERIOD_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreset(p.id)}
                  className={`min-h-[30px] px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    preset === p.id
                      ? 'bg-[#0B1220] text-white'
                      : 'bg-[#F8FAFC] text-slate-600 border border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadReports}
                disabled={loading}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-slate-700 hover:bg-[#F8FAFC] flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={!report}
                className="min-h-[34px] px-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold hover:bg-[#DBEAFE] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download size={12} />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={!report}
                className="min-h-[34px] px-3 rounded-lg bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#131C2E] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileText size={12} />
                <span>Export PDF</span>
              </button>
              <button
                type="button"
                onClick={handleEmailReport}
                disabled={!report || emailingReport}
                className="min-h-[34px] px-3 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Mail size={12} />
                <span>{emailingReport ? 'Emailing...' : 'Email Report'}</span>
              </button>
            </div>
          </div>

          {emailFeedback && (
            <div
              className={`px-3 py-2 rounded-lg border text-xs font-mono ${
                emailFeedback.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {emailFeedback.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0]">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-mono font-semibold text-slate-500 uppercase mr-1">
                Group By:
              </span>
              {GROUPING_OPTIONS.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGrouping(g)}
                  className={`min-h-[28px] px-2.5 py-0.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                    grouping === g
                      ? 'bg-[#1D4ED8] text-white'
                      : 'bg-[#F8FAFC] text-slate-600 border border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                  }`}
                >
                  {g}
                </button>
              ))}
              {report?.rangeLabel && (
                <span className="text-xs font-mono text-slate-500 ml-2">
                  Window: <b>{report.rangeLabel}</b>
                </span>
              )}
            </div>

            {preset === 'CUSTOM' && (
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2 py-1 border border-[#E2E8F0] rounded bg-[#F8FAFC] font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2 py-1 border border-[#E2E8F0] rounded bg-[#F8FAFC] font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            )}
          </div>
        </div>

        {/* 5 Executive KPI Cards */}
        {loading && !report ? (
          <KpiStripSkeleton />
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 sm:gap-3">
            <KpiCard
              label="Total Paid Sales"
              value={formatQar(sum?.grossRevenue || 0)}
              sublabel={`${sum?.periodOrders || 0} completed orders`}
              tone="cobalt"
              icon={<Wallet size={15} />}
            />
            <KpiCard
              label="Wholesale COGS"
              value={formatQar(sum?.totalCost || 0)}
              sublabel="True batch cost basis"
              tone="amber"
              icon={<Package size={15} />}
            />
            <KpiCard
              label="App Commissions"
              value={formatQar(sum?.totalCommission || 0)}
              sublabel="Settled delivery platform fees"
              tone="rose"
              icon={<CreditCard size={15} />}
            />
            <KpiCard
              label="Real Trading Profit"
              value={formatQar(sum?.grossProfit || 0)}
              sublabel={`${(sum?.grossMargin || 0).toFixed(1)}% real gross margin`}
              tone="emerald"
              icon={<TrendingUp size={15} />}
            />
            <KpiCard
              label="Avg Order Basket"
              value={formatQar(sum?.avgBasket || 0)}
              sublabel={`Net Operating: ${formatQar(sum?.netProfit || 0)}`}
              icon={<Receipt size={15} />}
            />
          </div>
        )}

        {/* 5 Tabs Navigation */}
        <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-[#E2E8F0] shadow-2xs overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'TIMELINE', label: `${grouping} Breakdown`, icon: BarChart3 },
              { id: 'PNL', label: 'Real-Time P&L Statement', icon: Scale },
              { id: 'ORDERS', label: `All Orders (${report?.periodOrdersList.length || 0})`, icon: ListChecks },
              { id: 'CHANNELS', label: 'Channels, Tenders & Categories', icon: CreditCard },
              { id: 'PRODUCTS', label: 'Top Products Margin', icon: Package },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
                  activeTab === t.id
                    ? 'bg-[#0B1220] text-white'
                    : 'text-slate-600 hover:bg-[#F8FAFC] hover:text-[#0B1220]'
                }`}
              >
                <Icon size={13} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: Grouped Sales & Profit */}
        {activeTab === 'TIMELINE' && (
          <DataTable
            data={report?.timeGroupedSales || []}
            columns={timeColumns}
            keyExtractor={(r) => r.periodLabel}
            loading={loading}
            emptyTitle="No paid sales in selected period."
            pageSize={25}
          />
        )}

        {/* Tab 2: Real-Time P&L Waterfall + OPEX */}
        {activeTab === 'PNL' && report && sum && (() => {
          const effOpex = includeOpexInPnl ? sum.totalOpex : 0;
          const effRtvLoss = includeRtvLossInPnl ? (sum.totalRtvLoss || 0) : 0;
          const effNetProfit = sum.grossProfit - effOpex - effRtvLoss;
          const effNetMargin = sum.grossRevenue > 0 ? (effNetProfit / sum.grossRevenue) * 100 : 0;
          return (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2">
                <h3 className="font-bold text-[#0B1220]">Income Statement (Real-Time P&amp;L)</h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportPnlOpexPdf}
                    className="px-2.5 py-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-[10px] font-semibold hover:bg-[#DBEAFE] flex items-center gap-1 cursor-pointer"
                    title="Export PDF with Income Statement & OPEX breakdown only"
                  >
                    <FileText size={11} />
                    <span>P&amp;L + OPEX PDF</span>
                  </button>
                  <span className="font-mono text-[11px] text-slate-500">{report.rangeLabel}</span>
                </div>
              </div>

              <div className="space-y-2 font-mono">
                <div className="flex justify-between py-1.5 border-b border-[#E2E8F0]">
                  <span className="font-sans text-slate-700">1. Total Paid Sales Revenue</span>
                  <span className="font-bold text-[#0B1220]">{formatQar(sum.grossRevenue)}</span>
                </div>
                <div className="flex justify-between py-1 text-slate-500 text-[11px] pl-4">
                  <span>In-Store Counter (POS)</span>
                  <span>{formatQar(sum.posRevenue)}</span>
                </div>
                <div className="flex justify-between py-1 text-slate-500 text-[11px] pl-4 border-b border-[#E2E8F0]">
                  <span>Online, Shopify &amp; Delivery Apps</span>
                  <span>{formatQar(sum.shopifyRevenue)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[#E2E8F0] text-amber-800">
                  <span className="font-sans">2. Less: Wholesale Product COGS</span>
                  <span className="font-semibold">-{formatQar(sum.totalCost)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[#E2E8F0] text-orange-700">
                  <span className="font-sans">3. Less: Aggregator Commissions (Settled)</span>
                  <span className="font-semibold">-{formatQar(sum.totalCommission)}</span>
                </div>
                <div className="flex justify-between py-2 bg-[#EFF6FF] px-2.5 rounded-lg border border-[#BFDBFE] font-bold text-[#1D4ED8]">
                  <span className="font-sans">Trading Gross Profit ({sum.grossMargin.toFixed(1)}%)</span>
                  <span>{formatQar(sum.grossProfit)}</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-[#E2E8F0] text-rose-700">
                  <label className="font-sans inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeOpexInPnl}
                      onChange={(e) => setIncludeOpexInPnl(e.target.checked)}
                    />
                    <span className={includeOpexInPnl ? '' : 'line-through opacity-50'}>
                      4. Less: Operating Expenses ({report.periodExpenses.length} OPEX vouchers)
                    </span>
                  </label>
                  <span className={`font-semibold ${includeOpexInPnl ? '' : 'line-through opacity-40'}`}>
                    -{formatQar(sum.totalOpex)}
                  </span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-[#E2E8F0] text-rose-700">
                  <label className="font-sans inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeRtvLossInPnl}
                      onChange={(e) => setIncludeRtvLossInPnl(e.target.checked)}
                    />
                    <span className={includeRtvLossInPnl ? '' : 'line-through opacity-50'}>
                      5. Less: Supplier Return Losses ({sum.rtvLossCount || 0} below-cost RTVs)
                    </span>
                  </label>
                  <span className={`font-semibold ${includeRtvLossInPnl ? '' : 'line-through opacity-40'}`}>
                    -{formatQar(sum.totalRtvLoss || 0)}
                  </span>
                </div>
                <div
                  className={`flex justify-between py-2.5 px-3 rounded-lg border font-bold text-sm ${
                    effNetProfit >= 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <span className="font-sans">
                    Net Operating Profit ({effNetMargin.toFixed(1)}% Margin)
                  </span>
                  <span>{formatQar(effNetProfit)}</span>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
                  <h3 className="font-bold text-[#0B1220]">Live Treasury Balance Check</h3>
                  {trSnap?.isPnlBalanced ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold text-[11px]">
                      <ShieldCheck size={13} /> Balanced
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-rose-700 font-semibold text-[11px]">
                      <AlertTriangle size={13} /> Drift
                    </span>
                  )}
                </div>
                <div className="flex justify-between font-mono">
                  <span className="text-slate-500">Physical Cash Safe</span>
                  <span className="font-semibold text-[#0B1220]">{formatQar(trSnap?.cashBalanceQar || 0)}</span>
                </div>
                <div className="flex justify-between font-mono">
                  <span className="text-slate-500">Corporate Bank</span>
                  <span className="font-semibold text-[#0B1220]">{formatQar(trSnap?.bankBalanceQar || 0)}</span>
                </div>
                <div className="flex justify-between font-mono pt-1.5 border-t border-[#E2E8F0] font-bold text-[#0B1220]">
                  <span>Consolidated Treasury</span>
                  <span>{formatQar(trSnap?.treasuryTotalQar || 0)}</span>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-4 space-y-2 text-xs">
                <h3 className="font-bold text-[#0B1220] border-b border-[#E2E8F0] pb-1.5">
                  OPEX Vouchers in Period ({report.periodExpenses.length})
                </h3>
                <div className="max-h-56 overflow-y-auto divide-y divide-[#E2E8F0]">
                  {report.periodExpenses.length === 0 ? (
                    <p className="text-slate-400 py-4 text-center">No expenses in period.</p>
                  ) : (
                    report.periodExpenses.map((e) => (
                      <div key={e.id} className="py-1.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-[#0B1220] truncate">{e.title}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {e.expenseNumber} · {e.category.replace(/_/g, ' ')}
                          </div>
                        </div>
                        <span className="font-mono font-semibold text-rose-700 shrink-0">
                          -{formatQar(e.amountQar)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
          );
        })()}

        {/* Tab 3: All Orders Ledger */}
        {activeTab === 'ORDERS' && (
          <div className="space-y-3">
            <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-3 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0B1220]">
                Itemized Paid Orders ({report?.periodOrdersList.length || 0})
              </span>
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Search order #, customer, channel..."
                className="px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] w-64 focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <DataTable
              data={report?.periodOrdersList || []}
              columns={orderColumns}
              keyExtractor={(o) => o.id}
              searchQuery={orderSearch}
              searchFields={[
                (o) => o.orderNumber,
                (o) => o.customerName,
                (o) => o.channelName,
                (o) => o.paymentMethod,
              ]}
              pageSize={25}
              emptyTitle="No paid orders matching filter."
            />
          </div>
        )}

        {/* Tab 4: Channels, Payment Tenders & Categories */}
        {activeTab === 'CHANNELS' && report && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2">
                <h3 className="font-bold text-[#0B1220]">
                  Performance by Sales Channel
                </h3>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleExportChannelTendersPdf}
                    className="px-2 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-[10px] font-semibold hover:bg-[#DBEAFE] flex items-center gap-1 cursor-pointer"
                    title="Export detailed PDF containing only Section 3 (Channels) & Section 4 (Payment Tenders)"
                  >
                    <FileText size={11} />
                    <span>Channels &amp; Tenders PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportEachChannelPdfs}
                    className="px-2 py-1 rounded bg-[#0B1220] text-white text-[10px] font-semibold hover:bg-[#131C2E] flex items-center gap-1 cursor-pointer"
                    title="Download one standalone detailed PDF per sales channel"
                  >
                    <Download size={11} />
                    <span>Each Channel PDFs</span>
                  </button>
                </div>
              </div>
              {report.channelBreakdown.map((ch) => (
                <div key={ch.channel} className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
                  <div className="flex justify-between items-center font-semibold text-[#0B1220]">
                    <span>{ch.channelLabel}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono">{ch.count} orders</span>
                      <button
                        type="button"
                        onClick={() => handleExportSingleChannelPdf(ch.channel)}
                        className="px-1.5 py-0.5 rounded border border-[#E2E8F0] bg-white text-[#1D4ED8] text-[10px] font-semibold hover:bg-[#EFF6FF] cursor-pointer"
                        title={`Download ${ch.channelLabel} only PDF`}
                      >
                        PDF
                      </button>
                    </div>
                  </div>
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="text-slate-500">Revenue: {formatQar(ch.total)}</span>
                    <span className="font-bold text-emerald-700">Profit: {formatQar(ch.netProfit)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-4 space-y-2.5 text-xs">
              <h3 className="font-bold text-[#0B1220] border-b border-[#E2E8F0] pb-2">
                Payment Tenders
              </h3>
              {report.paymentBreakdown.map((pm) => (
                <div key={pm.method} className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-[#0B1220]">{pm.method}</div>
                    <div className="text-[11px] font-mono text-slate-500">{pm.count} transactions</div>
                  </div>
                  <span className="font-mono font-bold text-[#0B1220]">{formatQar(pm.total)}</span>
                </div>
              ))}
            </div>

            <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs p-4 space-y-2.5 text-xs">
              <h3 className="font-bold text-[#0B1220] border-b border-[#E2E8F0] pb-2">
                Optical Category Breakdown
              </h3>
              {report.categoryBreakdown.map((cat) => (
                <div key={cat.category} className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
                  <div className="flex justify-between font-semibold text-[#0B1220]">
                    <span>{cat.categoryLabel}</span>
                    <span className="font-mono">{cat.unitsSold} pcs</span>
                  </div>
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="text-slate-500">Sold: {formatQar(cat.revenue)}</span>
                    <span className="font-bold text-[#1D4ED8]">
                      {formatQar(cat.profit)} ({cat.marginPercent.toFixed(1)}%)
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 5: Top Optical Products */}
        {activeTab === 'PRODUCTS' && report && (
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-slate-600 font-semibold border-b border-[#E2E8F0] font-mono text-[10px] uppercase">
                <tr>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3">Brand</th>
                  <th className="py-2.5 px-3 text-center">Units</th>
                  <th className="py-2.5 px-3 text-right">Revenue</th>
                  <th className="py-2.5 px-3 text-right">COGS</th>
                  <th className="py-2.5 px-3 text-right">Real Profit</th>
                  <th className="py-2.5 px-3 text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {report.topProducts.map((p) => (
                  <tr key={`${p.name}-${p.brand}`} className="hover:bg-[#EFF6FF]/65 transition-colors">
                    <td className="py-2.5 px-3 font-medium text-[#0B1220]">{p.name}</td>
                    <td className="py-2.5 px-3 text-slate-600">{p.brand}</td>
                    <td className="py-2.5 px-3 text-center font-mono">{p.qty}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold">{formatQar(p.revenue)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-amber-700">{formatQar(p.cost)}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">{formatQar(p.profit)}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1D4ED8]">{p.marginPercent.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {isCustomPdfOpen && (
        <CustomPdfModal
          key={`${includeOpexInPnl}-${includeRtvLossInPnl}-${isCustomPdfOpen}`}
          open={true}
          onClose={() => setIsCustomPdfOpen(false)}
          initialOptions={pdfOptions}
          channels={report?.channelBreakdown || []}
          onGeneratePdf={handleGenerateCustomPdf}
          onExportCsv={(opts) => {
            setPdfOptions(opts);
            handleExportCustomCsv(opts);
          }}
        />
      )}
    </Shell>
  );
}
