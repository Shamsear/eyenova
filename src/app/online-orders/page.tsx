'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Shell } from '@/components/layout/shell';
import { formatQar, formatQatarDateTime } from '@/lib/utils';
import { downloadReceiptPdf } from '@/lib/receipt-pdf';
import { downloadDeliveryNotePdf } from '@/lib/invoices-pdf';
import { buildWhatsAppOrderMessage, openWhatsAppChat } from '@/lib/whatsapp';
import { usePosStore } from '@/stores/pos-store';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable, Column } from '@/components/shared/data-table';
import { StatusIndicator, StatusVariant } from '@/components/shared/status-indicator';
import { DeliveryPaymentModal } from '@/components/orders/delivery-payment-modal';
import {
  Eye,
  Send,
  Loader2,
  CheckCircle2,
  Truck,
  Banknote,
  AlertTriangle,
  FileText,
  Download,
  MessageCircle,
  RotateCw,
} from 'lucide-react';
import { SlideOverDrawer } from '@/components/ui/slide-over-drawer';
import { KpiCard } from '@/components/ui/kpi-card';

interface OnlineOrderRow {
  id: string;
  orderNumber: string;
  orderSource: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  subtotalQar?: number;
  discountQar?: number;
  deliveryFeeQar?: number;
  totalQar: number;
  notes?: string | null;
  hasInventoryDeficit?: boolean;
  createdAt: string;
  trackingNumber?: string | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  invoiceStatus?: string | null;
  items: {
    id: string;
    productId: string;
    productTitle: string;
    specs: string;
    quantity: number;
    unitPrice: number;
    total: number;
    isBackorder?: boolean;
  }[];
}

const SOURCE_FILTERS = [
  { id: 'ALL', label: 'All Platforms' },
  { id: 'TALABAT', label: 'Talabat' },
  { id: 'SNOONU', label: 'Snoonu' },
  { id: 'RAFEEQ', label: 'Rafeeq' },
  { id: 'WEBSITE', label: 'Website' },
  { id: 'SHOPIFY_ONLINE', label: 'Shopify' },
  { id: 'WHATSAPP', label: 'WhatsApp' },
];

const FULFILLMENT_FILTERS = [
  { id: 'ALL', label: 'All Status' },
  { id: 'NEEDS_DISPATCH', label: 'Needs Dispatch' },
  { id: 'IN_DELIVERY', label: 'Out for Delivery' },
  { id: 'AWAITING_STOCK', label: 'Awaiting Stock' },
  { id: 'DELIVERED', label: 'Delivered' },
];

const COURIER_PRESETS = [
  'In-House Driver',
  'Snoonu Rider',
  'Talabat Rider',
  'Rafeeq Rider',
  'Aramex Express',
  'Qatar Post',
  'Customer Self-Pickup',
];

