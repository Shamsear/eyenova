'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Shell } from '@/components/layout/shell';
import { CatalogGrid } from '@/components/pos/catalog-grid';
import { CartTable } from '@/components/pos/cart-table';
import { PaymentModal } from '@/components/pos/payment-modal';
import { ReceiptModal } from '@/components/pos/receipt-modal';
import { CustomerModal } from '@/components/pos/customer-modal';
import { HoldSalesModal } from '@/components/pos/hold-sales-modal';
import { LensConfigModal } from '@/components/pos/lens-config-modal';
import { ExchangeModal } from '@/components/pos/exchange-modal';
import { QuotationModal } from '@/components/pos/quotation-modal';
import { PosExpenseModal } from '@/components/pos/pos-expense-modal';
import { TillActionModal } from '@/components/pos/till-action-modal';
import { PosOnlineOrdersModal } from '@/components/pos/pos-online-orders-modal';
import { PrintReceiptArea } from '@/components/shared/print-receipt';
import { useBarcodeScanner } from '@/hooks/use-barcode-scanner';
import { useHotkeys } from '@/hooks/use-hotkeys';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { formatQar } from '@/lib/utils';
import {
  ShoppingCart,
  ChevronUp,
  CreditCard,
  FileText,
  ArrowLeftRight,
  Wallet,
  ArrowDownCircle,
  ArrowUpCircle,
  Globe,
  FlaskConical,
  Tv,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

function playOnlineOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.12);
      gain.gain.setValueAtTime(0.08, now + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.12);
      osc.stop(now + i * 0.12 + 0.2);
    });
  } catch {}
}

