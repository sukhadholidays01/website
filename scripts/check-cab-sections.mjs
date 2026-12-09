import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'next/dist/compiled/ws/index.js';

const baseline = process.argv.includes('--baseline');
const heroOnly = process.argv.includes('--hero');
const folder = heroOnly ? 'artifacts/cab-hero-fix' : 'artifacts/cab-sections';
const origin = 'http://127.0.0.1:3146';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
await mkdir(folder, { recursive: true });
const catalogue = await (await fetch('https://sukhadholidays.in/api/cab/catalogue')).json();
assert.equal(catalogue.persistent, true, 'Public catalogue is persistent');
await writeFile(`${folder}/public-catalogue.json`, JSON.stringify(catalogue, null, 2));
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
assert(chrome, 'Existing Chrome/Edge installation');
const profile = await mkdtemp(path.resolve('artifacts/cab-system/chrome-profile/sections-'));
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3146'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'production' } });
let log = '', browser, ws, sequence = 0, loads = 0;
server.stdout.on('data', b => { log += b; }); server.stderr.on('data', b => { log += b; });
const pending = new Map(), exceptions = [], consoleErrors = [], failedImages = [], snapshots = {};
let command, evaluate;
try {
  for (let i = 0; i < 120; i++) {
    assert.equal(server.exitCode, null, log);
    try { if ((await fetch(origin + '/cabs')).ok) break; } catch {}
    await sleep(200);
  }
  browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100; i++) { try { port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch {} await sleep(150); }
  assert(port, 'Browser port');
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(method + ' timed out')); }, 45000);
    pending.set(id, r => { clearTimeout(timer); if (r.error) reject(Error(r.error.message)); else resolve(r.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.method === 'Page.loadEventFired') loads++;
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map(a => a.value || a.description).join(' '));
    if (m.method === 'Network.responseReceived' && m.params.type === 'Image' && m.params.response.status >= 400) failedImages.push(m.params.response.url);
    if (m.method === 'Fetch.requestPaused') void (async () => {
      const { requestId, request } = m.params;
      assert.equal(request.method, 'GET', 'Visual/navigation test must not submit bookings');
      const endpoint = new URL(request.url).pathname;
      const body = endpoint === '/api/cab/catalogue' ? catalogue : { authenticated: false };
      await command('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') });
    })().catch(e => exceptions.push(e.message));
  });
  evaluate = async expression => {
    const r = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert(!r.exceptionDetails, r.exceptionDetails?.exception?.description || r.exceptionDetails?.text); return r.result.value;
  };
  const until = async (expression, name) => { for (let i = 0; i < 160; i++) { if (await evaluate(expression)) return; await sleep(150); } throw Error(name); };
  const waitForLoad = async previous => { for (let i = 0; i < 160; i++) { if (loads > previous) return; await sleep(150); } throw Error('New document load'); };
  const navigate = async route => { const previous = loads; await command('Page.navigate', { url: origin + route }); await waitForLoad(previous); await until('document.readyState === "complete" && document.querySelectorAll(".cb-tabs button").length >= 5', 'Page/planner ready'); };
  const screenshot = async name => { await evaluate('document.activeElement?.blur()'); const r = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); await writeFile(`${folder}/${name}.png`, Buffer.from(r.data, 'base64')); };
  await command('Runtime.enable'); await command('Page.enable'); await command('Network.enable');
  await command('Fetch.enable', { patterns: [{ urlPattern: '*://*/api/*' }] });
  await command('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('sukhad-holidays-account-prompt-dismissed','true')}catch{}" });
  for (const width of [1440, 1024, 820, 390, 360]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
    await navigate('/cabs');
    await until('document.querySelector(".cb-cab-photo")?.naturalWidth > 0', 'Hero photograph renders');
    await evaluate('document.fonts.ready'); await sleep(200);
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'No horizontal overflow: ' + width);
    snapshots[width] = await evaluate(`(() => {
      const form = document.querySelector('#cab-journey-form'), base = form.getBoundingClientRect();
      const round = n => Math.round(n * 100) / 100;
      return { width: round(base.width), height: round(base.height), fields: [...form.querySelectorAll('input,select,button,summary')].map(e => {
        const r = e.getBoundingClientRect(), s = getComputedStyle(e);
        return { tag:e.tagName, text:e.getAttribute('aria-label') || e.name || e.textContent.trim(), x:round(r.x-base.x), y:round(r.y-base.y), w:round(r.width), h:round(r.height), color:s.color, background:s.backgroundColor, font:s.font, border:s.border, padding:s.padding };
      }), footer: document.querySelector('footer').outerHTML };
    })()`);
    if (!baseline) {
      const before = JSON.parse(await readFile(`${folder}/baseline.json`, 'utf8'));
      // Closed optional panels have zero-size controls at the document origin;
      // their relative coordinates reflect the animated header, not form geometry.
      snapshots[width].fields = snapshots[width].fields.filter(e => e.w > 0 && e.h > 0);
      before[width].fields = before[width].fields.filter(e => e.w > 0 && e.h > 0);
      const after = snapshots[width], prior = before[width];
      for (const key of ['width', 'height']) assert(Math.abs(after[key] - prior[key]) <= 0.1, `Form ${key} unchanged: ${width}`);
      assert.equal(after.fields.length, prior.fields.length, 'Same visible booking controls');
      after.fields.forEach((field, index) => {
        const previous = prior.fields[index];
        for (const key of ['x', 'y', 'w', 'h']) assert(Math.abs(field[key] - previous[key]) <= 0.1, `Control ${index} ${key} unchanged: ${width}`);
        const appearance = item => Object.fromEntries(Object.entries(item).filter(([key]) => !['x', 'y', 'w', 'h'].includes(key)));
        assert.deepEqual(appearance(field), appearance(previous), 'Booking control styling unchanged: ' + width);
      });
      assert.equal(after.footer, prior.footer, 'Footer markup unchanged: ' + width);
      if (!heroOnly) {
      assert(await evaluate('(() => { const route = document.querySelector("[data-cab-routes]"), footer = document.querySelector("footer"); return !!route.closest("main") && [...route.parentElement.children].filter(e => e.tagName !== "SCRIPT" && !e.hidden && getComputedStyle(e).display !== "none").at(-1) === route && route.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top + 1; })()'), 'Routes are the final visible content before site footer');
      assert(await evaluate('document.querySelectorAll("[data-cab-routes] a").length >= 4'), 'Featured, compact routes and custom CTA');
      assert(await evaluate('!document.querySelector("[data-cab-routes]").textContent.includes("₹")'), 'No invented prices');
      const grid = await evaluate('getComputedStyle(document.querySelector("[data-cab-routes] [class*=grid]")).gridTemplateColumns.split(" ").length');
      assert.equal(grid, width > 700 ? 2 : 1, 'Responsive featured/stacked composition');
      }
      if (heroOnly) assert(await evaluate('document.querySelector(".cb-cab-photo").currentSrc.includes("white-sedan-highway")'), 'Built hero uses the new bundled photograph');
    }
    await screenshot(`${baseline ? 'before' : 'after'}-${width}`);
    if (!baseline && !heroOnly) { await evaluate('document.querySelector("[data-cab-routes]").scrollIntoView()'); await screenshot(`routes-${width}`); }
  }
  if (!baseline && !heroOnly) {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await navigate('/cabs');
    const hrefs = await evaluate('[...document.querySelectorAll("[data-cab-routes] a[href*=from]")].map(a=>a.getAttribute("href"))');
    for (const href of hrefs) {
      const params = new URL(href, origin).searchParams;
      const previous = loads;
      await evaluate(`[...document.querySelectorAll('[data-cab-routes] a')].find(a => a.getAttribute('href') === ${JSON.stringify(href)}).click()`);
      await waitForLoad(previous);
      // Native route links deliberately initialize the existing prefill parser on navigation.
      await until(`location.search === ${JSON.stringify('?' + params.toString())} && document.querySelectorAll('.cb-tabs button').length >= 5 && document.querySelectorAll('.cb-place input')[1]?.value === ${JSON.stringify(params.get('to'))}`, 'Route CTA prefill');
      assert.deepEqual(await evaluate('[...document.querySelectorAll(".cb-place input")].map(e=>e.value)'), [params.get('from'), params.get('to')]);
      assert.equal(await evaluate(`document.querySelector('select[aria-label="Vehicle preference"]').value`), '', 'No default category');
      await navigate('/cabs');
    }
    await evaluate(`document.querySelector('[data-cab-routes]').scrollIntoView(); document.querySelector('[data-cab-routes] a[href="/cabs#cab-journey-form"]').click()`);
    await until('document.querySelector("#cab-journey-form").getBoundingClientRect().top < 200', 'Build my trip scrolls to existing form');
    assert.equal(await readFile('src/components/cabs/CabBookingFlow.tsx', 'utf8'), await readFile(`${folder}/booking-before.txt`, 'utf8'), 'Booking component byte-for-byte unchanged');
    assert.equal(await readFile('src/components/layout/Footer.tsx', 'utf8'), await readFile(`${folder}/footer-before.txt`, 'utf8'), 'Footer source unchanged');
  }
  if (!baseline && heroOnly) {
    const normalize = source => source.replaceAll('\r\n', '\n').replace(/^import cabHeroPhoto[^\n]*\n/m, '').replace(/<Image[^>]*className="cb-cab-photo"[^>]*\/>/, '<HERO_PHOTO/>');
    assert.equal(normalize(await readFile('src/components/cabs/CabBookingFlow.tsx', 'utf8')), normalize(await readFile(`${folder}/component-before.txt`, 'utf8')), 'Only hero import/image changed; booking and copy untouched');
    const nonHeroStyles = source => source.replaceAll('\r\n', '\n').split('\n').filter(line => !line.includes('.cb-cab-photo') && !line.includes('.cb-cab-hero-photo::after')).join('\n');
    assert.equal(nonHeroStyles(await readFile('src/components/cabs/cab-experience.css', 'utf8')), nonHeroStyles(await readFile(`${folder}/styles-before.txt`, 'utf8')), 'Every non-image CSS rule unchanged');
  }
  assert.deepEqual(exceptions, [], 'No runtime exceptions'); assert.deepEqual(consoleErrors, [], 'No console errors'); assert.deepEqual(failedImages, [], 'No broken images');
  await writeFile(`${folder}/${baseline ? 'baseline' : 'final'}.json`, JSON.stringify(snapshots, null, 2));
  await writeFile(`${folder}/${baseline ? 'baseline' : 'final'}-verification.json`, JSON.stringify({ passed: true, widths: Object.keys(snapshots), heroLoaded: true, bundledHero: !baseline && heroOnly, bookingUnchanged: !baseline, routeNavigation: !baseline && !heroOnly, exceptions, consoleErrors, failedImages, isolation: 'Real local Next.js rendering. Browser uses read-only production public catalogue response. No booking submission. No production writes.' }, null, 2));
  console.log('PASS ' + (baseline ? 'baseline captured' : heroOnly ? 'bundled hero image, unchanged booking geometry/styles, copy and footer' : 'hero, route layout, CTA prefill, booking geometry/style comparison and unchanged footer') + ' at 1440/1024/820/390/360. No writes.');
} catch (e) { console.error(e); process.exitCode = 1; }
finally { ws?.close(); browser?.kill(); server.kill(); }
