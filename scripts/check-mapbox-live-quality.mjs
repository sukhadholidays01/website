import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import { serverModuleLoader } from './server-module-loader.mjs';
// Operator-run read-only provider check. Only permanent results may be retained.
for (const file of ['.env.development', '.env.local']) { try { Object.assign(process.env, dotenv.parse(await fs.readFile(file))); } catch {} }
const adapter = serverModuleLoader()('src/lib/cab/mapbox-geocoding');
const queries = ['Delhi', 'Noida', 'Sector 62, Noida', 'Shahdara, Delhi', 'Civil Lines, Ayodhya', 'Varanasi railway station', 'Indira Gandhi International Airport', 'Sector 62 Noida Uttar Pradesh India'];
const results = [];
for (const query of queries) {
  try {
    const places = await adapter.mapboxForward(query);
    results.push({ query, providerResponded: true, semanticReviewRequired: true, results: places.map(({ label, city, lat, lon, featureType }) => ({ label, city, lat, lon, featureType })) });
  } catch (error) { results.push({ query, providerResponded: false, status: error.status || 503, error: error.status ? error.message : 'Provider unavailable', retryAfterSeconds: error.retryAfterSeconds }); }
}
await fs.mkdir('artifacts/phase1e', { recursive: true });
const report = { at: new Date().toISOString(), product: 'Mapbox Geocoding v6 permanent=true', results, liveQualityVerified: false, note: 'HTTP success alone is not proof of semantic relevance. POI searches require appropriate product coverage and storage rights.' };
await fs.writeFile('artifacts/phase1e/live-search.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (results.some(result => !result.providerResponded)) process.exitCode = 2;
