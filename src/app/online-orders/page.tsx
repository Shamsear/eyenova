'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Shell } from '@/components/layout/shell';
import { formatQar, formatQatarDateTime } from '@/lib/utils';
import { downloadReceiptPdf } from '@/lib/receipt-pdf';
import { downloadDeliveryNotePdf } from '@/lib/invoices-pdf';
import { buildWhatsAppOrderMessage, openWhatsAppChat } from '@/lib/whatsapp';
import { useSessionStore } from '@/stores/session-store';
import { usePosStore } from '@/stores/pos-store';
import { isAdminRole } from '@/lib/auth';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable, Column } from '@/components/shared/data-table';
import { StatusIndicator, StatusVariant } from '@/components/shared/status-indicator';
import { DeliveryPaymentModal } from '@/components/orders/delivery-payment-modal';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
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
  RotateCcw,
  Ban,
  ArrowLeftRight,
  CreditCard,
  Zap,
  Split,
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
  invoicePaidAt?: string | null;
  refundedAmountQar?: number;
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
    case 'RTO':
      return 'danger';
    default:
      return 'neutral';
  }
}

export default function OnlineOrdersPage() {
  const { showToast } = usePosStore();
  const { user } = useSessionStore();
  const userIsAdmin = isAdminRole(user?.role);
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

  // Return / Cancel / COD Refusal (RTO) modal state
  const [returnTarget, setReturnTarget] = useState<OnlineOrderRow | null>(null);
  const [returnMode, setReturnMode] = useState<'CANCEL_RETURN' | 'MARK_COD_REFUSED'>('CANCEL_RETURN');
  const [returnReason, setReturnReason] = useState('');
  const [returnRestock, setReturnRestock] = useState(true);
  const [returnCondition, setReturnCondition] = useState<'DAMAGED' | 'DEFECTIVE' | 'EXPIRED'>('DAMAGED');
  const [returnDestination, setReturnDestination] = useState<string>('');
  const [returnPin, setReturnPin] = useState('');
  const [returnError, setReturnError] = useState('');
  const [returning, setReturning] = useState(false);

  // Payment Switch (Card / Fawran <-> Cash on Delivery / Split / Platforms) modal state
  const [switchTarget, setSwitchTarget] = useState<OnlineOrderRow | null>(null);
  const [switchMethod, setSwitchMethod] = useState<
    'CARD' | 'FAWRAN' | 'CASH_ON_DELIVERY' | 'SPLIT' | 'TALABAT' | 'SNOONU' | 'RAFEEQ'
  >('CARD');
  const [switchSplitCash, setSwitchSplitCash] = useState('');
  const [switchRef, setSwitchRef] = useState('');
  const [switchNotes, setSwitchNotes] = useState('');
  const [switchError, setSwitchError] = useState('');
  const [switching, setSwitching] = useState(false);

  // Shopify live sync & discrepancy alerts
  const [shopifySyncing, setShopifySyncing] = useState(false);
  const [shopifyNotice, setShopifyNotice] = useState<string | null>(null);
  const [shopifyDiscrepancies, setShopifyDiscrepancies] = useState<
    Array<{ orderNumber: string; shopifyOrderId: string; type: string; detail: string }>
  >([]);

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

  const handleSyncShopify = async (force = true) => {
    setShopifySyncing(true);
    try {
      const res = await fetch('/api/online-orders/shopify-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json();
      if (Array.isArray(data.discrepancies)) {
        setShopifyDiscrepancies(data.discrepancies);
      }
      if (data.ok && !data.skipped) {
        if (force || data.importedCount > 0 || data.normalizedCount > 0) {
          setShopifyNotice(data.message || 'Shopify sync complete.');
        }
        if (data.importedCount > 0 || data.normalizedCount > 0 || force) {
          await fetchOrders();
        }
      } else if (!data.ok && force) {
        setShopifyNotice(`Shopify sync warning: ${data.message || 'Unable to reach Shopify API'}`);
      }
    } catch (err) {
      if (force) {
        setShopifyNotice(err instanceof Error ? err.message : 'Shopify sync error');
      }
    } finally {
      setShopifySyncing(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetch('/api/online-orders', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (active && data.orders) setOrders(data.orders);
      })
      .catch((err) => {
        console.error('Error fetching online orders:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    // Throttled Shopify backfill & discrepancy check on page open
    fetch('/api/online-orders/shopify-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: false }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        if (Array.isArray(data.discrepancies) && data.discrepancies.length > 0) {
          setShopifyDiscrepancies(data.discrepancies);
        }
        if (data.importedCount > 0 || data.normalizedCount > 0) {
          setShopifyNotice(data.message || 'Auto-synced missing Shopify orders.');
          return fetch('/api/online-orders', { cache: 'no-store' })
            .then((r) => r.json())
            .then((refreshed) => {
              if (active && refreshed.orders) setOrders(refreshed.orders);
            });
        }
      })
      .catch(() => {
        // non-fatal background check
      });

    return () => {
      active = false;
    };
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
      else if (!['CANCELLED', 'REFUNDED', 'RTO'].includes(st)) needsDispatch++;

      if (
        o.paymentStatus !== 'PAID' &&
        o.paymentMethod === 'CASH_ON_DELIVERY' &&
        !['CANCELLED', 'REFUNDED', 'RTO'].includes(st)
      )
        unpaidCod++;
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
            ['AWAITING_STOCK', 'OUT_FOR_DELIVERY', 'DISPATCHED', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'RTO'].includes(st)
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

  const openSwitchDialog = (order: OnlineOrderRow) => {
    const pmUp = (order.paymentMethod || '').toUpperCase();
    const isCod = ['CASH_ON_DELIVERY', 'COD', 'PAY_ON_DELIVERY', 'CASH'].includes(pmUp);
    const defaultTarget: 'CARD' | 'FAWRAN' | 'CASH_ON_DELIVERY' | 'SPLIT' | 'TALABAT' | 'SNOONU' | 'RAFEEQ' =
      ['TALABAT', 'SNOONU', 'RAFEEQ'].includes(pmUp)
        ? (pmUp as 'TALABAT' | 'SNOONU' | 'RAFEEQ')
        : isCod
        ? 'CARD'
        : 'CASH_ON_DELIVERY';
    setSwitchTarget(order);
    setSwitchMethod(defaultTarget);
    setSwitchSplitCash((Number(order.totalQar || 0) / 2).toFixed(2));
    setSwitchRef('');
    setSwitchNotes('');
    setSwitchError('');
  };

  const handleQuickDeliver = async (order: OnlineOrderRow) => {
    setDispatching(true);
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          action: 'DELIVER',
          courierName: 'In-House Driver',
          trackingNumber: order.trackingNumber || `DELIV-${Date.now().toString().slice(-5)}`,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Mark delivered failed');
      }
      showToast('Order Delivered', `#${order.orderNumber} marked DELIVERED`, true);
      await fetchOrders();
    } catch (err: unknown) {
      showToast('Delivery Update Failed', err instanceof Error ? err.message : 'Error', false);
    } finally {
      setDispatching(false);
    }
  };

  const handleConfirmSwitchPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!switchTarget) return;
    const tot = Number(switchTarget.totalQar || 0);
    const splitCashNum =
      switchMethod === 'SPLIT' ? Math.max(0, parseFloat(switchSplitCash) || tot / 2) : 0;
    const splitCardNum =
      switchMethod === 'SPLIT' ? Math.max(0, Math.round((tot - splitCashNum) * 100) / 100) : 0;

    if (switchMethod === 'SPLIT' && Math.abs(splitCashNum + splitCardNum - tot) > 0.05) {
      setSwitchError(`Split amounts must sum to ${formatQar(tot)}.`);
      return;
    }

    setSwitching(true);
    setSwitchError('');
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: switchTarget.id,
          action: 'SWITCH_PAYMENT',
          paymentMethod: switchMethod,
          splitCashAmount: switchMethod === 'SPLIT' ? splitCashNum : undefined,
          splitCardAmount: switchMethod === 'SPLIT' ? splitCardNum : undefined,
          paymentReference: switchRef.trim() || undefined,
          notes: switchNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to switch payment method');
      }
      showToast(
        'Payment Method Updated',
        `Order #${switchTarget.orderNumber} switched to ${switchMethod.replace(/_/g, ' ')}`,
        true
      );
      const updatedId = switchTarget.id;
      setSwitchTarget(null);
      await fetchOrders();
      if (selectedOrder?.id === updatedId) {
        setSelectedOrder((prev) =>
          prev && data.order
            ? {
                ...prev,
                paymentMethod: data.order.paymentMethod,
                paymentStatus: data.order.paymentStatus,
                paymentReference: data.order.paymentReference,
              }
            : prev
        );
      }
    } catch (err: unknown) {
      setSwitchError(err instanceof Error ? err.message : 'Payment switch failed');
    } finally {
      setSwitching(false);
    }
  };

  const openReturnDialog = (order: OnlineOrderRow, mode: 'CANCEL_RETURN' | 'MARK_COD_REFUSED') => {
    const src = (order.orderSource || '').toUpperCase();
    const isAgg = ['SNOONU', 'TALABAT', 'RAFEEQ'].includes(src);
    const isPaid = order.paymentStatus === 'PAID' || Boolean(order.invoicePaidAt);
    setReturnTarget(order);
    setReturnMode(mode);
    setReturnReason(mode === 'MARK_COD_REFUSED' ? 'Customer refused COD delivery (RTO)' : '');
    setReturnRestock(true);
    setReturnCondition('DAMAGED');
    setReturnDestination(!isPaid ? '' : isAgg ? 'AGGREGATOR_CLAWBACK' : 'BANK');
    setReturnPin('');
    setReturnError('');
  };

  const handleConfirmOrderReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    if (!userIsAdmin && !returnPin.trim()) {
      setReturnError('Manager / Admin PIN is required for staff operators.');
      return;
    }

    setReturning(true);
    setReturnError('');
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: returnTarget.id,
          action: returnMode,
          isCodRefusal: returnMode === 'MARK_COD_REFUSED',
          reason:
            returnReason.trim() ||
            (returnMode === 'MARK_COD_REFUSED' ? 'COD_REFUSED_RTO' : 'ONLINE_RETURN'),
          restockToInventory: returnRestock,
          condition: returnRestock ? 'RESTOCKED' : returnCondition,
          refundDestination: returnDestination || undefined,
          managerPin: returnPin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to process order cancellation/return');
      }

      const cn = data.creditNoteNo ? ` (${data.creditNoteNo})` : '';
      const shNote = data.shopifySync?.attempted
        ? data.shopifySync.synced
          ? ' Updated in Shopify.'
          : ` (Shopify warning: ${data.shopifySync.message || 'sync failed'})`
        : '';
      showToast(
        returnMode === 'MARK_COD_REFUSED' ? 'Marked COD Refused (RTO)' : 'Order Cancelled / Returned',
        `Order #${returnTarget.orderNumber} updated${cn}.${shNote}`,
        true
      );
      setReturnTarget(null);
      setSelectedOrder(null);
      fetchOrders();
    } catch (err: unknown) {
      setReturnError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setReturning(false);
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
          {!['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'RTO'].includes((o.orderStatus || '').toUpperCase()) &&
            !o.hasInventoryDeficit &&
            o.orderStatus.toUpperCase() !== 'AWAITING_STOCK' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleQuickDeliver(o);
                }}
                disabled={dispatching}
                className="px-2 h-7 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                title="Mark Delivered"
              >
                <Truck size={11} /> Deliver
              </button>
            )}
          {!['CANCELLED', 'REFUNDED', 'RTO'].includes((o.orderStatus || '').toUpperCase()) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openSwitchDialog(o);
              }}
              className="px-2 h-7 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#EFF6FF] hover:border-[#BFDBFE] text-[#1D4ED8] text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
              title="Change Payment Method (Card / Fawran / COD)"
            >
              <ArrowLeftRight size={11} /> Switch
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
    selectedOrder &&
    ['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'RTO'].includes(
      selectedOrder.orderStatus.toUpperCase()
    );
  const isSelectedCancelledOrReturned =
    selectedOrder &&
    ['CANCELLED', 'REFUNDED', 'RTO'].includes(selectedOrder.orderStatus.toUpperCase());
  const canCollectCod =
    selectedOrder &&
    !isSelectedCancelledOrReturned &&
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
          secondaryAction={{
            label: shopifySyncing ? 'Syncing Shopify...' : 'Sync Shopify',
            icon: Zap,
            onClick: () => handleSyncShopify(true),
          }}
          primaryAction={{
            label: 'Refresh Queue',
            icon: RotateCw,
            onClick: fetchOrders,
          }}
        />

        {(shopifyNotice || shopifyDiscrepancies.length > 0) && (
          <div className="space-y-1.5">
            {shopifyNotice && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                  <span className="truncate font-medium">{shopifyNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShopifyNotice(null)}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}
            {shopifyDiscrepancies.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle size={14} className="shrink-0 text-amber-600" />
                  <span>Shopify Discrepancies Detected ({shopifyDiscrepancies.length})</span>
                </div>
                <ul className="mt-1 space-y-0.5 pl-5 list-disc font-mono text-[11px]">
                  {shopifyDiscrepancies.map((d) => (
                    <li key={`${d.shopifyOrderId}-${d.type}`}>
                      <span className="font-semibold">{d.orderNumber}</span> [{d.type}]: {d.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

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

              <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                {!isSelectedCancelledOrReturned && (
                  <>
                    <button
                      type="button"
                      onClick={() => openSwitchDialog(selectedOrder)}
                      disabled={dispatching}
                      className="min-h-[38px] px-2.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                      title="Switch Payment (Card / Fawran ↔ Cash on Delivery)"
                    >
                      <ArrowLeftRight size={13} /> Change Payment
                    </button>
                    {selectedOrder.paymentStatus !== 'PAID' &&
                      !['SNOONU', 'TALABAT', 'RAFEEQ'].includes(
                        (selectedOrder.orderSource || '').toUpperCase()
                      ) && (
                        <button
                          type="button"
                          onClick={() => openReturnDialog(selectedOrder, 'MARK_COD_REFUSED')}
                          disabled={dispatching}
                          className="min-h-[38px] px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                        >
                          <Ban size={13} /> COD Refused (RTO)
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => openReturnDialog(selectedOrder, 'CANCEL_RETURN')}
                      disabled={dispatching}
                      className="min-h-[38px] px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                    >
                      <RotateCcw size={13} /> Cancel / Return
                    </button>
                  </>
                )}

                {!isSelectedDone && (
                  <>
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
                  </>
                )}
              </div>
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
          showToast(
            'Delivery Payment Collected',
            'Marked DELIVERED (Card/Fawran added to Bank; Cash stays Pending Bank Settlement)',
            true
          );
          setSelectedOrder(null);
          fetchOrders();
        }}
      />

      {/* Online Order Cancel / Return / COD Refusal (RTO) Dialog */}
      <ResponsiveDialog
        open={!!returnTarget}
        onClose={() => !returning && setReturnTarget(null)}
        title={
          returnMode === 'MARK_COD_REFUSED'
            ? 'Mark COD Delivery Refused (RTO)'
            : 'Cancel / Return Online Order'
        }
        subtitle={
          returnTarget
            ? `#${returnTarget.orderNumber} • ${returnTarget.orderSource} • ${formatQar(returnTarget.totalQar)}`
            : undefined
        }
        icon={
          returnMode === 'MARK_COD_REFUSED' ? (
            <Ban size={15} className="text-amber-600" />
          ) : (
            <RotateCcw size={15} className="text-rose-600" />
          )
        }
        maxWidthClass="sm:max-w-md"
        bodyClassName="p-4 text-xs"
      >
        {returnTarget && (
          <form onSubmit={handleConfirmOrderReturn} className="space-y-3">
            {returnMode === 'MARK_COD_REFUSED' && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
                Recording COD Refusal (RTO) increments this customer&apos;s refusal counter and automatically flags COD blocking after 2 refusals.
              </div>
            )}

            <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-[#0B1220]">
                <input
                  type="checkbox"
                  checked={returnRestock}
                  onChange={(e) => setReturnRestock(e.target.checked)}
                  className="w-4 h-4 rounded border-[#CBD5E1] text-[#1D4ED8]"
                />
                <span>Restock returned units to sellable FEFO batch inventory</span>
              </label>

              {!returnRestock && (
                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                    Non-Restock Write-Off Reason
                  </label>
                  <select
                    value={returnCondition}
                    onChange={(e) =>
                      setReturnCondition(e.target.value as 'DAMAGED' | 'DEFECTIVE' | 'EXPIRED')
                    }
                    className="w-full h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-lg text-xs text-[#0B1220]"
                  >
                    <option value="DAMAGED">Damaged in Transit / Customer Opened</option>
                    <option value="DEFECTIVE">Manufacturing Defect</option>
                    <option value="EXPIRED">Expired Box / Lot</option>
                  </select>
                </div>
              )}
            </div>

            {returnTarget.paymentStatus === 'PAID' || returnTarget.invoicePaidAt ? (
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                  Refund Settlement Destination
                </label>
                <select
                  value={returnDestination}
                  onChange={(e) => setReturnDestination(e.target.value)}
                  className="w-full h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-lg text-xs font-medium text-[#0B1220]"
                >
                  {['SNOONU', 'TALABAT', 'RAFEEQ'].includes(
                    (returnTarget.orderSource || '').toUpperCase()
                  ) && (
                    <option value="AGGREGATOR_CLAWBACK">
                      Aggregator Statement Clawback (Deduct on Next Payout)
                    </option>
                  )}
                  <option value="BANK">Bank Transfer / Card Reversal</option>
                  <option value="STORE_CREDIT">Customer Store Credit</option>
                  <option value="CASH">Cash Payout (Till / Safe)</option>
                </select>
              </div>
            ) : (
              <div className="p-2.5 rounded-lg bg-slate-50 border border-[#E2E8F0] text-[11px] text-slate-600">
                Order payment is unpaid / pending payout — processed via{' '}
                <span className="font-mono font-bold text-[#0B1220]">PENDING_VOID</span> without till or bank payout.
              </div>
            )}

            <div>
              <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                Cancellation / Return Reason
              </label>
              <input
                type="text"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Reason for cancel / RTO / return..."
                className="w-full h-9 px-3 bg-white border border-[#E2E8F0] rounded-lg text-xs text-[#0B1220]"
              />
            </div>

            {!userIsAdmin && (
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                  Manager / Admin PIN Override*
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={returnPin}
                  onChange={(e) => setReturnPin(e.target.value)}
                  placeholder="Enter Manager PIN"
                  required
                  className="w-full h-9 px-3 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220]"
                />
              </div>
            )}

            {returnError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex items-center gap-1.5">
                <AlertTriangle size={14} className="shrink-0" />
                <span>{returnError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                disabled={returning}
                className="min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={returning}
                className={`min-h-[38px] px-4 rounded-lg text-white font-semibold flex items-center gap-1.5 cursor-pointer ${
                  returnMode === 'MARK_COD_REFUSED'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {returning && <Loader2 size={13} className="animate-spin" />}
                <span>
                  {returnMode === 'MARK_COD_REFUSED' ? 'Confirm COD Refusal (RTO)' : 'Confirm Cancel / Return'}
                </span>
              </button>
            </div>
          </form>
        )}
      </ResponsiveDialog>

      {/* Switch Payment Method Modal (Card / Fawran <-> Cash on Delivery / Split) */}
      <ResponsiveDialog
        open={!!switchTarget}
        onClose={() => !switching && setSwitchTarget(null)}
        title="Change Order Payment Method"
        subtitle={
          switchTarget
            ? `#${switchTarget.orderNumber} • Currently ${switchTarget.paymentMethod} (${switchTarget.paymentStatus}) • ${formatQar(switchTarget.totalQar)}`
            : undefined
        }
        icon={<ArrowLeftRight size={15} className="text-[#1D4ED8]" />}
        maxWidthClass="sm:max-w-md"
        bodyClassName="p-4 text-xs"
      >
        {switchTarget && (() => {
          const tot = Number(switchTarget.totalQar || 0);
          const scNum = switchMethod === 'SPLIT' ? Math.max(0, parseFloat(switchSplitCash) || 0) : 0;
          const skNum = switchMethod === 'SPLIT' ? Math.max(0, Math.round((tot - scNum) * 100) / 100) : 0;
          const wasPaid = switchTarget.paymentStatus === 'PAID';
          const oldUp = (switchTarget.paymentMethod || '').toUpperCase();
          const oldIsBank = ['CARD', 'CREDIT_CARD', 'DEBIT_CARD_QPAY', 'APPLE_PAY', 'FAWRAN', 'ONLINE', 'ONLINE_CARD'].includes(oldUp);
          const newIsBank = switchMethod === 'CARD' || switchMethod === 'FAWRAN';
          const newIsAgg = ['TALABAT', 'SNOONU', 'RAFEEQ'].includes(switchMethod);

          let impactNote = 'Updates payment label with zero net Treasury cash/bank shift.';
          if (newIsAgg) {
            impactNote = oldIsBank
              ? `Reverses -${formatQar(tot)} from Corporate Bank and moves order to ${switchMethod} (PENDING_SETTLEMENT).`
              : `Moves order to ${switchMethod} platform delivery (PENDING_SETTLEMENT until batch settlement).`;
          } else if (!wasPaid && newIsBank) {
            impactNote = `Moves ${formatQar(tot)} to Pending Bank Settlement (0.00 added to Bank until settled in Bank Settlement).`;
          } else if ((wasPaid || oldIsBank) && switchMethod === 'CASH_ON_DELIVERY') {
            impactNote = oldIsBank
              ? `Reverses -${formatQar(tot)} from Corporate Bank and sets order to pending Cash on Delivery (COD).`
              : 'Sets order to pending Cash on Delivery (COD · 0.00 drawer/bank).';
          } else if (!wasPaid && switchMethod === 'SPLIT') {
            impactNote = `Cash portion (${formatQar(scNum)}) posts to Cash Safe now; Card portion (${formatQar(skNum)}) stays Pending Bank Settlement.`;
          }

          return (
            <form onSubmit={handleConfirmSwitchPayment} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSwitchMethod('CARD')}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    switchMethod === 'CARD'
                      ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1E40AF]'
                      : 'bg-white border-[#E2E8F0] text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <CreditCard size={13} /> Card Machine
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">Pending Bank Settlement</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSwitchMethod('FAWRAN')}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    switchMethod === 'FAWRAN'
                      ? 'bg-teal-50 border-teal-600 text-teal-900'
                      : 'bg-white border-[#E2E8F0] text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <Zap size={13} /> Fawran Bank
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">Pending Bank Settlement</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSwitchMethod('CASH_ON_DELIVERY')}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    switchMethod === 'CASH_ON_DELIVERY'
                      ? 'bg-amber-50 border-amber-600 text-amber-900'
                      : 'bg-white border-[#E2E8F0] text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <Truck size={13} /> Cash on Delivery
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">COD · Collect later</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSwitchMethod('SPLIT');
                    setSwitchSplitCash((tot / 2).toFixed(2));
                  }}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    switchMethod === 'SPLIT'
                      ? 'bg-[#0B1220] border-[#0B1220] text-white'
                      : 'bg-white border-[#E2E8F0] text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <Split size={13} /> Split Pay
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">Cash + Card breakdown</div>
                </button>
              </div>

              <div>
                <div className="text-[10px] font-mono uppercase text-slate-500 mb-1">
                  Or Switch to Delivery Platform (Pending Settlement)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['TALABAT', 'SNOONU', 'RAFEEQ'] as const).map((plat) => (
                    <button
                      key={plat}
                      type="button"
                      onClick={() => setSwitchMethod(plat)}
                      className={`py-2 px-2.5 rounded-xl border text-center text-xs font-bold transition cursor-pointer ${
                        switchMethod === plat
                          ? 'bg-amber-600 border-amber-700 text-white'
                          : 'bg-white border-[#E2E8F0] text-slate-700 hover:bg-amber-50'
                      }`}
                    >
                      {plat}
                    </button>
                  ))}
                </div>
              </div>

              {switchMethod === 'SPLIT' && (
                <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Cash Part (QAR)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={switchSplitCash}
                      onChange={(e) => setSwitchSplitCash(e.target.value)}
                      className="w-full h-9 px-2.5 bg-white border border-[#CBD5E1] rounded-lg font-mono text-[#0B1220]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Card Part (QAR)</label>
                    <div className="h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-lg font-mono font-bold text-[#1D4ED8] flex items-center">
                      {formatQar(skNum)}
                    </div>
                  </div>
                </div>
              )}

              <div className="p-2.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] text-[#1E40AF]">
                {impactNote}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                    Reference # (Optional)
                  </label>
                  <input
                    type="text"
                    value={switchRef}
                    onChange={(e) => setSwitchRef(e.target.value)}
                    placeholder="Auth code / Fawran ref..."
                    className="w-full h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-500 mb-1">
                    Reason / Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={switchNotes}
                    onChange={(e) => setSwitchNotes(e.target.value)}
                    placeholder="Customer switched method..."
                    className="w-full h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-lg text-xs"
                  />
                </div>
              </div>

              {switchError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex items-center gap-1.5">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{switchError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setSwitchTarget(null)}
                  disabled={switching}
                  className="min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={switching}
                  className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {switching && <Loader2 size={13} className="animate-spin" />}
                  <span>Save Payment Method</span>
                </button>
              </div>
            </form>
          );
        })()}
      </ResponsiveDialog>
    </Shell>
  );
}
