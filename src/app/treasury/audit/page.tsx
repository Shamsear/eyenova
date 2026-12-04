'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/layout/shell';
import { formatQar } from '@/lib/utils';
import type {
  AuditLedgerLineItem,
  FullTreasuryAuditReport,
} from '@/lib/treasury-audit';
import {
  ArrowLeft,
  ArrowUpDown,
  CheckCircle2,
  AlertTriangle,
  Download,
  RefreshCw,
  Search,
  Printer,
  ShieldCheck,
  Loader2,
} from 'lucide-react';

function fmtSigned(n: number): string {
  if (Math.abs(n) < 0.005) return '0.00';
  return `${n > 0 ? '+' : ''}${n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPlain(n: number): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function TreasuryFullAuditPage() {
  const [report, setReport] = useState<FullTreasuryAuditReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [recalculating, setRecalculating] = useState(false);
  const [bannerMsg, setBannerMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Cross-check table filters
  const [search, setSearch] = useState('');
  const [vaultFilter, setVaultFilter] = useState<'ALL' | 'BANK' | 'CASH'>('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortOrder, setSortOrder] = useState<'ASC' | 'DESC'>('ASC');
  const [pageSize, setPageSize] = useState<number>(5000);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/treasury/audit', { cache: 'no-store' });
        const data = await res.json();
        if (!active) return;
        if (!res.ok || data.error) {
          setErrorMsg(data.error || 'Failed to load full treasury audit');
        } else {
          setReport(data as FullTreasuryAuditReport);
        }
      } catch {
        if (active) setErrorMsg('Network error loading treasury audit report');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRecalculateAll = async () => {
    setRecalculating(true);
    setErrorMsg('');
    setBannerMsg('');
    try {
      const res = await fetch('/api/treasury/audit', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) {
        setErrorMsg(data.error || 'Recalculation failed');
        return;
      }
      setReport(data as FullTreasuryAuditReport);
      setBannerMsg(
        `Recalculated all ${data.integrity?.rowCount ?? 0} ledger entries -> Safe: ${formatQar(
          data.treasury?.cashBalanceQar ?? 0
        )}, Bank: ${formatQar(data.treasury?.bankBalanceQar ?? 0)}, Total: ${formatQar(
          data.treasury?.balanceQar ?? 0
        )}`
      );
    } catch {
      setErrorMsg('Network error while recalculating treasury');
    } finally {
      setRecalculating(false);
    }
  };

  const uniqueTypes = useMemo(() => {
    if (!report) return ['ALL'];
    const s = Array.from(new Set(report.entries.map((e) => e.txType))).sort();
    return ['ALL', ...s];
  }, [report]);

  const filteredEntries = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    const list = report.entries.filter((e) => {
      if (vaultFilter === 'BANK' && Math.abs(e.bankDelta) < 0.005) return false;
      if (vaultFilter === 'CASH' && Math.abs(e.cashDelta) < 0.005) return false;
      if (typeFilter !== 'ALL' && e.txType !== typeFilter) return false;
      if (dateFrom && e.rawTimestamp.slice(0, 10) < dateFrom) return false;
      if (dateTo && e.rawTimestamp.slice(0, 10) > dateTo) return false;
      if (q) {
        const hay = `${e.seq} ${e.txType} ${e.referenceId || ''} ${e.operator} ${e.notes} ${e.sourceLabel} ${e.cashDelta} ${e.bankDelta} ${e.balanceAfterQar}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortOrder === 'ASC' ? list : [...list].reverse();
  }, [report, search, vaultFilter, typeFilter, dateFrom, dateTo, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleEntries = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredEntries.slice(start, start + pageSize);
  }, [filteredEntries, safePage, pageSize]);

  const filteredTotals = useMemo(() => {
    return filteredEntries.reduce(
      (acc, e) => {
        acc.cash += e.cashDelta;
        acc.bank += e.bankDelta;
        acc.net += e.netDelta;
        return acc;
      },
      { cash: 0, bank: 0, net: 0 }
    );
  }, [filteredEntries]);

  const handleExportCsv = () => {
    if (!filteredEntries.length) return;
    const headers = [
      'Seq',
      'Timestamp_Qatar',
      'Type',
      'Ref',
      'Channel',
      'Total_Before_QAR',
      'Cash_Delta_QAR',
      'Cash_Vault_After_QAR',
      'Bank_Delta_QAR',
      'Bank_Vault_After_QAR',
      'Total_After_QAR',
      'Cross_Check_Status',
      'Source_Document',
      'Operator',
      'Notes',
    ];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredEntries.map((e: AuditLedgerLineItem) =>
      [
        e.seq,
        e.timestamp,
        e.txType,
        e.referenceId || '',
        e.paymentChannel,
        e.balanceBeforeQar.toFixed(2),
        e.cashDelta.toFixed(2),
        e.cashBalanceAfterQar.toFixed(2),
        e.bankDelta.toFixed(2),
        e.bankBalanceAfterQar.toFixed(2),
        e.balanceAfterQar.toFixed(2),
        e.continuityOk ? e.sourceStatus : `${e.sourceStatus}_JUMP`,
        e.sourceLabel,
        e.operator,
        e.notes,
      ]
        .map(esc)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eyenova-full-treasury-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const integ = report?.integrity;

  return (
    <Shell
      title="Full Treasury Audit & 1-by-1 Cross-Check"
      subtitle="Chronological vault balances, running totals, category breakdown, and source-document verification"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-12">
        {/* Top Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-3 rounded-xl border border-[#E2E8F0] shadow-2xs print:hidden">
          <div className="flex items-center gap-3 flex-wrap">
            <Link
              href="/treasury"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0B1220] px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]"
            >
              <ArrowLeft size={13} />
              <span>Back to Treasury</span>
            </Link>
            {report && (
              <div className="flex items-center gap-2 text-xs">
                {integ?.overallHealthy ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold">
                    <ShieldCheck size={13} />
                    All Cross-Checks Clean (0 Errors)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                    <AlertTriangle size={13} />
                    {report.issues.length} Issue(s) Need Attention
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleRecalculateAll}
              disabled={recalculating || loading}
              className="min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition shadow-2xs"
            >
              <RefreshCw size={13} className={recalculating ? 'animate-spin' : ''} />
              <span>
                {recalculating ? 'Recalculating Everything...' : 'Recalculate All Balances & Re-Audit'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!filteredEntries.length}
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Download size={13} />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={13} />
              <span>Print</span>
            </button>
          </div>
        </div>

        {bannerMsg && (
          <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 size={14} />
            <span>{bannerMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle size={14} />
            <span>{errorMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-xl border border-[#E2E8F0] p-12 flex flex-col items-center justify-center gap-3 text-slate-500 text-xs">
            <Loader2 size={22} className="animate-spin text-[#1D4ED8]" />
            <span>Running full 1-by-1 treasury, PO, expense, and order cross-check...</span>
          </div>
        ) : report && integ ? (
          <>
            {/* Top Balance & Integrity Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="bg-[#0B1220] text-white rounded-xl p-3.5 border border-[#1E293B]">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Corporate Bank Balance
                </div>
                <div className="text-lg font-bold font-mono tabular-nums mt-1">
                  {formatQar(report.treasury.bankBalanceQar)}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Ledger Bank: {formatQar(integ.ledgerBankSum)}
                </div>
              </div>

              <div className="bg-white rounded-xl p-3.5 border border-[#E2E8F0]">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                  Physical Cash Safe
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1">
                  {formatQar(report.treasury.cashBalanceQar)}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Ledger Cash: {formatQar(integ.ledgerCashSum)}
                </div>
              </div>

              <div className="bg-white rounded-xl p-3.5 border border-[#E2E8F0]">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                  Vault Parity & Continuity
                </div>
                <div
                  className={`text-sm font-bold font-mono mt-1.5 ${
                    Math.abs(integ.vaultGapQar) < 0.01 && integ.runningJumpsCount === 0
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }`}
                >
                  Gap: {formatQar(integ.vaultGapQar)} · {integ.runningJumpsCount} jumps
                </div>
                <div className="text-[10px] text-slate-500 mt-1">
                  {integ.rowCount} rows · {integ.tiedTimestampsCount} tied timestamps
                </div>
              </div>

              <div className="bg-white rounded-xl p-3.5 border border-[#E2E8F0]">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                  POs vs Supplier Payments
                </div>
                <div
                  className={`text-sm font-bold font-mono mt-1.5 ${
                    integ.poMismatchCount === 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {formatQar(integ.poPaidTotalQar)}
                </div>
                <div className="text-[10px] text-slate-500 mt-1">
                  SP: {formatQar(integ.supplierPaymentTotalQar)} · Ledger: {formatQar(integ.ledgerPoTotalQar)} (
                  {integ.poMismatchCount} err)
                </div>
              </div>

              <div className="bg-white rounded-xl p-3.5 border border-[#E2E8F0]">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                  Expenses & Orders Check
                </div>
                <div
                  className={`text-sm font-bold font-mono mt-1.5 ${
                    Math.abs(integ.expenseDiffQar) < 0.01 &&
                    integ.orphanSaleCount === 0 &&
                    integ.orderMismatchCount === 0
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }`}
                >
                  Exp: {formatQar(integ.expenseTableTotalQar)}
                </div>
                <div className="text-[10px] text-slate-500 mt-1">
                  Orphans: {integ.orphanSaleCount} · Order diffs: {integ.orderMismatchCount}
                </div>
              </div>
            </div>

            {/* Issues / Alerts Panel (shown whenever any check flags a variance) */}
            {report.issues.length > 0 && (
              <div className="bg-amber-50/70 rounded-xl border border-amber-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-amber-100/70 border-b border-amber-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                    <AlertTriangle size={14} />
                    Detected Cross-Check Flags ({report.issues.length})
                  </span>
                </div>
                <div className="divide-y divide-amber-200/70">
                  {report.issues.map((iss, i) => (
                    <div key={`${iss.referenceId}-${i}`} className="px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-amber-950">[{iss.category}]</span>{' '}
                        <span className="font-semibold text-slate-900">{iss.title}</span>
                        <span className="text-slate-600 ml-2">{iss.detail}</span>
                      </div>
                      {iss.varianceQar !== undefined && (
                        <span className="font-mono font-bold text-rose-700">
                          {fmtSigned(iss.varianceQar)} QAR
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Category Breakdown Table (for instant QNB & Safe cross-check) */}
            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#0B1220]">
                  Category Summary Breakdown ({integ.rowCount} Total Rows)
                </h2>
                <span className="text-[11px] text-slate-500 font-mono">
                  Updated {new Date(report.checkedAt).toLocaleString('en-GB', { timeZone: 'Asia/Qatar' })} QAT
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-[#E2E8F0]">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Transaction Type</th>
                      <th className="text-right px-3 py-2 font-semibold">Rows</th>
                      <th className="text-right px-3 py-2 font-semibold">Cash In (+)</th>
                      <th className="text-right px-3 py-2 font-semibold">Cash Out (−)</th>
                      <th className="text-right px-3 py-2 font-semibold">Net Cash</th>
                      <th className="text-right px-3 py-2 font-semibold">Bank In (+)</th>
                      <th className="text-right px-3 py-2 font-semibold">Bank Out (−)</th>
                      <th className="text-right px-3 py-2 font-semibold">Net Bank</th>
                      <th className="text-right px-3 py-2 font-semibold">Combined Net</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] font-mono tabular-nums">
                    {report.byTypeSummary.map((row) => (
                      <tr key={row.txType} className="hover:bg-[#F8FAFC]">
                        <td className="px-3 py-2 font-semibold text-[#0B1220]">
                          {row.txType}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">{row.rows}</td>
                        <td className="px-3 py-2 text-right text-emerald-700">
                          {row.cashIn > 0 ? `+${fmtPlain(row.cashIn)}` : '0.00'}
                        </td>
                        <td className="px-3 py-2 text-right text-rose-700">
                          {row.cashOut < 0 ? fmtPlain(row.cashOut) : '0.00'}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-[#0B1220]">
                          {fmtSigned(row.netCash)}
                        </td>
                        <td className="px-3 py-2 text-right text-emerald-700">
                          {row.bankIn > 0 ? `+${fmtPlain(row.bankIn)}` : '0.00'}
                        </td>
                        <td className="px-3 py-2 text-right text-rose-700">
                          {row.bankOut < 0 ? fmtPlain(row.bankOut) : '0.00'}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-[#1D4ED8]">
                          {fmtSigned(row.netBank)}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-[#0B1220]">
                          {fmtSigned(row.netTotal)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-[#0B1220] text-white font-bold">
                      <td className="px-3 py-2.5">TOTAL (All Categories)</td>
                      <td className="px-3 py-2.5 text-right">{integ.rowCount}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-300">
                        +{fmtPlain(report.byTypeSummary.reduce((s, r) => s + r.cashIn, 0))}
                      </td>
                      <td className="px-3 py-2.5 text-right text-rose-300">
                        {fmtPlain(report.byTypeSummary.reduce((s, r) => s + r.cashOut, 0))}
                      </td>
                      <td className="px-3 py-2.5 text-right">{fmtPlain(integ.ledgerCashSum)}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-300">
                        +{fmtPlain(report.byTypeSummary.reduce((s, r) => s + r.bankIn, 0))}
                      </td>
                      <td className="px-3 py-2.5 text-right text-rose-300">
                        {fmtPlain(report.byTypeSummary.reduce((s, r) => s + r.bankOut, 0))}
                      </td>
                      <td className="px-3 py-2.5 text-right">{fmtPlain(integ.ledgerBankSum)}</td>
                      <td className="px-3 py-2.5 text-right">{fmtPlain(integ.ledgerTotalSum)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Line-by-Line Chronological Filter Controls */}
            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              <div className="p-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 print:hidden">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search
                      size={13}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Search ref #, order #, PO #, notes, amount..."
                      className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E2E8F0] bg-white w-64 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
                    />
                  </div>

                  <select
                    value={vaultFilter}
                    onChange={(e) => {
                      setVaultFilter(e.target.value as 'ALL' | 'BANK' | 'CASH');
                      setPage(1);
                    }}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F0] bg-white font-medium"
                  >
                    <option value="ALL">All Vaults (Safe + Bank)</option>
                    <option value="BANK">Bank Only</option>
                    <option value="CASH">Cash Safe Only</option>
                  </select>

                  <select
                    value={typeFilter}
                    onChange={(e) => {
                      setTypeFilter(e.target.value);
                      setPage(1);
                    }}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F0] bg-white font-medium"
                  >
                    {uniqueTypes.map((t) => (
                      <option key={t} value={t}>
                        {t === 'ALL' ? 'All Types' : t}
                      </option>
                    ))}
                  </select>

                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(1);
                    }}
                    title="From date"
                    className="px-2 py-1.5 text-xs rounded-lg border border-[#E2E8F0] bg-white"
                  />
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setPage(1);
                    }}
                    title="To date"
                    className="px-2 py-1.5 text-xs rounded-lg border border-[#E2E8F0] bg-white"
                  />

                  <button
                    type="button"
                    onClick={() => setSortOrder((s) => (s === 'ASC' ? 'DESC' : 'ASC'))}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowUpDown size={12} />
                    <span>{sortOrder === 'ASC' ? 'Oldest → Newest (1→N)' : 'Newest → Oldest (N→1)'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2 text-xs font-mono">
                  <span className="text-slate-500">
                    Showing {visibleEntries.length} / {filteredEntries.length} rows
                  </span>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    className="px-2 py-1 rounded border border-[#E2E8F0] bg-white"
                  >
                    <option value={100}>100 rows</option>
                    <option value={250}>250 rows</option>
                    <option value={5000}>All rows</option>
                  </select>
                </div>
              </div>

              {/* Filtered Subset Sum Strip */}
              <div className="px-4 py-2 bg-slate-50 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="font-semibold text-slate-700">
                  Line-by-Line Running Ledger ({filteredEntries.length} entries matching filter)
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <span>
                    Filtered Cash Net:{' '}
                    <b className="text-[#0B1220]">{fmtSigned(filteredTotals.cash)} QAR</b>
                  </span>
                  <span>
                    Filtered Bank Net:{' '}
                    <b className="text-[#1D4ED8]">{fmtSigned(filteredTotals.bank)} QAR</b>
                  </span>
                  <span>
                    Combined Net:{' '}
                    <b className="text-[#0B1220]">{fmtSigned(filteredTotals.net)} QAR</b>
                  </span>
                </div>
              </div>

              {/* Full 1-by-1 Data Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px]">
                  <thead className="bg-[#F8FAFC] text-[10px] uppercase tracking-wider text-slate-500 border-b border-[#E2E8F0]">
                    <tr>
                      <th className="text-left px-2.5 py-2 font-semibold w-10">#</th>
                      <th className="text-left px-2.5 py-2 font-semibold whitespace-nowrap">Date & Time (QAT)</th>
                      <th className="text-left px-2.5 py-2 font-semibold whitespace-nowrap">Type</th>
                      <th className="text-left px-2.5 py-2 font-semibold whitespace-nowrap">Ref #</th>
                      <th className="text-right px-2.5 py-2 font-semibold whitespace-nowrap">Before Total</th>
                      <th className="text-right px-2.5 py-2 font-semibold whitespace-nowrap">Cash Δ</th>
                      <th className="text-right px-2.5 py-2 font-semibold whitespace-nowrap">Safe Vault After</th>
                      <th className="text-right px-2.5 py-2 font-semibold whitespace-nowrap">Bank Δ</th>
                      <th className="text-right px-2.5 py-2 font-semibold whitespace-nowrap">Bank Vault After</th>
                      <th className="text-right px-2.5 py-2 font-semibold whitespace-nowrap">Total After</th>
                      <th className="text-left px-2.5 py-2 font-semibold whitespace-nowrap">Source Check</th>
                      <th className="text-left px-2.5 py-2 font-semibold min-w-[220px]">Operator & Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                    {visibleEntries.map((row) => (
                      <tr
                        key={row.id}
                        className={
                          !row.continuityOk || row.sourceStatus === 'ORPHAN'
                            ? 'bg-rose-50/70 hover:bg-rose-50'
                            : row.sourceStatus === 'WARNING'
                            ? 'bg-amber-50/60 hover:bg-amber-50'
                            : 'hover:bg-[#F8FAFC]'
                        }
                      >
                        <td className="px-2.5 py-2 font-mono text-slate-400">{row.seq}</td>
                        <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                          {row.timestamp}
                        </td>
                        <td className="px-2.5 py-2 font-mono font-semibold text-[#0B1220] whitespace-nowrap">
                          {row.txType}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-slate-700 whitespace-nowrap">
                          {row.referenceId || '—'}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-right text-slate-500 whitespace-nowrap">
                          {fmtPlain(row.balanceBeforeQar)}
                        </td>
                        <td
                          className={`px-2.5 py-2 font-mono text-right font-semibold whitespace-nowrap ${
                            row.cashDelta > 0
                              ? 'text-emerald-700'
                              : row.cashDelta < 0
                              ? 'text-rose-700'
                              : 'text-slate-300'
                          }`}
                        >
                          {fmtSigned(row.cashDelta)}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-right font-semibold text-emerald-800 bg-emerald-50/30 whitespace-nowrap">
                          {fmtPlain(row.cashBalanceAfterQar)}
                        </td>
                        <td
                          className={`px-2.5 py-2 font-mono text-right font-semibold whitespace-nowrap ${
                            row.bankDelta > 0
                              ? 'text-emerald-700'
                              : row.bankDelta < 0
                              ? 'text-rose-700'
                              : 'text-slate-300'
                          }`}
                        >
                          {fmtSigned(row.bankDelta)}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-right font-semibold text-[#1D4ED8] bg-blue-50/30 whitespace-nowrap">
                          {fmtPlain(row.bankBalanceAfterQar)}
                        </td>
                        <td className="px-2.5 py-2 font-mono text-right font-bold text-[#0B1220] bg-slate-50 whitespace-nowrap">
                          {fmtPlain(row.balanceAfterQar)}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-mono ${
                              row.sourceStatus === 'MATCHED'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : row.sourceStatus === 'ORPHAN'
                                ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                : row.sourceStatus === 'WARNING'
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {row.continuityOk ? row.sourceLabel : 'CONTINUITY JUMP'}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-slate-600">
                          <div className="text-[11px] font-medium text-slate-800">{row.operator}</div>
                          <div className="text-[11px] text-slate-500 break-words">{row.notes}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="px-4 py-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between text-xs print:hidden">
                  <span className="font-mono text-slate-500">
                    Page {safePage} of {totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-[#E2E8F0] bg-white disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 rounded border border-[#E2E8F0] bg-white disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </Shell>
  );
}
