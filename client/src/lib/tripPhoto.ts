import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { destinationPhoto } from "./destinationPhoto";
import { apiRequestJson } from "./queryClient";
import { FUNERAL } from "@shared/handPicked";
import type { ImageCredit, Trip } from "@/types/api.types";

type TripImage = Pick<Trip, "imageUrl" | "imageCaption" | "imageCredit">;

/** Whether the server should look for a photo: none of ours, and none it can credit. */
export const needsPhoto = (trip: TripImage & { destination?: string }) =>
  !destinationPhoto(trip.destination) && !trip.imageCredit && !placeUrl(trip);

const placeUrl = (image?: TripImage) =>
  image?.imageUrl?.startsWith("/api/v1/places/photo?placeId=") ? image.imageUrl : "";

/**
 * The photo for a trip, best first: ours, Google's, Wikipedia's, or null for the
 * plain poster. Nothing shows without a credit. Call `onError` if it won't load.
 */
export function useTripPhoto(destination?: string, image?: TripImage) {
  const [failed, setFailed] = useState("");
  const ours = destinationPhoto(destination);
  const place = ours ? "" : placeUrl(image);
  // Google's terms don't let us store who took it, so ask each time.
  const { data: byGoogle, isError: noGoogle } = useQuery<ImageCredit>({
    queryKey: ["place-photo-credit", place],
    queryFn: () => apiRequestJson("GET", `${place}&credit=1`),
    enabled: Boolean(place),
    retry: false,
    staleTime: Infinity,
  });
  // Over Google's limit for today, or gone: Wikipedia may have one meanwhile.
  const [placeFailed, setPlaceFailed] = useState("");
  const { data: spare } = useQuery<TripImage>({
    queryKey: ["trip-photo", destination, "spare"],
    // Plain fetch: signed-out visitors of a shared trip get no spare, which is not an error.
    queryFn: async () => {
      const q = encodeURIComponent(destination ?? "");
      const res = await fetch(`/api/v1/places/trip-photo?google=0&destination=${q}`);
      return res.ok ? res.json() : {};
    },
    enabled: Boolean(place && destination) && (noGoogle || placeFailed === place),
    retry: false,
    staleTime: Infinity,
  });
  const shown = spare?.imageUrl ? spare : image;
  const url = shown?.imageUrl ?? "";
  const credit = placeUrl(shown)
    ? byGoogle
    : /^https:\/\/[a-z.]*\.wikimedia\.org\//.test(url)
      ? shown?.imageCredit
      : undefined;
  const found =
    credit && url !== failed && !FUNERAL.test(url)
      ? {
          sm: url,
          lg: url,
          alt: shown?.imageCaption || destination || "",
          focus: "50% 50%",
          // Any sky, even a white one, still leaves 4.5:1 for the words on it.
          veil: 0.65,
          ...credit,
        }
      : null;
  const onError = () => {
    setFailed(url);
    if (placeUrl(shown)) setPlaceFailed(url);
  };
  return { photo: ours ?? found, onError };
}

export type TripPhoto = ReturnType<typeof useTripPhoto>;
