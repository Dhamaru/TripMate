import goaLg from "@/assets/destinations/goa-lg.webp";
import goaSm from "@/assets/destinations/goa-sm.webp";
import jaipurLg from "@/assets/destinations/jaipur-lg.webp";
import jaipurSm from "@/assets/destinations/jaipur-sm.webp";
import manaliLg from "@/assets/destinations/manali-lg.webp";
import manaliSm from "@/assets/destinations/manali-sm.webp";

export interface DestinationPhoto {
  lg: string;
  sm: string;
  /** What the picture shows, for people who can't see it. */
  alt: string;
  /** CSS object-position that survives both portrait and landscape crops. */
  focus: string;
  /** How dark the scroll hero's veil must be for 4.5:1 text on this sky. */
  veil: number;
  author: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
}

// Only photos whose author and licence we know go in here. The image URLs
// stored on trips (Places, Wikipedia page images) carry neither, so they are
// deliberately not used where a credit is required.
const PHOTOS: Record<string, DestinationPhoto> = {
  goa: {
    lg: goaLg,
    sm: goaSm,
    alt: "Rock pools on Anjuna beach at dusk",
    focus: "40% 50%",
    veil: 0.57,
    author: "Jennifer Rose Stankowski",
    license: "CC BY-SA 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Anjuna_Beach,_Goa,_India.JPG",
  },
  jaipur: {
    lg: jaipurLg,
    sm: jaipurSm,
    alt: "Hawa Mahal seen through a scalloped arch",
    focus: "50% 35%",
    veil: 0.5,
    author: "Jakub Hałun",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Hawa_Mahal_(The_Palace_of_Winds)_in_Jaipur,_20191218_1201_9174.jpg",
  },
  manali: {
    lg: manaliLg,
    sm: manaliSm,
    alt: "Snow-streaked peak above Solang Valley",
    focus: "50% 45%",
    veil: 0.62,
    author: "Biswarup Ganguly",
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0",
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Snow-capped_Peak_-_Solang_Valley_-_Kullu_2014-05-10_2595.JPG",
  },
};

/** "Goa, India" and "North Goa" both find Goa; "Goalpara" doesn't. */
export function destinationPhoto(destination?: string): DestinationPhoto | null {
  const words = (destination || "").toLowerCase().split(/[^\p{L}]+/u);
  const key = Object.keys(PHOTOS).find((k) => words.includes(k));
  return key ? PHOTOS[key] : null;
}
