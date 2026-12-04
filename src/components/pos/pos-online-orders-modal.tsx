'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { usePosStore } from '@/stores/pos-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { formatQar, formatQatarDateTime } from '@/lib/utils';
import { Globe, Truck, ExternalLink, RotateCw, Loader2 } from 'lucide-react';

interface PendingOnlineOrder {
  id: string;
  orderNumber: string;
  orderSource: string;
  orderStatus: string;
  paymentStatus?: string;
  customerName: string;
  customerPhone: string;
  totalQar: number;
  createdAt: string;
  hasInventoryDeficit?: boolean;
}

export function PosOnlineOrdersModal() {
  const { isOnlineOrdersModalOpen, setOnlineOrdersModalOpen, showToast } = usePosStore();
  const [orders, setOrders] = useState<PendingOnlineOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/online-orders?limit=30', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.orders)) {
        setOrders(
          data.orders.filter(
            (o: PendingOnlineOrder) =>
              !['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'RTO'].includes(
                (o.orderStatus || '').toUpperCase()
              )
          )
        );
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOnlineOrdersModalOpen) return;
    let active = true;
    fetch('/api/online-orders?limit=30', { cache: 'no-store' })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (active && ok && Array.isArray(data.orders)) {
          setOrders(
            data.orders.filter(
              (o: PendingOnlineOrder) =>
                !['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'RTO'].includes(
                  (o.orderStatus || '').toUpperCase()
                )
            )
          );
        }
      })
      .catch(() => {
        // ignore transient error
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOnlineOrdersModalOpen]);

  if (!isOnlineOrdersModalOpen) return null;

  const handleQuickAction = async (order: PendingOnlineOrder, action: 'DISPATCH' | 'DELIVER') => {
    setBusyOrderId(order.id);
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: order.id, action }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Action failed');
      showToast(
        action === 'DISPATCH' ? 'Order Dispatched' : 'Order Delivered',
        `${order.orderNumber} updated cleanly`,
        true
      );
      await loadOrders();
    } catch (err: unknown) {
      showToast('Update Failed', err instanceof Error ? err.message : 'Failed to update order', false);
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <ResponsiveDialog
      open={isOnlineOrdersModalOpen}
      onClose={() => setOnlineOrdersModalOpen(false)}
      title="Incoming Online & Platform Orders"
      subtitle="Pending Shopify, Website, WhatsApp & Aggregator dispatches"
      icon={<Globe size={15} className="text-[#1D4ED8]" />}
      headerExtra={
        <button
          type="button"
          onClick={loadOrders}
          disabled={loading}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-[#0B1220] hover:bg-slate-100 cursor-pointer"
        >
          <RotateCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      }
      maxWidthClass="sm:max-w-xl"
      bodyClassName="p-4 space-y-2.5 text-xs"
      footer={
        <div className="flex justify-between items-center gap-2">
          <button
            type="button"
            onClick={() => setOnlineOrdersModalOpen(false)}
            className="min-h-[40px] px-4 rounded-xl border border-[#E2E8F0] bg-white text-slate-700 font-semibold cursor-pointer hover:bg-[#F8FAFC]"
          >
            Close
          </button>
          <Link
            href="/online-orders"
            onClick={() => setOnlineOrdersModalOpen(false)}
            className="flex-1 min-h-[40px] px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-bold flex items-center justify-center gap-1.5"
          >
            <ExternalLink size={14} /> Open Full Online Dispatch Queue
          </Link>
        </div>
      }
    >
      {loading && orders.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-slate-400">
          <Loader2 size={16} className="animate-spin text-[#1D4ED8]" />
          <span>Checking online queue...</span>
        </div>
      ) : orders.length === 0 ? (
        <div className="py-10 text-center text-slate-400 space-y-1">
          <Truck size={24} className="mx-auto text-slate-300" />
          <p className="font-semibold text-slate-600">No pending online dispatches</p>
          <p className="text-[11px]">All web &amp; platform orders are fulfilled or delivered.</p>
        </div>
      ) : (
        <div className="space-y-2 max-h-[55dvh] overflow-y-auto pr-1">
          {orders.map((o) => (
            <div
              key={o.id}
              className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl flex items-center justify-between gap-3 hover:border-[#BFDBFE] transition-colors"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-[#0B1220]">{o.orderNumber}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-slate-600">
                    {o.orderSource}
                  </span>
                  {o.hasInventoryDeficit && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700">
                      AWAITING STOCK
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-600 truncate mt-0.5">
                  {o.customerName} {o.customerPhone ? `· ${o.customerPhone}` : ''}
                </div>
                <div className="text-[10px] text-slate-400 font-mono">
                  {formatQatarDateTime(o.createdAt)} · Status: {o.orderStatus}
                </div>
              </div>
              <div className="text-right font-mono shrink-0 flex flex-col items-end gap-1.5">
                <div className="font-bold text-[#0B1220] tabular-nums">{formatQar(o.totalQar)}</div>
                <div className="flex items-center gap-1 font-sans">
                  {['PENDING', 'CONFIRMED', 'PROCESSING'].includes((o.orderStatus || '').toUpperCase()) && (
                    <button
                      type="button"
                      disabled={busyOrderId === o.id || Boolean(o.hasInventoryDeficit)}
                      onClick={() => handleQuickAction(o, 'DISPATCH')}
                      className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-semibold hover:bg-sky-100 disabled:opacity-40 cursor-pointer"
                    >
                      Dispatch
                    </button>
                  )}
                  {['DISPATCHED', 'OUT_FOR_DELIVERY'].includes((o.orderStatus || '').toUpperCase()) &&
                    (o.paymentStatus || '').toUpperCase() === 'PAID' && (
                      <button
                        type="button"
                        disabled={busyOrderId === o.id}
                        onClick={() => handleQuickAction(o, 'DELIVER')}
                        className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-semibold hover:bg-emerald-100 disabled:opacity-40 cursor-pointer"
                      >
                        Deliver
                      </button>
                    )}
                  <Link
                    href="/online-orders"
                    onClick={() => setOnlineOrdersModalOpen(false)}
                    className="px-2 py-0.5 rounded border border-[#E2E8F0] bg-white text-[10px] font-semibold text-[#1D4ED8] hover:underline"
                  >
                    Manage →
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </ResponsiveDialog>
  );
}
