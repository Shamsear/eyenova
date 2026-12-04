'use client';

import React from 'react';
import { usePosStore } from '@/stores/pos-store';
import { downloadReceiptPdf, downloadA4InvoicePdf } from '@/lib/receipt-pdf';
import { buildWhatsAppReceiptMessage, openWhatsAppChat } from '@/lib/whatsapp';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { Printer, Download, FileText, MessageCircle } from 'lucide-react';
import { ThermalReceiptBill } from '@/components/shared/thermal-receipt-bill';
import { formatInvoiceNumber } from '@/lib/utils';

export function ReceiptModal() {
  const { isReceiptModalOpen, completedReceipt, setReceiptModalOpen, showToast } = usePosStore();

  if (!isReceiptModalOpen || !completedReceipt) return null;

  const handleSendWhatsApp = () => {
    const msg = buildWhatsAppReceiptMessage(completedReceipt);
    const ok = openWhatsAppChat(completedReceipt.customerPhone, msg);
    if (!ok) {
      showToast(
        'Phone Number Required',
        'Attach a valid customer phone number to send a WhatsApp receipt.',
        false
      );
    }
  };

  return (
    <ResponsiveDialog
      open={isReceiptModalOpen}
      onClose={() => setReceiptModalOpen(false)}
      title={`Receipt / فاتورة ${formatInvoiceNumber(completedReceipt.invoiceNumber)}`}
      icon={
        <span
          className={`w-2.5 h-2.5 rounded-full block ${
            completedReceipt.isTestMode ? 'bg-amber-500' : 'bg-[#1D4ED8]'
          }`}
        />
      }
      maxWidthClass="sm:max-w-md"
      bodyClassName="p-4 bg-[#F5F7FA] space-y-2.5"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => downloadReceiptPdf(completedReceipt)}
              className="min-h-[40px] px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] rounded-xl text-xs font-semibold text-slate-700 flex items-center gap-1 transition cursor-pointer shadow-2xs"
            >
              <Download size={13} /> {Number(completedReceipt.deliveryFee || 0) > 0 ? '80mm (2x)' : '80mm'}
            </button>
            {Number(completedReceipt.deliveryFee || 0) === 0 && (
              <button
                type="button"
                onClick={() => downloadReceiptPdf(completedReceipt, undefined, { forceTwoCopies: true })}
                title="Download 2-copy Delivery / Customer + Driver 80mm slip"
                className="min-h-[40px] px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] rounded-xl text-xs font-semibold text-slate-600 flex items-center gap-1 transition cursor-pointer shadow-2xs"
              >
                <Download size={13} /> 2x Slip
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadA4InvoicePdf(completedReceipt)}
              className="min-h-[40px] px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] rounded-xl text-xs font-semibold text-slate-700 flex items-center gap-1 transition cursor-pointer shadow-2xs"
            >
              <FileText size={13} /> A4 PDF
            </button>
            <button
              type="button"
              onClick={handleSendWhatsApp}
              title="Send receipt via WhatsApp"
              className="min-h-[40px] px-2.5 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 rounded-xl text-xs font-semibold text-emerald-800 flex items-center gap-1 transition cursor-pointer shadow-2xs"
            >
              <MessageCircle size={13} /> WhatsApp
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 sm:flex-initial min-h-[42px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Printer size={14} /> Print / طباعة (Ctrl+P)
          </button>
        </div>
      }
    >
      {completedReceipt.isTestMode && (
        <div className="p-2 rounded-lg bg-[#0B1220] border border-[#1E293B] text-[#60A5FA] text-[11px] font-medium text-center">
          TRAINING SIMULATION RECEIPT — No stock or cash affected
        </div>
      )}
      <div className="flex justify-center items-start min-h-full">
        <ThermalReceiptBill data={completedReceipt} />
      </div>
    </ResponsiveDialog>
  );
}
