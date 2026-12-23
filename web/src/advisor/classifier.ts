import type {
  AdvisorAsk,
  AdvisorIntentId,
  AdvisorLang,
  ClassificationResult,
  GuardReason,
  MachineChannel,
  QueryEntities,
  QuestionType,
} from "./types.ts";
import { ENTRIES, NEUTRAL, NEUTRAL_TA, PHRASES, REAL_WORDS, STRONG } from "./lexicon.ts";

/*
 * How a question is routed:
 *   1. Secrets, other people's data, orders to a machine and outside topics are declined.
 *   2. Every word is mapped to a concept (lexicon.ts), to "neutral", or to "unexplained".
 *   3. Too many unexplained words for the plant words present: decline instead of guessing.
 *   4. Question type (when, how long, can I ...) plus concepts pick a topic and the thing asked.
 */

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;

/* ---------- 1. Things it always declines ---------- */

const SECRET_RE =
  /\b((phone|mobile|contact|email|whatsapp|bank|account) (id|number|no|address|details)|pass ?words?|pass ?codes?|passwd|pwd|otps?|pin|log ?ins?|credentials?|secrets?|api ?keys?|tokens?|user ?names?|admin|captcha|cvv|aadhaa?r|account (number|no))\b|கடவுச்சொல்|பாஸ்வேர்ட்|ரகசிய (எண்|குறி)/;

const OTHER_PARTY_RE =
  /\b(neighbou?r\w*|competitors?|rivals?|next ?door|near ?by|pakk?ath?u\w*|pakk?athula|padosi\w*|pados|friend'?s?|someone|somebody|(an ?other|other|others|doosr[aie]|dusr[aie]|vera|veru|aduththa|adutha) (\w+ )?(factory|factories|plants?|foundry|foundries|compan(y|ies)|mills?|units?|people|person|owners?)('?s)?)\b|பக்கத்து|போட்டி(யாளர்| ?ஆலை| ?நிறுவன)|(அடுத்த|மற்ற|வேறு) (ஆலை|கம்பெனி|தொழிற்சாலை|நிறுவன)/;

const OUTSIDE_RE = new RegExp(
  "\\b(weather|forecast for|rain\\w*|mazhai|malai varuma|vanilai|mausam|baarish|barish|cricket|ipl|football|match(es)?|movies?|cinema|padam|film|recipes?|jokes?|poems?|songs?|horoscope|astrology|politics|elections?|minister|president|bitcoin|crypto|stock (price|market)|share (price|market)|nifty|sensex|translate|python|javascript|homework|" +
    "(scrap|steel|gold|silver|diesel|petrol|pig iron|iron|commodity|sona|sone|thangam)( \\w+){0,3} (price|rate|cost|bhav|daam|vilai)|(price|cost|rate) of (scrap|steel|gold|silver|diesel|petrol|pig iron|iron)|carbon (percent\\w*|content|steel)|market (rate|price)|power ?cuts?|outage|load ?shedding|(your|ur|my) day|(water|phone|mobile|gas|hospital|hotel) bill|my (house|home|wife|husband|son|daughter|car|bike|room)|legal advice|medical advice|tax filing)\\b|" +
    "வானிலை|மழை|கிரிக்கெட்|சினிமா|திரைப்பட|பாடல்|ஜோக்|கவிதை|பங்கு ?சந்தை|அரசியல்|தேர்தல்|சமையல்|ஜாதக|அமைச்சர|பிரதமர|தங்க(ம்|த்தின்)|வெள்ளி விலை|பெட்ரோல்|டீசல்|(இரும்பு|ஸ்கிராப்) (சந்தை )?விலை",
);

/** Orders to a machine, a message to send, or a paper it cannot issue. Questions are not orders. */
const ORDER_RE = new RegExp(
  "\\b(off (pannu|pannunga|pannidu)|niruth(u|unga)|stop pannu(nga)?|start pannu(nga)?|on pannu(nga)?|(band|bandh|chalu|off|on|start|stop) (kar ?do|karo|kar dijiye|kar dena)|chala do|" +
    "override|change (the )?(plc|set ?point)|set (the )?(plc|set ?point)|control plc|edit (the )?meter|delete|erase|modify database|hack|" +
    "send (a |an |me )?(real )?(whatsapp|sms|email|text|message|msg|note|mail)|message my|call my|" +
    "(accredited|official|signed|certified|verified)( \\w+){0,2} (certificate|audit|report)|certificate|testimonials?|client list|signed contract|guaranteed savings)\\b|" +
    "(ஃபர்னஸ்|பர்னஸ்|மின்சார|பம்ப்|பம்பை|கம்பிரசர்|மோட்டார்|இப்போதே).*(நிறுத்து|நிறுத்தவும்|ஆஃப் செய்)(?!மா|வ)|பிஎல்சி|நேரடி கட்டுப்பாடு|வாட்ஸ்அப் அனுப்பு",
);
const ORDER_START_RE =
  /^(please |pls |plz |kindly |now )*(save my|save the|start|stop|run|open|close|set|change|switch|turn|shut|trip|increase|decrease|raise|lower|power|restart|reset)\b/;

