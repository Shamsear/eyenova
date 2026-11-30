'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/layout/shell';
import { formatQar } from '@/lib/utils';
import { KpiCard } from '@/components/ui/kpi-card';
import {
  TrendingUp,
  AlertTriangle,
  ShoppingCart,
  PackageCheck,
  Loader2,
  Bot,
  Send,
  Mail,
  RefreshCw,
  Sparkles,
  Wallet,
  Receipt,
} from 'lucide-react';

interface ExpiringBatch {
  id: string;
  batchNumber: string;
  productName: string;
  brand: string;
  power: string;
  quantity: number;
  expiryDate: string;
  daysUntilExpiry: number;
}

interface LowStockItem {
  id: string;
  title: string;
  sku: string;
  brand: string;
  stockQuantity: number;
  suggestedReorder: number;
}

interface AdvisorData {
  rangeLabel: string;
  summary: {
    ordersCount: number;
    revenue: number;
    cogs: number;
    commissions: number;
    grossProfit: number;
    grossMargin: number;
    totalOpex: number;
    netProfit: number;
    netMargin: number;
    avgBasket: number;
    posRevenue: number;
    onlineRevenue: number;
  };
  categoryBreakdown: {
    category: string;
    units: number;
    revenue: number;
    profit: number;
    marginPercent: number;
  }[];
  topProducts: { name: string; qty: number; revenue: number; profit: number }[];
  insights: {
    expiringBatches: ExpiringBatch[];
    lowStockSuggestions: LowStockItem[];
    healthyStockCount: number;
  };
  aiBriefing: string;
  aiSource: string;
}

interface ChatMessage {
  role: 'USER' | 'ASSISTANT';
  content: string;
  timestamp: string;
}

const PERIODS = [
  { id: 'TODAY', label: 'Today' },
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
  { id: 'LAST_14_DAYS', label: 'Last 14 Days' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'LAST_MONTH', label: 'Last Month' },
  { id: 'THIS_YEAR', label: 'This Year' },
];

const QUICK_ASKS = [
  'How can we boost AOV above 230 QAR?',
  'Check net margin & OPEX health',
  'Which lens powers & SKUs need immediate reorder?',
  'WhatsApp customer reorder strategy',
];

