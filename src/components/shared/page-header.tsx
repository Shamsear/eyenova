'use client';

import React from 'react';
import { Search, X, LucideIcon } from 'lucide-react';

interface FilterOption {
  id: string;
  label: string;
  count?: number;
}

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  searchPlaceholder?: string;
  filters?: FilterOption[];
  activeFilter?: string;
  onFilterChange?: (filterId: string) => void;
  primaryAction?: {
    label: string;
    onClick: () => void;
    icon?: LucideIcon;
  };
  secondaryAction?: {
    label: string;
    onClick: () => void;
    icon?: LucideIcon;
  };
  children?: React.ReactNode;
}

export function PageHeader({
  title,
  subtitle,
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Search records...',
  filters,
  activeFilter,
  onFilterChange,
  primaryAction,
  secondaryAction,
  children,
}: PageHeaderProps) {
  return (
    <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 space-y-2.5 select-none shrink-0 shadow-[0_1px_2px_rgba(11,18,32,0.04)]">
      {/* Top Bar: Title + Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h2 className="text-sm font-semibold text-[#0B1220] tracking-tight truncate">{title}</h2>
          {subtitle && (
            <span className="text-[11px] text-slate-500 font-mono hidden sm:inline truncate">
              {subtitle}
            </span>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center flex-wrap gap-2 justify-start sm:justify-end shrink-0 min-w-0">
          {secondaryAction && (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              className="min-h-[38px] sm:min-h-[34px] px-3 py-1.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] hover:border-slate-300 rounded-lg text-xs font-medium text-slate-700 transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {secondaryAction.icon && <secondaryAction.icon size={13} className="text-slate-500" />}
              <span>{secondaryAction.label}</span>
            </button>
          )}

          {primaryAction && (
            <button
              type="button"
              onClick={primaryAction.onClick}
              className="min-h-[38px] sm:min-h-[34px] px-3.5 py-1.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
            >
              {primaryAction.icon && <primaryAction.icon size={13} />}
              <span>{primaryAction.label}</span>
            </button>
          )}

          {children}
        </div>
      </div>

      {/* Bottom Bar: Search + Filter Chips */}
      {(onSearchChange || filters) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0 pt-0.5">
          {onSearchChange && (
            <div className="relative w-full sm:w-72 shrink-0">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery || ''}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full h-10 sm:h-8.5 pl-8.5 pr-8 text-[16px] sm:text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0B1220] placeholder:text-slate-400 focus:bg-white focus:outline-hidden focus:border-[#1D4ED8] transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-slate-400 hover:text-[#0B1220] cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}

          {filters && onFilterChange && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 min-w-0">
              {filters.map((f) => {
                const isActive = activeFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onFilterChange(f.id)}
                    className={`min-h-[34px] sm:min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-medium transition whitespace-nowrap cursor-pointer shrink-0 border ${
                      isActive
                        ? 'bg-[#0B1220] border-[#0B1220] text-white shadow-2xs'
                        : 'bg-[#F8FAFC] hover:bg-white text-slate-600 hover:text-[#0B1220] border-[#E2E8F0]'
                    }`}
                  >
                    <span>{f.label}</span>
                    {typeof f.count === 'number' && (
                      <span
                        className={`ml-1 font-mono text-[10px] tabular-nums ${
                          isActive ? 'text-sky-300' : 'text-slate-400'
                        }`}
                      >
                        ({f.count})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
