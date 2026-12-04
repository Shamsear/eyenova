'use client';

import React, { useState, useEffect } from 'react';
import { Shell } from '@/components/layout/shell';
import { formatQar, formatQatarDate } from '@/lib/utils';
import { ProductItem, PowerPriceTier } from '@/lib/types';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable, Column } from '@/components/shared/data-table';
import { StatusIndicator, StatusVariant } from '@/components/shared/status-indicator';
import { usePosStore } from '@/stores/pos-store';
import {
  Eye,
  Pencil,
  Plus,
  Layers,
  Calendar,
  Tag,
  Camera,
  Upload,
  Save,
  Check,
  Trash2,
  Loader2,
  Package,
  AlertCircle,
  DollarSign,
  Sparkles,
  FileSpreadsheet,
  Download,
  X,
} from 'lucide-react';
import { SearchableSelect, type SelectOption } from '@/components/shared/searchable-select';
import { BulkAvailabilityModal } from '@/components/shared/BulkAvailabilityModal';
import { ResponsiveDialog } from '@/components/ui/responsive-dialog';
import { downloadProductsPdf } from '@/lib/inventory-pdf';

const CATEGORY_LABEL_MAP: Record<string, string> = {
  COLORED_CONTACT_LENSES: 'Colored Lenses',
  MEDICAL_CONTACT_LENSES: 'Medical Lenses',
  LENS_SOLUTION_CARE: 'Solutions & Care',
  LASHES_BEAUTY: 'Beauty & Lashes',
  SPECTACLES: 'Frames & Spectacles',
  SUNGLASSES: 'Sunglasses',
  ACCESSORY: 'Accessories',
};

const STANDARD_CATEGORIES = [
  { value: 'COLORED_CONTACT_LENSES', label: 'Colored Lenses' },
  { value: 'MEDICAL_CONTACT_LENSES', label: 'Medical Lenses' },
  { value: 'LENS_SOLUTION_CARE', label: 'Solutions & Care' },
  { value: 'LASHES_BEAUTY', label: 'Beauty & Lashes' },
  { value: 'SPECTACLES', label: 'Frames & Spectacles' },
  { value: 'SUNGLASSES', label: 'Sunglasses' },
  { value: 'ACCESSORY', label: 'Accessories' },
];

