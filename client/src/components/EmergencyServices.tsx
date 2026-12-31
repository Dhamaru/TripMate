import { ToolAbout } from "@/components/page/ToolAbout";
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { cityToday, short } from "@shared/places";
import { countryName, useCountryOf } from "@/hooks/useCountryOf";
import { part } from "@/lib/appUpdate";
import { directionsUrl } from "@/lib/directions";
import { reducedMotion } from "@/lib/mapPopup";
import { apiRequest } from "@/lib/queryClient";
import type { Trip } from "@/types/api.types";
import { ANYWHERE_SOS, COUNTRY_SOS } from "@shared/emergencyNumbers";
import "./tools.css";

const EmergencyMap = lazy(part(() => import("@/components/maps/EmergencyMap")));

export interface EmergencyService {
  id: string;
  name: string;
  type: "hospital" | "police" | "embassy" | "fire" | "pharmacy";
  address: string;
  phone: string;
  distance: string;
  latitude: number | null;
  longitude: number | null;
}

interface EmergencyResponse {
  services: EmergencyService[];
  /** Kinds of help the server couldn't look up: not the same as there being none. */
  failed?: EmergencyService["type"][];
  countryCode?: string;
}

const PLURAL: Record<EmergencyService["type"], string> = {
  hospital: "hospitals",
  police: "police stations",
  pharmacy: "pharmacies",
  embassy: "embassies",
  fire: "fire stations",
};

/** "Karimnagar, Telangana, India" is in IN. Only countries whose numbers we have. */
export function countryInName(place: string): string {
  const last = place.split(",").pop()!.trim();
  const said = ({ UK: "United Kingdom", USA: "United States" } as Record<string, string>)[last];
  return Object.keys(COUNTRY_SOS).find((code) => countryName(code) === (said ?? last)) ?? "";
}

/** "Moghalrajpuram" out of "12-3, Moghalrajpuram, Vijayawada, Andhra Pradesh, 520010, India". */
export function shortPlace(place: string): string {
  const parts = place.split(",").map((s) => s.trim());
  return parts.find((s) => /\p{L}{3}/u.test(s)) ?? parts[0] ?? place;
}

/** The trip you're on, or else the next one. */
export function tripAhead(trips: Trip[] = [], today = new Date().toISOString().slice(0, 10)) {
  const last = (t: Trip) => String(t.endDate || t.startDate || "").slice(0, 10);
  return trips
    .filter((t) => t.startDate && last(t) >= today)
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))[0];
}

const listOf = (words: string[]) => new Intl.ListFormat("en").format(words);

interface EmergencyServicesProps {
  location?: string;
  coords?: { lat: number; lon: number } | null;
  /** The place in full, country last. Gives the numbers when the lookup can't. */
  fullName?: string;
  /** The place search, shown between the numbers and what's nearby. */
  children?: ReactNode;
}

