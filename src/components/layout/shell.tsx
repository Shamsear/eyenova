'use client';

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';
import { MobileBottomNav } from './mobile-bottom-nav';
import { CommandPalette } from './command-palette';
import { LoginOverlay } from '@/components/auth/login-overlay';
import { ShiftModal } from '@/components/pos/shift-modal';
import { useSessionStore } from '@/stores/session-store';
import { usePosStore } from '@/stores/pos-store';
import { useHotkeys } from '@/hooks/use-hotkeys';
import { ADMIN_ONLY_ROUTES } from '@/lib/navigation';
import { ShieldAlert, KeyRound, ShoppingCart, X } from 'lucide-react';
import { Rise } from 'cube-motion/react';

interface ShellProps {
  title: string;
  subtitle?: string;
  /** Lock outer workspace viewport without page vertical scroll (strictly for split-pane terminals like /pos). */
  lockViewport?: boolean;
  children: React.ReactNode;
}

const emptySubscribe = () => () => {};

export function Shell({ title, subtitle, lockViewport = false, children }: ShellProps) {
  const pathname = usePathname();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const {
    isLoggedIn,
    isStationLocked,
    user,
    shift,
    autoLockMinutes,
    setAutoLockMinutes,
    setUser,
    setStore,
    isAdmin,
    isStaff,
    lockStation,
    toggleCommandPalette,
    toggleFullscreen,
  } = useSessionStore();
  const { toast, hideToast, isTestMode, setShiftModalOpen } = usePosStore();
  const lastActivityRef = useRef<number>(Date.now());

  // Sync client session against server HttpOnly cookie on mount
  useEffect(() => {
    if (!mounted || !isLoggedIn || isStationLocked) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store' });
        if (cancelled) return;
        if (!res.ok) {
          lockStation('SESSION_EXPIRED');
          return;
        }
        const data = await res.json();
        if (data?.authenticated) {
          if (typeof data.autoLockMinutes === 'number') {
            setAutoLockMinutes(data.autoLockMinutes);
          }
          if (data.user) setUser(data.user);
          if (data.store) setStore(data.store);
        }
      } catch {
        // Ignore transient network check errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mounted, isLoggedIn, isStationLocked, lockStation, setAutoLockMinutes, setUser, setStore]);

  const unlocked = mounted && isLoggedIn && !isStationLocked;

  // Inactivity Auto-Lock timer matching POS MainWindow.xaml.cs
  useEffect(() => {
    if (!unlocked || autoLockMinutes <= 0) return;

    const resetTimer = () => {
      lastActivityRef.current = Date.now();
    };
    resetTimer();

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));

    const interval = setInterval(() => {
      const elapsedMs = Date.now() - lastActivityRef.current;
      if (elapsedMs >= autoLockMinutes * 60 * 1000) {
        lockStation('AUTO_LOCK');
      }
    }, 15000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
      clearInterval(interval);
    };
  }, [unlocked, autoLockMinutes, lockStation]);

  const isRestrictedRoute = ADMIN_ONLY_ROUTES.some(
    (route) => pathname === route || pathname?.startsWith(route + '/')
  );
  const userIsAdmin = mounted && user ? isAdmin() : true;
  const isBlocked = mounted && isRestrictedRoute && !userIsAdmin;

  // Global workspace navigation shortcuts (Ctrl+1..0, Ctrl+K, F11) across all routes
  useHotkeys({
    enabled: unlocked,
    enableNavigation: true,
    onCommandPalette: toggleCommandPalette,
    onF11: toggleFullscreen,
  });

  return (
    <div className="h-screen h-[100dvh] max-h-screen overflow-hidden bg-[#F5F7FA] flex text-[#0B1220] antialiased font-sans">
      {/* Obsidian-Navy Navigation Rail */}
      <Sidebar />

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col h-full max-h-screen overflow-hidden w-full min-w-0">
        <Topbar title={title} subtitle={subtitle} />

        <main
          className={`flex-1 min-h-0 flex flex-col bg-[#F5F7FA] relative ${
            lockViewport ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'
          }`}
        >
          {!mounted ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-400 gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0B1220] border border-[#1E293B] text-white flex items-center justify-center shadow-sm font-mono text-xs font-bold tracking-wider">
                EN
              </div>
              <div className="flex items-center gap-2 text-slate-500 text-xs font-mono">
                <div className="w-3.5 h-3.5 border-2 border-slate-300 border-t-[#1D4ED8] rounded-full animate-spin" />
                <span>Initializing EyeNova Workspace...</span>
              </div>
            </div>
          ) : isBlocked ? (
            <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
              <div className="bg-white rounded-2xl border border-[#E2E8F0] p-6 max-w-sm w-full text-center space-y-4 shadow-sm">
                <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 mx-auto">
                  <ShieldAlert size={24} />
                </div>

                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-[#0B1220]">
                    Administrator Access Required
                  </h2>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    This module is restricted to store administrators. Signed in as{' '}
                    <span className="font-semibold text-[#0B1220]">
                      {user?.fullName || 'Staff Cashier'}
                    </span>
                    .
                  </p>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => lockStation('LOCK')}
                    className="w-full sm:w-auto min-h-[40px] px-4 py-2 bg-[#0B1220] text-white rounded-xl text-xs font-semibold hover:bg-[#131C2E] transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <KeyRound size={13} />
                    <span>Switch Operator</span>
                  </button>

                  <Link
                    href="/pos"
                    className="w-full sm:w-auto min-h-[40px] px-4 py-2 border border-[#E2E8F0] text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ShoppingCart size={13} />
                    <span>Return to POS</span>
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            children
          )}

          {/* Mandatory Staff Shift Lock Overlay on POS route when staff has no open register shift */}
          {mounted &&
            unlocked &&
            !userIsAdmin &&
            isStaff() &&
            !shift &&
            !isTestMode &&
            (pathname === '/pos' || pathname === '/') && (
              <div className="absolute inset-0 z-30 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4">
                <div className="bg-white rounded-2xl border border-[#E2E8F0] shadow-2xl max-w-sm w-full p-6 text-center space-y-4">
                  <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 mx-auto">
                    <ShieldAlert size={24} />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-[#0B1220]">Register Shift Required</h2>
                    <p className="text-xs text-slate-500">
                      Staff operators must declare an opening cash drawer float before ringing up POS sales.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShiftModalOpen(true)}
                    className="w-full min-h-[44px] px-4 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl text-xs font-semibold transition cursor-pointer shadow-xs"
                  >
                    Declare Opening Float &amp; Open Shift
                  </button>
                </div>
              </div>
            )}
        </main>

        {/* Mobile Bottom Tab Bar (< 768px) */}
        <MobileBottomNav />
      </div>

      {/* Station Lock / Login Screen */}
      {mounted && (!isLoggedIn || isStationLocked) && <LoginOverlay />}

      {/* Ctrl+K Quick Navigation Palette */}
      {unlocked && <CommandPalette />}

      {/* Floating Toast Notification */}
      <Rise
        show={Boolean(toast && toast.visible)}
        className="fixed top-14 inset-x-3 sm:top-auto sm:left-auto sm:bottom-4 sm:right-4 z-50 flex items-center gap-2.5 bg-[#0B1220] text-white border border-[#1E293B] shadow-xl rounded-xl px-3.5 py-2.5 sm:max-w-sm"
      >
        {toast && (
          <>
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                toast.isSuccess ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            <div className="flex-1 min-w-0 text-xs">
              <span className="font-semibold text-white mr-1.5">{toast.title}:</span>
              <span className="text-slate-300">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={hideToast}
              aria-label="Dismiss notification"
              className="w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-[#1E293B] cursor-pointer shrink-0"
            >
              <X size={14} />
            </button>
          </>
        )}
      </Rise>

      {/* Persistent Global Register Shift Modal */}
      <ShiftModal />
    </div>
  );
}
