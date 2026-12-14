import "server-only";
import { roadLeg } from "./routing";
import { cabPlaces } from "@/data/cabPlaces";
import type { CabJourney, CabPlace, CabRoute } from "./types";
import { CabError } from "./security";
import { createHmac } from "node:crypto";
import { inIndiaBounds, mapboxForward, mapboxReverse, mapboxSearchEnabled, requireMapboxGeocoding } from "./mapbox-geocoding";
import { placeSchema } from "./validation";
import { geocodingProvider } from "./geocoding-provider";
import { geoapifyForward, geoapifyReverse } from "./geoapify-geocoding";
import { logGeocodingFailure, type GeocodingOperation } from "./geocoding-diagnostics";

const placeCache = new Map<string, { until: number; value: CabPlace[] }>();
const mapSecret = () => process.env.CAB_SESSION_SECRET || "";
function placeSignature(p: Omit<CabPlace, "id">, scope = "") {
  return createHmac("sha256", mapSecret())
    .update(scope + JSON.stringify([p.label, p.city, p.lat, p.lon, Boolean(p.airport)]))
    .digest("hex");
}
function geoSignature(p: Omit<CabPlace, "id">, scope: string) {
  const m = p.locationV1, e = m?.enrichment;
  return createHmac("sha256", mapSecret()).update(scope + JSON.stringify([
    p.label, p.city, p.lat, p.lon, Boolean(p.airport), m?.provider,
    m?.customerText, m?.confirmed, m?.resolution,
    e ? [e.label, e.locality, e.district, e.state, e.postcode, e.country, e.countryCode] : null,
  ])).digest("hex");
}
function signGeo(place: Omit<CabPlace, "id">, confirmed = false, operation: GeocodingOperation = "reverse"): CabPlace {
  const started = Date.now();
  const scope = confirmed ? "geoapify-pin-v1-" : "geoapify-v1-";
  try { return { ...place, id: scope + geoSignature(place, scope) }; }
  catch (error) { logGeocodingFailure(operation, "signing_error", started); throw error; }
}
export function canonicalPlace(place: CabPlace): CabPlace {
  if (place.id.startsWith("geoapify-v1-") || place.id.startsWith("geoapify-pin-v1-")) {
    const parsed = placeSchema.parse(place);
    const scope = parsed.id.startsWith("geoapify-pin-v1-") ? "geoapify-pin-v1-" : "geoapify-v1-";
    if (!mapSecret() || !parsed.locationV1 || parsed.id !== scope + geoSignature(parsed, scope))
      throw new CabError("Search for and select this location again.");
    return parsed;
  }
  if (place.locationV1) throw new CabError("Search for and select this location again.");
  const known = cabPlaces.find((p) => p.id === place.id);
  if (known) return known;
  const prefix = place.id.startsWith("mapbox-pin-") ? "mapbox-pin-" : place.id.startsWith("mapbox-") ? "mapbox-" : place.id.startsWith("pin-") ? "pin-" : "osm-";
  if (!mapSecret() || place.id !== prefix + placeSignature(place, prefix === "osm-" ? "" : prefix))
    throw new CabError("Search for and select this location again.");
  return place;
}
const leg = roadLeg;
export async function lookupCabRoute(journey: CabJourney): Promise<CabRoute> {
  const outbound = await leg(journey.origin, journey.destination);
  if (journey.tripType !== "round-trip") return outbound;
  const inbound = await leg(journey.destination, journey.origin);
  return {
    ...outbound,
    returnDistanceKm: inbound.distanceKm,
    returnDurationMinutes: inbound.durationMinutes,
  };
}
export async function searchCabPlaces(query: string, proximity?: { lat: number; lon: number }, mode: "autocomplete" | "search" = "autocomplete"): Promise<CabPlace[]> {
  const local = cabPlaces.filter((p) =>
    `${p.label} ${p.city}`.toLowerCase().includes(query.toLowerCase()),
  );
  const base = process.env.CAB_GEOCODER_URL;
  const provider = geocodingProvider();
  if (provider === "geoapify" && query.length >= 3) {
    if (!mapSecret()) {
      logGeocodingFailure(mode === "search" ? "forward" : "autocomplete", "signing_error", Date.now());
      throw new CabError("Address search requires a server session secret.", 503);
    }
    return (await geoapifyForward(query, proximity, mode)).map(p => signGeo({ ...p,
      locationV1: { ...p.locationV1!, customerText: query.trim() },
    }, false, mode === "search" ? "forward" : "autocomplete"));
  }
  if (mapboxSearchEnabled() && query.length >= 3) {
    if (!mapSecret()) throw new CabError("Address search requires a server session secret.", 503);
    requireMapboxGeocoding();
    const key = JSON.stringify(["mapbox-permanent", query.toLowerCase(), proximity?.lat, proximity?.lon]);
    const cached = placeCache.get(key);
    if (cached && cached.until > Date.now()) return [...cached.value, ...local];
    const places = (await mapboxForward(query, proximity)).map(p => ({ ...p, id: "mapbox-" + placeSignature(p, "mapbox-") }));
    if (placeCache.size >= 500) placeCache.clear();
    // All Mapbox requests use permanent=true; never cache temporary results.
    placeCache.set(key, { until: Date.now() + 86400000, value: places });
    return [...places, ...local.filter(p => !places.some(r => r.label === p.label))];
  }
  // No default public Nominatim integration: operator must deliberately configure a suitable service.
  if (!base || query.length < 3) return local;
  if (!mapSecret())
    throw new CabError("Address search requires a server session secret.", 503);
  const cached = placeCache.get(query.toLowerCase());
  if (cached && cached.until > Date.now()) return [...local, ...cached.value];
  if (new URL(base).hostname === "nominatim.openstreetmap.org")
    throw new CabError(
      "Use a hosted or self-hosted geocoder for this booking service. The public Nominatim endpoint is not enabled.",
      503,
    );
  const url = new URL(base.replace(/\/$/, "") + "/search");
  url.search = new URLSearchParams({
    q: query,
    format: "jsonv2",
    limit: "5",
    countrycodes: "in",
    addressdetails: "1",
  }).toString();
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    headers: {
      "User-Agent":
        process.env.CAB_MAP_USER_AGENT || "SukhadHolidays-CabPlanner/1.0",
    },
    cache: "no-store",
  });
  if (!response.ok)
    throw new CabError(
      "Address search is temporarily unavailable. Select a listed city or airport.",
      503,
    );
  const rows = await response.json();
  if (!Array.isArray(rows))
    throw new CabError("Address search returned an invalid response.", 503);
  const places: CabPlace[] = rows
    .slice(0, 5)
    .map((r) => {
      const p = {
        label: String(r.display_name).slice(0, 200),
        city: String(
          r.address?.city ||
            r.address?.town ||
            r.address?.village ||
            r.address?.county ||
            r.name ||
            "",
        ).slice(0, 100),
        lat: Number(r.lat),
        lon: Number(r.lon),
        airport: r.type === "aerodrome",
      };
      return { ...p, id: "osm-" + placeSignature(p) };
    })
    .filter(
      (p) =>
        p.city &&
        Number.isFinite(p.lat) &&
        p.lat >= 6 &&
        p.lat <= 38 &&
        p.lon >= 68 &&
        p.lon <= 98,
    );
  if (placeCache.size > 500) placeCache.clear();
  placeCache.set(query.toLowerCase(), {
    until: Date.now() + 86400000,
    value: places,
  });
  return [...local, ...places];
}

