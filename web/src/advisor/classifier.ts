import type {
  AdvisorIntentId,
  AdvisorLang,
  ClassificationResult,
  GuardReason,
  IntentScore,
} from "./types.ts";

type SupportedIntent = Exclude<AdvisorIntentId, "unsupported">;

interface IntentSpec {
  id: SupportedIntent;
  /** Exact multi-word phrases (strong domain signal). */
  phrases: readonly string[];
  /** Weighted stems/keywords across English, Tamil script, and Tanglish. */
  keywords: readonly [string, number][];
}

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;

const TANGLISH_MARKERS = new Set([
  "minsaaram",
  "minsaram",
  "semippu",
  "semipu",
  "thittam",
  "veenaana",
  "veenana",
  "kattanam",
  "velai",
  "ulagam",
  "epdi",
  "eppadi",
  "evlo",
  "evvalavu",
  "enna",
  "yaar",
  "naalai",
  "indru",
  "inniku",
  "karban",
  "padhivu",
  "pathivu",
]);

/** Out-of-domain or unsupported requests that the local assistant must refuse clearly. */
const OUT_OF_DOMAIN_PATTERNS: readonly { re: RegExp; reason: GuardReason; cue: string }[] = [
  {
    re: /\b(weather|forecast|rain|temperature outside|cricket|ipl|score|movie|cinema|recipe|joke|poem|song|horoscope|astrology|politics|election|minister|bitcoin|crypto|stock price|share price|nifty|sensex|translate my email|write python|write code|homework)\b/i,
    reason: "out_of_domain",
    cue: "non-plant topic",
  },
  {
    re: /(வானிலை|மழை|கிரிக்கெட்|சினிமா|பாடல்|ஜோக்|கவிதை|பங்கு சந்தை|அரசியல்|சமையல்|ஜாதகம்)/,
    reason: "out_of_domain",
    cue: "ஆலைக்கு அப்பாற்பட்ட கேள்வி",
  },
  {
    re: /\b(turn off|shut down|trip|stop the furnace|control plc|override breaker|change setpoint|send real whatsapp|message my boss|edit meter|delete reading|modify database|hack)\b/i,
    reason: "unsupported_action",
    cue: "plant control / write action",
  },
  {
    re: /(ஃபர்னஸை நிறுத்து|மின்சாரத்தை நிறுத்து|பிஎல்சி|நேரடி கட்டுப்பாடு|உண்மையான வாட்ஸ்அப் அனுப்பு)/,
    reason: "unsupported_action",
    cue: "கட்டுப்பாட்டு கட்டளை ஆதரிக்கப்படவில்லை",
  },
  {
    re: /\b(live customer|real customer|client list|testimonial|signed contract|accredited cbam certificate|official eu audit|guaranteed savings|legal advice|medical advice|tax filing)\b/i,
    reason: "unsupported_action",
    cue: "unverified external claim",
  },
];

