'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Shell } from '@/components/layout/shell';
import { useSessionStore } from '@/stores/session-store';
import { formatQatarDateTime } from '@/lib/utils';
import { downloadStockAuditPdf } from '@/lib/inventory-pdf';
import { DataTable, Column } from '@/components/shared/data-table';
import { PageHeader } from '@/components/shared/page-header';
import { KpiCard } from '@/components/ui/kpi-card';
import { TouchStepper } from '@/components/ui/touch-stepper';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import {
  Barcode,
  Save,
  AlertTriangle,
  CheckCircle2,
  Package,
  ClipboardCheck,
  FileText,
  Trash2,
  Download,
  History,
  Plus,
  Loader2,
} from 'lucide-react';

interface AuditItem {
  id: string;
  name: string;
  sku: string;
  barcode?: string;
  systemQty: number;
  countedQty: number;
  delta: number;
  reason: string;
  note: string;
}

interface HistoryItem {
  id: string;
  title: string;
  sku: string;
  systemQty: number;
  countedQty: number;
  deltaQty: number;
  reason: string;
  note: string;
  createdAt: string;
}

const REASON_OPTIONS = [
  { value: 'STOCK_COUNT', label: 'Routine count - verified OK' },
  { value: 'DAMAGED', label: 'Damaged / broken' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'LOST', label: 'Lost / stolen' },
  { value: 'FOUND', label: 'Found - unrecorded stock' },
  { value: 'CORRECTION', label: 'Correction' },
  { value: 'OTHER', label: 'Other' },
];

const VARIANCE_FILTERS = [
  { id: 'ALL', label: 'All Sheet Lines' },
  { id: 'DISCREPANCY', label: 'Discrepancies Only' },
  { id: 'MATCH', label: 'Matched (0 Delta)' },
];

