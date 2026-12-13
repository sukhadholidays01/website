import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cabTileConfig } from '../src/lib/cab/tile-config.mjs';
import { checkCabReleaseEnvironment } from './check-cab-release-environment.mjs';
import { serverModuleLoader } from './server-module-loader.mjs';
const mapboxToken = 'pk.synthetic-tile-test';
const geoapifyKey = 'synthetic-browser-tile-only';
assert.equal(cabTileConfig({ mapboxToken }).provider, 'mapbox');
assert.match(cabTileConfig({ mapboxToken }).url, /^https:\/\/api.mapbox.com\//);
const geo = cabTileConfig({ provider: 'geoapify', geoapifyKey });
assert.equal(geo.error, ''); assert.match(geo.url, /^https:\/\/maps.geoapify.com\/v1\/tile\/osm-carto\//);
assert.equal(geo.referrerPolicy, 'strict-origin'); assert.match(geo.attribution, /Geoapify/); assert.match(geo.attribution, /OpenStreetMap/);
for (const config of [{ provider: 'geoapify' }, { provider: 'invalid', mapboxToken, geoapifyKey }, { provider: '' }, { provider: 'geoapify', geoapifyKey: 'bad key ?' }, {}]) {
  const result = cabTileConfig(config); assert(result.error.startsWith('Map unavailable')); assert.equal(result.url, '');
}
assert.equal(cabTileConfig({ provider: 'geoapify', geoapifyKey, mapboxToken }).provider, 'geoapify');
const map = await readFile('src/components/cabs/CabMap.tsx', 'utf8');
assert(!map.includes('startsWith("mapbox-"')); assert(!map.includes('useMapbox')); assert(!map.includes('tile.openstreetmap.org'));
assert(!map.includes('CAB_GEOAPIFY_SERVER_KEY')); assert(!map.includes('process.env.CAB_'));
assert.equal((map.match(/NEXT_PUBLIC_CAB_GEOAPIFY_KEY/g) || []).length, 1);
const configText = await readFile('next.config.ts', 'utf8');
for (const [key, value] of [['Referrer-Policy','no-referrer'],['X-Content-Type-Options','nosniff'],['X-Frame-Options','DENY'],['Permissions-Policy','camera=(), microphone=(), geolocation=()']]) assert(configText.includes(`{ key: "${key}", value: "${value}" }`));
const saved = { ...process.env };
try {
  Object.assign(process.env, { NODE_ENV: 'production', NEXT_PUBLIC_CAB_TILE_PROVIDER: 'geoapify', NEXT_PUBLIC_CAB_GEOAPIFY_KEY: geoapifyKey, NEXT_PUBLIC_CAB_MAPBOX_TOKEN: mapboxToken });
  serverModuleLoader()('next.config');
  delete process.env.NEXT_PUBLIC_CAB_GEOAPIFY_KEY;
  assert.throws(() => serverModuleLoader()('next.config'), /NEXT_PUBLIC_CAB_GEOAPIFY_KEY/);
  process.env.NEXT_PUBLIC_CAB_TILE_PROVIDER = 'invalid';
  assert.throws(() => serverModuleLoader()('next.config'), /tile provider/);
} finally { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); }
const env = { CAB_STORAGE_MODE:'mysql', CAB_SITE_ORIGIN:'https://example.invalid', CAB_SESSION_SECRET:'synthetic-session-secret-for-tiles', DB_HOST:'fixture', DB_NAME:'fixture', DB_USER:'fixture', DB_PASSWORD:'fixture', CAB_GEOCODING_PROVIDER:'mapbox', CAB_ROUTING_PROVIDER:'mapbox', CAB_MAPBOX_PERMANENT_GEOCODING:'true', CAB_MAPBOX_TOKEN:'sk.synthetic-server', NEXT_PUBLIC_CAB_MAPBOX_TOKEN:mapboxToken, NEXT_PUBLIC_CAB_TILE_PROVIDER:'geoapify', NEXT_PUBLIC_CAB_GEOAPIFY_KEY:geoapifyKey };
assert(checkCabReleaseEnvironment(env).ready);
assert(!checkCabReleaseEnvironment({ ...env, NEXT_PUBLIC_CAB_GEOAPIFY_KEY:undefined }).ready);
assert(!checkCabReleaseEnvironment({ ...env, CAB_MAPBOX_TOKEN:undefined }).ready, 'Mapbox server requirements retained');
console.log('PASS explicit/default tile provider, missing/invalid config, no fallback, Geoapify attribution/policy, unchanged security headers, prefix independence and release guards. Synthetic configuration only.');
