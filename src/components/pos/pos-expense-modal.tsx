'use client';

import React, { useState, useEffect } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { formatQar, toQatarDateTimeInputValue } from '@/lib/utils';
import { Wallet, AlertTriangle, Loader2 } from 'lucide-react';

const EXPENSE_CATEGORIES = [
  'PANTRY_TEA',
  'PACKAGING_BAGS',
  'LOGISTICS_DELIVERY',
  'CLEANING_MAINTENANCE',
  'POS_ROLLS',
  'MARKETING_ADS',
  'UTILITIES_KAHRAMAA',
  'RENT',
  'MISCELLANEOUS',
];

export function PosExpenseModal() {
  const { isExpenseModalOpen, setExpenseModalOpen, showToast } = usePosStore();
  const { user, store, shift, setShift, canPayFromBank } = useSessionStore();

  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('PANTRY_TEA');
  const [source, setSource] = useState<'CASH_DRAWER' | 'COMPANY_TREASURY' | 'CORPORATE_CARD'>(
    shift ? 'CASH_DRAWER' : 'COMPANY_TREASURY'
  );
  const [paidTo, setPaidTo] = useState('');
  const [receiptNo, setReceiptNo] = useState('');
  const [notes, setNotes] = useState('');
  const [expenseDate, setExpenseDate] = useState(() => toQatarDateTimeInputValue(new Date()));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isExpenseModalOpen) return;
    const t = setTimeout(() => {
      setExpenseDate(toQatarDateTimeInputValue(new Date()));
      setError('');
    }, 0);
    return () => clearTimeout(t);
  }, [isExpenseModalOpen]);

  if (!isExpenseModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!title.trim()) {
      setError('Expense description is required.');
      return;
    }
    if (isNaN(amt) || amt <= 0) {
      setError('Enter a valid positive amount.');
      return;
    }
    if (source === 'CASH_DRAWER' && !shift) {
      setError('Open a register shift before paying out of Cash Drawer.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          amountQar: amt,
          category,
          paymentSource: source,
          expenseDate,
          shiftId: shift?.id,
          storeId: store?.id || 'STORE-MAIN',
          paidTo: paidTo.trim() || undefined,
          receiptNumber: receiptNo.trim() || undefined,
          notes: notes.trim() || undefined,
          recordedBy: user?.fullName || 'Cashier',
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to record expense');

      if (source === 'CASH_DRAWER' && shift) {
        setShift({
          ...shift,
          expectedClosingCash: Math.max(0, shift.expectedClosingCash - amt),
          pettyCashOutAmount: (shift.pettyCashOutAmount || 0) + amt,
        });
      }

      showToast('Expense Recorded', `${formatQar(amt)} (${title.trim()}) logged`, true);
      setTitle('');
      setAmount('');
      setPaidTo('');
      setReceiptNo('');
      setNotes('');
      setExpenseModalOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Expense failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ResponsiveDialog
      open={isExpenseModalOpen}
      onClose={() => setExpenseModalOpen(false)}
      title="Quick Store Expense (+Exp)"
      subtitle="Deducts cash drawer petty cash or treasury with full audit voucher"
      icon={<Wallet size={15} className="text-amber-700" />}
      maxWidthClass="sm:max-w-md"
      bodyClassName="p-4 space-y-3 text-xs"
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setExpenseModalOpen(false)}
            className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : 'Record Expense Voucher'}
          </button>
        </div>
      }
    >
      {error && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div>
        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
          Payment Source
        </label>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => setSource('CASH_DRAWER')}
            className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              source === 'CASH_DRAWER'
                ? 'bg-[#0B1220] text-white border-[#0B1220]'
                : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            Cash Drawer
          </button>
          <button
            type="button"
            onClick={() => setSource('COMPANY_TREASURY')}
            className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              source === 'COMPANY_TREASURY'
                ? 'bg-[#0B1220] text-white border-[#0B1220]'
                : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            Safe Vault
          </button>
          {canPayFromBank() && (
            <button
              type="button"
              onClick={() => setSource('CORPORATE_CARD')}
              className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                source === 'CORPORATE_CARD'
                  ? 'bg-[#0B1220] text-white border-[#0B1220]'
                  : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              Bank / Card
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2 text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
          >
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
            Amount (QAR) *
          </label>
          <input
            type="number"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 font-mono font-bold text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
          />
        </div>
      </div>

      <div>
        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
          Description / Purpose *
        </label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Pantry supplies, courier tip, bags..."
          className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
        />
      </div>

      <div>
        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
          Expense Date &amp; Time (Qatar) *
        </label>
        <input
          type="datetime-local"
          required
          value={expenseDate}
          onChange={(e) => setExpenseDate(e.target.value)}
          className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <input
          type="text"
          value={paidTo}
          onChange={(e) => setPaidTo(e.target.value)}
          placeholder="Paid to / Vendor (opt.)"
          className="h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
        />
        <input
          type="text"
          value={receiptNo}
          onChange={(e) => setReceiptNo(e.target.value)}
          placeholder="Receipt # (opt.)"
          className="h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
        />
      </div>

      <div>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Notes / voucher remarks (opt.)"
          className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
        />
      </div>
    </ResponsiveDialog>
  );
}
