import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stage } from "@/components/room/RoomParts";
import { directionsUrl } from "@/lib/directions";
import { needsPhoto, useTripPhoto } from "@/lib/tripPhoto";

const credit = {
  author: "Asha",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Hampi.jpg",
};
const wiki = "https://upload.wikimedia.org/thumb/1280px-Hampi.jpg";
const place = "/api/v1/places/photo?placeId=ChIJ1234567890";

function Hero({ destination, ...image }: any) {
  return <Stage destination={destination} image={useTripPhoto(destination, image)} />;
}
const show = (props: any) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Hero {...props} />
    </QueryClientProvider>,
  );
const photo = () => document.querySelector(".stage-photo");

describe("Trip photo", () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ...credit,
            author: "Ravi",
            license: "Google Maps",
            src: "data:image/jpeg;base64,AA",
          }),
          {
            headers: { "Content-Type": "application/json" },
          },
        ),
    ) as any;
  });

  it("puts our own photo first", () => {
    show({ destination: "Goa, India", imageUrl: wiki, imageCredit: credit });
    expect(photo()?.getAttribute("src")).not.toBe(wiki);
    expect(screen.getByText(/Jennifer Rose/)).toBeInTheDocument();
  });

  it("shows Wikipedia's with its credit, and the poster if it won't load", () => {
    show({ destination: "Hampi", imageUrl: wiki, imageCredit: credit });
    expect(photo()).toHaveAttribute("src", wiki);
    expect(screen.getByText("Photo: Asha")).toHaveAttribute("href", credit.sourceUrl);
    fireEvent.error(photo()!);
    expect(photo()).toBeNull();
    expect(screen.queryByText("Photo: Asha")).toBeNull();
    expect(screen.getByRole("heading", { name: "Hampi" })).toBeInTheDocument();
  });

  it("never shows a cremation, even one saved on an older trip", () => {
    const imageUrl = "https://thumb.wikimedia.org/1280px-Ghats,_Cremation_ceremony.jpg";
    show({ destination: "Kanauj", imageUrl, imageCredit: credit });
    expect(photo()).toBeNull();
  });

  it("gets Google's photo and who took it in one request", async () => {
    show({ destination: "Hampi", imageUrl: place });
    expect(photo()).toBeNull();
    await waitFor(() => expect(photo()).toHaveAttribute("src", "data:image/jpeg;base64,AA"));
    expect(screen.getByText("Photo: Ravi")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1); // each request is paid for
  });

  it("shows Wikipedia's meanwhile when Google's is over its limit", async () => {
    const asked: string[] = [];
    globalThis.fetch = vi.fn(async (url: string) => {
      asked.push(url);
      return url.includes("trip-photo")
        ? new Response(JSON.stringify({ imageUrl: wiki, imageCredit: credit }))
        : new Response("", { status: 404 });
    }) as any;
    show({ destination: "Hampi", imageUrl: place });
    await waitFor(() => expect(photo()).toHaveAttribute("src", wiki));
    expect(screen.getByText("Photo: Asha")).toBeInTheDocument();
    expect(asked.at(-1)).toContain("google=0");
  });

  it("never shows a photo it can't credit, or one from somewhere else", () => {
    show({ destination: "Hampi", imageUrl: wiki });
    show({ destination: "Hampi", imageUrl: "/api/v1/places/photo?ref=old" });
    show({ destination: "Hampi", imageUrl: "https://evil.example/x.png", imageCredit: credit });
    expect(photo()).toBeNull();
  });

  it("asks for a photo only when there's none it can use", () => {
    expect(needsPhoto({ destination: "Goa" })).toBe(false);
    expect(needsPhoto({ destination: "Hampi" })).toBe(true);
    expect(needsPhoto({ destination: "Hampi", imageUrl: "/api/v1/places/photo?ref=old" })).toBe(
      true,
    );
    expect(needsPhoto({ destination: "Hampi", imageUrl: wiki, imageCredit: credit })).toBe(false);
    expect(needsPhoto({ destination: "Hampi", imageUrl: place })).toBe(false);
  });

  it("hands directions to Google Maps", () => {
    expect(directionsUrl({ lat: 15.5, lon: 73.9 })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=15.5%2C73.9",
    );
    expect(directionsUrl(" Old Goa & back ")).toContain("destination=Old+Goa+%26+back");
  });
});
