// Hospitals, police, pharmacies and embassies around a point, and which country's
// emergency numbers apply. A lookup that was refused, timed out or never got
// through is reported in `failed`: it must never look like "there's nothing here".
//
// Not counted against the daily Google ceiling (billedQuota), so nobody is refused
// a hospital because of it. The routes that call this are rate limited instead.

import { config } from "../config";
import { geocode, haversineKm } from "./transitEstimate";

export type HelpKind = "hospital" | "police" | "pharmacy" | "embassy";

export interface HelpPlace {
  id: string;
  name: string;
  type: HelpKind;
  address: string;
  coordinates: { lat: number; lon: number };
}

export interface NearbyHelp {
  services: HelpPlace[];
  /** What couldn't be looked up. Empty means every answer really came back. */
  failed: HelpKind[];
  /** "DEFAULT" when it isn't known. */
  countryCode: string;
}

type Point = { lat: number; lon: number };

const SEARCH: Record<HelpKind, { ask: string; radii: number[] }> = {
  // A village can be further than 5 km from the nearest hospital or police station.
  hospital: { ask: "type=hospital", radii: [5000, 25000] },
  police: { ask: "type=police", radii: [5000, 25000] },
  pharmacy: { ask: "type=pharmacy", radii: [5000] },
  embassy: { ask: "keyword=embassy%20consulate", radii: [5000] },
};
const KINDS = Object.keys(SEARCH) as HelpKind[];
const PER_KIND = 6;
const KEEP_MS = 60 * 60_000;

// Google files cord blood banks and homeopaths under "hospital", and streets and private
// houses under "police". So the type has to match AND the name has to say so: someone
// sent to the wrong door loses more than someone shown a shorter list.
const HOSPITAL =
  /hospital|hospice|h[oô]pit|osp[ei]dal|clinical cent|\bcent(re|er) hospitalier|krankenh|klinik|spital|sjuk(hus|huset)|sygehus|sykehus|ziekenhuis|szpital|nemocnic|bolni[ct]|больниц|госпитал|νοσοκομ|kórház|sairaala|hastane|rumah sakit|bệnh viện|โรงพยาบาล|病院|医院|醫院|병원|अस्पताल|चिकित्सालय|ఆసుపత్రి|ఆస్పత్రి|மருத்துவமனை|ಆಸ್ಪತ್ರೆ|ആശുപത്രി|হাসপাতাল|હોસ્પિટલ|ਹਸਪਤਾਲ|مستشفى|بیمارستان|ہسپتال|medical (cent(re|er)|college)|(institute|college) of medical|health cent(re|er)|trauma cent|infirmary|nursing home|\ba\s?&\s?e\b|emergency (department|room)/i;
/** Real places, but not where you go when someone is hurt. */
const NOT_FOR_EMERGENCIES =
  /blood|\bcord\b|stem ?cell|cryo|hom(o)?eo|ayur|unani|siddha\b|naturopath|acupunct|yoga|dental|dentist|\beyes?\b|ophthal|netral|\bskin|derma|cosmet|\bhair|laser|slimming|fertil|\bivf\b|physio|rehab|de-?addiction|hearing|diagnos|imaging|\bscans?\b|\blabs?\b|laborator|pharma|medicals\b|veterin|\bvets?\b|animal|\bpets?\b|university of health|hostel|canteen|quarters|equipment|suppl(y|ies|ier)|insurance|consultan/i;
const POLICE =
  /police|polic[ií]a|pol[ií]cia|polizei|polizia|\bpolis\b|politi\b|politie|policja|policie|poliisi|rendőr|poli[tț]i[ae]|policij|lögregl|gendarmer|carabinier|\bthana\b|полиц|поліц|αστυνομ|警察|交番|派出所|公安|경찰|파출소|ตำรวจ|công an|polisi\b|पुलिस|పోలీ|போலீ|காவல்|ಪೊಲೀಸ್|പോലീസ്|পুলিশ|થાણા|પોલીસ|ਪੁਲਿਸ|شرطة|پولیس|پلیس/i;
const NOT_A_STATION =
  /\b(road|rd|street|st|lane|nagar|colony|layout|quarters?|residence|residency|house|home|apartments?|villas?|nivas|nilayam|bus stop|junction|circle|parade|grounds?|club|mess|canteen|hospital|school|college|academy|training|welfare|museum|memorial|store|stores|tailors?|uniforms?|coaching|petrol|function hall|kalyana)\b/i;
