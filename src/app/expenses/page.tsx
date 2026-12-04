'use client';

import React, { useState, useEffect } from 'react';
import { Shell } from '@/components/layout/shell';
import { formatQar, formatQatarDateTime, toQatarDateTimeInputValue } from '@/lib/utils';
import { useSessionStore } from '@/stores/session-store';
import { DataTable, Column } from '@/components/shared/data-table';
import { PageHeader } from '@/components/shared/page-header';
import {
  Wallet,
  Plus,
  Loader2,
  Check,
  Receipt,
  Banknote,
  Pencil,
  Trash2,
  Lock,
  Calendar,
} from 'lucide-react';
import { SearchableSelect, type SelectOption } from '@/components/shared/searchable-select';
import { KpiCard } from '@/components/ui/kpi-card';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';

interface ExpenseItem {
  id: string;
  expenseNumber: string;
  title: string;
  category: string;
  amountQar: number;
  paymentSource: string;
  receiptNumber?: string | null;
  vendorName?: string | null;
  paidTo?: string | null;
  recordedBy?: string | null;
  userName?: string | null;
  notes?: string | null;
  expenseDate: string;
  linkedSalaryId?: string | null;
}

const CATEGORIES = [
  'PANTRY_TEA',
  'CLEANING_MAINTENANCE',
  'PACKAGING_BAGS',
  'LOGISTICS_DELIVERY',
  'POS_ROLLS',
  'UTILITIES_KAHRAMAA',
  'RENT',
  'MARKETING_ADS',
  'STAFF_SALARY',
  'MISCELLANEOUS',
];

const CATEGORY_OPTIONS: SelectOption[] = CATEGORIES.map((cat) => ({
  value: cat,
  label: cat.replace(/_/g, ' '),
}));

const CATEGORY_FILTERS = [
  { id: 'ALL', label: 'All Expenses' },
  { id: 'PANTRY_TEA', label: 'Pantry' },
  { id: 'CLEANING_MAINTENANCE', label: 'Cleaning' },
  { id: 'PACKAGING_BAGS', label: 'Packaging' },
  { id: 'LOGISTICS_DELIVERY', label: 'Delivery' },
  { id: 'POS_ROLLS', label: 'POS Rolls' },
  { id: 'UTILITIES_KAHRAMAA', label: 'Utilities' },
  { id: 'RENT', label: 'Rent' },
  { id: 'MARKETING_ADS', label: 'Marketing' },
  { id: 'STAFF_SALARY', label: 'Staff Salary' },
  { id: 'MISCELLANEOUS', label: 'Misc' },
];

