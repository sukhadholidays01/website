import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import { checkCabReleaseEnvironment } from './check-cab-release-environment.mjs';
if (!process.versions.node.startsWith('22.')) throw Error('Use Node 22 for release checks');
// Authorized local test credentials only; never write environment files or values.
const env = { ...process.env };
for (const file of ['.env.development', '.env.local']) Object.assign(env, dotenv.parse(await fs.readFile(file)));
if (!['localhost', '127.0.0.1'].includes(env.DB_HOST) || !env.DB_NAME?.endsWith('_dev')) throw Error('Only localhost development credentials are permitted');
env.NODE_ENV = 'production'; env.CAB_STORAGE_MODE = 'mysql';
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'Path';
env[pathKey] = path.dirname(process.execPath) + path.delimiter + env[pathKey];
const preflight = checkCabReleaseEnvironment(env);
await fs.mkdir('artifacts/phase1e', { recursive: true });
await fs.writeFile('artifacts/phase1e/local-environment.json', JSON.stringify(preflight, null, 2));
if (!preflight.ready) throw Error('Local test environment preflight failed; inspect sanitized report');
const focused = ['next.config.ts', 'src/lib/cab/mapbox-geocoding.ts', 'src/lib/cab/security.ts', 'src/components/cabs/PlacePicker.tsx', 'scripts/check-mapbox-geocoding.mjs', 'scripts/check-mapbox-stabilisation.mjs', 'scripts/check-mapbox-live-quality.mjs', 'scripts/check-cab-release-environment.mjs', 'scripts/check-phase1e.mjs', 'scripts/check-phase1e-quality.mjs', 'scripts/check-cab-premium-browser.mjs', 'scripts/check-cab-real-map.cjs'];
const checks = [
  ['focused-lint', ['node_modules/eslint/bin/eslint.js', ...focused]],
  ['repository-lint', ['node_modules/eslint/bin/eslint.js']],
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
  ['production-build', ['node_modules/next/dist/bin/next', 'build', '--webpack']],
];
const results = [];
for (const [name, args] of checks) {
  const result = await new Promise(resolve => {
    const child = spawn(process.execPath, args, { windowsHide: true, env });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    child.on('exit', code => resolve({ exit: code, output }));
    child.on('error', error => resolve({ exit: -1, output: error.code || 'PROCESS_ERROR' }));
  });
  await fs.writeFile(`artifacts/phase1e/${name}.log`, result.output);
  results.push({ name, exit: result.exit, passed: result.exit === 0 });
  console.log(JSON.stringify(results.at(-1)));
  await fs.writeFile('artifacts/phase1e/quality.json', JSON.stringify({ node: process.version, credentials: 'Existing localhost test credentials supplied to processes only', results }, null, 2));
}
if (results.some(result => !result.passed)) process.exitCode = 1;
