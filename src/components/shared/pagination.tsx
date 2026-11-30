'use client';

import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  className?: string;
}

export function Pagination({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  className = '',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startItem = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(totalItems, currentPage * pageSize);

  const canPrev = currentPage > 1;
  const canNext = currentPage < totalPages;

  return (
    <div
      className={`flex items-center justify-between px-3.5 py-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] text-xs select-none min-w-0 ${className}`}
    >
      {/* Left: Range and Item Count */}
      <div className="text-[11px] font-mono text-slate-500 truncate whitespace-nowrap">
        {totalItems > 0 ? (
          <>
            Showing{' '}
            <span className="font-semibold text-[#0B1220] tabular-nums">
              {startItem}–{endItem}
            </span>{' '}
            of <span className="font-semibold text-[#0B1220] tabular-nums">{totalItems}</span>
          </>
        ) : (
          <span>0 items</span>
        )}
      </div>

      {/* Center: Rows per page */}
      {onPageSizeChange && (
        <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-slate-500 whitespace-nowrap">
          <span>Rows:</span>
          <div className="flex items-center border border-[#E2E8F0] rounded-lg overflow-hidden bg-white">
            {pageSizeOptions.map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => onPageSizeChange(size)}
                className={`px-2 py-0.5 font-mono text-[10px] transition cursor-pointer ${
                  pageSize === size
                    ? 'bg-[#0B1220] text-white font-semibold'
                    : 'bg-white hover:bg-slate-100 text-slate-600'
                }`}
              >
                {size}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Right: Navigation Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onPageChange(1)}
          disabled={!canPrev}
          title="First Page"
          className="hidden sm:flex p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500 hover:text-[#0B1220] disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
        >
          <ChevronsLeft size={13} />
        </button>

        <button
          type="button"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={!canPrev}
          className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-30 disabled:pointer-events-none transition flex items-center gap-0.5 text-[11px] font-medium cursor-pointer"
        >
          <ChevronLeft size={12} />
          <span className="hidden sm:inline">Prev</span>
        </button>

        <div className="px-2.5 py-1 text-[11px] font-mono text-slate-600 whitespace-nowrap">
          <span className="font-semibold text-[#0B1220] tabular-nums">{currentPage}</span>
          <span className="text-slate-400"> / </span>
          <span className="tabular-nums">{totalPages}</span>
        </div>

        <button
          type="button"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={!canNext}
          className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-30 disabled:pointer-events-none transition flex items-center gap-0.5 text-[11px] font-medium cursor-pointer"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight size={12} />
        </button>

        <button
          type="button"
          onClick={() => onPageChange(totalPages)}
          disabled={!canNext}
          title="Last Page"
          className="hidden sm:flex p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500 hover:text-[#0B1220] disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
        >
          <ChevronsRight size={13} />
        </button>
      </div>
    </div>
  );
}
