import assert from 'node:assert/strict';
import { serverModuleLoader } from './server-module-loader.mjs';

// Isolated transport and memory storage only: no real customer/provider writes.
process.env.NODE_ENV = 'development';
process.env.CAB_STORAGE_MODE = 'memory';
process.env.CAB_ROUTING_PROVIDER = 'mapbox';
process.env.CAB_GEOCODING_PROVIDER = 'mapbox';
process.env.CAB_MAPBOX_TOKEN = 'sk.synthetic-test';
process.env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN = 'pk.synthetic-test';
process.env.CAB_MAPBOX_PERMANENT_GEOCODING = 'true';
process.env.CAB_SESSION_SECRET = 'isolated-location-state-signing';
let reverseFails = false, routeFails = false;
const calls = [];
globalThis.fetch = async url => {
  calls.push(url);
  if (url.pathname.endsWith('/reverse')) {
    assert.equal(url.searchParams.get('permanent'), 'true');
    if (reverseFails) return new Response('{}', { status: 429 });
    return Response.json({ type: 'FeatureCollection', features: [{ geometry: { type: 'Point', coordinates: [82.201, 26.801] }, properties: { name: 'New entrance', full_address: 'New entrance, Ayodhya, Uttar Pradesh, India', feature_type: 'address', context: { country: { country_code: 'IN' }, place: { name: 'Ayodhya' } } } }] });
  }
  assert(url.pathname.includes('/directions/v5/mapbox/driving/'));
  if (routeFails) return new Response('{}', { status: 503 });
  return Response.json({ code: 'Ok', routes: [{ distance: 123456, duration: 7200, geometry: { coordinates: [[82.2, 26.8], [82.8, 26.1], [83, 25.3]] } }] });
};
const load = serverModuleLoader();
const maps = load('src/lib/cab/maps'), service = load('src/lib/cab/service');
const places = load('src/data/cabPlaces').cabPlaces;
const pickup = await maps.resolveCabPin({ place: places[0], lat: 26.802, lon: 82.202 });
assert.equal(pickup.lat, 26.802, 'Reverse geocoder must not snap away from customer coordinates');
assert.equal(pickup.lon, 82.202);
assert(pickup.label.startsWith('New entrance'));
maps.canonicalPlace(pickup);
reverseFails = true;
const drop = await maps.resolveCabPin({ place: places[1], lat: 25.31, lon: 83.02 });
assert.equal(drop.accuracy, 'address-needed');
assert.notEqual(drop.city, places[1].city, 'Failed reverse lookup must not assert the previous city');
assert(!drop.label.includes(places[1].label), 'Stale address must not survive a moved pin');
maps.canonicalPlace(drop);
const result = await service.searchCabJourney({ previewOnly: true, journey: { origin: pickup, destination: drop } });
assert.equal(result.route.source, 'mapbox');
assert.equal(result.route.geometry.length, 3);
assert.equal(result.route.distanceKm, 123.46);
assert.equal(result.route.durationMinutes, 120);
assert(calls.at(-1).pathname.includes('82.202,26.802;83.02,25.31'), 'Routing uses both adjusted endpoints in longitude,latitude order');
await assert.rejects(service.searchCabJourney({ previewOnly: true, journey: { origin: { ...pickup, lat: 26.9 }, destination: drop } }));
routeFails = true;
const failure = await service.searchCabJourney({ previewOnly: true, journey: { origin: pickup, destination: places[2] } });
assert.equal(failure.route, null);
assert(failure.warning.includes('unavailable'));
const snapshot = load('src/lib/cab/validation').journeySchema.parse({ tripType: 'one-way', airportDirection: 'pickup', origin: pickup, destination: drop, departure: new Date(Date.now() + 86400000).toISOString().slice(0,16), passengers: 2, vehicle: 'sedan' });
assert.equal(snapshot.origin.lat, pickup.lat); assert.equal(snapshot.destination.lon, drop.lon);
console.log('PASS adjusted pickup/drop coordinates, reverse success/failure, signed snapshot, location-only route, geometry/duration, tamper protection and route failure. Synthetic transport; no database used.');
