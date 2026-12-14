import "server-only";

export type GeocodingOperation = "autocomplete" | "forward" | "reverse";
export type GeocodingFailure = "missing_key" | "provider_http_error" | "timeout" | "network_error" | "invalid_response" | "signing_error" | "rate_limit_cooldown";

// Allowlisted fields only. Never accept errors, URLs, queries or provider bodies.
export function logGeocodingFailure(operation: GeocodingOperation, category: GeocodingFailure, started: number, providerStatus?: number) {
  try {
    console.error(JSON.stringify({ event: "cab_geocoding_failure", provider: "geoapify", operation, category,
      ...(providerStatus === undefined ? {} : { providerStatus }),
      serverKeyPresent: Boolean(process.env.CAB_GEOAPIFY_SERVER_KEY), durationMs: Math.max(0, Date.now() - started),
    }));
  } catch { /* Diagnostics must never change the customer workflow. */ }
}
