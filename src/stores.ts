/** Home Depot Canada store directory + nearest-by-postal-code lookup. */
import { hdGet, qs, HDError } from "./hd.js";

interface RawAddress {
  formattedAddress?: string;
  line1?: string;
  town?: string;
  postalCode?: string;
  phone?: string;
  region?: { isocodeShort?: string; name?: string };
}

interface RawStore {
  name?: string; // store id
  displayName?: string;
  url?: string;
  address?: RawAddress;
  geoPoint?: { latitude?: number; longitude?: number };
  bopisEligible?: boolean;
  bossEligible?: boolean;
  bodfsEligible?: boolean;
}

interface RawStoresResponse {
  stores?: RawStore[];
  sourceLatitude?: number;
  sourceLongitude?: number;
  pagination?: {
    currentPage?: number;
    pageSize?: number;
    totalPages?: number;
    totalResults?: number;
  };
}

export interface StoreInfo {
  storeId: string;
  name: string | null;
  address: string | null;
  town: string | null;
  province: string | null;
  postalCode: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  /** Straight-line distance from the searched location (km), null when not a geo search. */
  distanceKm: number | null;
  url: string | null;
  fulfillment: { pickupInStore: boolean; shipToStore: boolean; shipFromStore: boolean };
}

export interface StoresResult {
  /** Echoes the postal code searched, normalized (null when listing all stores). */
  postalCode: string | null;
  /** Resolved search coordinates, when a postal code / coordinates were given. */
  origin: { latitude: number; longitude: number } | null;
  total: number;
  count: number;
  stores: StoreInfo[];
}

const PAGE_SIZE = 100; // max the API honours per page

/** Normalize a Canadian postal code: uppercase, no spaces (e.g. "m5v 2t6" -> "M5V2T6"). */
function normalizePostal(pc: string): string {
  return pc.replace(/\s+/g, "").toUpperCase();
}

/**
 * Geocode a Canadian postal code to lat/lng via zippopotam.us (free, no key).
 * Only the FSA (first 3 chars) is needed and used. Not behind Akamai, so plain fetch.
 */
async function geocodePostal(pc: string): Promise<{ latitude: number; longitude: number }> {
  const fsa = normalizePostal(pc).slice(0, 3);
  let res: Response;
  try {
    res = await fetch(`https://api.zippopotam.us/ca/${encodeURIComponent(fsa)}`, {
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new HDError(`Failed to geocode postal code ${pc}: ${(e as Error).message}`);
  }
  if (!res.ok) {
    throw new HDError(`Could not resolve postal code ${pc} (geocoder HTTP ${res.status}).`, res.status);
  }
  const data = (await res.json()) as { places?: { latitude?: string; longitude?: string }[] };
  const place = data.places?.[0];
  const lat = place ? Number(place.latitude) : NaN;
  const lng = place ? Number(place.longitude) : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new HDError(`Could not resolve coordinates for postal code ${pc}.`);
  }
  return { latitude: lat, longitude: lng };
}

/** Haversine distance in km. */
function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude?: number; longitude?: number },
): number | null {
  if (b.latitude == null || b.longitude == null) return null;
  const R = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLng = ((b.longitude - a.longitude) * Math.PI) / 180;
  const lat1 = (a.latitude * Math.PI) / 180;
  const lat2 = (b.latitude * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
}

function mapStore(s: RawStore, origin: { latitude: number; longitude: number } | null): StoreInfo {
  const a = s.address ?? {};
  return {
    storeId: s.name ?? "",
    name: s.displayName ?? null,
    address: a.formattedAddress || a.line1 || null,
    town: a.town ?? null,
    province: a.region?.isocodeShort ?? null,
    postalCode: a.postalCode ?? null,
    phone: a.phone ?? null,
    latitude: s.geoPoint?.latitude ?? null,
    longitude: s.geoPoint?.longitude ?? null,
    distanceKm: origin ? distanceKm(origin, s.geoPoint ?? {}) : null,
    url: s.url ?? null,
    fulfillment: {
      pickupInStore: s.bopisEligible ?? false,
      shipToStore: s.bossEligible ?? false,
      shipFromStore: s.bodfsEligible ?? false,
    },
  };
}

/** Resolve a postal code to the id of the single nearest store. Throws if none found. */
export async function nearestStoreId(postalCode: string, lang = "en"): Promise<string> {
  const { stores } = await getStores({ postalCode, lang, limit: 1 });
  const id = stores[0]?.storeId;
  if (!id) throw new HDError(`No Home Depot store found near postal code ${postalCode}.`);
  return id;
}

/**
 * List Home Depot Canada stores.
 *
 * - With `postalCode` (or `latitude`+`longitude`): stores nearest first, with `distanceKm`.
 *   The storesvc API geosorts by lat/lng only, so a postal code is geocoded first.
 * - Without: the full national store directory (all pages fetched).
 *
 * `limit` caps the number returned (default: 20 for proximity searches, all stores otherwise).
 */
export async function getStores(opts: {
  postalCode?: string;
  latitude?: number;
  longitude?: number;
  lang?: string;
  limit?: number;
} = {}): Promise<StoresResult> {
  const { postalCode, lang = "en" } = opts;

  let origin: { latitude: number; longitude: number } | null = null;
  if (opts.latitude != null && opts.longitude != null) {
    origin = { latitude: opts.latitude, longitude: opts.longitude };
  } else if (postalCode) {
    origin = await geocodePostal(postalCode);
  }

  const limit = opts.limit ?? (origin ? 20 : Infinity);

  const collected: RawStore[] = [];
  let total = 0;

  for (let page = 0; ; page++) {
    const data = await hdGet<RawStoresResponse>(
      "/api/storesvc/v1/stores?" +
        qs({
          latitude: origin?.latitude,
          longitude: origin?.longitude,
          currentPage: page,
          pageSize: PAGE_SIZE,
          lang,
        }),
    );
    const batch = data.stores ?? [];
    total = data.pagination?.totalResults ?? batch.length;
    collected.push(...batch);

    const totalPages = data.pagination?.totalPages ?? 1;
    if (collected.length >= limit || page + 1 >= totalPages || batch.length === 0) break;
  }

  let stores = collected.map((s) => mapStore(s, origin));
  // The API already returns nearest-first; sort by our computed distance to be safe.
  if (origin) {
    stores.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }
  stores = stores.slice(0, Number.isFinite(limit) ? limit : undefined);

  return {
    postalCode: postalCode ? normalizePostal(postalCode) : null,
    origin,
    total,
    count: stores.length,
    stores,
  };
}
