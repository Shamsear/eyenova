'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/layout/shell';
import {
  formatQar,
  formatQatarDateTime,
  formatInvoiceNumber,
  toQatarDateTimeInputValue,
} from '@/lib/utils';
import { downloadReceiptPdf, downloadA4InvoicePdf } from '@/lib/receipt-pdf';
import {
  downloadCreditNotePdf,
  downloadDeliveryNotePdf,
  downloadInvoicesListPdf,
} from '@/lib/invoices-pdf';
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
  ArrowLeftRight,
  Calendar,
  CreditCard,
  Split,
  Zap,
  Send,
  XCircle,
} from 'lucide-react';
import { AnimatedQar } from '@/components/shared/animated-number';
import { ThermalReceiptBill } from '@/components/shared/thermal-receipt-bill';
import { A4InvoiceBill } from '@/components/shared/a4-invoice-bill';
import { PrintReceiptArea } from '@/components/shared/print-receipt';
import { EditInvoiceModal } from '@/components/shared/edit-invoice-modal';
import { AggregatorSettlementModal, SettlementPlatform } from '@/components/invoices/aggregator-settlement-modal';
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
  returnedQuantity?: number;
  remainingQuantity?: number;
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

interface InvoiceReturnRow {
  id: string;
  returnNum: string;
  creditNoteNo?: string | null;
  reason: string;
  customReason?: string | null;
  status: string;
  refundAmount: number;
  returnChannel: string;
  refundDestination: string;
  commissionReversedQar: number;
  netClawbackQar: number;
  settlementAdjusted: boolean;
  processedBy?: string | null;
  createdAt: string;
  items: {
    id: string;
    orderItemId?: string | null;
    productId: string;
    title: string;
    sku?: string;
    quantity: number;
    refundPrice: number;
    restocked: boolean;
    condition: string;
  }[];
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
  paidAt?: string | null;
  createdAt: string;
  salespersonName: string;
  paymentMethod: string;
  paymentReference?: string;
  channel: string;
  orderSource?: string;
  itemsCount: number;
  items: InvoiceLineRow[];
  returns?: InvoiceReturnRow[];
}

