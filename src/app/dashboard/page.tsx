'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/layout/shell';
import { useSessionStore } from '@/stores/session-store';
import { formatQar } from '@/lib/utils';
import {
  ShoppingCart,
  Receipt,
  Package,
  Layers,
  Wallet,
  TrendingUp,
  Monitor,
  AlertTriangle,
  Truck,
  Users,
  CalendarClock,
} from 'lucide-react';
import { KpiCard } from '@/components/ui/kpi-card';
import { KpiStripSkeleton } from '@/components/ui/skeletons';

interface DashboardStats {
  todayRevenue: number;
  todayCount: number;
  todayProfit: number;
  todayMargin: number;
  totalRevenue: number;
  totalCount: number;
  lowStockCount: number;
  pendingPoCount: number;
  unpaidPoAmountQar: number;
  expiringSoonCount: number;
  lensReorderCustomerCount: number;
  agedStuckOrders: {
    id: string;
    orderNumber: string;
    customerName: string;
    orderStatus: string;
    orderSource: string;
    totalQar: number;
    hoursOld: number;
    hasInventoryDeficit: boolean;
  }[];
  lowStockProducts: {
    id: string;
    titleEn: string;
    sku: string;
    brandName: string | null;
    stockQuantity: number;
    minStockAlert: number | null;
  }[];
}