export function EmergencyServices({
  location = "Current Location",
  coords: propCoords,
  fullName = "",
  children,
}: EmergencyServicesProps) {
  const { toast } = useToast();
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(propCoords || null);
  const [locString, setLocString] = useState<string>(location);

  // Sync prop coords to state if they change
  useEffect(() => {
    if (propCoords) setCoords(propCoords);
  }, [propCoords]);

  useEffect(() => {
    setLocString(location);
    // Resolving "Current Location" via navigator.geolocation used to happen
    // here too, concurrently with EmergencyPage's own locateMe() -- two
    // simultaneous geolocation prompts and two backend reverse-geocode
    // calls on every mount, with this copy's errors silently swallowed
    // (no message shown if permission was denied). The parent already owns
    // location resolution and passes it down via `coords`; this component
    // just reflects it.
    if (!propCoords && location !== "Current Location") {
      // If user typed a city manually, we don't have coords yet, reset coords so we don't hold onto old ones
      setCoords(null);
    }
  }, [location, propCoords]);

  // Exact coordinates whenever the page has them -- sending the short name
  // instead ("RR Peta") made the server re-geocode an ambiguous neighbourhood
  // and search around the wrong town. Rounded to 3 decimals (~110m) so live
  // tracking reuses the server's cache instead of 4 Places calls per move.
  const query = coords ? `${coords.lat.toFixed(3)},${coords.lon.toFixed(3)}` : locString;
  const { data, isLoading, isFetching, isError, refetch, fetchStatus } =
    useQuery<EmergencyResponse>({
      queryKey: ["/api/v1/emergency", query],
      // "Current Location" is a placeholder, not a place -- searching it
      // literally returned nothing; wait for the parent to resolve coords.
      enabled: !!coords || (!!locString && !/^current location$/i.test(locString)),
      queryFn: async () => {
        const res = await apiRequest("GET", `/api/v1/emergency/${encodeURIComponent(query)}`);
        // A failed request used to fall through to "No services found nearby",
        // which on an emergency page reads as "there's no hospital here".
        if (!res.ok) throw new Error(`emergency lookup failed: ${res.status}`);
        const json = await res.json();
        // No country in this one, so no local numbers either.
        if (Array.isArray(json)) return { services: json };
        return json;
      },
      staleTime: 30_000,
    });

  const emergencyServices = data?.services || [];
  // Where you are, or, when that isn't known, where your trip is. The server
  // sends "DEFAULT" when it can't tell which country this is.
  const hereCode = countryName(data?.countryCode ?? "")
    ? data!.countryCode!
    : countryInName(fullName);
  const hereIn = countryName(hereCode);
  const { data: trips } = useQuery<Trip[]>({ queryKey: ["/api/v1/trips?light=true"] });
  const trip = hereIn ? undefined : tripAhead(Array.isArray(trips) ? trips : []);
  const away = useCountryOf(trip ? cityToday(trip) : "", !isLoading);
  const country = hereIn || away.country;
  // The same table "Before you go" reads, so the two can't disagree.
  const sos = COUNTRY_SOS[hereIn ? hereCode : away.code];
  const anyone = sos?.common ?? ANYWHERE_SOS;

  const servicesWithDistance = useMemo(() => {
    const calc = (lat1: number, lon1: number, lat2: number, lon2: number) => {
      const R = 6371;
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLon = ((lon2 - lon1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) *
          Math.cos((lat2 * Math.PI) / 180) *
          Math.sin(dLon / 2) ** 2;
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return R * c;
    };
    if (!coords) return emergencyServices;
    return emergencyServices.map((s) => ({
      ...s,
      distance:
        s.latitude != null && s.longitude != null
          ? `${calc(coords.lat, coords.lon, s.latitude, s.longitude).toFixed(1)} km`
          : "",
    }));
  }, [coords, emergencyServices]);

  // A laptop/desktop browser has nothing to dial with: tel: either opens a
  // linked-phone app or silently does nothing, so "Dialing..." was a lie
  // there. Tell the person the number to dial instead.
  const canDial = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const dial = (number: string, label: string) => {
    if (!canDial) {
      toast({
        title: `Call ${number} from your phone`,
        description: `This device can't place calls. Dial ${number} for ${label}.`,
      });
    }
    window.location.href = `tel:${number}`;
  };

  const handleSOSCall = () => dial(anyone, "emergency help");

  const known = !/^current location$/i.test(locString);
  const handleShareLocation = async () => {
    // Where you are this second, not where the page last looked or searched.
    const now = await new Promise<{ lat: number; lon: number } | null>((done) => {
      if (!navigator.geolocation) return done(null);
      navigator.geolocation.getCurrentPosition(
        (p) => done({ lat: p.coords.latitude, lon: p.coords.longitude }),
        () => done(null),
        { enableHighAccuracy: true, timeout: 3000, maximumAge: 5000 },
      );
    });
    const spot = now ?? coords;
    // A call for help that doesn't say where is no use to anyone.
    if (!spot && !known) {
      toast({
        title: "We don't know where you are yet",
        description: "Tap Use my location, or search for the nearest place, then send it.",
      });
      return;
    }
    const shareText = `Help! I need emergency assistance. ${now ? "This is where I am." : `My approximate location is ${known ? locString : "here"}.`} Sent from TripMate.`;
    const shareUrl = spot ? `https://www.google.com/maps?q=${spot.lat},${spot.lon}` : "";

    if (navigator.share) {
      try {
        await navigator.share({
          title: "Emergency Help Needed",
          text: shareText,
          url: shareUrl,
        });
        toast({ title: "Location shared" });
      } catch (err) {
        // Ignore abort
      }
    } else {
      // Fallback to WhatsApp
      const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText + " " + shareUrl)}`;
      window.open(whatsappUrl, "_blank");
    }
  };

  const handleCallService = (service: EmergencyService) => {
    // Google Places doesn't return phone numbers for most results — this
    // used to silently default to the country's police number, so tapping
    // "Call" on a hospital with no listed number actually called the
    // police. An empty number now shows the real limitation instead.
    if (!service.phone) {
      toast({
        title: "No number listed",
        description: `${service.name} doesn't list a phone number. Try directions instead.`,
      });
      return;
    }
    dial(service.phone.replace(/[^+\d]/g, ""), service.name);
  };

  // The heading is for a glance: the full address is under the search box.
  const near = known ? shortPlace(locString) : "you";
  const failed: EmergencyService["type"][] = isError
    ? ["hospital", "police"]
    : (data?.failed ?? []);
  const onMaps = (kind: EmergencyService["type"]) =>
    coords
      ? `https://www.google.com/maps/search/${encodeURIComponent(PLURAL[kind])}/@${coords.lat},${coords.lon},14z`
      : `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: `${PLURAL[kind]} near ${locString}` })}`;
  const searchMaps = (kind: EmergencyService["type"]) => (
    <a
      className="btn"
      href={onMaps(kind)}
      target="_blank"
      rel="noopener noreferrer"
      data-testid={`link-search-google-maps-${kind}`}
    >
      Search in Google Maps: {PLURAL[kind]}
    </a>
  );
  const jumps = (["hospital", "police", "pharmacy"] as const).flatMap((kind) => {
    const first = servicesWithDistance.find((s) => s.type === kind);
    return first ? [[kind, first.id] as const] : [];
  });
  const jumpTo = (id: string) => {
    const row = document.getElementById(`near-${id}`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "instant" : "smooth" });
  };
  const none = !failed.length && servicesWithDistance.length === 0;
  const noHospital =
    !failed.includes("hospital") && !servicesWithDistance.some((s) => s.type === "hospital");
  const numbers = sos && [
    ["Police", sos.police],
    ["Ambulance", sos.medical],
    ["Fire", sos.fire],
  ];

  return (
    <div data-testid="emergency-services" className="split">
      <section className="split-stay">
        <PageHead title="Emergency" />
        <div className="mb-5">
          <ToolAbout tool="emergency" />
        </div>
        <button type="button" className="sos" onClick={handleSOSCall} data-testid="button-sos">
          <span>{sos ? `Emergency number in ${country}` : "Emergency number"}</span>
          <strong>Call {anyone}</strong>
        </button>
        {numbers ? (
          <div className="numbers">
            {numbers.map(([label, number]) => (
              <button key={label} type="button" onClick={() => dial(number, label.toLowerCase())}>
                <span>{label}</span>
                <strong>{number}</strong>
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-2.5" data-testid="sos-unknown">
            {country
              ? `${anyone} works on most mobile phones. We don't have ${country}'s own numbers.`
              : `${anyone} works on most mobile phones. Search for a place to see its own numbers.`}
          </p>
        )}
        {sos && trip && (
          <p className="mt-2.5" data-testid="sos-for-trip">
            For your trip to {short(cityToday(trip))}. Somewhere else? Search for it here.
          </p>
        )}
        <Button variant="outline" onClick={handleShareLocation} className="mt-2.5 w-full">
          Send someone my location
        </Button>
      </section>

      <section>
        {children}
        <h2 className="mt-10">Near {near}</h2>
        {/* Always here: the list below is short on purpose and can miss somewhere. */}
        {(coords || known) && (
          <div className="mt-3 flex flex-wrap gap-2.5" data-testid="emergency-google">
            {searchMaps("hospital")}
            {searchMaps("police")}
          </div>
        )}
        {isLoading ? (
          <div data-testid="emergency-loading">
            <Still label="Finding hospitals and police" />
          </div>
        ) : fetchStatus === "idle" && !data && !isError ? (
          <p className="mt-3 text-muted-foreground">
            Share your location or search for a place to see nearby hospitals and police.
          </p>
        ) : (
          <>
            {failed.length > 0 && (
              <div role="alert" className="mt-3" data-testid="emergency-failed">
                <p>
                  We couldn't look up {listOf(failed.map((kind) => PLURAL[kind]))}. There may well
                  be some nearby. The numbers above still work.
                </p>
                <div className="mt-3 flex flex-wrap gap-2.5">
                  <Button
                    variant="outline"
                    onClick={() => refetch()}
                    disabled={isFetching}
                    data-testid="button-emergency-retry"
                  >
                    {isFetching ? "Looking" : "Retry"}
                  </Button>
                </div>
              </div>
            )}
            {(none || noHospital) && (
              <div className="mt-3" data-testid="emergency-none">
                <p className="text-muted-foreground">
                  {none
                    ? "We found no hospital or police station we could be sure of within 25 km. Call the number above."
                    : "We found no hospital we could be sure of within 25 km."}
                </p>
              </div>
            )}
            {jumps.length > 0 && (
              <div
                className="mt-5 flex flex-wrap gap-2 sm:gap-2.5"
                role="group"
                aria-label="Jump to"
                data-testid="emergency-jump"
              >
                {jumps.map(([kind, id]) => (
                  <Button
                    key={kind}
                    variant="outline"
                    className="flex-auto px-2 sm:flex-none sm:px-5"
                    onClick={() => jumpTo(id)}
                    data-testid={`emergency-jump-${kind}`}
                  >
                    {{ hospital: "Hospitals", police: "Police", pharmacy: "Pharmacies" }[kind]}
                  </Button>
                ))}
              </div>
            )}
            {servicesWithDistance.some((s) => s.latitude != null) && (
              <Suspense fallback={<Still label="Loading the map" />}>
                <EmergencyMap here={coords} services={servicesWithDistance} />
              </Suspense>
            )}
            {servicesWithDistance.length > 0 && (
              <ul className="rows near mt-2">
                {servicesWithDistance.map((service) => (
                  <li
                    key={service.id}
                    id={`near-${service.id}`}
                    tabIndex={-1}
                    data-testid={`emergency-service-${service.id}`}
                  >
                    <div className="min-w-0">
                      <h3>{service.name}</h3>
                      <p>
                        {service.type.charAt(0).toUpperCase() + service.type.slice(1)}
                        {service.distance && `, ${service.distance} away`}
                      </p>
                      <p className="text-muted-foreground">{service.address}</p>
                    </div>
                    <div className="flex gap-2.5">
                      <Button
                        onClick={() => handleCallService(service)}
                        variant="outline"
                        className="flex-1"
                      >
                        Call
                      </Button>
                      {service.latitude != null && service.longitude != null ? (
                        <a
                          href={directionsUrl({ lat: service.latitude, lon: service.longitude })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn flex-1"
                        >
                          Directions
                        </a>
                      ) : (
                        <Button disabled variant="outline" className="flex-1">
                          Directions
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}
