import type { NextConfig } from "next";
import path from "node:path";
import { cabTileConfig } from "./src/lib/cab/tile-config.mjs";

// Tile selection is independent of geocoding/routing. Do not replace their guards.
const selectedTiles = cabTileConfig({ provider: process.env.NEXT_PUBLIC_CAB_TILE_PROVIDER, mapboxToken: process.env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN, geoapifyKey: process.env.NEXT_PUBLIC_CAB_GEOAPIFY_KEY });
if (process.env.CAB_GEOCODING_PROVIDER !== undefined && !["mapbox", "geoapify"].includes(process.env.CAB_GEOCODING_PROVIDER)) {
  throw new Error("CAB_GEOCODING_PROVIDER must be mapbox or geoapify when configured.");
}
if (process.env.CAB_ROUTING_PROVIDER !== undefined && !["mapbox", "osrm", "geoapify", "demo"].includes(process.env.CAB_ROUTING_PROVIDER)) {
  throw new Error("CAB_ROUTING_PROVIDER must be mapbox, osrm, geoapify or the existing development demo provider.");
}
if (process.env.NODE_ENV === "production" && (process.env.CAB_GEOCODING_PROVIDER === "geoapify" || process.env.CAB_ROUTING_PROVIDER === "geoapify") && !/^[A-Za-z0-9_-]{1,256}$/.test(process.env.CAB_GEOAPIFY_SERVER_KEY || "")) {
  throw new Error("Geoapify geocoding/routing requires CAB_GEOAPIFY_SERVER_KEY in the server environment; never use the browser tile key.");
}
if (process.env.NODE_ENV === "production" && selectedTiles.error) {
  throw new Error(selectedTiles.error + " Check NEXT_PUBLIC_CAB_TILE_PROVIDER and " + (selectedTiles.provider === "geoapify" ? "NEXT_PUBLIC_CAB_GEOAPIFY_KEY" : "NEXT_PUBLIC_CAB_MAPBOX_TOKEN") + " in the build environment.");
}

if (process.env.NODE_ENV === "production" && (process.env.CAB_GEOCODING_PROVIDER === "mapbox" || process.env.CAB_ROUTING_PROVIDER === "mapbox") && !process.env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN) {
  throw new Error("Mapbox requires NEXT_PUBLIC_CAB_MAPBOX_TOKEN during the production build. Supply a public pk. token through the build environment; never use the server token.");
}

// NEXT_PUBLIC values are embedded at build time: reject secrets before bundling.
if (process.env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN && !/^pk\.[A-Za-z0-9._-]+$/.test(process.env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN)) {
  throw new Error("NEXT_PUBLIC_CAB_MAPBOX_TOKEN must be a public pk. Mapbox token, never a secret token.");
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async redirects() {
    // Serve the cab form only on its configured origin. Do not broaden CSRF origins
    // or trust forwarded host headers supplied by a client/proxy.
    const configured = process.env.CAB_SITE_ORIGIN;
    if (!configured) return [];
    const canonical = new URL(configured);
    if (!['sukhadholidays.in', 'www.sukhadholidays.in'].includes(canonical.hostname)) return [];
    if (canonical.protocol !== 'https:' || canonical.username || canonical.password || canonical.port || canonical.pathname !== '/' || canonical.search || canonical.hash) return [];
    const alternate = canonical.hostname === 'sukhadholidays.in' ? 'www.sukhadholidays.in' : 'sukhadholidays.in';
    return [{ source: '/cabs/:path*', has: [{ type: 'host', value: alternate }], destination: `${canonical.origin}/cabs/:path*`, permanent: true }];
  },
  webpack(config, { dir }) {
    // Resolve the source alias explicitly for production webpack builds.
    config.resolve.alias = {
      ...config.resolve.alias,
      "@": path.resolve(dir, "src"),
    };
    return config;
  },
  experimental: {
    // Limit page-data collection and static generation workers on Hostinger.
    cpus: 1,
    // Render one page at a time within the static generation worker.
    staticGenerationMaxConcurrency: 1,
  },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ] }, { source: "/cabs/driver", headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" }] }];
  },
};

export default nextConfig;
