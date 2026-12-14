import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { serverModuleLoader } from './server-module-loader.mjs';
import { checkCabReleaseEnvironment } from './check-cab-release-environment.mjs';

// Synthetic provider fixtures only; these are NOT evidence of live search quality.
process.env.CAB_SESSION_SECRET = 'stage2-synthetic-location-signing-secret';
process.env.CAB_GEOAPIFY_SERVER_KEY = 'stage2-private-sentinel';
process.env.CAB_GEOCODING_PROVIDER = 'geoapify';
let response = () => Response.json({ results: [row()] }), calls = [];
function row(overrides = {}) { return { formatted: 'Sector 62, Noida, Uttar Pradesh, India', city: 'Noida', suburb: 'Sector 62', district: 'Gautam Buddha Nagar', state: 'Uttar Pradesh', postcode: '201309', country: 'India', country_code: 'in', lat: 28.63, lon: 77.37, result_type: 'suburb', ...overrides }; }
globalThis.fetch = async url => { calls.push(url); return response(url); };
const load = serverModuleLoader();
const adapter = load('src/lib/cab/geoapify-geocoding'), maps = load('src/lib/cab/maps');
const schema = load('src/lib/cab/validation').placeSchema;
const places = load('src/data/cabPlaces').cabPlaces;
const fail = async (fn, status = 503) => assert.rejects(fn, e => { assert.equal(e.status, status); assert(!e.message.includes('stage2-private')); assert(!e.message.includes('apiKey=')); return true; });
const first = (await maps.searchCabPlaces('Sector 62 Noida', { lat: 28.6, lon: 77.3 }))[0];
assert.equal(calls.at(-1).pathname, '/v1/geocode/autocomplete');
assert.equal(calls.at(-1).searchParams.get('filter'), 'countrycode:in');
assert.equal(calls.at(-1).searchParams.get('bias'), 'proximity:77.3,28.6');
assert.equal(first.lat, 28.63); assert.equal(first.lon, 77.37);
assert.equal(first.locationV1.customerText, 'Sector 62 Noida');
assert.equal(first.locationV1.enrichment.locality, 'Sector 62');
maps.canonicalPlace(schema.parse(first));
for (const tampered of [{ ...first, lat: 28.64 }, { ...first, label: 'Changed address' }, { ...first, locationV1: { ...first.locationV1, customerText: 'Changed input' } }, { ...first, locationV1: { ...first.locationV1, enrichment: { ...first.locationV1.enrichment, state: 'Changed state' } } }]) assert.throws(() => maps.canonicalPlace(tampered));
await maps.searchCabPlaces('Noida address', undefined, 'search');
assert.equal(calls.at(-1).pathname, '/v1/geocode/search');
await adapter.geoapifyForward('अयोध्या'); assert.equal(calls.at(-1).searchParams.get('lang'), 'hi');
response = () => Response.json({ results: [row({ lat: 28.631, lon: 77.371, formatted: 'Nearby entrance, Noida, India' })] });
const pin = await maps.resolveCabPin({ place: first, lat: 28.63234567, lon: 77.37234567 });
assert.equal(calls.at(-1).pathname, '/v1/geocode/reverse');
assert.equal(calls.at(-1).searchParams.get('lat'), '28.63234567');
assert.equal(calls.at(-1).searchParams.get('lon'), '77.37234567');
assert.equal(pin.lat, 28.63234567); assert.equal(pin.lon, 77.37234567);
assert.equal(pin.locationV1.confirmed, true);
assert.equal(pin.locationV1.customerText, first.locationV1.customerText);
assert.equal(pin.locationV1.enrichment.label, 'Nearby entrance, Noida, India');
maps.canonicalPlace(schema.parse(pin));
response = () => new Response('{}', { status: 503 });
const moved = await maps.resolveCabPin({ place: pin, lat: 28.64, lon: 77.38 });
assert.equal(moved.lat, 28.64); assert.equal(moved.lon, 77.38);
assert.equal(moved.accuracy, 'address-needed');
assert.equal(moved.locationV1.enrichment, undefined);
assert.equal(moved.locationV1.customerText, first.locationV1.customerText);
assert(!moved.label.includes('Nearby entrance'));
maps.canonicalPlace(schema.parse(moved));
const drop = await maps.resolveCabPin({ place: places[1], lat: 25.31, lon: 83.02 });
assert.equal(drop.lat, 25.31); assert.equal(drop.lon, 83.02);
assert.equal(drop.locationV1.enrichment, undefined);
for (const status of [400, 401, 403, 404, 500, 503]) { response = () => new Response('provider secret detail', { status }); await fail(() => adapter.geoapifyForward('Noida')); }
response = () => { throw new DOMException('URL containing stage2-private-sentinel', 'TimeoutError'); };
await fail(() => adapter.geoapifyForward('Delhi'));
response = () => new Response('{broken', { status: 200 }); await fail(() => adapter.geoapifyForward('Delhi'));
response = () => Response.json({ unexpected: [] }); await fail(() => adapter.geoapifyForward('Delhi'));
for (const malformed of [{ lat: '28.63' }, { lon: 128 }, { lat: 77.37, lon: 28.63 }, { country_code: 'us' }]) {
  response = () => Response.json({ results: [row(malformed)] }); await fail(() => adapter.geoapifyForward('Noida'));
}
response = () => Response.json({ results: [] }); assert.deepEqual(await adapter.geoapifyForward('zzzxxyy'), []);
response = () => Response.json({ results: [row(), row({ formatted: 'Another matching locality, Delhi, India', city: 'Delhi' })] });
assert.equal((await adapter.geoapifyForward('Sector')).length, 2, 'Do not silently select ambiguous results');
let release;
response = () => new Promise(resolve => { release = resolve; });
const count = calls.length;
const a = adapter.geoapifyForward('same query'), b = adapter.geoapifyForward('same query');
assert.equal(calls.length, count + 1); release(Response.json({ results: [row()] })); await Promise.all([a, b]);
response = () => Response.json({ results: [row()] }); await adapter.geoapifyForward('same query');
assert.equal(calls.length, count + 2, 'No persistent autocomplete cache');
response = () => new Response('{}', { status: 429, headers: { 'retry-after': '2' } });
await fail(() => adapter.geoapifyForward('Delhi'), 429);
const rateCalls = calls.length; await fail(() => adapter.geoapifyForward('Noida'), 429); assert.equal(calls.length, rateCalls);
const oldNow = Date.now; Date.now = () => oldNow() + 3000;
response = () => Response.json({ results: [row()] }); await adapter.geoapifyForward('Delhi'); Date.now = oldNow;
delete process.env.CAB_GEOAPIFY_SERVER_KEY;
process.env.NEXT_PUBLIC_CAB_GEOAPIFY_KEY = 'browser-key-must-not-be-used';
await fail(() => adapter.geoapifyForward('Noida'));
process.env.CAB_GEOAPIFY_SERVER_KEY = 'stage2-private-sentinel';
// Existing HMAC formats are reproduced independently, not generated by new code.
for (const prefix of ['osm-', 'pin-', 'mapbox-', 'mapbox-pin-']) {
  const p = { label: 'Legacy selected address', city: 'Noida', lat: 28.63, lon: 77.37, airport: false };
  const scope = prefix === 'osm-' ? '' : prefix;
  const id = prefix + createHmac('sha256', process.env.CAB_SESSION_SECRET).update(scope + JSON.stringify([p.label, p.city, p.lat, p.lon, false])).digest('hex');
  assert.deepEqual(maps.canonicalPlace({ ...p, id }), { ...p, id });
  assert.throws(() => maps.canonicalPlace({ ...p, id, lon: 77.38 }));
  assert.throws(() => maps.canonicalPlace({ ...p, id, locationV1: first.locationV1 }));
}
delete process.env.CAB_GEOCODING_PROVIDER;
assert.equal(load('src/lib/cab/geocoding-provider').geocodingProvider(), undefined);
process.env.CAB_GEOCODING_PROVIDER = 'invalid'; await fail(() => maps.searchCabPlaces('Noida'));
process.env.CAB_GEOCODING_PROVIDER = 'geoapify';
assert(!JSON.stringify(first).includes('stage2-private'));
assert(!readFileSync('src/components/cabs/PlacePicker.tsx', 'utf8').includes('CAB_GEOAPIFY_SERVER_KEY'));
assert(!readFileSync('src/components/cabs/CabMap.tsx', 'utf8').includes('CAB_GEOAPIFY_SERVER_KEY'));
const env = { CAB_GEOCODING_PROVIDER: 'geoapify', CAB_GEOAPIFY_SERVER_KEY: 'synthetic' };
assert(!checkCabReleaseEnvironment(env).errors.some(e => e.includes('PERMANENT_GEOCODING')));
assert(checkCabReleaseEnvironment({ ...env, CAB_GEOAPIFY_SERVER_KEY: '' }).errors.some(e => e.includes('CAB_GEOAPIFY_SERVER_KEY')));
// Exercise provider independence with format-valid unit inputs; the release gate
// deliberately rejects the verification markers used by adapter transport tests.
const releaseEnv = { ...env, CAB_GEOAPIFY_SERVER_KEY: 'unitPrivate', NEXT_PUBLIC_CAB_TILE_PROVIDER: 'mapbox', NEXT_PUBLIC_CAB_MAPBOX_TOKEN: 'pk.unit', CAB_MAPBOX_TOKEN: 'sk.unit', CAB_ROUTING_PROVIDER: 'mapbox', CAB_STORAGE_MODE: 'mysql', CAB_SITE_ORIGIN: 'https://example.invalid', CAB_SESSION_SECRET: 'x'.repeat(40), DB_HOST: 'fixture', DB_NAME: 'fixture', DB_USER: 'fixture', DB_PASSWORD: 'fixture' };
assert.equal(checkCabReleaseEnvironment(releaseEnv).ready, true, 'Independent Geoapify geocoding + Mapbox tiles/routing does not require Mapbox permanent geocoding');
console.log('PASS Geoapify synthetic adapter/security tests: three endpoints, en/hi, coordinates, failure statuses, timeout, JSON validation, empty/ambiguous results, coalescing, rate cooldown/retry, missing-key isolation, pin preservation, stale enrichment removal, versioned tamper rejection and all legacy signature scopes. No live provider calls.');
