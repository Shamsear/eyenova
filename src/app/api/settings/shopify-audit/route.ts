import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin, writeAuditLog } from '@/lib/server-auth';
import { getShopifyAccessToken } from '@/lib/shopify';

export const dynamic = 'force-dynamic';

interface ShopifyVariantInfo {
  variantId: string;
  inventoryItemId: string;
  title: string;
  inventoryQuantity: number;
}

interface ShopifyProductEntry {
  legacyResourceId: string;
  gid: string;
  title: string;
  variants: ShopifyVariantInfo[];
}

export interface VariantDiscrepancyDto {
  variantId: string;
  inventoryItemId: string;
  powerOrTitle: string;
  supabaseQty: number;
  shopifyQty: number;
  diff: number;
}

export interface ShopifyDiscrepancyDto {
  productId: string;
  shopifyProductId: string | null;
  title: string;
  sku: string;
  barcode: string;
  category: string;
  brand: string;
  supabaseStock: number;
  shopifyStock: number;
  difference: number;
  status: 'MATCH' | 'MISMATCH_OVER' | 'MISMATCH_UNDER' | 'NO_SHOPIFY_ID' | 'NOT_FOUND_IN_SHOPIFY';
  variants: VariantDiscrepancyDto[];
}

function matchBatchQuantity(
  batches: Map<string, number> | undefined,
  variantTitle: string,
  isSingleVariant: boolean,
  productStockFallback: number
): number {
  if (!batches || batches.size === 0) {
    return isSingleVariant ? Math.max(0, productStockFallback) : 0;
  }

  if (isSingleVariant) {
    let total = 0;
    for (const q of batches.values()) total += q;
    return total > 0 ? total : Math.max(0, productStockFallback);
  }

  const cleanTitle = (variantTitle || '').trim();
  const cleanLower = cleanTitle.toLowerCase();

  if (batches.has(cleanTitle)) return batches.get(cleanTitle)!;
  for (const [k, v] of batches.entries()) {
    if (k.toLowerCase() === cleanLower) return v;
  }

  // Plano / No Power / 0.00 equivalence (matches POS ShopifySyncService.cs)
  if (
    cleanLower === 'no power' ||
    cleanLower === 'plano' ||
    cleanLower === 'plano (0.00)' ||
    cleanLower.startsWith('plano') ||
    cleanLower === '0.00' ||
    cleanLower === '0'
  ) {
    for (const candidate of ['Plano (0.00)', 'Plano', '0.00', '0', '', 'No Power']) {
      for (const [k, v] of batches.entries()) {
        if (k.toLowerCase() === candidate.toLowerCase()) return v;
      }
    }
    for (const [k, v] of batches.entries()) {
      if (k.toLowerCase().startsWith('plano')) return v;
    }
  }

  // Numeric decimal matching (e.g. -2.5 matches -2.50, +1.0 matches +1.00)
  const parsedVar = parseFloat(cleanTitle.replace(/^\+/, ''));
  if (Number.isFinite(parsedVar)) {
    for (const [k, v] of batches.entries()) {
      const parsedBatch = parseFloat(k.replace(/^\+/, ''));
      if (Number.isFinite(parsedBatch) && parsedVar === parsedBatch) {
        return v;
      }
    }
  }

  return 0;
}

