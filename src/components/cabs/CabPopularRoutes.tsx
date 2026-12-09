import { ArrowRight, Car, Clock3, MapPin, Sparkles } from "lucide-react";
import { cabPlaces } from "@/data/cabPlaces";
import { taxiServiceOptions } from "@/data/taxiRoutes";
import { publicCatalogue } from "@/lib/cab/operations";
import styles from "./CabPopularRoutes.module.css";

type DiscoveryRoute = { id: string; from: string; to: string; duration?: number };

// Use only locations supported by the existing page's prefill parser.
function listedPlace(label: string) {
  return cabPlaces.find(place => place.label.toLowerCase().startsWith(label.toLowerCase()));
}

async function discoveryRoutes(): Promise<{ routes: DiscoveryRoute[]; configured: boolean }> {
  try {
    const catalogue = await publicCatalogue();
    const routes = catalogue.routes
      .filter(route => !route.development && route.tripTypes.includes("one-way"))
      .filter(route => cabPlaces.some(place => place.id === route.origin.id) && cabPlaces.some(place => place.id === route.destination.id))
      .map(route => ({
        id: route.id,
        from: cabPlaces.find(place => place.id === route.origin.id)!.label,
        to: cabPlaces.find(place => place.id === route.destination.id)!.label,
        ...(["mapbox", "osrm"].includes(route.distanceSource) && route.durationMinutes && route.durationMinutes > 0 ? { duration: route.durationMinutes } : {}),
      }));
    if (routes.length) return { routes: routes.slice(0, 3), configured: true };
  } catch {
    // Existing published service names remain useful when the catalogue is unavailable.
    // This section never supplies fares, availability, or booking configuration.
  }
  const routes = taxiServiceOptions.flatMap(name => {
    const pair = name.split(" to ");
    if (pair.length !== 2) return [];
    const origin = listedPlace(pair[0]), destination = listedPlace(pair[1]);
    return origin && destination ? [{ id: `${origin.id}-${destination.id}`, from: origin.label, to: destination.label }] : [];
  });
  return { routes: routes.slice(0, 3), configured: false };
}

function routeHref(route: DiscoveryRoute) {
  return `/cabs?${new URLSearchParams({ from: route.from, to: route.to })}#cab-journey-form`;
}

function RouteNames({ route }: { route: DiscoveryRoute }) {
  return <span className={styles.names}><span>{route.from}</span><ArrowRight aria-hidden="true" /><span>{route.to}</span></span>;
}

function JourneyDetails({ route }: { route: DiscoveryRoute }) {
  return <span className={styles.details}>
    {route.duration && <span><Clock3 size={15} aria-hidden="true" />{Math.floor(route.duration / 60)}h {Math.round(route.duration % 60)}m road estimate</span>}
    <span>Request a quotation</span>
  </span>;
}

export async function CabPopularRoutes() {
  const { routes, configured } = await discoveryRoutes();
  const [featured, ...compact] = routes;
  return <section className={styles.section} aria-labelledby="cab-routes-heading" data-cab-routes>
    <div className={styles.container}>
      <header className={styles.heading}>
        <p className={styles.eyebrow}>QUICK GETAWAYS</p>
        <h2 id="cab-routes-heading">Popular roads, ready to roll</h2>
        <p className={styles.intro}>{configured ? "Explore our listed routes. Your vehicle, availability and final quotation are confirmed by our team." : "A little route inspiration from our cab services. Share your plans; our team will confirm availability and prepare your quotation."}</p>
      </header>
      <div className={styles.grid}>
        {featured && <a href={routeHref(featured)} className={styles.featured} aria-label={`Plan a cab from ${featured.from} to ${featured.to}`}>
          <div className={styles.routeTop}><span><MapPin size={15} aria-hidden="true" />{configured ? "Explore this route" : "Route inspiration"}</span><span className={styles.identifier}>01 / JOURNEY</span></div>
          <div className={styles.illustration} aria-hidden="true">
            <svg viewBox="0 0 800 280" fill="none" preserveAspectRatio="none"><path className={styles.roadShadow} d="M35 234C180 237 165 50 310 73S465 250 585 155S680 95 759 35"/><path className={styles.road} d="M35 234C180 237 165 50 310 73S465 250 585 155S680 95 759 35"/><circle cx="35" cy="234" r="7" fill="#fff" stroke="#12b8c7" strokeWidth="4"/></svg>
            <span className={styles.car}><Car size={30} /></span>
            <span className={styles.sketchLabel}>Journey illustration</span>
          </div>
          <div className={styles.featuredBottom}><div><RouteNames route={featured} /><JourneyDetails route={featured} /></div><span className={styles.circle}><ArrowRight size={25} aria-hidden="true" /></span></div>
        </a>}
        <div className={styles.stack}>
          {compact.map((route, index) => <a key={route.id} href={routeHref(route)} className={styles.compact} aria-label={`Plan a cab from ${route.from} to ${route.to}`}>
            <span className={styles.identifier}>{String(index + 2).padStart(2, "0")}</span>
            <div><p className={styles.routeLabel}>{configured ? "LISTED ROUTE" : "ROUTE INSPIRATION"}</p><RouteNames route={route} /><JourneyDetails route={route} /></div>
            <span className={styles.smallCircle}><ArrowRight size={19} aria-hidden="true" /></span>
          </a>)}
          <a href="/cabs#cab-journey-form" className={styles.custom}>
            <span className={styles.sparkle}><Sparkles size={24} aria-hidden="true" /></span>
            <span><span className={styles.routeLabel}>GO BEYOND THE EVERYDAY</span><strong>Have another route in mind?</strong></span>
            <span className={styles.build}>Build my trip <ArrowRight size={20} aria-hidden="true" /></span>
          </a>
        </div>
      </div>
      <p className={styles.note}>Every journey starts with a request. Final fare and vehicle availability are confirmed before your booking.</p>
    </div>
  </section>;
}
