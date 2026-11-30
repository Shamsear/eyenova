'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Shell } from '@/components/layout/shell';
import { formatQar, formatQatarDateTime } from '@/lib/utils';
import { useSessionStore } from '@/stores/session-store';
import { downloadPayslipPdf } from '@/lib/staff-pdf';
import { KpiCard } from '@/components/ui/kpi-card';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { DataTable, Column } from '@/components/shared/data-table';
import {
  UserCheck,
  Users,
  Wallet,
  Banknote,
  Calendar,
  Plus,
  Pencil,
  HandCoins,
  CreditCard,
  RotateCcw,
  FileText,
  Loader2,
  Check,
  Search,
} from 'lucide-react';

interface StaffMember {
  id: string;
  username: string;
  fullName: string;
  role: string;
  storeId: string | null;
  storeName: string;
  isActive: boolean;
  phone: string;
  qid: string;
  designation: string;
  baseSalaryQar: number;
  allowancesQar: number;
  grossSalaryQar: number;
  bankName: string;
  iban: string;
  pendingAdvanceQar: number;
  isPaidThisMonth: boolean;
}

interface AdvanceItem {
  id: string;
  userId: string;
  staffName: string;
  amountQar: number;
  status: string;
  paymentSource: string;
  requestDate: string;
  disbursedDate: string | null;
  disbursedBy: string;
  deductedPeriodMonth: number | null;
  deductedPeriodYear: number | null;
  notes: string;
}

interface SalaryHistoryItem {
  id: string;
  userId: string;
  staffName: string;
  designation: string;
  qid: string;
  periodMonth: number;
  periodYear: number;
  baseSalaryQar: number;
  allowancesQar: number;
  commissionQar: number;
  advancesDeductedQar: number;
  penaltiesDeductedQar: number;
  netPayableQar: number;
  status: string;
  paymentMethod: string | null;
  paymentChannel: string;
  bankName: string;
  iban: string;
  transactionRef: string;
  paidAt: string | null;
  notes: string;
}

interface StoreOption {
  id: string;
  name: string;
  code: string;
}

const QATAR_BANKS = [
  'QNB (Qatar National Bank)',
  'Commercial Bank of Qatar (CBQ)',
  'QIIB (Qatar International Islamic Bank)',
  'Doha Bank',
  'Masraf Al Rayan',
  'Qatar Islamic Bank (QIB)',
  'Ahlibank',
  'Dukhan Bank',
  'Al Khaliji',
  'Arab Bank Qatar',
  'HSBC Qatar',
  'Standard Chartered Qatar',
];

