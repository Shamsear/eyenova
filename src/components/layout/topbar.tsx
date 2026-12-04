'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { useSessionStore } from '@/stores/session-store';
import { usePosStore } from '@/stores/pos-store';
import { formatQar } from '@/lib/utils';
import { Store, Clock, Menu, Lock, Maximize2, Minimize2, Search } from 'lucide-react';
import { AnimatedQar } from '@/components/shared/animated-number';
import { Morph } from 'cube-motion/react';

interface TopbarProps {
  title: string;
  subtitle?: string;
}

const emptySubscribe = () => () => {};

export function Topbar({ title, subtitle }: TopbarProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const {
    user,
    store,
    shift,
    setShift,
    toggleMobileMenu,
    setCommandPaletteOpen,
    lockStation,
    isStaff,
    isAdmin,
    canUseShift,
    isFullscreen,
    toggleFullscreen,
  } = useSessionStore();
  const { setShiftModalOpen } = usePosStore();
  const [timeStr, setTimeStr] = useState<string>('');

  useEffect(() => {
    function updateClock() {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString('en-US', {
          timeZone: 'Asia/Qatar',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
      );
    }
    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!canUseShift() || !user?.fullName) {
      setShift(null);
      return;
    }
    async function initShift() {
      try {
        const storeId = store?.id || 'STORE-MAIN';
        const res = await fetch(
          `/api/shifts?storeId=${encodeURIComponent(storeId)}&cashierName=${encodeURIComponent(user?.fullName || '')}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data.shift && data.shift.status === 'OPEN') {
          const expected =
            Number(data.shift.openingFloat || 0) +
            Number(data.shift.cashSales || 0) +
            Number(data.shift.splitCashSales || 0) +
            Number(data.shift.cashIn || 0) -
            Number(data.shift.pettyCashOut || 0) -
            Number(data.shift.cashRefunds || 0);

          setShift({
            id: data.shift.id,
            userId: user?.id || data.shift.cashierName || 'USR-STAFF',
            userName: data.shift.cashierName || user?.fullName || 'Cashier',
            storeId: data.shift.storeId || storeId,
            storeName: store?.name || 'EyeNova Optical',
            openedAt: data.shift.openedAt,
            openingCash: Number(data.shift.openingFloat || 0),
            expectedClosingCash: expected,
            cashSalesAmount: Number(data.shift.cashSales || 0),
            splitCashSalesAmount: Number(data.shift.splitCashSales || 0),
            cardSalesAmount: Number(data.shift.cardSales || 0),
            fawranSalesAmount: Number(data.shift.fawranSales || 0),
            cashInAmount: Number(data.shift.cashIn || 0),
            pettyCashOutAmount: Number(data.shift.pettyCashOut || 0),
            totalSalesAmount:
              Number(data.shift.cashSales || 0) +
              Number(data.shift.splitCashSales || 0) +
              Number(data.shift.cardSales || 0) +
              Number(data.shift.fawranSales || 0),
            status: 'OPEN',
          });
        } else {
          setShift(null);
          if (isStaff() && !isAdmin()) {
            setShiftModalOpen(true);
          }
        }
      } catch {
        // silent fallback
      }
    }
    initShift();
  }, [store?.id, store?.name, user?.id, user?.fullName, setShift, canUseShift, isStaff, isAdmin, setShiftModalOpen]);

  const currentUser = mounted ? user : null;
  const currentStore = mounted ? store : null;
  const currentShift = mounted ? shift : null;
  const showShiftBadge = mounted && canUseShift();

  return (
    <header className="h-12 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md flex items-center justify-between px-3 sm:px-4 gap-2.5 select-none shrink-0 z-20">
      {/* Left: Mobile Menu Toggle + Page Title */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={toggleMobileMenu}
          aria-label="Toggle Navigation Menu"
          className="md:hidden w-9 h-9 rounded-lg bg-[#F8FAFC] hover:bg-slate-100 border border-[#E2E8F0] flex items-center justify-center text-[#0B1220] transition shrink-0 cursor-pointer"
        >
          <Menu size={17} />
        </button>

        <div className="flex items-baseline gap-2 min-w-0">
          <h1 className="font-semibold text-[#0B1220] text-sm tracking-tight truncate whitespace-nowrap">
            {title}
          </h1>
          {subtitle && (
            <span className="text-[11px] text-slate-500 hidden xl:inline truncate whitespace-nowrap">
              — {subtitle}
            </span>
          )}
        </div>
      </div>

      {/* Right Utility Strip */}
      <div className="flex items-center gap-1.5 sm:gap-2 text-xs shrink-0">
        {/* Quick Jump Command Palette Trigger (Ctrl+K) */}
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title="Quick Jump (Ctrl+K)"
          aria-label="Quick navigation command palette"
          className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#BFDBFE] text-slate-600 hover:text-[#1D4ED8] flex items-center gap-1.5 transition cursor-pointer shrink-0"
        >
          <Search size={13} className="text-[#1D4ED8]" />
          <span className="hidden sm:inline text-[11px] font-medium">Jump</span>
          <span className="hidden xl:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-slate-400">
            Ctrl+K
          </span>
        </button>

        {/* Clock */}
        <div className="hidden xl:flex items-center gap-1 text-[11px] font-mono text-slate-500 px-1.5 tabular-nums">
          <Clock size={12} className="text-slate-400" />
          <span>{timeStr}</span>
        </div>

        {/* Shift Drawer Balance Button */}
        {showShiftBadge && (
          <button
            type="button"
            onClick={() => setShiftModalOpen(true)}
            title={
              currentShift
                ? `Shift Open (Expected Cash: ${formatQar(currentShift.expectedClosingCash)}). Click to reconcile or close.`
                : 'Shift Closed. Click to declare opening float.'
            }
            className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg border text-[11px] font-mono tabular-nums whitespace-nowrap transition cursor-pointer ${
              currentShift
                ? 'bg-[#ECFDF5] hover:bg-emerald-100/70 border-[#A7F3D0] text-[#065F46] font-medium'
                : 'bg-[#F8FAFC] hover:bg-slate-100 border-[#E2E8F0] text-slate-600'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                currentShift ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
              }`}
            />
            <span className="flex items-center gap-1">
              {currentShift ? (
                <>
                  <span className="hidden sm:inline">Shift:</span>
                  <AnimatedQar value={currentShift.expectedClosingCash} />
                </>
              ) : (
                'Shift Closed'
              )}
            </span>
          </button>
        )}

        {/* Store Badge */}
        {currentStore && (
          <div className="hidden lg:flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-slate-700 text-[11px] whitespace-nowrap">
            <Store size={12} className="text-slate-400 shrink-0" />
            <span className="truncate max-w-[120px] font-mono font-medium">
              {currentStore.code || currentStore.name}
            </span>
          </div>
        )}

        {/* User Account */}
        {currentUser && (
          <div className="hidden sm:flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0B1220] text-[11px] whitespace-nowrap font-medium">
            <span className="w-4.5 h-4.5 rounded bg-[#0B1220] text-white font-mono text-[9px] flex items-center justify-center font-semibold">
              {currentUser.initials || 'OP'}
            </span>
            <span className="truncate max-w-[95px]">{currentUser.fullName}</span>
          </div>
        )}

        {/* Fullscreen Toggle Button */}
        <button
          type="button"
          onClick={() => toggleFullscreen()}
          title={isFullscreen ? 'Exit Fullscreen (Esc / F11)' : 'Enter Fullscreen (F11)'}
          aria-label="Toggle fullscreen"
          className={`hidden sm:flex h-8 px-2.5 rounded-lg transition items-center gap-1 cursor-pointer shrink-0 border ${
            isFullscreen
              ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white hover:bg-[#1E40AF]'
              : 'border-transparent hover:bg-slate-100 text-slate-500 hover:text-[#0B1220]'
          }`}
        >
          <Morph
            active={isFullscreen}
            off={
              <span className="flex items-center gap-1">
                <Maximize2 size={12} />
                <span className="text-[11px] hidden lg:inline font-medium">Full</span>
              </span>
            }
            on={
              <span className="flex items-center gap-1">
                <Minimize2 size={12} />
                <span className="text-[11px] hidden lg:inline font-medium">Exit</span>
              </span>
            }
          />
        </button>

        {/* Lock Station Button */}
        <button
          type="button"
          onClick={() => lockStation('LOCK')}
          title="Lock Register"
          aria-label="Lock Register"
          className="h-8 px-2.5 rounded-lg hover:bg-rose-50 hover:text-rose-700 border border-transparent hover:border-rose-200 text-slate-500 transition flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Lock size={13} />
          <span className="text-[11px] hidden sm:inline font-medium">Lock</span>
        </button>
      </div>
    </header>
  );
}
