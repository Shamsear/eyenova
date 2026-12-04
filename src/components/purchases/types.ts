import { extractSupplierBrand } from '@/lib/utils';

export interface ProductOptionDto {
  id: string;
  titleEn: string;
  sku: string | null;
  barcode: string | null;
  brandName: string | null;
  productType: string;
  costPriceQar: number;
  basePriceQar: number;
  stockQuantity: number;
  minStockAlert: number;
  hasPrescription: boolean;
  hasPlanoOption: boolean;
  availablePowers: string[];
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  batches?: {
    id: string;
    storeId: string;
    batchNumber: string;
    power: string | null;
    cylinder: string | null;
    axis: number | null;
    quantity: number;
    costPriceQar: number;
    isFoc: boolean;
    expiryDate: string | null;
  }[];
}

export interface PoItemDto {
  id: string;
  purchaseOrderId: string;
  productId: string;
  productTitle: string;
  sku: string | null;
  barcode: string | null;
  brandName: string | null;
  productType: string;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  isFoc: boolean;
  orderedQuantity: number;
  receivedQuantity: number;
  unitCostOriginal: number;
  unitCostQar: number;
  totalCostQar: number;
  batchNumber: string | null;
  manufactureDate: string | null;
  expiryDate: string | null;
}

export interface PoPaymentDto {
  id: string;
  poId: string;
  poNumber: string;
  supplierName: string;
  amountQar: number;
  discountQar?: number;
  commissionQar?: number;
  paymentChannel: string;
  referenceNumber: string | null;
  notes: string | null;
  operatorName: string;
  paidAt: string;
}

export interface PurchaseOrderDto {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  supplierCreditTerms: string;
  supplierAdvanceCreditQar: number;
  supplierInvoiceNumber: string | null;
  storeId: string | null;
  receivingStatus: 'DRAFT' | 'ORDERED' | 'PARTIALLY_RECEIVED' | 'FULLY_RECEIVED' | 'CANCELLED';
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  currency: string;
  exchangeRate: number;
  subtotalQar: number;
  taxQar: number;
  totalAmountQar: number;
  paidAmountQar: number;
  discountQar?: number;
  cashPaidQar: number;
  bankPaidQar: number;
  creditPaidQar: number;
  paymentChannel: string | null;
  orderDate: string;
  expectedDeliveryDate: string | null;
  receivedDate: string | null;
  paymentDueDate: string | null;
  notes: string | null;
  createdByName: string;
  deliveredByName: string | null;
  supplierRepContact: string | null;
  brandSummary: string;
  payments: PoPaymentDto[];
  items: PoItemDto[];
}

export interface ShipmentItemDto {
  id: string;
  purchaseId: string;
  productId: string;
  productTitle: string;
  sku: string | null;
  quantity: number;
  unitCostQar: number;
  isFoc: boolean;
  batchNumber: string | null;
  manufactureDate: string | null;
  expiryDate: string | null;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  addPower: string | null;
}

export interface ShipmentDto {
  id: string;
  supplierName: string;
  invoiceNumber: string | null;
  receivedAt: string;
  operatorName: string;
  totalCostQar: number;
  itemsCount: number;
  notes: string | null;
  deliveredByName: string | null;
  supplierRepContact: string | null;
  linkedPoNumber: string | null;
  items: ShipmentItemDto[];
}

export interface SupplierDto {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  creditTerms: 'COD' | 'NET_15' | 'NET_30' | 'NET_60';
  advanceCreditBalanceQar: number;
  isMultiBrand: boolean;
  notes: string | null;
  shipmentCount: number;
  totalSpendQar: number;
  poCount: number;
  openPoCount: number;
  unpaidBalanceQar: number;
  paymentCount?: number;
  returnCount?: number;
}

