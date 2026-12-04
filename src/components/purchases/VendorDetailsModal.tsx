'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CreditCard,
  Edit3,
  Eye,
  FileText,
  Mail,
  PackageCheck,
  Phone,
  Plus,
  RotateCcw,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { formatQatarDate, formatQar } from '@/lib/utils';
import {
  PoPaymentDto,
  PurchaseOrderDto,
  ShipmentDto,
  SupplierDto,
  SupplierReturnDto,
  SupplyContactDto,
  getCreditTermBadgeClass,
  getPaymentStatusBadgeClass,
  getReceivingStatusBadgeClass,
} from './types';

interface VendorDetailsModalProps {
  open: boolean;
  supplier: SupplierDto | null;
  orders: PurchaseOrderDto[];
  payments: PoPaymentDto[];
  shipments: ShipmentDto[];
  supplierReturns: SupplierReturnDto[];
  supplyContacts: SupplyContactDto[];
  onClose: () => void;
  onPayPo: (po: PurchaseOrderDto) => void;
  onViewPo: (po: PurchaseOrderDto) => void;
  onPdfPo?: (po: PurchaseOrderDto) => void;
  onCreatePo: (supplierId: string) => void;
  onReturnToVendor: (supplierId: string) => void;
  onEditVendor: (supplier: SupplierDto) => void;
}

type VendorTab = 'PENDING' | 'ORDERS' | 'PAYMENTS' | 'SHIPMENTS' | 'RETURNS';

