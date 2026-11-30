'use client';

import type { ReceiptPayload } from '@/lib/types';
import { formatQatarDateTime } from '@/lib/utils';

export function normalizeQatarPhone(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  let clean = digits.startsWith('00') ? digits.slice(2) : digits;
  if (clean.length === 8 && ['3', '5', '6', '7'].includes(clean[0])) {
    clean = '974' + clean;
  }
  return clean;
}

export function buildWhatsAppReceiptMessage(payload: ReceiptPayload): string {
  const lines: string[] = [];
  const storeName = (payload.storeNameEn || 'EyeNova Optical Trading').toUpperCase();
  lines.push(`✨ *${storeName}* ✨`);
  if (payload.storeNameAr) lines.push(`✨ ${payload.storeNameAr} ✨`);
  lines.push('──────────────────────');
  lines.push(`📄 *Invoice No:* \`${payload.invoiceNumber}\``);
  lines.push(`📅 *Date:* ${payload.date} ${payload.time}`);
  lines.push(`👤 *Customer:* ${payload.customerName || 'Walk-in Customer'}`);
  if (payload.trackingNumber) lines.push(`🚚 *Tracking:* ${payload.trackingNumber}`);
  lines.push('──────────────────────');
  lines.push('🛍️ *ITEMS SUMMARY:*');

  for (const item of payload.items || []) {
    lines.push(`• *${item.name}*`);
    if (item.specs && item.specs !== 'Standard') {
      lines.push(`  _${item.specs}_`);
    }
    lines.push(
      `  Qty: ${item.quantity} × ${Number(item.unitPrice).toFixed(2)} = *${Number(item.total).toFixed(2)} QAR*`
    );
  }

  lines.push('──────────────────────');
  if (payload.discount > 0) {
    lines.push(`🏷️ Discount: -${Number(payload.discount).toFixed(2)} QAR`);
  }
  if (payload.taxAmount > 0) {
    lines.push(`📊 Tax: +${Number(payload.taxAmount).toFixed(2)} QAR`);
  }
  if (payload.deliveryFee > 0) {
    lines.push(`🚚 Delivery Fee: +${Number(payload.deliveryFee).toFixed(2)} QAR`);
  }
  lines.push(`💰 *TOTAL:* *${Number(payload.total).toFixed(2)} QAR*`);
  lines.push(`💳 Payment: *${payload.paymentMethod}* (${payload.status || 'PAID'})`);
  lines.push('──────────────────────');
  lines.push('Thank you for choosing EyeNova Optics!');
  if (payload.phone) lines.push(`📞 Helpline: ${payload.phone}`);
  lines.push('📍 Doha, Qatar');

  return lines.join('\n');
}

export function buildWhatsAppOrderMessage(order: {
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string | null;
  totalQar: number;
  status: string;
  paymentMethod: string;
  trackingNumber?: string | null;
  createdAt?: string | Date;
  items?: { productTitle?: string; title?: string; quantity: number; unitPriceQar: number; totalPriceQar: number; power?: string | number | null; cylinder?: string | number | null; axis?: number | null }[];
}): string {
  const dt = order.createdAt ? formatQatarDateTime(order.createdAt) : formatQatarDateTime(new Date());
  const parts = dt.split(',');
  return buildWhatsAppReceiptMessage({
    invoiceNumber: order.invoiceNumber,
    orderNumber: order.invoiceNumber,
    status: order.status,
    date: parts[0]?.trim() || dt,
    time: parts[1]?.trim() || '',
    storeNameEn: 'EyeNova Optical Trading',
    storeNameAr: 'آي نوفا للتجارة البصرية',
    addressEn: '02 Mall, Al Kheesa, Doha, Qatar',
    addressAr: '',
    phone: '+974 6633 7371',
    crNumber: '',
    vatNumber: '',
    cashierName: 'EyeNova',
    customerName: order.customerName,
    customerPhone: order.customerPhone || '',
    paymentMethod: order.paymentMethod,
    trackingNumber: order.trackingNumber || undefined,
    items: (order.items || []).map((i) => ({
      name: i.productTitle || i.title || 'Optical Product',
      specs: i.power ? `PWR ${i.power}${i.cylinder ? ` / CYL ${i.cylinder}` : ''}${i.axis ? ` / AX ${i.axis}°` : ''}` : undefined,
      quantity: i.quantity,
      unitPrice: i.unitPriceQar,
      total: i.totalPriceQar,
    })),
    subtotal: order.totalQar,
    discount: 0,
    taxRate: 0,
    taxAmount: 0,
    deliveryFee: 0,
    total: order.totalQar,
  });
}

export function openWhatsAppChat(phone?: string | null, message = ''): boolean {
  const normalized = normalizeQatarPhone(phone);
  if (!normalized) return false;
  const url = `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  return true;
}

export function buildReorderWhatsAppMessage(customerName?: string | null, lastItem?: string | null): string {
  const name = customerName?.trim() || 'Valued Customer';
  return [
    `Hello ${name} 👋,`,
    ``,
    `It has been a few months since your last contact lens order${lastItem ? ` (*${lastItem}*)` : ''} with *EyeNova Optical*!`,
    `Would you like us to prepare your usual optical prescription for same-day delivery or pickup? 👓📦`,
    ``,
    `Reply to this message to reorder instantly or adjust your power.`,
  ].join('\n');
}
