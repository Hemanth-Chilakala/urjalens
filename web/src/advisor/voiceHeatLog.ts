import type {
  AdvisorLang,
  HeatGradeCode,
  HeatLogDraft,
  ParsedHeatLog,
} from "./types.ts";

export const MIN_HEAT_NO = 1;
export const MAX_HEAT_NO = 99;
export const MIN_WEIGHT_KG = 500;
export const MAX_WEIGHT_KG = 3000;

/** Minimal typed browser SpeechRecognition interfaces (not guaranteed in lib.dom.d.ts). */
export interface BrowserSpeechAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

export interface BrowserSpeechResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: BrowserSpeechAlternative | undefined;
}

export interface BrowserSpeechResultList {
  readonly length: number;
  readonly [index: number]: BrowserSpeechResult | undefined;
}

export interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechResultList;
}

export interface BrowserSpeechRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

export interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

interface SpeechWindow {
  SpeechRecognition?: BrowserSpeechRecognitionCtor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
}

export function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

/** Spoken English & Tamil small number words for heat numbers and decimals. */
const WORD_NUMBERS: Record<string, string> = {
  // English 1..20
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
  thirteen: "13",
  fourteen: "14",
  fifteen: "15",
  sixteen: "16",
  seventeen: "17",
  eighteen: "18",
  nineteen: "19",
  twenty: "20",
  // Tamil script 1..15 (formal & colloquial)
  "ஒன்று": "1",
  "ஒண்ணு": "1",
  "இரண்டு": "2",
  "ரெண்டு": "2",
  "மூன்று": "3",
  "மூணு": "3",
  "நான்கு": "4",
  "நாலு": "4",
  "ஐந்து": "5",
  "அஞ்சு": "5",
  "ஆறு": "6",
  "ஏழு": "7",
  "எட்டு": "8",
  "ஒன்பது": "9",
  "பத்து": "10",
  "பதினொன்று": "11",
  "பன்னிரண்டு": "12",
  "பதின்மூன்று": "13",
  "பதினான்கு": "14",
  "பதினைந்து": "15",
  // Tanglish 1..12
  onnu: "1",
  rendu: "2",
  moonu: "3",
  naalu: "4",
  anju: "5",
  aaru: "6",
  ezhu: "7",
  ettu: "8",
  onbathu: "9",
  paththu: "10",
  pathinonnu: "11",
  pannirendu: "12",
};

function replaceSpokenNumberWords(input: string): string {
  // Replace "1 point 45" / "1 புள்ளி 45" -> "1.45"
  let out = input
    .replace(/(\d+)\s+(?:point|dot|புள்ளி)\s+(\d+)/gi, "$1.$2")
    .replace(/,/g, "");

  // Replace standalone small number words with digits
  const parts = out.split(/\s+/);
  out = parts
    .map((part) => {
      const cleaned = part.replace(/^[^a-zA-Z0-9\u0B80-\u0BFF]+|[^a-zA-Z0-9\u0B80-\u0BFF]+$/g, "");
      const lower = cleaned.toLowerCase();
      const mapped = WORD_NUMBERS[cleaned] ?? WORD_NUMBERS[lower];
      if (!mapped) return part;
      return part.replace(cleaned, mapped);
    })
    .join(" ");

  // Re-run decimal point join in case "one point four five" became "1 point 4 5"
  out = out.replace(/(\d+)\s+(?:point|dot|புள்ளி)\s+(\d+)(?:\s+(\d+))?/gi, (_m, a: string, b: string, c?: string) =>
    `${a}.${b}${c ?? ""}`,
  );
  return out;
}

function detectGrade(text: string): { grade: HeatGradeCode | null; matched: boolean } {
  const norm = text.toLowerCase();

  // SG / SG500-7 / Ductile iron / Tamil phonetic SG
  if (
    /\bsg(?:[\s-]*500(?:[\s-]*7)?)?\b/i.test(norm) ||
    /\bs[\s.]+g\b/i.test(norm) ||
    /\bductile\b/i.test(norm) ||
    /(எஸ்\s*ஜி|எஸ்\.?\s*ஜி|டக்டைல்|எஸ்ஜி)/.test(text)
  ) {
    return { grade: "SG", matched: true };
  }

  // FG / FG260 / Grey iron / Tamil phonetic FG
  if (
    /\bfg(?:[\s-]*260)?\b/i.test(norm) ||
    /\bf[\s.]+g\b/i.test(norm) ||
    /\bgrey(?:\s+iron)?\b/i.test(norm) ||
    /\bgray(?:\s+iron)?\b/i.test(norm) ||
    /(எஃப்\s*ஜி|எப்\s*ஜி|எஃப்ஜி|கிரே\s*அயர்ன்|கிரே)/.test(text)
  ) {
    return { grade: "FG", matched: true };
  }

  return { grade: null, matched: false };
}

