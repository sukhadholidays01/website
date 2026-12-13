"use client";
import { useRouter } from "next/navigation";
import { useToastFeedback, useToast } from "@/components/notifications/ToastProvider";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import cabHeroPhoto from "../../../public/images/cabs/white-sedan-highway.webp";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  ArrowDownUp,
  Car,
  Clock3,
  MapPin,
  Plane,
  ShieldCheck,
  Route,
  CalendarDays,
  Repeat2,
  Navigation,
} from "lucide-react";
import { cabPlaces } from "@/data/cabPlaces";
import { cabApi } from "@/lib/cab/client";
import {
  cabMoney,
  tripLabels,
  type CabFare,
  type CabJourney,
  type CabRoute,
  type CabTripType,
  type PublicCabBooking,
} from "@/lib/cab/types";
import "./cab-live.css";
import "./cab-planner.css";
import "./cab-experience.css";
import { PlacePicker } from "./PlacePicker";
import Link from "next/link";
import type { CabCatalogue, VehicleOption } from "@/lib/cab/models";
import { journeySchema, customerSchema } from "@/lib/cab/validation";
import { bookingPolicies } from "@/lib/cab/guest-policies";
import { MultiDayItinerary } from "./MultiDayItinerary";
const CabMap = dynamic(() => import("./CabMap").then((m) => m.CabMap), {
  ssr: false,
  loading: () => (
    <div className="cb-map cb-map-loading">Loading route map…</div>
  ),
});
type JourneyDraft = Omit<CabJourney, "vehicle"> & { vehicle: CabJourney["vehicle"] | "" };
const emptyPlace = () => ({ id: "", label: "", city: "", lat: 0, lon: 0 });
const initial: JourneyDraft = {
  tripType: "one-way",
  airportDirection: "pickup",
  origin: emptyPlace(),
  destination: emptyPlace(),
  departure: "",
  returnAt: "",
  passengers: 2,
  vehicle: "",
  pickupAddress: "",
  dropAddress: "",
  flightNumber: "",
};
const journeyModes = {
  "one-way": { icon: Navigation, hint: "City to city" },
  "round-trip": { icon: Repeat2, hint: "Go and return" },
  airport: { icon: Plane, hint: "Arrivals & departures" },
  custom: { icon: Route, hint: "Your own journey" },
  "multi-day": { icon: CalendarDays, hint: "Stops & overnight stays" },
  local: { icon: Clock3, hint: "Hourly packages" },
};
type Quote = {
  journey: CabJourney;
  route: CabRoute | null;
  fare: CabFare;
  routingWarning: string;
  previewRoute?: CabRoute | null;
  previewWarning?: string;
  options: VehicleOption[];
};
function formatError(error: unknown) {
  return error instanceof Error ? error.message : "Please try again.";
}
export function FareDetails({ fare }: { fare: CabFare }) {
  return (
    <div className="cb-fare">
      <div className="cb-fare-heading">
        <span>
          {fare.method === "quote"
            ? "Personal quote"
            : fare.method === "manual"
              ? "Fixed route fare"
              : fare.method === "hybrid"
                ? "Journey estimate"
                : fare.method === "hourly"
                  ? "Hourly package estimate"
                  : "Distance-based estimate"}
        </span>
        <strong>
          {fare.total === null ? "Quotation prepared by our team" : cabMoney(fare.total)}
        </strong>
      </div>
      {fare.lines.map((line, i) => (
        <div className="cb-line" key={i}>
          <span>{line.label}</span>
          <span>{cabMoney(line.amount)}</span>
        </div>
      ))}
      {fare.billableKm !== null && (
        <p className="cb-note">
          {fare.method==='hourly'?`Package includes ${fare.billableKm} km. Actual excess use must be confirmed by operations.`:`Billable distance: ${fare.billableKm} km · ${fare.days} day(s). Days are counted in started 24-hour periods.`}
        </p>
      )}
      <p>
        <b>Includes:</b> {fare.inclusions}
      </p>
      <p>
        <b>Excludes:</b> {fare.exclusions}
      </p>
    </div>
  );
}
export function CabBookingFlow({prefill={}}:{prefill?:Record<string,string>}={}) {
  const router = useRouter();
  const { notify } = useToast();
  const [journey, setJourney] = useState<JourneyDraft>(()=>{
    const place=(value:string)=>cabPlaces.find(p=>p.label.toLowerCase()===value?.toLowerCase()||p.city.toLowerCase()===value?.toLowerCase());
    const date=(value:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value||'')?value:'';
    const passengers=Number(prefill.travellers);
    return {...initial,origin:place(prefill.from)||initial.origin,destination:place(prefill.to)||initial.destination,departure:date(prefill.departure),returnAt:prefill.tripType==='Round trip'?date(prefill.return):'',tripType:prefill.tripType==='Round trip'?'round-trip':'one-way',passengers:Number.isInteger(passengers)&&passengers>=1&&passengers<=6?passengers:initial.passengers};
  });
  const [step, setStep] = useState<"journey" | "ride" | "passenger" | "review">("journey");
  const [mapOpen, setMapOpen] = useState(false);
  const [pendingLocations, setPendingLocations] = useState({ origin: false, destination: false });
  const [quote, setQuote] = useState<Quote>();
  const [selectedLocation, setSelectedLocation] = useState<CabJourney["origin"]>();
  const [searchResult, setSearchResult] = useState<Quote>();
  const [roadPreview, setRoadPreview] = useState<{ route: CabRoute | null; warning: string }>();
  const previewRevision = useRef(0);
  const journeyDrafts = useRef<Partial<Record<CabTripType, JourneyDraft>>>({});
  const [catalogue, setCatalogue] = useState<CabCatalogue>();
  const [catalogueError, setCatalogueError] = useState("");
  const [today, setToday] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    const dateTimer = setTimeout(() => setToday(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())), 0);
    const abort = new AbortController();
    void cabApi<CabCatalogue>("catalogue", { signal: abort.signal })
      .then((data) => {
        setCatalogue(data);
        setJourney((j) =>
          data.enabledTripTypes.includes(j.tripType)
            ? j
            : {
                ...j,
                tripType: data.enabledTripTypes[0],
                origin: emptyPlace(),
                destination: emptyPlace(),
                ...(data.enabledTripTypes[0] === "multi-day" ? { itinerary: { stops: [], requirements: "" } } : {}),
              },
        );
      })
      .catch((e) => {
        if (!abort.signal.aborted) setCatalogueError(e.message);
      });
    return () => { clearTimeout(dateTimer); abort.abort(); };
  }, []);
  const [customer, setCustomer] = useState({
    name: "",
    phone: "",
    email: "",
    notes: "",
  });
  const [consent, setConsent] = useState(false);
  const [privacyConsent,setPrivacyConsent]=useState(false);
  const [busy, setBusy] = useState(false);
  const journeyRevision = useRef(0);
  const previewRequest = useRef<{ input: string; result: Quote; until: number } | undefined>(undefined);
  const [error, setError] = useState("");
  useToastFeedback(error || catalogueError);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<
    { key: string; token: string; payload: string } | undefined
  >(undefined);
  const go = (s: typeof step) => {
    setStep(s);
    setError("");
    window.scrollTo({ top: 0, behavior: "instant" });
    setTimeout(() => heading.current?.focus(), 0);
  };
  const change = (patch: Partial<JourneyDraft>) => {
    journeyRevision.current++;
    previewRevision.current++;
    setRoadPreview(undefined);
    setBusy(false);
    previewRequest.current = undefined;
    setJourney((j) => ({
      ...j,
      ...patch,
      ...(("origin" in patch || "destination" in patch) && !("routeId" in patch) ? { routeId: "" } : {}),
    }));
    setQuote(undefined);
    if (Object.keys(patch).some((key) => key !== "vehicle"))
      setSearchResult(undefined);
    setFieldErrors({});
    setError("");
  };
  function trip(type: CabTripType) {
    journeyDrafts.current[journey.tripType] = journey;
    const saved = journeyDrafts.current[type];
    if (saved) {
      change({
        ...saved, departure: journey.departure, passengers: journey.passengers, vehicle: journey.vehicle, luggage: journey.luggage,
        routeId: saved.routeId || "",
        returnAt: type === "round-trip" || type === "multi-day" ? saved.returnAt : "",
        flightNumber: type === "airport" ? saved.flightNumber : "",
        itinerary: type === "multi-day" ? saved.itinerary || { stops: [], requirements: "" } : undefined,
        packageId: type === "local" && saved.vehicle === journey.vehicle ? saved.packageId : "",
        durationHours: type === "local" && saved.vehicle === journey.vehicle ? saved.durationHours : undefined,
      });
      return;
    }
    change({
      tripType: type,
      origin: type === "airport" || type === "local" || journey.origin.airport ? emptyPlace() : journey.origin,
      destination: type === "airport" || type === "local" || journey.destination.airport ? emptyPlace() : journey.destination,
      airportDirection: "pickup",
      pickupAddress: type === "airport" || type === "local" || journey.origin.airport ? "" : journey.pickupAddress,
      dropAddress: type === "airport" || type === "local" || journey.destination.airport ? "" : journey.dropAddress,
      returnAt: type === "round-trip" || type === "multi-day" ? journey.returnAt : "",
      routeId: "",
      packageId: "",
      durationHours: undefined,
      flightNumber: "",
      itinerary: type === "multi-day" ? {stops:[],requirements:""} : undefined,
    });
  }
  async function getQuote() {
    const revision = journeyRevision.current;
    setBusy(true);
    setError("");
    try {
      const result = await cabApi<Quote>("quote", {
        method: "POST",
        body: { journey },
      });
      if (revision !== journeyRevision.current) return;
      setQuote(result);
      go("passenger");
    } catch (e) {
      setError(formatError(e));
    } finally {
      setBusy(false);
    }
  }
  async function searchJourney(previewOnly = false) {
    if (previewOnly) {
      if (pendingLocations.origin || pendingLocations.destination || document.querySelector("#cab-journey-form .cb-place input:invalid")) { setError("Choose a suggested location before previewing the route."); return; }
      await previewRoad(journey); return;
    }
    if (pendingLocations.origin || pendingLocations.destination || document.querySelector("#cab-journey-form .cb-place input:invalid")) { setError("Choose a suggested location or keep your previous selection before continuing."); return; }
    const revision = journeyRevision.current;
    setBusy(true);
    setError("");
    setFieldErrors({});
    if (!catalogue?.vehicles.some(v => v.category === journey.vehicle && v.seats >= journey.passengers)) {
      setFieldErrors({ vehicle: "Choose an available vehicle category with enough seats for your group." });
      setBusy(false);
      return;
    }
    if (journey.tripType === "local" && (!journey.routeId || !journey.packageId)) {
      setFieldErrors({ packageId: "Choose a configured hourly route and package." });
      setBusy(false);
      return;
    }
    const parsed = journeySchema.safeParse(journey);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0]);
        errors[field] = field === "origin" ? "Choose a pickup location from the suggestions." : field === "destination" ? "Choose a drop location from the suggestions." : field === "itinerary" ? "Choose a location for each added stop, or remove unused stops." : issue.message;
      }
      setFieldErrors(errors);
      setError(parsed.error.issues[0].message);
      setBusy(false);
      return;
    }
    try {
      const searchInput = JSON.stringify({ journey: parsed.data });
      const result = previewRequest.current?.input === searchInput && previewRequest.current.until > Date.now() ? previewRequest.current.result : await cabApi<Quote>("search", {
        method: "POST",
        body: { journey: parsed.data },
      });
      if (revision !== journeyRevision.current) return;
      previewRequest.current = { input: JSON.stringify({ journey: result.journey }), result, until: Date.now() + 30000 };
      setSearchResult(result);
      setJourney(result.journey);
      if (!previewOnly) go("ride");
    } catch (e) {
      if (revision === journeyRevision.current) setError(formatError(e));
    } finally {
      setBusy(false);
    }
  }
  async function previewRoad(draft: JourneyDraft) {
    if (!draft.origin.id || !draft.destination.id) { setError("Choose pickup and drop locations from the suggestions first."); return; }
    const revision = ++previewRevision.current;
    setBusy(true); setError(""); setRoadPreview({ route: null, warning: "" });
    try {
      const result = await cabApi<{ route: CabRoute | null; warning: string }>("search", { method: "POST", body: { previewOnly: true, journey: { origin: draft.origin, destination: draft.destination, ...(draft.tripType === "multi-day" && draft.itinerary ? { itinerary: draft.itinerary } : {}) } } });
      if (revision === previewRevision.current) setRoadPreview(result);
    } catch { if (revision === previewRevision.current) setRoadPreview({ route: null, warning: "Road preview is unavailable. Please retry." }); }
    finally { if (revision === previewRevision.current) setBusy(false); }
  }
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const payload = JSON.stringify({ journey, customer });
      if (!request.current || request.current.payload !== payload)
        request.current = {
          key: crypto.randomUUID(),
          token: Array.from(crypto.getRandomValues(new Uint8Array(32)))
            .map((v) => v.toString(16).padStart(2, "0"))
            .join(""),
          payload,
        };
      const { booking } = await cabApi<{ booking: PublicCabBooking }>(
        "bookings",
        {
          method: "POST",
          body: {
            journey,
            customer,
            consent,
            consents: [
              {id:bookingPolicies[0].id,version:bookingPolicies[0].version,accepted:consent},
              {id:bookingPolicies[1].id,version:bookingPolicies[1].version,accepted:privacyConsent},
            ],
            requestKey: request.current.key,
            accessToken: request.current.token,
          },
        },
      );
      const link = `/cabs/booking/${booking.id}#access=${request.current.token}`;
      await cabApi("guest/link/exchange", {
        method: "POST",
        body: { reference: booking.id, token: request.current.token },
      });
      notify({kind:"success",title:"Your trip request has been received.",description:"Your reference is ready. The team will confirm your fare and availability."});
      router.push(link);
    } catch (e) {
      setError(formatError(e));
    } finally {
      setBusy(false);
    }
  }

  const airport = journey.tripType === "airport";
  const availableOptions = searchResult?.options || [];
  const activeRoute = catalogue?.routes.find((r) => r.id === journey.routeId);
  const visualRoute = roadPreview ? roadPreview.route : quote?.previewRoute || searchResult?.previewRoute || quote?.route || searchResult?.route;
  const packages = journey.vehicle ? activeRoute?.fares[journey.vehicle]?.hourlyPackages || [] : [];
  const hasLocations = Boolean(journey.origin.id && journey.destination.id);
  const categoryOptions = [...(catalogue?.vehicles || []).reduce((options, vehicle) => {
    if (vehicle.seats >= journey.passengers && (!activeRoute || activeRoute.categories.includes(vehicle.category)) && vehicle.seats > (options.get(vehicle.category)?.seats || 0)) options.set(vehicle.category, vehicle);
    return options;
  }, new Map<CabJourney["vehicle"], CabCatalogue["vehicles"][number]>()).values()];
  const updateDateTime = (field: "departure" | "returnAt", part: "date" | "time", value: string) => {
    const [date = "", time = ""] = (journey[field] || "").split("T");
    change({ [field]: part === "date" ? `${value}T${time}` : `${date}T${value}` });
  };
  const indicativeFare = quote?.fare || availableOptions.find(option => option.id === journey.vehicle)?.fare || (searchResult?.journey.vehicle === journey.vehicle ? searchResult.fare : undefined);
  return (
    <div className="cab-live cb-booking cb-planner cab-experience" data-booking-step={step}>
      <div className="cb-container">
        <header className="cb-hero cb-cab-hero">
          <div className="cb-cab-hero-copy">
            <p className="cb-eyebrow">
              <Car size={17} aria-hidden="true" /> PREMIUM INTERCITY CABS
            </p>
            <h1 ref={heading} tabIndex={-1}>
              Your journey.<em>Your way.</em>
            </h1>
            <p>
              Comfortable journeys, carefully planned by Sukhad Holidays. Tell us where you want to go. We’ll help with the details.
            </p>
            <div className="cb-cab-hero-actions">
              {step === "journey" && <a href="#cab-journey-form" className="cb-btn cb-primary">Plan your cab journey</a>}
              <Link href="/cabs/track" className="cb-btn cb-existing-booking">Access an existing booking</Link>
            </div>
          </div>
          {step === "journey" && <figure className="cb-cab-hero-photo">
            <Image src={cabHeroPhoto} alt="White BMW luxury sedan driving on a highway, viewed from the front three-quarter angle" sizes="(max-width: 700px) 100vw, 55vw" className="cb-cab-photo" placeholder="blur" preload/>
            <figcaption><Car size={16} aria-hidden="true"/> A little more comfort. A world to explore.<small>Representative vehicle photography</small></figcaption>
          </figure>}
        </header>
        {!catalogue && !catalogueError && <p className="cb-loading" role="status">Preparing your journey planner...</p>}
        {catalogue && !catalogue.persistent && <p className="cb-callout" role="status">Development preview - requests use temporary test storage.</p>}
        {catalogueError && (
          <div className="cb-alert" role="alert">
            {catalogueError}{" "}
            <button
              type="button"
              className="cb-text-link"
              onClick={() => window.location.reload()}
            >
              Retry loading cab configuration
            </button>
          </div>
        )}
        {step !== "journey" && <nav className="cb-progress" aria-label="Quotation request progress"><button type="button" onClick={() => go("journey")}>Your journey</button><span>/</span><span aria-current="step">{step === "ride" ? "Vehicle preference" : step === "review" ? "Review request" : "Your details"}</span></nav>}
        {error && (
          <div className="cb-alert" role="alert">
            {error}
          </div>
        )}
        <div className="cb-layout">
          <section className="cb-main-card">
            {step === "journey" && (
              <form id="cab-journey-form" aria-label="Plan your cab journey" tabIndex={-1} aria-busy={busy} onSubmit={e => { e.preventDefault(); void searchJourney(); }}>
                <div className="cb-section-top"><p className="cb-eyebrow">PLAN YOUR CAB JOURNEY</p><h2>Where are we taking you?</h2></div>
                <div className="cb-tabs" role="group" aria-label="Trip type">
                  {(catalogue?.enabledTripTypes || []).map(type => {
                    const ModeIcon = journeyModes[type].icon;
                    return <button type="button" aria-label={tripLabels[type]} aria-pressed={journey.tripType === type} className={journey.tripType === type ? "selected" : ""} key={type} onClick={() => { setPendingLocations({origin:false,destination:false}); trip(type); }}><ModeIcon size={15} aria-hidden="true"/><span>{tripLabels[type]}</span></button>;
                  })}
                </div>
                {airport && <fieldset className="cb-airport-direction"><legend>Airport transfer</legend>{(["pickup", "drop"] as const).map(direction => <label key={direction}><input type="radio" checked={journey.airportDirection === direction} onChange={() => { change({airportDirection:direction,origin:journey.destination,destination:journey.origin,pickupAddress:"",dropAddress:""}); setPendingLocations({origin:false,destination:false}); }}/>{direction === "pickup" ? "From airport" : "To airport"}</label>)}</fieldset>}
                {journey.tripType === "local" && <div className="cb-hourly-package">
                  <label><span>Hourly route</span><select required aria-label="Configured route" value={journey.routeId||""} onChange={e=>{const route=catalogue?.routes.find(r=>r.id===e.target.value);change(route?{routeId:route.id,origin:route.origin,destination:route.destination,packageId:"",durationHours:undefined,pickupAddress:"",dropAddress:"",vehicle:journey.vehicle&&route.categories.includes(journey.vehicle)?journey.vehicle:""}:{routeId:"",origin:emptyPlace(),destination:emptyPlace(),packageId:"",durationHours:undefined}); if(route) setJourney(j=>({...j,routeId:route.id}));setPendingLocations({origin:false,destination:false});}}><option value="">Choose a service route</option>{catalogue?.routes.filter(r=>r.tripTypes.includes("local")).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
                  <p className="cb-note">Hourly packages use configured route points. Add your building or meeting point in optional instructions.</p>
                </div>}
                <div className="cb-location-grid">
                  {journey.tripType === "local" ? <label><span>Pickup location</span><input value={journey.origin.label} readOnly placeholder="Choose an hourly route above"/></label> : <PlacePicker key={"origin-" + journey.tripType + journey.airportDirection + journey.routeId + journey.origin.id} label="Pickup location" value={journey.origin} proximity={selectedLocation} airport={airport && journey.airportDirection === "pickup"} onPendingChange={pending => setPendingLocations(p=>({...p,origin:pending}))} onChange={place => {setSelectedLocation(place);change({origin:place,pickupAddress:""});}}/>}
                  {!airport && journey.tripType !== "local" && <button type="button" className="cb-swap" aria-label="Swap pickup and drop" disabled={!hasLocations || pendingLocations.origin || pendingLocations.destination} onClick={() => change({origin:journey.destination,destination:journey.origin,pickupAddress:journey.dropAddress,dropAddress:journey.pickupAddress})}><ArrowDownUp size={17}/></button>}
                  {journey.tripType === "local" ? activeRoute && <p className="cb-note">Package route: {activeRoute.origin.label} to {activeRoute.destination.label}</p> : <PlacePicker key={"destination-" + journey.tripType + journey.airportDirection + journey.routeId + journey.destination.id} label="Drop location" value={journey.destination} proximity={selectedLocation} airport={airport && journey.airportDirection === "drop"} onPendingChange={pending => setPendingLocations(p=>({...p,destination:pending}))} onChange={place => {setSelectedLocation(place);change({destination:place,dropAddress:""});}}/>}
                </div>
                <div className="cb-fields cb-travel-fields">
                  <label><span>{journey.tripType === "local" ? "Start date" : "Pickup date"}</span><input required type="date" name="departure-date" min={today} value={journey.departure.split("T")[0]||""} onChange={e=>updateDateTime("departure","date",e.target.value)}/></label>
                  <label><span>{journey.tripType === "local" ? "Start time - IST" : "Pickup time - IST"}</span><input required type="time" name="departure-time" value={journey.departure.split("T")[1]||""} onChange={e=>updateDateTime("departure","time",e.target.value)}/></label>
                  {["round-trip","multi-day"].includes(journey.tripType) && <>
                    <label><span>{journey.tripType === "multi-day" ? "End date" : "Return date"}</span><input required type="date" name="return-date" min={journey.departure.split("T")[0]||today} value={journey.returnAt?.split("T")[0]||""} onChange={e=>updateDateTime("returnAt","date",e.target.value)}/></label>
                    <label><span>{journey.tripType === "multi-day" ? "End time - IST" : "Return time - IST"}</span><input required type="time" name="return-time" value={journey.returnAt?.split("T")[1]||""} onChange={e=>updateDateTime("returnAt","time",e.target.value)}/></label>
                  </>}
                  <label><span>Passengers</span><select aria-label="Passengers" value={journey.passengers} onChange={e=>{const passengers=Number(e.target.value);const fits=catalogue?.vehicles.some(v=>v.category===journey.vehicle&&v.seats>=passengers);change({passengers,...(!fits?{vehicle:"",packageId:"",durationHours:undefined}:{})});}}>{Array.from({length:Math.max(1,...(catalogue?.vehicles.map(v=>v.seats)||[1]))},(_,i)=><option key={i} value={i+1}>{i+1} {i===0?"passenger":"passengers"}</option>)}</select></label>
                  <label><span>Vehicle preference</span><select required aria-label="Vehicle preference" value={journey.vehicle} onChange={e=>change({vehicle:e.target.value as CabJourney["vehicle"],packageId:"",durationHours:undefined})}><option value="">Choose a vehicle category</option>{categoryOptions.map(v=><option key={v.category} value={v.category}>{catalogue?.categories.find(c=>c.id===v.category)?.name||v.category} - up to {v.seats} passengers</option>)}</select></label>
                  {journey.tripType === "local" && <label className="cb-full"><span>Hourly package</span><select required aria-label="Hourly package" value={journey.packageId||""} onChange={e=>{const pack=packages.find(p=>p.id===e.target.value);change({packageId:pack?.id||"",durationHours:pack?.hours});}}><option value="">{journey.vehicle?"Choose an available package":"Choose a vehicle category first"}</option>{packages.map(p=><option key={p.id} value={p.id}>{p.name} - {p.hours} hours / {p.includedKm} km</option>)}</select></label>}
                </div>
                {journey.tripType === "multi-day" && journey.itinerary && <details className="cb-optional-details cb-itinerary-details"><summary>Add stops or itinerary <span>Optional</span></summary><MultiDayItinerary value={journey.itinerary} onChange={itinerary=>change({itinerary})}/></details>}
                <details className="cb-optional-details"><summary>Add trip details <span>Optional</span></summary><div className="cb-fields">
                  <label><span>{airport&&journey.airportDirection==="pickup"?"Pickup terminal / meeting point":"Pickup building / entrance"}</span><input maxLength={400} value={journey.pickupAddress} onChange={e=>change({pickupAddress:e.target.value})} placeholder="Only if extra directions are needed"/></label>
                  {journey.tripType!=="local" && <label><span>{airport&&journey.airportDirection==="drop"?"Drop terminal / meeting point":"Drop building / entrance"}</span><input maxLength={400} value={journey.dropAddress} onChange={e=>change({dropAddress:e.target.value})} placeholder="Only if extra directions are needed"/></label>}
                  <label className="cb-full"><span>Luggage or special instructions</span><input maxLength={200} value={journey.luggage||""} onChange={e=>change({luggage:e.target.value})} placeholder="Anything that helps us plan your journey"/></label>
                  {airport && <label><span>Flight number (optional)</span><input maxLength={20} value={journey.flightNumber||""} onChange={e=>change({flightNumber:e.target.value})}/></label>}
                  {journey.tripType === "custom" && <p className="cb-note cb-full">Describe additional stops in special instructions. The preview shows pickup to drop only; our team will review the full route.</p>}
                </div></details>
                {catalogue && catalogue.routes.some(r=>r.tripTypes.includes(journey.tripType)) && journey.tripType!=="local" && <details className="cb-route-shortcut"><summary>Choose a listed route <span>Optional</span></summary><label><span>Route shortcut</span><select aria-label="Configured route" value={journey.routeId||""} onChange={e=>{const route=catalogue.routes.find(r=>r.id===e.target.value);if(route){change({origin:route.origin,destination:route.destination,vehicle:journey.vehicle&&route.categories.includes(journey.vehicle)?journey.vehicle:"",packageId:"",durationHours:undefined,pickupAddress:"",dropAddress:""});setJourney(j=>({...j,routeId:route.id}));setPendingLocations({origin:false,destination:false});}else change({routeId:""});}}><option value="">Plan with your own locations</option>{catalogue.routes.filter(r=>r.tripTypes.includes(journey.tripType)).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label></details>}
                {Object.entries(fieldErrors).map(([field,message])=><p key={field} className="cb-inline-error" role="alert">{message}</p>)}
                <div className="cb-actions cb-journey-actions"><button type="button" className="cb-btn cb-preview-button" disabled={busy||!catalogue} onClick={()=>{setMapOpen(true);void searchJourney(true);}}><Route size={17}/>{busy?"Checking route...":"Preview route"}</button><button className="cb-btn cb-primary" disabled={busy||!catalogue||!catalogue.enabledTripTypes.includes(journey.tripType)}>{busy?"Checking journey...":"Explore vehicles & fares"}</button></div>
                <p className="cb-request-note"><ShieldCheck size={15}/> No commitment or payment. Final quote reviewed by our team.</p>
              </form>
            )}
            {step === "ride" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void getQuote();
                }}
              >
                <div className="cb-section-top">
                  <p className="cb-eyebrow">YOUR VEHICLE PREFERENCE</p>
                  <h2>Travel your way.</h2>
                  <p>
                    Choose a vehicle category. Your team will confirm the
                    specific vehicle and luggage space.
                  </p>
                </div>
                {!availableOptions.length && <p className="cb-empty">No vehicle categories are available for this journey. Try another route or contact the cab team for a quote.</p>}
                <div className="cb-vehicle-grid">
                  {availableOptions.map((v) => (
                    <label
                      key={v.id}
                      className={`cb-vehicle ${journey.vehicle === v.id ? "selected" : ""} ${!v.available ? "unavailable" : ""}`}
                    >
                      <input
                        type="radio"
                        name="vehicle"
                        value={v.id}
                        checked={journey.vehicle === v.id}
                        disabled={
                          !v.available ||
                          (!v.requestOnly && journey.passengers > v.seats)
                        }
                        onChange={() => change({ vehicle: v.id })}
                      />
                      {v.image && (
                        <Image
                          src={v.image}
                          alt={v.name}
                          width={260}
                          height={150}
                        />
                      )}
                      <span className="cb-vehicle-title">
                        {v.name}
                        <span className="cb-radio" />
                      </span>
                      <span>
                        {v.requestOnly
                          ? "Passenger capacity confirmed by operations"
                          : `Up to ${v.seats} passengers`}
                      </span>
                      <span>{v.model}</span>
                      <span>
                        {v.luggage === null
                          ? "Luggage capacity to be confirmed"
                          : `${v.luggage} bags`}{" "}
                        · {v.amenities.join(" · ")}
                      </span>
                      <strong>
                        {v.fare?.total !== null && v.fare?.total !== undefined
                          ? cabMoney(v.fare.total)
                          : "Request a quote"}
                      </strong>
                      {v.fare?.total !== null && v.fare?.total !== undefined && <span className="cb-estimate-label">Estimated fare · subject to confirmation</span>}
                      <small>
                        {!v.requestOnly && journey.passengers > v.seats
                          ? "Too few seats for your group"
                          : !v.available
                            ? "No configured vehicle free for this selection"
                            : v.requestOnly
                              ? "Preference only · availability and fare pending confirmation"
                              : "Availability and final fare are confirmed by operations"}
                      </small>
                      {v.fare && (
                        <details onClick={(e) => e.stopPropagation()}>
                          <summary>Fare details</summary>
                          <FareDetails fare={v.fare} />
                        </details>
                      )}
                    </label>
                  ))}
                </div>
                <div className="cb-actions">
                  <button
                    type="button"
                    className="cb-btn"
                    disabled={busy}
                    onClick={() => go("journey")}
                  >
                    <ArrowLeft size={16} />
                    Edit journey
                  </button>
                  <button
                    className="cb-btn cb-primary"
                    disabled={
                      busy ||
                      !availableOptions.some(
                        (v) =>
                          v.id === journey.vehicle &&
                          v.available &&
                          (v.requestOnly || journey.passengers <= v.seats),
                      )
                    }
                  >
                    {busy ? "Checking your route…" : "Continue with this vehicle"}

                  </button>
                </div>
              </form>
            )}
            {step === "passenger" && quote && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const validation=customerSchema.safeParse(customer);
                  if(!validation.success){setFieldErrors(Object.fromEntries(validation.error.issues.map(issue=>[String(issue.path[0]),issue.message])));setError("Please check the passenger details.");return;}
                  setFieldErrors({});go("review");
                }}
              >
                <div className="cb-section-top">
                  <p className="cb-eyebrow">YOUR CONTACT DETAILS</p>
                  <h2>Let’s make a plan.</h2>
                  <p>
                    {catalogue?.persistent
                      ? "Your request will be saved for the cab team. This is not a confirmed ride; the team must confirm the final fare and availability."
                      : "Your request goes to the development preview. A booking is confirmed only after you accept the final quote and the team checks availability."}
                  </p>
                </div>
                <div className="cb-fields">
                  <label>
                    <span>Your name</span>
                    <input
                      required
                      minLength={2}
                      maxLength={100}
                      autoComplete="name"
                      value={customer.name}
                      onChange={(e) =>
                        setCustomer({ ...customer, name: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    <span>Mobile number</span>
                    <input
                      required
                      type="tel"
                      autoComplete="tel"
                      minLength={10}
                      maxLength={16}
                      value={customer.phone}
                      onChange={(e) =>
                        setCustomer({ ...customer, phone: e.target.value })
                      }
                    />
                  </label>
                  <label className="cb-full">
                    <span>Email address</span>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      maxLength={150}
                      value={customer.email}
                      onChange={(e) =>
                        setCustomer({ ...customer, email: e.target.value })
                      }
                    />
                  </label>
                  <label className="cb-full">
                    <span>
                      Anything we should know? <small>(optional)</small>
                    </span>
                    <textarea
                      rows={3}
                      maxLength={1500}
                      placeholder="Luggage, child seats, accessibility needs or additional stops"
                      value={customer.notes}
                      onChange={(e) =>
                        setCustomer({ ...customer, notes: e.target.value })
                      }
                    />
                  </label>
                </div>
                <p className="cb-callout">{catalogue?.bookingPolicy}</p>
                <p className="cb-note">Passengers: {journey.passengers}. <button type="button" className="cb-text-link" onClick={() => go("journey")}>Edit journey</button> · Please do not enter identity document numbers or other unnecessary sensitive information.</p>
                <p className="cb-note">
                  Review before submitting: {customer.name || "Your name"} ·{" "}
                  {customer.phone || "Your phone"} ·{" "}
                  {customer.email || "Your email"}.{" "}
                  {catalogue?.persistent
                    ? "The request will be stored for follow-up but is not a confirmed ride."
                    : "Development data is temporary and is not a permanent booking."}
                </p>
                {Object.entries(fieldErrors).map(([field,message])=><p key={field} className="cb-inline-error" role="alert">{message}</p>)}
                <div className="cb-actions">
                  <button
                    type="button"
                    className="cb-btn"
                    disabled={busy}
                    onClick={() => go("ride")}
                  >
                    <ArrowLeft size={16} />
                    Change ride
                  </button>
                  <button
                    className="cb-btn cb-primary"
                    disabled={busy}
                  >
                    Review quote request

                  </button>
                </div>
              </form>
            )}
            {step === "review" && quote && <section><div className="cb-section-top"><p className="cb-eyebrow">REVIEW YOUR REQUEST</p><h2>Everything in place?</h2><p>Check your journey before sending it to our cab team. A request is not a confirmed booking.</p></div>
                <dl className="cb-details">
                  <div>
                    <dt>Trip</dt>
                    <dd>
                      {tripLabels[journey.tripType]} · {journey.passengers}{" "}
                      passengers · {journey.vehicle}
                    </dd>
                  </div>
                  <div>
                    <dt>Pickup / return · IST</dt>
                    <dd>
                      {journey.departure.replace("T", " ")}
                      {journey.returnAt && (
                        <>
                          <br />
                          {journey.returnAt.replace("T", " ")}
                        </>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Pickup</dt>
                    <dd>
                      {journey.origin.label}
                      <br />
                      {journey.pickupAddress}
                    </dd>
                  </div>
                  <div>
                    <dt>Drop</dt>
                    <dd>
                      {journey.destination.label}
                      <br />
                      {journey.dropAddress}
                    </dd>
                  </div>
                </dl>
                <FareDetails fare={quote.fare} />
                {quote.routingWarning && (
                  <p className="cb-callout">{quote.routingWarning}</p>
                )}

                <dl className="cb-details"><div><dt>Passenger</dt><dd>{customer.name}<br/>{customer.phone}<br/>{customer.email}</dd></div><div><dt>Special requirements</dt><dd>{customer.notes || "None added"}</dd></div></dl>
                {journey.itinerary && <section><h3>Multi-day itinerary</h3><p>{journey.returnAt} · {quote.fare.days} day(s)</p><ol>{journey.itinerary.stops.map((stop,index)=><li key={index}>{stop.place.label}{stop.overnight?" · overnight requested":""} · {stop.notes}</li>)}</ol><p>{journey.itinerary.requirements}</p></section>}
                <details><summary>Booking terms · {bookingPolicies[0].version}</summary><p className="cb-note">{bookingPolicies[0].text}</p></details>
                <label className="cb-consent"><input type="checkbox" required checked={privacyConsent} onChange={e=>setPrivacyConsent(e.target.checked)}/>I acknowledge the separate privacy notice for processing this request.</label>
                <details><summary>Privacy notice · {bookingPolicies[1].version}</summary><p className="cb-note">{bookingPolicies[1].text}</p></details>
                <p className="cb-note">ID may be requested under the configured journey policy or by operations. Documents are uploaded only after booking through mobile-verified private access; the request itself is not rejected for an absent ID.</p>
                <label className="cb-consent">
                  <input
                    required
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  <span>
                    I accept the booking terms above and share these details to
                    arrange this journey. I understand this is a request, the
                    final quote requires my acceptance, and no online payment is
                    being collected.
                  </span>
                </label>
                <p className="cb-note">By submitting, you accept the <Link href="/terms" target="_blank">Terms &amp; Conditions</Link> and acknowledge the <Link href="/privacy-policy" target="_blank">Privacy Policy</Link>.</p>
                <p className="cb-callout">
                  <ShieldCheck size={20} />
                  <span>
                    <strong>No payment collected now.</strong> Enabled full, advance or pay-later options will appear on your private booking page after operations confirms your booking.
                  </span>
                </p>

                <div className="cb-actions"><button type="button" className="cb-btn" disabled={busy} onClick={()=>go("journey")}>Edit journey</button><button type="button" className="cb-btn" disabled={busy} onClick={()=>go("passenger")}>Edit passenger details</button><button type="button" className="cb-btn cb-primary" disabled={busy||!consent||!privacyConsent} onClick={()=>void submit()}>{busy?"Saving your request...":"Request a quote"}</button></div>
            </section>}
          </section>
          <aside className="cb-aside" aria-label="Your trip summary">
            <div className="cb-aside-heading">
              <p className="cb-eyebrow">YOUR JOURNEY AT A GLANCE</p>
              <span>{tripLabels[journey.tripType]}</span>
            </div>
            <button type="button" className="cb-map-toggle" aria-expanded={mapOpen} aria-controls="cab-map-panel" onClick={()=>setMapOpen(open=>!open)}><MapPin size={17}/>{mapOpen ? "Hide journey map" : "View map & adjust pins"}</button>
            <div id="cab-map-panel" className={mapOpen ? "cb-map-panel is-open" : "cb-map-panel"}>{hasLocations ? <CabMap
              origin={journey.origin}
              destination={journey.destination}
              route={visualRoute}
              stops={journey.itinerary?.stops.filter(stop => stop.place.id).map(stop => stop.place)}
              focusPlace={selectedLocation}
              onConfirmPin={step === "journey" && journey.tripType !== "local" ? async (target, coordinates) => {
                const revision = journeyRevision.current;
                const { place } = await cabApi<{ place: CabJourney["origin"] }>("places", { method: "POST", body: { place: journey[target], ...coordinates } });
                if (revision !== journeyRevision.current) throw Error("Journey changed during pin confirmation");
                setSelectedLocation(place);
                const patch = { [target]: place, [target === "origin" ? "pickupAddress" : "dropAddress"]: "" };
                change(patch);
                void previewRoad({ ...journey, ...patch });
              } : undefined}
            /> : <div className="cb-map-empty" role="status"><MapPin size={28} aria-hidden="true"/><h3>Your journey, on the map.</h3><p>Choose your pickup and drop locations to see real map points and adjust their pins.</p></div>}
            </div>
            <div className="cb-preview-status" role="status" aria-live="polite">
              {(journey.origin.accuracy === "address-needed" || journey.destination.accuracy === "address-needed") && <p>Your adjusted pin is saved. We could not look up its address; confirm the point on the map and add entrance instructions under “Add trip details”.</p>}
              {roadPreview?.warning && <p>{roadPreview.warning} <button type="button" className="cb-btn" disabled={busy} onClick={() => void previewRoad(journey)}>Retry road preview</button></p>}
              {busy ? "Checking your journey. Road routing may take a moment…" : quote?.previewWarning || searchResult?.previewWarning ? "Some road segments could not be verified. Our team will check the complete route." : visualRoute?.source === "demo" ? "Development route fixture; no live road route is shown." : visualRoute?.geometry.length ? "Road route shown for your selected map locations." : searchResult || quote ? "The road preview is unavailable. Our team will verify the route with your quote." : hasLocations ? "Your selected locations are on the map. Preview the road route using the button above." : "Choose pickup and drop locations to view your journey map."}
            </div>
            {(quote?.previewWarning || searchResult?.previewWarning) && <p className="cb-note" role="status">{quote?.previewWarning || searchResult?.previewWarning}</p>}
            <div className="cb-route-info">
              <p>
                <MapPin size={16} />
                <strong>{journey.origin.label||"Choose pickup location"}</strong>
              </p>
              <span className="cb-route-dash" />
              <p>
                <MapPin size={16} />
                <strong>{journey.destination.label||"Choose drop location"}</strong>
              </p>
              {visualRoute && visualRoute.source !== "demo" && (
                <div className="cb-route-stats">
                  <span>{visualRoute.distanceKm} km{quote?.previewWarning || searchResult?.previewWarning ? " verified segments" : journey.tripType === "multi-day" ? " itinerary" : " outward"}</span>
                  <span>
                    <Clock3 size={14} />
                    {Math.floor(visualRoute.durationMinutes / 60)}h{" "}
                    {visualRoute.durationMinutes % 60}m
                  </span>
                  {visualRoute.returnDistanceKm !== undefined && (
                    <span>{visualRoute.returnDistanceKm} km return</span>
                  )}
                </div>
              )}
              <dl className="cb-summary-facts">
                <div><dt>Pickup · IST</dt><dd>{journey.departure ? journey.departure.replace("T", " · ") : "Choose a date & time"}</dd></div>
                {journey.returnAt && <div><dt>Return · IST</dt><dd>{journey.returnAt.replace("T", " · ")}</dd></div>}
                <div><dt>Your group</dt><dd>{journey.passengers} {journey.passengers === 1 ? "passenger" : "passengers"}</dd></div>
                {journey.luggage && <div><dt>Luggage / instructions</dt><dd>{journey.luggage}</dd></div>}
                {quote && <div><dt>Vehicle preference</dt><dd>{availableOptions.find(option => option.id === journey.vehicle)?.name || journey.vehicle}</dd></div>}

              </dl>
              <p className="cb-note">
                Route estimates use your selected map points. Your final quote
                confirms the exact pickup and drop addresses. Traffic, tolls and
                stops can affect the journey.
              </p>
            </div>
            {indicativeFare && <div className="cb-price-preview"><span>Indicative fare</span><strong>{indicativeFare.total === null ? "Prepared for your journey" : cabMoney(indicativeFare.total)}</strong><p>{indicativeFare.total === null ? "Our team will calculate your quotation after reviewing the route." : "Estimate only. Our team confirms the final quotation."}</p></div>}
            <details className="cb-next">
              <summary>What happens after your request?</summary>
              <ol>
                <li>Send your journey request</li>
                <li>Review and accept your final quote</li>
                <li>Receive confirmation and driver details</li>
                <li>Trip tracking becomes available after the trip officially starts</li>
              </ol>
            </details>
          </aside>
        </div>
        <div className="cb-trust-strip"><div><ShieldCheck size={20}/><span><strong>Reviewed by real people</strong>Your quotation is prepared by our travel team.</span></div><div><Car size={20}/><span><strong>Planned, then confirmed</strong>Driver and vehicle assigned through our booking process.</span></div><div><MapPin size={20}/><span><strong>Support for your journey</strong><Link href="/contact">Contact Sukhad Holidays</Link> - Tracking after trip start.</span></div></div>
        <p className="cb-footer-note">
          Your journey. A team that cares. Sukhad Holidays.
          {" "}<Link href="/cabs/track" className="cb-text-link">Access an existing booking</Link>
        </p>
      </div>
    </div>
  );
}
