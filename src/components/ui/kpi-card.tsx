'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  tone?: 'default' | 'teal' | 'emerald' | 'amber' | 'rose' | 'cobalt';
  icon?: React.ReactNode;
  className?: string;
}

const toneTopRuleMap: Record<NonNullable<KpiCardProps['tone']>, string> = {
  default: 'border-t-[#CBD5E1]',
  cobalt: 'border-t-[#1D4ED8]',
  teal: 'border-t-[#1D4ED8]',
  emerald: 'border-t-[#059669]',
  amber: 'border-t-[#D97706]',
  rose: 'border-t-[#DC2626]',
};

const toneValueMap: Record<NonNullable<KpiCardProps['tone']>, string> = {
  default: 'text-[#0B1220]',
  cobalt: 'text-[#1D4ED8]',
  teal: 'text-[#1D4ED8]',
  emerald: 'text-[#047857]',
  amber: 'text-[#B45309]',
  rose: 'text-[#BE123C]',
};

const toneIconBgMap: Record<NonNullable<KpiCardProps['tone']>, string> = {
  default: 'bg-slate-100 text-slate-600',
  cobalt: 'bg-[#EFF6FF] text-[#1D4ED8]',
  teal: 'bg-[#EFF6FF] text-[#1D4ED8]',
  emerald: 'bg-[#ECFDF5] text-[#059669]',
  amber: 'bg-[#FFFBEB] text-[#D97706]',
  rose: 'bg-[#FFF1F2] text-[#DC2626]',
};

export function KpiCard({
  label,
  value,
  sublabel,
  tone = 'default',
  icon,
  className,
}: KpiCardProps) {
  return (
    <div
      className={cn(
        'bg-white px-3.5 py-3 rounded-xl border border-[#E2E8F0] border-t-2 flex flex-col justify-between min-w-0 shadow-[0_1px_2px_rgba(11,18,32,0.03)]',
        toneTopRuleMap[tone],
        className
      )}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-[11px] font-medium text-slate-500 truncate">{label}</span>
        {icon && (
          <span
            className={cn(
              'w-6 h-6 rounded-md flex items-center justify-center shrink-0',
              toneIconBgMap[tone]
            )}
          >
            {icon}
          </span>
        )}
      </div>
      <div
        className={cn(
          'text-lg sm:text-xl font-mono font-semibold mt-1.5 tabular-nums tracking-tight truncate',
          toneValueMap[tone]
        )}
      >
        {value}
      </div>
      {sublabel && (
        <div className="text-[11px] text-slate-500 mt-0.5 truncate">{sublabel}</div>
      )}
    </div>
  );
}