export interface SupplierReturnItemDto {
  id: string;
  returnId: string;
  poItemId?: string | null;
  productId: string;
  productTitle: string;
  sku: string | null;
  batchId?: string | null;
  batchNumber?: string | null;
  power?: string | null;
  cylinder?: string | null;
  axis?: number | null;
  isFoc?: boolean;
  quantity: number;
  unitCostQar: number;
  originalUnitCostQar?: number;
  reason: string | null;
}

export interface SupplierReturnDto {
  id: string;
  returnNumber: string;
  supplierId: string;
  supplierName: string;
  storeId?: string | null;
  purchaseOrderId?: string | null;
  poNumber: string | null;
  returnDate: string;
  totalAmountQar: number;
  originalCostTotalQar?: number;
  lossAmountQar?: number;
  apReducedQar?: number;
  reason: string;
  refundDestination: 'SUPPLIER_CREDIT' | 'AP_REDUCTION' | 'CASH_SAFE' | 'BANK' | 'NO_REFUND' | string;
  operatorName: string;
  notes: string | null;
  items: SupplierReturnItemDto[];
}

export interface SupplyContactDto {
  id: string;
  name: string;
  phone: string | null;
  role: string;
  companyOrSupplier: string | null;
  notes: string | null;
}

export interface LowStockItemDto {
  productId: string;
  titleEn: string;
  sku: string | null;
  barcode: string | null;
  brandName: string | null;
  power: string | null;
  currentStock: number;
  minStockAlert: number;
  costPriceQar: number;
  basePriceQar: number;
}

export interface OpenShiftDto {
  id: string;
  storeId: string;
  cashierName: string;
  openedAt: string;
  drawerCashQar: number;
}

export interface DamagedWriteOffDto {
  id: string;
  productId: string;
  productTitle: string;
  sku: string | null;
  brandName: string | null;
  batchId: string | null;
  batchNumber: string | null;
  power: string | null;
  cylinder: string | null;
  axis: number | null;
  quantity: number;
  availableQty: number;
  unitCostQar: number;
  isFoc: boolean;
  reason: string;
  notes: string | null;
  date: string;
}

export interface PurchasesTreasuryDto {
  safeCashQar: number;
  bankBalanceQar: number;
  drawerCashQar: number;
  totalLiquidityQar: number;
}

export interface PurchasesDashboardData {
  shipments: ShipmentDto[];
  orders: PurchaseOrderDto[];
  suppliers: SupplierDto[];
  payments?: PoPaymentDto[];
  supplierReturns: SupplierReturnDto[];
  damagedWriteOffs?: DamagedWriteOffDto[];
  supplyContacts: SupplyContactDto[];
  lowStock: LowStockItemDto[];
  products: ProductOptionDto[];
  stores: { id: string; name: string }[];
  openShifts: OpenShiftDto[];
  companyProfile: {
    nameEn?: string | null;
    addressEn?: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
  } | null;
  kpis: {
    totalInventoryCostValue: number;
    lowStockCount: number;
    pendingPosCount: number;
    totalUnpaidDebtQar: number;
    shipmentsThisMonth: number;
    totalSuppliers: number;
    treasury: PurchasesTreasuryDto;
  };
}

export const CURRENCIES: Record<string, number> = {
  QAR: 1,
  USD: 3.64,
  EUR: 3.95,
  GBP: 4.62,
  AED: 0.991,
  SAR: 0.971,
};

