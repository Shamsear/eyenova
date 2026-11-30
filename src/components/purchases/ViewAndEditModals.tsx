'use client';

import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  Building2,
  Edit3,
  FileDown,
  Gift,
  PackageCheck,
  Save,
  Split,
  Trash2,
  X,
} from 'lucide-react';
import { buildPdfModelFromPo, buildPdfModelFromShipment, downloadPurchasePdf } from '@/lib/purchase-pdf';
import { formatOpticalSpecs, formatQatarDate, formatQar } from '@/lib/utils';
import {
  PurchaseOrderDto,
  ShipmentDto,
  SupplierDto,
  getCreditTermBadgeClass,
  isValidExpiryText,
  toDdMmYyyy,
  toYyyyMmDd,
} from './types';

/* ============================================================================
 * 1. View / Edit Shipment Modal (Full POS Parity)
 * ============================================================================ */

interface EditableShipItem {
  rowKey: string;
  id?: string;
  isNew?: boolean;
  productId: string;
  productTitle: string;
  sku: string | null;
  quantity: number;
  unitCostQar: number;
  isFoc: boolean;
  batchNumber: string;
  manufactureDate: string;
  expiryText: string;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
}

export function ViewEditShipmentModal({
  open,
  shipment,
  companyProfile,
  canDeleteShipment = true,
  onClose,
  onSaved,
}: {
  open: boolean;
  shipment: ShipmentDto | null;
  companyProfile: {
    nameEn?: string | null;
    addressEn?: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
  } | null;
  canDeleteShipment?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [editMode, setEditMode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState(shipment?.invoiceNumber || '');
  const [receivedAt, setReceivedAt] = useState(shipment ? toYyyyMmDd(shipment.receivedAt) : '');
  const [deliveredByName, setDeliveredByName] = useState(shipment?.deliveredByName || '');
  const [supplierRepContact, setSupplierRepContact] = useState(shipment?.supplierRepContact || '');
  const [notes, setNotes] = useState(shipment?.notes || '');
  const [items, setItems] = useState<EditableShipItem[]>(() =>
    shipment
      ? shipment.items.map((it, idx) => ({
          rowKey: it.id || `si-${idx}`,
          id: it.id,
          isNew: false,
          productId: it.productId,
          productTitle: it.productTitle,
          sku: it.sku,
          quantity: it.quantity,
          unitCostQar: it.isFoc ? 0 : it.unitCostQar,
          isFoc: Boolean(it.isFoc),
          batchNumber: it.batchNumber || '',
          manufactureDate: toYyyyMmDd(it.manufactureDate),
          expiryText: toDdMmYyyy(it.expiryDate),
          power: it.power,
          cylinder: it.cylinder,
          axis: it.axis,
        }))
      : []
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const splitSeqRef = useRef(0);

  if (!open || !shipment) return null;

  const handleSplitRow = (idx: number) => {
    const src = items[idx];
    splitSeqRef.current += 1;
    setItems((prev) => [
      ...prev.slice(0, idx + 1),
      {
        ...src,
        rowKey: `split-${splitSeqRef.current}`,
        id: undefined,
        isNew: true,
        quantity: 1,
        batchNumber: '',
        expiryText: '',
      },
      ...prev.slice(idx + 1),
    ]);
  };

  const handleSaveEdit = async () => {
    setErrorMsg(null);
    if (items.length === 0) {
      setErrorMsg('Shipment must contain at least one item.');
      return;
    }
    for (const it of items) {
      if (it.quantity <= 0) {
        setErrorMsg(`Quantity for '${it.productTitle}' must be greater than 0.`);
        return;
      }
      if (!isValidExpiryText(it.expiryText)) {
        setErrorMsg(`Invalid expiry '${it.expiryText}' for '${it.productTitle}'. Use DD-MM-YYYY.`);
        return;
      }
    }

    setBusy(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_SHIPMENT',
          shipmentId: shipment.id,
          supplierName: shipment.supplierName,
          invoiceNumber: invoiceNumber.trim() || null,
          receivedAt: receivedAt || null,
          deliveredByName: deliveredByName.trim() || null,
          supplierRepContact: supplierRepContact.trim() || null,
          notes: notes.trim() || null,
          items: items.map((it) => ({
            id: it.id,
            isNew: it.isNew,
            productId: it.productId,
            productTitle: it.productTitle,
            sku: it.sku,
            quantity: Math.floor(Number(it.quantity)),
            unitCostQar: it.isFoc ? 0 : Math.max(0, Number(it.unitCostQar) || 0),
            isFoc: it.isFoc,
            batchNumber: it.batchNumber.trim() || null,
            manufactureDate: it.manufactureDate || null,
            expiryDate: it.expiryText.trim() || null,
            power: it.power,
            cylinder: it.cylinder,
            axis: it.axis,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update shipment.');
      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELETE_SHIPMENT', shipmentId: shipment.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Cannot delete inbound shipment.');
      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1220] flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-[#1D4ED8]" />
              Inbound Shipment — {shipment.invoiceNumber || shipment.id.slice(0, 8).toUpperCase()}
              {shipment.linkedPoNumber && (
                <span className="px-2 py-0.5 text-[10px] font-bold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] rounded-full">
                  Linked: {shipment.linkedPoNumber}
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Vendor: <strong>{shipment.supplierName}</strong> | Received: {formatQatarDate(shipment.receivedAt)} | By: {shipment.operatorName}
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

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {editMode ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Invoice #</label>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Received Date</label>
                <input
                  type="date"
                  value={receivedAt}
                  onChange={(e) => setReceivedAt(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Delivered By</label>
                <input
                  type="text"
                  value={deliveredByName}
                  onChange={(e) => setDeliveredByName(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Rep Contact #</label>
                <input
                  type="text"
                  value={supplierRepContact}
                  onChange={(e) => setSupplierRepContact(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs bg-slate-50/70 p-3.5 rounded-xl border border-slate-200">
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Total Value</span>
                <strong className="text-slate-900">{formatQar(shipment.totalCostQar)}</strong>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Units</span>
                <strong className="text-slate-900">{shipment.itemsCount} units</strong>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Delivered By</span>
                <strong className="text-slate-800">{shipment.deliveredByName || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Notes</span>
                <strong className="text-slate-700 truncate block">{shipment.notes || '—'}</strong>
              </div>
            </div>
          )}

          {/* Items Table */}
          <div className="border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 text-left">Product & Specs</th>
                  <th className="px-3 py-2 text-left">LOT #</th>
                  <th className="px-3 py-2 text-left">Expiry</th>
                  <th className="px-3 py-2 text-center">Qty</th>
                  <th className="px-3 py-2 text-right">Unit Cost</th>
                  <th className="px-3 py-2 text-center">FOC</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  {editMode && <th className="px-3 py-2 text-right">Split / Del</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it, idx) => (
                  <tr key={it.rowKey} className={it.isFoc ? 'bg-emerald-50/40' : ''}>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-slate-800">{it.productTitle}</div>
                      <div className="text-[10px] text-slate-500">
                        {formatOpticalSpecs({ power: it.power, cylinder: it.cylinder, axis: it.axis }) || 'Standard'}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {editMode ? (
                        <input
                          type="text"
                          value={it.batchNumber}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) => (x.rowKey === it.rowKey ? { ...x, batchNumber: e.target.value } : x))
                            )
                          }
                          className="w-28 px-2 py-1 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      ) : (
                        <span className="font-mono">{it.batchNumber || '—'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {editMode ? (
                        <input
                          type="text"
                          value={it.expiryText}
                          placeholder="DD-MM-YYYY"
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) => (x.rowKey === it.rowKey ? { ...x, expiryText: e.target.value } : x))
                            )
                          }
                          className="w-28 px-2 py-1 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      ) : (
                        <span className="font-mono">{it.expiryText || '—'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {editMode ? (
                        <input
                          type="number"
                          min="1"
                          value={it.quantity}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.rowKey === it.rowKey ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x
                              )
                            )
                          }
                          className="w-16 px-2 py-1 text-center font-mono font-bold border border-slate-300 rounded-lg"
                        />
                      ) : (
                        <span className="font-mono font-bold">{it.quantity}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {editMode ? (
                        <input
                          type="number"
                          step="0.01"
                          disabled={it.isFoc}
                          value={it.isFoc ? 0 : it.unitCostQar}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.rowKey === it.rowKey
                                  ? { ...x, unitCostQar: Math.max(0, Number(e.target.value) || 0) }
                                  : x
                              )
                            )
                          }
                          className="w-20 px-2 py-1 text-right font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
                        />
                      ) : (
                        <span className="font-mono">{it.isFoc ? '0.00' : it.unitCostQar.toFixed(2)}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {editMode ? (
                        <input
                          type="checkbox"
                          checked={it.isFoc}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.rowKey === it.rowKey
                                  ? { ...x, isFoc: e.target.checked, unitCostQar: e.target.checked ? 0 : x.unitCostQar }
                                  : x
                              )
                            )
                          }
                        />
                      ) : it.isFoc ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-bold bg-emerald-100 text-emerald-700 rounded">
                          <Gift className="w-2.5 h-2.5" /> FOC
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold">
                      {formatQar(it.isFoc ? 0 : it.quantity * it.unitCostQar)}
                    </td>
                    {editMode && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleSplitRow(idx)}
                            className="p-1 text-indigo-600 hover:bg-indigo-50 rounded"
                            title="Split batch row"
                          >
                            <Split className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={items.length <= 1}
                            onClick={() =>
                              setItems((prev) => prev.filter((x) => x.rowKey !== it.rowKey))
                            }
                            className="p-1 text-rose-500 hover:bg-rose-50 rounded disabled:opacity-30"
                            title="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {confirmDelete && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-rose-800">
                Permanently delete this shipment and revert all batch & store quantities? (Blocked automatically if batches have sales, write-offs, or linked PO payments.)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDelete}
                  className="px-3 py-1.5 bg-rose-600 text-white rounded-lg font-bold hover:bg-rose-700"
                >
                  {busy ? 'Deleting...' : 'Yes, Revert & Delete'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadPurchasePdf(buildPdfModelFromShipment(shipment), companyProfile)}
              className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 rounded-xl flex items-center gap-1.5"
            >
              <FileDown className="w-3.5 h-3.5" /> Export PDF
            </button>
            {!editMode && canDeleteShipment && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-3.5 py-2 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-xl flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete Shipment
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {editMode ? (
              <>
                <button
                  type="button"
                  onClick={() => setEditMode(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
                >
                  Cancel Edit
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveEdit}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> {busy ? 'Saving...' : 'Save Changes'}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setEditMode(true)}
                  className="px-4 py-2 text-xs font-bold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] hover:bg-[#DBEAFE] rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit Shipment / Batches
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
                >
                  Close
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. View Purchase Order Modal (with Payments History & Quick Actions)
 * ============================================================================ */

export function ViewPoModal({
  open,
  po,
  companyProfile,
  onClose,
  onEditPo,
  onReceivePo,
  onPayPo,
}: {
  open: boolean;
  po: PurchaseOrderDto | null;
  companyProfile: {
    nameEn?: string | null;
    addressEn?: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
  } | null;
  onClose: () => void;
  onEditPo: (po: PurchaseOrderDto) => void;
  onReceivePo: (po: PurchaseOrderDto) => void;
  onPayPo: (po: PurchaseOrderDto) => void;
}) {
  if (!open || !po) return null;
  const due = Math.max(0, po.totalAmountQar - po.paidAmountQar);

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1220]">
              Purchase Order — {po.poNumber}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {po.supplierName} | Created {formatQatarDate(po.orderDate)} by {po.createdByName}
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

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Status</span>
              <strong className="text-slate-900">{po.receivingStatus}</strong>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Payment</span>
              <strong className="text-slate-900">
                {po.paymentStatus} ({formatQar(po.paidAmountQar)} / {formatQar(po.totalAmountQar)})
              </strong>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Currency & Rate</span>
              <strong>
                {po.currency} @ {po.exchangeRate}
              </strong>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-400 block">Due Date</span>
              <strong>{po.paymentDueDate ? formatQatarDate(po.paymentDueDate) : '—'}</strong>
            </div>
            {po.supplierInvoiceNumber && (
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Vendor Invoice #</span>
                <strong>{po.supplierInvoiceNumber}</strong>
              </div>
            )}
            {po.deliveredByName && (
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Delivered By</span>
                <strong>
                  {po.deliveredByName} {po.supplierRepContact ? `(${po.supplierRepContact})` : ''}
                </strong>
              </div>
            )}
            {po.notes && (
              <div className="col-span-2">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Notes</span>
                <span className="text-slate-700 whitespace-pre-wrap">{po.notes}</span>
              </div>
            )}
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 text-left">Product</th>
                  <th className="px-3 py-2 text-left">Specs</th>
                  <th className="px-3 py-2 text-center">Ordered</th>
                  <th className="px-3 py-2 text-center">Received</th>
                  <th className="px-3 py-2 text-left">Lot / Expiry</th>
                  <th className="px-3 py-2 text-right">Unit (QAR)</th>
                  <th className="px-3 py-2 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {po.items.map((it) => (
                  <tr key={it.id} className={it.isFoc ? 'bg-emerald-50/40' : ''}>
                    <td className="px-3 py-2 font-semibold text-slate-800">
                      {it.productTitle}{' '}
                      {it.isFoc && (
                        <span className="px-1.5 py-0.5 text-[9px] font-bold bg-emerald-100 text-emerald-700 rounded">
                          FOC
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {formatOpticalSpecs({ power: it.power, cylinder: it.cylinder, axis: it.axis }) || 'Standard'}
                    </td>
                    <td className="px-3 py-2 text-center font-mono">{it.orderedQuantity}</td>
                    <td className="px-3 py-2 text-center font-mono font-bold text-blue-700">
                      {it.receivedQuantity}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                      {it.batchNumber || '—'} {it.expiryDate ? `| ${toDdMmYyyy(it.expiryDate)}` : ''}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{it.unitCostQar.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right font-mono font-bold">
                      {formatQar(it.totalCostQar)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {po.payments.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">
                Recorded Payment Installments ({po.payments.length})
              </div>
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-left">Channel</th>
                      <th className="px-3 py-2 text-left">Reference / Note</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {po.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-1.5">{formatQatarDate(p.paidAt)}</td>
                        <td className="px-3 py-1.5 font-semibold">{p.paymentChannel}</td>
                        <td className="px-3 py-1.5 text-slate-500">
                          {p.referenceNumber ? `[${p.referenceNumber}] ` : ''}
                          {p.notes || '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-bold text-emerald-700">
                          {formatQar(p.amountQar)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => downloadPurchasePdf(buildPdfModelFromPo(po), companyProfile)}
            className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 rounded-xl flex items-center gap-1.5"
          >
            <FileDown className="w-3.5 h-3.5" /> Export Official PO PDF
          </button>
          <div className="flex items-center gap-2">
            {due > 0.01 && po.receivingStatus !== 'CANCELLED' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onPayPo(po);
                }}
                className="px-3.5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl flex items-center gap-1.5"
              >
                <Banknote className="w-3.5 h-3.5" /> Pay / Settle
              </button>
            )}
            {po.receivingStatus !== 'FULLY_RECEIVED' && po.receivingStatus !== 'CANCELLED' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReceivePo(po);
                }}
                className="px-3.5 py-2 text-xs font-bold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl cursor-pointer"
              >
                Receive Stock
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onEditPo(po);
              }}
              className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 rounded-xl"
            >
              Edit PO
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. Add / Edit Supplier Modal (POS VendorAndContactModals Parity)
 * ============================================================================ */

export function VendorModal({
  open,
  editingSupplier,
  onClose,
  onSaved,
}: {
  open: boolean;
  editingSupplier: SupplierDto | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(editingSupplier?.name || '');
  const [contactPerson, setContactPerson] = useState(editingSupplier?.contactPerson || '');
  const [phone, setPhone] = useState(editingSupplier?.phone || '');
  const [email, setEmail] = useState(editingSupplier?.email || '');
  const [currency, setCurrency] = useState(editingSupplier?.currency || 'QAR');
  const [creditTerms, setCreditTerms] = useState<'COD' | 'NET_15' | 'NET_30' | 'NET_60'>(
    editingSupplier?.creditTerms || 'NET_30'
  );
  const [advanceCreditBalanceQar, setAdvanceCreditBalanceQar] = useState(
    String(editingSupplier?.advanceCreditBalanceQar ?? 0)
  );
  const [isMultiBrand, setIsMultiBrand] = useState(Boolean(editingSupplier?.isMultiBrand));
  const [notes, setNotes] = useState(editingSupplier?.notes || '');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const hasHistory =
    editingSupplier &&
    (editingSupplier.poCount > 0 ||
      editingSupplier.shipmentCount > 0 ||
      (editingSupplier.paymentCount || 0) > 0 ||
      (editingSupplier.returnCount || 0) > 0);

  const handleSave = async () => {
    setErrorMsg(null);
    if (!name.trim()) {
      setErrorMsg('Supplier name is required.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editingSupplier ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
          id: editingSupplier?.id,
          name: name.trim(),
          contactPerson: contactPerson.trim() || null,
          phone: phone.trim() || null,
          email: email.trim() || null,
          currency,
          creditTerms,
          advanceCreditBalanceQar: Number(advanceCreditBalanceQar) || 0,
          isMultiBrand,
          notes: notes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save supplier.');
      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error saving vendor.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <h2 className="text-base font-bold text-[#0B1220] flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#1D4ED8]" />
            {editingSupplier ? `Edit Vendor — ${editingSupplier.name}` : 'Add Supplier / Vendor'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Vendor Name *
              </label>
              <input
                type="text"
                value={name}
                disabled={Boolean(hasHistory)}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Meditech Trading - Amara"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              />
              {hasHistory && (
                <p className="text-[10px] text-amber-700 mt-1">
                  Locked: vendor name cannot change once POs or shipments exist.
                </p>
              )}
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Phone
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Default Currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                {['QAR', 'USD', 'EUR', 'GBP', 'AED', 'SAR'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Credit Terms
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={creditTerms}
                  onChange={(e) =>
                    setCreditTerms(e.target.value as 'COD' | 'NET_15' | 'NET_30' | 'NET_60')
                  }
                  className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                >
                  <option value="COD">COD (Cash on Delivery)</option>
                  <option value="NET_15">NET 15 Days</option>
                  <option value="NET_30">NET 30 Days</option>
                  <option value="NET_60">NET 60 Days</option>
                </select>
                <span
                  className={`px-2 py-1 text-[10px] font-bold rounded border shrink-0 ${getCreditTermBadgeClass(
                    creditTerms
                  )}`}
                >
                  {creditTerms}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Advance Credit Balance (QAR)
              </label>
              <input
                type="number"
                step="0.01"
                disabled={Boolean(hasHistory)}
                value={advanceCreditBalanceQar}
                onChange={(e) => setAdvanceCreditBalanceQar(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              />
              {hasHistory && (
                <p className="text-[10px] text-amber-700 mt-1">
                  Locked: balance adjusts via RTV Credits &amp; PO settlements.
                </p>
              )}
            </div>

            <div className="md:col-span-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isMultiBrand}
                  onChange={(e) => setIsMultiBrand(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Multi-Brand Distributor (unlocks all catalog brands during PO creation)
              </label>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Notes
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-5 py-2 text-xs font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : editingSupplier ? 'Update Vendor' : 'Save Vendor'}
          </button>
        </div>
      </div>
    </div>
  );
}
