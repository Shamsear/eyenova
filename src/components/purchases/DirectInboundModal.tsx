'use client';

import React, { useMemo, useState } from 'react';
import { AlertCircle, Gift, PackagePlus, Plus, Trash2, X } from 'lucide-react';
import {
  STANDARD_AXES,
  STANDARD_CYLINDERS,
  STANDARD_POWERS,
  extractSupplierBrand,
  formatOpticalSpecs,
  formatQar,
  isOpticalProduct,
  isToricProduct,
} from '@/lib/utils';
import { SearchableSelect } from './SearchableSelect';
import {
  OpenShiftDto,
  ProductOptionDto,
  PurchasesTreasuryDto,
  SupplierDto,
  SupplyContactDto,
  isProductAssociatedWithSupplier,
  isValidExpiryText,
} from './types';

interface DirectLine {
  localKey: string;
  productId: string;
  productTitle: string;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  quantity: number;
  unitCostQar: number;
  isFoc: boolean;
  batchNumber: string;
  manufactureDate: string;
  expiryText: string;
}

interface DirectInboundModalProps {
  open: boolean;
  suppliers: SupplierDto[];
  products: ProductOptionDto[];
  supplyContacts: SupplyContactDto[];
  treasury: PurchasesTreasuryDto;
  openShifts: OpenShiftDto[];
  canPayBank: boolean;
  operatorName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function DirectInboundModal({
  open,
  suppliers,
  products,
  supplyContacts,
  treasury,
  openShifts,
  canPayBank,
  operatorName,
  onClose,
  onSaved,
}: DirectInboundModalProps) {
  const [supplierName, setSupplierName] = useState(suppliers[0]?.name || '');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [deliveredByName, setDeliveredByName] = useState('');
  const [supplierRepContact, setSupplierRepContact] = useState('');
  const [notes, setNotes] = useState('');
  const [showAllBrands, setShowAllBrands] = useState(false);

  // Payment options
  const [payFromTreasury, setPayFromTreasury] = useState(false);
  const [paymentChannel, setPaymentChannel] = useState(canPayBank ? 'BANK' : 'COMPANY_SAFE');
  const [selectedShiftId, setSelectedShiftId] = useState(openShifts[0]?.id || '');

  // Item builder state
  const [selectedProductId, setSelectedProductId] = useState('');
  const [power, setPower] = useState('');
  const [isToric, setIsToric] = useState(false);
  const [cylinder, setCylinder] = useState('');
  const [axis, setAxis] = useState('');
  const [qty, setQty] = useState('1');
  const [focQty, setFocQty] = useState('0');
  const [unitCostQar, setUnitCostQar] = useState('0');
  const [batchNumber, setBatchNumber] = useState(
    () => `LOT-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`
  );
  const [manufactureDate, setManufactureDate] = useState('');
  const [expiryText, setExpiryText] = useState('');

  const [lines, setLines] = useState<DirectLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeSupplier = useMemo(
    () =>
      suppliers.find(
        (s) => s.name.trim().toLowerCase() === supplierName.trim().toLowerCase()
      ) || null,
    [suppliers, supplierName]
  );

  const filteredProducts = useMemo(() => {
    if (showAllBrands || !activeSupplier || activeSupplier.isMultiBrand) return products;
    const assoc = products.filter((p) => isProductAssociatedWithSupplier(p, activeSupplier));
    return assoc.length > 0 ? assoc : products;
  }, [products, activeSupplier, showAllBrands]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );
  const needsOptical = selectedProduct ? isOpticalProduct(selectedProduct) : false;

  const totalUnits = useMemo(() => lines.reduce((s, l) => s + l.quantity, 0), [lines]);
  const totalCostQar = useMemo(
    () => Number(lines.reduce((s, l) => s + (l.isFoc ? 0 : l.quantity * l.unitCostQar), 0).toFixed(2)),
    [lines]
  );

  const handleSelectProduct = (pid: string) => {
    setSelectedProductId(pid);
    const p = products.find((x) => x.id === pid);
    if (!p) return;
    setUnitCostQar(String(p.costPriceQar || 0));
    setIsToric(isToricProduct(p));
    if (!isOpticalProduct(p)) {
      setPower('');
      setCylinder('');
      setAxis('');
    }
  };

  const handleAddManifestLine = () => {
    setErrorMsg(null);
    if (!selectedProduct) {
      setErrorMsg('Please select a product.');
      return;
    }
    const q = Math.floor(Number(qty) || 0);
    const fq = Math.floor(Number(focQty) || 0);
    if (q <= 0 && fq <= 0) {
      setErrorMsg('Enter Qty > 0 or FOC Qty > 0.');
      return;
    }
    if (!isValidExpiryText(expiryText)) {
      setErrorMsg(`Invalid expiry format '${expiryText}'. Use DD-MM-YYYY or MM/YYYY.`);
      return;
    }

    const cost = Math.max(0, Number(unitCostQar) || 0);
    const lot =
      batchNumber.trim() || `LOT-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`;
    const pwr = needsOptical ? power.trim() || null : null;
    const cyl = needsOptical && isToric ? cylinder.trim() || null : null;
    const ax = needsOptical && isToric && axis.trim() ? parseInt(axis.trim(), 10) : null;

    const toAdd: DirectLine[] = [];
    if (q > 0) {
      toAdd.push({
        localKey: `dir-${Date.now()}-b-${Math.random().toString(36).slice(2, 6)}`,
        productId: selectedProduct.id,
        productTitle: selectedProduct.titleEn,
        power: pwr,
        cylinder: cyl,
        axis: Number.isFinite(ax as number) ? ax : null,
        quantity: q,
        unitCostQar: cost,
        isFoc: false,
        batchNumber: lot,
        manufactureDate,
        expiryText: expiryText.trim(),
      });
    }
    if (fq > 0) {
      toAdd.push({
        localKey: `dir-${Date.now()}-f-${Math.random().toString(36).slice(2, 6)}`,
        productId: selectedProduct.id,
        productTitle: selectedProduct.titleEn,
        power: pwr,
        cylinder: cyl,
        axis: Number.isFinite(ax as number) ? ax : null,
        quantity: fq,
        unitCostQar: 0,
        isFoc: true,
        batchNumber: lot,
        manufactureDate,
        expiryText: expiryText.trim(),
      });
    }
    setLines((prev) => [...prev, ...toAdd]);
    setQty('1');
    setFocQty('0');
  };

  const handleConfirm = async () => {
    setErrorMsg(null);
    if (!supplierName.trim()) {
      setErrorMsg('Supplier / Vendor name is required.');
      return;
    }
    if (lines.length === 0) {
      setErrorMsg('Add at least one item to the inbound manifest first.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DIRECT_INBOUND',
          supplierName: supplierName.trim(),
          invoiceNumber: invoiceNumber.trim() || null,
          deliveredByName: deliveredByName.trim() || null,
          supplierRepContact: supplierRepContact.trim() || null,
          notes: notes.trim() || null,
          operatorName,
          payFromTreasury,
          paymentChannel,
          shiftId: selectedShiftId || null,
          items: lines.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
            unitCostQar: l.unitCostQar,
            isFoc: l.isFoc,
            power: l.power,
            cylinder: l.cylinder,
            axis: l.axis,
            batchNumber: l.batchNumber,
            manufactureDate: l.manufactureDate || null,
            expiryDate: l.expiryText || null,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record direct inbound shipment.');
      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Direct inbound error.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1220] flex items-center gap-2">
              <PackagePlus className="w-4 h-4 text-emerald-600" />
              Direct Supplier Inbound Manifest (No PO)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Receive walk-in / ad-hoc vendor deliveries with multi-item manifest, MFG/Expiry dates, FOC split, and Treasury payment.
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

          {/* Header Metadata */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200">
            <div className="md:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Supplier / Vendor *
              </label>
              <div className="grid grid-cols-2 gap-2">
                <SearchableSelect
                  options={suppliers.map((s) => ({
                    value: s.name,
                    label: s.name,
                    sublabel: s.isMultiBrand ? 'Multi-Brand' : extractSupplierBrand(s.name) || '',
                  }))}
                  value={supplierName}
                  onChange={setSupplierName}
                  placeholder="Pick registered vendor..."
                />
                <input
                  type="text"
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="Or type custom vendor name"
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Supplier Invoice #
              </label>
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="e.g. INV-2026-99"
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Saved Delivery Rep
              </label>
              <select
                onChange={(e) => {
                  const c = supplyContacts.find((x) => x.id === e.target.value);
                  if (c) {
                    setDeliveredByName(c.name);
                    if (c.phone) setSupplierRepContact(c.phone);
                  }
                }}
                defaultValue=""
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Optional rep --</option>
                {supplyContacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Delivered By
              </label>
              <input
                type="text"
                value={deliveredByName}
                onChange={(e) => setDeliveredByName(e.target.value)}
                placeholder="Driver / Rep name"
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Rep Contact #
              </label>
              <input
                type="text"
                value={supplierRepContact}
                onChange={(e) => setSupplierRepContact(e.target.value)}
                placeholder="+974..."
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Notes / Remarks
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional delivery remarks..."
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          {/* Item Entry Strip */}
          <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/30 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900">
                Add Item to Manifest
              </span>
              {activeSupplier && !activeSupplier.isMultiBrand && (
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showAllBrands}
                    onChange={(e) => setShowAllBrands(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Show all catalog brands
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
              <div className="md:col-span-4">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Product *</label>
                <SearchableSelect
                  options={filteredProducts.map((p) => ({
                    value: p.id,
                    label: p.titleEn,
                    sublabel: `SKU: ${p.sku || '—'} | Stock: ${p.stockQuantity} | Cost: ${p.costPriceQar.toFixed(2)}`,
                  }))}
                  value={selectedProductId}
                  onChange={handleSelectProduct}
                  placeholder="Search product..."
                />
              </div>

              {needsOptical && (
                <div className="md:col-span-2">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-1">Power</label>
                  <select
                    value={power}
                    onChange={(e) => setPower(e.target.value)}
                    className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Plano / Std</option>
                    {STANDARD_POWERS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className={needsOptical ? 'md:col-span-1' : 'md:col-span-2'}>
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  min="0"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className={needsOptical ? 'md:col-span-1' : 'md:col-span-2'}>
                <label className="block text-[10px] font-semibold text-emerald-700 mb-1">FOC Qty</label>
                <input
                  type="number"
                  min="0"
                  value={focQty}
                  onChange={(e) => setFocQty(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-emerald-300 rounded-lg bg-white text-emerald-700"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Unit Cost QAR</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={unitCostQar}
                  onChange={(e) => setUnitCostQar(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">LOT / Batch #</label>
                <input
                  type="text"
                  value={batchNumber}
                  onChange={(e) => setBatchNumber(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                    MFG Date (Opt)
                  </label>
                  <input
                    type="date"
                    value={manufactureDate}
                    onChange={(e) => setManufactureDate(e.target.value)}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                    Expiry (DD-MM-YYYY)
                  </label>
                  <input
                    type="text"
                    value={expiryText}
                    onChange={(e) => setExpiryText(e.target.value)}
                    placeholder="DD-MM-YYYY"
                    className="w-32 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                {needsOptical && (
                  <div className="flex items-center gap-2 pt-4">
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isToric}
                        onChange={(e) => setIsToric(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Toric
                    </label>
                    {isToric && (
                      <>
                        <select
                          value={cylinder}
                          onChange={(e) => setCylinder(e.target.value)}
                          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">Cyl...</option>
                          {STANDARD_CYLINDERS.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <select
                          value={axis}
                          onChange={(e) => setAxis(e.target.value)}
                          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">Axis...</option>
                          {STANDARD_AXES.map((a) => (
                            <option key={a} value={a}>
                              {a}°
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleAddManifestLine}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add to Manifest
              </button>
            </div>
          </div>

          {/* Manifest Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 text-left">Product</th>
                  <th className="px-3 py-2 text-left">Specs</th>
                  <th className="px-3 py-2 text-left">LOT #</th>
                  <th className="px-3 py-2 text-left">Expiry</th>
                  <th className="px-3 py-2 text-center">Qty</th>
                  <th className="px-3 py-2 text-right">Cost</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                      Manifest is empty. Add items above to stage this direct inbound receipt.
                    </td>
                  </tr>
                ) : (
                  lines.map((l) => (
                    <tr key={l.localKey} className={l.isFoc ? 'bg-emerald-50/40' : ''}>
                      <td className="px-3 py-2 font-semibold text-slate-800">
                        {l.productTitle}{' '}
                        {l.isFoc && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-bold bg-emerald-100 text-emerald-700 rounded">
                            <Gift className="w-2.5 h-2.5" /> FOC
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {formatOpticalSpecs({ power: l.power, cylinder: l.cylinder, axis: l.axis }) || 'Standard'}
                      </td>
                      <td className="px-3 py-2 font-mono">{l.batchNumber}</td>
                      <td className="px-3 py-2 font-mono">{l.expiryText || '—'}</td>
                      <td className="px-3 py-2 text-center font-mono font-bold">{l.quantity}</td>
                      <td className="px-3 py-2 text-right font-mono">{l.unitCostQar.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold">
                        {formatQar(l.isFoc ? 0 : l.quantity * l.unitCostQar)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((x) => x.localKey !== l.localKey))}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Treasury Option */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={payFromTreasury}
                onChange={(e) => setPayFromTreasury(e.target.checked)}
                className="rounded border-slate-300"
              />
              Settle Direct Payment From Treasury Now
            </label>

            {payFromTreasury && (
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={paymentChannel}
                  onChange={(e) => setPaymentChannel(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                >
                  {canPayBank && (
                    <option value="BANK">Bank ({formatQar(treasury.bankBalanceQar)})</option>
                  )}
                  <option value="COMPANY_SAFE">
                    Company Safe Cash ({formatQar(treasury.safeCashQar)})
                  </option>
                  <option value="CASH_DRAWER">
                    Cash Drawer ({formatQar(treasury.drawerCashQar)})
                  </option>
                </select>
                {paymentChannel === 'CASH_DRAWER' && openShifts.length > 0 && (
                  <select
                    value={selectedShiftId}
                    onChange={(e) => setSelectedShiftId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {openShifts.map((sh) => (
                      <option key={sh.id} value={sh.id}>
                        {sh.cashierName} ({formatQar(sh.drawerCashQar)})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="text-xs flex items-center gap-4">
            <span>
              Total Units: <strong>{totalUnits}</strong>
            </span>
            <span>
              Total Value: <strong className="text-emerald-700">{formatQar(totalCostQar)}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirm}
              className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Confirm & Receive Inbound'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
