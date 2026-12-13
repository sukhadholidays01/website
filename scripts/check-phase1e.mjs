import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nextEnv from '@next/env';

// Domain scripts enforce memory storage or guarded localhost *_dev MySQL fixtures.
// No builds, migrations, provider messages or image capture are started here.
if (!process.versions.node.startsWith('22.')) throw Error('Run release verification with Node 22');
nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
if (!['localhost', '127.0.0.1'].includes(process.env.DB_HOST) || !process.env.DB_NAME?.endsWith('_dev') || process.env.NODE_ENV === 'production') throw Error('Only localhost development fixtures are permitted');
const suites = [
  ['check-mapbox-stabilisation.mjs'], ['check-mapbox-geocoding.mjs'], ['check-cab-location-state.mjs'],
  ['check-cab-system.mjs', '--unit-only'], ['check-cab-planner-validation.mjs'], ['check-cab-enhancements.mjs'],
  ['check-customer-cab-journeys.mjs'], ['check-customer-auth.mjs'], ['check-phase2-security.mjs'],
  ['check-phase3-operations.mjs'], ['check-cab-lead-inbox.mjs'], ['check-staff-cab-enquiries.mjs'], ['check-whatsapp-conversion.mjs'],
];
await mkdir('artifacts/phase1e', { recursive: true });
const results = [];
for (const args of suites) {
  const result = await new Promise(resolve => {
    const child = spawn(process.execPath, [path.join('scripts', args[0]), ...args.slice(1)], { windowsHide: true, env: process.env });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    const timeout = setTimeout(() => child.kill(), 900000);
    child.on('error', error => { clearTimeout(timeout); resolve({ exit: -1, output: error.code || 'PROCESS_ERROR' }); });
    child.on('exit', code => { clearTimeout(timeout); resolve({ exit: code, output }); });
  });
  await writeFile('artifacts/phase1e/' + args[0] + '.log', result.output);
  const entry = { command: 'node scripts/' + args.join(' '), passed: result.exit === 0, exit: result.exit };
  results.push(entry); console.log(JSON.stringify(entry));
  await writeFile('artifacts/phase1e/regressions.json', JSON.stringify({ node: process.version, results }, null, 2));
}
if (results.some(result => !result.passed)) process.exitCode = 1;
