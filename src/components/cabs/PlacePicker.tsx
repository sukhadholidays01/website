"use client";
import { useEffect, useId, useRef, useState } from "react";
import { MapPin, Check, Search } from "lucide-react";
import { cabPlaces } from "@/data/cabPlaces";
import { cabApi } from "@/lib/cab/client";
import type { CabPlace } from "@/lib/cab/types";

export function PlacePicker({ label, value, onChange, airport = false, proximity, onPendingChange }: {
  label: string; value: CabPlace; onChange: (value: CabPlace) => void; airport?: boolean;
  proximity?: { lat: number; lon: number }; onPendingChange?: (pending: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [results, setResults] = useState<CabPlace[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [retry, setRetry] = useState(0);
  const suggestions = useId();
  const selected = Boolean(value.id);
  const searchField = useRef<HTMLInputElement>(null);
  const resultList = useRef<HTMLUListElement>(null);
  const revision = useRef(0);
  const proximityLat = proximity?.lat, proximityLon = proximity?.lon;
  useEffect(() => {
    if (!editing || query.trim().length < 3) return;
    const controller = new AbortController();
    const current = ++revision.current;
    const timer = setTimeout(() => {
      setBusy(true); setFailed(false); setMessage("");
      const params = new URLSearchParams({ q: query.trim() });
      if (proximityLat !== undefined && proximityLon !== undefined) params.set("proximity", `${proximityLon},${proximityLat}`);
      void cabApi<{ places: CabPlace[]; externalSearch: boolean }>("places?" + params, { signal: controller.signal })
        .then(data => {
          if (controller.signal.aborted || current !== revision.current) return;
          const matches = data.places.filter(p => airport ? p.airport : !p.airport);
          setResults(matches);
          setMessage(!matches.length ? "No matching address. Try a street or locality, or choose a listed location and adjust its pin." : "");
        })
        .catch(error => {
          if (controller.signal.aborted || current !== revision.current) return;
          setFailed(true); setResults([]);
          setMessage(error instanceof Error && error.message.startsWith("Address search ")
            ? error.message
            : "Address search is unavailable. Retry, or choose a listed location and adjust its pin.");
        })
        .finally(() => { if (!controller.signal.aborted && current === revision.current) setBusy(false); });
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, airport, proximityLat, proximityLon, retry, editing]);
  const listed = cabPlaces.filter(p => airport ? p.airport : !p.airport);
  const local = listed.filter(p => !editing || !query || `${p.label} ${p.city}`.toLowerCase().includes(query.toLowerCase()));
  const options = [...results, ...local.filter(p => !results.some(r => r.id === p.id))].slice(0, 8);
  const visible = options;
  function choose(place: CabPlace) {
    revision.current++; onChange(place); onPendingChange?.(false); setEditing(false);
    setQuery(""); setResults([]); setShowResults(false); setBusy(false); setMessage(""); setFailed(false);
    searchField.current?.setCustomValidity("");
    searchField.current?.focus(); setShowResults(false);
  }
  function dismiss() {
    revision.current++; setShowResults(false); setBusy(false); setEditing(false); setQuery("");
    setMessage(""); setResults([]); setFailed(false); onPendingChange?.(false);
    searchField.current?.setCustomValidity("");
  }
  return <div className="cb-place" data-place-id={value.id} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setShowResults(false);
  }}>
    <label htmlFor={suggestions + "-input"}>{label}</label>
    <div className={`cb-location-control ${editing ? "is-editing" : "is-selected"}`}>
      <MapPin size={20} aria-hidden="true"/>
      <input id={suggestions + "-input"} ref={searchField} role="combobox" aria-label={label} required
        aria-expanded={showResults} aria-controls={suggestions} aria-autocomplete="list" autoComplete="off"
        aria-describedby={message ? suggestions + "-message" : undefined}
        value={editing ? query : selected ? value.label : ""} maxLength={150}
        onFocus={() => setShowResults(true)}
        onChange={event => { event.currentTarget.setCustomValidity("Choose a suggested location or keep the previous selection."); revision.current++; setEditing(true); onPendingChange?.(true); setQuery(event.target.value); setResults([]); setBusy(false); setMessage(""); setFailed(false); setShowResults(true); }}
        onKeyDown={event => {
          if (event.key === "ArrowDown") { event.preventDefault(); setShowResults(true); resultList.current?.querySelector("button")?.focus(); }
          if (event.key === "Escape") { event.preventDefault(); dismiss(); }
          if (event.key === "Enter") { event.preventDefault(); if (editing && query.trim().length >= 3) { setShowResults(true); setRetry(n => n + 1); } }
        }} placeholder={airport ? "Search airport" : "City, street or locality"}/>
      {editing || !selected ? <Search size={17} aria-hidden="true"/> : <Check size={17} className="cb-location-check" aria-label="Selected location"/>}
    </div>
    <ul ref={resultList} id={suggestions} role="listbox" className="cb-location-suggestions" aria-label={label + " suggestions"} aria-busy={busy} hidden={!showResults}
      onKeyDown={event => {
        const buttons = Array.from(resultList.current?.querySelectorAll("button") || []), index = buttons.indexOf(event.target as HTMLButtonElement);
        if (event.key === "ArrowDown") { event.preventDefault(); buttons[Math.min(index + 1, buttons.length - 1)]?.focus(); }
        if (event.key === "ArrowUp") { event.preventDefault(); if (index <= 0) searchField.current?.focus(); else buttons[index - 1]?.focus(); }
        if (event.key === "Escape") { event.preventDefault(); dismiss(); searchField.current?.focus(); setShowResults(false); }
      }}>
      {busy && <li className="cb-search-status" role="status">Searching addresses…</li>}
      {visible.map(place => <li key={place.id} role="presentation"><button type="button" role="option" aria-selected={value.id === place.id} onClick={() => choose(place)}>
        <MapPin size={16} aria-hidden="true"/><span><strong>{place.name || place.label}</strong><small>{place.context || place.city}{place.airport ? " · Airport" : ["address", "secondary_address"].includes(place.featureType || "") ? " · Address" : place.featureType === "street" ? " · Street" : ["locality", "neighborhood"].includes(place.featureType || "") ? " · Locality" : " · Area / city"}</small></span>
      </button></li>)}
      {editing && query.trim().length < 3 && <li className="cb-search-status">Type at least 3 characters to search addresses.</li>}
      {message && <li id={suggestions + "-message"} className="cb-search-status" role="status">{message}</li>}
      {(failed || (message && !busy)) && <li><button type="button" onClick={() => { setRetry(n => n + 1); setShowResults(true); }}>Retry address search</button></li>}
      {editing && <li><button type="button" onClick={dismiss}>{selected ? `Keep ${value.label}` : "Cancel search"}</button></li>}
    </ul>
    {(value.locationV1 || results.some(place => place.locationV1)) && <small>Address data: <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> / <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a></small>}
  </div>;
}