export default function AdvisorPage() {
  const [preset, setPreset] = useState('LAST_14_DAYS');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AdvisorData | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [statusBanner, setStatusBanner] = useState('');

  const loadAdvisor = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/advisor?preset=${encodeURIComponent(preset)}`);
      const json = await res.json();
      if (json.summary) setData(json);
    } catch (err) {
      console.error('Failed to load advisor insights:', err);
    } finally {
      setLoading(false);
    }
  }, [preset]);

  useEffect(() => {
    loadAdvisor();
  }, [loadAdvisor]);

  const askCopilot = async (textToAsk?: string) => {
    const q = (textToAsk ?? question).trim();
    if (!q || asking) return;
    if (!textToAsk) setQuestion('');

    const nowTime = new Date().toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Qatar',
      hour: '2-digit',
      minute: '2-digit',
    });
    setChatHistory((prev) => [...prev, { role: 'USER', content: q, timestamp: nowTime }]);
    setAsking(true);

    try {
      const res = await fetch('/api/advisor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, preset }),
      });
      const json = await res.json();
      setChatHistory((prev) => [
        ...prev,
        {
          role: 'ASSISTANT',
          content: json.answer || json.error || 'No response received.',
          timestamp: nowTime,
        },
      ]);
    } catch {
      setChatHistory((prev) => [
        ...prev,
        { role: 'ASSISTANT', content: 'Network error reaching advisor.', timestamp: nowTime },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleEmailReport = async () => {
    if (!data) return;
    setEmailing(true);
    setStatusBanner('');
    try {
      const res = await fetch('/api/reports/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SEND_REPORT',
          preset,
          aiInsights: data.aiBriefing,
        }),
      });
      const json = await res.json();
      setStatusBanner(json.message || json.error || 'Email dispatched.');
    } catch {
      setStatusBanner('Failed to send report email.');
    } finally {
      setEmailing(false);
    }
  };

  const sum = data?.summary;
  const expiringBatches = data?.insights?.expiringBatches || [];
  const lowStockSuggestions = data?.insights?.lowStockSuggestions || [];

  return (
    <Shell
      title="AI Commercial Advisor & Executive Intelligence"
      subtitle="Live Gemini retail briefing, financial margins, interactive Q&A copilot & stock mitigations"
    >
      <div className="flex-1 min-h-0 p-3 sm:p-5 overflow-y-auto space-y-4 bg-stone-100/60 pb-8">
        {/* Controls Toolbar */}
        <div className="p-3 bg-white border border-stone-200 rounded-xl flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`min-h-[30px] px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  preset === p.id
                    ? 'bg-teal-700 text-white'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-stone-500 hidden sm:inline">
              {data?.insights?.healthyStockCount || 0} Stable SKUs
            </span>
            <button
              type="button"
              onClick={handleEmailReport}
              disabled={emailing || !data}
              className="min-h-[34px] px-3 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-700 hover:bg-stone-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {emailing ? <Loader2 size={12} className="animate-spin" /> : <Mail size={12} />}
              <span>Email Executive Report</span>
            </button>
            <button
              type="button"
              onClick={loadAdvisor}
              disabled={loading}
              className="min-h-[34px] px-3 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              <span>Analyze Store Performance</span>
            </button>
          </div>
        </div>

        {statusBanner && (
          <div className="p-2.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 text-xs font-mono">
            {statusBanner}
          </div>
        )}

        {/* 4 Financial KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <KpiCard
            label={`Paid Revenue (${data?.rangeLabel || ''})`}
            value={formatQar(sum?.revenue || 0)}
            sublabel={`POS: ${formatQar(sum?.posRevenue || 0)} | Online: ${formatQar(sum?.onlineRevenue || 0)}`}
            tone="teal"
            icon={<Wallet size={15} />}
          />
          <KpiCard
            label="Trading Gross Profit"
            value={formatQar(sum?.grossProfit || 0)}
            sublabel={`Gross Margin: ${(sum?.grossMargin || 0).toFixed(1)}%`}
            tone="emerald"
            icon={<TrendingUp size={15} />}
          />
          <KpiCard
            label="Net Operating Profit"
            value={formatQar(sum?.netProfit || 0)}
            sublabel={`After OPEX: -${formatQar(sum?.totalOpex || 0)} (${(sum?.netMargin || 0).toFixed(1)}%)`}
            tone={(sum?.netProfit || 0) >= 0 ? 'emerald' : 'rose'}
            icon={<Sparkles size={15} />}
          />
          <KpiCard
            label="Avg Basket (AOV)"
            value={formatQar(sum?.avgBasket || 0)}
            sublabel={`${sum?.ordersCount || 0} completed orders`}
            icon={<Receipt size={15} />}
          />
        </div>

        {/* AI Briefing & Copilot Chat */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Executive Briefing + Category Velocity */}
          <div className="space-y-4">
            <div className="bg-white p-4 rounded-xl border border-stone-200 space-y-2.5">
              <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                <div className="flex items-center gap-1.5 font-semibold text-xs text-stone-900">
                  <Sparkles size={14} className="text-teal-700" />
                  <span>Executive Commercial Briefing</span>
                </div>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                  {data?.aiSource || 'LIVE'}
                </span>
              </div>
              {loading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-stone-500 font-mono">
                  <Loader2 size={14} className="animate-spin text-teal-700" />
                  <span>Generating executive briefing...</span>
                </div>
              ) : (
                <div className="text-xs text-stone-700 whitespace-pre-line leading-relaxed">
                  {data?.aiBriefing || 'No insights available.'}
                </div>
              )}
            </div>

            <div className="bg-white p-4 rounded-xl border border-stone-200 space-y-2.5">
              <h3 className="text-xs font-semibold text-stone-900 border-b border-stone-200 pb-1.5">
                Category Margin Velocity
              </h3>
              <div className="space-y-2 text-xs">
                {(data?.categoryBreakdown || []).length === 0 ? (
                  <p className="text-stone-400 text-center py-4">No category sales in period.</p>
                ) : (
                  data!.categoryBreakdown.map((c) => (
                    <div
                      key={c.category}
                      className="flex items-center justify-between p-2 rounded-lg bg-stone-50 border border-stone-200"
                    >
                      <div>
                        <div className="font-semibold text-stone-900">{c.category}</div>
                        <div className="text-[10px] font-mono text-stone-500">{c.units} pcs sold</div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="font-bold text-stone-900">{formatQar(c.revenue)}</div>
                        <div className="text-[10px] text-emerald-700">
                          Profit: {formatQar(c.profit)} ({c.marginPercent.toFixed(1)}%)
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Interactive Copilot Chat */}
          <div className="bg-white p-4 rounded-xl border border-stone-200 flex flex-col justify-between min-h-[380px]">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                <div className="flex items-center gap-1.5 font-semibold text-xs text-stone-900">
                  <Bot size={15} className="text-teal-700" />
                  <span>Ask EyeNova Retail Copilot</span>
                </div>
                <span className="text-[10px] font-mono text-stone-400">Live Context Attached</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_ASKS.map((qa) => (
                  <button
                    key={qa}
                    type="button"
                    onClick={() => askCopilot(qa)}
                    disabled={asking}
                    className="px-2 py-1 rounded-md bg-stone-100 hover:bg-teal-50 hover:text-teal-800 border border-stone-200 text-[11px] font-medium text-stone-700 cursor-pointer"
                  >
                    {qa}
                  </button>
                ))}
              </div>

              <div className="h-60 overflow-y-auto space-y-2 p-2.5 bg-stone-50 rounded-lg border border-stone-200 text-xs">
                {chatHistory.length === 0 ? (
                  <p className="text-stone-400 text-center py-12">
                    Ask a question about margins, AOV growth, supplier reorders, or expiring stock.
                  </p>
                ) : (
                  chatHistory.map((m, idx) => (
                    <div
                      key={idx}
                      className={`p-2.5 rounded-lg whitespace-pre-line ${
                        m.role === 'USER'
                          ? 'bg-teal-700 text-white ml-8'
                          : 'bg-white border border-stone-200 text-stone-800 mr-6'
                      }`}
                    >
                      <div className="text-[9.5px] font-mono opacity-75 mb-0.5">
                        {m.role === 'USER' ? 'You' : 'EyeNova Copilot'} · {m.timestamp}
                      </div>
                      {m.content}
                    </div>
                  ))
                )}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                askCopilot();
              }}
              className="mt-3 flex items-center gap-2"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about sales velocity, margins, or inventory..."
                className="flex-1 min-h-[38px] px-3 text-xs border border-stone-200 rounded-lg bg-stone-50 focus:bg-white focus:outline-none focus:border-teal-600"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="min-h-[38px] px-3.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {asking ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                <span>Ask</span>
              </button>
            </form>
          </div>
        </div>

        {/* Bottom Alerts Row: Low Stock Reorder & FEFO Expiry */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          <div className="bg-white p-3.5 rounded-xl border border-stone-200 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-stone-200">
              <div className="flex items-center gap-1.5 text-stone-900 font-semibold text-xs">
                <TrendingUp size={14} className="text-teal-700" />
                <span>Reorder Suggestions ({lowStockSuggestions.length})</span>
              </div>
              <Link
                href="/purchases"
                className="min-h-[30px] px-2.5 rounded-md bg-teal-50 border border-teal-200 text-xs font-mono font-semibold text-teal-800 hover:bg-teal-100 flex items-center gap-1 transition"
              >
                <ShoppingCart size={12} />
                <span>Create PO</span>
              </Link>
            </div>
            {lowStockSuggestions.length === 0 ? (
              <p className="text-xs text-stone-400 py-3 text-center">
                All catalog items have healthy stock levels.
              </p>
            ) : (
              <div className="space-y-2">
                {lowStockSuggestions.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 bg-stone-50 rounded-lg border border-stone-200 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-stone-900 truncate">{item.title}</div>
                      <div className="text-[10px] text-stone-500 font-mono truncate">
                        {item.brand} • SKU: {item.sku}
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      <span className="font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-[11px] block tabular-nums">
                        {item.stockQuantity} in stock
                      </span>
                      <span className="text-[10px] text-teal-700 font-semibold mt-0.5 block tabular-nums">
                        +{item.suggestedReorder} pcs
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-stone-200 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-stone-200">
              <div className="flex items-center gap-1.5 text-stone-900 font-semibold text-xs">
                <AlertTriangle size={14} className="text-amber-600" />
                <span>FEFO Expiry Mitigation ({expiringBatches.length})</span>
              </div>
              <Link
                href="/batches"
                className="min-h-[30px] px-2.5 rounded-md bg-stone-100 border border-stone-200 text-xs font-mono font-semibold text-stone-700 hover:bg-stone-200 flex items-center gap-1 transition"
              >
                <PackageCheck size={12} />
                <span>View Batches</span>
              </Link>
            </div>
            {expiringBatches.length === 0 ? (
              <p className="text-xs text-stone-400 py-3 text-center">
                No active batches expiring within 180 days.
              </p>
            ) : (
              <div className="space-y-2">
                {expiringBatches.map((batch) => (
                  <div
                    key={batch.id}
                    className="p-2.5 bg-stone-50 rounded-lg border border-stone-200 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-stone-900 truncate">{batch.productName}</div>
                      <div className="text-[10px] text-stone-500 font-mono truncate">
                        Batch: {batch.batchNumber} • PWR: {batch.power} • Qty: {batch.quantity}
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      <span
                        className={`font-medium border px-1.5 py-0.5 rounded text-[11px] block tabular-nums ${
                          batch.daysUntilExpiry <= 0
                            ? 'text-rose-800 bg-rose-50 border-rose-200'
                            : batch.daysUntilExpiry <= 90
                            ? 'text-amber-800 bg-amber-50 border-amber-200'
                            : 'text-stone-900 bg-stone-100 border-stone-300'
                        }`}
                      >
                        Exp: {batch.expiryDate}
                      </span>
                      <span className="text-[10px] text-stone-500 mt-0.5 block tabular-nums">
                        {batch.daysUntilExpiry > 0 ? `${batch.daysUntilExpiry}d remaining` : 'Expired'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}
