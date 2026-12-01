'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useSessionStore } from '@/stores/session-store';
import { navSections } from '@/lib/navigation';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Lock,
  Maximize2,
  Minimize2,
  Search,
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
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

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
    store,
    isAdmin,
    lockStation,
    isSidebarCollapsed,
    toggleSidebar,
    isFullscreen,
    toggleFullscreen,
    setFullscreen,
    isMobileMenuOpen,
    setMobileMenuOpen,
    setCommandPaletteOpen,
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
  const currentStore = mounted ? store : null;
  const isCompactRail = collapsed && !isMobileMenuOpen;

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

  const toggleSection = (title: string) => {
    setCollapsedSections((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  return (
    <>
      {/* Mobile Drawer Backdrop */}
      {isMobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 bg-[#070D19]/65 backdrop-blur-xs z-40 md:hidden animate-in fade-in duration-150"
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed top-0 left-0 bottom-0 z-50 md:static md:z-auto bg-[#0B1220] border-r border-[#1E293B] text-slate-200 flex flex-col shrink-0 transition-all duration-200 select-none ${
          isMobileMenuOpen
            ? 'translate-x-0 w-72 shadow-2xl'
            : '-translate-x-full md:translate-x-0 ' + (collapsed ? 'md:w-[64px]' : 'md:w-[272px]')
        }`}
      >
        {/* Brand Header (48px matches Topbar hairline) */}
        {isCompactRail ? (
          <div className="h-12 border-b border-[#1E293B] flex items-center justify-center px-1.5 shrink-0 bg-[#070D19]">
            <button
              type="button"
              onClick={toggleSidebar}
              title="EyeNova Optics (Expand sidebar)"
              aria-label="Expand Sidebar"
              className="w-9 h-9 rounded-xl bg-white/95 hover:bg-white p-1 flex items-center justify-center shrink-0 transition cursor-pointer relative group shadow-xs ring-1 ring-white/20 outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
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
              className="flex items-center gap-2.5 overflow-hidden group min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded-lg"
            >
              <div className="w-8 h-8 rounded-lg bg-white ring-1 ring-white/25 p-1 flex items-center justify-center shrink-0 shadow-xs">
                <Image
                  src="/logo.png"
                  alt="EyeNova Logo"
                  width={20}
                  height={20}
                  className="object-contain"
                  style={{ width: 'auto', height: 'auto' }}
                />
              </div>
              <div className="min-w-0">
                <span className="font-bold text-white text-sm tracking-tight block leading-tight truncate">
                  EyeNova Optics
                </span>
                <span className="text-[11px] font-medium text-sky-400/90 block leading-tight truncate">
                  Optical Retail ERP
                </span>
              </div>
            </Link>

            <button
              type="button"
              onClick={toggleSidebar}
              className="hidden md:flex w-7 h-7 rounded-lg bg-[#131C2E]/80 hover:bg-[#1E293B] border border-[#1E293B] text-slate-400 hover:text-white items-center justify-center transition cursor-pointer shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              aria-label="Collapse Navigation"
              title="Collapse Sidebar"
            >
              <ChevronLeft size={14} />
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden w-9 h-9 rounded-lg hover:bg-[#131C2E] text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              aria-label="Close Navigation Menu"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Quick Command Palette Trigger */}
        <div className="px-2.5 pt-2.5 pb-1 shrink-0">
          {isCompactRail ? (
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="Quick Jump (Ctrl+K)"
              aria-label="Quick Jump (Ctrl+K)"
              className="w-10 h-9 mx-auto rounded-xl bg-[#070D19] hover:bg-[#131C2E] border border-[#1E293B] text-slate-400 hover:text-sky-300 flex items-center justify-center transition cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <Search size={14} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setCommandPaletteOpen(true);
              }}
              className="w-full h-9 px-2.5 rounded-xl bg-[#070D19] hover:bg-[#131C2E] border border-[#1E293B] hover:border-slate-700/80 text-slate-400 hover:text-slate-200 flex items-center justify-between gap-2 transition cursor-pointer shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)] outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1 focus-visible:ring-offset-[#0B1220]"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search size={13} className="text-sky-400 shrink-0" />
                <span className="text-xs truncate">Quick jump to module...</span>
              </span>
              <kbd className="font-mono text-[11px] leading-none px-1.5 py-1 rounded-md bg-[#131C2E] border border-[#1E293B] text-slate-300 shrink-0 tabular-nums">
                Ctrl+K
              </kbd>
            </button>
          )}
        </div>

        {/* Navigation Sections */}
        <nav
          aria-label="Modules"
          className="flex-1 min-h-0 overflow-y-auto rail-scrollbar py-2 px-2.5 space-y-2.5"
        >
          {visibleSections.map((section, sectionIdx) => {
            const isSectionCollapsed = !isCompactRail && !!collapsedSections[section.title];
            const sectionHasActive = section.items.some((item) => isItemActive(item.href));

            return (
              <div
                key={section.title}
                className={sectionIdx > 0 ? 'pt-2.5 border-t border-[#1E293B]/75' : ''}
              >
                {!isCompactRail && (
                  <button
                    type="button"
                    onClick={() => toggleSection(section.title)}
                    aria-expanded={!isSectionCollapsed}
                    className="w-full flex items-center justify-between px-2 py-1 mb-1 rounded-md hover:bg-[#131C2E]/60 transition-colors cursor-pointer group/sec outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                  >
                    <span
                      className={`text-[11px] font-semibold uppercase tracking-[0.06em] flex items-center gap-1.5 truncate ${
                        isSectionCollapsed && sectionHasActive
                          ? 'text-sky-300'
                          : 'text-slate-400 group-hover/sec:text-slate-200'
                      }`}
                    >
                      {isSectionCollapsed && sectionHasActive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                      )}
                      <span className="truncate">{section.title}</span>
                    </span>
                    <ChevronDown
                      size={12}
                      className={`text-slate-400 group-hover/sec:text-slate-200 transition-transform duration-150 shrink-0 ${
                        isSectionCollapsed ? '-rotate-90' : ''
                      }`}
                    />
                  </button>
                )}

                {!isSectionCollapsed && (
                  <div className="space-y-1">
                    {section.items.map((item) => {
                      const isActive = isItemActive(item.href);
                      const Icon = item.icon;

                      if (isCompactRail) {
                        return (
                          <Link
                            key={item.href}
                            ref={isActive ? activeItemRef : undefined}
                            href={item.href}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={() => setMobileMenuOpen(false)}
                            title={`${item.title}${item.shortcut ? ` (${item.shortcut})` : ''}`}
                            className={`w-10 h-10 mx-auto rounded-xl flex items-center justify-center transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1 focus-visible:ring-offset-[#0B1220] ${
                              isActive
                                ? 'bg-gradient-to-b from-[#1D4ED8] to-[#1E40AF] text-white border border-white/15 shadow-[0_6px_14px_-4px_rgba(29,78,216,0.55),inset_0_1px_0_rgba(255,255,255,0.2)]'
                                : 'text-slate-400 border border-transparent hover:bg-[#131C2E] hover:border-[#1E293B] hover:text-sky-300'
                            }`}
                          >
                            <Icon size={16} />
                          </Link>
                        );
                      }

                      return (
                        <Link
                          key={item.href}
                          ref={isActive ? activeItemRef : undefined}
                          href={item.href}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => setMobileMenuOpen(false)}
                          className={`flex items-center gap-2.5 px-2 min-h-[40px] md:min-h-[36px] py-1.5 rounded-xl text-xs transition-all duration-150 group cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1 focus-visible:ring-offset-[#0B1220] ${
                            isActive
                              ? 'bg-gradient-to-b from-[#1D4ED8] to-[#1E40AF] text-white font-semibold border border-white/15 shadow-[0_6px_14px_-4px_rgba(29,78,216,0.55),inset_0_1px_0_rgba(255,255,255,0.2)]'
                              : 'text-slate-300 border border-transparent hover:bg-[#131C2E] hover:border-[#1E293B] hover:text-white'
                          }`}
                        >
                          <span
                            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                              isActive
                                ? 'bg-white/15 border-white/20 text-white'
                                : 'bg-[#131C2E]/90 border-[#1E293B] text-slate-400 group-hover:bg-[#1E293B] group-hover:border-slate-700 group-hover:text-sky-300'
                            }`}
                          >
                            <Icon size={14} />
                          </span>

                          <span className="truncate flex-1">{item.title}</span>

                          {item.shortcut && (
                            <kbd
                              className={`font-mono text-[11px] leading-none px-1.5 py-1 rounded-md border shrink-0 transition-colors tabular-nums ${
                                isActive
                                  ? 'bg-white/15 border-white/25 text-sky-100'
                                  : 'bg-[#070D19] border-[#1E293B] text-slate-400 group-hover:text-slate-200 group-hover:border-slate-700 shadow-[inset_0_-1px_0_rgba(0,0,0,0.4)]'
                              }`}
                            >
                              {item.shortcut}
                            </kbd>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Bottom Operator & Station Utility Dock */}
        <div className="border-t border-[#1E293B] p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] bg-[#070D19] shrink-0">
          {isCompactRail ? (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => toggleFullscreen()}
                title={isFullscreen ? 'Exit Fullscreen (Esc / F11)' : 'Toggle Fullscreen (F11)'}
                aria-label="Toggle Fullscreen"
                className={`w-10 h-9 mx-auto rounded-lg border flex items-center justify-center transition cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                  isFullscreen
                    ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                    : 'bg-[#131C2E]/80 border-[#1E293B] text-slate-400 hover:bg-[#1E293B] hover:text-white'
                }`}
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
              <button
                type="button"
                onClick={() => lockStation('LOCK')}
                title="Lock Station"
                aria-label="Lock Station"
                className="w-10 h-9 mx-auto rounded-lg bg-[#131C2E]/80 border border-[#1E293B] text-slate-400 hover:bg-rose-500/15 hover:border-rose-500/30 hover:text-rose-300 flex items-center justify-center transition cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              >
                <Lock size={14} />
              </button>
            </div>
          ) : currentUser ? (
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-[#131C2E] border border-[#1E293B]">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="relative w-8 h-8 rounded-lg bg-[#1D4ED8]/25 border border-sky-400/30 text-sky-300 font-mono text-[11px] flex items-center justify-center font-semibold shrink-0">
                  {currentUser.initials || 'OP'}
                  <span
                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#131C2E]"
                    title="Session Active"
                  />
                </div>
                <div className="min-w-0">
                  <span className="font-semibold text-xs text-white truncate block leading-tight">
                    {currentUser.fullName}
                  </span>
                  <span className="text-[11px] text-slate-400 truncate block leading-tight mt-0.5">
                    {currentUser.roleBadge || currentUser.role}
                    {currentStore?.code ? ` · ${currentStore.code}` : ''}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleFullscreen()}
                  title={isFullscreen ? 'Exit Fullscreen (Esc / F11)' : 'Toggle Fullscreen (F11)'}
                  aria-label="Toggle Fullscreen"
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center transition cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                    isFullscreen
                      ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                      : 'bg-[#070D19] border-[#1E293B] text-slate-400 hover:bg-[#1E293B] hover:text-white'
                  }`}
                >
                  {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
                <button
                  type="button"
                  onClick={() => lockStation('LOCK')}
                  title="Lock Register"
                  aria-label="Lock Register"
                  className="w-8 h-8 rounded-lg bg-[#070D19] border border-[#1E293B] text-slate-400 hover:bg-rose-500/15 hover:border-rose-500/30 hover:text-rose-300 flex items-center justify-center transition cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                >
                  <Lock size={13} />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <button
                type="button"
                onClick={() => lockStation('LOCK')}
                title="Lock Register"
                className="flex-1 min-h-[34px] flex items-center justify-center gap-1.5 rounded-lg bg-[#131C2E] hover:bg-rose-500/15 border border-[#1E293B] hover:border-rose-500/30 hover:text-rose-300 transition cursor-pointer"
              >
                <Lock size={13} />
                <span>Lock</span>
              </button>
              <button
                type="button"
                onClick={() => toggleFullscreen()}
                title={isFullscreen ? 'Exit Fullscreen (Esc / F11)' : 'Toggle Fullscreen (F11)'}
                className={`flex-1 min-h-[34px] flex items-center justify-center gap-1.5 rounded-lg border transition cursor-pointer ${
                  isFullscreen
                    ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                    : 'bg-[#131C2E] border-[#1E293B] text-slate-300 hover:bg-[#1E293B] hover:text-white'
                }`}
              >
                {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                <span>{isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