const INTENT_SPECS: readonly IntentSpec[] = [
  {
    id: "lead_heat",
    phrases: [
      "lead finding",
      "lead heat",
      "lead holding",
      "long hold",
      "furnace holding",
      "holding waste",
      "holding excess",
      "mould delay",
      "mold delay",
      "heat 20261128",
      "36 min",
      "ஹோல்டிங் வீண்",
      "நீண்ட ஹோல்டிங்",
      "முக்கிய கண்டறிதல்",
      "முக்கிய ஹீட்",
      "மோல்டு தாமதம்",
    ],
    keywords: [
      ["hold", 2.4],
      ["holding", 2.8],
      ["lead", 1.8],
      ["mould", 1.8],
      ["mold", 1.8],
      ["delay", 1.6],
      ["excess", 1.5],
      ["20261128", 3.0],
      ["tapping", 1.2],
      ["furnace", 0.9],
      ["heat", 0.8],
      ["ஹோல்டிங்", 3.0],
      ["தாமதம்", 2.0],
      ["மோல்டு", 1.8],
      ["மோல்ட்", 1.8],
      ["முக்கிய", 1.2],
      ["ஹீட்", 0.9],
    ],
  },
  {
    id: "actions_waste",
    phrases: [
      "open actions",
      "action inbox",
      "demand risk",
      "demand charge risk",
      "demand-charge risk",
      "demand spike",
      "air leak",
      "compressor leak",
      "waste findings",
      "root cause",
      "who owns",
      "owner role",
      "இன்றைய வேலை",
      "திறந்த வேலை",
      "வீணான மின்சாரம்",
      "டிமாண்ட் ஆபத்து",
      "காற்று கசிவு",
      "கம்பிரசர்",
    ],
    keywords: [
      ["action", 2.6],
      ["actions", 2.8],
      ["inbox", 2.4],
      ["finding", 2.2],
      ["findings", 2.2],
      ["waste", 2.0],
      ["risk", 2.4],
      ["spike", 2.2],
      ["compressor", 2.4],
      ["leak", 2.4],
      ["leaks", 2.4],
      ["cooling", 1.4],
      ["interlock", 2.0],
      ["apfc", 1.8],
      ["owner", 1.8],
      ["assign", 1.8],
      ["detective", 2.0],
      ["detectives", 2.0],
      ["வேலை", 2.4],
      ["நடவடிக்கை", 2.4],
      ["எச்சரிக்கை", 2.2],
      ["ஆபத்து", 2.2],
      ["கசிவு", 2.4],
      ["கம்பிரசர்", 2.4],
      ["வீண்", 2.0],
      ["வீணான", 2.0],
      ["veenaana", 2.2],
      ["veenana", 2.2],
      ["velai", 2.2],
    ],
  },
  {
    id: "schedule_plan",
    phrases: [
      "next day plan",
      "tomorrow plan",
      "production plan",
      "heat schedule",
      "shift heats",
      "peak shifting",
      "out of peak",
      "binding constraint",
      "start times",
      "உற்பத்தி திட்டம்",
      "நாளைய திட்டம்",
      "அடுத்த நாள் திட்டம்",
      "பீக் நேரம்",
      "ஹீட் திட்டம்",
    ],
    keywords: [
      ["schedule", 3.0],
      ["scheduler", 3.0],
      ["plan", 2.4],
      ["tomorrow", 2.4],
      ["next", 1.2],
      ["starts", 1.8],
      ["slot", 1.8],
      ["slots", 1.8],
      ["milp", 2.6],
      ["optimise", 2.4],
      ["optimize", 2.4],
      ["optimised", 2.4],
      ["optimized", 2.4],
      ["infeasible", 2.4],
      ["feasible", 2.0],
      ["buffer", 1.8],
      ["napkin", 2.0],
      ["peak", 1.5],
      ["திட்டம்", 3.0],
      ["அட்டவணை", 2.8],
      ["நாளை", 2.2],
      ["நாளைய", 2.4],
      ["தொடக்கம்", 1.8],
      ["பீக்", 1.6],
      ["thittam", 2.8],
      ["naalai", 2.2],
    ],
  },
  {
    id: "savings_mv",
    phrases: [
      "verified savings",
      "estimated savings",
      "m&v",
      "measurement and verification",
      "avoided electricity",
      "uncertainty range",
      "90% range",
      "ashrae",
      "cv rmse",
      "cv(rmse)",
      "nmbe",
      "baseline regression",
      "run rate",
      "conservative savings",
      "சேமிப்பு எவ்வளவு",
      "கணிக்கப்பட்ட சேமிப்பு",
      "மின்சார சேமிப்பு",
      "நிச்சயமற்ற",
    ],
    keywords: [
      ["savings", 2.6],
      ["saving", 2.4],
      ["mv", 3.0],
      ["m&v", 3.2],
      ["ipmvp", 3.0],
      ["ashrae", 3.0],
      ["baseline", 2.0],
      ["avoided", 2.2],
      ["uncertainty", 2.2],
      ["regression", 2.6],
      ["holdout", 2.2],
      ["excluded", 1.8],
      ["exclusions", 2.0],
      ["run-rate", 2.2],
      ["conservative", 1.8],
      ["pro", 1.0],
      ["zero", 1.0],
      ["lender", 1.8],
      ["சேமிப்பு", 2.8],
      ["சேமிக்க", 2.4],
      ["அடிப்படை", 1.8],
      ["நிச்சயமற்ற", 2.2],
      ["semippu", 2.8],
      ["semipu", 2.6],
    ],
  },
  {
    id: "heats_sec",
    phrases: [
      "specific energy",
      "kwh per tonne",
      "kwh/t",
      "grade target",
      "grade targets",
      "fg260",
      "sg500",
      "shift a",
      "shift b",
      "flagged heats",
      "heat list",
      "கிரேடு இலக்கு",
      "ஷிஃப்ட் ஒப்பீடு",
      "ஹீட் பட்டியல்",
      "டன்னுக்கு மின்சாரம்",
    ],
    keywords: [
      ["sec", 2.8],
      ["heats", 2.2],
      ["grade", 2.4],
      ["grades", 2.4],
      ["fg260", 3.0],
      ["sg500", 3.0],
      ["sg500-7", 3.0],
      ["grey", 1.4],
      ["ductile", 1.4],
      ["liquid", 1.8],
      ["shift", 1.8],
      ["flagged", 2.2],
      ["benchmark", 1.8],
      ["detection", 1.6],
      ["கிரேடு", 2.6],
      ["ஷிஃப்ட்", 2.0],
      ["இலக்கு", 1.8],
      ["உருகிய", 2.0],
      ["பட்டியல்", 1.6],
    ],
  },
  {
    id: "carbon_cbam",
    phrases: [
      "carbon passport",
      "carbon intensity",
      "cbam",
      "eu default",
      "embedded emissions",
      "scope 3",
      "pig iron",
      "charge mix",
      "cn code",
      "கார்பன் பாஸ்போர்ட்",
      "கார்பன் அளவு",
      "உமிழ்வு",
      "சிபிஏஎம்",
    ],
    keywords: [
      ["carbon", 3.0],
      ["cbam", 3.4],
      ["co2", 3.0],
      ["co2e", 3.0],
      ["emissions", 2.8],
      ["emission", 2.6],
      ["passport", 2.8],
      ["worksheet", 2.2],
      ["precursor", 2.4],
      ["scope3", 2.4],
      ["buyer", 1.8],
      ["export", 1.6],
      ["eu", 1.6],
      ["7307", 2.8],
      ["pig", 1.6],
      ["ferroalloys", 2.2],
      ["கார்பன்", 3.2],
      ["உமிழ்வு", 3.0],
      ["ஏற்றுமதி", 2.0],
      ["பாஸ்போர்ட்", 2.4],
      ["karban", 3.0],
    ],
  },
  {
    id: "decarbonise_solar",
    phrases: [
      "rooftop solar",
      "solar size",
      "solar sizing",
      "open access",
      "fuel switch",
      "fuel switching",
      "ladle preheat",
      "cupola vs induction",
      "green tariff",
      "cooling water",
      "கூரை சோலார்",
      "சோலார் அளவு",
      "சூரிய மின்சக்தி",
      "ஓபன் ஆக்சஸ்",
      "எரிபொருள் மாற்றம்",
      "தண்ணீர் சேமிப்பு",
    ],
    keywords: [
      ["solar", 3.2],
      ["rooftop", 2.8],
      ["kwp", 3.0],
      ["pv", 2.4],
      ["renewables", 2.8],
      ["renewable", 2.6],
      ["decarbonise", 2.8],
      ["decarbonize", 2.8],
      ["open-access", 2.8],
      ["wheeling", 2.4],
      ["lpg", 2.2],
      ["ladle", 2.2],
      ["cupola", 2.4],
      ["water", 2.0],
      ["roof", 1.8],
      ["சோலார்", 3.2],
      ["சூரிய", 3.0],
      ["தண்ணீர்", 2.2],
      ["நீர்", 1.8],
      ["எரிபொருள்", 2.4],
    ],
  },
  {
    id: "tariff_plant",
    phrases: [
      "tariff",
      "tnerc",
      "ht tariff",
      "time of day",
      "tod bands",
      "contract demand",
      "demand floor",
      "power factor",
      "pf penalty",
      "plant profile",
      "electricity rate",
      "மின் கட்டணம்",
      "பவர் ஃபேக்டர்",
      "ஆலை விவரம்",
      "கான்ட்ராக்ட் டிமாண்ட்",
    ],
    keywords: [
      ["tariff", 3.2],
      ["tnerc", 3.2],
      ["tnpdcl", 3.0],
      ["tod", 2.6],
      ["rate", 1.8],
      ["rates", 1.8],
      ["billing", 2.0],
      ["bill", 1.6],
      ["contract", 2.0],
      ["floor", 2.0],
      ["kva", 2.0],
      ["pf", 2.4],
      ["penalty", 2.2],
      ["plant", 1.8],
      ["coimbatore", 2.2],
      ["murugan", 2.0],
      ["yield", 1.6],
      ["crucible", 2.0],
      ["கட்டணம்", 3.0],
      ["மின்சாரம்", 1.6],
      ["பில்", 2.0],
      ["ஆலை", 2.2],
      ["கோயம்புத்தூர்", 2.2],
      ["பவர்", 1.6],
      ["kattanam", 3.0],
      ["minsaaram", 1.8],
      ["minsaram", 1.8],
    ],
  },
  {
    id: "evidence_limits",
    phrases: [
      "real data",
      "real meter data",
      "measured vs simulated",
      "uci",
      "korean steel",
      "what is simulated",
      "what is real",
      "limitations",
      "assumptions",
      "does it prove",
      "digital twin",
      "provenance",
      "உண்மையான தரவு",
      "மாதிரி தரவு",
      "வரம்புகள்",
      "அனுமானங்கள்",
      "சான்று",
    ],
    keywords: [
      ["evidence", 2.8],
      ["validation", 2.8],
      ["real", 2.0],
      ["measured", 2.6],
      ["simulated", 2.4],
      ["twin", 2.4],
      ["uci", 3.2],
      ["korea", 2.8],
      ["korean", 2.8],
      ["assumption", 2.4],
      ["assumptions", 2.6],
      ["limitation", 2.6],
      ["limitations", 2.6],
      ["limit", 1.6],
      ["limits", 1.8],
      ["provenance", 2.6],
      ["trust", 1.8],
      ["audit", 1.8],
      ["honest", 1.8],
      ["proof", 2.0],
      ["prove", 2.0],
      ["உண்மை", 2.4],
      ["உண்மையான", 2.6],
      ["மாதிரி", 2.2],
      ["சான்று", 2.8],
      ["வரம்பு", 2.6],
      ["அனுமானம்", 2.6],
      ["நம்பகத்தன்மை", 2.6],
    ],
  },
  {
    id: "impact_annual",
    phrases: [
      "annual savings",
      "annual model",
      "payback",
      "roi",
      "monte carlo",
      "capex",
      "hardware kit",
      "cluster scale",
      "how much per year",
      "ஆண்டு சேமிப்பு",
      "முதலீடு திரும்ப",
      "பேபேக்",
      "மான்டே கார்லோ",
    ],
    keywords: [
      ["annual", 2.6],
      ["yearly", 2.4],
      ["year", 1.6],
      ["payback", 3.0],
      ["capex", 2.8],
      ["roi", 2.6],
      ["monte", 2.8],
      ["carlo", 2.8],
      ["p10", 2.4],
      ["p50", 2.4],
      ["p90", 2.4],
      ["impact", 2.6],
      ["scale", 2.2],
      ["cluster", 2.2],
      ["kit", 2.0],
      ["lakh", 1.6],
      ["crore", 1.8],
      ["tornado", 2.4],
      ["ஆண்டு", 2.6],
      ["முதலீடு", 2.6],
      ["பேபேக்", 3.0],
      ["செலவு", 1.8],
    ],
  },
  {
    id: "voice_log_help",
    phrases: [
      "log a heat",
      "log heat",
      "voice log",
      "heat log format",
      "how to log",
      "whatsapp heat",
      "record heat",
      "ஹீட் பதிவு",
      "குரல் பதிவு",
      "எப்படி பதிவு",
      "வாட்ஸ்அப் பதிவு",
    ],
    keywords: [
      ["log", 2.4],
      ["logging", 2.6],
      ["voice", 2.8],
      ["speak", 2.2],
      ["microphone", 2.6],
      ["mic", 2.4],
      ["whatsapp", 2.2],
      ["format", 1.8],
      ["1450", 2.2],
      ["பதிவு", 3.0],
      ["குரல்", 3.0],
      ["மைக்", 2.6],
      ["வாட்ஸ்அப்", 2.2],
      ["padhivu", 2.8],
      ["pathivu", 2.8],
    ],
  },
];

