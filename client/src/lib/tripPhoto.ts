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
  // The picture and who took it, for this page only: Google's terms allow no stored
  // copy. Past Google's daily limit the server answers with Wikipedia's instead.
  const { data: fetched } = useQuery<ImageCredit & { src: string }>({
    queryKey: ["place-photo", place],
    queryFn: () => apiRequestJson("GET", place),
    enabled: Boolean(place),
    retry: false,
    staleTime: Infinity,
  });
  const { src = image?.imageUrl ?? "", ...by } = (place && fetched) || {};
  const credit = place
    ? fetched && (by as ImageCredit)
    : /^https:\/\/[a-z.]*\.wikimedia\.org\//.test(src)
      ? image?.imageCredit
      : undefined;
  const found =
    credit && src !== failed && !FUNERAL.test(src)
      ? {
          sm: src,
          lg: src,
          alt: image?.imageCaption || destination || "",
          focus: "50% 50%",
          // Any sky, even a white one, still leaves 4.5:1 for the words on it.
          veil: 0.65,
          ...credit,
        }
      : null;
  const onError = () => setFailed(src);
  return { photo: ours ?? found, onError };
}

export type TripPhoto = ReturnType<typeof useTripPhoto>;
