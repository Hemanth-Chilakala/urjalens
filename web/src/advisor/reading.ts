/**
 * Reads a question before any topic is chosen: spelling, language, plant words (concepts),
 * question type, and entities (heat number, date, hour, machine, minutes).
 * The training script and the page use this same file, so both see a question the same way.
 */
import type { AdvisorLang, MachineChannel, QueryEntities, QuestionType } from "./types.ts";
import { ENTRIES, NEUTRAL, NEUTRAL_TA, PHRASES, REAL_WORDS } from "./lexicon.ts";
import { skeleton, spellHindi, spellTamil } from "./script.ts";
import { SENSES } from "./senses.ts";

export const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;

function collapse(word: string): string {
  return word.replace(/(.)\1+/g, "$1");
}

/** One spelling for the many ways Tamil and Hindi words are typed in English letters. */
export function sound(word: string): string {
  return collapse(
    collapse(word)
      .replace(/zh/g, "l")
      .replace(/([tdkgbjs])h/g, "$1")
      .replace(/ee/g, "i")
      .replace(/oo/g, "u")
      .replace(/ck/g, "k")
      .replace(/w/g, "v"),
  );
}

/** Tamil letters without vowel signs, with look-alike and sound-alike letters joined. */
export function tamilSkeleton(word: string): string {
  return word
    .replace(/[\u0BBE-\u0BCD\u0B83]/g, "")
    .replace(/[னண]/g, "ந")
    .replace(/[ஸஷ]/g, "ச")
    .replace(/ற/g, "ர")
    .replace(/[ளழ]/g, "ல");
}

function damerauDistance(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: la + 1 }, () =>
    new Array<number>(lb + 1).fill(0),
  );
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;

  for (let i = 1; i <= la; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[la][lb];
}


const list = (s: string) => s.split(/\s+/).filter(Boolean);

const EXACT = new Map<string, string>();
const COLLAPSED = new Map<string, string>();
const SOUNDS = new Map<string, string>();
const TAMIL: [stem: string, concept: string][] = [];
const TAMIL_LOAN: [skeleton: string, concept: string][] = [];
const SPELLABLE: [word: string, concept: string][] = [];
for (const [concept, en, tg, hi, ta] of ENTRIES) {
  for (const w of list(`${en} ${tg} ${hi}`)) if (!EXACT.has(w)) EXACT.set(w, concept);
  for (const w of list(en)) {
    if (w.length >= 4) COLLAPSED.set(collapse(w), concept);
    if (w.length >= 5) SPELLABLE.push([w, concept]);
  }
  for (const w of list(`${tg} ${hi}`)) {
    if (w.length >= 4 && !SOUNDS.has(sound(w))) SOUNDS.set(sound(w), concept);
    if (w.length >= 6) SPELLABLE.push([w, concept]);
  }
  for (const w of list(ta)) {
    // Case endings replace the final dot: ஃபர்னஸ் + ஐ = ஃபர்னஸை.
    TAMIL.push([w.length >= 6 ? w.replace(/\u0BCD$/, "") : w, concept]);
    const bare = tamilSkeleton(w);
    if (bare.length >= 5) TAMIL_LOAN.push([bare, concept]);
  }
}
/** Wider word groups. Marked "~" because only the topic model uses them. */
for (const [sense, words] of SENSES) for (const w of list(words)) if (!EXACT.has(w)) EXACT.set(w, `~${sense}`);
/** For Tamil and Hindi letters: the consonants of every word above. */
const BONES = new Map<string, string>();
for (const [w, c] of EXACT) {
  const s = skeleton(w);
  if (s.length >= 3 && c[0] !== "~" && !BONES.has(s)) BONES.set(s, c);
}
const NEUTRAL_SET = new Set(list(NEUTRAL));
const NEUTRAL_SOUNDS = new Set(list(NEUTRAL).filter((w) => w.length >= 4).map(sound));
for (const stem of list(NEUTRAL_TA)) TAMIL.push([stem.length >= 6 ? stem.replace(/\u0BCD$/, "") : stem, ""]);
TAMIL.sort((a, b) => b[0].length - a[0].length);
const REAL_SET = new Set(list(REAL_WORDS));

