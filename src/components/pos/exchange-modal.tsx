'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { SearchableSelect } from '@/components/shared/searchable-select';
import { ProductItem } from '@/lib/types';
import { STANDARD_POWERS, STANDARD_CYLINDERS, STANDARD_AXES } from '@/lib/utils';
import { ArrowLeftRight, Check, AlertTriangle, Loader2, Search } from 'lucide-react';

export function ExchangeModal() {
  const { isExchangeModalOpen, setExchangeModalOpen, showToast } = usePosStore();
  const { store } = useSessionStore();

  const [originalRef, setOriginalRef] = useState('');
  const [searchText, setSearchText] = useState('');
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<ProductItem | null>(null);
  const [loadingProducts, setLoadingProducts] = useState(false);

  const [quantity, setQuantity] = useState('1');
  const [retPower, setRetPower] = useState('0.00');
  const [retCyl, setRetCyl] = useState('');
  const [retAxis, setRetAxis] = useState('');

  const [repPower, setRepPower] = useState('-0.50');
  const [repCyl, setRepCyl] = useState('');
  const [repAxis, setRepAxis] = useState('');
  const [reason, setReason] = useState('Unopened sealed box customer power swap');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [completedSlip, setCompletedSlip] = useState<{
    exchangeId: string;
    productTitle: string;
    quantity: number;
    returnedPower: string;
    replacementPower: string;
    linkedOrderNumber: string | null;
  } | null>(null);

  useEffect(() => {
    if (!isExchangeModalOpen) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      setLoadingProducts(true);
      try {
        const res = await fetch(`/api/products?q=${encodeURIComponent(searchText.trim())}&limit=20`);
        const data = await res.json();
        if (!ignore && Array.isArray(data.products)) {
          setProducts(data.products);
          if (!selectedProduct && data.products.length > 0) {
            setSelectedProduct(data.products[0]);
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

  const powerOptions = useMemo(() => {
    const batchPowers = (selectedProduct?.batches || [])
      .map((b) => b.power || '0.00')
      .filter(Boolean);
    const merged = Array.from(new Set([...batchPowers, ...STANDARD_POWERS]));
    return merged.map((p) => ({
      value: p,
      label: p === '0.00' ? 'Plano (0.00)' : p,
    }));
  }, [selectedProduct]);

  const cylOptions = useMemo(() => {
    return [
      { value: '', label: 'None (Spherical)' },
      ...STANDARD_CYLINDERS.map((c) => ({ value: c, label: c })),
    ];
  }, []);

  const axisOptions = useMemo(() => {
    return [
      { value: '', label: 'None' },
      ...STANDARD_AXES.map((a) => ({ value: String(a), label: `${a}°` })),
    ];
  }, []);

  const handleClose = () => {
    setCompletedSlip(null);
    setError('');
    setExchangeModalOpen(false);
  };

  const handleConfirmExchange = async () => {
    if (!selectedProduct) {
      setError('Select a product first.');
      return;
    }
    const qtyNum = parseInt(quantity, 10);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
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
          productId: selectedProduct.id,
          returnedPower: retPower,
          returnedCyl: retCyl || null,
          returnedAxis: retAxis ? parseInt(retAxis, 10) : null,
          replacementPower: repPower,
          replacementCyl: repCyl || null,
          replacementAxis: repAxis ? parseInt(repAxis, 10) : null,
          quantity: qtyNum,
          reason: reason.trim(),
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
        quantity: data.quantity,
        returnedPower: data.returnedPower,
        replacementPower: data.replacementPower,
        linkedOrderNumber: data.linkedOrderNumber,
      });
      showToast('Power Exchange Recorded', `Slip ${data.exchangeId} processed`, true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Power exchange failed');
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
      title="Optical Power Exchange"
      subtitle="Unopened sealed box swap with zero cash impact & batch rebalance"
      icon={<ArrowLeftRight size={15} className="text-[#1D4ED8]" />}
      maxWidthClass="sm:max-w-xl"
      bodyClassName="p-4 space-y-3.5 text-xs"
      footer={
        completedSlip ? (
          <button
            type="button"
            onClick={handleClose}
            className="w-full min-h-[42px] rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-bold text-xs cursor-pointer"
          >
            Done
          </button>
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
              disabled={submitting || !selectedProduct}
              className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Swapping Batches...</span>
                </>
              ) : (
                <>
                  <ArrowLeftRight size={14} />
                  <span>Complete Box Exchange</span>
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
            <div>Product: <strong>{completedSlip.productTitle}</strong> ({completedSlip.quantity}x)</div>
            <div>Returned to Stock: <strong>{completedSlip.returnedPower}</strong></div>
            <div>Issued Replacement: <strong>{completedSlip.replacementPower}</strong></div>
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
              <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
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
              <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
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
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search lens product by title or SKU..."
                className="w-full h-8 pl-8 pr-3 bg-white border border-[#E2E8F0] rounded-lg text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            <SearchableSelect
              value={selectedProduct?.id || ''}
              onChange={(val) => {
                const found = products.find((p) => p.id === val) || null;
                setSelectedProduct(found);
              }}
              options={products.map((p) => ({
                value: p.id,
                label: p.titleEn,
                subtext: `${p.sku} · Stock: ${p.stockQuantity}`,
              }))}
              placeholder={loadingProducts ? 'Loading...' : 'Select optical lens product...'}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Returned Box */}
            <div className="p-3 rounded-xl bg-rose-50/40 border border-rose-200 space-y-2">
              <span className="text-[10px] font-mono font-bold text-rose-800 uppercase block">
                Returned Box (Into Stock)
              </span>
              <div>
                <label className="block text-[10px] text-slate-600 mb-0.5">SPH Power</label>
                <SearchableSelect options={powerOptions} value={retPower} onChange={setRetPower} />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[10px] text-slate-600 mb-0.5">CYL</label>
                  <SearchableSelect options={cylOptions} value={retCyl} onChange={setRetCyl} />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-600 mb-0.5">Axis</label>
                  <SearchableSelect options={axisOptions} value={retAxis} onChange={setRetAxis} />
                </div>
              </div>
            </div>

            {/* Replacement Box */}
            <div className="p-3 rounded-xl bg-emerald-50/40 border border-emerald-200 space-y-2">
              <span className="text-[10px] font-mono font-bold text-emerald-800 uppercase block">
                Replacement Box (Issue)
              </span>
              <div>
                <label className="block text-[10px] text-slate-600 mb-0.5">SPH Power</label>
                <SearchableSelect options={powerOptions} value={repPower} onChange={setRepPower} />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[10px] text-slate-600 mb-0.5">CYL</label>
                  <SearchableSelect options={cylOptions} value={repCyl} onChange={setRepCyl} />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-600 mb-0.5">Axis</label>
                  <SearchableSelect options={axisOptions} value={repAxis} onChange={setRepAxis} />
                </div>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
              Exchange Notes / Sealed Box Verification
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
