import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import nextEnv from '@next/env';
import mysql from 'mysql2/promise';
import { adminTestContext } from './admin-test-context.mjs';

nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
assert(process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(process.env.DB_HOST) && process.env.DB_NAME?.endsWith('_dev'), 'Only localhost development fixtures are permitted');
process.env.CAB_ROUTING_PROVIDER = 'demo';
const geoapifyRouting = process.argv.includes('--geoapify-routing');
if (geoapifyRouting) process.env.CAB_ROUTING_PROVIDER = 'geoapify';
const geoapify = process.argv.includes('--geoapify');
if (geoapify) {
  process.env.CAB_GEOCODING_PROVIDER = 'geoapify';
  process.env.CAB_GEOAPIFY_SERVER_KEY = 'synthetic-persistence-test';
  // Transport failure fixture verifies confirmed pins persist without enrichment.
  globalThis.fetch = async input => {
    const url = new URL(input);
    if (geoapifyRouting && url.pathname === '/v1/routing') {
      const points = url.searchParams.get('waypoints').split('|').map(p => p.replace('lonlat:', '').split(',').map(Number));
      return Response.json({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { distance: 220123.4, distance_units: 'meters', time: 14401 }, geometry: { type: 'MultiLineString', coordinates: [[points[0], [Number(((points[0][0]+points[1][0])/2+.01).toFixed(6)), Number(((points[0][1]+points[1][1])/2+.01).toFixed(6))], points[1]]] } }] });
    }
    return new Response('{}', { status: 503 });
  };
} else delete process.env.CAB_GEOCODING_PROVIDER;
process.env.CAB_EMAIL_MODE = 'preview';
process.env.CAB_EMAIL_SEND_ENABLED = 'false';
const pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, timezone: 'Z' });
let repository, categories, localRoute;
const store = {
  cabStorageMode: () => 'mysql',
  readCabState: async () => {
    const state = await repository.read();
    // Test-process availability of journey modes only; never update business settings.
    state.operations.settings.enabledTripTypes = ['one-way', 'round-trip', 'airport', 'local', 'custom', 'multi-day'];
    return state;
  },
  changeCabState: operation => repository.transaction(operation),
  listCabCategories: () => categories(),
};
const { load } = adminTestContext(pool, {}, store);
repository = load('src/lib/cab/mysql-repository').mysqlCabRepository;
categories = load('src/lib/cab/mysql-repository').mysqlCabCategories;
const service = load('src/lib/cab/service'), queries = load('src/lib/cab/operations-query');
const { journeySchema } = load('src/lib/cab/validation');
const places = load('src/data/cabPlaces').cabPlaces, maps = load('src/lib/cab/maps');
const fixture = 'customer-phase1c-' + randomUUID(), requestKeys = [], created = [];
const date = days => new Date(Date.now() + days * 86400000 + 330 * 60000).toISOString().slice(0, 16);
let before;
try {
  [before] = await pool.query('SELECT booking_id,booking_status,journey_snapshot,updated_at FROM bookings ORDER BY booking_id');
  const category = (await categories()).find(item => item.seats >= 2);
  assert(category, 'An existing vehicle category is required');
  localRoute = structuredClone(load('src/lib/cab/development').developmentOperations().routes[0]);
  localRoute.id = randomUUID(); localRoute.name = fixture; localRoute.tripTypes = ['local'];
  localRoute.origin = places[0]; localRoute.destination = places[1]; localRoute.categories = [category.category];
  const policy = { ...load('src/lib/cab/models').emptyFare(), mode: 'hourly', hourlyPackages: [{ id: 'synthetic-four-hours', name: 'Synthetic test only', hours: 4, includedKm: 40, fare: 500, extraKmRate: 10 }] };
  localRoute.fares = { [category.category]: policy }; localRoute.roundTripFares = {};
  await repository.transaction(state => { state.operations.routes.push(localRoute); });
  const origin = await maps.resolveCabPin({ place: places[0], lat: places[0].lat + .0001, lon: places[0].lon + .0001 });
  const destination = await maps.resolveCabPin({ place: places[1], lat: places[1].lat + .0002, lon: places[1].lon + .0002 });
  for (const mode of ['one-way', 'round-trip', 'local', 'airport', 'multi-day', 'custom']) {
    const journey = { tripType: mode, airportDirection: 'pickup', origin, destination, departure: date(15), passengers: 2, vehicle: category.category, pickupAddress: 'Synthetic gate instructions', dropAddress: 'Synthetic entrance instructions', luggage: 'Synthetic luggage requirements' };
    if (mode === 'round-trip' || mode === 'multi-day') journey.returnAt = date(18);
    if (mode === 'airport') { journey.origin = places.find(place => place.airport); journey.flightNumber = 'TEST123'; journey.pickupAddress = 'Synthetic terminal meeting point'; }
    if (mode === 'local') Object.assign(journey, { origin: localRoute.origin, destination: localRoute.destination, routeId: localRoute.id, packageId: 'synthetic-four-hours', durationHours: 4 });
    // No intermediate stops are required for a valid multi-day journey.
    if (mode === 'multi-day') assert.equal(journeySchema.parse(journey).itinerary.stops.length, 0);
    const requestKey = randomUUID(), accessToken = randomBytes(32).toString('hex'); requestKeys.push(requestKey);
    const input = { journey, customer: { name: fixture, phone: '+919000000031', email: fixture + '@example.invalid', notes: 'Synthetic customer requirements only' }, consent: true, requestKey, accessToken };
    const booking = await service.createCabBooking(input); created.push(booking.id);
    if (geoapifyRouting && mode !== 'local') {
      const preview = await service.prepareJourney(journey);
      assert.equal(preview.previewRoute.source, 'geoapify');
      assert.equal(preview.previewRoute.distanceKm, 220.12);
      assert.equal(preview.previewRoute.durationMinutes, 241);
      if (mode === 'round-trip') assert.equal(preview.previewRoute.returnDistanceKm, 220.12);
    }
    const retries = await Promise.all([service.createCabBooking(input), service.createCabBooking(input)]);
    assert(retries.every(result => result.id === booking.id));
    const [rows] = await pool.execute('SELECT * FROM bookings WHERE request_key=?', [requestKey]);
    assert.equal(rows.length, 1); const row = rows[0];
    const saved = typeof row.journey_snapshot === 'string' ? JSON.parse(row.journey_snapshot) : row.journey_snapshot;
    assert.equal(row.booking_status, 'REQUESTED'); assert.equal(row.booking_reference, booking.id);
    assert.equal(row.trip_type, mode); assert.equal(saved.vehicle, category.category); assert.equal(saved.passengers, 2);
    for (const field of ['departure', 'pickupAddress', 'dropAddress', 'luggage']) assert.deepEqual(saved[field], journey[field]);
    for (const endpoint of ['origin', 'destination']) for (const field of ['id', 'label', 'city', 'lat', 'lon', 'airport']) if (journey[endpoint][field] !== undefined) assert.deepEqual(saved[endpoint][field], journey[endpoint][field]);
    if (geoapify) for (const endpoint of ['origin', 'destination']) if (journey[endpoint].locationV1) {
      assert.deepEqual(saved[endpoint].locationV1, journey[endpoint].locationV1);
      assert.equal(saved[endpoint].locationV1.confirmed, true);
      assert.equal(saved[endpoint].locationV1.resolution, 'address-needed');
      maps.canonicalPlace(saved[endpoint]);
    }
    for (const field of ['returnAt', 'packageId', 'durationHours', 'airportDirection', 'flightNumber']) if (field in journey) assert.deepEqual(saved[field], journey[field]);
    if (mode === 'multi-day') assert.deepEqual(saved.itinerary, { stops: [], requirements: '' });
    assert.equal((await queries.queryBookings(new URLSearchParams({ q: booking.id, group: 'NEW' }))).total, 1);
    const [customer] = await pool.execute('SELECT full_name,phone,email FROM customers WHERE customer_id=?', [row.customer_id]);
    assert.equal(customer[0].full_name, fixture); assert.equal(customer[0].phone, input.customer.phone);
    const [history] = await pool.execute('SELECT status_to FROM booking_status_history WHERE booking_id=?', [booking.id]);
    assert.equal(history[0].status_to, 'REQUESTED');
    assert.equal(booking.assignment, undefined); assert.equal(booking.payments.length, 0);
    if (geoapifyRouting && mode === 'one-way') {
      // Storage-codec compatibility only: do not alter the production rule that
      // configured approved distances, not transient live previews, drive fares.
      const normalized = await maps.lookupCabRoute(journey);
      for (const source of ['geoapify', 'mapbox', 'osrm']) {
        const snapshot = { ...normalized, source };
        await repository.transaction(state => { state.bookings.find(item => item.id === booking.id).route = snapshot; });
        const [storedRoute] = await pool.execute('SELECT route_snapshot FROM bookings WHERE booking_id=?', [booking.id]);
        assert.deepEqual(typeof storedRoute[0].route_snapshot === 'string' ? JSON.parse(storedRoute[0].route_snapshot) : storedRoute[0].route_snapshot, snapshot);
        const reread = (await repository.read()).bookings.find(item => item.id === booking.id);
        assert.deepEqual(service.publicBooking(reread).route, snapshot);
      }
      console.log('PASS real MySQL Geoapify/Mapbox/OSRM normalized route-snapshot codec and booking-history retrieval; fixture-only snapshot writes, unchanged production fare rules');
    }
    console.log('PASS real MySQL ' + mode + ': complete journey snapshot, contact linkage, REQUESTED history, inbox and concurrent retry deduplication');
  }
  const itinerary = { tripType: 'multi-day', airportDirection: 'pickup', origin, destination: places[1], departure: date(15), returnAt: date(18), passengers: 2, vehicle: category.category, itinerary: { stops: [{ place: places[2], overnight: true, notes: 'Synthetic stop note' }], requirements: 'Synthetic itinerary requirements' } };
  const requestKey = randomUUID(); requestKeys.push(requestKey);
  const result = await service.createCabBooking({ journey: itinerary, customer: { name: fixture, phone: '+919000000031', email: fixture + '@example.invalid', notes: '' }, consent: true, requestKey, accessToken: randomBytes(32).toString('hex') }); created.push(result.id);
  assert.deepEqual(result.journey.itinerary, itinerary.itinerary);
  const [stored] = await pool.execute('SELECT journey_snapshot FROM bookings WHERE booking_id=?', [result.id]);
  assert.deepEqual((typeof stored[0].journey_snapshot === 'string' ? JSON.parse(stored[0].journey_snapshot) : stored[0].journey_snapshot).itinerary, itinerary.itinerary);
  assert(!journeySchema.safeParse({ ...itinerary, departure: '2000-01-01T12:00' }).success);
  assert(!journeySchema.safeParse({ ...itinerary, vehicle: '' }).success);
  assert(!journeySchema.safeParse({ ...itinerary, origin: { ...origin, lat: 0 } }).success);
  console.log('PASS optional multi-day stops, overnight flags and notes persist; invalid dates, empty vehicle and invalid coordinates are rejected');
} finally {
  // Select only this run's unguessable keys. Clean even if an assertion follows a successful insertion.
  for (const requestKey of requestKeys) {
    const [rows] = await pool.execute('SELECT booking_id,customer_id FROM bookings WHERE request_key=?', [requestKey]);
    for (const row of rows) {
      for (const table of ['cab_payment_context','cab_private_documents','cab_booking_consents','cab_guest_otps','cab_guest_grants','cab_guest_state','cab_booking_commercial','cab_driver_sessions','cab_booking_locations','notifications','cab_enquiries','booking_status_history','booking_passengers','payment_attempts','payments']) await pool.execute('DELETE FROM `' + table + '` WHERE booking_id=?', [row.booking_id]);
      await pool.execute('DELETE FROM cab_audit_log WHERE entity_id=?', [row.booking_id]);
      await pool.execute('DELETE FROM bookings WHERE booking_id=?', [row.booking_id]);
      await pool.execute('DELETE FROM customers WHERE customer_id=? AND full_name=?', [row.customer_id, fixture]);
    }
  }
  if (localRoute) { await pool.execute('DELETE FROM fare_configurations WHERE route_id=?', [localRoute.id]); await pool.execute('DELETE FROM cab_routes WHERE route_id=? AND JSON_UNQUOTE(JSON_EXTRACT(route_payload,\'$.name\'))=?', [localRoute.id, fixture]); }
  if (before) { const [after] = await pool.query('SELECT booking_id,booking_status,journey_snapshot,updated_at FROM bookings ORDER BY booking_id'); assert.deepEqual(after, before, 'Existing bookings must remain unchanged'); }
  await pool.end();
}
