import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import nextEnv from '@next/env';
import mysql from 'mysql2/promise';
import { adminTestContext } from './admin-test-context.mjs';

nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
assert(process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(process.env.DB_HOST) && process.env.DB_NAME?.endsWith('_dev'));
process.env.CAB_ROUTING_PROVIDER = 'demo'; process.env.CAB_EMAIL_MODE = 'preview'; process.env.CAB_EMAIL_SEND_ENABLED = 'false';
const pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, timezone: 'Z' });
let repo, categories, roleClaim, failLink = false;
const store = { cabStorageMode: () => 'mysql', readCabState: () => repo.read(), changeCabState: op => repo.transaction(op), listCabCategories: () => categories() };
const testPool = {
  query: (...args) => pool.query(...args),
  execute: async (sql, args) => { const r = await pool.execute(sql, args); if (roleClaim && sql.startsWith('SELECT u.role, u.email FROM cab_admin_sessions')) r[0] = r[0].map(row => ({ ...row, role: roleClaim })); return r; },
  getConnection: async () => {
    const connection = await pool.getConnection();
    return new Proxy(connection, { get(target, key) {
      if (key === 'execute') return async (sql, args) => { const r = await target.execute(sql, args); if (failLink && sql.startsWith('UPDATE cab_enquiries SET booking_id=')) throw Error('Synthetic conversion link failure'); return r; };
      const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
    } });
  },
};
const { load, jar } = adminTestContext(testPool, {}, store);
repo = load('src/lib/cab/mysql-repository').mysqlCabRepository; categories = load('src/lib/cab/mysql-repository').mysqlCabCategories;
const api = load('src/lib/cab/commercial-api'), service = load('src/lib/cab/service'), security = load('src/lib/cab/security'), query = load('src/lib/cab/operations-query'), whatsapp = load('src/lib/whatsapp-repository');
const places = load('src/data/cabPlaces').cabPlaces, fixture = 'phase1d-' + randomUUID();
const testIp = '2001:db8:' + randomBytes(12).toString('hex').match(/.{4}/g).join(':');
const enquiries = [], customers = new Set(), requestKeys = [], phones = []; let session;
const fresh = (phone, patch = {}) => { const requestKey = randomUUID(); requestKeys.push(requestKey); return { requestKey, customer: { name: fixture, phone, email: '', notes: 'Synthetic Phase 1D customer requirements' }, internalNote: 'PRIVATE-' + fixture, journey: { tripType: 'multi-day', airportDirection: 'pickup', origin: places[0], destination: places[1], departure: new Date(Date.now() + 16 * 86400000 + 330 * 60000).toISOString().slice(0, 16), returnAt: new Date(Date.now() + 19 * 86400000 + 330 * 60000).toISOString().slice(0, 16), passengers: 2, vehicle: 'sedan', itinerary: { stops: [{ place: places[2], overnight: true, notes: '' }], requirements: '' } }, ...patch }; };
const submit = (id, body) => api.handleCommercialApi(new Request('http://localhost/api/cab/admin/operations-enquiries/' + id + '/convert', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': testIp }, body: JSON.stringify(body) }), ['admin', 'operations-enquiries', id, 'convert']);
async function incoming(compatible = true) {
  const phone = '+9197' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const [matches] = await pool.execute('SELECT customer_id FROM customers WHERE phone IN (?,?)', [phone, phone.slice(1)]); assert.equal(matches.length, 0); phones.push(phone);
  if (compatible) { const id = randomUUID(); customers.add(id); await pool.execute('INSERT INTO customers (customer_id,full_name,phone,email) VALUES (?,?,?,?)', [id, fixture, phone, '']); }
  const event = { key: randomBytes(32).toString('hex'), kind: 'message', phoneNumberId: fixture, messageId: randomUUID(), sender: phone.slice(1), timestamp: String(Math.floor(Date.now() / 1000)), details: { type: 'text', text: 'Synthetic original WhatsApp request ' + fixture } };
  const accepted = await whatsapp.acceptWhatsAppEvents([event]); assert.equal(accepted.accepted, 1);
  const [rows] = await pool.execute('SELECT enquiry_id,customer_id,conversation_key FROM whatsapp_conversations WHERE phone_number_id=? AND sender_wa_id=?', [fixture, event.sender]); assert.equal(rows.length, 1);
  const row = rows[0]; enquiries.push(row.enquiry_id); customers.add(row.customer_id);
  const [original] = await pool.execute('SELECT payload,customer_id,enquiry_type,enquiry_status,created_at FROM cab_enquiries WHERE enquiry_id=?', [row.enquiry_id]);
  const [events] = await pool.execute('SELECT * FROM whatsapp_events WHERE conversation_key=? ORDER BY event_key', [row.conversation_key]);
  return { id: row.enquiry_id, phone, customerId: row.customer_id, conversationKey: row.conversation_key, original: original[0], events };
}
try {
  const [tables] = await pool.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('whatsapp_conversations','whatsapp_events')"); assert.equal(Number(tables[0].n), 2, 'Existing migration 008 must be installed locally');
  const [owners] = await pool.query("SELECT user_id FROM users WHERE role='OWNER' AND is_active=TRUE LIMIT 1"); assert(owners[0]); const actor = { userId: owners[0].user_id, role: 'OWNER' };
  const a = await incoming(), input = fresh(a.phone);
  await assert.rejects(submit(a.id, input), e => e.status === 401);
  session = security.issueAdminSession('OWNER'); await security.registerCabSession(session, actor.userId); jar.set('cab_ops_session', session);
  for (const role of ['VIEWER', 'ACCOUNTANT']) { roleClaim = role; await assert.rejects(submit(a.id, input), e => e.status === 403); } roleClaim = undefined;
  for (const bad of [{}, { ...input, source: 'WHATSAPP' }, { ...input, actor: { userId: 'forged' } }, { ...input, customer: { ...input.customer, name: '' } }, { ...input, journey: { ...input.journey, origin: { ...places[0], id: 'unsigned-place' } } }]) await assert.rejects(submit(a.id, bad));
  failLink = true; await assert.rejects(submit(a.id, input), /Synthetic conversion link failure/); failLink = false;
  const [rolledBack] = await pool.execute('SELECT COUNT(*) n FROM bookings WHERE request_key=?', [input.requestKey]); assert.equal(Number(rolledBack[0].n), 0);
  const [stillUnlinked] = await pool.execute('SELECT booking_id FROM cab_enquiries WHERE enquiry_id=?', [a.id]); assert.equal(stillUnlinked[0].booking_id, null);
  const result = await (await submit(a.id, input)).json(); assert.equal(result.status, 'REQUESTED'); assert.deepEqual(Object.keys(result).sort(), ['id', 'status']);
  assert.equal((await (await submit(a.id, {})).json()).id, result.id);
  const [linked] = await pool.execute('SELECT booking_id,payload,customer_id,enquiry_type,enquiry_status,created_at FROM cab_enquiries WHERE enquiry_id=?', [a.id]);
  assert.equal(linked[0].booking_id, result.id); const { booking_id, ...original } = linked[0]; void booking_id; assert.deepEqual(original, a.original);
  const [unchangedEvents] = await pool.execute('SELECT * FROM whatsapp_events WHERE conversation_key=? ORDER BY event_key', [a.conversationKey]); assert.deepEqual(unchangedEvents, a.events);
  const state = await repo.read(), booking = state.bookings.find(b => b.id === result.id);
  assert.equal(booking.customerId, a.customerId); assert.equal(booking.commercial.staffIntake.source, 'WHATSAPP'); assert.equal(booking.commercial.staffIntake.whatsAppEnquiryId, a.id); assert.equal(booking.commercial.staffIntake.actor.userId, actor.userId);
  assert.equal(booking.commercial.notes[0].customerVisible, false); assert(!JSON.stringify(service.publicBooking(booking)).includes('PRIVATE-' + fixture)); assert(!booking.assignment); assert.equal(booking.payments.length, 0);
  const [grants] = await pool.execute('SELECT COUNT(*) n FROM cab_guest_grants WHERE booking_id=?', [result.id]); assert.equal(Number(grants[0].n), 0);
  const [oneEnquiry] = await pool.execute('SELECT enquiry_type FROM cab_enquiries WHERE booking_id=?', [result.id]); assert.equal(oneEnquiry.length, 1); assert.equal(oneEnquiry[0].enquiry_type, 'whatsapp');
  assert.equal((await query.queryBookings(new URLSearchParams({ q: result.id, group: 'NEW' }))).total, 1);
  const detail = await query.queryInboxEnquiries(new URLSearchParams({ id: a.id })); assert.equal(detail.items[0].bookingId, result.id); assert.equal(detail.messages[0].text, a.events[0].details.text || JSON.parse(a.events[0].details).text);
  assert((await query.queryInboxEnquiries(new URLSearchParams({ linked: 'linked', q: a.id }))).items.some(e => e.id === a.id)); assert.equal((await query.queryInboxEnquiries(new URLSearchParams({ q: a.id }))).total, 0);
  const [audit] = await pool.execute('SELECT action FROM cab_audit_log WHERE entity_id=?', [result.id]); assert(audit.some(r => r.action.includes(a.id) && r.action.includes(actor.userId)));
  await service.operateBooking(result.id, { action: 'quote', amount: 12345, inclusions: 'Synthetic conversion regression', exclusions: 'Synthetic only', reason: 'Verify existing quotation compatibility', expiresAt: new Date(Date.now() + 86400000).toISOString() }, actor.role, actor.userId);
  assert.equal((await (await submit(a.id, {})).json()).status, 'QUOTED');
  const [afterQuote] = await pool.execute('SELECT payload,customer_id,enquiry_type,enquiry_status,created_at FROM cab_enquiries WHERE enquiry_id=?', [a.id]); assert.deepEqual(afterQuote[0], a.original);
  const moreMessages = Array.from({ length: 55 }, (_, i) => ({ key: randomBytes(32).toString('hex'), kind: 'message', phoneNumberId: fixture, messageId: randomUUID(), sender: a.phone.slice(1), timestamp: String(Math.floor(Date.now() / 1000)), details: { type: 'text', text: 'Synthetic follow-up ' + i + ' ' + fixture } }));
  assert.equal((await whatsapp.acceptWhatsAppEvents(moreMessages)).accepted, 55);
  const longThread = await query.queryInboxEnquiries(new URLSearchParams({ id: a.id }));
  assert.equal(longThread.messages.length, 51); assert(longThread.messages.some(m => m.text === detail.messages[0].text)); assert.equal(longThread.items[0].bookingId, result.id);

  const b = await incoming(false), requests = [fresh(b.phone), fresh(b.phone), fresh(b.phone)];
  const converted = await Promise.all(requests.map(body => submit(b.id, body).then(r => r.json()))); assert.equal(new Set(converted.map(r => r.id)).size, 1);
  const conflictBooking = (await repo.read()).bookings.find(row => row.id === converted[0].id); assert.notEqual(conflictBooking.customerId, b.customerId); customers.add(conflictBooking.customerId);
  const [senderContact] = await pool.execute('SELECT full_name FROM customers WHERE customer_id=?', [b.customerId]); assert.equal(senderContact[0].full_name, 'WhatsApp customer');
  const c = await incoming(); roleClaim = 'DISPATCHER'; const dispatch = await (await submit(c.id, fresh(c.phone))).json(); roleClaim = undefined; assert.equal(dispatch.status, 'REQUESTED');
  const dispatcherBooking = (await repo.read()).bookings.find(row => row.id === dispatch.id); assert.equal(dispatcherBooking.commercial.staffIntake.actor.role, 'DISPATCHER');
  await assert.rejects(submit(randomUUID(), fresh(c.phone)), e => e.status === 404);
  const d = await incoming(); await assert.rejects(submit(d.id, { ...fresh(d.phone), requestKey: input.requestKey }), e => e.status === 409);
  const [dLink] = await pool.execute('SELECT booking_id FROM cab_enquiries WHERE enquiry_id=?', [d.id]); assert.equal(dLink[0].booking_id, null);
  console.log('PASS real MySQL incoming persistence -> authorized conversion -> REQUESTED -> original enquiry link and inbox detail; all staff roles; strict/signed input; safe contact reuse/conflict; concurrent different-key conversions and already-linked retries; private notes/no grants/payments/assignment; original payload/contact/status/messages preserved; injected post-link SQL failure rolls back the entire booking. Synthetic local records only.');
} finally {
  failLink = false; roleClaim = undefined; jar.clear(); if (session) await security.revokeCabSession(session);
  const ownedBookings = new Set();
  for (const key of requestKeys) { const [rows] = await pool.execute('SELECT booking_id,customer_id FROM bookings WHERE request_key=?', [key]); for (const row of rows) { ownedBookings.add(row.booking_id); customers.add(row.customer_id); } }
  for (const id of enquiries) { const [rows] = await pool.execute('SELECT booking_id FROM cab_enquiries WHERE enquiry_id=?', [id]); if (rows[0]?.booking_id) ownedBookings.add(rows[0].booking_id); }
  await pool.execute('DELETE w FROM whatsapp_events w JOIN whatsapp_conversations c ON c.conversation_key=w.conversation_key WHERE c.phone_number_id=?', [fixture]);
  const [conversations] = await pool.execute('SELECT conversation_key FROM whatsapp_conversations WHERE phone_number_id=?', [fixture]);
  for (const row of conversations) await pool.execute('DELETE FROM notifications WHERE dedupe_key=?', ['whatsapp:' + row.conversation_key]);
  await pool.execute('DELETE FROM whatsapp_conversations WHERE phone_number_id=?', [fixture]);
  for (const id of enquiries) await pool.execute('DELETE FROM cab_enquiries WHERE enquiry_id=?', [id]);
  for (const id of ownedBookings) {
    for (const table of ['cab_payment_context','cab_private_documents','cab_booking_consents','cab_guest_otps','cab_guest_grants','cab_guest_state','cab_booking_commercial','cab_driver_sessions','cab_booking_locations','notifications','cab_enquiries','booking_status_history','booking_passengers','payment_attempts','payments']) await pool.execute('DELETE FROM `' + table + '` WHERE booking_id=?', [id]);
    await pool.execute('DELETE FROM cab_audit_log WHERE entity_id=?', [id]); await pool.execute('DELETE FROM bookings WHERE booking_id=?', [id]);
  }
  for (const id of customers) await pool.execute('DELETE FROM customers WHERE customer_id=?', [id]);
  await pool.execute('DELETE FROM cab_rate_limits WHERE bucket_key=?', [security.hash('whatsapp-conversion:' + testIp)]);
  await pool.end();
}
