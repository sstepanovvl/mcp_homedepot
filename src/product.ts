/** Home Depot Canada product detail + store/stock availability. */
import { hdGet, qs, BASE, HDError } from "./hd.js";
import { nearestStoreId } from "./stores.js";

/** Default store used when the caller doesn't pass one (override via HD_DEFAULT_STORE). */
export const DEFAULT_STORE = process.env.HD_DEFAULT_STORE || "7074";

// ---------- raw API shapes (subset we read) ----------

interface RawSummary {
  code?: string;
  name?: string;
  url?: string;
  description?: string;
  averageRating?: number;
  numberOfReviews?: number;
  manufacturer?: string;
  modelNumber?: string;
  images?: { imageType?: string; format?: string; url?: string; altText?: string }[];
  unitOfMeasure?: string;
  warranty?: string;
  buyable?: boolean;
  categoryNameForAddons?: string;
  superCategories?: { code?: string; name?: string }[];
  vendor?: string;
}

interface RawStockLevel {
  stockLevel?: number;
  totalStockLevel?: number;
  stockLevelStatus?: string;
}

interface RawBuybox {
  productId?: string;
  storeId?: string;
  optimizedPrice?: {
    displayPrice?: { value?: number; formattedValue?: string; currencyIso?: string };
    productStatus?: string;
    lpc?: boolean;
  };
  storeStock?: RawStockLevel;
  onlineStock?: RawStockLevel;
  sfblStock?: RawStockLevel;
  aisleBay?: {
    storeDisplayName?: string;
    aisleLocation?: string;
    bayLocation?: string;
  };
  bopis?: boolean;
  boss?: boolean;
  shipToHome?: boolean;
  bodfs?: boolean;
  buyable?: boolean;
  fulfillmentMessages?: {
    findInStore?: { displayStatus?: string; storeStockLevel?: number };
    shipToHome?: { availableForATC?: boolean; displayStatus?: string; shippingCostType?: string };
    bopis?: { availableForATC?: boolean; displayStatus?: string };
    boss?: { availableForATC?: boolean; displayStatus?: string };
    express?: { availableForATC?: boolean; displayStatus?: string };
  };
}

interface RawAddress {
  formattedAddress?: string;
  line1?: string;
  town?: string;
  postalCode?: string;
  phone?: string;
  region?: { isocodeShort?: string };
}

interface RawStore {
  name?: string; // store id
  displayName?: string;
  address?: RawAddress;
  geoPoint?: { latitude?: number; longitude?: number };
  bopisEligible?: boolean;
  nearbyStores?: RawStore[];
}

// ---------- mapped output ----------

export interface StockInfo {
  status: string | null;
  level: number | null;
}

export interface FulfillmentInfo {
  pickupInStore: { available: boolean; status: string | null }; // bopis
  shipToStore: { available: boolean; status: string | null }; // boss
  shipToHome: { available: boolean; status: string | null; shippingCost: string | null };
  expressDelivery: { available: boolean; status: string | null };
}

export interface ProductCard {
  sku: string;
  name: string;
  brand: string | null;
  model: string | null;
  description: string | null;
  url: string;
  images: string[];
  rating: number | null;
  reviews: number | null;
  warranty: string | null;
  categories: string[];
  buyable: boolean;
  price: number | null;
  priceFormatted: string | null;
  currency: string | null;
  store: {
    id: string;
    name: string | null;
    stock: StockInfo;
    aisle: string | null;
    bay: string | null;
  };
  onlineStock: StockInfo;
  fulfillment: FulfillmentInfo;
}

export interface StoreAvailabilityEntry {
  storeId: string;
  name: string | null;
  address: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  stock: StockInfo;
  aisle: string | null;
  bay: string | null;
  pickupStatus: string | null;
}

export interface StoreAvailabilityResult {
  sku: string;
  productName: string | null;
  storesChecked: number;
  stores: StoreAvailabilityEntry[];
}

// ---------- fetch helpers ----------

async function fetchSummary(sku: string, store: string, lang: string): Promise<RawSummary | null> {
  const data = await hdGet<{ products?: RawSummary[] }>(
    `/api/productsvc/v1/products/summary?${qs({ products: sku, store, lang })}`,
  );
  return data.products?.[0] ?? null;
}

function fetchBuybox(sku: string, store: string, lang: string): Promise<RawBuybox> {
  return hdGet<RawBuybox>(
    `/api/productsvc/v1/products/${encodeURIComponent(sku)}/store/${encodeURIComponent(store)}?${qs({ fields: "BASIC_SPA", lang })}`,
  );
}

function fetchStore(store: string, lang: string, nearby = false): Promise<RawStore> {
  return hdGet<RawStore>(
    `/api/storesvc/v1/stores/${encodeURIComponent(store)}?${qs({
      openingHours: "true",
      nearByStores: nearby ? "true" : undefined,
      lang,
    })}`,
  );
}

function mapStock(s?: RawStockLevel): StockInfo {
  return { status: s?.stockLevelStatus ?? null, level: s?.stockLevel ?? null };
}

// ---------- public API ----------

export interface ProductOpts {
  storeId?: string;
  /** Postal code; resolved to the nearest store (overrides storeId). */
  postalCode?: string;
  lang?: string;
}

