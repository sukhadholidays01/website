import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import nextEnv from '@next/env';
import mysql from 'mysql2/promise';
import { adminTestContext } from './admin-test-context.mjs';

nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
assert(process.env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST) && process.env.DB_NAME?.endsWith('_dev'), 'Only the local development database is permitted');
// Test-process settings only. No external delivery or routing requests.
process.env.CAB_EMAIL_MODE = 'preview';
process.env.CAB_EMAIL_SEND_ENABLED = 'false';
process.env.CAB_ROUTING_PROVIDER = 'demo';
const pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, timezone: 'Z' });
let repo, categories;
const store = { cabStorageMode: () => 'mysql', readCabState: () => repo.read(), listCabCategories: () => categories(), changeCabState: op => repo.transaction(op) };
const { load, jar } = adminTestContext(pool, {}, store);
repo = load('src/lib/cab/mysql-repository').mysqlCabRepository;
categories = load('src/lib/cab/mysql-repository').mysqlCabCategories;
const service = load('src/lib/cab/service'), query = load('src/lib/cab/operations-query'), api = load('src/lib/cab/commercial-api'), security = load('src/lib/cab/security');
const { inboxGroups, inboxStatuses } = load('src/lib/cab/inbox');
assert.deepEqual(Object.entries(inboxGroups).filter(([key]) => key !== 'ALL').flatMap(([, group]) => group.statuses).sort(), [...inboxStatuses].sort(), 'Each real booking status belongs to exactly one presentation group');
const places = load('src/data/cabPlaces').cabPlaces;
const fixture = 'inbox-' + randomUUID(), token = randomBytes(32).toString('hex');
let bookingId, customerId, session;
let whatsappInstalled = false;
const enquiryId = randomUUID(), waCustomer = randomUUID(), conversation = randomBytes(32).toString('hex'), eventKey = randomBytes(32).toString('hex');
try {
  const [owners] = await pool.query("SELECT user_id FROM users WHERE is_active=TRUE AND role='OWNER' LIMIT 1");
  assert(owners[0], 'Existing development owner is required');
  const input = { journey: { tripType: 'multi-day', airportDirection: 'pickup', origin: places[0], destination: places[1], departure: new Date(Date.now() + 20 * 86400000 + 330 * 60000).toISOString().slice(0, 16), returnAt: new Date(Date.now() + 23 * 86400000 + 330 * 60000).toISOString().slice(0, 16), passengers: 2, vehicle: 'sedan', pickupAddress: '', dropAddress: '', luggage: 'Synthetic test luggage', itinerary: { stops: [{ place: places[2], overnight: true, notes: 'Synthetic test stop' }], requirements: 'Synthetic inbox regression only' } }, customer: { name: fixture, phone: '+919000000019', email: fixture + '@example.invalid', notes: 'Synthetic local test; delete after verification' }, consent: true, requestKey: randomUUID(), accessToken: token };
  const created = await service.createCabBooking(input); bookingId = created.id;
  const [contacts] = await pool.execute('SELECT customer_id FROM bookings WHERE booking_id=?', [bookingId]); customerId = contacts[0].customer_id;
  await pool.execute('UPDATE bookings SET development_flag=TRUE WHERE booking_id=?', [bookingId]);
  assert.equal((await service.createCabBooking(input)).id, bookingId);
  const base = { q: fixture };
  const find = params => query.queryBookings(new URLSearchParams({ ...base, ...params }));
  assert.equal((await find({ group: 'NEW' })).total, 1);
  assert.equal((await find({ group: 'RESPONSE' })).total, 0);
  for (const q of [bookingId, fixture, input.customer.phone]) assert.equal((await find({ q })).items.some(r => r.id === bookingId), true);
  assert.equal((await find({ trip: 'airport' })).total, 0);
  assert.equal((await find({ trip: 'multi-day', size: '1', page: '2' })).items.length, 0);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const row = (await find({ requestedFrom: today, requestedTo: today })).items[0];
  assert.equal(row.id, bookingId); assert.equal(Number(row.passengers), 2); assert(row.createdAt); assert.equal(row.total, null);
  assert.equal((await find({ requestedTo: '2000-01-01' })).total, 0);
  for (const params of [{ requestedFrom: '2026-99-99' }, { requestedFrom: '2030-01-01', requestedTo: '2000-01-01' }, { group: 'FAKE' }]) await assert.rejects(find(params));
  const quoted = await service.operateBooking(bookingId, { action: 'quote', amount: 12345, inclusions: 'Synthetic regression quote', exclusions: 'Synthetic fixture only', reason: 'Local inbox test quotation', expiresAt: new Date(Date.now() + 86400000).toISOString() }, 'OWNER', owners[0].user_id);
  assert.equal((await find({ group: 'RESPONSE' })).total, 1);
  assert.equal((await find({ group: 'NEW' })).total, 0);
  assert.equal((await find({ q: quoted.fare.version })).items.some(r => r.id === bookingId), true);
  await service.customerAction(bookingId, token, 'accept', quoted.fare.version);
  assert.equal((await find({ group: 'ACCEPTED' })).total, 1);
  const detail = await query.operationalBooking(bookingId);
  assert.equal(detail.customer.name, fixture); assert.equal(detail.journey.itinerary.stops.length, 1); assert.equal(detail.journey.luggage, input.journey.luggage); assert.equal(detail.assignment, undefined); assert.equal(detail.payments.length, 0); assert(detail.history.length >= 3);
  console.log('PASS real MySQL customer request -> inbox -> quote -> customer acceptance; idempotency; search, current quote reference, request dates, grouping, pagination and stored detail.');

  const [tables] = await pool.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('whatsapp_conversations','whatsapp_events')");
  whatsappInstalled = Number(tables[0].n) === 2;
  if (whatsappInstalled) {
  // Existing webhook persistence schema; no Meta network calls or webhook configuration.
  await pool.execute('INSERT INTO customers (customer_id,full_name,phone,email) VALUES (?,?,?,?)', [waCustomer, fixture, '+919000000020', '']);
  await pool.execute("INSERT INTO cab_enquiries (enquiry_id,customer_id,booking_id,enquiry_type,enquiry_status,payload,created_at,updated_at) VALUES (?,?,NULL,'whatsapp','new',?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))", [enquiryId, waCustomer, JSON.stringify({ source: 'whatsapp', conversationKey: conversation })]);
  await pool.execute('INSERT INTO whatsapp_conversations (conversation_key,phone_number_id,sender_wa_id,customer_id,enquiry_id) VALUES (?,?,?,?,?)', [conversation, 'synthetic-inbox-test', '919000000020', waCustomer, enquiryId]);
  await pool.execute("INSERT INTO whatsapp_events (event_key,event_kind,phone_number_id,message_id,conversation_key,event_timestamp,details) VALUES (?,'message',?,?,?,?,?)", [eventKey, 'synthetic-inbox-test', fixture, conversation, Math.floor(Date.now() / 1000), JSON.stringify({ type: 'text', text: 'Synthetic local enquiry <script>not executable</script>' })]);
  assert.equal((await query.queryInboxEnquiries(new URLSearchParams({ q: fixture }))).total, 1);
  const wa = await query.queryInboxEnquiries(new URLSearchParams({ id: enquiryId }));
  assert.equal(wa.items[0].status, 'new'); assert.equal(wa.messages.length, 1); assert(wa.messages[0].text.includes('Synthetic'));
  // This synthetic booking was created through the website path above, which has its own quote enquiry.
  // Model the one-enquiry-per-booking relationship before testing linked WhatsApp reads.
  await pool.execute("DELETE FROM cab_enquiries WHERE booking_id=? AND enquiry_type='cab_quote'", [bookingId]);
  await pool.execute('UPDATE cab_enquiries SET booking_id=? WHERE enquiry_id=?', [bookingId, enquiryId]);
  assert.equal((await query.queryInboxEnquiries(new URLSearchParams({ q: fixture }))).total, 0);
  assert.equal((await query.queryInboxEnquiries(new URLSearchParams({ id: enquiryId }))).items[0].bookingId, bookingId);
  console.log('PASS persisted WhatsApp enquiry/message reads; existing status; linked booking excluded to avoid duplicate inbox records.');
  } else {
    await assert.rejects(query.queryInboxEnquiries(new URLSearchParams()), e => e.status === 503);
    console.log('PASS unavailable integration fails clearly without migrations. SKIP WhatsApp MySQL message fixtures: existing migration 008 is not installed locally.');
  }

  for (const parts of [['admin', 'operations-bookings'], ['admin', 'operations-bookings', bookingId], ['admin', 'operations-enquiries']]) {
    const request = new Request('http://localhost/api/cab/' + parts.join('/') + '?q=' + fixture);
    await assert.rejects(api.handleCommercialApi(request, parts));
    session = security.issueAdminSession('OWNER');
    await security.registerCabSession(session, owners[0].user_id); jar.set('cab_ops_session', session);
    if (parts[1] === 'operations-enquiries' && !whatsappInstalled) await assert.rejects(api.handleCommercialApi(request, parts), e => e.status === 503);
    else { const response = await api.handleCommercialApi(request, parts); assert.equal(response.status, 200); assert(response.headers.get('cache-control').includes('no-store')); }
    jar.clear(); await security.revokeCabSession(session); session = undefined;
  }
  const [counts] = await pool.execute('SELECT COUNT(*) n FROM bookings WHERE request_key=?', [input.requestKey]); assert.equal(Number(counts[0].n), 1);
  assert.equal((await query.operationalBooking(bookingId)).status, 'ACCEPTED');
  console.log('PASS protected list/detail/enquiry APIs, private no-store responses, no duplicate booking or read-triggered state change. Synthetic local fixtures only.');
} finally {
  jar.clear(); if (session) await security.revokeCabSession(session);
  if (whatsappInstalled) {
    await pool.execute('DELETE FROM whatsapp_events WHERE event_key=?', [eventKey]);
    await pool.execute('DELETE FROM whatsapp_conversations WHERE conversation_key=?', [conversation]);
  }
  await pool.execute('DELETE FROM cab_enquiries WHERE enquiry_id=?', [enquiryId]);
  await pool.execute('DELETE FROM customers WHERE customer_id=?', [waCustomer]);
  if (bookingId) {
    for (const table of ['cab_payment_context','cab_private_documents','cab_booking_consents','cab_guest_otps','cab_guest_grants','cab_guest_state','cab_booking_commercial','cab_driver_sessions','cab_booking_locations','notifications','cab_enquiries','booking_status_history','booking_passengers','payment_attempts','payments']) await pool.execute('DELETE FROM `' + table + '` WHERE booking_id=?', [bookingId]);
    await pool.execute('DELETE FROM cab_audit_log WHERE entity_id=?', [bookingId]);
    await pool.execute('DELETE FROM bookings WHERE booking_id=?', [bookingId]);
    if (customerId) await pool.execute('DELETE FROM customers WHERE customer_id=?', [customerId]);
  }
  await pool.end();
}
