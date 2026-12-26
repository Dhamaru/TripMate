export interface LocalLanguage {
  name: string;
  /** "Hello" and "Thank you": as written there, and how to say it when the letters don't show it. */
  phrases: { en: string; local: string; say?: string }[];
}

const speak = (name: string, hello: string, thanks: string): LocalLanguage => ({
  name,
  phrases: [
    ["Hello", hello],
    ["Thank you", thanks],
  ].map(([en, text]) => {
    const [local, say] = text.split("|");
    return { en, local, ...(say ? { say } : {}) };
  }),
});

const HINDI = speak("Hindi", "नमस्ते|namaste", "धन्यवाद|dhanyavaad");
const TELUGU = speak("Telugu", "నమస్కారం|namaskaram", "ధన్యవాదాలు|dhanyavaadaalu");
const TAMIL = speak("Tamil", "வணக்கம்|vanakkam", "நன்றி|nandri");
const BENGALI = speak("Bengali", "নমস্কার|nomoshkar", "ধন্যবাদ|dhonnobad");
const ENGLISH: LocalLanguage = { name: "English", phrases: [] };
const FRENCH = speak("French", "Bonjour", "Merci");
const GERMAN = speak("German", "Hallo", "Danke");
const ARABIC = speak("Arabic", "مرحبا|marhaba", "شكرا|shukran");

/** The language most visitors will meet first. India goes by state. */
const BY_STATE: Record<string, LocalLanguage> = {
  "andhra pradesh": TELUGU,
  telangana: TELUGU,
  "tamil nadu": TAMIL,
  puducherry: TAMIL,
  karnataka: speak("Kannada", "ನಮಸ್ಕಾರ|namaskara", "ಧನ್ಯವಾದಗಳು|dhanyavaadagalu"),
  kerala: speak("Malayalam", "നമസ്കാരം|namaskaram", "നന്ദി|nandi"),
  maharashtra: speak("Marathi", "नमस्कार|namaskar", "धन्यवाद|dhanyavaad"),
  goa: speak("Konkani", "नमस्कार|namaskar", "देव बरें करूं|dev borem korum"),
  gujarat: speak("Gujarati", "નમસ્તે|namaste", "આભાર|aabhaar"),
  "west bengal": BENGALI,
  tripura: BENGALI,
  punjab: speak("Punjabi", "ਸਤ ਸ੍ਰੀ ਅਕਾਲ|sat sri akaal", "ਧੰਨਵਾਦ|dhannvaad"),
  odisha: speak("Odia", "ନମସ୍କାର|namaskar", "ଧନ୍ୟବାଦ|dhanyabaad"),
  assam: speak("Assamese", "নমস্কাৰ|nomoskar", "ধন্যবাদ|dhonyobad"),
  ...Object.fromEntries(
    [
      "delhi",
      "uttar pradesh",
      "uttarakhand",
      "himachal pradesh",
      "rajasthan",
      "madhya pradesh",
      "chhattisgarh",
      "bihar",
      "jharkhand",
      "haryana",
      "chandigarh",
    ].map((s) => [s, HINDI]),
  ),
};

const BY_COUNTRY: Record<string, LocalLanguage> = {
  US: ENGLISH,
  GB: ENGLISH,
  AU: ENGLISH,
  NZ: ENGLISH,
  IE: ENGLISH,
  FR: FRENCH,
  DE: GERMAN,
  AT: GERMAN,
  AE: ARABIC,
  EG: ARABIC,
  QA: ARABIC,
  OM: ARABIC,
  BD: BENGALI,
  JP: speak("Japanese", "こんにちは|konnichiwa", "ありがとうございます|arigatou gozaimasu"),
  CN: speak("Mandarin", "你好|nee how", "谢谢|shyeh-shyeh"),
  KR: speak("Korean", "안녕하세요|annyeonghaseyo", "감사합니다|gamsahamnida"),
  TH: speak("Thai", "สวัสดี|sawasdee", "ขอบคุณ|khop khun"),
  VN: speak("Vietnamese", "Xin chào|sin chow", "Cảm ơn|gahm uhn"),
  ID: speak("Indonesian", "Halo", "Terima kasih"),
  MY: speak("Malay", "Helo", "Terima kasih"),
  NP: speak("Nepali", "नमस्ते|namaste", "धन्यवाद|dhanyabaad"),
  LK: speak("Sinhala", "ආයුබෝවන්|ayubowan", "ස්තූතියි|sthuthiyi"),
  ES: speak("Spanish", "Hola", "Gracias"),
  MX: speak("Spanish", "Hola", "Gracias"),
  IT: speak("Italian", "Buongiorno", "Grazie"),
  PT: speak("Portuguese", "Olá", "Obrigado, or obrigada if you're a woman"),
  NL: speak("Dutch", "Hallo", "Dank je wel"),
  GR: speak("Greek", "Γεια σας|yia sas", "Ευχαριστώ|efharisto"),
  TR: speak("Turkish", "Merhaba", "Teşekkürler"),
};

/** Null where we don't have checked words: better nothing than a guess. */
export function localLanguage(country: string, state = ""): LocalLanguage | null {
  return (country === "IN" ? BY_STATE[state.trim().toLowerCase()] : BY_COUNTRY[country]) ?? null;
}
