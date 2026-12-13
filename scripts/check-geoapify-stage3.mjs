import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import nextEnv from '@next/env';
const geo=process.argv.includes('--geoapify'), local=process.argv.includes('--local-regressions'), quality=process.argv.includes('--quality-only');
const folder=`artifacts/geoapify-stage3/${local?'local-regressions':quality?'quality':geo?'geoapify':'mapbox'}`;
await fs.mkdir(folder,{recursive:true});
const env={...process.env,NODE_ENV:'development',CAB_STORAGE_MODE:'memory',CAB_ROUTING_PROVIDER:geo?'geoapify':'mapbox',CAB_GEOCODING_PROVIDER:geo?'geoapify':'mapbox',NEXT_PUBLIC_CAB_TILE_PROVIDER:geo?'geoapify':'mapbox',NEXT_PUBLIC_CAB_MAPBOX_TOKEN:'pk.synthetic-tile-browser-test',CAB_MAPBOX_TOKEN:'sk.synthetic-mapbox',CAB_MAPBOX_PERMANENT_GEOCODING:'true',NEXT_PUBLIC_CAB_GEOAPIFY_KEY:'synthetic-geoapify-browser-test',CAB_GEOAPIFY_SERVER_KEY:'stage3-private-bundle-sentinel',CAB_SESSION_SECRET:'stage3-synthetic-session-secret-at-least32'};
if(geo){env.CAB_MAPBOX_TOKEN='';env.MAP_BOX_ACCESS_TOKEN='';env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN='';}
if(local){nextEnv.loadEnvConfig(process.cwd(),true,{info(){},error(){}});if(!['localhost','127.0.0.1'].includes(process.env.DB_HOST)||!process.env.DB_NAME?.endsWith('_dev')||process.env.NODE_ENV==='production')throw Error('Only localhost development database permitted');for(const key of ['DB_HOST','DB_PORT','DB_NAME','DB_USER','DB_PASSWORD','DB_SSL','DB_SSL_CA'])if(process.env[key]!==undefined)env[key]=process.env[key];}
const pathKey=Object.keys(env).find(k=>k.toLowerCase()==='path')||'Path';env[pathKey]=path.dirname(process.execPath)+path.delimiter+env[pathKey];
const focused=['next.config.ts','src/lib/cab/geoapify-routing.ts','src/lib/cab/routing.ts','src/lib/cab/types.ts','src/components/cabs/CabMap.tsx','src/components/cabs/CabBookingFlow.tsx','scripts/check-cab-release-environment.mjs','scripts/check-geoapify-routing.mjs','scripts/check-geoapify-routing-api.mjs','scripts/check-geoapify-stage3.mjs','scripts/check-cab-premium-browser.mjs','scripts/check-customer-cab-journeys.mjs'];
const suites=local?[
 ['geoapify-mysql-journeys',['scripts/check-customer-cab-journeys.mjs','--geoapify','--geoapify-routing']],
 ...['check-cab-persistence.mjs','check-cab-lead-inbox.mjs','check-staff-cab-enquiries.mjs','check-whatsapp-conversion.mjs'].map(s=>[s,['scripts/'+s]])
]:geo?[]:[
 ['focused-lint',['node_modules/eslint/bin/eslint.js',...focused]],['repository-lint',['node_modules/eslint/bin/eslint.js']],['typecheck',['node_modules/typescript/bin/tsc','--noEmit']],
 ...['check-geoapify-routing.mjs','check-geoapify-routing-api.mjs','check-geoapify-geocoding.mjs','check-geoapify-api.mjs','check-cab-tiles.mjs','check-mapbox-stabilisation.mjs','check-mapbox-geocoding.mjs','check-cab-location-state.mjs','check-cab-planner-validation.mjs','check-cab-enhancements.mjs','check-customer-auth.mjs','check-phase2-security.mjs','check-phase3-operations.mjs'].map(s=>[s,['scripts/'+s]]),['cab-unit',['scripts/check-cab-system.mjs','--unit-only']]
];
if(quality)suites.splice(3);if(!local&&!quality)suites.push(['production-build',['node_modules/next/dist/bin/next','build','--webpack']]);
const results=[];
for(const [name,args]of suites){const result=await new Promise(resolve=>{const child=spawn(process.execPath,args,{windowsHide:true,env:{...env,NODE_ENV:name==='production-build'?'production':'development',CAB_STORAGE_MODE:name==='production-build'?'mysql':'memory'}});let output='';child.stdout.on('data',c=>{output+=c;});child.stderr.on('data',c=>{output+=c;});child.on('exit',exit=>resolve({exit,output}));child.on('error',()=>resolve({exit:-1,output:'PROCESS_ERROR'}));});await fs.writeFile(`${folder}/${name}.log`,result.output);results.push({name,exit:result.exit,passed:result.exit===0});console.log(JSON.stringify(results.at(-1)));await fs.writeFile(`${folder}/checks.json`,JSON.stringify({node:process.version,syntheticCredentials:true,results},null,2));
 if(name==='production-build'&&result.exit===0){let files=0,exposed=false;async function scan(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isDirectory())await scan(f);else if(f.endsWith('.js')){files++;const s=await fs.readFile(f,'utf8');exposed ||= s.includes(env.CAB_GEOAPIFY_SERVER_KEY)||s.includes('CAB_GEOAPIFY_SERVER_KEY');}}}await scan('.next/static');await fs.writeFile(`${folder}/client-secret-scan.json`,JSON.stringify({files,serverCredentialExposed:exposed},null,2));if(exposed)throw Error('Server secret exposed');}
}
if(results.some(r=>!r.passed))process.exitCode=1;
