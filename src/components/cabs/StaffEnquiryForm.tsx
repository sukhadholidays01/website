"use client";
import { useEffect, useRef, useState } from "react";
import { PlacePicker } from "./PlacePicker";
import { cabApi } from "@/lib/cab/client";
import { staffEnquirySchema, whatsAppConversionSchema, enquirySources } from "@/lib/cab/staff-enquiry";
import { tripLabels, type CabJourney, type CabPlace } from "@/lib/cab/types";
import type { CabCatalogue } from "@/lib/cab/models";

const emptyPlace = (): CabPlace => ({ id: "", label: "", city: "", lat: 0, lon: 0 });
export type WhatsAppConversion = { id: string; customer: string; phone: string; email: string; messages: { at: string; type: string; text: string }[] };
export function StaffEnquiryForm({ onClose, onCreated, conversion }: { onClose: () => void; onCreated: (id: string) => void; conversion?: WhatsAppConversion }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [catalogue, setCatalogue] = useState<CabCatalogue>();
  const [journey, setJourney] = useState<Partial<CabJourney>>({ tripType: "one-way", airportDirection: "pickup", passengers: 1, origin: emptyPlace(), destination: emptyPlace() });
  const [stops, setStops] = useState([{ place: emptyPlace(), overnight: false, notes: "" }]);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [requestKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const panel = dialog.current;
    panel?.showModal();
    const abort = new AbortController();
    void cabApi<CabCatalogue>("catalogue", { signal: abort.signal }).then(data => {
      if (!abort.signal.aborted) { setCatalogue(data); setJourney(j => ({ ...j, tripType: data.enabledTripTypes.includes("one-way") ? "one-way" : data.enabledTripTypes[0] })); }
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => { abort.abort(); if (panel?.open) panel.close(); previous?.focus(); };
  }, []);
  const update = (patch: Partial<CabJourney>) => setJourney(j => ({ ...j, ...patch }));
  const route = catalogue?.routes.find(r => r.id === journey.routeId);
  const packages = journey.vehicle ? route?.fares[journey.vehicle]?.hourlyPackages || [] : [];
  return <dialog ref={dialog} className="cb-staff-enquiry" aria-labelledby="staff-enquiry-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
    <header><div><h2 id="staff-enquiry-title">{conversion ? "Convert WhatsApp enquiry" : "Add cab enquiry"}</h2><p>Save a request for review. Availability and quotation remain pending.</p></div><button type="button" className="cb-btn" disabled={busy} onClick={onClose}>Close</button></header>
    {conversion && <details open><summary>Original WhatsApp enquiry: {conversion.id}</summary><p>{conversion.phone} / {conversion.email || "Email not provided"}</p>{conversion.messages.map((message,i) => <article key={i}><small>{new Date(message.at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST / {message.type}</small><p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{message.text || "No text stored for this message."}</p></article>)}{!conversion.messages.length && <p>No stored messages available.</p>}</details>}
    <form onSubmit={async e => {
      e.preventDefault(); setError("");
      if (Object.values(pending).some(Boolean)) { setError("Select a location result before saving."); return; }
      const form = new FormData(e.currentTarget);
      const payload = { requestKey, ...(!conversion ? { source: form.get("source") } : {}), customer: { name: form.get("name"), phone: form.get("phone"), email: form.get("email"), notes: form.get("requirements") }, internalNote: form.get("internalNote"), journey: { ...journey, ...(journey.tripType === "multi-day" ? { itinerary: { stops, requirements: String(form.get("itineraryNotes") || "") } } : {}) } };
      const parsed = (conversion ? whatsAppConversionSchema : staffEnquirySchema).safeParse(payload);
      if (!parsed.success) { setError([...new Set(parsed.error.issues.map(i => i.path[1] === "origin" ? "Select a pickup location" : i.path[1] === "destination" ? "Select a destination" : i.path[1] === "itinerary" ? "Select every itinerary destination and check the itinerary details" : `${i.path.join(" ")}: ${i.message}`))].slice(0, 4).join(". ")); return; }
      setBusy(true);
      try { const result = await cabApi<{ id: string }>(conversion ? "admin/operations-enquiries/" + encodeURIComponent(conversion.id) + "/convert" : "admin/staff-enquiries", { method: "POST", body: parsed.data }); onCreated(result.id); }
      catch (e) { setError((e as Error).message + " If the save may have succeeded, retry without changing details or search the inbox before starting a new enquiry."); }
      finally { setBusy(false); }
    }}>
      <fieldset disabled={busy}>
        <legend>Customer &amp; source</legend><div className="cb-fields">
          <label>Customer name<input name="name" required minLength={2} maxLength={100} autoComplete="name" defaultValue={conversion?.customer === "WhatsApp customer" ? "" : conversion?.customer}/></label>
          <label>Phone<input name="phone" type="tel" required maxLength={30} autoComplete="tel" defaultValue={conversion?.phone}/></label>
          <label>Email (optional)<input name="email" type="email" maxLength={150} autoComplete="email" defaultValue={conversion?.email}/></label>
          {conversion ? <p>Source: WhatsApp</p> : <label>Enquiry source<select name="source" required defaultValue=""><option value="" disabled>Select source</option>{Object.entries(enquirySources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
        </div>
        <h3>Journey</h3><div className="cb-fields">
          <label>Journey type<select value={journey.tripType || ""} onChange={e => { setPending({}); update({ tripType: e.target.value as CabJourney["tripType"], routeId: undefined, packageId: undefined, durationHours: undefined, returnAt: undefined, origin: emptyPlace(), destination: emptyPlace() }); }}>{catalogue?.enabledTripTypes.map(type => <option key={type} value={type}>{tripLabels[type]}</option>)}</select></label>
          {journey.tripType === "airport" && <label>Airport transfer<select value={journey.airportDirection} onChange={e => update({ airportDirection: e.target.value as "pickup" | "drop", origin: emptyPlace(), destination: emptyPlace() })}><option value="pickup">From airport</option><option value="drop">To airport</option></select></label>}
          <PlacePicker label="Pickup location" value={journey.origin!} airport={journey.tripType === "airport" && journey.airportDirection === "pickup"} onChange={origin => update({ origin })} onPendingChange={value => setPending(p => ({ ...p, origin: value }))}/>
          <PlacePicker label="Destination" value={journey.destination!} airport={journey.tripType === "airport" && journey.airportDirection === "drop"} onChange={destination => update({ destination })} onPendingChange={value => setPending(p => ({ ...p, destination: value }))}/>
          <label>Pickup date &amp; time (IST)<input type="datetime-local" required value={journey.departure || ""} onChange={e => update({ departure: e.target.value })}/></label>
          {(["round-trip", "multi-day"].includes(journey.tripType || "")) && <label>Return / end (IST)<input type="datetime-local" required value={journey.returnAt || ""} onChange={e => update({ returnAt: e.target.value })}/></label>}
          <label>Passengers<input type="number" required min={1} max={30} value={journey.passengers} onChange={e => update({ passengers: Number(e.target.value) })}/></label>
          <label>Vehicle preference (required for estimate)<select required value={journey.vehicle || ""} onChange={e => update({ vehicle: e.target.value as CabJourney["vehicle"], packageId: undefined, durationHours: undefined })}><option value="">Select category</option>{catalogue?.vehicles.map(v => <option key={v.category} value={v.category}>{catalogue.categories.find(c => c.id === v.category)?.name || v.category} / up to {v.seats} passengers</option>)}</select></label>
          {journey.tripType === "local" && <><label>Configured local route<select required value={journey.routeId || ""} onChange={e => { const selected = catalogue?.routes.find(r => r.id === e.target.value); update({ routeId: selected?.id, origin: selected?.origin || emptyPlace(), destination: selected?.destination || emptyPlace(), packageId: undefined, durationHours: undefined }); }}><option value="">Select route</option>{catalogue?.routes.filter(r => r.tripTypes.includes("local")).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label><label>Hourly package<select required value={journey.packageId || ""} onChange={e => { const selected = packages.find(p => p.id === e.target.value); update({ packageId: selected?.id, durationHours: selected?.hours }); }}><option value="">Select configured package</option>{packages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></>}
        </div>
        {journey.tripType === "multi-day" && <section><h3>Itinerary destinations</h3>{stops.map((stop, i) => <div key={i} className="cb-fields"><PlacePicker label={`Itinerary destination ${i + 1}`} value={stop.place} onChange={place => setStops(rows => rows.map((s, index) => index === i ? { ...s, place } : s))} onPendingChange={value => setPending(p => ({ ...p, ['stop' + i]: value }))}/><label className="cb-consent"><input type="checkbox" checked={stop.overnight} onChange={e => setStops(rows => rows.map((s, index) => index === i ? { ...s, overnight: e.target.checked } : s))}/>Overnight stay</label></div>)}<button type="button" className="cb-btn" disabled={stops.length >= 12} onClick={() => setStops(rows => [...rows, { place: emptyPlace(), overnight: false, notes: "" }])}>Add destination</button>{stops.length > 1 && <button type="button" className="cb-btn" onClick={() => { setPending({}); setStops(rows => rows.slice(0, -1)); }}>Remove last destination</button>}<label>Itinerary details (optional)<textarea name="itineraryNotes" maxLength={1500}/></label></section>}
        <details><summary>Additional details (optional)</summary><div className="cb-fields">
          <label>Exact pickup instructions<input maxLength={400} value={journey.pickupAddress || ""} onChange={e => update({ pickupAddress: e.target.value })}/></label>
          <label>Exact drop instructions<input maxLength={400} value={journey.dropAddress || ""} onChange={e => update({ dropAddress: e.target.value })}/></label>
          <label>Luggage<input maxLength={200} value={journey.luggage || ""} onChange={e => update({ luggage: e.target.value })}/></label>
          {journey.tripType === "airport" && <label>Flight / terminal<input maxLength={20} value={journey.flightNumber || ""} onChange={e => update({ flightNumber: e.target.value })}/></label>}
          <label>Customer requirements<textarea name="requirements" maxLength={1500}/></label>
          <label>Internal staff note<textarea name="internalNote" maxLength={1500}/></label>
        </div></details>
      </fieldset>
      {error && <p role="alert" className="cb-alert">{error}</p>}
      {!catalogue && !error && <p role="status">Loading configured journey options...</p>}
      <footer><button type="submit" className="cb-btn cb-primary" disabled={busy || !catalogue}>{busy ? "Saving enquiry..." : conversion ? "Convert to cab enquiry" : "Save enquiry"}</button></footer>
    </form>
  </dialog>;
}
