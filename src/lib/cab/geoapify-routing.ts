import "server-only";
import { createHash } from "node:crypto";
import type { CabPlace, CabRoute } from "./types";
import { CabError } from "./security";

const pending = new Map<string, Promise<CabRoute>>();
const cooldowns = new Map<string, number>();
type Point = [number, number];
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function point(value: unknown): Point {
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== "number" || typeof value[1] !== "number" || !Number.isFinite(value[0]) || !Number.isFinite(value[1]) || Math.abs(value[0]) > 180 || Math.abs(value[1]) > 90) throw new Error("Invalid geometry");
  return [value[0], value[1]];
}
function endpointLowerBound(a: Point, b: Point) {
  // A physical consistency check only, NEVER a road-distance fallback.
  const radians = Math.PI / 180;
  const h = Math.sin((b[1] - a[1]) * radians / 2) ** 2 + Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * Math.sin((b[0] - a[0]) * radians / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function geoapifyWaypoint(place: Pick<CabPlace, "lat" | "lon">) {
  // Geoapify's unprefixed default is LAT,LON. Explicit prefix prevents ambiguity.
  const [lon, lat] = point([place.lon, place.lat]);
  return `lonlat:${lon},${lat}`;
}
export function requireGeoapifyRouting() {
  const key = process.env.CAB_GEOAPIFY_SERVER_KEY;
  if (!key || !/^[A-Za-z0-9_-]{1,256}$/.test(key)) throw new CabError("Road routing requires CAB_GEOAPIFY_SERVER_KEY in the server environment.", 503);
  return key;
}
function normalize(body: unknown): CabRoute {
  const root = object(body);
  if (root.type !== "FeatureCollection" || !Array.isArray(root.features) || root.features.length !== 1) throw new Error("Invalid route collection");
  const feature = object(root.features[0]), properties = object(feature.properties), shape = object(feature.geometry);
  if (feature.type !== "Feature" || typeof properties.distance_units !== "string" || properties.distance_units.toLowerCase() !== "meters" || typeof properties.distance !== "number" || !Number.isFinite(properties.distance) || properties.distance <= 0 || typeof properties.time !== "number" || !Number.isFinite(properties.time) || properties.time <= 0) throw new Error("Invalid route metrics");
  if (shape.type !== "MultiLineString" || !Array.isArray(shape.coordinates) || shape.coordinates.length !== 1) throw new Error("Invalid route geometry");
  // Two waypoints produce one leg. Refuse disconnected lines rather than drawing
  // fabricated connectors by flattening an unexpected MultiLineString.
  const line = shape.coordinates[0];
  if (!Array.isArray(line) || line.length < 2 || line.length > 100000) throw new Error("Invalid route points");
  const geometry = line.map(point);
  if (!geometry.some(p => p[0] !== geometry[0][0] || p[1] !== geometry[0][1])) throw new Error("Degenerate route");
  // Metric totals must be representable and physically consistent. Geoapify's
  // documented maximum motor-vehicle speed is 252 km/h; allow one second for
  // rounded provider times. The 1% geodesic tolerance covers spherical vs ellipsoid.
  if (!Number.isSafeInteger(Math.trunc(properties.distance)) || !Number.isSafeInteger(Math.trunc(properties.time)) || properties.distance > (properties.time + 1) * 252 / 3.6 || endpointLowerBound(geometry[0], geometry.at(-1)!) > properties.distance * 1.01) throw new Error("Impossible route metrics");
  const distanceKm = Math.round(properties.distance / 10) / 100, durationMinutes = Math.ceil(properties.time / 60);
  if (!Number.isFinite(distanceKm) || distanceKm <= 0 || !Number.isFinite(durationMinutes)) throw new Error("Invalid normalized metrics");
  return { distanceKm, durationMinutes, geometry, source: "geoapify", isEstimate: true };
}
export async function geoapifyRoadRoute(origin: CabPlace, destination: CabPlace): Promise<CabRoute> {
  const key = requireGeoapifyRouting();
  let waypoints: string;
  try {
    waypoints = `${geoapifyWaypoint(origin)}|${geoapifyWaypoint(destination)}`;
    if (origin.lat === destination.lat && origin.lon === destination.lon) throw new Error("Identical locations");
  } catch { throw new CabError("Choose two different valid locations for the road route."); }
  const keyHash = createHash("sha256").update(key).digest("hex");
  const remaining = Math.ceil(((cooldowns.get(keyHash) || 0) - Date.now()) / 1000);
  if (remaining > 0) throw new CabError("Road routing is busy. Wait a moment and retry.", 429, remaining);
  const id = createHash("sha256").update(keyHash + waypoints).digest("hex");
  const existing = pending.get(id);
  if (existing) return structuredClone(await existing);
  const task = (async () => {
    try {
      const params = new URLSearchParams({ waypoints, mode: "drive", type: "balanced", units: "metric", format: "geojson", traffic: "free_flow", apiKey: key });
      const response = await fetch(new URL(`https://api.geoapify.com/v1/routing?${params}`), { signal: AbortSignal.timeout(12000), cache: "no-store" });
      if (!response.ok) {
        if (response.status === 429) {
          const header = response.headers.get("retry-after") || "";
          const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
          const delay = Number.isFinite(seconds) ? Math.max(1, Math.min(3600, seconds)) : 60;
          if (cooldowns.size >= 100) cooldowns.clear();
          cooldowns.set(keyHash, Date.now() + delay * 1000);
          throw new CabError("Road routing is busy. Wait a moment and retry.", 429, delay);
        }
        throw new CabError("Road route is unavailable. Please retry or request a quotation.", 503);
      }
      return normalize(await response.json());
    } catch (error) {
      if (error instanceof CabError) throw error;
      // Do not log provider bodies, full URLs, fetch errors or credentials.
      throw new CabError("Road route is unavailable. Please retry or request a quotation.", 503);
    }
  })();
  pending.set(id, task);
  try { return structuredClone(await task); } finally { pending.delete(id); }
}
