'use client';

import React, { useState } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { formatQar } from '@/lib/utils';
import { Coins, AlertTriangle, Loader2 } from 'lucide-react';

export function TillActionModal() {
  const { isTillActionModalOpen, tillActionMode, setTillActionModalOpen, setShiftModalOpen, showToast } =
    usePosStore();
  const { store, shift, setShift, canPayFromBank } = useSessionStore();

  const [amount, setAmount] = useState('');
  const [source, setSource] = useState<'COMPANY_SAFE' | 'BANK' | 'CAPITAL_TOPUP'>('COMPANY_SAFE');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!isTillActionModalOpen) return null;

  const isAddFloat = tillActionMode === 'ADD_FLOAT';

  const handleConfirm = async () => {
    if (!shift) {
      setError('No active shift is open. Open your register shift first.');
      return;
    }
    const amt = parseFloat(amount);
    if (isNaN(amt) || amt <= 0) {
      setError('Please enter a valid positive amount.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: isAddFloat ? 'CASH_IN' : 'SAFE_DROP',
          shiftId: shift.id,
          amount: amt,
          source,
          reason: reason.trim() || (isAddFloat ? 'Shift Float Top-Up' : 'Mid-Day Safe Drop'),
          storeId: store?.id || 'STORE-MAIN',
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Till action failed');

      setShift({
        ...shift,
        expectedClosingCash: isAddFloat
          ? shift.expectedClosingCash + amt
          : Math.max(0, shift.expectedClosingCash - amt),
        cashInAmount: isAddFloat ? (shift.cashInAmount || 0) + amt : shift.cashInAmount,
        pettyCashOutAmount: !isAddFloat ? (shift.pettyCashOutAmount || 0) + amt : shift.pettyCashOutAmount,
      });

      showToast(
        isAddFloat ? 'Float Added to Drawer' : 'Cash Dropped to Safe',
        `${formatQar(amt)} logged cleanly`,
        true
      );
      setAmount('');
      setReason('');
      setTillActionModalOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Till operation failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ResponsiveDialog
      open={isTillActionModalOpen}
      onClose={() => setTillActionModalOpen(false)}
      title={isAddFloat ? 'Add Cash Float (Till In)' : 'Cash Drop to Safe (Till Out)'}
      subtitle="Audited register drawer cash movement log"
      icon={<Coins size={15} className="text-[#1D4ED8]" />}
      maxWidthClass="sm:max-w-md"
      bodyClassName="p-4 space-y-3 text-xs"
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTillActionModalOpen(false)}
            className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || !shift}
            onClick={handleConfirm}
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 size={14} className="animate-spin" />
            ) : isAddFloat ? (
              'Add Float to Drawer'
            ) : (
              'Drop to Company Safe'
            )}
          </button>
        </div>
      }
    >
      {!shift && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-2 text-amber-900">
          <span>Open a register shift first to log till cash movements.</span>
          <button
            type="button"
            onClick={() => {
              setTillActionModalOpen(false);
              setShiftModalOpen(true);
            }}
            className="px-2.5 py-1 rounded-lg bg-amber-800 text-white font-semibold cursor-pointer shrink-0"
          >
            Open Shift
          </button>
        </div>
      )}

      {error && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {isAddFloat && (
        <div>
          <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
            Cash Source
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => setSource('COMPANY_SAFE')}
              className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                source === 'COMPANY_SAFE'
                  ? 'bg-[#0B1220] text-white border-[#0B1220]'
                  : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              Safe Cash
            </button>
            {canPayFromBank() && (
              <button
                type="button"
                onClick={() => setSource('BANK')}
                className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  source === 'BANK'
                    ? 'bg-[#0B1220] text-white border-[#0B1220]'
                    : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                Bank Account
              </button>
            )}
            <button
              type="button"
              onClick={() => setSource('CAPITAL_TOPUP')}
              className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                source === 'CAPITAL_TOPUP'
                  ? 'bg-[#0B1220] text-white border-[#0B1220]'
                  : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              Owner Injection
            </button>
          </div>
        </div>
      )}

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
          className="w-full h-11 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 text-base font-mono font-bold text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
        />
      </div>

      <div>
        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
          Reason / Notes *
        </label>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={isAddFloat ? 'e.g. Change bills from safe...' : 'e.g. Mid-day vault drop...'}
          className="w-full h-10 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
        />
      </div>
    </ResponsiveDialog>
  );
}