export default function StockCountPage() {
  const { user, isAdmin } = useSessionStore();
  const userIsAdmin = isAdmin();

  const [activeTab, setActiveTab] = useState<'SHEET' | 'HISTORY'>('SHEET');
  const [sheet, setSheet] = useState<AuditItem[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('ALL');
  const [scanInput, setScanInput] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<AuditItem[]>([]);
  const [committing, setCommitting] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; isError?: boolean } | null>(null);

  // Commit confirmation & PIN modal
  const [isCommitModalOpen, setIsCommitModalOpen] = useState(false);
  const [managerPin, setManagerPin] = useState('');
  const [commitError, setCommitError] = useState('');

  const loadMode = useCallback(async (mode: 'STORE' | 'LOW_STOCK') => {
    setLoading(true);
    try {
      const res = await fetch(`/api/stock-count?mode=${mode}`);
      const data = await res.json();
      if (data.sheet) {
        setSheet(data.sheet);
        setFeedback({
          message: `Loaded ${data.sheet.length} ${mode === 'LOW_STOCK' ? 'low-stock' : 'store catalog'} item(s) into audit sheet.`,
        });
      }
    } catch {
      setFeedback({ message: 'Failed to load stock sheet', isError: true });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/stock-count?mode=HISTORY');
      const data = await res.json();
      if (data.history) setHistory(data.history);
    } catch {
      console.error('Failed to load audit history');
    }
  }, []);

  useEffect(() => {
    loadMode('LOW_STOCK');
    loadHistory();
  }, [loadMode, loadHistory]);

  // Live catalog search dropdown for selective adding
  useEffect(() => {
    const q = scanInput.trim();
    if (q.length < 2) {
      setSearchSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stock-count?mode=SEARCH&q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (data.results) {
          setSearchSuggestions(
            data.results.map((r: AuditItem) => ({
              ...r,
              reason: 'STOCK_COUNT',
              note: '',
            }))
          );
        }
      } catch {}
    }, 220);
    return () => clearTimeout(timer);
  }, [scanInput]);

  const addOrIncrementItem = (candidate: AuditItem) => {
    setSheet((prev) => {
      const idx = prev.findIndex((x) => x.id === candidate.id);
      if (idx >= 0) {
        return prev.map((x, i) =>
          i === idx
            ? { ...x, countedQty: x.countedQty + 1, delta: x.countedQty + 1 - x.systemQty }
            : x
        );
      }
      return [{ ...candidate, countedQty: candidate.systemQty, delta: 0 }, ...prev];
    });
    setScanInput('');
    setSearchSuggestions([]);
    setFeedback({ message: `Scanned / added ${candidate.name} (${candidate.sku}).` });
  };

  const handleScanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = scanInput.trim().toLowerCase();
    if (!q) return;

    const existing = sheet.find(
      (i) => i.sku.toLowerCase() === q || (i.barcode || '').toLowerCase() === q
    );
    if (existing) {
      updateLine(existing.id, { countedQty: existing.countedQty + 1 });
      setScanInput('');
      setFeedback({ message: `Incremented ${existing.name} -> ${existing.countedQty + 1}` });
      return;
    }

    if (searchSuggestions.length > 0) {
      addOrIncrementItem(searchSuggestions[0]);
      return;
    }

    const res = await fetch(`/api/stock-count?mode=SEARCH&q=${encodeURIComponent(scanInput.trim())}`);
    const data = await res.json();
    if (data.results && data.results.length > 0) {
      addOrIncrementItem({ ...data.results[0], reason: 'STOCK_COUNT', note: '' });
    } else {
      setFeedback({ message: `No product found matching '${scanInput.trim()}'.`, isError: true });
    }
  };

  const updateLine = (
    id: string,
    patch: Partial<{ countedQty: number; reason: string; note: string }>
  ) => {
    setSheet((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextQty =
          patch.countedQty !== undefined ? Math.max(0, patch.countedQty) : item.countedQty;
        return {
          ...item,
          ...patch,
          countedQty: nextQty,
          delta: nextQty - item.systemQty,
        };
      })
    );
  };

  const removeLine = (id: string) => {
    setSheet((prev) => prev.filter((item) => item.id !== id));
  };

  const commitSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sheet.length === 0) return;

    setCommitting(true);
    setCommitError('');
    try {
      const res = await fetch('/api/stock-count', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adjustments: sheet.map((i) => ({
            id: i.id,
            name: i.name,
            countedQty: i.countedQty,
            reason: i.reason,
            note: i.note,
          })),
          managerPin: managerPin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setCommitError(data.error || 'Failed to commit stock audit');
        return;
      }

      setIsCommitModalOpen(false);
      setManagerPin('');
      setFeedback({ message: data.message || 'Stock audit committed successfully.' });
      setSheet((prev) =>
        prev.map((x) => ({ ...x, systemQty: x.countedQty, delta: 0 }))
      );
      await loadHistory();
    } catch {
      setCommitError('Network error committing reconciliation.');
    } finally {
      setCommitting(false);
    }
  };

  const discrepancies = useMemo(() => sheet.filter((i) => i.delta !== 0), [sheet]);
  const netVariance = useMemo(() => sheet.reduce((s, i) => s + i.delta, 0), [sheet]);

  const columns: Column<AuditItem>[] = [
    {
      key: 'name',
      header: 'SKU & Product',
      className: 'min-w-[180px]',
      render: (item) => (
        <div>
          <div className="font-medium text-xs text-[#0B1220] truncate max-w-[230px]">
            {item.name}
          </div>
          <div className="font-mono text-[10px] text-slate-500">{item.sku}</div>
        </div>
      ),
    },
    {
      key: 'systemQty',
      header: 'System Qty',
      align: 'center',
      render: (item) => <span className="font-mono text-xs">{item.systemQty}</span>,
    },
    {
      key: 'countedQty',
      header: 'Counted',
      align: 'center',
      render: (item) => (
        <TouchStepper
          value={item.countedQty}
          size="compact"
          disableDecrement={item.countedQty <= 0}
          onDecrement={() => updateLine(item.id, { countedQty: item.countedQty - 1 })}
          onIncrement={() => updateLine(item.id, { countedQty: item.countedQty + 1 })}
        />
      ),
    },
    {
      key: 'delta',
      header: 'Delta',
      align: 'right',
      render: (item) => (
        <span
          className={`font-mono font-bold text-xs tabular-nums ${
            item.delta === 0
              ? 'text-slate-400'
              : item.delta > 0
              ? 'text-emerald-700'
              : 'text-rose-700'
          }`}
        >
          {item.delta === 0 ? 'Match' : item.delta > 0 ? `+${item.delta}` : item.delta}
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      priority: 'standard',
      render: (item) => (
        <select
          value={item.reason}
          onChange={(e) => updateLine(item.id, { reason: e.target.value })}
          className="px-2 py-1 text-[11px] border border-[#E2E8F0] rounded bg-[#F8FAFC] text-[#0B1220] max-w-[155px] focus:border-[#1D4ED8] focus:outline-none"
        >
          {REASON_OPTIONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: 'note',
      header: 'Audit Note',
      priority: 'wide',
      render: (item) => (
        <input
          type="text"
          value={item.note}
          onChange={(e) => updateLine(item.id, { note: e.target.value })}
          placeholder="Remark..."
          className="px-2 py-1 text-[11px] border border-[#E2E8F0] rounded bg-[#F8FAFC] text-[#0B1220] w-36 focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
        />
      ),
    },
    {
      key: 'remove',
      header: '',
      align: 'right',
      render: (item) => (
        <button
          type="button"
          onClick={() => removeLine(item.id)}
          title="Remove line from count sheet"
          className="p-1.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
        >
          <Trash2 size={13} />
        </button>
      ),
    },
  ];

  return (
    <Shell
      title="Physical Stock Audit & Variance Reconciliation"
      subtitle="Selective barcode scan, per-line audit reasons, PIN approval & permanent adjustment history"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          <KpiCard label="Sheet Count Lines" value={`${sheet.length} SKUs`} icon={<Package size={15} />} />
          <KpiCard
            label="Matched Lines"
            value={`${sheet.length - discrepancies.length} OK`}
            tone="emerald"
            icon={<CheckCircle2 size={15} />}
          />
          <KpiCard
            label="Variances Detected"
            value={`${discrepancies.length} Items`}
            tone={discrepancies.length > 0 ? 'amber' : 'default'}
            icon={<AlertTriangle size={15} />}
          />
          <KpiCard
            label="Net Unit Variance"
            value={netVariance > 0 ? `+${netVariance}` : `${netVariance}`}
            tone={netVariance === 0 ? 'default' : netVariance > 0 ? 'cobalt' : 'rose'}
            icon={<ClipboardCheck size={15} />}
          />
        </div>

        {/* Mode Switch & Quick Load Toolbar */}
        <div className="bg-white p-2.5 rounded-xl border border-[#E2E8F0] shadow-2xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('SHEET')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition ${
                activeTab === 'SHEET'
                  ? 'bg-[#0B1220] text-white'
                  : 'text-slate-600 hover:bg-[#F8FAFC]'
              }`}
            >
              Active Count Sheet ({sheet.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('HISTORY');
                loadHistory();
              }}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                activeTab === 'HISTORY'
                  ? 'bg-[#0B1220] text-white'
                  : 'text-slate-600 hover:bg-[#F8FAFC]'
              }`}
            >
              <History size={13} />
              <span>Adjustment History ({history.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => loadMode('LOW_STOCK')}
              className="min-h-[32px] px-2.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Download size={12} />
              <span>Load Low Stock</span>
            </button>
            <button
              type="button"
              onClick={() => loadMode('STORE')}
              className="min-h-[32px] px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-slate-700 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] font-semibold flex items-center gap-1 cursor-pointer transition"
            >
              <Download size={12} />
              <span>Load All Catalog</span>
            </button>
            <button
              type="button"
              onClick={() => setSheet([])}
              className="min-h-[32px] px-2.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold cursor-pointer"
            >
              Clear Sheet
            </button>
            <button
              type="button"
              onClick={() =>
                downloadStockAuditPdf(sheet, { operatorName: user?.fullName || 'Auditor' })
              }
              disabled={sheet.length === 0}
              className="min-h-[32px] px-2.5 rounded-lg border border-[#E2E8F0] bg-white text-slate-700 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <FileText size={12} className="text-[#1D4ED8]" />
              <span>Audit PDF</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 ${
              feedback.isError
                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            <span>{feedback.message}</span>
            <button type="button" onClick={() => setFeedback(null)} className="underline">
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'SHEET' ? (
          <>
            {/* Barcode / Search Scanner */}
            <div className="relative bg-white p-2.5 rounded-xl border border-[#E2E8F0] shadow-2xs flex items-center gap-2">
              <form onSubmit={handleScanSubmit} className="flex items-center gap-2 flex-1">
                <div className="relative flex-1 max-w-md">
                  <Barcode
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    placeholder="Scan barcode or type product name / SKU to add or +1..."
                    className="w-full min-h-[36px] pl-8 pr-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-xs font-mono focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[36px] px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                >
                  <Plus size={13} />
                  <span>Add / +1</span>
                </button>
              </form>

              {searchSuggestions.length > 0 && (
                <div className="absolute left-2.5 top-14 z-30 w-96 max-h-60 overflow-y-auto bg-white border border-[#E2E8F0] rounded-xl shadow-lg divide-y divide-[#E2E8F0] text-xs">
                  {searchSuggestions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => addOrIncrementItem(s)}
                      className="w-full text-left px-3 py-2 hover:bg-[#EFF6FF] flex items-center justify-between cursor-pointer"
                    >
                      <span className="font-medium text-[#0B1220] truncate">{s.name}</span>
                      <span className="font-mono text-[10px] text-slate-500 ml-2 shrink-0">
                        {s.sku} ({s.systemQty})
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <PageHeader
              title="Count Verification Sheet"
              subtitle={`${sheet.length} Lines`}
              searchQuery={search}
              onSearchChange={setSearch}
              searchPlaceholder="Filter count sheet..."
              filters={VARIANCE_FILTERS}
              activeFilter={selectedFilter}
              onFilterChange={setSelectedFilter}
              primaryAction={{
                label: 'Commit Audit',
                onClick: () => {
                  setCommitError('');
                  setManagerPin('');
                  setIsCommitModalOpen(true);
                },
                icon: Save,
              }}
            />

            <DataTable
              data={sheet}
              columns={columns}
              keyExtractor={(item) => item.id}
              loading={loading}
              searchQuery={search}
              searchFields={[(item) => item.sku, (item) => item.name]}
              filterFn={(item) => {
                if (selectedFilter === 'DISCREPANCY') return item.delta !== 0;
                if (selectedFilter === 'MATCH') return item.delta === 0;
                return true;
              }}
              pageSize={15}
              pageSizeOptions={[10, 25, 50, 100]}
              renderCard={(item) => (
                <>
                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#E2E8F0]">
                    <span className="font-mono font-semibold text-xs text-[#0B1220] truncate">
                      {item.sku}
                    </span>
                    <span
                      className={`font-mono font-bold text-xs ${
                        item.delta === 0
                          ? 'text-slate-400'
                          : item.delta > 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {item.delta === 0 ? 'Match' : item.delta > 0 ? `+${item.delta}` : item.delta}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-[#0B1220] truncate">{item.name}</div>
                  <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                    <span className="font-mono text-slate-500">Sys: {item.systemQty}</span>
                    <TouchStepper
                      value={item.countedQty}
                      size="touch"
                      disableDecrement={item.countedQty <= 0}
                      onDecrement={() => updateLine(item.id, { countedQty: item.countedQty - 1 })}
                      onIncrement={() => updateLine(item.id, { countedQty: item.countedQty + 1 })}
                    />
                  </div>
                </>
              )}
            />
          </>
        ) : (
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-slate-600 font-semibold border-b border-[#E2E8F0] font-mono text-[10px] uppercase">
                <tr>
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3">SKU</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3 text-center">Sys</th>
                  <th className="py-2.5 px-3 text-center">Counted</th>
                  <th className="py-2.5 px-3 text-center">Delta</th>
                  <th className="py-2.5 px-3">Reason</th>
                  <th className="py-2.5 px-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-[#EFF6FF]/65 transition-colors">
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {formatQatarDateTime(h.createdAt)}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-700">{h.sku}</td>
                    <td className="py-2 px-3 font-medium text-[#0B1220]">{h.title}</td>
                    <td className="py-2 px-3 text-center font-mono">{h.systemQty}</td>
                    <td className="py-2 px-3 text-center font-mono">{h.countedQty}</td>
                    <td
                      className={`py-2 px-3 text-center font-mono font-bold ${
                        h.deltaQty === 0
                          ? 'text-slate-400'
                          : h.deltaQty > 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {h.deltaQty > 0 ? `+${h.deltaQty}` : h.deltaQty}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px]">{h.reason}</td>
                    <td className="py-2 px-3 text-slate-500 text-[11px] truncate max-w-[220px]">
                      {h.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Commit Confirmation & Manager PIN Modal */}
      <ResponsiveDialog
        open={isCommitModalOpen}
        onClose={() => setIsCommitModalOpen(false)}
        maxWidthClass="sm:max-w-sm"
        icon={<Save size={16} className="text-[#1D4ED8]" />}
        title="Commit Physical Stock Audit?"
        subtitle={`Reconcile ${sheet.length} line(s) (${discrepancies.length} variance adjustments)`}
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={commitSheet} className="space-y-3 text-xs">
          {commitError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg font-mono">
              {commitError}
            </div>
          )}

          <p className="text-slate-700">
            All <b>{sheet.length}</b> counted items (including matched 0-delta verifications) will be
            permanently logged in <b>StockAdjustment</b>, and <b>{discrepancies.length}</b> stock
            balances will be updated transactionally.
          </p>

          {!userIsAdmin && (
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Manager / Admin PIN Override *
              </label>
              <input
                type="password"
                required
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value)}
                placeholder="Enter Admin PIN to authorize"
                className="w-full min-h-[38px] px-3 bg-amber-50 border border-amber-200 rounded-lg font-mono text-[#0B1220]"
              />
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsCommitModalOpen(false)}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={committing || sheet.length === 0}
              className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {committing ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              <span>Apply Count</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>
    </Shell>
  );
}