function orderStatusVariant(status: string, hasDeficit?: boolean): StatusVariant {
  if (hasDeficit || status.toUpperCase() === 'AWAITING_STOCK') return 'danger';
  switch (status.toUpperCase()) {
    case 'DISPATCHED':
    case 'OUT_FOR_DELIVERY':
    case 'DELIVERED':
    case 'COMPLETED':
      return 'success';
    case 'PENDING':
    case 'CONFIRMED':
    case 'READY_TO_DISPATCH':
    case 'PROCESSING':
      return 'warning';
    case 'CANCELLED':
    case 'REFUNDED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export default function OnlineOrdersPage() {
  const { showToast } = usePosStore();
  const [orders, setOrders] = useState<OnlineOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterSource, setFilterSource] = useState('ALL');
  const [filterFulfillment, setFilterFulfillment] = useState('ALL');
  const [selectedOrder, setSelectedOrder] = useState<OnlineOrderRow | null>(null);
  const [courierPreset, setCourierPreset] = useState('In-House Driver');
  const [dispatchTracking, setDispatchTracking] = useState('');
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState('');
  const [dispatchMessage, setDispatchMessage] = useState('');
  const [codOrder, setCodOrder] = useState<OnlineOrderRow | null>(null);

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/online-orders', { cache: 'no-store' });
      const data = await res.json();
      if (data.orders) setOrders(data.orders);
    } catch (err) {
      console.error('Error fetching online orders:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, []);

  const kpis = useMemo(() => {
    let needsDispatch = 0;
    let inDelivery = 0;
    let awaitingStock = 0;
    let unpaidCod = 0;
    let delivered = 0;
    for (const o of orders) {
      const st = (o.orderStatus || '').toUpperCase();
      if (o.hasInventoryDeficit || st === 'AWAITING_STOCK') awaitingStock++;
      else if (st === 'DELIVERED' || st === 'COMPLETED') delivered++;
      else if (st === 'OUT_FOR_DELIVERY' || st === 'DISPATCHED' || st === 'SHIPPED') inDelivery++;
      else if (!['CANCELLED', 'REFUNDED'].includes(st)) needsDispatch++;

      if (o.paymentStatus !== 'PAID' && o.paymentMethod === 'CASH_ON_DELIVERY') unpaidCod++;
    }
    return { needsDispatch, inDelivery, awaitingStock, unpaidCod, delivered };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (filterSource !== 'ALL' && o.orderSource !== filterSource) return false;
      if (filterFulfillment !== 'ALL') {
        const st = (o.orderStatus || '').toUpperCase();
        if (filterFulfillment === 'AWAITING_STOCK') {
          if (!o.hasInventoryDeficit && st !== 'AWAITING_STOCK') return false;
        } else if (filterFulfillment === 'DELIVERED') {
          if (st !== 'DELIVERED' && st !== 'COMPLETED') return false;
        } else if (filterFulfillment === 'IN_DELIVERY') {
          if (!['OUT_FOR_DELIVERY', 'DISPATCHED', 'SHIPPED'].includes(st)) return false;
        } else if (filterFulfillment === 'NEEDS_DISPATCH') {
          if (
            o.hasInventoryDeficit ||
            ['AWAITING_STOCK', 'OUT_FOR_DELIVERY', 'DISPATCHED', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED'].includes(st)
          ) {
            return false;
          }
        }
      }
      return true;
    });
  }, [orders, filterSource, filterFulfillment]);

  const runFulfillmentAction = async (act: 'DISPATCH' | 'DELIVER') => {
    if (!selectedOrder) return;
    setDispatching(true);
    setDispatchError('');
    setDispatchMessage('');
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: selectedOrder.id,
          action: act,
          courierName: courierPreset,
          trackingNumber: dispatchTracking.trim() || `QA-${Date.now().toString().slice(-6)}`,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        if (data.blocked) await fetchOrders();
        throw new Error(data.error || 'Fulfillment update failed');
      }

      setDispatchMessage(
        act === 'DELIVER'
          ? `Order #${selectedOrder.orderNumber} marked DELIVERED`
          : `Order #${selectedOrder.orderNumber} dispatched (${courierPreset})`
      );
      setTimeout(() => {
        setSelectedOrder(null);
        setDispatchMessage('');
        setDispatchTracking('');
        fetchOrders();
      }, 700);
    } catch (err: unknown) {
      setDispatchError(err instanceof Error ? err.message : 'Error updating order');
    } finally {
      setDispatching(false);
    }
  };

  const columns: Column<OnlineOrderRow>[] = [
    {
      key: 'orderNumber',
      header: 'Order #',
      render: (o) => (
        <span className="font-mono font-semibold text-[#0B1220] truncate block">
          {o.orderNumber}
        </span>
      ),
    },
    {
      key: 'orderSource',
      header: 'Platform',
      priority: 'standard',
      render: (o) => (
        <span className="font-mono text-[10px] text-slate-600 uppercase px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
          {o.orderSource}
        </span>
      ),
    },
    {
      key: 'customerName',
      header: 'Customer',
      render: (o) => (
        <div className="truncate">
          <span className="font-medium text-[#0B1220] truncate block leading-tight">{o.customerName}</span>
          <span className="text-[10px] text-slate-400 font-mono truncate block leading-tight">
            {o.customerPhone}
          </span>
        </div>
      ),
    },
    {
      key: 'createdAt',
      header: 'Date & Time',
      priority: 'standard',
      render: (o) => (
        <span className="font-mono text-[11px] text-slate-500 truncate block">
          {formatQatarDateTime(o.createdAt)}
        </span>
      ),
    },
    {
      key: 'totalQar',
      header: 'Total',
      align: 'right',
      render: (o) => (
        <span className="font-mono font-semibold text-[#0B1220] tabular-nums truncate block">
          {formatQar(o.totalQar)}
        </span>
      ),
    },
    {
      key: 'orderStatus',
      header: 'Fulfillment',
      render: (o) => (
        <StatusIndicator
          status={o.hasInventoryDeficit ? 'AWAITING_STOCK' : o.orderStatus}
          variant={orderStatusVariant(o.orderStatus, o.hasInventoryDeficit)}
        />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (o) => (
        <div className="flex items-center justify-end gap-1">
          {o.paymentStatus !== 'PAID' && o.paymentMethod === 'CASH_ON_DELIVERY' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCodOrder(o);
              }}
              className="px-2 h-7 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-mono font-semibold flex items-center gap-1 cursor-pointer"
              title="Collect Delivery Payment (COD)"
            >
              <Banknote size={11} /> Collect
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDispatchError('');
              setDispatchMessage('');
              setSelectedOrder(o);
            }}
            className="w-8 h-8 inline-flex items-center justify-center text-slate-500 hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition cursor-pointer"
            title="Fulfill / inspect order"
          >
            <Eye size={14} />
          </button>
        </div>
      ),
    },
  ];

  const isSelectedDone =
    selectedOrder && ['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED'].includes(selectedOrder.orderStatus.toUpperCase());
  const canCollectCod =
    selectedOrder &&
    selectedOrder.paymentStatus !== 'PAID' &&
    !['TALABAT', 'SNOONU', 'RAFEEQ'].includes((selectedOrder.orderSource || '').toUpperCase());

  return (
    <Shell
      title="Online Orders & Store Fulfillment"
      subtitle="E-Commerce, WhatsApp, Snoonu & Talabat Dispatch"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3">
          <KpiCard label="Needs Dispatch" value={kpis.needsDispatch} tone="amber" />
          <KpiCard label="Out for Delivery" value={kpis.inDelivery} tone="cobalt" />
          <KpiCard label="Awaiting Stock" value={kpis.awaitingStock} tone="rose" />
          <KpiCard label="Unpaid COD" value={kpis.unpaidCod} tone="amber" />
          <KpiCard label="Delivered" value={kpis.delivered} tone="emerald" />
        </div>

        <PageHeader
          title="Fulfillment Queue"
          subtitle={`${filteredOrders.length} Shown (${orders.length} Total)`}
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search order #, customer, or phone..."
          filters={SOURCE_FILTERS}
          activeFilter={filterSource}
          onFilterChange={setFilterSource}
          primaryAction={{
            label: 'Refresh Queue',
            icon: RotateCw,
            onClick: fetchOrders,
          }}
        />

        {/* Fulfillment Status Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px]">
          {FULFILLMENT_FILTERS.map((ff) => (
            <button
              key={ff.id}
              type="button"
              onClick={() => setFilterFulfillment(ff.id)}
              className={`h-7 px-2.5 rounded-lg border font-mono cursor-pointer shrink-0 transition ${
                filterFulfillment === ff.id
                  ? 'bg-[#0B1220] text-white border-[#0B1220]'
                  : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              {ff.label}
            </button>
          ))}
        </div>

        <DataTable
          data={filteredOrders}
          columns={columns}
          keyExtractor={(o) => o.id}
          loading={loading}
          searchQuery={search}
          searchFields={[
            (o) => o.orderNumber,
            (o) => o.customerName,
            (o) => o.customerPhone,
            (o) => o.orderSource,
          ]}
          pageSize={15}
          pageSizeOptions={[15, 25, 50, 100]}
          onRowClick={(o) => {
            setDispatchError('');
            setDispatchMessage('');
            setSelectedOrder(o);
          }}
          renderCard={(o) => (
            <>
              <div className="flex items-center justify-between gap-2 min-w-0 pb-1 border-b border-[#E2E8F0]">
                <span className="font-mono font-semibold text-xs text-[#0B1220] truncate">
                  {o.orderNumber}
                </span>
                <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 rounded bg-[#F8FAFC] text-slate-600 border border-[#E2E8F0] shrink-0">
                  {o.orderSource}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 min-w-0">
                <span className="truncate">{o.customerName}</span>
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  {formatQatarDateTime(o.createdAt)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E2E8F0] text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-semibold text-[#0B1220] tabular-nums">
                    {formatQar(o.totalQar)}
                  </span>
                  <StatusIndicator
                    status={o.hasInventoryDeficit ? 'AWAITING_STOCK' : o.orderStatus}
                    variant={orderStatusVariant(o.orderStatus, o.hasInventoryDeficit)}
                  />
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedOrder(o);
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-mono text-[11px] font-semibold cursor-pointer transition shrink-0"
                >
                  Inspect
                </button>
              </div>
            </>
          )}
        />
      </div>

      {/* Order Fulfillment Drawer */}
      <SlideOverDrawer
        open={!!selectedOrder}
        onClose={() => setSelectedOrder(null)}
        widthClass="sm:w-[520px]"
        title={selectedOrder ? `Order #${selectedOrder.orderNumber}` : ''}
        subtitle={
          selectedOrder
            ? `${selectedOrder.orderSource} • ${formatQatarDateTime(selectedOrder.createdAt)}`
            : undefined
        }
        badge={
          selectedOrder ? (
            <StatusIndicator
              status={selectedOrder.hasInventoryDeficit ? 'AWAITING_STOCK' : selectedOrder.orderStatus}
              variant={orderStatusVariant(selectedOrder.orderStatus, selectedOrder.hasInventoryDeficit)}
            />
          ) : undefined
        }
        footer={
          selectedOrder && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => downloadDeliveryNotePdf(selectedOrder)}
                  className="min-h-[38px] px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
                >
                  <FileText size={13} /> A4 Delivery
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadReceiptPdf({
                      invoiceNumber: selectedOrder.invoiceNumber || selectedOrder.orderNumber,
                      orderNumber: selectedOrder.orderNumber,
                      status: selectedOrder.paymentStatus,
                      date: new Date(selectedOrder.createdAt).toLocaleDateString('en-GB'),
                      time: new Date(selectedOrder.createdAt).toLocaleTimeString('en-US'),
                      storeNameEn: 'EyeNova Optical Trading',
                      storeNameAr: 'آي نوفا للتجارة البصرية',
                      addressEn: '02 Mall, Al Kheesa, Doha, Qatar',
                      addressAr: '',
                      phone: '+974 6633 7371',
                      crNumber: '',
                      vatNumber: '',
                      cashierName: 'Dispatch',
                      customerName: selectedOrder.customerName,
                      customerPhone: selectedOrder.customerPhone,
                      paymentMethod: selectedOrder.paymentMethod,
                      trackingNumber: selectedOrder.trackingNumber || undefined,
                      subtotal: selectedOrder.subtotalQar ?? selectedOrder.totalQar,
                      discount: selectedOrder.discountQar ?? 0,
                      taxRate: 0,
                      taxAmount: 0,
                      deliveryFee: selectedOrder.deliveryFeeQar ?? 0,
                      total: selectedOrder.totalQar,
                      items: selectedOrder.items.map((it) => ({
                        name: it.productTitle,
                        specs: it.specs,
                        quantity: it.quantity,
                        unitPrice: it.unitPrice,
                        total: it.total,
                      })),
                    })
                  }
                  className="min-h-[38px] px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Download size={13} /> 80mm
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ok = openWhatsAppChat(
                      selectedOrder.customerPhone,
                      buildWhatsAppOrderMessage({
                        invoiceNumber: selectedOrder.invoiceNumber || selectedOrder.orderNumber,
                        customerName: selectedOrder.customerName,
                        customerPhone: selectedOrder.customerPhone,
                        totalQar: selectedOrder.totalQar,
                        status: selectedOrder.orderStatus,
                        paymentMethod: selectedOrder.paymentMethod,
                        trackingNumber: selectedOrder.trackingNumber,
                        createdAt: selectedOrder.createdAt,
                        items: selectedOrder.items.map((i) => ({
                          productTitle: i.productTitle,
                          quantity: i.quantity,
                          unitPriceQar: i.unitPrice,
                          totalPriceQar: i.total,
                        })),
                      })
                    );
                    if (!ok) showToast('Phone Missing', 'Customer phone required for WhatsApp.', false);
                  }}
                  className="min-h-[38px] px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-medium flex items-center gap-1 cursor-pointer"
                >
                  <MessageCircle size={13} /> WhatsApp
                </button>
              </div>

              {!isSelectedDone && (
                <div className="flex items-center gap-1.5 ml-auto">
                  {canCollectCod && (
                    <button
                      type="button"
                      onClick={() => setCodOrder(selectedOrder)}
                      className="min-h-[40px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Banknote size={13} /> Collect &amp; Deliver
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => runFulfillmentAction('DISPATCH')}
                    disabled={dispatching}
                    className="min-h-[40px] px-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {dispatching ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                    Dispatch
                  </button>
                  <button
                    type="button"
                    onClick={() => runFulfillmentAction('DELIVER')}
                    disabled={dispatching}
                    className="min-h-[40px] px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Truck size={13} /> Mark Delivered
                  </button>
                </div>
              )}
            </div>
          )
        }
      >
        {selectedOrder && (
          <div className="space-y-3.5 text-xs">
            {(selectedOrder.hasInventoryDeficit || selectedOrder.orderStatus === 'AWAITING_STOCK') && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 flex items-start gap-2">
                <AlertTriangle size={15} className="text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Awaiting Stock Replenishment</div>
                  <p className="text-[11px] text-rose-700 mt-0.5">
                    One or more optical items lack shelf batch stock. Dispatch stays locked until stock is received in Purchases.
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 p-3 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0] text-[11px]">
              <div>
                <span className="text-slate-400 font-mono text-[9px] uppercase block">Platform &amp; Customer</span>
                <span className="font-semibold text-[#0B1220] truncate block mt-0.5">{selectedOrder.orderSource}</span>
                <span className="text-slate-700 truncate block">{selectedOrder.customerName}</span>
                <span className="text-slate-500 font-mono">{selectedOrder.customerPhone}</span>
              </div>
              <div>
                <span className="text-slate-400 font-mono text-[9px] uppercase block">Payment &amp; Total</span>
                <span className="font-semibold text-[#0B1220] truncate block mt-0.5">
                  {selectedOrder.paymentMethod} ({selectedOrder.paymentStatus})
                </span>
                <span className="font-mono font-bold text-[#1D4ED8] tabular-nums block text-sm mt-0.5">
                  {formatQar(selectedOrder.totalQar)}
                </span>
              </div>
            </div>

            <div className="border border-[#E2E8F0] rounded-lg overflow-hidden overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] font-mono text-[10px] text-slate-500 uppercase">
                  <tr>
                    <th className="p-2.5">Item &amp; Specs</th>
                    <th className="p-2.5 text-center">Qty</th>
                    <th className="p-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {(selectedOrder.items || []).map((it) => (
                    <tr key={it.id} className="h-9">
                      <td className="p-2.5">
                        <div className="font-medium text-[#0B1220] flex items-center gap-1.5">
                          <span>{it.productTitle}</span>
                          {it.isBackorder && (
                            <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-rose-100 text-rose-700">
                              BACKORDER
                            </span>
                          )}
                        </div>
                        {it.specs && <div className="text-[10px] font-mono text-slate-500">{it.specs}</div>}
                      </td>
                      <td className="p-2.5 text-center font-mono tabular-nums">{it.quantity}</td>
                      <td className="p-2.5 text-right font-mono font-semibold text-[#0B1220] tabular-nums">{formatQar(it.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!isSelectedDone && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
                    Courier Preset
                  </label>
                  <select
                    value={courierPreset}
                    onChange={(e) => setCourierPreset(e.target.value)}
                    className="w-full h-9 px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-xs text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                  >
                    {COURIER_PRESETS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
                    AWB / Rider Tracking #
                  </label>
                  <input
                    type="text"
                    value={dispatchTracking}
                    onChange={(e) => setDispatchTracking(e.target.value)}
                    placeholder="e.g. RIDER-8821"
                    className="w-full h-9 px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {dispatchError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900 flex items-center gap-2">
                <AlertTriangle size={14} className="text-rose-600 shrink-0" />
                <span>{dispatchError}</span>
              </div>
            )}

            {dispatchMessage && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                <span>{dispatchMessage}</span>
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>

      <DeliveryPaymentModal
        open={!!codOrder}
        onClose={() => setCodOrder(null)}
        order={
          codOrder
            ? {
                id: codOrder.id,
                orderNumber: codOrder.orderNumber,
                customerName: codOrder.customerName,
                customerPhone: codOrder.customerPhone,
                totalQar: codOrder.totalQar,
                trackingNumber: codOrder.trackingNumber,
              }
            : null
        }
        onSuccess={() => {
          showToast('Delivery Payment Collected', 'Order marked PAID & DELIVERED', true);
          setSelectedOrder(null);
          fetchOrders();
        }}
      />
    </Shell>
  );
}
