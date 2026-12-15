import assert from 'node:assert/strict';
import { serverModuleLoader } from './server-module-loader.mjs';

// Synthetic inputs only. No real env loading, requests, database or credentials.
const secret = 'unitOperationalSecret'.repeat(3), key = 'unitPrivateApiKey';
process.env.CAB_GEOAPIFY_IP_TEST_SECRET = secret;
process.env.CAB_GEOAPIFY_IP_TEST_KEY = key;
const sensitive = `${key} ${secret} apiKey= PRIVATE_ADDRESS PRIVATE_COOKIE`;
let calls = 0, respond;
globalThis.fetch = async (url, options) => {
  calls++;
  assert.equal(url.origin + url.pathname, 'https://api.geoapify.com/v1/ipinfo');
  assert.equal(url.searchParams.get('apiKey'), key);
  assert.deepEqual([...url.searchParams.keys()], ['apiKey']);
  assert.equal(options.method, 'GET'); assert.equal(options.cache, 'no-store');
  assert.equal(options.redirect, 'error'); assert(options.signal instanceof AbortSignal);
  assert.equal(options.headers, undefined);
  return respond();
};
const logs = [], error = console.error, log = console.log;
console.error = (...args) => logs.push(args); console.log = (...args) => logs.push(args);
const load = () => serverModuleLoader()('src/app/api/internal/geoapify-outbound-ip/route');
const request = (token = secret, method = 'POST') => new Request('https://example.invalid/api/internal/geoapify-outbound-ip', { method, headers: token ? { authorization: `Bearer ${token}` } : {} });
async function check(action, status, providerStatus, ip = null) {
  const response = await action();
  assert.equal(response.status, status);
  assert(response.headers.get('cache-control').includes('no-store'));
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['success', 'httpStatus', 'ip', 'durationMs'].sort());
  assert.equal(body.success, status === 200); assert.equal(body.httpStatus, providerStatus);
  assert.equal(body.ip, ip); assert(body.durationMs >= 0);
  for (const part of sensitive.split(' ')) assert(!JSON.stringify(body).includes(part));
}
try {
  delete process.env.CAB_GEOAPIFY_IP_TEST_SECRET;
  await check(() => load().POST(request()), 404, null);
  process.env.CAB_GEOAPIFY_IP_TEST_SECRET = secret;
  for (const token of ['', 'wrong', 'x'.repeat(64)]) await check(() => load().POST(request(token)), 403, null);
  assert.equal(calls, 0, 'Unauthorised callers must not reach provider');
  const route = load(); assert.equal(route.GET, undefined);
  await check(() => route.POST(request(secret, 'GET')), 405, null);
  delete process.env.CAB_GEOAPIFY_IP_TEST_KEY;
  await check(() => load().POST(request()), 503, null); assert.equal(calls, 0);
  process.env.CAB_GEOAPIFY_IP_TEST_KEY = key;
  for (const ip of ['203.0.113.7', '2001:db8::7']) {
    respond = () => Response.json({ ip, address: sensitive });
    await check(() => load().POST(request()), 200, 200, ip);
  }
  for (const status of [401, 403, 429, 500]) {
    respond = () => new Response(sensitive, { status });
    await check(() => load().POST(request()), 502, status);
  }
  for (const failure of [new DOMException(sensitive, 'TimeoutError'), new Error(sensitive)]) {
    respond = () => { throw failure; }; await check(() => load().POST(request()), 502, null);
  }
  for (const body of ['{broken', JSON.stringify({ private: sensitive }), JSON.stringify({ ip: sensitive })]) {
    respond = () => new Response(body); await check(() => load().POST(request()), 502, 200);
  }
  const limited = load(); respond = () => Response.json({ ip: '203.0.113.7' });
  await check(() => limited.POST(request()), 200, 200, '203.0.113.7');
  const before = calls; await check(() => limited.POST(request()), 429, null); assert.equal(calls, before);
  assert.deepEqual(logs, [], 'No credentials, URLs or provider data in logs');
} finally { console.error = error; console.log = log; }
console.log('PASS outbound-IP diagnostic: fail-closed auth, no public GET, missing key, IPv4/IPv6, HTTP errors, timeout/network, malformed data, cooldown and secret exclusion. Mocked only.');
