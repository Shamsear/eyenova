'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/layout/shell';
import { CustomerItem, CustomerRxItem } from '@/lib/types';
import { useSessionStore } from '@/stores/session-store';
import { formatQar, formatQatarDate, formatQatarDateTime } from '@/lib/utils';
import { downloadRxCardPdf } from '@/lib/rx-pdf';
import { buildReorderWhatsAppMessage, openWhatsAppChat } from '@/lib/whatsapp';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable, Column } from '@/components/shared/data-table';
import {
  UserPlus,
  Check,
  Loader2,
  AlertCircle,
  Users,
  Wallet,
  Award,
  Phone,
  Mail,
  Pencil,
  Trash2,
  Eye,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Clock,
  MessageCircle,
  Plus,
  ShoppingCart,
  RotateCcw,
} from 'lucide-react';
import { SearchableSelect, type SelectOption } from '@/components/shared/searchable-select';
import { KpiCard } from '@/components/ui/kpi-card';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { SlideOverDrawer } from '@/components/ui/slide-over-drawer';

interface CustomerOrderSummary {
  id: string;
  orderNumber: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  orderSource: string;
  subtotalQar: number;
  discountQar: number;
  deliveryFeeQar: number;
  totalQar: number;
  createdAt: string;
  invoiceNumber?: string | null;
  items: {
    id: string;
    productId: string;
    productTitle: string;
    power: number | null;
    cylinder: number | null;
    axis: number | null;
    addPower?: string | null;
    isPlano: boolean;
    quantity: number;
    unitPriceQar: number;
    totalPriceQar: number;
    product?: unknown;
  }[];
}

interface ReorderReminderItem {
  customerId: string;
  customerName: string;
  customerPhone: string;
  productTitle: string;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  specDisplay: string;
  lastPurchaseDate: string;
  quantityPurchased: number;
  estimatedSupplyDays: number;
  estimatedRunOutDate: string;
  daysOverdue: number;
  daysRemaining: number;
  isOverdue: boolean;
  statusBadge: string;
}

const CUSTOMER_TAG_OPTIONS: SelectOption[] = [
  { value: 'REGULAR', label: 'Regular' },
  { value: 'VIP', label: 'VIP' },
  { value: 'COD_BLOCKED', label: 'COD Blocked' },
];

function fmtRxNum(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (v === 0) return '0.00';
  return v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2);
}

