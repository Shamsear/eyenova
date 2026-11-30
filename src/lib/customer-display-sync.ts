'use client';

import type { CartLineItem } from '@/lib/types';

export const CUSTOMER_DISPLAY_CHANNEL = 'eyenova-customer-display';
export const CUSTOMER_DISPLAY_STATE_KEY = 'eyenova-customer-display-live';
export const CUSTOMER_DISPLAY_RATING_KEY = 'eyenova-customer-display-rating';

export type CustomerDisplayPhase = 'CART' | 'PAYMENT_PROMPT' | 'SALE_COMPLETED';

export interface CustomerDisplayStatePayload {
  phase: CustomerDisplayPhase;
  updatedAt: number;
  customerName: string;
  orderChannel: string;
  lines: CartLineItem[];
  subtotal: number;
  discount: number;
  deliveryFee: number;
  grandTotal: number;
  paymentMethod?: string;
  invoiceNumber?: string;
  cashTendered?: number;
  changeDue?: number;
  isTestMode?: boolean;
}

export function broadcastCustomerDisplay(payload: CustomerDisplayStatePayload): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CUSTOMER_DISPLAY_STATE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
  try {
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(CUSTOMER_DISPLAY_CHANNEL);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // Fallback handled by localStorage event
  }
}

export function readCustomerDisplayState(): CustomerDisplayStatePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CUSTOMER_DISPLAY_STATE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CustomerDisplayStatePayload;
  } catch {
    return null;
  }
}

export function broadcastCustomerRating(rating: number, invoiceNumber?: string): void {
  if (typeof window === 'undefined') return;
  const payload = { rating, invoiceNumber: invoiceNumber || '', ts: Date.now() };
  try {
    localStorage.setItem(CUSTOMER_DISPLAY_RATING_KEY, JSON.stringify(payload));
  } catch {}
  try {
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(CUSTOMER_DISPLAY_CHANNEL);
      ch.postMessage({ type: 'RATING', ...payload });
      ch.close();
    }
  } catch {}
}
