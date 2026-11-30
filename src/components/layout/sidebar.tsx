'use client';

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useSessionStore } from '@/stores/session-store';
import { navSections } from '@/lib/navigation';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Lock,
  X,
} from 'lucide-react';

const emptySubscribe = () => () => {};

export function Sidebar() {
  const pathname = usePathname();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const activeItemRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    if (activeItemRef.current) {
      activeItemRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'nearest',
      });
    }
  }, [pathname, mounted]);

  const {
    user,
    isAdmin,
    lockStation,
    isSidebarCollapsed,
    toggleSidebar,
    isFullscreen,
    toggleFullscreen,
    setFullscreen,
    isMobileMenuOpen,
    setMobileMenuOpen,
  } = useSessionStore();

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleFsChange = () => {
      const doc = document as Document & {
        webkitFullscreenElement?: Element;
        mozFullScreenElement?: Element;
        msFullscreenElement?: Element;
      };
      const activeFs = !!(
        doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement
      );
      setFullscreen(activeFs);
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    document.addEventListener('mozfullscreenchange', handleFsChange);
    document.addEventListener('MSFullscreenChange', handleFsChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      document.removeEventListener('mozfullscreenchange', handleFsChange);
      document.removeEventListener('MSFullscreenChange', handleFsChange);
    };
  }, [setFullscreen]);

  const userIsAdmin = mounted && user ? isAdmin() : true;
  const collapsed = mounted ? isSidebarCollapsed : false;
  const currentUser = mounted ? user : null;

  const visibleSections = navSections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.adminOnly || userIsAdmin),
    }))
    .filter((section) => section.items.length > 0);

  const isItemActive = (href: string) => {
    if (href === '/pos') {
      return pathname === '/pos' || pathname === '/';
    }
    return pathname === href || pathname?.startsWith(href + '/');
  };

  return (
    <>
      {/* Mobile Drawer Backdrop */}
      {isMobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 bg-[#070D19]/60 backdrop-blur-xs z-40 md:hidden animate-in fade-in duration-150"
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed top-0 left-0 bottom-0 z-50 md:static md:z-auto bg-[#0B1220] border-r border-[#1E293B] text-slate-200 flex flex-col shrink-0 transition-all duration-200 select-none ${
          isMobileMenuOpen
            ? 'translate-x-0 w-72 shadow-2xl'
            : '-translate-x-full md:translate-x-0 ' + (collapsed ? 'md:w-[60px]' : 'md:w-60')
        }`}
      >
        {/* Brand Header */}
        {collapsed && !isMobileMenuOpen ? (
          <div className="h-12 border-b border-[#1E293B] flex items-center justify-center px-1.5 shrink-0 bg-[#070D19]">
            <button
              type="button"
              onClick={toggleSidebar}
              title="EyeNova Optics (Click to expand rail)"
              aria-label="Expand Sidebar"
              className="w-9 h-9 rounded-xl bg-white/95 hover:bg-white p-1 flex items-center justify-center shrink-0 transition cursor-pointer relative group shadow-xs"
            >
              <Image
                src="/logo.png"
                alt="EyeNova Logo"
                width={22}
                height={22}
                className="object-contain transition-opacity duration-150 group-hover:opacity-15"
                style={{ width: 'auto', height: 'auto' }}
              />
              <ChevronRight
                size={15}
                className="absolute inset-0 m-auto text-[#1D4ED8] opacity-0 group-hover:opacity-100 transition-opacity duration-150"
              />
            </button>
          </div>
        ) : (
          <div className="h-12 border-b border-[#1E293B] flex items-center justify-between px-3 shrink-0 bg-[#070D19]">
            <Link
              href="/pos"
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center gap-2.5 overflow-hidden group min-w-0"
            >
              <div className="w-8 h-8 rounded-lg bg-white p-1 flex items-center justify-center shrink-0 shadow-xs">
                <Image
                  src="/logo.png"
                  alt="EyeNova Logo"
                  width={20}
                  height={20}
                  className="object-contain"
                  style={{ width: 'auto', height: 'auto' }}
                />
              </div>
              <div className="truncate">
                <span className="font-semibold text-white text-[13px] tracking-tight block leading-tight truncate">
                  EyeNova Optics
                </span>
                <span className="text-[10px] font-mono text-sky-400 block leading-tight">
                  Precision Retail ERP
                </span>
              </div>
            </Link>

            <button
              type="button"
              onClick={toggleSidebar}
              className="hidden md:flex w-7 h-7 rounded-lg hover:bg-[#152036] text-slate-400 hover:text-white items-center justify-center transition cursor-pointer shrink-0"
              aria-label="Collapse Navigation"
              title="Collapse Sidebar"
            >
              <ChevronLeft size={14} />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden w-9 h-9 rounded-lg hover:bg-[#152036] text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
              aria-label="Close Navigation Menu"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Operator Profile Card */}
        {currentUser && (!collapsed || isMobileMenuOpen) && (
          <div className="px-2.5 py-2 mx-2.5 mt-2.5 bg-[#131C2E] rounded-xl border border-[#1E293B] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-[#1D4ED8]/25 border border-sky-400/30 text-sky-300 font-mono text-[10px] flex items-center justify-center font-semibold shrink-0">
                {currentUser.initials || 'OP'}
              </div>
              <div className="truncate">
                <span className="font-medium text-xs text-white truncate block leading-tight">
                  {currentUser.fullName}
                </span>
                <span className="text-[10px] font-mono text-slate-400 block leading-tight truncate">
                  {currentUser.roleBadge || currentUser.role}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => lockStation('LOCK')}
              title="Lock Station"
              aria-label="Lock Station"
              className="w-7 h-7 rounded-lg hover:bg-[#1E293B] text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <Lock size={13} />
            </button>
          </div>
        )}

        {/* Navigation Sections */}
        <div className="flex-1 min-h-0 overflow-y-auto py-3 px-2 space-y-4">
          {visibleSections.map((section) => (
            <div key={section.title} className="space-y-0.5">
              {(!collapsed || isMobileMenuOpen) && (
                <div className="px-2.5 pb-1 text-[10px] font-mono font-medium text-slate-500 uppercase tracking-wider truncate">
                  {section.title}
                </div>
              )}
              {section.items.map((item) => {
                const isActive = isItemActive(item.href);
                const Icon = item.icon;

                return (
                  <Link
                    key={item.href}
                    ref={isActive ? activeItemRef : undefined}
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-2.5 px-2.5 min-h-[40px] md:min-h-[34px] py-1.5 rounded-lg text-xs transition-all duration-150 group cursor-pointer ${
                      isActive
                        ? 'bg-[#1D4ED8] text-white font-semibold shadow-xs'
                        : 'text-slate-300 hover:bg-[#152036] hover:text-white'
                    } ${collapsed && !isMobileMenuOpen ? 'justify-center px-0 w-10 h-10 mx-auto' : ''}`}
                    title={
                      collapsed && !isMobileMenuOpen
                        ? `${item.title}${item.shortcut ? ` (${item.shortcut})` : ''}`
                        : undefined
                    }
                  >
                    <Icon
                      size={15}
                      className={`shrink-0 transition-colors ${
                        isActive ? 'text-sky-200' : 'text-slate-400 group-hover:text-sky-300'
                      }`}
                    />
                    {(!collapsed || isMobileMenuOpen) && (
                      <>
                        <span className="truncate flex-1">{item.title}</span>
                        {item.shortcut && (
                          <span
                            className={`text-[9px] font-mono px-1.5 py-0.5 rounded shrink-0 transition-colors ${
                              isActive
                                ? 'bg-[#1E40AF] text-sky-100'
                                : 'text-slate-500 group-hover:text-slate-300'
                            }`}
                          >
                            {item.shortcut}
                          </span>
                        )}
                      </>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </div>

        {/* Footer Actions */}
        <div className="border-t border-[#1E293B] p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-1.5 text-[11px] text-slate-300 bg-[#070D19] shrink-0">
          <button
            type="button"
            onClick={() => lockStation('LOCK')}
            title="Lock Register"
            className="flex-1 min-h-[36px] md:min-h-[32px] flex items-center justify-center gap-1.5 py-1.5 rounded-lg hover:bg-[#152036] hover:text-white transition cursor-pointer"
          >
            <Lock size={13} className="text-slate-400" />
            {(!collapsed || isMobileMenuOpen) && <span className="truncate">Lock</span>}
          </button>
          <button
            type="button"
            onClick={() => toggleFullscreen()}
            title={isFullscreen ? 'Exit Fullscreen (Esc / F11)' : 'Toggle Fullscreen (F11)'}
            className={`flex-1 min-h-[36px] md:min-h-[32px] flex items-center justify-center gap-1.5 py-1.5 rounded-lg transition cursor-pointer ${
              isFullscreen
                ? 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                : 'hover:bg-[#152036] text-slate-300 hover:text-white'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 size={13} className="text-sky-200" />
            ) : (
              <Maximize2 size={13} className="text-slate-400" />
            )}
            {(!collapsed || isMobileMenuOpen) && (
              <span className="truncate">{isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
