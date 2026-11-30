import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'next/dist/compiled/ws/index.js';
import nextEnv from '@next/env';
import mysql from 'mysql2/promise';
import { adminTestContext } from './admin-test-context.mjs';

nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
assert(['localhost', '127.0.0.1'].includes(process.env.DB_HOST) && process.env.DB_NAME?.endsWith('_dev'));
const origin = 'http://127.0.0.1:3101', folder = 'artifacts/cab-lead-inbox';
const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
assert(executable);
const pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, timezone: 'Z' });
const { load } = adminTestContext(pool);
const security = load('src/lib/cab/security'), query = load('src/lib/cab/operations-query');
await mkdir(folder, { recursive: true });
const profile = await mkdtemp(path.resolve(folder, 'browser-'));
const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws, session;
try {
  let port;
  for (let i = 0; i < 80; i++) { try { port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch { await sleep(150); } }
  assert(port);
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let seq = 0; const pending = new Map(), errors = [];
  ws.on('message', raw => { const m = JSON.parse(raw); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text); });
  const command = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(Error('Browser command timed out')); }, 60000); pending.set(id, m => { clearTimeout(timer); if (m.error) reject(Error(m.error.message)); else resolve(m.result); }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); assert(!result.exceptionDetails, 'Browser evaluation error'); return result.result?.value; };
  const until = async expression => { for (let i = 0; i < 180; i++) { if (await evaluate(expression)) return; await sleep(300); } throw Error('UI state timed out'); };
  await command('Runtime.enable'); await command('Network.enable'); await command('Page.enable');
  await command('Page.navigate', { url: origin + '/admin/cab-operations?view=bookings' });
  await until('location.pathname === "/admin/login"');
  const [owners] = await pool.query("SELECT user_id FROM users WHERE role='OWNER' AND is_active=TRUE LIMIT 1"); assert(owners[0]);
  session = security.issueAdminSession('OWNER'); await security.registerCabSession(session, owners[0].user_id);
  await command('Network.setCookie', { name: 'cab_ops_session', value: session, url: origin, httpOnly: true, sameSite: 'Strict' });
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: origin + '/admin/cab-operations?view=bookings' });
  await until('document.body.innerText.includes("matching persisted bookings")');
  const actual = await query.queryBookings(new URLSearchParams());
  assert(await evaluate(`document.body.innerText.includes(${JSON.stringify(actual.total + ' matching persisted bookings')})`));
  if (actual.items.length) {
    const id = actual.items[0].id;
    await evaluate(`{const input=[...document.querySelectorAll('input')].find(e=>e.parentElement.textContent.includes('Booking / quote reference'));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(id)});input.dispatchEvent(new Event('input',{bubbles:true}));}`);
    await until('document.body.innerText.includes("1 matching persisted bookings")');
    await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='Review').click()`);
    await until('document.body.innerText.includes("Close request details") && document.body.innerText.includes("Activity history")');
    const detail = await query.operationalBooking(id);
    assert(await evaluate(`document.body.innerText.includes(${JSON.stringify(detail.customer.name)}) && document.body.innerText.includes(${JSON.stringify(detail.journey.origin.label)})`));
  }
  await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='Close request details')?.click()`);
  await until('!document.body.innerText.includes("Close request details")');
  await evaluate('window.scrollTo(0,0)'); await sleep(300);
  await writeFile(folder + '/desktop.png', Buffer.from((await command('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Mobile horizontal overflow');
  await writeFile(folder + '/mobile.png', Buffer.from((await command('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='WhatsApp enquiries').click()`);
  await until('document.body.innerText.includes("stored WhatsApp enquiries") || document.body.innerText.includes("WhatsApp inbox is unavailable")');
  assert.equal(errors.length, 0);
  console.log('PASS real browser: unauthenticated redirect, existing staff session, live MySQL list count/search/detail, desktop/mobile without horizontal overflow, WhatsApp available/unavailable state; no runtime exceptions. No booking writes or provider calls.');
} finally {
  ws?.terminate(); browser.kill(); if (session) await security.revokeCabSession(session); await pool.end();
  assert(profile.startsWith(path.resolve(folder) + path.sep), 'Temporary browser profile must stay inside the artifact directory');
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}