export function formatCanonicalHeatCommand(draft: HeatLogDraft): string | null {
  if (
    draft.heatNo == null ||
    draft.grade == null ||
    draft.weightKg == null ||
    !Number.isFinite(draft.heatNo) ||
    !Number.isFinite(draft.weightKg)
  ) {
    return null;
  }
  const h = Math.round(draft.heatNo);
  const kg = Math.round(draft.weightKg);
  if (h < MIN_HEAT_NO || h > MAX_HEAT_NO) return null;
  if (kg < MIN_WEIGHT_KG || kg > MAX_WEIGHT_KG) return null;
  return `H ${h} ${draft.grade} ${kg}`;
}

export function validateHeatLogDraft(
  draft: HeatLogDraft,
  lang: AdvisorLang = "en",
): { valid: boolean; errors: string[]; canonicalCommand: string | null } {
  const errors: string[] = [];

  if (draft.heatNo == null || !Number.isInteger(draft.heatNo) || draft.heatNo < MIN_HEAT_NO || draft.heatNo > MAX_HEAT_NO) {
    errors.push(
      lang === "ta"
        ? `ஹீட் எண் ${MIN_HEAT_NO} முதல் ${MAX_HEAT_NO} வரை இருக்க வேண்டும்.`
        : `Heat number must be a whole number between ${MIN_HEAT_NO} and ${MAX_HEAT_NO}.`,
    );
  }

  if (draft.grade !== "SG" && draft.grade !== "FG") {
    errors.push(
      lang === "ta"
        ? "கிரேடு SG (SG500-7) அல்லது FG (FG260) ஆக இருக்க வேண்டும்."
        : "Grade must be SG (SG500-7) or FG (FG260).",
    );
  }

  if (
    draft.weightKg == null ||
    !Number.isFinite(draft.weightKg) ||
    draft.weightKg < MIN_WEIGHT_KG ||
    draft.weightKg > MAX_WEIGHT_KG
  ) {
    errors.push(
      lang === "ta"
        ? `எடை ${MIN_WEIGHT_KG}–${MAX_WEIGHT_KG} கிலோ (0.50–3.00 டன்) வரம்பில் இருக்க வேண்டும்.`
        : `Weight must be between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg (0.50–3.00 t).`,
    );
  }

  const canonicalCommand = errors.length === 0 ? formatCanonicalHeatCommand(draft) : null;
  return { valid: errors.length === 0 && canonicalCommand !== null, errors, canonicalCommand };
}

/**
 * Parses English, Tamil, or Tanglish heat-log utterances/text into structured fields
 * for explicit user review before passing canonical `H <no> <SG|FG> <kg>` to the
 * WhatsApp simulator.
 */