const DESIGNATIONS = [
  'Senior Optometrist',
  'Optometrist',
  'Optical Sales Executive',
  'Billing Cashier',
  'Store Manager',
  'Lab Technician',
  'Customer Service Specialist',
];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export default function StaffPayrollPage() {
  const { shift } = useSessionStore();
  const [activeTab, setActiveTab] = useState<'STAFF' | 'ADVANCES' | 'HISTORY'>('STAFF');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [advances, setAdvances] = useState<AdvanceItem[]>([]);
  const [salaryHistory, setSalaryHistory] = useState<SalaryHistoryItem[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [kpis, setKpis] = useState({
    totalActiveStaff: 0,
    monthlyPayrollCommitmentQar: 0,
    totalOutstandingAdvancesQar: 0,
    monthPaidSalariesQar: 0,
    currentMonth: new Date().getMonth() + 1,
    currentYear: new Date().getFullYear(),
  });
  const [treasury, setTreasury] = useState({ cashBalanceQar: 0, bankBalanceQar: 0 });
  const [toastMsg, setToastMsg] = useState('');

  // Add/Edit Staff Modal
  const [isStaffModalOpen, setIsStaffModalOpen] = useState(false);
  const [editingStaffId, setEditingStaffId] = useState('');
  const [staffForm, setStaffForm] = useState({
    fullName: '',
    username: '',
    pinCode: '1234',
    role: 'STAFF',
    storeId: '',
    phone: '',
    qid: '',
    designation: 'Optical Sales Executive',
    baseSalaryQar: '3000',
    allowancesQar: '500',
    bankName: 'QNB (Qatar National Bank)',
    iban: '',
    isActive: true,
  });

  // Disburse Advance Modal
  const [isAdvanceModalOpen, setIsAdvanceModalOpen] = useState(false);
  const [advanceForm, setAdvanceForm] = useState({
    userId: '',
    amountQar: '500',
    paymentSource: 'CASH_DRAWER',
    notes: 'Mid-month staff personal advance',
  });

  // Monthly Salary Payout Modal
  const [isPayoutModalOpen, setIsPayoutModalOpen] = useState(false);
  const [payoutStaff, setPayoutStaff] = useState<StaffMember | null>(null);
  const [payoutForm, setPayoutForm] = useState({
    month: new Date().getMonth() + 1,
    year: new Date().getFullYear(),
    baseSalaryQar: '0',
    allowancesQar: '0',
    commissionQar: '0',
    advancesDeductedQar: '0',
    penaltiesDeductedQar: '0',
    paymentMethod: 'ONLINE_BANK_TRANSFER',
    paymentChannel: 'BANK',
    transactionRef: '',
    notes: '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/staff');
      const data = await res.json();
      if (data.staff) setStaff(data.staff);
      if (data.advances) setAdvances(data.advances);
      if (data.salaryHistory) setSalaryHistory(data.salaryHistory);
      if (data.stores) setStores(data.stores);
      if (data.kpis) setKpis(data.kpis);
      if (data.treasury) setTreasury(data.treasury);
    } catch (err) {
      console.error('Error loading payroll:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openAddStaff = () => {
    setEditingStaffId('');
    setStaffForm({
      fullName: '',
      username: '',
      pinCode: '1234',
      role: 'STAFF',
      storeId: stores[0]?.id || '',
      phone: '',
      qid: '',
      designation: 'Optical Sales Executive',
      baseSalaryQar: '3000',
      allowancesQar: '500',
      bankName: QATAR_BANKS[0],
      iban: '',
      isActive: true,
    });
    setModalError('');
    setIsStaffModalOpen(true);
  };

  const openEditStaff = (m: StaffMember) => {
    setEditingStaffId(m.id);
    setStaffForm({
      fullName: m.fullName,
      username: m.username,
      pinCode: '',
      role: m.role,
      storeId: m.storeId || stores[0]?.id || '',
      phone: m.phone || '',
      qid: m.qid || '',
      designation: m.designation || 'Optical Sales Executive',
      baseSalaryQar: String(m.baseSalaryQar),
      allowancesQar: String(m.allowancesQar),
      bankName: m.bankName || QATAR_BANKS[0],
      iban: m.iban || '',
      isActive: m.isActive,
    });
    setModalError('');
    setIsStaffModalOpen(true);
  };

  const openAdvanceModal = (m?: StaffMember) => {
    const firstActive = m || staff.find((s) => s.isActive);
    setAdvanceForm({
      userId: firstActive?.id || '',
      amountQar: '500',
      paymentSource: 'CASH_DRAWER',
      notes: 'Mid-month staff personal advance',
    });
    setModalError('');
    setIsAdvanceModalOpen(true);
  };

  const openPayoutModal = (m: StaffMember) => {
    setPayoutStaff(m);
    const hasIban = Boolean(m.iban?.trim());
    const month = kpis.currentMonth;
    const year = kpis.currentYear;
    setPayoutForm({
      month,
      year,
      baseSalaryQar: m.baseSalaryQar.toFixed(2),
      allowancesQar: m.allowancesQar.toFixed(2),
      commissionQar: '0.00',
      advancesDeductedQar: m.pendingAdvanceQar.toFixed(2),
      penaltiesDeductedQar: '0.00',
      paymentMethod: hasIban ? 'ONLINE_BANK_TRANSFER' : 'CASH',
      paymentChannel: hasIban ? 'BANK' : 'CASH',
      transactionRef: `WPS-${year}${String(month).padStart(2, '0')}-${m.username.toUpperCase()}`,
      notes: `Monthly payroll settlement for ${MONTHS[(month - 1) % 12]} ${year}`,
    });
    setModalError('');
    setIsPayoutModalOpen(true);
  };

  const netPayPreview = useMemo(() => {
    const g =
      (parseFloat(payoutForm.baseSalaryQar) || 0) +
      (parseFloat(payoutForm.allowancesQar) || 0) +
      (parseFloat(payoutForm.commissionQar) || 0);
    const d =
      (parseFloat(payoutForm.advancesDeductedQar) || 0) +
      (parseFloat(payoutForm.penaltiesDeductedQar) || 0);
    return Math.max(0, Math.round((g - d) * 100) / 100);
  }, [payoutForm]);

  const submitStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setModalError('');
    try {
      const res = await fetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SAVE_STAFF',
          id: editingStaffId || undefined,
          ...staffForm,
          baseSalaryQar: parseFloat(staffForm.baseSalaryQar || '0'),
          allowancesQar: parseFloat(staffForm.allowancesQar || '0'),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setModalError(data.error || 'Failed to save staff member');
        return;
      }
      setIsStaffModalOpen(false);
      setToastMsg(`Saved employee profile for ${staffForm.fullName}.`);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const submitAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setModalError('');
    try {
      const res = await fetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DISBURSE_ADVANCE',
          ...advanceForm,
          amountQar: parseFloat(advanceForm.amountQar || '0'),
          shiftId: shift?.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setModalError(data.error || 'Failed to disburse advance');
        return;
      }
      setIsAdvanceModalOpen(false);
      setToastMsg('Salary advance disbursed and deducted from Treasury.');
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const submitPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutStaff) return;
    setSubmitting(true);
    setModalError('');
    try {
      const res = await fetch('/api/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PROCESS_PAYOUT',
          userId: payoutStaff.id,
          month: payoutForm.month,
          year: payoutForm.year,
          baseSalaryQar: parseFloat(payoutForm.baseSalaryQar || '0'),
          allowancesQar: parseFloat(payoutForm.allowancesQar || '0'),
          commissionQar: parseFloat(payoutForm.commissionQar || '0'),
          advancesDeductedQar: parseFloat(payoutForm.advancesDeductedQar || '0'),
          penaltiesDeductedQar: parseFloat(payoutForm.penaltiesDeductedQar || '0'),
          paymentMethod: payoutForm.paymentMethod,
          paymentChannel: payoutForm.paymentChannel,
          transactionRef: payoutForm.transactionRef,
          notes: payoutForm.notes,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setModalError(data.error || 'Salary payout failed');
        return;
      }
      setIsPayoutModalOpen(false);
      setToastMsg(`Salary settled for ${payoutStaff.fullName} & auto-booked to OPEX Expenses.`);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevertAdvance = async (adv: AdvanceItem) => {
    if (
      !window.confirm(
        `Revert salary advance ${adv.id} (${formatQar(adv.amountQar)}) for ${adv.staffName}? This restores funds back to Treasury.`
      )
    ) {
      return;
    }
    const res = await fetch('/api/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REVERT_ADVANCE', advanceId: adv.id }),
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      setToastMsg(`Error: ${data.error}`);
    } else {
      setToastMsg(`Reverted advance ${adv.id}.`);
      await loadData();
    }
  };

  const handleRevertSalary = async (sal: SalaryHistoryItem) => {
    if (
      !window.confirm(
        `Revert salary settlement ${sal.id} for ${sal.staffName} (${sal.periodMonth}/${sal.periodYear}, ${formatQar(sal.netPayableQar)})? Refunds Treasury, removes OPEX expense, and restores deducted advances.`
      )
    ) {
      return;
    }
    const res = await fetch('/api/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REVERT_SALARY', salaryRecordId: sal.id }),
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      setToastMsg(`Error: ${data.error}`);
    } else {
      setToastMsg(
        `Reverted salary ${sal.id} (restored ${data.restoredAdvancesCount || 0} advances).`
      );
      await loadData();
    }
  };

  const staffColumns: Column<StaffMember>[] = [
    {
      key: 'fullName',
      header: 'Employee & Role',
      className: 'min-w-[170px]',
      render: (m) => (
        <div>
          <div className="font-semibold text-[#0B1220] text-xs flex items-center gap-1.5">
            <span>{m.fullName}</span>
            {!m.isActive && (
              <span className="px-1.5 py-0.5 text-[9px] font-mono bg-[#F1F5F9] text-slate-600 rounded">
                INACTIVE
              </span>
            )}
          </div>
          <div className="text-[10px] font-mono text-slate-500">
            @{m.username} · {m.designation || m.role}
          </div>
        </div>
      ),
    },
    {
      key: 'qid',
      header: 'QID / Phone',
      priority: 'standard',
      className: 'w-36 font-mono text-[11px] text-slate-600',
      render: (m) => (
        <div>
          <div>{m.qid || '—'}</div>
          <div className="text-[10px] text-slate-400">{m.phone || ''}</div>
        </div>
      ),
    },
    {
      key: 'grossSalaryQar',
      header: 'Monthly Package',
      className: 'w-40 text-right font-mono text-xs tabular-nums',
      render: (m) => (
        <div>
          <div className="font-bold text-[#0B1220]">{formatQar(m.grossSalaryQar)}</div>
          <div className="text-[10px] text-slate-400">
            {m.baseSalaryQar.toFixed(0)} + {m.allowancesQar.toFixed(0)} allow
          </div>
        </div>
      ),
    },
    {
      key: 'pendingAdvanceQar',
      header: 'Pending Advance',
      className: 'w-32 text-right font-mono text-xs tabular-nums',
      render: (m) => (
        <span
          className={
            m.pendingAdvanceQar > 0 ? 'font-bold text-amber-700' : 'text-slate-400'
          }
        >
          {m.pendingAdvanceQar > 0 ? `-${formatQar(m.pendingAdvanceQar)}` : '0.00 QAR'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'This Month',
      className: 'w-28 text-center',
      render: (m) =>
        m.isPaidThisMonth ? (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            PAID
          </span>
        ) : (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            DUE
          </span>
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'w-44 text-right whitespace-nowrap',
      render: (m) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => openEditStaff(m)}
            title="Edit Employee & Bank Details"
            className="p-1.5 rounded border border-[#E2E8F0] text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] hover:border-[#BFDBFE] cursor-pointer transition"
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            onClick={() => openAdvanceModal(m)}
            title="Issue Salary Advance"
            className="px-2 py-1 rounded border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-semibold hover:bg-amber-100 cursor-pointer transition"
          >
            Advance
          </button>
          <button
            type="button"
            onClick={() => openPayoutModal(m)}
            title="Pay Monthly Salary"
            className="px-2 py-1 rounded bg-[#1D4ED8] text-white text-[11px] font-semibold hover:bg-[#1E40AF] cursor-pointer transition"
          >
            Pay Salary
          </button>
        </div>
      ),
    },
  ];

  return (
    <Shell
      title="Staff Roster, Advances & Payroll"
      subtitle="Qatar WPS bank details, mid-month advances, salary disbursements & payslip PDFs"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-xs shadow-2xs">
          <div className="flex items-center gap-2 font-mono text-[11px] text-slate-600">
            <span>
              Vault Cash Safe: <b className="text-[#0B1220]">{formatQar(treasury.cashBalanceQar)}</b>
            </span>
            <span>·</span>
            <span>
              Corporate Bank: <b className="text-[#0B1220]">{formatQar(treasury.bankBalanceQar)}</b>
            </span>
            {toastMsg && <span className="ml-2 text-[#1D4ED8] font-sans font-semibold">{toastMsg}</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openAdvanceModal()}
              className="min-h-[34px] px-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 font-semibold hover:bg-amber-100 flex items-center gap-1.5 cursor-pointer transition"
            >
              <HandCoins size={13} />
              <span>Issue Advance</span>
            </button>
            <button
              type="button"
              onClick={openAddStaff}
              className="min-h-[34px] px-3 rounded-lg bg-[#1D4ED8] text-white font-semibold hover:bg-[#1E40AF] flex items-center gap-1.5 cursor-pointer transition"
            >
              <Plus size={13} />
              <span>Add Employee</span>
            </button>
          </div>
        </div>

        {/* 4 KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <KpiCard
            label="Active Staff Roster"
            value={`${kpis.totalActiveStaff} Employees`}
            sublabel="On active store payroll"
            tone="cobalt"
            icon={<Users size={15} />}
          />
          <KpiCard
            label="Monthly Payroll Commitment"
            value={formatQar(kpis.monthlyPayrollCommitmentQar)}
            sublabel="Base salary + fixed allowances"
            icon={<Calendar size={15} />}
          />
          <KpiCard
            label="Outstanding Advances"
            value={formatQar(kpis.totalOutstandingAdvancesQar)}
            sublabel="Deductible from next payroll"
            tone="amber"
            icon={<HandCoins size={15} />}
          />
          <KpiCard
            label={`Paid (${MONTHS[(kpis.currentMonth - 1) % 12]} ${kpis.currentYear})`}
            value={formatQar(kpis.monthPaidSalariesQar)}
            sublabel="Settled net salary runs"
            tone="emerald"
            icon={<Wallet size={15} />}
          />
        </div>

        {/* Tabs & Search */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-2.5 rounded-xl border border-[#E2E8F0] shadow-2xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('STAFF')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition ${
                activeTab === 'STAFF'
                  ? 'bg-[#0B1220] text-white'
                  : 'text-slate-600 hover:bg-[#F8FAFC]'
              }`}
            >
              Staff Roster ({staff.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ADVANCES')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition ${
                activeTab === 'ADVANCES'
                  ? 'bg-[#0B1220] text-white'
                  : 'text-slate-600 hover:bg-[#F8FAFC]'
              }`}
            >
              Advances Ledger ({advances.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('HISTORY')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition ${
                activeTab === 'HISTORY'
                  ? 'bg-[#0B1220] text-white'
                  : 'text-slate-600 hover:bg-[#F8FAFC]'
              }`}
            >
              Salary History ({salaryHistory.length})
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, QID, phone, ref..."
              className="w-full min-h-[34px] pl-8 pr-3 text-xs border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>

        {/* Tab 1: Staff Roster */}
        {activeTab === 'STAFF' && (
          <DataTable
            data={staff}
            columns={staffColumns}
            keyExtractor={(m) => m.id}
            loading={loading}
            searchQuery={search}
            searchFields={[
              (m) => m.fullName,
              (m) => m.username,
              (m) => m.qid,
              (m) => m.phone,
              (m) => m.designation,
            ]}
            emptyTitle="No employees registered yet."
            pageSize={25}
          />
        )}

        {/* Tab 2: Advances Ledger */}
        {activeTab === 'ADVANCES' && (
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-slate-600 font-semibold border-b border-[#E2E8F0] font-mono text-[10px] uppercase">
                <tr>
                  <th className="py-2.5 px-3">Advance #</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3">Source</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Notes</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {advances
                  .filter(
                    (a) =>
                      !search.trim() ||
                      a.staffName.toLowerCase().includes(search.toLowerCase()) ||
                      a.id.toLowerCase().includes(search.toLowerCase())
                  )
                  .map((a) => (
                    <tr key={a.id} className="hover:bg-[#EFF6FF]/65 transition-colors">
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#0B1220]">{a.id}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                        {formatQatarDateTime(a.requestDate)}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#0B1220]">{a.staffName}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                        {a.paymentSource.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                            a.status === 'REPAID_PAYROLL'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {a.status === 'REPAID_PAYROLL'
                            ? `REPAID ${a.deductedPeriodMonth}/${a.deductedPeriodYear}`
                            : a.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 truncate max-w-[200px]">
                        {a.notes || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-700 tabular-nums">
                        {formatQar(a.amountQar)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleRevertAdvance(a)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold cursor-pointer"
                        >
                          <RotateCcw size={11} />
                          <span>Revert</span>
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Salary Settlement History */}
        {activeTab === 'HISTORY' && (
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-slate-600 font-semibold border-b border-[#E2E8F0] font-mono text-[10px] uppercase">
                <tr>
                  <th className="py-2.5 px-3">Period</th>
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3 text-right">Gross Pay</th>
                  <th className="py-2.5 px-3 text-right">Adv / Pen</th>
                  <th className="py-2.5 px-3 text-right">Net Paid</th>
                  <th className="py-2.5 px-3">Channel &amp; Ref</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {salaryHistory
                  .filter(
                    (s) =>
                      !search.trim() ||
                      s.staffName.toLowerCase().includes(search.toLowerCase()) ||
                      s.id.toLowerCase().includes(search.toLowerCase())
                  )
                  .map((s) => (
                    <tr key={s.id} className="hover:bg-[#EFF6FF]/65 transition-colors">
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#0B1220]">
                        {MONTHS[(s.periodMonth - 1) % 12]} {s.periodYear}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#0B1220]">{s.staffName}</div>
                        <div className="text-[10px] font-mono text-slate-400">{s.id}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatQar(s.baseSalaryQar + s.allowancesQar + s.commissionQar)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-rose-700 tabular-nums">
                        {s.advancesDeductedQar + s.penaltiesDeductedQar > 0
                          ? `-${formatQar(s.advancesDeductedQar + s.penaltiesDeductedQar)}`
                          : '0.00 QAR'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {formatQar(s.netPayableQar)}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] font-mono text-slate-600">
                        {s.paymentChannel} · {s.transactionRef || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => downloadPayslipPdf(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] text-[11px] font-semibold cursor-pointer"
                          >
                            <FileText size={11} />
                            <span>Payslip</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevertSalary(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold cursor-pointer"
                          >
                            <RotateCcw size={11} />
                            <span>Revert</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal 1: Add/Edit Staff */}
      <ResponsiveDialog
        open={isStaffModalOpen}
        onClose={() => setIsStaffModalOpen(false)}
        maxWidthClass="sm:max-w-lg"
        icon={<UserCheck size={16} className="text-[#1D4ED8]" />}
        title={editingStaffId ? 'Edit Employee Profile' : 'Add New Employee'}
        subtitle="Staff Login, Designation, Salary Package & Qatar WPS Bank Info"
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={submitStaff} className="space-y-3 text-xs">
          {modalError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-mono">
              {modalError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={staffForm.fullName}
                onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Username *</label>
              <input
                type="text"
                required
                value={staffForm.username}
                onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                {editingStaffId ? 'New PIN (blank keeps)' : 'PIN *'}
              </label>
              <input
                type="password"
                value={staffForm.pinCode}
                onChange={(e) => setStaffForm({ ...staffForm, pinCode: e.target.value })}
                placeholder="4-6 digits"
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Role</label>
              <select
                value={staffForm.role}
                onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                <option value="STAFF">STAFF</option>
                <option value="STORE_ADMIN">STORE_ADMIN</option>
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Assigned Store</label>
              <select
                disabled={staffForm.role === 'SUPER_ADMIN'}
                value={staffForm.storeId}
                onChange={(e) => setStaffForm({ ...staffForm, storeId: e.target.value })}
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg disabled:opacity-50 focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Phone</label>
              <input
                type="text"
                value={staffForm.phone}
                onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })}
                placeholder="+974..."
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Qatar ID (QID)</label>
              <input
                type="text"
                value={staffForm.qid}
                onChange={(e) => setStaffForm({ ...staffForm, qid: e.target.value })}
                placeholder="11-digit QID"
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Designation</label>
              <input
                type="text"
                list="staff-designations"
                value={staffForm.designation}
                onChange={(e) => setStaffForm({ ...staffForm, designation: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
              <datalist id="staff-designations">
                {DESIGNATIONS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Base Salary (QAR)</label>
              <input
                type="number"
                step="0.01"
                value={staffForm.baseSalaryQar}
                onChange={(e) => setStaffForm({ ...staffForm, baseSalaryQar: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Fixed Allowances (QAR)</label>
              <input
                type="number"
                step="0.01"
                value={staffForm.allowancesQar}
                onChange={(e) => setStaffForm({ ...staffForm, allowancesQar: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Qatar Bank (WPS)</label>
              <select
                value={staffForm.bankName}
                onChange={(e) => setStaffForm({ ...staffForm, bankName: e.target.value })}
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                {QATAR_BANKS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">IBAN</label>
              <input
                type="text"
                value={staffForm.iban}
                onChange={(e) => setStaffForm({ ...staffForm, iban: e.target.value })}
                placeholder="QA..."
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-slate-700 pt-1">
            <input
              type="checkbox"
              checked={staffForm.isActive}
              onChange={(e) => setStaffForm({ ...staffForm, isActive: e.target.checked })}
            />
            <span>Active employee on payroll &amp; login roster</span>
          </label>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsStaffModalOpen(false)}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>Save Profile</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>

      {/* Modal 2: Disburse Salary Advance */}
      <ResponsiveDialog
        open={isAdvanceModalOpen}
        onClose={() => setIsAdvanceModalOpen(false)}
        maxWidthClass="sm:max-w-md"
        icon={<HandCoins size={16} className="text-amber-700" />}
        title="Disburse Salary Advance"
        subtitle="Deducts Treasury immediately and recovers on next payroll"
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={submitAdvance} className="space-y-3 text-xs">
          {modalError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-mono">
              {modalError}
            </div>
          )}

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Employee *</label>
            <select
              required
              value={advanceForm.userId}
              onChange={(e) => setAdvanceForm({ ...advanceForm, userId: e.target.value })}
              className="w-full min-h-[38px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
            >
              {staff
                .filter((s) => s.isActive)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.designation || s.role})
                  </option>
                ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Amount (QAR)</label>
              <input
                type="number"
                step="0.01"
                required
                value={advanceForm.amountQar}
                onChange={(e) => setAdvanceForm({ ...advanceForm, amountQar: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Payment Source</label>
              <select
                value={advanceForm.paymentSource}
                onChange={(e) =>
                  setAdvanceForm({ ...advanceForm, paymentSource: e.target.value })
                }
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                <option value="CASH_DRAWER">Cash Drawer Till</option>
                <option value="COMPANY_TREASURY">Company Cash Safe</option>
                <option value="BANK">Corporate Bank Account</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Notes</label>
            <input
              type="text"
              value={advanceForm.notes}
              onChange={(e) => setAdvanceForm({ ...advanceForm, notes: e.target.value })}
              className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsAdvanceModalOpen(false)}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Banknote size={13} />}
              <span>Disburse Advance</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>

      {/* Modal 3: Settle Monthly Salary Payout */}
      <ResponsiveDialog
        open={isPayoutModalOpen && Boolean(payoutStaff)}
        onClose={() => setIsPayoutModalOpen(false)}
        maxWidthClass="sm:max-w-lg"
        icon={<CreditCard size={16} className="text-emerald-700" />}
        title={`Settle Salary: ${payoutStaff?.fullName || ''}`}
        subtitle="Deducts pending advances, updates Treasury & auto-books OPEX Expense"
        bodyClassName="p-4 sm:p-5"
      >
        <form onSubmit={submitPayout} className="space-y-3 text-xs">
          {modalError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-mono">
              {modalError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Period Month</label>
              <select
                value={payoutForm.month}
                onChange={(e) => setPayoutForm({ ...payoutForm, month: Number(e.target.value) })}
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                {MONTHS.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Year</label>
              <input
                type="number"
                value={payoutForm.year}
                onChange={(e) => setPayoutForm({ ...payoutForm, year: Number(e.target.value) })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Base Salary</label>
              <input
                type="number"
                step="0.01"
                value={payoutForm.baseSalaryQar}
                onChange={(e) => setPayoutForm({ ...payoutForm, baseSalaryQar: e.target.value })}
                className="w-full min-h-[36px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Allowances</label>
              <input
                type="number"
                step="0.01"
                value={payoutForm.allowancesQar}
                onChange={(e) => setPayoutForm({ ...payoutForm, allowancesQar: e.target.value })}
                className="w-full min-h-[36px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Commission (+)</label>
              <input
                type="number"
                step="0.01"
                value={payoutForm.commissionQar}
                onChange={(e) => setPayoutForm({ ...payoutForm, commissionQar: e.target.value })}
                className="w-full min-h-[36px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-rose-700 font-semibold mb-1">
                Advances Deducted (-)
              </label>
              <input
                type="number"
                step="0.01"
                value={payoutForm.advancesDeductedQar}
                onChange={(e) =>
                  setPayoutForm({ ...payoutForm, advancesDeductedQar: e.target.value })
                }
                className="w-full min-h-[36px] px-2.5 bg-amber-50 border border-amber-200 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-rose-700 font-semibold mb-1">
                Penalties / Other (-)
              </label>
              <input
                type="number"
                step="0.01"
                value={payoutForm.penaltiesDeductedQar}
                onChange={(e) =>
                  setPayoutForm({ ...payoutForm, penaltiesDeductedQar: e.target.value })
                }
                className="w-full min-h-[36px] px-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between">
            <span className="font-bold text-emerald-900">NET PAYABLE TO EMPLOYEE</span>
            <span className="font-mono text-base font-extrabold text-emerald-800">
              {formatQar(netPayPreview)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Payment Method</label>
              <select
                value={payoutForm.paymentMethod}
                onChange={(e) => {
                  const pm = e.target.value;
                  setPayoutForm({
                    ...payoutForm,
                    paymentMethod: pm,
                    paymentChannel: pm === 'CASH' ? 'CASH' : 'BANK',
                  });
                }}
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                <option value="ONLINE_BANK_TRANSFER">Online Bank Transfer (WPS)</option>
                <option value="CASH">Cash Payout</option>
                <option value="CHEQUE">Bank Cheque</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Funding Source</label>
              <select
                value={payoutForm.paymentChannel}
                onChange={(e) =>
                  setPayoutForm({ ...payoutForm, paymentChannel: e.target.value })
                }
                className="w-full min-h-[38px] px-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              >
                <option value="BANK">Corporate Bank Account</option>
                <option value="CASH">Company Cash Safe</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">WPS / Bank Ref #</label>
              <input
                type="text"
                value={payoutForm.transactionRef}
                onChange={(e) =>
                  setPayoutForm({ ...payoutForm, transactionRef: e.target.value })
                }
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Notes</label>
              <input
                type="text"
                value={payoutForm.notes}
                onChange={(e) => setPayoutForm({ ...payoutForm, notes: e.target.value })}
                className="w-full min-h-[38px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setIsPayoutModalOpen(false)}
              className="min-h-[38px] px-4 rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              <span>Confirm &amp; Settle Salary</span>
            </button>
          </div>
        </form>
      </ResponsiveDialog>
    </Shell>
  );
}
