let cachedToken: string | null = null;
let tokenExpiresAt = 0;

export async function getShopifyAccessToken(): Promise<string | null> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;

  if (!domain || !clientId || !clientSecret) {
    console.warn('[Shopify] Missing SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID, or SHOPIFY_CLIENT_SECRET in environment.');
    return null;
  }

  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt) {
    return cachedToken;
  }

  try {
    const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'client_credentials',
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.access_token) {
        cachedToken = data.access_token;
        const expiresInSec = Number(data.expires_in || 86400);
        tokenExpiresAt = now + (expiresInSec - 300) * 1000;
        return cachedToken;
      }
    }
  } catch (err) {
    console.error('[Shopify] Error fetching access token:', err);
  }

  return null;
}

export interface ShopifyRefundLineInput {
  sku?: string | null;
  title?: string | null;
  quantity: number;
  refundAmountQar?: number;
}

export interface ShopifyRefundOptions {
  reason?: string;
  isFullRefund?: boolean;
  restock?: boolean;
  refundAmountQar?: number;
  items?: ShopifyRefundLineInput[];
}

export function resolveShopifyOrderRef(
  orderId?: string | null,
  orderNumber?: string | null,
  paymentRef?: string | null
): string {
  const oid = (orderId || '').trim();
  if (/^(ORD-)?SH-\d{6,}$/i.test(oid) || /^gid:\/\/shopify\/Order\/\d+$/i.test(oid)) {
    return oid;
  }
  const pref = (paymentRef || '').trim();
  if (
    /^\d{6,}$/.test(pref) ||
    /^#?\d{3,}$/.test(pref) ||
    /^(ORD-)?SH-\d+/i.test(pref) ||
    /^gid:\/\/shopify\/Order\/\d+/i.test(pref)
  ) {
    return pref;
  }
  return (orderNumber || oid || '').trim();
}

function mapToShopifyCancelReason(reason?: string | null): string {
  const r = (reason || '').trim().toLowerCase();
  if (['customer', 'inventory', 'fraud', 'declined', 'other'].includes(r)) return r;
  if (r.includes('declin') || r.includes('rto') || r.includes('refus')) return 'declined';
  if (r.includes('fraud')) return 'fraud';
  if (r.includes('invent') || r.includes('stock') || r.includes('expir') || r.includes('defec') || r.includes('damag')) {
    return 'inventory';
  }
  return 'customer';
}

