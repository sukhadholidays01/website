import "server-only";
import { CabError } from "./security";

// Preserve the established unset-provider contract (listed places / explicitly
// configured legacy service). Never switch an operator's provider implicitly.
export function geocodingProvider(): "mapbox" | "geoapify" | undefined {
  const value = process.env.CAB_GEOCODING_PROVIDER;
  if (value === undefined) return undefined;
  if (value === "mapbox" || value === "geoapify") return value;
  throw new CabError("Address search provider is not configured correctly.", 503);
}
export function externalGeocodingEnabled() {
  return Boolean(geocodingProvider() || process.env.CAB_GEOCODER_URL);
}
