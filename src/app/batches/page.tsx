'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Shell } from '@/components/layout/shell';
import { formatQar, STANDARD_POWERS } from '@/lib/utils';
import { downloadBatchesPdf } from '@/lib/inventory-pdf';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable, Column } from '@/components/shared/data-table';
import { StatusIndicator, StatusVariant } from '@/components/shared/status-indicator';
import { SearchableSelect, type SelectOption } from '@/components/shared/searchable-select';
import { KpiCard } from '@/components/ui/kpi-card';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import {
  Plus,
  Check,
  Loader2,
  Layers,
  Clock,
  AlertTriangle,
  Pencil,
  Trash2,
  FileText,
  DollarSign,
  TrendingUp,
} from 'lucide-react';

interface BatchItem {
  id: string;
  productId: string;
  sku: string;
  brand: string;
  product: string;
  batchNo: string;
  mfgDate: string;
  mfgDateIso: string;
  expDate: string;
  expDateIso: string;
  daysUntilExpiry: number | null;
  status: 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'EXPIRED';
  batchStatus: string;
  stockQty: number;
  specs: string;
  power: string;
  cylinder: string;
  axis: number | null;
  isFoc: boolean;
  unitCostQar: number;
  retailPriceQar: number;
  totalCostQar: number;
  totalRetailQar: number;
}

interface WriteOffItem {
  id: string;
  productId: string;
  sku: string;
  brand: string;
  product: string;
  batchId: string | null;
  batchNo: string;
  specs: string;
  power: string;
  cylinder: string;
  axis: number | null;
  quantity: number;
  unitCostQar: number;
  totalLossQar: number;
  reason: 'EXPIRED' | 'DAMAGED_LEAKAGE' | 'DEFECTIVE_BATCH' | string;
  writtenOffBy: string;
  dateFormatted: string;
  dateIso: string;
  notes: string;
}

interface CatalogProductOpt {
  id: string;
  titleEn: string;
  sku: string;
  brandName: string | null;
  costPriceQar: number;
}

const SPEC_OPTIONS: SelectOption[] = [
  { value: 'Plano (0.00)', label: 'Plano (0.00)' },
  ...STANDARD_POWERS.filter((p) => p !== '0.00').map((pwr) => ({
    value: pwr,
    label: `PWR ${pwr}`,
  })),
];

const BATCH_FILTERS = [
  { id: 'ALL', label: 'All Batches' },
  { id: 'EXPIRED', label: 'Expired' },
  { id: 'CRITICAL', label: 'Critical (<30d)' },
  { id: 'WARNING', label: 'Warning (30-90d)' },
  { id: 'HEALTHY', label: 'Healthy (>90d)' },
  { id: 'DEPLETED', label: 'Depleted (0 qty)' },
  { id: 'DAMAGED', label: 'Damaged / Write-Offs' },
];

const SORT_OPTIONS = [
  'Expiry Date (Earliest First)',
  'Expiry Date (Latest First)',
  'Quantity (High to Low)',
  'Unit Cost (High to Low)',
  'Retail Price (High to Low)',
  'Product Name (A-Z)',
] as const;

const WRITEOFF_REASONS = [
  { value: 'EXPIRED', label: 'Expired / Shelf-life exceeded' },
  { value: 'DAMAGED_LEAKAGE', label: 'Damaged / Broken seal' },
  { value: 'DEFECTIVE_BATCH', label: 'Manufacturer Defect / Recall' },
];

