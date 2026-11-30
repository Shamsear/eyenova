'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Shell } from '@/components/layout/shell';
import { useSessionStore } from '@/stores/session-store';
import {
  Building,
  Printer,
  Check,
  Save,
  Loader2,
  RotateCcw,
  Bot,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  AlertTriangle,
  Download,
  Sliders,
} from 'lucide-react';
import { Morph } from 'cube-motion/react';
import { KpiCard } from '@/components/ui/kpi-card';

type SettingsTab = 'PROFILE' | 'AI_SMTP' | 'SHOPIFY_AUDIT';

interface VariantDiscrepancy {
  variantId: string;
  inventoryItemId: string;
  powerOrTitle: string;
  supabaseQty: number;
  shopifyQty: number;
  diff: number;
}

interface ShopifyDiscrepancy {
  productId: string;
  shopifyProductId: string | null;
  title: string;
  sku: string;
  barcode: string;
  category: string;
  brand: string;
  supabaseStock: number;
  shopifyStock: number;
  difference: number;
  status: 'MATCH' | 'MISMATCH_OVER' | 'MISMATCH_UNDER' | 'NO_SHOPIFY_ID' | 'NOT_FOUND_IN_SHOPIFY';
  variants: VariantDiscrepancy[];
}

export default function SettingsPage() {
  const { setAutoLockMinutes } = useSessionStore();

  const [activeTab, setActiveTab] = useState<SettingsTab>('PROFILE');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const [company, setCompany] = useState({
    nameEn: '',
    nameAr: '',
    email: '',
    phone: '',
    addressEn: '',
    addressAr: '',
    crNumber: '',
    vatNumber: '',
    currency: 'QAR',
    taxRate: '0.00',
    website: 'eyenova.com.qa',
    invoiceFooter: '',
  });

  const [systemSettings, setSystemSettings] = useState({
    geminiApiKey: '',
    aiModelName: 'gemini-2.5-flash',
    enableAiInsights: 'true',
    smtpHost: 'smtp.zoho.com',
    smtpPort: '587',
    smtpUser: '',
    smtpPass: '',
    smtpFrom: '',
    smtpSsl: 'true',
    reportEmailRecipients: '',
    enableDailyEmailReport: 'true',
    dailyReportTimeQatar: '23:00',
    enableWeeklyEmailReport: 'true',
    enableMonthlyEmailReport: 'true',
    autoLockMinutes: '60',
    talabatCommissionPercent: '18',
    snoonuCommissionPercent: '15',
    rafeeqCommissionPercent: '12',
    defaultDeliveryFeeQar: '10',
    shopifyLocationId: '',
  });

  // Test states
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingEmail, setTestingEmail] = useState(false);
  const [sendingReportNow, setSendingReportNow] = useState(false);
  const [emailTestResult, setEmailTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Shopify Audit states
  const [scanningAudit, setScanningAudit] = useState(false);
  const [syncingAudit, setSyncingAudit] = useState(false);
  const [syncingProductId, setSyncingProductId] = useState<string | null>(null);
  const [auditLocationId, setAuditLocationId] = useState('');
  const [discrepancies, setDiscrepancies] = useState<ShopifyDiscrepancy[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<'ALL' | 'MISMATCHES' | 'MATCH' | 'UNLINKED'>('ALL');
  const [auditStatusMsg, setAuditStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/settings', { cache: 'no-store' });
      const data = await res.json();
      if (data.profile) {
        setCompany({
          nameEn: data.profile.nameEn || '',
          nameAr: data.profile.nameAr || '',
          email: data.profile.email || '',
          phone: data.profile.phone || '',
          addressEn: data.profile.addressEn || '',
          addressAr: data.profile.addressAr || '',
          crNumber: data.profile.crNumber || '',
          vatNumber: data.profile.vatNumber || '',
          currency: data.profile.currency || 'QAR',
          taxRate: data.profile.taxRate?.toString() || '0.00',
          website: data.profile.website || 'eyenova.com.qa',
          invoiceFooter: data.profile.invoiceFooter || '',
        });
      }
      if (data.systemSettings) {
        setSystemSettings((prev) => ({ ...prev, ...data.systemSettings }));
      }
    } catch (err) {
      console.error('Error loading settings:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetch('/api/settings', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        if (data.profile) {
          setCompany({
            nameEn: data.profile.nameEn || '',
            nameAr: data.profile.nameAr || '',
            email: data.profile.email || '',
            phone: data.profile.phone || '',
            addressEn: data.profile.addressEn || '',
            addressAr: data.profile.addressAr || '',
            crNumber: data.profile.crNumber || '',
            vatNumber: data.profile.vatNumber || '',
            currency: data.profile.currency || 'QAR',
            taxRate: data.profile.taxRate?.toString() || '0.00',
            website: data.profile.website || 'eyenova.com.qa',
            invoiceFooter: data.profile.invoiceFooter || '',
          });
        }
        if (data.systemSettings) {
          setSystemSettings((prev) => ({ ...prev, ...data.systemSettings }));
        }
      })
      .catch((err) => console.error('Error loading settings:', err))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...company,
          systemSettings,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setStatusBanner({ ok: false, text: data.error || 'Failed to save settings' });
        return;
      }

      const lockMins = parseInt(systemSettings.autoLockMinutes, 10);
      if (Number.isFinite(lockMins)) setAutoLockMinutes(lockMins);

      setSaved(true);
      setStatusBanner({ ok: true, text: 'Store profile and system settings saved successfully.' });
      setTimeout(() => setSaved(false), 3000);
    } catch {
      setStatusBanner({ ok: false, text: 'Network error saving settings' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TEST_AI',
          geminiApiKey: systemSettings.geminiApiKey,
          aiModelName: systemSettings.aiModelName,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setAiTestResult({ ok: false, text: data.error || 'Gemini AI test failed' });
      } else {
        setAiTestResult({ ok: true, text: data.message || 'Gemini AI connected successfully!' });
      }
    } catch {
      setAiTestResult({ ok: false, text: 'Network error testing Gemini AI' });
    } finally {
      setTestingAi(false);
    }
  };

  const dispatchEmailAction = async (action: 'TEST' | 'SEND_REPORT') => {
    if (action === 'TEST') setTestingEmail(true);
    else setSendingReportNow(true);
    setEmailTestResult(null);
    try {
      // Save latest SMTP settings before running test/dispatch
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ systemSettings }),
      });

      const recipient =
        systemSettings.reportEmailRecipients.trim() || systemSettings.smtpUser.trim();
      const res = await fetch('/api/reports/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          preset: 'TODAY',
          recipient,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setEmailTestResult({ ok: false, text: data.error || 'Email dispatch failed' });
      } else {
        setEmailTestResult({ ok: true, text: data.message || 'Email dispatched successfully!' });
      }
    } catch {
      setEmailTestResult({ ok: false, text: 'Network error dispatching email' });
    } finally {
      setTestingEmail(false);
      setSendingReportNow(false);
    }
  };

  const runShopifyAudit = async () => {
    setScanningAudit(true);
    setAuditStatusMsg(null);
    try {
      const res = await fetch('/api/settings/shopify-audit', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || data.error) {
        setAuditStatusMsg({ ok: false, text: data.error || 'Audit failed' });
        return;
      }
      setDiscrepancies(data.discrepancies || []);
      setAuditLocationId(data.locationId || '');
      const k = data.kpis;
      setAuditStatusMsg({
        ok: true,
        text: `Audit complete: ${k.total} products scanned — ${k.match} match, ${k.mismatch} mismatch(es), ${k.unlinked} unlinked.`,
      });
    } catch {
      setAuditStatusMsg({ ok: false, text: 'Network error scanning Shopify inventory' });
    } finally {
      setScanningAudit(false);
    }
  };

  const syncDiscrepancyItems = async (itemsToSync: ShopifyDiscrepancy[]) => {
    if (itemsToSync.length === 0) return;
    if (itemsToSync.length === 1) setSyncingProductId(itemsToSync[0].productId);
    else setSyncingAudit(true);

    setAuditStatusMsg(null);
    try {
      const res = await fetch('/api/settings/shopify-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locationId: auditLocationId || systemSettings.shopifyLocationId,
          items: itemsToSync.map((d) => ({
            productId: d.productId,
            title: d.title,
            variants: d.variants,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || (data.syncedCount === 0 && data.error)) {
        setAuditStatusMsg({ ok: false, text: data.error || 'Sync failed' });
        return;
      }

      const syncedSet = new Set<string>(data.syncedProductIds || []);
      setDiscrepancies((prev) =>
        prev.map((d) => {
          if (!syncedSet.has(d.productId)) return d;
          return {
            ...d,
            shopifyStock: d.supabaseStock,
            difference: 0,
            status: 'MATCH',
            variants: d.variants.map((v) => ({ ...v, shopifyQty: v.supabaseQty, diff: 0 })),
          };
        })
      );
      setAuditStatusMsg({
        ok: data.failedCount === 0,
        text: `Synced ${data.syncedCount} product(s) to Shopify${data.failedCount > 0 ? ` (${data.failedCount} failed)` : '.'}`,
      });
    } catch {
      setAuditStatusMsg({ ok: false, text: 'Network error syncing Shopify stock' });
    } finally {
      setSyncingProductId(null);
      setSyncingAudit(false);
    }
  };

  const exportAuditCsv = () => {
    if (discrepancies.length === 0) return;
    const rows = [
      'Shopify ID,Product Name,SKU,Barcode,Brand,Category,Local Unexpired Stock,Shopify Stock,Difference,Status',
      ...discrepancies.map((d) =>
        `"${d.shopifyProductId || ''}","${d.title.replace(/"/g, '""')}","${d.sku}","${d.barcode}","${d.brand}","${d.category}",${d.supabaseStock},${d.shopifyStock},${d.difference},"${d.status}"`
      ),
    ].join('\n');
    const blob = new Blob([rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Shopify_Inventory_Audit_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const auditKpis = useMemo(() => {
    return {
      total: discrepancies.length,
      match: discrepancies.filter((d) => d.status === 'MATCH').length,
      mismatch: discrepancies.filter(
        (d) => d.status === 'MISMATCH_OVER' || d.status === 'MISMATCH_UNDER'
      ).length,
      unlinked: discrepancies.filter(
        (d) => d.status === 'NO_SHOPIFY_ID' || d.status === 'NOT_FOUND_IN_SHOPIFY'
      ).length,
    };
  }, [discrepancies]);

  const filteredDiscrepancies = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return discrepancies.filter((d) => {
      if (
        auditFilter === 'MISMATCHES' &&
        d.status !== 'MISMATCH_OVER' &&
        d.status !== 'MISMATCH_UNDER'
      ) {
        return false;
      }
      if (auditFilter === 'MATCH' && d.status !== 'MATCH') return false;
      if (
        auditFilter === 'UNLINKED' &&
        d.status !== 'NO_SHOPIFY_ID' &&
        d.status !== 'NOT_FOUND_IN_SHOPIFY'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.sku.toLowerCase().includes(q) ||
        d.barcode.toLowerCase().includes(q) ||
        d.brand.toLowerCase().includes(q)
      );
    });
  }, [discrepancies, auditFilter, auditSearch]);

  return (
    <Shell
      title="System Settings & Store Profile"
      subtitle="Company identity, AI & SMTP executive reports, and Shopify live inventory reconciliation"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* Top Action & Navigation Header */}
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 shadow-2xs min-w-0">
          <div className="flex items-center flex-wrap gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab('PROFILE')}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                activeTab === 'PROFILE'
                  ? 'bg-[#0B1220] text-white shadow-xs'
                  : 'bg-[#F8FAFC] text-slate-700 hover:bg-slate-200/70 border border-[#E2E8F0]'
              }`}
            >
              <Building size={13} />
              <span>Store Profile &amp; Hardware</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('AI_SMTP')}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                activeTab === 'AI_SMTP'
                  ? 'bg-[#0B1220] text-white shadow-xs'
                  : 'bg-[#F8FAFC] text-slate-700 hover:bg-slate-200/70 border border-[#E2E8F0]'
              }`}
            >
              <Mail size={13} />
              <span>AI, SMTP &amp; Operational Config</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('SHOPIFY_AUDIT')}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                activeTab === 'SHOPIFY_AUDIT'
                  ? 'bg-[#0B1220] text-white shadow-xs'
                  : 'bg-[#F8FAFC] text-slate-700 hover:bg-slate-200/70 border border-[#E2E8F0]'
              }`}
            >
              <RefreshCw size={13} />
              <span>Shopify Inventory Audit</span>
              {auditKpis.mismatch > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-mono">
                  {auditKpis.mismatch}
                </span>
              )}
            </button>
          </div>

          {activeTab !== 'SHOPIFY_AUDIT' && (
            <div className="flex items-center flex-wrap gap-2 shrink-0 justify-start lg:justify-end">
              <button
                type="button"
                onClick={loadSettings}
                disabled={loading || saving}
                className="flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#F8FAFC] hover:bg-slate-100 hover:text-[#0B1220] rounded-lg transition border border-[#E2E8F0] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw size={12} className={loading ? 'animate-spin' : ''} />
                <span>Reload</span>
              </button>

              <button
                type="button"
                onClick={() => handleSave()}
                disabled={saving}
                className="min-h-[36px] px-4 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-bold hover:bg-[#1E40AF] transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs min-w-[130px]"
              >
                {saving ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <Morph
                    active={saved}
                    off={
                      <span className="flex items-center gap-1.5">
                        <Save size={13} />
                        <span>Save Settings</span>
                      </span>
                    }
                    on={
                      <span className="flex items-center gap-1.5 text-emerald-200 font-medium">
                        <Check size={13} />
                        <span>Saved!</span>
                      </span>
                    }
                  />
                )}
              </button>
            </div>
          )}
        </div>

        {statusBanner && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center gap-2 ${
              statusBanner.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {statusBanner.ok ? <Check size={14} /> : <AlertTriangle size={14} />}
            <span>{statusBanner.text}</span>
          </div>
        )}

        {/* TAB 1: Company Legal Profile & Hardware */}
        {activeTab === 'PROFILE' && (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <Building size={14} className="text-[#1D4ED8] shrink-0" />
                  <h3 className="font-bold text-xs text-[#0B1220] truncate">
                    Company Legal Registration &amp; Receipt Header
                  </h3>
                </div>
                <span className="text-[10px] font-mono font-bold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] px-2 py-0.5 rounded uppercase tracking-wider shrink-0">
                  MOCI Registered
                </span>
              </div>

              <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Company Name (English)
                  </label>
                  <input
                    type="text"
                    value={company.nameEn}
                    onChange={(e) => setCompany({ ...company, nameEn: e.target.value })}
                    placeholder="EyeNova Optical Trading"
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Company Name (Arabic)
                  </label>
                  <input
                    type="text"
                    value={company.nameAr}
                    onChange={(e) => setCompany({ ...company, nameAr: e.target.value })}
                    placeholder="آي نوفا للتجارة البصرية"
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] text-right focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Qatar CR Number</label>
                  <input
                    type="text"
                    value={company.crNumber}
                    onChange={(e) => setCompany({ ...company, crNumber: e.target.value })}
                    placeholder="e.g. 182940"
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs font-mono text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Website</label>
                  <input
                    type="text"
                    value={company.website}
                    onChange={(e) => setCompany({ ...company, website: e.target.value })}
                    placeholder="eyenova.com.qa"
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs font-mono text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-slate-700 font-semibold mb-1">
                    Store Address (English)
                  </label>
                  <input
                    type="text"
                    value={company.addressEn}
                    onChange={(e) => setCompany({ ...company, addressEn: e.target.value })}
                    placeholder="02 Mall, 79 Street 773, Al Kheesa, Doha, Qatar"
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Official Phone</label>
                  <input
                    type="text"
                    value={company.phone}
                    onChange={(e) => setCompany({ ...company, phone: e.target.value })}
                    placeholder="+974 6633 7371"
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs font-mono text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Official Email</label>
                  <input
                    type="email"
                    value={company.email}
                    onChange={(e) => setCompany({ ...company, email: e.target.value })}
                    placeholder="info@eyenova.qa"
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-slate-700 font-semibold mb-1">
                    Receipt &amp; Invoice Footer Note
                  </label>
                  <input
                    type="text"
                    value={company.invoiceFooter}
                    onChange={(e) => setCompany({ ...company, invoiceFooter: e.target.value })}
                    placeholder="Thank you for choosing EyeNova Optical Trading · Exchanges within 7 days with original box."
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg text-[16px] sm:text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>
              </div>
            </div>

            {/* POS Hardware & Protocols Configuration */}
            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <Printer size={14} className="text-[#1D4ED8] shrink-0" />
                  <h3 className="font-bold text-xs text-[#0B1220] truncate">
                    POS Hardware &amp; Thermal Roll Configuration
                  </h3>
                </div>
                <span className="text-[10px] font-mono font-semibold text-slate-600 bg-slate-100 border border-[#E2E8F0] px-2 py-0.5 rounded uppercase tracking-wider shrink-0">
                  Hardware
                </span>
              </div>

              <div className="p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-[#0B1220] block">
                      Thermal Receipt Roll Format
                    </span>
                    <span className="text-[11px] text-slate-500 block font-mono">
                      ESC/POS 80mm continuous thermal paper (264px viewport)
                    </span>
                  </div>
                  <span className="bg-white text-[#0B1220] border border-[#E2E8F0] text-[10px] font-mono font-semibold px-2 py-0.5 rounded uppercase shrink-0">
                    80mm Active
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-[#0B1220] block">
                      A4 Tax Invoice, Rx Card &amp; RTV Debit Note PDFs
                    </span>
                    <span className="text-[11px] text-slate-500 block font-mono">
                      Vector jsPDF generation with bilingual QR code, CR/VAT &amp; Optical Rx card
                    </span>
                  </div>
                  <span className="bg-white text-[#0B1220] border border-[#E2E8F0] text-[10px] font-mono font-semibold px-2 py-0.5 rounded uppercase shrink-0">
                    PDF Enabled
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-[#0B1220] block">
                      ECR Bank Card Terminal Mode
                    </span>
                    <span className="text-[11px] text-slate-500 block font-mono">
                      One-click terminal confirmation with auth code (QNB, CBQ, Doha Bank, PAX)
                    </span>
                  </div>
                  <span className="bg-[#1D4ED8] text-white text-[10px] font-mono font-semibold px-2 py-0.5 rounded uppercase shrink-0">
                    1-Click Active
                  </span>
                </div>
              </div>
            </div>
          </form>
        )}

        {/* TAB 2: AI Advisor, SMTP Email Reports & Operational Settings */}
        {activeTab === 'AI_SMTP' && (
          <div className="space-y-4">
            {/* Gemini AI Advisor Card */}
            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bot size={14} className="text-[#1D4ED8]" />
                  <h3 className="font-bold text-xs text-[#0B1220]">
                    Gemini AI Commercial Advisor &amp; Invoice OCR Configuration
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleTestAi}
                  disabled={testingAi}
                  className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
                >
                  {testingAi ? <Loader2 size={12} className="animate-spin" /> : <Bot size={12} />}
                  <span>Test AI Connection</span>
                </button>
              </div>
              <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Gemini API Key</label>
                  <input
                    type="password"
                    value={systemSettings.geminiApiKey}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, geminiApiKey: e.target.value })
                    }
                    placeholder="AIzaSy..."
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">AI Model Name</label>
                  <select
                    value={systemSettings.aiModelName}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, aiModelName: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                  >
                    <option value="gemini-2.5-flash">gemini-2.5-flash (Recommended)</option>
                    <option value="gemini-flash-latest">gemini-flash-latest</option>
                    <option value="gemini-flash-lite-latest">gemini-flash-lite-latest</option>
                    <option value="gemini-2.0-flash">gemini-2.0-flash</option>
                  </select>
                </div>
                {aiTestResult && (
                  <div
                    className={`md:col-span-2 p-2.5 rounded-lg border text-xs ${
                      aiTestResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {aiTestResult.text}
                  </div>
                )}
              </div>
            </div>

            {/* SMTP & Executive Email Reports Card */}
            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Mail size={14} className="text-[#1D4ED8]" />
                  <h3 className="font-bold text-xs text-[#0B1220]">
                    SMTP Server &amp; Executive Email Reports
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => dispatchEmailAction('TEST')}
                    disabled={testingEmail || sendingReportNow}
                    className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-100 text-[#0B1220] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {testingEmail ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                    <span>Send Test Email</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchEmailAction('SEND_REPORT')}
                    disabled={testingEmail || sendingReportNow}
                    className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {sendingReportNow ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Mail size={12} />
                    )}
                    <span>Email Today&apos;s P&amp;L Report Now</span>
                  </button>
                </div>
              </div>

              <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">SMTP Host</label>
                  <input
                    type="text"
                    value={systemSettings.smtpHost}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, smtpHost: e.target.value })
                    }
                    placeholder="smtp.zoho.com"
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">SMTP Port</label>
                  <input
                    type="number"
                    value={systemSettings.smtpPort}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, smtpPort: e.target.value })
                    }
                    placeholder="587"
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={systemSettings.smtpSsl === 'true'}
                      onChange={(e) =>
                        setSystemSettings({
                          ...systemSettings,
                          smtpSsl: e.target.checked ? 'true' : 'false',
                        })
                      }
                      className="rounded border-[#E2E8F0] accent-[#1D4ED8]"
                    />
                    <span>Enable SSL / TLS Encryption</span>
                  </label>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">SMTP Username</label>
                  <input
                    type="text"
                    value={systemSettings.smtpUser}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, smtpUser: e.target.value })
                    }
                    placeholder="admin@eyenova.com.qa"
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">SMTP Password</label>
                  <input
                    type="password"
                    value={systemSettings.smtpPass}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, smtpPass: e.target.value })
                    }
                    placeholder="App password"
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">From Email</label>
                  <input
                    type="email"
                    value={systemSettings.smtpFrom}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, smtpFrom: e.target.value })
                    }
                    placeholder="admin@eyenova.com.qa"
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-slate-700 font-semibold mb-1">
                    Executive Report Recipients (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={systemSettings.reportEmailRecipients}
                    onChange={(e) =>
                      setSystemSettings({
                        ...systemSettings,
                        reportEmailRecipients: e.target.value,
                      })
                    }
                    placeholder="admin@eyenova.com.qa"
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Daily Schedule Time (Qatar)
                  </label>
                  <input
                    type="text"
                    value={systemSettings.dailyReportTimeQatar}
                    onChange={(e) =>
                      setSystemSettings({
                        ...systemSettings,
                        dailyReportTimeQatar: e.target.value,
                      })
                    }
                    placeholder="23:00"
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>

                <div className="md:col-span-3 flex flex-wrap gap-4 pt-1">
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={systemSettings.enableDailyEmailReport === 'true'}
                      onChange={(e) =>
                        setSystemSettings({
                          ...systemSettings,
                          enableDailyEmailReport: e.target.checked ? 'true' : 'false',
                        })
                      }
                      className="accent-[#1D4ED8]"
                    />
                    <span>Enable Daily EOD Report</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={systemSettings.enableWeeklyEmailReport === 'true'}
                      onChange={(e) =>
                        setSystemSettings({
                          ...systemSettings,
                          enableWeeklyEmailReport: e.target.checked ? 'true' : 'false',
                        })
                      }
                      className="accent-[#1D4ED8]"
                    />
                    <span>Enable Weekly Report (Friday)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={systemSettings.enableMonthlyEmailReport === 'true'}
                      onChange={(e) =>
                        setSystemSettings({
                          ...systemSettings,
                          enableMonthlyEmailReport: e.target.checked ? 'true' : 'false',
                        })
                      }
                      className="accent-[#1D4ED8]"
                    />
                    <span>Enable Monthly Closing Report</span>
                  </label>
                </div>

                {emailTestResult && (
                  <div
                    className={`md:col-span-3 p-2.5 rounded-lg border text-xs ${
                      emailTestResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {emailTestResult.text}
                  </div>
                )}
              </div>
            </div>

            {/* Operational Security & Channel Commission Defaults */}
            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center gap-2">
                <Sliders size={14} className="text-[#1D4ED8]" />
                <h3 className="font-bold text-xs text-[#0B1220]">
                  Security Auto-Lock &amp; Aggregator Commission Defaults
                </h3>
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Station Auto-Lock
                  </label>
                  <select
                    value={systemSettings.autoLockMinutes}
                    onChange={(e) =>
                      setSystemSettings({ ...systemSettings, autoLockMinutes: e.target.value })
                    }
                    className="w-full min-h-[38px] px-2.5 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  >
                    <option value="0">Never Lock</option>
                    <option value="5">5 Minutes</option>
                    <option value="15">15 Minutes</option>
                    <option value="30">30 Minutes</option>
                    <option value="60">60 Minutes (Default)</option>
                    <option value="120">2 Hours</option>
                    <option value="240">4 Hours</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Talabat Comm %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={systemSettings.talabatCommissionPercent}
                    onChange={(e) =>
                      setSystemSettings({
                        ...systemSettings,
                        talabatCommissionPercent: e.target.value,
                      })
                    }
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Snoonu Comm %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={systemSettings.snoonuCommissionPercent}
                    onChange={(e) =>
                      setSystemSettings({
                        ...systemSettings,
                        snoonuCommissionPercent: e.target.value,
                      })
                    }
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Rafeeq Comm %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={systemSettings.rafeeqCommissionPercent}
                    onChange={(e) =>
                      setSystemSettings({
                        ...systemSettings,
                        rafeeqCommissionPercent: e.target.value,
                      })
                    }
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Default Delivery Fee
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={systemSettings.defaultDeliveryFeeQar}
                    onChange={(e) =>
                      setSystemSettings({
                        ...systemSettings,
                        defaultDeliveryFeeQar: e.target.value,
                      })
                    }
                    className="w-full min-h-[38px] px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0B1220] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Shopify Live Inventory Audit & Sync */}
        {activeTab === 'SHOPIFY_AUDIT' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <KpiCard label="Audited Products" value={auditKpis.total} tone="cobalt" icon={<RefreshCw size={15} />} />
              <KpiCard label="Matched" value={auditKpis.match} tone="emerald" icon={<ShieldCheck size={15} />} />
              <KpiCard
                label="Stock Mismatches"
                value={auditKpis.mismatch}
                tone={auditKpis.mismatch > 0 ? 'rose' : 'default'}
                icon={<AlertTriangle size={15} />}
              />
              <KpiCard
                label="Unlinked to Shopify"
                value={auditKpis.unlinked}
                tone={auditKpis.unlinked > 0 ? 'amber' : 'default'}
                icon={<AlertTriangle size={15} />}
              />
            </div>

            <div className="bg-white rounded-xl border border-[#E2E8F0] p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={runShopifyAudit}
                  disabled={scanningAudit}
                  className="min-h-[36px] px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
                >
                  {scanningAudit ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  <span>{scanningAudit ? 'Scanning Catalog...' : 'Run Live Shopify Audit'}</span>
                </button>

                {auditKpis.mismatch > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      syncDiscrepancyItems(
                        discrepancies.filter(
                          (d) =>
                            (d.status === 'MISMATCH_OVER' || d.status === 'MISMATCH_UNDER') &&
                            d.variants.length > 0
                        )
                      )
                    }
                    disabled={syncingAudit}
                    className="min-h-[36px] px-3.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {syncingAudit ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Check size={13} />
                    )}
                    <span>Sync All {auditKpis.mismatch} Mismatches to Shopify</span>
                  </button>
                )}

                {discrepancies.length > 0 && (
                  <button
                    type="button"
                    onClick={exportAuditCsv}
                    className="min-h-[36px] px-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-slate-100 text-[#0B1220] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download size={13} />
                    <span>Export CSV</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter title, SKU, brand..."
                  className="min-h-[34px] px-3 py-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-xs text-[#0B1220] placeholder:text-slate-400 focus:outline-none focus:border-[#1D4ED8] focus:bg-white"
                />
                {(['ALL', 'MISMATCHES', 'MATCH', 'UNLINKED'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setAuditFilter(f)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold cursor-pointer border transition ${
                      auditFilter === f
                        ? 'bg-[#0B1220] text-white border-[#0B1220]'
                        : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {auditStatusMsg && (
              <div
                className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                  auditStatusMsg.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                {auditStatusMsg.text}
              </div>
            )}

            <div className="bg-white rounded-xl border border-[#E2E8F0] overflow-hidden shadow-2xs">
              {discrepancies.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Click <b>Run Live Shopify Audit</b> above to compare your active database batches
                  against live Shopify storefront variant quantities.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[10px] font-mono uppercase text-slate-600">
                        <th className="py-2.5 px-3">Product &amp; SKU</th>
                        <th className="py-2.5 px-3">Brand</th>
                        <th className="py-2.5 px-3 text-right">POS Stock</th>
                        <th className="py-2.5 px-3 text-right">Shopify</th>
                        <th className="py-2.5 px-3 text-right">Diff</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDiscrepancies.map((d) => {
                        const isMismatch =
                          d.status === 'MISMATCH_OVER' || d.status === 'MISMATCH_UNDER';
                        const isExpanded = expandedProductId === d.productId;
                        return (
                          <React.Fragment key={d.productId}>
                            <tr
                              onClick={() =>
                                setExpandedProductId(isExpanded ? null : d.productId)
                              }
                              className="hover:bg-[#EFF6FF]/65 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-3">
                                <div className="font-semibold text-[#0B1220]">{d.title}</div>
                                <div className="text-[10px] font-mono text-slate-400">
                                  SKU: {d.sku}
                                  {d.variants.length > 0 ? ` · ${d.variants.length} variants` : ''}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-slate-600">{d.brand || '—'}</td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0B1220] tabular-nums">
                                {d.supabaseStock}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-slate-700 tabular-nums">
                                {d.shopifyStock}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                                  d.difference === 0
                                    ? 'text-slate-400'
                                    : d.difference > 0
                                    ? 'text-amber-700'
                                    : 'text-rose-700'
                                }`}
                              >
                                {d.difference > 0 ? `+${d.difference}` : d.difference}
                              </td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`inline-block px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                                    d.status === 'MATCH'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : isMismatch
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  {d.status.replace(/_/g, ' ')}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {isMismatch && d.variants.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={syncingProductId === d.productId || syncingAudit}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      syncDiscrepancyItems([d]);
                                    }}
                                    className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    {syncingProductId === d.productId ? 'Syncing...' : 'Sync POS → Shopify'}
                                  </button>
                                )}
                              </td>
                            </tr>
                            {isExpanded && d.variants.length > 0 && (
                              <tr className="bg-[#F8FAFC]">
                                <td colSpan={7} className="px-4 py-2.5">
                                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-1.5">
                                    {d.variants.map((v) => (
                                      <div
                                        key={v.variantId}
                                        className={`px-2 py-1 rounded border font-mono text-[10px] flex items-center justify-between ${
                                          v.diff === 0
                                            ? 'bg-white border-[#E2E8F0] text-slate-600'
                                            : 'bg-rose-50 border-rose-200 text-rose-800 font-semibold'
                                        }`}
                                      >
                                        <span>{v.powerOrTitle}</span>
                                        <span>
                                          {v.supabaseQty}/{v.shopifyQty}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Shell>
  );
}
