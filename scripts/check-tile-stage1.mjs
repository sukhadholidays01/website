import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
// Repository verification only. Public provider tokens below are synthetic fixtures.
const geo = process.argv.includes('--geoapify');
const folder = `artifacts/geoapify-stage1/${geo ? 'geoapify' : 'mapbox'}`;
await fs.mkdir(folder, { recursive: true });
const env = { ...process.env, NODE_ENV:'production', CAB_STORAGE_MODE:'mysql', NEXT_PUBLIC_CAB_MAPBOX_TOKEN:'pk.synthetic-tile-browser-test', NEXT_PUBLIC_CAB_GEOAPIFY_KEY:'synthetic-geoapify-browser-test', CAB_GEOAPIFY_SERVER_KEY:'stage1-unused-server-secret-sentinel', CAB_GEOCODING_PROVIDER:'mapbox', CAB_ROUTING_PROVIDER:'mapbox' };
// Do not load any environment file or retrieve provider credentials.
if (geo) env.NEXT_PUBLIC_CAB_TILE_PROVIDER = 'geoapify'; else delete env.NEXT_PUBLIC_CAB_TILE_PROVIDER;
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'Path';
env[pathKey] = path.dirname(process.execPath) + path.delimiter + env[pathKey];
const focused = ['next.config.ts','src/lib/cab/tile-config.mjs','src/components/cabs/CabMap.tsx','src/components/cabs/CabBookingFlow.tsx','scripts/check-cab-release-environment.mjs','scripts/check-cab-tiles.mjs','scripts/check-tile-stage1.mjs','scripts/check-cab-premium-browser.mjs'];
const suites = geo ? [] : [
  ['focused-lint',['node_modules/eslint/bin/eslint.js',...focused]],
  ['repository-lint',['node_modules/eslint/bin/eslint.js']],
  ['typecheck',['node_modules/typescript/bin/tsc','--noEmit']],
  ...['check-cab-tiles.mjs','check-mapbox-stabilisation.mjs','check-mapbox-geocoding.mjs','check-cab-location-state.mjs','check-cab-planner-validation.mjs','check-cab-enhancements.mjs','check-customer-auth.mjs','check-phase2-security.mjs','check-phase3-operations.mjs'].map(name=>[name,['scripts/'+name]]),
  ['cab-unit',['scripts/check-cab-system.mjs','--unit-only']],
];
suites.push(['production-build',['node_modules/next/dist/bin/next','build','--webpack']]);
const results = [];
for (const [name,args] of suites) {
  const result = await new Promise(resolve=>{
    const child=spawn(process.execPath,args,{windowsHide:true,env:{...env,NODE_ENV:name==='production-build'?'production':'development'}});
    let output='';child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{output+=chunk;});
    child.on('exit',exit=>resolve({exit,output}));child.on('error',()=>resolve({exit:-1,output:'PROCESS_ERROR'}));
  });
  await fs.writeFile(`${folder}/${name}.log`,result.output);
  results.push({name,exit:result.exit,passed:result.exit===0});console.log(JSON.stringify(results.at(-1)));
  await fs.writeFile(`${folder}/checks.json`,JSON.stringify({node:process.version,provider:geo?'geoapify':'mapbox-default',syntheticPublicCredentials:true,results},null,2));
  if(name==='production-build' && result.exit===0) {
    let files=0,secretFound=false;
    async function scan(dir) { for(const entry of await fs.readdir(dir,{withFileTypes:true})) { const file=path.join(dir,entry.name); if(entry.isDirectory()) await scan(file); else if(file.endsWith('.js')) { files++;const body=await fs.readFile(file,'utf8');secretFound ||= body.includes(env.CAB_GEOAPIFY_SERVER_KEY) || body.includes('CAB_GEOAPIFY_SERVER_KEY'); } } }
    await scan('.next/static');
    await fs.writeFile(`${folder}/client-secret-scan.json`,JSON.stringify({files,serverCredentialExposed:secretFound},null,2));
    if(secretFound) throw Error('Server credential boundary failed');
  }
}
if(results.some(result=>!result.passed))process.exitCode=1;