export default function DashboardPage() {
  const { store, shift } = useSessionStore();
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<DashboardStats>({
    todayRevenue: 0,
    todayCount: 0,
    todayProfit: 0,
    todayMargin: 0,
    totalRevenue: 0,
    totalCount: 0,
    lowStockCount: 0,
    pendingPoCount: 0,
    unpaidPoAmountQar: 0,
    expiringSoonCount: 0,
    lensReorderCustomerCount: 0,
    agedStuckOrders: [],
    lowStockProducts: [],
  });

  useEffect(() => {
    let active = true;
    fetch('/api/reports', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (active && data.stats) {
          setStats({
            todayRevenue: data.stats.todayRevenue || 0,
            todayCount: data.stats.todayCount || 0,
            todayProfit: data.stats.todayProfit || 0,
            todayMargin: data.stats.todayMargin || 0,
            totalRevenue: data.stats.totalRevenue || 0,
            totalCount: data.stats.totalCount || 0,
            lowStockCount: data.stats.lowStockCount || 0,
            pendingPoCount: data.stats.pendingPoCount || 0,
            unpaidPoAmountQar: data.stats.unpaidPoAmountQar || 0,
            expiringSoonCount: data.stats.expiringSoonCount || 0,
            lensReorderCustomerCount: data.stats.lensReorderCustomerCount || 0,
            agedStuckOrders: data.stats.agedStuckOrders || [],
            lowStockProducts: data.stats.lowStockProducts || [],
          });
        }
      })
      .catch((err) => console.error('Dashboard load error:', err))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Shell
      title="Store Management Dashboard"
      subtitle="Counter performance, supply obligations, inventory health and operational shortcuts"
    >
      <div className="p-3 sm:p-5 space-y-5 pb-10">
        {/* Primary KPI Strip */}
        {loading ? (
          <KpiStripSkeleton />
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3">
              <KpiCard
                label="Today's Revenue"
                value={formatQar(stats.todayRevenue)}
                sublabel={`${stats.todayCount} invoice(s) today`}
                tone="cobalt"
                icon={<Wallet size={15} />}
              />
              <KpiCard
                label="Today's Trading Profit"
                value={formatQar(stats.todayProfit)}
                sublabel={`${stats.todayMargin.toFixed(1)}% gross margin`}
                tone={stats.todayProfit >= 0 ? 'emerald' : 'rose'}
                icon={<TrendingUp size={15} />}
              />
              <KpiCard
                label="Pending Purchase Orders"
                value={`${stats.pendingPoCount} Open POs`}
                sublabel={`Unpaid: ${formatQar(stats.unpaidPoAmountQar)}`}
                tone={stats.unpaidPoAmountQar > 0 ? 'amber' : 'default'}
                icon={<Truck size={15} />}
              />
              <KpiCard
                label="Stock Reorder Alerts"
                value={`${stats.lowStockCount} Products`}
                sublabel={`${stats.expiringSoonCount} batches < 90d`}
                tone={stats.lowStockCount > 0 ? 'amber' : 'emerald'}
                icon={<AlertTriangle size={15} />}
              />
              <KpiCard
                label="Lens Reorder Window"
                value={`${stats.lensReorderCustomerCount} Clients`}
                sublabel="180-day lens buyers"
                tone="default"
                icon={<Users size={15} />}
              />
              <KpiCard
                label="Active Store Register"
                value={store?.name || 'EyeNova Optical'}
                sublabel={
                  shift
                    ? `Shift: ${formatQar(shift.expectedClosingCash)} · Open`
                    : 'Shift: Closed (POS-01)'
                }
                tone={shift ? 'emerald' : 'default'}
                icon={<Monitor size={15} />}
              />
            </div>

            {stats.agedStuckOrders.length > 0 && (
              <Link
                href="/online-orders"
                className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-3 text-xs hover:bg-rose-100/70 transition"
              >
                <div className="flex items-center gap-2 text-rose-900">
                  <AlertTriangle size={15} className="text-rose-600 shrink-0" />
                  <span>
                    <b>{stats.agedStuckOrders.length} active online/channel order(s)</b> require
                    dispatch attention or have inventory deficits (&gt;= 24h pending).
                  </span>
                </div>
                <span className="font-mono font-semibold text-rose-700 shrink-0">Review Orders →</span>
              </Link>
            )}
          </div>
        )}

        {/* Operational Shortcuts */}
        <div>
          <div className="text-[11px] font-mono font-semibold text-slate-500 uppercase tracking-wider mb-2.5 px-0.5">
            Quick Actions
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <Link
              href="/pos"
              className="p-4 bg-[#0B1220] text-white rounded-xl border border-[#1E293B] hover:bg-[#131C2E] transition flex items-center justify-between group active:scale-[0.99] cursor-pointer shadow-xs min-h-[64px]"
            >
              <div className="min-w-0 pr-2">
                <span className="text-xs font-semibold block truncate">New POS Counter Sale</span>
                <span className="text-[11px] font-mono text-blue-300 block truncate mt-0.5">
                  Register (Ctrl+1)
                </span>
              </div>
              <ShoppingCart
                size={17}
                className="text-blue-300 shrink-0 group-hover:translate-x-0.5 transition"
              />
            </Link>

            <Link
              href="/purchases"
              className="p-4 bg-white text-[#0B1220] rounded-xl border border-[#E2E8F0] hover:border-[#1D4ED8] hover:shadow-xs transition flex items-center justify-between group active:scale-[0.99] cursor-pointer min-h-[64px]"
            >
              <div className="min-w-0 pr-2">
                <span className="text-xs font-semibold block truncate">
                  Purchases &amp; Reorder ({stats.pendingPoCount} POs)
                </span>
                <span className="text-[11px] font-mono text-slate-500 block truncate mt-0.5">
                  POs, GRN &amp; RTV (Ctrl+5)
                </span>
              </div>
              <Truck
                size={17}
                className="text-slate-400 group-hover:text-[#1D4ED8] shrink-0 group-hover:translate-x-0.5 transition"
              />
            </Link>

            <Link
              href="/invoices"
              className="p-4 bg-white text-[#0B1220] rounded-xl border border-[#E2E8F0] hover:border-[#1D4ED8] hover:shadow-xs transition flex items-center justify-between group active:scale-[0.99] cursor-pointer min-h-[64px]"
            >
              <div className="min-w-0 pr-2">
                <span className="text-xs font-semibold block truncate">Invoices &amp; Receipts</span>
                <span className="text-[11px] font-mono text-slate-500 block truncate mt-0.5">
                  Reprint &amp; refund (Ctrl+2)
                </span>
              </div>
              <Receipt
                size={17}
                className="text-slate-400 group-hover:text-[#1D4ED8] shrink-0 group-hover:translate-x-0.5 transition"
              />
            </Link>

            <Link
              href="/online-orders"
              className="p-4 bg-white text-[#0B1220] rounded-xl border border-[#E2E8F0] hover:border-[#1D4ED8] hover:shadow-xs transition flex items-center justify-between group active:scale-[0.99] cursor-pointer min-h-[64px]"
            >
              <div className="min-w-0 pr-2">
                <span className="text-xs font-semibold block truncate">Online Orders</span>
                <span className="text-[11px] font-mono text-slate-500 block truncate mt-0.5">
                  Fulfillment &amp; sync (Ctrl+3)
                </span>
              </div>
              <Package
                size={17}
                className="text-slate-400 group-hover:text-[#1D4ED8] shrink-0 group-hover:translate-x-0.5 transition"
              />
            </Link>
          </div>
        </div>

        {/* Low Stock Watchlist & Customer Retention */}
        {!loading && stats.lowStockProducts.length > 0 && (
          <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
            <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarClock size={14} className="text-amber-600" />
                <h3 className="font-semibold text-xs text-[#0B1220]">
                  Priority Low-Stock Watchlist ({stats.lowStockCount} total)
                </h3>
              </div>
              <Link
                href="/purchases"
                className="text-[11px] font-mono font-semibold text-[#1D4ED8] hover:underline flex items-center gap-1"
              >
                <Layers size={12} /> Open Reorder Queue →
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-[#E2E8F0]">
              {stats.lowStockProducts.slice(0, 6).map((p) => (
                <div
                  key={p.id}
                  className="bg-white px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-[#EFF6FF]/50 transition"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#0B1220] truncate">{p.titleEn}</div>
                    <div className="text-[10px] font-mono text-slate-400 truncate">
                      {p.brandName || 'EyeNova'} · {p.sku}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border shrink-0 ${
                      p.stockQuantity <= 0
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {p.stockQuantity} left
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Shell>
  );
}