export function confirmCabPin(input: unknown): CabPlace {
  if (!mapSecret()) throw new CabError("Pin confirmation is not configured.", 503);
  const body = input as { place?: unknown; lat?: unknown; lon?: unknown };
  const base = canonicalPlace(placeSchema.parse(body?.place));
  if (typeof body.lat !== "number" || typeof body.lon !== "number" || !inIndiaBounds(body.lat, body.lon)) throw new CabError("Choose a valid pin within India.");
  if (base.locationV1 || geocodingProvider() === "geoapify") {
    return signGeo({ label: `Map pin (${body.lat.toFixed(5)}, ${body.lon.toFixed(5)}) — confirm entrance`, city: "Map-selected location", lat: body.lat, lon: body.lon, airport: Boolean(base.airport),
      locationV1: { provider: "geoapify", customerText: base.locationV1?.customerText || base.label, confirmed: true, resolution: "address-needed" },
      featureType: "customer-pin", accuracy: "address-needed",
    }, true);
  }
  if (base.id.startsWith("mapbox-")) requireMapboxGeocoding();
  const place = { label: base.label, city: base.city, airport: Boolean(base.airport), lat: body.lat, lon: body.lon };
  const prefix = base.id.startsWith("mapbox-") ? "mapbox-pin-" : "pin-";
  return { ...place, id: prefix + placeSignature(place, prefix), name: base.name, featureType: "customer-pin", accuracy: "customer-adjusted" };
}

export async function resolveCabPin(input: unknown): Promise<CabPlace> {
  const pin = confirmCabPin(input);
  if (geocodingProvider() === "geoapify") {
    let resolved: Omit<CabPlace, "id"> | undefined;
    try { resolved = await geoapifyReverse(pin.lat, pin.lon, /[\u0900-\u097f]/u.test(pin.locationV1?.customerText || "") ? "hi" : "en"); } catch { /* Confirmed coordinates survive all provider failures. */ }
    const place = { label: resolved?.label || pin.label, city: resolved?.city || pin.city, lat: pin.lat, lon: pin.lon, airport: Boolean(pin.airport),
      locationV1: { provider: "geoapify" as const, customerText: pin.locationV1?.customerText || pin.label, confirmed: true, resolution: resolved ? "reverse-geocoded" as const : "address-needed" as const, ...(resolved?.locationV1?.enrichment ? { enrichment: resolved.locationV1.enrichment } : {}) },
      featureType: "customer-pin", accuracy: resolved ? "reverse-geocoded" : "address-needed",
    };
    return signGeo(place, true);
  }
  let resolved: Omit<CabPlace, "id"> | undefined;
  try { resolved = mapboxSearchEnabled() ? await mapboxReverse(pin.lat, pin.lon) : undefined; } catch { /* Preserve the chosen coordinates when address lookup is unavailable. */ }
  const place = { label: resolved?.label || `Map pin (${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}) — confirm entrance`, city: resolved?.city || "Map-selected location", airport: Boolean(pin.airport), lat: pin.lat, lon: pin.lon };
  const prefix = mapboxSearchEnabled() ? "mapbox-pin-" : "pin-";
  return { ...place, id: prefix + placeSignature(place, prefix), featureType: "customer-pin", accuracy: resolved ? "reverse-geocoded" : "address-needed" };
}
