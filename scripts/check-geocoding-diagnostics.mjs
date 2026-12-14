import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { serverModuleLoader } from './server-module-loader.mjs';

// Isolated synthetic fixtures. No env files, network or database access.
process.env.CAB_GEOCODING_PROVIDER = 'geoapify';
process.env.CAB_GEOAPIFY_SERVER_KEY = 'privateTestCredential';
process.env.CAB_SESSION_SECRET = 'privateTestSigningSecret';
const sensitive = 'privateTestCredential privateTestSigningSecret PRIVATE_ADDRESS PRIVATE_COOKIE apiKey=secret';
const logs = [], originalError = console.error;
console.error = line => logs.push(JSON.parse(line));
let respond;
globalThis.fetch = async () => respond();
const row = { formatted: 'PRIVATE_ADDRESS', city: 'Noida', country_code: 'in', lat: 28.6, lon: 77.3 };
async function failure(category, response, { status, operation = 'autocomplete', missing = false, signing = false } = {}) {
  logs.length = 0;
  if (missing) delete process.env.CAB_GEOAPIFY_SERVER_KEY;
  else process.env.CAB_GEOAPIFY_SERVER_KEY = 'privateTestCredential';
  respond = response;
  const load = serverModuleLoader(signing ? { 'node:crypto': { ...crypto, createHmac() { throw Error(sensitive); } } } : {});
  const adapter = load('src/lib/cab/geoapify-geocoding');
  const action = category === 'signing_error' ? () => load('src/lib/cab/maps').searchCabPlaces('PRIVATE_ADDRESS')
    : operation === 'reverse' ? () => adapter.geoapifyReverse(28.6, 77.3)
    : () => adapter.geoapifyForward('PRIVATE_ADDRESS', undefined, operation === 'forward' ? 'search' : 'autocomplete');
  await assert.rejects(action);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, 'cab_geocoding_failure');
  assert.equal(logs[0].provider, 'geoapify');
  assert.equal(logs[0].operation, operation);
  assert.equal(logs[0].category, category);
  assert.equal(logs[0].providerStatus, status);
  assert.equal(logs[0].serverKeyPresent, !missing);
  assert(logs[0].durationMs >= 0);
  assert.deepEqual(Object.keys(logs[0]).sort(), ['event', 'provider', 'operation', 'category', 'serverKeyPresent', 'durationMs', ...(status === undefined ? [] : ['providerStatus'])].sort());
  for (const value of sensitive.split(' ')) assert(!JSON.stringify(logs).includes(value));
}
try {
  await failure('missing_key', () => { throw Error('must not fetch'); }, { missing: true });
  for (const status of [400, 401, 403, 404, 429, 500, 503]) {
    await failure('provider_http_error', () => new Response(sensitive, { status }), { status });
  }
  await failure('timeout', () => { throw new DOMException(sensitive, 'TimeoutError'); });
  await failure('network_error', () => { throw Error(sensitive); });
  await failure('invalid_response', () => new Response('{broken ' + sensitive), { status: 200 });
  await failure('invalid_response', () => Response.json({ message: sensitive }), { status: 200, operation: 'forward' });
  await failure('invalid_response', () => Response.json({ results: [{ ...row, lat: 'invalid' }] }), { status: 200 });
  await failure('provider_http_error', () => new Response(sensitive, { status: 403 }), { status: 403, operation: 'reverse' });
  await failure('signing_error', () => Response.json({ results: [row] }), { signing: true });
  delete process.env.CAB_SESSION_SECRET;
  await failure('signing_error', () => { throw Error('must not fetch'); });
  process.env.CAB_SESSION_SECRET = 'privateTestSigningSecret';
  logs.length = 0;
  const adapter = serverModuleLoader()('src/lib/cab/geoapify-geocoding');
  respond = () => new Response(sensitive, { status: 429, headers: { 'Retry-After': '60' } });
  await assert.rejects(() => adapter.geoapifyForward('PRIVATE_ADDRESS'));
  await assert.rejects(() => adapter.geoapifyForward('PRIVATE_ADDRESS'));
  assert.equal(logs[1].category, 'rate_limit_cooldown');
  logs.length = 0;
  respond = () => Response.json({ results: [] });
  assert.deepEqual(await serverModuleLoader()('src/lib/cab/geoapify-geocoding').geoapifyForward('PRIVATE_ADDRESS'), []);
  assert.equal(logs.length, 0, 'Empty successful result is not an error');
} finally { console.error = originalError; }
console.log('PASS sanitized geocoding diagnostics: key, HTTP statuses, timeout, network, parsing, validation, forward/reverse, signing, cooldown and log allowlist. Mocked only.');
