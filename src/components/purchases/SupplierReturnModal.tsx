'use client';

import React, { useMemo, useState } from 'react';
import { AlertCircle, Banknote, Building2, PackageMinus, Plus, RotateCcw, Trash2, Vault, X } from 'lucide-react';
import { STANDARD_POWERS, formatOpticalSpecs, formatQar, isOpticalProduct } from '@/lib/utils';
import { SearchableSelect } from './SearchableSelect';
import { DamagedWriteOffDto, ProductOptionDto, PurchaseOrderDto, SupplierDto } from './types';

interface RtvDraftLine {
  localKey: string;
  poItemId?: string | null;
  productId: string;
  productTitle: string;
  sku: string | null;
  batchId?: string | null;
  batchNumber?: string | null;
  power: string | null;
  cylinder?: string | null;
  axis?: number | null;
  isFoc?: boolean;
  sourceBadge?: 'DAMAGED' | 'EXPIRED' | 'IN_STOCK';
  quantity: number;
  unitCostQar: number;
  originalUnitCostQar: number;
  reason: string;
}

const RTV_REASONS = [
  { value: 'DAMAGED_OR_DEFECTIVE', label: 'Damaged / Defective Batch' },
  { value: 'EXPIRED_OR_NEAR_EXPIRY', label: 'Expired / Near-Expiry Batch' },
  { value: 'WRONG_ITEM_OR_POWER', label: 'Wrong Item / Power / Batch Delivered' },
  { value: 'OVERDELIVERED_EXCESS', label: 'Overdelivered / Excess Stock Return' },
  { value: 'SLOW_MOVING_BUYBACK', label: 'Slow-Moving / Buyback Agreement' },
  { value: 'QUALITY_RECALL', label: 'Manufacturer Quality Recall' },
  { value: 'CUSTOMER_RETURN_FORWARDED', label: 'Customer Return Forwarded to Vendor' },
  { value: 'PRICING_DISPUTE_CREDIT', label: 'Pricing / Invoice Credit Adjustment' },
  { value: 'OTHER', label: 'Other Vendor Return' },
];