/** Everyday Tamil verbs typed in English letters: pannuma, irukku, varum, mudiyum ... */
const TANGLISH_VERB_RE =
  /^(pann|panr|iru[kn]|irk|seiy|aag[aiu]|mudi[jny]|kudu|eduk|vand|varu[mdtk]|theri|solr|sonn|poga|pogu|pona)\w*$/;

/** A concept, "" for a neutral word, or null when the word is not known. */
function lookUp(token: string): string | null {
  if (/^\d+([.:]\d+)?$/.test(token) || TANGLISH_VERB_RE.test(token)) return "";
  if (TAMIL_SCRIPT_RE.test(token)) {
    const stem = TAMIL.find(([s]) => token.startsWith(s));
    if (stem && stem[1]) return stem[1];
    const bare = tamilSkeleton(token);
    const loan = TAMIL_LOAN.find(([s]) => bare.startsWith(s));
    if (loan) return loan[1];
    return stem ? "" : (BONES.get(skeleton(spellTamil(token))) ?? null);
  }
  const exact = EXACT.get(token);
  if (exact) return exact;
  if (NEUTRAL_SET.has(token)) return "";
  if (REAL_SET.has(token)) return null;
  // Plain English endings: melts, melting, wasted.
  for (const end of ["s", "es", "ed", "d", "ing", "er", "ers", "ly"]) {
    if (!token.endsWith(end) || token.length - end.length < 3) continue;
    const root = token.slice(0, -end.length);
    const hit = EXACT.get(root) ?? EXACT.get(`${root}e`);
    if (hit) return hit;
    if (NEUTRAL_SET.has(root)) return "";
  }
  if (token.length >= 3) {
    const once = COLLAPSED.get(collapse(token));
    if (once) return once;
  }
  if (token.length >= 4) {
    const heard = SOUNDS.get(sound(token));
    if (heard) return heard;
    if (NEUTRAL_SOUNDS.has(sound(token))) return "";
  }
  return null;
}

/** The plant word a misspelt one most likely was. Real words with another meaning never match. */
function nearest(token: string): string | null {
  if (token.length < 4 || REAL_SET.has(token) || TAMIL_SCRIPT_RE.test(token)) return null;
  let best: { concept: string; d: number } | null = null;
  for (const [word, concept] of SPELLABLE) {
    if (word[0] !== token[0]) continue;
    const max = word.length >= 8 ? 2 : 1;
    const d = damerauDistance(token, word, max);
    if (d <= max && (!best || d < best.d)) best = { concept, d };
  }
  return best?.concept ?? null;
}

const MONTH_NAME = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const DATE_RE = new RegExp(`\\d(?:st|nd|rd|th)? ${MONTH_NAME}\\b|\\b${MONTH_NAME} \\d`);
const MONTH_WORD_RE = new RegExp(`\\b${MONTH_NAME}\\b|\\b\\d+(?:st|nd|rd|th)\\b`, "g");

export interface Words {
  concepts: Set<string>;
  /** Wider word groups (senses.ts), for the topic model only. */
  senses: Set<string>;
  /** Every word as typed, except numbers. */
  tokens: string[];
  /** Words found in no list here. */
  unknown: string[];
}

export function readWords(norm: string): Words {
  const concepts = new Set<string>();
  const senses = new Set<string>();
  const unknown: string[] = [];
  let rest = norm;
  for (const [re, ids] of PHRASES) rest = rest.replace(re, ` ${ids.split(" ").map((id) => `=${id}`).join(" ")} `);
  if (DATE_RE.test(rest)) rest = rest.replace(MONTH_WORD_RE, " ");
  for (const token of list(rest.replace(/[-/&+%₹]/g, " "))) {
    if (/^\d/.test(token)) continue;
    const hit = token[0] === "=" ? token.slice(1) : (lookUp(token) ?? nearest(token));
    if (hit?.[0] === "~") senses.add(hit);
    else if (hit) concepts.add(hit);
    else if (hit === null) unknown.push(token);
  }
  const tokens = list(norm.replace(/[-/&+%₹]/g, " ")).filter((t) => !/^\d/.test(t));
  return { concepts, senses, tokens, unknown };
}

/* ---------- Language, question type, numbers and dates ---------- */

