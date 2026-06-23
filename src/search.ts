/** Home Depot Canada product search. */
import { hdGet, qs, BASE } from "./hd.js";

export const SORTS = ["relevance", "price-asc", "price-desc", "reviewAvgRating"] as const;
export type Sort = (typeof SORTS)[number];

export interface SearchParams {
  query: string;
  /** Store id for store-specific stock/pricing. Default 9999 (national). */
  storeId?: string;
  /** "en" | "fr". Default "en". */
  lang?: string;
  sort?: Sort;
  /** 0-indexed page. Default 0. */
  page?: number;
  /** Results per page. Default 24. */
  pageSize?: number;
}

/** Raw shape of a product entry in the search response (subset we use). */
interface RawProduct {
  code?: string;
  name?: string;
  brand?: string;
  modelNumber?: string;
  imageUrl?: string;
  url?: string;
  pricing?: {
    displayPrice?: { value?: number; formattedValue?: string; currencyIso?: string };
    lpc?: boolean;
  };
  productRating?: { averageRating?: number; totalReviews?: number };
  stock?: { stockLevel?: number; stockLevelStatus?: string };
  storeStock?: { stockLevel?: number; stockLevelStatus?: string };
  fulfillmentOptions?: Record<string, unknown>;
  tags?: { tagLabel?: string }[];
}

interface RawSearchResponse {
  products?: RawProduct[];
  facets?: { code?: string; name?: string; facetValues?: { name?: string; count?: number }[] }[];
  sorts?: { code?: string; name?: string; selected?: boolean }[];
  searchReport?: {
    totalProducts?: number;
    currentKeyword?: string;
    keywordRedirectUrl?: string;
    pageSize?: number;
    startIndex?: number;
    sortBy?: string;
  };
}

export interface Product {
  sku: string;
  name: string;
  brand: string | null;
  model: string | null;
  price: number | null;
  priceFormatted: string | null;
  currency: string | null;
  rating: number | null;
  reviews: number | null;
  inStockOnline: boolean;
  onlineStockLevel: number | null;
  url: string;
  imageUrl: string | null;
  tags: string[];
}

export interface SearchResult {
  query: string;
  totalProducts: number;
  page: number;
  pageSize: number;
  sort: string;
  /** Set when the keyword maps to a category landing page. */
  categoryRedirectUrl: string | null;
  products: Product[];
  facets: { code: string; name: string; values: { name: string; count: number }[] }[];
  availableSorts: { code: string; name: string }[];
}

function mapProduct(p: RawProduct): Product {
  const dp = p.pricing?.displayPrice;
  return {
    sku: p.code ?? "",
    name: p.name ?? "",
    brand: p.brand || null,
    model: p.modelNumber || null,
    price: dp?.value ?? null,
    priceFormatted: dp?.formattedValue ?? null,
    currency: dp?.currencyIso ?? null,
    rating: p.productRating?.averageRating ?? null,
    reviews: p.productRating?.totalReviews ?? null,
    inStockOnline: p.stock?.stockLevelStatus === "inStock",
    onlineStockLevel: p.stock?.stockLevel ?? null,
    url: p.url ? BASE + p.url : "",
    imageUrl: p.imageUrl || null,
    tags: (p.tags ?? []).map((t) => t.tagLabel ?? "").filter(Boolean),
  };
}

export async function search(params: SearchParams): Promise<SearchResult> {
  const {
    query,
    storeId = "9999",
    lang = "en",
    sort = "relevance",
    page = 0,
    pageSize = 24,
  } = params;

  // Sort & facets are encoded in q via the colon syntax: "<keyword>:<sort>:".
  const q = sort && sort !== "relevance" ? `${query}:${sort}:` : query;

  const path =
    "/api/search/v1/search?" +
    qs({ q, storeId, lang, page, pageSize });

  const data = await hdGet<RawSearchResponse>(path);
  const report = data.searchReport ?? {};

  return {
    query,
    totalProducts: report.totalProducts ?? 0,
    page,
    pageSize,
    sort: report.sortBy ?? sort,
    categoryRedirectUrl: report.keywordRedirectUrl
      ? BASE + report.keywordRedirectUrl
      : null,
    products: (data.products ?? []).map(mapProduct),
    facets: (data.facets ?? []).map((f) => ({
      code: f.code ?? "",
      name: f.name ?? f.code ?? "",
      values: (f.facetValues ?? [])
        .map((v) => ({ name: v.name ?? "", count: v.count ?? 0 }))
        .filter((v) => v.name),
    })),
    availableSorts: (data.sorts ?? []).map((s) => ({
      code: s.code ?? "",
      name: s.name ?? "",
    })),
  };
}
