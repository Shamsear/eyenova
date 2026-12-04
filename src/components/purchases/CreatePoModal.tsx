'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  FileText,
  Gift,
  Plus,
  Send,
  Sparkles,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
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
  CURRENCIES,
  ProductOptionDto,
  PurchaseOrderDto,
  SupplierDto,
  isProductAssociatedWithSupplier,
  toYyyyMmDd,
} from './types';

interface DraftLine {
  localKey: string;
  id?: string;
  productId: string;
  productTitle: string;
  sku: string | null;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  isFoc: boolean;
  orderedQuantity: number;
  receivedQuantity: number;
  unitCostOriginal: number;
  unitCostQar: number;
}

interface CreatePoModalProps {
  open: boolean;
  editingPo: PurchaseOrderDto | null;
  prefillReorder?: {
    productId?: string;
    power?: string | null;
    supplierId?: string;
    costPriceQar?: number;
    suggestedQty?: number;
  } | null;
  suppliers: SupplierDto[];
  products: ProductOptionDto[];
  operatorName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function CreatePoModal({
  open,
  editingPo,
  prefillReorder,
  suppliers,
  products,
  operatorName,
  onClose,
  onSaved,
}: CreatePoModalProps) {
  const defaultSupId = editingPo
    ? editingPo.supplierId
    : prefillReorder?.supplierId || suppliers[0]?.id || '';
  const defaultSup = suppliers.find((s) => s.id === defaultSupId);
  const initCurrency = editingPo ? editingPo.currency || 'QAR' : defaultSup?.currency || 'QAR';
  const initRate = editingPo
    ? String(editingPo.exchangeRate || 1)
    : String(CURRENCIES[initCurrency] || 1);
  const prefillProd =
    !editingPo && prefillReorder?.productId
      ? products.find((pr) => pr.id === prefillReorder.productId) || null
      : null;

  const [supplierId, setSupplierId] = useState(defaultSupId);
  const [currency, setCurrency] = useState(initCurrency);
  const [exchangeRate, setExchangeRate] = useState(initRate);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState(
    editingPo?.supplierInvoiceNumber || ''
  );
  const [orderDate, setOrderDate] = useState(
    editingPo ? toYyyyMmDd(editingPo.orderDate) : toYyyyMmDd(new Date())
  );
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState(
    editingPo ? toYyyyMmDd(editingPo.expectedDeliveryDate) : ''
  );
  const [notes, setNotes] = useState(editingPo?.notes || '');
  const [showAllBrands, setShowAllBrands] = useState(false);

  // Entry builder states
  const [selectedProductId, setSelectedProductId] = useState(prefillProd ? prefillProd.id : '');
  const [power, setPower] = useState(prefillProd ? prefillReorder?.power || '' : '');
  const [isToric, setIsToric] = useState(Boolean(prefillProd && isToricProduct(prefillProd)));
  const [cylinder, setCylinder] = useState('');
  const [axis, setAxis] = useState('');
  const [qty, setQty] = useState(
    prefillReorder?.suggestedQty
      ? String(prefillReorder.suggestedQty)
      : prefillProd
      ? '5'
      : '1'
  );
  const [focQty, setFocQty] = useState('0');
  const [unitCostOrig, setUnitCostOrig] = useState(
    prefillProd ? String(prefillReorder?.costPriceQar ?? prefillProd.costPriceQar ?? 0) : '0'
  );
  const [editingLineKey, setEditingLineKey] = useState<string | null>(null);

  const [lines, setLines] = useState<DraftLine[]>(() =>
    editingPo
      ? editingPo.items.map((it, idx) => ({
          localKey: it.id || `line-${idx}`,
          id: it.id,
          productId: it.productId,
          productTitle: it.productTitle,
          sku: it.sku,
          power: it.power,
          cylinder: it.cylinder,
          axis: it.axis,
          isFoc: Boolean(it.isFoc),
          orderedQuantity: it.orderedQuantity,
          receivedQuantity: it.receivedQuantity,
          unitCostOriginal: it.unitCostOriginal || it.unitCostQar,
          unitCostQar: it.unitCostQar,
        }))
      : []
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scanningAi, setScanningAi] = useState(false);
  const [aiStatusMsg, setAiStatusMsg] = useState<string | null>(null);
  const [unmatchedOcrRows, setUnmatchedOcrRows] = useState<
    { rawDescription: string; power: string; quantity: number; unitCostQar: number; linkedProductId?: string }[]
  >([]);

  const activeSupplier = useMemo(
    () => suppliers.find((s) => s.id === supplierId) || null,
    [suppliers, supplierId]
  );

  const hasReceivedOrPaid = useMemo(() => {
    if (!editingPo) return false;
    return (
      editingPo.paidAmountQar > 0 ||
      editingPo.items.some((i) => i.receivedQuantity > 0) ||
      editingPo.receivingStatus === 'PARTIALLY_RECEIVED' ||
      editingPo.receivingStatus === 'FULLY_RECEIVED'
    );
  }, [editingPo]);

  const filteredProducts = useMemo(() => {
    if (showAllBrands || !activeSupplier || activeSupplier.isMultiBrand) return products;
    const associated = products.filter((p) => isProductAssociatedWithSupplier(p, activeSupplier));
    return associated.length > 0 ? associated : products;
  }, [products, activeSupplier, showAllBrands]);

  const productOptions = useMemo(
    () =>
      filteredProducts.map((p) => ({
        value: p.id,
        label: p.titleEn,
        sublabel: `SKU: ${p.sku || '—'} | Brand: ${p.brandName || '—'} | Stock: ${p.stockQuantity} | Cost: ${p.costPriceQar.toFixed(2)} QAR`,
      })),
    [filteredProducts]
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );

  const exRateNum = Math.max(0.0001, Number(exchangeRate) || 1);
  const needsOptical = selectedProduct ? isOpticalProduct(selectedProduct) : false;

  const handleSelectProduct = (pid: string) => {
    setSelectedProductId(pid);
    const p = products.find((x) => x.id === pid);
    if (!p) return;
    if (!editingLineKey) {
      const costInCur = exRateNum > 0 ? Number((p.costPriceQar / exRateNum).toFixed(2)) : p.costPriceQar;
      setUnitCostOrig(String(costInCur));
      const tor = isToricProduct(p);
      setIsToric(tor);
      if (!isOpticalProduct(p)) {
        setPower('');
        setCylinder('');
        setAxis('');
      }
    }
  };

  const handleCurrencyChange = (cur: string) => {
    setCurrency(cur);
    const newRate = CURRENCIES[cur] ?? 1;
    setExchangeRate(String(newRate));
    // Recompute unitCostQar of all non-FOC draft rows when currency changes
    setLines((prev) =>
      prev.map((l) =>
        l.isFoc ? l : { ...l, unitCostQar: Number((l.unitCostOriginal * newRate).toFixed(2)) }
      )
    );
  };

  const handleExchangeRateChange = (val: string) => {
    setExchangeRate(val);
    const r = Number(val);
    if (Number.isFinite(r) && r > 0) {
      setLines((prev) =>
        prev.map((l) => (l.isFoc ? l : { ...l, unitCostQar: Number((l.unitCostOriginal * r).toFixed(2)) }))
      );
    }
  };

  const handleAddOrSaveLine = () => {
    setErrorMsg(null);
    if (!selectedProduct) {
      setErrorMsg('Select a product first.');
      return;
    }
    const q = Math.floor(Number(qty) || 0);
    const fq = Math.floor(Number(focQty) || 0);
    if (q < 0 || fq < 0 || (q === 0 && fq === 0)) {
      setErrorMsg('Enter Qty > 0 or FOC Qty > 0.');
      return;
    }
    const costOrig = Math.max(0, Number(unitCostOrig) || 0);
    const costQar = Number((costOrig * exRateNum).toFixed(2));
    const cleanPwr = needsOptical ? power.trim() || null : null;
    const cleanCyl = needsOptical && isToric ? cylinder.trim() || null : null;
    const cleanAx = needsOptical && isToric && axis.trim() ? parseInt(axis.trim(), 10) : null;

    if (editingLineKey) {
      const target = lines.find((l) => l.localKey === editingLineKey);
      if (target && q < target.receivedQuantity) {
        setErrorMsg(`Quantity cannot be less than already received (${target.receivedQuantity}).`);
        return;
      }
      setLines((prev) =>
        prev.map((l) =>
          l.localKey === editingLineKey
            ? {
                ...l,
                productId: selectedProduct.id,
                productTitle: selectedProduct.titleEn,
                sku: selectedProduct.sku,
                power: cleanPwr,
                cylinder: cleanCyl,
                axis: Number.isFinite(cleanAx as number) ? cleanAx : null,
                orderedQuantity: l.isFoc ? Math.max(1, fq || q) : Math.max(1, q),
                unitCostOriginal: l.isFoc ? 0 : costOrig,
                unitCostQar: l.isFoc ? 0 : costQar,
              }
            : l
        )
      );
      setEditingLineKey(null);
      setQty('1');
      setFocQty('0');
      return;
    }

    const nextRows = [...lines];
    const appendOrMerge = (lineQty: number, isFoc: boolean) => {
      const effOrig = isFoc ? 0 : costOrig;
      const effQar = isFoc ? 0 : costQar;
      const existingIdx = nextRows.findIndex(
        (r) =>
          r.productId === selectedProduct.id &&
          (r.power || '') === (cleanPwr || '') &&
          (r.cylinder || '') === (cleanCyl || '') &&
          (r.axis ?? null) === (cleanAx ?? null) &&
          r.isFoc === isFoc &&
          r.receivedQuantity === 0
      );
      if (existingIdx >= 0) {
        const cur = nextRows[existingIdx];
        nextRows[existingIdx] = {
          ...cur,
          orderedQuantity: cur.orderedQuantity + lineQty,
          unitCostOriginal: effOrig > 0 ? effOrig : cur.unitCostOriginal,
          unitCostQar: effQar > 0 ? effQar : cur.unitCostQar,
        };
      } else {
        nextRows.push({
          localKey: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          productId: selectedProduct.id,
          productTitle: selectedProduct.titleEn,
          sku: selectedProduct.sku,
          power: cleanPwr,
          cylinder: cleanCyl,
          axis: Number.isFinite(cleanAx as number) ? cleanAx : null,
          isFoc,
          orderedQuantity: lineQty,
          receivedQuantity: 0,
          unitCostOriginal: effOrig,
          unitCostQar: effQar,
        });
      }
    };

    if (q > 0) appendOrMerge(q, false);
    if (fq > 0) appendOrMerge(fq, true);

    setLines(nextRows);
    setQty('1');
    setFocQty('0');
  };

  const handleEditLineClick = (line: DraftLine) => {
    setEditingLineKey(line.localKey);
    setSelectedProductId(line.productId);
    setPower(line.power || '');
    const tor = Boolean(line.cylinder || line.axis !== null);
    setIsToric(tor);
    setCylinder(line.cylinder || '');
    setAxis(line.axis !== null && line.axis !== undefined ? String(line.axis) : '');
    if (line.isFoc) {
      setQty('0');
      setFocQty(String(line.orderedQuantity));
      setUnitCostOrig('0');
    } else {
      setQty(String(line.orderedQuantity));
      setFocQty('0');
      setUnitCostOrig(String(line.unitCostOriginal));
    }
  };

  const handleAdjustLineQty = (key: string, delta: number) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.localKey !== key) return l;
        const nextQ = Math.max(Math.max(1, l.receivedQuantity), l.orderedQuantity + delta);
        return { ...l, orderedQuantity: nextQ };
      })
    );
  };

  const handleRemoveLine = (line: DraftLine) => {
    if (line.receivedQuantity > 0) {
      setErrorMsg(`Cannot remove '${line.productTitle}': ${line.receivedQuantity} unit(s) already received.`);
      return;
    }
    setLines((prev) => prev.filter((l) => l.localKey !== line.localKey));
    if (editingLineKey === line.localKey) setEditingLineKey(null);
  };

  const grandTotalQar = useMemo(
    () => lines.reduce((s, l) => s + (l.isFoc ? 0 : l.orderedQuantity * l.unitCostQar), 0),
    [lines]
  );
  const totalUnits = useMemo(() => lines.reduce((s, l) => s + l.orderedQuantity, 0), [lines]);

  const handleAiScanFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;

    setScanningAi(true);
    setErrorMsg(null);
    setAiStatusMsg(`Analyzing ${fileList.length} invoice file(s) with Gemini Vision AI...`);
    setUnmatchedOcrRows([]);

    try {
      const filesPayload = await Promise.all(
        fileList.slice(0, 6).map(
          (file) =>
            new Promise<{ mimeType: string; base64Data: string }>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () =>
                resolve({
                  mimeType: file.type || 'image/jpeg',
                  base64Data: String(reader.result || ''),
                });
              reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
              reader.readAsDataURL(file);
            })
        )
      );

      const res = await fetch('/api/purchases/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: filesPayload }),
      });
      const json = await res.json();
      if (!res.ok || !json.parsed) {
        throw new Error(json.error || 'AI invoice extraction failed.');
      }

      const parsed = json.parsed;
      if (parsed.supplierName) {
        const needle = String(parsed.supplierName).toLowerCase();
        const matchSup = suppliers.find(
          (s) => s.name.toLowerCase().includes(needle) || needle.includes(s.name.toLowerCase())
        );
        if (matchSup) setSupplierId(matchSup.id);
      }
      if (parsed.invoiceNumber) setSupplierInvoiceNumber(String(parsed.invoiceNumber));
      if (parsed.invoiceDate) {
        const parsedDt = toYyyyMmDd(String(parsed.invoiceDate));
        if (parsedDt) setOrderDate(parsedDt);
      }
      if (parsed.currency && CURRENCIES[String(parsed.currency).toUpperCase()]) {
        const cur = String(parsed.currency).toUpperCase();
        setCurrency(cur);
        setExchangeRate(String(CURRENCIES[cur] || 1));
      }

      const newDrafts: DraftLine[] = [];
      const unmatched: {
        rawDescription: string;
        power: string;
        quantity: number;
        unitCostQar: number;
        linkedProductId?: string;
      }[] = [];

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const it of (parsed.items || []) as any[]) {
        if (it.isCatalogMatched && it.matchedProductId) {
          const prod = products.find((p) => p.id === it.matchedProductId);
          newDrafts.push({
            localKey: `ocr-${it.matchedProductId}-${Date.now()}-${newDrafts.length}`,
            productId: it.matchedProductId,
            productTitle: it.matchedProductTitle || prod?.titleEn || it.rawDescription,
            sku: it.matchedSku || prod?.sku || null,
            power: it.power || null,
            cylinder: it.cylinder || null,
            axis: it.axis ?? null,
            isFoc: false,
            orderedQuantity: Math.max(1, Math.round(Number(it.quantity || 1))),
            receivedQuantity: 0,
            unitCostOriginal: Number(it.unitCostQar || 0),
            unitCostQar: Number(it.unitCostQar || 0),
          });
        } else {
          unmatched.push({
            rawDescription: String(it.rawDescription || 'Unknown item'),
            power: String(it.power || 'Plano (0.00)'),
            quantity: Math.max(1, Math.round(Number(it.quantity || 1))),
            unitCostQar: Number(it.unitCostQar || 0),
          });
        }
      }

      if (newDrafts.length > 0) setLines(newDrafts);
      setUnmatchedOcrRows(unmatched);
      setAiStatusMsg(
        `AI (${json.modelUsed || 'Gemini'}) matched ${newDrafts.length} catalog item(s)` +
          (unmatched.length > 0 ? ` · ${unmatched.length} unmatched item(s) need manual selection` : '') +
          (parsed.isMathVerified ? ' · Totals Verified' : '')
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to scan invoice with AI');
      setAiStatusMsg(null);
    } finally {
      setScanningAi(false);
    }
  };

  const handleSubmit = async (targetStatus: 'DRAFT' | 'ORDERED') => {
    setErrorMsg(null);
    if (!supplierId) {
      setErrorMsg('Please select a supplier.');
      return;
    }
    if (lines.length === 0) {
      setErrorMsg('Add at least one line item before saving.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        action: editingPo ? 'UPDATE_PO' : 'CREATE_PO',
        poId: editingPo?.id,
        supplierId,
        supplierInvoiceNumber: supplierInvoiceNumber.trim() || null,
        receivingStatus: targetStatus,
        currency,
        exchangeRate: exRateNum,
        orderDate: orderDate || null,
        expectedDeliveryDate: expectedDeliveryDate || null,
        notes: notes.trim() || null,
        operatorName,
        items: lines.map((l) => ({
          id: l.id,
          productId: l.productId,
          power: l.power,
          cylinder: l.cylinder,
          axis: l.axis,
          isFoc: l.isFoc,
          orderedQuantity: l.orderedQuantity,
          unitCostOriginal: l.isFoc ? 0 : l.unitCostOriginal,
          unitCostQar: l.isFoc ? 0 : l.unitCostQar,
        })),
      };

      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save Purchase Order.');

      await onSaved();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error saving Purchase Order.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const canSaveDraft = !editingPo || (!hasReceivedOrPaid && editingPo.receivingStatus === 'DRAFT');

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#0B1220] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#1D4ED8]" />
              {editingPo ? `Edit Purchase Order — ${editingPo.poNumber}` : 'Create Official Purchase Order'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Issue a multi-currency or QAR supplier order with optical specs and separate Free of Charge (FOC) rows.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!editingPo && (
              <label className="px-3 py-1.5 text-xs font-bold bg-[#0B1220] hover:bg-[#131C2E] text-white rounded-lg flex items-center gap-1.5 cursor-pointer transition shadow-2xs">
                {scanningAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{scanningAi ? 'Scanning AI...' : 'Scan Invoice with AI'}</span>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  multiple
                  disabled={scanningAi}
                  onChange={handleAiScanFiles}
                  className="hidden"
                />
              </label>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {aiStatusMsg && (
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-medium space-y-1">
              <div className="flex items-center gap-2 font-bold">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{aiStatusMsg}</span>
              </div>
              {unmatchedOcrRows.length > 0 && (
                <div className="space-y-2 pt-1.5 pl-1 border-t border-indigo-200/80">
                  <div className="text-[11px] font-bold text-indigo-900">
                    Unmatched OCR Lines — Edit specs &amp; link to catalog product:
                  </div>
                  {unmatchedOcrRows.map((u, idx) => (
                    <div
                      key={`unmatched-${idx}`}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center bg-white p-2 rounded-lg border border-indigo-200 text-[11px]"
                    >
                      <input
                        type="text"
                        value={u.rawDescription}
                        onChange={(e) =>
                          setUnmatchedOcrRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, rawDescription: e.target.value } : r))
                          )
                        }
                        className="sm:col-span-3 px-2 py-1 border border-slate-300 rounded font-medium"
                        placeholder="Description"
                      />
                      <select
                        value={u.linkedProductId || ''}
                        onChange={(e) =>
                          setUnmatchedOcrRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, linkedProductId: e.target.value } : r))
                          )
                        }
                        className="sm:col-span-4 px-2 py-1 border border-slate-300 rounded bg-white"
                      >
                        <option value="">-- Match Catalog Product --</option>
                        {products.map((pr) => (
                          <option key={pr.id} value={pr.id}>
                            {pr.titleEn} ({pr.sku || pr.brandName || 'Item'})
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={u.power}
                        onChange={(e) =>
                          setUnmatchedOcrRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, power: e.target.value } : r))
                          )
                        }
                        className="sm:col-span-1 px-1.5 py-1 border border-slate-300 rounded font-mono text-center"
                        placeholder="Pwr"
                      />
                      <input
                        type="number"
                        min={1}
                        value={u.quantity}
                        onChange={(e) =>
                          setUnmatchedOcrRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, quantity: Math.max(1, parseInt(e.target.value || '1', 10) || 1) } : r))
                          )
                        }
                        className="sm:col-span-1 px-1.5 py-1 border border-slate-300 rounded font-mono text-center"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={u.unitCostQar}
                        onChange={(e) =>
                          setUnmatchedOcrRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, unitCostQar: Math.max(0, parseFloat(e.target.value || '0') || 0) } : r))
                          )
                        }
                        className="sm:col-span-1 px-1.5 py-1 border border-slate-300 rounded font-mono text-right"
                      />
                      <div className="sm:col-span-2 flex items-center justify-end gap-1">
                        <button
                          type="button"
                          disabled={!u.linkedProductId}
                          onClick={() => {
                            const prod = products.find((pr) => pr.id === u.linkedProductId);
                            if (!prod) return;
                            const pwrClean = u.power.trim();
                            setLines((prev) => [
                              ...prev,
                              {
                                localKey: `ocr-link-${prod.id}-${Date.now()}-${idx}`,
                                productId: prod.id,
                                productTitle: prod.titleEn,
                                sku: prod.sku,
                                power: pwrClean && pwrClean !== 'Standard' ? pwrClean : null,
                                cylinder: null,
                                axis: null,
                                isFoc: false,
                                orderedQuantity: Math.max(1, u.quantity),
                                receivedQuantity: 0,
                                unitCostOriginal: exRateNum > 0 ? Number((u.unitCostQar / exRateNum).toFixed(2)) : u.unitCostQar,
                                unitCostQar: u.unitCostQar,
                              },
                            ]);
                            setUnmatchedOcrRows((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          className="px-2 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 text-white font-bold cursor-pointer"
                        >
                          + Link
                        </button>
                        <button
                          type="button"
                          onClick={() => setUnmatchedOcrRows((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-rose-500 hover:text-rose-700 cursor-pointer"
                          title="Dismiss line"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Header Metadata Grid */}
          <div className="grid grid-cols-1 md:grid-cols-6 gap-3 bg-slate-50/70 p-4 rounded-xl border border-slate-200">
            <div className="md:col-span-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Supplier / Vendor *
              </label>
              <SearchableSelect
                options={suppliers.map((s) => ({
                  value: s.id,
                  label: s.name,
                  sublabel: `${s.isMultiBrand ? 'Multi-Brand' : extractSupplierBrand(s.name) || 'Vendor'} | ${s.creditTerms} | Credit: ${s.advanceCreditBalanceQar.toFixed(2)} QAR`,
                }))}
                value={supplierId}
                disabled={Boolean(editingPo && hasReceivedOrPaid)}
                onChange={(val) => {
                  setSupplierId(val);
                  const s = suppliers.find((x) => x.id === val);
                  if (s && !editingPo) handleCurrencyChange(s.currency || 'QAR');
                }}
                placeholder="Select supplier..."
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Currency
              </label>
              <select
                value={currency}
                onChange={(e) => handleCurrencyChange(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                {Object.keys(CURRENCIES).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Ex. Rate (to QAR)
              </label>
              <input
                type="number"
                step="0.0001"
                value={exchangeRate}
                onChange={(e) => handleExchangeRateChange(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Invoice / Bill #
              </label>
              <input
                type="text"
                value={supplierInvoiceNumber}
                onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
                placeholder="Optional ref..."
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                PO Date
              </label>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Expected Delivery
              </label>
              <input
                type="date"
                value={expectedDeliveryDate}
                onChange={(e) => setExpectedDeliveryDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <div className="md:col-span-5">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                PO Notes / Delivery Instructions
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Delivery instructions or supplier notes..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          {/* Add / Edit Item Strip */}
          <div className="p-4 rounded-xl border border-blue-200/80 bg-blue-50/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-900">
                  {editingLineKey ? 'Editing Line Item' : 'Add Product Line'}
                </span>
                {activeSupplier && (
                  <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-white border border-blue-200 text-blue-700">
                    {activeSupplier.isMultiBrand
                      ? 'Multi-Brand Supplier'
                      : `Brand Filter: ${extractSupplierBrand(activeSupplier.name) || activeSupplier.name}`}
                  </span>
                )}
              </div>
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

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
              <div className="md:col-span-5">
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">Product</label>
                <SearchableSelect
                  options={productOptions}
                  value={selectedProductId}
                  onChange={handleSelectProduct}
                  placeholder="Search product by title, SKU, or brand..."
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
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                  Unit Cost ({currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={unitCostOrig}
                  onChange={(e) => setUnitCostOrig(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className={needsOptical ? 'md:col-span-1' : 'md:col-span-1'}>
                <button
                  type="button"
                  onClick={handleAddOrSaveLine}
                  className="w-full py-2 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition"
                >
                  {editingLineKey ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {editingLineKey ? 'Save' : 'Add'}
                </button>
              </div>
            </div>

            {needsOptical && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isToric}
                    onChange={(e) => setIsToric(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Toric Specs (Cyl / Axis)
                </label>
                {isToric && (
                  <>
                    <select
                      value={cylinder}
                      onChange={(e) => setCylinder(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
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
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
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
                {editingLineKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLineKey(null);
                      setQty('1');
                      setFocQty('0');
                    }}
                    className="text-xs text-slate-500 hover:text-slate-800 underline"
                  >
                    Cancel line edit
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Line Items Manifest Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 text-left">#</th>
                  <th className="px-3 py-2.5 text-left">Product</th>
                  <th className="px-3 py-2.5 text-left">Optical Specs</th>
                  <th className="px-3 py-2.5 text-center">Qty</th>
                  <th className="px-3 py-2.5 text-right">Unit ({currency})</th>
                  <th className="px-3 py-2.5 text-right">Total (QAR)</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                      No line items added yet. Use the form above to add items to this order.
                    </td>
                  </tr>
                ) : (
                  lines.map((line, i) => (
                    <tr
                      key={line.localKey}
                      className={line.isFoc ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}
                    >
                      <td className="px-3 py-2 text-slate-400 font-mono">{i + 1}</td>
                      <td className="px-3 py-2 font-semibold text-slate-800">
                        <div className="flex items-center gap-1.5">
                          <span>{line.productTitle}</span>
                          {line.isFoc && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-bold bg-emerald-100 text-emerald-700 rounded">
                              <Gift className="w-2.5 h-2.5" /> FOC
                            </span>
                          )}
                          {line.receivedQuantity > 0 && (
                            <span className="px-1.5 py-0.5 text-[9px] font-semibold bg-amber-100 text-amber-800 rounded">
                              Rcvd: {line.receivedQuantity}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {formatOpticalSpecs({ power: line.power, cylinder: line.cylinder, axis: line.axis }) || 'Standard'}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleAdjustLineQty(line.localKey, -1)}
                            className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 font-bold text-slate-700"
                          >
                            -
                          </button>
                          <span className="w-8 text-center font-mono font-bold">
                            {line.orderedQuantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleAdjustLineQty(line.localKey, 1)}
                            className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 font-bold text-slate-700"
                          >
                            +
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {line.isFoc ? '0.00' : line.unitCostOriginal.toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">
                        {line.isFoc
                          ? '0.00 QAR'
                          : formatQar(line.orderedQuantity * line.unitCostQar)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleEditLineClick(line)}
                            title="Edit line"
                            className="p-1 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={line.receivedQuantity > 0}
                            onClick={() => handleRemoveLine(line)}
                            title="Remove line"
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 text-xs">
            <div>
              <span className="text-slate-500">Total Units: </span>
              <span className="font-bold text-slate-900">{totalUnits}</span>
            </div>
            <div>
              <span className="text-slate-500">Grand Total (QAR): </span>
              <span className="text-sm font-black text-blue-700">{formatQar(grandTotalQar)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
            >
              Cancel
            </button>
            {canSaveDraft && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit('DRAFT')}
                className="px-4 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl disabled:opacity-50"
              >
                Save as Draft
              </button>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmit('ORDERED')}
              className="px-4 py-2 text-xs font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-xl flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting
                ? 'Saving...'
                : editingPo
                ? 'Update Purchase Order'
                : 'Issue Purchase Order'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
