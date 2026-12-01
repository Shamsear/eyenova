'use client';

import React, { useState, useEffect } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { CustomerItem, CustomerRxItem, ProductItem } from '@/lib/types';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { User, Phone, Mail, Search, UserPlus, Check, Loader2, Eye, RotateCcw, ShieldAlert } from 'lucide-react';
import { AnimatedQar } from '@/components/shared/animated-number';

export function CustomerModal() {
  const {
    isCustomerModalOpen,
    setCustomerModalOpen,
    setCustomer,
    selectedLineId,
    lines,
    updateLineSpecs,
    addLine,
    showToast,
  } = usePosStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<CustomerItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [inspectedCustomer, setInspectedCustomer] = useState<CustomerItem | null>(null);
  const [customerRxList, setCustomerRxList] = useState<CustomerRxItem[]>([]);
  const [lastOrderItems, setLastOrderItems] = useState<
    {
      productId: string;
      power: number | null;
      cylinder: number | null;
      axis: number | null;
      isPlano: boolean;
      quantity: number;
      product: ProductItem | null;
    }[]
  >([]);
  const [loadingDetails, setLoadingDetails] = useState(false);

  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [savingNew, setSavingNew] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!isCustomerModalOpen) return;

    let ignore = false;
    async function searchCustomers() {
      setLoading(true);
      try {
        const res = await fetch(`/api/customers?q=${encodeURIComponent(searchQuery.trim())}`);
        const data = await res.json();
        if (!ignore && data.customers) {
          setResults(data.customers);
        }
      } catch (err) {
        console.error('Customer search error:', err);
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    const timer = setTimeout(searchCustomers, searchQuery ? 200 : 0);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [searchQuery, isCustomerModalOpen]);

  const handleSelect = (cust: CustomerItem) => {
    setCustomer({
      id: cust.id,
      name: cust.fullName || 'Customer',
      phone: cust.phone,
      email: cust.email || '',
      storeCreditQar: cust.storeCreditQar || 0,
    });
    showToast('Customer Selected', `${cust.fullName || cust.phone} attached`, true);
    setCustomerModalOpen(false);
  };

  const handleInspectCustomer = async (cust: CustomerItem) => {
    setInspectedCustomer(cust);
    setLoadingDetails(true);
    try {
      const res = await fetch(`/api/customers?detailId=${encodeURIComponent(cust.id)}`);
      if (res.ok) {
        const d = await res.json();
        setCustomerRxList(d.rxHistory || []);
        setLastOrderItems(d.lastOrderItems || []);
      }
    } catch {} finally {
      setLoadingDetails(false);
    }
  };

  const handleApplyRx = (rx: CustomerRxItem) => {
    const targetLine = lines.find((l) => l.lineId === selectedLineId) || lines[0];
    if (!targetLine) {
      showToast('No Cart Item', 'Add a lens product to cart first, then apply Rx.', false);
      return;
    }
    const sph = targetLine.eye === 'OS' ? rx.osSphere : rx.odSphere ?? rx.osSphere;
    const cyl = targetLine.eye === 'OS' ? rx.osCyl : rx.odCyl ?? rx.osCyl;
    const ax = targetLine.eye === 'OS' ? rx.osAxis : rx.odAxis ?? rx.osAxis;
    const isPlano = sph === null || sph === 0;
    updateLineSpecs(targetLine.lineId, {
      isPlano,
      power: isPlano ? '0.00' : (sph > 0 ? `+${sph.toFixed(2)}` : sph.toFixed(2)),
      cylinder: cyl !== null ? (cyl > 0 ? `+${cyl.toFixed(2)}` : cyl.toFixed(2)) : null,
      axis: ax ?? null,
    });
    showToast('Prescription Applied', `Updated ${targetLine.titleEn} from saved Rx`, true);
  };

  const handleRepeatLastOrder = () => {
    if (!inspectedCustomer || lastOrderItems.length === 0) return;
    setCustomer({
      id: inspectedCustomer.id,
      name: inspectedCustomer.fullName || 'Customer',
      phone: inspectedCustomer.phone,
      email: inspectedCustomer.email || '',
      storeCreditQar: inspectedCustomer.storeCreditQar || 0,
    });
    let added = 0;
    for (const item of lastOrderItems) {
      if (item.product) {
        addLine(item.product, {
          quantity: item.quantity,
          isPlano: item.isPlano,
          power: item.power !== null ? (item.power > 0 ? `+${item.power.toFixed(2)}` : item.power.toFixed(2)) : '0.00',
          cylinder: item.cylinder !== null ? (item.cylinder > 0 ? `+${item.cylinder.toFixed(2)}` : item.cylinder.toFixed(2)) : null,
          axis: item.axis,
        });
        added++;
      }
    }
    showToast('Last Order Loaded', `Added ${added} item(s) for ${inspectedCustomer.fullName || inspectedCustomer.phone}`, true);
    setCustomerModalOpen(false);
  };

  const handleSelectWalkIn = () => {
    setCustomer({
      id: null,
      name: 'Walk-in Customer',
      phone: '',
      email: '',
    });
    setCustomerModalOpen(false);
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhone.trim()) {
      setFormError('Phone number is required');
      return;
    }

    setSavingNew(true);
    setFormError('');
    try {
      const res = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: newPhone.trim(),
          fullName: newName.trim() || 'Customer',
          email: newEmail.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to save customer');

      handleSelect(data.customer);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Error saving customer');
    } finally {
      setSavingNew(false);
    }
  };

  return (
    <ResponsiveDialog
      open={isCustomerModalOpen}
      onClose={() => setCustomerModalOpen(false)}
      title="Customer Directory (F2)"
      icon={<User size={15} className="text-[#1D4ED8]" />}
      maxWidthClass="sm:max-w-lg"
    >
      {/* Tab switcher */}
      <div className="flex border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs shrink-0">
        <button
          type="button"
          onClick={() => setIsAddingNew(false)}
          className={`flex-1 min-h-[40px] py-2 text-center transition cursor-pointer ${
            !isAddingNew
              ? 'border-b-2 border-[#1D4ED8] text-[#0B1220] font-bold bg-white'
              : 'text-slate-500 hover:text-[#0B1220]'
          }`}
        >
          Search Directory
        </button>
        <button
          type="button"
          onClick={() => setIsAddingNew(true)}
          className={`flex-1 min-h-[40px] py-2 text-center transition flex items-center justify-center gap-1.5 cursor-pointer ${
            isAddingNew
              ? 'border-b-2 border-[#1D4ED8] text-[#0B1220] font-bold bg-white'
              : 'text-slate-500 hover:text-[#0B1220]'
          }`}
        >
          <UserPlus size={13} />
          <span>Add New Client</span>
        </button>
      </div>

      {/* Modal Body */}
      <div className="p-4">
        {!isAddingNew ? (
          <div className="space-y-3">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type name or phone (+974...)"
                className="w-full h-10 sm:h-9 pl-9 pr-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl text-[16px] sm:text-xs font-normal text-[#0B1220] placeholder:text-slate-400 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition"
              />
            </div>

            <button
              type="button"
              onClick={handleSelectWalkIn}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-dashed border-[#CBD5E1] hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/50 text-left flex items-center justify-between text-xs transition cursor-pointer"
            >
              <div className="truncate min-w-0">
                <span className="font-semibold text-[#0B1220] block truncate leading-tight">
                  Walk-in Client (Default)
                </span>
                <span className="text-[10px] text-slate-400 font-mono truncate block leading-tight">
                  Direct counter sale
                </span>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 shrink-0">
                Select
              </span>
            </button>

            <div className="space-y-1.5 max-h-[42dvh] overflow-y-auto">
              {loading ? (
                <div className="py-8 flex justify-center text-slate-400">
                  <Loader2 size={16} className="animate-spin text-[#1D4ED8]" />
                </div>
              ) : results.length === 0 ? (
                <div className="py-6 text-center text-slate-400 text-xs">
                  No matching customer records found.
                </div>
              ) : (
                results.map((c) => (
                  <div
                    key={c.id}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/40 flex items-center justify-between gap-2 transition min-w-0"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelect(c)}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <div className="font-semibold text-xs text-[#0B1220] truncate flex items-center gap-1.5">
                        <span className="truncate">{c.fullName || 'Customer'}</span>
                        {c.isCodBlocked && (
                          <span className="text-[9px] font-mono bg-rose-100 text-rose-800 px-1.5 py-0.5 rounded flex items-center gap-0.5 shrink-0">
                            <ShieldAlert size={9} /> COD Blocked
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 flex items-center gap-2 mt-0.5 font-mono truncate">
                        <span className="flex items-center gap-1">
                          <Phone size={9} /> {c.phone}
                        </span>
                        {c.email && (
                          <span className="flex items-center gap-1 truncate">
                            <Mail size={9} /> {c.email}
                          </span>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {c.storeCreditQar && c.storeCreditQar > 0 ? (
                        <span className="text-[10px] font-mono font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-2 py-0.5 rounded-md flex items-center gap-1">
                          <span>Credit:</span>
                          <AnimatedQar value={c.storeCreditQar} />
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => handleInspectCustomer(c)}
                        title="View Optical Rx & Repeat Last Order"
                        className="h-7 px-2 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[10px] font-mono text-slate-700 cursor-pointer flex items-center gap-1"
                      >
                        <Eye size={11} /> Rx / History
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {inspectedCustomer && (
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0B1220]">
                    {inspectedCustomer.fullName || inspectedCustomer.phone} — Optical Profile
                  </span>
                  {lastOrderItems.length > 0 && (
                    <button
                      type="button"
                      onClick={handleRepeatLastOrder}
                      className="h-7 px-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={11} /> Repeat Last Order ({lastOrderItems.length})
                    </button>
                  )}
                </div>
                {loadingDetails ? (
                  <div className="text-[11px] text-slate-400">Loading optical Rx...</div>
                ) : customerRxList.length === 0 ? (
                  <div className="text-[11px] text-slate-400">No saved optical prescriptions on file.</div>
                ) : (
                  <div className="space-y-1.5 max-h-28 overflow-y-auto">
                    {customerRxList.slice(0, 3).map((rx) => (
                      <div
                        key={rx.id}
                        className="p-2 bg-white border border-[#E2E8F0] rounded-lg flex items-center justify-between gap-2 text-[10px] font-mono"
                      >
                        <div className="truncate text-[#0B1220]">
                          <span>OD: {rx.odSphere ?? '—'}/{rx.odCyl ?? '—'}/{rx.odAxis ?? '—'}</span>
                          <span className="mx-1.5 text-slate-300">|</span>
                          <span>OS: {rx.osSphere ?? '—'}/{rx.osCyl ?? '—'}/{rx.osAxis ?? '—'}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleApplyRx(rx)}
                          className="px-2 py-1 rounded bg-[#0B1220] text-white text-[10px] cursor-pointer shrink-0 font-semibold"
                        >
                          Apply Rx
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleCreateCustomer} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Mobile Phone Number <span className="text-rose-600">*</span>
              </label>
              <input
                type="tel"
                required
                autoFocus
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="+974 5512 3456"
                className="w-full h-10 px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl text-[16px] sm:text-xs font-mono text-[#0B1220] focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Customer Full Name
              </label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Fatima Al-Kuwari"
                className="w-full h-10 px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Email Address (Optional)
              </label>
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="name@example.qa"
                className="w-full h-10 px-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl text-[16px] sm:text-xs text-[#0B1220] focus:bg-white focus:outline-hidden focus:border-[#1D4ED8]"
              />
            </div>

            {formError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
                {formError}
              </div>
            )}

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAddingNew(false)}
                className="min-h-[42px] px-4 rounded-xl border border-[#E2E8F0] text-slate-700 text-xs font-semibold hover:bg-[#F8FAFC] transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingNew}
                className="min-h-[42px] px-5 rounded-xl bg-[#1D4ED8] text-white text-xs font-bold hover:bg-[#1E40AF] transition flex items-center gap-1.5 cursor-pointer"
              >
                {savingNew ? (
                  <Loader2 size={13} className="animate-spin text-blue-100" />
                ) : (
                  <Check size={13} />
                )}
                <span>Save Client</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </ResponsiveDialog>
  );
}
