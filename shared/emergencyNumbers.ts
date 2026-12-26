export interface SosNumbers {
  police: string;
  medical: string;
  fire: string;
  common: string;
}

/** By ISO country code. Checked against emergencySource() in December 2026. */
export const COUNTRY_SOS: Record<string, SosNumbers> = {
  IN: { police: "100", medical: "108", fire: "101", common: "112" },
  US: { police: "911", medical: "911", fire: "911", common: "911" },
  GB: { police: "999", medical: "999", fire: "999", common: "999" },
  AU: { police: "000", medical: "000", fire: "000", common: "000" },
  CA: { police: "911", medical: "911", fire: "911", common: "911" },
  DE: { police: "110", medical: "112", fire: "112", common: "112" },
  FR: { police: "17", medical: "15", fire: "18", common: "112" },
  JP: { police: "110", medical: "119", fire: "119", common: "110" },
  CN: { police: "110", medical: "120", fire: "119", common: "110" },
  SG: { police: "999", medical: "995", fire: "995", common: "999" },
  AE: { police: "999", medical: "998", fire: "997", common: "999" },
  TH: { police: "191", medical: "1669", fire: "199", common: "191" },
};

/** What mobile networks route to local help almost everywhere. */
export const ANYWHERE_SOS = "112";

export interface SosSource {
  name: string;
  url: string;
}

const WIKIPEDIA: SosSource = {
  name: "Wikipedia's list of emergency numbers",
  url: "https://en.wikipedia.org/wiki/List_of_emergency_telephone_numbers",
};

/** The page that gives a country's numbers: its government's where we've checked one. */
const GOVERNMENT: Record<string, SosSource> = {
  IN: { name: "112.gov.in, Government of India", url: "https://112.gov.in/about" },
};

export const emergencySource = (code: string): SosSource => GOVERNMENT[code] ?? WIKIPEDIA;