export function toDdMmYyyy(input: string | Date | null | undefined): string {
  if (!input) return '';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

export function toYyyyMmDd(input: string | Date | null | undefined): string {
  if (!input) return '';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function addDaysYyyyMmDd(days: number): string {
  const d = new Date(Date.now() + 3 * 60 * 60 * 1000);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isValidExpiryText(text: string): boolean {
  const s = text.trim();
  if (!s) return true;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) return true;
  if (/^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}$/.test(s)) return true;
  if (/^\d{1,2}[/\-.]\d{4}$/.test(s) || /^\d{4}[/\-.]\d{1,2}$/.test(s)) return true;
  if (/^\d{1,2}[/\-.]\d{2}$/.test(s)) return true;
  return false;
}

export function isProductAssociatedWithSupplier(
  product: ProductOptionDto,
  supplier: { name: string; isMultiBrand?: boolean } | null | undefined
): boolean {
  if (!supplier || supplier.isMultiBrand) return true;
  const brand = extractSupplierBrand(supplier.name)?.toLowerCase().trim();
  if (!brand) return true;
  const pBrand = (product.brandName || '').toLowerCase();
  const pTitle = (product.titleEn || '').toLowerCase();
  return pBrand.includes(brand) || pTitle.includes(brand);
}

export interface SplitAmounts {
  drawer: number;
  safe: number;
  bank: number;
  credit: number;
}

export type SplitPresetKey =
  | 'SAFE_BANK'
  | 'TILL_BANK'
  | 'TILL_SAFE'
  | 'THIRD_EACH'
  | 'FILL_SAFE'
  | 'FILL_BANK'
  | 'FILL_TILL'
  | 'FILL_CREDIT';

export function applySplitPreset(
  preset: SplitPresetKey,
  totalPay: number,
  current: SplitAmounts,
  avail: { drawer: number; safe: number; bank: number; credit: number }
): SplitAmounts {
  const round2 = (n: number) => Math.max(0, Math.round(n * 100) / 100);
  const amt = Math.max(0, round2(totalPay));
  const half = round2(amt / 2);
  const third = round2(amt / 3);
  const curSum = current.drawer + current.safe + current.bank + current.credit;
  const rem = round2(amt - curSum);

  switch (preset) {
    case 'SAFE_BANK': {
      const safe = Math.min(avail.safe, half);
      return { drawer: 0, safe, bank: round2(amt - safe), credit: 0 };
    }
    case 'TILL_BANK': {
      const drawer = Math.min(avail.drawer, half);
      return { drawer, safe: 0, bank: round2(amt - drawer), credit: 0 };
    }
    case 'TILL_SAFE': {
      const drawer = Math.min(avail.drawer, half);
      return { drawer, safe: round2(amt - drawer), bank: 0, credit: 0 };
    }
    case 'THIRD_EACH': {
      const drawer = Math.min(avail.drawer, third);
      const afterDrawer = round2(amt - drawer);
      const safeCap = Math.max(0, avail.safe - drawer);
      const safe = Math.min(safeCap, round2(afterDrawer / 2));
      const bank = round2(amt - drawer - safe);
      return { drawer, safe, bank, credit: 0 };
    }
    case 'FILL_SAFE':
      return { ...current, safe: round2(current.safe + rem) };
    case 'FILL_BANK':
      return { ...current, bank: round2(current.bank + rem) };
    case 'FILL_TILL': {
      const space = Math.max(0, avail.drawer - current.drawer);
      return { ...current, drawer: round2(current.drawer + Math.min(Math.max(0, rem), space)) };
    }
    case 'FILL_CREDIT': {
      const space = Math.max(0, avail.credit - current.credit);
      return { ...current, credit: round2(current.credit + Math.min(Math.max(0, rem), space)) };
    }
    default:
      return current;
  }
}

export function getCreditTermBadgeClass(term: string | null | undefined): string {
  switch (term) {
    case 'NET_60':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    case 'NET_30':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'NET_15':
      return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function getReceivingStatusBadgeClass(status: PurchaseOrderDto['receivingStatus'] | string | null | undefined): string {
  switch (status) {
    case 'FULLY_RECEIVED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'PARTIALLY_RECEIVED':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'ORDERED':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'DRAFT':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-rose-50 text-rose-700 border-rose-200';
  }
}

export function getPaymentStatusBadgeClass(status: PurchaseOrderDto['paymentStatus'] | string | null | undefined): string {
  switch (status) {
    case 'PAID':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'PARTIALLY_PAID':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    default:
      return 'bg-rose-100 text-rose-700 border-rose-200';
  }
}
