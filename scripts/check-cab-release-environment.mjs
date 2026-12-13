import nextEnv from '@next/env';
import { pathToFileURL } from 'node:url';
import { cabTileConfig } from '../src/lib/cab/tile-config.mjs';

export function checkCabReleaseEnvironment(env) {
  const errors = [];
  if (!['mapbox', 'geoapify'].includes(env.NEXT_PUBLIC_CAB_TILE_PROVIDER)) errors.push('NEXT_PUBLIC_CAB_TILE_PROVIDER must explicitly select mapbox or geoapify for release');
  // Reject known verification markers without echoing any supplied value.
  for (const name of ['NEXT_PUBLIC_CAB_GEOAPIFY_KEY', 'CAB_GEOAPIFY_SERVER_KEY', 'NEXT_PUBLIC_CAB_MAPBOX_TOKEN', 'CAB_MAPBOX_TOKEN', 'MAP_BOX_ACCESS_TOKEN', 'CAB_SESSION_SECRET']) {
    if (/(synthetic|sentinel|fixture)/i.test(env[name] || '')) errors.push(`${name} contains a verification-only marker; supply approved production configuration`);
  }
  const tiles = cabTileConfig({ provider: env.NEXT_PUBLIC_CAB_TILE_PROVIDER, mapboxToken: env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN, geoapifyKey: env.NEXT_PUBLIC_CAB_GEOAPIFY_KEY });
  if (tiles.error) errors.push(tiles.error);
  for (const key of ['CAB_SITE_ORIGIN', 'CAB_SESSION_SECRET', 'DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) if (!env[key]) errors.push(`${key} is required at runtime`);
  if (env.CAB_STORAGE_MODE !== 'mysql') errors.push('CAB_STORAGE_MODE must be mysql');
  if (!['mapbox', 'osrm', 'geoapify'].includes(env.CAB_ROUTING_PROVIDER)) errors.push('CAB_ROUTING_PROVIDER must be mapbox, osrm or geoapify');
  if (env.CAB_ROUTING_PROVIDER === 'osrm') {
    try { const url = new URL(env.CAB_OSRM_URL); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || ['router.project-osrm.org', 'routing.openstreetmap.de'].includes(url.hostname)) throw Error(); }
    catch { errors.push('CAB_OSRM_URL must be an approved non-demo HTTP(S) routing endpoint without embedded credentials'); }
  }
  if (!['mapbox', 'geoapify'].includes(env.CAB_GEOCODING_PROVIDER)) errors.push('CAB_GEOCODING_PROVIDER must be mapbox or geoapify');
  if (env.CAB_GEOCODING_PROVIDER === 'mapbox' && env.CAB_MAPBOX_PERMANENT_GEOCODING !== 'true') errors.push('CAB_MAPBOX_PERMANENT_GEOCODING must be true after confirming account eligibility');
  if ((env.CAB_GEOCODING_PROVIDER === 'geoapify' || env.CAB_ROUTING_PROVIDER === 'geoapify') && !/^[A-Za-z0-9_-]{1,256}$/.test(env.CAB_GEOAPIFY_SERVER_KEY || '')) errors.push('CAB_GEOAPIFY_SERVER_KEY is required server-side for Geoapify geocoding/routing');
  const mapboxService = env.CAB_GEOCODING_PROVIDER === 'mapbox' || env.CAB_ROUTING_PROVIDER === 'mapbox';
  if ((mapboxService || env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN) && !/^pk\.[A-Za-z0-9._-]+$/.test(env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN || '')) errors.push('NEXT_PUBLIC_CAB_MAPBOX_TOKEN must be a public pk. token available at build AND runtime');
  if (mapboxService && !/^(pk|sk)\.[A-Za-z0-9._-]+$/.test(env.CAB_MAPBOX_TOKEN || env.MAP_BOX_ACCESS_TOKEN || '')) errors.push('CAB_MAPBOX_TOKEN (or legacy MAP_BOX_ACCESS_TOKEN) is required server-side');
  if (env.CAB_SESSION_SECRET && env.CAB_SESSION_SECRET.length < 32) errors.push('CAB_SESSION_SECRET must contain at least 32 characters');
  try { const origin = new URL(env.CAB_SITE_ORIGIN); if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw Error(); } catch { errors.push('CAB_SITE_ORIGIN must be the canonical HTTPS origin'); }
  return { ready: errors.length === 0, errors, node: process.versions.node, node22: process.versions.node.startsWith('22.') };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  nextEnv.loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
  const report = checkCabReleaseEnvironment(process.env);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ready || !report.node22) process.exitCode = 1;
}
