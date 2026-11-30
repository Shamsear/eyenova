'use client';

import React, { useState, useMemo } from 'react';
import { Pagination } from './pagination';
import { EmptyState } from './empty-state';
import { TableSkeleton } from '@/components/ui/skeletons';
import { Search } from 'lucide-react';
import { Rise } from 'cube-motion/react';

export interface Column<T> {
  key: string;
  header: string;
  render?: (item: T) => React.ReactNode;
  align?: 'left' | 'center' | 'right';
  className?: string;
  headerClassName?: string;
  width?: string;
  /** Controls responsive visibility on tablets/laptops: essential (always), standard (lg+), wide (xl+) */
  priority?: 'essential' | 'standard' | 'wide';
}

interface DataTableProps<T> {
  data: T[];
  columns: Column<T>[];
  keyExtractor: (item: T) => string;
  searchQuery?: string;
  searchFields?: ((item: T) => string | undefined | null)[];
  filterFn?: (item: T) => boolean;
  pageSize?: number;
  pageSizeOptions?: number[];
  renderCard?: (item: T) => React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  loading?: boolean;
  className?: string;
  onRowClick?: (item: T) => void;
  /** Defaults to false: single-table pages scroll as one full document with zero trapped table vertical scrollbars. */
  scrollBody?: boolean;
}