/** Words that settle that Tamil is being typed in English letters. */
const TANGLISH_STRONG = new Set(
  (
    "epdi eppadi evlo ivlo evvalavu indru nethu netru aagum nadakkum nimidam nimisham sollu solunga pannu panna pannanum potta thalli varuma varuthu romba ezhu " +
    "enakku engaloda namma ethana ethanai ethanaa inga onga unga neenga venum mudiyuma mudiyum yaaru aarambikka thaana thaanaga illa illaya irunthuchu irundhuchu entha endha idhu intha eppo inniku innaiku thaan"
  ).split(" "),
);
for (const [, , tg] of ENTRIES) for (const w of tg.split(" ")) if (w.length >= 5) TANGLISH_STRONG.add(w);
const TANGLISH_ENDING_RE = /^(pann\w+|panr\w+|iru[kn]\w+|mudi[jny]\w+|seiy\w+|varu[mdt]\w+|aag\w{2,}|\w{4,}(uma|umaa|lama|lamaa|udhu|uthu))$/;
const TANGLISH_WEAK = new Set(
  "velai ulagam enna yen yaar onnu rendu moonu naalu anju aaru elu ettu onbathu paththu mani neram ku kku la ah idha adhu athu ippo sari appo".split(" "),
);

const TAMIL_ORDINAL_TO_HEAT_NO: readonly [RegExp, number][] = [
  [/(முதலாவது|முதல்|ஒன்றாவது)\s*ஹீட்/, 1],
  [/(இரண்டாவது|இரண்டு)\s*ஹீட்/, 2],
  [/(மூன்றாவது|மூன்று)\s*ஹீட்/, 3],
  [/(நான்காவது|நான்கு)\s*ஹீட்/, 4],
  [/(ஐந்தாவது|ஐந்து)\s*ஹீட்/, 5],
  [/(ஆறாவது|ஆறு)\s*ஹீட்/, 6],
  [/(ஏழாவது|ஏழு)\s*ஹீட்/, 7],
  [/(எட்டாவது|எட்டு)\s*ஹீட்/, 8],
  [/(ஒன்பதாவது|ஒன்பது)\s*ஹீட்/, 9],
  [/(பத்தாவது|பத்து)\s*ஹீட்/, 10],
];

/** Numbers spoken as words, read as an hour only beside "o'clock", "baje", "mani" or after "at". */
const NUMBER_WORDS: readonly RegExp[] = [
  /one|ek|onnu|ஒரு|ஒண்ணு|ஒன்று/, /two|do|rendu|ரெண்டு|இரண்டு/, /three|teen|tin|moonu|மூணு|மூன்று/, /four|char|chaar|naalu|நாலு|நான்கு/,
  /five|paanch|panch|anju|அஞ்சு|ஐந்து/, /six|chhe|che|chhah|aaru|ஆறு/, /seven|saat|sat|ezhu|elu|ஏழு/, /eight|aath|ath|ettu|எட்டு/,
  /nine|nau|ombathu|onbathu|ஒன்பது|ஒம்போது/, /ten|das|pathu|paththu|பத்து/, /eleven|gyarah|pathinonnu|பதினொன்று|பதினொரு|பதினோரு/, /twelve|barah|pannendu|பன்னிரண்டு|பன்னெண்டு/,
];
const NUMBER_RE = NUMBER_WORDS.map((re) => new RegExp(`(^| )(${re.source})(?= (?:o ?clock|baje|bje|mani\\w*|மணி))|\\b(at|by|around|before|after) (${re.source})(?=$| (?:in|this|today|tonight|tomorrow|am|pm)\\b)`, "g"));

/** Words whose letter-by-letter spelling is not the one people type. */
const HINDI_LOANS: Record<string, string> = {
  साल: "saal", सालाना: "salana", गारंटी: "guarantee", गारन्टी: "guarantee", इंटरनेट: "internet", नेटवर्क: "network", फोन: "phone",
  सुपरवाइजर: "supervisor", तापमान: "temperature", खतरनाक: "khatarnak", खतरा: "khatra", मैसेज: "message", मेसेज: "message",
  व्हाट्सऐप: "whatsapp", व्हाट्सएप: "whatsapp", वॉट्सऐप: "whatsapp", सॉफ्टवेयर: "software", फीस: "fee", पेबैक: "payback", एक्सेल: "excel",
  होल्ड: "hold", स्क्रैप: "scrap", एलपीजी: "lpg", पैनल: "panel", बैटरी: "battery", लोन: "loan", टैक्स: "tax",
};
/** The dot under a letter (nukta) is often left out, so it is ignored here. */
const HINDI_LOAN_RE = new RegExp(`(?<![\\u0900-\\u097F])(${Object.keys(HINDI_LOANS).map((w) => [...w].join("\u093C?")).join("|")})(?![\\u0900-\\u097F])`, "g");