const STATUS_FILTERS = [
  { id: 'ALL', label: 'All Statuses' },
  { id: 'PENDING_SETTLEMENT', label: 'Pending Settlement' },
  { id: 'PAID', label: 'Paid' },
  { id: 'ISSUED', label: 'Unpaid / COD' },
  { id: 'PARTIALLY_REFUNDED', label: 'Partially Refunded' },
  { id: 'REFUNDED', label: 'Refunded' },
  { id: 'CANCELLED', label: 'Cancelled' },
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
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'WEEK', label: 'Last 7d' },
  { id: 'MONTH', label: 'This Month' },
  { id: 'CUSTOM', label: 'Custom' },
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
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRow | null>(null);
  const [billPreviewMode, setBillPreviewMode] = useState<'A4' | '80MM'>('A4');
  const [companyProfile, setCompanyProfile] = useState<CompanyProfileSummary | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<InvoiceRow | null>(null);

  // Switch Payment Method modal state
  const [switchInvoice, setSwitchInvoice] = useState<InvoiceRow | null>(null);
  const [switchMethod, setSwitchMethod] = useState<
    'CASH' | 'CASH_ON_DELIVERY' | 'CARD' | 'FAWRAN' | 'SPLIT' | 'SNOONU' | 'TALABAT' | 'RAFEEQ'
  >('CARD');
  const [switchSplitCash, setSwitchSplitCash] = useState('');
  const [switchRef, setSwitchRef] = useState('');
  const [switchNotes, setSwitchNotes] = useState('');
  const [switchError, setSwitchError] = useState('');
  const [switching, setSwitching] = useState(false);

  // Quick Change Date modal state
  const [changeDateInvoice, setChangeDateInvoice] = useState<InvoiceRow | null>(null);
  const [changeDateValue, setChangeDateValue] = useState('');
  const [changeDateError, setChangeDateError] = useState('');
  const [changingDate, setChangingDate] = useState(false);

  // Delivery / Cloud WhatsApp action state
  const [markingDelivered, setMarkingDelivered] = useState(false);
  const [sendingCloudWa, setSendingCloudWa] = useState(false);

  // Settlement modal state (supports batch OR single-bill focus)
  const [isSettlementModalOpen, setIsSettlementModalOpen] = useState(false);
  const [settlementPlatform, setSettlementPlatform] = useState<SettlementPlatform>('BANK');
  const [settlementFocusId, setSettlementFocusId] = useState<string | null>(null);

  // Delivery COD Collection modal
  const [codCollectInvoice, setCodCollectInvoice] = useState<InvoiceRow | null>(null);

  // Full / Partial Return Refund state
  const [refundModalInvoice, setRefundModalInvoice] = useState<InvoiceRow | null>(null);
  const [refundReason, setRefundReason] = useState('CUSTOMER_RETURN');
  const [refundCustomReason, setRefundCustomReason] = useState('');
  const [refundDestination, setRefundDestination] = useState<
    'STORE_CREDIT' | 'CASH' | 'BANK' | 'AGGREGATOR_CLAWBACK' | 'PENDING_VOID'
  >('STORE_CREDIT');
  const [refundCashSource, setRefundCashSource] = useState<'DRAWER' | 'SAFE'>('DRAWER');
  const [refundCommReversed, setRefundCommReversed] = useState('');
  const [refundNetClawback, setRefundNetClawback] = useState('');
  const [refundRestock, setRefundRestock] = useState(true);
  const [refundCondition, setRefundCondition] = useState<'NOT_AVAILABLE' | 'DAMAGED' | 'DEFECTIVE' | 'EXPIRED'>('NOT_AVAILABLE');
  const [isCodRefusal, setIsCodRefusal] = useState(false);
  const [managerPin, setManagerPin] = useState('');
  const [returnQtyByLine, setReturnQtyByLine] = useState<Record<string, number>>({});
  const [refunding, setRefunding] = useState(false);
  const [refundError, setRefundError] = useState('');

  const isInvoiceAggregator = (inv: InvoiceRow) =>
    ['SNOONU', 'TALABAT', 'RAFEEQ'].includes((inv.orderSource || inv.channel || '').toUpperCase()) ||
    ['SNOONU', 'TALABAT', 'RAFEEQ', 'AGGREGATOR'].includes((inv.paymentMethod || '').toUpperCase());

  const isPendingBankPaymentMethod = (pm?: string | null) =>
    ['CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'DEBIT_CARD_QPAY', 'POS_CARD', 'APPLE_PAY', 'FAWRAN', 'ONLINE', 'ONLINE_CARD', 'BANK', 'BANK_TRANSFER', 'TRANSFER'].includes(
      (pm || '').trim().toUpperCase()
    );

  const isDeferredCodPaymentMethod = (pm?: string | null) =>
    ['CASH_ON_DELIVERY', 'COD', 'PAY_ON_DELIVERY'].includes((pm || '').trim().toUpperCase());

  const isSplitInvoiceRow = (inv: InvoiceRow) =>
    (inv.paymentMethod || '').trim().toUpperCase() === 'SPLIT' ||
    (inv.paymentReference || '').toUpperCase().includes('SPLIT:');

  const parseSplitAmounts = (inv: InvoiceRow) => {
    const m = (inv.paymentReference || '').match(/Cash\s+([\d.]+).*?Card\s+([\d.]+)/i);
    if (m) {
      return { cash: parseFloat(m[1]) || 0, card: parseFloat(m[2]) || 0 };
    }
    const half = Math.round((inv.totalQar / 2) * 100) / 100;
    return { cash: half, card: Math.max(0, Math.round((inv.totalQar - half) * 100) / 100) };
  };

  const isSettledInBank = (inv: InvoiceRow) =>
    Boolean(
      inv.status === 'PAID' ||
        inv.paidAt ||
        inv.paymentStatus === 'PAID' ||
        /payout|settled/i.test(inv.notes || '')
    );

  const getSplitRemainingAmounts = (inv: InvoiceRow) => {
    const split = parseSplitAmounts(inv);
    const paidRefunded = (inv.returns || [])
      .filter((r) => (r.refundDestination || '').toUpperCase() !== 'PENDING_VOID')
      .reduce((s, r) => s + Number(r.refundAmount || 0), 0);
    const voidRefunded = (inv.returns || [])
      .filter((r) => (r.refundDestination || '').toUpperCase() === 'PENDING_VOID')
      .reduce((s, r) => s + Number(r.refundAmount || 0), 0);
    return {
      cashPaidRem: Math.max(0, Math.round((split.cash - paidRefunded) * 100) / 100),
      cardPendingRem: Math.max(0, Math.round((split.card - voidRefunded) * 100) / 100),
    };
  };

  const isInvoicePaid = (inv: InvoiceRow) => {
    const agg = isInvoiceAggregator(inv);
    if (agg) {
      return Boolean(inv.paidAt || inv.paymentStatus === 'PAID' || /payout|settled/i.test(inv.notes || ''));
    }
    if (isPendingBankPaymentMethod(inv.paymentMethod) || isDeferredCodPaymentMethod(inv.paymentMethod)) {
      return isSettledInBank(inv);
    }
    if (isSplitInvoiceRow(inv)) {
      if (isSettledInBank(inv)) return true;
      return getSplitRemainingAmounts(inv).cashPaidRem > 0.005;
    }
    return Boolean(
      inv.status === 'PAID' ||
        inv.paidAt ||
        inv.paymentStatus === 'PAID' ||
        inv.paymentStatus === 'PARTIALLY_REFUNDED'
    );
  };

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
    let active = true;
    fetch('/api/invoices?limit=500', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        if (data.invoices) setInvoices(data.invoices);
        if (data.companyProfile) setCompanyProfile(data.companyProfile);
      })
      .catch((err) => {
        console.error('Error loading invoices:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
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

  const handleRefundReasonChange = (nextReason: string) => {
    const damageReasons = new Set([
      'DEFECTIVE_PRODUCT',
      'OPENED_SEAL_BROKEN',
      'MANUFACTURING_DEFECT',
      'EXPIRED_PRODUCT',
    ]);
    const wasNoRestock = damageReasons.has(refundReason) || refundReason === 'OUT_OF_STOCK';
    const isDamage = damageReasons.has(nextReason);
    const isOutOfStock = nextReason === 'OUT_OF_STOCK';
    setRefundReason(nextReason);
    if (isOutOfStock) {
      setRefundRestock(false);
      setRefundCondition('NOT_AVAILABLE');
    } else if (isDamage) {
      setRefundRestock(false);
      setRefundCondition(
        nextReason === 'EXPIRED_PRODUCT'
          ? 'EXPIRED'
          : nextReason === 'MANUFACTURING_DEFECT'
          ? 'DEFECTIVE'
          : 'DAMAGED'
      );
    } else if (wasNoRestock) {
      setRefundRestock(true);
    }
  };

  const openRefundModal = (inv: InvoiceRow) => {
    const initialQty: Record<string, number> = {};
    for (const item of inv.items || []) {
      const rem = item.remainingQuantity ?? Math.max(0, item.quantity - (item.returnedQuantity || 0));
      initialQty[item.id] = rem;
    }
    const agg = isInvoiceAggregator(inv);
    const paid = isInvoicePaid(inv);
    const isCod = ['CASH_ON_DELIVERY', 'COD', 'PAY_ON_DELIVERY'].includes((inv.paymentMethod || '').toUpperCase());
    setReturnQtyByLine(initialQty);
    setRefundReason(!paid && isCod ? 'COD_REFUSED_RTO' : 'CUSTOMER_RETURN');
    setRefundCustomReason('');
    setRefundDestination(!paid ? 'PENDING_VOID' : agg ? 'AGGREGATOR_CLAWBACK' : 'STORE_CREDIT');
    setRefundCashSource('DRAWER');
    setRefundCommReversed('');
    setRefundNetClawback('');
    setRefundRestock(true);
    setRefundCondition('NOT_AVAILABLE');
    setIsCodRefusal(!paid && isCod);
    setManagerPin('');
    setRefundError('');
    setRefundModalInvoice(inv);
  };

  const computedPartialRefundTotal = useMemo(() => {
    if (!refundModalInvoice) return 0;
    const maxRem = Math.max(0, Number(refundModalInvoice.totalQar) - Number(refundModalInvoice.refundedAmountQar || 0));
    const items = refundModalInvoice.items || [];
    if (items.length === 0) return maxRem;
    const grossSum = items.reduce((s, it) => s + (it.total || it.quantity * it.unitPrice), 0);
    const discountRatio =
      grossSum > 0 && Number(refundModalInvoice.discountQar || 0) > 0
        ? Math.max(0, (grossSum - Number(refundModalInvoice.discountQar || 0)) / grossSum)
        : 1;
    const rawSum = items.reduce((sum, it) => {
      const remQty = it.remainingQuantity ?? Math.max(0, it.quantity - (it.returnedQuantity || 0));
      const q = Math.max(0, Math.min(remQty, returnQtyByLine[it.id] ?? 0));
      const unitEff = (it.quantity > 0 ? it.total / it.quantity : it.unitPrice) * discountRatio;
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
      setRefundError('Select at least 1 unreturned item quantity to process return.');
      return;
    }

    setRefunding(true);
    setRefundError('');
    try {
      const items = refundModalInvoice.items || [];
      const grossSum = items.reduce((s, it) => s + (it.total || it.quantity * it.unitPrice), 0);
      const discountRatio =
        grossSum > 0 && Number(refundModalInvoice.discountQar || 0) > 0
          ? Math.max(0, (grossSum - Number(refundModalInvoice.discountQar || 0)) / grossSum)
          : 1;
      const maxRem = Math.max(0, Number(refundModalInvoice.totalQar) - Number(refundModalInvoice.refundedAmountQar || 0));

      const rawMapped = items
        .map((it) => {
          const remQty = it.remainingQuantity ?? Math.max(0, it.quantity - (it.returnedQuantity || 0));
          const qty = Math.max(0, Math.min(remQty, returnQtyByLine[it.id] ?? 0));
          const unitEff = (it.quantity > 0 ? it.total / it.quantity : it.unitPrice) * discountRatio;
          return {
            orderItemId: it.id,
            productId: it.productId,
            productTitle: it.name,
            quantityToReturn: qty,
            refundAmountQar: Math.round(qty * unitEff * 100) / 100,
            restockToInventory: refundRestock,
            condition: refundRestock ? ('RESTOCKED' as const) : refundCondition,
            batchId: it.batchId,
            power: it.power,
            cylinder: it.cylinder,
            axis: it.axis,
          };
        })
        .filter((r) => r.quantityToReturn > 0);

      // Cap last line cleanly to avoid rounding variance above maxRem
      let running = 0;
      const itemsToReturn = rawMapped.map((r, idx) => {
        if (idx === rawMapped.length - 1 && running + r.refundAmountQar > maxRem) {
          return { ...r, refundAmountQar: Math.max(0, Math.round((maxRem - running) * 100) / 100) };
        }
        running = Math.round((running + r.refundAmountQar) * 100) / 100;
        return r;
      });

      const res = await fetch(`/api/invoices/${refundModalInvoice.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: refundReason,
          customReason: refundCustomReason.trim() || undefined,
          refundDestination,
          cashSource: refundDestination === 'CASH' ? refundCashSource : undefined,
          commissionReversedQar:
            refundDestination === 'AGGREGATOR_CLAWBACK' && refundCommReversed.trim() !== ''
              ? parseFloat(refundCommReversed)
              : undefined,
          netClawbackQar:
            refundDestination === 'AGGREGATOR_CLAWBACK' && refundNetClawback.trim() !== ''
              ? parseFloat(refundNetClawback)
              : undefined,
          refundStock: refundRestock,
          condition: refundRestock ? 'RESTOCKED' : refundCondition,
          isCodRefusal,
          managerPin: managerPin.trim() || undefined,
          itemsToReturn,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Refund failed');

      const shSuffix = data.shopifySync?.attempted
        ? data.shopifySync.synced
          ? ' | Updated in Shopify'
          : ` | Shopify warning: ${data.shopifySync.message || 'sync failed'}`
        : '';

      showToast(
        'Return / Credit Note Recorded',
        `${data.creditNoteNo || data.returnNum || ''} (${formatQar(data.refundedAmountQar || computedPartialRefundTotal)} -> ${refundDestination})${shSuffix}`,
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

  const handleCancelOrder = async (inv: InvoiceRow) => {
    const stUp = (inv.status || '').toUpperCase();
    const ostUp = (inv.orderStatus || '').toUpperCase();
    if (['REFUNDED', 'CANCELLED'].includes(stUp) || ['REFUNDED', 'CANCELLED'].includes(ostUp)) {
      return;
    }

    if (isInvoicePaid(inv) || !isAdmin()) {
      openRefundModal(inv);
      showToast(
        isInvoicePaid(inv) ? 'Select Refund Method' : 'Manager PIN Required',
        isInvoicePaid(inv)
          ? `Order ${inv.invoiceNumber} is already PAID — choose refund destination below to cancel & sync to Shopify.`
          : 'Enter Admin/Manager PIN to cancel this order.',
        true
      );
      return;
    }

    const srcUp = (inv.orderSource || inv.channel || '').toUpperCase();
    const isShopify =
      srcUp.includes('SHOPIFY') ||
      (inv.orderId || '').startsWith('ORD-SH-') ||
      (inv.orderId || '').startsWith('SH-') ||
      (inv.invoiceNumber || '').startsWith('SH-');

    const ok = window.confirm(
      `Cancel Order ${inv.invoiceNumber} (${inv.customerName} — ${formatQar(inv.totalQar)})?\n\n` +
        '• Marks Invoice & Order as CANCELLED (0.00 QAR payout)\n' +
        '• Restocks shelf inventory & clears any backorder deficit' +
        (isShopify ? '\n• Cancels the order in Shopify automatically' : '')
    );
    if (!ok) return;

    try {
      const items = inv.items || [];
      const maxRem = Math.max(0, Number(inv.totalQar) - Number(inv.refundedAmountQar || 0));
      const grossSum = items.reduce((s, it) => s + (it.total || it.quantity * it.unitPrice), 0);
      const discountRatio =
        grossSum > 0 && Number(inv.discountQar || 0) > 0
          ? Math.max(0, (grossSum - Number(inv.discountQar || 0)) / grossSum)
          : 1;
      const itemsToReturn = items
        .map((it) => {
          const remQty = it.remainingQuantity ?? Math.max(0, it.quantity - (it.returnedQuantity || 0));
          const unitEff = (it.quantity > 0 ? it.total / it.quantity : it.unitPrice) * discountRatio;
          return {
            orderItemId: it.id,
            productId: it.productId,
            productTitle: it.name,
            quantityToReturn: remQty,
            refundAmountQar: Math.round(remQty * unitEff * 100) / 100,
            restockToInventory: true,
            condition: 'RESTOCKED' as const,
            batchId: it.batchId,
            power: it.power,
            cylinder: it.cylinder,
            axis: it.axis,
          };
        })
        .filter((r) => r.quantityToReturn > 0);

      let running = 0;
      const cappedItems = itemsToReturn.map((r, idx) => {
        if (idx === itemsToReturn.length - 1 && running + r.refundAmountQar > maxRem) {
          return { ...r, refundAmountQar: Math.max(0, Math.round((maxRem - running) * 100) / 100) };
        }
        running = Math.round((running + r.refundAmountQar) * 100) / 100;
        return r;
      });

      const res = await fetch(`/api/invoices/${inv.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: 'CUSTOMER_RETURN',
          customReason: 'Order cancelled via Invoices',
          refundDestination: 'PENDING_VOID',
          refundStock: true,
          condition: 'RESTOCKED',
          isCodRefusal: false,
          itemsToReturn: cappedItems,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to cancel order');

      const shNote = data.shopifySync?.attempted
        ? data.shopifySync.synced
          ? ' Updated in Shopify!'
          : ` (Shopify warning: ${data.shopifySync.message || 'sync failed'})`
        : '';

      showToast(
        'Order Cancelled',
        `${inv.invoiceNumber} cancelled & stock released.${shNote}`,
        true
      );
      setSelectedInvoice(null);
      fetchInvoices();
    } catch (err: unknown) {
      showToast('Cancel Failed', err instanceof Error ? err.message : 'Error cancelling order', false);
    }
  };

  const openSwitchPaymentModal = (inv: InvoiceRow) => {
    const pmUp = (inv.paymentMethod || '').toUpperCase();
    const srcUp = (inv.orderSource || inv.channel || '').toUpperCase();
    let def: 'CASH' | 'CASH_ON_DELIVERY' | 'CARD' | 'FAWRAN' | 'SPLIT' | 'SNOONU' | 'TALABAT' | 'RAFEEQ' = 'CARD';
    if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes(srcUp)) def = srcUp as 'SNOONU' | 'TALABAT' | 'RAFEEQ';
    else if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes(pmUp)) def = pmUp as 'SNOONU' | 'TALABAT' | 'RAFEEQ';
    else if (pmUp === 'FAWRAN') def = 'FAWRAN';
    else if (['CARD', 'CREDIT_CARD', 'DEBIT_CARD_QPAY', 'APPLE_PAY'].includes(pmUp)) def = 'CARD';
    else if (['CASH_ON_DELIVERY', 'COD', 'PAY_ON_DELIVERY'].includes(pmUp)) def = 'CASH_ON_DELIVERY';
    else if (pmUp === 'SPLIT') def = 'SPLIT';
    else def = 'CASH';

    setSwitchInvoice(inv);
    setSwitchMethod(def);
    setSwitchSplitCash((Number(inv.totalQar || 0) / 2).toFixed(2));
    setSwitchRef(inv.paymentReference || '');
    setSwitchNotes('');
    setSwitchError('');
  };

  const handleConfirmSwitchPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!switchInvoice || !switchInvoice.orderId) return;
    const tot = Number(switchInvoice.totalQar || 0);
    const sc = switchMethod === 'SPLIT' ? Math.max(0, parseFloat(switchSplitCash) || tot / 2) : 0;
    const sk = switchMethod === 'SPLIT' ? Math.max(0, Math.round((tot - sc) * 100) / 100) : 0;
    if (switchMethod === 'SPLIT' && Math.abs(sc + sk - tot) > 0.05) {
      setSwitchError(`Split amounts must equal ${formatQar(tot)}.`);
      return;
    }
    setSwitching(true);
    setSwitchError('');
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: switchInvoice.orderId,
          action: 'SWITCH_PAYMENT',
          paymentMethod: switchMethod,
          splitCashAmount: switchMethod === 'SPLIT' ? sc : undefined,
          splitCardAmount: switchMethod === 'SPLIT' ? sk : undefined,
          paymentReference: switchRef.trim() || undefined,
          notes: switchNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to switch payment method');
      showToast(
        'Payment Switched',
        `Invoice ${switchInvoice.invoiceNumber} switched to ${switchMethod.replace(/_/g, ' ')}`,
        true
      );
      setSwitchInvoice(null);
      setSelectedInvoice(null);
      fetchInvoices();
    } catch (err: unknown) {
      setSwitchError(err instanceof Error ? err.message : 'Switch payment failed');
    } finally {
      setSwitching(false);
    }
  };

  const openChangeDateModal = (inv: InvoiceRow) => {
    setChangeDateInvoice(inv);
    setChangeDateValue(toQatarDateTimeInputValue(inv.issuedAt || inv.createdAt));
    setChangeDateError('');
  };

  const handleConfirmChangeDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!changeDateInvoice || !changeDateValue) return;
    setChangingDate(true);
    setChangeDateError('');
    try {
      const iso = changeDateValue.length === 16 ? `${changeDateValue}:00+03:00` : changeDateValue;
      const res = await fetch(`/api/invoices/${changeDateInvoice.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issuedAt: iso }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to update invoice date');
      showToast('Invoice Date Updated', `Updated ${changeDateInvoice.invoiceNumber} timestamp & rebalanced ledger`, true);
      setChangeDateInvoice(null);
      if (data.invoice) handleEditSuccess(data.invoice);
      else fetchInvoices();
    } catch (err: unknown) {
      setChangeDateError(err instanceof Error ? err.message : 'Date update failed');
    } finally {
      setChangingDate(false);
    }
  };

  const handleQuickDeliver = async (inv: InvoiceRow) => {
    if (!inv.orderId) return;
    setMarkingDelivered(true);
    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: inv.orderId,
          action: 'DELIVER',
          courierName: 'In-House Driver',
          trackingNumber: inv.trackingNumber || `DELIV-${Date.now().toString().slice(-5)}`,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to mark delivered');
      showToast('Marked Delivered', `Order ${inv.orderNumber} marked DELIVERED`, true);
      setSelectedInvoice(null);
      fetchInvoices();
    } catch (err: unknown) {
      showToast('Delivery Update Failed', err instanceof Error ? err.message : 'Error', false);
    } finally {
      setMarkingDelivered(false);
    }
  };

  const handleCloudWhatsAppSend = async (inv: InvoiceRow) => {
    if (!inv.customerPhone || inv.customerPhone === '—') {
      showToast('Phone Missing', 'Customer phone number is required for WhatsApp.', false);
      return;
    }
    setSendingCloudWa(true);
    try {
      const res = await fetch('/api/messaging/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'BILL',
          invoiceNumber: inv.invoiceNumber,
          customerPhone: inv.customerPhone,
          customerName: inv.customerName,
          totalQar: inv.totalQar,
        }),
      });
      const data = await res.json();
      if (!res.ok || (!data.sent && data.error)) {
        throw new Error(data.error || data.skippedReason || 'WhatsApp Cloud send failed');
      }
      if (data.sent) {
        showToast('Cloud WhatsApp Sent', `Bill sent to ${inv.customerPhone} via ${data.channel || 'Cloud API'}`, true);
      } else {
        showToast('Messaging Skipped', data.skippedReason || 'Cloud WhatsApp not configured in Settings', false);
      }
    } catch (err: unknown) {
      showToast('Cloud Send Failed', err instanceof Error ? err.message : 'Send failed', false);
    } finally {
      setSendingCloudWa(false);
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
    const qYesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', {
      timeZone: 'Asia/Qatar',
    });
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
        if (datePreset === 'YESTERDAY' && dtStr !== qYesterday) return false;
        if (datePreset === 'MONTH' && !dtStr.startsWith(qMonth)) return false;
        if (datePreset === 'WEEK' && dt.getTime() < weekAgoMs) return false;
        if (datePreset === 'CUSTOM') {
          if (customDateFrom && dtStr < customDateFrom) return false;
          if (customDateTo && dtStr > customDateTo) return false;
        }
      }
      return true;
    });
  }, [invoices, selectedStatus, selectedChannel, datePreset, customDateFrom, customDateTo]);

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
        const isClosedStatus = ['REFUNDED', 'CANCELLED'].includes(row.status.toUpperCase());
        const agg = isInvoiceAggregator(row);
        const isCod = isDeferredCodPaymentMethod(row.paymentMethod);
        const isBankMethod = isPendingBankPaymentMethod(row.paymentMethod);
        const isSplitWithCard = isSplitInvoiceRow(row) && getSplitRemainingAmounts(row).cardPendingRem > 0.005;
        const bankOrAggSettled = isSettledInBank(row);
        const isUnpaidCod =
          !agg &&
          !bankOrAggSettled &&
          ((row.status === 'ISSUED' && !isBankMethod) || isCod) &&
          (row.orderStatus || '').toUpperCase() !== 'DELIVERED' &&
          !isClosedStatus;
        const isPendingSettle =
          !isClosedStatus &&
          ((agg && !isInvoicePaid(row)) ||
            (!agg && !bankOrAggSettled && (isBankMethod || isSplitWithCard) && !isUnpaidCod));
        return (
          <div className="flex items-center justify-end gap-1">
            {isPendingSettle && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const chUp = (row.channel || '').toUpperCase();
                  const plat: SettlementPlatform = agg
                    ? (['SNOONU', 'TALABAT', 'RAFEEQ'].includes(chUp) ? (chUp as SettlementPlatform) : 'SNOONU')
                    : 'BANK';
                  setSettlementPlatform(plat);
                  setSettlementFocusId(row.id);
                  setIsSettlementModalOpen(true);
                }}
                title={agg ? 'Settle single aggregator bill' : 'Settle pending Card/Bank bill to Bank'}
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
            {!isClosedStatus && row.orderId && ((row.channel || 'IN_STORE_POS') !== 'IN_STORE_POS' || isAdmin()) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openSwitchPaymentModal(row);
                }}
                title="Switch Payment Method (Card / Fawran / Cash / COD / Platforms)"
                className="w-7 h-7 flex items-center justify-center text-slate-500 hover:text-[#1D4ED8] rounded-md hover:bg-[#EFF6FF] transition cursor-pointer"
              >
                <ArrowLeftRight size={13} />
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
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCancelOrder(row);
                  }}
                  title="Cancel order (updates Shopify if online)"
                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-rose-700 rounded-md hover:bg-rose-50 transition cursor-pointer"
                >
                  <XCircle size={13} />
                </button>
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
              </>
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
            label: 'Bank Settlement',
            icon: Building2,
            onClick: () => {
              setSettlementFocusId(null);
              setSettlementPlatform('BANK');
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

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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
            {datePreset === 'CUSTOM' && (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={customDateFrom}
                  onChange={(e) => setCustomDateFrom(e.target.value)}
                  className="h-7 px-2 rounded-lg border border-[#E2E8F0] bg-white font-mono text-[11px]"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="date"
                  value={customDateTo}
                  onChange={(e) => setCustomDateTo(e.target.value)}
                  className="h-7 px-2 rounded-lg border border-[#E2E8F0] bg-white font-mono text-[11px]"
                />
              </div>
            )}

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
                    <button
                      type="button"
                      onClick={() => openChangeDateModal(selectedInvoice)}
                      className="min-h-[38px] px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                    >
                      <Calendar size={12} /> Change Date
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
                {!['REFUNDED', 'CANCELLED'].includes(selectedInvoice.status.toUpperCase()) && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleCancelOrder(selectedInvoice)}
                      className="min-h-[38px] px-2.5 border border-rose-200 bg-rose-50 hover:bg-rose-100 rounded-lg text-xs font-semibold text-rose-700 flex items-center gap-1 cursor-pointer"
                      title="Cancel order locally & on Shopify"
                    >
                      <XCircle size={12} /> Cancel Order
                    </button>
                    <button
                      type="button"
                      onClick={() => openRefundModal(selectedInvoice)}
                      className="min-h-[38px] px-2.5 border border-rose-200 bg-white hover:bg-rose-50 rounded-lg text-xs font-semibold text-rose-700 flex items-center gap-1 cursor-pointer"
                      title="Partial / full return & refund"
                    >
                      <RotateCcw size={12} /> Refund / Return
                    </button>
                  </>
                )}
                {selectedInvoice.orderId &&
                  !['REFUNDED', 'CANCELLED'].includes(selectedInvoice.status.toUpperCase()) &&
                  ((selectedInvoice.channel || 'IN_STORE_POS') !== 'IN_STORE_POS' || isAdmin()) && (
                    <button
                      type="button"
                      onClick={() => openSwitchPaymentModal(selectedInvoice)}
                      className="min-h-[38px] px-2.5 border border-[#CBD5E1] bg-white hover:bg-[#EFF6FF] rounded-lg text-xs font-semibold text-[#1D4ED8] flex items-center gap-1 cursor-pointer"
                    >
                      <ArrowLeftRight size={12} /> Switch Pay
                    </button>
                  )}
                {selectedInvoice.orderId &&
                  (selectedInvoice.channel || 'IN_STORE_POS') !== 'IN_STORE_POS' &&
                  !['DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED', 'RTO'].includes(
                    (selectedInvoice.orderStatus || '').toUpperCase()
                  ) && (
                    <button
                      type="button"
                      disabled={markingDelivered}
                      onClick={() => handleQuickDeliver(selectedInvoice)}
                      className="min-h-[38px] px-2.5 border border-emerald-300 bg-emerald-600 hover:bg-emerald-700 rounded-lg text-xs font-semibold text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {markingDelivered ? <Loader2 size={12} className="animate-spin" /> : <Truck size={12} />}
                      Mark Delivered
                    </button>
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
                  disabled={sendingCloudWa}
                  onClick={() => handleCloudWhatsAppSend(selectedInvoice)}
                  className="min-h-[38px] px-2.5 border border-teal-200 bg-teal-50 hover:bg-teal-100 rounded-lg text-xs font-medium text-teal-800 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  title="Send official receipt message via configured Cloud WhatsApp / SMS API"
                >
                  {sendingCloudWa ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Cloud WA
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

            <div className="flex-1 p-3 sm:p-5 bg-[#F5F7FA] flex flex-col gap-4 items-center">
              {selectedInvoice.returns && selectedInvoice.returns.length > 0 && (
                <div className="w-full bg-white border border-rose-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-semibold text-rose-700 uppercase tracking-wider">
                      Return &amp; Credit Notes ({selectedInvoice.returns.length})
                    </span>
                    <span className="text-[11px] font-mono font-bold text-rose-700">
                      Total Refunded: {formatQar(selectedInvoice.refundedAmountQar || 0)}
                    </span>
                  </div>
                  <div className="divide-y divide-[#E2E8F0]">
                    {selectedInvoice.returns.map((ret) => (
                      <div key={ret.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-[#0B1220]">
                            {ret.creditNoteNo || ret.returnNum} · {ret.refundDestination}
                            {ret.commissionReversedQar > 0 && (
                              <span className="ml-1.5 text-[10px] text-amber-700">
                                (Comm Rev: {formatQar(ret.commissionReversedQar)} | Net: {formatQar(ret.netClawbackQar)})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatQatarDateTime(ret.createdAt)} · {ret.reason}
                            {ret.processedBy ? ` · By ${ret.processedBy}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono font-bold text-rose-700">
                            -{formatQar(ret.refundAmount)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              downloadCreditNotePdf({
                                creditNoteNo: ret.creditNoteNo || ret.returnNum,
                                returnNum: ret.returnNum,
                                invoiceNumber: selectedInvoice.invoiceNumber,
                                customerName: selectedInvoice.customerName,
                                customerPhone: selectedInvoice.customerPhone,
                                channel: ret.returnChannel || selectedInvoice.channel,
                                refundDestination: ret.refundDestination,
                                reason: ret.reason,
                                customReason: ret.customReason,
                                refundAmount: ret.refundAmount,
                                commissionReversedQar: ret.commissionReversedQar,
                                netClawbackQar: ret.netClawbackQar,
                                processedBy: ret.processedBy,
                                createdAt: ret.createdAt,
                                companyName: companyProfile?.nameEn,
                                items: ret.items.map((ri) => ({
                                  title: ri.title,
                                  sku: ri.sku,
                                  quantity: ri.quantity,
                                  refundPrice: ri.refundPrice,
                                  restocked: ri.restocked,
                                  condition: ri.condition,
                                })),
                              })
                            }
                            className="h-7 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                          >
                            <Download size={11} /> Credit Note PDF
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {billPreviewMode === 'A4' ? (
                <A4InvoiceBill data={toReceiptPayload(selectedInvoice)} className="w-full shadow-sm" />
              ) : (
                <ThermalReceiptBill data={toReceiptPayload(selectedInvoice)} />
              )}
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Partial / Full Return & Refund Modal (Channel-Aware + Cumulative Qty + Condition Write-Off + Manager PIN) */}
      <ResponsiveDialog
        open={!!refundModalInvoice}
        onClose={() => setRefundModalInvoice(null)}
        maxWidthClass="sm:max-w-xl"
        icon={<RotateCcw size={16} className="text-rose-600" />}
        title={
          refundModalInvoice
            ? `Process Return / Refund · ${formatInvoiceNumber(refundModalInvoice.invoiceNumber)}`
            : 'Process Return / Refund'
        }
        subtitle={
          refundModalInvoice
            ? `${(refundModalInvoice.orderSource || refundModalInvoice.channel || 'IN_STORE_POS').toUpperCase()} · Refundable Balance: ${formatQar(
                Math.max(0, refundModalInvoice.totalQar - (refundModalInvoice.refundedAmountQar || 0))
              )}`
            : undefined
        }
      >
        {refundModalInvoice && (() => {
          const modalAgg = isInvoiceAggregator(refundModalInvoice);
          const modalPaid = isInvoicePaid(refundModalInvoice);
          const modalCod = isDeferredCodPaymentMethod(refundModalInvoice.paymentMethod);
          const modalSplitUnsettled =
            !modalAgg && isSplitInvoiceRow(refundModalInvoice) && !isSettledInBank(refundModalInvoice);
          const modalSplitRem = modalSplitUnsettled ? getSplitRemainingAmounts(refundModalInvoice) : null;

          return (
            <form onSubmit={handleRefundSubmit} className="space-y-3 text-xs">
              {(!modalPaid || modalSplitUnsettled) && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
                  <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    {modalAgg
                      ? 'Pending Platform Settlement: No payout cash was received yet. Returning here voids the uncollected receivable and keeps partial balances settleable.'
                      : modalSplitUnsettled && modalSplitRem
                      ? `Unsettled Split Invoice: ${formatQar(modalSplitRem.cashPaidRem)} Cash was collected to Cash Safe; ${formatQar(modalSplitRem.cardPendingRem)} Card is still pending Bank settlement (use Pending Void for the unpaid Card portion).`
                      : 'Pending Bank / COD Settlement: No payout has been deposited yet. Returning here voids the pending receivable without Cash Till or Bank payout.'}
                  </span>
                </div>
              )}

              {/* Select items & return quantities (respects previously returned quantities) */}
              <div className="border border-[#E2E8F0] rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between text-[11px] font-mono uppercase text-slate-500">
                  <span>Return Line Items</span>
                  <span>Qty to Return (Remaining)</span>
                </div>
                <div className="divide-y divide-[#E2E8F0] max-h-44 overflow-y-auto">
                  {(refundModalInvoice.items || []).map((it) => {
                    const alreadyRet = it.returnedQuantity || 0;
                    const remQty = it.remainingQuantity ?? Math.max(0, it.quantity - alreadyRet);
                    const q = Math.min(remQty, returnQtyByLine[it.id] ?? 0);
                    return (
                      <div
                        key={it.id}
                        className={`px-3 py-2 flex items-center justify-between gap-2 ${
                          remQty <= 0 ? 'bg-slate-50 opacity-60' : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-[#0B1220] truncate">{it.name}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {it.specs || 'Standard'} · Sold {it.quantity} × {formatQar(it.unitPrice)}
                            {alreadyRet > 0 && (
                              <span className="ml-1.5 text-rose-600 font-semibold">
                                (Returned: {alreadyRet})
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {remQty <= 0 ? (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-200 text-slate-600">
                              Returned
                            </span>
                          ) : (
                            <>
                              <input
                                type="number"
                                min={0}
                                max={remQty}
                                value={q}
                                onChange={(e) => {
                                  const next = Math.max(
                                    0,
                                    Math.min(remQty, parseInt(e.target.value || '0', 10) || 0)
                                  );
                                  setReturnQtyByLine((prev) => ({ ...prev, [it.id]: next }));
                                }}
                                className="w-16 h-8 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-center font-mono font-semibold text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                              />
                              <span className="text-[11px] text-slate-400 font-mono">/ {remQty}</span>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Destination */}
              <div>
                <label className="block text-[11px] font-mono text-slate-500 uppercase mb-1">
                  Refund / Adjustment Destination
                </label>
                {!modalPaid ? (
                  <div className="p-2.5 rounded-xl bg-[#0B1220] text-white text-xs font-medium flex items-center justify-between">
                    <span>Pending Void / Unpaid Cancellation (0 QAR Till/Bank Payout)</span>
                    <span className="text-[11px] font-mono text-sky-300">PENDING_VOID</span>
                  </div>
                ) : (
                  <div
                    className={`grid gap-1.5 ${
                      modalAgg || modalSplitUnsettled ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                    }`}
                  >
                    {(modalAgg
                      ? ([
                          ['AGGREGATOR_CLAWBACK', 'Platform Clawback'],
                          ['BANK', 'Bank Transfer'],
                          ['STORE_CREDIT', 'Customer Credit (Wallet)'],
                          ['CASH', 'Cash Safe / Till'],
                        ] as const)
                      : modalSplitUnsettled
                      ? ([
                          ['STORE_CREDIT', 'Customer Credit (Wallet)'],
                          ['CASH', 'Cash Till / Safe'],
                          ['BANK', 'Bank / Card Reversal'],
                          ['PENDING_VOID', 'Void Unpaid Cash'],
                        ] as const)
                      : ([
                          ['STORE_CREDIT', 'Customer Credit (Wallet)'],
                          ['CASH', 'Cash Till / Safe'],
                          ['BANK', 'Bank / Card Reversal'],
                        ] as const)
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setRefundDestination(val)}
                        className={`h-9 px-2 rounded-lg border text-[11px] font-medium cursor-pointer transition ${
                          refundDestination === val
                            ? 'bg-[#0B1220] text-white border-[#0B1220]'
                            : 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                )}

                {modalPaid && refundDestination === 'CASH' && (
                  <div className="mt-2 p-2.5 rounded-xl bg-amber-50/60 border border-amber-200 space-y-1.5">
                    <span className="text-[10px] font-mono uppercase text-amber-900 block font-semibold">
                      Cash Refund Source
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRefundCashSource('DRAWER')}
                        className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          refundCashSource === 'DRAWER'
                            ? 'bg-amber-700 text-white border-amber-700'
                            : 'bg-white text-slate-700 border-[#E2E8F0]'
                        }`}
                      >
                        Shift Till Drawer
                      </button>
                      <button
                        type="button"
                        onClick={() => setRefundCashSource('SAFE')}
                        className={`h-8 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          refundCashSource === 'SAFE'
                            ? 'bg-amber-700 text-white border-amber-700'
                            : 'bg-white text-slate-700 border-[#E2E8F0]'
                        }`}
                      >
                        Branch Cash Safe
                      </button>
                    </div>
                  </div>
                )}

                {modalAgg && modalPaid && refundDestination === 'AGGREGATOR_CLAWBACK' && (
                  <div className="mt-2 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-mono text-amber-900 mb-1">
                        Comm Reversed (Optional QAR)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={refundCommReversed}
                        onChange={(e) => setRefundCommReversed(e.target.value)}
                        placeholder="Auto from settlement"
                        className="w-full h-8 px-2 bg-white border border-amber-300 rounded-lg font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono text-amber-900 mb-1">
                        Net Clawback (Optional QAR)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={refundNetClawback}
                        onChange={(e) => setRefundNetClawback(e.target.value)}
                        placeholder="Auto (Refund - Comm)"
                        className="w-full h-8 px-2 bg-white border border-amber-300 rounded-lg font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              {modalCod && !modalPaid && (
                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isCodRefusal}
                    onChange={(e) => {
                      setIsCodRefusal(e.target.checked);
                      if (e.target.checked) setRefundReason('COD_REFUSED_RTO');
                    }}
                    className="w-4 h-4 rounded border-amber-400 text-amber-700"
                  />
                  <span className="text-xs font-medium text-amber-950">
                    Record as Refused COD / Courier RTO (auto-blocks repeat offenders after 2 refusals)
                  </span>
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-mono text-slate-500 uppercase mb-1">
                    Return Reason
                  </label>
                  <select
                    value={refundReason}
                    onChange={(e) => handleRefundReasonChange(e.target.value)}
                    className="w-full h-9 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-2 text-xs text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                  >
                    <option value="CUSTOMER_RETURN">Customer Return / Changed Mind</option>
                    <option value="OUT_OF_STOCK">Product Not Available / Out of Stock</option>
                    <option value="WRONGLY_TAKEN_BY_CUSTOMER">Item Wrongly Taken by Customer</option>
                    <option value="WRONG_POWER_TAKEN">Wrong Power Taken (Customer Choice)</option>
                    <option value="WRONG_COLOR_SHADE_TAKEN">Wrong Color / Shade Taken</option>
                    <option value="WRONG_ITEM_ISSUED">Wrong Item / Power Issued (Staff)</option>
                    <option value="PRESCRIPTION_CHANGE">Rx / Prescription Change</option>
                    <option value="COMFORT_FIT_ISSUE">Comfort / Fit / Base Curve Issue</option>
                    <option value="COLOR_STYLE_EXCHANGE">Color / Shade Exchange</option>
                    <option value="DEFECTIVE_PRODUCT">Damaged Product / Crushed Box</option>
                    <option value="OPENED_SEAL_BROKEN">Opened / Unsealed Box (Not Sellable)</option>
                    <option value="MANUFACTURING_DEFECT">Manufacturing Defect / Torn Lens</option>
                    <option value="EXPIRED_PRODUCT">Expired / Near-Expiry Product</option>
                    <option value="DUPLICATE_ORDER">Duplicate Order / Billing Error</option>
                    <option value="COD_REFUSED_RTO">Courier Refused / RTO</option>
                    <option value="AGGREGATOR_CANCELLED">Platform / Rider Cancelled</option>
                    <option value="OTHER">Other (Specify in Notes)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-mono text-slate-500 uppercase mb-1">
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

              <div className="space-y-2 p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <label className="flex items-center gap-2 cursor-pointer">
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

                {!refundRestock && (
                  <div className="pt-1.5 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-medium ${
                        refundCondition === 'NOT_AVAILABLE' ? 'text-[#1E3A8A]' : 'text-rose-700'
                      }`}
                    >
                      {refundCondition === 'NOT_AVAILABLE'
                        ? 'Product Not Available — no shelf restock or write-off loss:'
                        : 'Kept Out of Stock — logged to Batches -> Damaged / Write-Offs:'}
                    </span>
                    <select
                      value={refundCondition}
                      onChange={(e) =>
                        setRefundCondition(
                          e.target.value as 'NOT_AVAILABLE' | 'DAMAGED' | 'DEFECTIVE' | 'EXPIRED'
                        )
                      }
                      className={`h-8 bg-white border rounded-lg px-2 text-xs font-medium focus:outline-none ${
                        refundCondition === 'NOT_AVAILABLE'
                          ? 'border-[#C7D2FE] text-[#1E3A8A]'
                          : 'border-rose-300 text-rose-900'
                      }`}
                    >
                      <option value="NOT_AVAILABLE">Not Available (No Write-Off)</option>
                      <option value="DAMAGED">Damaged / Opened Box</option>
                      <option value="DEFECTIVE">Manufacturing Defect</option>
                      <option value="EXPIRED">Expired Shelf Life</option>
                    </select>
                  </div>
                )}
              </div>

              {!canRefund() && (
                <div>
                  <label className="block text-[11px] font-mono text-rose-700 uppercase mb-1">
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
                <span className="text-rose-900 font-medium">
                  {modalPaid ? 'Total Return / Credit Amount:' : 'Receivable Balance Cancelled:'}
                </span>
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
                  <span>
                    {modalPaid
                      ? !refundRestock
                        ? refundCondition === 'NOT_AVAILABLE'
                          ? 'Confirm Refund (No Restock)'
                          : 'Confirm Return & Log Damage'
                        : 'Confirm Return & Restock'
                      : 'Confirm Void / RTO Return'}
                  </span>
                </button>
              </div>
            </form>
          );
        })()}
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
          showToast('Payment Collected', 'COD delivery marked DELIVERED — Pending Bank Settlement', true);
          fetchInvoices();
        }}
      />

      {/* Switch Payment Method Modal */}
      <ResponsiveDialog
        open={!!switchInvoice}
        onClose={() => !switching && setSwitchInvoice(null)}
        title="Switch Invoice Payment Method"
        subtitle={
          switchInvoice
            ? `${formatInvoiceNumber(switchInvoice.invoiceNumber)} · Currently ${switchInvoice.paymentMethod} (${switchInvoice.status}) · ${formatQar(switchInvoice.totalQar)}`
            : undefined
        }
        icon={<ArrowLeftRight size={15} className="text-[#1D4ED8]" />}
        maxWidthClass="sm:max-w-md"
        bodyClassName="p-4 text-xs"
      >
        {switchInvoice && (() => {
          const tot = Number(switchInvoice.totalQar || 0);
          const scNum = switchMethod === 'SPLIT' ? Math.max(0, parseFloat(switchSplitCash) || 0) : 0;
          const skNum = switchMethod === 'SPLIT' ? Math.max(0, Math.round((tot - scNum) * 100) / 100) : 0;
          return (
            <form onSubmit={handleConfirmSwitchPayment} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSwitchMethod('CARD')}
                  className={`p-2 rounded-xl border text-left cursor-pointer ${
                    switchMethod === 'CARD' ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1E40AF]' : 'bg-white border-[#E2E8F0] text-slate-700'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5"><CreditCard size={13} /> Card Machine</div>
                  <div className="text-[10px] opacity-80">Corporate Bank</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSwitchMethod('FAWRAN')}
                  className={`p-2 rounded-xl border text-left cursor-pointer ${
                    switchMethod === 'FAWRAN' ? 'bg-teal-50 border-teal-600 text-teal-900' : 'bg-white border-[#E2E8F0] text-slate-700'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5"><Zap size={13} /> Fawran Bank</div>
                  <div className="text-[10px] opacity-80">Instant Bank (Separate)</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSwitchMethod('CASH')}
                  className={`p-2 rounded-xl border text-left cursor-pointer ${
                    switchMethod === 'CASH' ? 'bg-amber-50 border-amber-600 text-amber-900' : 'bg-white border-[#E2E8F0] text-slate-700'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5"><Banknote size={13} /> Cash (Pending)</div>
                  <div className="text-[10px] opacity-80">Pending Bank Settle</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSwitchMethod('CASH_ON_DELIVERY')}
                  className={`p-2 rounded-xl border text-left cursor-pointer ${
                    switchMethod === 'CASH_ON_DELIVERY' ? 'bg-amber-50 border-amber-600 text-amber-900' : 'bg-white border-[#E2E8F0] text-slate-700'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5"><Truck size={13} /> Cash on Delivery</div>
                  <div className="text-[10px] opacity-80">COD · Collect later</div>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSwitchMethod('SPLIT');
                  setSwitchSplitCash((tot / 2).toFixed(2));
                }}
                className={`w-full p-2 rounded-xl border text-left cursor-pointer ${
                  switchMethod === 'SPLIT' ? 'bg-[#0B1220] border-[#0B1220] text-white' : 'bg-white border-[#E2E8F0] text-slate-700'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5"><Split size={13} /> Split Pay (Cash Pending + Card Bank)</div>
              </button>
              {switchMethod === 'SPLIT' && (
                <div className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Cash Part (QAR)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={switchSplitCash}
                      onChange={(e) => setSwitchSplitCash(e.target.value)}
                      className="w-full h-9 px-2.5 bg-white border border-[#CBD5E1] rounded-lg font-mono"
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
              <div className="grid grid-cols-3 gap-2">
                {(['TALABAT', 'SNOONU', 'RAFEEQ'] as const).map((plat) => (
                  <button
                    key={plat}
                    type="button"
                    onClick={() => setSwitchMethod(plat)}
                    className={`py-2 rounded-xl border text-center font-bold cursor-pointer ${
                      switchMethod === plat ? 'bg-amber-600 border-amber-700 text-white' : 'bg-white border-[#E2E8F0] text-slate-700'
                    }`}
                  >
                    {plat}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={switchRef}
                  onChange={(e) => setSwitchRef(e.target.value)}
                  placeholder="Reference # (optional)"
                  className="h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-lg text-xs"
                />
                <input
                  type="text"
                  value={switchNotes}
                  onChange={(e) => setSwitchNotes(e.target.value)}
                  placeholder="Notes (optional)"
                  className="h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-lg text-xs"
                />
              </div>
              {switchError && (
                <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">{switchError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
                <button type="button" onClick={() => setSwitchInvoice(null)} disabled={switching} className="min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-slate-700 font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={switching} className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold flex items-center gap-1.5 cursor-pointer">
                  {switching && <Loader2 size={13} className="animate-spin" />}
                  <span>Save Method</span>
                </button>
              </div>
            </form>
          );
        })()}
      </ResponsiveDialog>

      {/* Change Invoice Date & Time Modal */}
      <ResponsiveDialog
        open={!!changeDateInvoice}
        onClose={() => !changingDate && setChangeDateInvoice(null)}
        title="Change Invoice Date & Time"
        subtitle={changeDateInvoice ? formatInvoiceNumber(changeDateInvoice.invoiceNumber) : undefined}
        icon={<Calendar size={15} className="text-[#1D4ED8]" />}
        maxWidthClass="sm:max-w-sm"
        bodyClassName="p-4 text-xs"
      >
        {changeDateInvoice && (
          <form onSubmit={handleConfirmChangeDate} className="space-y-3">
            <div>
              <label className="block text-[11px] font-mono uppercase text-slate-500 mb-1">
                Invoice Issued Timestamp (Qatar Time)
              </label>
              <input
                type="datetime-local"
                required
                value={changeDateValue}
                onChange={(e) => setChangeDateValue(e.target.value)}
                className="w-full h-9 px-2.5 bg-white border border-[#CBD5E1] rounded-lg font-mono text-xs"
              />
              <p className="text-[10.5px] text-slate-500 mt-1">
                Updates Order, Invoice, and chronological Financial Audit Ledger running balances automatically.
              </p>
            </div>
            {changeDateError && (
              <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">{changeDateError}</div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button type="button" onClick={() => setChangeDateInvoice(null)} disabled={changingDate} className="min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-slate-700 font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={changingDate} className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold flex items-center gap-1.5 cursor-pointer">
                {changingDate && <Loader2 size={13} className="animate-spin" />}
                <span>Save Timestamp</span>
              </button>
            </div>
          </form>
        )}
      </ResponsiveDialog>

      {/* Hidden Print Area */}
      <PrintReceiptArea
        receipt={selectedInvoice ? toReceiptPayload(selectedInvoice) : null}
        format={billPreviewMode}
      />
    </Shell>
  );
}