function batchStatusVariant(status: string): StatusVariant {
  switch (status.toUpperCase()) {
    case 'HEALTHY':
      return 'success';
    case 'WARNING':
      return 'warning';
    case 'CRITICAL':
    case 'EXPIRED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export default function BatchesPage() {
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [writeOffs, setWriteOffs] = useState<WriteOffItem[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProductOpt[]>([]);
  const [kpis, setKpis] = useState({
    healthyCount: 0,
    warningCount: 0,
    criticalCount: 0,
    expiredCount: 0,
    totalBatchesCount: 0,
    totalUnits: 0,
    totalCostValueQar: 0,
    totalRetailValueQar: 0,
    totalProfitMarginQar: 0,
    averageMarginPercent: 0,
  });
  const [damagedKpis, setDamagedKpis] = useState({
    count: 0,
    totalUnits: 0,
    totalLossQar: 0,
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<(typeof SORT_OPTIONS)[number]>('Expiry Date (Earliest First)');
  const [bannerMsg, setBannerMsg] = useState('');

  // Create Batch Modal
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    productId: '',
    batchNo: '',
    specs: 'Plano (0.00)',
    cylinder: '',
    axis: '',
    mfgDate: '',
    expDate: '',
    stockQty: '1',
    costPriceQar: '0',
    isFoc: false,
  });

  // Edit Batch Modal
  const [editingBatch, setEditingBatch] = useState<BatchItem | null>(null);
  const [editForm, setEditForm] = useState({
    batchNumber: '',
    costPriceQar: '0',
    isFoc: false,
    manufactureDate: '',
    expiryDate: '',
    quantity: '0',
  });

  // Write-Off / Scrap Modal
  const [scrapBatch, setScrapBatch] = useState<BatchItem | null>(null);
  const [scrapForm, setScrapForm] = useState({
    quantity: '1',
    reason: 'EXPIRED',
    notes: '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, pRes] = await Promise.all([
        fetch('/api/batches'),
        fetch('/api/products?limit=500'),
      ]);
      const bData = await bRes.json();
      const pData = await pRes.json();
      if (bData.batches) setBatches(bData.batches);
      if (bData.kpis) setKpis(bData.kpis);
      if (bData.writeOffs) setWriteOffs(bData.writeOffs);
      if (bData.damagedKpis) setDamagedKpis(bData.damagedKpis);
      if (pData.products) setCatalogProducts(pData.products);
    } catch (err) {
      console.error('Error loading batches:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(t);
  }, [loadData]);

  const productOptions: SelectOption[] = useMemo(
    () =>
      catalogProducts.map((p) => ({
        value: p.id,
        label: `${p.titleEn} (${p.sku})`,
      })),
    [catalogProducts]
  );

  const sortedFilteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = batches.filter((b) => {
      if (statusFilter === 'DEPLETED') {
        if (b.stockQty > 0) return false;
      } else if (statusFilter !== 'ALL') {
        if (b.stockQty <= 0 || b.status !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        b.batchNo.toLowerCase().includes(q) ||
        b.product.toLowerCase().includes(q) ||
        b.brand.toLowerCase().includes(q) ||
        b.specs.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'Expiry Date (Latest First)':
          return (b.expDateIso || '9999').localeCompare(a.expDateIso || '9999');
        case 'Quantity (High to Low)':
          return b.stockQty - a.stockQty;
        case 'Unit Cost (High to Low)':
          return b.unitCostQar - a.unitCostQar;
        case 'Retail Price (High to Low)':
          return b.retailPriceQar - a.retailPriceQar;
        case 'Product Name (A-Z)':
          return a.product.localeCompare(b.product);
        default:
          return (a.expDateIso || '9999').localeCompare(b.expDateIso || '9999');
      }
    });
    return list;
  }, [batches, search, statusFilter, sortBy]);

  const filteredWriteOffs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return writeOffs;
    return writeOffs.filter(
      (w) =>
        w.product.toLowerCase().includes(q) ||
        w.brand.toLowerCase().includes(q) ||
        w.sku.toLowerCase().includes(q) ||
        w.batchNo.toLowerCase().includes(q) ||
        w.specs.toLowerCase().includes(q) ||
        w.reason.toLowerCase().includes(q) ||
        w.writtenOffBy.toLowerCase().includes(q) ||
        w.notes.toLowerCase().includes(q)
    );
  }, [writeOffs, search]);

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addForm.productId || !addForm.batchNo.trim() || !addForm.expDate) {
      setFormError('Please select a catalog product, batch #, and expiry date.');
      return;
    }
    setSubmitting(true);
    setFormError('');
    try {
      const res = await fetch('/api/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(addForm),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setFormError(data.error || 'Failed to register batch');
        return;
      }
      setIsAddModalOpen(false);
      setBannerMsg(`Registered batch ${addForm.batchNo}.`);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (b: BatchItem) => {
    setEditingBatch(b);
    setEditForm({
      batchNumber: b.batchNo,
      costPriceQar: String(b.unitCostQar),
      isFoc: b.isFoc,
      manufactureDate: b.mfgDateIso || '',
      expiryDate: b.expDateIso || '',
      quantity: String(b.stockQty),
    });
    setFormError('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBatch) return;
    setSubmitting(true);
    setFormError('');
    try {
      const res = await fetch('/api/batches', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingBatch.id,
          batchNumber: editForm.batchNumber.trim(),
          costPriceQar: parseFloat(editForm.costPriceQar || '0'),
          isFoc: editForm.isFoc,
          manufactureDate: editForm.manufactureDate || null,
          expiryDate: editForm.expiryDate || null,
          quantity: parseInt(editForm.quantity || '0', 10),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setFormError(data.error || 'Update rejected');
        return;
      }
      setEditingBatch(null);
      setBannerMsg(`Updated batch ${editForm.batchNumber}.`);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmWriteOff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scrapBatch) return;
    setSubmitting(true);
    setFormError('');
    try {
      const res = await fetch('/api/batches/write-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batchId: scrapBatch.id,
          productId: scrapBatch.productId,
          quantity: parseInt(scrapForm.quantity || '0', 10),
          reason: scrapForm.reason,
          notes: scrapForm.notes,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setFormError(data.error || 'Write-off failed');
        return;
      }
      setScrapBatch(null);
      setBannerMsg(
        `Written off ${data.deducted} unit(s) from ${scrapBatch.batchNo} (Loss: ${formatQar(data.totalLossQar)}).`
      );
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBatch = async (b: BatchItem) => {
    if (
      !window.confirm(
        `Delete empty batch ${b.batchNo} (${b.product})? Only 0-qty batches with zero sales/write-off history can be deleted.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/batches?id=${encodeURIComponent(b.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      setBannerMsg(`Blocked: ${data.error}`);
    } else {
      setBannerMsg(`Deleted batch ${b.batchNo}.`);
      await loadData();
    }
  };

  const columns: Column<BatchItem>[] = [
    {
      key: 'batchNo',
      header: 'Batch / Lot #',
      className: 'w-32 font-mono font-semibold text-[#0B1220] whitespace-nowrap',
      render: (b) => (
        <div>
          <span className="truncate block">{b.batchNo}</span>
          {b.isFoc && (
            <span className="px-1.5 py-0.2 bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] rounded text-[9px] font-mono">
              FOC FREE
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'product',
      header: 'Brand & Product',
      render: (b) => (
        <div className="truncate max-w-[220px]">
          <span className="font-medium text-[#0B1220] truncate block leading-tight">
            {b.product}
          </span>
          <span className="text-[10px] text-slate-400 font-mono uppercase tracking-wider block truncate">
            {b.brand} · {b.sku}
          </span>
        </div>
      ),
    },
    {
      key: 'specs',
      header: 'Power / Specs',
      priority: 'standard',
      render: (b) => <span className="font-mono text-xs text-slate-700">{b.specs || 'Plano'}</span>,
    },
    {
      key: 'expDate',
      header: 'Mfg / Expiry',
      render: (b) => (
        <div className="font-mono text-xs">
          <div className="text-[#0B1220]">{b.expDate}</div>
          <div className="text-[10px] text-slate-400">
            {b.daysUntilExpiry !== null
              ? b.daysUntilExpiry <= 0
                ? 'Expired'
                : `${b.daysUntilExpiry}d left`
              : b.mfgDate}
          </div>
        </div>
      ),
    },
    {
      key: 'stockQty',
      header: 'Stock Qty',
      align: 'right',
      render: (b) => (
        <span className="font-mono font-semibold text-[#0B1220] tabular-nums">
          {b.stockQty} pcs
        </span>
      ),
    },
    {
      key: 'unitCostQar',
      header: 'Cost / Retail',
      priority: 'wide',
      align: 'right',
      render: (b) => (
        <div className="font-mono text-xs tabular-nums">
          <div className="text-amber-700">C: {b.unitCostQar.toFixed(2)}</div>
          <div className="text-slate-600 text-[10px]">R: {b.retailPriceQar.toFixed(2)}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'FEFO Risk',
      render: (b) => (
        <StatusIndicator
          status={
            b.stockQty <= 0
              ? 'DEPLETED'
              : b.status === 'CRITICAL'
              ? 'CRITICAL <30D'
              : b.status === 'WARNING'
              ? 'WARNING 30-90D'
              : b.status
          }
          variant={b.stockQty <= 0 ? 'neutral' : batchStatusVariant(b.status)}
        />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      className: 'whitespace-nowrap',
      render: (b) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => openEditModal(b)}
            title="Edit batch dates/lot"
            className="p-1.5 rounded border border-[#E2E8F0] text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] transition cursor-pointer"
          >
            <Pencil size={12} />
          </button>
          {b.stockQty > 0 && (
            <button
              type="button"
              onClick={() => {
                setScrapBatch(b);
                setScrapForm({
                  quantity: String(b.stockQty),
                  reason: b.status === 'EXPIRED' ? 'EXPIRED' : 'DAMAGED_LEAKAGE',
                  notes: '',
                });
                setFormError('');
              }}
              title="Mark Damaged / Write-Off out of sellable stock"
              className="px-2 py-1 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold hover:bg-rose-100 cursor-pointer"
            >
              Damage / Write-Off
            </button>
          )}
          <button
            type="button"
            onClick={() => handleDeleteBatch(b)}
            title="Delete empty unreferenced batch"
            className="p-1.5 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
          >
            <Trash2 size={12} />
          </button>
        </div>
      ),
    },
  ];

  const writeOffColumns: Column<WriteOffItem>[] = [
    {
      key: 'date',
      header: 'Date',
      className: 'w-28 font-mono text-xs text-slate-600 whitespace-nowrap',
      render: (w) => <span>{w.dateFormatted}</span>,
    },
    {
      key: 'product',
      header: 'Brand & Product',
      render: (w) => (
        <div className="truncate max-w-[230px]">
          <span className="font-medium text-[#0B1220] truncate block leading-tight">
            {w.product}
          </span>
          <span className="text-[11px] text-slate-500">
            {w.brand} · <span className="font-mono">{w.sku}</span>
          </span>
        </div>
      ),
    },
    {
      key: 'specs',
      header: 'Power / Specs',
      render: (w) => (
        <span className="px-1.5 py-0.5 bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] rounded text-[10px] font-mono">
          {w.specs}
        </span>
      ),
    },
    {
      key: 'batchNo',
      header: 'Lot #',
      className: 'font-mono text-xs text-[#0B1220] whitespace-nowrap',
      render: (w) => <span>{w.batchNo}</span>,
    },
    {
      key: 'reason',
      header: 'Condition',
      render: (w) => (
        <StatusIndicator
          status={
            w.reason === 'DAMAGED_LEAKAGE'
              ? 'DAMAGED / OPENED'
              : w.reason === 'DEFECTIVE_BATCH'
              ? 'DEFECTIVE'
              : 'EXPIRED'
          }
          variant="danger"
        />
      ),
    },
    {
      key: 'quantity',
      header: 'Damaged Qty',
      align: 'center',
      className: 'font-mono font-bold text-rose-700',
      render: (w) => <span>{w.quantity} pcs</span>,
    },
    {
      key: 'totalLossQar',
      header: 'Write-Off Loss',
      align: 'right',
      className: 'font-mono font-semibold text-rose-800 whitespace-nowrap',
      render: (w) => <span>{formatQar(w.totalLossQar)}</span>,
    },
    {
      key: 'writtenOffBy',
      header: 'Logged By & Notes',
      render: (w) => (
        <div className="max-w-[260px]">
          <div className="text-[11px] font-semibold text-[#0B1220] truncate">{w.writtenOffBy}</div>
          <div className="text-[11px] text-slate-500 truncate" title={w.notes}>
            {w.notes || '—'}
          </div>
        </div>
      ),
    },
  ];

  return (
    <Shell
      title="FEFO Batches, Valuation & Expiry Radar"
      subtitle="4-tier expiry monitoring, cost/margin valuation, edit locks & audited scrap write-offs"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {bannerMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-[#0B1220] text-white text-xs font-mono flex items-center justify-between">
            <span>{bannerMsg}</span>
            <button type="button" onClick={() => setBannerMsg('')} className="underline text-blue-300 cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* 6 KPI Strip matching POS BatchesViewModel + Damaged / Write-Offs */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
          <KpiCard
            label="Total Shelf Units"
            value={`${kpis.totalUnits} pcs`}
            sublabel={`${kpis.totalBatchesCount} lots · ${kpis.healthyCount} healthy`}
            icon={<Layers size={15} />}
          />
          <KpiCard
            label="Expired / Critical (<30d)"
            value={`${kpis.expiredCount + kpis.criticalCount} Lots`}
            sublabel={`${kpis.expiredCount} expired · ${kpis.criticalCount} <30d`}
            tone={kpis.expiredCount + kpis.criticalCount > 0 ? 'rose' : 'default'}
            icon={<AlertTriangle size={15} />}
          />
          <KpiCard
            label="Warning (30-90d)"
            value={`${kpis.warningCount} Lots`}
            sublabel="FEFO prioritize next"
            tone="amber"
            icon={<Clock size={15} />}
          />
          <KpiCard
            label="Wholesale Cost Value"
            value={formatQar(kpis.totalCostValueQar)}
            sublabel={`Retail: ${formatQar(kpis.totalRetailValueQar)}`}
            icon={<DollarSign size={15} />}
          />
          <KpiCard
            label="Unrealized Margin"
            value={formatQar(kpis.totalProfitMarginQar)}
            sublabel={`${kpis.averageMarginPercent.toFixed(1)}% avg margin`}
            tone="emerald"
            icon={<TrendingUp size={15} />}
          />
          <div
            onClick={() => setStatusFilter('DAMAGED')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && setStatusFilter('DAMAGED')}
            className="cursor-pointer"
          >
            <KpiCard
              label="Damaged / Write-Offs"
              value={`${damagedKpis.totalUnits} pcs`}
              sublabel={`Loss: ${formatQar(damagedKpis.totalLossQar)} (${damagedKpis.count} logs)`}
              tone={damagedKpis.totalUnits > 0 ? 'rose' : 'default'}
              icon={<Trash2 size={15} />}
            />
          </div>
        </div>

        {/* Controls Bar */}
        <PageHeader
          title={statusFilter === 'DAMAGED' ? 'Damaged & Write-Off Register' : 'Batches Ledger'}
          subtitle={
            statusFilter === 'DAMAGED'
              ? `${filteredWriteOffs.length} Damaged / Write-Off log(s) separated from sellable stock`
              : `${sortedFilteredBatches.length} Shown (${batches.length} Total)`
          }
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search batch #, product, brand, power, SKU..."
          filters={BATCH_FILTERS}
          activeFilter={statusFilter}
          onFilterChange={setStatusFilter}
          primaryAction={{
            label: 'Register Batch',
            onClick: () => {
              setFormError('');
              setAddForm({
                productId: catalogProducts[0]?.id || '',
                batchNo: '',
                specs: 'Plano (0.00)',
                cylinder: '',
                axis: '',
                mfgDate: '',
                expDate: '',
                stockQty: '1',
                costPriceQar: String(catalogProducts[0]?.costPriceQar || 0),
                isFoc: false,
              });
              setIsAddModalOpen(true);
            },
            icon: Plus,
          }}
        >
          <div className="flex items-center gap-2">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as (typeof SORT_OPTIONS)[number])}
              className="min-h-[36px] px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
            >
              {SORT_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                downloadBatchesPdf(sortedFilteredBatches, { filterLabel: statusFilter })
              }
              className="min-h-[36px] px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-slate-700 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] transition flex items-center gap-1.5 cursor-pointer"
            >
              <FileText size={13} className="text-[#1D4ED8]" />
              <span>Export PDF</span>
            </button>
          </div>
        </PageHeader>

        {/* Data Table */}
        {statusFilter === 'DAMAGED' ? (
          <DataTable
            data={filteredWriteOffs}
            columns={writeOffColumns}
            keyExtractor={(w) => w.id}
            loading={loading}
            pageSize={15}
            pageSizeOptions={[10, 25, 50, 100]}
            renderCard={(w) => (
              <>
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#E2E8F0]">
                  <span className="font-mono font-semibold text-xs text-[#0B1220] truncate">
                    {w.dateFormatted} · {w.batchNo}
                  </span>
                  <StatusIndicator status={w.reason} variant="danger" />
                </div>
                <div className="text-xs font-medium text-[#0B1220] truncate">{w.product}</div>
                <div className="flex justify-between text-[11px] font-mono text-rose-700">
                  <span>{w.specs}</span>
                  <span>
                    {w.quantity} pcs · {formatQar(w.totalLossQar)}
                  </span>
                </div>
                {w.notes && <div className="text-[11px] text-slate-500 truncate">{w.notes}</div>}
              </>
            )}
          />
        ) : (
          <DataTable
            data={sortedFilteredBatches}
            columns={columns}
            keyExtractor={(b) => b.id}
            loading={loading}
            pageSize={15}
            pageSizeOptions={[10, 25, 50, 100]}
            renderCard={(b) => (
              <>
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#E2E8F0]">
                  <span className="font-mono font-semibold text-xs text-[#0B1220] truncate">
                    {b.batchNo}
                  </span>
                  <StatusIndicator status={b.status} variant={batchStatusVariant(b.status)} />
                </div>
                <div className="text-xs font-medium text-[#0B1220] truncate">{b.product}</div>
                <div className="flex justify-between text-[11px] font-mono text-slate-500">
                  <span>{b.specs}</span>
                  <span>
                    {b.stockQty} pcs · {formatQar(b.totalCostQar)}
                  </span>
                </div>
                <div className="flex justify-end gap-1.5 pt-1 border-t border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => openEditModal(b)}
                    className="px-2 py-1 text-[11px] border border-[#E2E8F0] text-slate-700 bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] rounded"
                  >
                    Edit
                  </button>
                  {b.stockQty > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setScrapBatch(b);
                        setScrapForm({
                          quantity: String(b.stockQty),
                          reason: b.status === 'EXPIRED' ? 'EXPIRED' : 'DAMAGED_LEAKAGE',
                          notes: '',
                        });
                      }}
                      className="px-2 py-1 text-[11px] border border-rose-200 bg-rose-50 text-rose-700 rounded"
                    >
                      Damage / Write-Off
                    </button>
                  )}
                </div>
              </>
            )}
          />
        )}
      </div>

      {/* Register Batch Modal */}
      <ResponsiveDialog
        open={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        maxWidthClass="sm:max-w-md"
        icon={<Layers size={16} className="text-[#1D4ED8]" />}
        title="Register New Optical Batch"
        subtitle="Explicit Product & Expiry Lot Entry"
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={handleAddBatch} className="space-y-3 text-xs">
          {formError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-mono">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Catalog Product *</label>
            <SearchableSelect
              value={addForm.productId}
              onChange={(pid) => {
                const match = catalogProducts.find((p) => p.id === pid);
                setAddForm({
                  ...addForm,
                  productId: pid,
                  costPriceQar: String(match?.costPriceQar || 0),
                });
              }}
              options={productOptions}
              placeholder="Search exact product..."
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Batch / Lot # *</label>
              <input
                type="text"
                required
                value={addForm.batchNo}
                onChange={(e) => setAddForm({ ...addForm, batchNo: e.target.value })}
                placeholder="LOT-2026-01"
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Sphere Power</label>
              <SearchableSelect
                value={addForm.specs}
                onChange={(v) => setAddForm({ ...addForm, specs: v })}
                options={SPEC_OPTIONS}
                allowClear
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Cylinder (Toric)</label>
              <input
                type="text"
                value={addForm.cylinder}
                onChange={(e) => setAddForm({ ...addForm, cylinder: e.target.value })}
                placeholder="-0.75 (optional)"
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Axis (Toric)</label>
              <input
                type="number"
                value={addForm.axis}
                onChange={(e) => setAddForm({ ...addForm, axis: e.target.value })}
                placeholder="180 (optional)"
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Mfg Date</label>
              <input
                type="date"
                value={addForm.mfgDate}
                onChange={(e) => setAddForm({ ...addForm, mfgDate: e.target.value })}
                className="w-full min-h-[38px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Expiry Date *</label>
              <input
                type="date"
                required
                value={addForm.expDate}
                onChange={(e) => setAddForm({ ...addForm, expDate: e.target.value })}
                className="w-full min-h-[38px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Quantity *</label>
              <input
                type="number"
                min="1"
                required
                value={addForm.stockQty}
                onChange={(e) => setAddForm({ ...addForm, stockQty: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Unit Cost (QAR)</label>
              <input
                type="number"
                step="0.01"
                disabled={addForm.isFoc}
                value={addForm.isFoc ? '0' : addForm.costPriceQar}
                onChange={(e) => setAddForm({ ...addForm, costPriceQar: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono disabled:opacity-50 focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={addForm.isFoc}
              onChange={(e) => setAddForm({ ...addForm, isFoc: e.target.checked })}
            />
            <span>FOC (Free of Charge promotional / tester batch, Cost = 0 QAR)</span>
          </label>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsAddModalOpen(false)}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>Register Batch</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>

      {/* Edit Batch Modal */}
      <ResponsiveDialog
        open={Boolean(editingBatch)}
        onClose={() => setEditingBatch(null)}
        maxWidthClass="sm:max-w-md"
        icon={<Pencil size={16} className="text-[#1D4ED8]" />}
        title={`Edit Batch ${editingBatch?.batchNo || ''}`}
        subtitle={editingBatch?.product || ''}
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
          {formError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-mono">
              {formError}
            </div>
          )}

          <p className="text-[11px] text-slate-600 bg-[#F8FAFC] p-2.5 rounded-lg border border-[#E2E8F0]">
            Batches with sales or write-off history lock Lot #, Cost, FOC, and Qty — only Mfg/Expiry
            dates can be corrected on active history batches.
          </p>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Batch / Lot #</label>
              <input
                type="text"
                required
                value={editForm.batchNumber}
                onChange={(e) => setEditForm({ ...editForm, batchNumber: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Quantity</label>
              <input
                type="number"
                min="0"
                value={editForm.quantity}
                onChange={(e) => setEditForm({ ...editForm, quantity: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Mfg Date</label>
              <input
                type="date"
                value={editForm.manufactureDate}
                onChange={(e) => setEditForm({ ...editForm, manufactureDate: e.target.value })}
                className="w-full min-h-[38px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Expiry Date</label>
              <input
                type="date"
                value={editForm.expiryDate}
                onChange={(e) => setEditForm({ ...editForm, expiryDate: e.target.value })}
                className="w-full min-h-[38px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Unit Cost (QAR)</label>
            <input
              type="number"
              step="0.01"
              disabled={editForm.isFoc}
              value={editForm.isFoc ? '0' : editForm.costPriceQar}
              onChange={(e) => setEditForm({ ...editForm, costPriceQar: e.target.value })}
              className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={editForm.isFoc}
              onChange={(e) => setEditForm({ ...editForm, isFoc: e.target.checked })}
            />
            <span>FOC (Zero Cost Batch)</span>
          </label>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setEditingBatch(null)}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </ResponsiveDialog>

      {/* Write-Off / Scrap Modal */}
      <ResponsiveDialog
        open={Boolean(scrapBatch)}
        onClose={() => setScrapBatch(null)}
        maxWidthClass="sm:max-w-md"
        icon={<AlertTriangle size={16} className="text-rose-600" />}
        title={`Mark Damaged / Write-Off ${scrapBatch?.batchNo || ''}`}
        subtitle={`${scrapBatch?.product || ''} · Available: ${scrapBatch?.stockQty || 0} pcs (removes from sellable stock into Damaged)`}
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={handleConfirmWriteOff} className="space-y-3 text-xs">
          {formError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-mono">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Write-Off Quantity *
              </label>
              <input
                type="number"
                min="1"
                max={scrapBatch?.stockQty || 1}
                required
                value={scrapForm.quantity}
                onChange={(e) => setScrapForm({ ...scrapForm, quantity: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Reason *</label>
              <select
                value={scrapForm.reason}
                onChange={(e) => setScrapForm({ ...scrapForm, reason: e.target.value })}
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                {WRITEOFF_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-mono">
            Estimated Cost Loss:{' '}
            <b>
              {formatQar(
                (parseInt(scrapForm.quantity || '0', 10) || 0) * (scrapBatch?.unitCostQar || 0)
              )}
            </b>{' '}
            (Recorded in InventoryWriteOff &amp; StockAdjustment)
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Audit Notes</label>
            <input
              type="text"
              value={scrapForm.notes}
              onChange={(e) => setScrapForm({ ...scrapForm, notes: e.target.value })}
              placeholder="Damaged blister, expired display box, etc."
              className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setScrapBatch(null)}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Writing Off...' : 'Confirm Write-Off'}
            </button>
          </div>
        </form>
      </ResponsiveDialog>
    </Shell>
  );
}