export function DataTable<T>({
  data,
  columns,
  keyExtractor,
  searchQuery = '',
  searchFields,
  filterFn,
  pageSize: initialPageSize = 10,
  pageSizeOptions = [10, 25, 50, 100],
  renderCard,
  emptyTitle = 'No records found',
  emptyDescription = 'There are no items matching the current view.',
  loading = false,
  className = '',
  onRowClick,
  scrollBody = false,
}: DataTableProps<T>) {
  const priorityCellClass = (priority?: Column<T>['priority']) => {
    if (priority === 'wide') return 'hidden xl:table-cell';
    if (priority === 'standard') return 'hidden lg:table-cell';
    return '';
  };

  const [pageState, setPageState] = useState<{ page: number; query: string }>({
    page: 1,
    query: searchQuery,
  });
  const [pageSize, setPageSize] = useState<number>(initialPageSize);

  const setCurrentPage = (page: number) => {
    setPageState({ page, query: searchQuery });
  };

  // Step 1: Global Search & Filter across the entire dataset FIRST
  const filteredData = useMemo(() => {
    let result = data;

    if (filterFn) {
      result = result.filter(filterFn);
    }

    const query = searchQuery.trim().toLowerCase();
    if (query && searchFields && searchFields.length > 0) {
      result = result.filter((item) => {
        return searchFields.some((fieldExtractor) => {
          const val = fieldExtractor(item);
          return val ? val.toLowerCase().includes(query) : false;
        });
      });
    }

    return result;
  }, [data, searchQuery, searchFields, filterFn]);

  // Step 2: Pagination
  const totalItems = filteredData.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const rawPage = pageState.query === searchQuery ? pageState.page : 1;
  const currentPage = Math.min(Math.max(1, rawPage), totalPages);

  const paginatedData = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredData.slice(startIndex, startIndex + pageSize);
  }, [filteredData, currentPage, pageSize]);

  return (
    <div
      className={`bg-white border border-[#E2E8F0] rounded-xl shadow-[0_1px_2px_rgba(11,18,32,0.04)] overflow-hidden ${
        scrollBody ? 'flex flex-col flex-1 min-h-0' : 'flex flex-col'
      } ${className}`}
    >
      {/* Content Container: whole-page scroll by default (horizontal scroll only if table exceeds screen width) */}
      <div className={scrollBody ? 'flex-1 min-h-0 overflow-auto' : 'w-full overflow-x-auto'}>
        {loading && data.length === 0 ? (
          <TableSkeleton rows={7} cols={Math.min(6, columns.length)} />
        ) : totalItems === 0 ? (
          <EmptyState
            title={emptyTitle}
            description={
              searchQuery
                ? 'Try adjusting your search query or active filters.'
                : emptyDescription
            }
            icon={Search}
          />
        ) : (
          <>
            {/* Desktop / Tablet Table View */}
            <table className="hidden md:table w-full border-collapse text-left text-xs">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] select-none">
                <tr>
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      style={{ width: col.width }}
                      className={`px-3.5 py-2.5 text-[11px] font-semibold tracking-wide text-slate-600 whitespace-nowrap ${
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                      } ${priorityCellClass(col.priority)} ${col.headerClassName || ''}`}
                    >
                      {col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <Rise as="tbody" targets="children" stagger={10} className="divide-y divide-slate-100">
                {paginatedData.map((item) => {
                  const rowKey = keyExtractor(item);
                  return (
                    <tr
                      key={rowKey}
                      onClick={() => onRowClick && onRowClick(item)}
                      tabIndex={onRowClick ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (onRowClick && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          onRowClick(item);
                        }
                      }}
                      className={`min-h-[44px] h-11 hover:bg-[#EFF6FF]/65 transition-colors ${
                        onRowClick ? 'cursor-pointer focus-visible:bg-[#EFF6FF]' : ''
                      }`}
                    >
                      {columns.map((col) => (
                        <td
                          key={`${rowKey}-${col.key}`}
                          className={`px-3.5 py-2.5 text-xs text-[#0B1220] whitespace-nowrap truncate max-w-[260px] ${
                            col.align === 'right'
                              ? 'text-right tabular-nums font-mono'
                              : col.align === 'center'
                              ? 'text-center'
                              : 'text-left'
                          } ${priorityCellClass(col.priority)} ${col.className || ''}`}
                        >
                          {col.render
                            ? col.render(item)
                            : (item as Record<string, unknown>)[col.key] !== undefined
                            ? String((item as Record<string, unknown>)[col.key])
                            : null}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </Rise>
            </table>

            {/* Mobile Card View (< md) */}
            <Rise as="div" targets="children" stagger={16} className="md:hidden p-2.5 space-y-2 bg-[#F8FAFC]">
              {paginatedData.map((item) => {
                const cardKey = keyExtractor(item);

                if (renderCard) {
                  return (
                    <div
                      key={cardKey}
                      onClick={() => onRowClick && onRowClick(item)}
                      className={`bg-white border border-[#E2E8F0] rounded-xl p-3 space-y-2 transition shadow-[0_1px_2px_rgba(11,18,32,0.03)] ${
                        onRowClick ? 'cursor-pointer hover:border-[#BFDBFE]' : ''
                      }`}
                    >
                      {renderCard(item)}
                    </div>
                  );
                }

                const firstCol = columns[0];
                const lastCol = columns[columns.length - 1];
                const otherCols = columns.slice(1, -1);

                return (
                  <div
                    key={cardKey}
                    onClick={() => onRowClick && onRowClick(item)}
                    className={`bg-white border border-[#E2E8F0] rounded-xl p-3 space-y-1.5 transition shadow-[0_1px_2px_rgba(11,18,32,0.03)] ${
                      onRowClick ? 'cursor-pointer hover:border-[#BFDBFE]' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0 pb-1.5 border-b border-slate-100">
                      <div className="font-semibold text-xs text-[#0B1220] truncate">
                        {firstCol.render
                          ? firstCol.render(item)
                          : String((item as Record<string, unknown>)[firstCol.key] ?? '')}
                      </div>
                      <div className="text-[11px] shrink-0">
                        {lastCol.render
                          ? lastCol.render(item)
                          : String((item as Record<string, unknown>)[lastCol.key] ?? '')}
                      </div>
                    </div>

                    <div className="space-y-1 py-0.5">
                      {otherCols.slice(0, 3).map((col) => (
                        <div key={col.key} className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                          <span className="text-slate-500 text-[10px] truncate">{col.header}:</span>
                          <span className="text-[#0B1220] truncate font-medium">
                            {col.render
                              ? col.render(item)
                              : String((item as Record<string, unknown>)[col.key] ?? '')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </Rise>
          </>
        )}
      </div>

      {/* Pagination Footer */}
      <Pagination
        currentPage={currentPage}
        totalItems={totalItems}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
        pageSizeOptions={pageSizeOptions}
      />
    </div>
  );
}