export function normalizeQuery(text: string): string {
  // Plant words borrowed into Hindi, as they are written there.
  const loans = text.normalize("NFC").replace(/हीट/g, "heat").replace(/नं?(म्)?बर/g, "number").replace(/लीके?ज?/g, "leak").replace(/एआई/g, "ai").replace(/बिल(?![\u0900-\u097F])/g, "bill")
    .replace(/நவம்பர்|नवंबर/g, "nov").replace(/டிசம்பர்|दिसंबर/g, "dec").replace(/அக்டோபர்|अक्टूबर/g, "oct")
    .replace(HINDI_LOAN_RE, (w) => HINDI_LOANS[w.replace(/\u093C/g, "")]);
  const norm = spellHindi(loans)
    .toLowerCase()
    .replace(/['’"`]/g, "")
    .replace(/\bwi-fi\b/g, "wifi")
    .replace(/(\d)\s*([ap])\.?\s?m\b\.?/g, "$1 $2m")
    .replace(/(\d):(\d\d)/g, "$1.$2")
    .replace(/[?!,;:()[\]{}]|\.(?!\d)/g, " ")
    .replace(/\b(\d+(?:\.\d+)?)(kva|kwh|kw|min|mins|hrs?|baje|mani|kg|h)\b/g, "$1 $2")
    // "the previous day" is yesterday; "the day before yesterday" is not.
    .replace(/\b(the )?(day before(?= today\b| |$)(?! (yesterday|tomorrow))( today)?|(previous|prior) day)\b/g, "yesterday")
    .replace(/\bheat(\d)/g, "heat $1")
    // "batch 2", "#4", "h08" and "13th melt" all name a heat.
    .replace(/\bh ?0?(\d{1,2})\b(?! *(?:sg|fg))/g, "heat $1")
    .replace(/(?:\b(?:heat|batch|melt|run) ?)?# ?0?(\d{1,2})\b/g, "heat $1")
    .replace(/\b(?:batch|melt|run)(?: (?:no|number))? 0?(\d{1,2})\b(?! ?(?:st|nd|rd|th|t|kg|kwh|kva|kw|am|pm|%|to|tonn?e?s?|heats?|shifts?|hours?|hrs?|batch(?:es)?|melts?|machines?|days?|min\w*|o ?clock|baje|mani)\b)/g, "heat $1")
    .replace(/\b(\d{1,2})(?:st|nd|rd|th) (?:heat|batch|melt|run)\b/g, "heat $1")
    .replace(/\s+/g, " ")
    .trim();
  return NUMBER_RE.reduce((s, re, i) => s.replace(re, (_, gap, _w, at) => (at ? `${at} ${i + 1}` : `${gap}${i + 1}`)), norm);
}

export function detectLanguage(text: string, fallback: AdvisorLang = "en"): AdvisorLang {
  if (TAMIL_SCRIPT_RE.test(text)) return "ta";
  let weak = 0;
  for (const t of list(normalizeQuery(text))) {
    if (TANGLISH_STRONG.has(t) || TANGLISH_ENDING_RE.test(t)) return "ta";
    if (TANGLISH_WEAK.has(t)) weak += 1;
  }
  return weak >= 2 ? "ta" : fallback;
}

const TYPE_RULES: readonly (readonly [QuestionType, RegExp])[] = [
  ["what_if", /\b(what if|what (happens|would happen|will happen) (if|when)|suppose|if (we|i|our|my|the|it|only)|agar|(aana|potta|panna|pona|irundha) enna|ho gaya to|to kya hoga|enna (aagum|nadakkum))\b|என்ன (ஆகும்|நடக்கும்)|(ினால்|த்தால்|ட்டால்|னால்)(\s|$)/],
  ["how_long", /\b(how (long|soon|fast|many (months?|years?|days?|weeks?))|kitn[aei] (mahin\w*|saal|din|time|samay)|eth?anai? (maa?sam|varusham|naal|maadham)|evlo (naal|neram))\b|எத்தனை (மாத|நாள்|ஆண்டு|வருட)|எவ்வளவு (நாள்|காலம்)/],
  ["when", /\b(when|whn|wen|what ?times?|wat ?times?|(which|what|wat) (hours?|times?|slots?)|epp?ot?h?u?|yeppo|enna neram|entha neram|kab|kis (samay|time)|kitne baje|best time|time kya)\b|எப்போ|எந்த நேர|எத்தனை மணி/],
  ["how_many", /\b(how many|ye?th?anai?|kitne)\b|எத்தனை/],
  ["why", /\b(why|whys|y|yen|yenna? ?kaaranam|kyun?|kyon|reasons?|how come|because of what)\b|ஏன்|காரணம்|எதனால்/],
  ["how_much", /\b(how much|hw much|howmuch|kitn[ai]|evlo|ivlo|evvalavu|evvlo|evalavu)\b|எவ்வளவு/],
  ["who", /\b(who|whos|whose|yaar\w*|yar(?:u|ukku|ellam)|kaun (?!s[aie])|kis(i|ne|ka|ke|ki))\b|யார/],
  ["can", /\b(can|could|shall|should|may|ok to|okay to|possible|is it (ok|okay|cheap|safe|good|fine|costly|expensive)|mudiyum\w*|\w+lamaa?|sakt[aei]|chahiye)\b|லாமா|முடியுமா/],
  ["which", /\b(which|entha|endha|edhu|kaun s[aie])\b|எந்த|எது/],
  ["how", /\b(how|epp?adi|epdi|yepdi|kais[aei])\b|எப்படி/],
  ["what", /\b(what|wat|whats|enna|kya)\b|என்ன/],
];

export function questionType(norm: string): QuestionType | null {
  return TYPE_RULES.find(([, re]) => re.test(norm))?.[0] ?? null;
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const MONTH_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const pad = (n: string | number) => String(Number(n)).padStart(2, "0");

/** Hours of the day in the question. "7 pm" -> [19]; a bare "at 7" could be either, so [7, 19]. */
function readHours(norm: string): number[] {
  if (/\bmidnight\b|நள்ளிரவு/.test(norm)) return [0];
  if (/\bnoon\b/.test(norm)) return [12];
  const m =
    norm.match(/\b(\d{1,2})(?:\.\d\d)?\s*(am|pm)\b/) ??
    norm.match(/\b(\d{1,2})(?:\.\d\d)?\s*(?:o ?clock|baje|bje|mani(?:kk?u|kku)?(?! ?neram))\b/) ??
    norm.match(/(\d{1,2})(?:\.\d\d)?\s*மணி(?!\s*நேர)/) ??
    norm.match(/\b(\d{1,2})\.\d\d\b(?! *(?:t|kg|kwh|kva|kw|tonn?e?s?|%)(?![a-z]))/) ??
    norm.match(/\b(?:at|by|around|after) (\d{1,2})\b(?! *(?:t|kg|kwh|kva|kw|min\w*|hours?|hrs?|tonn?e?s?|units?|%|months?|days?|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b)/) ??
    norm.match(/\b(\d{1,2}) (?:in the|this|at) (?:morning|afternoon|evening|night)\b/) ??
    norm.match(/(?:\b(?:raat|night|evening|morning|afternoon|shaa?m|subah|dopahar|kaalai\w*|kaalaila|maalai|saayangaalam|madhiyam|iravu|raa?thiri)|காலை\S*|மாலை\S*|இரவு|மதியம்) (\d{1,2})\b(?! *(?:heats?|t|tonn?e?s?|kwh|units?))/);
  if (!m) return /\bin the (after)noon\b|மதியம்/.test(norm) ? [14] : /\bin the evening\b/.test(norm) ? [19] : /\bin the morning\b/.test(norm) ? [8] : [];
  if (Number(m[1]) > 24) return [];
  const h = Number(m[1]);
  if (h > 12 || h === 0) return [h % 24];
  const half = m[2];
  if (half === "am" || (!half && /\b(morning|subah|kaalai\w*)\b|காலை/.test(norm))) return [h % 12];
  if (half === "pm" || /\b(afternoon|evening|dopahar|shaa?m|madhiyam|saayangaalam|maalai)\b|மாலை|மதிய|சாயங்/.test(norm)) return [(h % 12) + 12];
  if (/\b(night|tonight|raat|iravu|raa?thiri|ratri)\b|இரவு/.test(norm)) return [h >= 6 && h < 12 ? h + 12 : h % 12];
  return [h % 12, (h % 12) + 12];
}

/** "Fifth heat" (order words go before or after), "heat five" (count words only after). */
const HEAT_WORDS: readonly (readonly [order: string, count: string])[] = [
  ["first|1st|pehl[ai]|mudhal", "one|ek|onnu"],
  ["second|2nd|d[ou]+sr[ai]|rendaa?vadhu|rendu", "two"],
  ["third|3rd|teesr[ai]|moonaa?vadhu|moonu", "three|teen"],
  ["fourth|4th|chauth[ai]|naalaa?vadhu|naalu", "four|chaa?r"],
  ["fifth|5th|paanch[vw][aei]n?|anjaa?vadhu|anju", "five|paa?nch"],
  ["sixth|6th|chhath[ai]|aaraa?vadhu|aaru", "six|chhe"],
  ["seventh|7th|saat[vw][aei]n?|ezhaa?vadhu|ezhu|elu", "seven|saat"],
  ["eighth|8th|aath[vw][aei]n?|ettaa?vadhu|ettu", "eight|aath"],
  ["ninth|9th|nau[vw][aei]n?|onbadhaa?vadhu|onbathu", "nine|nau"],
  ["tenth|10th|das[vw][aei]n?|pathaa?vadhu|paththu", "ten|das"],
  ["eleventh|11th|gyarah[vw][aei]n?", "eleven|gyarah"],
  ["twelfth|12th|baa?rah[vw][aei]n?", "twelve|baa?rah"],
];
const HEAT_WORD_RE = HEAT_WORDS.map(([order, count]) =>
  new RegExp(`\\b(${order}) (heat|batch|melt|run)\\b|\\b(heat|batch|melt)( number| no| nambar)? (${order}|${count})\\b(?! (heats?|hours?|times?|minutes?|days?|ton\\w*|baje|mani|per|of|more|on))`));

function heatNumber(question: string, norm: string): number | null {
  const plain =
    norm.match(/\bheat (?:#|no|number)? ?(\d{1,2})\b(?! *(?:min|am|pm|baje|mani|kg|heats|ton(?:n|s|\b)|per\b))/) ??
    norm.match(/(?:ஹீட்|உருகு) ?(?:#|எண்)? ?(\d{1,2})(?! *மணி)/) ??
    norm.match(/(\d{1,2}) ?(?:வது|ஆம்|ஆவது)? ஹீட்(?!கள்|டும்|டுகள்|டையும்)/);
  if (plain) return Number(plain[1]);
  for (const [re, n] of TAMIL_ORDINAL_TO_HEAT_NO) if (re.test(question)) return n;
  const spoken = HEAT_WORD_RE.findIndex((re) => re.test(norm));
  if (spoken >= 0) return spoken + 1;
  return null;
}

const WEEKDAYS: readonly RegExp[] = [
  /\b(sundays?|nyaayiru|ravivar|itwar)\b|ஞாயிறு|ஞாயிற்று/,
  /\b(mondays?|thingal|somvar|somwar)\b|திங்க/,
  /\b(tuesdays?|sevvai|mangalvar|mangalwar)\b|செவ்வா/,
  /\b(wednesdays?|budhan|budhvar|budhwar)\b|புதன்/,
  /\b(thursdays?|viyazhan|guruvar|guruwar)\b|வியாழ/,
  /\b(fridays?|velli|shukravar|shukrawar)\b|வெள்ளி/,
  /\b(saturdays?|sani|shanivar|shaniwar)\b|சனி/,
];
/** More than one day: "this week", "last few days", "so far". Answered from the days that are loaded. */
const MANY_DAYS_RE =
  /\b(weeks?|weekly|vaaram|vaaram?|vaarathula|hafte|hafta|months?|maasam|mahin[ae]|(last|past|these|few|recent|\d+) (few |couple of )?days|recently|lately|ever)\b|வார(ம்|த்)|மாத(ம்|த்)|சமீப/;

const CHANNELS: readonly (readonly [string, MachineChannel])[] = [
  ["compressor", "compressor"],
  ["leak", "compressor"],
  ["dust", "dust_collector"],
  ["cooling", "cooling"],
  ["sand", "sand_plant"],
  ["fettling", "fettling"],
  ["pf", "incomer"],
  ["furnace", "furnace"],
  ["lighting", "lighting"],
  ["office", "office"],
  ["air", "compressor"],
];

const TWO_BACK_RE = /\bday before yesterday\b|\bmund?ha ?n(aa?l|ethu)\b|முந்தாநாள்|முந்தா ?நே/;

const DELAY_RE =
  /\b(delay\w*|behind|defer\w*|postpone\w*|wait\w*|push(ing)? back|start\w* late(r)?|thalli)\b|தாமத|காத்திரு|தள்ளி/;

export function readEntities(question: string, norm: string, set: ReadonlySet<string>): QueryEntities {
  const voiceExample = set.has("weightlog");
  let heatId: string | null = null;
  let heatNo: number | null = null;
  let isoDate: string | null = null;
  let monthDay: string | null = null;

  const id = question.match(/\b(20\d{2})(\d{2})(\d{2})-(\d{1,2})\b/);
  if (id) {
    heatNo = Number(id[4]);
    heatId = `${id[1]}${id[2]}${id[3]}-${pad(id[4])}`;
    isoDate = `${id[1]}-${id[2]}-${id[3]}`;
  } else {
    const iso = question.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    const dmy = norm.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH_RE}(?: (20\\d{2}))?\\b`));
    const mdy = norm.match(new RegExp(`\\b${MONTH_RE} (\\d{1,2})(?:st|nd|rd|th)?(?: (20\\d{2}))?\\b`));
    const day = dmy ? [dmy[1], dmy[2], dmy[3]] : mdy ? [mdy[2], mdy[1], mdy[3]] : null;
    if (iso) isoDate = iso[0];
    else if (day && Number(day[0]) >= 1 && Number(day[0]) <= 31) {
      const md = `${pad(MONTHS.indexOf(day[1]) + 1)}-${pad(day[0])}`;
      if (day[2]) isoDate = `${day[2]}-${md}`;
      else monthDay = md;
    }
    if (!voiceExample) heatNo = heatNumber(question, norm);
  }

  // Hindi "kal" is both yesterday and tomorrow. The verb decides.
  const kalPast =
    set.has("kal") &&
    /\b(the|tha|thi|thay|hua|hue|hui|huye|gaya|gayi|gaye|kaisa|kaise|kiya|chale|chala|laga)\b/.test(norm) &&
    !set.has("schedule");
  const twoBack = TWO_BACK_RE.test(norm);
  const relativeDay = twoBack ? null : set.has("yesterday") || kalPast ? "yesterday" : set.has("today") ? "today" : null;

  const isHypothetical =
    questionType(norm) === "what_if" ||
    /\b(should (we|i) (wait|delay|defer|postpone)|would it help to wait|(delay|wait) pann[ai]|thalli potta)\b|காத்திருந்து|தள்ளிப்? ?போட்டால்|தாமதப்படுத்தினால்/.test(norm);
  const isStartTimeWhatIf =
    isHypothetical && DELAY_RE.test(norm) && ["furnace", "melt", "heat", "mould"].some((x) => set.has(x));

  const min = norm.match(/\b(\d{1,3}) ?(?:min\w*|nimi[sd]h?am)\b/) ?? norm.match(/(\d{1,3}) ?(?:நிமிட|நிமிஷ)/);
  const hr = norm.match(/\b(\d+(?:\.\d+)?) ?(?:hours?|hrs?|ghante)\b/) ?? norm.match(/(\d+(?:\.\d+)?) ?மணி ?நேர/);
  const duration = min ? Number(min[1]) : hr ? Math.round(Number(hr[1]) * 60) : null;

  const weekday = WEEKDAYS.findIndex((re) => re.test(norm));
  return {
    heatId,
    heatNo,
    isoDate,
    monthDay,
    relativeDay,
    claimedHoldMin: !isHypothetical && set.has("hold") ? duration : null,
    isHypothetical,
    delayMin: isStartTimeWhatIf ? duration : null,
    isStartTimeWhatIf,
    machineChannel:
      heatNo == null && !voiceExample ? (CHANNELS.find(([c]) => set.has(c))?.[1] ?? null) : null,
    hours: readHours(norm),
    weekday: twoBack ? 7 : weekday >= 0 ? weekday : null,
    manyDays: MANY_DAYS_RE.test(norm),
    isNow: set.has("now") || /\bright now\b/.test(norm),
  };
}
