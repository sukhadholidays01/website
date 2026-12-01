// Local verification only: real tiles/routing, no booking submission or mocked map data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('next/dist/compiled/ws/index.js');
require('@next/env').loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
const origin = 'http://127.0.0.1:3142';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clean = value => { const url = new URL(value); return url.origin + url.pathname; };
(async () => {
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '3142', '-H', '127.0.0.1'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, NODE_ENV: 'production', CAB_SITE_ORIGIN: origin } });
  let browser, ws;
  const errors = [], tiles = [], layouts = [];
  let stage = 'server', routeReport, inspect;
  try {
    let running = false;
    for (let i = 0; i < 100; i++) {
      assert(server.exitCode === null, 'Local production server exited');
      try { if ((await fetch(origin + '/cabs')).ok) { running = true; break; } } catch {}
      await sleep(200);
    }
    assert(running);
    const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sukhad-cab-real-map-'));
    browser = spawn(executable, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
    let port;
    for (let i = 0; i < 100; i++) { try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; break; } catch { await sleep(100); } }
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
    await new Promise(resolve => ws.once('open', resolve));
    let sequence = 0;
    const pending = new Map();
    ws.on('message', raw => {
      const message = JSON.parse(raw), params = message.params;
      if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); }
      if (message.method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.text);
      if (message.method === 'Network.responseReceived' && /\/tiles\//.test(params.response.url)) tiles.push({ url: clean(params.response.url), status: params.response.status });
    });
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => reject(Error(method + ' timeout')), 60000);
      pending.set(id, result => { clearTimeout(timer); result.error ? reject(Error(JSON.stringify(result.error))) : resolve(result.result); });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw Error(result.exceptionDetails.text);
      return result.result?.value;
    };
    inspect = evaluate;
    const until = async expression => { for (let i = 0; i < 200; i++) { if (await evaluate(expression)) return; await sleep(250); } throw Error('UI timeout: ' + expression); };
    await command('Page.enable'); await command('Runtime.enable'); await command('Network.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('sukhad-holidays-account-prompt-dismissed','true')}catch{}" });
    for (const width of [320, 390, 768, 1024, 1440]) {
      stage = 'responsive ' + width;
      await command('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
      await command('Page.navigate', { url: origin + '/cabs' });
      await until('document.readyState === "complete" && document.querySelectorAll(".cb-tabs button").length > 0');
      await until('document.querySelector(".cb-cab-hero-photo img")?.naturalWidth > 0');
      await until('!!document.querySelector(".leaflet-container")');
      assert(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'));
      await evaluate('document.querySelector(".cb-cab-hero-actions a[href*=cab-journey-form]").click()');
      await sleep(200);
      assert(await evaluate('document.querySelector("#cab-journey-form").getBoundingClientRect().top >= 64'));
      if (width < 600) await evaluate('document.querySelector(".cb-map-toggle").click()');
      await until('[...document.querySelectorAll("img.leaflet-tile")].some(i => i.complete && i.naturalWidth > 0)');
      assert(await evaluate('document.querySelectorAll(".cb-journey-marker").length === 2'));
      await until('document.querySelector(".cb-mapbox-wordmark img")?.naturalWidth > 0');
      assert(await evaluate('document.querySelector(".cb-mapbox-wordmark img").src.startsWith("data:image/svg+xml,")'));
      const layout = await evaluate('({width:innerWidth,mapWidth:document.querySelector(".cb-map").clientWidth,mapHeight:document.querySelector(".cb-map").clientHeight,loadedTiles:[...document.querySelectorAll("img.leaflet-tile")].filter(i=>i.complete&&i.naturalWidth>0).length})');
      assert(layout.mapWidth > 100 && layout.mapHeight >= 250); layouts.push(layout);
      if ([390, 1440].includes(width)) {
        await evaluate('scrollTo(0,0)'); await sleep(200);
        const screenshot = await command('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(`artifacts/cab-landing/cabs-${width}.png`, Buffer.from(screenshot.data, 'base64'));
      }
      console.log('PASS real tiles, inline wordmark, planner anchor and responsive layout ' + width);
    }
    stage = 'pin adjustment';
    await evaluate('[...document.querySelectorAll(".cb-pin-controls button")].find(b=>b.textContent === "Adjust pickup pin").click()');
    await until('!!document.querySelector(".cb-confirm-pin")');
    await evaluate('[...document.querySelectorAll(".cb-pin-controls button")].find(b=>b.textContent === "Cancel pin adjustment").click()');
    await until('!document.querySelector(".cb-confirm-pin")');
    stage = 'real road route';
    const departure = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) + 'T12:00';
    await evaluate(`(()=>{const field=document.querySelector('input[type="datetime-local"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(departure)});field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await sleep(100);
    await evaluate('document.querySelector(".cb-preview-button").click()');
    await until('document.querySelector("#cab-journey-form").getAttribute("aria-busy") === "false"');
    await until('document.querySelectorAll(".leaflet-overlay-pane path").length > 0');
    assert(await evaluate('document.querySelector(".cb-preview-status").textContent.includes("Road route shown")'));
    routeReport = await evaluate('({stats:document.querySelector(".cb-route-stats").textContent,credit:document.querySelector(".cb-map-credit").textContent,polylinePoints:document.querySelector(".leaflet-overlay-pane path").getAttribute("d").length})');
    assert(routeReport.credit.includes('mapbox') || routeReport.credit.includes('osrm'));
    assert(routeReport.polylinePoints > 30);
    assert(tiles.length > 0 && tiles.every(tile => tile.status === 200));
    assert.deepEqual(errors, []);
    console.log('PASS real configured road route, distance/duration, map geometry and pin interaction; no booking submission');
  } finally {
    const diagnostics = await inspect?.('({alert:document.querySelector(".cb-alert")?.textContent,validation:[...document.querySelectorAll(".cb-inline-error")].map(e=>e.textContent),preview:document.querySelector(".cb-preview-status")?.textContent})').catch(() => null);
    fs.writeFileSync('artifacts/cab-landing/local-map-verification.json', JSON.stringify({ stage, layouts, route: routeReport, diagnostics, tiles, errors }, null, 2));
    ws?.close(); browser?.kill(); server.kill();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
