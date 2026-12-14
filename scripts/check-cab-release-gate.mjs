// Pure configuration tests: no environment loading, provider requests or database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkCabReleaseEnvironment as check } from './check-cab-release-environment.mjs';
const base = {
  NEXT_PUBLIC_CAB_TILE_PROVIDER: 'geoapify', CAB_GEOCODING_PROVIDER: 'geoapify', CAB_ROUTING_PROVIDER: 'geoapify',
  NEXT_PUBLIC_CAB_GEOAPIFY_KEY: 'unitPublic', CAB_GEOAPIFY_SERVER_KEY: 'unitPrivate',
  CAB_STORAGE_MODE: 'mysql', CAB_SITE_ORIGIN: 'https://example.org', CAB_SESSION_SECRET: 'x'.repeat(40),
  DB_HOST: 'example.invalid', DB_NAME: 'unit', DB_USER: 'unit', DB_PASSWORD: 'unit',
};
assert.equal(check(base).ready, true); // No Mapbox credentials needed.
for (const name of Object.keys(base)) {
  const missing = { ...base }; delete missing[name];
  assert.equal(check(missing).ready, false, `Missing ${name}`);
}
for (const provider of ['', 'demo', 'unknown']) assert.equal(check({ ...base, CAB_ROUTING_PROVIDER: provider }).ready, false);
assert.equal(check({ ...base, CAB_SESSION_SECRET: 'short' }).ready, false);
assert.equal(check({ ...base, CAB_GEOAPIFY_SERVER_KEY: 'synthetic-test' }).ready, false);
assert.equal(check({ ...base, CAB_STORAGE_MODE: 'memory' }).ready, false);
const mapbox = { ...base, NEXT_PUBLIC_CAB_TILE_PROVIDER: 'mapbox', CAB_GEOCODING_PROVIDER: 'mapbox', CAB_ROUTING_PROVIDER: 'mapbox', NEXT_PUBLIC_CAB_MAPBOX_TOKEN: 'pk.unit', CAB_MAPBOX_TOKEN: 'sk.unit', CAB_MAPBOX_PERMANENT_GEOCODING: 'true' };
delete mapbox.CAB_GEOAPIFY_SERVER_KEY; delete mapbox.NEXT_PUBLIC_CAB_GEOAPIFY_KEY;
assert.equal(check(mapbox).ready, true);
assert.equal(check({ ...mapbox, CAB_MAPBOX_TOKEN: '' }).ready, false);
assert.equal(check({ ...mapbox, CAB_MAPBOX_PERMANENT_GEOCODING: 'false' }).ready, false);
assert.equal(check({ ...base, CAB_ROUTING_PROVIDER: 'osrm', CAB_OSRM_URL: 'https://router.project-osrm.org' }).ready, false);
const script = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts.build;
assert.equal(script, 'node scripts/diagnose-cab-build-env.mjs && node scripts/check-cab-release-environment.mjs && next build --webpack');
console.log('PASS release configuration matrix and fail-fast build command; no live credentials or services used');
