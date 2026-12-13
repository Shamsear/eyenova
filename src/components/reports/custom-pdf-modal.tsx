'use client';

import React, { useState } from 'react';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import {
  DEFAULT_REPORTS_PDF_OPTIONS,
  REPORT_STATUS_CHOICES,
  type ReportsPdfOptions,
} from '@/lib/reports-pdf';
import { FileText, Download } from 'lucide-react';

interface ChannelChoice {
  channel: string;
  channelLabel: string;
}

interface CustomPdfModalProps {
  open: boolean;
  onClose: () => void;
  initialOptions: ReportsPdfOptions;
  channels: ChannelChoice[];
  onGeneratePdf: (opts: ReportsPdfOptions) => void;
  onExportCsv: (opts: ReportsPdfOptions) => void;
}

export function CustomPdfModal({
  open,
  onClose,
  initialOptions,
  channels,
  onGeneratePdf,
  onExportCsv,
}: CustomPdfModalProps) {
  const [opts, setOpts] = useState<ReportsPdfOptions>(initialOptions);

  const toggle = (key: keyof ReportsPdfOptions) => {
    setOpts((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isolate = (section: 'TIMELINE' | 'ORDERS' | 'CHANNELS' | 'PAYMENTS' | 'PNL', alsoSummary = false) => {
    setOpts((prev) => ({
      ...prev,
      includeSummaryCards: alsoSummary,
      includeTimelineBreakdown: section === 'TIMELINE',
      includeOrdersLedger: section === 'ORDERS',
      includeChannelsSummary: section === 'CHANNELS',
      includePaymentsSummary: section === 'PAYMENTS' || section === 'CHANNELS',
      includePnlAndOpex: section === 'PNL',
      reportTitle:
        section === 'PNL'
          ? 'P&L & OPEX BREAKDOWN REPORT'
          : section === 'ORDERS'
          ? 'SALES ORDERS LEDGER REPORT'
          : section === 'CHANNELS'
          ? 'CHANNELS & PAYMENT TENDERS SUMMARY'
          : section === 'PAYMENTS'
          ? 'PAYMENT TENDERS SUMMARY'
          : '',
    }));
  };

  const handleThisChannelOnlyPdf = () => {
    const ch = (opts.channelFilter || 'ALL').toUpperCase();
    const st = (opts.statusFilter || 'ALL').toUpperCase();
    const hasCh = Boolean(ch && ch !== 'ALL');
    const hasSt = Boolean(st && st !== 'ALL');
    if (!hasCh && !hasSt) return;
    const chLabel = opts.channelFilterLabel || ch;
    const stLabel = opts.statusFilterLabel || st;
    const title =
      hasCh && hasSt
        ? `${chLabel.toUpperCase()} (${stLabel.toUpperCase()}) — FILTERED REPORT`
        : hasCh
        ? `${chLabel.toUpperCase()} — CHANNEL ONLY REPORT`
        : `${stLabel.toUpperCase()} — STATUS AUDIT REPORT`;
    const next: ReportsPdfOptions = {
      ...opts,
      includeSummaryCards: true,
      includeTimelineBreakdown: false,
      includeOrdersLedger: true,
      includeChannelsSummary: true,
      includePaymentsSummary: false,
      includePnlAndOpex: false,
      colOrderChannel: !hasCh,
      colOrderStatus: true,
      reportTitle: title,
    };
    onGeneratePdf(next);
    onClose();
  };

  const selectAll = () => {
    setOpts((prev) => ({
      ...prev,
      includeSummaryCards: true,
      includeTimelineBreakdown: true,
      includeOrdersLedger: true,
      includeChannelsSummary: true,
      includePaymentsSummary: true,
      includePnlAndOpex: true,
      includeSignOff: true,
      reportTitle: '',
    }));
  };

  const hasAny =
    opts.includeSummaryCards ||
    opts.includeTimelineBreakdown ||
    opts.includeOrdersLedger ||
    opts.includeChannelsSummary ||
    opts.includePaymentsSummary ||
    opts.includePnlAndOpex;

  const isFiltered =
    Boolean(opts.channelFilter && opts.channelFilter !== 'ALL') ||
    Boolean(opts.statusFilter && opts.statusFilter !== 'ALL');

  return (
    <ResponsiveDialog
      open={open}
      onClose={onClose}
      title="Custom Report & Section Builder"
      subtitle="Filter by Sales Channel or Settlement Status, and pick only needed sections & columns"
      maxWidthClass="sm:max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
          >
            Cancel
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasAny}
              onClick={() => {
                onExportCsv(opts);
                onClose();
              }}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold hover:bg-blue-100 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
            >
              <Download size={13} />
              <span>Export Selected CSV</span>
            </button>
            <button
              type="button"
              disabled={!hasAny}
              onClick={() => {
                onGeneratePdf(opts);
                onClose();
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
            >
              <FileText size={13} />
              <span>Generate PDF</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="p-4 space-y-3 text-xs">
        {/* Sales Channel & Settlement Status Filter */}
        <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-[#EFF6FF]/60 border border-[#BFDBFE]">
          <div className="flex items-center gap-1.5 flex-1 min-w-[175px]">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#1E40AF] font-bold shrink-0">
              Channel:
            </span>
            <select
              value={opts.channelFilter || 'ALL'}
              onChange={(e) => {
                const key = e.target.value;
                const match = channels.find((c) => c.channel === key);
                setOpts((prev) => ({
                  ...prev,
                  channelFilter: key,
                  channelFilterLabel: key === 'ALL' ? 'All Sales Channels' : (match?.channelLabel || key),
                }));
              }}
              className="flex-1 h-8 px-2 rounded-lg border border-blue-200 bg-white text-xs font-semibold text-[#0B1220] focus:outline-hidden focus:border-[#1D4ED8]"
            >
              <option value="ALL">All Sales Channels</option>
              {channels.map((ch) => (
                <option key={ch.channel} value={ch.channel}>
                  {ch.channelLabel}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5 flex-1 min-w-[175px]">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#1E40AF] font-bold shrink-0">
              Status:
            </span>
            <select
              value={opts.statusFilter || 'ALL'}
              onChange={(e) => {
                const key = e.target.value;
                const match = REPORT_STATUS_CHOICES.find((s) => s.key === key);
                setOpts((prev) => ({
                  ...prev,
                  statusFilter: key,
                  statusFilterLabel: match?.label || 'All Statuses',
                  colOrderStatus: key !== 'ALL' ? true : prev.colOrderStatus,
                }));
              }}
              className="flex-1 h-8 px-2 rounded-lg border border-blue-200 bg-white text-xs font-semibold text-[#0B1220] focus:outline-hidden focus:border-[#1D4ED8]"
            >
              {REPORT_STATUS_CHOICES.map((st) => (
                <option key={st.key} value={st.key}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={!isFiltered}
            onClick={handleThisChannelOnlyPdf}
            className="h-8 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer shrink-0"
            title="Export PDF containing only the selected channel and/or status"
          >
            Filtered PDF Only
          </button>
        </div>

        {/* Quick Presets */}
        <div className="flex flex-wrap items-center gap-1.5 pb-2.5 border-b border-[#E2E8F0]">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 font-bold mr-1">
            Presets:
          </span>
          <button
            type="button"
            onClick={selectAll}
            className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-slate-100 font-semibold cursor-pointer"
          >
            All Sections
          </button>
          <button
            type="button"
            onClick={() => isolate('TIMELINE', true)}
            className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-slate-100 font-semibold cursor-pointer"
          >
            Timeline Only
          </button>
          <button
            type="button"
            onClick={() => isolate('ORDERS')}
            className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-slate-100 font-semibold cursor-pointer"
          >
            Orders Only
          </button>
          <button
            type="button"
            onClick={() => isolate('CHANNELS')}
            className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-slate-100 font-semibold cursor-pointer"
          >
            Channels &amp; Tenders
          </button>
          <button
            type="button"
            onClick={() => isolate('PNL')}
            className="px-2.5 py-1 rounded-lg bg-[#EFF6FF] border border-blue-200 text-[#1D4ED8] hover:bg-blue-100 font-bold cursor-pointer"
          >
            P&amp;L &amp; OPEX Only
          </button>
        </div>

        {/* Global options */}
        <div className="flex flex-wrap gap-4 p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
          <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
            <input type="checkbox" checked={opts.includeSummaryCards} onChange={() => toggle('includeSummaryCards')} />
            <span>KPI Summary Cards</span>
          </label>
          <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
            <input type="checkbox" checked={opts.includeSignOff} onChange={() => toggle('includeSignOff')} />
            <span>Sign-off Block</span>
          </label>
          <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
            <input type="checkbox" checked={Boolean(opts.landscape)} onChange={() => toggle('landscape')} />
            <span>Landscape A4</span>
          </label>
        </div>

        {/* 1. Timeline Breakdown */}
        <div className="p-3 rounded-xl border border-[#E2E8F0] space-y-2">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 font-bold text-[#0B1220] cursor-pointer">
              <input type="checkbox" checked={opts.includeTimelineBreakdown} onChange={() => toggle('includeTimelineBreakdown')} />
              <span>1. Timeline Breakdown (Daily / Weekly / Monthly / Yearly)</span>
            </label>
            <button
              type="button"
              onClick={() => isolate('TIMELINE')}
              className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[10px] font-semibold hover:bg-[#F8FAFC] cursor-pointer"
            >
              This Section Only
            </button>
          </div>
          {opts.includeTimelineBreakdown && (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pl-5 text-[11px] text-slate-700">
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colTimelineOrders} onChange={() => toggle('colTimelineOrders')} />
                <span>Orders</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colTimelineSold} onChange={() => toggle('colTimelineSold')} />
                <span>Sold</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colTimelineCost} onChange={() => toggle('colTimelineCost')} />
                <span>Cost</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colTimelineComm} onChange={() => toggle('colTimelineComm')} />
                <span>Commission</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colTimelineProfit} onChange={() => toggle('colTimelineProfit')} />
                <span>Profit</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colTimelineMargin} onChange={() => toggle('colTimelineMargin')} />
                <span>Margin %</span>
              </label>
            </div>
          )}
        </div>

        {/* 2. Orders Ledger */}
        <div className="p-3 rounded-xl border border-[#E2E8F0] space-y-2">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 font-bold text-[#0B1220] cursor-pointer">
              <input type="checkbox" checked={opts.includeOrdersLedger} onChange={() => toggle('includeOrdersLedger')} />
              <span>2. Complete Sales Orders Ledger</span>
            </label>
            <button
              type="button"
              onClick={() => isolate('ORDERS')}
              className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[10px] font-semibold hover:bg-[#F8FAFC] cursor-pointer"
            >
              This Section Only
            </button>
          </div>
          {opts.includeOrdersLedger && (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pl-5 text-[11px] text-slate-700">
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderDate} onChange={() => toggle('colOrderDate')} />
                <span>Date / Time</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderChannel} onChange={() => toggle('colOrderChannel')} />
                <span>Channel</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderCustomer} onChange={() => toggle('colOrderCustomer')} />
                <span>Customer</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderStatus} onChange={() => toggle('colOrderStatus')} />
                <span>Settle Status</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderSold} onChange={() => toggle('colOrderSold')} />
                <span>Sold</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderCost} onChange={() => toggle('colOrderCost')} />
                <span>Cost</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderComm} onChange={() => toggle('colOrderComm')} />
                <span>Commission</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderProfit} onChange={() => toggle('colOrderProfit')} />
                <span>Profit</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colOrderMargin} onChange={() => toggle('colOrderMargin')} />
                <span>Margin %</span>
              </label>
            </div>
          )}
        </div>

        {/* 3. Sales Channels (Full Cost, Commission, Profit & Margin) */}
        <div className="p-3 rounded-xl border border-[#E2E8F0] space-y-2">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 font-bold text-[#0B1220] cursor-pointer">
              <input type="checkbox" checked={opts.includeChannelsSummary} onChange={() => toggle('includeChannelsSummary')} />
              <span>3. Performance by Sales Channel (Cost, Commission, Profit &amp; Margin)</span>
            </label>
            <button
              type="button"
              onClick={() => isolate('CHANNELS')}
              className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[10px] font-semibold hover:bg-[#F8FAFC] cursor-pointer"
            >
              Only
            </button>
          </div>
          {opts.includeChannelsSummary && (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pl-5 text-[11px] text-slate-700">
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colChannelOrders} onChange={() => toggle('colChannelOrders')} />
                <span>Orders</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colChannelSettled} onChange={() => toggle('colChannelSettled')} />
                <span>Settled / Pend</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colChannelSold} onChange={() => toggle('colChannelSold')} />
                <span>Sold</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colChannelCost} onChange={() => toggle('colChannelCost')} />
                <span>Cost (COGS)</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colChannelComm} onChange={() => toggle('colChannelComm')} />
                <span>Commission</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colChannelProfit} onChange={() => toggle('colChannelProfit')} />
                <span>Net Profit</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colChannelMargin} onChange={() => toggle('colChannelMargin')} />
                <span>Margin %</span>
              </label>
            </div>
          )}
        </div>

        {/* 4. Payment Tenders */}
        <div className="p-3 rounded-xl border border-[#E2E8F0] space-y-2">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 font-bold text-[#0B1220] cursor-pointer">
              <input type="checkbox" checked={opts.includePaymentsSummary} onChange={() => toggle('includePaymentsSummary')} />
              <span>4. Payment Tenders</span>
            </label>
            <button
              type="button"
              onClick={() => isolate('PAYMENTS')}
              className="px-2 py-0.5 rounded border border-[#E2E8F0] text-[10px] font-semibold hover:bg-[#F8FAFC] cursor-pointer"
            >
              Only
            </button>
          </div>
          {opts.includePaymentsSummary && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 pl-5 text-[11px] text-slate-700">
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colPaymentCount} onChange={() => toggle('colPaymentCount')} />
                <span>Tx Count</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={opts.colPaymentTotal} onChange={() => toggle('colPaymentTotal')} />
                <span>Total (QAR)</span>
              </label>
            </div>
          )}
        </div>

        {/* 5. Income Statement & OPEX */}
        <div className="p-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/40 space-y-2">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 font-bold text-[#1E40AF] cursor-pointer">
              <input type="checkbox" checked={opts.includePnlAndOpex} onChange={() => toggle('includePnlAndOpex')} />
              <span>5. Income Statement (P&amp;L) &amp; OPEX Breakdown</span>
            </label>
            <button
              type="button"
              onClick={() => isolate('PNL')}
              className="px-2 py-0.5 rounded border border-blue-300 bg-white text-[#1D4ED8] text-[10px] font-bold hover:bg-blue-50 cursor-pointer"
            >
              This Section Only
            </button>
          </div>
          {opts.includePnlAndOpex && (
            <div className="space-y-1.5 pl-5 text-[11px] text-slate-700">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={opts.includePnlCogs} onChange={() => toggle('includePnlCogs')} />
                  <span>COGS</span>
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={opts.includePnlCommissions} onChange={() => toggle('includePnlCommissions')} />
                  <span>Commissions</span>
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={opts.includePnlOpex} onChange={() => toggle('includePnlOpex')} />
                  <span>OPEX Line</span>
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={opts.includePnlRtvLoss} onChange={() => toggle('includePnlRtvLoss')} />
                  <span>Supplier Return Losses (RTV)</span>
                </label>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <label className="inline-flex items-center gap-1 font-semibold cursor-pointer">
                  <input type="checkbox" checked={opts.includeOpexCategorySummary} onChange={() => toggle('includeOpexCategorySummary')} />
                  <span>OPEX Category Totals</span>
                </label>
                <label className="inline-flex items-center gap-1 font-semibold cursor-pointer">
                  <input type="checkbox" checked={opts.includeOpexVouchersTable} onChange={() => toggle('includeOpexVouchersTable')} />
                  <span>Itemized OPEX Vouchers</span>
                </label>
              </div>
              {opts.includeOpexVouchersTable && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5 text-[10.5px] text-slate-600">
                  <span className="font-semibold">Voucher Cols:</span>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={opts.colOpexDate} onChange={() => toggle('colOpexDate')} />
                    <span>Date</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={opts.colOpexRef} onChange={() => toggle('colOpexRef')} />
                    <span>Ref #</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={opts.colOpexCategory} onChange={() => toggle('colOpexCategory')} />
                    <span>Category</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={opts.colOpexSource} onChange={() => toggle('colOpexSource')} />
                    <span>Source</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={opts.colOpexAmount} onChange={() => toggle('colOpexAmount')} />
                    <span>Amount</span>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </ResponsiveDialog>
  );
}

export { DEFAULT_REPORTS_PDF_OPTIONS };
