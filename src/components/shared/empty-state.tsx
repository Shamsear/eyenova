'use client';

import React from 'react';
import { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: LucideIcon;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon: Icon,
  actionLabel,
  onAction,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`py-14 px-4 flex flex-col items-center justify-center text-center space-y-2.5 max-w-sm mx-auto ${className}`}
    >
      {Icon && (
        <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#1D4ED8] mb-1">
          <Icon size={18} />
        </div>
      )}

      <h3 className="text-xs font-semibold text-[#0B1220] truncate max-w-full">{title}</h3>

      {description && (
        <p className="text-[11px] text-slate-500 leading-relaxed max-w-xs">{description}</p>
      )}

      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-2 min-h-[38px] px-4 py-2 bg-[#1D4ED8] text-white rounded-lg text-xs font-semibold hover:bg-[#1E40AF] transition cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
