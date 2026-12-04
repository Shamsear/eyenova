'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Eye,
  FileDown,
  FileText,
  Landmark,
  Package,
  PackageCheck,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Truck,
  Vault,
  Wallet,
} from 'lucide-react';
import { Shell } from '@/components/layout/shell';
import {
  buildPdfModelFromPo,
  buildPdfModelFromShipment,
  downloadPurchasePdf,
  downloadRtvPdf,
} from '@/lib/purchase-pdf';
import { formatQatarDate, formatQar } from '@/lib/utils';
import { useSessionStore } from '@/stores/session-store';
import { CreatePoModal } from '@/components/purchases/CreatePoModal';
import { ReceivePoModal } from '@/components/purchases/ReceivePoModal';
import { PoPaymentModal } from '@/components/purchases/PoPaymentModal';
import { DirectInboundModal } from '@/components/purchases/DirectInboundModal';
import { SupplierReturnModal } from '@/components/purchases/SupplierReturnModal';
import {
  VendorModal,
  ViewEditShipmentModal,
  ViewPoModal,
} from '@/components/purchases/ViewAndEditModals';
import { VendorDetailsModal } from '@/components/purchases/VendorDetailsModal';
import {
  LowStockItemDto,
  PurchaseOrderDto,
  PurchasesDashboardData,
  ShipmentDto,
  SupplierDto,
  SupplierReturnDto,
  getCreditTermBadgeClass,
  isProductAssociatedWithSupplier,
} from '@/components/purchases/types';

type TabKey = 'ORDERS' | 'SHIPMENTS' | 'REORDER' | 'RETURNS' | 'SUPPLIERS';
type PoFilterKey = 'ALL' | 'DRAFT' | 'ORDERED' | 'PARTIAL' | 'RECEIVED' | 'UNPAID';

