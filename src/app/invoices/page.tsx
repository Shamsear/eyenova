'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/layout/shell';
import { formatQar, formatQatarDateTime, formatInvoiceNumber } from '@/lib/utils';
import { downloadReceiptPdf, downloadA4InvoicePdf } from '@/lib/receipt-pdf';
import { downloadDeliveryNotePdf, downloadInvoicesListPdf } from '@/lib/invoices-pdf';
import { buildWhatsAppReceiptMessage, openWhatsAppChat } from '@/lib/whatsapp';
import { ProductItem, ReceiptPayload } from '@/lib/types';
import { useSessionStore } from '@/stores/session-store';
import { usePosStore } from '@/stores/pos-store';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable, Column } from '@/components/shared/data-table';
import { StatusIndicator, StatusVariant } from '@/components/shared/status-indicator';
import {
  Download,
  FileText,
  RotateCcw,
  Eye,
  Printer,
  Loader2,
  AlertTriangle,
  Pencil,
  Building2,
  Trash2,
  MessageCircle,
  Banknote,
  ShoppingCart,
  Truck,
  CheckCircle2,
} from 'lucide-react';
import { AnimatedQar } from '@/components/shared/animated-number';
import { ThermalReceiptBill } from '@/components/shared/thermal-receipt-bill';
import { A4InvoiceBill } from '@/components/shared/a4-invoice-bill';
import { PrintReceiptArea } from '@/components/shared/print-receipt';
import { EditInvoiceModal } from '@/components/shared/edit-invoice-modal';
import { AggregatorSettlementModal } from '@/components/invoices/aggregator-settlement-modal';
import { DeliveryPaymentModal } from '@/components/orders/delivery-payment-modal';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { SlideOverDrawer } from '@/components/ui/slide-over-drawer';

interface InvoiceLineRow {
  id: string;
  productId: string;
  sku?: string;
  name: string;
  nameAr?: string;
  specs: string;
  quantity: number;
  unitPrice: number;
  lensPrice?: number;
  total: number;
  power?: number | null;
  cylinder?: number | null;
  axis?: number | null;
  isPlano?: boolean;
  isBackorder?: boolean;
  batchId?: string | null;
  product?: ProductItem | null;
}

interface InvoiceRow {
  id: string;
  orderId?: string | null;
  invoiceNumber: string;
  orderNumber: string;
  orderStatus?: string;
  paymentStatus?: string;
  customerId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  status: string;
  trackingNumber?: string | null;
  notes?: string | null;
  subtotalQar: number;
  discountQar: number;
  taxTotalQar: number;
  deliveryFeeQar: number;
  totalQar: number;
  refundedAmountQar?: number;
  issuedAt: string | null;
  createdAt: string;
  salespersonName: string;
  paymentMethod: string;
  paymentReference?: string;
  channel: string;
  orderSource?: string;
  itemsCount: number;
  items: InvoiceLineRow[];
}

const STATUS_FILTERS = [
  { id: 'ALL', label: 'All Statuses' },
  { id: 'PENDING_SETTLEMENT', label: 'Pending Settlement' },
  { id: 'PAID', label: 'Paid' },
  { id: 'ISSUED', label: 'Unpaid / COD' },
  { id: 'PARTIALLY_REFUNDED', label: 'Partially Refunded' },
  { id: 'REFUNDED', label: 'Refunded' },
];

const CHANNEL_FILTERS = [
  { id: 'ALL', label: 'All Channels' },
  { id: 'IN_STORE_POS', label: 'In-Store POS' },
  { id: 'SNOONU', label: 'Snoonu' },
  { id: 'TALABAT', label: 'Talabat' },
  { id: 'RAFEEQ', label: 'Rafeeq' },
  { id: 'WEBSITE', label: 'Website' },
  { id: 'WHATSAPP', label: 'WhatsApp' },
];

const DATE_PRESETS = [
  { id: 'ALL', label: 'All Dates' },
  { id: 'TODAY', label: 'Today' },
  { id: 'WEEK', label: 'Last 7d' },
  { id: 'MONTH', label: 'This Month' },
];

interface CompanyProfileSummary {
  nameEn?: string;
  nameAr?: string;
  addressEn?: string;
  addressAr?: string;
  phone?: string;
  crNumber?: string;
  website?: string;
}

export function statusToVariant(status: string): StatusVariant {
  switch (status.toUpperCase()) {
    case 'PAID':
      return 'success';
    case 'ISSUED':
    case 'PENDING_SETTLEMENT':
    case 'PARTIALLY_REFUNDED':
    case 'REFUNDED':
      return 'warning';
    case 'CANCELLED':
    case 'VOID':
      return 'danger';
    default:
      return 'neutral';
  }
}

