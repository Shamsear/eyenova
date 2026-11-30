'use client';

import React, { useState } from 'react';
import { usePosStore } from '@/stores/pos-store';
import { useSessionStore } from '@/stores/session-store';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { downloadA4InvoicePdf, downloadReceiptPdf } from '@/lib/receipt-pdf';
import { formatOpticalSpecs, formatQatarDate, formatQatarTime } from '@/lib/utils';
import { AnimatedQar } from '@/components/shared/animated-number';
import { ReceiptPayload } from '@/lib/types';
import { FileText, Download, Printer } from 'lucide-react';

export function QuotationModal() {
  const {
    isQuotationModalOpen,
    setQuotationModalOpen,
    lines,
    customerName,
    customerPhone,
    customerEmail,
    deliveryFee,
    taxRate,
    getSubtotal,
    getDiscountTotal,
    getTaxTotal,
    getGrandTotal,
    showToast,
  } = usePosStore();
  const { user } = useSessionStore();
  const [notes, setNotes] = useState('Valid for 14 days from issue date. Optical insurance eligible.');
  const [printing, setPrinting] = useState(false);

  if (!isQuotationModalOpen) return null;

  const subtotal = getSubtotal();
  const discount = getDiscountTotal();
  const taxTotal = getTaxTotal();
  const grandTotal = getGrandTotal();

  const buildQuotationPayload = async (): Promise<ReceiptPayload> => {
    let company = null;
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const d = await res.json();
        company = d.profile;
      }
    } catch {}

    const now = new Date();
    const dateTag = now.toISOString().slice(0, 10).replace(/-/g, '');
    const qNum = `QT-${dateTag}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

    return {
      invoiceNumber: qNum,
      orderNumber: qNum,
      status: 'QUOTATION',
      isQuotation: true,
      date: formatQatarDate(now),
      time: formatQatarTime(now),
      storeNameEn: company?.nameEn || 'EyeNova Optical Trading',
      storeNameAr: company?.nameAr || 'آي نوفا للتجارة البصرية',
      addressEn: company?.addressEn || '02 Mall, Al Kheesa, Doha, Qatar',
      addressAr: company?.addressAr || '',
      phone: company?.phone || '+974 6633 7371',
      crNumber: company?.crNumber || '',
      vatNumber: '',
      cashierName: user?.fullName || 'Consultant',
      customerName: `${customerName || 'Prospective Customer'} [PRO-FORMA QUOTATION]`,
      customerPhone: customerPhone || '',
      customerEmail: customerEmail || undefined,
      paymentMethod: 'PRO-FORMA QUOTATION (VALID 14 DAYS)',
      subtotal,
      discount,
      taxRate,
      taxAmount: taxTotal,
      deliveryFee,
      total: grandTotal,
      notes: notes.trim() || 'Valid for 14 days from issue date.',
      items: lines.map((l) => ({
        name: l.titleEn,
        specs: formatOpticalSpecs(l),
        quantity: l.quantity,
        unitPrice: l.unitPrice + (l.lensPrice || 0),
        total: (l.unitPrice + (l.lensPrice || 0)) * l.quantity,
      })),
    };
  };

  const handleGenerate = async (format: 'A4' | '80MM') => {
    if (lines.length === 0) return;
    setPrinting(true);
    try {
      const payload = await buildQuotationPayload();
      if (format === 'A4') {
        await downloadA4InvoicePdf(payload, `Quotation_${payload.invoiceNumber}.pdf`);
      } else {
        await downloadReceiptPdf(payload, `Quotation_80mm_${payload.invoiceNumber}.pdf`);
      }
      showToast('Quotation Generated', `${payload.invoiceNumber} exported (stock untouched)`, true);
      setQuotationModalOpen(false);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <ResponsiveDialog
      open={isQuotationModalOpen}
      onClose={() => setQuotationModalOpen(false)}
      title="Price Quotation (Pro-Forma)"
      subtitle="Export official quote without deducting inventory or ledger"
      icon={<FileText size={15} className="text-teal-700" />}
      maxWidthClass="sm:max-w-md"
      bodyClassName="p-4 space-y-3 text-xs"
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setQuotationModalOpen(false)}
            className="min-h-[40px] px-3 rounded-xl border border-stone-300 bg-white text-stone-700 font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={printing || lines.length === 0}
            onClick={() => handleGenerate('80MM')}
            className="min-h-[40px] px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Printer size={13} /> 80mm Quote
          </button>
          <button
            type="button"
            disabled={printing || lines.length === 0}
            onClick={() => handleGenerate('A4')}
            className="flex-1 min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Download size={13} /> Export A4 Quotation PDF
          </button>
        </div>
      }
    >
      <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-1.5">
        <div className="flex justify-between">
          <span className="text-stone-500">Customer:</span>
          <span className="font-semibold text-stone-900">{customerName || 'Prospective Customer'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-stone-500">Items Quoted:</span>
          <span className="font-mono font-medium text-stone-800">{lines.length} line(s)</span>
        </div>
        <div className="flex justify-between border-t border-stone-200 pt-1.5">
          <span className="text-stone-600 font-medium">Quote Total:</span>
          <AnimatedQar value={grandTotal} className="font-mono font-bold text-teal-800 text-sm" />
        </div>
      </div>

      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-stone-500 mb-1">
          Quotation Terms &amp; Validity Notes
        </label>
        <textarea
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full bg-stone-50 border border-stone-200 rounded-xl p-2.5 text-xs focus:bg-white focus:outline-hidden focus:border-teal-700"
        />
      </div>
    </ResponsiveDialog>
  );
}