async function resolveShopifyLocationId(domain: string, token: string): Promise<string> {
  const dbLoc = await prisma.storeSetting.findUnique({ where: { key: 'SHOPIFY_LOCATION_ID' } });
  const envLoc = dbLoc?.value?.trim() || process.env.SHOPIFY_LOCATION_ID?.trim();
  if (envLoc) return envLoc;

  try {
    const res = await fetch(`https://${domain}/admin/api/2024-01/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token,
      },
      body: JSON.stringify({
        query: `{ locations(first: 1) { nodes { id name } } }`,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      const firstId = json?.data?.locations?.nodes?.[0]?.id;
      if (firstId) return firstId;
    }
  } catch {}

  return 'gid://shopify/Location/89797132428';
}

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const domain = process.env.SHOPIFY_STORE_DOMAIN?.trim();
    if (!domain) {
      return NextResponse.json(
        { error: 'SHOPIFY_STORE_DOMAIN is not configured on the server.' },
        { status: 400 }
      );
    }

    const token = await getShopifyAccessToken();
    if (!token) {
      return NextResponse.json(
        { error: 'Could not authenticate with Shopify Admin API. Check Shopify credentials.' },
        { status: 400 }
      );
    }

    const [products, batchRows, locationId] = await Promise.all([
      prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          sku: true,
          barcode: true,
          titleEn: true,
          brandName: true,
          productType: true,
          shopifyProductId: true,
          stockQuantity: true,
        },
        orderBy: { titleEn: 'asc' },
      }),
      prisma.$queryRawUnsafe<{ productId: string; power: string; qty: number }[]>(`
        SELECT "productId", COALESCE(TRIM("power"), '') AS "power", COALESCE(SUM("quantity"), 0)::int AS "qty"
        FROM "ProductBatch"
        WHERE "status" = 'ACTIVE'
          AND ("expiryDate" IS NULL OR "expiryDate" >= CURRENT_DATE)
        GROUP BY "productId", COALESCE(TRIM("power"), '')
      `),
      resolveShopifyLocationId(domain, token),
    ]);

    const batchesByProduct = new Map<string, Map<string, number>>();
    for (const row of batchRows) {
      if (!batchesByProduct.has(row.productId)) {
        batchesByProduct.set(row.productId, new Map());
      }
      batchesByProduct.get(row.productId)!.set(row.power, Number(row.qty || 0));
    }

    // Fetch full Shopify catalog via paginated GraphQL (50 products/page)
    const shopifyCatalog = new Map<string, ShopifyProductEntry>();
    const queryStr = `
      query getProductsCatalog($cursor: String) {
        products(first: 50, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            legacyResourceId
            title
            variants(first: 100) {
              nodes {
                id
                title
                inventoryQuantity
                inventoryItem { id }
              }
            }
          }
        }
      }
    `;

    interface ShopifyCatalogPageResponse {
      data?: {
        products?: {
          pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
          nodes?: {
            id?: string;
            legacyResourceId?: string | number | null;
            title?: string;
            variants?: {
              nodes?: {
                id?: string;
                title?: string;
                inventoryQuantity?: number;
                inventoryItem?: { id?: string };
              }[];
            };
          }[];
        };
      };
    }

    let cursor: string | null = null;
    let hasNextPage = true;
    let safetyPages = 0;

    while (hasNextPage && safetyPages < 40) {
      safetyPages++;
      const resp: Response = await fetch(`https://${domain}/admin/api/2024-01/graphql.json`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': token,
        },
        body: JSON.stringify({ query: queryStr, variables: { cursor } }),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new Error(`Shopify GraphQL HTTP ${resp.status}: ${text.slice(0, 200)}`);
      }
      const data = (await resp.json()) as ShopifyCatalogPageResponse;
      const prods = data?.data?.products;
      if (!prods) break;

      for (const node of prods.nodes || []) {
        const gid: string = node.id || '';
        const legacyId = String(
          node.legacyResourceId || gid.replace('gid://shopify/Product/', '') || ''
        ).trim();
        if (!legacyId) continue;

        const variants: ShopifyVariantInfo[] = (node.variants?.nodes || []).map(
          (vn: {
            id?: string;
            title?: string;
            inventoryQuantity?: number;
            inventoryItem?: { id?: string };
          }) => ({
            variantId: vn.id || '',
            inventoryItemId: vn.inventoryItem?.id || '',
            title: vn.title || '',
            inventoryQuantity: Number(vn.inventoryQuantity || 0),
          })
        );

        shopifyCatalog.set(legacyId, {
          legacyResourceId: legacyId,
          gid,
          title: node.title || '',
          variants,
        });
      }

      hasNextPage = Boolean(prods.pageInfo?.hasNextPage);
      cursor = prods.pageInfo?.endCursor || null;
    }

    const discrepancies: ShopifyDiscrepancyDto[] = [];

    for (const p of products) {
      const prodBatches = batchesByProduct.get(p.id);
      let totalBatches = 0;
      if (prodBatches) {
        for (const q of prodBatches.values()) totalBatches += q;
      }
      const supabaseFallback = prodBatches && prodBatches.size > 0 ? totalBatches : Math.max(0, p.stockQuantity);
      const shopIdStr = p.shopifyProductId ? p.shopifyProductId.toString() : null;

      if (!shopIdStr) {
        discrepancies.push({
          productId: p.id,
          shopifyProductId: null,
          title: p.titleEn,
          sku: p.sku || '',
          barcode: p.barcode || '',
          category: p.productType || 'Contact Lenses',
          brand: p.brandName || '',
          supabaseStock: supabaseFallback,
          shopifyStock: 0,
          difference: -supabaseFallback,
          status: 'NO_SHOPIFY_ID',
          variants: [],
        });
        continue;
      }

      const shopifyEntry = shopifyCatalog.get(shopIdStr);
      if (!shopifyEntry) {
        discrepancies.push({
          productId: p.id,
          shopifyProductId: shopIdStr,
          title: p.titleEn,
          sku: p.sku || '',
          barcode: p.barcode || '',
          category: p.productType || 'Contact Lenses',
          brand: p.brandName || '',
          supabaseStock: supabaseFallback,
          shopifyStock: 0,
          difference: -supabaseFallback,
          status: 'NOT_FOUND_IN_SHOPIFY',
          variants: [],
        });
        continue;
      }

      const isSingleVar = shopifyEntry.variants.length <= 1;
      let sumShopify = 0;
      let sumSupabase = 0;
      let anyVariantMismatch = false;
      const variants: VariantDiscrepancyDto[] = [];

      for (const v of shopifyEntry.variants) {
        const supQty = matchBatchQuantity(prodBatches, v.title, isSingleVar, p.stockQuantity);
        sumSupabase += supQty;
        sumShopify += v.inventoryQuantity;
        const diff = v.inventoryQuantity - supQty;
        if (diff !== 0) anyVariantMismatch = true;
        variants.push({
          variantId: v.variantId,
          inventoryItemId: v.inventoryItemId,
          powerOrTitle: !v.title || v.title === 'Default Title' ? 'Standard' : v.title,
          supabaseQty: supQty,
          shopifyQty: v.inventoryQuantity,
          diff,
        });
      }

      let status: ShopifyDiscrepancyDto['status'] = 'MATCH';
      if (anyVariantMismatch || sumSupabase !== sumShopify) {
        status = sumShopify > sumSupabase ? 'MISMATCH_OVER' : 'MISMATCH_UNDER';
      }

      discrepancies.push({
        productId: p.id,
        shopifyProductId: shopIdStr,
        title: p.titleEn,
        sku: p.sku || '',
        barcode: p.barcode || '',
        category: p.productType || 'Contact Lenses',
        brand: p.brandName || '',
        supabaseStock: sumSupabase,
        shopifyStock: sumShopify,
        difference: sumShopify - sumSupabase,
        status,
        variants,
      });
    }

    const orderPriority: Record<ShopifyDiscrepancyDto['status'], number> = {
      MISMATCH_OVER: 1,
      MISMATCH_UNDER: 2,
      NO_SHOPIFY_ID: 3,
      NOT_FOUND_IN_SHOPIFY: 4,
      MATCH: 5,
    };
    discrepancies.sort(
      (a, b) => orderPriority[a.status] - orderPriority[b.status] || a.title.localeCompare(b.title)
    );

    const kpis = {
      total: discrepancies.length,
      match: discrepancies.filter((d) => d.status === 'MATCH').length,
      mismatch: discrepancies.filter(
        (d) => d.status === 'MISMATCH_OVER' || d.status === 'MISMATCH_UNDER'
      ).length,
      unlinked: discrepancies.filter(
        (d) => d.status === 'NO_SHOPIFY_ID' || d.status === 'NOT_FOUND_IN_SHOPIFY'
      ).length,
      netDiff: discrepancies.reduce((s, d) => s + d.difference, 0),
    };

    return NextResponse.json({ discrepancies, kpis, locationId });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Shopify audit failed';
    console.error('Shopify audit error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.session) return auth.errorResponse;

  try {
    const domain = process.env.SHOPIFY_STORE_DOMAIN?.trim();
    if (!domain) {
      return NextResponse.json({ error: 'SHOPIFY_STORE_DOMAIN is not configured' }, { status: 400 });
    }
    const token = await getShopifyAccessToken();
    if (!token) {
      return NextResponse.json({ error: 'Unable to obtain Shopify access token' }, { status: 400 });
    }

    const body = await req.json();
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      return NextResponse.json({ error: 'No items selected to sync' }, { status: 400 });
    }

    const locationId =
      typeof body.locationId === 'string' && body.locationId.trim()
        ? body.locationId.trim()
        : await resolveShopifyLocationId(domain, token);

    const invMutation = `
      mutation inventorySetQuantities($input: InventorySetQuantitiesInput!) {
        inventorySetQuantities(input: $input) {
          inventoryAdjustmentGroup { id }
          userErrors { field message }
        }
      }
    `;

    let syncedCount = 0;
    const errors: { productId: string; title: string; error: string }[] = [];
    const syncedProductIds: string[] = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i] as {
        productId: string;
        title?: string;
        variants?: { inventoryItemId: string; supabaseQty: number }[];
      };

      const quantities = (item.variants || [])
        .filter((v) => Boolean(v.inventoryItemId))
        .map((v) => ({
          inventoryItemId: v.inventoryItemId,
          locationId,
          quantity: Math.max(0, Math.round(Number(v.supabaseQty || 0))),
        }));

      if (quantities.length === 0) {
        errors.push({
          productId: item.productId,
          title: item.title || item.productId,
          error: 'No Shopify inventory items linked',
        });
        continue;
      }

      try {
        const resp = await fetch(`https://${domain}/admin/api/2024-01/graphql.json`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Shopify-Access-Token': token,
          },
          body: JSON.stringify({
            query: invMutation,
            variables: {
              input: {
                reason: 'cycle_count_available',
                name: 'available',
                ignoreCompareQuantity: true,
                quantities,
              },
            },
          }),
        });

        if (!resp.ok) {
          errors.push({
            productId: item.productId,
            title: item.title || item.productId,
            error: `HTTP ${resp.status}`,
          });
        } else {
          const json = await resp.json();
          const userErrs = json?.data?.inventorySetQuantities?.userErrors || [];
          if (userErrs.length > 0) {
            errors.push({
              productId: item.productId,
              title: item.title || item.productId,
              error: userErrs[0]?.message || 'Shopify rejected inventory update',
            });
          } else {
            syncedCount++;
            syncedProductIds.push(item.productId);
          }
        }
      } catch (err: unknown) {
        errors.push({
          productId: item.productId,
          title: item.title || item.productId,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      if (i + 1 < items.length) {
        await new Promise((r) => setTimeout(r, 120));
      }
    }

    await writeAuditLog(prisma, {
      action: 'SHOPIFY_INVENTORY_SYNCED',
      userId: auth.session.userId,
      cashierName: auth.session.fullName,
      storeId: auth.session.activeStoreId,
      entityType: 'SHOPIFY_AUDIT',
      entityId: locationId,
      details: `Synchronized ${syncedCount}/${items.length} products to Shopify (${errors.length} failed)`,
    });

    return NextResponse.json({
      success: syncedCount > 0,
      syncedCount,
      failedCount: errors.length,
      syncedProductIds,
      errors,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to sync inventory to Shopify';
    console.error('Shopify sync error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
