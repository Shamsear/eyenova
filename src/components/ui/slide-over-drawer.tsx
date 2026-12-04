'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';

const emptySubscribe = () => () => {};

export interface SlideOverDrawerProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
}

export function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  children,
  footer,
  widthClass = 'sm:w-[480px]',
}: SlideOverDrawerProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1220]/50 backdrop-blur-xs flex justify-end"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
        >
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'h-full w-full max-w-full bg-white border-l border-[#E2E8F0] shadow-2xl flex flex-col overflow-hidden',
              widthClass
            )}
          >
            <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-sm font-semibold text-[#0B1220] truncate">{title}</h2>
                  {badge}
                </div>
                {subtitle && (
                  <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close drawer"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-[#0B1220] hover:bg-slate-200/70 transition cursor-pointer shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>

            {footer && (
              <div className="px-4 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {footer}
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