export async function cancelOrRefundShopifyOrder(
  shopifyOrderIdRaw: string,
  reasonOrOpts: string | ShopifyRefundOptions = 'customer'
): Promise<{ success: boolean; action: string; message?: string }> {
  const opts: ShopifyRefundOptions =
    typeof reasonOrOpts === 'string'
      ? { reason: reasonOrOpts, isFullRefund: true, restock: false }
      : { isFullRefund: true, restock: false, ...reasonOrOpts };
  const reason = opts.reason || 'customer';

  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) {
    return { success: false, action: 'none', message: 'No SHOPIFY_STORE_DOMAIN configured in environment' };
  }

  const token = await getShopifyAccessToken();
  if (!token) return { success: false, action: 'none', message: 'No Shopify access token available' };

  const cleanRef = shopifyOrderIdRaw
    .replace('gid://shopify/Order/', '')
    .replace(/^ORD-SH-/i, '')
    .replace(/^SH-/i, '')
    .trim();

  if (!cleanRef) {
    return { success: false, action: 'none', message: 'Empty Shopify order reference' };
  }

  try {
    // 1. Resolve the Shopify order object by numeric ID or order name (#1001)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let order: any = null;
    const numericCandidate = cleanRef.replace(/^#/, '');

    if (/^\d{6,}$/.test(numericCandidate)) {
      const orderRes = await fetch(`https://${domain}/admin/api/2024-01/orders/${numericCandidate}.json`, {
        headers: { 'X-Shopify-Access-Token': token },
      });
      if (orderRes.ok) {
        const orderData = await orderRes.json();
        order = orderData.order || null;
      }
    }

    if (!order) {
      const nameQuery = cleanRef.startsWith('#') ? cleanRef : `#${cleanRef}`;
      const searchRes = await fetch(
        `https://${domain}/admin/api/2024-01/orders.json?name=${encodeURIComponent(nameQuery)}&status=any`,
        { headers: { 'X-Shopify-Access-Token': token } }
      );
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        order = Array.isArray(searchData.orders) && searchData.orders.length > 0 ? searchData.orders[0] : null;
      }
    }

    if (!order || !order.id) {
      return { success: false, action: 'none', message: `Shopify order not found for ref: ${shopifyOrderIdRaw}` };
    }

    const shopifyId = String(order.id);
    const shouldRestock = Boolean(opts.restock);

    // 2. Full refund of unfulfilled order -> try Shopify cancel first
    if (opts.isFullRefund && !order.fulfillment_status && !order.cancelled_at) {
      const cancelRes = await fetch(`https://${domain}/admin/api/2024-01/orders/${shopifyId}/cancel.json`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': token,
        },
        body: JSON.stringify({
          reason: mapToShopifyCancelReason(reason),
          email: false,
          restock: shouldRestock,
        }),
      });

      if (cancelRes.ok) {
        console.log(`[Shopify] Order ${shopifyId} successfully cancelled (restock=${shouldRestock}).`);
        return { success: true, action: 'CANCELLED' };
      }

      const cancelErr = await cancelRes.json().catch(() => ({}));
      console.warn(`[Shopify] Cancel order ${shopifyId} returned ${cancelRes.status}, falling back to refund:`, cancelErr);
    }

    const currentTotal = parseFloat(order.current_total_price || order.total_price || '0');
    if (currentTotal <= 0 && (order.refunds || []).length > 0) {
      return { success: true, action: 'ALREADY_REFUNDED' };
    }

    // Resolve default Shopify location_id if restocking
    let fallbackLocationId: number | null = order.location_id ? Number(order.location_id) : null;
    if (shouldRestock && !fallbackLocationId) {
      const locRes = await fetch(`https://${domain}/admin/api/2024-01/locations.json`, {
        headers: { 'X-Shopify-Access-Token': token },
      });
      if (locRes.ok) {
        const locData = await locRes.json();
        const activeLoc = (locData.locations || []).find((l: { active?: boolean; id: number }) => l.active) || locData.locations?.[0];
        if (activeLoc?.id) fallbackLocationId = Number(activeLoc.id);
      }
    }

    // 3. Build full or partial refund line items
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shopifyLines: any[] = order.line_items || [];
    const refundLineItems: Array<Record<string, unknown>> = [];

    if (!opts.isFullRefund && opts.items && opts.items.length > 0) {
      for (const reqItem of opts.items) {
        const reqSku = (reqItem.sku || '').trim().toLowerCase();
        const reqTitle = (reqItem.title || '').trim().toLowerCase();
        const matchedLi =
          shopifyLines.find((li) => reqSku && String(li.sku || '').trim().toLowerCase() === reqSku) ||
          shopifyLines.find((li) => reqTitle && String(li.title || '').trim().toLowerCase().includes(reqTitle));
        if (matchedLi) {
          const maxQty = Number(matchedLi.quantity || 1);
          const qty = Math.max(1, Math.min(maxQty, Number(reqItem.quantity || 1)));
          const liLocation = matchedLi.origin_location?.id || matchedLi.location_id || fallbackLocationId;
          refundLineItems.push({
            line_item_id: matchedLi.id,
            quantity: qty,
            restock_type: shouldRestock ? 'return' : 'no_restock',
            ...(shouldRestock && liLocation ? { location_id: Number(liLocation) } : {}),
          });
        }
      }
    }

    if (refundLineItems.length === 0 && opts.isFullRefund) {
      for (const li of shopifyLines) {
        const liLocation = li.origin_location?.id || li.location_id || fallbackLocationId;
        refundLineItems.push({
          line_item_id: li.id,
          quantity: li.quantity,
          restock_type: shouldRestock ? 'return' : 'no_restock',
          ...(shouldRestock && liLocation ? { location_id: Number(liLocation) } : {}),
        });
      }
    }

    const successfulTx = (order.transactions || []).filter(
      (tx: { status: string; kind: string }) => tx.status === 'success' && ['sale', 'capture'].includes(tx.kind)
    );

    const targetTxAmt = !opts.isFullRefund && opts.refundAmountQar && opts.refundAmountQar > 0
      ? opts.refundAmountQar
      : null;

    const txList: Array<Record<string, unknown>> = [];
    let remainingToRefund = targetTxAmt ?? Infinity;
    for (const tx of successfulTx) {
      if (remainingToRefund <= 0) break;
      const parentAmt = parseFloat(String(tx.amount || '0')) || 0;
      const takeAmt = targetTxAmt !== null ? Math.min(parentAmt, remainingToRefund) : parentAmt;
      if (takeAmt <= 0) continue;
      txList.push({
        parent_id: tx.id,
        amount: takeAmt.toFixed(2),
        kind: 'refund',
        gateway: tx.gateway,
      });
      remainingToRefund = Math.round((remainingToRefund - takeAmt) * 100) / 100;
    }

    const refundPayload: Record<string, unknown> = {
      refund: {
        currency: order.currency || 'QAR',
        notify: false,
        note: `Refunded via EyeNova POS (${reason})`,
        shipping: opts.isFullRefund ? { full_refund: true } : { amount: '0.00' },
        refund_line_items: refundLineItems,
        transactions: txList,
      },
    };

    const refundRes = await fetch(`https://${domain}/admin/api/2024-01/orders/${shopifyId}/refunds.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token,
      },
      body: JSON.stringify(refundPayload),
    });

    if (refundRes.ok) {
      console.log(`[Shopify] Order ${shopifyId} successfully refunded (${opts.isFullRefund ? 'FULL' : 'PARTIAL'}).`);
      return { success: true, action: opts.isFullRefund ? 'REFUNDED' : 'PARTIALLY_REFUNDED' };
    }

    const refundErr = await refundRes.json().catch(() => ({}));
    console.error(`[Shopify] Refund order ${shopifyId} failed:`, refundErr);
    return { success: false, action: 'error', message: JSON.stringify(refundErr) };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Shopify] Exception during cancel/refund of ${cleanRef}:`, errorMsg);
    return { success: false, action: 'error', message: errorMsg };
  }
}

