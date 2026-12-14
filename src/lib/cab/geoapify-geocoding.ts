import "server-only";
import { createHash } from "node:crypto";
import type { CabPlace } from "./types";
import { CabError } from "./security";
import { inIndiaBounds } from "./mapbox-geocoding";
import { logGeocodingFailure, type GeocodingFailure } from "./geocoding-diagnostics";

type Row = Record<string, unknown>;
type Language = "en" | "hi";
const inflight = new Map<string, Promise<Omit<CabPlace, "id">[]>>();
const cooldowns = new Map<string, number>();
const text = (value: unknown, max = 100) => typeof value === "string" ? value.trim().slice(0, max) : "";
export function requireGeoapifyGeocoding() {
  const key = process.env.CAB_GEOAPIFY_SERVER_KEY;
  if (!key || !/^[A-Za-z0-9_-]{1,256}$/.test(key))
    throw new CabError("Address search requires a valid CAB_GEOAPIFY_SERVER_KEY server setting.", 503);
  return key;
}
function normalize(value: unknown): Omit<CabPlace, "id"> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const row = value as Row;
  if (typeof row.lat !== "number" || typeof row.lon !== "number" || !inIndiaBounds(row.lat, row.lon) || text(row.country_code).toLowerCase() !== "in") return;
  const label = text(row.formatted, 200);
  const city = text(row.city || row.town || row.village || row.county || row.district || row.state);
  if (label.length < 2 || city.length < 2) return;
  const kind = text(row.result_type);
  const locality = text(row.suburb || row.quarter || row.neighbourhood);
  const enrichment = { label, locality, district: text(row.district || row.county), state: text(row.state), postcode: text(row.postcode, 20), country: text(row.country), countryCode: "in" };
  const airport = (Array.isArray(row.categories) && row.categories.some(c => typeof c === "string" && (c === "airport" || c.startsWith("airport.")))) || /\bairport\b|हवाई\s*अड्डा/iu.test(text(row.name || row.address_line1, 200));
  return { label, city, lat: row.lat, lon: row.lon, airport,
    name: text(row.name || row.address_line1, 200) || label,
    context: [locality, city, enrichment.state, enrichment.postcode].filter(Boolean).join(", "),
    featureType: kind === "building" || kind === "amenity" ? "address" : kind === "suburb" || kind === "district" ? "locality" : kind,
    locationV1: { provider: "geoapify", customerText: "", confirmed: false, resolution: "selected", enrichment },
  };
}
async function request(endpoint: "autocomplete" | "search" | "reverse", params: URLSearchParams) {
  const started = Date.now(), operation = endpoint === "search" ? "forward" : endpoint;
  let key: string;
  try { key = requireGeoapifyGeocoding(); }
  catch (error) { logGeocodingFailure(operation, "missing_key", started); throw error; }
  const keyHash = createHash("sha256").update(key).digest("hex");
  const remaining = Math.ceil(((cooldowns.get(keyHash) || 0) - Date.now()) / 1000);
  if (remaining > 0) {
    logGeocodingFailure(operation, "rate_limit_cooldown", started);
    throw new CabError("Address search is busy. Wait a moment and retry.", 429, remaining);
  }
  params.set("apiKey", key); params.set("format", "json");
  const requestId = createHash("sha256").update(endpoint + params.toString()).digest("hex");
  const existing = inflight.get(requestId);
  if (existing) return existing;
  const task = (async () => {
    let category: GeocodingFailure = "network_error", providerStatus: number | undefined;
    try {
      const response = await fetch(new URL(`https://api.geoapify.com/v1/geocode/${endpoint}?${params}`), { cache: "no-store", signal: AbortSignal.timeout(10000) });
      providerStatus = response.status;
      if (!response.ok) {
        category = "provider_http_error";
        if (response.status === 429) {
          const header = response.headers.get("retry-after") || "";
          const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
          const delay = Number.isFinite(seconds) ? Math.max(1, Math.min(3600, seconds)) : 60;
          if (cooldowns.size >= 100) cooldowns.clear();
          cooldowns.set(keyHash, Date.now() + delay * 1000);
          throw new CabError("Address search is busy. Wait a moment and retry.", 429, delay);
        }
        // Never expose provider bodies, credential-bearing URLs or fetch errors.
        throw new CabError("Address search is unavailable. Please retry later.", 503);
      }
      category = "invalid_response";
      const body: unknown = await response.json();
      if (!body || typeof body !== "object" || !Array.isArray((body as Row).results)) throw new Error("Invalid response");
      const rows = (body as { results: unknown[] }).results;
      const places = rows.slice(0, 5).map(normalize).filter((p): p is Omit<CabPlace, "id"> => Boolean(p));
      if (rows.length && !places.length) throw new Error("Invalid locations");
      return places;
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) category = "timeout";
      logGeocodingFailure(operation, category, started, providerStatus);
      if (error instanceof CabError) throw error;
      throw new CabError("Address search is unavailable. Please retry later.", 503);
    }
  })();
  // Coalesce identical active requests only. No autocomplete result cache or
  // persistent provider response storage; Next fetch caching is also disabled.
  inflight.set(requestId, task);
  try { return await task; } finally { inflight.delete(requestId); }
}
export async function geoapifyForward(query: string, proximity?: { lat: number; lon: number }, mode: "autocomplete" | "search" = "autocomplete", language?: Language) {
  if (query.trim().length < 3 || query.length > 150) throw new CabError("Enter 3–150 characters to search.");
  const params = new URLSearchParams({ text: query.trim(), filter: "countrycode:in", lang: language || (/[\u0900-\u097f]/u.test(query) ? "hi" : "en"), limit: "5" });
  if (proximity) {
    if (!inIndiaBounds(proximity.lat, proximity.lon)) throw new CabError("Invalid search proximity.");
    params.set("bias", `proximity:${proximity.lon},${proximity.lat}`);
  }
  return request(mode, params);
}
export async function geoapifyReverse(lat: number, lon: number, language: Language = "en") {
  if (!inIndiaBounds(lat, lon)) throw new CabError("Choose a valid pin within India.");
  return (await request("reverse", new URLSearchParams({ lat: String(lat), lon: String(lon), lang: language, limit: "1" })))[0];
}
