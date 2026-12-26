import { sortByTime } from "@/components/room/RoomParts";

export interface MapStop {
  act: any;
  dayIndex: number;
  actIndex: number;
  /** Place in the day's visit order, counting stops we can't put on a map. */
  order: number;
  /** null when the stop has no location. */
  lat: number | null;
  lon: number | null;
}

/** Each day's stops in the order they're visited. */
export function stopsByDay(itinerary: any[] = []): MapStop[][] {
  return itinerary.map((day, dayIndex) => {
    const activities: any[] = Array.isArray(day?.activities) ? day.activities : [];
    return sortByTime(activities).map((act, i) => {
      const lat = Number(act.lat ?? act.latitude ?? act.coords?.lat);
      const lon = Number(act.lon ?? act.lng ?? act.longitude ?? act.coords?.lon);
      const placed = Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0;
      return {
        act,
        dayIndex,
        actIndex: activities.indexOf(act),
        order: i + 1,
        lat: placed ? lat : null,
        lon: placed ? lon : null,
      };
    });
  });
}

export const pinKey = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`;