export default function CustomersPage() {
  const router = useRouter();
  const { user, isAdmin } = useSessionStore();
  const userIsAdmin = isAdmin();

  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [reorderReminders, setReorderReminders] = useState<ReorderReminderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState('ALL');

  // Drawer & detail state
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rxHistory, setRxHistory] = useState<CustomerRxItem[]>([]);
  const [recentOrders, setRecentOrders] = useState<CustomerOrderSummary[]>([]);
  const [inspectingOrder, setInspectingOrder] = useState<CustomerOrderSummary | null>(null);
  const [historyStats, setHistoryStats] = useState({ orderCount: 0, invoiceCount: 0, rxCount: 0 });
  const [companyInfo, setCompanyInfo] = useState<{
    nameEn?: string;
    phone?: string;
    website?: string;
    addressEn?: string;
  } | null>(null);

  // Add / Edit Customer Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerItem | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [tag, setTag] = useState('REGULAR');
  const [credit, setCredit] = useState('0');
  const [modalPin, setModalPin] = useState('');
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [formError, setFormError] = useState('');

  // Delete confirmation modal
  const [deletingCustomer, setDeletingCustomer] = useState<CustomerItem | null>(null);
  const [deletePin, setDeletePin] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  // COD Toggle state inside Drawer
  const [codReason, setCodReason] = useState('');
  const [codPin, setCodPin] = useState('');
  const [togglingCod, setTogglingCod] = useState(false);
  const [codError, setCodError] = useState('');

  // New Rx inline form inside Drawer
  const [showRxForm, setShowRxForm] = useState(false);
  const [rxForm, setRxForm] = useState({
    odSphere: '',
    odCyl: '',
    odAxis: '',
    odAdd: '',
    odBaseCurve: '',
    odDiameter: '',
    osSphere: '',
    osCyl: '',
    osAxis: '',
    osAdd: '',
    osBaseCurve: '',
    osDiameter: '',
    pd: '',
    notes: '',
  });
  const [savingRx, setSavingRx] = useState(false);
  const [rxError, setRxError] = useState('');

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/customers?includeReorder=1', { cache: 'no-store' });
      const data = await res.json();
      if (data.customers) setCustomers(data.customers);
      if (data.reorderReminders) setReorderReminders(data.reorderReminders);
    } catch (err) {
      console.error('Error loading customers:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch('/api/customers?includeReorder=1', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
      .then(([custData, settingsData]) => {
        if (!active) return;
        if (custData?.customers) setCustomers(custData.customers);
        if (custData?.reorderReminders) setReorderReminders(custData.reorderReminders);
        if (settingsData?.profile) setCompanyInfo(settingsData.profile);
      })
      .catch((err) => {
        console.error('Error loading customers:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const openCustomerDrawer = async (c: CustomerItem) => {
    setSelectedCustomer(c);
    setDetailLoading(true);
    setShowRxForm(false);
    setRxError('');
    setCodError('');
    setCodReason(c.blockReason || '');
    setCodPin('');
    try {
      const res = await fetch(`/api/customers?detailId=${encodeURIComponent(c.id)}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const d = await res.json();
        if (d.customer) setSelectedCustomer(d.customer);
        setRxHistory(d.rxHistory || []);
        setRecentOrders(d.recentOrders || []);
        if (d.historyStats) setHistoryStats(d.historyStats);
      }
    } catch (err) {
      console.error('Failed to load customer detail:', err);
    } finally {
      setDetailLoading(false);
    }
  };

  const openAddModal = () => {
    setEditingCustomer(null);
    setPhone('');
    setName('');
    setEmail('');
    setTag('REGULAR');
    setCredit('0');
    setModalPin('');
    setFormError('');
    setIsModalOpen(true);
  };

  const openEditModal = (c: CustomerItem) => {
    setEditingCustomer(c);
    setPhone(c.phone);
    setName(c.fullName || '');
    setEmail(c.email || '');
    setTag(c.tag || 'REGULAR');
    setCredit(String(Number(c.storeCreditQar || 0).toFixed(2)));
    setModalPin('');
    setFormError('');
    setIsModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim()) {
      setFormError('Phone number is required');
      return;
    }

    setSavingCustomer(true);
    setFormError('');
    try {
      const isEdit = Boolean(editingCustomer);
      const parsedCredit = parseFloat(credit) || 0;
      const res = await fetch('/api/customers', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isEdit ? { id: editingCustomer!.id, action: 'UPDATE_CUSTOMER' } : {}),
          fullName: name.trim() || 'Customer',
          phone: phone.trim(),
          email: email.trim() || null,
          tag,
          storeCreditQar: parsedCredit,
          managerPin: modalPin.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to save customer');

      setIsModalOpen(false);
      await loadCustomers();
      if (isEdit && selectedCustomer?.id === editingCustomer?.id && data.customer) {
        setSelectedCustomer(data.customer);
      }
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Error saving customer');
    } finally {
      setSavingCustomer(false);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingCustomer) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      const res = await fetch('/api/customers', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: deletingCustomer.id,
          managerPin: deletePin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setDeleteError(data.error || 'Failed to delete customer');
        return;
      }
      if (selectedCustomer?.id === deletingCustomer.id) {
        setSelectedCustomer(null);
      }
      setDeletingCustomer(null);
      setDeletePin('');
      await loadCustomers();
    } catch {
      setDeleteError('Network error deleting customer');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleToggleCodBlock = async (block: boolean) => {
    if (!selectedCustomer) return;
    setTogglingCod(true);
    setCodError('');
    try {
      const res = await fetch('/api/customers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedCustomer.id,
          action: 'TOGGLE_COD_BLOCK',
          isCodBlocked: block,
          blockReason: block ? codReason.trim() || 'Blocked by Store Admin' : null,
          resetRefusalCount: !block,
          managerPin: codPin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setCodError(data.error || 'Failed to update COD status');
        return;
      }
      if (data.customer) setSelectedCustomer(data.customer);
      setCodPin('');
      await loadCustomers();
    } catch {
      setCodError('Network error updating COD status');
    } finally {
      setTogglingCod(false);
    }
  };

  const handleSaveRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    setSavingRx(true);
    setRxError('');
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(selectedCustomer.id)}/rx`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rxForm),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setRxError(data.error || 'Failed to save Rx');
        return;
      }
      setShowRxForm(false);
      setRxForm({
        odSphere: '',
        odCyl: '',
        odAxis: '',
        odAdd: '',
        odBaseCurve: '',
        odDiameter: '',
        osSphere: '',
        osCyl: '',
        osAxis: '',
        osAdd: '',
        osBaseCurve: '',
        osDiameter: '',
        pd: '',
        notes: '',
      });
      await openCustomerDrawer(selectedCustomer);
    } catch {
      setRxError('Network error saving prescription');
    } finally {
      setSavingRx(false);
    }
  };

  const handleStartSaleInPos = (c: CustomerItem, items?: CustomerOrderSummary['items']) => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('eyenova_pos_preload', JSON.stringify({ customer: c, items: items || [] }));
    }
    router.push('/pos');
  };

  const totalCredit = customers.reduce((sum, c) => sum + (c.storeCreditQar || 0), 0);
  const vipCount = customers.filter((c) => c.tag === 'VIP').length;
  const blockedCount = customers.filter((c) => c.isCodBlocked || c.tag === 'COD_BLOCKED').length;

  const filters = [
    { id: 'ALL', label: 'All Clients' },
    { id: 'VIP', label: 'VIP Clients' },
    { id: 'REGULAR', label: 'Regular' },
    { id: 'COD_BLOCKED', label: `COD Blocked (${blockedCount})` },
    { id: 'REORDER', label: `Reorder Due (${reorderReminders.length})` },
  ];

  const columns: Column<CustomerItem>[] = [
    {
      key: 'fullName',
      header: 'Customer Name',
      render: (c) => (
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-medium text-[#0B1220] truncate">{c.fullName || 'Customer'}</span>
          {c.isCodBlocked && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[9px] font-mono shrink-0">
              <ShieldAlert size={9} /> COD Blocked
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Phone Number',
      render: (c) => <span className="font-mono text-slate-700 text-xs truncate block">{c.phone}</span>,
    },
    {
      key: 'email',
      header: 'Email Address',
      priority: 'wide',
      render: (c) => <span className="text-slate-500 text-[11px] truncate block">{c.email || '—'}</span>,
    },
    {
      key: 'tag',
      header: 'Tag',
      priority: 'standard',
      render: (c) => (
        <span
          className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded-md border ${
            c.tag === 'VIP'
              ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] font-semibold'
              : c.isCodBlocked || c.tag === 'COD_BLOCKED'
              ? 'bg-rose-50 text-rose-800 border-rose-200 font-semibold'
              : 'bg-[#F8FAFC] text-slate-600 border-[#E2E8F0]'
          }`}
        >
          {c.tag || 'REGULAR'}
        </span>
      ),
    },
    {
      key: 'storeCreditQar',
      header: 'Store Credit',
      align: 'right',
      render: (c) => (
        <span className="font-mono font-semibold text-[#0B1220] tabular-nums truncate block">
          {formatQar(c.storeCreditQar || 0)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'w-24 text-right whitespace-nowrap',
      render: (c) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openEditModal(c);
            }}
            title="Edit customer profile"
            className="p-1.5 rounded-md border border-[#E2E8F0] text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] transition cursor-pointer"
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDeleteError('');
              setDeletePin('');
              setDeletingCustomer(c);
            }}
            title="Delete customer (blocked if orders/invoices/Rx/credit exist)"
            className="p-1.5 rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
          >
            <Trash2 size={12} />
          </button>
        </div>
      ),
    },
  ];

  const reorderColumns: Column<ReorderReminderItem>[] = [
    {
      key: 'customerName',
      header: 'Customer',
      render: (r) => (
        <div className="min-w-0">
          <span className="font-semibold text-[#0B1220] text-xs block truncate">{r.customerName}</span>
          <span className="font-mono text-[10px] text-slate-500 block truncate">{r.customerPhone}</span>
        </div>
      ),
    },
    {
      key: 'productTitle',
      header: 'Lens & Rx Specs',
      render: (r) => (
        <div className="min-w-0">
          <span className="font-medium text-[#0B1220] text-xs block truncate">{r.productTitle}</span>
          <span className="font-mono text-[10px] text-slate-500 block truncate">{r.specDisplay}</span>
        </div>
      ),
    },
    {
      key: 'lastPurchaseDate',
      header: 'Last Order',
      className: 'whitespace-nowrap',
      render: (r) => (
        <div className="font-mono text-[11px] text-slate-600">
          <div>{formatQatarDate(r.lastPurchaseDate)}</div>
          <div className="text-[10px] text-slate-400">
            Qty {r.quantityPurchased} (~{r.estimatedSupplyDays}d)
          </div>
        </div>
      ),
    },
    {
      key: 'estimatedRunOutDate',
      header: 'Est. Run-Out',
      className: 'font-mono text-[11px] text-slate-700 whitespace-nowrap',
      render: (r) => <span>{formatQatarDate(r.estimatedRunOutDate)}</span>,
    },
    {
      key: 'statusBadge',
      header: 'Status',
      className: 'whitespace-nowrap',
      render: (r) => (
        <span
          className={`inline-block px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold border ${
            r.isOverdue
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : 'bg-amber-50 text-amber-800 border-amber-200'
          }`}
        >
          {r.statusBadge}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'w-32 text-right whitespace-nowrap',
      render: (r) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const msg = buildReorderWhatsAppMessage(r.customerName, `${r.productTitle} (${r.specDisplay})`);
              openWhatsAppChat(r.customerPhone, msg);
            }}
            title="Send WhatsApp reorder reminder"
            className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <MessageCircle size={11} /> Remind
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const found = customers.find((c) => c.id === r.customerId);
              if (found) handleStartSaleInPos(found);
            }}
            title="Start POS Reorder for Customer"
            className="px-2 py-1 rounded-md bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE] text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw size={11} /> POS
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const found = customers.find((c) => c.id === r.customerId);
              if (found) openCustomerDrawer(found);
            }}
            title="Open Customer & Rx"
            className="p-1.5 rounded-md border border-[#E2E8F0] text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] transition cursor-pointer"
          >
            <Eye size={12} />
          </button>
        </div>
      ),
    },
  ];

  const creditChanged = editingCustomer
    ? Math.abs((parseFloat(credit) || 0) - Number(editingCustomer.storeCreditQar || 0)) > 0.005
    : (parseFloat(credit) || 0) > 0;

  return (
    <Shell title="Customers Directory" subtitle="Client Profiles, Store Credit, Optical Rx & Reorder Alerts">
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <KpiCard label="Registered Clients" value={customers.length} icon={<Users size={15} />} />
          <KpiCard label="VIP Members" value={vipCount} tone="cobalt" icon={<Award size={15} />} />
          <KpiCard
            label="Store Credit Held"
            value={formatQar(totalCredit)}
            tone="emerald"
            icon={<Wallet size={15} />}
          />
          <KpiCard
            label="Lens Reorder Due"
            value={reorderReminders.length}
            sublabel="180d contact lens window"
            tone={reorderReminders.length > 0 ? 'amber' : 'default'}
            icon={<Clock size={15} />}
          />
        </div>

        {/* Page Header */}
        <PageHeader
          title="Clients Registry"
          subtitle={
            selectedTag === 'REORDER'
              ? `${reorderReminders.length} Lens Reorder Reminders`
              : `${customers.length} Profiles`
          }
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search by phone, name, email..."
          filters={filters}
          activeFilter={selectedTag}
          onFilterChange={setSelectedTag}
          primaryAction={{
            label: 'Add Customer',
            onClick: openAddModal,
            icon: UserPlus,
          }}
        />

        {/* Directory or Reorder Reminders Table */}
        {selectedTag === 'REORDER' ? (
          <DataTable
            data={reorderReminders}
            columns={reorderColumns}
            keyExtractor={(r) => r.customerId}
            loading={loading}
            onRowClick={(r) => {
              const found = customers.find((c) => c.id === r.customerId);
              if (found) openCustomerDrawer(found);
            }}
            searchQuery={search}
            searchFields={[
              (r) => r.customerName,
              (r) => r.customerPhone,
              (r) => r.productTitle,
              (r) => r.specDisplay,
            ]}
            pageSize={15}
            pageSizeOptions={[10, 25, 50, 100]}
            emptyTitle="No lens reorders due right now"
            emptyDescription="Customers with contact lens orders nearing run-out appear here."
          />
        ) : (
          <DataTable
            data={customers}
            columns={columns}
            keyExtractor={(c) => c.id}
            loading={loading}
            onRowClick={(c) => openCustomerDrawer(c)}
            searchQuery={search}
            searchFields={[(c) => c.fullName || '', (c) => c.phone, (c) => c.email || '']}
            filterFn={(c) => {
              if (selectedTag === 'ALL') return true;
              if (selectedTag === 'COD_BLOCKED') return Boolean(c.isCodBlocked || c.tag === 'COD_BLOCKED');
              return c.tag === selectedTag;
            }}
            pageSize={15}
            pageSizeOptions={[10, 25, 50, 100]}
            renderCard={(c) => (
              <>
                <div className="flex items-center justify-between gap-2 min-w-0 pb-1 border-b border-[#E2E8F0]">
                  <span className="font-semibold text-xs text-[#0B1220] truncate">
                    {c.fullName || 'Customer'}
                  </span>
                  <span
                    className={`font-mono text-[9px] uppercase px-1.5 py-0.5 rounded border shrink-0 ${
                      c.tag === 'VIP'
                        ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] font-semibold'
                        : c.isCodBlocked
                        ? 'bg-rose-50 text-rose-800 border-rose-200 font-semibold'
                        : 'bg-[#F8FAFC] text-slate-600 border-[#E2E8F0]'
                    }`}
                  >
                    {c.tag || 'REGULAR'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 min-w-0">
                  <span className="truncate">{c.phone}</span>
                  <span className="truncate text-[10px]">{c.email || '—'}</span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0] text-xs">
                  <span className="font-mono font-semibold text-[#0B1220] tabular-nums">
                    {formatQar(c.storeCreditQar || 0)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(c);
                      }}
                      className="px-2 py-0.5 rounded border border-[#E2E8F0] text-slate-700 bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-[10px]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteError('');
                        setDeletePin('');
                        setDeletingCustomer(c);
                      }}
                      className="px-2 py-0.5 rounded border border-rose-200 text-rose-700 bg-rose-50 text-[10px]"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </>
            )}
          />
        )}
      </div>

      {/* Client Profile, Rx & COD Control Slide-Over Drawer */}
      <SlideOverDrawer
        open={!!selectedCustomer}
        onClose={() => setSelectedCustomer(null)}
        widthClass="sm:w-[460px]"
        title={selectedCustomer?.fullName || 'Customer Profile'}
        subtitle={selectedCustomer ? `ID: ${selectedCustomer.id}` : undefined}
        badge={
          selectedCustomer && (
            <span
              className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded-md border ${
                selectedCustomer.tag === 'VIP'
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] font-semibold'
                  : selectedCustomer.isCodBlocked
                  ? 'bg-rose-50 text-rose-800 border-rose-200 font-semibold'
                  : 'bg-[#F8FAFC] text-slate-600 border-[#E2E8F0]'
              }`}
            >
              {selectedCustomer.tag || 'REGULAR'}
            </span>
          )
        }
        footer={
          selectedCustomer && (
            <div className="flex items-center justify-between gap-2 w-full">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleStartSaleInPos(selectedCustomer)}
                  className="min-h-[40px] px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                >
                  <ShoppingCart size={12} /> POS Sale
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(selectedCustomer)}
                  className="min-h-[40px] px-3 rounded-lg border border-[#E2E8F0] bg-white text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer flex items-center gap-1.5"
                >
                  <Pencil size={12} /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteError('');
                    setDeletePin('');
                    setDeletingCustomer(selectedCustomer);
                  }}
                  className="min-h-[40px] px-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium hover:bg-rose-100 cursor-pointer flex items-center gap-1.5"
                >
                  <Trash2 size={12} /> Delete
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="min-h-[40px] px-4 rounded-lg border border-[#E2E8F0] bg-white text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer transition"
              >
                Close
              </button>
            </div>
          )
        }
      >
        {selectedCustomer && (
          <div className="space-y-4 text-xs">
            {/* Store Credit Card */}
            <div className="p-3.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#1D4ED8] block font-semibold">
                  Available Store Credit
                </span>
                <span className="font-mono text-xl font-bold text-[#0B1220] tabular-nums mt-0.5 block">
                  {formatQar(selectedCustomer.storeCreditQar || 0)}
                </span>
              </div>
              <Wallet size={20} className="text-[#1D4ED8]" />
            </div>

            {/* Contact & History Card */}
            <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-slate-500 font-mono text-[11px]">
                  <Phone size={12} /> Mobile
                </span>
                <a
                  href={`tel:${selectedCustomer.phone}`}
                  className="font-mono font-semibold text-[#1D4ED8] hover:underline"
                >
                  {selectedCustomer.phone}
                </a>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-slate-500 font-mono text-[11px]">
                  <Mail size={12} /> Email
                </span>
                <span className="text-[#0B1220] truncate">{selectedCustomer.email || '—'}</span>
              </div>
              <div className="pt-2 border-t border-[#E2E8F0] flex items-center justify-between text-[10px] font-mono text-slate-500">
                <span>Linked History:</span>
                <span>
                  {historyStats.orderCount} Orders · {historyStats.invoiceCount} Invoices ·{' '}
                  {historyStats.rxCount} Rx
                </span>
              </div>
            </div>

            {/* COD Trust / Block Section */}
            <div
              className={`p-3.5 rounded-xl border space-y-2 ${
                selectedCustomer.isCodBlocked
                  ? 'bg-rose-50/70 border-rose-200'
                  : 'bg-[#F8FAFC] border-[#E2E8F0]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[#0B1220]">
                  {selectedCustomer.isCodBlocked ? (
                    <ShieldAlert size={14} className="text-rose-600" />
                  ) : (
                    <ShieldCheck size={14} className="text-emerald-600" />
                  )}
                  <span>
                    {selectedCustomer.isCodBlocked
                      ? 'Cash on Delivery Blocked'
                      : 'Cash on Delivery Allowed'}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">
                  Refusals: {selectedCustomer.codRefusalCount || 0}
                </span>
              </div>

              {selectedCustomer.isCodBlocked && selectedCustomer.blockReason && (
                <p className="text-[11px] text-rose-800 font-mono">
                  Reason: {selectedCustomer.blockReason}
                </p>
              )}

              {codError && (
                <div className="p-2 rounded bg-rose-100 text-rose-800 text-[11px] font-mono">
                  {codError}
                </div>
              )}

              <div className="flex flex-col gap-2 pt-1">
                {!selectedCustomer.isCodBlocked && (
                  <input
                    type="text"
                    value={codReason}
                    onChange={(e) => setCodReason(e.target.value)}
                    placeholder="Reason to block COD (e.g. Repeated RTO / refusal)"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[11px] text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                  />
                )}
                {!userIsAdmin && (
                  <input
                    type="password"
                    value={codPin}
                    onChange={(e) => setCodPin(e.target.value)}
                    placeholder="Manager PIN required to change COD block"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 font-mono text-[11px] text-[#0B1220]"
                  />
                )}
                <button
                  type="button"
                  disabled={togglingCod}
                  onClick={() => handleToggleCodBlock(!selectedCustomer.isCodBlocked)}
                  className={`min-h-[34px] px-3 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                    selectedCustomer.isCodBlocked
                      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                      : 'bg-rose-600 hover:bg-rose-700 text-white'
                  }`}
                >
                  {togglingCod
                    ? 'Updating...'
                    : selectedCustomer.isCodBlocked
                    ? 'Restore COD Eligibility & Clear Refusals'
                    : 'Block Cash on Delivery'}
                </button>
              </div>
            </div>

            {/* Optical Prescription (Rx) Card */}
            <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[#0B1220]">
                  <Eye size={14} className="text-[#1D4ED8]" />
                  <span>Optical Prescription (Rx)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {rxHistory.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadRxCardPdf(selectedCustomer, rxHistory[0], {
                          companyName: companyInfo?.nameEn,
                          phone: companyInfo?.phone,
                          website: companyInfo?.website,
                          addressEn: companyInfo?.addressEn,
                          examinerName: user?.fullName || 'Optometrist',
                        })
                      }
                      className="px-2.5 py-1 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] text-slate-700 text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <Printer size={11} /> Print Rx Card
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowRxForm((s) => !s);
                      setRxError('');
                    }}
                    className="px-2.5 py-1 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                  >
                    <Plus size={11} /> {showRxForm ? 'Cancel' : 'New Rx'}
                  </button>
                </div>
              </div>

              {showRxForm && (
                <form
                  onSubmit={handleSaveRx}
                  className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5"
                >
                  {rxError && (
                    <div className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-mono">
                      {rxError}
                    </div>
                  )}

                  <div className="text-[10px] font-mono uppercase text-slate-500 font-semibold">
                    OD (Right Eye)
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    <input
                      type="number"
                      step="0.25"
                      placeholder="SPH (-2.50)"
                      value={rxForm.odSphere}
                      onChange={(e) => setRxForm({ ...rxForm, odSphere: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.25"
                      placeholder="CYL (-0.75)"
                      value={rxForm.odCyl}
                      onChange={(e) => setRxForm({ ...rxForm, odCyl: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      min={0}
                      max={180}
                      placeholder="AXIS (90)"
                      value={rxForm.odAxis}
                      onChange={(e) => setRxForm({ ...rxForm, odAxis: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.25"
                      placeholder="ADD (+1.50)"
                      value={rxForm.odAdd}
                      onChange={(e) => setRxForm({ ...rxForm, odAdd: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.1"
                      placeholder="B.C. (8.6)"
                      value={rxForm.odBaseCurve}
                      onChange={(e) => setRxForm({ ...rxForm, odBaseCurve: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.1"
                      placeholder="DIA (14.2)"
                      value={rxForm.odDiameter}
                      onChange={(e) => setRxForm({ ...rxForm, odDiameter: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <div className="text-[10px] font-mono uppercase text-slate-500 font-semibold">
                    OS (Left Eye)
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    <input
                      type="number"
                      step="0.25"
                      placeholder="SPH (-2.50)"
                      value={rxForm.osSphere}
                      onChange={(e) => setRxForm({ ...rxForm, osSphere: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.25"
                      placeholder="CYL (-0.75)"
                      value={rxForm.osCyl}
                      onChange={(e) => setRxForm({ ...rxForm, osCyl: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      min={0}
                      max={180}
                      placeholder="AXIS (90)"
                      value={rxForm.osAxis}
                      onChange={(e) => setRxForm({ ...rxForm, osAxis: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.25"
                      placeholder="ADD (+1.50)"
                      value={rxForm.osAdd}
                      onChange={(e) => setRxForm({ ...rxForm, osAdd: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.1"
                      placeholder="B.C. (8.6)"
                      value={rxForm.osBaseCurve}
                      onChange={(e) => setRxForm({ ...rxForm, osBaseCurve: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.1"
                      placeholder="DIA (14.2)"
                      value={rxForm.osDiameter}
                      onChange={(e) => setRxForm({ ...rxForm, osDiameter: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <input
                      type="number"
                      step="0.5"
                      placeholder="PD mm (62.5)"
                      value={rxForm.pd}
                      onChange={(e) => setRxForm({ ...rxForm, pd: e.target.value })}
                      className="px-2 py-1.5 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <input
                      type="text"
                      placeholder="Clinical notes / remarks"
                      value={rxForm.notes}
                      onChange={(e) => setRxForm({ ...rxForm, notes: e.target.value })}
                      className="col-span-2 px-2 py-1.5 rounded border border-[#E2E8F0] bg-white text-[11px] focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={savingRx}
                    className="w-full min-h-[34px] rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition"
                  >
                    {savingRx ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    <span>Save Prescription</span>
                  </button>
                </form>
              )}

              {detailLoading ? (
                <div className="py-4 text-center text-slate-400 font-mono text-[11px]">
                  Loading Rx history...
                </div>
              ) : rxHistory.length === 0 ? (
                <div className="py-3 text-center text-slate-400 text-[11px]">
                  No optical prescription recorded yet. Click New Rx above to add one.
                </div>
              ) : (
                <div className="space-y-2">
                  {rxHistory.slice(0, 5).map((rx, idx) => (
                    <div
                      key={rx.id}
                      className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${
                        idx === 0 ? 'bg-[#EFF6FF] border-[#BFDBFE]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                        <span className={idx === 0 ? 'text-[#1D4ED8] font-semibold' : ''}>
                          {idx === 0 ? 'LATEST RX' : 'PREVIOUS RX'}
                        </span>
                        <span>{formatQatarDateTime(rx.createdAt)}</span>
                      </div>
                      <div className="grid grid-cols-7 gap-1 font-mono text-[10px] text-center bg-white border border-[#E2E8F0] rounded p-1.5">
                        <span className="text-left font-semibold text-slate-700">EYE</span>
                        <span className="text-slate-500">SPH</span>
                        <span className="text-slate-500">CYL</span>
                        <span className="text-slate-500">AXIS</span>
                        <span className="text-slate-500">ADD</span>
                        <span className="text-slate-500">B.C.</span>
                        <span className="text-slate-500">DIA</span>

                        <span className="text-left font-bold text-[#0B1220]">OD</span>
                        <span>{fmtRxNum(rx.odSphere)}</span>
                        <span>{fmtRxNum(rx.odCyl)}</span>
                        <span>{rx.odAxis !== null ? `${rx.odAxis}°` : '—'}</span>
                        <span>{fmtRxNum(rx.odAdd)}</span>
                        <span>{rx.odBaseCurve != null ? rx.odBaseCurve.toFixed(1) : '—'}</span>
                        <span>{rx.odDiameter != null ? rx.odDiameter.toFixed(1) : '—'}</span>

                        <span className="text-left font-bold text-[#0B1220]">OS</span>
                        <span>{fmtRxNum(rx.osSphere)}</span>
                        <span>{fmtRxNum(rx.osCyl)}</span>
                        <span>{rx.osAxis !== null ? `${rx.osAxis}°` : '—'}</span>
                        <span>{fmtRxNum(rx.osAdd)}</span>
                        <span>{(rx.osBaseCurve ?? rx.odBaseCurve) != null ? (rx.osBaseCurve ?? rx.odBaseCurve)!.toFixed(1) : '—'}</span>
                        <span>{(rx.osDiameter ?? rx.odDiameter) != null ? (rx.osDiameter ?? rx.odDiameter)!.toFixed(1) : '—'}</span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-600 pt-0.5">
                        <span>PD: {rx.pd !== null ? `${rx.pd} mm` : '—'}</span>
                        {rx.notes && <span className="truncate max-w-[220px] italic">{rx.notes}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Order & Billing History + 1-Click Reorder */}
            <div className="p-3.5 rounded-xl bg-white border border-[#E2E8F0] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[#0B1220]">
                  <ShoppingCart size={14} className="text-[#1D4ED8]" />
                  <span>Order &amp; Billing History</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">{recentOrders.length} recent</span>
              </div>

              {detailLoading ? (
                <div className="py-3 text-center text-slate-400 font-mono text-[11px]">Loading order history...</div>
              ) : recentOrders.length === 0 ? (
                <div className="py-3 text-center text-slate-400 text-[11px]">No orders recorded yet.</div>
              ) : (
                <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-0.5">
                  {recentOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="p-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold text-[#0B1220]">
                          <span>{ord.invoiceNumber || ord.orderNumber}</span>
                          <span className="px-1.5 py-0.2 rounded bg-white border border-[#E2E8F0] text-[9px] text-slate-600 font-normal">
                            {ord.paymentMethod}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {formatQatarDateTime(ord.createdAt)} · {ord.items.length} item(s) · {formatQar(ord.totalQar)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setInspectingOrder(ord)}
                          title="Inspect items in order"
                          className="p-1.5 rounded border border-[#E2E8F0] bg-white text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] cursor-pointer"
                        >
                          <Eye size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartSaleInPos(selectedCustomer, ord.items)}
                          title="1-Click Reorder into POS cart"
                          className="px-2 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-[10px] font-semibold inline-flex items-center gap-1 hover:bg-[#DBEAFE] cursor-pointer"
                        >
                          <RotateCcw size={10} /> Reorder
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Order Inspector Modal */}
      <ResponsiveDialog
        open={Boolean(inspectingOrder)}
        onClose={() => setInspectingOrder(null)}
        maxWidthClass="sm:max-w-lg"
        icon={<Eye size={16} className="text-[#1D4ED8]" />}
        title={inspectingOrder ? `${inspectingOrder.invoiceNumber || inspectingOrder.orderNumber}` : 'Order Inspector'}
        subtitle={inspectingOrder ? `${formatQatarDateTime(inspectingOrder.createdAt)} · ${inspectingOrder.orderSource}` : ''}
      >
        {inspectingOrder && (
          <div className="space-y-3 text-xs">
            <div className="divide-y divide-slate-100 border border-[#E2E8F0] rounded-lg overflow-hidden">
              {inspectingOrder.items.map((it) => (
                <div key={it.id} className="p-2.5 flex items-center justify-between gap-2 bg-white">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0B1220] truncate">{it.productTitle}</div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {it.isPlano ? 'Plano (0.00)' : `PWR ${it.power ?? '—'}${it.cylinder ? ` / CYL ${it.cylinder}` : ''}${it.axis ? ` / AX ${it.axis}°` : ''}`} · Qty {it.quantity}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-[#0B1220] shrink-0">{formatQar(it.totalPriceQar)}</div>
                </div>
              ))}
            </div>
            <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1 font-mono text-[11px]">
              <div className="flex justify-between"><span>Subtotal</span><span>{formatQar(inspectingOrder.subtotalQar)}</span></div>
              {inspectingOrder.discountQar > 0 && <div className="flex justify-between text-rose-700"><span>Discount</span><span>-{formatQar(inspectingOrder.discountQar)}</span></div>}
              {inspectingOrder.deliveryFeeQar > 0 && <div className="flex justify-between"><span>Delivery</span><span>{formatQar(inspectingOrder.deliveryFeeQar)}</span></div>}
              <div className="flex justify-between font-bold text-sm pt-1 border-t border-[#E2E8F0]"><span>Total ({inspectingOrder.paymentMethod})</span><span>{formatQar(inspectingOrder.totalQar)}</span></div>
            </div>
            <div className="flex justify-end gap-2">
              {selectedCustomer && (
                <button
                  type="button"
                  onClick={() => {
                    const ord = inspectingOrder;
                    setInspectingOrder(null);
                    handleStartSaleInPos(selectedCustomer, ord.items);
                  }}
                  className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw size={12} /> Reorder in POS
                </button>
              )}
              <button
                type="button"
                onClick={() => setInspectingOrder(null)}
                className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 font-medium hover:bg-[#F8FAFC] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </ResponsiveDialog>

      {/* Add / Edit Customer Modal */}
      <ResponsiveDialog
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        maxWidthClass="sm:max-w-sm"
        icon={
          editingCustomer ? (
            <Pencil size={16} className="text-[#1D4ED8]" />
          ) : (
            <UserPlus size={16} className="text-[#1D4ED8]" />
          )
        }
        title={editingCustomer ? 'Edit Customer Profile' : 'Add Customer Profile'}
        subtitle="Client Directory & Store Credit"
      >
        <form onSubmit={handleSaveCustomer} className="space-y-3">
          <div>
            <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
              Mobile Phone Number <span className="text-rose-600">*</span>
            </label>
            <input
              type="tel"
              required
              autoFocus
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+974 5512 3456"
              className="w-full text-[16px] sm:text-xs px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 focus:outline-none"
            />
            {editingCustomer && (
              <p className="text-[10px] text-slate-400 mt-1">
                Phone cannot change if orders, invoices, Rx records, or store credit already exist.
              </p>
            )}
          </div>

          <div>
            <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
              Full Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Fatima Al-Kuwari"
              className="w-full text-[16px] sm:text-xs px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
              Email Address
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.qa"
              className="w-full text-[16px] sm:text-xs px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">Tag</label>
              <SearchableSelect
                value={tag}
                onChange={setTag}
                options={CUSTOMER_TAG_OPTIONS}
                placeholder="Select tag..."
                searchPlaceholder="Search tag..."
              />
            </div>
            <div>
              <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
                Credit (QAR)
              </label>
              <input
                type="number"
                step="0.01"
                value={credit}
                onChange={(e) => setCredit(e.target.value)}
                placeholder="0.00"
                className="w-full text-[16px] sm:text-xs px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 focus:outline-none"
              />
            </div>
          </div>

          {!userIsAdmin && creditChanged && (
            <div>
              <label className="block text-[10px] font-mono text-amber-700 uppercase mb-1">
                Manager PIN (Required to modify Store Credit)
              </label>
              <input
                type="password"
                required
                value={modalPin}
                onChange={(e) => setModalPin(e.target.value)}
                placeholder="Enter Admin PIN"
                className="w-full text-xs px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg font-mono text-[#0B1220]"
              />
            </div>
          )}

          {formError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900 flex items-start gap-1.5">
              <AlertCircle size={13} className="text-rose-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="min-h-[42px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCustomer}
              className="min-h-[42px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 shadow-xs"
            >
              {savingCustomer ? (
                <Loader2 size={13} className="animate-spin text-blue-200" />
              ) : (
                <Check size={13} />
              )}
              <span>{editingCustomer ? 'Save Changes' : 'Save Client'}</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>

      {/* Guarded Delete Customer Modal */}
      <ResponsiveDialog
        open={Boolean(deletingCustomer)}
        onClose={() => setDeletingCustomer(null)}
        maxWidthClass="sm:max-w-sm"
        icon={<Trash2 size={16} className="text-rose-600" />}
        title={`Delete ${deletingCustomer?.fullName || deletingCustomer?.phone || 'Customer'}?`}
        subtitle="Blocked if customer has orders, invoices, Rx, or store credit"
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={handleConfirmDelete} className="space-y-3 text-xs">
          {deleteError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono">
              {deleteError}
            </div>
          )}

          <p className="text-slate-700">
            Permanently delete <b>{deletingCustomer?.fullName || 'Customer'}</b> (
            <span className="font-mono">{deletingCustomer?.phone}</span>)? Profiles linked to any
            order, invoice, optical prescription, or positive store credit balance cannot be deleted.
          </p>

          {!userIsAdmin && (
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Manager PIN Required</label>
              <input
                type="password"
                required
                value={deletePin}
                onChange={(e) => setDeletePin(e.target.value)}
                placeholder="Enter Admin PIN"
                className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setDeletingCustomer(null)}
              className="min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] text-slate-700 font-medium hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isDeleting}
              className="min-h-[38px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isDeleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
              <span>Confirm Delete</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>
    </Shell>
  );
}
