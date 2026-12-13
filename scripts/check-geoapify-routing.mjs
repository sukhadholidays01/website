import assert from 'node:assert/strict';
import { serverModuleLoader } from './server-module-loader.mjs';
import { checkCabReleaseEnvironment } from './check-cab-release-environment.mjs';
process.env.NODE_ENV = 'development'; process.env.CAB_STORAGE_MODE = 'memory';
process.env.CAB_ROUTING_PROVIDER = 'geoapify'; process.env.CAB_GEOAPIFY_SERVER_KEY = 'stage3-private-sentinel';
process.env.CAB_SESSION_SECRET = 'stage3-synthetic-signing-secret-at-least32';
const a = { id: 'fixture-a', label: 'Synthetic origin', city: 'Noida', lat: 28.63, lon: 77.37 }, b = { id: 'fixture-b', label: 'Synthetic destination', city: 'Delhi', lat: 28.61, lon: 77.2 };
const fixture = () => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { distance: 20012.34, distance_units: 'meters', time: 1801 }, geometry: { type: 'MultiLineString', coordinates: [[[77.37,28.63],[77.36,28.62],[77.28,28.6],[77.2,28.61]]] } }] });
let calls = [], response = () => Response.json(fixture());
globalThis.fetch = async (url, init) => { calls.push({url,init}); return response(url); };
const load = serverModuleLoader(), adapter = load('src/lib/cab/geoapify-routing'), routing = load('src/lib/cab/routing');
assert.equal(adapter.geoapifyWaypoint(a), 'lonlat:77.37,28.63');
assert.equal(routing.routingProvider().name, 'geoapify');
const route = await routing.roadLeg(a,b);
assert.equal(calls.at(-1).url.pathname, '/v1/routing');
assert.equal(calls.at(-1).url.searchParams.get('waypoints'), 'lonlat:77.37,28.63|lonlat:77.2,28.61');
assert.equal(calls.at(-1).url.searchParams.get('mode'), 'drive');
assert.equal(calls.at(-1).url.searchParams.get('units'), 'metric');
assert.equal(calls.at(-1).url.searchParams.get('format'), 'geojson');
assert.equal(calls.at(-1).init.cache, 'no-store'); assert(calls.at(-1).init.signal instanceof AbortSignal);
assert.equal(route.distanceKm,20.01); assert.equal(route.durationMinutes,31);
assert.equal(route.source,'geoapify'); assert.deepEqual(route.geometry,fixture().features[0].geometry.coordinates[0]);
assert(!JSON.stringify(route).includes('stage3-private'));
const before=calls.length; await routing.roadLeg(a,b); assert.equal(calls.length,before+1,'Geoapify completed results are not cached');
let release; response=()=>new Promise(resolve=>{release=resolve;});
const at=calls.length, c1=routing.roadLeg(a,b), c2=routing.roadLeg({...a,id:'another-signed-id'},b);
release(Response.json(fixture())); const results=await Promise.all([c1,c2]); assert.equal(calls.length,at+1); assert.notEqual(results[0],results[1]);
const reject=async(fn,status=503)=>assert.rejects(fn,e=>{assert.equal(e.status,status);assert(!e.message.includes('stage3-private'));assert(!e.message.includes('apiKey='));return true;});
for(const status of [400,401,403,404,500,503]) {response=()=>new Response('private provider detail',{status});await reject(()=>routing.roadLeg(a,b));}
for(const error of [new Error('credential URL apiKey=stage3-private-sentinel'),new DOMException('private URL','TimeoutError')]) {response=()=>{throw error;};await reject(()=>routing.roadLeg(a,b));}
response=()=>new Response('{invalid',{status:200});await reject(()=>routing.roadLeg(a,b));
for(const mutate of [
 body=>{body.features=[];}, body=>{body.features.push(body.features[0]);}, body=>{delete body.features[0].geometry;},
 body=>{body.features[0].geometry.type='LineString';},body=>{body.features[0].geometry.coordinates=[];},
 body=>{body.features[0].geometry.coordinates=[[[77,28]]];},body=>{body.features[0].geometry.coordinates=[[[77,28],[77,28]]];},
 body=>{body.features[0].geometry.coordinates[0][1]=[181,28];},body=>{body.features[0].geometry.coordinates[0][1]=[77,91];},
 body=>{body.features[0].geometry.coordinates[0][1]=['77',28];},body=>{body.features[0].geometry.coordinates.push([[77,28],[78,29]]);},
 body=>{body.features[0].properties.distance=-1;},body=>{body.features[0].properties.time=0;},
 body=>{body.features[0].properties.distance='20000';},body=>{body.features[0].properties.distance_units='Miles';},
 body=>{body.features[0].properties.distance=null;},body=>{body.features[0].properties.time=null;},
 body=>{body.features[0].properties.distance=1e100;},body=>{body.features[0].properties.time=1;},
 body=>{body.features[0].properties.distance=1;},body=>{body.features[0].geometry.coordinates[0]=Array(100001).fill([77,28]);},
]) {response=()=>{const body=fixture();mutate(body);return Response.json(body);};await reject(()=>routing.roadLeg(a,b));}
response=()=>Response.json(fixture());
await reject(()=>routing.roadLeg(a,a),400);await reject(()=>routing.roadLeg({...a,lat:NaN},b),400);await reject(()=>routing.roadLeg({...a,lon:181},b),400);
delete process.env.CAB_GEOAPIFY_SERVER_KEY; process.env.NEXT_PUBLIC_CAB_GEOAPIFY_KEY='browser-must-not-be-used';assert.throws(()=>routing.routingProvider());
process.env.CAB_GEOAPIFY_SERVER_KEY='stage3-private-sentinel';
response=()=>new Response('{}',{status:429,headers:{'retry-after':'2'}});await reject(()=>routing.roadLeg(a,b),429);
const limited=calls.length;await reject(()=>routing.roadLeg(b,a),429);assert.equal(calls.length,limited);
const now=Date.now;Date.now=()=>now()+3000;response=()=>Response.json(fixture());await routing.roadLeg(a,b);Date.now=now;
process.env.CAB_GEOAPIFY_SERVER_KEY='stage3-new-synthetic-clock-namespace';
// Slow old journey finishing last must remain a separate result, not a shared
// completed-result slot. UI revision guards are additionally exercised in browser.
let oldRelease;response=url=>url.searchParams.get('waypoints').startsWith('lonlat:77.37')?new Promise(resolve=>{oldRelease=resolve;}):Response.json(fixture());
const old=routing.roadLeg(a,b);const latest=await routing.roadLeg(b,a);oldRelease(Response.json(fixture()));await old;assert.equal(latest.source,'geoapify');
// Existing Mapbox and approved explicitly configured OSRM contracts stay intact.
response=()=>Response.json({code:'Ok',routes:[{distance:20012.34,duration:1801,geometry:{coordinates:route.geometry}}]});
process.env.CAB_MAPBOX_TOKEN='sk.synthetic';
for(const provider of ['mapbox','osrm']) {process.env.CAB_ROUTING_PROVIDER=provider;process.env.CAB_OSRM_URL='https://owned-router.example.invalid';const r=await routing.roadLeg(a,b);assert.equal(r.source,provider);assert.equal(r.distanceKm,route.distanceKm);assert.equal(r.durationMinutes,route.durationMinutes);assert.deepEqual(r.geometry,route.geometry);}
delete process.env.CAB_ROUTING_PROVIDER;assert.equal(routing.routingProvider().name,'osrm');delete process.env.CAB_OSRM_URL;assert.equal(routing.routingProvider().name,'demo');
for(const invalid of ['', 'invalid']) {process.env.CAB_ROUTING_PROVIDER=invalid;assert.throws(()=>routing.routingProvider());}
const env={CAB_ROUTING_PROVIDER:'geoapify',CAB_GEOCODING_PROVIDER:'geoapify',CAB_GEOAPIFY_SERVER_KEY:'synthetic',NEXT_PUBLIC_CAB_TILE_PROVIDER:'geoapify',NEXT_PUBLIC_CAB_GEOAPIFY_KEY:'synthetic-browser',CAB_STORAGE_MODE:'mysql',CAB_SITE_ORIGIN:'https://example.invalid',CAB_SESSION_SECRET:'synthetic-release-secret-at-least32',DB_HOST:'fixture',DB_NAME:'fixture',DB_USER:'fixture',DB_PASSWORD:'fixture'};
assert.equal(checkCabReleaseEnvironment(env).ready,true,'All-Geoapify does not require Mapbox credentials');
assert.equal(checkCabReleaseEnvironment({...env,NEXT_PUBLIC_CAB_MAPBOX_TOKEN:'sk.never-public'}).ready,false,'Unused public variables must still never contain a secret');
assert.equal(checkCabReleaseEnvironment({...env,CAB_GEOAPIFY_SERVER_KEY:''}).ready,false);
assert.equal(checkCabReleaseEnvironment({...env,CAB_ROUTING_PROVIDER:'osrm',CAB_OSRM_URL:'https://owned-router.example.invalid'}).ready,true);
assert.equal(checkCabReleaseEnvironment({...env,CAB_ROUTING_PROVIDER:'osrm',CAB_OSRM_URL:'https://router.project-osrm.org'}).ready,false);
console.log('PASS synthetic Geoapify routing: explicit lonlat, GeoJSON geometry, metric/second conversion, failures, missing key, cooldown/retry, active coalescing, no completed cache/fallback, Mapbox/OSRM/default compatibility and selected-provider release guards. No live route-quality claim.');
