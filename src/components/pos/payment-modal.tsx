'use client';

import React, { useState, useEffect } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { broadcastCustomerDisplay } from '@/lib/customer-display-sync';
import { formatQar, formatOpticalSpecs, formatInvoiceNumber } from '@/lib/utils';
import { buildSplitPaymentReference } from '@/lib/pos-helpers';
import {
  CreditCard,
  Banknote,
  Split,
  Wallet,
  Check,
  Loader2,
  AlertTriangle,
  Truck,
  UserCheck,
  Zap,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { AnimatedQar, AnimatedCount } from '@/components/shared/animated-number';

const QUICK_CASH_PRESETS = [50, 100, 200, 500];

type PaymentMethodType =
  | 'CASH'
  | 'CARD'
  | 'FAWRAN'
  | 'SPLIT'
  | 'STORE_CREDIT'
  | 'CASH_ON_DELIVERY'
  | 'SNOONU'
  | 'TALABAT'
  | 'RAFEEQ';

function PaymentModalBody({
  initialMethod,
  grandTotal,
  isAggregatorChannel,
  orderChannel,
}: {
  initialMethod: PaymentMethodType;
  grandTotal: number;
  isAggregatorChannel: boolean;
  orderChannel: string;
}) {
  const {
    setPaymentModalOpen,
    lines,
    customerName,
    customerPhone,
    customerEmail,
    customerId,
    customerStoreCredit,
    setCustomerModalOpen,
    discountAmount,
    deliveryFee,
    taxRate,
    isTestMode,
    editingOrderId,
    editingInvoiceId,
    editingInvoiceNumber,
    getSubtotal,
    getDiscountTotal,
    clearCart,
    setReceiptModalOpen,
    showToast,
  } = usePosStore();

  const { user, store, shift } = useSessionStore();

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>(initialMethod);
  const [salespersonName, setSalespersonName] = useState<string>(user?.fullName || 'Cashier');
  const [staffOptions, setStaffOptions] = useState<string[]>(user?.fullName ? [user.fullName] : []);
  const [commissionRates, setCommissionRates] = useState<Record<string, number>>({
    TALABAT: 18,
    SNOONU: 15,
    RAFEEQ: 12,
  });
  const [cashTendered, setCashTendered] = useState<string>(
    grandTotal > 0 ? grandTotal.toFixed(2) : ''
  );
  const [cardApprovalCode, setCardApprovalCode] = useState<string>(() =>
    isAggregatorChannel ? '' : `AUTH-${Math.floor(100000 + Math.random() * 900000)}`
  );
  const halfSplit = Math.round((grandTotal / 2) * 100) / 100;
  const [splitCash, setSplitCash] = useState<string>(
    grandTotal > 0 ? halfSplit.toFixed(2) : ''
  );
  const [splitCard, setSplitCard] = useState<string>(
    grandTotal > 0 ? Math.max(0, grandTotal - halfSplit).toFixed(2) : ''
  );
  const [splitFawran, setSplitFawran] = useState<string>('0.00');
  const [splitCredit, setSplitCredit] = useState<string>('0.00');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let ignore = false;
    (async () => {
      try {
        const [uRes, sRes] = await Promise.all([
          fetch('/api/auth/users'),
          fetch('/api/settings'),
        ]);
        if (!ignore && uRes.ok) {
          const ud = await uRes.json();
          const names = (ud.users || []).map((u: { fullName: string }) => u.fullName).filter(Boolean);
          if (names.length > 0) setStaffOptions(Array.from(new Set(names)));
        }
        if (!ignore && sRes.ok) {
          const sd = await sRes.json();
          const cfg = sd.posConfig || sd.systemSettings;
          if (cfg) {
            setCommissionRates({
              TALABAT: Number(cfg.talabatCommissionPercent ?? 18) || 18,
              SNOONU: Number(cfg.snoonuCommissionPercent ?? 15) || 15,
              RAFEEQ: Number(cfg.rafeeqCommissionPercent ?? 12) || 12,
            });
          }
        }
      } catch {}
    })();
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    broadcastCustomerDisplay({
      phase: 'PAYMENT_PROMPT',
      updatedAt: Date.now(),
      customerName: customerName || 'Walk-in Customer',
      orderChannel,
      lines,
      subtotal: getSubtotal(),
      discount: getDiscountTotal(),
      deliveryFee,
      grandTotal,
      paymentMethod,
      isTestMode,
    });
  }, [
    customerName,
    orderChannel,
    lines,
    deliveryFee,
    grandTotal,
    paymentMethod,
    isTestMode,
    getSubtotal,
    getDiscountTotal,
  ]);

  const isAggregatorPayment = ['TALABAT', 'SNOONU', 'RAFEEQ'].includes(paymentMethod);
  const aggCommPct = isAggregatorPayment ? commissionRates[paymentMethod] ?? 18 : 0;
  const aggEstFee = Math.round(((grandTotal * aggCommPct) / 100) * 100) / 100;
  const aggEstNet = Math.max(0, Math.round((grandTotal - aggEstFee) * 100) / 100);

  const cashVal = parseFloat(cashTendered) || 0;
  const changeDue = Math.max(0, Math.round((cashVal - grandTotal) * 100) / 100);
  const cashShortage = Math.max(0, Math.round((grandTotal - cashVal) * 100) / 100);

  const r2 = (v: number) => Math.max(0, Math.round(v * 100) / 100);
  const splitCashVal = r2(parseFloat(splitCash) || 0);
  const splitCardVal = r2(parseFloat(splitCard) || 0);
  const splitFawranVal = r2(parseFloat(splitFawran) || 0);
  const splitCreditVal = r2(parseFloat(splitCredit) || 0);
  const splitAllocated = r2(splitCashVal + splitCardVal + splitFawranVal + splitCreditVal);
  const splitRemaining = Math.round((grandTotal - splitAllocated) * 100) / 100;
  const splitBankPending = r2(splitCardVal + splitFawranVal);
  const hasRegisteredCustomer = Boolean(customerId && customerName !== 'Walk-in Customer');
  const splitCreditExceedsBalance =
    splitCreditVal > 0.005 && (!hasRegisteredCustomer || splitCreditVal > customerStoreCredit + 0.005);
  const isSplitValid =
    Math.abs(splitRemaining) <= 0.02 && grandTotal > 0 && !splitCreditExceedsBalance;

  const fillSplitField = (target: 'CASH' | 'CARD' | 'FAWRAN' | 'CREDIT') => {
    const others =
      (target === 'CASH' ? 0 : splitCashVal) +
      (target === 'CARD' ? 0 : splitCardVal) +
      (target === 'FAWRAN' ? 0 : splitFawranVal) +
      (target === 'CREDIT' ? 0 : splitCreditVal);
    const needed = r2(Math.max(0, grandTotal - others));
    if (target === 'CASH') setSplitCash(needed.toFixed(2));
    else if (target === 'CARD') setSplitCard(needed.toFixed(2));
    else if (target === 'FAWRAN') setSplitFawran(needed.toFixed(2));
    else {
      if (!hasRegisteredCustomer) {
        setErrorMessage('Attach a registered customer to use Store Credit in split payment.');
        return;
      }
      setSplitCredit(r2(Math.min(customerStoreCredit, needed)).toFixed(2));
    }
  };

  const applyMaxCreditSplit = () => {
    if (!hasRegisteredCustomer || customerStoreCredit <= 0) {
      setErrorMessage('Attach a customer with available store credit balance first.');
      return;
    }
    const creditUse = r2(Math.min(customerStoreCredit, grandTotal));
    const rem = r2(Math.max(0, grandTotal - creditUse));
    setSplitCredit(creditUse.toFixed(2));
    setSplitCash('0.00');
    setSplitFawran('0.00');
    setSplitCard(rem.toFixed(2));
  };

  const clearSplitAmounts = () => {
    setSplitCash('0.00');
    setSplitCard('0.00');
    setSplitFawran('0.00');
    setSplitCredit('0.00');
  };

  const handleCheckout = async () => {
    if (grandTotal <= 0) {
      setErrorMessage('Total amount must be greater than 0');
      return;
    }

    if (paymentMethod === 'CASH' && cashVal < grandTotal) {
      setErrorMessage(`Insufficient cash tendered. Short by ${formatQar(cashShortage)}`);
      return;
    }

    if (paymentMethod === 'SPLIT') {
      if (splitCreditVal > 0.005 && !hasRegisteredCustomer) {
        setErrorMessage('Attach a registered customer to include Store Credit in Split Payment.');
        return;
      }
      if (splitCreditVal > customerStoreCredit + 0.005) {
        setErrorMessage(
          `Split credit (${formatQar(splitCreditVal)}) exceeds customer balance (${formatQar(customerStoreCredit)}).`
        );
        return;
      }
      if (Math.abs(splitRemaining) > 0.02) {
        setErrorMessage(
          `Split tenders (${formatQar(splitAllocated)}) must equal total (${formatQar(grandTotal)}).`
        );
        return;
      }
    }

    if (paymentMethod === 'STORE_CREDIT') {
      if (!hasRegisteredCustomer) {
        setErrorMessage('Please attach a registered customer to redeem Store Credit.');
        return;
      }
      if (customerStoreCredit < grandTotal) {
        setErrorMessage(
          `Insufficient store credit. Available: ${formatQar(customerStoreCredit)}, Required: ${formatQar(grandTotal)}`
        );
        return;
      }
    }

    setSubmitting(true);
    setErrorMessage('');

    try {
      let finalRef = cardApprovalCode.trim();
      if (paymentMethod === 'SPLIT') {
        finalRef = buildSplitPaymentReference(
          splitCashVal,
          splitCardVal,
          splitFawranVal,
          splitCreditVal,
          splitBankPending > 0.005 ? cardApprovalCode : null
        );
      }

      const res = await fetch('/api/pos/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines,
          customerName,
          customerPhone,
          customerEmail,
          customerId,
          orderSource: isAggregatorPayment ? paymentMethod : orderChannel,
          paymentMethod,
          paymentReference: isAggregatorPayment
            ? cardApprovalCode.trim() || null
            : paymentMethod === 'CASH' || paymentMethod === 'STORE_CREDIT'
            ? null
            : finalRef,
          cashTendered: paymentMethod === 'CASH' ? cashVal : undefined,
          changeDue: paymentMethod === 'CASH' ? changeDue : undefined,
          splitCash: paymentMethod === 'SPLIT' ? splitCashVal : undefined,
          splitCard: paymentMethod === 'SPLIT' ? splitCardVal : undefined,
          splitFawran: paymentMethod === 'SPLIT' ? splitFawranVal : undefined,
          splitCredit: paymentMethod === 'SPLIT' ? splitCreditVal : undefined,
          discountAmount,
          deliveryFee,
          taxRate,
          cashierName: user?.fullName || 'Cashier',
          salespersonName: salespersonName || user?.fullName || 'Cashier',
          storeId: store?.id || 'STORE-MAIN',
          shiftId: shift?.id,
          notes,
          isTestMode,
          editOrderId: editingOrderId,
          editInvoiceId: editingInvoiceId,
        }),
      });

      const data = await res.json();

      if (!res.ok || data.error) {
        throw new Error(data.error || 'Checkout failed');
      }

      broadcastCustomerDisplay({
        phase: 'SALE_COMPLETED',
        updatedAt: Date.now(),
        customerName: customerName || 'Walk-in Customer',
        orderChannel,
        lines,
        subtotal: getSubtotal(),
        discount: getDiscountTotal(),
        deliveryFee,
        grandTotal,
        paymentMethod,
        invoiceNumber: data.invoice?.invoiceNumber,
        cashTendered: paymentMethod === 'CASH' ? cashVal : undefined,
        changeDue: paymentMethod === 'CASH' ? changeDue : undefined,
        isTestMode,
      });

      try {
        confetti({
          particleCount: 50,
          spread: 60,
          origin: { y: 0.6 },
        });
      } catch {}

      showToast(
        isTestMode
          ? 'Training Simulation Completed'
          : editingInvoiceNumber
          ? `Invoice ${editingInvoiceNumber} Updated`
          : isAggregatorPayment
          ? 'Platform Sale Billed'
          : paymentMethod === 'FAWRAN'
          ? 'Fawran Bank Transfer Complete'
          : paymentMethod === 'CASH_ON_DELIVERY'
          ? 'COD Order Pending Settlement'
          : paymentMethod === 'SPLIT' && splitBankPending > 0.005
          ? 'Split Pending Bank Settlement'
          : paymentMethod === 'CASH'
          ? 'Cash Pending Settlement'
          : 'Payment Completed',
        `Invoice ${formatInvoiceNumber(data.invoice.invoiceNumber)} (${
          isTestMode
            ? 'Test Mode'
            : data.invoice?.status === 'PENDING_SETTLEMENT'
            ? 'Pending Settlement'
            : 'Paid'
        })`,
        true
      );
      setPaymentModalOpen(false);
      setReceiptModalOpen(true, data.receipt);
      clearCart();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Payment processing failed.';
      console.error('Checkout error:', err);
      setErrorMessage(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const isDisabled =
    submitting ||
    (paymentMethod === 'CASH' && cashVal < grandTotal) ||
    (paymentMethod === 'SPLIT' && !isSplitValid) ||
    (paymentMethod === 'STORE_CREDIT' &&
      (!hasRegisteredCustomer || customerStoreCredit < grandTotal));

  return (
    <ResponsiveDialog
      open={true}
      onClose={() => setPaymentModalOpen(false)}
      disableDismiss={submitting}
      title={isAggregatorPayment ? `${paymentMethod} Platform Billing` : 'Payment & Receipt'}
      subtitle={
        <span className="flex items-center gap-1">
          <span>{isAggregatorPayment ? 'Receivable Total:' : 'Total Due:'}</span>
          <AnimatedQar value={grandTotal} className="text-[#0B1220] font-semibold" />
        </span>
      }
      maxWidthClass="sm:max-w-lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setPaymentModalOpen(false)}
            disabled={submitting}
            className="min-h-[44px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC] transition cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleCheckout}
            disabled={isDisabled}
            className="flex-1 min-h-[44px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-xs"
          >
            {submitting ? (
              <>
                <Loader2 size={14} className="animate-spin text-blue-100" />
                <span>Processing Payment...</span>
              </>
            ) : isAggregatorPayment ? (
              <>
                <Truck size={14} className="text-blue-100" />
                <span>Confirm Bill to {paymentMethod} (F12)</span>
              </>
            ) : (
              <span>Complete Sale &amp; Print (F12)</span>
            )}
          </button>
        </div>
      }
    >
      {/* Aggregator Channel Indicator Banner */}
      {isAggregatorChannel && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center justify-between text-xs text-amber-900">
          <div className="flex items-center gap-1.5 font-medium">
            <Truck size={14} className="text-amber-700 shrink-0" />
            <span>Channel: {orderChannel}</span>
          </div>
          <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-md font-mono font-medium">
            PENDING SETTLEMENT
          </span>
        </div>
      )}

      {/* Payment Method Selector Tabs */}
      <div
        className={`grid bg-[#F8FAFC] p-2 border-b border-[#E2E8F0] gap-1.5 text-xs ${
          isAggregatorChannel ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-4'
        }`}
      >
        {isAggregatorChannel ? (
          <>
            <button
              type="button"
              onClick={() => setPaymentMethod(orderChannel as PaymentMethodType)}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                isAggregatorPayment
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <Truck size={13} />
              <span>{orderChannel}</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('CASH')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'CASH'
                  ? 'bg-[#0B1220] text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <Banknote size={13} />
              <span>Cash</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('CARD')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'CARD'
                  ? 'bg-[#0B1220] text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <CreditCard size={13} />
              <span>Card</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('FAWRAN')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'FAWRAN'
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'bg-white text-teal-800 hover:bg-teal-50 border border-[#E2E8F0]'
              }`}
            >
              <Zap size={13} />
              <span>Fawran</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('SPLIT')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'SPLIT'
                  ? 'bg-[#0B1220] text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <Split size={13} />
              <span>Split</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setPaymentMethod('CASH')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'CASH'
                  ? 'bg-[#0B1220] text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <Banknote size={13} />
              <span>Cash (F6)</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('CARD')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'CARD'
                  ? 'bg-[#0B1220] text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <CreditCard size={13} />
              <span>Card (F7)</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('FAWRAN')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'FAWRAN'
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'bg-white text-teal-800 hover:bg-teal-50 border border-[#E2E8F0]'
              }`}
            >
              <Zap size={13} />
              <span>Fawran (F9)</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('SPLIT')}
              className={`min-h-[40px] sm:min-h-[34px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'SPLIT'
                  ? 'bg-[#0B1220] text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <Split size={13} />
              <span>Split (F8)</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('STORE_CREDIT')}
              className={`min-h-[36px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'STORE_CREDIT'
                  ? 'bg-[#0B1220] text-white'
                  : hasRegisteredCustomer && customerStoreCredit > 0
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] hover:bg-blue-100 border border-blue-200'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <Wallet size={13} />
              <span className="truncate">
                {hasRegisteredCustomer && customerStoreCredit > 0
                  ? `Credit (${customerStoreCredit.toFixed(0)} QAR)`
                  : 'Credit'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('CASH_ON_DELIVERY')}
              className={`col-span-1 sm:col-span-3 min-h-[36px] flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                paymentMethod === 'CASH_ON_DELIVERY'
                  ? 'bg-amber-700 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E2E8F0]'
              }`}
            >
              <Truck size={13} />
              <span>Cash on Delivery (COD — Collect upon Home Delivery)</span>
            </button>
          </>
        )}
      </div>

      {/* Modal Body */}
      <div className="p-4 space-y-3.5">
        {editingInvoiceNumber && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] font-medium text-amber-900">
            Correcting Invoice <strong>{editingInvoiceNumber}</strong> — previous stock &amp; ledger lines will be atomically replaced.
          </div>
        )}
        {isTestMode && (
          <div className="p-2.5 bg-[#0B1220] border border-[#1E293B] rounded-xl text-[11px] font-medium text-[#60A5FA]">
            Training Mode Active — zero stock deduction, zero ledger impact.
          </div>
        )}
        {/* Payable Summary Card */}
        <div className="bg-[#F8FAFC] border border-[#E2E8F0] p-3 rounded-xl flex items-center justify-between gap-3">
          <div>
            <span className="text-[10px] text-slate-500 block font-mono uppercase tracking-wider">
              {isAggregatorPayment ? 'Receivable Amount' : 'Total Payable'}
            </span>
            <AnimatedQar
              value={grandTotal}
              className="text-xl font-extrabold text-[#0B1220] font-mono tabular-nums"
            />
          </div>
          <div className="text-right text-xs min-w-0">
            <span className="text-slate-500">Client: </span>
            <span className="font-semibold text-[#0B1220] truncate">{customerName}</span>
            {customerPhone && (
              <div className="text-[10px] text-slate-500 font-mono tabular-nums">{customerPhone}</div>
            )}
          </div>
        </div>

        {/* Optical Prescription & Items Summary */}
        <div className="border border-[#E2E8F0] rounded-xl p-2.5 bg-[#F8FAFC] max-h-28 overflow-y-auto space-y-1 text-xs">
          <span className="text-[9px] font-mono uppercase tracking-wider text-slate-500 block mb-0.5">
            Items &amp; Optical Prescription (<AnimatedCount value={lines.length} />)
          </span>
          {lines.map((l) => (
            <div
              key={l.lineId}
              className="flex items-center justify-between text-[11px] gap-2 py-1 border-b border-slate-100 last:border-0"
            >
              <div className="truncate flex-1 min-w-0">
                <span className="font-medium text-[#0B1220] truncate block">{l.titleEn}</span>
                <span className="text-[10px] font-mono text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-1.5 py-0.2 rounded inline-block mt-0.5 truncate max-w-full">
                  {formatOpticalSpecs(l)}
                </span>
              </div>
              <div className="font-mono text-slate-700 shrink-0 text-right flex items-center gap-1 justify-end">
                <AnimatedCount value={l.quantity} suffix="×" />
                <AnimatedQar value={l.unitPrice} />
              </div>
            </div>
          ))}
        </div>

        {/* Aggregator Settlement Details */}
        {isAggregatorPayment && (
          <div className="space-y-3">
            <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-xl space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-amber-900 font-medium">Platform Channel:</span>
                <span className="font-semibold text-amber-950 font-mono">{paymentMethod}</span>
              </div>
              <div className="flex items-center justify-between border-t border-amber-200/60 pt-2">
                <span className="text-amber-900">Gross Platform Receivable:</span>
                <AnimatedQar
                  value={grandTotal}
                  className="font-mono font-semibold text-xs text-amber-950"
                />
              </div>
              <div className="flex items-center justify-between border-t border-amber-200/60 pt-2">
                <span className="text-amber-900">Est. Commission ({aggCommPct}%):</span>
                <AnimatedQar
                  value={aggEstFee}
                  prefix="-"
                  className="font-mono font-semibold text-xs text-rose-700"
                />
              </div>
              <div className="flex items-center justify-between border-t border-amber-200/60 pt-2">
                <span className="text-amber-900 font-semibold">Est. Net Payout:</span>
                <AnimatedQar
                  value={aggEstNet}
                  className="font-mono font-bold text-xs text-emerald-800"
                />
              </div>
              <div className="flex items-center justify-between border-t border-amber-200/60 pt-2">
                <span className="text-amber-900">Counter Cash Collected:</span>
                <span className="font-mono text-slate-600">0.00 QAR (Paid via {paymentMethod})</span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                {paymentMethod} Order / Waybill ID (Optional)
              </label>
              <input
                type="text"
                value={cardApprovalCode}
                onChange={(e) => setCardApprovalCode(e.target.value)}
                placeholder={`e.g. ${paymentMethod}-10842`}
                className="w-full h-10 text-[16px] sm:text-xs font-mono font-medium text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
              />
            </div>

            <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] text-slate-700 space-y-1">
              <div className="font-semibold flex items-center gap-1.5 text-[#0B1220]">
                <AlertTriangle size={12} className="text-amber-600 shrink-0" />
                <span>No commission is entered during billing</span>
              </div>
              <p className="text-slate-600 text-[10px] leading-relaxed">
                Marked <strong>PENDING_SETTLEMENT</strong> without inflating cashier cash. Reconcile
                payouts in <strong>Invoices &gt; Aggregator Settlement</strong>.
              </p>
            </div>
          </div>
        )}

        {/* Cash Tender Details */}
        {paymentMethod === 'CASH' && (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Cash Tendered (QAR)
              </label>
              <input
                type="number"
                step="0.01"
                value={cashTendered}
                onChange={(e) => setCashTendered(e.target.value)}
                placeholder="0.00"
                className="w-full h-11 text-[16px] font-mono font-bold text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setCashTendered(grandTotal.toFixed(2))}
                className="min-h-[36px] px-3 py-1 bg-[#EFF6FF] hover:bg-blue-100 border border-[#BFDBFE] rounded-lg text-xs font-mono font-bold text-[#1D4ED8] transition cursor-pointer flex items-center gap-1"
              >
                <span>Exact (</span>
                <AnimatedQar value={grandTotal} />
                <span>)</span>
              </button>
              {QUICK_CASH_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setCashTendered(amt.toString())}
                  className="min-h-[36px] px-3 py-1 bg-[#F8FAFC] hover:bg-slate-200 border border-[#E2E8F0] rounded-lg text-xs font-mono text-[#0B1220] transition cursor-pointer"
                >
                  <AnimatedQar value={amt} />
                </button>
              ))}
            </div>

            <div className="p-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between text-xs">
              {cashVal >= grandTotal ? (
                <>
                  <span className="text-slate-600 font-semibold">Change Due:</span>
                  <AnimatedQar
                    value={changeDue}
                    className="font-mono font-bold text-sm text-[#1D4ED8] tabular-nums"
                  />
                </>
              ) : (
                <>
                  <span className="text-slate-600 font-semibold">Shortage:</span>
                  <AnimatedQar
                    value={cashShortage}
                    prefix="-"
                    className="font-mono font-bold text-sm text-rose-700 tabular-nums"
                  />
                </>
              )}
            </div>

            <div className="p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200 text-[11px] text-emerald-900 space-y-0.5">
              <div className="font-semibold flex items-center gap-1.5">
                <Check size={12} className="text-emerald-700 shrink-0" />
                <span>Direct Cash Drawer / Safe Sale</span>
              </div>
              <p className="text-[10px] text-emerald-800 leading-relaxed">
                Cash collected posts immediately to Cash Safe &amp; Shift Drawer (marked <strong>PAID</strong>).
              </p>
            </div>
          </div>
        )}

        {/* Card Payment Details */}
        {paymentMethod === 'CARD' && (
          <div className="space-y-2.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                POS Terminal Authorization Code
              </label>
              <input
                type="text"
                value={cardApprovalCode}
                onChange={(e) => setCardApprovalCode(e.target.value)}
                placeholder="AUTH-XXXXXX"
                className="w-full h-11 text-[16px] sm:text-xs font-mono font-medium text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
              />
            </div>

            <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
              <AlertTriangle size={14} className="text-amber-700 shrink-0" />
              <span>Swipe or tap client bank card on Qatar QPay / NAPS POS terminal. Held in <strong>PENDING_SETTLEMENT</strong> until reconciled in <strong>Invoices &gt; Bank Settlement</strong>.</span>
            </div>
          </div>
        )}

        {/* Fawran Instant Bank Transfer Details */}
        {paymentMethod === 'FAWRAN' && (
          <div className="space-y-2.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Fawran Transfer Reference / Alias Ref (Optional)
              </label>
              <input
                type="text"
                value={cardApprovalCode}
                onChange={(e) => setCardApprovalCode(e.target.value)}
                placeholder="FAWRAN-REF-XXXXXX"
                className="w-full h-11 text-[16px] sm:text-xs font-mono font-medium text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 focus:bg-white focus:outline-hidden focus:border-teal-600"
              />
            </div>

            <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs text-teal-900 flex items-center gap-2">
              <Zap size={14} className="text-teal-700 shrink-0" />
              <span>
                Fawran bank transfer — held in <strong>PENDING_SETTLEMENT</strong> until reconciled in <strong>Invoices &gt; Bank Settlement</strong>, tracked separately from Card in Z-Report.
              </span>
            </div>
          </div>
        )}

        {/* Universal Multi-Tender Split ("Split of Everything") */}
        {paymentMethod === 'SPLIT' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700">
                Allocate Across Any Combination (Cash / Card / Fawran / Store Credit)
              </span>
              <div className="flex items-center gap-1.5">
                {hasRegisteredCustomer && customerStoreCredit > 0 && (
                  <button
                    type="button"
                    onClick={applyMaxCreditSplit}
                    className="px-2 py-1 rounded-lg bg-[#EFF6FF] hover:bg-blue-100 border border-blue-200 text-[#1D4ED8] text-[10px] font-bold cursor-pointer transition"
                  >
                    Use Max Credit ({customerStoreCredit.toFixed(0)})
                  </button>
                )}
                <button
                  type="button"
                  onClick={clearSplitAmounts}
                  className="px-2 py-1 rounded-lg bg-[#F8FAFC] hover:bg-slate-200 border border-[#E2E8F0] text-slate-600 text-[10px] font-semibold cursor-pointer transition"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold text-emerald-700">Cash (QAR)</span>
                  <button
                    type="button"
                    onClick={() => fillSplitField('CASH')}
                    className="text-[10px] font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    Fill
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  value={splitCash}
                  onChange={(e) => setSplitCash(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-9 text-xs font-mono font-semibold text-[#0B1220] bg-white border border-[#E2E8F0] rounded-lg px-2.5 focus:outline-hidden focus:border-[#1D4ED8]"
                />
              </div>

              <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold text-[#1D4ED8]">Card Machine (QAR)</span>
                  <button
                    type="button"
                    onClick={() => fillSplitField('CARD')}
                    className="text-[10px] font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    Fill
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  value={splitCard}
                  onChange={(e) => setSplitCard(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-9 text-xs font-mono font-semibold text-[#0B1220] bg-white border border-[#E2E8F0] rounded-lg px-2.5 focus:outline-hidden focus:border-[#1D4ED8]"
                />
              </div>

              <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold text-teal-700">Fawran Bank (QAR)</span>
                  <button
                    type="button"
                    onClick={() => fillSplitField('FAWRAN')}
                    className="text-[10px] font-bold text-teal-700 hover:underline cursor-pointer"
                  >
                    Fill
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  value={splitFawran}
                  onChange={(e) => setSplitFawran(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-9 text-xs font-mono font-semibold text-[#0B1220] bg-white border border-[#E2E8F0] rounded-lg px-2.5 focus:outline-hidden focus:border-teal-600"
                />
              </div>

              <div className="p-2.5 rounded-xl bg-[#EFF6FF]/60 border border-blue-200">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold text-[#1E40AF]">
                    Store Credit {hasRegisteredCustomer ? `(${customerStoreCredit.toFixed(0)} QAR)` : '(No Client)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => fillSplitField('CREDIT')}
                    disabled={!hasRegisteredCustomer || customerStoreCredit <= 0}
                    className="text-[10px] font-bold text-[#1D4ED8] hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    Max
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  value={splitCredit}
                  onChange={(e) => setSplitCredit(e.target.value)}
                  disabled={!hasRegisteredCustomer || customerStoreCredit <= 0}
                  placeholder="0.00"
                  className="w-full h-9 text-xs font-mono font-semibold text-[#0B1220] bg-white border border-blue-200 rounded-lg px-2.5 focus:outline-hidden focus:border-[#1D4ED8] disabled:bg-slate-100"
                />
              </div>
            </div>

            <div
              className={`p-2.5 rounded-xl border text-xs flex items-center justify-between font-mono ${
                splitCreditExceedsBalance || Math.abs(splitRemaining) > 0.02
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>
                Allocated: <strong>{formatQar(splitAllocated)}</strong> / {formatQar(grandTotal)}
              </span>
              <span className="font-bold">
                {splitCreditExceedsBalance
                  ? 'Credit exceeds balance'
                  : Math.abs(splitRemaining) <= 0.02
                  ? 'Balanced'
                  : splitRemaining > 0
                  ? `Remaining: ${formatQar(splitRemaining)}`
                  : `Over by: ${formatQar(Math.abs(splitRemaining))}`}
              </span>
            </div>

            {splitBankPending > 0.005 && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Card / Fawran Reference
                </label>
                <input
                  type="text"
                  value={cardApprovalCode}
                  onChange={(e) => setCardApprovalCode(e.target.value)}
                  placeholder="AUTH-XXXXXX / FAWRAN-REF"
                  className="w-full h-9 text-[16px] sm:text-xs font-mono text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
                />
              </div>
            )}

            <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200 text-[10.5px] text-amber-900">
              {splitBankPending > 0.005 ? (
                <>
                  Cash ({formatQar(splitCashVal)}) &amp; Credit ({formatQar(splitCreditVal)}) apply immediately. Bank portion ({formatQar(splitBankPending)}) stays{' '}
                  <strong>PENDING_SETTLEMENT</strong> until settled in <strong>Bank Settlement</strong>.
                </>
              ) : (
                <>Zero card/bank portion — sale settles immediately as <strong>PAID</strong>.</>
              )}
            </div>
          </div>
        )}

        {/* Store Credit Payment Details */}
        {paymentMethod === 'STORE_CREDIT' && (
          <div className="space-y-3">
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600">Client Store Credit:</span>
                <AnimatedQar
                  value={customerStoreCredit}
                  className="font-mono font-semibold text-xs text-[#0B1220]"
                />
              </div>
              <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-2 text-xs">
                <span className="text-slate-600">Total Deducted:</span>
                <AnimatedQar
                  value={grandTotal}
                  className="font-mono font-semibold text-xs text-[#0B1220]"
                />
              </div>
              <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-2 text-xs">
                <span className="text-slate-600">Remaining Credit Balance:</span>
                <AnimatedQar
                  value={Math.max(0, customerStoreCredit - grandTotal)}
                  className={`font-mono font-semibold text-xs ${
                    customerStoreCredit >= grandTotal ? 'text-[#1D4ED8]' : 'text-rose-700'
                  }`}
                />
              </div>
            </div>

            {!customerId || customerName === 'Walk-in Customer' ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-2">
                <span>Attach a registered customer to redeem credit.</span>
                <button
                  type="button"
                  onClick={() => {
                    setPaymentModalOpen(false);
                    setCustomerModalOpen(true);
                  }}
                  className="min-h-[34px] px-3 py-1 bg-amber-800 text-white rounded-lg text-[11px] font-medium shrink-0 cursor-pointer"
                >
                  Select Customer
                </button>
              </div>
            ) : customerStoreCredit < grandTotal ? (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                Insufficient credit balance. Short by {formatQar(grandTotal - customerStoreCredit)}.
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E40AF] text-xs flex items-center gap-1.5">
                <Check size={14} className="text-[#1D4ED8] shrink-0" />
                <span>Sufficient credit available and ready to redeem.</span>
              </div>
            )}
          </div>
        )}

        {/* Optional Transaction Notes & Salesperson */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] text-slate-600 font-medium mb-1 flex items-center gap-1">
              <UserCheck size={11} /> Salesperson Attribution
            </label>
            <select
              value={salespersonName}
              onChange={(e) => setSalespersonName(e.target.value)}
              className="w-full h-10 text-xs text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-2.5 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
            >
              {staffOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 font-medium mb-1">Order Notes (Optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Prescription details, customer request..."
              className="w-full h-10 text-[16px] sm:text-xs text-[#0B1220] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-3 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
            />
          </div>
        </div>

        {/* Error Message */}
        {errorMessage && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle size={14} className="text-rose-600 shrink-0" />
            <span className="flex-1">{errorMessage}</span>
          </div>
        )}
      </div>
    </ResponsiveDialog>
  );
}

export function PaymentModal() {
  const { isPaymentModalOpen, orderChannel, preferredPaymentMethod, getGrandTotal } = usePosStore();

  if (!isPaymentModalOpen) return null;

  const grandTotal = getGrandTotal();
  const isAggregatorChannel = ['TALABAT', 'SNOONU', 'RAFEEQ'].includes(orderChannel);
  const initialMethod: PaymentMethodType = isAggregatorChannel
    ? (orderChannel as PaymentMethodType)
    : ((preferredPaymentMethod as PaymentMethodType) || 'CASH');

  return (
    <PaymentModalBody
      key={`${orderChannel}-${initialMethod}-${grandTotal}`}
      initialMethod={initialMethod}
      grandTotal={grandTotal}
      isAggregatorChannel={isAggregatorChannel}
      orderChannel={orderChannel}
    />
  );
}