const MIN_RAW_SCORE = 2.2;
const MIN_CONFIDENCE = 0.36;
const MIN_AMBIGUITY_MARGIN = 0.08;

export function detectLanguage(text: string, fallback: AdvisorLang = "en"): AdvisorLang {
  if (TAMIL_SCRIPT_RE.test(text)) return "ta";
  const tokens = tokenize(text);
  let tanglishHits = 0;
  for (const t of tokens) {
    if (TANGLISH_MARKERS.has(t)) tanglishHits += 1;
  }
  if (tanglishHits >= 2) return "ta";
  return fallback;
}

export function normalizeQuery(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’"`]/g, "")
    .replace(/[?!.,;:()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(text: string): string[] {
  const norm = normalizeQuery(text);
  if (!norm) return [];
  return norm.split(" ").filter(Boolean);
}

function tokenMatchesKeyword(token: string, keyword: string): boolean {
  if (token === keyword) return true;
  // Support Tamil agglutinative suffixes and English plural/inflection prefixes cleanly.
  if (TAMIL_SCRIPT_RE.test(keyword)) {
    return keyword.length >= 3 && token.startsWith(keyword);
  }
  if (keyword.length >= 4 && token.startsWith(keyword) && token.length <= keyword.length + 3) {
    return true;
  }
  return false;
}

export function classifyQuestion(
  question: string,
  fallbackLang: AdvisorLang = "en",
): ClassificationResult {
  const norm = normalizeQuery(question);
  const detectedLang = detectLanguage(question, fallbackLang);

  if (!norm || norm.length < 2) {
    return {
      intent: "unsupported",
      confidence: 0,
      margin: 0,
      detectedLang,
      matchedTerms: [],
      runnerUp: null,
      guardReason: "empty",
      scores: [],
    };
  }

  for (const rule of OUT_OF_DOMAIN_PATTERNS) {
    if (rule.re.test(question) || rule.re.test(norm)) {
      return {
        intent: "unsupported",
        confidence: 0,
        margin: 0,
        detectedLang,
        matchedTerms: [rule.cue],
        runnerUp: null,
        guardReason: rule.reason,
        scores: [],
      };
    }
  }

  const tokens = norm.split(" ").filter(Boolean);
  const scored: IntentScore[] = [];

  for (const spec of INTENT_SPECS) {
    let raw = 0;
    const matched = new Set<string>();

    for (const phrase of spec.phrases) {
      if (norm.includes(phrase)) {
        raw += 3.8;
        matched.add(phrase);
      }
    }

    for (const [kw, weight] of spec.keywords) {
      let hit = false;
      for (const tok of tokens) {
        if (tokenMatchesKeyword(tok, kw)) {
          hit = true;
          break;
        }
      }
      if (hit) {
        raw += weight;
        matched.add(kw);
      }
    }

    if (raw > 0) {
      scored.push({
        intent: spec.id,
        score: Number(raw.toFixed(3)),
        matchedTerms: [...matched],
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  if (scored.length === 0 || scored[0].score < MIN_RAW_SCORE) {
    return {
      intent: "unsupported",
      confidence: 0,
      margin: 0,
      detectedLang,
      matchedTerms: scored[0]?.matchedTerms ?? [],
      runnerUp: scored[0] ?? null,
      guardReason: "low_confidence",
      scores: scored,
    };
  }

  const top = scored[0];
  const second = scored[1] ?? null;
  const sumTopThree = scored
    .slice(0, 3)
    .reduce((acc, item) => acc + item.score, 0);

  // Calibrated local confidence combining relative share and raw lexical evidence.
  const share = sumTopThree > 0 ? top.score / sumTopThree : 0;
  const strength = Math.min(1, top.score / 7.5);
  const confidence = Number(Math.min(0.98, 0.55 * share + 0.45 * strength).toFixed(2));
  const secondShare = second && sumTopThree > 0 ? second.score / sumTopThree : 0;
  const margin = Number(Math.max(0, share - secondShare).toFixed(2));

  if (confidence < MIN_CONFIDENCE) {
    return {
      intent: "unsupported",
      confidence,
      margin,
      detectedLang,
      matchedTerms: top.matchedTerms,
      runnerUp: top,
      guardReason: "low_confidence",
      scores: scored,
    };
  }

  // If top two intents are nearly tied and raw score is modest, surface ambiguity instead of guessing.
  if (second && margin < MIN_AMBIGUITY_MARGIN && top.score < 5.0) {
    return {
      intent: "unsupported",
      confidence,
      margin,
      detectedLang,
      matchedTerms: top.matchedTerms,
      runnerUp: second,
      guardReason: "ambiguous",
      scores: scored,
    };
  }

  return {
    intent: top.intent,
    confidence,
    margin,
    detectedLang,
    matchedTerms: top.matchedTerms,
    runnerUp: second,
    guardReason: null,
    scores: scored,
  };
}

export const SAMPLE_PROMPTS: Record<
  AdvisorLang,
  readonly { label: string; question: string; intent: AdvisorIntentId }[]
> = {
  en: [
    {
      label: "Lead holding waste",
      question: "What is today's lead holding finding and who owns it?",
      intent: "lead_heat",
    },
    {
      label: "Open actions vs demand risk",
      question: "Show open waste actions and demand-charge risk separately",
      intent: "actions_waste",
    },
    {
      label: "Next-day heat plan",
      question: "How much does tomorrow's optimised heat schedule save?",
      intent: "schedule_plan",
    },
    {
      label: "M&V savings & uncertainty",
      question: "What are the M&V estimated savings and 90% uncertainty range?",
      intent: "savings_mv",
    },
    {
      label: "CBAM carbon worksheet",
      question: "Explain our SG500-7 CBAM carbon intensity vs EU default",
      intent: "carbon_cbam",
    },
    {
      label: "Solar & decarbonisation",
      question: "What rooftop solar size and payback does UrjaLens model?",
      intent: "decarbonise_solar",
    },
    {
      label: "Real vs simulated data",
      question: "What is real measured data vs simulated twin data here?",
      intent: "evidence_limits",
    },
    {
      label: "Test unsupported guard",
      question: "What is tomorrow's weather forecast in Coimbatore?",
      intent: "unsupported",
    },
  ],
  ta: [
    {
      label: "முக்கிய ஹோல்டிங் வீண்",
      question: "இன்றைய முக்கிய ஃபர்னஸ் ஹோல்டிங் வீண் என்ன, பொறுப்பாளர் யார்?",
      intent: "lead_heat",
    },
    {
      label: "இன்றைய வேலை & டிமாண்ட் ஆபத்து",
      question: "திறந்த வேலைகள் மற்றும் டிமாண்ட் கட்டண ஆபத்தை தனித்தனியாகக் காட்டுங்கள்",
      intent: "actions_waste",
    },
    {
      label: "நாளைய உற்பத்தி திட்டம்",
      question: "நாளைய உற்பத்தி திட்டம் நாளுக்கு எவ்வளவு சேமிக்கும்?",
      intent: "schedule_plan",
    },
    {
      label: "மின்சார சேமிப்பு & நிச்சயமற்ற வரம்பு",
      question: "கணிக்கப்பட்ட மின்சார சேமிப்பு மற்றும் நிச்சயமற்ற வரம்பு என்ன?",
      intent: "savings_mv",
    },
    {
      label: "கார்பன் CBAM விவரம்",
      question: "கார்பன் பாஸ்போர்ட் மற்றும் CBAM உமிழ்வு அளவு என்ன?",
      intent: "carbon_cbam",
    },
    {
      label: "சோலார் கணிப்பு",
      question: "கூரை சோலார் அளவு மற்றும் முதலீடு திரும்ப வரும் காலம் என்ன?",
      intent: "decarbonise_solar",
    },
    {
      label: "உண்மையான vs மாதிரி தரவு",
      question: "இதில் உண்மையான தரவு எது, மாதிரி தரவு எது, வரம்புகள் என்ன?",
      intent: "evidence_limits",
    },
    {
      label: "ஆதரிக்கப்படாத கேள்வி சோதனை",
      question: "நாளை கோயம்புத்தூரில் வானிலை மற்றும் மழை எப்படி இருக்கும்?",
      intent: "unsupported",
    },
  ],
};