/* ---------- 2. Words to concepts ---------- */

function collapse(word: string): string {
  return word.replace(/(.)\1+/g, "$1");
}

/** One spelling for the many ways Tamil and Hindi words are typed in English letters. */
function sound(word: string): string {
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
function tamilSkeleton(word: string): string {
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
  for (const w of list(`${tg} ${hi}`)) if (w.length >= 4) SOUNDS.set(sound(w), concept);
  for (const w of list(ta)) {
    // Case endings replace the final dot: ஃபர்னஸ் + ஐ = ஃபர்னஸை.
    TAMIL.push([w.length >= 6 ? w.replace(/\u0BCD$/, "") : w, concept]);
    const bare = tamilSkeleton(w);
    if (bare.length >= 5) TAMIL_LOAN.push([bare, concept]);
  }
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
    return loan ? loan[1] : stem ? "" : null;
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

/** The nearest plant word for a misspelt one. Real words with another meaning never match. */
function nearest(token: string): { word: string; concept: string } | null {
  if (token.length < 4 || REAL_SET.has(token) || TAMIL_SCRIPT_RE.test(token)) return null;
  let best: { word: string; concept: string; d: number } | null = null;
  for (const [word, concept] of SPELLABLE) {
    if (word[0] !== token[0]) continue;
    const max = word.length >= 8 ? 2 : 1;
    const d = damerauDistance(token, word, max);
    if (d <= max && (!best || d < best.d)) best = { word, concept, d };
  }
  return best;
}

/** Concepts that support each other. A misspelt word counts only beside one of its own family. */
const FAMILIES = [
  "payback period cost fee invest savings year month kit bill money back half worth montecarlo solar urjalens product",
  "energy kwh bill rate tariff charge peak night cheap costly demand contract limit exceed pf penalty headroom risk hours melt savings cost use",
  "furnace heat hold melt mould grade perton tonne casting shift schedule production tomorrow today yesterday worst best hours lining weight log",
  "machine compressor air leak cooling dust sand fettling lighting office filter waste furnace pf energy trust",
  "actions work fix first reduce waste machine risk demand who_owner",
  "carbon cbam solar roof openaccess fuel water savings energy worth tonne",
  "simulated real evidence trust data leak private see customer install use control auto approve urjalens product you",
].map((f) => new Set(f.split(" ")));

function supported(concept: string, others: ReadonlySet<string>): boolean {
  return FAMILIES.some((f) => f.has(concept) && [...others].some((o) => o !== concept && f.has(o)));
}

const MONTH_NAME = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const DATE_RE = new RegExp(`\\d(?:st|nd|rd|th)? ${MONTH_NAME}\\b|\\b${MONTH_NAME} \\d`);
const MONTH_WORD_RE = new RegExp(`\\b${MONTH_NAME}\\b|\\b\\d+(?:st|nd|rd|th)\\b`, "g");

interface Reading {
  concepts: Set<string>;
  /** Words with no known meaning here. */
  unexplained: string[];
  /** A likely plant word that lacked support, for "Did you mean ...?" */
  maybe: string | null;
}

function readWords(norm: string): Reading {
  const concepts = new Set<string>();
  let rest = norm;
  for (const [re, ids] of PHRASES) {
    rest = rest.replace(re, () => {
      for (const id of ids.split(" ")) concepts.add(id);
      return " ";
    });
  }
  const unknown: string[] = [];
  if (DATE_RE.test(rest)) rest = rest.replace(MONTH_WORD_RE, " ");
  for (const token of list(rest.replace(/[-/&+%₹]/g, " "))) {
    const hit = lookUp(token);
    if (hit) concepts.add(hit);
    else if (hit === null) unknown.push(token);
  }
  let maybe: string | null = null;
  const unexplained: string[] = [];
  const exact = new Set(concepts);
  for (const token of unknown) {
    const near = nearest(token);
    if (near && supported(near.concept, exact)) concepts.add(near.concept);
    else {
      if (near) maybe = near.word;
      unexplained.push(token);
    }
  }
  return { concepts, unexplained, maybe };
}

/* ---------- 3. Language, question type, numbers and dates ---------- */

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

export function normalizeQuery(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’"`]/g, "")
    .replace(/(\d)\s*([ap])\.?\s?m\b\.?/g, "$1 $2m")
    .replace(/(\d):(\d\d)/g, "$1.$2")
    .replace(/[?!,;:()[\]{}]|\.(?!\d)/g, " ")
    .replace(/\b(\d+(?:\.\d+)?)(kva|kwh|kw|min|mins|hrs?|baje|mani|kg|h)\b/g, "$1 $2")
    .replace(/\bheat(\d)/g, "heat $1")
    .replace(/\s+/g, " ")
    .trim();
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

function questionType(norm: string): QuestionType | null {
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
    norm.match(/\b(\d{1,2})\.\d\d\b(?! *(?:t|kg|kwh|kva|kw|tonn?e?s?|%))/) ??
    norm.match(/\b(?:at|by|around|after) (\d{1,2})\b(?! *(?:t|kg|kwh|kva|kw|min\w*|hours?|hrs?|tonn?e?s?|units?|%|months?|days?|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/) ??
    norm.match(/\b(\d{1,2}) (?:in the|at) (?:morning|afternoon|evening|night)\b/) ??
    norm.match(/\b(?:raat|night|evening|morning|shaam|subah) (\d{1,2})\b/);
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

const HEAT_WORDS: readonly (readonly [RegExp, number])[] = [
  [/\b(first|1st|onnu)\b/, 1],
  [/\b(second|2nd|rendu)\b/, 2],
  [/\b(third|3rd|moonu)\b/, 3],
  [/\b(fourth|4th|naalu)\b/, 4],
  [/\b(fifth|5th|anju)\b/, 5],
  [/\b(sixth|6th|aaru)\b/, 6],
  [/\b(seventh|7th|ezhu|elu)\b/, 7],
  [/\b(eighth|8th|ettu)\b/, 8],
  [/\b(ninth|9th|onbathu)\b/, 9],
  [/\b(tenth|10th|paththu)\b/, 10],
];

function heatNumber(question: string, norm: string): number | null {
  const plain =
    norm.match(/\bheat (?:#|no|number)? ?(\d{1,2})\b(?! *(?:min|am|pm|baje|mani|kg|heats))/) ??
    norm.match(/(?:ஹீட்|உருகு) ?(?:#|எண்)? ?(\d{1,2})(?! *மணி)/) ??
    norm.match(/(\d{1,2}) ?(?:வது|ஆம்|ஆவது)? ஹீட்(?!கள்)/);
  if (plain) return Number(plain[1]);
  for (const [re, n] of TAMIL_ORDINAL_TO_HEAT_NO) if (re.test(question)) return n;
  for (const [re, n] of HEAT_WORDS) {
    if (new RegExp(`(${re.source} heat\\b|\\bheat ${re.source})`).test(norm)) return n;
  }
  return null;
}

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

const DELAY_RE =
  /\b(delay\w*|defer\w*|postpone\w*|wait\w*|push(ing)? back|start\w* late(r)?|thalli)\b|தாமத|காத்திரு|தள்ளி/;

function readEntities(question: string, norm: string, set: ReadonlySet<string>): QueryEntities {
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
  const relativeDay = set.has("yesterday") || kalPast ? "yesterday" : set.has("today") ? "today" : null;

  const isHypothetical =
    questionType(norm) === "what_if" ||
    /\b(should (we|i) (wait|delay|defer|postpone)|would it help to wait|(delay|wait) pann[ai]|thalli potta)\b|காத்திருந்து|தள்ளிப்? ?போட்டால்|தாமதப்படுத்தினால்/.test(norm);
  const isStartTimeWhatIf =
    isHypothetical && DELAY_RE.test(norm) && ["furnace", "melt", "heat", "mould"].some((x) => set.has(x));

  const min = norm.match(/\b(\d{1,3}) ?(?:min\w*|nimi[sd]h?am)\b/) ?? norm.match(/(\d{1,3}) ?(?:நிமிட|நிமிஷ)/);
  const hr = norm.match(/\b(\d+(?:\.\d+)?) ?(?:hours?|hrs?|ghante)\b/) ?? norm.match(/(\d+(?:\.\d+)?) ?மணி ?நேர/);
  const duration = min ? Number(min[1]) : hr ? Math.round(Number(hr[1]) * 60) : null;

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
    isNow: set.has("now") || /\bright now\b/.test(norm),
  };
}

/* ---------- 4. Topic and the thing asked ---------- */

type Route = readonly [intent: Exclude<AdvisorIntentId, "unsupported">, ask?: AdvisorAsk | null];

interface Asked {
  norm: string;
  set: ReadonlySet<string>;
  type: QuestionType | null;
  e: QueryEntities;
}

/** The question is about how things went or are going, not about a topic word. */
const STATUS_RE =
  /\b(how|hows|status|summary|going|went|happen\w*|performance|report|overview|tell me about|show|epp?adi|epdi|kais[aei]|haal)\b|எப்படி|நிலை|நடந்த/;
const ABOUT_US_RE = /\b(it|this|app|idhu|ithu|ye|yeh|you|u|urjalens|system|software|will|does)\b|இது|தானாக/;

const DEFINE_RE = /^(what is|whats|wat is|define|meaning of|explain|what do you mean by)( an?| the)? [\w ]+$|\bmeans?\b|meaning|(na|nna|apdina|appadina) enna|(kya hota|matlab)|என்றால் என்ன|அப்படின்னா/;
const DEFINED: Record<string, Route[0]> = {
  cbam: "carbon_cbam",
  perton: "heats_sec",
  hold: "lead_heat",
  pf: "machine_status",
  demand: "demand_charge",
};

/** Ordered from the most particular to the most general; the first match answers. */
function route({ norm, set, type, e }: Asked): Route | null {
  const has = (...ids: string[]) => ids.some((id) => set.has(id));
  const is = (...types: QuestionType[]) => type != null && types.includes(type);
  const money = has("cost", "fee", "money", "invest", "charge");
  const tariffish = has("tariff", "rate", "peak", "energy", "kwh", "night");
  const extreme = has("worst", "best");
  const machine = e.machineChannel;
  const aboutUs = has("product", "you", "urjalens") || ABOUT_US_RE.test(norm);
  const heatWork = has("heat", "melt", "furnace");

  // "What is CBAM?", "what does holding mean"
  if (set.size === 1 && DEFINE_RE.test(norm)) {
    const topic = DEFINED[[...set][0]];
    if (topic) return [topic, "define"];
  }

  if (has("phone") && !has("supervisor")) return null;
  if (has("supervisor") && is("how_many")) return null;

  // Logging a heat
  if (has("weightlog") || (has("log") && has("heat", "weight", "whatsapp", "furnace")) || (set.size <= 2 && has("log") && is("how")))
    return ["voice_log_help"];

  // Who decides, and what it can touch
  if (has("approve")) return ["approval_control", "who_approves"];
  if (has("auto") && !has("payback")) return ["approval_control"];
  if (has("control") && !has("demand", "cost", "bill")) return ["approval_control"];
  if (has("switchoff") && !(machine && !aboutUs)) return ["approval_control"];

  // A specific heat, or a start-time change
  if (e.isStartTimeWhatIf) return ["lab_what_if"];
  if (e.heatNo != null && has("tomorrow")) return ["schedule_plan", "plan_starts"];
  if (e.heatId || e.heatNo != null) return ["heat_lookup", is("why") ? "why_hold" : null];
  if (e.isHypothetical && has("hold", "mould") && !has("lining")) return ["lab_what_if"];

  // Trust, customers, privacy, the product itself
  if (!has("ai") && (aboutUs || has("schneider")) && /\b(who|did|does|is|was)\b.*\b(made|make|makes|built|builds?|created?|developed)\b/.test(norm) && !machine && !has("heat", "money", "savings", "hold", "actions")) return ["about", "made_by"];
  if (has("lining") && money) return null;
  if (has("lining")) return ["about", "lining"];
  if (has("leak", "compressor") && has("trust", "evidence")) return ["leak_check"];
  if (has("leak") && /\b(how (good|well)|catch\w*|caught|missed)\b/.test(norm)) return ["leak_check"];
  if (has("customer") && !money && !machine) return ["about", "customers"];
  if (has("install") && /\b(stop|stops|shut ?down|downtime|halt)\b/.test(norm)) return ["about", "how_to_start"];
  if (has("install") && !machine && !money && !is("how", "how_long", "when", "how_much")) return ["about", "customers"];
  if (has("use") && !has("energy", "kwh", "heat", "whatsapp", "ai") && !machine && (is("who") || /\b(any|other|others|another|company|factory|factories|foundry|plants?|ethana|kitne|kisi)\b|யார|ஆலை/.test(norm)))
    return ["about", "customers"];
  if (has("ai")) return ["about", "uses_ai"];
  if (has("schneider") || (has("different") && (aboutUs || has("kit")) && !has("machine", "heat", "shift"))) return ["about", "schneider"];
  if ((has("private") && !has("melt", "furnace", "heat")) || (has("data", "see", "kit") && (is("who") || has("private")))) return ["about", "privacy"];
  if (has("supervisor", "whatsapp") && !has("phone") && (has("product", "use", "whatsapp") || is("what_if"))) return ["about", "no_app"];
  if (has("simulated") || (has("real") && !has("bill", "tariff", "peak", "demand", "carbon", "solar"))) return ["evidence_limits"];

  // Clean power and carbon
  if (has("solar", "openaccess", "fuel") || (has("roof") && !machine) || (has("water") && has("savings"))) return ["decarbonise_solar"];
  if (has("carbon", "cbam")) return ["carbon_cbam", has("carbon") && has("savings", "reduce", "avoid") ? "co2_saved" : null];

  // Money back and yearly saving
  if (has("payback") || (is("how_long") && has("money", "invest", "cost", "back")) || (has("invest") && has("back", "worth")) || (is("when") && has("invest", "back") && !heatWork))
    return ["impact_annual", has("half") ? "half_case" : null];
  if (has("montecarlo") || (has("half") && has("savings"))) return ["impact_annual", has("half") ? "half_case" : "yearly_saving"];
  if (has("savings", "worth") && has("year")) return ["impact_annual", "yearly_saving"];

  if (has("work", "actions") && has("risk")) return ["actions_waste"];

  // Contract demand
  if (has("demand", "contract") && !has("actions") && !has("tariff", "rate")) {
    if (has("risk")) return ["demand_charge", "demand_risk"];
    if (has("headroom") || (is("how_many", "how_much") && has("limit"))) return ["demand_charge", "headroom"];
    if (is("what_if") || has("penalty") || (has("exceed") && is("how_much", "can"))) return ["demand_charge", "crossing"];
    return ["demand_charge", has("exceed", "limit", "today") || is("can", "why") ? null : "contract"];
  }

  // Next plan
  if (has("schedule") || (has("tomorrow", "kal") && (has("heat", "production", "work", "furnace", "savings") || /\b(working|holiday|run)\b/.test(norm) || (has("melt") && !e.hours?.length)) && e.relativeDay !== "yesterday")) {
    if (/\b(working|holiday)\b|விடுமுறை/.test(norm)) return ["schedule_plan", "day_off"];
    return ["schedule_plan", has("first") || is("when") || /\b(start (time|at)|starts)\b/.test(norm) ? "plan_starts" : null];
  }

  // Savings already made
  if (has("savings")) {
    if (/\b(next (month|year)|future|coming (months?|years?))\b/.test(norm)) return ["impact_annual", "yearly_saving"];
    if (has("fix") && /\b(all|every\w*|total)\b/.test(norm)) return ["actions_waste"];
    if (has("reduce", "actions", "fix", "bill") && !has("month")) return ["actions_waste", "fix_first"];
    if (has("evidence", "trust") && is("how", "can", "who", "why")) return ["savings_mv", "savings_proof"];
    if (is("how") && !has("month")) return /\b(we|i) (can )?sav|save (power|electricity|energy|money)|bachaye/.test(norm) && !/\bknow|calculat|measur|count/.test(norm) ? ["actions_waste", "fix_first"] : ["savings_mv", "savings_proof"];
    if (/\b(can|could|will|would)\b|முடியும்|\w+lam\b/.test(norm) && !has("month", "today")) return ["impact_annual", "yearly_saving"];
    return ["savings_mv"];
  }

  // Energy per tonne
  if (has("perton") || (has("tonne") && tariffish)) return ["heats_sec"];
  if (has("grade", "shift") && !has("compressor", "leak", "bill")) return ["heats_sec"];

  // When to melt, and what an hour costs
  const hours = e.hours ?? [];
  const nowAsk = Boolean(e.isNow) && is("can", "what", "how");
  if (hours.length && (heatWork || tariffish || has("costly", "cheap", "cost"))) return ["melt_time"];
  if (heatWork && !has("hold", "worst") && e.relativeDay !== "yesterday") {
    if (nowAsk && has("melt", "heat", "furnace") && is("can")) return ["melt_time"];
    if (has("melt") && has("night", "peak") && !e.relativeDay && !is("when", "how_many", "how_much")) return ["melt_time"];
    if (is("can", "what_if", "why") && has("night", "peak")) return ["melt_time"];
    if (has("avoid") || (is("when") && has("costly", "peak"))) return ["tariff_plant", "peak_hours"];
    if (is("when") || (has("melt", "heat") && has("cheap", "best") && has("hours"))) return ["tariff_plant", "melt_when"];
    if (has("night") && has("cheap", "costly", "cost")) return ["melt_time"];
  }

  if (e.isNow && has("melt") && (type == null || is("what", "how", "which"))) return ["melt_time"];

  // Bill
  if (has("bill")) {
    if (has("reduce", "fix") || (has("cheap") && is("how"))) return ["actions_waste", "fix_first"];
    if (is("why") || has("costly", "waste")) return ["bill_drivers"];
    if (machine && machine !== "lighting") return ["machine_status"];
    return is("how_much", "what") || set.size <= 3 ? ["bill_drivers", "bill_amount"] : ["bill_drivers"];
  }
  if (has("energy") && has("reduce")) return ["actions_waste", "fix_first"];
  const whyCostly = has("energy") && (has("costly", "charge", "cost")) && !has("peak", "night", "hours") && !machine;
  if (is("why") && has("costly", "worst") && has("charge") && !has("peak", "night", "tariff", "urjalens") && !machine && !heatWork) return ["bill_drivers"];
  if (whyCostly && (is("why") || /\b(driv\w+|too much|so much|going up|up)\b/.test(norm))) return ["bill_drivers"];

  // Tariff
  if (has("pf") && (has("penalty", "tariff", "limit") || is("what_if", "how_much"))) return ["tariff_plant", "pf_rule"];
  if (has("tariff", "peak", "night", "rate", "energy", "charge", "kwh") && !machine && !has("waste", "machine")) {
    if (has("peak") && /\b(share|percent|percentage|how much (of|power|energy|electricity))\b|%|சதவீத/.test(norm)) return ["tariff_plant", "peak_share"];
    if (is("why") && has("night") && !has("peak")) return ["tariff_plant", "cheap_hours"];
    if (is("why") && has("peak", "night", "costly")) return ["tariff_plant", "peak_hours"];
    const asksHours = is("when", "which") || has("hours", "avoid");
    if (has("cheap") && !has("peak") && (asksHours || is("can"))) return ["tariff_plant", "cheap_hours"];
    if (has("costly", "avoid") && asksHours) return ["tariff_plant", "peak_hours"];
    if (has("night") && !has("peak") && asksHours) return ["tariff_plant", "cheap_hours"];
    if (has("peak") && !has("rate", "tariff")) return ["tariff_plant", "peak_hours"];
    if (has("tariff", "rate", "peak", "night", "charge", "cost") && (tariffish || !aboutUs) && !has("year", "month")) return ["tariff_plant"];
  }

  // Price of UrjaLens
  if (has("fee", "kit") || (money && !machine && !heatWork && !has("waste", "machine", "hold", "energy", "casting", "rate", "today", "yesterday", "tomorrow", "exceed")))
    return ["price_capex", has("kit") && !has("month", "fee") ? "kit_price" : null];
  if (has("install") || /\b(how (do|can|to|does) (i |we |one )?(start|begin|get started)|get started|sign up|first step|need from (us|me|you)|next step)\b/.test(norm))
    return ["about", "how_to_start"];

  // Best and worst heat, and holding
  if ((extreme && has("heat", "melt", "hold")) || (has("heat") && has("costly", "waste") && !has("cost")))
    return ["heat_lookup", has("best") && !has("hold") ? "best_heat" : "worst_heat"];
  if (has("hold", "mould")) return ["lead_heat", is("why") ? "why_hold" : null];

  // Machines and work. It knows what a machine uses, not what a new one sells for.
  if (machine && (/\b(new|buy|purchase|replace\w*|price)\b/.test(norm) || (is("how_much") && !has("cost", "waste", "energy", "use", "leak", "kwh")))) return null;
  if (!machine || (has("machine") && (is("which") || extreme))) {
    if (has("machine", "worst", "energy") && has("worst", "waste", "costly", "fix")) return ["machine_ranking"];
    if (has("machine") && (is("which", "what", "how") || has("machine"))) return ["machine_ranking"];
  }
  if (machine && !heatWork && has("night", "switchoff")) return ["machine_status", "off_hours"];
  if (machine && !heatWork) return ["machine_status", is("why") && !has("pf") ? "why_machine" : null];
  if ((has("fix", "work") && has("first", "worst", "reduce", "cost", "waste")) || (has("reduce") && has("cost", "waste", "energy", "kwh", "first"))) return ["actions_waste", "fix_first"];
  if (has("actions", "work", "fix", "waste", "who_owner", "risk")) return ["actions_waste", has("first") ? "fix_first" : null];

  // How the day went
  if ((has("tonne") || /\b(how much|evlo|kitna) (iron|metal|steel)\b/.test(norm)) && e.relativeDay) return ["today_summary", "tonnes_today"];
  if (has("energy", "kwh", "use") && e.relativeDay === "today") return ["today_summary", "used_today"];
  if (e.isoDate || e.monthDay) return heatWork || has("production") || STATUS_RE.test(norm) ? ["heat_lookup"] : null;
  if (e.relativeDay === "yesterday") return heatWork || has("production") || STATUS_RE.test(norm) ? ["heat_lookup"] : null;
  if (e.relativeDay === "today" && (has("heat", "melt", "production") || (STATUS_RE.test(norm) && !machine))) return ["today_summary"];
  if (machine) return ["machine_status", is("why") ? "why_machine" : null];
  if (has("heat", "production")) return ["today_summary"];

  if (set.size <= 1 && has("evidence")) return ["evidence_limits"];
  if (has("evidence", "trust") && !has("energy")) return ["evidence_limits"];
  if (has("urjalens", "product")) return ["product_overview"];
  if (/^(what (can|do) (you|u) (do|answer|know)|who (are|r) (you|u)|help|hi|hello|hey|vanakkam|namaste|what is this|what does (it|this) do|how does (it|this) work)\b/.test(norm)) return ["product_overview"];
  if (/^(how is|hows|status of) (the |our |my )?(plant|factory|foundry)/.test(norm)) return ["today_summary"];
  return null;
}

/** "Why?" after an answer: only topics that have a reason to give. */
const WHY: Partial<Record<AdvisorIntentId, Route>> = {
  heat_lookup: ["lead_heat", "why_hold"],
  lead_heat: ["lead_heat", "why_hold"],
  melt_time: ["tariff_plant", "peak_hours"],
  tariff_plant: ["tariff_plant", "peak_hours"],
  impact_annual: ["impact_annual", "why_payback"],
  machine_ranking: ["actions_waste", "fix_first"],
  machine_status: ["machine_status", "why_machine"],
  bill_drivers: ["bill_drivers"],
  savings_mv: ["savings_mv", "savings_proof"],
  leak_check: ["leak_check", "why_missed"],
  demand_charge: ["demand_charge", "crossing"],
};

/** Topics with a figure for one single past day. Everything else covers a month or a year. */
const DAILY = new Set<AdvisorIntentId>([
  "heat_lookup", "lead_heat", "today_summary", "lab_what_if", "voice_log_help", "about", "approval_control",
  "product_overview", "evidence_limits", "leak_check", "melt_time", "tariff_plant", "schedule_plan", "price_capex",
]);

const FOLLOW_UP_RE =
  /^(and|but|so|also|or|then|what about|wat about|how about|same for|aur|phir|toh|appo|apram|sari|அப்போ|மற்றும்|சரி)\b\s*/;
/** Concepts that only shift an earlier question. */
const SHIFTERS = new Set(["today", "yesterday", "tomorrow", "kal", "now", "hours", "night", "worst", "best", "first", "money", "month", "year"]);
const DAYS = ["today", "yesterday", "tomorrow", "kal", "now"];

/** Concepts someone would name when asking for a neighbour's figures. */
const OTHERS_OK = ["customer", "use", "different", "install", "product", "urjalens"];

export function classifyQuestion(
  question: string,
  fallbackLang: AdvisorLang = "en",
  previous?: ClassificationResult | null,
): ClassificationResult {
  const norm = normalizeQuery(question);
  const detectedLang = detectLanguage(question, fallbackLang);
  const type = questionType(norm);

  const decline = (guardReason: GuardReason, more: Partial<ClassificationResult> = {}): ClassificationResult => ({
    intent: "unsupported",
    confidence: 0,
    detectedLang,
    guardReason,
    type,
    ...more,
  });
  if (norm.length < 2) return decline("empty");

  let { concepts, unexplained, maybe } = readWords(norm);
  const other = OTHER_PARTY_RE.test(norm);
  if (SECRET_RE.test(norm)) return decline("secret");
  if (OUTSIDE_RE.test(norm)) return decline("out_of_domain");
  if (other && (concepts.has("bill") || !OTHERS_OK.some((x) => concepts.has(x)))) return decline("someone_else");
  if (other) unexplained = unexplained.filter((w) => !OTHER_PARTY_RE.test(w));
  const machineWord = ["furnace", "compressor", "cooling", "dust", "sand", "fettling", "lighting", "machine", "melt", "heat"].some((x) => concepts.has(x));
  const interrogative = /\b(will|does|do|can|could|is|would|kya|should|what|when|why|how|who|pannuma|\w+lamaa?|\w+umaa?)\b|மா(\s|$)/.test(norm);
  if (
    (ORDER_RE.test(norm) && !(interrogative && concepts.has("auto"))) ||
    (ORDER_START_RE.test(norm) && (machineWord || concepts.has("data"))) ||
    (concepts.has("switchoff") && !interrogative)
  )
    return decline("unsupported_action");

  let entities = readEntities(question, norm, concepts);

  // "and yesterday?", "why?", "at 9 pm?": read it with the previous question.
  const bare = norm.replace(FOLLOW_UP_RE, "");
  const linked = bare !== norm;
  const own = [...concepts].filter((c) => !SHIFTERS.has(c));
  const dayOnly = own.length === 0 && entities.heatNo == null && !unexplained.length && !(STATUS_RE.test(norm) && entities.relativeDay && !linked);
  const shiftsOnly = dayOnly && (linked || list(norm).length <= 3) && (linked || type != null || concepts.size > 0 || Boolean(entities.hours?.length) || Boolean(entities.monthDay));
  let follow: Route | null = null;
  if (shiftsOnly && !/\b(made|makes?|built|builds?|created?|developed|owns?)\b|^(hi|hello|hey|help|what (can|do)|who (are|r)|what is this|what does|how does)\b/.test(norm)) {
    if (!previous?.concepts || previous.intent === "unsupported") return decline("no_context");
    const before = previous.concepts.filter((c) => !(DAYS.includes(c) && DAYS.some((d) => concepts.has(d))));
    const bareWhy = type === "why" && concepts.size === 0;
    concepts = new Set([...before, ...concepts]);
    const was = previous.entities;
    const newDay = entities.relativeDay ?? entities.monthDay ?? entities.isoDate ?? (concepts.has("tomorrow") ? "tomorrow" : null);
    entities = {
      ...entities,
      heatNo: newDay || type === "why" ? (was?.heatNo ?? null) : null,
      machineChannel: was?.machineChannel ?? null,
      hours: entities.hours?.length ? entities.hours : newDay ? was?.hours : [],
      relativeDay: entities.relativeDay ?? (newDay ? null : (was?.relativeDay ?? null)),
      monthDay: entities.monthDay ?? (newDay ? null : (was?.monthDay ?? null)),
    };
    if (bareWhy) {
      follow = previous.intent === "heat_lookup" && entities.heatNo != null ? ["heat_lookup", "why_hold"] : (WHY[previous.intent] ?? null);
      if (previous.intent === "impact_annual" && previous.ask === "yearly_saving") follow = ["impact_annual", "why_saving"];
      // The reason on record is for today's longest wait, not for another day or for energy use.
      const otherReason =
        was?.relativeDay === "yesterday" || Boolean(was?.monthDay) || Boolean(was?.isoDate) || previous.ask === "best_heat" ||
        ["energy", "costly", "kwh"].some((c) => previous.concepts?.includes(c));
      if (!follow || (previous.intent === "heat_lookup" && entities.heatNo == null && otherReason)) return decline("not_kept");
    } else if (newDay && newDay !== "tomorrow" && ["today_summary", "lead_heat", "heat_lookup"].includes(previous.intent)) {
      follow = newDay === "today" && previous.intent === "today_summary" ? ["today_summary"] : ["heat_lookup", previous.ask === "best_heat" ? "best_heat" : previous.intent === "today_summary" ? null : "worst_heat"];
      if (entities.heatNo != null) follow = ["heat_lookup"];
    } else if (newDay === "tomorrow" && ["today_summary", "lead_heat", "heat_lookup"].includes(previous.intent)) follow = ["schedule_plan"];
    else if (entities.hours?.length && ["tariff_plant", "melt_time"].includes(previous.intent)) follow = ["melt_time"];
  }

  const asked: Asked = { norm, set: concepts, type: type ?? (follow ? null : shiftsOnly ? (previous?.type ?? null) : null), e: entities };
  const strong = [...concepts].filter((c) => STRONG.has(c));
  const known = { concepts: [...concepts], entities };
  const heard = strong[0] ?? null;

  if (unexplained.length > 0) {
    // One stray word is fine beside two plant words. More than that, and the question is not understood.
    // Day words and "worst" say nothing about the topic, so they are not support.
    const topic = [...concepts].filter((c) => !SHIFTERS.has(c) && c !== "product" && c !== "you").length;
    const enough = strong.length >= 1 && topic >= 2 && unexplained.length <= Math.max(1, Math.floor(topic / 2));
    if (!enough) {
      if (maybe && unexplained.length === 1) return decline("spelling", { heard: maybe, ...known });
      return decline(heard ? "partial" : "low_confidence", { heard, ...known });
    }
  }

  let found = follow ?? route(asked);
  // "And if only half?", "how much is left?": no topic of its own, so it must fit the previous one.
  if (!found && previous?.concepts && previous.intent !== "unsupported" && !strong.length && !unexplained.length) {
    const merged = new Set([...previous.concepts, ...concepts]);
    const again = route({ ...asked, set: merged, e: { ...entities, machineChannel: entities.machineChannel ?? previous.entities?.machineChannel ?? null } });
    if (again?.[0] === previous.intent) {
      found = again;
      known.concepts = [...merged];
    }
  }
  if (!found) return decline(entities.isHypothetical ? "unsupported_action" : heard ? "partial" : "low_confidence", { heard, ...known });
  const [intent, ask = null] = found;

  // A change the plant data cannot price, e.g. "what if the tariff doubles".
  if (entities.isHypothetical && ["tariff_plant", "bill_drivers", "schedule_plan", "savings_mv"].includes(intent) && ask !== "pf_rule")
    return decline("unsupported_action", known);
  const pastDay = entities.relativeDay === "yesterday" || entities.isoDate != null || entities.monthDay != null;
  if (pastDay && !DAILY.has(intent)) return decline("not_kept", { heard, ...known });

  return { intent, ask, confidence: 0.9, detectedLang, guardReason: null, type: asked.type, ...known };
}

export const SAMPLE_PROMPTS: Record<
  AdvisorLang,
  readonly { label: string; question: string; intent: AdvisorIntentId }[]
> = {
  en: [
    {
      label: "Why is my bill high?",
      question: "Why is my bill so high?",
      intent: "bill_drivers",
    },
    {
      label: "Which machine wastes most?",
      question: "Which machine wastes most power?",
      intent: "machine_ranking",
    },
    {
      label: "Is my compressor leaking?",
      question: "Is my compressor leaking?",
      intent: "machine_status",
    },
    {
      label: "Monthly savings",
      question: "How much did we save this month?",
      intent: "savings_mv",
    },
    {
      label: "Next heat plan",
      question: "How much does the next heat plan save?",
      intent: "schedule_plan",
    },
    {
      label: "Lead holding waste",
      question: "What is today's lead holding finding and who owns it?",
      intent: "lead_heat",
    },
    {
      label: "Real vs simulated data",
      question: "What is real measured data vs simulated twin data here?",
      intent: "evidence_limits",
    },
    {
      label: "Try an out-of-scope question",
      question: "What is tomorrow's weather forecast in Coimbatore?",
      intent: "unsupported",
    },
  ],
  ta: [
    {
      label: "மின் கட்டணம் ஏன் அதிகம்?",
      question: "என் மின் கட்டணம் ஏன் இவ்வளவு அதிகம்?",
      intent: "bill_drivers",
    },
    {
      label: "எந்த இயந்திரம் அதிக வீண்?",
      question: "எந்த இயந்திரம் அதிக மின்சாரத்தை வீணடிக்கிறது?",
      intent: "machine_ranking",
    },
    {
      label: "கம்பிரசரில் காற்று கசிவு?",
      question: "கம்பிரசரில் காற்று கசிவு உள்ளதா?",
      intent: "machine_status",
    },
    {
      label: "மாதாந்திர சேமிப்பு",
      question: "இந்த மாதம் எவ்வளவு மின்சாரம் சேமித்தோம்?",
      intent: "savings_mv",
    },
    {
      label: "நாளைய உற்பத்தி திட்டம்",
      question: "நாளைய உற்பத்தி திட்டம் நாளுக்கு எவ்வளவு சேமிக்கும்?",
      intent: "schedule_plan",
    },
    {
      label: "முக்கிய ஹோல்டிங் வீண்",
      question: "இன்றைய முக்கிய ஃபர்னஸ் ஹோல்டிங் வீண் என்ன, பொறுப்பாளர் யார்?",
      intent: "lead_heat",
    },
    {
      label: "உண்மையான vs மாதிரி தரவு",
      question: "இதில் உண்மையான தரவு எது, மாதிரி தரவு எது, வரம்புகள் என்ன?",
      intent: "evidence_limits",
    },
    {
      label: "ஆலைக்கு அப்பாற்பட்ட கேள்வி",
      question: "நாளை கோயம்புத்தூரில் வானிலை மற்றும் மழை எப்படி இருக்கும்?",
      intent: "unsupported",
    },
  ],
};
