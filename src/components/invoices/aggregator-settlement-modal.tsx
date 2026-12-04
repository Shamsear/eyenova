'use client';

import React, { useState, useEffect } from 'react';
import {
  Check,
  Loader2,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  CheckSquare,
  Square,
  Package,
  Truck,
} from 'lucide-react';
import { formatQar, formatQatarDateTime } from '@/lib/utils';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';

interface InvoiceProductItem {
  id: string;
  productId: string;
  name: string;
  nameAr?: string | null;
  specs?: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

interface InvoiceItem {
  id: string;
  invoiceNumber: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  status: string;
  originalTotalQar?: number;
  refundedAmountQar?: number;
  totalQar: number;
  paidAt?: string | null;
  channel: string;
  settlementGroup?: string;
  paymentMethod?: string;
  paymentReference?: string | null;
  createdAt: string;
  items?: InvoiceProductItem[];
}

export type SettlementPlatform = 'BANK' | 'SNOONU' | 'TALABAT' | 'RAFEEQ';

interface PendingClawbackItem {
  id: string;
  returnNum: string;
  creditNoteNo?: string | null;
  platform: string;
  grossRefundQar: number;
  commissionReversedQar: number;
  netClawbackQar: number;
  createdAt: string;
  orderNumber?: string | null;
  customerName?: string | null;
}

interface AggregatorSettlementModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoices: InvoiceItem[];
  onSettlementSuccess: () => void;
  initialPlatform?: SettlementPlatform;
  focusInvoiceId?: string | null;
}

interface BillAmountState {
  netReceived: number;
  commission: number;
  commissionPercent: number;
  isExpanded: boolean;
  itemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }>;
}

const PLATFORMS: { id: SettlementPlatform; label: string; color: string; active: string }[] = [
  { id: 'BANK', label: 'Card / Bank', color: 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]', active: 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs' },
  { id: 'SNOONU', label: 'Snoonu', color: 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]', active: 'bg-red-600 text-white border-red-600 shadow-xs' },
  { id: 'TALABAT', label: 'Talabat', color: 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]', active: 'bg-orange-600 text-white border-orange-600 shadow-xs' },
  { id: 'RAFEEQ', label: 'Rafeeq', color: 'bg-white text-slate-700 border-[#E2E8F0] hover:bg-[#F8FAFC]', active: 'bg-rose-800 text-white border-rose-800 shadow-xs' },
];

function getBillSettlementGroup(inv: InvoiceItem): string {
  if (inv.settlementGroup) return inv.settlementGroup.toUpperCase();
  const ch = (inv.channel || '').toUpperCase();
  if (['SNOONU', 'TALABAT', 'RAFEEQ'].includes(ch)) return ch;
  const pm = (inv.paymentMethod || '').toUpperCase();
  const ref = (inv.paymentReference || '').toUpperCase();
  if (
    ['CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'DEBIT_CARD_QPAY', 'POS_CARD', 'APPLE_PAY', 'FAWRAN', 'ONLINE', 'ONLINE_CARD', 'BANK', 'BANK_TRANSFER', 'TRANSFER', 'SPLIT'].includes(pm) ||
    ref.includes('SPLIT:')
  ) {
    return 'BANK';
  }
  return ch;
}

function isPendingBillForPlatform(inv: InvoiceItem, targetPlatform: SettlementPlatform): boolean {
  if (getBillSettlementGroup(inv) !== targetPlatform) return false;
  if (inv.totalQar <= 0 || inv.paidAt) return false;
  if (inv.status === 'PENDING_SETTLEMENT' || inv.status === 'PARTIALLY_REFUNDED') return true;
  if (targetPlatform === 'BANK' && inv.status === 'ISSUED') return true;
  return false;
}

function buildInitialPlatformData(platformBills: InvoiceItem[], platform: string) {
  const allIds = new Set(platformBills.map((b) => b.id));
  const newStates: Record<string, BillAmountState> = {};
  let totalGross = 0;

  for (const b of platformBills) {
    totalGross += b.totalQar;
    const itemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }> = {};
    if (b.items && b.items.length > 0) {
      for (const it of b.items) {
        itemAmounts[it.id] = { netReceived: it.total, commission: 0, commissionPercent: 0 };
      }
    }
    newStates[b.id] = {
      netReceived: b.totalQar,
      commission: 0,
      commissionPercent: 0,
      isExpanded: false,
      itemAmounts,
    };
  }

  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });
  return {
    allIds,
    newStates,
    netReceivedTotal: totalGross.toFixed(2),
    todayStr,
    statementRef: `${platform}-PAYOUT-${todayStr.replace(/-/g, '')}`,
  };
}

