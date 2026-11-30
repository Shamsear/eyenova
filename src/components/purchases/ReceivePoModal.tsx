'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileDown,
  Gift,
  Split,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { buildPdfModelFromPo, downloadPurchasePdf } from '@/lib/purchase-pdf';
import { formatOpticalSpecs, formatQar } from '@/lib/utils';
import {
  OpenShiftDto,
  PurchaseOrderDto,
  PurchasesTreasuryDto,
  SplitAmounts,
  SplitPresetKey,
  SupplyContactDto,
  addDaysYyyyMmDd,
  applySplitPreset,
  isValidExpiryText,
  toDdMmYyyy,
} from './types';

interface ReceiveRowState {
  rowKey: string;
  poItemId: string;
  productId: string;
  productTitle: string;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  isFoc: boolean;
  orderedQuantity: number;
  alreadyReceived: number;
  receivingNow: number;
  unitCostQar: number;
  batchNumber: string;
  expiryText: string;
  isSplitClone?: boolean;
}

interface ReceivePoModalProps {
  open: boolean;
  po: PurchaseOrderDto | null;
  pendingOrders: PurchaseOrderDto[];
  supplyContacts: SupplyContactDto[];
  treasury: PurchasesTreasuryDto;
  openShifts: OpenShiftDto[];
  canPayBank: boolean;
  operatorName: string;
  companyProfile: {
    nameEn?: string | null;
    addressEn?: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
  } | null;
  onSelectPo: (po: PurchaseOrderDto) => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function ReceivePoModal({
  open,
  po,
  pendingOrders,
  supplyContacts,
  treasury,
  openShifts,
  canPayBank,
  operatorName,
  companyProfile,
  onSelectPo,
  onClose,
  onSaved,
}: ReceivePoModalProps) {
  const initRows = (): ReceiveRowState[] => {
    if (!po) return [];
    const defLot = `LOT-${new Date().toISOString().slice(2, 7).replace('-', '')}`;
    return po.items.map((it, idx) => {
      const rem = Math.max(0, it.orderedQuantity - it.receivedQuantity);
      return {
        rowKey: `${it.id}-${idx}`,
        poItemId: it.id,
        productId: it.productId,
        productTitle: it.productTitle,
        power: it.power,
        cylinder: it.cylinder,
        axis: it.axis,
        isFoc: Boolean(it.isFoc),
        orderedQuantity: it.orderedQuantity,
        alreadyReceived: it.receivedQuantity,
        receivingNow: rem,
        unitCostQar: it.isFoc ? 0 : it.unitCostQar,
        batchNumber: it.batchNumber || defLot,
        expiryText: toDdMmYyyy(it.expiryDate),
      };
    });
  };

  const [rows, setRows] = useState<ReceiveRowState[]>(initRows);
  const [invoiceNumber, setInvoiceNumber] = useState(po?.supplierInvoiceNumber || '');
  const [selectedContactId, setSelectedContactId] = useState('');
  const [deliveredByName, setDeliveredByName] = useState(po?.deliveredByName || '');
  const [supplierRepContact, setSupplierRepContact] = useState(po?.supplierRepContact || '');

  // Quick Add Rep state
  const [showAddRep, setShowAddRep] = useState(false);
  const [newRepName, setNewRepName] = useState('');
  const [newRepPhone, setNewRepPhone] = useState('');
  const [addingRep, setAddingRep] = useState(false);

  // Payment on receipt state
  const [payMode, setPayMode] = useState<'UNPAID' | 'PARTIALLY_PAID' | 'PAID'>('UNPAID');
  const [paymentChannel, setPaymentChannel] = useState(canPayBank ? 'BANK' : 'COMPANY_SAFE');
  const [paymentAmountQar, setPaymentAmountQar] = useState('0');
  const [paymentDueDate, setPaymentDueDate] = useState(() => {
    const terms = po?.supplierCreditTerms;
    const termDays =
      terms === 'NET_60' ? 60 : terms === 'NET_30' ? 30 : terms === 'NET_15' ? 15 : 0;
    return addDaysYyyyMmDd(termDays);
  });
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [selectedShiftId, setSelectedShiftId] = useState(openShifts[0]?.id || '');
  const [split, setSplit] = useState<SplitAmounts>({ drawer: 0, safe: 0, bank: 0, credit: 0 });

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const splitSeqRef = useRef(0);

  const computeCostForRows = (list: ReceiveRowState[]) =>
    Number(
      list
        .reduce(
          (s, r) => s + (r.isFoc ? 0 : Math.max(0, Math.floor(Number(r.receivingNow) || 0)) * r.unitCostQar),
          0
        )
        .toFixed(2)
    );

  const updateRowsAndSyncPay = (updater: (prev: ReceiveRowState[]) => ReceiveRowState[]) => {
    setRows((prev) => {
      const next = updater(prev);
      const nextCost = computeCostForRows(next);
      if (payMode === 'PAID') {
        setPaymentAmountQar(nextCost.toFixed(2));
      } else if (payMode === 'PARTIALLY_PAID') {
        setPaymentAmountQar((nextCost / 2).toFixed(2));
      }
      return next;
    });
  };

  const receivingUnits = useMemo(
    () => rows.reduce((s, r) => s + Math.max(0, Math.floor(Number(r.receivingNow) || 0)), 0),
    [rows]
  );
  const receivingCostQar = useMemo(() => computeCostForRows(rows), [rows]);

  const activeShiftDrawer = useMemo(() => {
    const sh = openShifts.find((s) => s.id === selectedShiftId) || openShifts[0];
    return sh ? sh.drawerCashQar : treasury.drawerCashQar;
  }, [openShifts, selectedShiftId, treasury.drawerCashQar]);

  const payAmtNum = Math.max(0, Number(paymentAmountQar) || 0);
  const splitSum = Number((split.drawer + split.safe + split.bank + split.credit).toFixed(2));
  const splitDiff = Number((payAmtNum - splitSum).toFixed(2));

  const receivedByItemMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rows) {
      map.set(r.poItemId, (map.get(r.poItemId) || 0) + (Math.floor(Number(r.receivingNow) || 0)));
    }
    return map;
  }, [rows]);

  const handleSelectSavedRep = (cid: string) => {
    setSelectedContactId(cid);
    const c = supplyContacts.find((x) => x.id === cid);
    if (c) {
      setDeliveredByName(c.name);
      if (c.phone) setSupplierRepContact(c.phone);
    }
  };

  const handleQuickAddRep = async () => {
    if (!newRepName.trim() || !po) return;
    setAddingRep(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ADD_SUPPLY_CONTACT',
          name: newRepName.trim(),
          phone: newRepPhone.trim() || null,
          companyOrSupplier: po.supplierName,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add contact');
      setDeliveredByName(newRepName.trim());
      if (newRepPhone.trim()) setSupplierRepContact(newRepPhone.trim());
      setNewRepName('');
      setNewRepPhone('');
      setShowAddRep(false);
      await onSaved();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add rep');
    } finally {
      setAddingRep(false);
    }
  };

  const handleSplitRow = (idx: number) => {
    const src = rows[idx];
    splitSeqRef.current += 1;
    const clone: ReceiveRowState = {
      ...src,
      rowKey: `${src.poItemId}-split-${splitSeqRef.current}`,
      receivingNow: 0,
      batchNumber: '',
      expiryText: '',
      isSplitClone: true,
    };
    setRows((prev) => [...prev.slice(0, idx + 1), clone, ...prev.slice(idx + 1)]);
  };

  const handlePreset = (p: SplitPresetKey) => {
    setSplit(
      applySplitPreset(p, payAmtNum, split, {
        drawer: activeShiftDrawer,
        safe: treasury.safeCashQar,
        bank: treasury.bankBalanceQar,
        credit: po?.supplierAdvanceCreditQar ?? 0,
      })
    );
  };

  const handleDownloadPdfNote = () => {
    if (!po) return;
    const active = rows.filter((r) => r.receivingNow > 0);
    downloadPurchasePdf(
      buildPdfModelFromPo({
        ...po,
        supplierInvoiceNumber: invoiceNumber || po.poNumber,
        deliveredByName,
        supplierRepContact,
        createdByName: operatorName,
        items: active.map((r) => ({
          productTitle: r.productTitle,
          orderedQuantity: r.orderedQuantity,
          receivedQuantity: r.receivingNow,
          unitCostQar: r.unitCostQar,
          isFoc: r.isFoc,
          power: r.power,
          cylinder: r.cylinder,
          axis: r.axis,
          batchNumber: r.batchNumber,
          expiryDate: r.expiryText || null,
        })),
      }),
      companyProfile
    );
  };

  const handleConfirm = async () => {
    if (!po) return;
    setErrorMsg(null);
    const active = rows.filter((r) => Number(r.receivingNow) > 0);
    if (active.length === 0) {
      setErrorMsg('Enter receiving quantity > 0 on at least one item.');
      return;
    }

    for (const r of active) {
      if (!isValidExpiryText(r.expiryText)) {
        setErrorMsg(`Invalid expiry date '${r.expiryText}' for '${r.productTitle}'. Use DD-MM-YYYY or MM/YYYY.`);
        return;
      }
    }

    if (payMode !== 'UNPAID') {
      if (payAmtNum <= 0) {
        setErrorMsg('Payment amount must be greater than 0.00 QAR.');
        return;
      }
      if (paymentChannel === 'SPLIT') {
        if (Math.abs(splitDiff) > 0.05) {
          setErrorMsg(`Split allocation differs from total payment by ${Math.abs(splitDiff).toFixed(2)} QAR.`);
          return;
        }
        if (split.drawer > activeShiftDrawer + 0.01) {
          setErrorMsg(`Till split exceeds active shift drawer cash (${activeShiftDrawer.toFixed(2)} QAR).`);
          return;
        }
        if (split.drawer + split.safe > treasury.safeCashQar + 0.01) {
          setErrorMsg(`Combined cash split exceeds company cash balance (${treasury.safeCashQar.toFixed(2)} QAR).`);
          return;
        }
        if (split.bank > treasury.bankBalanceQar + 0.01) {
          setErrorMsg(`Bank split exceeds bank balance (${treasury.bankBalanceQar.toFixed(2)} QAR).`);
          return;
        }
        if (split.credit > (po.supplierAdvanceCreditQar ?? 0) + 0.01) {
          setErrorMsg(`Vendor credit split exceeds available credit (${po.supplierAdvanceCreditQar.toFixed(2)} QAR).`);
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RECEIVE_PO',
          poId: po.id,
          supplierInvoiceNumber: invoiceNumber.trim() || null,
          deliveredByName: deliveredByName.trim() || null,
          supplierRepContact: supplierRepContact.trim() || null,
          operatorName,
          paymentStatus: payMode,
          paymentAmountQar: payMode === 'UNPAID' ? 0 : payAmtNum,
          paymentChannel,
          drawerPartQar: split.drawer,
          safePartQar: split.safe,
          bankPartQar: split.bank,
          creditPartQar: split.credit,
          shiftId: selectedShiftId || null,
          paymentReference: paymentReference.trim() || null,
          paymentNotes: paymentNotes.trim() || null,
          paymentDueDate: paymentDueDate || null,
          payFromTreasury: paymentChannel !== 'EXTERNAL',
          items: active.map((r) => ({
            poItemId: r.poItemId,
            productId: r.productId,
            receivingNowQuantity: Math.floor(Number(r.receivingNow)),
            batchNumber: r.batchNumber.trim(),
            expiryDate: r.expiryText.trim() || null,
            power: r.power,
            cylinder: r.cylinder,
            axis: r.axis,
            isFoc: r.isFoc,
            unitCostQar: r.unitCostQar,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to receive PO stock.');

      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error receiving stock.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open || !po) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1220] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Receive Purchase Order Stock — {po.poNumber}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Verify delivered quantities, record LOT # & expiry (DD-MM-YYYY), split batches, and settle payment.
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

          {/* Top Metadata Block */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Purchase Order
              </label>
              <select
                value={po.id}
                onChange={(e) => {
                  const found = pendingOrders.find((p) => p.id === e.target.value);
                  if (found) onSelectPo(found);
                }}
                className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                {pendingOrders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.poNumber} | {p.supplierName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Supplier Invoice / Delivery #
              </label>
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="e.g. INV-88412"
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[10px] font-bold uppercase text-slate-500">
                  Saved Rep / Personnel
                </label>
                <button
                  type="button"
                  onClick={() => setShowAddRep((v) => !v)}
                  className="text-[10px] font-bold text-blue-600 hover:underline flex items-center gap-0.5"
                >
                  <UserPlus className="w-3 h-3" /> Add Rep
                </button>
              </div>
              <div className="flex items-center gap-1">
                <select
                  value={selectedContactId}
                  onChange={(e) => handleSelectSavedRep(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Choose saved rep --</option>
                  {supplyContacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''}
                    </option>
                  ))}
                </select>
                {selectedContactId && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm('Remove this saved delivery contact?')) return;
                      try {
                        const res = await fetch('/api/purchases', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ action: 'DELETE_SUPPLY_CONTACT', id: selectedContactId }),
                        });
                        const json = await res.json();
                        if (!res.ok) throw new Error(json.error || 'Cannot remove contact');
                        setSelectedContactId('');
                        await onSaved();
                      } catch (err: unknown) {
                        setErrorMsg(err instanceof Error ? err.message : 'Failed to remove contact');
                      }
                    }}
                    className="p-2 text-rose-500 hover:bg-rose-50 border border-rose-200 rounded-lg shrink-0"
                    title="Delete selected rep (Admin only)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                  Delivered By
                </label>
                <input
                  type="text"
                  value={deliveredByName}
                  onChange={(e) => setDeliveredByName(e.target.value)}
                  placeholder="Driver/Rep"
                  className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                  Contact #
                </label>
                <input
                  type="text"
                  value={supplierRepContact}
                  onChange={(e) => setSupplierRepContact(e.target.value)}
                  placeholder="+974..."
                  className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            {showAddRep && (
              <div className="md:col-span-4 flex flex-wrap items-center gap-2 p-2.5 bg-blue-50 border border-blue-200 rounded-lg">
                <input
                  type="text"
                  placeholder="Rep / Courier full name"
                  value={newRepName}
                  onChange={(e) => setNewRepName(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <input
                  type="text"
                  placeholder="Phone # (optional)"
                  value={newRepPhone}
                  onChange={(e) => setNewRepPhone(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
                <button
                  type="button"
                  disabled={addingRep}
                  onClick={handleQuickAddRep}
                  className="px-3 py-1.5 bg-[#1D4ED8] text-white text-xs font-bold rounded-lg hover:bg-[#1E40AF] cursor-pointer transition"
                >
                  {addingRep ? 'Saving...' : 'Save Rep'}
                </button>
              </div>
            )}
          </div>

          {/* Items Table Toolbar */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Ordered Items — Confirm Quantities, LOT # & Expiry
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => updateRowsAndSyncPay((prev) => prev.map((r) => ({ ...r, receivingNow: 0 })))}
                className="px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
              >
                Clear All (0)
              </button>
              <button
                type="button"
                onClick={() =>
                  updateRowsAndSyncPay((prev) =>
                    prev.map((r) =>
                      r.isSplitClone
                        ? { ...r, receivingNow: 0 }
                        : { ...r, receivingNow: Math.max(0, r.orderedQuantity - r.alreadyReceived) }
                    )
                  )
                }
                className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg"
              >
                Receive Full Remaining
              </button>
            </div>
          </div>

          {/* Editable Receiving Table */}
          <div className="border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 text-left">#</th>
                  <th className="px-3 py-2.5 text-left">Product</th>
                  <th className="px-3 py-2.5 text-left">Specs</th>
                  <th className="px-3 py-2.5 text-center">Ord</th>
                  <th className="px-3 py-2.5 text-center">Rcvd</th>
                  <th className="px-3 py-2.5 text-center">Receive Now</th>
                  <th className="px-3 py-2.5 text-left">LOT / Batch #</th>
                  <th className="px-3 py-2.5 text-left">Expiry (DD-MM-YYYY)</th>
                  <th className="px-3 py-2.5 text-right">Split</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, idx) => {
                  const totalForItem = r.alreadyReceived + (receivedByItemMap.get(r.poItemId) || 0);
                  const isMismatch = totalForItem !== r.orderedQuantity && !r.isSplitClone;
                  const badExpiry = !isValidExpiryText(r.expiryText);
                  return (
                    <tr key={r.rowKey} className={r.isFoc ? 'bg-emerald-50/40' : 'hover:bg-slate-50/70'}>
                      <td className="px-3 py-2 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="px-3 py-2 font-semibold text-slate-800">
                        <div className="flex items-center gap-1.5">
                          <span>{r.productTitle}</span>
                          {r.isFoc && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-bold bg-emerald-100 text-emerald-700 rounded">
                              <Gift className="w-2.5 h-2.5" /> FOC
                            </span>
                          )}
                          {isMismatch && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold bg-amber-100 text-amber-800 rounded">
                              QTY MISMATCH
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {formatOpticalSpecs({ power: r.power, cylinder: r.cylinder, axis: r.axis }) || 'Standard'}
                      </td>
                      <td className="px-3 py-2 text-center font-mono">{r.orderedQuantity}</td>
                      <td className="px-3 py-2 text-center font-mono text-slate-500">
                        {r.alreadyReceived}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          type="number"
                          min="0"
                          value={r.receivingNow}
                          onChange={(e) => {
                            const val = Math.max(0, Math.floor(Number(e.target.value) || 0));
                            updateRowsAndSyncPay((prev) =>
                              prev.map((x) => (x.rowKey === r.rowKey ? { ...x, receivingNow: val } : x))
                            );
                          }}
                          className="w-16 px-2 py-1 text-center font-mono font-bold border border-blue-300 rounded-lg bg-white"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={r.batchNumber}
                          placeholder="LOT-XXXX"
                          onChange={(e) => {
                            const v = e.target.value;
                            setRows((prev) =>
                              prev.map((x) => (x.rowKey === r.rowKey ? { ...x, batchNumber: v } : x))
                            );
                          }}
                          className="w-28 px-2 py-1 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={r.expiryText}
                          placeholder="DD-MM-YYYY"
                          onChange={(e) => {
                            const v = e.target.value;
                            setRows((prev) =>
                              prev.map((x) => (x.rowKey === r.rowKey ? { ...x, expiryText: v } : x))
                            );
                          }}
                          className={`w-28 px-2 py-1 text-xs font-mono border rounded-lg bg-white ${
                            badExpiry ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-slate-300'
                          }`}
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleSplitRow(idx)}
                            title="Split into additional batch/expiry row"
                            className="px-2 py-1 text-[10px] font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-md flex items-center gap-1"
                          >
                            <Split className="w-3 h-3" /> Split
                          </button>
                          {r.isSplitClone && (
                            <button
                              type="button"
                              onClick={() =>
                                setRows((prev) => prev.filter((x) => x.rowKey !== r.rowKey))
                              }
                              className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Payment on Receipt Box */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-4">
                <span className="text-xs font-bold uppercase text-slate-700">Payment on Receipt:</span>
                {(['UNPAID', 'PARTIALLY_PAID', 'PAID'] as const).map((m) => (
                  <label key={m} className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                    <input
                      type="radio"
                      name="receivePayMode"
                      checked={payMode === m}
                      onChange={() => {
                        setPayMode(m);
                        if (m === 'PAID') {
                          setPaymentAmountQar(receivingCostQar.toFixed(2));
                        } else if (m === 'PARTIALLY_PAID') {
                          setPaymentAmountQar((receivingCostQar / 2).toFixed(2));
                        } else {
                          setPaymentAmountQar('0');
                        }
                      }}
                    />
                    <span>
                      {m === 'UNPAID'
                        ? 'Unpaid (On Terms)'
                        : m === 'PARTIALLY_PAID'
                        ? 'Partial / Half'
                        : 'Paid Full (Settle Now)'}
                    </span>
                  </label>
                ))}
              </div>
              <div className="text-[11px] font-semibold text-slate-500">
                Bank: <span className="text-slate-900">{formatQar(treasury.bankBalanceQar)}</span> | Safe:{' '}
                <span className="text-slate-900">{formatQar(treasury.safeCashQar)}</span> | Till:{' '}
                <span className="text-slate-900">{formatQar(activeShiftDrawer)}</span> | Credit:{' '}
                <span className="text-emerald-700">{formatQar(po.supplierAdvanceCreditQar)}</span>
              </div>
            </div>

            {payMode === 'UNPAID' ? (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="text-xs font-semibold text-slate-600">Payment Due Date:</label>
                <input
                  type="date"
                  value={paymentDueDate}
                  onChange={(e) => setPaymentDueDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
                {[0, 7, 15, 30, 60].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setPaymentDueDate(addDaysYyyyMmDd(d))}
                    className="px-2 py-1 text-[10px] font-bold rounded bg-white border border-slate-300 hover:bg-slate-100"
                  >
                    {d === 0 ? 'COD' : `+${d}d`}
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Amount to Pay (QAR)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={paymentAmountQar}
                      onChange={(e) => setPaymentAmountQar(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono font-bold border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Payment Channel
                    </label>
                    <select
                      value={paymentChannel}
                      onChange={(e) => setPaymentChannel(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                    >
                      {canPayBank && <option value="BANK">Bank Transfer / Corporate</option>}
                      <option value="COMPANY_SAFE">Company Safe Cash</option>
                      <option value="CASH_DRAWER">POS Cash Drawer (Till)</option>
                      <option value="SUPPLIER_CREDIT">Vendor Advance Credit</option>
                      <option value="SPLIT">Split (Multi-Source)</option>
                      <option value="EXTERNAL">External / Record Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Payment Reference #
                    </label>
                    <input
                      type="text"
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="Cheque / Transfer ref..."
                      className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Balance Due Date
                    </label>
                    <input
                      type="date"
                      value={paymentDueDate}
                      onChange={(e) => setPaymentDueDate(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>

                {(paymentChannel === 'CASH_DRAWER' ||
                  (paymentChannel === 'SPLIT' && split.drawer > 0)) &&
                  openShifts.length > 0 && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-600">Deduct Till From Open Shift:</span>
                      <select
                        value={selectedShiftId}
                        onChange={(e) => setSelectedShiftId(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                      >
                        {openShifts.map((sh) => (
                          <option key={sh.id} value={sh.id}>
                            {sh.cashierName} — Cash: {formatQar(sh.drawerCashQar)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                {paymentChannel === 'SPLIT' && (
                  <div className="p-3 bg-white border border-blue-200 rounded-xl space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700">
                        4-Way Split Breakdown (Allocated: {formatQar(splitSum)} / Target:{' '}
                        {formatQar(payAmtNum)})
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {(
                          [
                            ['SAFE_BANK', 'Safe + Bank'],
                            ['TILL_BANK', 'Till + Bank'],
                            ['TILL_SAFE', 'Till + Safe'],
                            ['THIRD_EACH', '1/3 Each'],
                            ['FILL_SAFE', '+Safe'],
                            ['FILL_BANK', '+Bank'],
                            ['FILL_TILL', '+Till'],
                            ['FILL_CREDIT', '+Credit'],
                          ] as [SplitPresetKey, string][]
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => handlePreset(k)}
                            className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 rounded border border-slate-200"
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-slate-500">Cash Drawer (Till)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={split.drawer}
                          onChange={(e) =>
                            setSplit((s) => ({ ...s, drawer: Math.max(0, Number(e.target.value) || 0) }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500">Company Safe Cash</label>
                        <input
                          type="number"
                          step="0.01"
                          value={split.safe}
                          onChange={(e) =>
                            setSplit((s) => ({ ...s, safe: Math.max(0, Number(e.target.value) || 0) }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500">Bank Transfer</label>
                        <input
                          type="number"
                          step="0.01"
                          disabled={!canPayBank}
                          value={split.bank}
                          onChange={(e) =>
                            setSplit((s) => ({ ...s, bank: Math.max(0, Number(e.target.value) || 0) }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500">Vendor Credit</label>
                        <input
                          type="number"
                          step="0.01"
                          value={split.credit}
                          onChange={(e) =>
                            setSplit((s) => ({ ...s, credit: Math.max(0, Number(e.target.value) || 0) }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                    {Math.abs(splitDiff) > 0.05 && (
                      <div className="text-[11px] font-semibold text-amber-700">
                        Remaining unallocated difference: {formatQar(splitDiff)}
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <input
                    type="text"
                    value={paymentNotes}
                    onChange={(e) => setPaymentNotes(e.target.value)}
                    placeholder="Optional payment note..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 text-xs">
            <span>
              Receiving Now: <strong className="text-slate-900">{receivingUnits} units</strong>
            </span>
            <span>
              Receipt Value: <strong className="text-emerald-700">{formatQar(receivingCostQar)}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdfNote}
              className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl flex items-center gap-1.5"
            >
              <FileDown className="w-3.5 h-3.5" /> PDF Note
            </button>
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
              className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl flex items-center gap-1.5 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {submitting ? 'Processing...' : 'Confirm & Receive Stock'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
