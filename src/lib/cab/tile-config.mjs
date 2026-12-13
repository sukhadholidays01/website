// Browser-safe configuration: accepts PUBLIC tile credentials only, never server secrets.
// One build-time selector; absent means the existing Mapbox provider.
/** @param {{ provider?: string, mapboxToken?: string, geoapifyKey?: string }} [config] */
export function cabTileConfig({ provider, mapboxToken = '', geoapifyKey = '' } = {}) {
  const selected = provider === undefined ? 'mapbox' : provider;
  const base = { provider: selected, url: '', attribution: '', tileSize: 256, zoomOffset: 0,
    /** @type {'strict-origin' | 'strict-origin-when-cross-origin'} */
    referrerPolicy: 'strict-origin', error: '' };
  if (!['mapbox', 'geoapify'].includes(selected)) return { ...base, error: 'Map unavailable: the tile provider is not configured correctly. Your journey details remain available.' };
  if (selected === 'geoapify') {
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(geoapifyKey)) return { ...base, error: 'Map unavailable: Geoapify browser tiles are not configured. Your journey details remain available.' };
    return { ...base,
      url: `https://maps.geoapify.com/v1/tile/osm-carto/{z}/{x}/{y}.png?apiKey=${encodeURIComponent(geoapifyKey)}`,
      attribution: 'Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a> | &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' };
  }
  if (!/^pk\.[A-Za-z0-9._-]+$/.test(mapboxToken)) return { ...base, error: 'Map unavailable: Mapbox browser tiles are not configured. Your journey details remain available.' };
  return { ...base, tileSize: 512, zoomOffset: -1, referrerPolicy: 'strict-origin-when-cross-origin',
    url: `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/512/{z}/{x}/{y}?access_token=${encodeURIComponent(mapboxToken)}`,
    attribution: '&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> <a href="https://www.mapbox.com/map-feedback/">Improve this map</a>' };
}