/**
 * Marks a Shopify order as fulfilled when dispatched or delivered in EyeNova POS.
 */
export async function fulfillShopifyOrder(
  shopifyOrderIdRaw: string,
  trackingNumber?: string | null
): Promise<{ success: boolean; message?: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) return { success: false, message: 'No SHOPIFY_STORE_DOMAIN configured' };

  const token = await getShopifyAccessToken();
  if (!token) return { success: false, message: 'No Shopify access token available' };

  const cleanId = shopifyOrderIdRaw
    .replace('gid://shopify/Order/', '')
    .replace('ORD-SH-', '')
    .replace('SH-', '')
    .trim();

  if (!cleanId || isNaN(Number(cleanId))) {
    return { success: false, message: 'Not a numeric Shopify order ID' };
  }

  try {
    const foRes = await fetch(
      `https://${domain}/admin/api/2024-01/orders/${cleanId}/fulfillment_orders.json`,
      { headers: { 'X-Shopify-Access-Token': token } }
    );
    if (!foRes.ok) {
      return { success: false, message: `Fulfillment orders lookup failed (${foRes.status})` };
    }
    const foData = await foRes.json();
    const openFos = (foData.fulfillment_orders || []).filter(
      (f: { status?: string }) => f.status === 'open' || f.status === 'in_progress'
    );
    if (openFos.length === 0) {
      return { success: true, message: 'Already fulfilled on Shopify' };
    }

    const lineItemsByFo = openFos.map((fo: { id: number | string }) => ({
      fulfillment_order_id: fo.id,
    }));

    const createRes = await fetch(`https://${domain}/admin/api/2024-01/fulfillments.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token,
      },
      body: JSON.stringify({
        fulfillment: {
          notify_customer: false,
          tracking_info: trackingNumber
            ? {
                number: trackingNumber,
                company: 'EyeNova Courier',
              }
            : undefined,
          line_items_by_fulfillment_order: lineItemsByFo,
        },
      }),
    });

    if (createRes.ok) {
      return { success: true };
    }
    const errBody = await createRes.text().catch(() => '');
    return { success: false, message: `Shopify fulfillment HTTP ${createRes.status}: ${errBody}` };
  } catch (err: unknown) {
    return { success: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export interface ShopifyProductSyncInput {
  id: string;
  sku: string;
  barcode?: string | null;
  titleEn: string;
  brandName?: string | null;
  productType?: string | null;
  salePriceQar?: number | string | null;
  basePriceQar?: number | string | null;
  isActive?: boolean;
  shopifyProductId?: string | number | bigint | null;
  handle?: string | null;
  tags?: string[] | null;
  baseCurve?: number | string | null;
  diameter?: number | string | null;
  waterContent?: string | null;
  material?: string | null;
  replacementSchedule?: string | null;
  descriptionEn?: string | null;
}

async function shopifyGraphql<T = Record<string, unknown>>(
  domain: string,
  token: string,
  query: string,
  variables: Record<string, unknown>
): Promise<T | null> {
  const res = await fetch(`https://${domain}/admin/api/2024-01/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': token,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) return null;
  const json = await res.json();
  return (json?.data ?? null) as T | null;
}

async function findShopifyProductGid(
  domain: string,
  token: string,
  titleEn?: string | null,
  handle?: string | null,
  sku?: string | null
): Promise<string | null> {
  const searchQuery = titleEn?.trim()
    ? `title:${titleEn.trim()}`
    : handle?.trim()
    ? `handle:${handle.trim()}`
    : sku?.trim()
    ? `sku:${sku.trim()}`
    : '';
  if (!searchQuery) return null;

  const data = await shopifyGraphql<{
    products?: { nodes?: { id?: string; title?: string; handle?: string }[] };
  }>(
    domain,
    token,
    `query findProduct($q: String!) {
      products(first: 5, query: $q) {
        nodes { id title handle }
      }
    }`,
    { q: searchQuery }
  );
  const nodes = data?.products?.nodes || [];
  return nodes[0]?.id || null;
}

function buildProductDescriptionHtml(p: ShopifyProductSyncInput): string {
  const rows: string[] = [];
  if (p.replacementSchedule)
    rows.push(`<tr><td style="padding:6px 10px;font-weight:600">Replacement</td><td style="padding:6px 10px">${p.replacementSchedule}</td></tr>`);
  if (p.baseCurve !== undefined && p.baseCurve !== null && p.baseCurve !== '')
    rows.push(`<tr><td style="padding:6px 10px;font-weight:600">Base Curve</td><td style="padding:6px 10px">${p.baseCurve} mm</td></tr>`);
  if (p.diameter !== undefined && p.diameter !== null && p.diameter !== '')
    rows.push(`<tr><td style="padding:6px 10px;font-weight:600">Diameter</td><td style="padding:6px 10px">${p.diameter} mm</td></tr>`);
  if (p.waterContent)
    rows.push(`<tr><td style="padding:6px 10px;font-weight:600">Water Content</td><td style="padding:6px 10px">${p.waterContent}</td></tr>`);
  if (p.material)
    rows.push(`<tr><td style="padding:6px 10px;font-weight:600">Material</td><td style="padding:6px 10px">${p.material}</td></tr>`);

  const baseDesc = p.descriptionEn?.trim() ? `<p>${p.descriptionEn.trim()}</p>` : '';
  const tableHtml = rows.length > 0 ? `<table>${rows.join('')}</table>` : '';
  return `${baseDesc}${tableHtml}` || p.titleEn;
}

export async function syncProductToShopify(
  p: ShopifyProductSyncInput
): Promise<{ success: boolean; shopifyProductId?: string; message?: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) return { success: false, message: 'No SHOPIFY_STORE_DOMAIN configured' };
  const token = await getShopifyAccessToken();
  if (!token) return { success: false, message: 'No Shopify access token available' };

  try {
    const tagsList = Array.from(
      new Set(
        [p.brandName, ...(Array.isArray(p.tags) ? p.tags : [])]
          .map((t) => (t || '').trim())
          .filter(Boolean)
      )
    );
    const priceNum = Number(p.salePriceQar ?? p.basePriceQar ?? 0);
    const priceStr = (Number.isFinite(priceNum) ? Math.max(0, priceNum) : 0).toFixed(2);
    const descHtml = buildProductDescriptionHtml(p);

    let gid: string | null =
      p.shopifyProductId && Number(p.shopifyProductId) > 0
        ? `gid://shopify/Product/${String(p.shopifyProductId)}`
        : null;

    if (!gid) {
      gid = await findShopifyProductGid(domain, token, p.titleEn, p.handle, p.sku);
    }

    if (gid) {
      const upd = await shopifyGraphql<{
        productUpdate?: { product?: { id?: string }; userErrors?: { message?: string }[] };
      }>(
        domain,
        token,
        `mutation productUpdate($input: ProductInput!) {
          productUpdate(input: $input) {
            product { id }
            userErrors { field message }
          }
        }`,
        {
          input: {
            id: gid,
            title: p.titleEn,
            vendor: p.brandName || 'EyeNova',
            productType: p.productType || 'Contact Lenses',
            tags: tagsList,
            descriptionHtml: descHtml,
            status: p.isActive === false ? 'DRAFT' : 'ACTIVE',
          },
        }
      );
      const errMsg = upd?.productUpdate?.userErrors?.[0]?.message;
      if (errMsg) return { success: false, message: errMsg };
    } else {
      const crt = await shopifyGraphql<{
        productCreate?: { product?: { id?: string }; userErrors?: { message?: string }[] };
      }>(
        domain,
        token,
        `mutation productCreate($input: ProductInput!) {
          productCreate(input: $input) {
            product { id }
            userErrors { field message }
          }
        }`,
        {
          input: {
            title: p.titleEn,
            vendor: p.brandName || 'EyeNova',
            productType: p.productType || 'Contact Lenses',
            tags: tagsList,
            descriptionHtml: descHtml,
            status: p.isActive === false ? 'DRAFT' : 'ACTIVE',
          },
        }
      );
      const errMsg = crt?.productCreate?.userErrors?.[0]?.message;
      if (errMsg) return { success: false, message: errMsg };
      gid = crt?.productCreate?.product?.id || null;
    }

    if (!gid) return { success: false, message: 'No Shopify product ID returned' };

    // Sync variant price & barcode via GraphQL bulk update with REST fallback
    const varData = await shopifyGraphql<{
      product?: { variants?: { nodes?: { id?: string }[] } };
    }>(
      domain,
      token,
      `query getVariants($id: ID!) { product(id: $id) { variants(first: 50) { nodes { id } } } }`,
      { id: gid }
    );
    const varIds = (varData?.product?.variants?.nodes || []).map((n) => n.id).filter(Boolean) as string[];
    if (varIds.length > 0) {
      const bulk = await shopifyGraphql<{
        productVariantsBulkUpdate?: { userErrors?: { message?: string }[] };
      }>(
        domain,
        token,
        `mutation updateVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
          productVariantsBulkUpdate(productId: $productId, variants: $variants) {
            productVariants { id }
            userErrors { field message }
          }
        }`,
        {
          productId: gid,
          variants: varIds.map((vid) => ({
            id: vid,
            price: priceStr,
            barcode: p.barcode?.trim() || null,
          })),
        }
      );
      if (!bulk || (bulk.productVariantsBulkUpdate?.userErrors?.length || 0) > 0) {
        await Promise.all(
          varIds.map(async (vid) => {
            const rawVid = vid.replace('gid://shopify/ProductVariant/', '');
            await fetch(`https://${domain}/admin/api/2024-01/variants/${rawVid}.json`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                'X-Shopify-Access-Token': token,
              },
              body: JSON.stringify({
                variant: {
                  id: rawVid,
                  price: priceStr,
                  barcode: p.barcode?.trim() || null,
                },
              }),
            }).catch(() => {});
          })
        );
      }
    }

    const numericId = gid.replace('gid://shopify/Product/', '');
    return { success: true, shopifyProductId: numericId };
  } catch (err: unknown) {
    return { success: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteProductFromShopify(opts: {
  shopifyProductId?: string | number | bigint | null;
  titleEn?: string | null;
  handle?: string | null;
  sku?: string | null;
}): Promise<{ success: boolean; message?: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) return { success: false, message: 'No SHOPIFY_STORE_DOMAIN configured' };
  const token = await getShopifyAccessToken();
  if (!token) return { success: false, message: 'No Shopify access token available' };

  try {
    let gid: string | null =
      opts.shopifyProductId && Number(opts.shopifyProductId) > 0
        ? `gid://shopify/Product/${String(opts.shopifyProductId)}`
        : null;
    if (!gid) {
      gid = await findShopifyProductGid(domain, token, opts.titleEn, opts.handle, opts.sku);
    }
    if (!gid) return { success: false, message: 'No matching Shopify product found' };

    const del = await shopifyGraphql<{
      productDelete?: { deletedProductId?: string; userErrors?: { message?: string }[] };
    }>(
      domain,
      token,
      `mutation productDelete($input: ProductDeleteInput!) {
        productDelete(input: $input) {
          deletedProductId
          userErrors { field message }
        }
      }`,
      { input: { id: gid } }
    );
    if (del?.productDelete?.deletedProductId) {
      return { success: true };
    }

    const rawId = gid.replace('gid://shopify/Product/', '');
    const restRes = await fetch(`https://${domain}/admin/api/2024-01/products/${rawId}.json`, {
      method: 'DELETE',
      headers: { 'X-Shopify-Access-Token': token },
    });
    return restRes.ok
      ? { success: true }
      : { success: false, message: `Shopify delete HTTP ${restRes.status}` };
  } catch (err: unknown) {
    return { success: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export async function syncShopifyInventoryItemQuantity(
  shopifyInventoryItemId: string | number | bigint | null | undefined,
  newQuantity: number
): Promise<{ success: boolean; message?: string }> {
  if (!shopifyInventoryItemId) return { success: false, message: 'No Shopify inventory item ID' };
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) return { success: false, message: 'No SHOPIFY_STORE_DOMAIN configured' };
  const token = await getShopifyAccessToken();
  if (!token) return { success: false, message: 'No Shopify access token available' };

  try {
    const res = await shopifyGraphql<{
      inventorySetQuantities?: { userErrors?: { message?: string }[] };
    }>(
      domain,
      token,
      `mutation inventorySetQuantities($input: InventorySetQuantitiesInput!) {
        inventorySetQuantities(input: $input) {
          inventoryAdjustmentGroup { id }
          userErrors { field message }
        }
      }`,
      {
        input: {
          reason: 'damaged',
          name: 'available',
          ignoreCompareQuantity: true,
          quantities: [
            {
              inventoryItemId: `gid://shopify/InventoryItem/${String(shopifyInventoryItemId)}`,
              locationId: 'gid://shopify/Location/89797132428',
              quantity: Math.max(0, Math.floor(newQuantity)),
            },
          ],
        },
      }
    );
    const errMsg = res?.inventorySetQuantities?.userErrors?.[0]?.message;
    if (errMsg) return { success: false, message: errMsg };
    return { success: true };
  } catch (err: unknown) {
    return { success: false, message: err instanceof Error ? err.message : String(err) };
  }
}