export function parseHeatLogInput(
  rawText: string,
  lang: AdvisorLang = "en",
): ParsedHeatLog {
  const trimmed = rawText.trim();
  const warnings: string[] = [];

  if (!trimmed) {
    return {
      rawText,
      heatNo: null,
      grade: null,
      gradeFull: null,
      weightKg: null,
      tonnes: null,
      canonicalCommand: null,
      valid: false,
      confidence: 0,
      errors: [
        lang === "ta"
          ? "ஹீட் எண், கிரேடு (SG/FG), எடை (500–3,000 கிலோ) ஆகியவற்றைச் சொல்லவும் அல்லது தட்டச்சு செய்யவும்."
          : "Speak or type a heat number, grade (SG or FG), and tapped weight (500–3,000 kg).",
      ],
      warnings,
    };
  }

  const normalized = replaceSpokenNumberWords(trimmed);
  const { grade } = detectGrade(normalized);

  // Strip grade designation numbers like 500-7, 500, 260 so they are never mistaken for weight or heat no.
  const withoutGradeCodes = normalized
    .replace(/\b(?:sg[\s-]*500(?:[\s-]*7)?|fg[\s-]*260)\b/gi, " ")
    .replace(/\b(?:500-7|260)\b/g, " ");

  let heatNo: number | null = null;
  let heatTokenIndex = -1;

  // 1. Explicit heat prefix: "H 7", "H7", "heat 7", "heat number 7", "ஹீட் 7", "ஹீட் எண் 7"
  const explicitHeatRe =
    /(?:\b(?:heat(?:\s+number|\s+no\.?)?|h)\s*#?\s*|(?:ஹீட்(?:\s*எண்)?)\s*#?\s*)(\d{1,2})\b/i;
  const explicitHeat = withoutGradeCodes.match(explicitHeatRe);
  if (explicitHeat && explicitHeat[1]) {
    heatNo = Number.parseInt(explicitHeat[1], 10);
    heatTokenIndex = explicitHeat.index ?? -1;
  }

  // 2. Explicit weight with unit: "1450 kg", "1450 கிலோ", "1.45 t", "1.45 tonnes", "1.45 டன்"
  let weightKg: number | null = null;
  const kgRe = /(\d{3,4}(?:\.\d+)?)\s*(?:(?:kgs?|kilos?|kilograms?)\b|(?:கிலோ|கேஜி)(?=\s|$|[.,!?]))/i;
  const tonneRe = /(\d(?:\.\d{1,3})?)\s*(?:(?:tonnes?|tons?|t)\b|(?:டன்)(?=\s|$|[.,!?]))/i;

  const kgMatch = withoutGradeCodes.match(kgRe);
  const tonneMatch = withoutGradeCodes.match(tonneRe);

  if (kgMatch && kgMatch[1]) {
    weightKg = Math.round(Number.parseFloat(kgMatch[1]));
  } else if (tonneMatch && tonneMatch[1]) {
    weightKg = Math.round(Number.parseFloat(tonneMatch[1]) * 1000);
    warnings.push(
      lang === "ta"
        ? `டன் அளவு ${weightKg} கிலோவாக மாற்றப்பட்டது.`
        : `Converted tonnes to ${weightKg} kg for the WhatsApp simulator format.`,
    );
  }

  // 3. Fallback positional extraction for bare numbers (e.g., "7 SG 1450" or "H 7 SG 1.45")
  const allNumbers = [...withoutGradeCodes.matchAll(/\b(\d+(?:\.\d+)?)\b/g)].map((m) => ({
    raw: m[1],
    value: Number.parseFloat(m[1]),
    index: m.index ?? 0,
  }));

  if (weightKg == null) {
    // Prefer a 3-4 digit number in [100, 9999] as kg, else a decimal/small number in [0.5, 3.0] as tonnes
    const kgCandidate = allNumbers.find(
      (n) => n.value >= 100 && n.value <= 9999 && (heatTokenIndex < 0 || n.index !== heatTokenIndex),
    );
    if (kgCandidate) {
      weightKg = Math.round(kgCandidate.value);
    } else {
      const tonneCandidate = allNumbers.find(
        (n) => n.raw.includes(".") && n.value >= 0.4 && n.value <= 3.5,
      );
      if (tonneCandidate) {
        weightKg = Math.round(tonneCandidate.value * 1000);
        warnings.push(
          lang === "ta"
            ? `தசம எடை ${tonneCandidate.raw} t → ${weightKg} கிலோவாகக் கணிக்கப்பட்டது. சரிபார்க்கவும்.`
            : `Interpreted ${tonneCandidate.raw} as tonnes (${weightKg} kg). Confirm before sending.`,
        );
      }
    }
  }

  if (heatNo == null) {
    const heatCandidate = allNumbers.find(
      (n) =>
        !n.raw.includes(".") &&
        Number.isInteger(n.value) &&
        n.value >= MIN_HEAT_NO &&
        n.value <= MAX_HEAT_NO &&
        n.value !== weightKg,
    );
    if (heatCandidate) {
      heatNo = heatCandidate.value;
    }
  }

  const validation = validateHeatLogDraft({ heatNo, grade, weightKg }, lang);
  const foundParts =
    (heatNo != null ? 1 : 0) + (grade != null ? 1 : 0) + (weightKg != null ? 1 : 0);
  const confidence = validation.valid
    ? Number((warnings.length ? 0.85 : 0.96).toFixed(2))
    : Number(((foundParts / 3) * 0.6).toFixed(2));

  const tonnes = weightKg != null ? Number((weightKg / 1000).toFixed(3)) : null;
  const gradeFull = grade === "SG" ? "SG500-7" : grade === "FG" ? "FG260" : null;

  return {
    rawText,
    heatNo,
    grade,
    gradeFull,
    weightKg,
    tonnes,
    canonicalCommand: validation.canonicalCommand,
    valid: validation.valid,
    confidence,
    errors: validation.errors,
    warnings,
  };
}

export const VOICE_SAMPLE_TRANSCRIPTS: Record<
  AdvisorLang,
  readonly { label: string; transcript: string }[]
> = {
  en: [
    { label: "SG 1,450 kg (H 7)", transcript: "Heat 7 SG 1450 kg" },
    { label: "FG 1.42 t (H 4)", transcript: "Heat 4 grey iron 1.42 tonnes" },
  ],
  ta: [
    { label: "SG 1,450 கிலோ (H 7)", transcript: "ஹீட் 7 எஸ்ஜி 1450 கிலோ" },
    { label: "FG 1.42 டன் (H 4)", transcript: "ஹீட் 4 எஃப்ஜி 1.42 டன்" },
  ],
};
