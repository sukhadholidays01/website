"use client";
import { useEffect, useRef, useState } from "react";
import type { CabPlace, CabRoute } from "@/lib/cab/types";
import { cabTileConfig } from "@/lib/cab/tile-config.mjs";
import "leaflet/dist/leaflet.css";
import "./cab-map.css";
// Keep the existing provider wordmark in the bundle; no separately deployed public asset.
const mapboxWordmark = "data:image/svg+xml," + encodeURIComponent("<svg width='88' height='23' viewBox='0 0 88 23' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' fill-rule='evenodd'> <defs> <path id='logo' d='M11.5 2.25c5.105 0 9.25 4.145 9.25 9.25s-4.145 9.25-9.25 9.25-9.25-4.145-9.25-9.25 4.145-9.25 9.25-9.25zM6.997 15.983c-.051-.338-.828-5.802 2.233-8.873a4.395 4.395 0 013.13-1.28c1.27 0 2.49.51 3.39 1.42.91.9 1.42 2.12 1.42 3.39 0 1.18-.449 2.301-1.28 3.13C12.72 16.93 7 16 7 16l-.003-.017zM15.3 10.5l-2 .8-.8 2-.8-2-2-.8 2-.8.8-2 .8 2 2 .8z'/> <path id='text' d='M50.63 8c.13 0 .23.1.23.23V9c.7-.76 1.7-1.18 2.73-1.18 2.17 0 3.95 1.85 3.95 4.17s-1.77 4.19-3.94 4.19c-1.04 0-2.03-.43-2.74-1.18v3.77c0 .13-.1.23-.23.23h-1.4c-.13 0-.23-.1-.23-.23V8.23c0-.12.1-.23.23-.23h1.4zm-3.86.01c.01 0 .01 0 .01-.01.13 0 .22.1.22.22v7.55c0 .12-.1.23-.23.23h-1.4c-.13 0-.23-.1-.23-.23V15c-.7.76-1.69 1.19-2.73 1.19-2.17 0-3.94-1.87-3.94-4.19 0-2.32 1.77-4.19 3.94-4.19 1.03 0 2.02.43 2.73 1.18v-.75c0-.12.1-.23.23-.23h1.4zm26.375-.19a4.24 4.24 0 00-4.16 3.29c-.13.59-.13 1.19 0 1.77a4.233 4.233 0 004.17 3.3c2.35 0 4.26-1.87 4.26-4.19 0-2.32-1.9-4.17-4.27-4.17zM60.63 5c.13 0 .23.1.23.23v3.76c.7-.76 1.7-1.18 2.73-1.18 1.88 0 3.45 1.4 3.84 3.28.13.59.13 1.2 0 1.8-.39 1.88-1.96 3.29-3.84 3.29-1.03 0-2.02-.43-2.73-1.18v.77c0 .12-.1.23-.23.23h-1.4c-.13 0-.23-.1-.23-.23V5.23c0-.12.1-.23.23-.23h1.4zm-34 11h-1.4c-.13 0-.23-.11-.23-.23V8.22c.01-.13.1-.22.23-.22h1.4c.13 0 .22.11.23.22v.68c.5-.68 1.3-1.09 2.16-1.1h.03c1.09 0 2.09.6 2.6 1.55.45-.95 1.4-1.55 2.44-1.56 1.62 0 2.93 1.25 2.9 2.78l.03 5.2c0 .13-.1.23-.23.23h-1.41c-.13 0-.23-.11-.23-.23v-4.59c0-.98-.74-1.71-1.62-1.71-.8 0-1.46.7-1.59 1.62l.01 4.68c0 .13-.11.23-.23.23h-1.41c-.13 0-.23-.11-.23-.23v-4.59c0-.98-.74-1.71-1.62-1.71-.85 0-1.54.79-1.6 1.8v4.5c0 .13-.1.23-.23.23zm53.615 0h-1.61c-.04 0-.08-.01-.12-.03-.09-.06-.13-.19-.06-.28l2.43-3.71-2.39-3.65a.213.213 0 01-.03-.12c0-.12.09-.21.21-.21h1.61c.13 0 .24.06.3.17l1.41 2.37 1.4-2.37a.34.34 0 01.3-.17h1.6c.04 0 .08.01.12.03.09.06.13.19.06.28l-2.37 3.65 2.43 3.7c0 .05.01.09.01.13 0 .12-.09.21-.21.21h-1.61c-.13 0-.24-.06-.3-.17l-1.44-2.42-1.44 2.42a.34.34 0 01-.3.17zm-7.12-1.49c-1.33 0-2.42-1.12-2.42-2.51 0-1.39 1.08-2.52 2.42-2.52 1.33 0 2.42 1.12 2.42 2.51 0 1.39-1.08 2.51-2.42 2.52zm-19.865 0c-1.32 0-2.39-1.11-2.42-2.48v-.07c.02-1.38 1.09-2.49 2.4-2.49 1.32 0 2.41 1.12 2.41 2.51 0 1.39-1.07 2.52-2.39 2.53zm-8.11-2.48c-.01 1.37-1.09 2.47-2.41 2.47s-2.42-1.12-2.42-2.51c0-1.39 1.08-2.52 2.4-2.52 1.33 0 2.39 1.11 2.41 2.48l.02.08zm18.12 2.47c-1.32 0-2.39-1.11-2.41-2.48v-.06c.02-1.38 1.09-2.48 2.41-2.48s2.42 1.12 2.42 2.51c0 1.39-1.09 2.51-2.42 2.51z'/> </defs> <mask id='clip'> <rect x='0' y='0' width='100%' height='100%' fill='white'/> <use xlink:href='#logo'/> <use xlink:href='#text'/> </mask> <g id='outline' opacity='0.3' stroke='#000' stroke-width='3'> <circle mask='url(#clip)' cx='11.5' cy='11.5' r='9.25'/> <use xlink:href='#text' mask='url(#clip)'/> </g> <g id='fill' opacity='0.9' fill='#fff'> <use xlink:href='#logo'/> <use xlink:href='#text'/> </g> </svg>");
export function CabMap({
  origin,
  destination,
  route,
  driver,
  stops = [],
  focusPlace,
  onConfirmPin,
}: {
  origin: CabPlace;
  destination: CabPlace;
  route?: CabRoute | null;
  driver?: { lat: number; lon: number; at: string } | null;
  stops?: CabPlace[];
  focusPlace?: CabPlace;
  onConfirmPin?: (target: "origin" | "destination", coordinates: { lat: number; lon: number }) => Promise<void>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState<"origin" | "destination" | null>(null);
  const [draft, setDraft] = useState<{ lat: number; lon: number }>();
  const [savingPin, setSavingPin] = useState(false);
  const pinMarker = useRef<import("leaflet").Marker | null>(null);
  const tileDefinition = JSON.stringify(cabTileConfig({ provider: process.env.NEXT_PUBLIC_CAB_TILE_PROVIDER, mapboxToken: process.env.NEXT_PUBLIC_CAB_MAPBOX_TOKEN, geoapifyKey: process.env.NEXT_PUBLIC_CAB_GEOAPIFY_KEY }));
  const instance = useRef<import("leaflet").Map | null>(null);
  const driverMarker = useRef<import("leaflet").CircleMarker | null>(null);
  const latestDriver = useRef(driver);
  const mapDefinition = JSON.stringify({ origin, destination, route, stops, focusPlace, editing });
  const validPin = (p: { lat: number; lon: number }) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.lat >= 6 && p.lat <= 38 && p.lon >= 68 && p.lon <= 98;
  function moveDraft(p: { lat: number; lon: number }) { setDraft(p); if (validPin(p)) pinMarker.current?.setLatLng([p.lat, p.lon]); }
  const recenter = () => {
    const points: [number, number][] = [[origin.lat, origin.lon], [destination.lat, destination.lon]];
    points.push(...stops.map((place): [number, number] => [place.lat, place.lon]));
    if (route?.source !== "demo") points.push(...(route?.geometry || []).map(([lon, lat]): [number, number] => [lat, lon]));
    if (driver) points.push([driver.lat, driver.lon]);
    instance.current?.fitBounds(points, { padding: [35, 35], maxZoom: 14, animate: false });
  };
  useEffect(() => {
    latestDriver.current = driver;
    if (!ready || !instance.current) return;
    void import("leaflet").then(L => {
      if (!instance.current) return;
      driverMarker.current?.remove(); driverMarker.current = null;
      if (driver) driverMarker.current = L.circleMarker([driver.lat, driver.lon], { radius: 10, color: "#fff", weight: 3, fillColor: "#0b3766", fillOpacity: 1 }).addTo(instance.current).bindTooltip("Assigned driver · last received GPS position");
    });
  }, [driver, ready]);
  useEffect(() => {
    const { origin, destination, route, stops, editing } = JSON.parse(mapDefinition) as { origin: CabPlace; destination: CabPlace; route?: CabRoute | null; stops: CabPlace[]; focusPlace?: CabPlace; editing: "origin" | "destination" | null };
    const tiles = JSON.parse(tileDefinition) as ReturnType<typeof cabTileConfig>;
    const mapbox = tiles.provider === "mapbox";
    let disposed = false;
    let map: import("leaflet").Map | undefined;
    void import("leaflet")
      .then((L) => {
        if (disposed || !container.current) return;
        setError("");
        map = L.map(container.current, { scrollWheelZoom: false, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false });
        instance.current = map;
        const location = latestDriver.current;
        if (location) driverMarker.current = L.circleMarker([location.lat, location.lon], { radius: 10, color: "#fff", weight: 3, fillColor: "#0b3766", fillOpacity: 1 }).addTo(map).bindTooltip("Assigned driver · last received GPS position");
        if (tiles.error) setError(tiles.error);
        else L.tileLayer(tiles.url, {
          maxZoom: 19, tileSize: tiles.tileSize, zoomOffset: tiles.zoomOffset,
          referrerPolicy: tiles.referrerPolicy as "strict-origin" | "strict-origin-when-cross-origin", attribution: tiles.attribution,
        }).on("tileerror", () => setError("Map tiles are unavailable. Your journey details remain available. Please retry later.")).addTo(map);
        if (mapbox && !tiles.error) {
          const logo = new L.Control({ position: "bottomleft" });
          logo.onAdd = () => {
            const element = L.DomUtil.create("div", "cb-mapbox-wordmark");
            element.innerHTML = '<a href="https://www.mapbox.com/" aria-label="Mapbox"><img src="' + mapboxWordmark + '" alt="Mapbox" width="88" height="23"></a>';
            L.DomEvent.disableClickPropagation(element);
            return element;
          };
          logo.addTo(map);
        }
        const start: L.LatLngTuple = [origin.lat, origin.lon],
          end: L.LatLngTuple = [destination.lat, destination.lon];
        const pickupLabel = document.createElement("span");
        pickupLabel.textContent = "Pickup: " + origin.label;
        const dropLabel = document.createElement("span");
        dropLabel.textContent = "Drop: " + destination.label;
        const journeyIcon = (drop: boolean) => L.divIcon({ className: "cb-journey-marker" + (drop ? " is-drop" : ""), html: '<span>' + (drop ? 'B' : 'A') + '</span>', iconSize: [32, 32], iconAnchor: [16, 16] });
        L.marker(start, { icon: journeyIcon(false), title: "A - Pickup: " + origin.label, alt: "Pickup location" }).addTo(map).bindTooltip(pickupLabel, { permanent: true, direction: "top", offset: [0, -18], className: "cb-marker-label" });
        L.marker(end, { icon: journeyIcon(true), title: "B - Drop-off: " + destination.label, alt: "Drop-off location" }).addTo(map).bindTooltip(dropLabel, { permanent: true, direction: "bottom", offset: [0, 18], className: "cb-marker-label" });
        stops.forEach((place, index) => {
          const label = document.createElement("span");
          label.textContent = `Stop ${index + 1}: ${place.label}`;
          L.circleMarker([place.lat, place.lon], { radius: 7, color: "#fff", weight: 3, fillColor: "#15364b", fillOpacity: 1 }).addTo(map!).bindTooltip(label);
        });
        if (route?.source !== "demo" && route?.geometry.length) {
          const line = L.polyline(
            route.geometry.map(([lon, lat]): L.LatLngTuple => [lat, lon]),
            { color: "#087f8c", weight: 5, opacity: 0.85 },
          ).addTo(map);
          map.fitBounds(line.getBounds(), { padding: [30, 30], maxZoom: 14, animate: false });
        } else
          map.fitBounds(L.latLngBounds([start, ...stops.map((place): L.LatLngTuple => [place.lat, place.lon]), end]), {
            padding: [35, 35],
            maxZoom: 12,
            animate: false,
          });
        if (editing) {
          const place = editing === "origin" ? origin : destination;
          const marker = L.marker([place.lat, place.lon], { draggable: true, icon: L.divIcon({ className: "cb-confirm-pin", html: '<span aria-hidden="true">●</span>', iconSize: [36, 36], iconAnchor: [18, 18] }) }).addTo(map).bindTooltip("Drag to your entrance");
          pinMarker.current = marker;
          marker.on("dragend", () => { const point = marker.getLatLng(); setDraft({ lat: point.lat, lon: point.lng }); });
          map.on("click", event => { marker.setLatLng(event.latlng); setDraft({ lat: event.latlng.lat, lon: event.latlng.lng }); });
          map.setView([place.lat, place.lon], 17, { animate: false });
        }
        const resize = new ResizeObserver(() => {
          if (disposed || !map) return;
          map.invalidateSize();
          if (!editing) {
            const points: L.LatLngTuple[] = [start, ...stops.map((place): L.LatLngTuple => [place.lat, place.lon]), end];
            if (route?.source !== "demo") points.push(...(route?.geometry || []).map(([lon, lat]): L.LatLngTuple => [lat, lon]));
            map.fitBounds(L.latLngBounds(points), { padding: [35, 35], maxZoom: 14, animate: false });
          }
        });
        setReady(true);
        resize.observe(container.current);
        map.on("unload", () => resize.disconnect());
      })
      .catch(() =>
        setError(
          "Map could not load. Your journey details remain available below.",
        ),
      );
    return () => {
      disposed = true;
      map?.stop();
      map?.remove();
      instance.current = null;
      driverMarker.current = null;
      pinMarker.current = null;
    };
  }, [mapDefinition, tileDefinition]);
  return (
    <div className="cb-map-wrap">
      <div className="cb-map-toolbar"><span>{error ? "Map unavailable" : ready ? driver ? "Trip map" : "Route preview · not live tracking" : "Loading map…"}</span><button type="button" className="cb-btn" onClick={recenter} disabled={!ready}>Recenter</button></div>
      <div
        className="cb-map"
        ref={container}
        role="region"
        aria-label={`Map from ${origin.label} to ${destination.label}`}
      />
      {error && <p role="status">{error}</p>}
      {onConfirmPin && <div className="cb-pin-controls">
        <p className="cb-note">A: Pickup / B: Drop-off. Adjust the pins to your entrance if needed.</p>
        <div className="cb-actions">{(["origin", "destination"] as const).map(target => <button key={target} type="button" className="cb-btn" disabled={savingPin} onClick={() => { setError(""); setEditing(target); const place = target === "origin" ? origin : destination; moveDraft({ lat: place.lat, lon: place.lon }); }}>{target === "origin" ? "Adjust pickup pin" : "Adjust drop pin"}</button>)}</div>
        {editing && draft && <fieldset disabled={savingPin}><legend>{editing === "origin" ? "Pickup" : "Drop"}: {editing === "origin" ? origin.label : destination.label}</legend>
          <p className="cb-note">Drag the marker or tap your entrance, then confirm. We’ll look up the address for your chosen point. If unavailable, add entrance instructions.</p>
          <details><summary>Adjust coordinates manually</summary><div className="cb-fields"><label>Pin latitude<input type="number" step="any" min="6" max="38" value={Number.isFinite(draft.lat) ? draft.lat : ""} onChange={event => moveDraft({ ...draft, lat: event.target.value === "" ? NaN : Number(event.target.value) })} /></label><label>Pin longitude<input type="number" step="any" min="68" max="98" value={Number.isFinite(draft.lon) ? draft.lon : ""} onChange={event => moveDraft({ ...draft, lon: event.target.value === "" ? NaN : Number(event.target.value) })} /></label></div></details>
          <div className="cb-actions"><button type="button" className="cb-btn cb-primary" disabled={!validPin(draft)} onClick={async () => { setSavingPin(true); setError(""); try { await onConfirmPin(editing, draft); setEditing(null); } catch { setError("Could not confirm this pin. Retry or keep the selected location and enter your exact address."); } finally { setSavingPin(false); } }}>{savingPin ? "Confirming pin…" : "Confirm this pin"}</button><button type="button" className="cb-btn" onClick={() => setEditing(null)}>Cancel pin adjustment</button></div>
        </fieldset>}
      </div>}
      <p className="cb-map-credit">
        {route?.source === "geoapify" && <><a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Routing by Geoapify</a> · </>}
        {route?.source !== "demo" && route?.geometry.length ? "Road route estimate" : "Selected locations · road route not shown"}
        {route?.source === "demo" ? " · development estimate" : ""} · Map data:{" "}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          OpenStreetMap contributors
        </a>{" "}
        ·{" "}
        <a
          href="https://www.openstreetmap.org/fixthemap"
          target="_blank"
          rel="noreferrer"
        >
          Report a map issue
        </a>
      </p>
    </div>
  );
}