export async function getProduct(sku: string, opts: ProductOpts = {}): Promise<ProductCard> {
  const lang = opts.lang ?? "en";
  const storeId = opts.postalCode
    ? await nearestStoreId(opts.postalCode, lang)
    : opts.storeId ?? DEFAULT_STORE;

  const [summary, buybox] = await Promise.all([
    fetchSummary(sku, storeId, lang),
    fetchBuybox(sku, storeId, lang),
  ]);

  if (!summary && !buybox?.productId) {
    throw new HDError(`No product found for SKU ${sku}`, 404);
  }

  const dp = buybox?.optimizedPrice?.displayPrice;
  const fm = buybox?.fulfillmentMessages ?? {};

  return {
    sku,
    name: summary?.name ?? "",
    brand: summary?.manufacturer || null,
    model: summary?.modelNumber || null,
    description: summary?.description || null,
    url: summary?.url ? BASE + summary.url : `${BASE}/product/-/${sku}`,
    images: (summary?.images ?? [])
      .filter((i) => i.format === "desktop" || !i.format)
      .map((i) => i.url ?? "")
      .filter(Boolean),
    rating: summary?.averageRating ?? null,
    reviews: summary?.numberOfReviews ?? null,
    warranty: summary?.warranty || null,
    categories: [
      ...new Set((summary?.superCategories ?? []).map((c) => c.name ?? "").filter(Boolean)),
    ].slice(0, 10),
    buyable: buybox?.buyable ?? summary?.buyable ?? false,
    price: dp?.value ?? null,
    priceFormatted: dp?.formattedValue ?? null,
    currency: dp?.currencyIso ?? null,
    store: {
      id: storeId,
      name: buybox?.aisleBay?.storeDisplayName || null,
      stock: mapStock(buybox?.storeStock),
      aisle: buybox?.aisleBay?.aisleLocation || null,
      bay: buybox?.aisleBay?.bayLocation || null,
    },
    onlineStock: mapStock(buybox?.onlineStock),
    fulfillment: {
      pickupInStore: {
        available: fm.bopis?.availableForATC ?? buybox?.bopis ?? false,
        status: fm.bopis?.displayStatus ?? null,
      },
      shipToStore: {
        available: fm.boss?.availableForATC ?? buybox?.boss ?? false,
        status: fm.boss?.displayStatus ?? null,
      },
      shipToHome: {
        available: fm.shipToHome?.availableForATC ?? buybox?.shipToHome ?? false,
        status: fm.shipToHome?.displayStatus ?? null,
        shippingCost: fm.shipToHome?.shippingCostType ?? null,
      },
      expressDelivery: {
        available: fm.express?.availableForATC ?? false,
        status: fm.express?.displayStatus ?? null,
      },
    },
  };
}

function addrLine(a?: RawAddress): string | null {
  return a?.formattedAddress || a?.line1 || null;
}

export interface AvailabilityOpts {
  storeId?: string;
  /** Postal code; resolved to the nearest store used as the reference point. */
  postalCode?: string;
  lang?: string;
  limit?: number;
}

export async function getStoreAvailability(
  sku: string,
  opts: AvailabilityOpts = {},
): Promise<StoreAvailabilityResult> {
  const lang = opts.lang ?? "en";
  const limit = opts.limit ?? 10;
  const storeId = opts.postalCode
    ? await nearestStoreId(opts.postalCode, lang)
    : opts.storeId ?? DEFAULT_STORE;

  // 1. Localized store + its nearby stores.
  const base = await fetchStore(storeId, lang, true);
  const stores: RawStore[] = [base, ...(base.nearbyStores ?? [])];

  // Dedupe by store id and cap to `limit`.
  const seen = new Set<string>();
  const targets = stores
    .filter((s) => s.name && !seen.has(s.name) && (seen.add(s.name), true))
    .slice(0, Math.max(1, limit));

  // 2. Per-store stock via buybox (parallel).
  const entries = await Promise.all(
    targets.map(async (s): Promise<StoreAvailabilityEntry | null> => {
      const id = s.name!;
      try {
        const bb = await fetchBuybox(sku, id, lang);
        return {
          storeId: id,
          name: s.displayName || bb.aisleBay?.storeDisplayName || null,
          address: addrLine(s.address),
          phone: s.address?.phone ?? null,
          latitude: s.geoPoint?.latitude ?? null,
          longitude: s.geoPoint?.longitude ?? null,
          stock: mapStock(bb.storeStock),
          aisle: bb.aisleBay?.aisleLocation || null,
          bay: bb.aisleBay?.bayLocation || null,
          pickupStatus: bb.fulfillmentMessages?.bopis?.displayStatus ?? null,
        };
      } catch {
        return null;
      }
    }),
  );

  const filtered = entries.filter((e): e is StoreAvailabilityEntry => e !== null);
  // In-stock stores first, then by stock level desc.
  filtered.sort((a, b) => {
    const ai = a.stock.status === "inStock" ? 1 : 0;
    const bi = b.stock.status === "inStock" ? 1 : 0;
    if (ai !== bi) return bi - ai;
    return (b.stock.level ?? 0) - (a.stock.level ?? 0);
  });

  // Try to surface the product name cheaply from the localized store.
  let productName: string | null = null;
  try {
    productName = (await fetchSummary(sku, storeId, lang))?.name ?? null;
  } catch {
    /* name is best-effort */
  }

  return {
    sku,
    productName,
    storesChecked: filtered.length,
    stores: filtered,
  };
}
