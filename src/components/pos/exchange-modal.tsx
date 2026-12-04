'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { SearchableSelect } from '@/components/shared/searchable-select';
import { ProductItem } from '@/lib/types';
import { formatQar, STANDARD_POWERS, STANDARD_CYLINDERS, STANDARD_AXES } from '@/lib/utils';
import { downloadCreditNotePdf } from '@/lib/invoices-pdf';
import { ArrowLeftRight, Check, AlertTriangle, Loader2, Printer, Search } from 'lucide-react';

const LENS_TYPES = new Set(['MEDICAL_CONTACT_LENSES', 'COLORED_CONTACT_LENSES']);

export function ExchangeModal() {
  const { isExchangeModalOpen, setExchangeModalOpen, showToast } = usePosStore();
  const { store, user } = useSessionStore();

  const [originalRef, setOriginalRef] = useState('');
  const [searchText, setSearchText] = useState('');
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<ProductItem | null>(null);
  const [isDifferentProduct, setIsDifferentProduct] = useState(false);
  const [replacementProduct, setReplacementProduct] = useState<ProductItem | null>(null);
  const [loadingProducts, setLoadingProducts] = useState(false);

  const [quantity, setQuantity] = useState('1');
  const [retPower, setRetPower] = useState('0.00');
  const [retCyl, setRetCyl] = useState('');
  const [retAxis, setRetAxis] = useState('');

  const [repPower, setRepPower] = useState('-0.50');
  const [repCyl, setRepCyl] = useState('');
  const [repAxis, setRepAxis] = useState('');
  const [reason, setReason] = useState('Unopened sealed box customer swap');
  const [deltaPaymentMethod, setDeltaPaymentMethod] = useState<'CASH' | 'CARD' | 'FAWRAN' | 'STORE_CREDIT'>('CASH');
  const [deltaRefundDestination, setDeltaRefundDestination] = useState<'STORE_CREDIT' | 'CASH' | 'FAWRAN' | 'BANK'>('STORE_CREDIT');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [completedSlip, setCompletedSlip] = useState<{
    exchangeId: string;
    productTitle: string;
    replacementProductTitle: string;
    quantity: number;
    returnedPower: string;
    replacementPower: string;
    priceDifferenceQar: number;
    deltaMethod: string;
    linkedOrderNumber: string | null;
    createdAt: string;
  } | null>(null);

  useEffect(() => {
    if (!isExchangeModalOpen) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      setLoadingProducts(true);
      try {
        const res = await fetch(`/api/products?q=${encodeURIComponent(searchText.trim())}&limit=30`);
        const data = await res.json();
        if (!ignore && Array.isArray(data.products)) {
          setProducts(data.products);
          if (!selectedProduct && data.products.length > 0) {
            setSelectedProduct(data.products[0]);
            setReplacementProduct(data.products[0]);
          }
        }
      } catch {
        // Ignore transient search error
      } finally {
        if (!ignore) setLoadingProducts(false);
      }
    }, searchText ? 200 : 0);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [isExchangeModalOpen, searchText, selectedProduct]);

  const effectiveReplacement = isDifferentProduct ? replacementProduct || selectedProduct : selectedProduct;
  const retIsLens = LENS_TYPES.has(String(selectedProduct?.productType || '').toUpperCase());
  const repIsLens = LENS_TYPES.has(String(effectiveReplacement?.productType || '').toUpperCase());

  const qtyNum = Math.max(1, parseInt(quantity, 10) || 1);
  const priceDelta = useMemo(() => {
    if (!selectedProduct || !effectiveReplacement || selectedProduct.id === effectiveReplacement.id) {
      return 0;
    }
    const retPrice = Number(selectedProduct.salePriceQar || selectedProduct.basePriceQar || 0);
    const repPrice = Number(effectiveReplacement.salePriceQar || effectiveReplacement.basePriceQar || 0);
    return Math.round((repPrice - retPrice) * qtyNum * 100) / 100;
  }, [selectedProduct, effectiveReplacement, qtyNum]);

  const buildPowerOptions = (prod: ProductItem | null) => {
    const batchPowers = (prod?.batches || []).map((b) => b.power || '0.00').filter(Boolean);
    const merged = Array.from(new Set([...batchPowers, ...STANDARD_POWERS]));
    return merged.map((p) => ({
      value: p,
      label: p === '0.00' ? 'Plano (0.00)' : p,
    }));
  };

  const retPowerOptions = useMemo(() => buildPowerOptions(selectedProduct), [selectedProduct]);
  const repPowerOptions = useMemo(() => buildPowerOptions(effectiveReplacement), [effectiveReplacement]);

  const cylOptions = useMemo(
    () => [{ value: '', label: 'None (Spherical)' }, ...STANDARD_CYLINDERS.map((c) => ({ value: c, label: c }))],
    []
  );

  const axisOptions = useMemo(
    () => [{ value: '', label: 'None' }, ...STANDARD_AXES.map((a) => ({ value: String(a), label: `${a}°` }))],
    []
  );

  const handleClose = () => {
    setCompletedSlip(null);
    setError('');
    setExchangeModalOpen(false);
  };

  const handleConfirmExchange = async () => {
    if (!selectedProduct || !effectiveReplacement) {
      setError('Select returned and replacement products first.');
      return;
    }
    const q = parseInt(quantity, 10);
    if (!Number.isFinite(q) || q <= 0) {
      setError('Quantity must be at least 1.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/pos/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalRef: originalRef.trim() || null,
          returnedProductId: selectedProduct.id,
          replacementProductId: effectiveReplacement.id,
          returnedPower: retIsLens ? retPower : null,
          returnedCyl: retIsLens ? retCyl || null : null,
          returnedAxis: retIsLens && retAxis ? parseInt(retAxis, 10) : null,
          replacementPower: repIsLens ? repPower : null,
          replacementCyl: repIsLens ? repCyl || null : null,
          replacementAxis: repIsLens && repAxis ? parseInt(repAxis, 10) : null,
          quantity: q,
          reason: reason.trim(),
          deltaPaymentMethod,
          deltaRefundDestination,
          storeId: store?.id || 'STORE-MAIN',
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Exchange failed');
      }

      setCompletedSlip({
        exchangeId: data.exchangeId,
        productTitle: data.productTitle,
        replacementProductTitle: data.replacementProductTitle || data.productTitle,
        quantity: data.quantity,
        returnedPower: data.returnedPower,
        replacementPower: data.replacementPower,
        priceDifferenceQar: Number(data.priceDifferenceQar || 0),
        deltaMethod: data.deltaMethod || 'ZERO_SWAP',
        linkedOrderNumber: data.linkedOrderNumber,
        createdAt: new Date().toISOString(),
      });
      showToast('Exchange Completed', `Slip ${data.exchangeId} processed`, true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Exchange failed');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isExchangeModalOpen) return null;

  return (
    <ResponsiveDialog
      open={isExchangeModalOpen}
      onClose={handleClose}
      disableDismiss={submitting}
      title="Product & Optical Power Exchange"
      subtitle="Power swaps, cross-SKU replacements & automatic price-delta settlement"
      icon={<ArrowLeftRight size={15} className="text-[#1D4ED8]" />}
      maxWidthClass="sm:max-w-xl"
      bodyClassName="p-4 space-y-3.5 text-xs"
      footer={
        completedSlip ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCreditNotePdf({
                  creditNoteNo: completedSlip.exchangeId,
                  returnNum: completedSlip.exchangeId,
                  invoiceNumber: completedSlip.linkedOrderNumber || 'DIRECT-SWAP',
                  customerName: 'Exchange Customer',
                  channel: 'IN_STORE_POS',
                  refundDestination: completedSlip.deltaMethod,
                  reason: 'CUSTOMER_EXCHANGE',
                  customReason: `Issued replacement: ${completedSlip.replacementProductTitle} (${completedSlip.replacementPower})`,
                  refundAmount: Math.abs(completedSlip.priceDifferenceQar),
                  processedBy: user?.fullName || 'POS Cashier',
                  createdAt: completedSlip.createdAt,
                  items: [
                    {
                      title: `${completedSlip.productTitle} (Returned)`,
                      specs: completedSlip.returnedPower,
                      quantity: completedSlip.quantity,
                      refundPrice: completedSlip.priceDifferenceQar < 0 ? Math.abs(completedSlip.priceDifferenceQar) : 0,
                      restocked: true,
                      condition: 'EXCHANGE_IN',
                    },
                  ],
                })
              }
              className="flex-1 min-h-[42px] rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#0B1220] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Printer size={14} /> Print Exchange Slip
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="flex-1 min-h-[42px] rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-bold text-xs cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmExchange}
              disabled={submitting || !selectedProduct || !effectiveReplacement}
              className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Processing Exchange...</span>
                </>
              ) : (
                <>
                  <ArrowLeftRight size={14} />
                  <span>
                    {priceDelta > 0
                      ? `Complete Exchange (+${formatQar(priceDelta)})`
                      : priceDelta < 0
                        ? `Complete Exchange (-${formatQar(Math.abs(priceDelta))})`
                        : 'Complete Box Exchange'}
                  </span>
                </>
              )}
            </button>
          </div>
        )
      }
    >
      {completedSlip ? (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5">
            <Check size={16} className="text-emerald-700 shrink-0" />
            <div>
              <div className="font-semibold text-emerald-900">
                Exchange Completed — {completedSlip.exchangeId}
              </div>
              <div className="text-[11px] text-emerald-700">
                Batches, shelf stock, and audit ledger updated automatically.
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] space-y-1.5 text-[#0B1220]">
            <div>Slip Number: <strong>{completedSlip.exchangeId}</strong></div>
            <div>Returned: <strong>{completedSlip.productTitle}</strong> ({completedSlip.quantity}x · {completedSlip.returnedPower})</div>
            <div>Replacement: <strong>{completedSlip.replacementProductTitle}</strong> ({completedSlip.quantity}x · {completedSlip.replacementPower})</div>
            {completedSlip.priceDifferenceQar !== 0 && (
              <div>
                Net Balance ({completedSlip.deltaMethod}):{' '}
                <strong>
                  {completedSlip.priceDifferenceQar > 0 ? '+' : '-'}
                  {formatQar(Math.abs(completedSlip.priceDifferenceQar))}
                </strong>
              </div>
            )}
            {completedSlip.linkedOrderNumber && (
              <div>Linked Order: <strong>{completedSlip.linkedOrderNumber}</strong></div>
            )}
          </div>
        </div>
      ) : (
        <>
          {error && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                Original Invoice / Order # (Optional)
              </label>
              <input
                type="text"
                value={originalRef}
                onChange={(e) => setOriginalRef(e.target.value)}
                placeholder="e.g. EN-2026-00142 or INV-2026-00142"
                className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 font-mono text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                Exchange Qty *
              </label>
              <input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 text-center font-mono font-bold text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono font-semibold text-slate-600 uppercase">
                Returned Product (Into Stock)
              </span>
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-[#1D4ED8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDifferentProduct}
                  onChange={(e) => setIsDifferentProduct(e.target.checked)}
                  className="rounded border-[#CBD5E1]"
                />
                <span>Swap to different SKU / Frame</span>
              </label>
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Filter catalog by title or SKU..."
                className="w-full h-8 pl-8 pr-3 bg-white border border-[#E2E8F0] rounded-lg text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            <SearchableSelect
              value={selectedProduct?.id || ''}
              onChange={(val) => {
                const found = products.find((p) => p.id === val) || null;
                setSelectedProduct(found);
                if (!isDifferentProduct) setReplacementProduct(found);
              }}
              options={products.map((p) => ({
                value: p.id,
                label: p.titleEn,
                subtext: `${p.sku} · ${formatQar(p.salePriceQar)} · Stock: ${p.stockQuantity}`,
              }))}
              placeholder={loadingProducts ? 'Loading...' : 'Select returned product...'}
            />

            {isDifferentProduct && (
              <div className="pt-1.5 border-t border-[#E2E8F0] space-y-1.5">
                <span className="text-[11px] font-mono font-semibold text-emerald-700 uppercase block">
                  Replacement Product (Out to Customer)
                </span>
                <SearchableSelect
                  value={effectiveReplacement?.id || ''}
                  onChange={(val) => {
                    const found = products.find((p) => p.id === val) || null;
                    setReplacementProduct(found);
                  }}
                  options={products.map((p) => ({
                    value: p.id,
                    label: p.titleEn,
                    subtext: `${p.sku} · ${formatQar(p.salePriceQar)} · Stock: ${p.stockQuantity}`,
                  }))}
                  placeholder="Select replacement product..."
                />
              </div>
            )}
          </div>

          {(retIsLens || repIsLens) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {retIsLens && (
                <div className="p-3 rounded-xl bg-rose-50/40 border border-rose-200 space-y-2">
                  <span className="text-[11px] font-mono font-bold text-rose-800 uppercase block">
                    Returned Specs (In)
                  </span>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-0.5">SPH Power</label>
                    <SearchableSelect options={retPowerOptions} value={retPower} onChange={setRetPower} />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">CYL</label>
                      <SearchableSelect options={cylOptions} value={retCyl} onChange={setRetCyl} />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">Axis</label>
                      <SearchableSelect options={axisOptions} value={retAxis} onChange={setRetAxis} />
                    </div>
                  </div>
                </div>
              )}

              {repIsLens && (
                <div className="p-3 rounded-xl bg-emerald-50/40 border border-emerald-200 space-y-2">
                  <span className="text-[11px] font-mono font-bold text-emerald-800 uppercase block">
                    Replacement Specs (Out)
                  </span>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-0.5">SPH Power</label>
                    <SearchableSelect options={repPowerOptions} value={repPower} onChange={setRepPower} />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">CYL</label>
                      <SearchableSelect options={cylOptions} value={repCyl} onChange={setRepCyl} />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">Axis</label>
                      <SearchableSelect options={axisOptions} value={repAxis} onChange={setRepAxis} />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {priceDelta !== 0 && (
            <div
              className={`p-3 rounded-xl border space-y-2 ${
                priceDelta > 0 ? 'bg-blue-50/60 border-blue-200' : 'bg-amber-50/70 border-amber-200'
              }`}
            >
              <div className="flex items-center justify-between font-mono text-xs">
                <span className="font-semibold">
                  {priceDelta > 0 ? 'Customer Pays Upgrade Difference:' : 'Customer Receives Price Difference:'}
                </span>
                <span className="font-bold text-sm">
                  {priceDelta > 0 ? '+' : '-'}
                  {formatQar(Math.abs(priceDelta))}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {priceDelta > 0
                  ? (
                      [
                        ['CASH', 'Cash Till'],
                        ['CARD', 'Card POS'],
                        ['FAWRAN', 'Fawran (Bank)'],
                        ['STORE_CREDIT', 'Store Credit'],
                      ] as const
                    ).map(([m, l]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setDeltaPaymentMethod(m)}
                        className={`h-8 rounded-lg border text-[11px] font-medium cursor-pointer ${
                          deltaPaymentMethod === m
                            ? m === 'FAWRAN'
                              ? 'bg-[#0F766E] text-white border-[#0F766E]'
                              : 'bg-[#0B1220] text-white border-[#0B1220]'
                            : 'bg-white text-slate-700 border-[#E2E8F0]'
                        }`}
                      >
                        {l}
                      </button>
                    ))
                  : (
                      [
                        ['STORE_CREDIT', 'Store Credit'],
                        ['CASH', 'Cash Till'],
                        ['FAWRAN', 'Fawran (Bank)'],
                        ['BANK', 'Bank Transfer'],
                      ] as const
                    ).map(([m, l]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setDeltaRefundDestination(m)}
                        className={`h-8 rounded-lg border text-[11px] font-medium cursor-pointer ${
                          deltaRefundDestination === m
                            ? m === 'FAWRAN'
                              ? 'bg-[#0F766E] text-white border-[#0F766E]'
                              : 'bg-[#0B1220] text-white border-[#0B1220]'
                            : 'bg-white text-slate-700 border-[#E2E8F0]'
                        }`}
                      >
                        {l}
                      </button>
                    ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 mb-1">
              Exchange Notes / Sealed Verification
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </>
      )}
    </ResponsiveDialog>
  );
}
