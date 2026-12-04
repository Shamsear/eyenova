'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/layout/shell';
import { useSessionStore } from '@/stores/session-store';
import { formatQar } from '@/lib/utils';
import { DataTable, Column } from '@/components/shared/data-table';
import { PageHeader } from '@/components/shared/page-header';
import {
  Landmark,
  Plus,
  Check,
  Loader2,
  Banknote,
  Building2,
  ArrowLeftRight,
  Monitor,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  ClipboardCheck,
} from 'lucide-react';
import { KpiCard } from '@/components/ui/kpi-card';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';

interface AuditMovement {
  id: string;
  timestamp: string;
  type: string;
  channel: string;
  amount: number;
  direction: 'IN' | 'OUT' | 'TRANSFER';
  balanceAfterQar: number;
  cashBalanceAfterQar: number;
  bankBalanceAfterQar: number;
  referenceId?: string | null;
  operator: string;
  notes: string;
}

interface TreasuryState {
  cashBalanceQar: number;
  bankBalanceQar: number;
  balanceQar: number;
  drawerCashQar: number;
  drawerCashierName: string;
  hasActiveDrawerShift: boolean;
  grandTotalLiquidQar: number;
  isBalanced: boolean;
  canViewBank: boolean;
}

interface SupplyContact {
  id: string;
  name: string;
  phone: string;
  role: string;
}

const CHANNEL_FILTERS = [
  { id: 'ALL', label: 'All Entries' },
  { id: 'CASH', label: 'Physical Cash' },
  { id: 'BANK', label: 'Bank Account' },
  { id: 'TRANSFER', label: 'Transfers' },
];

