import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'next/dist/compiled/ws/index.js';
import nextEnv from '@next/env';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { adminTestContext } from './admin-test-context.mjs';

nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
assert(['localhost', '127.0.0.1'].includes(process.env.DB_HOST) && process.env.DB_NAME?.endsWith('_dev'));
const origin = 'http://127.0.0.1:3101', folder = 'artifacts/whatsapp-conversion-verification';
const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
assert(executable);
const pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, timezone: 'Z' });
const { load } = adminTestContext(pool);
const security = load('src/lib/cab/security');
await mkdir(folder, { recursive: true });
const profile = await mkdtemp(path.resolve(folder, 'browser-'));
const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixture = "phase1d-browser-" + randomUUID();
let ws, session; const requestKeys=[]; const waCustomer=randomUUID(); let enquiryId, conversationKey;
try {
  let port;
  for (let i = 0; i < 80; i++) { try { port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch { await sleep(150); } }
  assert(port);
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let seq = 0; const pending = new Map(), errors = [];
  ws.on('message', raw => { const m = JSON.parse(raw); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text); });
  const command = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(Error('Browser command timed out')); }, 180000); pending.set(id, m => { clearTimeout(timer); if (m.error) reject(Error(m.error.message)); else resolve(m.result); }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if(result.exceptionDetails)throw Error('Browser evaluation error: '+String(result.exceptionDetails.exception?.description||result.exceptionDetails.text).split('\n')[0]); return result.result?.value; };
  const until = async expression => { for (let i = 0; i < 180; i++) { if (await evaluate(`!!document.body && (${expression})`)) return; await sleep(300); } throw Error('UI state timed out'); };
  await command('Runtime.enable'); await command('Network.enable'); await command('Page.enable');
  await command('Page.navigate', { url: origin + '/admin/cab-operations?view=bookings' });
  await until('location.pathname === "/admin/login"');
  const phone='+9196'+String(Math.floor(Math.random()*1e8)).padStart(8,'0');
  const [contacts]=await pool.execute('SELECT customer_id FROM customers WHERE phone IN (?,?)',[phone,phone.slice(1)]);assert.equal(contacts.length,0);
  await pool.execute('INSERT INTO customers (customer_id,full_name,phone,email) VALUES (?,?,?,?)',[waCustomer,fixture,phone,'']);
  const whatsapp=load('src/lib/whatsapp-repository');
  await whatsapp.acceptWhatsAppEvents([{key:randomUUID().replaceAll('-','')+randomUUID().replaceAll('-',''),kind:'message',phoneNumberId:fixture,messageId:fixture,sender:phone.slice(1),timestamp:String(Math.floor(Date.now()/1000)),details:{type:'text',text:'Synthetic original WhatsApp journey '+fixture}}]);
  const [incoming]=await pool.execute('SELECT enquiry_id,conversation_key FROM whatsapp_conversations WHERE phone_number_id=?',[fixture]);assert.equal(incoming.length,1);enquiryId=incoming[0].enquiry_id;conversationKey=incoming[0].conversation_key;
  const [owners] = await pool.query("SELECT user_id FROM users WHERE role='OWNER' AND is_active=TRUE LIMIT 1"); assert(owners[0]);
  session = security.issueAdminSession('OWNER'); await security.registerCabSession(session, owners[0].user_id);
  await command('Network.setCookie', { name: 'cab_ops_session', value: session, url: origin, httpOnly: true, sameSite: 'Strict' });
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: origin + '/admin/cab-operations?view=bookings' });
  await until('document.body.innerText.includes("matching persisted bookings")');
  await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='WhatsApp enquiries').click()`);
  await until('document.body.innerText.includes("stored WhatsApp enquiries")');
  {const selector='input[maxlength="100"]'; await evaluate(`{const input=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(enquiryId)});input.dispatchEvent(new Event('input',{bubbles:true}));}`);}
  await until('document.body.innerText.includes("1 stored WhatsApp enquiries")');
  await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='Review messages').click()`);
  await until('document.body.innerText.includes("Synthetic original WhatsApp journey") && [...document.querySelectorAll("button")].some(e=>e.textContent==="Convert to cab enquiry")');
  for (const [width,height] of [[1440,1000],[820,1180],[390,844]]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
    await evaluate(`{const button=[...document.querySelectorAll('button')].find(e=>e.textContent==='Convert to cab enquiry');button.focus();button.click();}`);
    await until('!!document.querySelector("dialog[open] button[type=submit]:not(:disabled)")');
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth+1'));
    assert(await evaluate('document.querySelector("dialog").contains(document.activeElement)'));
    await evaluate(`document.querySelector('dialog header button').click()`);
    await until('!document.querySelector("dialog")');
    assert(await evaluate('document.activeElement.textContent === "Convert to cab enquiry"'));
  }
  await evaluate(`{const button=[...document.querySelectorAll('button')].find(e=>e.textContent==='Convert to cab enquiry');button.focus();button.click();}`);
  await until('!!document.querySelector("dialog[open] button[type=submit]:not(:disabled)")');
  const fill = async (selector,value) => evaluate(`{const input=document.querySelector(${JSON.stringify(selector)});const proto=input.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event(input.tagName==='SELECT'?'change':'input',{bubbles:true}));}`);
  await fill('dialog input[name=name]',fixture);
  assert(await evaluate(`document.querySelector('dialog input[name=phone]').value===${JSON.stringify(phone)}`));
  assert(await evaluate('!document.querySelector("dialog select[name=source]")'));
  assert(await evaluate(`document.querySelector('dialog').innerText.includes(${JSON.stringify('Synthetic original WhatsApp journey')})`));
  const vehicleSelector = await evaluate(`{const select=[...document.querySelectorAll('dialog label')].find(e=>e.textContent.startsWith('Vehicle preference')).querySelector('select');select.id='test-vehicle-category';select.options[1]?.value;}`);
  assert(vehicleSelector);
  await fill('#test-vehicle-category',vehicleSelector);
  await fill('dialog input[type=datetime-local]',new Date(Date.now()+15*86400000+330*60000).toISOString().slice(0,16));
  await evaluate('document.querySelector("dialog form").requestSubmit()');
  await until('document.querySelector("dialog [role=alert]")?.textContent.includes("Select a pickup location")');
  for(const [index,option] of [[0,0],[1,1]]) {
    await evaluate(`{const input=document.querySelectorAll('dialog .cb-place input')[${index}];input.focus();input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));}`);
    await until(`document.querySelectorAll('dialog .cb-place')[${index}].querySelectorAll('ul:not([hidden]) button').length>${option}`);
    await evaluate(`document.querySelectorAll('dialog .cb-place')[${index}].querySelectorAll('ul:not([hidden]) button')[${option}].click()`);
  }
  let responseLost=false;
  ws.on('message',raw=>{const m=JSON.parse(raw);if(m.method!=='Fetch.requestPaused')return;void(async()=>{
    const p=m.params;
    if(p.request.method!=='POST'){await command('Fetch.continueResponse',{requestId:p.requestId});return;}
    requestKeys.push(JSON.parse(p.request.postData).requestKey);
    if(!responseLost&&p.responseStatusCode===200){responseLost=true;await command('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:503,responseHeaders:[{name:'content-type',value:'application/json'}],body:Buffer.from(JSON.stringify({error:'Synthetic network response loss; retry safely.'})).toString('base64')});}
    else await command('Fetch.continueResponse',{requestId:p.requestId});
  })().catch(()=>errors.push('Fetch interception failed'));});
  await command('Fetch.enable',{patterns:[{urlPattern:'*/api/cab/admin/operations-enquiries/*/convert',requestStage:'Response'}]});
  await evaluate('document.querySelector("dialog form").requestSubmit()');
  await until('document.querySelector("dialog [role=alert]")?.textContent.includes("retry safely")');
  await evaluate('document.querySelector("dialog form").requestSubmit()');
  await until('!document.querySelector("dialog") && document.body.innerText.includes("Cab enquiry reference:") && document.body.innerText.includes("1 matching persisted bookings")');
  assert(responseLost);assert.equal(requestKeys.length,2);assert.equal(requestKeys[0],requestKeys[1]);
  const [rows]=await pool.execute('SELECT booking_id,booking_status FROM bookings WHERE request_key=?',[requestKeys[0]]);
  assert.equal(rows.length,1);assert.equal(rows[0].booking_status,'REQUESTED');
  const [linked]=await pool.execute('SELECT booking_id FROM cab_enquiries WHERE enquiry_id=?',[enquiryId]);assert.equal(linked[0].booking_id,rows[0].booking_id);
  assert(await evaluate(`document.body.innerText.includes(${JSON.stringify(rows[0].booking_id)})`));
  await until(`document.body.innerText.includes(${JSON.stringify('Original WhatsApp enquiry: ' + enquiryId)})`);
  await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='WhatsApp enquiries').click()`);
  await until('document.body.innerText.includes("stored WhatsApp enquiries")');
  await evaluate(`{const select=[...document.querySelectorAll('label')].find(e=>e.textContent.startsWith('Booking link')).querySelector('select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'linked');select.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await until('!document.body.innerText.includes("Loading enquiries")');
  await evaluate(`{const input=document.querySelector('input[maxlength="100"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(enquiryId)});input.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await until('document.body.innerText.includes("1 stored WhatsApp enquiries")');
  assert(await evaluate(`![...document.querySelectorAll('button')].some(e=>e.textContent==='Convert to cab enquiry')`));
  await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent===${JSON.stringify('Open cab enquiry ' + rows[0].booking_id)}).click()`);
  await until(`document.body.innerText.includes(${JSON.stringify('Original WhatsApp enquiry: ' + enquiryId)})`);
  assert.equal(errors.length,0);
  console.log('PASS actual WhatsApp inbox -> original message/contact -> shared conversion dialog at desktop/tablet/mobile, focus/validation/no overflow, lost successful response -> retry -> one REQUESTED booking linked to original enquiry and opened in the inbox. No screenshots or assets created.');

} finally {
  ws?.terminate(); browser.kill(); browser.unref();
  if(conversationKey){await pool.execute('DELETE FROM whatsapp_events WHERE conversation_key=?',[conversationKey]);await pool.execute('DELETE FROM whatsapp_conversations WHERE conversation_key=?',[conversationKey]);await pool.execute('DELETE FROM notifications WHERE dedupe_key=?',['whatsapp:'+conversationKey]);}
  if(enquiryId)await pool.execute('DELETE FROM cab_enquiries WHERE enquiry_id=?',[enquiryId]);
  for(const key of [...new Set(requestKeys)]){const [rows]=await pool.execute('SELECT b.booking_id,b.customer_id FROM bookings b JOIN customers c ON c.customer_id=b.customer_id WHERE b.request_key=? AND c.full_name=?',[key,fixture]);for(const row of rows){for(const table of ['cab_payment_context','cab_private_documents','cab_booking_consents','cab_guest_otps','cab_guest_grants','cab_guest_state','cab_booking_commercial','cab_driver_sessions','cab_booking_locations','notifications','cab_enquiries','booking_status_history','booking_passengers','payment_attempts','payments'])await pool.execute('DELETE FROM \x60'+table+'\x60 WHERE booking_id=?',[row.booking_id]);await pool.execute('DELETE FROM cab_audit_log WHERE entity_id=?',[row.booking_id]);await pool.execute('DELETE FROM bookings WHERE booking_id=?',[row.booking_id]);await pool.execute('DELETE FROM customers WHERE customer_id=?',[row.customer_id]);}}
  await pool.execute('DELETE FROM customers WHERE customer_id=?',[waCustomer]);
  if (session) await security.revokeCabSession(session); await pool.end();
  assert(profile.startsWith(path.resolve(folder) + path.sep), 'Temporary browser profile must stay inside the artifact directory');
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}
