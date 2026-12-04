'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';

const emptySubscribe = () => () => {};

export interface ResponsiveDialogProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  disableDismiss?: boolean;
  bodyClassName?: string;
  headerExtra?: React.ReactNode;
}

export function ResponsiveDialog({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  footer,
  maxWidthClass = 'sm:max-w-lg',
  disableDismiss = false,
  bodyClassName,
  headerExtra,
}: ResponsiveDialogProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableDismiss) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, disableDismiss, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1220]/55 backdrop-blur-xs flex items-center justify-center p-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4"
          onClick={() => {
            if (!disableDismiss) onClose();
          }}
          role="dialog"
          aria-modal="true"
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.985 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'bg-white w-full border border-[#E2E8F0] shadow-2xl flex flex-col overflow-hidden',
              'rounded-2xl max-h-[90dvh] sm:max-h-[88dvh]',
              maxWidthClass
            )}
          >
            {(title || headerExtra) && (
              <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {icon && <div className="shrink-0">{icon}</div>}
                  <div className="min-w-0 flex-1">
                    {title && (
                      <h2 className="text-sm font-semibold text-[#0B1220] truncate leading-tight">
                        {title}
                      </h2>
                    )}
                    {subtitle && (
                      <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {subtitle}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {headerExtra}
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={disableDismiss}
                    aria-label="Close dialog"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-[#0B1220] hover:bg-slate-200/70 disabled:opacity-40 transition cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
            )}

            <div className={cn('flex-1 min-h-0 overflow-y-auto', bodyClassName)}>
              {children}
            </div>

            {footer && (
              <div className="px-4 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