export function AggregatorSettlementModal({
  isOpen,
  onClose,
  invoices,
  onSettlementSuccess,
  initialPlatform = 'BANK',
  focusInvoiceId = null,
}: AggregatorSettlementModalProps) {
  const [selectedPlatform, setSelectedPlatform] = useState<SettlementPlatform | null>(null);
  const platform = selectedPlatform ?? initialPlatform;
  const [fetchedInvoices, setFetchedInvoices] = useState<InvoiceItem[] | null>(null);
  const [pendingClawbacks, setPendingClawbacks] = useState<PendingClawbackItem[]>([]);
  const [fetchRevision, setFetchRevision] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleModalClose = () => {
    setSelectedPlatform(null);
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;
    fetch('/api/invoices/settlement')
      .then((res) => res.json())
      .then((data) => {
        if (isMounted && data) {
          if (Array.isArray(data.pendingBills)) {
            setFetchedInvoices(data.pendingBills);
          }
          if (Array.isArray(data.pendingClawbacks)) {
            setPendingClawbacks(data.pendingClawbacks);
          }
          setFetchRevision((r) => r + 1);
        }
      })
      .catch((err) => console.error('Error fetching pending settlement invoices:', err));
    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  const activeInvoices = fetchedInvoices || invoices;

  return (
    <ResponsiveDialog
      open={isOpen}
      onClose={handleModalClose}
      disableDismiss={isSubmitting}
      maxWidthClass="sm:max-w-3xl"
      icon={<Truck size={16} className="text-[#1D4ED8]" />}
      title="Pending Card / Bank & Aggregator Settlement"
      subtitle="Reconcile Card / Bank & platform payouts, deduct fees/commissions, and deposit net to Bank"
      bodyClassName="p-0 flex flex-col flex-1 min-h-0 overflow-hidden"
    >
      {isOpen && (
        <AggregatorSettlementInner
          key={`${platform}-${focusInvoiceId || 'ALL'}-${fetchRevision}`}
          platform={platform}
          focusInvoiceId={focusInvoiceId}
          onPlatformChange={setSelectedPlatform}
          activeInvoices={activeInvoices}
          pendingClawbacks={pendingClawbacks}
          onClose={handleModalClose}
          onSettlementSuccess={onSettlementSuccess}
          isSubmitting={isSubmitting}
          setIsSubmitting={setIsSubmitting}
        />
      )}
    </ResponsiveDialog>
  );
}

interface AggregatorSettlementInnerProps {
  platform: SettlementPlatform;
  focusInvoiceId?: string | null;
  onPlatformChange: (p: SettlementPlatform) => void;
  activeInvoices: InvoiceItem[];
  pendingClawbacks: PendingClawbackItem[];
  onClose: () => void;
  onSettlementSuccess: () => void;
  isSubmitting: boolean;
  setIsSubmitting: (v: boolean) => void;
}

function AggregatorSettlementInner({
  platform,
  focusInvoiceId,
  onPlatformChange,
  activeInvoices,
  pendingClawbacks,
  onClose,
  onSettlementSuccess,
  isSubmitting,
  setIsSubmitting,
}: AggregatorSettlementInnerProps) {
  const platformBills = activeInvoices.filter((inv) => isPendingBillForPlatform(inv, platform));
  const platformClawbacks = pendingClawbacks.filter(
    (c) => (c.platform || '').toUpperCase() === platform
  );

  const [initialData] = useState(() => {
    const base = buildInitialPlatformData(platformBills, platform);
    if (focusInvoiceId && platformBills.some((b) => b.id === focusInvoiceId)) {
      const target = platformBills.find((b) => b.id === focusInvoiceId);
      base.allIds = new Set([focusInvoiceId]);
      base.netReceivedTotal = target ? target.totalQar.toFixed(2) : base.netReceivedTotal;
    }
    return base;
  });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => initialData.allIds);
  const [selectedClawbackIds, setSelectedClawbackIds] = useState<Set<string>>(
    () => new Set(focusInvoiceId ? [] : platformClawbacks.map((c) => c.id))
  );
  const [billStates, setBillStates] = useState<Record<string, BillAmountState>>(() => initialData.newStates);
  const [netReceivedTotal, setNetReceivedTotal] = useState<string>(() => {
    const cbSum = focusInvoiceId
      ? 0
      : platformClawbacks.reduce((s, c) => s + Number(c.netClawbackQar || 0), 0);
    return Math.max(0, Number(initialData.netReceivedTotal) - cbSum).toFixed(2);
  });
  const [commissionTotal, setCommissionTotal] = useState<string>('0.00');
  const [commissionPercentTotal, setCommissionPercentTotal] = useState<string>('0.00');
  const [statementRef, setStatementRef] = useState<string>(() => initialData.statementRef);
  const [settledDate, setSettledDate] = useState<string>(() => initialData.todayStr);
  const { isAdmin } = useSessionStore();
  const [managerPin, setManagerPin] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const selectedBills = platformBills.filter((b) => selectedIds.has(b.id));
  const selectedClawbacks = platformClawbacks.filter((c) => selectedClawbackIds.has(c.id));
  const clawbackTotalQar = selectedClawbacks.reduce((sum, c) => sum + Number(c.netClawbackQar || 0), 0);
  const grossTotal = selectedBills.reduce((sum, b) => sum + b.totalQar, 0);

  const recalculateFromBills = (
    updatedStates: Record<string, BillAmountState>,
    currentSelectedIds: Set<string>,
    currentClawbackIds: Set<string> = selectedClawbackIds
  ) => {
    const selBills = platformBills.filter((b) => currentSelectedIds.has(b.id));
    const selCbs = platformClawbacks.filter((c) => currentClawbackIds.has(c.id));
    const cbTotal = selCbs.reduce((s, c) => s + Number(c.netClawbackQar || 0), 0);
    const sumGross = selBills.reduce((sum, b) => sum + b.totalQar, 0);
    const sumNetBeforeCb = selBills.reduce((sum, b) => sum + (updatedStates[b.id]?.netReceived ?? b.totalQar), 0);
    const sumComm = selBills.reduce((sum, b) => sum + (updatedStates[b.id]?.commission ?? 0), 0);
    setNetReceivedTotal(Math.max(0, sumNetBeforeCb - cbTotal).toFixed(2));
    setCommissionTotal(sumComm.toFixed(2));
    const pct = sumGross > 0 ? (sumComm / sumGross) * 100 : 0;
    setCommissionPercentTotal(pct.toFixed(2));
  };

  const handleToggleClawback = (cbId: string) => {
    const next = new Set(selectedClawbackIds);
    if (next.has(cbId)) next.delete(cbId);
    else next.add(cbId);
    setSelectedClawbackIds(next);
    recalculateFromBills(billStates, selectedIds, next);
  };

  const handleToggleAll = () => {
    if (selectedIds.size === platformBills.length) {
      setSelectedIds(new Set());
      setNetReceivedTotal('0.00');
      setCommissionTotal('0.00');
    } else {
      const allIds = new Set(platformBills.map((b) => b.id));
      setSelectedIds(allIds);
      recalculateFromBills(billStates, allIds);
    }
  };

  const handleToggleRow = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
    recalculateFromBills(billStates, next);
  };

  const handleToggleExpandBill = (id: string) => {
    setBillStates((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || { netReceived: 0, commission: 0, isExpanded: false, itemAmounts: {} }),
        isExpanded: !prev[id]?.isExpanded,
      },
    }));
  };

  const handleToggleExpandAll = () => {
    const anyCollapsed = platformBills.some((b) => !billStates[b.id]?.isExpanded);
    const updated: Record<string, BillAmountState> = { ...billStates };
    for (const b of platformBills) {
      if (updated[b.id]) {
        updated[b.id] = { ...updated[b.id], isExpanded: anyCollapsed };
      }
    }
    setBillStates(updated);
  };

  // When user edits received amount for a bill
  const handleBillNetReceivedChange = (billId: string, valStr: string) => {
    const val = parseFloat(valStr) || 0;
    const bill = platformBills.find((b) => b.id === billId);
    if (!bill) return;

    const comm = Math.max(0, bill.totalQar - val);
    const pct = bill.totalQar > 0 ? Math.round((comm / bill.totalQar) * 100 * 100) / 100 : 0;
    const ratio = bill.totalQar > 0 ? val / bill.totalQar : 1;

    const newItemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }> = {};
    if (bill.items) {
      for (const it of bill.items) {
        const itemNet = Math.round(it.total * ratio * 100) / 100;
        const itemComm = Math.max(0, it.total - itemNet);
        const itemPct = it.total > 0 ? Math.round((itemComm / it.total) * 100 * 100) / 100 : 0;
        newItemAmounts[it.id] = {
          netReceived: itemNet,
          commission: itemComm,
          commissionPercent: itemPct,
        };
      }
    }

    const updated = {
      ...billStates,
      [billId]: {
        ...(billStates[billId] || { isExpanded: false }),
        netReceived: val,
        commission: comm,
        commissionPercent: pct,
        isExpanded: billStates[billId]?.isExpanded ?? false,
        itemAmounts: newItemAmounts,
      },
    };

    setBillStates(updated);
    recalculateFromBills(updated, selectedIds);
  };

  // When user edits commission % for a bill
  const handleBillCommissionPercentChange = (billId: string, valStr: string) => {
    const pct = parseFloat(valStr) || 0;
    const bill = platformBills.find((b) => b.id === billId);
    if (!bill) return;

    const comm = Math.round(bill.totalQar * (pct / 100) * 100) / 100;
    const net = Math.max(0, bill.totalQar - comm);

    const newItemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }> = {};
    if (bill.items) {
      for (const it of bill.items) {
        const itemComm = Math.round(it.total * (pct / 100) * 100) / 100;
        const itemNet = Math.max(0, it.total - itemComm);
        newItemAmounts[it.id] = {
          netReceived: itemNet,
          commission: itemComm,
          commissionPercent: pct,
        };
      }
    }

    const updated = {
      ...billStates,
      [billId]: {
        ...(billStates[billId] || { isExpanded: false }),
        netReceived: net,
        commission: comm,
        commissionPercent: pct,
        isExpanded: billStates[billId]?.isExpanded ?? false,
        itemAmounts: newItemAmounts,
      },
    };

    setBillStates(updated);
    recalculateFromBills(updated, selectedIds);
  };

  // When user edits commission amount for a bill
  const handleBillCommissionChange = (billId: string, valStr: string) => {
    const comm = parseFloat(valStr) || 0;
    const bill = platformBills.find((b) => b.id === billId);
    if (!bill) return;

    const net = Math.max(0, bill.totalQar - comm);
    const pct = bill.totalQar > 0 ? Math.round((comm / bill.totalQar) * 100 * 100) / 100 : 0;
    const ratio = bill.totalQar > 0 ? net / bill.totalQar : 1;

    const newItemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }> = {};
    if (bill.items) {
      for (const it of bill.items) {
        const itemNet = Math.round(it.total * ratio * 100) / 100;
        const itemComm = Math.max(0, it.total - itemNet);
        const itemPct = it.total > 0 ? Math.round((itemComm / it.total) * 100 * 100) / 100 : 0;
        newItemAmounts[it.id] = {
          netReceived: itemNet,
          commission: itemComm,
          commissionPercent: itemPct,
        };
      }
    }

    const updated = {
      ...billStates,
      [billId]: {
        ...(billStates[billId] || { isExpanded: false }),
        netReceived: net,
        commission: comm,
        commissionPercent: pct,
        isExpanded: billStates[billId]?.isExpanded ?? false,
        itemAmounts: newItemAmounts,
      },
    };

    setBillStates(updated);
    recalculateFromBills(updated, selectedIds);
  };

  // When user edits received amount for an individual product in a bill
  const handleItemNetReceivedChange = (billId: string, itemId: string, valStr: string) => {
    const val = parseFloat(valStr) || 0;
    const bill = platformBills.find((b) => b.id === billId);
    if (!bill || !bill.items) return;

    const currentBillState = billStates[billId] || {
      netReceived: bill.totalQar,
      commission: 0,
      commissionPercent: 0,
      isExpanded: true,
      itemAmounts: {},
    };

    const targetItem = bill.items.find((it) => it.id === itemId);
    const itemGross = targetItem ? targetItem.total : 0;
    const itemComm = Math.max(0, itemGross - val);
    const itemPct = itemGross > 0 ? Math.round((itemComm / itemGross) * 100 * 100) / 100 : 0;

    const updatedItemAmounts = {
      ...currentBillState.itemAmounts,
      [itemId]: { netReceived: val, commission: itemComm, commissionPercent: itemPct },
    };

    const sumNet = bill.items.reduce(
      (sum, it) => sum + (it.id === itemId ? val : (updatedItemAmounts[it.id]?.netReceived ?? it.total)),
      0
    );
    const sumComm = Math.max(0, bill.totalQar - sumNet);
    const bPct = bill.totalQar > 0 ? Math.round((sumComm / bill.totalQar) * 100 * 100) / 100 : 0;

    const updated = {
      ...billStates,
      [billId]: {
        ...currentBillState,
        netReceived: sumNet,
        commission: sumComm,
        commissionPercent: bPct,
        itemAmounts: updatedItemAmounts,
      },
    };

    setBillStates(updated);
    recalculateFromBills(updated, selectedIds);
  };

  // When user edits commission % for an individual product in a bill
  const handleItemCommissionPercentChange = (billId: string, itemId: string, valStr: string) => {
    const pct = parseFloat(valStr) || 0;
    const bill = platformBills.find((b) => b.id === billId);
    if (!bill || !bill.items) return;

    const currentBillState = billStates[billId] || {
      netReceived: bill.totalQar,
      commission: 0,
      commissionPercent: 0,
      isExpanded: true,
      itemAmounts: {},
    };

    const targetItem = bill.items.find((it) => it.id === itemId);
    const itemGross = targetItem ? targetItem.total : 0;
    const itemComm = Math.round(itemGross * (pct / 100) * 100) / 100;
    const itemNet = Math.max(0, itemGross - itemComm);

    const updatedItemAmounts = {
      ...currentBillState.itemAmounts,
      [itemId]: { netReceived: itemNet, commission: itemComm, commissionPercent: pct },
    };

    const sumNet = bill.items.reduce(
      (sum, it) => sum + (it.id === itemId ? itemNet : (updatedItemAmounts[it.id]?.netReceived ?? it.total)),
      0
    );
    const sumComm = Math.max(0, bill.totalQar - sumNet);
    const bPct = bill.totalQar > 0 ? Math.round((sumComm / bill.totalQar) * 100 * 100) / 100 : 0;

    const updated = {
      ...billStates,
      [billId]: {
        ...currentBillState,
        netReceived: sumNet,
        commission: sumComm,
        commissionPercent: bPct,
        itemAmounts: updatedItemAmounts,
      },
    };

    setBillStates(updated);
    recalculateFromBills(updated, selectedIds);
  };

  // When user edits commission amount for an individual product in a bill
  const handleItemCommissionChange = (billId: string, itemId: string, valStr: string) => {
    const comm = parseFloat(valStr) || 0;
    const bill = platformBills.find((b) => b.id === billId);
    if (!bill || !bill.items) return;

    const currentBillState = billStates[billId] || {
      netReceived: bill.totalQar,
      commission: 0,
      commissionPercent: 0,
      isExpanded: true,
      itemAmounts: {},
    };

    const targetItem = bill.items.find((it) => it.id === itemId);
    const itemGross = targetItem ? targetItem.total : 0;
    const itemNet = Math.max(0, itemGross - comm);
    const itemPct = itemGross > 0 ? Math.round((comm / itemGross) * 100 * 100) / 100 : 0;

    const updatedItemAmounts = {
      ...currentBillState.itemAmounts,
      [itemId]: { netReceived: itemNet, commission: comm, commissionPercent: itemPct },
    };

    const sumNet = bill.items.reduce(
      (sum, it) => sum + (it.id === itemId ? itemNet : (updatedItemAmounts[it.id]?.netReceived ?? it.total)),
      0
    );
    const sumComm = Math.max(0, bill.totalQar - sumNet);
    const bPct = bill.totalQar > 0 ? Math.round((sumComm / bill.totalQar) * 100 * 100) / 100 : 0;

    const updated = {
      ...billStates,
      [billId]: {
        ...currentBillState,
        netReceived: sumNet,
        commission: sumComm,
        commissionPercent: bPct,
        itemAmounts: updatedItemAmounts,
      },
    };

    setBillStates(updated);
    recalculateFromBills(updated, selectedIds);
  };

  // When user edits overall total Commission % at bottom
  const handleCommissionPercentTotalChange = (valStr: string) => {
    setCommissionPercentTotal(valStr);
    const pct = parseFloat(valStr);
    if (isNaN(pct) || grossTotal <= 0) return;

    const comm = Math.round(grossTotal * (pct / 100) * 100) / 100;
    const net = Math.max(0, grossTotal - comm - clawbackTotalQar);
    setCommissionTotal(comm.toFixed(2));
    setNetReceivedTotal(net.toFixed(2));

    const updated: Record<string, BillAmountState> = { ...billStates };
    for (const b of selectedBills) {
      const bComm = Math.round(b.totalQar * (pct / 100) * 100) / 100;
      const bNet = Math.max(0, b.totalQar - bComm);
      const itemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }> = {};

      if (b.items) {
        for (const it of b.items) {
          const itComm = Math.round(it.total * (pct / 100) * 100) / 100;
          const itNet = Math.max(0, it.total - itComm);
          itemAmounts[it.id] = { netReceived: itNet, commission: itComm, commissionPercent: pct };
        }
      }

      updated[b.id] = {
        ...(updated[b.id] || { isExpanded: false }),
        netReceived: bNet,
        commission: bComm,
        commissionPercent: pct,
        isExpanded: updated[b.id]?.isExpanded ?? false,
        itemAmounts,
      };
    }

    setBillStates(updated);
  };

  // When user edits overall total Commission QAR at bottom
  const handleCommissionTotalChange = (valStr: string) => {
    setCommissionTotal(valStr);
    const comm = parseFloat(valStr);
    if (isNaN(comm) || grossTotal <= 0) return;

    const netBeforeCb = Math.max(0, grossTotal - comm);
    const net = Math.max(0, netBeforeCb - clawbackTotalQar);
    setNetReceivedTotal(net.toFixed(2));
    const pct = Math.round((comm / grossTotal) * 100 * 100) / 100;
    setCommissionPercentTotal(pct.toFixed(2));

    const ratio = netBeforeCb / grossTotal;
    const updated: Record<string, BillAmountState> = { ...billStates };

    for (const b of selectedBills) {
      const bNet = Math.round(b.totalQar * ratio * 100) / 100;
      const bComm = Math.max(0, b.totalQar - bNet);
      const bPct = b.totalQar > 0 ? Math.round((bComm / b.totalQar) * 100 * 100) / 100 : 0;
      const itemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }> = {};

      if (b.items) {
        for (const it of b.items) {
          const itNet = Math.round(it.total * ratio * 100) / 100;
          const itComm = Math.max(0, it.total - itNet);
          const itPct = it.total > 0 ? Math.round((itComm / it.total) * 100 * 100) / 100 : 0;
          itemAmounts[it.id] = { netReceived: itNet, commission: itComm, commissionPercent: itPct };
        }
      }

      updated[b.id] = {
        ...(updated[b.id] || { isExpanded: false }),
        netReceived: bNet,
        commission: bComm,
        commissionPercent: bPct,
        isExpanded: updated[b.id]?.isExpanded ?? false,
        itemAmounts,
      };
    }

    setBillStates(updated);
  };

  // When user edits overall total Net Received at bottom
  const handleNetReceivedTotalChange = (valStr: string) => {
    setNetReceivedTotal(valStr);
    const val = parseFloat(valStr);
    if (isNaN(val) || grossTotal <= 0) return;

    const netBeforeCb = Math.max(0, val + clawbackTotalQar);
    const comm = Math.max(0, grossTotal - netBeforeCb);
    setCommissionTotal(comm.toFixed(2));
    const pct = Math.round((comm / grossTotal) * 100 * 100) / 100;
    setCommissionPercentTotal(pct.toFixed(2));

    const ratio = Math.min(1, netBeforeCb / grossTotal);
    const updated: Record<string, BillAmountState> = { ...billStates };

    for (const b of selectedBills) {
      const bNet = Math.round(b.totalQar * ratio * 100) / 100;
      const bComm = Math.max(0, b.totalQar - bNet);
      const bPct = b.totalQar > 0 ? Math.round((bComm / b.totalQar) * 100 * 100) / 100 : 0;
      const itemAmounts: Record<string, { netReceived: number; commission: number; commissionPercent: number }> = {};

      if (b.items) {
        for (const it of b.items) {
          const itNet = Math.round(it.total * ratio * 100) / 100;
          const itComm = Math.max(0, it.total - itNet);
          const itPct = it.total > 0 ? Math.round((itComm / it.total) * 100 * 100) / 100 : 0;
          itemAmounts[it.id] = { netReceived: itNet, commission: itComm, commissionPercent: itPct };
        }
      }

      updated[b.id] = {
        ...(updated[b.id] || { isExpanded: false }),
        netReceived: bNet,
        commission: bComm,
        commissionPercent: bPct,
        isExpanded: updated[b.id]?.isExpanded ?? false,
        itemAmounts,
      };
    }

    setBillStates(updated);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.size === 0) {
      setErrorMessage('Please select at least one bill to settle.');
      return;
    }

    const net = parseFloat(netReceivedTotal);
    if (isNaN(net) || net < 0) {
      setErrorMessage('Please enter a valid received bank amount.');
      return;
    }

    const comm = parseFloat(commissionTotal) || 0;
    if (!isAdmin() && !managerPin.trim()) {
      setErrorMessage('Manager / Admin PIN is required for staff operators to settle payments.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');
    setSuccessMessage('');

    try {
      const payloadBills = selectedBills.map((b) => {
        const bState = billStates[b.id];
        return {
          invoiceId: b.id,
          invoiceNumber: b.invoiceNumber,
          orderNumber: b.orderNumber,
          grossQar: b.totalQar,
          netReceivedQar: bState?.netReceived ?? b.totalQar,
          commissionQar: bState?.commission ?? 0,
          items: (b.items || []).map((it) => ({
            productId: it.productId,
            title: it.name,
            grossQar: it.total,
            netReceivedQar: bState?.itemAmounts?.[it.id]?.netReceived ?? it.total,
            commissionQar: bState?.itemAmounts?.[it.id]?.commission ?? 0,
          })),
        };
      });

      const res = await fetch('/api/invoices/settlement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform,
          invoiceIds: Array.from(selectedIds),
          clawbackReturnIds: Array.from(selectedClawbackIds),
          netAmountReceived: net,
          commissionAmount: comm,
          statementRef: statementRef.trim() || undefined,
          settledDate,
          managerPin: managerPin.trim() || undefined,
          bills: payloadBills,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Settlement failed. Please try again.');
      }

      setSuccessMessage(data.message || `Successfully settled ${selectedIds.size} bills.`);
      onSettlementSuccess();
      setTimeout(() => {
        onClose();
      }, 1200);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Error occurred during settlement.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex-1 min-h-0 flex flex-col overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
        {/* Platform Selection Tabs */}
        <div>
          <label className="text-xs font-semibold text-slate-700 mb-1.5 block">
            Select Settlement Channel / Platform
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {PLATFORMS.map((p) => {
              const isSelected = platform === p.id;
              const count = activeInvoices.filter((i) => isPendingBillForPlatform(i, p.id)).length;

              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onPlatformChange(p.id)}
                  className={`min-h-[40px] py-2 px-3 rounded-lg border text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                    isSelected ? p.active : p.color
                  }`}
                >
                  <span>{p.label}</span>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ${
                      isSelected ? 'bg-black/20 text-white' : 'bg-[#F1F5F9] text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selection Bar & Pending Bills Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleAll}
              className="inline-flex items-center gap-1.5 text-slate-600 hover:text-[#0B1220] font-semibold cursor-pointer min-h-[32px]"
            >
              {selectedIds.size > 0 && selectedIds.size === platformBills.length ? (
                <CheckSquare size={15} className="text-[#1D4ED8]" />
              ) : (
                <Square size={15} />
              )}
              <span>{selectedIds.size === platformBills.length ? 'Deselect All' : 'Select All'}</span>
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={handleToggleExpandAll}
              className="text-slate-600 hover:text-[#0B1220] font-semibold cursor-pointer min-h-[32px]"
            >
              Expand/Collapse Products
            </button>
            <span className="text-slate-300">|</span>
            <span className="text-slate-500 font-medium">
              {selectedIds.size} of {platformBills.length} bills selected
            </span>
          </div>

          <div className="font-mono text-[#0B1220] font-bold bg-amber-50 px-2.5 py-1 rounded-md border border-amber-200 tabular-nums">
            Gross: {formatQar(grossTotal)}
          </div>
        </div>

        {/* Pending Bills Table with Itemized Product Breakdown */}
        <div className="border border-[#E2E8F0] rounded-lg overflow-hidden max-h-72 overflow-y-auto">
          {platformBills.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs">
              No pending bills for {platform === 'BANK' ? 'Card / Bank' : platform}. All orders are settled to Bank.
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0] text-[11px]">
              {platformBills.map((b) => {
                const isChecked = selectedIds.has(b.id);
                const bState = billStates[b.id] || {
                  netReceived: b.totalQar,
                  commission: 0,
                  commissionPercent: 0,
                  isExpanded: false,
                  itemAmounts: {},
                };

                return (
                  <div key={b.id} className={`transition ${isChecked ? 'bg-[#F8FAFC]' : 'bg-white opacity-70'}`}>
                    {/* Main Bill Header Row */}
                    <div className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleRow(b.id)}
                          className="w-4 h-4 rounded text-[#1D4ED8] focus:ring-[#1D4ED8] cursor-pointer shrink-0"
                        />

                        <button
                          type="button"
                          onClick={() => handleToggleExpandBill(b.id)}
                          className="w-7 h-7 flex items-center justify-center hover:bg-slate-200/60 rounded text-slate-500 transition cursor-pointer shrink-0"
                          title="Toggle product items"
                        >
                          {bState.isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-[#0B1220] truncate">
                              {b.invoiceNumber}
                            </span>
                            {platform === 'BANK' && b.paymentMethod && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] font-mono font-semibold shrink-0">
                                {b.paymentMethod === 'SPLIT'
                                  ? `Split Card (Orig ${formatQar(b.originalTotalQar ?? b.totalQar)})`
                                  : b.paymentMethod.replace(/_/g, ' ')}
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-500 block truncate">
                            {formatQatarDateTime(b.createdAt)} • {b.customerName}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-4 sm:flex items-center gap-2 sm:gap-3 shrink-0">
                        <div className="text-right">
                          <span className="text-[9px] text-slate-500 block">Gross</span>
                          <span className="font-mono font-bold text-[#0B1220] text-xs tabular-nums">
                            {formatQar(b.totalQar)}
                          </span>
                        </div>

                        <div className="text-right">
                          <label className="text-[9px] text-emerald-800 font-semibold block">Net Recv</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={bState.netReceived}
                            onChange={(e) => handleBillNetReceivedChange(b.id, e.target.value)}
                            className="w-full sm:w-20 min-h-[34px] sm:min-h-0 sm:h-7 px-1.5 text-[15px] sm:text-xs font-mono font-bold text-emerald-700 bg-white border border-emerald-300 rounded text-right focus:border-[#1D4ED8] focus:outline-hidden"
                          />
                        </div>

                        <div className="text-right">
                          <label className="text-[9px] text-rose-700 font-semibold block">Comm %</label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            value={bState.commissionPercent || 0}
                            onChange={(e) => handleBillCommissionPercentChange(b.id, e.target.value)}
                            className="w-full sm:w-14 min-h-[34px] sm:min-h-0 sm:h-7 px-1 text-[15px] sm:text-xs font-mono font-bold text-rose-700 bg-white border border-rose-300 rounded text-right focus:border-rose-600 focus:outline-hidden"
                          />
                        </div>

                        <div className="text-right">
                          <label className="text-[9px] text-rose-700 font-semibold block">Comm QAR</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={bState.commission}
                            onChange={(e) => handleBillCommissionChange(b.id, e.target.value)}
                            className="w-full sm:w-20 min-h-[34px] sm:min-h-0 sm:h-7 px-1.5 text-[15px] sm:text-xs font-mono font-bold text-rose-700 bg-white border border-rose-300 rounded text-right focus:border-rose-600 focus:outline-hidden"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Expanded Items Breakdown */}
                    {bState.isExpanded && b.items && b.items.length > 0 && (
                      <div className="bg-[#F1F5F9] border-t border-[#E2E8F0] px-3 sm:px-4 py-2 space-y-1.5">
                        <div className="text-[10px] font-bold text-slate-700 flex items-center gap-1">
                          <Package size={11} className="text-slate-500" />
                          <span>Product Line Items (Edit item received amount if listed on statement):</span>
                        </div>
                        <div className="space-y-1">
                          {b.items.map((it) => {
                            const itState = bState.itemAmounts?.[it.id] || {
                              netReceived: it.total,
                              commission: 0,
                              commissionPercent: 0,
                            };

                            return (
                              <div
                                key={it.id}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-1.5 px-2 rounded bg-white border border-[#E2E8F0] text-[10px]"
                              >
                                <div className="min-w-0 flex-1 truncate">
                                  <span className="font-medium text-[#0B1220]">{it.name}</span>
                                  <span className="text-slate-500 ml-1.5">x{it.quantity}</span>
                                </div>

                                <div className="flex items-center justify-end gap-2 sm:gap-3 shrink-0">
                                  <div className="text-right">
                                    <span className="text-slate-500 font-mono tabular-nums">{formatQar(it.total)}</span>
                                  </div>

                                  <div className="text-right">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      title="Net received for this product"
                                      value={itState.netReceived}
                                      onChange={(e) => handleItemNetReceivedChange(b.id, it.id, e.target.value)}
                                      className="w-16 h-7 sm:h-6 px-1 text-[11px] font-mono font-bold text-emerald-700 bg-white border border-emerald-300 rounded text-right focus:border-[#1D4ED8] focus:outline-hidden"
                                    />
                                  </div>

                                  <div className="text-right">
                                    <input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      title="Commission % for this product"
                                      value={itState.commissionPercent || 0}
                                      onChange={(e) => handleItemCommissionPercentChange(b.id, it.id, e.target.value)}
                                      className="w-12 h-7 sm:h-6 px-1 text-[11px] font-mono font-bold text-rose-700 bg-white border border-rose-300 rounded text-right focus:border-rose-600 focus:outline-hidden"
                                    />
                                  </div>

                                  <div className="text-right">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      title="Commission amount in QAR for this product"
                                      value={itState.commission}
                                      onChange={(e) => handleItemCommissionChange(b.id, it.id, e.target.value)}
                                      className="w-16 h-7 sm:h-6 px-1 text-[11px] font-mono font-bold text-rose-700 bg-white border border-rose-300 rounded text-right focus:border-rose-600 focus:outline-hidden"
                                    />
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pending Return Clawbacks Checklist */}
        {platformClawbacks.length > 0 && (
          <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-amber-950">
                  Pending Return Clawbacks ({selectedClawbacks.length}/{platformClawbacks.length})
                </div>
                <p className="text-[11px] text-amber-800">
                  Select returned orders deducted by {platform} on this statement.
                </p>
              </div>
              <div className="text-right font-mono">
                <div className="text-xs font-bold text-rose-700">
                  -{clawbackTotalQar.toFixed(2)} QAR
                </div>
                <div className="text-[10px] text-amber-800">Net Clawback</div>
              </div>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              {platformClawbacks.map((cb) => {
                const isChecked = selectedClawbackIds.has(cb.id);
                return (
                  <button
                    key={cb.id}
                    type="button"
                    onClick={() => handleToggleClawback(cb.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-md border flex items-center justify-between gap-2 transition cursor-pointer ${
                      isChecked
                        ? 'bg-white border-amber-400 shadow-2xs'
                        : 'bg-amber-50/40 border-amber-200/70 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isChecked ? (
                        <CheckSquare size={15} className="text-amber-700 shrink-0" />
                      ) : (
                        <Square size={15} className="text-amber-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#0B1220] truncate">
                          {cb.creditNoteNo || cb.returnNum}
                          {cb.orderNumber ? ` • ${cb.orderNumber}` : ''}
                        </div>
                        <div className="text-[10px] text-slate-600 truncate">
                          {cb.customerName || 'Customer'} • Gross {Number(cb.grossRefundQar || 0).toFixed(2)} • Comm Reversal +{Number(cb.commissionReversedQar || 0).toFixed(2)}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-mono font-bold text-rose-700 shrink-0">
                      -{Number(cb.netClawbackQar || 0).toFixed(2)} QAR
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Payout & Commission Total Summary Form */}
        <div className="bg-[#F8FAFC] p-3.5 rounded-lg border border-[#E2E8F0] space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold text-[#0B1220] block mb-1">
                Total Net Bank Deposit (QAR)* / صافي المحول للبنك
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={netReceivedTotal}
                onChange={(e) => handleNetReceivedTotalChange(e.target.value)}
                required
                placeholder="0.00"
                className="w-full min-h-[40px] sm:h-9 px-3 text-[16px] sm:text-sm font-mono font-bold bg-white border border-[#CBD5E1] rounded-lg focus:border-[#1D4ED8] focus:outline-hidden text-emerald-700"
              />
              <span className="text-[10px] text-slate-500 block mt-0.5">
                {clawbackTotalQar > 0
                  ? `Bills net minus Clawbacks: -${clawbackTotalQar.toFixed(2)} QAR`
                  : 'Sum of all bill received amounts (or enters proportional distribution)'}
              </span>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label className="text-[11px] font-bold text-[#0B1220]">
                  {platform === 'BANK' ? 'Bank / Card Fee (% / QAR)' : 'Platform Commission (% / QAR)'}
                </label>
                <div className="flex flex-wrap items-center gap-1">
                  {(platform === 'BANK' ? [0, 1, 1.5, 2, 2.5, 5] : [12, 15, 18, 20, 22, 25]).map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => handleCommissionPercentTotalChange(pct.toString())}
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded border cursor-pointer ${
                        Math.abs(parseFloat(commissionPercentTotal || '0') - pct) < 0.05
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'text-rose-700 bg-rose-50 hover:bg-rose-100 border-rose-200'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                  <span className="text-[9.5px] font-mono text-slate-400 px-1">or Custom</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={commissionPercentTotal}
                    onChange={(e) => handleCommissionPercentTotalChange(e.target.value)}
                    placeholder="Rate %"
                    className="w-full min-h-[40px] sm:h-9 px-3 text-[16px] sm:text-sm font-mono font-bold bg-white border border-rose-300 rounded-lg focus:border-rose-600 focus:outline-hidden text-rose-700"
                  />
                  <span className="text-[9px] text-slate-500 block mt-0.5">Rate (%)</span>
                </div>
                <div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={commissionTotal}
                    onChange={(e) => handleCommissionTotalChange(e.target.value)}
                    placeholder="Amount QAR"
                    className="w-full min-h-[40px] sm:h-9 px-3 text-[16px] sm:text-sm font-mono font-bold bg-white border border-rose-300 rounded-lg focus:border-rose-600 focus:outline-hidden text-rose-700"
                  />
                  <span className="text-[9px] text-slate-500 block mt-0.5">Amount (QAR)</span>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="text-[11px] font-bold text-[#0B1220] block mb-1">
                Statement Ref / Bank Reference # / رقم كشف الحساب
              </label>
              <input
                type="text"
                value={statementRef}
                onChange={(e) => setStatementRef(e.target.value)}
                placeholder={platform === 'BANK' ? 'e.g. QNB-SETTLE-20261204' : 'e.g. SNOONU-OCT-WEEK4'}
                className="w-full min-h-[40px] sm:h-8.5 px-3 text-[16px] sm:text-xs font-mono bg-white border border-[#CBD5E1] rounded-lg focus:border-[#1D4ED8] focus:outline-hidden"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#0B1220] block mb-1">
                Payout / Commission Date*
              </label>
              <input
                type="date"
                value={settledDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setSettledDate(val);
                  if (/^(BANK|CARD|CASH|SNOONU|TALABAT|RAFEEQ)-PAYOUT-\d{8}$/.test(statementRef)) {
                    setStatementRef(`${platform}-PAYOUT-${val.replace(/-/g, '')}`);
                  }
                }}
                className="w-full min-h-[40px] sm:h-8.5 px-2.5 text-[16px] sm:text-xs font-mono bg-white border border-[#CBD5E1] rounded-lg focus:border-[#1D4ED8] focus:outline-hidden"
              />
            </div>
          </div>
        </div>

        {!isAdmin() && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-1.5">
            <label className="text-[11px] font-bold text-amber-900 block">
              Manager / Admin PIN Override Required *
            </label>
            <input
              type="password"
              value={managerPin}
              onChange={(e) => setManagerPin(e.target.value)}
              placeholder="Enter Store Admin / Super Admin PIN"
              className="w-full h-9 px-3 text-xs font-mono bg-white border border-amber-300 rounded-lg focus:border-amber-600 focus:outline-hidden"
            />
          </div>
        )}

        {/* Error and Success alerts */}
        {errorMessage && (
          <div className="flex items-center gap-2 p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
            <AlertCircle size={15} className="shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div className="flex items-center gap-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-semibold">
            <Check size={15} className="shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}
      </div>

      <div className="px-4 py-3 sm:px-5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          className="min-h-[44px] px-4 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isSubmitting || selectedIds.size === 0}
          className="min-h-[44px] inline-flex items-center gap-2 px-5 text-xs font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 rounded-lg transition shadow-xs cursor-pointer"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={13} className="animate-spin" />
              <span>Processing Settlement...</span>
            </>
          ) : (
            <>
              <Check size={14} />
              <span>Reconcile &amp; Settle ({selectedIds.size}) Bills</span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}
