import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import "./tools.css";

interface EmergencyService {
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
  countryCode: string;
  sosNumbers: {
    police: string;
    medical: string;
    fire: string;
    common: string;
  };
}

interface EmergencyServicesProps {
  location?: string;
  coords?: { lat: number; lon: number } | null;
  /** The place search, shown between the numbers and what's nearby. */
  children?: ReactNode;
}

export function EmergencyServices({
  location = "Current Location",
  coords: propCoords,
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
  const { data, isLoading, isError, refetch, fetchStatus } = useQuery<EmergencyResponse>({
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
      if (Array.isArray(json)) {
        return {
          services: json,
          countryCode: "Unknown",
          sosNumbers: { police: "100", medical: "108", fire: "101", common: "112" },
        };
      }
      return json;
    },
    staleTime: 30_000,
  });

  const emergencyServices = data?.services || [];
  const sosNumbers = data?.sosNumbers || {
    police: "112",
    medical: "112",
    fire: "112",
    common: "112",
  };
  const countryCode = data?.countryCode || "Unknown";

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

  const handleSOSCall = () => dial(sosNumbers.common || "112", "emergency help");

  const handleShareLocation = async () => {
    const shareText = `Help! I need emergency assistance. My approximate location is ${locString}. Sent from TripMate.`;
    const shareUrl = coords ? `https://www.google.com/maps?q=${coords.lat},${coords.lon}` : "";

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

  const handleGetDirections = (service: EmergencyService) => {
    const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${service.latitude},${service.longitude}&travelmode=driving`;
    window.open(mapsUrl, "_blank");
  };

  const known = countryCode !== "Unknown";
  let country = countryCode;
  try {
    country = new Intl.DisplayNames("en", { type: "region" }).of(countryCode) ?? countryCode;
  } catch {
    // Not a region code; show it as it came.
  }
  const near = locString && !/^current location$/i.test(locString) ? locString : "you";
  const numbers = [
    ["Police", sosNumbers.police],
    ["Ambulance", sosNumbers.medical],
    ["Fire", sosNumbers.fire],
  ];

  return (
    <div data-testid="emergency-services" className="split">
      <section className="split-stay">
        <PageHead title="Emergency" className="mb-5" />
        <button type="button" className="sos" onClick={handleSOSCall} data-testid="button-sos">
          <span>{known ? `Emergency number in ${country}` : "Emergency number"}</span>
          <strong>Call {sosNumbers.common || "112"}</strong>
        </button>
        <div className="numbers">
          {numbers.map(([label, number]) => (
            <button key={label} type="button" onClick={() => dial(number, label.toLowerCase())}>
              <span>{label}</span>
              <strong>{number}</strong>
            </button>
          ))}
        </div>
        <Button variant="outline" onClick={handleShareLocation} className="mt-2.5 w-full">
          Send someone my location
        </Button>
      </section>

      <section>
        {children}
        <h2 className="mt-10">Near {near}</h2>
        {isLoading ? (
          <div data-testid="emergency-loading">
            <Still label="Finding hospitals and police" />
          </div>
        ) : isError ? (
          <div role="alert" className="mt-3">
            <p>Nearby hospitals and police didn't load. The numbers above still work.</p>
            <Button variant="outline" onClick={() => refetch()} className="mt-3">
              Try again
            </Button>
          </div>
        ) : fetchStatus === "idle" && !data ? (
          <p className="mt-3 text-muted-foreground">
            Share your location or search for a place to see nearby hospitals and police.
          </p>
        ) : servicesWithDistance.length === 0 ? (
          <p className="mt-3 text-muted-foreground">
            We found nothing listed nearby. Call the number above.
          </p>
        ) : (
          <ul className="rows near mt-2">
            {servicesWithDistance.map((service) => (
              <li key={service.id} data-testid={`emergency-service-${service.id}`}>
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
                  <Button
                    onClick={() => handleGetDirections(service)}
                    disabled={service.latitude == null || service.longitude == null}
                    variant="outline"
                    className="flex-1"
                  >
                    Directions
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
