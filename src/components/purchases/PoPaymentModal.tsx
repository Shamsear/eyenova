'use client';

import React, { useMemo, useState } from 'react';
import { AlertCircle, Banknote, CreditCard, RotateCcw, X } from 'lucide-react';
import { formatQatarDate, formatQar } from '@/lib/utils';
import {
  OpenShiftDto,
  PurchaseOrderDto,
  PurchasesTreasuryDto,
  SplitAmounts,
  SplitPresetKey,
  addDaysYyyyMmDd,
  applySplitPreset,
  toYyyyMmDd,
} from './types';

interface PoPaymentModalProps {
  open: boolean;
  po: PurchaseOrderDto | null;
  treasury: PurchasesTreasuryDto;
  openShifts: OpenShiftDto[];
  canPayBank: boolean;
  operatorName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function PoPaymentModal({
  open,
  po,
  treasury,
  openShifts,
  canPayBank,
  operatorName,
  onClose,
  onSaved,
}: PoPaymentModalProps) {
  const remainingDue = useMemo(() => {
    if (!po) return 0;
    return Math.max(0, Number((po.totalAmountQar - po.paidAmountQar).toFixed(2)));
  }, [po]);

  const [targetStatus, setTargetStatus] = useState<'PAID' | 'PARTIALLY_PAID' | 'UNPAID'>('PAID');
  const [paymentAmountQar, setPaymentAmountQar] = useState(() => remainingDue.toFixed(2));
  const [discountMode, setDiscountMode] = useState<'QAR' | 'PCT'>('QAR');
  const [discountInput, setDiscountInput] = useState('');
  const [commissionMode, setCommissionMode] = useState<'QAR' | 'PCT'>('QAR');
  const [commissionInput, setCommissionInput] = useState('');
  const [paymentChannel, setPaymentChannel] = useState(canPayBank ? 'BANK' : 'COMPANY_SAFE');
  const [selectedShiftId, setSelectedShiftId] = useState(openShifts[0]?.id || '');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [paymentDueDate, setPaymentDueDate] = useState(
    () => (po ? toYyyyMmDd(po.paymentDueDate) : '') || addDaysYyyyMmDd(30)
  );
  const [notes, setNotes] = useState('');
  const [split, setSplit] = useState<SplitAmounts>({ drawer: 0, safe: 0, bank: 0, credit: 0 });
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeShiftDrawer = useMemo(() => {
    const sh = openShifts.find((s) => s.id === selectedShiftId) || openShifts[0];
    return sh ? sh.drawerCashQar : treasury.drawerCashQar;
  }, [openShifts, selectedShiftId, treasury.drawerCashQar]);

  const rawDiscountVal = Math.max(0, Number(discountInput) || 0);
  const discountQar = useMemo(() => {
    if (targetStatus === 'UNPAID' || rawDiscountVal <= 0) return 0;
    const raw =
      discountMode === 'PCT' ? (remainingDue * rawDiscountVal) / 100 : rawDiscountVal;
    return Number(Math.max(0, raw).toFixed(2));
  }, [discountMode, rawDiscountVal, remainingDue, targetStatus]);

  const effectivePoTotal = useMemo(() => {
    if (!po) return 0;
    return Math.max(0, Number((po.totalAmountQar - discountQar).toFixed(2)));
  }, [po, discountQar]);

  const discountedRemainingDue = useMemo(
    () => Math.max(0, Number((remainingDue - discountQar).toFixed(2))),
    [remainingDue, discountQar]
  );

  const payAmtNum = Math.max(0, Number(paymentAmountQar) || 0);
  const rawCommissionVal = Math.max(0, Number(commissionInput) || 0);
  const commissionDisabled = paymentChannel === 'EXTERNAL' || paymentChannel === 'SUPPLIER_CREDIT';
  const commissionQar = useMemo(() => {
    if (targetStatus === 'UNPAID' || commissionDisabled || rawCommissionVal <= 0 || payAmtNum <= 0) {
      return 0;
    }
    const raw =
      commissionMode === 'PCT' ? (payAmtNum * rawCommissionVal) / 100 : rawCommissionVal;
    return Number(Math.max(0, raw).toFixed(2));
  }, [commissionMode, rawCommissionVal, payAmtNum, commissionDisabled, targetStatus]);

  const totalChannelOutflow = Number((payAmtNum + commissionQar).toFixed(2));
  const splitSum = Number((split.drawer + split.safe + split.bank + split.credit).toFixed(2));
  const splitDiff = Number((payAmtNum - splitSum).toFixed(2));

  const applyDiscountChange = (val: string, mode: 'QAR' | 'PCT') => {
    setDiscountInput(val);
    setDiscountMode(mode);
    const num = Math.max(0, Number(val) || 0);
    const calc =
      num <= 0 ? 0 : Number((mode === 'PCT' ? (remainingDue * num) / 100 : num).toFixed(2));
    const nextRem = Math.max(0, Number((remainingDue - calc).toFixed(2)));
    if (targetStatus === 'PAID') {
      setPaymentAmountQar(nextRem.toFixed(2));
    }
  };

  const handlePreset = (preset: SplitPresetKey) => {
    setSplit(
      applySplitPreset(preset, payAmtNum, split, {
        drawer: activeShiftDrawer,
        safe: treasury.safeCashQar,
        bank: treasury.bankBalanceQar,
        credit: po?.supplierAdvanceCreditQar ?? 0,
      })
    );
  };

  const handleModeSwitch = (mode: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID') => {
    setTargetStatus(mode);
    if (mode === 'PAID') {
      setPaymentAmountQar(discountedRemainingDue.toFixed(2));
    } else if (mode === 'PARTIALLY_PAID') {
      setPaymentAmountQar((discountedRemainingDue / 2).toFixed(2));
    } else {
      setPaymentAmountQar('0.00');
      setDiscountInput('');
      setCommissionInput('');
    }
  };

  const handleSubmit = async () => {
    if (!po) return;
    setErrorMsg(null);

    if (targetStatus === 'UNPAID') {
      if (po.paidAmountQar > 0.01) {
        setErrorMsg(
          `Cannot reset PO to UNPAID because ${formatQar(po.paidAmountQar)} in payments has already been recorded.`
        );
        return;
      }
    } else {
      if (discountQar > remainingDue + 0.01) {
        setErrorMsg(
          `Discount (${formatQar(discountQar)}) cannot exceed remaining balance due (${formatQar(remainingDue)}).`
        );
        return;
      }
      if (payAmtNum <= 0 && discountQar <= 0) {
        setErrorMsg('Payment amount or discount must be greater than 0.00 QAR.');
        return;
      }
      if (paymentChannel === 'SPLIT' && payAmtNum > 0) {
        if (Math.abs(splitDiff) > 0.05) {
          setErrorMsg(`Split parts (${formatQar(splitSum)}) must match payment amount (${formatQar(payAmtNum)}).`);
          return;
        }
        const commDrawer = split.bank <= 0 && split.safe <= 0 && split.drawer > 0 ? commissionQar : 0;
        const commSafe = split.bank <= 0 && split.safe > 0 ? commissionQar : 0;
        const commBank = split.bank > 0 ? commissionQar : 0;
        if (split.drawer + commDrawer > activeShiftDrawer + 0.01) {
          setErrorMsg(`Till part + commission exceeds active shift drawer cash (${formatQar(activeShiftDrawer)}).`);
          return;
        }
        if (split.drawer + split.safe + commDrawer + commSafe > treasury.safeCashQar + 0.01) {
          setErrorMsg(`Combined cash portion + commission exceeds safe cash balance (${formatQar(treasury.safeCashQar)}).`);
          return;
        }
        if (split.bank + commBank > treasury.bankBalanceQar + 0.01) {
          setErrorMsg(`Bank part + commission exceeds bank balance (${formatQar(treasury.bankBalanceQar)}).`);
          return;
        }
        if (split.credit > (po.supplierAdvanceCreditQar ?? 0) + 0.01) {
          setErrorMsg(`Credit part exceeds vendor advance credit (${formatQar(po.supplierAdvanceCreditQar)}).`);
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PAY_PO',
          poId: po.id,
          targetPaymentStatus: targetStatus,
          paymentAmountQar: targetStatus === 'UNPAID' ? 0 : payAmtNum,
          discountQar: targetStatus === 'UNPAID' ? 0 : discountQar,
          commissionQar: targetStatus === 'UNPAID' ? 0 : commissionQar,
          paymentChannel,
          drawerPartQar: split.drawer,
          safePartQar: split.safe,
          bankPartQar: split.bank,
          creditPartQar: split.credit,
          deductFromTreasury: paymentChannel !== 'EXTERNAL',
          shiftId: selectedShiftId || null,
          referenceNumber: referenceNumber.trim() || null,
          paymentDueDate: paymentDueDate || null,
          notes: notes.trim() || null,
          operatorName,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record PO payment.');
      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment error.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !po) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1220] flex items-center gap-2">
              <Banknote className="w-4 h-4 text-emerald-600" />
              Supplier PO Payment & Treasury Settlement — {po.poNumber}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Vendor: <span className="font-semibold text-slate-700">{po.supplierName}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Balance Summary Cards */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
              <div className="text-[10px] font-bold uppercase text-slate-500">
                {discountQar > 0 ? 'Discounted PO Total' : 'PO Total Value'}
              </div>
              <div className="text-sm font-black font-mono text-[#0B1220] mt-0.5">
                {formatQar(effectivePoTotal)}
              </div>
              {discountQar > 0 && (
                <div className="text-[10px] font-mono text-emerald-700 mt-0.5">
                  Was {formatQar(po.totalAmountQar)} (-{formatQar(discountQar)})
                </div>
              )}
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[10px] font-bold uppercase text-emerald-700">Already Paid</div>
              <div className="text-sm font-black font-mono text-emerald-700 mt-0.5">{formatQar(po.paidAmountQar)}</div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="text-[10px] font-bold uppercase text-amber-700">
                {discountQar > 0 ? 'Net Payable Balance' : 'Remaining Balance Due'}
              </div>
              <div className="text-sm font-black font-mono text-amber-800 mt-0.5">
                {formatQar(discountedRemainingDue)}
              </div>
            </div>
          </div>

          {/* Treasury Snapshot */}
          <div className="p-3 rounded-xl bg-[#0B1220] border border-[#1E293B] text-slate-100 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold uppercase text-[10px] tracking-wider text-slate-400">
              Live Liquidity
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Bank: <strong className="text-sky-300 font-mono">{formatQar(treasury.bankBalanceQar)}</strong>
              </span>
              <span>
                Safe Cash: <strong className="text-emerald-300 font-mono">{formatQar(treasury.safeCashQar)}</strong>
              </span>
              <span>
                Open Till: <strong className="text-amber-300 font-mono">{formatQar(activeShiftDrawer)}</strong>
              </span>
              <span>
                Vendor Credit: <strong className="text-blue-300 font-mono">{formatQar(po.supplierAdvanceCreditQar)}</strong>
              </span>
            </div>
          </div>

          {/* Settlement Mode */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => handleModeSwitch('PAID')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                targetStatus === 'PAID'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              Full Settlement
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('PARTIALLY_PAID')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                targetStatus === 'PARTIALLY_PAID'
                  ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                  : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              Partial / Installment Payment
            </button>
            {po.paidAmountQar <= 0.01 && (
              <button
                type="button"
                onClick={() => handleModeSwitch('UNPAID')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-1 transition-all ${
                  targetStatus === 'UNPAID'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" /> Update Terms / Unpaid
              </button>
            )}
          </div>

          {targetStatus !== 'UNPAID' ? (
            <div className="space-y-4 p-4 rounded-xl border border-slate-200 bg-slate-50/70">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[10px] font-bold uppercase text-slate-500">
                      Payment Amount (QAR)
                    </label>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setPaymentAmountQar((discountedRemainingDue / 2).toFixed(2))}
                        className="px-1.5 py-0.5 text-[10px] font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                      >
                        50%
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentAmountQar(discountedRemainingDue.toFixed(2))}
                        className="px-1.5 py-0.5 text-[10px] font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                      >
                        100%
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    value={paymentAmountQar}
                    onChange={(e) => setPaymentAmountQar(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Payment Funding Channel
                  </label>
                  <select
                    value={paymentChannel}
                    onChange={(e) => setPaymentChannel(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                  >
                    {canPayBank && <option value="BANK">Bank Transfer / Corporate Account</option>}
                    <option value="COMPANY_SAFE">Company Safe Cash</option>
                    <option value="CASH_DRAWER">POS Cash Drawer (Open Shift Till)</option>
                    <option value="SUPPLIER_CREDIT">Vendor Advance Credit Balance</option>
                    <option value="SPLIT">Split (Multi-Source Breakdown)</option>
                    <option value="EXTERNAL">External / Record Only (No Treasury Deduction)</option>
                  </select>
                </div>
              </div>

              {/* Supplier Discount (Cuts PO Total) + Channel Commission (Deducted From Same Channel) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 border-t border-slate-200/80">
                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[10px] font-bold uppercase text-emerald-700">
                      Supplier Discount (Cuts PO Total)
                    </label>
                    <div className="flex rounded-md border border-slate-200 overflow-hidden text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => applyDiscountChange(discountInput, 'QAR')}
                        className={`px-2 py-0.5 cursor-pointer ${discountMode === 'QAR' ? 'bg-emerald-600 text-white' : 'bg-slate-50 text-slate-600'}`}
                      >
                        QAR
                      </button>
                      <button
                        type="button"
                        onClick={() => applyDiscountChange(discountInput, 'PCT')}
                        className={`px-2 py-0.5 cursor-pointer ${discountMode === 'PCT' ? 'bg-emerald-600 text-white' : 'bg-slate-50 text-slate-600'}`}
                      >
                        %
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={discountInput}
                      onChange={(e) => applyDiscountChange(e.target.value, discountMode)}
                      placeholder={discountMode === 'PCT' ? 'e.g. 5' : '0.00'}
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-lg bg-slate-50 focus:bg-white"
                    />
                    <span className="text-[11px] font-mono font-bold text-emerald-700 shrink-0">
                      -{formatQar(discountQar)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    New PO Total = <strong className="text-slate-800">{formatQar(effectivePoTotal)}</strong>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[10px] font-bold uppercase text-amber-700">
                      Transfer / Bank Commission Fee
                    </label>
                    <div className="flex rounded-md border border-slate-200 overflow-hidden text-[10px] font-bold">
                      <button
                        type="button"
                        disabled={commissionDisabled}
                        onClick={() => setCommissionMode('QAR')}
                        className={`px-2 py-0.5 cursor-pointer disabled:opacity-40 ${commissionMode === 'QAR' ? 'bg-amber-600 text-white' : 'bg-slate-50 text-slate-600'}`}
                      >
                        QAR
                      </button>
                      <button
                        type="button"
                        disabled={commissionDisabled}
                        onClick={() => setCommissionMode('PCT')}
                        className={`px-2 py-0.5 cursor-pointer disabled:opacity-40 ${commissionMode === 'PCT' ? 'bg-amber-600 text-white' : 'bg-slate-50 text-slate-600'}`}
                      >
                        %
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      disabled={commissionDisabled}
                      value={commissionDisabled ? '' : commissionInput}
                      onChange={(e) => setCommissionInput(e.target.value)}
                      placeholder={commissionDisabled ? 'N/A for channel' : commissionMode === 'PCT' ? 'e.g. 1.5' : '0.00'}
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-lg bg-slate-50 focus:bg-white disabled:opacity-50"
                    />
                    <span className="text-[11px] font-mono font-bold text-amber-700 shrink-0">
                      +{formatQar(commissionQar)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {commissionDisabled ? (
                      <span>Unavailable for {paymentChannel}.</span>
                    ) : (
                      <>
                        Total Cut from <strong className="text-slate-800">{paymentChannel}</strong> ={' '}
                        <strong className="text-rose-700">{formatQar(totalChannelOutflow)}</strong>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {(paymentChannel === 'CASH_DRAWER' ||
                (paymentChannel === 'SPLIT' && split.drawer > 0)) &&
                openShifts.length > 0 && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-600">Deduct From Active Shift:</span>
                    <select
                      value={selectedShiftId}
                      onChange={(e) => setSelectedShiftId(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      {openShifts.map((sh) => (
                        <option key={sh.id} value={sh.id}>
                          {sh.cashierName} — Available: {formatQar(sh.drawerCashQar)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

              {paymentChannel === 'SPLIT' && (
                <div className="p-3 bg-white border border-blue-200 rounded-xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-700">
                      Split Allocated: {formatQar(splitSum)} / Target: {formatQar(payAmtNum)}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          ['SAFE_BANK', 'Safe + Bank'],
                          ['TILL_BANK', 'Till + Bank'],
                          ['TILL_SAFE', 'Till + Safe'],
                          ['THIRD_EACH', '1/3 Each'],
                          ['FILL_SAFE', '+Safe'],
                          ['FILL_BANK', '+Bank'],
                          ['FILL_TILL', '+Till'],
                          ['FILL_CREDIT', '+Credit'],
                        ] as [SplitPresetKey, string][]
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => handlePreset(k)}
                          className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 rounded border border-slate-200"
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Cash Drawer (Till)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={split.drawer}
                        onChange={(e) =>
                          setSplit((s) => ({ ...s, drawer: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Company Safe</label>
                      <input
                        type="number"
                        step="0.01"
                        value={split.safe}
                        onChange={(e) =>
                          setSplit((s) => ({ ...s, safe: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Bank Transfer</label>
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canPayBank}
                        value={split.bank}
                        onChange={(e) =>
                          setSplit((s) => ({ ...s, bank: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Vendor Credit</label>
                      <input
                        type="number"
                        step="0.01"
                        value={split.credit}
                        onChange={(e) =>
                          setSplit((s) => ({ ...s, credit: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  {Math.abs(splitDiff) > 0.05 && (
                    <div className="text-[11px] font-semibold text-amber-700">
                      Difference: {formatQar(splitDiff)}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Reference # / Cheque #
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    placeholder="Transfer / Receipt ref"
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Remaining Balance Due Date
                  </label>
                  <input
                    type="date"
                    value={paymentDueDate}
                    onChange={(e) => setPaymentDueDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Payment Notes
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional note..."
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                    New Payment Due Date
                  </label>
                  <input
                    type="date"
                    value={paymentDueDate}
                    onChange={(e) => setPaymentDueDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                    Term / Note
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Updated payment term notes..."
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Recorded Installment History */}
          {po.payments && po.payments.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Recorded Payments History ({po.payments.length})
              </div>
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left">Paid At</th>
                      <th className="px-3 py-2 text-left">Channel</th>
                      <th className="px-3 py-2 text-left">Ref # / Notes</th>
                      <th className="px-3 py-2 text-left">Operator</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {po.payments.map((pay) => (
                      <tr key={pay.id}>
                        <td className="px-3 py-2 text-slate-600">{formatQatarDate(pay.paidAt)}</td>
                        <td className="px-3 py-2 font-semibold text-slate-700">{pay.paymentChannel}</td>
                        <td className="px-3 py-2 text-slate-500">
                          {pay.referenceNumber ? `[${pay.referenceNumber}] ` : ''}
                          {Number(pay.discountQar || 0) > 0 && (
                            <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-mono text-[10px] font-semibold">
                              Disc -{formatQar(Number(pay.discountQar))}
                            </span>
                          )}
                          {Number(pay.commissionQar || 0) > 0 && (
                            <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-mono text-[10px] font-semibold">
                              Fee {formatQar(Number(pay.commissionQar))}
                            </span>
                          )}
                          {pay.notes || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{pay.operatorName}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                          {formatQar(pay.amountQar)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
          >
            Close
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl flex items-center gap-1.5 disabled:opacity-50"
          >
            <CreditCard className="w-3.5 h-3.5" />
            {submitting
              ? 'Recording...'
              : targetStatus === 'UNPAID'
              ? 'Save Due Date / Terms'
              : 'Record Payment & Update Ledger'}
          </button>
        </div>
      </div>
    </div>
  );
}