export function VendorDetailsModal({
  open,
  supplier,
  orders,
  payments,
  shipments,
  supplierReturns,
  supplyContacts,
  onClose,
  onPayPo,
  onViewPo,
  onPdfPo,
  onCreatePo,
  onReturnToVendor,
  onEditVendor,
}: VendorDetailsModalProps) {
  const [activeTab, setActiveTab] = useState<VendorTab>('PENDING');
  const [poSearch, setPoSearch] = useState('');
  const [nowMs] = useState(() => Date.now());

  const vendorPos = useMemo(() => {
    if (!supplier) return [];
    const nameKey = supplier.name.trim().toLowerCase();
    return orders
      .filter(
        (po) =>
          po.supplierId === supplier.id ||
          po.supplierName.trim().toLowerCase() === nameKey
      )
      .sort((a, b) => new Date(b.orderDate).getTime() - new Date(a.orderDate).getTime());
  }, [orders, supplier]);

  const pendingPos = useMemo(() => {
    return vendorPos.filter(
      (po) =>
        po.paymentStatus !== 'PAID' ||
        po.totalAmountQar - po.paidAmountQar > 0.01
    );
  }, [vendorPos]);

  const filteredPos = useMemo(() => {
    const q = poSearch.trim().toLowerCase();
    if (!q) return vendorPos;
    return vendorPos.filter(
      (po) =>
        po.poNumber.toLowerCase().includes(q) ||
        (po.supplierInvoiceNumber || '').toLowerCase().includes(q) ||
        (po.brandSummary || '').toLowerCase().includes(q)
    );
  }, [vendorPos, poSearch]);

  const vendorPayments = useMemo(() => {
    if (!supplier) return [];
    const nameKey = supplier.name.trim().toLowerCase();
    const poIds = new Set(vendorPos.map((p) => p.id));
    const poNums = new Set(vendorPos.map((p) => p.poNumber));
    const seen = new Set<string>();
    const combined: PoPaymentDto[] = [];

    for (const pay of payments) {
      if (
        poIds.has(pay.poId) ||
        poNums.has(pay.poNumber) ||
        pay.supplierName.trim().toLowerCase() === nameKey
      ) {
        if (!seen.has(pay.id)) {
          seen.add(pay.id);
          combined.push(pay);
        }
      }
    }
    for (const po of vendorPos) {
      for (const pay of po.payments || []) {
        if (!seen.has(pay.id)) {
          seen.add(pay.id);
          combined.push(pay);
        }
      }
    }
    return combined.sort(
      (a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime()
    );
  }, [payments, vendorPos, supplier]);

  const vendorShipments = useMemo(() => {
    if (!supplier) return [];
    const nameKey = supplier.name.trim().toLowerCase();
    return shipments
      .filter((s) => s.supplierName.trim().toLowerCase() === nameKey)
      .sort(
        (a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime()
      );
  }, [shipments, supplier]);

  const vendorReturns = useMemo(() => {
    if (!supplier) return [];
    const nameKey = supplier.name.trim().toLowerCase();
    return supplierReturns
      .filter(
        (r) =>
          r.supplierId === supplier.id ||
          r.supplierName.trim().toLowerCase() === nameKey
      )
      .sort(
        (a, b) => new Date(b.returnDate).getTime() - new Date(a.returnDate).getTime()
      );
  }, [supplierReturns, supplier]);

  const vendorContacts = useMemo(() => {
    if (!supplier) return [];
    const nameKey = supplier.name.trim().toLowerCase();
    return supplyContacts.filter(
      (c) =>
        (c.companyOrSupplier || '').trim().toLowerCase() === nameKey ||
        (c.companyOrSupplier || '').trim().toLowerCase().includes(nameKey)
    );
  }, [supplyContacts, supplier]);

  const stats = useMemo(() => {
    const totalPoValue = vendorPos.reduce((s, p) => s + Number(p.totalAmountQar || 0), 0);
    const totalPaid = vendorPos.reduce((s, p) => s + Number(p.paidAmountQar || 0), 0);
    const totalPending = vendorPos.reduce(
      (s, p) => s + Math.max(0, Number(p.totalAmountQar || 0) - Number(p.paidAmountQar || 0)),
      0
    );
    const totalDiscounts = vendorPayments.reduce(
      (s, pay) => s + Number(pay.discountQar || 0),
      0
    );
    const totalCommissions = vendorPayments.reduce(
      (s, pay) => s + Number(pay.commissionQar || 0),
      0
    );
    const totalReturns = vendorReturns.reduce(
      (s, r) => s + Number(r.totalAmountQar || 0),
      0
    );
    const totalShipments = vendorShipments.reduce(
      (s, sh) => s + Number(sh.totalCostQar || 0),
      0
    );
    const overdueCount = pendingPos.filter(
      (po) => po.paymentDueDate && new Date(po.paymentDueDate).getTime() < nowMs
    ).length;

    return {
      totalPoValue,
      totalPaid,
      totalPending,
      totalDiscounts,
      totalCommissions,
      totalReturns,
      totalShipments,
      overdueCount,
    };
  }, [vendorPos, pendingPos, vendorPayments, vendorReturns, vendorShipments, nowMs]);

  if (!open || !supplier) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-2xl shadow-2xl border border-[#E2E8F0] w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Building2 className="w-5 h-5 text-[#1D4ED8]" />
              <h2 className="text-lg font-extrabold text-[#0B1220] tracking-tight">
                {supplier.name}
              </h2>
              <span
                className={`px-2 py-0.5 text-[10px] font-bold rounded border ${getCreditTermBadgeClass(
                  supplier.creditTerms
                )}`}
              >
                {supplier.creditTerms} · {supplier.currency}
              </span>
              {supplier.isMultiBrand && (
                <span className="px-2 py-0.5 text-[10px] font-bold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] rounded">
                  Multi-Brand
                </span>
              )}
              {stats.overdueCount > 0 && (
                <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200 rounded flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> {stats.overdueCount} Overdue PO(s)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              {supplier.contactPerson && (
                <span className="flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                  {supplier.contactPerson}
                </span>
              )}
              {supplier.phone && (
                <span className="flex items-center gap-1 font-mono">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  {supplier.phone}
                </span>
              )}
              {supplier.email && (
                <span className="flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  {supplier.email}
                </span>
              )}
              {supplier.notes && (
                <span className="text-slate-500 italic">“{supplier.notes}”</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreatePo(supplier.id);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New PO
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onReturnToVendor(supplier.id);
              }}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Return (RTV)
            </button>
            <button
              type="button"
              onClick={() => onEditVendor(supplier)}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" /> Edit
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 6 Financial & Operational KPIs */}
        <div className="px-6 py-3.5 bg-white border-b border-[#E2E8F0] grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[10px] font-bold uppercase text-slate-500">Total PO Orders</div>
            <div className="text-sm font-black font-mono text-[#0B1220] mt-0.5">
              {formatQar(stats.totalPoValue)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{vendorPos.length} purchase order(s)</div>
          </div>

          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
            <div className="text-[10px] font-bold uppercase text-emerald-700">Total Paid</div>
            <div className="text-sm font-black font-mono text-emerald-700 mt-0.5">
              {formatQar(stats.totalPaid)}
            </div>
            <div className="text-[10px] text-emerald-700/80 mt-0.5">
              {vendorPayments.length} payment txn(s)
            </div>
          </div>

          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
            <div className="text-[10px] font-bold uppercase text-rose-700">Pending Payment Due</div>
            <div className="text-sm font-black font-mono text-rose-700 mt-0.5">
              {formatQar(stats.totalPending)}
            </div>
            <div className="text-[10px] text-rose-700/80 mt-0.5">
              {pendingPos.length} unpaid / partial PO(s)
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE]">
            <div className="text-[10px] font-bold uppercase text-[#1D4ED8]">Advance Credit</div>
            <div className="text-sm font-black font-mono text-[#1D4ED8] mt-0.5">
              {formatQar(supplier.advanceCreditBalanceQar)}
            </div>
            <div className="text-[10px] text-blue-700/80 mt-0.5">Usable on PO settlement</div>
          </div>

          <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
            <div className="text-[10px] font-bold uppercase text-amber-800">Discounts &amp; Fees</div>
            <div className="text-xs font-black font-mono text-emerald-700 mt-0.5">
              Disc: -{formatQar(stats.totalDiscounts)}
            </div>
            <div className="text-[10px] font-mono text-amber-800 mt-0.5">
              Fees: {formatQar(stats.totalCommissions)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[10px] font-bold uppercase text-slate-600">Shipments &amp; RTV</div>
            <div className="text-sm font-black font-mono text-[#0B1220] mt-0.5">
              {formatQar(stats.totalShipments)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {vendorShipments.length} GRN · {vendorReturns.length} RTV ({formatQar(stats.totalReturns)})
            </div>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="px-6 pt-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5 pb-2.5">
            {(
              [
                {
                  id: 'PENDING',
                  label: `Pending Payments (${pendingPos.length})`,
                  icon: Banknote,
                },
                {
                  id: 'ORDERS',
                  label: `All POs (${vendorPos.length})`,
                  icon: FileText,
                },
                {
                  id: 'PAYMENTS',
                  label: `Payment Ledger (${vendorPayments.length})`,
                  icon: CreditCard,
                },
                {
                  id: 'SHIPMENTS',
                  label: `Inbound Shipments (${vendorShipments.length})`,
                  icon: PackageCheck,
                },
                {
                  id: 'RETURNS',
                  label: `RTV & Contacts (${vendorReturns.length})`,
                  icon: Users,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer ${
                    isActive
                      ? 'bg-[#0B1220] text-white border-[#0B1220]'
                      : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab === 'ORDERS' && (
            <div className="pb-2.5">
              <input
                type="text"
                value={poSearch}
                onChange={(e) => setPoSearch(e.target.value)}
                placeholder="Filter PO # or invoice #..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-56 focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {activeTab === 'PENDING' && (
            <div className="space-y-3">
              {pendingPos.length === 0 ? (
                <div className="p-8 rounded-xl border border-emerald-200 bg-emerald-50/60 text-center space-y-1">
                  <div className="text-sm font-bold text-emerald-800">All Caught Up — Zero Pending Balances</div>
                  <div className="text-xs text-emerald-700">
                    Every Purchase Order for {supplier.name} is fully settled.
                  </div>
                </div>
              ) : (
                <div className="border border-[#E2E8F0] rounded-xl overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-slate-500 border-b border-[#E2E8F0]">
                      <tr>
                        <th className="px-4 py-2.5 text-left">PO # / Supplier Inv</th>
                        <th className="px-4 py-2.5 text-left">Order Date</th>
                        <th className="px-4 py-2.5 text-left">Due Date</th>
                        <th className="px-4 py-2.5 text-center">Receiving</th>
                        <th className="px-4 py-2.5 text-right">PO Total</th>
                        <th className="px-4 py-2.5 text-right">Paid</th>
                        <th className="px-4 py-2.5 text-right">Balance Due</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {pendingPos.map((po) => {
                        const rem = Math.max(0, po.totalAmountQar - po.paidAmountQar);
                        const isOverdue =
                          po.paymentDueDate && new Date(po.paymentDueDate).getTime() < nowMs;
                        return (
                          <tr key={po.id} className="hover:bg-amber-50/40">
                            <td className="px-4 py-2.5">
                              <div className="font-mono font-bold text-[#0B1220]">{po.poNumber}</div>
                              <div className="text-[11px] text-slate-500">
                                {po.supplierInvoiceNumber || po.brandSummary || '—'}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">{formatQatarDate(po.orderDate)}</td>
                            <td className="px-4 py-2.5">
                              {po.paymentDueDate ? (
                                <span
                                  className={`font-semibold ${
                                    isOverdue ? 'text-rose-700' : 'text-slate-700'
                                  }`}
                                >
                                  {formatQatarDate(po.paymentDueDate)}
                                  {isOverdue ? ' (Overdue)' : ''}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <span
                                className={`px-2 py-0.5 text-[10px] font-bold rounded border ${getReceivingStatusBadgeClass(
                                  po.receivingStatus
                                )}`}
                              >
                                {po.receivingStatus}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#0B1220]">
                              {formatQar(po.totalAmountQar)}
                              {Number(po.discountQar || 0) > 0 && (
                                <div className="text-[10px] text-emerald-700">
                                  Disc -{formatQar(Number(po.discountQar))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-emerald-700">
                              {formatQar(po.paidAmountQar)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono font-black text-rose-700">
                              {formatQar(rem)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onViewPo(po)}
                                  className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onPayPo(po)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <Wallet className="w-3 h-3" /> Pay Now
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'ORDERS' && (
            <div className="border border-[#E2E8F0] rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-slate-500 border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-2.5 text-left">PO # / Supplier Inv</th>
                    <th className="px-4 py-2.5 text-left">Date</th>
                    <th className="px-4 py-2.5 text-center">Fulfillment</th>
                    <th className="px-4 py-2.5 text-center">Payment</th>
                    <th className="px-4 py-2.5 text-right">Discount</th>
                    <th className="px-4 py-2.5 text-right">Net Total</th>
                    <th className="px-4 py-2.5 text-right">Paid</th>
                    <th className="px-4 py-2.5 text-right">Balance</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {filteredPos.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                        No Purchase Orders recorded for this vendor.
                      </td>
                    </tr>
                  ) : (
                    filteredPos.map((po) => {
                      const rem = Math.max(0, po.totalAmountQar - po.paidAmountQar);
                      return (
                        <tr key={po.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5">
                            <div className="font-mono font-bold text-[#0B1220]">{po.poNumber}</div>
                            <div className="text-[11px] text-slate-500">
                              {po.supplierInvoiceNumber || `${po.items.length} item line(s)`}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{formatQatarDate(po.orderDate)}</td>
                          <td className="px-4 py-2.5 text-center">
                            <span
                              className={`px-2 py-0.5 text-[10px] font-bold rounded border ${getReceivingStatusBadgeClass(
                                po.receivingStatus
                              )}`}
                            >
                              {po.receivingStatus}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-center">
                            <span
                              className={`px-2 py-0.5 text-[10px] font-bold rounded border ${getPaymentStatusBadgeClass(
                                po.paymentStatus
                              )}`}
                            >
                              {po.paymentStatus}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-emerald-700">
                            {Number(po.discountQar || 0) > 0
                              ? `-${formatQar(Number(po.discountQar))}`
                              : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold text-[#0B1220]">
                            {formatQar(po.totalAmountQar)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-emerald-700">
                            {formatQar(po.paidAmountQar)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-bold ${
                              rem > 0.01 ? 'text-rose-700' : 'text-slate-400'
                            }`}
                          >
                            {formatQar(rem)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onViewPo(po)}
                                className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                                title="View PO"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {onPdfPo && (
                                <button
                                  type="button"
                                  onClick={() => onPdfPo(po)}
                                  className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 text-[10px] font-bold cursor-pointer"
                                  title="Download PO PDF"
                                >
                                  PDF
                                </button>
                              )}
                              {rem > 0.01 && (
                                <button
                                  type="button"
                                  onClick={() => onPayPo(po)}
                                  className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  Pay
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

          {activeTab === 'PAYMENTS' && (
            <div className="border border-[#E2E8F0] rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-slate-500 border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Paid At</th>
                    <th className="px-4 py-2.5 text-left">PO Number</th>
                    <th className="px-4 py-2.5 text-left">Channel</th>
                    <th className="px-4 py-2.5 text-left">Ref / Notes</th>
                    <th className="px-4 py-2.5 text-right">Discount</th>
                    <th className="px-4 py-2.5 text-right">Commission</th>
                    <th className="px-4 py-2.5 text-right">Vendor Paid</th>
                    <th className="px-4 py-2.5 text-left">Operator</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {vendorPayments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        No payment transactions recorded yet for this vendor.
                      </td>
                    </tr>
                  ) : (
                    vendorPayments.map((pay) => (
                      <tr key={pay.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 text-slate-600">{formatQatarDate(pay.paidAt)}</td>
                        <td className="px-4 py-2.5 font-mono font-bold text-[#0B1220]">
                          {pay.poNumber}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[10px]">
                            {pay.paymentChannel}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {pay.referenceNumber ? `[${pay.referenceNumber}] ` : ''}
                          {pay.notes || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-emerald-700">
                          {Number(pay.discountQar || 0) > 0
                            ? `-${formatQar(Number(pay.discountQar))}`
                            : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-amber-700">
                          {Number(pay.commissionQar || 0) > 0
                            ? formatQar(Number(pay.commissionQar))
                            : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-700">
                          {formatQar(pay.amountQar)}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{pay.operatorName}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'SHIPMENTS' && (
            <div className="border border-[#E2E8F0] rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-slate-500 border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Received Date</th>
                    <th className="px-4 py-2.5 text-left">Invoice / Linked PO</th>
                    <th className="px-4 py-2.5 text-left">Delivered By</th>
                    <th className="px-4 py-2.5 text-right">Units</th>
                    <th className="px-4 py-2.5 text-right">Total Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {vendorShipments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        No inbound shipments recorded for this vendor.
                      </td>
                    </tr>
                  ) : (
                    vendorShipments.map((sh) => (
                      <tr key={sh.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 text-slate-600">
                          {formatQatarDate(sh.receivedAt)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-bold text-[#0B1220]">
                            {sh.invoiceNumber || 'Direct Receipt'}
                          </div>
                          {sh.linkedPoNumber && (
                            <div className="text-[11px] text-[#1D4ED8] font-mono">
                              Linked PO: {sh.linkedPoNumber}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {sh.deliveredByName || sh.operatorName || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#0B1220]">
                          {sh.itemsCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold text-[#0B1220]">
                          {formatQar(sh.totalCostQar)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'RETURNS' && (
            <div className="space-y-4">
              <div className="border border-[#E2E8F0] rounded-xl overflow-x-auto">
                <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-bold uppercase text-slate-600">
                  Return to Vendor (RTV) Debit Notes ({vendorReturns.length})
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/60 text-[10px] font-bold uppercase text-slate-500 border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-4 py-2 text-left">RTV #</th>
                      <th className="px-4 py-2 text-left">Return Date</th>
                      <th className="px-4 py-2 text-left">Linked PO</th>
                      <th className="px-4 py-2 text-left">Reason / Dest.</th>
                      <th className="px-4 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {vendorReturns.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                          No RTV debit notes recorded for this vendor.
                        </td>
                      </tr>
                    ) : (
                      vendorReturns.map((rtv) => (
                        <tr key={rtv.id}>
                          <td className="px-4 py-2 font-mono font-bold text-[#0B1220]">
                            {rtv.returnNumber}
                          </td>
                          <td className="px-4 py-2 text-slate-600">
                            {formatQatarDate(rtv.returnDate)}
                          </td>
                          <td className="px-4 py-2 font-mono text-slate-600">
                            {rtv.poNumber || '—'}
                          </td>
                          <td className="px-4 py-2 text-slate-600">
                            {rtv.reason} · <span className="font-semibold">{rtv.refundDestination}</span>
                          </td>
                          <td className="px-4 py-2 text-right font-mono font-bold text-rose-700">
                            {formatQar(rtv.totalAmountQar)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {vendorContacts.length > 0 && (
                <div className="border border-[#E2E8F0] rounded-xl p-4 bg-[#F8FAFC] space-y-2">
                  <div className="text-[11px] font-bold uppercase text-slate-600">
                    Associated Supply Representatives ({vendorContacts.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {vendorContacts.map((c) => (
                      <div
                        key={c.id}
                        className="p-2.5 rounded-lg bg-white border border-[#E2E8F0] text-xs"
                      >
                        <div className="font-bold text-[#0B1220]">{c.name}</div>
                        <div className="text-[10px] font-semibold text-[#1D4ED8]">{c.role}</div>
                        {c.phone && <div className="text-[11px] font-mono text-slate-600 mt-0.5">{c.phone}</div>}
                        {c.notes && <div className="text-[10px] text-slate-500 mt-0.5">{c.notes}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
