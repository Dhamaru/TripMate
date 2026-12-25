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
 * The photo for a trip, best first: ours, Wikipedia's, Google's, or null for the
 * plain poster. Nothing shows without a credit. Call `onError` if it won't load.
 */
export function useTripPhoto(destination?: string, image?: TripImage) {
  const [failed, setFailed] = useState("");
  const ours = destinationPhoto(destination);
  const place = ours ? "" : placeUrl(image);
  // Google's terms don't let us store who took it, so ask each time.
  const { data: byGoogle } = useQuery<ImageCredit>({
    queryKey: ["place-photo-credit", place],
    queryFn: () => apiRequestJson("GET", `${place}&credit=1`),
    enabled: Boolean(place),
    retry: false,
    staleTime: Infinity,
  });
  const url = image?.imageUrl ?? "";
  const credit = place
    ? byGoogle
    : /^https:\/\/[a-z.]*\.wikimedia\.org\//.test(url)
      ? image?.imageCredit
      : undefined;
  const found =
    credit && url !== failed && !FUNERAL.test(url)
      ? {
          sm: url,
          lg: url,
          alt: image?.imageCaption || destination || "",
          focus: "50% 50%",
          // Any sky, even a white one, still leaves 4.5:1 for the words on it.
          veil: 0.65,
          ...credit,
        }
      : null;
  return { photo: ours ?? found, onError: () => setFailed(url) };
}

export type TripPhoto = ReturnType<typeof useTripPhoto>;
