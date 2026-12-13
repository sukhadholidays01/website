import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import nextEnv from '@next/env';
const geo = process.argv.includes('--geoapify');
const quality = process.argv.includes('--quality-only');
const persistence = process.argv.includes('--persistence-only');
const regressions = process.argv.includes('--local-regressions') || persistence;
const folder = `artifacts/geoapify-stage2/${quality ? 'final-quality' : persistence ? 'persistence-rerun' : regressions ? 'local-regressions' : geo ? 'geoapify' : 'mapbox'}`;
await fs.mkdir(folder, { recursive: true });
const env = { ...process.env, NODE_ENV: 'development', CAB_STORAGE_MODE: 'memory', NEXT_PUBLIC_CAB_TILE_PROVIDER: 'mapbox', NEXT_PUBLIC_CAB_MAPBOX_TOKEN: 'pk.synthetic-tile-browser-test', CAB_MAPBOX_TOKEN: 'sk.synthetic-mapbox-test', CAB_MAPBOX_PERMANENT_GEOCODING: 'true', CAB_GEOAPIFY_SERVER_KEY: 'stage2-private-bundle-sentinel', CAB_SESSION_SECRET: 'stage2-synthetic-signing-secret-at-least32', CAB_GEOCODING_PROVIDER: geo ? 'geoapify' : 'mapbox', CAB_ROUTING_PROVIDER: 'mapbox' };
if (regressions) {
  nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
  if (!['localhost', '127.0.0.1'].includes(process.env.DB_HOST) || !process.env.DB_NAME?.endsWith('_dev') || process.env.NODE_ENV === 'production') throw Error('Only localhost development database fixtures are permitted');
  for (const key of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_SSL', 'DB_SSL_CA']) if (process.env[key] !== undefined) env[key] = process.env[key];
}
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'Path';
env[pathKey] = path.dirname(process.execPath) + path.delimiter + env[pathKey];
const focused = ['next.config.ts', 'src/lib/cab/geoapify-geocoding.ts', 'src/lib/cab/geocoding-provider.ts', 'src/lib/cab/maps.ts', 'src/lib/cab/types.ts', 'src/lib/cab/validation.ts', 'src/app/api/cab/[...path]/route.ts', 'src/components/cabs/PlacePicker.tsx', 'scripts/check-geoapify-geocoding.mjs', 'scripts/check-geoapify-stage2.mjs', 'scripts/check-cab-release-environment.mjs', 'scripts/check-cab-premium-browser.mjs', 'scripts/check-customer-cab-journeys.mjs'];
const suites = persistence ? [['persistence-rerun', ['scripts/check-cab-persistence.mjs']]] : regressions ? [
  ['geoapify-api', ['scripts/check-geoapify-api.mjs']],
  ['geoapify-mysql-journeys', ['scripts/check-customer-cab-journeys.mjs', '--geoapify']],
  ...['check-cab-persistence.mjs', 'check-cab-lead-inbox.mjs', 'check-staff-cab-enquiries.mjs', 'check-whatsapp-conversion.mjs'].map(name => [name, ['scripts/' + name]]),
] : geo ? [] : [
  ['focused-lint', ['node_modules/eslint/bin/eslint.js', ...focused]],
  ['repository-lint', ['node_modules/eslint/bin/eslint.js']],
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
  ...['check-geoapify-geocoding.mjs', 'check-cab-tiles.mjs', 'check-mapbox-stabilisation.mjs', 'check-mapbox-geocoding.mjs', 'check-cab-location-state.mjs', 'check-cab-planner-validation.mjs', 'check-cab-enhancements.mjs', 'check-customer-auth.mjs', 'check-phase2-security.mjs', 'check-phase3-operations.mjs'].map(name => [name, ['scripts/' + name]]),
  ['cab-unit', ['scripts/check-cab-system.mjs', '--unit-only']],
];
// No environment files are changed; builds use process-only synthetic credentials.
if (quality) suites.splice(3);
if (!regressions && !quality) suites.push(['production-build', ['node_modules/next/dist/bin/next', 'build', '--webpack']]);
const results = [];
for (const [name, args] of suites) {
  const result = await new Promise(resolve => {
    const child = spawn(process.execPath, args, { windowsHide: true, env: { ...env, NODE_ENV: name === 'production-build' ? 'production' : 'development', CAB_STORAGE_MODE: name === 'production-build' ? 'mysql' : 'memory' } });
    let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    child.on('exit', exit => resolve({ exit, output })); child.on('error', () => resolve({ exit: -1, output: 'PROCESS_ERROR' }));
  });
  await fs.writeFile(`${folder}/${name}.log`, result.output);
  results.push({ name, exit: result.exit, passed: result.exit === 0 }); console.log(JSON.stringify(results.at(-1)));
  await fs.writeFile(`${folder}/checks.json`, JSON.stringify({ node: process.version, geocoding: geo ? 'geoapify' : 'mapbox', syntheticCredentials: true, results }, null, 2));
  if (name === 'production-build' && result.exit === 0) {
    let files = 0, exposed = false;
    async function scan(dir) { for (const entry of await fs.readdir(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) await scan(file); else if (file.endsWith('.js')) { files++; const body = await fs.readFile(file, 'utf8'); exposed ||= body.includes(env.CAB_GEOAPIFY_SERVER_KEY) || body.includes('CAB_GEOAPIFY_SERVER_KEY'); } } }
    await scan('.next/static'); await fs.writeFile(`${folder}/client-secret-scan.json`, JSON.stringify({ files, serverCredentialExposed: exposed }, null, 2));
    if (exposed) throw Error('Server credential boundary failed');
  }
}
if (results.some(result => !result.passed)) process.exitCode = 1;
