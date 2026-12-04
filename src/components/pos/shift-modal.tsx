'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { downloadZReportPdf } from '@/lib/receipt-pdf';
import { formatQar } from '@/lib/utils';
import {
  Coins,
  AlertTriangle,
  RotateCw,
  Printer,
  Loader2,
  ArrowDownCircle,
  ArrowUpCircle,
} from 'lucide-react';
import { AnimatedQar } from '@/components/shared/animated-number';

const OPENING_CHIPS = [200, 500, 1000, 1500];

interface ShiftRecord {
  id: string;
  openingFloat?: number | string;
  cashSales?: number | string;
  splitCashSales?: number | string;
  cardSales?: number | string;
  fawranSales?: number | string;
  otherSales?: number | string;
  cashIn?: number | string;
  pettyCashOut?: number | string;
  cashRefunds?: number | string;
  cashierName?: string;
  storeId?: string;
  openedAt: string;
}

export function ShiftModal() {
  const { isShiftModalOpen, setShiftModalOpen, showToast } = usePosStore();
  const { user, store, setShift, canUseShift, canViewBankBalance, canPayFromBank } = useSessionStore();

  const [activeShift, setActiveShift] = useState<ShiftRecord | null>(null);
  const [safeCashQar, setSafeCashQar] = useState(0);
  const [bankBalanceQar, setBankBalanceQar] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [openingFloat, setOpeningFloat] = useState('500');
  const [floatSource, setFloatSource] = useState<'COMPANY_SAFE' | 'BANK' | 'CAPITAL_TOPUP'>('COMPANY_SAFE');
  const [openNotes, setOpenNotes] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  // Inline Till Subpanels (Mid-Shift Cash In / Petty Cash Out)
  const [activePanel, setActivePanel] = useState<'CLOSE' | 'CASH_IN' | 'PETTY_CASH'>('CLOSE');
  const [cashInAmt, setCashInAmt] = useState('');
  const [cashInSrc, setCashInSrc] = useState<'COMPANY_SAFE' | 'BANK' | 'CAPITAL_TOPUP'>('COMPANY_SAFE');
  const [cashInReason, setCashInReason] = useState('');
  const [pettyAmt, setPettyAmt] = useState('');
  const [pettyReason, setPettyReason] = useState('');
  const [pettyType, setPettyType] = useState<'PETTY_CASH' | 'SAFE_DROP'>('PETTY_CASH');

  const allowShift = canUseShift();
  const viewBank = canViewBankBalance();
  const payBank = canPayFromBank();

  const applyShiftResponse = useCallback(
    (data: {
      shift?: ShiftRecord | null;
      treasury?: { safeCashQar?: number; bankBalanceQar?: number | null };
    }) => {
      if (data.treasury) {
        setSafeCashQar(Number(data.treasury.safeCashQar || 0));
        setBankBalanceQar(
          data.treasury.bankBalanceQar !== undefined && data.treasury.bankBalanceQar !== null
            ? Number(data.treasury.bankBalanceQar)
            : null
        );
      }

      if (data.shift) {
        setActiveShift(data.shift);
        const expected =
          Number(data.shift.openingFloat || 0) +
          Number(data.shift.cashSales || 0) +
          Number(data.shift.splitCashSales || 0) +
          Number(data.shift.cashIn || 0) -
          Number(data.shift.pettyCashOut || 0) -
          Number(data.shift.cashRefunds || 0);

        setCountedCash(expected > 0 ? expected.toFixed(2) : '0.00');
        setShift({
          id: data.shift.id,
          userId: user?.id || 'USR-STAFF',
          userName: data.shift.cashierName || user?.fullName || 'Cashier',
          storeId: data.shift.storeId || store?.id || 'STORE-MAIN',
          storeName: store?.name || 'EyeNova Optical',
          openedAt: data.shift.openedAt,
          openingCash: Number(data.shift.openingFloat || 0),
          expectedClosingCash: expected,
          cashSalesAmount: Number(data.shift.cashSales || 0),
          splitCashSalesAmount: Number(data.shift.splitCashSales || 0),
          cardSalesAmount: Number(data.shift.cardSales || 0),
          fawranSalesAmount: Number(data.shift.fawranSales || 0),
          cashInAmount: Number(data.shift.cashIn || 0),
          pettyCashOutAmount: Number(data.shift.pettyCashOut || 0),
          totalSalesAmount:
            Number(data.shift.cashSales || 0) +
            Number(data.shift.splitCashSales || 0) +
            Number(data.shift.cardSales || 0) +
            Number(data.shift.fawranSales || 0),
          status: 'OPEN',
        });
      } else {
        setActiveShift(null);
        setShift(null);
      }
    },
    [store, user, setShift]
  );

  const fetchShift = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const storeId = store?.id || 'STORE-MAIN';
      const cashierName = user?.fullName || '';
      const res = await fetch(
        `/api/shifts?storeId=${encodeURIComponent(storeId)}&cashierName=${encodeURIComponent(cashierName)}`,
        { cache: 'no-store' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load shift');
      applyShiftResponse(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load shift');
    } finally {
      setLoading(false);
    }
  }, [store, user, applyShiftResponse]);

  useEffect(() => {
    if (!isShiftModalOpen || !allowShift) return;
    let active = true;
    const storeId = store?.id || 'STORE-MAIN';
    const cashierName = user?.fullName || '';
    fetch(
      `/api/shifts?storeId=${encodeURIComponent(storeId)}&cashierName=${encodeURIComponent(cashierName)}`,
      { cache: 'no-store' }
    )
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!active) return;
        if (!ok) throw new Error(data.error || 'Failed to load shift');
        applyShiftResponse(data);
        setError('');
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load shift');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isShiftModalOpen, allowShift, refreshTick, store?.id, user?.fullName, applyShiftResponse]);

  if (!isShiftModalOpen || !allowShift) return null;

  const openFloatNum = Number(activeShift?.openingFloat || 0);
  const cashSalesNum = Number(activeShift?.cashSales || 0);
  const splitCashNum = Number(activeShift?.splitCashSales || 0);
  const cardSalesNum = Number(activeShift?.cardSales || 0);
  const fawranSalesNum = Number(activeShift?.fawranSales || 0);
  const otherSalesNum = Number(activeShift?.otherSales || 0);
  const cashInNum = Number(activeShift?.cashIn || 0);
  const pettyCashNum = Number(activeShift?.pettyCashOut || 0);
  const cashRefundsNum = Number(activeShift?.cashRefunds || 0);

  const expectedCash =
    Math.round((openFloatNum + cashSalesNum + splitCashNum + cashInNum - pettyCashNum - cashRefundsNum) * 100) / 100;
  const countedNum = parseFloat(countedCash) || 0;
  const variance = Math.round((countedNum - expectedCash) * 100) / 100;

  const handleOpenShift = async () => {
    const floatAmount = parseFloat(openingFloat);
    if (isNaN(floatAmount) || floatAmount < 0) {
      setError('Please enter a valid opening float amount');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'OPEN',
          openingCash: floatAmount,
          floatSource,
          userId: user?.id,
          userName: user?.fullName || 'Staff Cashier',
          storeId: store?.id || 'STORE-MAIN',
          notes: openNotes || `Opened shift (${floatSource})`,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to open shift');

      showToast('Shift Started', `Declared opening float of ${formatQar(floatAmount)}`, true);
      await fetchShift();
      setShiftModalOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to start shift');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCashIn = async () => {
    if (!activeShift?.id) return;
    const amt = parseFloat(cashInAmt);
    if (isNaN(amt) || amt <= 0) {
      setError('Enter a valid positive Cash-In amount.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CASH_IN',
          shiftId: activeShift.id,
          amount: amt,
          source: cashInSrc,
          reason: cashInReason || 'Mid-shift drawer top-up',
          storeId: store?.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Cash-in failed');
      showToast('Drawer Cash-In Added', `${formatQar(amt)} added to till (${cashInSrc})`, true);
      setCashInAmt('');
      setCashInReason('');
      setActivePanel('CLOSE');
      await fetchShift();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Cash-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePettyOrDrop = async () => {
    if (!activeShift?.id) return;
    const amt = parseFloat(pettyAmt);
    if (isNaN(amt) || amt <= 0) {
      setError('Enter a valid positive amount.');
      return;
    }
    if (!pettyReason.trim()) {
      setError('Please enter a reason / voucher description.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: pettyType,
          shiftId: activeShift.id,
          amount: amt,
          reason: pettyReason.trim(),
          title: pettyReason.trim(),
          storeId: store?.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Operation failed');
      showToast(
        pettyType === 'SAFE_DROP' ? 'Safe Drop Logged' : 'Petty Cash Disbursed',
        `${formatQar(amt)} deducted from drawer${data.expenseNumber ? ` (${data.expenseNumber})` : ''}`,
        true
      );
      setPettyAmt('');
      setPettyReason('');
      setActivePanel('CLOSE');
      await fetchShift();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseShift = async () => {
    if (!activeShift?.id) return;

    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CLOSE',
          shiftId: activeShift.id,
          actualClosingCash: countedNum,
          storeId: store?.id,
          notes:
            closeNotes ||
            `Closed with variance: ${variance >= 0 ? '+' : ''}${variance.toFixed(2)} QAR`,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to close shift');

      downloadZReportPdf({
        shiftId: data.shift.id,
        cashierName: data.shift.cashierName || user?.fullName || 'Cashier',
        storeName: store?.name || 'EyeNova Optical',
        openedAt: data.shift.openedAt,
        closedAt: data.shift.closedAt || new Date().toISOString(),
        openingFloat: Number(data.shift.openingFloat || 0),
        cashSales: Number(data.shift.cashSales || 0),
        splitCashSales: Number(data.shift.splitCashSales || 0),
        cardSales: Number(data.shift.cardSales || 0),
        fawranSales: Number(data.shift.fawranSales || 0),
        otherSales: Number(data.shift.otherSales || 0),
        cashIn: Number(data.shift.cashIn || 0),
        pettyCashOut: Number(data.shift.pettyCashOut || 0),
        cashRefunds: Number(data.shift.cashRefunds || 0),
        expectedCash: Number(data.shift.expectedCash ?? expectedCash),
        countedCash: Number(data.shift.countedCash ?? countedNum),
        variance: Number(data.shift.variance ?? variance),
        invoicesCount: Number(data.shift.invoicesCount || 0),
        cogs: Number(data.shift.cogs || 0),
        notes: closeNotes || data.shift.notes,
      });

      showToast(
        'Shift Closed & Z-Report Printed',
        `Register shift completed with ${variance === 0 ? 'zero' : formatQar(variance)} variance`,
        true
      );
      setShift(null);
      setActiveShift(null);
      setShiftModalOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to close shift');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ResponsiveDialog
      open={isShiftModalOpen}
      onClose={() => setShiftModalOpen(false)}
      disableDismiss={submitting}
      title={
        activeShift
          ? 'Active Register Shift & Reconciliation'
          : 'Start Register Shift (Opening Float)'
      }
      icon={
        <span
          className={`w-2.5 h-2.5 rounded-full block ${
            activeShift ? 'bg-[#1D4ED8] animate-pulse' : 'bg-slate-400'
          }`}
        />
      }
      headerExtra={
        <button
          type="button"
          onClick={() => setRefreshTick((t) => t + 1)}
          disabled={loading}
          title="Refresh shift data"
          aria-label="Refresh shift data"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-[#0B1220] hover:bg-slate-100 transition cursor-pointer"
        >
          <RotateCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      }
      maxWidthClass="sm:max-w-lg"
      bodyClassName="p-4 space-y-4 text-xs"
      footer={
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShiftModalOpen(false)}
            disabled={submitting}
            className="min-h-[44px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC] transition cursor-pointer"
          >
            Cancel
          </button>

          {activeShift ? (
            <button
              type="button"
              onClick={handleCloseShift}
              disabled={submitting}
              className="flex-1 min-h-[44px] px-4 bg-[#0B1220] hover:bg-[#1E293B] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer shadow-xs"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin text-slate-400" />
                  <span>Closing Shift...</span>
                </>
              ) : (
                <>
                  <Printer size={14} />
                  <span>Close Shift &amp; Print Z-Report</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleOpenShift}
              disabled={submitting}
              className="flex-1 min-h-[44px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer shadow-xs"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin text-blue-100" />
                  <span>Starting Register...</span>
                </>
              ) : (
                <>
                  <Coins size={14} />
                  <span>Start Register Shift</span>
                </>
              )}
            </button>
          )}
        </div>
      }
    >
      {error && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Safe / Bank Context Strip */}
      <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-mono">
        <span className="text-slate-600">
          Company Safe: <strong className="text-emerald-700">{formatQar(safeCashQar)}</strong>
        </span>
        <span className="text-slate-600">
          Corporate Bank:{' '}
          <strong className="text-[#1D4ED8]">
            {viewBank && bankBalanceQar !== null ? formatQar(bankBalanceQar) : '•••••• QAR'}
          </strong>
        </span>
      </div>

      {activeShift ? (
        <div className="space-y-3.5">
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] p-3 rounded-xl flex items-center justify-between">
            <div>
              <span className="text-[10px] text-slate-400 font-mono uppercase block">Status</span>
              <span className="font-bold text-[#1D4ED8] font-mono flex items-center gap-1.5 text-xs">
                <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8]" />
                OPEN &amp; RECORDING
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 font-mono uppercase block">Operator</span>
              <span className="font-semibold text-[#0B1220]">
                {activeShift.cashierName || user?.fullName}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono">
            <div className="p-2.5 bg-white border border-[#E2E8F0] rounded-xl">
              <span className="text-[10px] text-slate-400 uppercase block">Opening Float</span>
              <AnimatedQar value={openFloatNum} className="font-semibold text-xs text-[#0B1220]" />
            </div>
            <div className="p-2.5 bg-white border border-[#E2E8F0] rounded-xl">
              <span className="text-[10px] text-slate-400 uppercase block">Cash + Split Cash</span>
              <AnimatedQar value={cashSalesNum + splitCashNum} className="font-semibold text-xs text-[#0B1220]" />
            </div>
            <div className="p-2.5 bg-white border border-[#E2E8F0] rounded-xl">
              <span className="text-[10px] text-slate-400 uppercase block">Card / Credit</span>
              <AnimatedQar value={cardSalesNum + otherSalesNum} className="font-semibold text-xs text-[#0B1220]" />
            </div>
            <div className="p-2.5 bg-white border border-[#E2E8F0] rounded-xl">
              <span className="text-[10px] text-teal-700 uppercase block font-semibold">Fawran</span>
              <AnimatedQar value={fawranSalesNum} className="font-semibold text-xs text-teal-800" />
            </div>
            <div className="p-2.5 bg-white border border-[#E2E8F0] rounded-xl">
              <span className="text-[10px] text-slate-400 uppercase block">Mid-Shift Cash-In</span>
              <AnimatedQar value={cashInNum} prefix="+" className="font-semibold text-xs text-emerald-700" />
            </div>
            <div className="p-2.5 bg-white border border-[#E2E8F0] rounded-xl">
              <span className="text-[10px] text-slate-400 uppercase block">Petty Out / Cash Refunds</span>
              <AnimatedQar value={pettyCashNum + cashRefundsNum} prefix="-" className="font-semibold text-xs text-rose-700" />
            </div>
            <div className="p-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl">
              <span className="text-[10px] text-[#1E40AF] uppercase block font-bold">
                Expected Cash
              </span>
              <AnimatedQar value={expectedCash} className="font-bold text-xs text-[#0B1220]" />
            </div>
          </div>

          {/* Sub-action Tabs */}
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setActivePanel('CLOSE')}
              className={`flex-1 h-8 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${
                activePanel === 'CLOSE'
                  ? 'bg-[#0B1220] text-white border-[#0B1220]'
                  : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              Close &amp; Z-Report
            </button>
            <button
              type="button"
              onClick={() => setActivePanel('CASH_IN')}
              className={`flex-1 h-8 rounded-lg text-[11px] font-semibold border cursor-pointer transition flex items-center justify-center gap-1 ${
                activePanel === 'CASH_IN'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              <ArrowDownCircle size={12} /> Cash-In / Float
            </button>
            <button
              type="button"
              onClick={() => setActivePanel('PETTY_CASH')}
              className={`flex-1 h-8 rounded-lg text-[11px] font-semibold border cursor-pointer transition flex items-center justify-center gap-1 ${
                activePanel === 'PETTY_CASH'
                  ? 'bg-amber-700 text-white border-amber-700'
                  : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              <ArrowUpCircle size={12} /> Petty / Drop
            </button>
          </div>

          {activePanel === 'CASH_IN' && (
            <div className="p-3 bg-emerald-50/50 border border-emerald-200 rounded-xl space-y-2.5">
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['COMPANY_SAFE', 'Safe Cash'],
                    ...(payBank ? [['BANK', 'Bank Account']] : []),
                    ['CAPITAL_TOPUP', 'Owner Capital'],
                  ] as [string, string][]
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setCashInSrc(val as 'COMPANY_SAFE' | 'BANK' | 'CAPITAL_TOPUP')}
                    className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      cashInSrc === val
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-[#E2E8F0]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={cashInAmt}
                  onChange={(e) => setCashInAmt(e.target.value)}
                  placeholder="Amount (QAR)"
                  className="h-9 bg-white border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-xs text-[#0B1220] focus:outline-none focus:border-emerald-700"
                />
                <input
                  type="text"
                  value={cashInReason}
                  onChange={(e) => setCashInReason(e.target.value)}
                  placeholder="Reason (e.g. Change bills)"
                  className="h-9 bg-white border border-[#E2E8F0] rounded-lg px-2.5 text-xs text-[#0B1220] focus:outline-none focus:border-emerald-700"
                />
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCashIn}
                className="w-full h-9 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer"
              >
                Confirm Drawer Cash-In
              </button>
            </div>
          )}

          {activePanel === 'PETTY_CASH' && (
            <div className="p-3 bg-amber-50/50 border border-amber-200 rounded-xl space-y-2.5">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPettyType('PETTY_CASH')}
                  className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    pettyType === 'PETTY_CASH'
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-[#E2E8F0]'
                  }`}
                >
                  Petty Expense (Till)
                </button>
                <button
                  type="button"
                  onClick={() => setPettyType('SAFE_DROP')}
                  className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    pettyType === 'SAFE_DROP'
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-[#E2E8F0]'
                  }`}
                >
                  Safe Drop to Vault
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={pettyAmt}
                  onChange={(e) => setPettyAmt(e.target.value)}
                  placeholder="Amount (QAR)"
                  className="h-9 bg-white border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-xs text-[#0B1220] focus:outline-none focus:border-amber-700"
                />
                <input
                  type="text"
                  value={pettyReason}
                  onChange={(e) => setPettyReason(e.target.value)}
                  placeholder="Reason / Description *"
                  className="h-9 bg-white border border-[#E2E8F0] rounded-lg px-2.5 text-xs text-[#0B1220] focus:outline-none focus:border-amber-700"
                />
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handlePettyOrDrop}
                className="w-full h-9 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs cursor-pointer"
              >
                {pettyType === 'SAFE_DROP' ? 'Confirm Safe Drop' : 'Record Drawer Expense'}
              </button>
            </div>
          )}

          {activePanel === 'CLOSE' && (
            <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#0B1220] text-xs">
                  Close Shift Reconciliation
                </span>
                <span className="text-[10px] text-slate-500 font-mono">
                  Count physical bills in drawer
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Counted Cash in Drawer (QAR) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-11 text-[16px] font-mono font-bold text-[#0B1220] bg-white border border-[#E2E8F0] rounded-xl px-3 focus:outline-hidden focus:border-[#1D4ED8]"
                />
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-mono">
                <span className="text-slate-600">Reconciliation Variance:</span>
                <span
                  className={`font-bold ${
                    variance === 0
                      ? 'text-emerald-700'
                      : variance > 0
                      ? 'text-[#1D4ED8]'
                      : 'text-rose-700'
                  }`}
                >
                  {variance === 0
                    ? 'Balanced (0.00 QAR)'
                    : `${variance > 0 ? '+' : ''}${formatQar(variance)} (${
                        variance > 0 ? 'Overage' : 'Shortage'
                      })`}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Closing Notes
                </label>
                <input
                  type="text"
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="e.g. Evening shift handoff..."
                  className="w-full h-10 text-[16px] sm:text-xs text-[#0B1220] bg-white border border-[#E2E8F0] rounded-xl px-3 focus:outline-hidden focus:border-[#1D4ED8]"
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl text-xs space-y-1">
            <span className="font-bold text-[#0B1220] block">Open Cash Drawer</span>
            <p className="text-slate-500 text-[11px]">
              Declare the physical cash float and its funding source to track drawer balance and Z-Report closeout.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Float Funding Source
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setFloatSource('COMPANY_SAFE')}
                className={`h-9 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  floatSource === 'COMPANY_SAFE'
                    ? 'bg-[#0B1220] text-white border-[#0B1220]'
                    : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                Company Safe
              </button>
              {payBank && (
                <button
                  type="button"
                  onClick={() => setFloatSource('BANK')}
                  className={`h-9 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    floatSource === 'BANK'
                      ? 'bg-[#0B1220] text-white border-[#0B1220]'
                      : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                  }`}
                >
                  Corporate Bank
                </button>
              )}
              <button
                type="button"
                onClick={() => setFloatSource('CAPITAL_TOPUP')}
                className={`h-9 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  floatSource === 'CAPITAL_TOPUP'
                    ? 'bg-[#0B1220] text-white border-[#0B1220]'
                    : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                Owner Injection
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Opening Float (QAR) <span className="text-rose-600">*</span>
            </label>
            <input
              type="number"
              step="0.01"
              value={openingFloat}
              onChange={(e) => setOpeningFloat(e.target.value)}
              placeholder="500.00"
              className="w-full h-11 text-[16px] font-mono font-bold text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {OPENING_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setOpeningFloat(chip.toString())}
                className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-mono transition cursor-pointer ${
                  openingFloat === chip.toString()
                    ? 'bg-[#1D4ED8] text-white font-bold'
                    : 'bg-[#F8FAFC] border border-[#E2E8F0] hover:bg-slate-200 text-slate-700'
                }`}
              >
                {chip} QAR
              </button>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Notes (Optional)
            </label>
            <input
              type="text"
              value={openNotes}
              onChange={(e) => setOpenNotes(e.target.value)}
              placeholder="e.g. Standard morning float from safe..."
              className="w-full h-10 text-[16px] sm:text-xs text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
            />
          </div>
        </div>
      )}
    </ResponsiveDialog>
  );
}
