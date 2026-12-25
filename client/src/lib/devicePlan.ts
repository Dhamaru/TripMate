import { addLegs, isStandIn, kmBetween, spreadOver } from "@shared/realPlaces";

export interface FoundPlace {
  name: string;
  address: string;
  lat: number;
  lon: number;
}

/** Nearest next, so each day's stops are close together. */
function inWalkingOrder(places: FoundPlace[]): FoundPlace[] {
  const left = [...new Map(places.map((p) => [p.name, p])).values()].filter(
    (p) => !isStandIn(p.name),
  );
  const out = left.splice(0, 1);
  while (left.length) {
    const last = out[out.length - 1];
    const near = left.reduce((a, b) => (kmBetween(last, b) < kmBetween(last, a) ? b : a));
    out.push(...left.splice(left.indexOf(near), 1));
  }
  return out;
}

const stop = (p: FoundPlace, time: string, type: string, duration_minutes: number) => ({
  time,
  title: p.name,
  placeName: p.name,
  address: p.address,
  type,
  lat: p.lat,
  lon: p.lon,
  entryFee: 0,
  duration_minutes,
});

/**
 * The planner of last resort, built in the browser from places the map search
 * found. When they run out, days get fewer stops. Null when it found nothing.
 */
export function planFromPlaces(sights: FoundPlace[], eats: FoundPlace[], days: number) {
  const see = inWalkingOrder(sights);
  const eat = inWalkingOrder(eats);
  if (!see.length && !eat.length) return null;
  const meals = spreadOver(eat, days, 2);
  const itinerary = spreadOver(see, days, 3).map((places, i) => {
    const [lunch, dinner] = meals[i];
    const activities = [
      ...places.slice(0, 1).map((p) => stop(p, "09:00 AM", "sightseeing", 90)),
      ...(lunch ? [stop(lunch, "01:00 PM", "restaurant", 60)] : []),
      ...places.slice(1).map((p, j) => stop(p, j ? "05:00 PM" : "03:00 PM", "sightseeing", 90)),
      ...(dinner ? [stop(dinner, "07:30 PM", "restaurant", 75)] : []),
    ];
    addLegs(activities);
    return { day: i + 1, activities };
  });
  return { itinerary, fewPlaces: see.length < days * 2 };
}
