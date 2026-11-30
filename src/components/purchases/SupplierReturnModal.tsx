'use client';

import React, { useMemo, useState } from 'react';
import { AlertCircle, Banknote, Building2, PackageMinus, Plus, RotateCcw, Trash2, Vault, X } from 'lucide-react';
import { STANDARD_POWERS, formatOpticalSpecs, formatQar, isOpticalProduct } from '@/lib/utils';
import { SearchableSelect } from './SearchableSelect';
import { ProductOptionDto, PurchaseOrderDto, SupplierDto } from './types';

interface RtvDraftLine {
  localKey: string;
  productId: string;
  productTitle: string;
  sku: string | null;
  power: string | null;
  quantity: number;
  unitCostQar: number;
  reason: string;
}

const RTV_REASONS = [
  { value: 'DAMAGED_OR_DEFECTIVE', label: 'Damaged / Defective Batch' },
  { value: 'EXPIRED_GOODS', label: 'Expired / Near Expiry Recall' },
  { value: 'WRONG_DELIVERY', label: 'Wrong Item / Power Delivered' },
  { value: 'OVERSTOCK_RETURN', label: 'Overstock Return Agreement' },
  { value: 'OTHER', label: 'Other Vendor Return' },
];

export function SupplierReturnModal({
  open,
  suppliers,
  orders,
  products,
  preselectedSupplierId,
  operatorName,
  onClose,
  onSaved,
}: {
  open: boolean;
  suppliers: SupplierDto[];
  orders: PurchaseOrderDto[];
  products: ProductOptionDto[];
  preselectedSupplierId?: string | null;
  operatorName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [supplierId, setSupplierId] = useState(preselectedSupplierId || suppliers[0]?.id || '');
  const [poNumber, setPoNumber] = useState('');
  const [reason, setReason] = useState('DAMAGED_OR_DEFECTIVE');
  const [refundDestination, setRefundDestination] = useState<'SUPPLIER_CREDIT' | 'CASH_SAFE' | 'BANK'>(
    'SUPPLIER_CREDIT'
  );
  const [notes, setNotes] = useState('');

  // Item builder
  const [selectedProductId, setSelectedProductId] = useState('');
  const [power, setPower] = useState('');
  const [qty, setQty] = useState('1');
  const [unitCostQar, setUnitCostQar] = useState('0');
  const [lineReason, setLineReason] = useState('');
  const [lines, setLines] = useState<RtvDraftLine[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const supplierOrders = useMemo(
    () => orders.filter((o) => o.supplierId === supplierId && o.receivingStatus !== 'CANCELLED'),
    [orders, supplierId]
  );

  const productOptions = useMemo(
    () =>
      products.map((p) => ({
        value: p.id,
        label: p.titleEn,
        sublabel: `SKU: ${p.sku || '—'} | Shelf Stock: ${p.stockQuantity} | Cost: ${p.costPriceQar.toFixed(2)} QAR`,
      })),
    [products]
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );

  const handleLoadPoItems = (selectedPoNum: string) => {
    setPoNumber(selectedPoNum);
    if (!selectedPoNum) return;
    const po = supplierOrders.find((o) => o.poNumber === selectedPoNum);
    if (!po) return;
    const receivedLines = po.items.filter((i) => !i.isFoc && (i.receivedQuantity > 0 || i.orderedQuantity > 0));
    if (receivedLines.length > 0 && lines.length === 0) {
      setLines(
        receivedLines.map((it, idx) => ({
          localKey: `po-${it.id}-${idx}`,
          productId: it.productId,
          productTitle: it.productTitle,
          sku: it.sku,
          power: it.power,
          quantity: Math.max(1, it.receivedQuantity || it.orderedQuantity),
          unitCostQar: Number(it.unitCostQar || 0),
          reason: '',
        }))
      );
    }
  };

  const handleAddLine = () => {
    setErrorMsg(null);
    if (!selectedProduct) {
      setErrorMsg('Please select a product to return.');
      return;
    }
    const q = parseInt(qty, 10) || 0;
    const cost = Math.max(0, Number(unitCostQar) || 0);
    if (q <= 0) {
      setErrorMsg('Return quantity must be at least 1.');
      return;
    }
    if (q > selectedProduct.stockQuantity) {
      setErrorMsg(
        `Cannot return ${q} of '${selectedProduct.titleEn}': only ${selectedProduct.stockQuantity} unit(s) currently in stock.`
      );
      return;
    }

    const optPwr = isOpticalProduct(selectedProduct) ? power.trim() || 'Plano (0.00)' : null;
    setLines((prev) => [
      ...prev,
      {
        localKey: `${selectedProduct.id}-${Date.now()}-${prev.length}`,
        productId: selectedProduct.id,
        productTitle: selectedProduct.titleEn,
        sku: selectedProduct.sku,
        power: optPwr,
        quantity: q,
        unitCostQar: cost,
        reason: lineReason.trim(),
      },
    ]);
    setQty('1');
    setLineReason('');
  };

  const totalAmountQar = useMemo(
    () => lines.reduce((s, l) => s + l.quantity * l.unitCostQar, 0),
    [lines]
  );

  const handleSubmit = async () => {
    setErrorMsg(null);
    if (!supplierId) {
      setErrorMsg('Please select a supplier.');
      return;
    }
    if (lines.length === 0) {
      setErrorMsg('Add at least one item to the Vendor Return manifest.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_SUPPLIER_RETURN',
          supplierId,
          poNumber: poNumber || null,
          reason,
          refundDestination,
          notes: notes.trim() || null,
          operatorName,
          items: lines.map((l) => ({
            productId: l.productId,
            power: l.power,
            quantity: l.quantity,
            unitCostQar: l.unitCostQar,
            reason: l.reason || null,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record supplier return.');

      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error creating Supplier Return.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-rose-50/70 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1220] flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-rose-600" />
              Return to Vendor (RTV / Official Debit Note)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Deducts physical shelf/FEFO batch inventory and credits vendor balance or reimburses Safe/Bank.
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
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Supplier / Vendor *
              </label>
              <SearchableSelect
                options={suppliers.map((s) => ({
                  value: s.id,
                  label: s.name,
                  sublabel: `Advance Credit: ${s.advanceCreditBalanceQar.toFixed(2)} QAR`,
                }))}
                value={supplierId}
                onChange={(val) => {
                  setSupplierId(val);
                  setPoNumber('');
                }}
                placeholder="Select vendor..."
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Linked PO (Optional)
              </label>
              <select
                value={poNumber}
                onChange={(e) => handleLoadPoItems(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- General Stock Return --</option>
                {supplierOrders.map((po) => (
                  <option key={po.id} value={po.poNumber}>
                    {po.poNumber} ({formatQar(po.totalAmountQar)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Return Reason
              </label>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                {RTV_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1.5">
                Refund Settlement Destination *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'SUPPLIER_CREDIT',
                      title: 'Vendor Advance Credit Note',
                      desc: 'Adds to Supplier credit balance for future POs',
                      Icon: Building2,
                    },
                    {
                      id: 'CASH_SAFE',
                      title: 'Cash Refund to Company Safe',
                      desc: 'Deposits cash reimbursement into Safe vault',
                      Icon: Vault,
                    },
                    {
                      id: 'BANK',
                      title: 'Bank Transfer Reimbursement',
                      desc: 'Credits company bank account ledger',
                      Icon: Banknote,
                    },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setRefundDestination(d.id)}
                    className={`text-left p-2.5 rounded-xl border transition flex items-start gap-2.5 ${
                      refundDestination === d.id
                        ? 'border-rose-500 bg-rose-50/70 ring-1 ring-rose-500'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <d.Icon
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        refundDestination === d.id ? 'text-rose-600' : 'text-slate-400'
                      }`}
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900">{d.title}</div>
                      <div className="text-[10px] text-slate-500">{d.desc}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Notes / RMA Reference
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Supplier RMA #, courier tracking, or inspection remark..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          {/* Add Product to Return Manifest */}
          <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/30 space-y-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-900 block">
              Add Item to Return Manifest
            </span>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
              <div className="md:col-span-5">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Product</label>
                <SearchableSelect
                  options={productOptions}
                  value={selectedProductId}
                  onChange={(pid) => {
                    setSelectedProductId(pid);
                    const pr = products.find((x) => x.id === pid);
                    if (pr) {
                      setUnitCostQar(String(pr.costPriceQar || 0));
                      setPower(pr.power || '');
                    }
                  }}
                  placeholder="Search product..."
                />
              </div>

              {selectedProduct && isOpticalProduct(selectedProduct) && (
                <div className="md:col-span-2">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-1">Power</label>
                  <select
                    value={power}
                    onChange={(e) => setPower(e.target.value)}
                    className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Plano / Any</option>
                    {STANDARD_POWERS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="md:col-span-1">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Qty</label>
                <input
                  type="number"
                  min="1"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Unit Cost (QAR)</label>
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
                <button
                  type="button"
                  onClick={handleAddLine}
                  className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Row
                </button>
              </div>
            </div>
          </div>

          {/* Return Manifest Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 text-left">Product / Power</th>
                  <th className="px-3 py-2 text-center">Qty</th>
                  <th className="px-3 py-2 text-right">Unit Cost</th>
                  <th className="px-3 py-2 text-right">Debit Total</th>
                  <th className="px-3 py-2 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                      No items in return manifest yet. Select a PO above or add items manually.
                    </td>
                  </tr>
                ) : (
                  lines.map((l) => (
                    <tr key={l.localKey} className="hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{l.productTitle}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {l.sku || '—'}
                          {l.power ? ` · ${formatOpticalSpecs({ power: l.power })}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-center font-mono font-bold text-rose-700">
                        -{l.quantity}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{formatQar(l.unitCostQar)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">
                        {formatQar(l.quantity * l.unitCostQar)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((x) => x.localKey !== l.localKey))}
                          className="p-1 text-rose-500 hover:bg-rose-50 rounded"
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
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-mono">
            <span className="text-slate-500">Total Debit Value: </span>
            <span className="text-base font-black text-rose-700">{formatQar(totalAmountQar)}</span>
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
              disabled={submitting || lines.length === 0}
              onClick={handleSubmit}
              className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl flex items-center gap-1.5 disabled:opacity-50"
            >
              <PackageMinus className="w-3.5 h-3.5" />
              {submitting ? 'Processing Return...' : 'Confirm Return & Post Credit'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