export default function TreasuryPage() {
  const { user } = useSessionStore();
  const [treasury, setTreasury] = useState<TreasuryState>({
    cashBalanceQar: 0,
    bankBalanceQar: 0,
    balanceQar: 0,
    drawerCashQar: 0,
    drawerCashierName: 'No Active Shift',
    hasActiveDrawerShift: false,
    grandTotalLiquidQar: 0,
    isBalanced: true,
    canViewBank: true,
  });
  const [contacts, setContacts] = useState<SupplyContact[]>([]);
  const [auditLog, setAuditLog] = useState<AuditMovement[]>([]);
  const [activeChannel, setActiveChannel] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Top-up modal
  const [isTopUpOpen, setIsTopUpOpen] = useState(false);
  const [topUpChannel, setTopUpChannel] = useState<'CASH' | 'BANK' | 'SPLIT'>('BANK');
  const [topUpAmount, setTopUpAmount] = useState('');
  const [topUpCashPart, setTopUpCashPart] = useState('');
  const [topUpBankPart, setTopUpBankPart] = useState('');
  const [topUpNotes, setTopUpNotes] = useState('Capital Injection / Owner Top-Up');

  // Transfer modal
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [transferDirection, setTransferDirection] = useState<'CASH_TO_BANK' | 'BANK_TO_CASH'>('CASH_TO_BANK');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [transferSupervisor, setTransferSupervisor] = useState('');
  const [transferNotes, setTransferNotes] = useState('Safe to Bank Deposit');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const loadTreasury = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/treasury');
      const data = await res.json();
      if (data.treasury) setTreasury(data.treasury);
      if (data.movements) setAuditLog(data.movements);
      if (data.contacts) setContacts(data.contacts);
    } catch (err) {
      console.error('Failed to load treasury:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTreasury();
  }, []);

  const handleTopUpAmountChange = (val: string) => {
    setTopUpAmount(val);
    const parsed = parseFloat(val);
    if (topUpChannel === 'SPLIT' && !isNaN(parsed) && parsed > 0) {
      const half = (parsed / 2).toFixed(2);
      setTopUpCashPart(half);
      setTopUpBankPart((parsed - parseFloat(half)).toFixed(2));
    }
  };

  const handleTopUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(topUpAmount);
    if (isNaN(amt) || amt <= 0) {
      setErrorMessage('Please enter a valid positive amount.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const res = await fetch('/api/treasury', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TOPUP',
          amount: amt,
          channel: topUpChannel,
          cashAmount: topUpChannel === 'SPLIT' ? parseFloat(topUpCashPart || '0') : undefined,
          bankAmount: topUpChannel === 'SPLIT' ? parseFloat(topUpBankPart || '0') : undefined,
          notes: topUpNotes || 'Capital injection / Owner Top-Up',
          operator: user?.fullName || 'Admin',
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setErrorMessage(data.error || 'Failed to execute capital top-up');
        return;
      }
      await loadTreasury();
      setIsTopUpOpen(false);
      setTopUpAmount('');
      setStatusMessage(`Capital top-up of ${formatQar(amt)} recorded.`);
    } catch {
      setErrorMessage('Network error while recording capital top-up');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(transferAmount);
    if (isNaN(amt) || amt <= 0) {
      setErrorMessage('Transfer amount must be greater than zero.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const res = await fetch('/api/treasury', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TRANSFER',
          direction: transferDirection,
          amount: amt,
          referenceId: transferRef.trim() || undefined,
          supervisorOrHandler: transferSupervisor.trim() || undefined,
          notes: transferNotes.trim() || undefined,
          operator: user?.fullName || 'Admin',
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setErrorMessage(data.error || 'Transfer failed');
        return;
      }
      await loadTreasury();
      setIsTransferOpen(false);
      setTransferAmount('');
      setStatusMessage(
        `${transferDirection === 'CASH_TO_BANK' ? 'Safe -> Bank deposit' : 'Bank -> Safe withdrawal'} of ${formatQar(amt)} completed.`
      );
    } catch {
      setErrorMessage('Network error while transferring funds');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReconcileSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/treasury', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SYNC' }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMessage('Ledger running balances synchronized cleanly.');
        await loadTreasury();
      } else {
        setStatusMessage(data.error || 'Reconciliation failed');
      }
    } finally {
      setSyncing(false);
    }
  };

  const columns: Column<AuditMovement>[] = [
    {
      key: 'timestamp',
      header: 'Timestamp',
      className: 'w-36 font-mono text-[11px] text-slate-500 whitespace-nowrap',
      render: (m) => <span className="truncate block">{m.timestamp}</span>,
    },
    {
      key: 'type',
      header: 'Transaction Type',
      className: 'w-44 font-medium text-[#0B1220] whitespace-nowrap',
      render: (m) => (
        <span className="truncate block font-mono text-xs">{m.type.replace(/_/g, ' ')}</span>
      ),
    },
    {
      key: 'channel',
      header: 'Channel',
      className: 'w-28 whitespace-nowrap',
      render: (m) => (
        <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-mono uppercase tracking-wider bg-[#F8FAFC] text-slate-700 border border-[#E2E8F0]">
          {m.channel}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      className: 'w-36 text-right whitespace-nowrap',
      render: (m) => (
        <span
          className={`font-mono text-xs font-semibold tabular-nums truncate block ${
            m.direction === 'TRANSFER'
              ? 'text-[#1D4ED8]'
              : m.direction === 'IN'
              ? 'text-emerald-700'
              : 'text-rose-700'
          }`}
        >
          {m.direction === 'TRANSFER'
            ? formatQar(m.amount)
            : `${m.direction === 'IN' ? '+' : '-'}${formatQar(m.amount)}`}
        </span>
      ),
    },
    {
      key: 'balanceAfter',
      header: 'Total After',
      priority: 'standard',
      className: 'w-28 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap',
      render: (m) => <span>{formatQar(m.balanceAfterQar)}</span>,
    },
    {
      key: 'vaultAfter',
      header: 'Vault After (Safe / Bank)',
      priority: 'wide',
      className: 'w-44 text-right font-mono text-[10.5px] text-slate-600 tabular-nums whitespace-nowrap',
      render: (m) => (
        <div className="truncate">
          <span className="text-emerald-700">S: {Number(m.cashBalanceAfterQar || 0).toFixed(2)}</span>
          {treasury.canViewBank && (
            <span className="text-[#1D4ED8] ml-1.5">B: {Number(m.bankBalanceAfterQar || 0).toFixed(2)}</span>
          )}
        </div>
      ),
    },
    {
      key: 'referenceId',
      header: 'Ref #',
      priority: 'wide',
      className: 'w-28 font-mono text-[11px] text-slate-500 whitespace-nowrap',
      render: (m) => <span className="truncate block">{m.referenceId || '—'}</span>,
    },
    {
      key: 'operator',
      header: 'Operator',
      priority: 'standard',
      className: 'w-32 text-slate-700 whitespace-nowrap',
      render: (m) => <span className="truncate block text-xs">{m.operator}</span>,
    },
    {
      key: 'notes',
      header: 'Notes / Reference',
      priority: 'wide',
      className: 'text-slate-500',
      render: (m) => <span className="truncate block text-xs">{m.notes || '—'}</span>,
    },
  ];

  return (
    <Shell
      title="Company Treasury & Financial Vault"
      subtitle="Consolidated cash safe, corporate bank, live register till, transfers & audit ledger"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* Status Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-xs shadow-2xs">
          <div className="flex items-center gap-2">
            {treasury.isBalanced ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                <ShieldCheck size={14} />
                Ledger Balanced · Grand Total Liquid: {formatQar(treasury.grandTotalLiquidQar)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
                <AlertTriangle size={14} />
                Balance Drift Detected — Click Reconcile Ledger
              </span>
            )}
            {statusMessage && (
              <span className="text-slate-500 font-mono text-[11px] ml-2">· {statusMessage}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleReconcileSync}
              disabled={syncing}
              title="Recalculate all sequential Vault After and Total running balances (use after changing any bill date or amount)"
              className="min-h-[32px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] text-slate-700 font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
            >
              <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
              <span>{syncing ? 'Recalculating...' : 'Recalculate Balances'}</span>
            </button>
            <Link
              href="/treasury/audit"
              className="min-h-[32px] px-3 py-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] font-semibold flex items-center gap-1.5 transition"
            >
              <ClipboardCheck size={12} />
              <span>Full 1-by-1 Audit Page</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setErrorMessage('');
                const nowRef = `TRF-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
                setTransferRef(nowRef);
                setTransferDirection('CASH_TO_BANK');
                setTransferAmount(
                  String(Math.max(100, Math.min(500, Math.floor(treasury.cashBalanceQar || 500))))
                );
                setTransferNotes('End of Day Safe to Bank Deposit');
                setIsTransferOpen(true);
              }}
              className="min-h-[32px] px-3 py-1 rounded-lg bg-[#0B1220] hover:bg-[#131C2E] text-white font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <ArrowLeftRight size={12} />
              <span>Safe ↔ Bank Transfer</span>
            </button>
          </div>
        </div>

        {/* 4 Balances KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <KpiCard
            label="Total Treasury (Safe + Bank)"
            value={formatQar(treasury.balanceQar)}
            sublabel="Vault balance before counter till"
            tone="cobalt"
            icon={<Landmark size={15} />}
          />
          <KpiCard
            label="Physical Cash Safe"
            value={formatQar(treasury.cashBalanceQar)}
            sublabel="Store vault cash reserve"
            icon={<Banknote size={15} />}
          />
          <KpiCard
            label="Corporate Bank Account"
            value={treasury.canViewBank ? formatQar(treasury.bankBalanceQar) : 'Restricted'}
            sublabel={
              treasury.canViewBank
                ? 'Card terminals & bank settlements'
                : 'Admin role required'
            }
            tone="emerald"
            icon={<Building2 size={15} />}
          />
          <KpiCard
            label={treasury.hasActiveDrawerShift ? 'Live Counter Drawer Till' : 'Counter Till (Closed)'}
            value={formatQar(treasury.drawerCashQar)}
            sublabel={
              treasury.hasActiveDrawerShift
                ? `Active cashier: ${treasury.drawerCashierName}`
                : 'No open register shift'
            }
            tone={treasury.hasActiveDrawerShift ? 'amber' : 'default'}
            icon={<Monitor size={15} />}
          />
        </div>

        {/* Page Header with Channel Filter, Search and Capital Top-Up Action */}
        <PageHeader
          title="Monetary Audit Ledger"
          subtitle={`${auditLog.length} Total`}
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search operator, ref #, notes, type..."
          filters={CHANNEL_FILTERS}
          activeFilter={activeChannel}
          onFilterChange={setActiveChannel}
          primaryAction={{
            label: 'Capital Top-Up',
            icon: Plus,
            onClick: () => {
              setErrorMessage('');
              setTopUpAmount('');
              setTopUpChannel('BANK');
              setTopUpNotes('Capital Injection / Owner Top-Up');
              setIsTopUpOpen(true);
            },
          }}
        />

        {/* Audit Log Table */}
        <DataTable
          data={auditLog}
          columns={columns}
          keyExtractor={(m) => m.id}
          loading={loading}
          searchQuery={search}
          searchFields={[
            (m) => m.operator,
            (m) => m.notes,
            (m) => m.type,
            (m) => m.channel,
            (m) => m.referenceId || '',
          ]}
          filterFn={(m) => {
            if (activeChannel === 'ALL') return true;
            if (activeChannel === 'TRANSFER') return m.direction === 'TRANSFER';
            return m.channel === activeChannel;
          }}
          pageSize={25}
          pageSizeOptions={[10, 25, 50, 100]}
          emptyTitle="No movements recorded"
          emptyDescription={
            loading ? 'Loading movements...' : 'There are no monetary ledger entries.'
          }
          renderCard={(m) => (
            <>
              <div className="flex items-center justify-between gap-2 min-w-0 pb-1 border-b border-[#E2E8F0]">
                <span className="font-mono font-semibold text-xs text-[#0B1220] truncate">
                  {m.type.replace(/_/g, ' ')}
                </span>
                <span
                  className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                    m.direction === 'TRANSFER'
                      ? 'text-[#1D4ED8]'
                      : m.direction === 'IN'
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }`}
                >
                  {m.direction === 'TRANSFER'
                    ? formatQar(m.amount)
                    : `${m.direction === 'IN' ? '+' : '-'}${formatQar(m.amount)}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] min-w-0 text-slate-600">
                <span className="truncate">{m.notes || m.operator}</span>
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  Bal: {formatQar(m.balanceAfterQar)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 min-w-0">
                <span className="truncate">
                  {m.operator} {m.referenceId ? `· ${m.referenceId}` : ''}
                </span>
                <span className="shrink-0">{m.timestamp}</span>
              </div>
            </>
          )}
        />
      </div>

      {/* Capital Top-Up Modal */}
      <ResponsiveDialog
        open={isTopUpOpen}
        onClose={() => setIsTopUpOpen(false)}
        maxWidthClass="sm:max-w-md"
        icon={<Landmark size={16} className="text-[#1D4ED8]" />}
        title="Capital Top-Up / Vault Injection"
        subtitle="Credit Cash Safe, Corporate Bank, or Split Capital"
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={handleTopUpSubmit} className="space-y-3.5 text-xs">
          {errorMessage && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono">
              {errorMessage}
            </div>
          )}

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Destination Account</label>
            <div className="grid grid-cols-3 gap-2">
              {(['CASH', 'BANK', 'SPLIT'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setTopUpChannel(ch);
                    if (ch === 'SPLIT' && topUpAmount) {
                      const tot = parseFloat(topUpAmount) || 0;
                      const half = (tot / 2).toFixed(2);
                      setTopUpCashPart(half);
                      setTopUpBankPart((tot - parseFloat(half)).toFixed(2));
                    }
                  }}
                  className={`min-h-[38px] py-2 px-2 rounded-lg border text-xs font-mono font-semibold transition cursor-pointer ${
                    topUpChannel === ch
                      ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-2xs'
                      : 'bg-[#F8FAFC] text-slate-700 border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                  }`}
                >
                  {ch === 'CASH' ? 'Cash Safe' : ch === 'BANK' ? 'Bank' : 'Split'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Total Amount (QAR)</label>
            <input
              type="number"
              step="0.01"
              required
              value={topUpAmount}
              onChange={(e) => handleTopUpAmountChange(e.target.value)}
              placeholder="1000.00"
              className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          {topUpChannel === 'SPLIT' && (
            <div className="grid grid-cols-2 gap-2.5 p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
              <div>
                <label className="block text-slate-600 font-medium mb-1">Cash Safe Part</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={topUpCashPart}
                  onChange={(e) => {
                    setTopUpCashPart(e.target.value);
                    const tot = parseFloat(topUpAmount || '0');
                    const c = parseFloat(e.target.value || '0');
                    if (!isNaN(tot) && !isNaN(c)) {
                      setTopUpBankPart(Math.max(0, tot - c).toFixed(2));
                    }
                  }}
                  className="w-full min-h-[36px] px-2.5 py-1.5 bg-white border border-[#E2E8F0] rounded font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">Bank Deposit Part</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={topUpBankPart}
                  onChange={(e) => setTopUpBankPart(e.target.value)}
                  className="w-full min-h-[36px] px-2.5 py-1.5 bg-white border border-[#E2E8F0] rounded font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Reference / Notes</label>
            <input
              type="text"
              value={topUpNotes}
              onChange={(e) => setTopUpNotes(e.target.value)}
              placeholder="Capital Injection / Owner Top-Up"
              className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsTopUpOpen(false)}
              className="min-h-[40px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-[40px] px-4 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>Confirm Top-Up</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>

      {/* Safe <-> Bank Transfer Modal */}
      <ResponsiveDialog
        open={isTransferOpen}
        onClose={() => setIsTransferOpen(false)}
        maxWidthClass="sm:max-w-md"
        icon={<ArrowLeftRight size={16} className="text-[#1D4ED8]" />}
        title="Safe ↔ Bank Internal Transfer"
        subtitle="Move capital between Physical Cash Safe and Corporate Bank"
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={handleTransferSubmit} className="space-y-3.5 text-xs">
          {errorMessage && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono">
              {errorMessage}
            </div>
          )}

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Transfer Direction</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setTransferDirection('CASH_TO_BANK');
                  setTransferNotes('Safe to Bank Deposit');
                }}
                className={`min-h-[40px] py-2 px-3 rounded-lg border text-xs font-mono font-semibold transition cursor-pointer ${
                  transferDirection === 'CASH_TO_BANK'
                    ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                    : 'bg-[#F8FAFC] text-slate-700 border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                }`}
              >
                Safe → Bank Deposit
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransferDirection('BANK_TO_CASH');
                  setTransferNotes('Bank to Safe Cash Withdrawal');
                }}
                className={`min-h-[40px] py-2 px-3 rounded-lg border text-xs font-mono font-semibold transition cursor-pointer ${
                  transferDirection === 'BANK_TO_CASH'
                    ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                    : 'bg-[#F8FAFC] text-slate-700 border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                }`}
              >
                Bank → Safe Withdraw
              </button>
            </div>
            <div className="mt-1 text-[11px] font-mono text-slate-500">
              {transferDirection === 'CASH_TO_BANK'
                ? `Available in Safe: ${formatQar(treasury.cashBalanceQar)}`
                : `Available in Bank: ${formatQar(treasury.bankBalanceQar)}`}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Amount (QAR)</label>
              <input
                type="number"
                step="0.01"
                required
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Slip / Transfer Ref #</label>
              <input
                type="text"
                value={transferRef}
                onChange={(e) => setTransferRef(e.target.value)}
                placeholder="TRF-..."
                className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">
              Authorized Handler / Courier (Optional)
            </label>
            <input
              type="text"
              list="transfer-contacts-list"
              value={transferSupervisor}
              onChange={(e) => setTransferSupervisor(e.target.value)}
              placeholder="Staff / Manager carrying deposit"
              className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
            {contacts.length > 0 && (
              <datalist id="transfer-contacts-list">
                {contacts.map((c) => (
                  <option key={c.id} value={`${c.name}${c.phone ? ` (${c.phone})` : ''}`} />
                ))}
              </datalist>
            )}
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Remarks</label>
            <input
              type="text"
              value={transferNotes}
              onChange={(e) => setTransferNotes(e.target.value)}
              placeholder="Deposit slip / ATM reference"
              className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsTransferOpen(false)}
              className="min-h-[40px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-[40px] px-4 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>Execute Transfer</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>
    </Shell>
  );
}
