import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import nextEnv from '@next/env';
import mysql from 'mysql2/promise';
import { adminTestContext } from './admin-test-context.mjs';

nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
assert(process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(process.env.DB_HOST) && process.env.DB_NAME?.endsWith('_dev'));
process.env.CAB_ROUTING_PROVIDER = 'demo'; process.env.CAB_EMAIL_MODE = 'preview'; process.env.CAB_EMAIL_SEND_ENABLED = 'false';
const pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, timezone: 'Z' });
let repo, categories;
const store = { cabStorageMode: () => 'mysql', readCabState: () => repo.read(), changeCabState: op => repo.transaction(op), listCabCategories: () => categories() };
let roleClaim;
// Exercise the real session/permission code with alternate DB role claims, without editing staff accounts.
const authPool = { getConnection: () => pool.getConnection(), query: (...args) => pool.query(...args), execute: async (sql, args) => {
  const result = await pool.execute(sql, args);
  if (roleClaim && sql.startsWith('SELECT u.role, u.email FROM cab_admin_sessions')) result[0] = result[0].map(row => ({ ...row, role: roleClaim }));
  return result;
} };
const { load, jar } = adminTestContext(authPool, {}, store);
repo = load('src/lib/cab/mysql-repository').mysqlCabRepository; categories = load('src/lib/cab/mysql-repository').mysqlCabCategories;
const service = load('src/lib/cab/service'), api = load('src/lib/cab/commercial-api'), security = load('src/lib/cab/security'), queries = load('src/lib/cab/operations-query');
const fixture = 'phase1c-' + randomUUID(), contactId = randomUUID(), extraContact = randomUUID();
const phone = '+9199' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const places = load('src/data/cabPlaces').cabPlaces;
const keys = [], customers = new Set([contactId, extraContact]); let session;
const submit = body => api.handleCommercialApi(new Request('http://localhost/api/cab/admin/staff-enquiries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), ['admin', 'staff-enquiries']);
const fresh = (patch = {}) => { const requestKey = randomUUID(); keys.push(requestKey); return { requestKey, source: 'PHONE', journey: { tripType: 'multi-day', airportDirection: 'pickup', origin: places[0], destination: places[1], departure: new Date(Date.now() + 15 * 86400000 + 330 * 60000).toISOString().slice(0, 16), returnAt: new Date(Date.now() + 18 * 86400000 + 330 * 60000).toISOString().slice(0, 16), passengers: 2, vehicle: 'sedan', itinerary: { stops: [{ place: places[2], overnight: true, notes: '' }], requirements: 'Synthetic Phase 1C itinerary' } }, customer: { name: fixture, phone, email: '', notes: 'Synthetic Phase 1C fixture only' }, internalNote: 'INTERNAL-' + fixture, ...patch }; };
try {
  const [owners] = await pool.query("SELECT user_id FROM users WHERE role='OWNER' AND is_active=TRUE LIMIT 1"); assert(owners[0]);
  const actor = { userId: owners[0].user_id, role: 'OWNER' };
  const [preexisting] = await pool.query('SELECT booking_id,booking_status,customer_id,journey_snapshot,fare_snapshot,updated_at FROM bookings ORDER BY booking_id');
  const [matches] = await pool.execute('SELECT customer_id FROM customers WHERE phone IN (?,?)', [phone, phone.slice(1)]); assert.equal(matches.length, 0);
  await pool.execute('INSERT INTO customers (customer_id,full_name,phone,email) VALUES (?,?,?,?)', [contactId, fixture, phone, fixture + '@example.invalid']);
  const input = fresh();
  await assert.rejects(submit(input), e => e.status === 401);
  for (const role of ['ACCOUNTANT', 'VIEWER']) await assert.rejects(service.createStaffCabEnquiry(input, { ...actor, role }), e => e.status === 403);
  session = security.issueAdminSession('OWNER'); await security.registerCabSession(session, actor.userId); jar.set('cab_ops_session', session);
  for (const role of ['ACCOUNTANT', 'VIEWER']) { roleClaim = role; await assert.rejects(submit(input), e => e.status === 403); }
  roleClaim = 'DISPATCHER'; const dispatchResult = await (await submit(fresh({ source: 'STAFF_ENTRY' }))).json(); assert.equal(dispatchResult.status, 'REQUESTED'); roleClaim = undefined;
  for (const bad of [{ ...input, actor: { userId: 'forged' } }, { ...input, source: 'WEBSITE' }, { ...input, customer: { ...input.customer, phone: 'invalid' } }, { ...input, customer: { ...input.customer, name: '' } }, { ...input, journey: { ...input.journey, departure: '2000-01-01T10:00' } }, { ...input, journey: { ...input.journey, origin: { ...places[0], id: 'unsigned-place', lat: 28, lon: 77 } } }]) await assert.rejects(submit(bad));
  const result = await (await submit(input)).json(); assert.match(result.id, /^SH-CAB-[A-F0-9]{24}$/); assert.equal(result.status, 'REQUESTED'); assert.deepEqual(Object.keys(result).sort(), ['id', 'status']);
  const retried = await Promise.all([submit(input), submit(input)]); for (const r of retried) assert.equal((await r.json()).id, result.id);
  await assert.rejects(submit({ ...input, internalNote: 'Changed details' }), e => e.status === 409);
  await assert.rejects(service.createStaffCabEnquiry(input, { ...actor, userId: 'other-staff' }), e => e.status === 409);
  const [linked] = await pool.execute('SELECT customer_id,booking_status,access_token_hash FROM bookings WHERE booking_id=?', [result.id]); assert.equal(linked[0].customer_id, contactId); assert.equal(linked[0].booking_status, 'REQUESTED'); assert(linked[0].access_token_hash);
  const state = await repo.read(), booking = state.bookings.find(b => b.id === result.id);
  assert.equal(booking.commercial.staffIntake.source, 'PHONE'); assert.equal(booking.commercial.staffIntake.actor.userId, actor.userId); assert.equal(booking.commercial.staffIntake.createdAt, booking.createdAt);
  assert.equal(booking.commercial.notes[0].customerVisible, false); assert.equal(booking.history[0].actor, 'operations'); assert.equal(booking.history[0].statusTo, 'REQUESTED');
  assert(!booking.policyAcceptances); assert(!booking.assignment); assert.equal(booking.payments.length, 0);
  const [grants] = await pool.execute('SELECT COUNT(*) n FROM cab_guest_grants WHERE booking_id=?', [result.id]); assert.equal(Number(grants[0].n), 0);
  assert(!JSON.stringify(service.publicBooking(booking)).includes('INTERNAL-' + fixture)); assert(!JSON.stringify(service.publicBooking(booking)).includes('staffIntake'));
  const [audit] = await pool.execute('SELECT action FROM cab_audit_log WHERE entity_id=?', [result.id]); assert(audit.some(r => r.action.includes(actor.userId) && r.action.includes('PHONE')));
  assert.equal((await queries.queryBookings(new URLSearchParams({ q: result.id, group: 'NEW' }))).total, 1);
  const [notifications] = await pool.execute('SELECT notification_kind,delivery_status FROM notifications WHERE booking_id=?', [result.id]); assert(notifications.some(n => n.notification_kind === 'admin-request')); assert(!notifications.some(n => n.notification_kind === 'initial-access-link')); assert(notifications.every(n => n.delivery_status === 'queued'));
  const second = await service.createStaffCabEnquiry(fresh({ source: 'WALK_IN' }), actor); assert.notEqual(second.id, result.id);
  const sourceState = await repo.read(); assert.equal(sourceState.bookings.find(b => b.id === second.id).commercial.staffIntake.source, 'WALK_IN'); assert.equal(sourceState.bookings.find(b => b.id === dispatchResult.id).commercial.staffIntake.source, 'STAFF_ENTRY');
  const [secondRow] = await pool.execute('SELECT customer_id FROM bookings WHERE booking_id=?', [second.id]); assert.equal(secondRow[0].customer_id, contactId);
  const conflictInput = fresh({ source: 'STAFF_ENTRY', customer: { ...input.customer, name: fixture + ' different contact' } });
  const conflict = await service.createStaffCabEnquiry(conflictInput, { ...actor, role: 'DISPATCHER' });
  const [conflictRow] = await pool.execute('SELECT customer_id FROM bookings WHERE booking_id=?', [conflict.id]); assert.notEqual(conflictRow[0].customer_id, contactId); customers.add(conflictRow[0].customer_id);
  const ambiguous = await service.createStaffCabEnquiry(fresh(), actor);
  const [ambiguousRow] = await pool.execute('SELECT customer_id FROM bookings WHERE booking_id=?', [ambiguous.id]); assert.notEqual(ambiguousRow[0].customer_id, contactId); customers.add(ambiguousRow[0].customer_id);
  const [contact] = await pool.execute('SELECT full_name,phone,email FROM customers WHERE customer_id=?', [contactId]); assert.deepEqual(contact[0], { full_name: fixture, phone, email: fixture + '@example.invalid' });
  const newPhone = phone.slice(0, -1) + ((Number(phone.at(-1)) + 1) % 10);
  const [newMatches] = await pool.execute('SELECT customer_id FROM customers WHERE phone IN (?,?)', [newPhone, newPhone.slice(1)]); assert.equal(newMatches.length, 0);
  const emailRequest = await service.createStaffCabEnquiry(fresh({ customer: { name: fixture + ' new contact', phone: newPhone.slice(3), email: fixture + '.new@example.invalid', notes: 'Synthetic new contact' } }), actor);
  const emailState = await repo.read(), emailBooking = emailState.bookings.find(b => b.id === emailRequest.id); assert.equal(emailBooking.customer.phone, newPhone); assert.notEqual(emailBooking.customerId, contactId);
  assert(emailState.operations.notifications.some(n => n.bookingId === emailRequest.id && n.kind === 'request' && n.recipient === fixture + '.new@example.invalid'));
  const [all] = await pool.query('SELECT booking_id,booking_status,customer_id,journey_snapshot,fare_snapshot,updated_at FROM bookings ORDER BY booking_id');
  const oldIds = new Set(preexisting.map(b => b.booking_id)); assert.deepEqual(all.filter(b => oldIds.has(b.booking_id)), preexisting);
  console.log('PASS real local MySQL staff API creation, OWNER/DISPATCHER service permissions, ACCOUNTANT/VIEWER denial, no-session denial, strict creator/source validation, signed places, unchanged existing records, inbox visibility, source/creator/history/audit, private notes, compatible/ambiguous/conflicting contact matching, retry concurrency and separate enquiries. No external delivery or payment.');
} finally {
  jar.clear(); if (session) await security.revokeCabSession(session);
  for (const key of keys) {
    const [rows] = await pool.execute('SELECT booking_id,customer_id FROM bookings WHERE request_key=?', [key]);
    for (const row of rows) {
      customers.add(row.customer_id);
      for (const table of ['cab_payment_context','cab_private_documents','cab_booking_consents','cab_guest_otps','cab_guest_grants','cab_guest_state','cab_booking_commercial','cab_driver_sessions','cab_booking_locations','notifications','cab_enquiries','booking_status_history','booking_passengers','payment_attempts','payments']) await pool.execute('DELETE FROM `' + table + '` WHERE booking_id=?', [row.booking_id]);
      await pool.execute('DELETE FROM cab_audit_log WHERE entity_id=?', [row.booking_id]); await pool.execute('DELETE FROM bookings WHERE booking_id=?', [row.booking_id]);
    }
  }
  for (const id of customers) await pool.execute('DELETE FROM customers WHERE customer_id=?', [id]);
  await pool.end();
}