export default function InvoicesPage() {
  const router = useRouter();
  const { canRefund, isAdmin, user, store } = useSessionStore();
  const { startEditingInvoice, showToast } = usePosStore();

  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [selectedChannel, setSelectedChannel] = useState('ALL');
  const [datePreset, setDatePreset] = useState('ALL');
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRow | null>(null);
  const [billPreviewMode, setBillPreviewMode] = useState<'A4' | '80MM'>('A4');
  const [companyProfile, setCompanyProfile] = useState<CompanyProfileSummary | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<InvoiceRow | null>(null);

  // Settlement modal state (supports batch OR single-bill focus)
  const [isSettlementModalOpen, setIsSettlementModalOpen] = useState(false);
  const [settlementPlatform, setSettlementPlatform] = useState<'SNOONU' | 'TALABAT' | 'RAFEEQ'>('SNOONU');
  const [settlementFocusId, setSettlementFocusId] = useState<string | null>(null);

  // Delivery COD Collection modal
  const [codCollectInvoice, setCodCollectInvoice] = useState<InvoiceRow | null>(null);

  // Full / Partial Return Refund state
  const [refundModalInvoice, setRefundModalInvoice] = useState<InvoiceRow | null>(null);
  const [refundReason, setRefundReason] = useState('CUSTOMER_RETURN');
  const [refundCustomReason, setRefundCustomReason] = useState('');
  const [refundDestination, setRefundDestination] = useState<'STORE_CREDIT' | 'CASH' | 'BANK'>('STORE_CREDIT');
  const [refundRestock, setRefundRestock] = useState(true);
  const [managerPin, setManagerPin] = useState('');
  const [returnQtyByLine, setReturnQtyByLine] = useState<Record<string, number>>({});
  const [refunding, setRefunding] = useState(false);
  const [refundError, setRefundError] = useState('');

  const fetchInvoices = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/invoices?limit=500', { cache: 'no-store' });
      const data = await res.json();
      if (data.invoices) setInvoices(data.invoices);
      if (data.companyProfile) setCompanyProfile(data.companyProfile);
    } catch (err) {
      console.error('Error loading invoices:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInvoices();
  }, []);

  const handleEditSuccess = (updatedData: Record<string, unknown>) => {
    fetchInvoices();
    const updatedId = typeof updatedData.id === 'string' ? updatedData.id : undefined;
    if (selectedInvoice && (!updatedId || selectedInvoice.id === updatedId)) {
      setSelectedInvoice((prev) =>
        prev ? ({ ...prev, ...updatedData } as InvoiceRow) : null
      );
    }
  };

  const openRefundModal = (inv: InvoiceRow) => {
    const initialQty: Record<string, number> = {};
    for (const item of inv.items || []) {
      initialQty[item.id] = item.quantity;
    }
    setReturnQtyByLine(initialQty);
    setRefundReason('CUSTOMER_RETURN');
    setRefundCustomReason('');
    setRefundDestination('STORE_CREDIT');
    setRefundRestock(true);
    setManagerPin('');
    setRefundError('');
    setRefundModalInvoice(inv);
  };

  const computedPartialRefundTotal = useMemo(() => {
    if (!refundModalInvoice) return 0;
    const maxRem = Math.max(0, Number(refundModalInvoice.totalQar) - Number(refundModalInvoice.refundedAmountQar || 0));
    const items = refundModalInvoice.items || [];
    if (items.length === 0) return maxRem;
    const rawSum = items.reduce((sum, it) => {
      const q = Math.max(0, Math.min(it.quantity, returnQtyByLine[it.id] ?? 0));
      const unitEff = it.quantity > 0 ? it.total / it.quantity : it.unitPrice;
      return sum + q * unitEff;
    }, 0);
    return Math.min(maxRem, Math.round(rawSum * 100) / 100);
  }, [refundModalInvoice, returnQtyByLine]);

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundModalInvoice) return;

    if (!canRefund() && !managerPin.trim()) {
      setRefundError('Manager PIN is required for staff operators to authorize a refund.');
      return;
    }

    if (computedPartialRefundTotal <= 0) {
      setRefundError('Select at least 1 item quantity to refund.');
      return;
    }

    setRefunding(true);
    setRefundError('');
    try {
      const itemsToReturn = (refundModalInvoice.items || [])
        .map((it) => {
          const qty = Math.max(0, Math.min(it.quantity, returnQtyByLine[it.id] ?? 0));
          const unitEff = it.quantity > 0 ? it.total / it.quantity : it.unitPrice;
          return {
            orderItemId: it.id,
            productId: it.productId,
            productTitle: it.name,
            quantityToReturn: qty,
            refundAmountQar: Math.round(qty * unitEff * 100) / 100,
            restockToInventory: refundRestock,
            batchId: it.batchId,
            power: it.power,
            cylinder: it.cylinder,
            axis: it.axis,
          };
        })
        .filter((r) => r.quantityToReturn > 0);

      const res = await fetch(`/api/invoices/${refundModalInvoice.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: refundReason,
          customReason: refundCustomReason.trim() || undefined,
          refundDestination,
          refundStock: refundRestock,
          managerPin: managerPin.trim() || undefined,
          itemsToReturn,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Refund failed');

      showToast(
        'Refund Processed',
        `Return ${data.returnNum || ''} (${formatQar(data.refundedAmountQar || computedPartialRefundTotal)} -> ${refundDestination})`,
        true
      );
      setRefundModalInvoice(null);
      setSelectedInvoice(null);
      fetchInvoices();
    } catch (err: unknown) {
      setRefundError(err instanceof Error ? err.message : 'Refund processing error');
    } finally {
      setRefunding(false);
    }
  };

  const handleDeleteInvoice = async (inv: InvoiceRow) => {
    if (!window.confirm(`Delete unpaid invoice ${inv.invoiceNumber}? Paid/posted bills are strictly protected.`)) {
      return;
    }
    try {
      const res = await fetch(`/api/invoices/${inv.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Delete rejected');
      showToast('Invoice Deleted', `Removed ${inv.invoiceNumber}`, true);
      if (selectedInvoice?.id === inv.id) setSelectedInvoice(null);
      fetchInvoices();
    } catch (err: unknown) {
      showToast('Cannot Delete Invoice', err instanceof Error ? err.message : 'Delete failed', false);
    }
  };

  const handleEditInPos = (inv: InvoiceRow) => {
    if (!inv.orderId) {
      showToast('Unavailable', 'This invoice has no editable POS order record.', false);
      return;
    }
    if (['REFUNDED', 'CANCELLED'].includes(inv.status.toUpperCase())) {
      showToast('Cannot Edit', 'Refunded or cancelled invoices cannot be reloaded into POS.', false);
      return;
    }
    const ch = (inv.orderSource || inv.channel || 'IN_STORE_POS').toUpperCase();
    const validChannel = (['IN_STORE_POS', 'TALABAT', 'SNOONU', 'RAFEEQ', 'WHATSAPP', 'WEBSITE'].includes(ch)
      ? ch
      : 'IN_STORE_POS') as 'IN_STORE_POS' | 'TALABAT' | 'SNOONU' | 'RAFEEQ' | 'WHATSAPP' | 'WEBSITE';

    startEditingInvoice({
      orderId: inv.orderId,
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      orderChannel: validChannel,
      discountAmount: inv.discountQar,
      deliveryFee: inv.deliveryFeeQar,
      customer: {
        id: inv.customerId || null,
        name: inv.customerName,
        phone: inv.customerPhone === '—' ? '' : inv.customerPhone,
        email: inv.customerEmail || '',
      },
      lines: inv.items.map((it) => ({
        lineId: `EDIT_${it.id}`,
        productId: it.productId,
        sku: it.sku || '',
        barcode: null,
        titleEn: it.name,
        titleAr: it.nameAr || null,
        unitPrice: it.unitPrice,
        lensPrice: it.lensPrice || 0,
        quantity: it.quantity,
        eye: '',
        power: it.power !== null && it.power !== undefined ? String(it.power) : null,
        cylinder: it.cylinder !== null && it.cylinder !== undefined ? String(it.cylinder) : null,
        axis: it.axis ?? null,
        addPower: null,
        isPlano: Boolean(it.isPlano),
        batchId: it.batchId || null,
        lensSummary: it.specs || 'Standard',
        imageUrl: it.product?.imageUrl || null,
        stockQuantity: (it.product?.stockQuantity || 0) + it.quantity,
        productType: it.product?.productType,
        availablePowers: it.product?.availablePowers,
        hasPlanoOption: it.product?.hasPlanoOption,
        batches: it.product?.batches,
      })),
    });
    router.push('/pos');
  };

  const toReceiptPayload = (inv: InvoiceRow): ReceiptPayload => {
    const dt = inv.issuedAt ? new Date(inv.issuedAt) : new Date(inv.createdAt);
    const items = (inv.items || []).map((it) => ({
      name: it.name,
      nameAr: it.nameAr,
      specs: it.specs,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      total: it.total,
    }));
    const itemsSum = items.reduce((acc, it) => acc + (it.total || it.quantity * it.unitPrice), 0);
    const discount = Number(inv.discountQar) || 0;
    const deliveryFee = Number(inv.deliveryFeeQar) || 0;
    const taxAmount = Number(inv.taxTotalQar) || 0;
    const total = Number(inv.totalQar) || 0;
    const subtotal =
      items.length > 0
        ? itemsSum
        : Number(inv.subtotalQar) || Math.max(0, total + discount - deliveryFee - taxAmount);

    return {
      invoiceNumber: inv.invoiceNumber,
      orderNumber: inv.orderNumber,
      status: inv.status,
      date: dt.toLocaleDateString('en-GB'),
      time: dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      storeNameEn: companyProfile?.nameEn || store?.name || 'EyeNova Optical - 02 Mall, Al Kheesa',
      storeNameAr: companyProfile?.nameAr || 'آي نوفا للتجارة البصرية',
      addressEn: companyProfile?.addressEn || store?.address || '02 Mall, 79 Street 773, Al Kheesa',
      addressAr: companyProfile?.addressAr || '',
      phone: companyProfile?.phone || store?.phone || '+974 6633 7371',
      crNumber: companyProfile?.crNumber || '',
      vatNumber: '',
      website: companyProfile?.website || 'eyenova.com.qa',
      cashierName: inv.salespersonName || user?.fullName || 'Cashier',
      customerName: inv.customerName,
      customerPhone: inv.customerPhone,
      customerEmail: inv.customerEmail || undefined,
      paymentMethod: inv.paymentMethod,
      paymentReference: inv.paymentReference,
      trackingNumber: inv.trackingNumber || undefined,
      items,
      subtotal,
      discount,
      taxRate: 0,
      taxAmount,
      deliveryFee,
      total,
    };
  };

  const filteredInvoices = useMemo(() => {
    const now = new Date();
    const qToday = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });
    const qMonth = qToday.slice(0, 7);
    const weekAgoMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;

    return invoices.filter((inv) => {
      if (selectedStatus !== 'ALL' && inv.status !== selectedStatus) return false;
      if (selectedChannel !== 'ALL' && (inv.channel || inv.orderSource || 'IN_STORE_POS') !== selectedChannel) {
        return false;
      }
      if (datePreset !== 'ALL') {
        const dt = new Date(inv.issuedAt || inv.createdAt);
        const dtStr = dt.toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });
        if (datePreset === 'TODAY' && dtStr !== qToday) return false;
        if (datePreset === 'MONTH' && !dtStr.startsWith(qMonth)) return false;
        if (datePreset === 'WEEK' && dt.getTime() < weekAgoMs) return false;
      }
      return true;
    });
  }, [invoices, selectedStatus, selectedChannel, datePreset]);

  const columns: Column<InvoiceRow>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice #',
      render: (row) => (
        <span className="font-mono font-semibold text-[#0B1220] truncate block">
          {row.invoiceNumber}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Date & Time',
      priority: 'standard',
      render: (row) => (
        <span className="font-mono text-[11px] text-slate-500 truncate block">
          {formatQatarDateTime(row.issuedAt || row.createdAt)}
        </span>
      ),
    },
    {
      key: 'customerName',
      header: 'Customer',
      render: (row) => (
        <div className="truncate">
          <span className="font-medium text-[#0B1220] truncate block leading-tight">{row.customerName}</span>
          <span className="text-[10px] text-slate-400 font-mono truncate block leading-tight">
            {row.customerPhone || 'Counter Client'}
          </span>
        </div>
      ),
    },
    {
      key: 'channel',
      header: 'Channel',
      priority: 'standard',
      render: (row) => (
        <span className="text-[10px] font-mono text-slate-500 uppercase truncate block">
          {row.channel?.replace('_', ' ') || 'POS'}
        </span>
      ),
    },
    {
      key: 'paymentMethod',
      header: 'Payment',
      priority: 'standard',
      render: (row) => (
        <span className="text-[11px] font-mono text-slate-600 truncate block">
          {row.paymentMethod}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <StatusIndicator status={row.status} variant={statusToVariant(row.status)} />
      ),
    },
    {
      key: 'totalQar',
      header: 'Total',
      align: 'right',
      render: (row) => (
        <AnimatedQar
          value={row.totalQar}
          className="font-mono font-semibold text-[#0B1220] tabular-nums truncate block justify-end"
        />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => {
        const isPendingSettle = row.status === 'PENDING_SETTLEMENT' && ['SNOONU', 'TALABAT', 'RAFEEQ'].includes((row.channel || '').toUpperCase());
        const isUnpaidCod = row.status === 'ISSUED' || (row.paymentMethod === 'CASH_ON_DELIVERY' && row.paymentStatus !== 'PAID');
        return (
          <div className="flex items-center justify-end gap-1">
            {isPendingSettle && isAdmin() && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const plat = (row.channel || 'SNOONU').toUpperCase() as 'SNOONU' | 'TALABAT' | 'RAFEEQ';
                  setSettlementPlatform(plat);
                  setSettlementFocusId(row.id);
                  setIsSettlementModalOpen(true);
                }}
                title="Settle single aggregator bill"
                className="px-2 h-7 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-mono font-semibold cursor-pointer"
              >
                Settle
              </button>
            )}
            {isUnpaidCod && row.orderId && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCodCollectInvoice(row);
                }}
                title="Collect COD Delivery Payment"
                className="px-2 h-7 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-mono font-semibold cursor-pointer flex items-center gap-1"
              >
                <Banknote size={11} /> Collect
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedInvoice(row);
              }}
              title="View invoice details"
              className="w-7 h-7 flex items-center justify-center text-slate-500 hover:text-[#1D4ED8] rounded-md hover:bg-[#EFF6FF] transition cursor-pointer"
            >
              <Eye size={14} />
            </button>
            {isAdmin() && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingInvoice(row);
                }}
                title="Edit invoice"
                className="w-7 h-7 flex items-center justify-center text-slate-500 hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition cursor-pointer"
              >
                <Pencil size={13} />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                downloadReceiptPdf(toReceiptPayload(row));
              }}
              title="Download 80mm receipt PDF"
              className="w-7 h-7 flex items-center justify-center text-slate-500 hover:text-[#0B1220] rounded-md hover:bg-[#F8FAFC] transition cursor-pointer"
            >
              <Download size={13} />
            </button>
            {row.status !== 'REFUNDED' && row.status !== 'CANCELLED' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openRefundModal(row);
                }}
                title="Return / Refund items"
                className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-md hover:bg-rose-50 transition cursor-pointer"
              >
                <RotateCcw size={13} />
              </button>
            )}
            {isAdmin() && row.status === 'ISSUED' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteInvoice(row);
                }}
                title="Delete unpaid invoice"
                className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-rose-700 rounded-md hover:bg-rose-50 transition cursor-pointer"
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <Shell title="Invoices & Receipts" subtitle="Register Billing History">
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        <PageHeader
          title="Invoices Registry"
          subtitle={`${filteredInvoices.length} Shown (${invoices.length} Total)`}
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search by invoice #, customer name, phone..."
          filters={STATUS_FILTERS}
          activeFilter={selectedStatus}
          onFilterChange={setSelectedStatus}
          primaryAction={{
            label: 'Aggregator Settlement',
            icon: Building2,
            onClick: () => {
              setSettlementFocusId(null);
              setIsSettlementModalOpen(true);
            },
          }}
        />

        {/* Secondary Filter Strip: Channel Pills + Date Presets + List PDF Export */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {CHANNEL_FILTERS.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setSelectedChannel(ch.id)}
                className={`h-7 px-2.5 rounded-lg border font-mono transition cursor-pointer shrink-0 ${
                  selectedChannel === ch.id
                    ? 'bg-[#0B1220] text-white border-[#0B1220]'
                    : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                {ch.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded-lg border border-[#E2E8F0]">
              {DATE_PRESETS.map((dp) => (
                <button
                  key={dp.id}
                  type="button"
                  onClick={() => setDatePreset(dp.id)}
                  className={`h-6 px-2 rounded-md font-mono transition cursor-pointer ${
                    datePreset === dp.id ? 'bg-white text-[#1D4ED8] font-semibold shadow-2xs' : 'text-slate-600 hover:text-[#0B1220]'
                  }`}
                >
                  {dp.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                downloadInvoicesListPdf(filteredInvoices, {
                  filterLabel: `${selectedStatus} / ${selectedChannel} / ${datePreset}`,
                  companyName: companyProfile?.nameEn,
                })
              }
              disabled={filteredInvoices.length === 0}
              className="h-7 px-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] text-slate-700 font-mono flex items-center gap-1 cursor-pointer disabled:opacity-40 transition"
            >
              <FileText size={12} className="text-[#1D4ED8]" /> Export List PDF
            </button>
          </div>
        </div>

        <DataTable
          data={filteredInvoices}
          columns={columns}
          keyExtractor={(inv) => inv.id}
          loading={loading}
          searchQuery={search}
          searchFields={[
            (inv) => inv.invoiceNumber,
            (inv) => inv.customerName,
            (inv) => inv.customerPhone,
            (inv) => inv.salespersonName,
          ]}
          pageSize={15}
          pageSizeOptions={[15, 25, 50, 100]}
          onRowClick={(inv) => setSelectedInvoice(inv)}
          renderCard={(inv) => (
            <>
              <div className="flex items-center justify-between gap-2 min-w-0 pb-1 border-b border-[#E2E8F0]">
                <span className="font-mono font-semibold text-xs text-[#0B1220] truncate">
                  {inv.invoiceNumber}
                </span>
                <StatusIndicator status={inv.status} variant={statusToVariant(inv.status)} />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] min-w-0 text-slate-600">
                <span className="truncate">{inv.customerName || 'Walk-in Client'}</span>
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  {formatQatarDateTime(inv.issuedAt || inv.createdAt)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E2E8F0]">
                <AnimatedQar
                  value={inv.totalQar}
                  className="font-mono font-semibold text-xs text-[#0B1220] tabular-nums"
                />
                <div className="flex items-center gap-1.5 shrink-0 text-xs">
                  {isAdmin() && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingInvoice(inv);
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] font-mono text-[11px] cursor-pointer flex items-center gap-1"
                    >
                      <Pencil size={11} /> Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedInvoice(inv);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-mono text-[11px] font-semibold cursor-pointer transition"
                  >
                    View
                  </button>
                </div>
              </div>
            </>
          )}
        />
      </div>

      {/* Invoice Slide-Over Inspector Drawer */}
      <SlideOverDrawer
        open={!!selectedInvoice}
        onClose={() => setSelectedInvoice(null)}
        widthClass={billPreviewMode === 'A4' ? 'sm:w-[820px]' : 'sm:w-[480px]'}
        title={selectedInvoice ? `Invoice ${formatInvoiceNumber(selectedInvoice.invoiceNumber)}` : ''}
        subtitle={
          selectedInvoice
            ? `${selectedInvoice.customerName || 'Walk-in Client'} • ${formatQatarDateTime(
                selectedInvoice.issuedAt || selectedInvoice.createdAt
              )}`
            : undefined
        }
        badge={
          selectedInvoice ? (
            <StatusIndicator
              status={selectedInvoice.status}
              variant={statusToVariant(selectedInvoice.status)}
            />
          ) : undefined
        }
        footer={
          selectedInvoice && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {isAdmin() && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditingInvoice(selectedInvoice)}
                      className="min-h-[38px] px-2.5 border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg text-xs font-semibold text-[#1D4ED8] flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil size={12} /> Edit
                    </button>
                    {selectedInvoice.orderId &&
                      !['REFUNDED', 'CANCELLED'].includes(selectedInvoice.status.toUpperCase()) && (
                        <button
                          type="button"
                          onClick={() => handleEditInPos(selectedInvoice)}
                          className="min-h-[38px] px-2.5 border border-amber-200 bg-amber-50 hover:bg-amber-100 rounded-lg text-xs font-semibold text-amber-900 flex items-center gap-1 cursor-pointer"
                        >
                          <ShoppingCart size={12} /> Edit in POS
                        </button>
                      )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const ok = openWhatsAppChat(
                      selectedInvoice.customerPhone,
                      buildWhatsAppReceiptMessage(toReceiptPayload(selectedInvoice))
                    );
                    if (!ok) {
                      showToast('Phone Missing', 'Customer phone is required for WhatsApp.', false);
                    }
                  }}
                  className="min-h-[38px] px-2.5 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-lg text-xs font-medium text-emerald-800 flex items-center gap-1 cursor-pointer"
                >
                  <MessageCircle size={12} /> WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => downloadA4InvoicePdf(toReceiptPayload(selectedInvoice))}
                  className="min-h-[38px] px-2.5 border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] rounded-lg text-xs font-semibold text-[#0B1220] flex items-center gap-1 cursor-pointer"
                >
                  <Download size={12} /> A4 PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadDeliveryNotePdf({
                      orderNumber: selectedInvoice.orderNumber,
                      invoiceNumber: selectedInvoice.invoiceNumber,
                      orderSource: selectedInvoice.channel,
                      customerName: selectedInvoice.customerName,
                      customerPhone: selectedInvoice.customerPhone,
                      trackingNumber: selectedInvoice.trackingNumber,
                      paymentMethod: selectedInvoice.paymentMethod,
                      paymentStatus: selectedInvoice.status,
                      totalQar: selectedInvoice.totalQar,
                      notes: selectedInvoice.notes,
                      createdAt: selectedInvoice.issuedAt || selectedInvoice.createdAt,
                      items: selectedInvoice.items.map((it) => ({
                        name: it.name,
                        specs: it.specs,
                        quantity: it.quantity,
                        unitPrice: it.unitPrice,
                        total: it.total,
                      })),
                    })
                  }
                  className="min-h-[38px] px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] rounded-lg text-xs font-medium text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  <Truck size={12} /> Delivery Note
                </button>
                <button
                  type="button"
                  onClick={() => downloadReceiptPdf(toReceiptPayload(selectedInvoice))}
                  className="min-h-[38px] px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] rounded-lg text-xs font-medium text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  <Download size={12} /> 80mm
                </button>
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[38px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs ml-auto"
              >
                <Printer size={13} /> Print
              </button>
            </div>
          )
        }
      >
        {selectedInvoice && (
          <div className="-m-4 flex flex-col min-h-full">
            <div className="sticky top-0 z-10 px-4 py-2.5 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                Bill Format
              </span>
              <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded-lg border border-[#E2E8F0] text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setBillPreviewMode('A4')}
                  className={`min-h-[32px] px-3 rounded-md transition cursor-pointer flex items-center gap-1.5 ${
                    billPreviewMode === 'A4'
                      ? 'bg-white text-[#1D4ED8] font-semibold shadow-2xs border border-[#E2E8F0]'
                      : 'text-slate-600 hover:text-[#0B1220]'
                  }`}
                >
                  <FileText size={12} /> A4 Tax Invoice
                </button>
                <button
                  type="button"
                  onClick={() => setBillPreviewMode('80MM')}
                  className={`min-h-[32px] px-3 rounded-md transition cursor-pointer flex items-center gap-1.5 ${
                    billPreviewMode === '80MM'
                      ? 'bg-white text-[#1D4ED8] font-semibold shadow-2xs border border-[#E2E8F0]'
                      : 'text-slate-600 hover:text-[#0B1220]'
                  }`}
                >
                  <Printer size={12} /> 80mm Slip
                </button>
              </div>
            </div>

            <div className="flex-1 p-3 sm:p-5 bg-[#F5F7FA] flex justify-center items-start">
              {billPreviewMode === 'A4' ? (
                <A4InvoiceBill data={toReceiptPayload(selectedInvoice)} className="w-full shadow-sm" />
              ) : (
                <ThermalReceiptBill data={toReceiptPayload(selectedInvoice)} />
              )}
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Partial / Full Return & Refund Modal (with Restock + Destination + Manager PIN Override) */}
      <ResponsiveDialog
        open={!!refundModalInvoice}
        onClose={() => setRefundModalInvoice(null)}
        maxWidthClass="sm:max-w-lg"
        icon={<RotateCcw size={16} className="text-rose-600" />}
        title={
          refundModalInvoice
            ? `Process Return / Refund · ${formatInvoiceNumber(refundModalInvoice.invoiceNumber)}`
            : 'Process Return / Refund'
        }
        subtitle={
          refundModalInvoice
            ? `Refundable Balance: ${formatQar(Math.max(0, refundModalInvoice.totalQar - (refundModalInvoice.refundedAmountQar || 0)))}`
            : undefined
        }
      >
        {refundModalInvoice && (
          <form onSubmit={handleRefundSubmit} className="space-y-3 text-xs">
            {/* Select items & return quantities */}
            <div className="border border-[#E2E8F0] rounded-xl overflow-hidden">
              <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between text-[10px] font-mono uppercase text-slate-500">
                <span>Return Line Items</span>
                <span>Restock Qty</span>
              </div>
              <div className="divide-y divide-[#E2E8F0] max-h-40 overflow-y-auto">
                {(refundModalInvoice.items || []).map((it) => {
                  const q = returnQtyByLine[it.id] ?? 0;
                  return (
                    <div key={it.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[#0B1220] truncate">{it.name}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {it.specs || 'Standard'} · {it.quantity} × {formatQar(it.unitPrice)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={it.quantity}
                          value={q}
                          onChange={(e) => {
                            const next = Math.max(0, Math.min(it.quantity, parseInt(e.target.value || '0', 10)));
                            setReturnQtyByLine((prev) => ({ ...prev, [it.id]: next }));
                          }}
                          className="w-16 h-8 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-center font-mono font-semibold text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                        />
                        <span className="text-[10px] text-slate-400 font-mono">/ {it.quantity}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Destination */}
            <div>
              <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
                Refund Destination
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['STORE_CREDIT', 'Store Credit Wallet'],
                    ['CASH', 'Cash Till / Safe'],
                    ['BANK', 'Bank / Card Reversal'],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setRefundDestination(val)}
                    className={`h-8 rounded-lg border text-[11px] font-medium cursor-pointer transition ${
                      refundDestination === val
                        ? 'bg-[#0B1220] text-white border-[#0B1220]'
                        : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
                  Return Reason
                </label>
                <select
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2 text-xs text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                >
                  <option value="CUSTOMER_RETURN">Customer Return</option>
                  <option value="PRESCRIPTION_CHANGE">Prescription Change</option>
                  <option value="DEFECTIVE_PRODUCT">Defective / Opened</option>
                  <option value="WRONG_ITEM_ISSUED">Wrong Item Issued</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono text-slate-500 uppercase mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={refundCustomReason}
                  onChange={(e) => setRefundCustomReason(e.target.value)}
                  placeholder="Optional details..."
                  className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2.5 text-xs text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] cursor-pointer">
              <input
                type="checkbox"
                checked={refundRestock}
                onChange={(e) => setRefundRestock(e.target.checked)}
                className="w-4 h-4 rounded border-[#CBD5E1] text-[#1D4ED8]"
              />
              <span className="text-xs font-medium text-[#0B1220]">
                Restock returned unopened items back into shelf batch inventory
              </span>
            </label>

            {!canRefund() && (
              <div>
                <label className="block text-[10px] font-mono text-rose-700 uppercase mb-1">
                  Manager PIN Authorization Required *
                </label>
                <input
                  type="password"
                  required
                  value={managerPin}
                  onChange={(e) => setManagerPin(e.target.value)}
                  placeholder="Enter Store Admin / Super Admin PIN"
                  className="w-full h-9 bg-rose-50/40 border border-rose-300 rounded-lg px-2.5 font-mono"
                />
              </div>
            )}

            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between font-mono">
              <span className="text-rose-900 font-medium">Total Refund Amount:</span>
              <span className="font-bold text-sm text-rose-700">
                {formatQar(computedPartialRefundTotal)}
              </span>
            </div>

            {refundError && (
              <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900 flex items-center gap-1.5">
                <AlertTriangle size={13} className="text-rose-600 shrink-0" />
                <span>{refundError}</span>
              </div>
            )}

            <div className="pt-2 flex justify-end gap-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => setRefundModalInvoice(null)}
                className="min-h-[42px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={refunding || computedPartialRefundTotal <= 0}
                className="min-h-[42px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 disabled:opacity-40"
              >
                {refunding ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                <span>Confirm Return &amp; Refund</span>
              </button>
            </div>
          </form>
        )}
      </ResponsiveDialog>

      {/* Edit Invoice Modal (Admin-only) */}
      {editingInvoice && (
        <EditInvoiceModal
          invoice={editingInvoice}
          isOpen={!!editingInvoice}
          onClose={() => setEditingInvoice(null)}
          onSaveSuccess={handleEditSuccess}
        />
      )}

      {/* Aggregator Settlement Modal */}
      <AggregatorSettlementModal
        isOpen={isSettlementModalOpen}
        onClose={() => {
          setIsSettlementModalOpen(false);
          setSettlementFocusId(null);
        }}
        invoices={invoices}
        initialPlatform={settlementPlatform}
        focusInvoiceId={settlementFocusId}
        onSettlementSuccess={fetchInvoices}
      />

      {/* COD Delivery Payment Collection Modal */}
      <DeliveryPaymentModal
        open={!!codCollectInvoice}
        onClose={() => setCodCollectInvoice(null)}
        order={
          codCollectInvoice && codCollectInvoice.orderId
            ? {
                id: codCollectInvoice.orderId,
                orderNumber: codCollectInvoice.orderNumber,
                customerName: codCollectInvoice.customerName,
                customerPhone: codCollectInvoice.customerPhone,
                totalQar: codCollectInvoice.totalQar,
                trackingNumber: codCollectInvoice.trackingNumber,
              }
            : null
        }
        onSuccess={() => {
          showToast('Payment Collected', 'COD order marked PAID & DELIVERED', true);
          fetchInvoices();
        }}
      />

      {/* Hidden Print Area */}
      <PrintReceiptArea
        receipt={selectedInvoice ? toReceiptPayload(selectedInvoice) : null}
        format={billPreviewMode}
      />
    </Shell>
  );
}