function formatCategoryLabel(type: string): string {
  if (CATEGORY_LABEL_MAP[type]) return CATEGORY_LABEL_MAP[type];
  return type
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getStockStatus(qty: number, minAlert: number): { label: string; variant: StatusVariant } {
  if (qty <= 0) return { label: 'Out of Stock', variant: 'danger' };
  if (qty <= minAlert) return { label: `${qty} Low Stock`, variant: 'warning' };
  return { label: `${qty} In Stock`, variant: 'success' };
}

export default function ProductsPage() {
  const { showToast } = usePosStore();
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedBrand, setSelectedBrand] = useState('ALL');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);

  // Inspector / Editor Modal State
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [modalTab, setModalTab] = useState<'EDIT' | 'BATCHES' | 'TIERS' | 'VIEW'>('EDIT');
  const [editTiers, setEditTiers] = useState<PowerPriceTier[]>([]);
  const [tierName, setTierName] = useState('');
  const [tierMin, setTierMin] = useState('');
  const [tierMax, setTierMax] = useState('');
  const [tierPrice, setTierPrice] = useState('');
  const [tierRequiresCyl, setTierRequiresCyl] = useState(false);
  const [tierRequiresAdd, setTierRequiresAdd] = useState(false);
  const [isSavingTiers, setIsSavingTiers] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editError, setEditError] = useState('');

  // Form Fields for Editing
  const [editTitleEn, setEditTitleEn] = useState('');
  const [editTitleAr, setEditTitleAr] = useState('');
  const [editBrandName, setEditBrandName] = useState('');
  const [editProductType, setEditProductType] = useState('COLORED_CONTACT_LENSES');
  const [editSalePrice, setEditSalePrice] = useState('');
  const [editBasePrice, setEditBasePrice] = useState('');
  const [editCostPrice, setEditCostPrice] = useState('');
  const [editStockQuantity, setEditStockQuantity] = useState('');
  const [editMinStockAlert, setEditMinStockAlert] = useState('3');
  const [editSku, setEditSku] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editBaseCurve, setEditBaseCurve] = useState('');
  const [editDiameter, setEditDiameter] = useState('');
  const [editWaterContent, setEditWaterContent] = useState('');
  const [editMaterial, setEditMaterial] = useState('');
  const [editReplacementSchedule, setEditReplacementSchedule] = useState('');
  const [editDescriptionEn, setEditDescriptionEn] = useState('');
  const [editTags, setEditTags] = useState('');

  // Add Batch Form State inside Product Modal
  const [batchNo, setBatchNo] = useState('');
  const [batchPower, setBatchPower] = useState('');
  const [batchCylinder, setBatchCylinder] = useState('');
  const [batchAxis, setBatchAxis] = useState('');
  const [batchQty, setBatchQty] = useState('1');
  const [batchMfgDate, setBatchMfgDate] = useState('');
  const [batchExpiry, setBatchExpiry] = useState('');
  const [isAddingBatch, setIsAddingBatch] = useState(false);
  const [batchError, setBatchError] = useState('');

  // Stock Health & Brand Directory State
  const [stockHealthFilter, setStockHealthFilter] = useState<'ALL' | 'LOW' | 'EXPIRING' | 'EXPIRED'>('ALL');
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);
  const [brandDirectory, setBrandDirectory] = useState<
    { id: string; nameEn: string; nameAr?: string | null; countryOfOrigin?: string | null; productCount: number }[]
  >([]);
  const [isBrandsModalOpen, setIsBrandsModalOpen] = useState(false);
  const [newBrandDirectoryEn, setNewBrandDirectoryEn] = useState('');
  const [newBrandDirectoryAr, setNewBrandDirectoryAr] = useState('');
  const [newBrandOrigin, setNewBrandOrigin] = useState('');
  const [brandSaving, setBrandSaving] = useState(false);
  const [brandModalError, setBrandModalError] = useState('');

  // New Product Modal State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newTitleEn, setNewTitleEn] = useState('');
  const [newTitleAr, setNewTitleAr] = useState('');
  const [newBrandName, setNewBrandName] = useState('');
  const [newProductType, setNewProductType] = useState('COLORED_CONTACT_LENSES');
  const [newSalePrice, setNewSalePrice] = useState('');
  const [newCostPrice, setNewCostPrice] = useState('');
  const [newStockQty, setNewStockQty] = useState('0');
  const [newMinStockAlert, setNewMinStockAlert] = useState('3');
  const [newSku, setNewSku] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const openProductModal = (p: ProductItem, tab: 'EDIT' | 'BATCHES' | 'TIERS' | 'VIEW' = 'EDIT') => {
    setEditingProduct(p);
    setModalTab(tab);
    setEditTitleEn(p.titleEn || '');
    setEditTitleAr(p.titleAr || '');
    setEditBrandName(p.brandName || '');
    setEditProductType(p.productType || 'COLORED_CONTACT_LENSES');
    setEditSalePrice(String(p.salePriceQar ?? p.basePriceQar ?? 0));
    setEditBasePrice(String(p.basePriceQar ?? 0));
    setEditCostPrice(String(p.costPriceQar ?? 0));
    setEditStockQuantity(String(p.stockQuantity ?? 0));
    setEditMinStockAlert(String(p.minStockAlert ?? 3));
    setEditSku(p.sku || '');
    setEditBarcode(p.barcode || '');
    setEditBaseCurve(p.baseCurve ? String(p.baseCurve) : '');
    setEditDiameter(p.diameter ? String(p.diameter) : '');
    setEditWaterContent(p.waterContent || '');
    setEditMaterial(p.material || '');
    setEditReplacementSchedule(p.replacementSchedule || '');
    setEditDescriptionEn(p.descriptionEn || '');
    setEditTags(Array.isArray(p.tags) ? p.tags.join(', ') : '');
    setEditError('');
    setBatchError('');
    const initialTiers: PowerPriceTier[] = Array.isArray(p.powerPriceTiers)
      ? p.powerPriceTiers
      : typeof p.powerPriceTiers === 'string'
      ? JSON.parse(p.powerPriceTiers)
      : [];
    setEditTiers(initialTiers);
    setTierName('');
    setTierMin('');
    setTierMax('');
    setTierPrice('');
    setTierRequiresCyl(false);
    setTierRequiresAdd(false);
  };

  const handleAddTier = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!tierName.trim()) {
      showToast('Validation Error', 'Please enter a name for this pricing tier.', false);
      return;
    }
    const priceNum = parseFloat(tierPrice);
    if (isNaN(priceNum) || priceNum < 0) {
      showToast('Validation Error', 'Please enter a valid retail price in QAR.', false);
      return;
    }

    const minNum = tierMin.trim() !== '' ? parseFloat(tierMin) : null;
    const maxNum = tierMax.trim() !== '' ? parseFloat(tierMax) : null;

    const newTier: PowerPriceTier = {
      id: `tier_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: tierName.trim(),
      minPower: minNum !== null && !isNaN(minNum) ? minNum : null,
      maxPower: maxNum !== null && !isNaN(maxNum) ? maxNum : null,
      priceQar: priceNum,
      requiresCylinder: tierRequiresCyl,
      requiresAdd: tierRequiresAdd,
    };

    setEditTiers((prev) => [...prev, newTier]);
    setTierName('');
    setTierMin('');
    setTierMax('');
    setTierPrice('');
    setTierRequiresCyl(false);
    setTierRequiresAdd(false);
  };

  const handleRemoveTier = (id: string) => {
    setEditTiers((prev) => prev.filter((t) => t.id !== id));
  };

  const handleUpdateTierField = (id: string, patch: Partial<PowerPriceTier>) => {
    setEditTiers((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const handleApplyPreset = (presetType: 'PLANO_VS_RX' | 'THREE_TIER' | 'TORIC') => {
    if (!editingProduct) return;
    const base = Number(editingProduct.salePriceQar ?? editingProduct.basePriceQar ?? 100);

    if (presetType === 'PLANO_VS_RX') {
      setEditTiers([
        {
          id: `tier_plano_${Date.now()}`,
          name: 'Plano (0.00 / No Power)',
          minPower: 0,
          maxPower: 0,
          priceQar: base,
          requiresCylinder: false,
          requiresAdd: false,
        },
        {
          id: `tier_rx_${Date.now()}`,
          name: 'Prescription (-0.50 to -12.00)',
          minPower: -12.00,
          maxPower: -0.50,
          priceQar: base + 20,
          requiresCylinder: false,
          requiresAdd: false,
        },
      ]);
    } else if (presetType === 'THREE_TIER') {
      setEditTiers([
        {
          id: `tier_plano_${Date.now()}`,
          name: 'Plano (0.00)',
          minPower: 0,
          maxPower: 0,
          priceQar: base,
          requiresCylinder: false,
          requiresAdd: false,
        },
        {
          id: `tier_std_${Date.now()}`,
          name: 'Standard RX (-0.50 to -6.00)',
          minPower: -6.00,
          maxPower: -0.50,
          priceQar: base + 20,
          requiresCylinder: false,
          requiresAdd: false,
        },
        {
          id: `tier_high_${Date.now()}`,
          name: 'High Power (-6.25 to -12.00)',
          minPower: -12.00,
          maxPower: -6.25,
          priceQar: base + 50,
          requiresCylinder: false,
          requiresAdd: false,
        },
      ]);
    } else if (presetType === 'TORIC') {
      setEditTiers([
        {
          id: `tier_sphere_${Date.now()}`,
          name: 'Spherical Lenses',
          minPower: -12.00,
          maxPower: 0,
          priceQar: base,
          requiresCylinder: false,
          requiresAdd: false,
        },
        {
          id: `tier_toric_${Date.now()}`,
          name: 'Toric / Astigmatism (with Cylinder)',
          priceQar: base + 50,
          requiresCylinder: true,
          requiresAdd: false,
        },
      ]);
    }
  };

  const handleSaveTiers = async () => {
    if (!editingProduct) return;
    setIsSavingTiers(true);
    try {
      const res = await fetch('/api/products', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingProduct.id,
          powerPriceTiers: editTiers,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const updated = { ...editingProduct, powerPriceTiers: editTiers };
        setEditingProduct(updated);
        setProducts((prev) => prev.map((p) => (p.id === editingProduct.id ? updated : p)));
        showToast('Pricing Tiers Saved', `Saved ${editTiers.length} tier(s) for ${editingProduct.titleEn}`, true);
      } else {
        showToast('Save Failed', data.error || 'Failed to save pricing tiers', false);
      }
    } catch (err: unknown) {
      showToast('Save Error', err instanceof Error ? err.message : 'Network error saving tiers', false);
    } finally {
      setIsSavingTiers(false);
    }
  };

  const handleImageUpload = (productId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      alert('Image file size must be less than 2MB');
      return;
    }

    setUploadingImage(true);
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const dataUrl = ev.target?.result as string;
      try {
        const res = await fetch('/api/products', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: productId,
            imageUrl: dataUrl,
          }),
        });
        const data = await res.json();
        if (data.success) {
          setEditingProduct((prev) => (prev ? { ...prev, imageUrl: dataUrl } : null));
          setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, imageUrl: dataUrl } : p)));
          showToast('Image Updated', 'Product photo updated successfully', true);
        }
      } catch (err) {
        console.error('Image update failed:', err);
      } finally {
        setUploadingImage(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveImage = async (productId: string) => {
    try {
      const res = await fetch('/api/products', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: productId,
          imageUrl: null,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setEditingProduct((prev) => (prev ? { ...prev, imageUrl: null } : null));
        setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, imageUrl: null } : p)));
        showToast('Image Removed', 'Product photo removed', true);
      }
    } catch (err) {
      console.error('Failed to remove image:', err);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    if (!editTitleEn.trim()) {
      setEditError('Product title (English) is required.');
      return;
    }

    setIsSaving(true);
    setEditError('');
    try {
      const payload = {
        id: editingProduct.id,
        titleEn: editTitleEn.trim(),
        titleAr: editTitleAr.trim() || null,
        brandName: editBrandName.trim() || null,
        productType: editProductType,
        salePriceQar: parseFloat(editSalePrice) || 0,
        basePriceQar: parseFloat(editBasePrice || editSalePrice) || 0,
        costPriceQar: parseFloat(editCostPrice) || 0,
        stockQuantity: (editingProduct.batches && editingProduct.batches.length > 0)
          ? editingProduct.batches.reduce((sum, b) => sum + (b.quantity || 0), 0)
          : (parseInt(editStockQuantity, 10) || 0),
        minStockAlert: parseInt(editMinStockAlert, 10) || 3,
        sku: editSku.trim() || editingProduct.sku,
        barcode: editBarcode.trim() || null,
        baseCurve: editBaseCurve.trim() ? parseFloat(editBaseCurve) : null,
        diameter: editDiameter.trim() ? parseFloat(editDiameter) : null,
        waterContent: editWaterContent.trim() || null,
        material: editMaterial.trim() || null,
        replacementSchedule: editReplacementSchedule.trim() || null,
        descriptionEn: editDescriptionEn.trim() || null,
        tags: editTags
          .split(/[,;]/)
          .map((t) => t.trim())
          .filter(Boolean),
      };

      const res = await fetch('/api/products', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        const updated: ProductItem = {
          ...editingProduct,
          ...payload,
          stockQuantity: data.product?.stockQuantity ?? payload.stockQuantity,
          shopifyProductId: data.product?.shopifyProductId ?? editingProduct.shopifyProductId ?? null,
        };
        setProducts((prev) => prev.map((p) => (p.id === editingProduct.id ? updated : p)));
        setEditingProduct(null);
        showToast(
          'Product Updated',
          `Saved changes for ${updated.titleEn}${data.shopifySynced ? ' & synced to Shopify' : ''}`,
          true
        );
      } else {
        setEditError(data.error || 'Failed to update product');
      }
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Connection error while saving');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitleEn.trim()) {
      setCreateError('Product title (English) is required.');
      return;
    }
    const sale = parseFloat(newSalePrice);
    if (isNaN(sale) || sale < 0) {
      setCreateError('Please enter a valid retail price.');
      return;
    }

    setIsCreating(true);
    setCreateError('');
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleEn: newTitleEn.trim(),
          titleAr: newTitleAr.trim() || undefined,
          brandName: newBrandName.trim() || 'EyeNova',
          productType: newProductType,
          salePriceQar: sale,
          costPriceQar: Math.max(0, parseFloat(newCostPrice) || 0),
          stockQuantity: Math.max(0, parseInt(newStockQty, 10) || 0),
          minStockAlert: parseInt(newMinStockAlert, 10) || 3,
          sku: newSku.trim() || undefined,
          barcode: newBarcode.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        const created: ProductItem = {
          ...data.product,
          salePriceQar: Number(data.product.salePriceQar),
          basePriceQar: Number(data.product.basePriceQar),
          costPriceQar: Number(data.product.costPriceQar || 0),
          stockQuantity: Number(data.product.stockQuantity || 0),
          minStockAlert: Number(data.product.minStockAlert || 3),
          batches: [],
          availablePowers: [],
        };
        setProducts((prev) => [created, ...prev]);
        showToast('Product Created', `Added ${created.titleEn} to catalog`, true);
        setIsCreateModalOpen(false);
        // Reset inputs
        setNewTitleEn('');
        setNewTitleAr('');
        setNewBrandName('');
        setNewSalePrice('');
        setNewCostPrice('');
        setNewStockQty('0');
        setNewSku('');
        setNewBarcode('');
      } else {
        setCreateError(data.error || 'Failed to create product');
      }
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Network error while creating');
    } finally {
      setIsCreating(false);
    }
  };

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    if (!batchNo.trim()) {
      setBatchError('Batch / Lot number is required.');
      return;
    }
    if (!batchExpiry) {
      setBatchError('Expiry date is required.');
      return;
    }

    setIsAddingBatch(true);
    setBatchError('');
    try {
      const res = await fetch('/api/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productTitle: editingProduct.titleEn,
          batchNo: batchNo.trim(),
          specs: batchPower.trim() || 'Plano',
          cylinder: batchCylinder.trim() || undefined,
          axis: batchAxis ? parseInt(batchAxis, 10) : undefined,
          mfgDate: batchMfgDate || undefined,
          expDate: batchExpiry,
          stockQty: batchQty || '1',
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        const addedQty = parseInt(batchQty || '1', 10);
        const updatedBatches = [
          ...(editingProduct.batches || []),
          {
            id: data.batch.id,
            batchNumber: data.batch.batchNumber,
            power: data.batch.power,
            cylinder: data.batch.cylinder || null,
            axis: data.batch.axis ?? null,
            addPower: null,
            quantity: addedQty,
            expiryDate: data.batch.expiryDate,
          },
        ];
        const updatedProduct: ProductItem = {
          ...editingProduct,
          batches: updatedBatches,
          stockQuantity: editingProduct.stockQuantity + addedQty,
        };
        setEditingProduct(updatedProduct);
        setProducts((prev) => prev.map((p) => (p.id === editingProduct.id ? updatedProduct : p)));
        showToast('Batch Added', `Batch ${batchNo.trim()} added with ${addedQty} units`, true);
        setBatchNo('');
        setBatchPower('');
        setBatchCylinder('');
        setBatchAxis('');
        setBatchQty('1');
        setBatchMfgDate('');
        setBatchExpiry('');
      } else {
        setBatchError(data.error || 'Failed to create batch');
      }
    } catch (err: unknown) {
      setBatchError(err instanceof Error ? err.message : 'Error adding batch');
    } finally {
      setIsAddingBatch(false);
    }
  };

  const handleDeleteBatch = async (batchId: string, qty: number) => {
    if (!editingProduct) return;
    if (!confirm('Are you sure you want to remove this batch lot?')) return;

    setBatchError('');
    try {
      const res = await fetch(`/api/batches?id=${encodeURIComponent(batchId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const updatedBatches = (editingProduct.batches || []).filter((b) => b.id !== batchId);
        const updatedProduct: ProductItem = {
          ...editingProduct,
          batches: updatedBatches,
          stockQuantity: Math.max(0, editingProduct.stockQuantity - qty),
        };
        setEditingProduct(updatedProduct);
        setProducts((prev) => prev.map((p) => (p.id === editingProduct.id ? updatedProduct : p)));
        showToast('Batch Removed', 'Batch removed from inventory', true);
      } else {
        const msg = data.error || 'Cannot delete this batch lot.';
        setBatchError(msg);
        showToast('Delete Blocked', msg, false);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete batch';
      setBatchError(msg);
      showToast('Delete Error', msg, false);
    }
  };

  const handleDeleteProduct = async (p: ProductItem) => {
    if (
      !confirm(
        `Delete product '${p.titleEn}' (SKU: ${p.sku})?\n\nSafety Guard: Products with remaining stock, sales history, POs, or audit logs cannot be deleted.`
      )
    ) {
      return;
    }
    setDeletingProductId(p.id);
    try {
      const res = await fetch(`/api/products?id=${encodeURIComponent(p.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setProducts((prev) => prev.filter((item) => item.id !== p.id));
        showToast('Product Deleted', `${p.titleEn} removed from catalog`, true);
      } else {
        showToast('Delete Blocked', data.error || 'Failed to delete product', false);
      }
    } catch (err: unknown) {
      showToast('Error', err instanceof Error ? err.message : 'Delete failed', false);
    } finally {
      setDeletingProductId(null);
    }
  };

  // Derive categories dynamically from loaded products
  const categoryFilters = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of products) {
      const type = p.productType || 'OTHER';
      counts[type] = (counts[type] || 0) + 1;
    }

    const list: { id: string; label: string }[] = [
      { id: 'ALL', label: `All Products (${products.length})` },
    ];

    Object.keys(counts)
      .sort((a, b) => counts[b] - counts[a])
      .forEach((type) => {
        if (counts[type] > 0) {
          list.push({
            id: type,
            label: `${formatCategoryLabel(type)} (${counts[type]})`,
          });
        }
      });

    return list;
  }, [products]);

  // Derive brand filters dynamically from loaded products
  const brandFilters = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of products) {
      const b = p.brandName?.trim() || 'Other';
      counts[b] = (counts[b] || 0) + 1;
    }

    const list: { id: string; label: string; count: number }[] = [
      { id: 'ALL', label: 'All Brands', count: products.length },
    ];

    Object.keys(counts)
      .sort((a, b) => counts[b] - counts[a])
      .forEach((b) => {
        if (counts[b] > 0) {
          list.push({
            id: b,
            label: b,
            count: counts[b],
          });
        }
      });

    return list;
  }, [products]);

  // Comprehensive optical and luxury eyewear brands for dropdown selectors
  const availableBrands = React.useMemo(() => {
    const defaultBrands = [
      'Acuvue',
      'Air Optix',
      'Alcon',
      'Amara',
      'Anesthesia',
      'Bausch + Lomb',
      'Bella',
      'Cartier',
      'CooperVision',
      'Dahab',
      'Dailies',
      'Dior',
      'EyeNova',
      'FreshLook',
      'Gucci',
      'Lens Me',
      'Oakley',
      'Persol',
      'Police',
      'Prada',
      'Ray-Ban',
      'Silhouette',
      'Solotica',
      'Tom Ford',
      'Vogue',
    ];
    const set = new Set<string>(defaultBrands);
    brandDirectory.forEach((b) => {
      if (b.nameEn && b.nameEn.trim()) set.add(b.nameEn.trim());
    });
    products.forEach((p) => {
      if (p.brandName && p.brandName.trim()) {
        set.add(p.brandName.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products, brandDirectory]);

  const categoryOptions = React.useMemo<SelectOption[]>(() => {
    return STANDARD_CATEGORIES.map((cat) => ({
      value: cat.value,
      label: cat.label,
    }));
  }, []);

  const editBrandOptions = React.useMemo<SelectOption[]>(() => {
    const list: SelectOption[] = availableBrands.map((b) => ({ value: b, label: b }));
    if (editBrandName && !availableBrands.includes(editBrandName)) {
      list.unshift({ value: editBrandName, label: editBrandName });
    }
    return list;
  }, [availableBrands, editBrandName]);

  const newBrandOptions = React.useMemo<SelectOption[]>(() => {
    const list: SelectOption[] = availableBrands.map((b) => ({ value: b, label: b }));
    if (newBrandName && !availableBrands.includes(newBrandName)) {
      list.unshift({ value: newBrandName, label: newBrandName });
    }
    return list;
  }, [availableBrands, newBrandName]);

  async function fetchBrands() {
    try {
      const res = await fetch('/api/brands');
      const data = await res.json();
      if (res.ok && data.brands) {
        setBrandDirectory(data.brands);
      }
    } catch (err) {
      console.error('Error loading brands:', err);
    }
  }

  async function fetchProducts() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '500');

      const [res] = await Promise.all([
        fetch(`/api/products?${params.toString()}`),
        fetchBrands(),
      ]);
      const data = await res.json();
      if (data.products) setProducts(data.products);
    } catch (err) {
      console.error('Error loading products:', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    params.set('limit', '500');
    fetch(`/api/products?${params.toString()}`)
      .then((res) => res.json())
      .then((data) => {
        if (active && data.products) setProducts(data.products);
      })
      .catch((err) => {
        console.error('Error loading products:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    fetchBrands();
    return () => {
      active = false;
    };
  }, []);

  const columns: Column<ProductItem>[] = [
    {
      key: 'titleEn',
      header: 'Product',
      render: (p) => (
        <div className="truncate">
          <span className="font-medium text-[#0B1220] truncate block leading-tight">{p.titleEn}</span>
          <span className="text-[10px] text-slate-400 font-mono uppercase tracking-wider block leading-tight truncate">
            {p.brandName || 'EyeNova'}
          </span>
        </div>
      ),
    },
    {
      key: 'sku',
      header: 'SKU / Barcode',
      priority: 'standard',
      render: (p) => (
        <div className="truncate font-mono">
          <span className="text-xs text-[#0B1220] truncate block leading-tight">{p.sku}</span>
          <span className="text-[10px] text-slate-400 truncate block leading-tight">{p.barcode || 'No barcode'}</span>
        </div>
      ),
    },
    {
      key: 'productType',
      header: 'Category',
      priority: 'standard',
      render: (p) => (
        <span className="text-[11px] text-slate-600 truncate block">
          {p.productType.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      key: 'salePriceQar',
      header: 'Retail Price',
      align: 'right',
      render: (p) => {
        const tiers = Array.isArray(p.powerPriceTiers)
          ? p.powerPriceTiers
          : typeof p.powerPriceTiers === 'string'
          ? (JSON.parse(p.powerPriceTiers || '[]') as PowerPriceTier[])
          : [];
        const count = tiers.length;
        return (
          <div className="flex flex-col items-end">
            <span className="font-mono font-semibold text-[#0B1220] tabular-nums truncate block">
              {formatQar(p.salePriceQar ?? p.basePriceQar)}
            </span>
            {count > 0 && (
              <span className="text-[9px] font-bold text-[#1D4ED8] bg-[#EFF6FF] px-1.5 py-0.2 rounded border border-[#BFDBFE] mt-0.5">
                {count} {count === 1 ? 'Tier' : 'Tiers'}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'stockQuantity',
      header: 'Stock & In-Stock Powers',
      render: (p) => {
        const status = getStockStatus(p.stockQuantity, p.minStockAlert);
        const inStockBatches = (p.batches || []).filter((b) => (b.quantity ?? 0) > 0);
        const pwrMap = new Map<string, number>();
        for (const b of inStockBatches) {
          const pwr = b.power?.trim() || 'Plano';
          pwrMap.set(pwr, (pwrMap.get(pwr) || 0) + (b.quantity || 0));
        }
        const pwrEntries = Array.from(pwrMap.entries());

        return (
          <div className="flex flex-col gap-1 items-start">
            <StatusIndicator status={status.label} variant={status.variant} />
            {pwrEntries.length > 0 && (
              <div className="flex flex-wrap gap-1 max-w-[220px]">
                {pwrEntries.slice(0, 3).map(([pwr, qty]) => (
                  <span
                    key={pwr}
                    className="inline-flex items-center px-1.5 py-0.5 text-[9px] font-mono rounded bg-[#F8FAFC] text-slate-700 border border-[#E2E8F0]"
                    title={`${pwr}: ${qty} in stock`}
                  >
                    <span>{pwr}</span>
                    <span className="text-[8px] text-slate-500 ml-0.5 font-sans">({qty})</span>
                  </span>
                ))}
                {pwrEntries.length > 3 && (
                  <span
                    className="inline-flex items-center px-1 py-0.5 text-[9px] font-mono rounded bg-[#F8FAFC] text-slate-500 border border-[#E2E8F0]"
                    title={pwrEntries.slice(3).map(([pwr, qty]) => `${pwr} (${qty})`).join(', ')}
                  >
                    +{pwrEntries.length - 3} more
                  </span>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (p) => (
        <div className="flex items-center justify-end gap-1.5">
          <button
            onClick={() => openProductModal(p, 'EDIT')}
            className="min-h-[32px] px-2.5 py-1 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-md text-xs font-mono transition cursor-pointer flex items-center gap-1 shadow-2xs"
            title="Edit product, pricing, stock and specs"
          >
            <Pencil size={11} />
            <span>Edit</span>
          </button>
          <button
            onClick={() => openProductModal(p, 'VIEW')}
            className="min-h-[32px] px-2.5 py-1 bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] border border-[#E2E8F0] text-slate-700 rounded-md text-xs font-mono transition cursor-pointer flex items-center gap-1"
            title="View specifications & batches"
          >
            <Eye size={11} />
            <span>Details</span>
          </button>
          <button
            onClick={() => handleDeleteProduct(p)}
            disabled={deletingProductId === p.id}
            className="min-h-[32px] px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-md text-xs font-mono transition cursor-pointer flex items-center gap-1 disabled:opacity-50"
            title="Guarded delete (requires 0 stock & zero sales/PO history)"
          >
            {deletingProductId === p.id ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
          </button>
        </div>
      ),
    },
  ];

  return (
    <Shell
      title="Product Catalog & Inventory Master"
      subtitle="Master Product Directory, Inventory Levels & Retail Pricing"
    >
      <div className="p-3 sm:p-5 space-y-4 pb-10">
        {/* Page Header (Single-Line) with New Product Action */}
        <PageHeader
          title="Products Catalog"
          subtitle={`${products.length} Products`}
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search SKU, Barcode, Title, Brand..."
          filters={categoryFilters}
          activeFilter={selectedCategory}
          onFilterChange={setSelectedCategory}
          primaryAction={{
            label: 'New Product',
            onClick: () => setIsCreateModalOpen(true),
            icon: Plus,
          }}
          secondaryAction={{
            label: 'Bulk Excel Availability',
            onClick: () => setIsBulkModalOpen(true),
            icon: FileSpreadsheet,
          }}
        />

        {/* Stock Health Filters & Utility Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 py-2 px-3 bg-white border border-[#E2E8F0] rounded-xl text-xs shadow-2xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wider font-semibold mr-1">
              Health:
            </span>
            {(
              [
                { id: 'ALL', label: 'All Stock' },
                { id: 'LOW', label: 'Low Stock' },
                { id: 'EXPIRING', label: 'Expiring <=90d' },
                { id: 'EXPIRED', label: 'Expired Lots' },
              ] as const
            ).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => setStockHealthFilter(h.id)}
                className={`min-h-[28px] px-2.5 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer transition ${
                  stockHealthFilter === h.id
                    ? h.id === 'EXPIRED'
                      ? 'bg-rose-700 text-white'
                      : h.id === 'EXPIRING' || h.id === 'LOW'
                      ? 'bg-amber-600 text-white'
                      : 'bg-[#0B1220] text-white'
                    : 'bg-[#F8FAFC] text-slate-600 border border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                }`}
              >
                {h.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setBrandModalError('');
                setIsBrandsModalOpen(true);
              }}
              className="min-h-[30px] px-2.5 py-1 bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-slate-800 border border-[#E2E8F0] rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition"
            >
              <Tag size={12} />
              <span>Manage Brands ({brandDirectory.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const nowMs = Date.now();
                const filteredForPdf = products.filter((p) => {
                  if (selectedCategory !== 'ALL' && p.productType !== selectedCategory) return false;
                  if (selectedBrand !== 'ALL' && p.brandName?.trim() !== selectedBrand) return false;
                  if (stockHealthFilter === 'LOW' && p.stockQuantity > p.minStockAlert) return false;
                  if (stockHealthFilter === 'EXPIRED') {
                    const hasExp = (p.batches || []).some(
                      (b) => (b.quantity || 0) > 0 && b.expiryDate && new Date(b.expiryDate).getTime() < nowMs
                    );
                    if (!hasExp) return false;
                  }
                  if (stockHealthFilter === 'EXPIRING') {
                    const cutoff = nowMs + 90 * 86400000;
                    const hasWarn = (p.batches || []).some(
                      (b) =>
                        (b.quantity || 0) > 0 &&
                        b.expiryDate &&
                        new Date(b.expiryDate).getTime() >= nowMs &&
                        new Date(b.expiryDate).getTime() <= cutoff
                    );
                    if (!hasWarn) return false;
                  }
                  if (search.trim()) {
                    const q = search.trim().toLowerCase();
                    const hay = `${p.titleEn} ${p.brandName || ''} ${p.sku} ${p.barcode || ''}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                  }
                  return true;
                });
                downloadProductsPdf(filteredForPdf, {
                  filterLabel: `${selectedCategory} · ${selectedBrand} · ${stockHealthFilter}`,
                });
              }}
              className="min-h-[30px] px-2.5 py-1 bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE] rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition"
            >
              <Download size={12} />
              <span>Export Catalog PDF</span>
            </button>
          </div>
        </div>

        {/* Brand Filter Bar */}
        {brandFilters.length > 2 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs py-1.5 px-2.5 bg-white border border-[#E2E8F0] rounded-xl shadow-2xs">
            <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wider shrink-0 font-semibold">Brand:</span>
            {brandFilters.map((b) => {
              const isSelected = selectedBrand === b.id;
              return (
                <button
                  key={b.id}
                  onClick={() => setSelectedBrand(b.id)}
                  className={`min-h-[30px] px-2.5 py-0.5 rounded-md text-[11px] whitespace-nowrap transition cursor-pointer shrink-0 flex items-center gap-1 ${
                    isSelected
                      ? 'bg-[#1D4ED8] text-white font-semibold shadow-2xs'
                      : 'bg-[#F8FAFC] text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] border border-[#E2E8F0]'
                  }`}
                >
                  <span>{b.label}</span>
                  <span className={`text-[10px] tabular-nums ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                    ({b.count})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Universal DataTable */}
        <DataTable
          data={products}
          columns={columns}
          keyExtractor={(p) => p.id}
          loading={loading}
          searchQuery={search}
          searchFields={[
            (p) => p.titleEn,
            (p) => p.brandName || '',
            (p) => p.sku,
            (p) => p.barcode || '',
          ]}
          filterFn={(p) => {
            if (selectedCategory !== 'ALL' && p.productType !== selectedCategory) return false;
            if (selectedBrand !== 'ALL' && p.brandName?.trim() !== selectedBrand) return false;
            if (stockHealthFilter === 'LOW') {
              return p.stockQuantity <= p.minStockAlert;
            }
            if (stockHealthFilter === 'EXPIRED') {
              const nowMs = Date.now();
              return (p.batches || []).some(
                (b) => (b.quantity || 0) > 0 && b.expiryDate && new Date(b.expiryDate).getTime() < nowMs
              );
            }
            if (stockHealthFilter === 'EXPIRING') {
              const nowMs = Date.now();
              const cutoff = nowMs + 90 * 86400000;
              return (p.batches || []).some(
                (b) =>
                  (b.quantity || 0) > 0 &&
                  b.expiryDate &&
                  new Date(b.expiryDate).getTime() >= nowMs &&
                  new Date(b.expiryDate).getTime() <= cutoff
              );
            }
            return true;
          }}
          pageSize={15}
          pageSizeOptions={[15, 25, 50, 100]}
          renderCard={(p) => {
            const status = getStockStatus(p.stockQuantity, p.minStockAlert);
            return (
              <>
                <div className="flex items-center justify-between gap-2 min-w-0 pb-1 border-b border-[#E2E8F0]">
                  <div className="flex items-center gap-1.5 min-w-0 truncate font-mono text-[10px]">
                    <span className="font-semibold text-[#0B1220] uppercase">{p.brandName || 'EyeNova'}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{p.sku}</span>
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono truncate shrink-0">
                    {p.productType.replace(/_/g, ' ')}
                  </span>
                </div>

                <div className="py-0.5">
                  <span className="font-semibold text-xs text-[#0B1220] truncate block">
                    {p.titleEn}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0]">
                  <span className="font-mono font-semibold text-xs text-[#0B1220] tabular-nums">
                    {formatQar(p.salePriceQar ?? p.basePriceQar)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <StatusIndicator status={status.label} variant={status.variant} />
                    <button
                      onClick={() => openProductModal(p, 'EDIT')}
                      className="min-h-[36px] px-3 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg text-[11px] font-mono font-semibold cursor-pointer transition"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => openProductModal(p, 'VIEW')}
                      className="min-h-[36px] px-3 bg-[#F8FAFC] border border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-slate-700 rounded-lg text-[11px] font-mono cursor-pointer transition"
                    >
                      View
                    </button>
                  </div>
                </div>
              </>
            );
          }}
        />

        {/* =========================================================================
            PRODUCT INSPECTOR & EDITOR MODAL (View, Edit & Manage Diopter Batches)
            ========================================================================= */}
        <ResponsiveDialog
          open={!!editingProduct}
          onClose={() => setEditingProduct(null)}
          maxWidthClass="sm:max-w-2xl"
          title={editingProduct?.titleEn || 'Product'}
          subtitle={
            editingProduct
              ? `${editingProduct.sku} · Brand: ${editingProduct.brandName || 'EyeNova'} · Stock: ${editingProduct.stockQuantity} units`
              : undefined
          }
          bodyClassName="p-0 flex flex-col flex-1 min-h-0 overflow-hidden"
        >
          {editingProduct && (
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
              {/* Modal Dedicated Tab Switcher */}
              <div className="px-3 sm:px-4 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] overflow-x-auto no-scrollbar shrink-0">
                <div className="flex items-center gap-1.5 min-w-max text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setModalTab('EDIT')}
                    className={`min-h-[34px] px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                      modalTab === 'EDIT'
                        ? 'bg-white text-[#1D4ED8] shadow-2xs font-semibold border border-[#BFDBFE]'
                        : 'text-slate-600 hover:text-[#0B1220] hover:bg-slate-200/60'
                    }`}
                  >
                    <Pencil size={12} />
                    <span>Edit Info</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('BATCHES')}
                    className={`min-h-[34px] px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                      modalTab === 'BATCHES'
                        ? 'bg-white text-[#1D4ED8] shadow-2xs font-semibold border border-[#BFDBFE]'
                        : 'text-slate-600 hover:text-[#0B1220] hover:bg-slate-200/60'
                    }`}
                  >
                    <Layers size={12} />
                    <span>Batches ({editingProduct.batches?.length || 0})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('TIERS')}
                    className={`min-h-[34px] px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                      modalTab === 'TIERS'
                        ? 'bg-white text-[#1D4ED8] shadow-2xs font-semibold border border-[#BFDBFE]'
                        : 'text-slate-600 hover:text-[#0B1220] hover:bg-slate-200/60'
                    }`}
                  >
                    <DollarSign size={12} />
                    <span>Power Pricing ({editTiers.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('VIEW')}
                    className={`min-h-[34px] px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                      modalTab === 'VIEW'
                        ? 'bg-white text-[#1D4ED8] shadow-2xs font-semibold border border-[#BFDBFE]'
                        : 'text-slate-600 hover:text-[#0B1220] hover:bg-slate-200/60'
                    }`}
                  >
                    <Eye size={12} />
                    <span>Specs</span>
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="flex-1 overflow-y-auto p-4 min-h-0 space-y-4">
                {/* TAB 1: EDIT PRODUCT DETAILS */}
                {modalTab === 'EDIT' && (
                  <form onSubmit={handleSaveProduct} className="space-y-4">
                    {editError && (
                      <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded-lg text-xs flex items-center gap-2">
                        <AlertCircle size={14} className="shrink-0" />
                        <span>{editError}</span>
                      </div>
                    )}

                    {/* Image Header with Camera Upload */}
                    <div className="flex items-center gap-3.5 p-3 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0]">
                      <div className="relative group w-16 h-16 rounded-lg bg-white border border-[#E2E8F0] overflow-hidden shrink-0 flex items-center justify-center shadow-2xs">
                        {editingProduct.imageUrl ? (
                          <img
                            src={editingProduct.imageUrl}
                            alt={editingProduct.titleEn}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-[#F1F5F9] flex items-center justify-center text-slate-400 font-mono text-base font-bold">
                            {editingProduct.titleEn.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <label
                          title="Upload or Change Image"
                          className="absolute inset-0 bg-[#0B1220]/70 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white cursor-pointer transition"
                        >
                          <Camera size={16} />
                          <input
                            type="file"
                            accept="image/*"
                            disabled={uploadingImage}
                            className="hidden"
                            onChange={(e) => handleImageUpload(editingProduct.id, e)}
                          />
                        </label>
                      </div>

                      <div className="flex-1 min-w-0">
                        <span className="text-xs font-semibold text-[#0B1220] block truncate">
                          Product Image & Visual Representation
                        </span>
                        <span className="text-[11px] text-slate-500 block truncate">
                          JPG, PNG or WEBP (Max 2MB). Shown in POS cart, catalog & receipts.
                        </span>
                        <div className="mt-1.5 flex items-center gap-3">
                          <label className="text-xs text-[#1D4ED8] hover:text-[#1E40AF] font-semibold cursor-pointer flex items-center gap-1">
                            <Upload size={12} />
                            <span>{uploadingImage ? 'Uploading photo...' : 'Upload Image'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingImage}
                              className="hidden"
                              onChange={(e) => handleImageUpload(editingProduct.id, e)}
                            />
                          </label>
                          {editingProduct.imageUrl && (
                            <button
                              type="button"
                              onClick={() => handleRemoveImage(editingProduct.id)}
                              className="text-xs text-red-600 hover:text-red-800 font-medium cursor-pointer"
                            >
                              Remove photo
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Basic Info Fields */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Product Name (English) *
                        </label>
                        <input
                          type="text"
                          required
                          value={editTitleEn}
                          onChange={(e) => setEditTitleEn(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs text-[#0B1220] focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 focus:outline-none"
                          placeholder="e.g. 1 Day Acuvue Moist"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Product Name (Arabic)
                          <span className="text-[10px] text-slate-400 font-normal ml-1">(Optional)</span>
                        </label>
                        <input
                          type="text"
                          dir="auto"
                          value={editTitleAr}
                          onChange={(e) => setEditTitleAr(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs text-[#0B1220] focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 focus:outline-none"
                          placeholder="الاسم بالعربية (اختياري)"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Brand / Manufacturer
                        </label>
                        <SearchableSelect
                          value={editBrandName}
                          onChange={setEditBrandName}
                          options={editBrandOptions}
                          placeholder="Select Brand / Manufacturer..."
                          searchPlaceholder="Search brand..."
                          allowClear
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Product Category
                        </label>
                        <SearchableSelect
                          value={editProductType}
                          onChange={setEditProductType}
                          options={categoryOptions}
                          placeholder="Select Category..."
                          searchPlaceholder="Search category..."
                        />
                      </div>
                    </div>

                    {/* Pricing & Stock Alert */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-[#F8FAFC] p-3 rounded-lg border border-[#E2E8F0]">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Retail Price (QAR) *
                        </label>
                        <input
                          type="number"
                          step="0.25"
                          min="0"
                          required
                          value={editSalePrice}
                          onChange={(e) => setEditSalePrice(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs font-mono font-semibold text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Unit Cost (QAR)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={editCostPrice}
                          onChange={(e) => setEditCostPrice(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs font-mono text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Stock Qty {(editingProduct.batches?.length || 0) > 0 ? '(Batch-Managed)' : ''}
                        </label>
                        <input
                          type="number"
                          min="0"
                          disabled={(editingProduct.batches?.length || 0) > 0}
                          value={editStockQuantity}
                          onChange={(e) => setEditStockQuantity(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs font-mono text-[#0B1220] focus:outline-none focus:border-[#1D4ED8] bg-white disabled:bg-[#F1F5F9] disabled:text-slate-500"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Low Stock Alert
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={editMinStockAlert}
                          onChange={(e) => setEditMinStockAlert(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs font-mono text-slate-700 focus:outline-none focus:border-[#1D4ED8] bg-white"
                        />
                      </div>
                    </div>

                    {/* Barcodes & Identifiers */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          SKU Identifier
                        </label>
                        <input
                          type="text"
                          value={editSku}
                          onChange={(e) => setEditSku(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs font-mono text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Barcode / EAN
                        </label>
                        <input
                          type="text"
                          value={editBarcode}
                          onChange={(e) => setEditBarcode(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs font-mono text-[#0B1220] focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Optical Specs & Tags (Synced to Shopify) */}
                    <div className="p-3 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                          Optical Specifications &amp; Shopify Metadata
                        </span>
                        {editingProduct.shopifyProductId && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700">
                            Shopify #{editingProduct.shopifyProductId}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Base Curve</label>
                          <input
                            type="text"
                            value={editBaseCurve}
                            onChange={(e) => setEditBaseCurve(e.target.value)}
                            placeholder="8.6"
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Diameter</label>
                          <input
                            type="text"
                            value={editDiameter}
                            onChange={(e) => setEditDiameter(e.target.value)}
                            placeholder="14.2"
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Water %</label>
                          <input
                            type="text"
                            value={editWaterContent}
                            onChange={(e) => setEditWaterContent(e.target.value)}
                            placeholder="38%"
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Material</label>
                          <input
                            type="text"
                            value={editMaterial}
                            onChange={(e) => setEditMaterial(e.target.value)}
                            placeholder="Polymacon"
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Replacement</label>
                          <input
                            type="text"
                            value={editReplacementSchedule}
                            onChange={(e) => setEditReplacementSchedule(e.target.value)}
                            placeholder="Monthly"
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Product Tags (comma-separated)</label>
                          <input
                            type="text"
                            value={editTags}
                            onChange={(e) => setEditTags(e.target.value)}
                            placeholder="monthly, colored, best-seller"
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Description (En)</label>
                          <input
                            type="text"
                            value={editDescriptionEn}
                            onChange={(e) => setEditDescriptionEn(e.target.value)}
                            placeholder="Optional storefront description..."
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Form Action Buttons */}
                    <div className="pt-3 flex items-center justify-end gap-2 border-t border-[#E2E8F0]">
                      <button
                        type="button"
                        onClick={() => setEditingProduct(null)}
                        className="min-h-[40px] px-4 border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] rounded-lg text-xs font-medium cursor-pointer transition"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSaving}
                        className="min-h-[40px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition disabled:opacity-50 shadow-xs"
                      >
                        {isSaving ? (
                          <>
                            <Loader2 size={13} className="animate-spin" />
                            <span>Saving Changes...</span>
                          </>
                        ) : (
                          <>
                            <Save size={13} />
                            <span>Save Product</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}

                {/* TAB 2: BATCHES & DIOPTERS MANAGEMENT */}
                {modalTab === 'BATCHES' && (
                  <div className="space-y-4">
                    {/* Add Diopter Batch Form */}
                    <form onSubmit={handleAddBatch} className="p-3 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0] space-y-2.5">
                      <span className="text-xs font-semibold text-[#0B1220] block">
                        + Register New Batch / Diopter Stock
                      </span>

                      {batchError && (
                        <div className="p-2 bg-red-50 border border-red-200 text-red-700 rounded text-xs">
                          {batchError}
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Batch / Lot *</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. LOT-202611"
                            value={batchNo}
                            onChange={(e) => setBatchNo(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Diopter Power</label>
                          <input
                            type="text"
                            placeholder="e.g. -2.50 or Plano"
                            value={batchPower}
                            onChange={(e) => setBatchPower(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Quantity (Units)</label>
                          <input
                            type="number"
                            min="1"
                            value={batchQty}
                            onChange={(e) => setBatchQty(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Expiry Date *</label>
                          <input
                            type="date"
                            required
                            value={batchExpiry}
                            onChange={(e) => setBatchExpiry(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Cylinder (CYL)</label>
                          <input
                            type="text"
                            placeholder="e.g. -0.75"
                            value={batchCylinder}
                            onChange={(e) => setBatchCylinder(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Axis (1-180)</label>
                          <input
                            type="number"
                            min="1"
                            max="180"
                            placeholder="e.g. 90"
                            value={batchAxis}
                            onChange={(e) => setBatchAxis(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Mfg Date</label>
                          <input
                            type="date"
                            value={batchMfgDate}
                            onChange={(e) => setBatchMfgDate(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono bg-white focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end pt-1">
                        <button
                          type="submit"
                          disabled={isAddingBatch}
                          className="px-3 py-1 bg-[#0B1220] text-white hover:bg-[#131C2E] rounded text-xs font-medium cursor-pointer flex items-center gap-1 transition"
                        >
                          {isAddingBatch ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />}
                          <span>Add Diopter Batch</span>
                        </button>
                      </div>
                    </form>

                    {/* Existing Batches List */}
                    <div>
                      <span className="text-[11px] font-mono uppercase text-slate-500 font-semibold block mb-1.5">
                        Registered Inventory Batches ({editingProduct.batches?.length || 0})
                      </span>

                      {editingProduct.batches && editingProduct.batches.length > 0 ? (
                        <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0] max-h-56 overflow-y-auto">
                          {editingProduct.batches.map((b) => (
                            <div key={b.id} className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs font-mono hover:bg-[#F8FAFC] transition">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="font-semibold text-[#0B1220]">{b.batchNumber}</span>
                                  <span className="text-slate-600">
                                    PWR: {b.power || 'Plano'}
                                    {b.cylinder ? ` · CYL: ${b.cylinder}` : ''}
                                    {b.axis ? ` · AX: ${b.axis}°` : ''}
                                  </span>
                                  {b.expiryDate && (
                                    <span className="text-slate-400 text-[11px]">
                                      Exp: {formatQatarDate(b.expiryDate)}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-2 pt-1 sm:pt-0 border-t border-[#E2E8F0] sm:border-t-0 shrink-0">
                                <span className="font-semibold text-[#0B1220] tabular-nums">
                                  {b.quantity} pcs
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteBatch(b.id, b.quantity)}
                                  className="p-1 text-rose-600 hover:bg-rose-50 rounded border border-rose-200/70 transition cursor-pointer"
                                  title="Delete empty batch lot (blocked if qty > 0 or linked to sales/write-offs)"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-4 text-center border border-dashed border-[#CBD5E1] rounded-lg text-slate-400 text-xs">
                          No distinct lot batches recorded. Add a batch above to track separate diopters.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB: POWER PRICING TIERS */}
                {modalTab === 'TIERS' && (
                  <div className="space-y-4">
                    <div className="p-3 bg-[#EFF6FF] rounded-xl border border-[#BFDBFE] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h4 className="font-bold text-xs text-[#0B1220] flex items-center gap-1.5">
                          <DollarSign size={14} className="text-[#1D4ED8]" />
                          Power &amp; Prescription Price Tiers
                        </h4>
                        <p className="text-[11px] text-slate-700 mt-0.5">
                          Set custom retail prices for Plano (0.00), standard powers, high powers, or toric lenses. POS and online cart auto-select the right price.
                        </p>
                      </div>

                      {/* Quick Presets */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-semibold text-[#1D4ED8]">Presets:</span>
                        <button
                          type="button"
                          onClick={() => handleApplyPreset('PLANO_VS_RX')}
                          className="min-h-[30px] px-2.5 py-1 bg-white hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-[10px] font-semibold rounded-md shadow-2xs cursor-pointer transition flex items-center gap-1"
                        >
                          <Sparkles size={10} className="text-[#1D4ED8]" /> Plano vs RX (+20)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplyPreset('THREE_TIER')}
                          className="min-h-[30px] px-2.5 py-1 bg-white hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-[10px] font-semibold rounded-md shadow-2xs cursor-pointer transition flex items-center gap-1"
                        >
                          3-Tier (Plano/Std/High)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplyPreset('TORIC')}
                          className="min-h-[30px] px-2.5 py-1 bg-white hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-[10px] font-semibold rounded-md shadow-2xs cursor-pointer transition flex items-center gap-1"
                        >
                          Toric / Astigmatism
                        </button>
                      </div>
                    </div>

                    {/* Active Tiers List */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#0B1220]">
                          Configured Tiers ({editTiers.length})
                        </span>
                        {editTiers.length === 0 && (
                          <span className="text-[11px] text-slate-500 italic">
                            No tiers active — product sells at flat base price ({formatQar(editingProduct.salePriceQar ?? editingProduct.basePriceQar)}).
                          </span>
                        )}
                      </div>

                      {editTiers.length > 0 && (
                        <div className="border border-[#E2E8F0] rounded-lg overflow-hidden bg-white shadow-2xs divide-y divide-[#E2E8F0]">
                          {/* Desktop Grid Header */}
                          <div className="hidden sm:grid sm:grid-cols-12 gap-2 p-2.5 bg-[#F8FAFC] text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                            <div className="col-span-4">Tier Name</div>
                            <div className="col-span-4">Power Range / Condition</div>
                            <div className="col-span-3 text-right">Retail Price (QAR)</div>
                            <div className="col-span-1 text-center">Action</div>
                          </div>

                          {editTiers.map((tier) => (
                            <div key={tier.id} className="p-3 sm:p-2.5 hover:bg-[#F8FAFC] transition">
                              {/* Mobile Stacked Card View - No truncation, fully readable */}
                              <div className="sm:hidden space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="font-semibold text-[#0B1220] text-xs flex items-center gap-1.5 min-w-0 flex-1">
                                    <span className="w-2 h-2 rounded-full bg-[#1D4ED8] shrink-0" />
                                    <span className="break-words leading-tight">{tier.name}</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveTier(tier.id)}
                                    className="w-8 h-8 flex items-center justify-center text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded shrink-0 transition cursor-pointer"
                                    title="Remove Tier"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E2E8F0] font-mono text-xs">
                                  <div className="text-[11px] text-slate-600">
                                    {tier.requiresCylinder ? (
                                      <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] text-[10px] font-semibold">
                                        Toric (Cyl)
                                      </span>
                                    ) : tier.requiresAdd ? (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                                        Multifocal (Add)
                                      </span>
                                    ) : (tier.minPower === 0 && tier.maxPower === 0) || tier.name.toLowerCase().includes('plano') ? (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                        Plano 0.00
                                      </span>
                                    ) : tier.minPower !== null && tier.minPower !== undefined && tier.maxPower !== null && tier.maxPower !== undefined ? (
                                      <span className="font-semibold">{tier.minPower > 0 ? `+${tier.minPower}` : tier.minPower} to {tier.maxPower > 0 ? `+${tier.maxPower}` : tier.maxPower}</span>
                                    ) : (
                                      <span className="text-slate-400 italic">All powers</span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0 font-mono">
                                    <input
                                      type="number"
                                      step="0.5"
                                      min="0"
                                      value={tier.priceQar}
                                      onChange={(e) => handleUpdateTierField(tier.id, { priceQar: parseFloat(e.target.value) || 0 })}
                                      className="w-20 min-h-[34px] px-2 py-1 text-right font-bold text-[15px] sm:text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded focus:bg-white focus:border-[#1D4ED8] focus:outline-hidden"
                                    />
                                    <span className="text-[10px] text-slate-500 font-semibold">QAR</span>
                                  </div>
                                </div>
                              </div>

                              {/* Desktop Table Grid View (Inline Editable Name, Min, Max, Cyl, Add, Price) */}
                              <div className="hidden sm:grid sm:grid-cols-12 gap-1.5 items-center text-xs">
                                <div className="col-span-3 min-w-0">
                                  <input
                                    type="text"
                                    value={tier.name}
                                    onChange={(e) => handleUpdateTierField(tier.id, { name: e.target.value })}
                                    className="w-full px-2 py-1 text-xs font-medium text-[#0B1220] bg-[#F8FAFC] border border-[#CBD5E1] rounded focus:bg-white focus:border-[#1D4ED8] focus:outline-hidden"
                                    placeholder="Tier name"
                                  />
                                </div>

                                <div className="col-span-3 flex items-center gap-1 font-mono text-[11px]">
                                  <input
                                    type="number"
                                    step="0.25"
                                    value={tier.minPower ?? ''}
                                    onChange={(e) =>
                                      handleUpdateTierField(tier.id, {
                                        minPower: e.target.value.trim() === '' ? null : parseFloat(e.target.value),
                                      })
                                    }
                                    placeholder="Min"
                                    className="w-1/2 px-1.5 py-1 text-center text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded focus:bg-white"
                                  />
                                  <input
                                    type="number"
                                    step="0.25"
                                    value={tier.maxPower ?? ''}
                                    onChange={(e) =>
                                      handleUpdateTierField(tier.id, {
                                        maxPower: e.target.value.trim() === '' ? null : parseFloat(e.target.value),
                                      })
                                    }
                                    placeholder="Max"
                                    className="w-1/2 px-1.5 py-1 text-center text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded focus:bg-white"
                                  />
                                </div>

                                <div className="col-span-2 flex items-center gap-2 justify-center text-[10px] font-semibold">
                                  <label className="inline-flex items-center gap-1 cursor-pointer" title="Requires Cylinder (Toric)">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(tier.requiresCylinder)}
                                      onChange={(e) => handleUpdateTierField(tier.id, { requiresCylinder: e.target.checked })}
                                    />
                                    <span>Cyl</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1 cursor-pointer" title="Requires Add Power (Multifocal)">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(tier.requiresAdd)}
                                      onChange={(e) => handleUpdateTierField(tier.id, { requiresAdd: e.target.checked })}
                                    />
                                    <span>Add</span>
                                  </label>
                                </div>

                                <div className="col-span-3 flex justify-end items-center gap-1 font-mono">
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    value={tier.priceQar}
                                    onChange={(e) => handleUpdateTierField(tier.id, { priceQar: parseFloat(e.target.value) || 0 })}
                                    className="w-20 px-2 py-1 text-right font-bold text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded focus:bg-white focus:border-[#1D4ED8] focus:outline-hidden"
                                  />
                                  <span className="text-[10px] text-slate-500 font-semibold">QAR</span>
                                </div>

                                <div className="col-span-1 flex justify-center">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveTier(tier.id)}
                                    className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition cursor-pointer"
                                    title="Remove Tier"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Add Custom Tier Form */}
                    <form onSubmit={handleAddTier} className="p-3 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#0B1220] flex items-center gap-1.5">
                          <Plus size={13} className="text-slate-600" /> Add Custom Tier Rule
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Tier Name *</label>
                          <input
                            type="text"
                            placeholder="e.g. Standard RX"
                            value={tierName}
                            onChange={(e) => setTierName(e.target.value)}
                            className="w-full min-h-[36px] px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md text-[15px] sm:text-xs focus:outline-hidden focus:border-[#1D4ED8]"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Power From (Min)</label>
                          <input
                            type="number"
                            step="0.25"
                            placeholder="e.g. -12.00"
                            value={tierMin}
                            onChange={(e) => setTierMin(e.target.value)}
                            disabled={tierRequiresCyl || tierRequiresAdd}
                            className="w-full min-h-[36px] px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md text-[15px] sm:text-xs font-mono focus:outline-hidden focus:border-[#1D4ED8] disabled:opacity-40"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Power To (Max)</label>
                          <input
                            type="number"
                            step="0.25"
                            placeholder="e.g. -0.50"
                            value={tierMax}
                            onChange={(e) => setTierMax(e.target.value)}
                            disabled={tierRequiresCyl || tierRequiresAdd}
                            className="w-full min-h-[36px] px-2.5 py-1.5 bg-white border border-[#CBD5E1] rounded-md text-[15px] sm:text-xs font-mono focus:outline-hidden focus:border-[#1D4ED8] disabled:opacity-40"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Retail Price (QAR) *</label>
                          <div className="relative">
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              placeholder="180"
                              value={tierPrice}
                              onChange={(e) => setTierPrice(e.target.value)}
                              className="w-full min-h-[36px] pl-2.5 pr-9 py-1.5 bg-white border border-[#CBD5E1] rounded-md text-[15px] sm:text-xs font-bold font-mono focus:outline-hidden focus:border-[#1D4ED8]"
                            />
                            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-mono">QAR</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <label className="flex items-center gap-1.5 cursor-pointer select-none text-slate-700">
                            <input
                              type="checkbox"
                              checked={tierRequiresCyl}
                              onChange={(e) => {
                                setTierRequiresCyl(e.target.checked);
                                if (e.target.checked) setTierRequiresAdd(false);
                              }}
                              className="w-4 h-4 rounded border-[#CBD5E1] text-[#1D4ED8]"
                            />
                            <span className="text-[11px]">Requires Cylinder (Toric)</span>
                          </label>

                          <label className="flex items-center gap-1.5 cursor-pointer select-none text-slate-700">
                            <input
                              type="checkbox"
                              checked={tierRequiresAdd}
                              onChange={(e) => {
                                setTierRequiresAdd(e.target.checked);
                                if (e.target.checked) setTierRequiresCyl(false);
                              }}
                              className="w-4 h-4 rounded border-[#CBD5E1] text-[#1D4ED8]"
                            />
                            <span className="text-[11px]">Requires Add (Multifocal)</span>
                          </label>
                        </div>

                        <button
                          type="submit"
                          className="min-h-[36px] px-3.5 py-1.5 bg-[#0B1220] text-white rounded-md text-xs font-medium hover:bg-[#131C2E] transition cursor-pointer flex items-center gap-1 shadow-2xs"
                        >
                          <Plus size={12} /> Add Tier
                        </button>
                      </div>
                    </form>

                    {/* Save Button */}
                    <div className="pt-2 flex justify-end items-center gap-2 border-t border-[#E2E8F0]">
                      <button
                        type="button"
                        onClick={handleSaveTiers}
                        disabled={isSavingTiers}
                        className="min-h-[40px] px-4 py-2 bg-[#1D4ED8] text-white rounded-lg text-xs font-bold hover:bg-[#1E40AF] transition cursor-pointer flex items-center gap-1.5 shadow-xs disabled:opacity-50"
                      >
                        {isSavingTiers ? (
                          <>
                            <Loader2 size={13} className="animate-spin" />
                            <span>Saving Changes...</span>
                          </>
                        ) : (
                          <>
                            <Save size={13} />
                            <span>Save Pricing Tiers</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* TAB 3: READ-ONLY SPECIFICATIONS & DETAILS */}
                {modalTab === 'VIEW' && (
                  <div className="space-y-3.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-[#F8FAFC] p-3 rounded-lg border border-[#E2E8F0] text-xs">
                      <div>
                        <span className="text-slate-400 text-[10px] block">Category</span>
                        <span className="font-semibold text-[#0B1220] break-words">{formatCategoryLabel(editingProduct.productType)}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 text-[10px] block">Retail Price</span>
                        <span className="font-mono font-bold text-[#0B1220]">
                          {formatQar(editingProduct.salePriceQar ?? editingProduct.basePriceQar)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 text-[10px] block">Stock on Hand</span>
                        <span className="font-mono font-medium text-[#0B1220]">{editingProduct.stockQuantity} units</span>
                      </div>
                      <div>
                        <span className="text-slate-400 text-[10px] block">Barcode</span>
                        <span className="font-mono text-[#0B1220] break-all">{editingProduct.barcode || 'N/A'}</span>
                      </div>
                    </div>

                    {(editingProduct.baseCurve || editingProduct.diameter || editingProduct.waterContent) && (
                      <div className="p-3 bg-white rounded-lg border border-[#E2E8F0] grid grid-cols-3 gap-2 text-center text-xs font-mono">
                        <div>
                          <span className="text-[10px] text-slate-400 uppercase block">Base Curve</span>
                          <span className="font-semibold text-[#0B1220]">{editingProduct.baseCurve || '—'}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 uppercase block">Diameter</span>
                          <span className="font-semibold text-[#0B1220]">{editingProduct.diameter || '—'}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 uppercase block">Water Content</span>
                          <span className="font-semibold text-[#0B1220]">{editingProduct.waterContent || '—'}</span>
                        </div>
                      </div>
                    )}

                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setModalTab('EDIT')}
                        className="min-h-[40px] px-4 py-1.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                      >
                        <Pencil size={12} />
                        <span>Edit Product Info</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </ResponsiveDialog>

        {/* =========================================================================
            CREATE NEW PRODUCT MODAL (+ New Product)
            ========================================================================= */}
        <ResponsiveDialog
          open={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          maxWidthClass="sm:max-w-lg"
          icon={<Package size={16} className="text-[#1D4ED8]" />}
          title="Add New Product to Catalog"
          subtitle="Register new optical frames, contact lenses or solutions"
          bodyClassName="p-4 sm:p-5"
        >
              <form onSubmit={handleCreateProduct} className="space-y-3">
                {createError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
                    <AlertCircle size={14} className="shrink-0" />
                    <span>{createError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Product Title (English) *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Acuvue Oasys with HydraLuxe"
                      value={newTitleEn}
                      onChange={(e) => setNewTitleEn(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Product Title (Arabic)
                      <span className="text-[10px] text-slate-400 font-normal ml-1">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      dir="auto"
                      placeholder="الاسم بالعربية (اختياري)"
                      value={newTitleAr}
                      onChange={(e) => setNewTitleAr(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Brand / Manufacturer</label>
                    <SearchableSelect
                      value={newBrandName}
                      onChange={setNewBrandName}
                      options={newBrandOptions}
                      placeholder="Select Brand / Manufacturer..."
                      searchPlaceholder="Search brand..."
                      allowClear
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                    <SearchableSelect
                      value={newProductType}
                      onChange={setNewProductType}
                      options={categoryOptions}
                      placeholder="Select Category..."
                      searchPlaceholder="Search category..."
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Retail Price (QAR) *</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      required
                      placeholder="0.00"
                      value={newSalePrice}
                      onChange={(e) => setNewSalePrice(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs font-mono font-medium focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Unit Cost (QAR)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={newCostPrice}
                      onChange={(e) => setNewCostPrice(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs font-mono focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Stock</label>
                    <input
                      type="number"
                      min="0"
                      value={newStockQty}
                      onChange={(e) => setNewStockQty(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs font-mono focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Min Stock Alert</label>
                    <input
                      type="number"
                      min="1"
                      value={newMinStockAlert}
                      onChange={(e) => setNewMinStockAlert(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs font-mono focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">SKU (Optional)</label>
                    <input
                      type="text"
                      placeholder="Leave blank to auto-generate"
                      value={newSku}
                      onChange={(e) => setNewSku(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs font-mono focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Barcode / EAN</label>
                    <input
                      type="text"
                      placeholder="Scan or enter barcode"
                      value={newBarcode}
                      onChange={(e) => setNewBarcode(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-[16px] sm:text-xs font-mono focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-end gap-2 border-t border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => setIsCreateModalOpen(false)}
                    className="min-h-[42px] px-4 border border-[#E2E8F0] text-slate-700 hover:bg-[#F8FAFC] rounded-lg text-xs font-medium cursor-pointer transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isCreating}
                    className="min-h-[42px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition disabled:opacity-50 shadow-xs"
                  >
                    {isCreating ? (
                      <>
                        <Loader2 size={13} className="animate-spin" />
                        <span>Creating...</span>
                      </>
                    ) : (
                      <>
                        <Plus size={13} />
                        <span>Create Product</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
        </ResponsiveDialog>
      </div>

      <BulkAvailabilityModal
        isOpen={isBulkModalOpen}
        onClose={() => setIsBulkModalOpen(false)}
        onSuccess={fetchProducts}
      />

      <ResponsiveDialog
        open={isBrandsModalOpen}
        onClose={() => setIsBrandsModalOpen(false)}
        title="Brand Directory Management"
        subtitle="Create manufacturers and remove unlinked brands"
        maxWidthClass="sm:max-w-lg"
      >
        <div className="p-4 space-y-4">
          {brandModalError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{brandModalError}</span>
            </div>
          )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newBrandDirectoryEn.trim()) return;
              setBrandSaving(true);
              setBrandModalError('');
              try {
                const res = await fetch('/api/brands', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    nameEn: newBrandDirectoryEn.trim(),
                    nameAr: newBrandDirectoryAr.trim() || undefined,
                    countryOfOrigin: newBrandOrigin.trim() || undefined,
                  }),
                });
                const data = await res.json();
                if (!res.ok) {
                  setBrandModalError(data.error || 'Failed to save brand');
                } else {
                  setNewBrandDirectoryEn('');
                  setNewBrandDirectoryAr('');
                  setNewBrandOrigin('');
                  await fetchBrands();
                  showToast('Brand Saved', `Brand '${data.brand.nameEn}' added to directory`, true);
                }
              } catch (err: unknown) {
                setBrandModalError(err instanceof Error ? err.message : 'Network error');
              } finally {
                setBrandSaving(false);
              }
            }}
            className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl grid grid-cols-1 sm:grid-cols-4 gap-2 items-end"
          >
            <div>
              <label className="block text-[10px] font-semibold text-slate-600 mb-1">Brand Name (EN) *</label>
              <input
                type="text"
                required
                placeholder="e.g. Bella"
                value={newBrandDirectoryEn}
                onChange={(e) => setNewBrandDirectoryEn(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-600 mb-1">Arabic Name</label>
              <input
                type="text"
                dir="auto"
                placeholder="بيلا"
                value={newBrandDirectoryAr}
                onChange={(e) => setNewBrandDirectoryAr(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-600 mb-1">Origin Country</label>
              <input
                type="text"
                placeholder="e.g. Korea"
                value={newBrandOrigin}
                onChange={(e) => setNewBrandOrigin(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs bg-white focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={brandSaving}
              className="min-h-[34px] px-3 py-1.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {brandSaving ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
              <span>Add / Save Brand</span>
            </button>
          </form>

          <div className="border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0] max-h-72 overflow-y-auto">
            {brandDirectory.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                No brands registered in directory yet.
              </div>
            ) : (
              brandDirectory.map((b) => (
                <div key={b.id} className="p-2.5 flex items-center justify-between gap-2 text-xs hover:bg-[#F8FAFC]">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0B1220] flex items-center gap-2">
                      <span>{b.nameEn}</span>
                      {b.nameAr && <span className="text-slate-400 font-normal">({b.nameAr})</span>}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {b.countryOfOrigin ? `${b.countryOfOrigin} · ` : ''}
                      {b.productCount} active product{b.productCount === 1 ? '' : 's'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setBrandModalError('');
                      const res = await fetch(`/api/brands?id=${encodeURIComponent(b.id)}`, {
                        method: 'DELETE',
                      });
                      const data = await res.json();
                      if (!res.ok) {
                        setBrandModalError(data.error || 'Cannot delete brand');
                      } else {
                        await fetchBrands();
                        showToast('Brand Deleted', `Removed brand '${b.nameEn}'`, true);
                      }
                    }}
                    className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Delete brand (blocked if linked products exist)"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </ResponsiveDialog>
    </Shell>
  );
}
