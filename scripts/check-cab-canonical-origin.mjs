import assert from 'node:assert/strict';
import { serverModuleLoader } from './server-module-loader.mjs';

const saved = process.env.CAB_SITE_ORIGIN;
try {
  const load = serverModuleLoader();
  const config = load('next.config').default;
  const { requireSameOrigin } = load('src/lib/cab/security');
  process.env.CAB_SITE_ORIGIN = 'https://sukhadholidays.in';
  const redirects = await config.redirects();
  assert.deepEqual(redirects, [{ source: '/cabs/:path*', has: [{ type: 'host', value: 'www.sukhadholidays.in' }], destination: 'https://sukhadholidays.in/cabs/:path*', permanent: true }]);
  const request = (origin, headers = {}, url = 'http://127.0.0.1:3000/api/cab/search') => new Request(url, { method: 'POST', headers: { ...(origin === undefined ? {} : { origin }), ...headers }, body: '{}' });
  assert.doesNotThrow(() => requireSameOrigin(request('https://sukhadholidays.in')));
  for (const origin of [undefined, 'null', 'https://www.sukhadholidays.in', 'http://sukhadholidays.in', 'https://sukhadholidays.in.evil.invalid', 'https://evil.invalid']) {
    assert.throws(() => requireSameOrigin(request(origin)), error => error.status === 403);
    assert.throws(() => requireSameOrigin(request(origin, { host: 'sukhadholidays.in', 'x-forwarded-host': 'sukhadholidays.in', 'x-forwarded-proto': 'https' })), error => error.status === 403);
  }
  process.env.CAB_SITE_ORIGIN = 'https://www.sukhadholidays.in';
  assert.equal((await config.redirects())[0].has[0].value, 'sukhadholidays.in');
  process.env.CAB_SITE_ORIGIN = 'http://localhost:3000';
  assert.deepEqual(await config.redirects(), []);
  assert.doesNotThrow(() => requireSameOrigin(request('http://localhost:3000')));
  delete process.env.CAB_SITE_ORIGIN;
  assert.doesNotThrow(() => requireSameOrigin(request('http://127.0.0.1:3000')));
  assert.throws(() => requireSameOrigin(request('https://evil.invalid', { 'x-forwarded-host': 'evil.invalid', 'x-forwarded-proto': 'https' })), error => error.status === 403);
  console.log('PASS canonical cab redirects; exact configured origin behind an internal proxy URL; www, HTTP, missing/null origin, hostile suffix and forwarded-header spoofing remain denied.');
} finally {
  if (saved === undefined) delete process.env.CAB_SITE_ORIGIN; else process.env.CAB_SITE_ORIGIN = saved;
}
