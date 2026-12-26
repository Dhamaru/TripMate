import { handPicked, type HAND_PICKED } from "@shared/handPicked";
import goaLg from "@/assets/destinations/goa-lg.webp";
import goaSm from "@/assets/destinations/goa-sm.webp";
import hyderabadLg from "@/assets/destinations/hyderabad-lg.webp";
import hyderabadSm from "@/assets/destinations/hyderabad-sm.webp";
import jaipurLg from "@/assets/destinations/jaipur-lg.webp";
import jaipurSm from "@/assets/destinations/jaipur-sm.webp";
import manaliLg from "@/assets/destinations/manali-lg.webp";
import manaliSm from "@/assets/destinations/manali-sm.webp";
import munnarLg from "@/assets/destinations/munnar-lg.webp";
import munnarSm from "@/assets/destinations/munnar-sm.webp";
import ootyLg from "@/assets/destinations/ooty-lg.webp";
import ootySm from "@/assets/destinations/ooty-sm.webp";
import pondicherryLg from "@/assets/destinations/pondicherry-lg.webp";
import pondicherrySm from "@/assets/destinations/pondicherry-sm.webp";
import varanasiLg from "@/assets/destinations/varanasi-lg.webp";
import varanasiSm from "@/assets/destinations/varanasi-sm.webp";
import mumbaiLg from "@/assets/destinations/mumbai-lg.webp";
import mumbaiSm from "@/assets/destinations/mumbai-sm.webp";
import delhiLg from "@/assets/destinations/delhi-lg.webp";
import delhiSm from "@/assets/destinations/delhi-sm.webp";
import bengaluruLg from "@/assets/destinations/bengaluru-lg.webp";
import bengaluruSm from "@/assets/destinations/bengaluru-sm.webp";
import chennaiLg from "@/assets/destinations/chennai-lg.webp";
import chennaiSm from "@/assets/destinations/chennai-sm.webp";
import agraLg from "@/assets/destinations/agra-lg.webp";
import agraSm from "@/assets/destinations/agra-sm.webp";
import udaipurLg from "@/assets/destinations/udaipur-lg.webp";
import udaipurSm from "@/assets/destinations/udaipur-sm.webp";
import vijayawadaLg from "@/assets/destinations/vijayawada-lg.webp";
import vijayawadaSm from "@/assets/destinations/vijayawada-sm.webp";
import visakhapatnamLg from "@/assets/destinations/visakhapatnam-lg.webp";
import visakhapatnamSm from "@/assets/destinations/visakhapatnam-sm.webp";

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
  licenseUrl?: string;
  sourceUrl: string;
}

// Only photos whose author and licence we know go in here. Other places use
// the photo the server found, with its credit: see lib/tripPhoto.
const PHOTOS: Record<(typeof HAND_PICKED)[number], DestinationPhoto> = {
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
  ooty: {
    lg: ootyLg,
    sm: ootySm,
    alt: "Boats on Ooty lake below a wooded hill",
    focus: "25% 50%",
    veil: 0.6,
    author: "Vinayaraj",
    license: "CC BY-SA 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Ooty_lake.jpg",
  },
  pondicherry: {
    lg: pondicherryLg,
    sm: pondicherrySm,
    alt: "Pondicherry's coastline and rooftops from the lighthouse",
    focus: "30% 50%",
    veil: 0.57,
    author: "Karthik Easvur",
    license: "CC BY-SA 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Pondicherry-Rock_beach_aerial_view.jpg",
  },
  munnar: {
    lg: munnarLg,
    sm: munnarSm,
    alt: "Hills of Eravikulam National Park near Munnar",
    focus: "40% 50%",
    veil: 0.6,
    author: "Mike Prince",
    license: "CC BY 2.0",
    licenseUrl: "https://creativecommons.org/licenses/by/2.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Eravikulam_National_Park_(49444006652).jpg",
  },
  varanasi: {
    lg: varanasiLg,
    sm: varanasiSm,
    alt: "Boats moored below the ghats of Varanasi",
    focus: "55% 60%",
    veil: 0.57,
    author: "Saaremees",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Dasaswamedh_ghat-varanasi_india-andres_larin.jpg",
  },
  hyderabad: {
    lg: hyderabadLg,
    sm: hyderabadSm,
    alt: "The Charminar in Hyderabad on a clear evening",
    focus: "49% 45%",
    veil: 0.6,
    author: "Hari Om Prakash",
    license: "CC BY-SA 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Charminar,_Hyderabad,_Telangana.jpg",
  },
  mumbai: {
    lg: mumbaiLg,
    sm: mumbaiSm,
    alt: "Gulls around the Gateway of India at sunrise",
    focus: "35% 45%",
    veil: 0.57,
    author: "Kush Jain",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Gateway_of_India_morning_shot.jpg",
  },
  delhi: {
    lg: delhiLg,
    sm: delhiSm,
    alt: "Humayun's Tomb reflected in its pool",
    focus: "50% 40%",
    veil: 0.53,
    author: "Shagil Kannur",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Humayun's_tomb_by_Shagil_Kannur_4.jpg",
  },
  bengaluru: {
    lg: bengaluruLg,
    sm: bengaluruSm,
    alt: "The Vidhana Soudha lit up at night",
    focus: "72% 40%",
    veil: 0.53,
    author: "Sai23ganesh",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Vidhana_Soudha_in_night_4.jpg",
  },
  chennai: {
    lg: chennaiLg,
    sm: chennaiSm,
    alt: "Kapaleeshwarar Temple across its tank in Mylapore",
    focus: "54% 45%",
    veil: 0.61,
    author: "N. Vivekananthamoorthy",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0",
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Kapaleeshwarar_Temple,_Mylapore,_Chennai,_India.jpg",
  },
  agra: {
    lg: agraLg,
    sm: agraSm,
    alt: "The Taj Mahal and its reflection in the long pool",
    focus: "50% 40%",
    veil: 0.6,
    author: "Nelson C Simon",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Reflection_of_the_Taj_Mahal.jpg",
  },
  udaipur: {
    lg: udaipurLg,
    sm: udaipurSm,
    alt: "The Taj Lake Palace on Lake Pichola",
    focus: "65% 45%",
    veil: 0.61,
    author: "Vyacheslav Argenberg",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Udaipur,_India,_Taj_Lake_Palace.jpg",
  },
  vijayawada: {
    lg: vijayawadaLg,
    sm: vijayawadaSm,
    alt: "Boats on the Krishna below Prakasam Barrage and Indrakeeladri hill",
    focus: "40% 50%",
    veil: 0.54,
    author: "iMahesh",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Indrakeeladri_and_Prakasam_Barrage_from_Tadepalli_(02).jpg",
  },
  visakhapatnam: {
    lg: visakhapatnamLg,
    sm: visakhapatnamSm,
    alt: "Waves on Rushikonda beach from above",
    focus: "45% 50%",
    veil: 0.59,
    author: "iMahesh",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Aerial_view_of_Rushikonda_beach.jpg",
  },
};

/** "Goa, India" and "North Goa" both find Goa; "Goalpara" doesn't. */
export function destinationPhoto(destination?: string): DestinationPhoto | null {
  const key = handPicked(destination);
  return key ? PHOTOS[key] : null;
}
