'use client';

import React, { useState } from 'react';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { AnimatedQar } from '@/components/shared/animated-number';
import { Banknote, CreditCard, Split, AlertTriangle, Loader2, Check, Zap } from 'lucide-react';

interface DeliveryPaymentModalProps {
  open: boolean;
  onClose: () => void;
  order: {
    id: string;
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    totalQar: number;
    trackingNumber?: string | null;
  } | null;
  onSuccess: () => void;
}

export function DeliveryPaymentModal({
  open,
  onClose,
  order,
  onSuccess,
}: DeliveryPaymentModalProps) {
  const [method, setMethod] = useState<'CASH' | 'CARD' | 'FAWRAN' | 'SPLIT'>('CASH');
  const [splitCash, setSplitCash] = useState('');
  const [tracking, setTracking] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open || !order) return null;

  const total = Number(order.totalQar || 0);
  const splitCashNum = method === 'SPLIT' ? (parseFloat(splitCash) || total / 2) : 0;
  const splitCardNum = method === 'SPLIT' ? Math.max(0, Math.round((total - splitCashNum) * 100) / 100) : 0;

  const handleSubmit = async () => {
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          action: 'COMPLETE_DELIVERY_PAYMENT',
          paymentMethod: method,
          splitCashAmount: method === 'SPLIT' ? splitCashNum : undefined,
          splitCardAmount: method === 'SPLIT' ? splitCardNum : undefined,
          trackingNumber: tracking.trim() || order.trackingNumber || undefined,
          paymentReference: reference.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to complete delivery payment collection');
      }
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Payment collection failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ResponsiveDialog
      open={open}
      onClose={onClose}
      disableDismiss={submitting}
      title={`Collect Delivery Payment · #${order.orderNumber}`}
      subtitle={`${order.customerName} (${order.customerPhone})`}
      icon={<Banknote size={15} className="text-emerald-700" />}
      maxWidthClass="sm:max-w-md"
      bodyClassName="p-4 space-y-3 text-xs"
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <>
                <Check size={14} /> Collect Payment &amp; Mark Delivered
              </>
            )}
          </button>
        </div>
      }
    >
      <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl flex items-center justify-between">
        <span className="text-slate-600 font-medium">Amount Due on Delivery:</span>
        <AnimatedQar value={total} className="font-mono font-bold text-base text-emerald-700" />
      </div>

      <div>
        <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
          Collected Payment Method
        </label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={() => setMethod('CASH')}
            className={`h-9 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
              method === 'CASH'
                ? 'bg-[#0B1220] text-white border-[#0B1220]'
                : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            <Banknote size={13} /> Cash
          </button>
          <button
            type="button"
            onClick={() => setMethod('CARD')}
            className={`h-9 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
              method === 'CARD'
                ? 'bg-[#0B1220] text-white border-[#0B1220]'
                : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            <CreditCard size={13} /> Card
          </button>
          <button
            type="button"
            onClick={() => setMethod('FAWRAN')}
            className={`h-9 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
              method === 'FAWRAN'
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-teal-800 border-[#E2E8F0] hover:bg-teal-50'
            }`}
          >
            <Zap size={13} /> Fawran
          </button>
          <button
            type="button"
            onClick={() => {
              setMethod('SPLIT');
              setSplitCash((total / 2).toFixed(2));
            }}
            className={`h-9 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition ${
              method === 'SPLIT'
                ? 'bg-[#0B1220] text-white border-[#0B1220]'
                : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            <Split size={13} /> Split
          </button>
        </div>
      </div>

      {method === 'SPLIT' && (
        <div className="grid grid-cols-2 gap-2.5 p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl">
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">Cash Part (QAR)</label>
            <input
              type="number"
              step="0.01"
              value={splitCash}
              onChange={(e) => setSplitCash(e.target.value)}
              className="w-full h-9 bg-white border border-[#CBD5E1] rounded-lg px-2.5 font-mono text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">Card Part (QAR)</label>
            <input
              type="text"
              readOnly
              value={splitCardNum.toFixed(2)}
              className="w-full h-9 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-slate-700"
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[10px] text-slate-500 mb-1">Courier / AWB (Optional)</label>
          <input
            type="text"
            value={tracking}
            onChange={(e) => setTracking(e.target.value)}
            placeholder={order.trackingNumber || 'Driver / AWB'}
            className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10px] text-slate-500 mb-1">Payment Ref (Optional)</label>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Auth / Receipt #"
            className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label className="block text-[10px] text-slate-500 mb-1">Delivery Notes</label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional note..."
          className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
        />
      </div>

      {(method === 'CARD' || method === 'FAWRAN' || (method === 'SPLIT' && splitCardNum > 0)) && (
        <div className="p-2.5 bg-amber-50/80 border border-amber-200 rounded-xl text-amber-900 text-[11px] flex items-start gap-2">
          <AlertTriangle size={14} className="text-amber-700 shrink-0 mt-0.5" />
          <span>
            Card / Bank collected ({method === 'SPLIT' ? splitCardNum.toFixed(2) : total.toFixed(2)} QAR) stays{' '}
            <strong>PENDING_SETTLEMENT</strong> (0.00 QAR added to Bank) until fees are entered and settled in Bank Settlement.
          </span>
        </div>
      )}

      {error && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </ResponsiveDialog>
  );
}