export default function PosPage() {
  const [compactCartOpen, setCompactCartOpen] = useState(false);
  const [pendingOnlineCount, setPendingOnlineCount] = useState(0);
  const prevOnlineCountRef = useRef<number | null>(null);

  const { isLoggedIn, isStationLocked, canUseShift } = useSessionStore();
  const {
    lines,
    selectedLineId,
    isTestMode,
    editingInvoiceNumber,
    toggleTestMode,
    cancelEditingInvoice,
    incrementLineQuantity,
    addLine,
    setPaymentModalOpen,
    setCustomerModalOpen,
    setHeldSalesModalOpen,
    setExchangeModalOpen,
    setQuotationModalOpen,
    setExpenseModalOpen,
    setTillActionModalOpen,
    setOnlineOrdersModalOpen,
    holdCurrentSale,
    getGrandTotal,
    getItemCount,
    showToast,
  } = usePosStore();

  const grandTotal = getGrandTotal();
  const itemCount = getItemCount();
  const lastLine = lines.length > 0 ? lines[lines.length - 1] : null;
  const allowTillActions = canUseShift();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rawPreload = sessionStorage.getItem('eyenova_pos_preload');
    if (!rawPreload) return;
    sessionStorage.removeItem('eyenova_pos_preload');
    try {
      const payload = JSON.parse(rawPreload);
      const store = usePosStore.getState();
      if (payload?.customer) {
        store.clearCart();
        store.setCustomer({
          id: payload.customer.id || null,
          name: payload.customer.fullName || payload.customer.name || 'Customer',
          phone: payload.customer.phone || '',
          email: payload.customer.email || undefined,
          storeCreditQar: Number(payload.customer.storeCreditQar || 0),
        });
      }
      if (Array.isArray(payload?.items)) {
        for (const it of payload.items) {
          if (it?.product) {
            store.addLine(it.product, {
              power: it.power !== null && it.power !== undefined ? String(it.power) : undefined,
              cylinder: it.cylinder !== null && it.cylinder !== undefined ? String(it.cylinder) : undefined,
              axis: it.axis ?? null,
              addPower: it.addPower || null,
              isPlano: Boolean(it.isPlano),
              quantity: Math.max(1, Number(it.quantity || 1)),
            });
          }
        }
      }
      showToast(
        'Loaded into POS',
        payload?.items?.length
          ? `Loaded ${payload.customer?.fullName || 'customer'} & ${payload.items.length} reorder item(s).`
          : `Selected customer ${payload.customer?.fullName || 'client'} for checkout.`,
        true
      );
    } catch {}
  }, [showToast]);

  // Poll pending online orders for badge & chime alert matching POS OnlineOrderNotifierService
  useEffect(() => {
    if (!isLoggedIn || isStationLocked) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch('/api/online-orders?limit=25', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!active || !Array.isArray(data.orders)) return;
        const pending = data.orders.filter(
          (o: { orderStatus?: string }) =>
            !['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED'].includes(
              (o.orderStatus || '').toUpperCase()
            )
        ).length;
        if (prevOnlineCountRef.current !== null && pending > prevOnlineCountRef.current) {
          playOnlineOrderChime();
          showToast('New Online Order', `${pending} online order(s) awaiting dispatch`, true);
        }
        prevOnlineCountRef.current = pending;
        setPendingOnlineCount(pending);
      } catch {}
    };

    poll();
    const timer = setInterval(poll, 20000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isLoggedIn, isStationLocked, showToast]);

  // Global Barcode Scanner Integration
  useBarcodeScanner({
    onScan: async (scannedCode) => {
      try {
        const res = await fetch(`/api/products?q=${encodeURIComponent(scannedCode)}&limit=1`);
        const data = await res.json();
        if (data.products && data.products.length > 0) {
          const product = data.products[0];
          addLine(product);
          showToast('Barcode Scanned', `${product.titleEn} added to cart`, true);
        } else {
          showToast('Barcode Not Found', `No optical product matches code: ${scannedCode}`, false);
        }
      } catch (err) {
        console.error('Barcode lookup error:', err);
      }
    },
  });

  // POS Register Keyboard Shortcuts (F1 - F12, +, -)
  useHotkeys({
    onF1: () => {
      const searchInput = document.getElementById('pos-catalog-search') as HTMLInputElement | null;
      searchInput?.focus();
      searchInput?.select();
    },
    onF2: () => setCustomerModalOpen(true),
    onF3: () => {
      if (lines.length > 0) {
        holdCurrentSale();
        showToast('Cart Parked', 'Current sale moved to held queue', true);
      }
    },
    onF4: () => setHeldSalesModalOpen(true),
    onF6: () => {
      if (lines.length > 0) setPaymentModalOpen(true, 'CASH');
    },
    onF7: () => {
      if (lines.length > 0) setPaymentModalOpen(true, 'CARD');
    },
    onF8: () => {
      if (lines.length > 0) setPaymentModalOpen(true, 'SPLIT');
    },
    onF9: () => {
      if (lines.length > 0) setPaymentModalOpen(true, 'FAWRAN');
    },
    onF10: () => {
      if (allowTillActions) setTillActionModalOpen(true, 'ADD_FLOAT');
    },
    onF11: () => toggleTestMode(),
    onF12: () => {
      if (lines.length > 0) setPaymentModalOpen(true);
    },
    onPlus: () => {
      if (selectedLineId) incrementLineQuantity(selectedLineId, 1);
    },
    onMinus: () => {
      if (selectedLineId) incrementLineQuantity(selectedLineId, -1);
    },
  });

  return (
    <Shell title="POS Counter Register" subtitle="Fast Optical Checkout" lockViewport>
      <div className="flex-1 min-h-0 w-full h-full flex flex-col lg:flex-row overflow-hidden relative bg-[#F5F7FA]">
        {/* Left / Main: Toolbar + Product Catalog */}
        <div className="flex-1 min-w-0 min-h-0 h-full flex flex-col overflow-hidden">
          {/* Edit-in-POS Banner */}
          {editingInvoiceNumber && (
            <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 flex items-center justify-between text-xs text-amber-900 shrink-0">
              <span>
                Editing Invoice <strong>#{editingInvoiceNumber}</strong> — submitting checkout replaces previous items &amp; ledger safely.
              </span>
              <button
                type="button"
                onClick={cancelEditingInvoice}
                className="px-2 py-0.5 rounded bg-amber-900 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              >
                <X size={11} /> Cancel Edit
              </button>
            </div>
          )}

          {/* POS Operational Utility Bar */}
          <div className="bg-white border-b border-[#E2E8F0] px-2.5 sm:px-3.5 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 text-[11px] font-semibold">
            <button
              type="button"
              disabled={lines.length === 0}
              onClick={() => setQuotationModalOpen(true)}
              className="h-7 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8] disabled:opacity-40 text-slate-700 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
            >
              <FileText size={12} className="text-[#1D4ED8]" /> Quotation
            </button>

            <button
              type="button"
              onClick={() => setExchangeModalOpen(true)}
              className="h-7 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8] text-slate-700 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
            >
              <ArrowLeftRight size={12} className="text-[#1D4ED8]" /> Exchange
            </button>

            <button
              type="button"
              onClick={() => setExpenseModalOpen(true)}
              className="h-7 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-amber-50 hover:border-amber-200 text-slate-700 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
            >
              <Wallet size={12} className="text-amber-700" /> +Expense
            </button>

            {allowTillActions && (
              <>
                <button
                  type="button"
                  onClick={() => setTillActionModalOpen(true, 'ADD_FLOAT')}
                  className="h-7 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-emerald-50 hover:border-emerald-200 text-slate-700 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                >
                  <ArrowDownCircle size={12} className="text-emerald-700" /> Float In
                </button>
                <button
                  type="button"
                  onClick={() => setTillActionModalOpen(true, 'SAFE_DROP')}
                  className="h-7 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-rose-50 hover:border-rose-200 text-slate-700 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                >
                  <ArrowUpCircle size={12} className="text-rose-700" /> Safe Drop
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setOnlineOrdersModalOpen(true)}
              className={`h-7 px-2.5 rounded-lg border flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                pendingOnlineCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-slate-700 hover:bg-[#EFF6FF] hover:border-[#BFDBFE]'
              }`}
            >
              <Globe size={12} className={pendingOnlineCount > 0 ? 'text-amber-700 animate-pulse' : 'text-slate-500'} />
              <span>Online Queue</span>
              {pendingOnlineCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-700 text-white text-[10px] font-mono font-bold">
                  {pendingOnlineCount}
                </span>
              )}
            </button>

            <div className="flex-1" />

            <button
              type="button"
              onClick={toggleTestMode}
              title="Toggle Training / Test Simulation Mode (No DB/Stock mutation)"
              className={`h-7 px-2.5 rounded-lg border flex items-center gap-1 shrink-0 cursor-pointer font-mono transition-colors ${
                isTestMode
                  ? 'bg-[#0B1220] text-[#60A5FA] border-[#1D4ED8]'
                  : 'bg-[#F8FAFC] text-slate-600 border-[#E2E8F0] hover:bg-slate-100 hover:text-[#0B1220]'
              }`}
            >
              <FlaskConical size={12} />
              <span>{isTestMode ? 'Test Mode ON' : 'Training Mode'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                window.open('/customer-display', 'eyenova_customer_display', 'width=1100,height=720')
              }
              title="Open Live Second Screen Customer Display"
              className="h-7 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8] text-slate-700 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
            >
              <Tv size={12} className="text-[#1D4ED8]" /> Display
            </button>
          </div>

          <CatalogGrid />
        </div>

        {/* Phone & Tablet Portrait (< lg): Persistent Docked Bottom Cart Bar */}
        <div className="lg:hidden absolute bottom-3 inset-x-3 z-20 pointer-events-none">
          <div className="pointer-events-auto bg-[#0B1220] text-slate-50 rounded-2xl p-2 shadow-xl border border-[#1E293B] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setCompactCartOpen(true)}
              className="flex items-center gap-2.5 flex-1 min-w-0 text-left px-1.5 py-1 rounded-xl hover:bg-[#131C2E] transition cursor-pointer"
            >
              <span className="w-9 h-9 rounded-xl bg-[#1D4ED8] text-white text-xs font-mono font-bold flex items-center justify-center tabular-nums shrink-0">
                {itemCount}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums text-white">
                    {formatQar(grandTotal)}
                  </span>
                  <ChevronUp size={13} className="text-slate-400 shrink-0" />
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {lastLine
                    ? `${lastLine.titleEn}${lines.length > 1 ? ` +${lines.length - 1} more` : ''}`
                    : 'Tap to open cart · Scan or tap product'}
                </div>
              </div>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setCompactCartOpen(true)}
                className="h-10 px-3 rounded-xl bg-[#131C2E] hover:bg-[#1E293B] text-slate-100 border border-[#1E293B] text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              >
                <ShoppingCart size={14} />
                <span className="hidden sm:inline">Cart</span>
              </button>

              <button
                type="button"
                disabled={lines.length === 0}
                onClick={() => setPaymentModalOpen(true)}
                className="h-10 px-3.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
              >
                <CreditCard size={14} />
                <span>Pay</span>
              </button>
            </div>
          </div>
        </div>

        {/* Phone & Tablet Portrait (< lg): Slide-Up Cart Sheet */}
        <AnimatePresence>
          {compactCartOpen && (
            <div
              className="lg:hidden fixed inset-0 z-40 bg-[#0B1220]/55 backdrop-blur-xs flex items-end"
              onClick={() => setCompactCartOpen(false)}
            >
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                onClick={(e) => e.stopPropagation()}
                className="w-full h-[86dvh] sm:h-[68dvh] bg-white rounded-t-2xl border-t border-[#E2E8F0] shadow-2xl overflow-hidden flex flex-col pb-[env(safe-area-inset-bottom)]"
              >
                <div className="flex justify-center pt-2 pb-1 bg-[#F8FAFC] shrink-0">
                  <span className="w-9 h-1 rounded-full bg-slate-300" aria-hidden="true" />
                </div>
                <CartTable onCloseSheet={() => setCompactCartOpen(false)} />
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Laptop & Desktop (lg+): Dedicated Side Ticket */}
        <div className="hidden lg:flex lg:flex-col lg:w-[360px] xl:w-[410px] 2xl:w-[440px] h-full min-h-0 shrink-0">
          <CartTable />
        </div>
      </div>

      {/* Optical & Operational Modals */}
      <PaymentModal />
      <ReceiptModal />
      <CustomerModal />
      <HoldSalesModal />
      <LensConfigModal />
      <ExchangeModal />
      <QuotationModal />
      <PosExpenseModal />
      <TillActionModal />
      <PosOnlineOrdersModal />

      {/* Hidden 80mm Print Area */}
      <PrintReceiptArea />
    </Shell>
  );
}