// Google files chemical suppliers and medicine makers under "pharmacy" too ("Acid India").
const PHARMACY =
  /pharmac(y|ies|ist)|\bpharma\b|\bchemists?\b|drug ?(store|mart|house)|druggist|\bdrugs\b|\bmedicals?\b|medicines?\b|\bmedico(s|se)?\b|med ?plus|jan ?aushadhi|farm[aáà]c|pharmacie|apothe|apotek|apteek|apteekki|aptek|аптек|lekárn|lékárn|ljekarn|gyógyszert|eczane|φαρμακ|nhà thuốc|ร้านขายยา|薬局|薬店|ドラッグ|药店|药房|藥局|藥房|약국|صيدلي|داروخانه|फार्मेसी|मेडिकल|औषध|ఫార్మ|మెడికల్|மருந்த|ಔಷಧ|ഫാർമ|ঔষধ|ફાર્મ|\bboots\b|walgreens|\bcvs\b|rite aid|watsons|\bguardian\b|superdrug|duane reade/i;
const NOT_A_PHARMACY =
  /hom(o)?eo|ayur|unani|veterin|\bpets?\b|\bacids?\b|chemicals?\b|pharmaceutical|\bpharma (pvt|private|ltd|limited)|\blab(s|oratories)?\b|surgicals?\b|equipment|suppliers?\b|distribut|wholesale|\bcollege\b|institute|academy|medical (cent(re|er)|college)/i;
/** Real help, but listed after the places that take anyone. */
const TRAFFIC_POLICE =
  /traffic|highway patrol|stradale|tr[aáâ]nsito|verkehrspoliz|ట్రాఫిక్|ट्रैफिक|यातायात/i;
const TAKES_ANYONE = /general|multi|super ?special|government|govt|district|civil hospital/i;
const ONE_KIND_OF_CARE =
  /\bent\b|\be\.n\.t|\bear\b|\bnose\b|matern|\bwom[ae]n|gyna?ec|obstet|birth|\bchild|pa?ediatric|\bkids?\b|cancer|oncolog|(?<!sacred )\bheart\b|cardi(ac|o)|kidney|nephro|\buro|ortho|\bbones?\b|\bjoints?\b|neuro|\bbrain\b|\bspine\b|mental|psychiatr|\bchest\b|\btb\b|\bpiles\b|procto|gastro|\bliver\b|diabet/i;
const NOT_A_PLACE = ["route", "street_address", "premise", "subpremise", "intersection", "lodging"];

/** Only what Google both files under `kind` and names like one. */
function isReal(kind: HelpKind, name: string, types: string[]): boolean {
  if (!types.includes(kind) || types.some((t) => NOT_A_PLACE.includes(t))) return false;
  if (types.includes("veterinary_care")) return false;
  switch (kind) {
    case "embassy":
      return /embassy|consulate|high commission|consular/i.test(name) && !/visa|travel/i.test(name);
    case "hospital":
      return HOSPITAL.test(name) && !NOT_FOR_EMERGENCIES.test(name);
    case "police":
      // "Kothapeta Police Station, Main Road" is one; "Police Colony Road" isn't.
      return /police station|police outpost|\bthana\b/i.test(name)
        ? !/(colony|quarters|bus stop|police station (road|rd|street|st|lane))\b/i.test(name)
        : POLICE.test(name) && !NOT_A_STATION.test(name);
    case "pharmacy":
      return PHARMACY.test(name) && !NOT_A_PHARMACY.test(name);
  }
}

/** 1 for somewhere that may not take you: a traffic police post, an ENT or maternity hospital. */
function lastResort(kind: HelpKind, name: string): number {
  if (kind === "police") return Number(TRAFFIC_POLICE.test(name));
  if (kind !== "hospital" || !ONE_KIND_OF_CARE.test(name)) return 0;
  // "District Maternity Hospital" is still a maternity hospital.
  return Number(!TAKES_ANYONE.test(name) || /matern|\bent\b/i.test(name));
}