export default function ExpensesPage() {
  const { user, store, shift, isAdmin, canPayFromBank } = useSessionStore();
  const userIsAdmin = isAdmin();
  const bankAllowed = canPayFromBank();

  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const [summary, setSummary] = useState({
    todayTotal: 0,
    monthTotal: 0,
    cashDrawerTotal: 0,
    totalCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [dateFilterPreset, setDateFilterPreset] = useState<'ALL' | 'TODAY' | 'THIS_MONTH' | 'CUSTOM'>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [availableSafeCash, setAvailableSafeCash] = useState<number>(0);
  const [availableBankBalance, setAvailableBankBalance] = useState<number | null>(null);
  const [activeShiftCashAvailable, setActiveShiftCashAvailable] = useState<number>(0);
  const [hasActiveShiftOpen, setHasActiveShiftOpen] = useState<boolean>(false);

  // Create / Edit modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseItem | null>(null);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('PANTRY_TEA');
  const [paymentSource, setPaymentSource] = useState('CASH_DRAWER');
  const [expenseDate, setExpenseDate] = useState(() => toQatarDateTimeInputValue(new Date()));
  const [receiptNumber, setReceiptNumber] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [notes, setNotes] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Delete confirmation modal state
  const [deletingExpense, setDeletingExpense] = useState<ExpenseItem | null>(null);
  const [deletePin, setDeletePin] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const paymentSourceOptions: SelectOption[] = [
    { value: 'CASH_DRAWER', label: 'Cash Drawer (Register Till)' },
    { value: 'COMPANY_TREASURY', label: 'Company Cash Safe (Vault)' },
    {
      value: 'CORPORATE_CARD',
      label: bankAllowed ? 'Corporate Bank / Card' : 'Corporate Bank / Card (Manager PIN)',
    },
  ];

  const fetchExpenses = async (fromOverride?: string, toOverride?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      const effFrom = fromOverride !== undefined ? fromOverride : dateFilterPreset === 'CUSTOM' ? dateFrom : '';
      const effTo = toOverride !== undefined ? toOverride : dateFilterPreset === 'CUSTOM' ? dateTo : '';
      if (effFrom) qs.set('from', effFrom);
      if (effTo) qs.set('to', effTo);
      const url = qs.toString() ? `/api/expenses?${qs.toString()}` : '/api/expenses';
      const res = await fetch(url);
      const data = await res.json();
      if (data.expenses) setExpenses(data.expenses);
      if (data.summary) setSummary(data.summary);
      setAvailableSafeCash(Number(data.availableSafeCash || 0));
      setAvailableBankBalance(
        data.availableBankBalance !== null && data.availableBankBalance !== undefined
          ? Number(data.availableBankBalance)
          : null
      );
      setActiveShiftCashAvailable(Number(data.activeShiftCashAvailable || 0));
      setHasActiveShiftOpen(Boolean(data.activeShiftId));
    } catch (err) {
      console.error('Error fetching expenses:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchExpenses();
  }, []);

  const openNewModal = () => {
    setEditingExpense(null);
    setTitle('');
    setAmount('');
    setCategory('PANTRY_TEA');
    setPaymentSource('CASH_DRAWER');
    setExpenseDate(toQatarDateTimeInputValue(new Date()));
    setReceiptNumber('');
    setVendorName('');
    setNotes('');
    setManagerPin('');
    setErrorMessage('');
    setIsModalOpen(true);
  };

  const openEditModal = (exp: ExpenseItem) => {
    setEditingExpense(exp);
    setTitle(exp.title);
    setAmount(String(exp.amountQar.toFixed(2)));
    setCategory(exp.category);
    setPaymentSource(exp.paymentSource);
    setExpenseDate(toQatarDateTimeInputValue(exp.expenseDate));
    setReceiptNumber(exp.receiptNumber || '');
    setVendorName(exp.vendorName || exp.paidTo || '');
    setNotes(exp.notes || '');
    setManagerPin('');
    setErrorMessage('');
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmt = parseFloat(amount);
    if (!title.trim() || isNaN(parsedAmt) || parsedAmt <= 0) {
      setErrorMessage('Please enter a valid expense title and positive amount.');
      return;
    }
    if (!expenseDate) {
      setErrorMessage('Please select an expense date & time.');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    try {
      const isEdit = Boolean(editingExpense);
      const res = await fetch('/api/expenses', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isEdit ? { id: editingExpense!.id } : {}),
          title: title.trim(),
          category,
          amountQar: parsedAmt,
          paymentSource,
          expenseDate,
          receiptNumber: receiptNumber.trim() || null,
          vendorName: vendorName.trim() || null,
          notes: notes.trim() || null,
          userId: user?.id,
          userName: user?.fullName || 'Cashier',
          storeId: store?.id || 'STORE-MAIN',
          shiftId: shift?.id,
          managerPin: managerPin.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        setErrorMessage(data.error || 'Failed to save expense');
        return;
      }

      setIsModalOpen(false);
      await fetchExpenses();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Network error saving expense');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingExpense) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      const res = await fetch('/api/expenses', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: deletingExpense.id,
          managerPin: deletePin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setDeleteError(data.error || 'Failed to delete expense');
        return;
      }
      setDeletingExpense(null);
      setDeletePin('');
      await fetchExpenses();
    } catch {
      setDeleteError('Network error deleting expense');
    } finally {
      setIsDeleting(false);
    }
  };

  const columns: Column<ExpenseItem>[] = [
    {
      key: 'expenseNumber',
      header: 'Voucher #',
      className: 'w-32 font-mono text-[11px] font-semibold text-[#0B1220] whitespace-nowrap',
      render: (exp) => (
        <div className="flex items-center gap-1.5">
          <span className="truncate">{exp.expenseNumber || exp.id.slice(0, 10)}</span>
          {exp.linkedSalaryId && (
            <span title={`Linked to ${exp.linkedSalaryId}`} className="text-amber-600 shrink-0">
              <Lock size={11} />
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'expenseDate',
      header: 'Date / Time',
      className: 'w-36 font-mono text-[11px] text-slate-500 whitespace-nowrap',
      render: (exp) => (
        <span className="truncate block">{formatQatarDateTime(exp.expenseDate)}</span>
      ),
    },
    {
      key: 'title',
      header: 'Description & Notes',
      className: 'min-w-[170px] font-medium text-[#0B1220]',
      render: (exp) => (
        <div className="truncate max-w-[260px]">
          <span className="text-xs font-semibold text-[#0B1220] truncate block">{exp.title}</span>
          {exp.notes && (
            <span className="text-[10px] text-slate-400 font-mono truncate block">
              {exp.notes}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      className: 'w-32 whitespace-nowrap',
      render: (exp) => (
        <span
          className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-mono uppercase tracking-wider border truncate ${
            exp.category === 'STAFF_SALARY'
              ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
              : 'bg-[#F8FAFC] text-slate-700 border-[#E2E8F0]'
          }`}
        >
          {exp.category.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      key: 'paymentSource',
      header: 'Source',
      className: 'w-32 whitespace-nowrap',
      render: (exp) => (
        <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-mono uppercase tracking-wider bg-[#F8FAFC] text-slate-600 border border-[#E2E8F0] truncate">
          {exp.paymentSource.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      key: 'vendorName',
      header: 'Paid To / Ref #',
      priority: 'standard',
      className: 'w-32 text-slate-600 whitespace-nowrap',
      render: (exp) => (
        <span className="truncate block text-xs">
          {exp.vendorName || exp.receiptNumber || '—'}
        </span>
      ),
    },
    {
      key: 'recordedBy',
      header: 'By',
      priority: 'wide',
      className: 'w-28 text-slate-500 whitespace-nowrap',
      render: (exp) => (
        <span className="truncate block text-xs">{exp.recordedBy || exp.userName || '—'}</span>
      ),
    },
    {
      key: 'amountQar',
      header: 'Amount (QAR)',
      className: 'w-28 text-right whitespace-nowrap',
      render: (exp) => (
        <span className="font-mono text-xs font-bold text-rose-700 tabular-nums truncate block">
          {exp.amountQar.toFixed(2)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'w-24 text-right whitespace-nowrap',
      render: (exp) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openEditModal(exp);
            }}
            title="Edit expense voucher"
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
              setDeletingExpense(exp);
            }}
            title={
              exp.linkedSalaryId
                ? `Linked to ${exp.linkedSalaryId} (Revert from Staff & Payroll)`
                : 'Delete expense voucher & restore treasury'
            }
            className="p-1.5 rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
          >
            <Trash2 size={12} />
          </button>
        </div>
      ),
    },
  ];

  const isPayrollLocked = Boolean(editingExpense?.linkedSalaryId);

  return (
    <Shell
      title="Store Expenses & OPEX"
      subtitle="Front-counter petty cash payouts and treasury expense vouchers"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* 4 KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <KpiCard
            label="Today's OPEX"
            value={formatQar(summary.todayTotal)}
            sublabel="Petty cash & bank today"
            tone="rose"
            icon={<Wallet size={15} />}
          />
          <KpiCard
            label="This Month OPEX"
            value={formatQar(summary.monthTotal)}
            sublabel="Cumulative monthly spend"
            tone="default"
            icon={<Calendar size={15} />}
          />
          <KpiCard
            label="Cash Drawer Paid"
            value={formatQar(summary.cashDrawerTotal)}
            sublabel="Counter till payouts"
            tone="amber"
            icon={<Banknote size={15} />}
          />
          <KpiCard
            label="Expense Vouchers"
            value={`${summary.totalCount} records`}
            sublabel="Audited expense slips"
            tone="cobalt"
            icon={<Receipt size={15} />}
          />
        </div>

        {/* Header with Category Filter, Search and Record Action */}
        <PageHeader
          title="Store Expenses & OPEX"
          subtitle={`${expenses.length} vouchers`}
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search description, vendor, voucher #..."
          filters={CATEGORY_FILTERS}
          activeFilter={selectedCategory}
          onFilterChange={setSelectedCategory}
          primaryAction={{
            label: 'Record Expense',
            icon: Plus,
            onClick: openNewModal,
          }}
        />

        {/* Period Date Filter Strip */}
        <div className="flex flex-wrap items-center gap-2 bg-white border border-[#E2E8F0] rounded-xl px-3 py-2 text-xs">
          <span className="text-[11px] font-semibold text-slate-600">Period:</span>
          {(['ALL', 'TODAY', 'THIS_MONTH', 'CUSTOM'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setDateFilterPreset(p);
                if (p !== 'CUSTOM') fetchExpenses('', '');
              }}
              className={`px-2.5 py-1 rounded-lg font-medium border transition cursor-pointer ${
                dateFilterPreset === p
                  ? 'bg-[#0B1220] text-white border-[#0B1220]'
                  : 'bg-[#F8FAFC] text-slate-700 border-[#E2E8F0] hover:bg-white'
              }`}
            >
              {p === 'ALL' ? 'All Dates' : p === 'TODAY' ? 'Today' : p === 'THIS_MONTH' ? 'This Month' : 'Custom Range'}
            </button>
          ))}
          {dateFilterPreset === 'CUSTOM' && (
            <div className="flex flex-wrap items-center gap-1.5 ml-1">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-7 px-2 border border-[#E2E8F0] rounded-md font-mono text-[11px]"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-7 px-2 border border-[#E2E8F0] rounded-md font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={() => fetchExpenses(dateFrom, dateTo)}
                className="h-7 px-2.5 rounded-md bg-[#1D4ED8] text-white font-semibold cursor-pointer"
              >
                Apply
              </button>
            </div>
          )}
        </div>

        {/* Expenses Table */}
        <DataTable
          data={expenses}
          columns={columns}
          keyExtractor={(exp) => exp.id}
          loading={loading}
          searchQuery={search}
          searchFields={[
            (exp) => exp.expenseNumber || '',
            (exp) => exp.title,
            (exp) => exp.vendorName || '',
            (exp) => exp.receiptNumber || '',
            (exp) => exp.category,
          ]}
          filterFn={(exp) => {
            if (selectedCategory !== 'ALL' && exp.category !== selectedCategory) return false;
            if (dateFilterPreset === 'TODAY' || dateFilterPreset === 'THIS_MONTH') {
              const expDay = toQatarDateTimeInputValue(exp.expenseDate).slice(0, 10);
              const todayDay = toQatarDateTimeInputValue(new Date()).slice(0, 10);
              if (dateFilterPreset === 'TODAY' && expDay !== todayDay) return false;
              if (dateFilterPreset === 'THIS_MONTH' && expDay.slice(0, 7) !== todayDay.slice(0, 7)) return false;
            }
            return true;
          }}
          pageSize={25}
          pageSizeOptions={[10, 25, 50, 100]}
          emptyTitle="No expenses found"
          emptyDescription={
            loading ? 'Loading expenses...' : 'No expense records found matching criteria.'
          }
          renderCard={(exp) => (
            <>
              <div className="flex items-center justify-between gap-2 min-w-0 pb-1 border-b border-[#E2E8F0]">
                <div className="min-w-0">
                  <span className="font-mono text-[10px] text-slate-400 mr-1.5">
                    {exp.expenseNumber}
                  </span>
                  <span className="font-semibold text-xs text-[#0B1220] truncate">
                    {exp.title}
                  </span>
                </div>
                <span className="font-mono text-xs font-bold text-rose-700 tabular-nums shrink-0">
                  {formatQar(exp.amountQar)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] min-w-0 text-slate-600">
                <span className="truncate">{exp.vendorName || exp.category.replace(/_/g, ' ')}</span>
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  {exp.paymentSource.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 pt-1">
                <span className="truncate">{formatQatarDateTime(exp.expenseDate)}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(exp)}
                    className="px-2 py-1 rounded border border-[#E2E8F0] text-slate-700 bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError('');
                      setDeletePin('');
                      setDeletingExpense(exp);
                    }}
                    className="px-2 py-1 rounded border border-rose-200 text-rose-700 bg-rose-50"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </>
          )}
        />
      </div>

      {/* Create / Edit Expense Modal */}
      <ResponsiveDialog
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        maxWidthClass="sm:max-w-md"
        icon={<Wallet size={16} className="text-[#1D4ED8]" />}
        title={
          editingExpense
            ? `Edit Expense Voucher ${editingExpense.expenseNumber}`
            : 'Record Store Expense (OPEX)'
        }
        subtitle={
          isPayrollLocked
            ? `Payroll-linked (${editingExpense?.linkedSalaryId}) — amount & source locked`
            : 'Petty Cash & Treasury Disbursement'
        }
        bodyClassName="p-3.5 sm:p-5"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="min-h-[42px] px-4 rounded-lg border border-[#E2E8F0] bg-white text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="expense-voucher-form"
              disabled={submitting}
              className="min-h-[42px] px-4 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>{editingExpense ? 'Update Voucher' : 'Save Expense'}</span>
            </button>
          </div>
        }
      >
        <form id="expense-voucher-form" onSubmit={handleSave} className="space-y-2.5 sm:space-y-3 text-xs">
          {errorMessage && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono">
              {errorMessage}
            </div>
          )}

          {isPayrollLocked && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">
              Linked to Payroll Settlement <b>[{editingExpense?.linkedSalaryId}]</b>. Only title,
              date/time, vendor, receipt #, and remarks can be edited here. Revert salary in Staff
              &amp; Payroll to change amount/source.
            </div>
          )}

          {/* Live Cash / Bank Availability Strip */}
          {!isPayrollLocked && (
            <div className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <span className="text-slate-600">
                Till: <b>{hasActiveShiftOpen ? formatQar(activeShiftCashAvailable) : 'Closed'}</b>
              </span>
              <span className="text-slate-600">
                Safe: <b>{formatQar(availableSafeCash)}</b>
              </span>
              {availableBankBalance !== null && (
                <span className="text-slate-600">
                  Bank: <b>{formatQar(availableBankBalance)}</b>
                </span>
              )}
            </div>
          )}

          <div>
            <label className="block text-slate-700 font-semibold mb-1">
              Expense Date &amp; Time (Qatar)
            </label>
            <input
              type="datetime-local"
              required
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">
              Expense Title / Purpose
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Tea & Pantry Supplies"
              className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Amount (QAR)</label>
              <input
                type="number"
                step="0.01"
                required
                disabled={isPayrollLocked}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Payment Source</label>
              <div className={isPayrollLocked ? 'pointer-events-none opacity-60' : ''}>
                <SearchableSelect
                  value={paymentSource}
                  onChange={setPaymentSource}
                  options={paymentSourceOptions}
                  placeholder="Select payment source..."
                  searchPlaceholder="Search source..."
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Category</label>
            <div className={isPayrollLocked ? 'pointer-events-none opacity-60' : ''}>
              <SearchableSelect
                value={category}
                onChange={setCategory}
                options={CATEGORY_OPTIONS}
                placeholder="Select category..."
                searchPlaceholder="Search category..."
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Vendor / Paid To</label>
              <input
                type="text"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="Vendor Name"
                className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Receipt / Invoice #</label>
              <input
                type="text"
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
                placeholder="Receipt #"
                className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Additional remarks"
              className="w-full min-h-[40px] px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          {!userIsAdmin && (editingExpense || paymentSource === 'CORPORATE_CARD') && (
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Manager PIN Authorization
              </label>
              <input
                type="password"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value)}
                placeholder="Enter Admin / Manager PIN"
                className="w-full min-h-[40px] px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg font-mono text-xs text-[#0B1220]"
              />
            </div>
          )}

        </form>
      </ResponsiveDialog>

      {/* Guarded Delete Modal */}
      <ResponsiveDialog
        open={Boolean(deletingExpense)}
        onClose={() => setDeletingExpense(null)}
        maxWidthClass="sm:max-w-sm"
        icon={<Trash2 size={16} className="text-rose-600" />}
        title={`Delete ${deletingExpense?.expenseNumber || 'Expense'}?`}
        subtitle="Reverses Treasury & Register Shift Cash Drawer Impact"
        bodyClassName="p-3.5 sm:p-5"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingExpense(null)}
              className="min-h-[38px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-slate-700 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="expense-delete-form"
              disabled={isDeleting}
              className="min-h-[38px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isDeleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
              <span>Confirm Delete</span>
            </button>
          </div>
        }
      >
        <form id="expense-delete-form" onSubmit={handleConfirmDelete} className="space-y-3 text-xs">
          {deleteError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-mono">
              {deleteError}
            </div>
          )}

          <p className="text-slate-700">
            Delete expense <b>{deletingExpense?.title}</b> (
            <span className="font-mono font-bold">
              {formatQar(deletingExpense?.amountQar || 0)}
            </span>
            )? This will atomically restore{' '}
            <b>{deletingExpense?.paymentSource.replace(/_/g, ' ')}</b> funds back to Company
            Treasury and adjust open drawer petty cash if applicable.
          </p>

          {!userIsAdmin && (
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Manager PIN Required
              </label>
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

        </form>
      </ResponsiveDialog>
    </Shell>
  );
}