export default function PurchasesPage() {
  const { user, isAdmin, isSuperAdmin } = useSessionStore();
  const canPayBank = isAdmin() || isSuperAdmin();
  const operatorName = user?.fullName || 'Admin';

  const [data, setData] = useState<PurchasesDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('ORDERS');
  const [poFilter, setPoFilter] = useState<PoFilterKey>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal states
  const [createPoOpen, setCreatePoOpen] = useState(false);
  const [editingPo, setEditingPo] = useState<PurchaseOrderDto | null>(null);
  const [prefillReorder, setPrefillReorder] = useState<{
    productId?: string;
    power?: string | null;
    supplierId?: string;
    costPriceQar?: number;
    suggestedQty?: number;
  } | null>(null);

  const [receivePoOpen, setReceivePoOpen] = useState(false);
  const [receivingPo, setReceivingPo] = useState<PurchaseOrderDto | null>(null);

  const [payPoOpen, setPayPoOpen] = useState(false);
  const [payingPo, setPayingPo] = useState<PurchaseOrderDto | null>(null);

  const [directInboundOpen, setDirectInboundOpen] = useState(false);

  const [viewPoOpen, setViewPoOpen] = useState(false);
  const [viewingPo, setViewingPo] = useState<PurchaseOrderDto | null>(null);

  const [viewShipOpen, setViewShipOpen] = useState(false);
  const [viewingShipment, setViewingShipment] = useState<ShipmentDto | null>(null);

  const [vendorModalOpen, setVendorModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierDto | null>(null);
  const [viewVendorId, setViewVendorId] = useState<string | null>(null);
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [rtvSupplierId, setRtvSupplierId] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/purchases', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to fetch purchases data');
      setData(json);
      setNowMs(Date.now());
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Could not load purchases data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/purchases', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to fetch purchases data');
        return json;
      })
      .then((json) => {
        if (active) {
          setData(json);
          setNowMs(Date.now());
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setBannerError(err instanceof Error ? err.message : 'Could not load purchases data.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const pendingReceivableOrders = useMemo(
    () =>
      (data?.orders || []).filter(
        (o) =>
          o.receivingStatus === 'ORDERED' ||
          o.receivingStatus === 'PARTIALLY_RECEIVED'
      ),
    [data]
  );

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.orders || []).filter((o) => {
      if (poFilter === 'DRAFT' && o.receivingStatus !== 'DRAFT') return false;
      if (poFilter === 'ORDERED' && o.receivingStatus !== 'ORDERED') return false;
      if (poFilter === 'PARTIAL' && o.receivingStatus !== 'PARTIALLY_RECEIVED') return false;
      if (poFilter === 'RECEIVED' && o.receivingStatus !== 'FULLY_RECEIVED') return false;
      if (poFilter === 'UNPAID' && o.paymentStatus === 'PAID') return false;
      if (!q) return true;
      return (
        o.poNumber.toLowerCase().includes(q) ||
        o.supplierName.toLowerCase().includes(q) ||
        (o.supplierInvoiceNumber || '').toLowerCase().includes(q) ||
        (o.brandSummary || '').toLowerCase().includes(q) ||
        o.items.some((i) => i.productTitle.toLowerCase().includes(q))
      );
    });
  }, [data, poFilter, searchQuery]);

  const filteredShipments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.shipments || []).filter((s) => {
      if (!q) return true;
      return (
        s.supplierName.toLowerCase().includes(q) ||
        (s.invoiceNumber || '').toLowerCase().includes(q) ||
        (s.linkedPoNumber || '').toLowerCase().includes(q) ||
        (s.notes || '').toLowerCase().includes(q) ||
        s.items.some(
          (it) =>
            it.productTitle.toLowerCase().includes(q) ||
            (it.batchNumber || '').toLowerCase().includes(q)
        )
      );
    });
  }, [data, searchQuery]);

  const filteredLowStock = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.lowStock || []).filter((l) => {
      if (!q) return true;
      return (
        l.titleEn.toLowerCase().includes(q) ||
        (l.sku || '').toLowerCase().includes(q) ||
        (l.brandName || '').toLowerCase().includes(q) ||
        (l.power || '').toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery]);

  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.suppliers || []).filter((s) => {
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.contactPerson || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery]);

  const filteredReturns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.supplierReturns || []).filter((r) => {
      if (!q) return true;
      return (
        r.returnNumber.toLowerCase().includes(q) ||
        r.supplierName.toLowerCase().includes(q) ||
        (r.poNumber || '').toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.items.some((i) => i.productTitle.toLowerCase().includes(q))
      );
    });
  }, [data, searchQuery]);

  const handleDeleteReturn = async (ret: SupplierReturnDto) => {
    setBannerError(null);
    setBannerSuccess(null);
    if (
      !window.confirm(
        `Delete & revert Supplier Return ${ret.returnNumber} (${formatQar(ret.totalAmountQar)})?\n\nThis will restore returned units back to inventory and reverse the supplier credit or safe/bank refund.`
      )
    ) {
      return;
    }
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELETE_SUPPLIER_RETURN', id: ret.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to delete Supplier Return');
      setBannerSuccess(`Reverted & deleted Supplier Return ${ret.returnNumber}.`);
      await loadData();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Cannot revert Supplier Return.');
    }
  };

  const handleDeletePo = async (po: PurchaseOrderDto) => {
    setBannerError(null);
    setBannerSuccess(null);
    if (!window.confirm(`Delete Purchase Order ${po.poNumber}? (Only allowed for unreceived & unpaid POs)`)) {
      return;
    }
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELETE_PO', poId: po.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to delete PO');
      setBannerSuccess(`Deleted PO ${po.poNumber}.`);
      await loadData();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Delete PO failed.');
    }
  };

  const handleDeleteSupplier = async (sup: SupplierDto) => {
    setBannerError(null);
    setBannerSuccess(null);
    if (!window.confirm(`Delete supplier '${sup.name}'?`)) return;
    try {
      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELETE_SUPPLIER', id: sup.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Cannot delete supplier.');
      setBannerSuccess(`Deleted supplier '${sup.name}'.`);
      await loadData();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Cannot delete supplier.');
    }
  };

  const handleQuickCreatePoFromLowStock = (item: LowStockItemDto) => {
    if (!data) return;
    const prod = data.products.find((p) => p.id === item.productId);
    const matchedSupplier = prod
      ? data.suppliers.find((s) => !s.isMultiBrand && isProductAssociatedWithSupplier(prod, s))
      : undefined;
    setEditingPo(null);
    setPrefillReorder({
      productId: item.productId,
      power: item.power,
      supplierId: matchedSupplier?.id || data.suppliers[0]?.id,
      costPriceQar: item.costPriceQar,
      suggestedQty: Math.max(1, (item.minStockAlert || 3) * 2 - item.currentStock),
    });
    setCreatePoOpen(true);
  };

  const handleQuickExportTopPdf = () => {
    if (!data) return;
    if (activeTab === 'ORDERS' && filteredOrders.length > 0) {
      downloadPurchasePdf(buildPdfModelFromPo(filteredOrders[0]), data.companyProfile);
    } else if (filteredShipments.length > 0) {
      downloadPurchasePdf(buildPdfModelFromShipment(filteredShipments[0]), data.companyProfile);
    }
  };

  const kpis = data?.kpis || {
    totalInventoryCostValue: 0,
    lowStockCount: 0,
    pendingPosCount: 0,
    totalUnpaidDebtQar: 0,
    shipmentsThisMonth: 0,
    totalSuppliers: 0,
    treasury: { safeCashQar: 0, bankBalanceQar: 0, drawerCashQar: 0, totalLiquidityQar: 0 },
  };

  const recStatusBadge = (st: PurchaseOrderDto['receivingStatus']) => {
    switch (st) {
      case 'FULLY_RECEIVED':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'PARTIALLY_RECEIVED':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'ORDERED':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'DRAFT':
        return 'bg-slate-100 text-slate-600 border-slate-200';
      default:
        return 'bg-rose-50 text-rose-700 border-rose-200';
    }
  };

  const payStatusBadge = (st: PurchaseOrderDto['paymentStatus']) => {
    switch (st) {
      case 'PAID':
        return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case 'PARTIALLY_PAID':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      default:
        return 'bg-rose-100 text-rose-700 border-rose-200';
    }
  };

  return (
    <Shell title="Purchases & Supply Chain" subtitle="Official POs, Batch Receiving, Reorder Radar & Vendor Ledger">
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* Top Action Bar matching Precision Optical Boutique Chrome */}
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
          <div>
            <h1 className="text-sm font-bold text-[#0B1220] tracking-tight">Procurement &amp; Stock Receiving Hub</h1>
            <p className="text-xs text-slate-500">
              Synchronized with EyeNova Desktop POS — batch/lot tracking, FOC splitting, &amp; Treasury settlement
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingSupplier(null);
                setVendorModalOpen(true);
              }}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-slate-700 rounded-lg flex items-center gap-1.5 cursor-pointer transition"
            >
              <Building2 className="w-3.5 h-3.5 text-slate-600" /> Vendor
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingPo(null);
                setPrefillReorder(null);
                setCreatePoOpen(true);
              }}
              className="px-3 py-1.5 text-xs font-bold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg flex items-center gap-1.5 cursor-pointer transition shadow-2xs"
            >
              <Plus className="w-3.5 h-3.5" /> Create PO
            </button>
            <button
              type="button"
              onClick={() => setDirectInboundOpen(true)}
              className="px-3 py-1.5 text-xs font-semibold bg-[#0B1220] hover:bg-[#131C2E] text-white rounded-lg flex items-center gap-1.5 cursor-pointer transition"
            >
              <PackagePlus className="w-3.5 h-3.5" /> Direct In
            </button>
            <button
              type="button"
              onClick={() => {
                setRtvSupplierId(null);
                setReturnModalOpen(true);
              }}
              className="px-3 py-1.5 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg flex items-center gap-1.5 cursor-pointer transition"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Return (RTV)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('REORDER')}
              className="px-3 py-1.5 text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg flex items-center gap-1.5 cursor-pointer transition"
            >
              <AlertTriangle className="w-3.5 h-3.5" /> Reorder ({kpis.lowStockCount})
            </button>
            <button
              type="button"
              onClick={handleQuickExportTopPdf}
              title="Export latest visible document PDF"
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] text-slate-700 rounded-lg flex items-center gap-1.5 cursor-pointer transition"
            >
              <FileDown className="w-3.5 h-3.5 text-[#1D4ED8]" /> PDF
            </button>
            <button
              type="button"
              onClick={loadData}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-slate-700 rounded-lg flex items-center gap-1.5 cursor-pointer transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            {pendingReceivableOrders.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setReceivingPo(pendingReceivableOrders[0]);
                  setReceivePoOpen(true);
                }}
                className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg flex items-center gap-1.5 shadow-xs cursor-pointer transition"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Receive PO ({pendingReceivableOrders.length})
              </button>
            )}
          </div>
        </div>

        {/* Alerts */}
        {bannerError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{bannerError}</span>
            </div>
            <button type="button" onClick={() => setBannerError(null)} className="text-rose-500 font-bold cursor-pointer">
              Dismiss
            </button>
          </div>
        )}
        {bannerSuccess && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{bannerSuccess}</span>
            </div>
            <button type="button" onClick={() => setBannerSuccess(null)} className="text-emerald-600 font-bold cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Cards Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-500 font-mono">
              <span>Inventory Valuation</span>
              <Package className="w-4 h-4 text-[#1D4ED8]" />
            </div>
            <div className="text-xl font-bold font-mono text-[#0B1220] mt-1 tabular-nums">
              {formatQar(kpis.totalInventoryCostValue)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {data?.products.length ?? 0} Active Catalog Items · {kpis.shipmentsThisMonth} Shipments/mo
            </div>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-500 font-mono">
              <span>Low Stock Alerts</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-xl font-bold font-mono text-amber-600 mt-1 tabular-nums">{kpis.lowStockCount}</div>
            <div className="text-[11px] text-slate-500 mt-1">
              Per-power batch &amp; catalog reorder radar
            </div>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-500 font-mono">
              <span>Open Orders &amp; Payables</span>
              <ClipboardList className="w-4 h-4 text-[#1D4ED8]" />
            </div>
            <div className="text-xl font-bold font-mono text-rose-600 mt-1 tabular-nums">
              {formatQar(kpis.totalUnpaidDebtQar)}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {kpis.pendingPosCount} Pending Receiving · {kpis.totalSuppliers} Registered Vendors
            </div>
          </div>

          {/* 3-Bucket Treasury Liquidity Card */}
          <div className="bg-[#0B1220] text-white border border-[#1E293B] rounded-xl p-4 shadow-xs">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-400 font-mono">
              <span>Treasury Liquidity</span>
              <Wallet className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="grid grid-cols-3 gap-2 mt-2 text-xs">
              <div className="bg-[#131C2E] border border-[#1E293B] rounded-lg p-1.5">
                <div className="text-[9px] text-blue-300 font-bold flex items-center gap-1">
                  <Landmark className="w-2.5 h-2.5" /> BANK
                </div>
                <div className="font-mono font-bold text-[11px] mt-0.5 truncate tabular-nums">
                  {kpis.treasury.bankBalanceQar.toFixed(2)}
                </div>
              </div>
              <div className="bg-[#131C2E] border border-[#1E293B] rounded-lg p-1.5">
                <div className="text-[9px] text-emerald-300 font-bold flex items-center gap-1">
                  <Vault className="w-2.5 h-2.5" /> SAFE
                </div>
                <div className="font-mono font-bold text-[11px] mt-0.5 truncate tabular-nums">
                  {kpis.treasury.safeCashQar.toFixed(2)}
                </div>
              </div>
              <div className="bg-[#131C2E] border border-[#1E293B] rounded-lg p-1.5">
                <div className="text-[9px] text-amber-300 font-bold flex items-center gap-1">
                  <Banknote className="w-2.5 h-2.5" /> TILL
                </div>
                <div className="font-mono font-bold text-[11px] mt-0.5 truncate tabular-nums">
                  {kpis.treasury.drawerCashQar.toFixed(2)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Tabs & Search Filter Bar */}
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ORDERS', `Purchase Orders (${data?.orders.length ?? 0})`, FileText],
                ['SHIPMENTS', `Inbound Shipments (${data?.shipments.length ?? 0})`, Truck],
                ['REORDER', `Reorder Radar (${kpis.lowStockCount})`, AlertTriangle],
                ['RETURNS', `Returns / RTV (${data?.supplierReturns?.length ?? 0})`, RotateCcw],
                ['SUPPLIERS', `Vendors (${kpis.totalSuppliers})`, Building2],
              ] as [TabKey, string, React.ElementType][]
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === key
                    ? 'bg-[#0B1220] text-white shadow-xs'
                    : 'bg-[#F8FAFC] text-slate-600 border border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'ORDERS' && (
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ['ALL', 'All'],
                    ['DRAFT', 'Draft'],
                    ['ORDERED', 'Ordered'],
                    ['PARTIAL', 'Partial'],
                    ['RECEIVED', 'Received'],
                    ['UNPAID', 'Unpaid'],
                  ] as [PoFilterKey, string][]
                ).map(([fk, fl]) => (
                  <button
                    key={fk}
                    type="button"
                    onClick={() => setPoFilter(fk)}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border cursor-pointer transition ${
                      poFilter === fk
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {fl}
                  </button>
                ))}
              </div>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search PO #, vendor, lot, item..."
                className="pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg w-60 focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>
        </div>

        {/* Main Tab Views */}
        {activeTab === 'ORDERS' && (
          <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-2xs overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase font-mono text-slate-500 border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-left">PO # / Date</th>
                  <th className="px-4 py-3 text-left">Supplier / Brand</th>
                  <th className="px-4 py-3 text-left">Invoice / Delivery</th>
                  <th className="px-4 py-3 text-center">Receiving</th>
                  <th className="px-4 py-3 text-center">Payment</th>
                  <th className="px-4 py-3 text-right">Paid / Total QAR</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      No Purchase Orders match your current filter.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((po) => {
                    const dueMs = po.paymentDueDate ? new Date(po.paymentDueDate).getTime() : null;
                    const isOverdue =
                      dueMs !== null && dueMs < nowMs && po.paymentStatus !== 'PAID';
                    const recUnits = po.items.reduce((s, i) => s + i.receivedQuantity, 0);
                    const ordUnits = po.items.reduce((s, i) => s + i.orderedQuantity, 0);
                    const canDelete =
                      recUnits === 0 &&
                      po.paidAmountQar <= 0.01 &&
                      po.payments.length === 0;

                    return (
                      <tr key={po.id} className="hover:bg-[#EFF6FF]/65 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-bold font-mono text-[#0B1220]">{po.poNumber}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatQatarDate(po.orderDate)} | {po.createdByName}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0B1220]">{po.supplierName}</div>
                          <div className="text-[11px] text-slate-500">
                            {po.brandSummary} ({po.items.length} lines, {ordUnits} units)
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          <div>{po.supplierInvoiceNumber || '—'}</div>
                          {po.deliveredByName && (
                            <div className="text-[11px] text-slate-400">
                              Rep: {po.deliveredByName}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded-full border ${recStatusBadge(
                              po.receivingStatus
                            )}`}
                          >
                            {po.receivingStatus}
                          </span>
                          <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                            {recUnits}/{ordUnits} u
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded-full border ${payStatusBadge(
                              po.paymentStatus
                            )}`}
                          >
                            {po.paymentStatus}
                          </span>
                          {po.paymentDueDate && po.paymentStatus !== 'PAID' && (
                            <div
                              className={`text-[10px] mt-0.5 ${
                                isOverdue ? 'text-rose-600 font-bold' : 'text-slate-500'
                              }`}
                            >
                              {isOverdue ? 'OVERDUE ' : 'Due: '}
                              {formatQatarDate(po.paymentDueDate)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <div className="font-bold text-[#0B1220]">
                            {formatQar(po.totalAmountQar)}
                          </div>
                          <div className="text-[11px] text-emerald-700 font-semibold">
                            Paid: {po.paidAmountQar.toFixed(2)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1 flex-wrap justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setViewingPo(po);
                                setViewPoOpen(true);
                              }}
                              title="View details"
                              className="p-1.5 text-slate-500 hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-lg cursor-pointer transition"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPo(po);
                                setPrefillReorder(null);
                                setCreatePoOpen(true);
                              }}
                              className="px-2 py-1 text-[11px] font-semibold bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-slate-700 rounded-lg cursor-pointer"
                            >
                              Edit
                            </button>
                            {po.receivingStatus !== 'FULLY_RECEIVED' &&
                              po.receivingStatus !== 'CANCELLED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReceivingPo(po);
                                    setReceivePoOpen(true);
                                  }}
                                  className="px-2.5 py-1 text-[11px] font-bold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg cursor-pointer"
                                >
                                  Receive
                                </button>
                              )}
                            {po.receivingStatus !== 'CANCELLED' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPayingPo(po);
                                  setPayPoOpen(true);
                                }}
                                className="px-2.5 py-1 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
                              >
                                {po.paymentStatus === 'PAID' ? 'Settle/Hist' : 'Pay'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                downloadPurchasePdf(buildPdfModelFromPo(po), data?.companyProfile)
                              }
                              className="px-2 py-1 text-[11px] font-semibold bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg cursor-pointer"
                            >
                              PDF
                            </button>
                            {canDelete && canPayBank && (
                              <button
                                type="button"
                                onClick={() => handleDeletePo(po)}
                                title="Delete untouched PO (Admin)"
                                className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'SHIPMENTS' && (
          <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-2xs overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[10px] font-bold font-mono uppercase text-slate-500 border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-left">Invoice / Ref</th>
                  <th className="px-4 py-3 text-left">Supplier / Rep</th>
                  <th className="px-4 py-3 text-left">Linked PO / Notes</th>
                  <th className="px-4 py-3 text-center">Units</th>
                  <th className="px-4 py-3 text-right">Total Cost</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredShipments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      No inbound shipments found.
                    </td>
                  </tr>
                ) : (
                  filteredShipments.map((s) => (
                    <tr key={s.id} className="hover:bg-[#EFF6FF]/65 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-bold font-mono text-[#0B1220]">
                          {s.invoiceNumber || `REC-${s.id.slice(0, 8).toUpperCase()}`}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatQatarDate(s.receivedAt)} | {s.operatorName}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0B1220]">{s.supplierName}</div>
                        {s.deliveredByName && (
                          <div className="text-[11px] text-slate-500">
                            Rep: {s.deliveredByName} {s.supplierRepContact ? `(${s.supplierRepContact})` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 max-w-xs">
                        {s.linkedPoNumber && (
                          <span className="inline-block mr-1.5 px-2 py-0.5 text-[10px] font-bold font-mono bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] rounded">
                            {s.linkedPoNumber}
                          </span>
                        )}
                        <span className="text-[11px] truncate">{s.notes || '—'}</span>
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-[#0B1220]">
                        {s.itemsCount} ({s.items.length} lines)
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-[#0B1220] tabular-nums">
                        {formatQar(s.totalCostQar)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setViewingShipment(s);
                              setViewShipOpen(true);
                            }}
                            className="px-2.5 py-1 text-[11px] font-bold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] hover:bg-[#DBEAFE] rounded-lg flex items-center gap-1 cursor-pointer"
                          >
                            <PackageCheck className="w-3.5 h-3.5" /> Inspect / Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadPurchasePdf(
                                buildPdfModelFromShipment(s),
                                data?.companyProfile
                              )
                            }
                            className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg cursor-pointer"
                          >
                            PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'REORDER' && (
          <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-2xs overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[10px] font-bold font-mono uppercase text-slate-500 border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-left">Product / Brand</th>
                  <th className="px-4 py-3 text-left">SKU</th>
                  <th className="px-4 py-3 text-left">Power</th>
                  <th className="px-4 py-3 text-center">Current Stock</th>
                  <th className="px-4 py-3 text-center">Min Alert</th>
                  <th className="px-4 py-3 text-center">Suggested Order</th>
                  <th className="px-4 py-3 text-right">Cost Price</th>
                  <th className="px-4 py-3 text-right">Quick Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredLowStock.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                      All active items and optical power tiers are above alert thresholds.
                    </td>
                  </tr>
                ) : (
                  filteredLowStock.map((item, idx) => (
                    <tr key={`${item.productId}-${item.power || 'std'}-${idx}`} className="hover:bg-[#EFF6FF]/65 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0B1220]">{item.titleEn}</div>
                        <div className="text-[11px] text-slate-500">{item.brandName || '—'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600">{item.sku || '—'}</td>
                      <td className="px-4 py-3 font-mono font-bold text-[#1D4ED8]">
                        {item.power || 'Standard'}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full font-mono font-bold text-[11px] ${
                            item.currentStock <= 0
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {item.currentStock}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center font-mono text-slate-500">
                        {item.minStockAlert}
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-[#1D4ED8]">
                        +{Math.max(1, (item.minStockAlert || 3) * 2 - item.currentStock)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatQar(item.costPriceQar)}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleQuickCreatePoFromLowStock(item)}
                          className="px-3 py-1 text-[11px] font-bold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg cursor-pointer"
                        >
                          Create PO
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'RETURNS' && (
          <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-2xs overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[10px] font-bold font-mono uppercase text-slate-500 border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-left">Debit Note # / Date</th>
                  <th className="px-4 py-3 text-left">Supplier / PO #</th>
                  <th className="px-4 py-3 text-left">Reason / Items</th>
                  <th className="px-4 py-3 text-center">Refund Settlement</th>
                  <th className="px-4 py-3 text-right">Total Value</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredReturns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      No vendor return notes (RTV) found.
                    </td>
                  </tr>
                ) : (
                  filteredReturns.map((ret) => (
                    <tr key={ret.id} className="hover:bg-[#EFF6FF]/65 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-bold font-mono text-rose-700">{ret.returnNumber}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatQatarDate(ret.returnDate)} | {ret.operatorName}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0B1220]">{ret.supplierName}</div>
                        {ret.poNumber && (
                          <div className="text-[11px] font-mono text-[#1D4ED8]">{ret.poNumber}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 max-w-xs">
                        <div className="font-semibold text-[#0B1220]">{ret.reason.replace(/_/g, ' ')}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {ret.items.map((it) => `${it.productTitle} x${it.quantity}`).join(', ')}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded-full border ${
                            ret.refundDestination === 'SUPPLIER_CREDIT'
                              ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                              : ret.refundDestination === 'CASH_SAFE'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : ret.refundDestination === 'NO_REFUND'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-sky-50 text-sky-700 border-sky-200'
                          }`}
                        >
                          {ret.refundDestination === 'NO_REFUND'
                            ? 'WITHOUT REFUND'
                            : ret.refundDestination.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-rose-700 tabular-nums">
                        <div>{formatQar(ret.totalAmountQar)}</div>
                        {Number(ret.lossAmountQar || 0) > 0.005 && (
                          <div className="text-[10px] font-semibold text-rose-600">
                            Loss: -{formatQar(Number(ret.lossAmountQar || 0))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => downloadRtvPdf(ret, data?.companyProfile)}
                            className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg cursor-pointer"
                          >
                            Debit Note PDF
                          </button>
                          {canPayBank && (
                            <button
                              type="button"
                              onClick={() => handleDeleteReturn(ret)}
                              className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer"
                              title="Delete & revert vendor return (Admin)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'SUPPLIERS' && (
          <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-2xs overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[10px] font-bold font-mono uppercase text-slate-500 border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-left">Supplier / Brand</th>
                  <th className="px-4 py-3 text-left">Contact</th>
                  <th className="px-4 py-3 text-center">Terms / Currency</th>
                  <th className="px-4 py-3 text-right">Advance Credit</th>
                  <th className="px-4 py-3 text-right">Total Spend (Shipments)</th>
                  <th className="px-4 py-3 text-right">Unpaid Balance</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredSuppliers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                      No suppliers match your search.
                    </td>
                  </tr>
                ) : (
                  filteredSuppliers.map((sup) => (
                    <tr
                      key={sup.id}
                      onClick={() => setViewVendorId(sup.id)}
                      className="hover:bg-[#EFF6FF]/65 transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#0B1220] flex items-center gap-1.5">
                          <span className="hover:text-[#1D4ED8] hover:underline">{sup.name}</span>
                          {sup.isMultiBrand && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] rounded">
                              Multi-Brand
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {sup.poCount} PO(s) | {sup.shipmentCount} Shipment(s)
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div>{sup.contactPerson || '—'}</div>
                        <div className="text-[11px] text-slate-400">{sup.phone || sup.email || ''}</div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded border ${getCreditTermBadgeClass(
                            sup.creditTerms
                          )}`}
                        >
                          {sup.creditTerms}
                        </span>
                        <div className="text-[10px] text-slate-500 mt-0.5">{sup.currency}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {formatQar(sup.advanceCreditBalanceQar)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-[#0B1220] tabular-nums">
                        {formatQar(sup.totalSpendQar)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-rose-600 tabular-nums">
                        {formatQar(sup.unpaidBalanceQar)}
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setViewVendorId(sup.id)}
                            className="p-1.5 text-slate-600 hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-lg cursor-pointer"
                            title="View full vendor orders, pending payments & history"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRtvSupplierId(sup.id);
                              setReturnModalOpen(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                            title="Return goods (RTV) to vendor"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSupplier(sup);
                              setVendorModalOpen(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-lg cursor-pointer"
                            title="Edit vendor"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {canPayBank && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSupplier(sup)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                              title="Delete vendor (Admin)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modals (conditionally mounted with keys so state initializes cleanly per target) */}
      {createPoOpen && (
        <CreatePoModal
          key={`cpo-${editingPo?.id || prefillReorder?.productId || prefillReorder?.supplierId || 'new'}`}
          open={createPoOpen}
          editingPo={editingPo}
          prefillReorder={prefillReorder}
          suppliers={data?.suppliers || []}
          products={data?.products || []}
          operatorName={operatorName}
          onClose={() => setCreatePoOpen(false)}
          onSaved={loadData}
        />
      )}

      {receivePoOpen && receivingPo && (
        <ReceivePoModal
          key={`rpo-${receivingPo.id}`}
          open={receivePoOpen}
          po={receivingPo}
          pendingOrders={pendingReceivableOrders}
          supplyContacts={data?.supplyContacts || []}
          treasury={kpis.treasury}
          openShifts={data?.openShifts || []}
          canPayBank={canPayBank}
          operatorName={operatorName}
          companyProfile={data?.companyProfile || null}
          onSelectPo={(po) => setReceivingPo(po)}
          onClose={() => setReceivePoOpen(false)}
          onSaved={loadData}
        />
      )}

      {payPoOpen && payingPo && (
        <PoPaymentModal
          key={`ppo-${payingPo.id}`}
          open={payPoOpen}
          po={payingPo}
          treasury={kpis.treasury}
          openShifts={data?.openShifts || []}
          canPayBank={canPayBank}
          operatorName={operatorName}
          onClose={() => setPayPoOpen(false)}
          onSaved={loadData}
        />
      )}

      {directInboundOpen && (
        <DirectInboundModal
          key="dir-inbound"
          open={directInboundOpen}
          suppliers={data?.suppliers || []}
          products={data?.products || []}
          supplyContacts={data?.supplyContacts || []}
          treasury={kpis.treasury}
          openShifts={data?.openShifts || []}
          canPayBank={canPayBank}
          operatorName={operatorName}
          onClose={() => setDirectInboundOpen(false)}
          onSaved={loadData}
        />
      )}

      {viewShipOpen && viewingShipment && (
        <ViewEditShipmentModal
          key={`ship-${viewingShipment.id}`}
          open={viewShipOpen}
          shipment={viewingShipment}
          companyProfile={data?.companyProfile || null}
          canDeleteShipment={canPayBank}
          onClose={() => setViewShipOpen(false)}
          onSaved={loadData}
        />
      )}

      {viewPoOpen && viewingPo && (
        <ViewPoModal
          open={viewPoOpen}
          po={viewingPo}
          companyProfile={data?.companyProfile || null}
          onClose={() => setViewPoOpen(false)}
          onEditPo={(po) => {
            setEditingPo(po);
            setPrefillReorder(null);
            setCreatePoOpen(true);
          }}
          onReceivePo={(po) => {
            setReceivingPo(po);
            setReceivePoOpen(true);
          }}
          onPayPo={(po) => {
            setPayingPo(po);
            setPayPoOpen(true);
          }}
        />
      )}

      {vendorModalOpen && (
        <VendorModal
          key={`ven-${editingSupplier?.id || 'new'}`}
          open={vendorModalOpen}
          editingSupplier={editingSupplier}
          onClose={() => setVendorModalOpen(false)}
          onSaved={loadData}
        />
      )}

      {viewVendorId && (
        <VendorDetailsModal
          key={`vendor-details-${viewVendorId}`}
          open={Boolean(viewVendorId)}
          supplier={data?.suppliers.find((s) => s.id === viewVendorId) || null}
          orders={data?.orders || []}
          payments={data?.payments || []}
          shipments={data?.shipments || []}
          supplierReturns={data?.supplierReturns || []}
          supplyContacts={data?.supplyContacts || []}
          onClose={() => setViewVendorId(null)}
          onPayPo={(po) => {
            setPayingPo(po);
            setPayPoOpen(true);
          }}
          onViewPo={(po) => {
            setViewingPo(po);
            setViewPoOpen(true);
          }}
          onPdfPo={(po) => downloadPurchasePdf(buildPdfModelFromPo(po), data?.companyProfile)}
          onCreatePo={(sid) => {
            setEditingPo(null);
            setPrefillReorder({ supplierId: sid });
            setCreatePoOpen(true);
          }}
          onReturnToVendor={(sid) => {
            setRtvSupplierId(sid);
            setReturnModalOpen(true);
          }}
          onEditVendor={(sup) => {
            setEditingSupplier(sup);
            setVendorModalOpen(true);
          }}
        />
      )}

      {returnModalOpen && (
        <SupplierReturnModal
          key={`rtv-${rtvSupplierId || 'new'}`}
          open={returnModalOpen}
          suppliers={data?.suppliers || []}
          orders={data?.orders || []}
          products={data?.products || []}
          damagedWriteOffs={data?.damagedWriteOffs || []}
          preselectedSupplierId={rtvSupplierId}
          operatorName={operatorName}
          onClose={() => setReturnModalOpen(false)}
          onSaved={loadData}
        />
      )}
    </Shell>
  );
}
