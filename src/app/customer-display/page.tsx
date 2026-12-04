'use client';

import React, { useState, useEffect, useSyncExternalStore } from 'react';
import { usePosStore } from '@/stores/pos-store';
import {
  CUSTOMER_DISPLAY_CHANNEL,
  CUSTOMER_DISPLAY_STATE_KEY,
  CustomerDisplayStatePayload,
  readCustomerDisplayState,
  broadcastCustomerRating,
} from '@/lib/customer-display-sync';
import { formatQar, formatOpticalSpecs } from '@/lib/utils';
import { Eye, ShoppingBag, Star, CheckCircle2, CreditCard } from 'lucide-react';

const emptySubscribe = () => () => {};

export default function CustomerDisplayPage() {
  const { lines, customerName, orderChannel, getSubtotal, getDiscountTotal, deliveryFee, getGrandTotal, isTestMode } =
    usePosStore();

  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [liveState, setLiveState] = useState<CustomerDisplayStatePayload | null>(null);
  const [brandNameEn, setBrandNameEn] = useState('EyeNova Optical Trading');
  const [brandSubtitle, setBrandSubtitle] = useState('Doha, Qatar • Premium Eyewear & Contact Lenses');
  const [rating, setRating] = useState<number>(0);
  const [ratedInvoice, setRatedInvoice] = useState<string>('');

  useEffect(() => {
    let ignore = false;
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!ignore && d?.profile) {
          if (d.profile.nameEn) setBrandNameEn(d.profile.nameEn);
          if (d.profile.addressEn) {
            setBrandSubtitle(`${d.profile.addressEn}${d.profile.phone ? ` · ${d.profile.phone}` : ''}`);
          }
        }
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    const initial = readCustomerDisplayState();
    if (initial) setLiveState(initial);

    let bc: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      bc = new BroadcastChannel(CUSTOMER_DISPLAY_CHANNEL);
      bc.onmessage = (evt) => {
        const data = evt.data;
        if (data && data.phase) {
          setLiveState(data as CustomerDisplayStatePayload);
          if (data.phase === 'CART' && (data.lines || []).length > 0) {
            setRating(0);
            setRatedInvoice('');
          }
        }
      };
    }

    const onStorage = (evt: StorageEvent) => {
      if (evt.key === CUSTOMER_DISPLAY_STATE_KEY && evt.newValue) {
        try {
          const parsed = JSON.parse(evt.newValue) as CustomerDisplayStatePayload;
          setLiveState(parsed);
          if (parsed.phase === 'CART' && (parsed.lines || []).length > 0) {
            setRating(0);
            setRatedInvoice('');
          }
        } catch {}
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      if (bc) bc.close();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  if (!mounted) return null;

  const active = liveState || {
    phase: 'CART' as const,
    updatedAt: 0,
    customerName: customerName || 'Walk-in Customer',
    orderChannel,
    lines,
    subtotal: getSubtotal(),
    discount: getDiscountTotal(),
    deliveryFee,
    grandTotal: getGrandTotal(),
    isTestMode,
  };

  const totalItemsCount = (active.lines || []).reduce((s, i) => s + i.quantity, 0);

  const handleRate = (stars: number) => {
    setRating(stars);
    setRatedInvoice(active.invoiceNumber || '');
    broadcastCustomerRating(stars, active.invoiceNumber);
  };

  return (
    <div className="h-screen max-h-screen overflow-hidden bg-[#070D19] text-slate-100 flex flex-col justify-between p-4 sm:p-6 select-none font-sans">
      {/* Top Header */}
      <header className="flex items-center justify-between border-b border-[#1E293B] pb-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-white p-1 flex items-center justify-center shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="EyeNova" className="w-full h-full object-contain" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-white truncate">
              {brandNameEn}
            </h1>
            <p className="text-[11px] font-mono text-slate-400 truncate">{brandSubtitle}</p>
          </div>
        </div>

        <div className="text-right shrink-0">
          <span className="text-[10px] font-mono text-slate-400 block uppercase tracking-wider">
            Customer
          </span>
          <span className="text-xs sm:text-sm font-semibold text-white block truncate max-w-[240px]">
            {active.customerName || 'Valued Customer'}
          </span>
        </div>
      </header>

      {/* Main Content Area */}
      {active.phase === 'SALE_COMPLETED' ? (
        <div className="flex-1 my-4 bg-[#0B1220] border border-[#1E293B] rounded-2xl p-6 flex flex-col items-center justify-center text-center gap-5">
          <div className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
            <CheckCircle2 size={36} />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-2xl font-bold text-white">Thank You for Your Visit!</h2>
            <p className="text-sm text-slate-300 font-mono">
              Invoice {active.invoiceNumber || ''} · Total {formatQar(active.grandTotal)}
              {active.changeDue && active.changeDue > 0
                ? ` · Change Due: ${formatQar(active.changeDue)}`
                : ''}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#070D19] border border-[#1E293B] space-y-2.5 max-w-md w-full">
            <p className="text-xs font-mono uppercase tracking-wider text-slate-400">
              How was your experience today?
            </p>
            <div className="flex items-center justify-center gap-2">
              {[1, 2, 3, 4, 5].map((stars) => (
                <button
                  key={stars}
                  type="button"
                  onClick={() => handleRate(stars)}
                  className={`p-2 rounded-xl border transition cursor-pointer ${
                    rating >= stars
                      ? 'bg-amber-500/20 border-amber-400 text-amber-400 scale-105'
                      : 'bg-[#131C2E] border-[#1E293B] text-slate-500 hover:text-amber-300'
                  }`}
                >
                  <Star size={26} fill={rating >= stars ? 'currentColor' : 'none'} />
                </button>
              ))}
            </div>
            {rating > 0 && (
              <p className="text-xs text-[#60A5FA] font-mono">
                Thank you for your {rating}-star feedback
                {ratedInvoice ? ` on ${ratedInvoice}` : ''}!
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 my-4 grid grid-cols-1 md:grid-cols-3 gap-4 overflow-hidden min-h-0">
          {/* Scanned Items List */}
          <div className="md:col-span-2 bg-[#0B1220] border border-[#1E293B] rounded-xl p-3.5 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#1E293B] pb-2 mb-2 text-xs font-mono text-slate-400 uppercase tracking-wider shrink-0">
              <div className="flex items-center gap-1.5">
                <ShoppingBag size={14} className="text-[#60A5FA]" />
                <span>Order Summary</span>
              </div>
              <span>{totalItemsCount} items</span>
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {active.lines.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-2">
                  <Eye size={36} className="text-[#3B82F6] animate-pulse" />
                  <p className="text-sm font-medium text-slate-200">Ready for your optical order</p>
                  <p className="text-xs font-mono text-slate-500">
                    Selected lenses and frames will appear here live.
                  </p>
                </div>
              ) : (
                active.lines.map((line) => {
                  const unitEffective = Number(line.unitPrice || 0) + Number(line.lensPrice || 0);
                  const specs = formatOpticalSpecs(line);
                  return (
                    <div
                      key={line.lineId}
                      className="bg-[#131C2E] border border-[#1E293B] p-3 rounded-lg flex items-center justify-between gap-3"
                    >
                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold text-xs sm:text-sm text-white truncate">
                          {line.titleEn}
                        </h3>
                        {specs && specs !== 'Standard' && (
                          <p className="text-[11px] font-mono text-[#60A5FA] truncate mt-0.5">
                            {specs}
                          </p>
                        )}
                        <span className="text-[11px] text-slate-400 font-mono tabular-nums truncate block">
                          {formatQar(unitEffective)} each
                        </span>
                      </div>

                      <div className="text-right shrink-0 font-mono">
                        <span className="text-xs text-[#60A5FA] block tabular-nums">
                          Qty: {line.quantity}
                        </span>
                        <span className="text-sm sm:text-base font-semibold text-white block tabular-nums">
                          {formatQar(unitEffective * line.quantity)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Running Totals & Payment Status */}
          <div className="bg-[#0B1220] border border-[#1E293B] rounded-xl p-4 flex flex-col justify-between">
            <div className="space-y-3">
              <h2 className="text-xs font-mono text-slate-400 uppercase tracking-wider border-b border-[#1E293B] pb-2">
                Payment Summary
              </h2>

              {active.phase === 'PAYMENT_PROMPT' && (
                <div
                  className={`p-2.5 rounded-lg text-xs flex items-center gap-2 font-mono border ${
                    active.paymentMethod === 'FAWRAN'
                      ? 'bg-teal-500/20 border-teal-400/50 text-teal-200'
                      : 'bg-[#1D4ED8]/20 border-[#3B82F6]/40 text-blue-200'
                  }`}
                >
                  <CreditCard
                    size={14}
                    className={`shrink-0 animate-pulse ${
                      active.paymentMethod === 'FAWRAN' ? 'text-teal-300' : 'text-[#60A5FA]'
                    }`}
                  />
                  <span>
                    {active.paymentMethod === 'FAWRAN'
                      ? 'Please complete Fawran instant transfer / يرجى التحويل عبر فورا'
                      : `Ready for payment (${active.paymentMethod || 'POS'})`}
                  </span>
                </div>
              )}

              <div className="space-y-1.5 text-xs font-mono">
                <div className="flex justify-between text-slate-300">
                  <span>Subtotal:</span>
                  <span className="font-semibold tabular-nums">{formatQar(active.subtotal)}</span>
                </div>
                {active.discount > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span>Discount:</span>
                    <span className="font-semibold tabular-nums">
                      -{formatQar(active.discount)}
                    </span>
                  </div>
                )}
                {active.deliveryFee > 0 && (
                  <div className="flex justify-between text-slate-300">
                    <span>Delivery Fee:</span>
                    <span className="font-semibold tabular-nums">
                      +{formatQar(active.deliveryFee)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-[#1D4ED8]/20 border border-[#3B82F6]/45 text-white rounded-xl p-4 text-center my-3">
              <span className="text-[10px] font-mono font-medium uppercase tracking-wider text-blue-300 block mb-1">
                Total Amount Payable
              </span>
              <span className="text-2xl sm:text-3xl font-mono font-bold tracking-tight tabular-nums block text-white">
                {formatQar(active.grandTotal)}
              </span>
            </div>

            <div className="text-center text-xs font-mono text-slate-400 space-y-0.5">
              <p>Cards, Fawran &amp; Contactless Payments Accepted</p>
              <p className="text-[10px] text-slate-500">NAPS • Visa • Mastercard • Fawran • Apple Pay</p>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="text-center text-xs font-mono text-slate-500 border-t border-[#1E293B] pt-2 shrink-0 flex items-center justify-between">
        <span>Thank you for choosing EyeNova Optical</span>
        {active.isTestMode && <span className="text-[#60A5FA]">TRAINING MODE</span>}
      </footer>
    </div>
  );
}