export function SupplierReturnModal({
  open,
  suppliers,
  orders,
  products,
  damagedWriteOffs = [],
  preselectedSupplierId,
  operatorName,
  onClose,
  onSaved,
}: {
  open: boolean;
  suppliers: SupplierDto[];
  orders: PurchaseOrderDto[];
  products: ProductOptionDto[];
  damagedWriteOffs?: DamagedWriteOffDto[];
  preselectedSupplierId?: string | null;
  operatorName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [supplierId, setSupplierId] = useState(preselectedSupplierId || suppliers[0]?.id || '');
  const [poNumber, setPoNumber] = useState('');
  const [reason, setReason] = useState('DAMAGED_OR_DEFECTIVE');
  const [refundDestination, setRefundDestination] = useState<
    'SUPPLIER_CREDIT' | 'AP_REDUCTION' | 'CASH_SAFE' | 'BANK' | 'NO_REFUND'
  >('SUPPLIER_CREDIT');
  const [lastRefundDestination, setLastRefundDestination] = useState<
    'SUPPLIER_CREDIT' | 'AP_REDUCTION' | 'CASH_SAFE' | 'BANK'
  >('SUPPLIER_CREDIT');
  const isNoRefund = refundDestination === 'NO_REFUND';
  const [notes, setNotes] = useState('');

  // Item builder
  const [sourceTab, setSourceTab] = useState<'IN_STOCK' | 'EXPIRED' | 'DAMAGED'>('IN_STOCK');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [power, setPower] = useState('');
  const [qty, setQty] = useState('1');
  const [unitCostQar, setUnitCostQar] = useState('0');
  const [lineReason, setLineReason] = useState('');
  const [lines, setLines] = useState<RtvDraftLine[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const expiredLots = useMemo(() => {
    const supName = (suppliers.find((s) => s.id === supplierId)?.name || '').trim().toLowerCase();
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const items: {
      batchId: string;
      productId: string;
      productTitle: string;
      sku: string | null;
      brandName: string | null;
      batchNumber: string;
      power: string | null;
      cylinder: string | null;
      axis: number | null;
      isFoc: boolean;
      quantity: number;
      unitCostQar: number;
      expiryDate: string;
      rank: number;
    }[] = [];

    for (const p of products) {
      const rank = supName && ((p.brandName || '').toLowerCase() === supName || p.titleEn.toLowerCase().includes(supName)) ? 0 : 1;
      for (const b of p.batches || []) {
        if (b.quantity > 0 && b.expiryDate) {
          const expTime = new Date(b.expiryDate).getTime();
          if (expTime < todayMidnight.getTime()) {
            items.push({
              batchId: b.id,
              productId: p.id,
              productTitle: p.titleEn,
              sku: p.sku,
              brandName: p.brandName,
              batchNumber: b.batchNumber,
              power: b.power,
              cylinder: b.cylinder,
              axis: b.axis,
              isFoc: Boolean(b.isFoc),
              quantity: b.quantity,
              unitCostQar: b.isFoc ? 0 : Number(b.costPriceQar || p.costPriceQar || 0),
              expiryDate: b.expiryDate,
              rank,
            });
          }
        }
      }
    }
    return items.sort((a, b) => a.rank - b.rank || a.expiryDate.localeCompare(b.expiryDate));
  }, [products, suppliers, supplierId]);

  const sortedDamagedItems = useMemo(() => {
    const supName = (suppliers.find((s) => s.id === supplierId)?.name || '').trim().toLowerCase();
    return [...damagedWriteOffs]
      .filter((w) => w.availableQty > 0)
      .sort((a, b) => {
        const aR = supName && ((a.brandName || '').toLowerCase() === supName || a.productTitle.toLowerCase().includes(supName)) ? 0 : 1;
        const bR = supName && ((b.brandName || '').toLowerCase() === supName || b.productTitle.toLowerCase().includes(supName)) ? 0 : 1;
        return aR - bR || b.date.localeCompare(a.date);
      });
  }, [damagedWriteOffs, suppliers, supplierId]);

  const supplierOrders = useMemo(
    () => orders.filter((o) => o.supplierId === supplierId && o.receivingStatus !== 'CANCELLED'),
    [orders, supplierId]
  );

  const selectedPo = useMemo(
    () => supplierOrders.find((o) => o.poNumber === poNumber) || null,
    [supplierOrders, poNumber]
  );

  const poUnpaidBalance = selectedPo
    ? Math.max(0, Number(selectedPo.totalAmountQar || 0) - Number(selectedPo.paidAmountQar || 0))
    : 0;

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === supplierId) || null,
    [suppliers, supplierId]
  );

  const productOptions = useMemo(() => {
    const supName = (selectedSupplier?.name || '').trim().toLowerCase();
    const sorted = [...products].sort((a, b) => {
      const aMatch = supName && ((a.brandName || '').toLowerCase() === supName || a.titleEn.toLowerCase().includes(supName)) ? 0 : 1;
      const bMatch = supName && ((b.brandName || '').toLowerCase() === supName || b.titleEn.toLowerCase().includes(supName)) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      const aStock = a.stockQuantity > 0 ? 0 : 1;
      const bStock = b.stockQuantity > 0 ? 0 : 1;
      if (aStock !== bStock) return aStock - bStock;
      return a.titleEn.localeCompare(b.titleEn);
    });
    return sorted.map((p) => ({
      value: p.id,
      label: p.titleEn,
      sublabel: `Brand: ${p.brandName || '—'} | SKU: ${p.sku || '—'} | Shelf Stock: ${p.stockQuantity} | Cost: ${p.costPriceQar.toFixed(2)} QAR`,
    }));
  }, [products, selectedSupplier]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );

  const productBatches = useMemo(() => selectedProduct?.batches || [], [selectedProduct]);
  const selectedBatch = useMemo(
    () => productBatches.find((b) => b.id === selectedBatchId) || null,
    [productBatches, selectedBatchId]
  );

  const handleLoadPoItems = (selectedPoNum: string) => {
    setPoNumber(selectedPoNum);
    if (!selectedPoNum) {
      if (refundDestination === 'AP_REDUCTION') setRefundDestination('SUPPLIER_CREDIT');
      return;
    }
    const po = supplierOrders.find((o) => o.poNumber === selectedPoNum);
    if (!po) return;
    const unpaid = Math.max(0, Number(po.totalAmountQar || 0) - Number(po.paidAmountQar || 0));
    if (unpaid > 0) setRefundDestination('AP_REDUCTION');
    const receivedLines = po.items.filter((i) => !i.isFoc && (i.receivedQuantity > 0 || i.orderedQuantity > 0));
    if (receivedLines.length > 0 && lines.length === 0) {
      setLines(
        receivedLines.map((it, idx) => ({
          localKey: `po-${it.id}-${idx}`,
          poItemId: it.id,
          productId: it.productId,
          productTitle: it.productTitle,
          sku: it.sku,
          power: it.power,
          cylinder: it.cylinder,
          axis: it.axis,
          isFoc: Boolean(it.isFoc),
          quantity: Math.max(1, it.receivedQuantity || it.orderedQuantity),
          unitCostQar: Number(it.unitCostQar || 0),
          originalUnitCostQar: Number(it.unitCostQar || 0),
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
    const cost = selectedBatch?.isFoc ? 0 : Math.max(0, Number(unitCostQar) || 0);
    if (q <= 0) {
      setErrorMsg('Return quantity must be at least 1.');
      return;
    }
    const maxAvail = selectedBatch ? selectedBatch.quantity : selectedProduct.stockQuantity;
    if (q > maxAvail) {
      setErrorMsg(
        `Cannot return ${q} of '${selectedProduct.titleEn}': only ${maxAvail} unit(s) available in selected batch/stock.`
      );
      return;
    }

    const optPwr = selectedBatch
      ? selectedBatch.power || null
      : isOpticalProduct(selectedProduct)
        ? power.trim() || 'Plano (0.00)'
        : null;

    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const isExpBatch = Boolean(
      selectedBatch?.expiryDate && new Date(selectedBatch.expiryDate).getTime() < todayMidnight.getTime()
    );

    const boughtCost = selectedBatch?.isFoc
      ? 0
      : Math.max(0, Number(selectedBatch?.costPriceQar || selectedProduct.costPriceQar || 0));

    setLines((prev) => [
      ...prev,
      {
        localKey: `${selectedProduct.id}-${Date.now()}-${prev.length}`,
        productId: selectedProduct.id,
        productTitle: selectedProduct.titleEn,
        sku: selectedProduct.sku,
        batchId: selectedBatch?.id || null,
        batchNumber: selectedBatch?.batchNumber || null,
        power: optPwr,
        cylinder: selectedBatch?.cylinder || null,
        axis: selectedBatch?.axis ?? null,
        isFoc: Boolean(selectedBatch?.isFoc),
        sourceBadge: isExpBatch ? 'EXPIRED' : 'IN_STOCK',
        quantity: q,
        unitCostQar: cost,
        originalUnitCostQar: boughtCost,
        reason: lineReason.trim(),
      },
    ]);
    setQty('1');
    setLineReason('');
    setSelectedBatchId('');
  };

  const handleQuickAddExpired = (lot: (typeof expiredLots)[number]) => {
    setErrorMsg(null);
    const keyBatch = lot.batchId;
    const alreadyAdded = lines.filter((l) => l.batchId === keyBatch).reduce((s, l) => s + l.quantity, 0);
    if (alreadyAdded >= lot.quantity) {
      setErrorMsg(`All ${lot.quantity} expired unit(s) of Lot ${lot.batchNumber} are already in the manifest.`);
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        localKey: `exp-${lot.batchId}-${Date.now()}`,
        productId: lot.productId,
        productTitle: lot.productTitle,
        sku: lot.sku,
        batchId: lot.batchId,
        batchNumber: lot.batchNumber,
        power: lot.power,
        cylinder: lot.cylinder,
        axis: lot.axis,
        isFoc: lot.isFoc,
        sourceBadge: 'EXPIRED',
        quantity: 1,
        unitCostQar: lot.unitCostQar,
        originalUnitCostQar: lot.isFoc ? 0 : lot.unitCostQar,
        reason: 'EXPIRED_OR_NEAR_EXPIRY',
      },
    ]);
  };

  const handleQuickAddDamaged = (wo: DamagedWriteOffDto) => {
    setErrorMsg(null);
    const woBatchTag = `WO:${wo.id}`;
    const alreadyAdded = lines.filter((l) => l.batchId === woBatchTag).reduce((s, l) => s + l.quantity, 0);
    if (alreadyAdded >= wo.availableQty) {
      setErrorMsg(`All ${wo.availableQty} damaged unit(s) for ${wo.productTitle} are already in the manifest.`);
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        localKey: `dmg-${wo.id}-${Date.now()}`,
        productId: wo.productId,
        productTitle: wo.productTitle,
        sku: wo.sku,
        batchId: woBatchTag,
        batchNumber: wo.batchNumber,
        power: wo.power,
        cylinder: wo.cylinder,
        axis: wo.axis,
        isFoc: wo.isFoc,
        sourceBadge: 'DAMAGED',
        quantity: 1,
        unitCostQar: wo.isFoc ? 0 : wo.unitCostQar,
        originalUnitCostQar: wo.isFoc ? 0 : wo.unitCostQar,
        reason: 'DAMAGED_OR_DEFECTIVE',
      },
    ]);
  };

  const handleSelectRefundDestination = (
    dest: 'SUPPLIER_CREDIT' | 'AP_REDUCTION' | 'CASH_SAFE' | 'BANK' | 'NO_REFUND'
  ) => {
    setRefundDestination(dest);
    if (dest !== 'NO_REFUND') {
      setLastRefundDestination(dest);
      setLines((prev) =>
        prev.map((l) =>
          !l.isFoc && l.unitCostQar === 0 && l.originalUnitCostQar > 0
            ? { ...l, unitCostQar: l.originalUnitCostQar }
            : l
        )
      );
    } else {
      setLines((prev) => prev.map((l) => ({ ...l, unitCostQar: 0 })));
    }
  };

  const totalAmountQar = useMemo(
    () =>
      isNoRefund
        ? 0
        : Math.round(lines.reduce((s, l) => s + (l.isFoc ? 0 : l.quantity * l.unitCostQar), 0) * 100) / 100,
    [lines, isNoRefund]
  );

  const originalCostTotalQar = useMemo(
    () => Math.round(lines.reduce((s, l) => s + (l.isFoc ? 0 : l.quantity * l.originalUnitCostQar), 0) * 100) / 100,
    [lines]
  );

  const totalLossQar = useMemo(
    () => Math.round((originalCostTotalQar - totalAmountQar) * 100) / 100,
    [originalCostTotalQar, totalAmountQar]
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
    if (refundDestination === 'AP_REDUCTION' && (!selectedPo || poUnpaidBalance <= 0)) {
      setErrorMsg('Select a Purchase Order with unpaid balance to apply AP Payable Reduction.');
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
          purchaseOrderId: selectedPo?.id || null,
          poNumber: poNumber || null,
          reason,
          refundDestination,
          notes: notes.trim() || null,
          operatorName,
          items: lines.map((l) => ({
            poItemId: l.poItemId || null,
            productId: l.productId,
            batchId: l.batchId || null,
            power: l.power,
            cylinder: l.cylinder || null,
            axis: l.axis ?? null,
            isFoc: Boolean(l.isFoc),
            quantity: l.quantity,
            unitCostQar: isNoRefund || l.isFoc ? 0 : l.unitCostQar,
            originalUnitCostQar: l.isFoc ? 0 : l.originalUnitCostQar,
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
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="block text-[10px] font-bold uppercase text-slate-500">
                  Refund Settlement Destination *
                </label>
                <div className="inline-flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => handleSelectRefundDestination(lastRefundDestination)}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-bold cursor-pointer transition ${
                      !isNoRefund ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    With Refund
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectRefundDestination('NO_REFUND')}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-bold cursor-pointer transition ${
                      isNoRefund ? 'bg-rose-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Without Refund
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {(
                  [
                    {
                      id: 'SUPPLIER_CREDIT',
                      title: 'Vendor Advance Credit Note',
                      desc: 'Adds credit balance for future POs',
                      Icon: Building2,
                      disabled: false,
                    },
                    {
                      id: 'AP_REDUCTION',
                      title: 'Reduce Unpaid PO Balance',
                      desc: selectedPo
                        ? `Reduces AP debt (Unpaid: ${formatQar(poUnpaidBalance)})`
                        : 'Select an unpaid PO above first',
                      Icon: RotateCcw,
                      disabled: !selectedPo || poUnpaidBalance <= 0,
                    },
                    {
                      id: 'CASH_SAFE',
                      title: 'Cash Refund to Safe',
                      desc: 'Deposits reimbursement into Safe vault',
                      Icon: Vault,
                      disabled: false,
                    },
                    {
                      id: 'BANK',
                      title: 'Bank Reimbursement',
                      desc: 'Credits company bank account ledger',
                      Icon: Banknote,
                      disabled: false,
                    },
                    {
                      id: 'NO_REFUND',
                      title: 'Without Refund',
                      desc: 'Returns stock with 0.00 credit (full loss)',
                      Icon: PackageMinus,
                      disabled: false,
                    },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    disabled={d.disabled}
                    onClick={() => handleSelectRefundDestination(d.id)}
                    className={`text-left p-2.5 rounded-xl border transition flex items-start gap-2.5 ${
                      d.disabled
                        ? 'opacity-45 bg-slate-100 border-slate-200 cursor-not-allowed'
                        : refundDestination === d.id
                          ? 'border-rose-500 bg-rose-50/70 ring-1 ring-rose-500 cursor-pointer'
                          : 'border-slate-200 bg-white hover:bg-slate-50 cursor-pointer'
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

          {/* Add Product to Return Manifest (Separated In-Stock, Expired & Damaged) */}
          <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/30 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-rose-900">
                Add Item to Return Manifest
              </span>
              <div className="inline-flex items-center gap-1 p-1 bg-white border border-rose-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSourceTab('IN_STOCK')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition ${
                    sourceTab === 'IN_STOCK'
                      ? 'bg-[#0B1220] text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  In-Stock Stock ({productOptions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('DAMAGED')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition ${
                    sourceTab === 'DAMAGED'
                      ? 'bg-rose-700 text-white'
                      : 'text-rose-700 hover:bg-rose-50'
                  }`}
                >
                  Damaged / Write-Offs ({sortedDamagedItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('EXPIRED')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition ${
                    sourceTab === 'EXPIRED'
                      ? 'bg-amber-700 text-white'
                      : 'text-amber-700 hover:bg-amber-50'
                  }`}
                >
                  Expired Lots ({expiredLots.length})
                </button>
              </div>
            </div>

            {(sortedDamagedItems.length > 0 || expiredLots.length > 0) && sourceTab === 'IN_STOCK' && (
              <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Found <b>{sortedDamagedItems.length}</b> Damaged / Write-Off item(s) and{' '}
                  <b>{expiredLots.length}</b> Expired lot(s) ready for vendor claim.
                </span>
                <div className="flex items-center gap-1.5">
                  {sortedDamagedItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSourceTab('DAMAGED')}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer hover:bg-rose-700"
                    >
                      View Damaged ({sortedDamagedItems.length})
                    </button>
                  )}
                  {expiredLots.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSourceTab('EXPIRED')}
                      className="px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-bold cursor-pointer hover:bg-amber-700"
                    >
                      View Expired ({expiredLots.length})
                    </button>
                  )}
                </div>
              </div>
            )}

            {sourceTab === 'DAMAGED' ? (
              <div className="bg-white border border-rose-200 rounded-lg overflow-hidden max-h-52 overflow-y-auto">
                {sortedDamagedItems.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    No unclaimed Damaged / Write-Off items recorded.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-rose-50 text-[10px] font-bold uppercase text-rose-800 border-b border-rose-200">
                      <tr>
                        <th className="px-2.5 py-1.5 text-left">Product / Condition</th>
                        <th className="px-2.5 py-1.5 text-left">Lot &amp; Specs</th>
                        <th className="px-2.5 py-1.5 text-center">Avail</th>
                        <th className="px-2.5 py-1.5 text-right">Cost</th>
                        <th className="px-2.5 py-1.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sortedDamagedItems.map((w) => (
                        <tr key={w.id} className="hover:bg-rose-50/40">
                          <td className="px-2.5 py-1.5">
                            <div className="font-semibold text-slate-900">{w.productTitle}</div>
                            <div className="text-[10px] text-rose-700 truncate max-w-[240px]">
                              {w.reason} {w.notes ? `· ${w.notes}` : ''}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                            {w.batchNumber || 'DMG'} {w.power ? `· ${w.power}` : ''}
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-mono font-bold text-rose-700">
                            {w.availableQty}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono">
                            {w.isFoc ? 'FOC' : formatQar(w.unitCostQar)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleQuickAddDamaged(w)}
                              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                            >
                              + Add
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ) : sourceTab === 'EXPIRED' ? (
              <div className="bg-white border border-amber-200 rounded-lg overflow-hidden max-h-52 overflow-y-auto">
                {expiredLots.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    No expired in-stock batches found.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-amber-50 text-[10px] font-bold uppercase text-amber-800 border-b border-amber-200">
                      <tr>
                        <th className="px-2.5 py-1.5 text-left">Product / Expiry</th>
                        <th className="px-2.5 py-1.5 text-left">Lot &amp; Specs</th>
                        <th className="px-2.5 py-1.5 text-center">Avail</th>
                        <th className="px-2.5 py-1.5 text-right">Cost</th>
                        <th className="px-2.5 py-1.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {expiredLots.map((lot) => (
                        <tr key={lot.batchId} className="hover:bg-amber-50/40">
                          <td className="px-2.5 py-1.5">
                            <div className="font-semibold text-slate-900">{lot.productTitle}</div>
                            <div className="text-[10px] font-semibold text-rose-700">
                              Expired {new Date(lot.expiryDate).toLocaleDateString('en-GB')}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                            Lot {lot.batchNumber} {lot.power ? `· ${lot.power}` : ''}
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-mono font-bold text-amber-800">
                            {lot.quantity}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono">
                            {lot.isFoc ? 'FOC' : formatQar(lot.unitCostQar)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleQuickAddExpired(lot)}
                              className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold cursor-pointer"
                            >
                              + Add
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
              <div className="md:col-span-4">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Product</label>
                <SearchableSelect
                  options={productOptions}
                  value={selectedProductId}
                  onChange={(pid) => {
                    setSelectedProductId(pid);
                    setSelectedBatchId('');
                    const pr = products.find((x) => x.id === pid);
                    if (pr) {
                      setUnitCostQar(String(pr.costPriceQar || 0));
                      setPower(pr.power || '');
                    }
                  }}
                  placeholder="Search product..."
                />
              </div>

              {productBatches.length > 0 && (
                <div className="md:col-span-3">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-1">Batch / Lot</label>
                  <select
                    value={selectedBatchId}
                    onChange={(e) => {
                      const bid = e.target.value;
                      setSelectedBatchId(bid);
                      const bt = productBatches.find((x) => x.id === bid);
                      if (bt) {
                        if (bt.power) setPower(bt.power);
                        setUnitCostQar(bt.isFoc ? '0' : String(bt.costPriceQar || selectedProduct?.costPriceQar || 0));
                      }
                    }}
                    className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Auto FEFO by Spec</option>
                    {productBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batchNumber} ({b.quantity}x{b.power ? `, ${b.power}` : ''}{b.isFoc ? ', FOC' : ''})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedProduct && isOpticalProduct(selectedProduct) && !selectedBatchId && (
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
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Return Price (QAR)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={Boolean(selectedBatch?.isFoc) || isNoRefund}
                  value={isNoRefund ? '0' : unitCostQar}
                  onChange={(e) => setUnitCostQar(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={handleAddLine}
                  className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Row
                </button>
              </div>
            </div>
            )}
          </div>

          {/* Return Manifest Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 text-left">Product / Power</th>
                  <th className="px-3 py-2 text-center">Qty</th>
                  <th className="px-3 py-2 text-right">Bought Cost</th>
                  <th className="px-3 py-2 text-right">Return Price</th>
                  <th className="px-3 py-2 text-right">Debit Total</th>
                  <th className="px-3 py-2 text-right">Loss / Var</th>
                  <th className="px-3 py-2 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                      No items in return manifest yet. Select a PO above or add items manually.
                    </td>
                  </tr>
                ) : (
                  lines.map((l) => {
                    const lineOrigTotal = l.isFoc ? 0 : l.quantity * l.originalUnitCostQar;
                    const lineDebitTotal = isNoRefund || l.isFoc ? 0 : l.quantity * l.unitCostQar;
                    const lineLoss = Math.round((lineOrigTotal - lineDebitTotal) * 100) / 100;
                    return (
                      <tr key={l.localKey} className="hover:bg-slate-50">
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                l.sourceBadge === 'DAMAGED'
                                  ? 'bg-rose-100 text-rose-800'
                                  : l.sourceBadge === 'EXPIRED'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {l.sourceBadge === 'DAMAGED'
                                ? 'DAMAGED'
                                : l.sourceBadge === 'EXPIRED'
                                  ? 'EXPIRED'
                                  : 'IN STOCK'}
                            </span>
                            <span className="font-semibold text-slate-900">{l.productTitle}</span>
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            {l.batchNumber ? `Lot ${l.batchNumber}` : l.sku || '—'}
                            {l.power ? ` · ${formatOpticalSpecs({ power: l.power })}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold text-rose-700">
                          -{l.quantity}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-500">
                          {l.isFoc ? 'FOC' : formatQar(l.originalUnitCostQar)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            disabled={Boolean(l.isFoc) || isNoRefund}
                            value={isNoRefund || l.isFoc ? 0 : l.unitCostQar}
                            onChange={(e) => {
                              const nextVal = Math.max(0, Number(e.target.value) || 0);
                              setLines((prev) =>
                                prev.map((x) => (x.localKey === l.localKey ? { ...x, unitCostQar: nextVal } : x))
                              );
                            }}
                            className="w-24 px-2 py-1 text-right font-mono text-xs font-semibold border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">
                          {formatQar(lineDebitTotal)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold ${
                            lineLoss > 0.005
                              ? 'text-rose-600'
                              : lineLoss < -0.005
                                ? 'text-emerald-600'
                                : 'text-slate-400'
                          }`}
                        >
                          {lineLoss > 0.005
                            ? `-${formatQar(lineLoss)}`
                            : lineLoss < -0.005
                              ? `+${formatQar(-lineLoss)}`
                              : '—'}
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
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {isNoRefund && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>
                Returning <b>WITHOUT refund</b>: Stock will be deducted with <b>0.00 QAR</b> vendor credit/refund. Full
                bought cost (<b>-{formatQar(originalCostTotalQar)}</b>) will be recorded as a loss in Financial Audit
                &amp; P&amp;L.
              </span>
            </div>
          )}

          {!isNoRefund && totalLossQar > 0.005 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>
                Returning below bought cost: Original Cost <b>{formatQar(originalCostTotalQar)}</b> vs Vendor Credit{' '}
                <b>{formatQar(totalAmountQar)}</b> — Return Loss of <b>-{formatQar(totalLossQar)}</b> will be recorded in
                Financial Audit &amp; P&amp;L.
              </span>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
            <div>
              <span className="text-slate-500">Total Debit Value: </span>
              <span className="text-base font-black text-rose-700">{formatQar(totalAmountQar)}</span>
            </div>
            {isNoRefund && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>
                Returning <b>WITHOUT refund</b>: Stock will be deducted with <b>0.00 QAR</b> vendor credit/refund. Full
                bought cost (<b>-{formatQar(originalCostTotalQar)}</b>) will be recorded as a loss in Financial Audit
                &amp; P&amp;L.
              </span>
            </div>
          )}

          {!isNoRefund && totalLossQar > 0.005 && (
              <span className="px-2 py-0.5 rounded-md bg-rose-100 border border-rose-200 text-rose-700 font-bold text-[11px]">
                Loss: -{formatQar(totalLossQar)}
              </span>
            )}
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