/** Throws unless Google really answered. */
async function askGoogle(kind: HelpKind, at: Point, radius: number): Promise<HelpPlace[]> {
  if (!config.GOOGLE_API_KEY) throw new Error("no key");
  const res = await fetch(
    `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${at.lat},${at.lon}` +
      `&${SEARCH[kind].ask}&radius=${radius}&key=${config.GOOGLE_API_KEY}`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: any = await res.json();
  // A refusal is a normal 200 with an empty list: only `status` tells it apart
  // from a place that has nothing.
  if (body?.status !== "OK" && body?.status !== "ZERO_RESULTS") {
    throw new Error(String(body?.status ?? "no status"));
  }
  return (body.results ?? [])
    .filter(
      (r: any) =>
        !/^CLOSED/.test(r.business_status ?? "") &&
        isReal(kind, String(r.name ?? ""), Array.isArray(r.types) ? r.types : []),
    )
    .map((r: any) => ({
      id: String(r.place_id ?? r.name),
      name: String(r.name ?? ""),
      type: kind,
      address: String(r.vicinity ?? r.formatted_address ?? ""),
      coordinates: { lat: r.geometry?.location?.lat, lon: r.geometry?.location?.lng },
    }))
    .filter(
      (p: HelpPlace) =>
        p.name &&
        Number.isFinite(p.coordinates.lat) &&
        Number.isFinite(p.coordinates.lon) &&
        haversineKm(at, p.coordinates) <= radius / 1000,
    )
    .sort(
      (a: HelpPlace, b: HelpPlace) =>
        lastResort(kind, a.name) - lastResort(kind, b.name) ||
        haversineKm(at, a.coordinates) - haversineKm(at, b.coordinates),
    )
    .slice(0, PER_KIND);
}

async function look(kind: HelpKind, at: Point): Promise<HelpPlace[]> {
  for (const radius of SEARCH[kind].radii) {
    const found = await askGoogle(kind, at, radius);
    if (found.length) return found;
  }
  return [];
}

async function countryAt({ lat, lon }: Point): Promise<string> {
  const services: [string, (body: any) => unknown][] = [
    [
      `https://nominatim.openstreetmap.org/reverse?format=json&zoom=5&lat=${lat}&lon=${lon}`,
      (body) => body?.address?.country_code,
    ],
    // Nominatim refuses Render's shared address now and then.
    [
      `https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`,
      (body) => body?.features?.[0]?.properties?.countrycode,
    ],
  ];
  for (const [url, read] of services) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": config.USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      const code = res.ok ? String(read(await res.json()) ?? "").toUpperCase() : "";
      if (/^[A-Z]{2}$/.test(code)) return code;
    } catch {
      // try the next one
    }
  }
  return "DEFAULT";
}

// ponytail: per process and cleared when it passes 500 places; fine at this scale.
const kept = new Map<string, { until: number; help: NearbyHelp }>();
export const forgetNearbyHelp = () => kept.clear();

/** `where` is "lat,lon" or a place name. */
export async function findNearbyHelp(where: string): Promise<NearbyHelp> {
  const key = where.trim().toLowerCase();
  const saved = kept.get(key);
  if (saved && saved.until > Date.now()) return saved.help;

  const pair = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(key);
  let at: Point | null = pair && { lat: Number(pair[1]), lon: Number(pair[2]) };
  if (!at) {
    at = await geocode(where).catch((err) => {
      console.warn(`[nearbyHelp] couldn't place the search: ${err?.message}`);
      return null;
    });
  }
  // Not knowing where to look isn't an answer either.
  if (!at) return { services: [], failed: [...KINDS], countryCode: "DEFAULT" };

  const point = at;
  const failed: HelpKind[] = [];
  const [countryCode, ...lists] = await Promise.all([
    countryAt(point),
    ...KINDS.map((kind) =>
      look(kind, point).catch((err) => {
        failed.push(kind);
        // The status is the whole diagnosis. No place, no key, no person.
        console.warn(`[nearbyHelp] ${kind} lookup failed: ${err?.name} ${err?.message}`);
        return [] as HelpPlace[];
      }),
    ),
  ]);
  const help = { services: lists.flat(), failed, countryCode };
  if (help.services.length && !failed.length && countryCode !== "DEFAULT") {
    if (kept.size > 500) kept.clear();
    kept.set(key, { until: Date.now() + KEEP_MS, help });
  }
  return help;
}
