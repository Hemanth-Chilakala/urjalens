/** English, Tamil, Tanglish and Hindi advisory messages and a strict allowlist
 * parser for the simulated supervisor's reply. Advisories are advice only: no
 * message here, and no code in the lab, commands any equipment. */
import { PREDICTION, SHIFT_END, hhmm, type Advisory, type Decision, type Lang, type SupervisorResponse } from "./model.ts";

const grp = (v: number) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(v));

/** "from_now": "after 10 minutes" may count from now or from the planned start, so it is asked as a button. */
export type UnclearReason = "out_of_range" | "from_now" | "ready_when";

export type Parsed =
  | { decision: Exclude<Decision, "noreply">; minutes?: number; reason?: "cannot_wait" }
  | { decision: "unclear"; reason?: UnclearReason; minMinutes?: number; maxMinutes?: number; minutes?: number };

/** One validated decision shared by the phone ack, relay, engine, history and result. */
export interface ValidatedDecision {
  decision: Exclude<Decision, "noreply">;
  minutes?: number;
  startAt?: number;
  reason?: "cannot_wait";
  summary: Record<Lang, string>;
}

const TAMIL_DIGITS = "௦௧௨௩௪௫௬௭௮௯";
const HINDI_DIGITS = "०१२३४५६७८९";

export function normaliseReply(text: string) {
  let s = text.normalize("NFC").toLowerCase().trim();
  s = s.replace(/[௦-௯]/g, (c) => String(TAMIL_DIGITS.indexOf(c)));
  s = s.replace(/[०-९]/g, (c) => String(HINDI_DIGITS.indexOf(c)));
  // The nukta dot is typed inconsistently, so matching ignores it.
  s = s.replace(/\u093c/g, "");
  s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014\u2212]/g, "-");
  return s.replace(/\s+/g, " ");
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matchPhrases(padded: string, phrases: string[]): { text: string; hit: boolean } {
  let out = padded;
  let hit = false;
  for (const p of [...phrases].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(?<=\\s)${escapeRe(p)}(?=\\s)`, "g");
    if (re.test(out)) {
      hit = true;
      out = out.replace(re, " ");
    }
  }
  return { text: out, hit };
}

const CANNOT_WAIT_PHRASES = [
  // English
  "furnace can't wait", "furnace cannot wait", "furnace can not wait",
  "can't wait", "cannot wait", "can not wait",
  "can't idle", "cannot idle", "can not idle",
  "not cleared to wait", "not cleared to idle",
  "not safe to wait", "not safe to idle",
  "not ready to wait", "not ready to idle",
  "not empty", "not hot",
  // Tamil
  "உலை காத்திருக்க முடியாது", "காத்திருக்க முடியாது", "உலை நிற்க முடியாது", "காத்திருக்க அனுமதி இல்லை",
  // Tanglish
  "ulai kathirukka mudiyathu", "ulai kaathirukka mudiyathu", "ulai kathiruka mudiyathu",
  "ulai wait panna mudiyathu", "ulai wait panna mudiyadhu",
  "furnace wait panna mudiyathu", "furnace wait panna mudiyadhu",
  "kathirukka mudiyathu", "kaathirukka mudiyathu", "kathiruka mudiyathu",
  "kathirukka mudiyadhu", "kaathirukka mudiyadhu", "kathiruka mudiyadhu",
  "wait panna mudiyathu", "wait panna mudiyadhu", "wait panna mudiyaadhu",
  "idle panna mudiyathu", "idle panna mudiyadhu",
  // Hindi (nukta-stripped)
  "भट्ठी रुक नहीं सकती", "भट्टी रुक नहीं सकती", "रुक नहीं सकती", "रुक नहीं सकता",
  "इंतजार नहीं", "रोक नहीं सकते",
];

/** Friendly, but built on "no". One missing comma turns it into a refusal, so it always asks again. */
const NO_PROBLEM_PHRASES = [
  "no problem", "no issue", "no issues", "no worries",
  "பிரச்சனை இல்லை", "பிரச்சினை இல்லை",
  "prachana illa", "prachanai illa", "problem illa",
  "कोई बात नहीं", "कोई दिक्कत नहीं", "कोई समस्या नहीं",
];

const HESITATION_PHRASES = [
  "don't know", "do not know", "not sure", "not certain",
  "maybe", "perhaps", "might", "possibly", "probably",
  "let me check", "need to check", "will check", "unsure", "confused",
  "wait a moment", "wait a sec", "hold on", "hmm", "uh", "um", "idk", "tbd",
  "தெரியவில்லை", "தெரியாது", "பார்க்கலாம்", "சந்தேகம்", "அப்புறம்", "கேட்டுச் சொல்கிறேன்", "ஒருவேளை",
  "theriyala", "theriyadhu", "theriyathu", "paarkalam", "parkalam", "paakalam",
  "apram", "appuram", "doubt", "ketu solren", "konjam irunga", "irunga",
  "पता नहीं", "मालूम नहीं", "शायद", "देखते हैं", "पूछ कर बताते", "बाद में", "सोचते हैं",
];

const OVERTIME_PHRASES = [
  "over time", "overtime", "ot",
  "ஓவர்டைம்", "கூடுதல் நேரம்",
  "kooduthal neram",
  "ओवरटाइम",
];

const REJECT_PHRASES = [
  // English
  "don't delay", "do not delay", "don't wait", "do not wait",
  "don't stop", "do not stop", "don't hold", "do not hold",
  "don't adopt", "do not adopt", "don't do it", "do not do it",
  "don't do", "do not do", "don't", "do not",
  "no delay", "no wait", "no waiting", "no change", "no need",
  "not now", "not needed", "not ok", "not okay", "not fine", "not approved", "not accepted",
  "start as planned", "start on time", "start immediately", "start now",
  "keep the current plan", "keep current plan", "keep the old plan", "keep old plan",
  "keep existing plan", "keep plan",
  "skip it", "skip", "reject", "rejected", "decline", "declined",
  "cancel", "cancelled", "canceled", "refuse", "refused",
  "won't", "will not", "can't", "cannot", "can not", "never", "nope", "no", "not",
  // Tamil
  "திட்டப்படி தொடங்கு", "இப்போது தொடங்கு", "இப்போதே தொடங்கு", "பழைய திட்டம்",
  "தாமதிக்க வேண்டாம்", "காத்திருக்க வேண்டாம்", "தேவை இல்லை", "தேவையில்லை", "மாற்றம் இல்லை",
  "இப்போது முடியாது", "வேண்டாம்", "வேணாம்", "இல்லை", "முடியாது", "நிராகரிக்கிறேன்", "ரத்து",
  // Tanglish
  "delay panna venda", "delay panna vendam", "delay panna vendaam", "delay panna venaam", "delay panna venam",
  "wait panna venda", "wait panna vendam", "wait panna vendaam", "wait panna venaam", "wait panna venam",
  "delay venda", "delay vendam", "delay vendaam", "delay venaam", "delay venam",
  "wait venda", "wait vendam", "wait vendaam", "wait venaam", "wait venam",
  "thamadham venda", "thamadham vendam", "thamadha venda",
  "ippo start pannunga", "ippove start pannunga", "udane start pannunga",
  "ippo start", "ippove start", "thittappadi thodangu", "pazhaya thittam",
  "thevai illa", "theva illa",
  "vendaam", "vendam", "venda", "venaam", "venam", "vena",
  "illai", "illa", "mudiyathu", "mudiyadhu", "mudiyaadhu", "maaten", "maatren", "koodathu", "koodadhu",
  // Hindi (nukta-stripped)
  "तय समय पर शुरू करो", "तय समय पर शुरू", "अभी शुरू करो", "अभी शुरू",
  "अभी चालू करो", "अभी चालू", "पुराना प्लान", "मौजूदा प्लान", "पहले जैसा",
  "देर मत करो", "देरी मत करो", "देर मत", "देरी मत",
  "मत करो", "मत रुको", "मत बदलो", "मत",
  "नहीं चाहिए", "जरूरत नहीं", "बदलाव नहीं", "अभी नहीं",
  "रद्द", "नहीं", "नही", "ना", "मना", "इंकार", "नकार",
  "nahi", "nahin", "mat karo",
];

const ACCEPT_PHRASES = [
  // English
  "yes", "yeah", "yep", "yup", "ok", "okay", "okey", "sure", "done",
  "accept", "accepted", "approve", "approved", "adopt", "adopted", "allow",
  "go ahead", "will do", "doing it", "will delay", "delay it", "please delay", "will wait", "please wait", "haan ji", "ji haan", "haan",
  "agree", "agreed", "fine", "alright", "all right", "sounds good", "good",
  "confirmed", "confirm",
  // Tamil
  "ஆம்", "ஆமாம்", "மிகவும் சரி", "சரிதான்", "சரி",
  "செய்கிறேன்", "செய்கிறோம்", "ஓகே", "ஒப்புக்கொள்கிறேன்",
  "தாமதிக்கிறேன்", "தாமதிக்கலாம்", "புதிய திட்டம்",
  // Tanglish
  "aamaa", "aama", "aam", "sari pa", "seri pa", "sari", "seri",
  "delay pannunga", "delay pannalam", "wait pannunga", "wait pannalam",
  "pannunga", "pannalam", "thamadhi", "thamadhikkiren", "thamathikkiren",
  "thamadhikkalam", "thamadhippom", "pudhusa thittam", "puthiya thittam",
  // Hindi (nukta-stripped)
  "जी हां", "जी हाँ", "हाँ", "हां", "ठीक है", "ठीक",
  "मंजूर", "स्वीकार", "करते हैं", "करेंगे", "कर दो", "करो",
  "ओके", "नया प्लान", "अच्छा", "सही है", "बढिया",
];

/** "I have read it" is not "I agree". Only a message that asks for nothing takes it as an answer. */
const NOTED_PHRASES = ["noted"];

const NEUTRAL_WORDS = new Set([
  "please", "pls", "plz", "sir", "ji", "thanks", "thank", "you",
  "ஜி", "அய்யா", "சார்", "நன்றி", "தயவுசெய்து",
  "जी", "सर", "धन्यवाद", "शुक्रिया", "कृपया",
]);

const DURATION_WORDS = new Set([
  "only", "just", "about", "around", "delay", "by", "for", "wait", "hold", "back",
  "after", "in", "make", "it", "late", "later", "minutes", "minute", "mins", "min", "m",
  "power", "on", "power-on", "furnace", "start", "a", "the", "to", "will", "i", "we",
  "மட்டும்", "சுமார்", "தாமதி", "தாமதிக்கவும்", "தாமதிக்க", "நிமிடம்", "நிமிடங்கள்", "நிமிஷம்", "நிமிட",
  "nimisham", "nimidam", "mattum", "podhum", "pannunga", "pannu", "pannalam", "thamadhi", "ulai",
  "सिर्फ", "केवल", "लगभग", "मिनट", "देर", "देरी", "रुक", "रुककर", "भट्ठी", "भट्टी", "शुरू", "करो",
  "से", "को", "के", "लिए", "बस", "ही",
]);

const ACCEPT_WORDS = new Set([
  "will", "do", "doing", "it", "this", "that", "the", "new", "plan", "adopt",
  "delay", "furnace", "start", "later", "late", "hold", "back", "we", "i", "am", "are",
  "to", "for", "of", "on", "a", "is", "let", "us", "go", "ahead", "wait",
  "உலை", "புதிய", "திட்டம்", "பண்ணுங்க", "ulai", "भट्ठी", "भट्टी", "नया", "प्लान", "देर", "से", "शुरू", "है",
]);

const REJECT_WORDS = new Set([
  "this", "that", "it", "now", "right", "as", "planned", "current", "old", "plan",
  "furnace", "ulai", "பழைய", "திட்டம்", "உலை", "भट्ठी", "भट्टी", "प्लान", "अभी", "तुरंत",
  "we", "i", "am", "are", "is", "to", "on", "the", "a", "of", "today", "time", "start",
]);

const YES = [
  "yes", "yeah", "yep", "yup", "ok", "okay", "okey", "sure", "accept", "accepted", "approve", "approved",
  "agree", "agreed", "confirmed", "haan", "haan ji", "ji haan", "i approve", "we approve", "i accept", "we accept",
  "i agree", "we agree", "i confirm", "we confirm",
  "ஆம்", "ஆமாம்", "சரி", "சரிதான்", "மிகவும் சரி", "ஓகே", "ஒப்புக்கொள்கிறேன்",
  "aamaa", "aama", "aam", "sari", "seri", "sari pa", "seri pa",
  "हाँ", "हां", "जी हाँ", "जी हां", "ठीक है", "ठीक", "ओके", "मंजूर", "स्वीकार", "सही है",
];
const POLITE = [...[...NEUTRAL_WORDS].filter((w) => w !== "you" && w !== "thank"), "thank you", "sir ji"];
/** Orders to say yes. On their own they answer the question; with a "please" or a "sir" they ask somebody else to. */
const SAY_YES = ["accept", "approve", "allow", "adopt", "स्वीकार", "मंजूर"];
/** "Please OK it" asks somebody else to say yes, whatever the word for yes. */
const PLEASE = ["please", "pls", "plz", "தயவுசெய்து", "कृपया"];
/** "Late by 15 minutes" may only report that the heat is late. These turn it into an instruction. */
const LATE = ["late", "தாமதம்", "देर", "देरी"];
const LATE_IS_AN_ORDER = ["start", "make it", "delay", "wait", "hold", "pannunga", "pannalam", "करो", "शुरू"];
/** "Please wait" may only ask for time to think, so it needs a yes beside it. */
const HANG_ON = ["please wait", "wait pannunga"];
/** What the supervisor may say they will do, for each kind of message. */
const WILL_DO: Record<Advisory["kind"], string[]> = {
  prestart_hold: [
    "will delay", "we will delay", "i will delay", "will wait", "we will wait", "i will wait", "please delay", "please wait",
    "delay it", "yes delay", "yes delay it", "yes wait", "ok delay", "ok delay it", "ok wait", "start later", "will start later",
    "தாமதிக்கிறேன்", "தாமதிக்கலாம்", "காத்திருக்கிறேன்", "delay pannunga", "delay pannalam", "wait pannunga", "wait pannalam",
    "thamadhikkiren", "thamathikkiren", "thamadhikkalam", "thamadhippom",
    "देर से शुरू करेंगे", "देर से शुरू करो", "देर करो", "रुकेंगे",
  ],
  replan: ["", "i ", "we "].flatMap((who) =>
    ["adopt", "adopt it", "adopt plan", "adopt the plan", "adopt new plan", "adopt the new plan"].map((x) => who + x),
  ).concat(["புதிய திட்டம்", "pudhusa thittam", "puthiya thittam", "नया प्लान"]),
  compressor_idle: [], air_leak: [], meter_loss: [],
  solar_dip: ["noted"],
};
const DOING_IT = [
  "will do", "will do it", "we will do it", "i will do it", "doing it", "done", "go ahead",
  "செய்கிறேன்", "செய்கிறோம்", "pannunga", "pannalam",
  "करते हैं", "करेंगे", "कर दो", "करो",
];

/*
 * Overtime only on a complete approval in one of these orders, the three quick replies among them.
 * "OT OK, sir" and its Tamil and Hindi twins may ask somebody else to approve, so they ask again.
 */
const OVERTIME_OK = (() => {
  const ot = "(?:overtime|over time|ot|ஓவர்டைம்|கூடுதல் நேரம்|ओवरटाइम)";
  const ok = "(?:ok|okay|okey|ஓகே|சரி|sari|seri|ओके|ठीक है)";
  const core = [
    `(?:(?:i|we) )?approve (?:the )?${ot}`,
    `allow (?:the )?${ot}`,
    `${ot} (?:is )?approved`,
    `${ot} मंजूर(?: है)?`,
    `${ot} ${ok}`,
    `${ok} ${ot}`,
  ].join("|");
  const yes = "(?:yes|yeah|yep|haan|aama|aamaa|ஆம்|ஆமாம்|हाँ|हां|जी हाँ|जी हां)(?: (?:sir|ji|சார்|जी))?";
  return new RegExp(`^(?:${core}|${yes} (?:${core}|${ot})(?: (?:please|pls))?)$`);
})();

const alternatives = (list: string[]) => [...new Set(list)].sort((a, b) => b.length - a.length).map(escapeRe).join("|");
const NEUTRAL = alternatives(POLITE);
const YES_WORD = alternatives([...YES, ...SAY_YES, "confirm"]);

const plain = (s: string) => ` ${s.replace(/[,.!।]+/g, " ").replace(/\s+/g, " ").trim()} `;
/** True when the whole text is made of these phrases and nothing else. */
function madeOf(text: string, phrases: string[]) {
  return new RegExp(`^ (?:(?:${alternatives(phrases)}) )+$`).test(text);
}
const has = (text: string, phrases: string[]) => phrases.some((p) => text.includes(` ${p} `));

/**
 * The gate in front of every reply that changes something: the whole reply has to be on
 * these short lists. `isPlainRefusal` does the same for a "no".
 */
function isPlainApproval(text: string, kind: Advisory["kind"], decision: Decision, heat?: number) {
  const s = normaliseReply(text);
  // Any other symbol may carry meaning that these lists cannot see.
  if (/[^\p{L}\p{M}\p{N}\s,.!।'#]/u.test(s) || /(?:^|\s)[,.!।']/.test(s)) return false;
  let refs = 0;
  let work = plain(s.replace(/(^|\s)(?:heat|ஹீட்|हीट)\s*#?\s*(\d+)(?=[\s,.!।]|$)/g, (_m, gap: string, n: string) => {
    refs += Number(n) === heat ? 1 : 2;
    return `${gap} `;
  }));
  if (refs > 1) return false;
  const own = work.replace(/ (?:i|we) (?=(?:accept|approve) )/g, " own-");
  if (has(own, SAY_YES) && (refs > 0 || decision === "modify" || has(work, POLITE))) return false;
  if (new RegExp(` (?:${PLEASE.join("|")}) (?:(?:${NEUTRAL}) )*(?:${YES_WORD}) `).test(work)) return false;
  if (has(work, HANG_ON) && !has(work, YES)) return false;
  if (/ will (?:i|we|you) /.test(work)) return false; // a question typed without its mark
  if (decision === "modify") {
    const m = work.match(/^(\D*)(\d+)(\D*)$/);
    if (!m) return false;
    // A number on its own answers the question. Beside any other word it needs its unit, or "delay by" right before it:
    // the 9 in "after 9" is a clock, and the 2 in "furnace 2 late" is a furnace.
    const [before, after] = [` ${m[1].trim()} `, ` ${m[3].trim()} `].map((x) => x.replace(/\s+/g, " "));
    if (!before.trim() && !after.trim()) return refs === 0;
    const unit = has(after, [...MINUTE_UNITS]);
    if (!unit && !(/(?:^| )(?:delay|wait|hold)(?: it)?(?: (?:by|for|only|just|about|around))* $/.test(before) && (!after.trim() || madeOf(after, POLITE)))) return false;
    if (has(before + after, ["start", "शुरू"]) && !(unit && has(before + after, LATER))) return false;
    if (has(before + after, LATE) && !has(before + after, LATE_IS_AN_ORDER)) return false;
    const words = [...YES, ...POLITE, ...LATER, ...MINUTE_UNITS, ...AROUND];
    return (!before.trim() || madeOf(before, words)) && (!after.trim() || madeOf(after, words));
  }
  if (/\d/.test(work)) return false;
  // Overtime costs money and people's evenings. "Please ..." asks for it, and "OK overtime, sir" may do the same. A reply that opens with a yes is an answer.
  if (decision === "overtime" && !/^ (?:yes|yeah|yep|yup|haan|aama|aamaa|ஆம்|ஆமாம்|हाँ|हां) /.test(work) && (has(work, PLEASE) || (has(work, ["sir", "ji", "சார்", "ஜி", "जी"]) && has(work, ["ok", "okay", "okey", "ஓகே", "ओके"])))) return false;
  if (decision === "overtime") return OVERTIME_OK.test(work.trim());
  const actions = [...WILL_DO[kind], ...(kind === "prestart_hold" || kind === "replan" ? [] : DOING_IT)];
  return madeOf(work, [...YES, ...POLITE, ...actions]) && has(work, [...YES, ...actions]);
}

const LATER = [
  "delay", "wait", "hold", "late", "later", "after", "தாமதி", "தாமதிக்கவும்", "தாமதிக்க", "தாமதம்", "thamadhi",
  "देर", "देरी", "रुक", "रुककर",
];
const AROUND = [
  "only", "just", "about", "around", "by", "for", "make", "it", "will", "we", "i", "the", "start", "furnace",
  "மட்டும்", "சுமார்", "mattum", "podhum", "pannunga", "pannu", "pannalam",
  "सिर्फ", "केवल", "लगभग", "शुरू", "करो", "से", "के", "लिए", "बस", "ही",
];

const MINUTE_UNITS = new Set(["minutes", "minute", "mins", "min", "m", "nimisham", "nimidam", "நிமிடம்", "நிமிடங்கள்", "நிமிஷம்", "நிமிட", "मिनट"]);

/*
 * Whole replies the way people say them, for the pre-start question only. They are never
 * shared with overtime or a new plan, and "I'll switch on" alone matches nothing. Each
 * pattern must cover the whole reply; anything else goes to the strict reading below.
 */
const any = (words: string[]) => `(?:${alternatives(words)})`;
const SAID = {
  yes: any(["சரிங்க", "சரி", "ஆமாங்க", "ஆமா", "ஆமாம்", "ஆம்", "ஓகேங்க", "ஓகே", "saringa", "sari", "seri", "aamanga", "aama", "aamaa", "ok", "okay", "yes", "haan", "हाँ", "हां", "ठीक है"]),
  no: any(["வேணாம்", "வேணாங்க", "வேண்டாம்", "வேண்டாங்க", "இல்லை", "இல்ல", "இல்லைங்க", "இல்லங்க", "venam", "venaam", "vendam", "vendaam", "venda", "illa", "illai", "illanga", "no", "नहीं"]),
  sir: `(?: ${any(["சார்", "அண்ணா", "sir", "anna", "ji", "जी", "सर"])})?`,
  unit: any(["நிமிஷம்", "நிமிசம்", "நிமிடம்", "நிமிடங்கள்", "nimisham", "nimisam", "nimidam", "minutes", "minute", "mins", "min", "मिनट"]),
  // "after N minutes" and "in N minutes": from now, or from the planned start?
  after: any(["கழிச்சு", "கழிச்சி", "கழித்து", "kazhichu", "kalichu", "kazhichi", "kalichi", "बाद में", "बाद", "baad"]),
  within: any(["நிமிஷத்துல", "நிமிடத்தில்", "நிமிடத்துல", "nimishathula", "nimishathil"]),
  switchOn: any([
    "ஆன் பண்றேன்", "ஆன் பண்ணுறேன்", "ஆன் பண்றோம்", "ஆன் பண்ணுங்க", "ஆன் செய்கிறேன்", "போடுறேன்", "போடறேன்", "போடுறோம்", "போடுங்க",
    "ஸ்டார்ட் பண்றேன்", "ஸ்டார்ட் பண்ணுங்க", "தொடங்குகிறேன்", "தொடங்குறோம்", "ஆரம்பிக்கிறோம்", "ஆரம்பிக்கிறேன்", "ஆரம்பிப்போம்",
    "on panren", "on panrom", "on pannuren", "on pannunga", "poduren", "podren", "podunga", "start panren", "start pannunga",
    "start panrom", "start pannrom", "start pannuvom", "aarambikkirom",
    "चालू करेंगे", "चालू करूंगा", "चालू करूँगा", "चालू करो", "चालू कर दो", "शुरू करेंगे", "शुरू करूंगा", "शुरू करूँगा", "शुरू करो",
    "switch on", "start",
  ]),
  // Put it on later, put it back: an instruction to delay, counted from the plan.
  later: any([
    "லேட்டா போடுங்க", "லேட்டா போடுறேன்", "லேட்டா ஆன் பண்ணுங்க", "லேட்டா ஆன் பண்றேன்", "தள்ளி போடுங்க", "தள்ளிப் போடுங்க",
    "தள்ளி போடுறேன்", "தள்ளிப் போடுறேன்", "தாமதமா போடுங்க", "தாமதமா போடுறேன்", "தாமதிக்கிறேன்", "தாமதிக்கலாம்",
    "late ah podunga", "late ah poduren", "thalli podunga", "thalli poduren",
    // "We will wait": a delay counted from the plan.
    "wait pannrom", "wait panrom", "wait pannuvom", "wait panren", "wait pannren", "wait pannuren",
    "வெயிட் பண்றோம்", "வெயிட் பண்றேன்", "காத்திருக்கிறோம்", "காத்திருக்கிறேன்", "காத்திருப்போம்",
  ]),
  // Said in passing before a refusal: "no sir, metal ready, start now".
  ready: "(?:(?:metal|ulogam|உலோகம்|மெட்டல்) (?:ready|ரெடி)(?: (?:aachu|ஆச்சு))? )?",
  now: any(["இப்பவே", "இப்போவே", "இப்போதே", "இப்ப", "இப்போ", "இப்போது", "ippave", "ippove", "ippa", "ippo"]),
};
const N = "(\\d{1,3})";
const YES_FIRST = `(?:${SAID.yes}${SAID.sir} )?`;
const SPOKEN: [RegExp, "from_now" | "modify" | "accept" | "reject"][] = [
  [new RegExp(`^${YES_FIRST}${N} ?${SAID.unit} ${SAID.after}(?: ${SAID.switchOn})?${SAID.sir}$`), "from_now"],
  [new RegExp(`^${YES_FIRST}${N} ?${SAID.within}(?: ${SAID.switchOn})?${SAID.sir}$`), "from_now"],
  [new RegExp(`^${YES_FIRST}(?:start )?(?:in|after) ${N} ?${SAID.unit}(?: ${SAID.switchOn})?${SAID.sir}$`), "from_now"],
  [new RegExp(`^${YES_FIRST}${N} ?${SAID.unit}(?: ${SAID.later})?${SAID.sir}$`), "modify"],
  [new RegExp(`^${SAID.yes}(?: ${SAID.later})?${SAID.sir}$`), "accept"],
  [new RegExp(`^(?:${SAID.no}${SAID.sir} )?${SAID.ready}${SAID.now} ${SAID.switchOn}${SAID.sir}$`), "reject"],
  [new RegExp(`^(?:${any(["தாமதம்", "டிலே", "லேட்", "delay", "late"])} )?${SAID.no}${SAID.sir}$`), "reject"],
];

/*
 * A number counts as a delay from the plan only in an explicit duration or delay construction.
 * A word for "after", "in", "from" or "later" may count from now, so it is asked as a button when
 * the whole reply is one of the shapes below, and asked again otherwise. Polite words, "I will" and
 * the right heat number never change which it is.
 */
const POLITE_EDGE = ["please", "pls", "plz", "sir", "ji", "thanks", "thank you", "சார்", "ஜி", "தயவுசெய்து", "நன்றி", "जी", "सर", "कृपया", "धन्यवाद", "शुक्रिया"];
const OPENERS = [...YES, ...POLITE_EDGE, "i will", "we will", "i'll", "we'll", "will"];
const RELATIVE = /(?:^| )(?:after|in|from|later|then|since|baad|बाद|से|kazhichu|kalichu|kazhichi|kalichi|கழிச்சு|கழிச்சி|கழித்து|பிறகு|அப்புறம்|apram|appuram|நிமிஷத்துல|நிமிடத்தில்|நிமிடத்துல|nimishathula|nimishathil)(?= |$)/;
const UNIT = "(?:minutes|minute|mins|min|m|nimisham|nimidam|நிமிடம்|நிமிடங்கள்|நிமிஷம்|நிமிட|मिनट)";
const DELAY_SHAPES = [
  `(?:(?:only|just|about|around|सिर्फ|केवल|लगभग|बस|சுமார்) )?N(?: ${UNIT})?(?: (?:only|மட்டும்|mattum|podhum|ही|बस))?`,
  `(?:delay|wait|hold)(?: it)?(?: (?:by|for))?(?: (?:only|just|about|around))? N(?: ${UNIT})?`,
  `(?:start|start it|make it) N ${UNIT} late`,
  `N ${UNIT} (?:தாமதிக்கவும்|தாமதி|தாமதம் பண்ணுங்க|thamadhi|delay pannunga|wait pannunga)`,
  `N ${UNIT} (?:देर|देरी)(?: (?:करो|करें|शुरू करो))?`,
  `N ${UNIT} (?:रुको|रुकें|रुककर शुरू करो)`,
].map((x) => x.replace("N", "\\d{1,3}"));
const FROM_NOW_SHAPES = [
  `(?:start |start it |switch on )?(?:in|after) N ${UNIT}(?: (?:start|switch on))?`,
  `(?:start )?N ${UNIT} later`,
  `N ${UNIT} (?:बाद में|बाद|baad|kazhichu|kalichu|கழிச்சு|கழித்து)`,
].map((x) => x.replace("N", "\\d{1,3}"));
const whole = (shapes: string[]) => new RegExp(`^(?:${shapes.join("|")})$`);
const [DELAY_RE, FROM_NOW_RE] = [whole(DELAY_SHAPES), whole(FROM_NOW_SHAPES)];

function delayShape(text: string, heat?: number): "modify" | "from_now" | "unclear" {
  let other = false;
  let w = normaliseReply(text)
    .replace(/(^|\s)(?:heat|ஹீட்|हीट)\s*#?\s*(\d+)/g, (_m, gap: string, n: string) => {
      if (Number(n) !== heat) other = true;
      return `${gap} `;
    })
    .replace(/[,.!।]+/g, " ")
    .replace(/(\d)([a-z\u0b80-\u0bff\u0900-\u097f])/g, "$1 $2")
    .replace(/देर से/g, "देर")
    .replace(/\s+/g, " ")
    .trim();
  if (other) return "unclear";
  const edge = alternatives(OPENERS);
  const tail = alternatives(POLITE_EDGE);
  for (let before = ""; before !== w; ) {
    before = w;
    w = w.replace(new RegExp(`^(?:${edge}) `), "").replace(new RegExp(` (?:${tail})$`), "");
  }
  if (RELATIVE.test(w)) return FROM_NOW_RE.test(w) ? "from_now" : "unclear";
  return DELAY_RE.test(w) ? "modify" : "unclear";
}

const WHEN = /(?:^|[\s,.?!])(?:எப்ப|எப்போ|எப்போது|எப்பொழுது|eppo|eppa|when|kab|कब)(?=$|[\s,.?!])/;
const MOULD = /(?:மோல்டு|மோல்ட்|மோல்டுகள்|அச்சு|அச்சுகள்|mould|mold|moulds|molds|सांचे|साँचे|सांचा|sanche|saanche)/;
function asksWhenReady(text: string) {
  const s = normaliseReply(text);
  return WHEN.test(s) && MOULD.test(s);
}

/** Parts of an hour as people say them, turned into minutes before any reading. */
const FRACTIONS: [string[], number][] = [
  [["முக்கால் மணி நேரம்", "முக்கால் மணி", "mukkaal mani neram", "mukkaal mani", "mukkal mani", "three quarters of an hour",
    "पौने घंटे", "पौना घंटा", "पौन घंटा", "paune ghante", "pauna ghanta"], 45],
  [["அரை மணி நேரம்", "அரை மணி", "arai mani neram", "arai mani", "half an hour", "half hour",
    "आधा घंटा", "आधे घंटे", "aadha ghanta", "adha ghanta", "aadhe ghante"], 30],
  [["கால் மணி நேரம்", "கால் மணி", "kaal mani neram", "kaal mani", "quarter of an hour", "a quarter hour", "quarter hour", "पाव घंटा"], 15],
  [["ஒன்றரை மணி நேரம்", "डेढ घंटा", "डेढ घंटे", "dedh ghanta"], 90],
  [["सवा घंटा", "सवा घंटे", "sawa ghanta", "sava ghanta"], 75],
];
function spokenFractions(text: string) {
  let s = normaliseReply(text);
  for (const [words, n] of FRACTIONS) s = s.replace(new RegExp(`(?<=^|[\\s,.!।])(?:${alternatives(words)})(?=$|[\\s,.!।?])`, "g"), `${n} min`);
  return s;
}

function spokenHold(text: string, cap: number): Parsed | null {
  const s = normaliseReply(text);
  // Punctuation only right after a word, as in "சரிங்க, 10": never leading, never between digits.
  if (/[^\p{L}\p{M}\p{N}\s,.!।]/u.test(s) || /(?:^|\s)[,.!।]/.test(s) || /\d[,.!।]/.test(s)) return null;
  const words = s.replace(/[,.!।]+/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, what] of SPOKEN) {
    const m = words.match(re);
    if (!m) continue;
    if (what === "accept" || what === "reject") return { decision: what };
    const minutes = Number(m[1]);
    if (minutes > cap) return { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: cap, minutes };
    if (what === "modify") return { decision: "modify", minutes };
    return minutes > 0 ? { decision: "unclear", reason: "from_now", minutes } : { decision: "unclear" };
  }
  return null;
}

/*
 * A "no" is read the same way as a "yes": the whole reply has to be one known refusal for THIS
 * question, with polite and address words and a "no" in front. Looking for refusal words inside
 * a sentence turned "don't start now" into "start as planned", so a refusal word that is negated,
 * questioned or meant for another question now asks again. The safety refusals ("furnace can't
 * wait") are read in `readReply`, as before.
 */
const NO_WORDS = [
  "no", "nope", "nah",
  "இல்லை", "இல்ல", "இல்லைங்க", "இல்லங்க", "வேண்டாம்", "வேணாம்", "வேண்டாங்க", "வேணாங்க",
  "illa", "illai", "illanga", "illainga", "venda", "vendam", "vendaam", "venaam", "venam", "vena",
  "नहीं", "नही", "ना", "nahi", "nahin", "nai",
];
const ADDRESS = [
  ...POLITE, "anna", "அண்ணா", "அண்ணே", "annae", "ayya", "pa", "bhai", "bhaiya", "भाई", "भैया", "saab", "sahab", "साहब", "madam", "boss",
];
const NOT_NOW = "(?: (?:today|இன்று|இன்னைக்கு|innaiku|innikku|आज|aaj))?";
const VENDAM = any(["வேண்டாம்", "வேணாம்", "வேண்டாங்க", "வேணாங்க"]);
const VENDAM_EN = any(["venda", "vendam", "vendaam", "venaam", "venam", "vena", "vendaanga", "venaanga"]);
const MUDIYATHU = any(["mudiyathu", "mudiyadhu", "mudiyaadhu"]);
const IT = "(?: (?:it|the furnace|furnace|the heat|heat))?";
const NO_OT = `(?:no ${any(["overtime", "over time", "ot"])}|${any(["overtime", "over time", "ot", "ஓவர்டைம்", "கூடுதல் நேரம்", "ओवरटाइम"])} ${any(["வேண்டாம்", "வேணாம்", "venda", "vendam", "vendaam", "venam", "venaam", "नहीं चाहिए", "नहीं", "मत करो", "nahi", "nahin"])})`;
const KEEP_PLAN = [
  `(?:(?:keep|stay with|stick with|stick to|continue with|go with|use) )?(?:the )?(?:current|old|existing|present|same|original) plan`,
  "no change", "no changes",
  `(?:பழைய|தற்போதைய|இப்போதைய|இப்போ உள்ள) (?:திட்டம்|திட்டமே)(?: போதும்| தொடரட்டும்)?`,
  `(?:pazhaya|palaya|pazaya) (?:thittam|thittame|plan)(?: podhum| pothum)?`,
  `(?:पुराना|पुराने|मौजूदा|पहले वाला|पुराना वाला) प्लान(?: ही)?(?: रखो| रखें| चलाओ| चलेगा| चलने दो)?`,
  "पहले जैसा(?: ही)?",
  `(?:purana|purane|maujooda|pehle wala) plan(?: hi)?(?: rakho| chalega)?`,
].join("|");
const REFUSE: Partial<Record<Advisory["kind"], string>> = {
  // A pre-start hold: "do not delay", or a plain order to start as planned.
  prestart_hold: [
    `(?:do not|don't|dont) (?:delay|wait|hold)${IT}`,
    "no (?:delay|delays|waiting|holding)(?: needed| required)?",
    `no need to (?:delay|wait|hold)${IT}`,
    `(?:start|switch on|power on)${IT} (?:as planned|as per plan|as per the plan|on time|now|right now|immediately|right away|at once)`,
    "as planned", "on time",
    `திட்டப்படி (?:தொடங்கு|தொடங்குங்கள்|தொடங்குங்க|ஆரம்பி|ஆரம்பிங்க|ஆன் பண்ணுங்க|போடுங்க)`,
    `(?:இப்போதே|இப்போது|இப்பவே|இப்போவே|இப்போ|இப்ப|உடனே) (?:தொடங்கு|தொடங்குங்கள்|தொடங்குங்க|ஆரம்பி|ஆரம்பிங்க)`,
    `(?:தாமதிக்க|தாமதம் செய்ய|காத்திருக்க) ${VENDAM}`,
    `(?:தாமதம்|லேட்|டிலே) ${VENDAM}`,
    `(?:delay|wait|late|thamadham|thamadha|thamadhikka|kathirukka|kaathirukka) (?:panna )?${VENDAM_EN}`,
    `(?:ippo|ippove|ippave|ippa|udane|udanae) (?:start|on) (?:pannunga|pannu|panrom|panren|pannuren)`,
    `(?:thittappadi|plan padi|time ku) (?:thodangu|start pannunga|on pannunga)`,
    `(?:तय समय पर|समय पर|अभी|अभी ही|तुरंत|फौरन) (?:शुरू|चालू)(?: करो| करें| कीजिए| करिए| कर दो)`,
    "तय समय पर (?:शुरू|चालू)",
    `(?:देर|देरी|इंतजार) (?:मत करो|मत करें|मत कीजिए|न करें|न करो|नहीं करनी|नहीं करना|नहीं)`,
    "मत रुको|रुको मत|मत रुकें|मत रोको|रोको मत",
    `(?:der|deri|intezaar|intezar) (?:mat karo|mat karna|na karo|nahi|nahin)`,
    `(?:abhi|turant|time par|samay par) (?:shuru|chalu|start) (?:karo|kar do|karein|karen)`,
    "mat ruko|ruko mat",
  ].map((x) => `(?:${x})${NOT_NOW}`).join("|"),
  // A new plan: keep the current one. Declining overtime alone leaves two plans open, so it is not enough.
  replan: `(?:${NO_OT}(?: ,)* )?(?:${KEEP_PLAN})${NOT_NOW}(?:(?: ,)* ${NO_OT})?`,
  compressor_idle: "", air_leak: "", meter_loss: "",
};
// An inspection, a standby check or a manual reading: "not now", never "no delay" or "start now".
REFUSE.compressor_idle = REFUSE.air_leak = REFUSE.meter_loss = [
  "not now", "not today", "not right now", "not possible(?: now| today)?", "no time(?: now| today)?",
  "(?:can't|cannot|can not|won't|will not) do it(?: now| today)?", "(?:don't|do not|dont) do it(?: now| today)?", "skip it(?: today| now)?", "skip",
  `(?:இப்போது|இப்போ|இப்ப|இன்று|இன்னைக்கு) (?:முடியாது|${VENDAM})`, "முடியாது", `செய்ய (?:முடியாது|${VENDAM})`,
  `(?:ippo|ippa|ippodhu|innaiku) (?:${MUDIYATHU}|${VENDAM_EN})`, MUDIYATHU, `panna (?:${MUDIYATHU}|${VENDAM_EN})`,
  "(?:अभी|आज) नहीं(?: हो सकता| होगा)?", "मत करो|मत करें|नहीं करना|नहीं कर सकते|नहीं होगा",
  "(?:abhi|aaj) (?:nahi|nahin)", "mat karo",
].join("|");

/** With no pause after it, "no start now" or "no current plan" may rule out the very thing it names. */
const AMBIGUOUS_NO =
  / (?:no|nope|nah) (?:(?:the|my|our|it|this|that|furnace|heat) )*(?:start|switch|power|on|as|now|ippo|ippa|ippove|ippave|udane|abhi|turant|today|time|right|skip|current|old|existing|present|same|original|plan|planned|pazhaya|palaya|pazaya|purana|purane|maujooda|pehle|no (?:delay|delays|waiting|holding))(?= )/;
/** English names for the plan and the start, after a "no" in any language: "nahi current plan", "venam start now". */
const RULED_OUT_NAMED = new RegExp(
  ` (?:${alternatives(NO_WORDS)}) (?:(?:the|my|our|this|that) )?(?:(?:heat|furnace) )?(?:(?:current|old|existing|present|same|original) plan|(?:start|switch on|power on)(?: (?:it|the (?:furnace|heat)|furnace|heat))? (?:as|on|now|right|immediately|at)|as planned|on time|no (?:delay|delays|waiting|holding))(?= )`,
);
/** "No heat 3", "heat 3 venam sir": the "no" may rule out the heat itself, unless it goes on to name the delay. Read with the polite words taken out. */
const HEAT_REF = "(?:heat|ஹீட்|हीट)\\s*#?\\s*\\d+";
const RULED_OUT_HEAT = new RegExp(` (?:(?:${alternatives(NO_WORDS)}) (?:the )?${HEAT_REF}|${HEAT_REF} (?:${alternatives(NO_WORDS)}))(?= )(?! (?:delay|delays|wait|waiting|hold|holding) )| ${HEAT_REF}(?: ,)+ (?:${alternatives(NO_WORDS)})(?: ,)* $`);
/** The same in the other languages: a bare "பழைய திட்டம்" after a "no" may be kept or ruled out. A verb, "ही" or "-ே" settles it. */
const RULED_OUT_PLAN = new RegExp(
  ` (?:${alternatives(NO_WORDS)}) (?:(?:பழைய|தற்போதைய|இப்போதைய|இப்போ உள்ள) திட்டம்|(?:pazhaya|palaya|pazaya) (?:thittam|plan)|(?:पुराना|पुराने|मौजूदा|पहले वाला|पुराना वाला) प्लान|(?:purana|purane|maujooda|pehle wala) plan)(?= )(?! (?:போதும்|தொடரட்டும்|podhum|pothum|hi|rakho|chalega|ही|रखो|रखें|चलाओ|चलेगा|चलने) )`,
);
/** "Illa ippo start", with no pause and no verb, may be "not starting now". */
const RULED_OUT_NOW = new RegExp(` (?:${alternatives(NO_WORDS)}) (?:(?:heat|furnace|ulai) )?(?:ippo|ippa|ippove|ippave|udane|udanae|abhi|turant|now) (?:start|on|chalu|shuru)(?= ,| $)`);
/** "Start illa", "अभी नहीं": the refusal comes after what it rules out. */
const RULED_OUT = new RegExp(` (?:start|now|today|time|plan|planned|thittam|திட்டம்|अभी|तुरंत|प्लान|आज) (?:${alternatives(NO_WORDS)})(?= )`);
/** The only things a "no" may be joined to beside a safety refusal: the delay itself. */
const DELAY_NAME = "(?:delay|delays|wait|waiting|hold|holding|late|தாமதம்|தாமதிக்க|காத்திருக்க|லேட்|டிலே|thamadham|thamadha|thamadhikka|kathirukka|kaathirukka|देर|देरी|इंतजार|der|deri|intezaar|intezar)";
const NO_DELAY = new RegExp(` (?:(?:${alternatives(NO_WORDS)}) (?:need to )?${DELAY_NAME}|${DELAY_NAME} (?:panna |செய்ய )?(?:${alternatives(NO_WORDS)}))(?= )`, "g");
const NO_JOINED = new RegExp(` (?:${alternatives(NO_WORDS)}) (?!,)(?!§)\\S|[^\\s,§] (?:${alternatives(NO_WORDS)})(?= )`);
/**
 * Beside "the furnace can't wait", a "no" may mean "do not start": "not hot, no heat 3 start".
 * So there it must stand alone, or name the delay, or lead straight into the safety words. Joined
 * to anything else, in any language, the reply asks again.
 */
function rulesOutStart(s: string) {
  if (RULED_OUT_HEAT.test(` ${s.replace(/[,;.!।:()-]+/g, " , ").replace(/\s+/g, " ").trim()} `.replace(new RegExp(` (?:${alternatives(ADDRESS)})(?= )`, "g"), ""))) return true;
  let w = ` ${s
    .replace(/(?<=[\p{L}\p{M}\p{N}])-(?=\p{L})/gu, " ")
    .replace(new RegExp(`(^|[\\s,;.!।])(${alternatives(NO_WORDS)})\\s*-[\\s-]*`, "g"), "$1$2 ")
    .replace(/[,;.!।:()-]+/g, " , ")
    .replace(/\s+/g, " ")
    .trim()} `;
  for (const p of [...CANNOT_WAIT_PHRASES].sort((x, y) => y.length - x.length)) w = w.split(` ${p} `).join(" § ");
  w = w.replace(new RegExp(` (?:${alternatives(ADDRESS)})(?= )`, "g"), "").replace(/ (?:i|we|it|the) §/g, " §").replace(NO_DELAY, " ,").replace(/ (?:the )?(?:furnace|ulai|உலை|பட்டி|भट्टी|भट्ठी|bhatti) §/g, " §");
  return AMBIGUOUS_NO.test(w) || RULED_OUT.test(w) || NO_JOINED.test(w);
}

function isPlainRefusal(text: string, kind: Advisory["kind"], heat?: number) {
  const core = REFUSE[kind];
  if (core === undefined) return false;
  const s = normaliseReply(text);
  if (RULED_OUT_HEAT.test(` ${s.replace(/[,.!।]+/g, " , ").replace(/\s+/g, " ").trim()} `.replace(new RegExp(` (?:${alternatives(ADDRESS)})(?= )`, "g"), ""))) return false;
  if (/[^\p{L}\p{M}\p{N}\s,.!।'#]/u.test(s) || /(?:^|\s)[,.!।']/.test(s)) return false;
  let other = false;
  // The pause stays as a "," so "No, delay" never reads as "no delay".
  let w = ` ${s
    .replace(/(^|\s)(?:heat|ஹீட்|हीट)\s*#?\s*(\d+)(?=[\s,.!।]|$)/g, (_m, gap: string, n: string) => {
      if (Number(n) !== heat) other = true;
      return `${gap} `;
    })
    .replace(/[,.!।]+/g, " , ")
    .replace(/\s+/g, " ")
    .trim()} `;
  if (other || /\d/.test(w)) return false;
  const polite = new RegExp(` (?:${alternatives(ADDRESS)})(?= )`, "g");
  for (let before = ""; before !== w; ) [before, w] = [w, w.replace(polite, "")];
  w = w.replace(/^(?: ,)+/, "");
  if (!w.trim().replace(/,/g, "").trim()) return false;
  if (AMBIGUOUS_NO.test(w) || RULED_OUT_NAMED.test(w) || RULED_OUT_PLAN.test(w)) return false;
  // Two refusals for the same question agree: "don't delay, start now".
  return new RegExp(`^ (?:(?:${alternatives(NO_WORDS)}|,) )*(?:(?:${core || "(?!)"})(?: ,)* )*$`).test(w);
}

/**
 * Reads a free-text reply strictly. Accepts only an unambiguous yes, an
 * unambiguous no, or a single integer duration inside 0..maxMinutes on a
 * pre-start hold advisory. Mixed, negated, questioned, non-duration or
 * out-of-range replies return unclear. So does a reply that names a heat other
 * than `heat`, the one the warning is about.
 */
export function parseReply(
  text: string,
  kind: Advisory["kind"],
  allowOvertime = false,
  maxMinutes: number = PREDICTION.maxDelayMin,
  heat?: number,
): Parsed {
  if (kind === "prestart_hold") {
    // "When will the moulds be ready?" is a question: it decides nothing, and the answer is the forecast.
    if (asksWhenReady(text)) return { decision: "unclear", reason: "ready_when" };
    text = spokenFractions(text);
    const said = spokenHold(text, Number.isFinite(maxMinutes) && maxMinutes >= 0 ? Math.floor(maxMinutes) : PREDICTION.maxDelayMin);
    // "No ippo start": the bare English "no" may rule the start out.
    if (said?.decision === "reject") {
      const w = ` ${normaliseReply(text).replace(/[,;.!।]+/g, " , ").replace(/\s+/g, " ").trim()} `;
      if (AMBIGUOUS_NO.test(w) || RULED_OUT_NAMED.test(w) || RULED_OUT_NOW.test(w)) return { decision: "unclear" };
    }
    if (said) return said;
  }
  if (isPlainRefusal(text, kind, heat)) return { decision: "reject" };
  const parsed = readReply(text, kind, allowOvertime, maxMinutes, heat);
  // Only the safety refusal is still read inside a sentence; any other "no" was settled just above.
  if (parsed.decision === "reject") return parsed.reason === "cannot_wait" ? parsed : { decision: "unclear" };
  if (parsed.decision === "unclear") return parsed;
  if (parsed.decision === "modify") {
    const shape = delayShape(text, heat);
    if (shape === "from_now" && parsed.minutes) return { decision: "unclear", reason: "from_now", minutes: parsed.minutes };
    if (shape !== "modify") return { decision: "unclear" };
  }
  return isPlainApproval(text, kind, parsed.decision, heat) ? parsed : { decision: "unclear" };
}

/** The first reading. Only its safety refusal stands alone; a plain "no" is `isPlainRefusal`, and anything that changes the plan needs `isPlainApproval` too. */
function readReply(
  text: string,
  kind: Advisory["kind"],
  allowOvertime = false,
  maxMinutes: number = PREDICTION.maxDelayMin,
  heat?: number,
): Parsed {
  const s = normaliseReply(text);
  if (!s) return { decision: "unclear" };
  if (s.includes("?")) return { decision: "unclear" };

  const cap = Number.isFinite(maxMinutes) && maxMinutes >= 0 ? Math.floor(maxMinutes) : PREDICTION.maxDelayMin;

  // Check structural hazards before stripping punctuation.
  const hasLongDigits = /\d(?:[ .,:-]*\d){3,}/.test(s);
  const hasClock =
    /\b\d{1,2}:\d{2}(?:\s*(?:am|pm))?\b/.test(s) ||
    /\b\d{1,2}\.\d{2}\s*(?:am|pm)\b/.test(s) ||
    /\b\d{1,2}\s*(?:am|pm|o'?clock)\b/.test(s) ||
    /(?:^|\s)\d{1,2}\s*(?:बजे|மணிக்கு|மணி(?!\s*நேரம்))(?=$|\s|[,.;!])/.test(s);
  const hasRange =
    /\d+\s*-\s*\d+/.test(s) ||
    /\d+\s*\/\s*\d+/.test(s) ||
    /\d+\s*(?:to|or|and|அல்லது|या|से)\s*\d+/.test(s);
  const hasOtherUnit =
    /₹\s*\d+/.test(s) ||
    /\d+(?:\.\d+)?\s*(?:°\s*c|deg(?:rees?)?|kg|gm?|tonnes?|t|kwh|kw|kva|rs\.?|inr|%|percent|secs?|seconds?|s)(?=$|\s|[,.;!])/i.test(s) ||
    /\b(?:rs\.?|inr)\s*\d+/i.test(s);
  const hasDecimal = /\d+\.\d+/.test(s);
  // "No delay" refuses, but "No, delay" may be a correction: the pause makes it ambiguous.
  const hasCorrection = /\b(?:no|nope)\s*[,;.!:-]+\s*(?:delay|wait|hold)\b/.test(s);

  let work = ` ${s.replace(/[,;!।"()[\]{}]+/g, " ").replace(/\.(?=\s|$)/g, " ")} `;

  // Strip heat references (e.g. "heat 3", "ஹீட் 3", "हीट 3") so the heat index is never read as minutes.
  let otherHeat = false;
  work = work.replace(/(?<=\s)(?:heat|ஹீட்|हीट)\s*#?\s*(\d+)(?=[\s.:-])/g, (_m, n: string) => {
    if (Number(n) !== heat) otherHeat = true;
    return " ";
  });
  if (otherHeat) return { decision: "unclear" };

  // Detect explicit safety refusals before stripping durations so "furnace cannot wait 45 minutes" still rejects safely.
  const cw = matchPhrases(work, CANNOT_WAIT_PHRASES);
  work = cw.text;

  if (matchPhrases(work, NO_PROBLEM_PHRASES).hit) return { decision: "unclear" };

  const noted = matchPhrases(work, NOTED_PHRASES);
  if (noted.hit && kind !== "solar_dip") return { decision: "unclear" };
  work = noted.text;

  // Detect hesitation words early.
  const hes = matchPhrases(work, HESITATION_PHRASES);
  work = hes.text;

  // Detect negative durations (e.g. "-15 minutes" or "minus 15 minutes") before removing hyphens.
  let outOfRange: number | undefined;
  let negativeHazard = false;
  work = work.replace(/(?<=\s)(?:-\s*|minus\s+)(\d+)(?=\s)/g, (_m, n: string) => {
    outOfRange = -Number(n);
    negativeHazard = true;
    return " ";
  });

  // Detect hour durations (e.g. "1 hour") so "1 hour" is never misread as 1 minute.
  let hourHazard = false;
  work = work.replace(/(?<=\s)(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|hr|mani\s*neram|மணி\s*நேரம்|घंटे|घंटा|घंटो)(?=\s)/g, (_m, n: string) => {
    const mins = Math.round(Number(n) * 60);
    if (outOfRange === undefined && Number.isFinite(mins)) outOfRange = mins;
    hourHazard = true;
    return " ";
  });

  // Collect any remaining integer numbers as candidate minute durations.
  const durations: number[] = [];
  work = work.replace(/(?<=\s)(\d+)(?=\s)/g, (_m, n: string) => {
    durations.push(Number(n));
    return " ";
  });

  // Catch any digits fused to letters (e.g. "15min", "45m", "9am", "1500c", "200kg") after unit checks.
  const fusedDurations: number[] = [];
  let fusedHazard = false;
  work = work.replace(/(?<=\s)([a-z\u0b80-\u0bff\u0900-\u097f]*\d+[a-z\u0b80-\u0bff\u0900-\u097f]*)(?=\s)/g, (_m, tok: string) => {
    const dm = tok.match(/^(\d+)(min|mins|minute|minutes|m)$/);
    if (dm) {
      fusedDurations.push(Number(dm[1]));
      return " ";
    }
    const hm = tok.match(/^(\d+)(hr|hrs|hour|hours)$/);
    if (hm) {
      if (outOfRange === undefined) outOfRange = Number(hm[1]) * 60;
      hourHazard = true;
      return " ";
    }
    fusedHazard = true;
    return " ";
  });
  durations.push(...fusedDurations);

  // Strip leftover trailing periods/colons on plain words.
  work = ` ${work.replace(/[.:-]+/g, " ").replace(/\s+/g, " ").trim()} `;

  const ot = matchPhrases(work, OVERTIME_PHRASES);
  work = ot.text;
  // Beside a safety refusal only a "no", the furnace, "start now" or "as planned" may stand: "can't wait, don't start" asks again.
  const besideSafety = work.trim() ? work.trim().split(/\s+/).filter((t) => !NEUTRAL_WORDS.has(t)) : [];
  const rej = matchPhrases(work, REJECT_PHRASES);
  work = rej.text;
  const acc = matchPhrases(work, ACCEPT_PHRASES);
  work = acc.text;

  const hasAccept = acc.hit || noted.hit;
  const hasReject = rej.hit || cw.hit;
  const hasHazard = hasLongDigits || hasClock || hasRange || hasOtherUnit || hasDecimal || hasCorrection || fusedHazard;

  const tokens = work.trim() ? work.trim().split(/\s+/) : [];
  const remaining = tokens.filter((t) => !NEUTRAL_WORDS.has(t));

  // Explicit safety refusal wins as long as there is no conflicting yes/overtime/hesitation.
  if (kind === "prestart_hold" && cw.hit && !hasAccept && !ot.hit && !hes.hit && !hasClock && !hasLongDigits) {
    const okRest = besideSafety.every((t) => MINUTE_UNITS.has(t) || REJECT_WORDS.has(t) || NO_WORDS.includes(t));
    if (okRest && !rulesOutStart(s)) return { decision: "reject", reason: "cannot_wait" };
  }

  if (hes.hit || hasHazard) return { decision: "unclear" };

  // Check out-of-range hour / negative duration when no refusal conflicts.
  if (hourHazard || negativeHazard) {
    if (
      kind === "prestart_hold" &&
      !hasReject &&
      !ot.hit &&
      durations.length === 0 &&
      outOfRange !== undefined &&
      remaining.every((t) => DURATION_WORDS.has(t)) &&
      (outOfRange < 0 || outOfRange > cap)
    ) {
      return { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: cap, minutes: outOfRange };
    }
    return { decision: "unclear" };
  }

  // Overtime requires an explicit yes (or an unambiguous refusal).
  if (kind === "replan" && ot.hit) {
    if (hasReject && !hasAccept && durations.length === 0 && remaining.every((t) => REJECT_WORDS.has(t))) {
      return { decision: "reject" };
    }
    if (
      allowOvertime &&
      hasAccept &&
      !hasReject &&
      durations.length === 0 &&
      remaining.every((t) => ACCEPT_WORDS.has(t))
    ) {
      return { decision: "overtime" };
    }
    return { decision: "unclear" };
  }
  if (ot.hit) return { decision: "unclear" };

  // Any refusal word mixed with yes, a duration, or any non-refusal token asks again.
  if (hasReject) {
    if (hasAccept || durations.length > 0) return { decision: "unclear" };
    if (!remaining.every((t) => REJECT_WORDS.has(t))) return { decision: "unclear" };
    return { decision: "reject" };
  }

  // A single duration on a pre-start hold advisory.
  if (durations.length > 0) {
    if (kind !== "prestart_hold" || durations.length > 1) return { decision: "unclear" };
    if (!remaining.every((t) => DURATION_WORDS.has(t))) return { decision: "unclear" };
    const minutes = durations[0];
    if (minutes < 0 || minutes > cap) {
      return { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: cap, minutes };
    }
    return { decision: "modify", minutes };
  }

  // Unambiguous yes.
  if (hasAccept) {
    if (!remaining.every((t) => ACCEPT_WORDS.has(t))) return { decision: "unclear" };
    return { decision: "accept" };
  }

  return { decision: "unclear" };
}

/** Build the single validated decision object used everywhere for an advisory. */
export function buildValidatedDecision(a: Advisory, parsed: Exclude<Parsed, { decision: "unclear" }>): ValidatedDecision {
  if (a.kind === "prestart_hold" && a.prediction) {
    const cap = a.prediction.capMin;
    const base = a.prediction.powerOnAt;
    if (parsed.decision === "reject") {
      const start = hhmm(base);
      const summary: Record<Lang, string> =
        parsed.reason === "cannot_wait"
          ? {
              en: `Furnace can't wait (start ${start})`,
              ta: `உலை காத்திருக்க முடியாது (${start})`,
              hi: `भट्ठी रुक नहीं सकती (${start})`,
            }
          : {
              en: `Start as planned (${start})`,
              ta: `திட்டப்படி தொடங்கு (${start})`,
              hi: `तय समय पर शुरू (${start})`,
            };
      return { decision: "reject", minutes: 0, startAt: base, reason: parsed.reason, summary };
    }
    const raw = parsed.decision === "modify" ? Math.round(parsed.minutes ?? 0) : a.prediction.recommendedDelay;
    const minutes = Math.max(0, Math.min(cap, raw));
    const startAt = base + minutes;
    const start = hhmm(startAt);
    const summary: Record<Lang, string> =
      minutes > 0
        ? {
            en: `Delay ${minutes} min (start ${start})`,
            ta: `${minutes} நிமிடம் தாமதம் (${start})`,
            hi: `${minutes} मिनट देर (${start})`,
          }
        : {
            en: `Start as planned (${start})`,
            ta: `திட்டப்படி தொடங்கு (${start})`,
            hi: `तय समय पर शुरू (${start})`,
          };
    return { decision: parsed.decision, minutes, startAt, summary };
  }
  if (a.kind === "replan") {
    const summary: Record<Lang, string> =
      parsed.decision === "overtime"
        ? { en: "Approve overtime", ta: "ஓவர்டைம் சரி", hi: "ओवरटाइम मंज़ूर" }
        : parsed.decision === "reject"
          ? { en: "Keep current plan", ta: "பழைய திட்டம்", hi: "पुराना प्लान" }
          : { en: "Adopt new plan", ta: "புதிய திட்டம்", hi: "नया प्लान" };
    return { decision: parsed.decision, summary };
  }
  if (a.kind === "solar_dip") {
    return { decision: parsed.decision, summary: { en: "OK, noted", ta: "சரி", hi: "ठीक है" } };
  }
  const summary: Record<Lang, string> =
    parsed.decision === "reject"
      ? { en: "No, not now", ta: "இல்லை, இப்போது முடியாது", hi: "नहीं, अभी नहीं" }
      : { en: "Yes, doing it", ta: "ஆம், செய்கிறேன்", hi: "हाँ, करते हैं" };
  return { decision: parsed.decision, summary };
}

/** Validate a free-text or quick-reply string once against the advisory's live bounds. */
export function validateReply(
  a: Advisory,
  text: string,
  lang: Lang = "en",
): { ok: true; decision: ValidatedDecision } | { ok: false; parsed: Extract<Parsed, { decision: "unclear" }>; message: string } {
  const maxMinutes = a.kind === "prestart_hold" ? a.prediction?.capMin : undefined;
  const parsed = parseReply(text, a.kind, !!a.replan?.overtime, maxMinutes, a.heatIndex === undefined ? undefined : a.heatIndex + 1);
  if (parsed.decision === "unclear") {
    return { ok: false, parsed, message: unclearMessage(a, lang, parsed) };
  }
  return { ok: true, decision: buildValidatedDecision(a, parsed) };
}

const startHour = (a: Advisory) => `${String(a.facts.startHour).padStart(2, "0")}:00-22:00`;

const REASON: Record<Lang, (a: Advisory) => string> = {
  en: (a) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `Tariff notice: ${startHour(a)} now ×${f.multiplier}`;
      case "urgent_order":
        return `Urgent order: ${f.extraHeats} extra heat${f.extraHeats > 1 ? "s" : ""} today`;
      case "charge_delay":
        return `Charge material late: no furnace start before ${hhmm(f.until)}`;
      default:
        return "Conditions changed";
    }
  },
  ta: (a) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `மின் கட்டண அறிவிப்பு: ${startHour(a)} விலை ×${f.multiplier}`;
      case "urgent_order":
        return `அவசர ஆர்டர்: இன்று கூடுதல் ${f.extraHeats} ஹீட்`;
      case "charge_delay":
        return `சார்ஜ் பொருள் தாமதம்: ${hhmm(f.until)} வரை உலை தொடங்க முடியாது`;
      default:
        return "நிலைமை மாறியது";
    }
  },
  hi: (a) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `बिजली दर की सूचना: ${startHour(a)} अब ×${f.multiplier}`;
      case "urgent_order":
        return `ज़रूरी ऑर्डर: आज ${f.extraHeats} अतिरिक्त हीट`;
      case "charge_delay":
        return `चार्ज का माल देर से आएगा: ${hhmm(f.until)} से पहले भट्ठी शुरू नहीं होगी`;
      default:
        return "हालात बदल गए हैं";
    }
  },
};

const GUARD: Record<"ta" | "hi", Record<string, string>> = {
  ta: {
    production: "உற்பத்தி",
    completion: "நேரத்தில் முடிவு",
    reject: "நிராகரிப்பு அபாயம்",
    qa: "QA வெப்பநிலை",
  },
  hi: {
    production: "उत्पादन",
    completion: "समय पर पूरा होना",
    reject: "रिजेक्ट का जोखिम",
    qa: "QA तापमान",
  },
};

/** Said only when no forecast run moves the shift's last pour. */
export const LAST_POUR_SAME: Record<Lang, string> = {
  en: "Last pour time unchanged.",
  ta: "கடைசி ஊற்றல் நேரம் மாறாது.",
  hi: "आखिरी ढलाई का समय नहीं बदलेगा।",
};
export const keepsLastPour = (p?: { pLastPourLater: number; recommendedDelay: number }) => !!p && p.recommendedDelay > 0 && p.pLastPourLater === 0;

/** Holding a hot furnace back is only safe under these conditions. */
export const SAFE_TO_WAIT: Record<Lang, string> = {
  en: "Only wait if the furnace is hot, fully tapped and cleared to idle.",
  ta: "உலை சூடாகவும், முழுவதும் காலியாகவும், காத்திருக்க அனுமதியுடனும் இருந்தால் மட்டுமே தாமதிக்கவும்.",
  hi: "भट्ठी गरम हो, पूरी खाली हो और रुकने की मंज़ूरी हो, तभी देर करें।",
};

export function advisoryTitle(a: Advisory) {
  switch (a.kind) {
    case "prestart_hold":
      return `Pre-start hold risk · heat ${(a.heatIndex ?? 0) + 1}`;
    case "compressor_idle":
      return "Standby compressor running unloaded";
    case "air_leak":
      return "Suspected compressed-air leak";
    case "meter_loss":
      return "Meter offline";
    case "solar_dip":
      return "Solar output dip";
    case "replan":
      return "Re-plan remaining heats";
  }
}

/** What changed and what UrjaLens suggests, without the reply instruction. */
export function advisoryBody(a: Advisory, lang: Lang): string {
  const f = a.facts;
  const say = (words: Record<Lang, string>) => words[lang];
  switch (a.kind) {
    case "prestart_hold": {
      const p = a.prediction!;
      const n = (a.heatIndex ?? 0) + 1;
      const on = hhmm(p.powerOnAt + p.recommendedDelay);
      const r = p.mouldReady;
      const range = `${hhmm(r.p10)}-${hhmm(r.p90)}`;
      const saving = `${grp(p.savingKwh)} kWh / ₹${grp(p.savingRs)}`;
      const pour = keepsLastPour(p) ? { en: ` ${LAST_POUR_SAME.en}`, ta: ` ${LAST_POUR_SAME.ta}`, hi: ` ${LAST_POUR_SAME.hi}` } : { en: "", ta: "", hi: "" };
      return say({
        en: `Heat ${n}: moulds expected ${hhmm(r.p50)} (range ${range}). Starting as planned, metal would wait ~${Math.round(p.p50)} min. Delay furnace power-on by ${p.recommendedDelay} min to ${on}. Expected to save about ${saving}.${pour.en} ${SAFE_TO_WAIT.en}`,
        ta: `ஹீட் ${n}: மோல்டுகள் சுமார் ${hhmm(r.p50)} மணிக்கு தயாராகும் (வரம்பு ${range}). திட்டப்படி தொடங்கினால் உருகிய உலோகம் ~${Math.round(p.p50)} நிமிடம் காத்திருக்கும். உலை மின்சாரத்தை ${p.recommendedDelay} நிமிடம் தாமதித்து ${on} மணிக்கு இயக்கவும். சுமார் ${saving} சேமிப்பு எதிர்பார்க்கப்படுகிறது.${pour.ta} ${SAFE_TO_WAIT.ta}`,
        hi: `हीट ${n}: सांचे लगभग ${hhmm(r.p50)} बजे तैयार होंगे (${range})। तय समय पर शुरू करने से पिघली धातु ~${Math.round(p.p50)} मिनट रुकेगी। भट्ठी की बिजली ${p.recommendedDelay} मिनट देर से, ${on} बजे चालू करें। लगभग ${saving} की बचत की उम्मीद।${pour.hi} ${SAFE_TO_WAIT.hi}`,
      });
    }
    case "compressor_idle":
      return say({
        en: `Standby compressor C2 is running unloaded with no air demand (~${grp(f.kw)} kW). Request an authorised standby review under the site procedure.`,
        ta: `காத்திருப்பு கம்ப்ரசர் C2 காற்றுத் தேவை இல்லாமல் ஓடுகிறது (~${grp(f.kw)} kW). அங்கீகரிக்கப்பட்ட பணியாளரிடம் சரிபார்க்கச் சொல்லவும்.`,
        hi: `स्टैंडबाय कंप्रेसर C2 हवा की माँग के बिना चल रहा है (~${grp(f.kw)} kW)। साइट की प्रक्रिया के अनुसार अधिकृत कर्मचारी से जाँच कराएँ।`,
      });
    case "air_leak":
      return say({
        en: `Compressor C1 load is ${grp(f.pct)}% above normal for this air demand: suspected leak of about ${f.m3} m³/min (~${f.kw.toFixed(1)} kW). Ask Maintenance to verify and resolve it under the site procedure.`,
        ta: `C1 கம்ப்ரசர் சுமை இயல்பை விட ${grp(f.pct)}% அதிகம்: சுமார் ${f.m3} m³/min காற்றுக் கசிவு சந்தேகம் (~${f.kw.toFixed(1)} kW). பராமரிப்புக் குழுவிடம் சரிபார்த்து சரிசெய்யக் கோரவும்.`,
        hi: `कंप्रेसर C1 का लोड सामान्य से ${grp(f.pct)}% ज़्यादा है: लगभग ${f.m3} m³/min हवा के रिसाव का शक (~${f.kw.toFixed(1)} kW)। मेंटेनेंस से साइट की प्रक्रिया के अनुसार जाँच और मरम्मत कराएँ।`,
      });
    case "meter_loss": {
      const since = hhmm(f.since);
      return say({
        en: `${f.incomer ? "Incomer meter" : "Furnace energy meter"} has sent no data since ${since}. Note a panel reading every 15 min so savings can still be checked.`,
        ta: `${f.incomer ? "மெயின் இன்கமர் மீட்டர்" : "உலை மின் மீட்டர்"} ${since} முதல் தரவு அனுப்பவில்லை. சேமிப்பைச் சரிபார்க்க ஒவ்வொரு 15 நிமிடமும் பேனலில் அளவீட்டைக் குறித்து வைக்கவும்.`,
        hi: `${f.incomer ? "मेन इनकमर मीटर" : "भट्ठी के बिजली मीटर"} से ${since} बजे से डेटा नहीं आया। हर 15 मिनट में पैनल की रीडिंग लिखें, ताकि बचत जाँची जा सके।`,
      });
    }
    case "solar_dip":
      return say({
        en: `Solar output down about ${grp(f.pct)}% until ${hhmm(f.until)} (cloud). No schedule change advised: auxiliaries still use all the solar, so a furnace kWh costs the same.`,
        ta: `${hhmm(f.until)} வரை சூரிய மின் உற்பத்தி சுமார் ${grp(f.pct)}% குறைவு (மேகம்). அட்டவணை மாற்றம் தேவையில்லை: துணை இயந்திரங்கள் சூரிய மின்சாரம் முழுவதையும் பயன்படுத்துகின்றன.`,
        hi: `${hhmm(f.until)} बजे तक सोलर बिजली लगभग ${grp(f.pct)}% कम (बादल)। समय बदलने की ज़रूरत नहीं: सहायक मशीनें सारी सोलर बिजली इस्तेमाल कर रही हैं।`,
      });
    case "replan": {
      const p = a.replan!;
      const delta = p.current.costRs - p.proposed.costRs;
      const cost = `₹${grp(Math.abs(delta))}`;
      const left = p.proposed.heats.length + p.proposed.dropped.length;
      const bad = p.guardrails.filter((g) => g.status !== "pass");
      const last = hhmm(p.proposed.lastEnd || SHIFT_END);
      const named = (l: "ta" | "hi") => bad.map((g) => GUARD[l][g.id]).join(", ");
      const reason = REASON[lang](a);
      return say({
        en: `${reason}. Re-planned the remaining ${left} heats: expected energy cost ${cost} ${delta >= 0 ? "lower" : "higher"}, last pour ${last}. ${bad.length ? `Check: ${bad.map((g) => g.label.toLowerCase()).join(", ")}` : "All guardrails pass"}.`,
        ta: `${reason}. மீதமுள்ள ${left} ஹீட்களுக்கு புதிய திட்டம்: எதிர்பார்க்கும் ஆற்றல் செலவு ${cost} ${delta >= 0 ? "குறைவு" : "அதிகம்"}, கடைசி ஊற்றல் ${last}. ${bad.length ? `எச்சரிக்கை: ${named("ta")}` : "அனைத்து பாதுகாப்பு சோதனைகளும் சரி"}.`,
        hi: `${reason}। बाकी ${left} हीट का नया प्लान: अनुमानित बिजली खर्च ${cost} ${delta >= 0 ? "कम" : "ज़्यादा"}, आखिरी ढलाई ${last} बजे। ${bad.length ? `ध्यान दें: ${named("hi")}` : "सभी सुरक्षा जाँच ठीक"}।`,
      });
    }
  }
}

function replyHint(a: Advisory, lang: Lang): string {
  const ot = !!a.replan?.overtime;
  switch (a.kind) {
    case "prestart_hold":
      return { en: "Reply YES, NO or minutes.", ta: "பதில்: ஆம் / இல்லை / நிமிடங்கள்.", hi: "जवाब: हाँ / नहीं / मिनट।" }[lang];
    case "solar_dip":
      return { en: "Reply OK.", ta: "பதில்: சரி.", hi: "जवाब: ठीक है।" }[lang];
    case "replan":
      return {
        en: `Reply YES to adopt, NO to keep the current plan${ot ? ", or APPROVE OVERTIME" : ""}.`,
        ta: `ஏற்க ஆம், தற்போதைய திட்டத்துக்கு இல்லை${ot ? ", கூடுதல் நேரத்துக்கு ஓவர்டைம் சரி" : ""}.`,
        hi: `अपनाने के लिए हाँ, मौजूदा प्लान के लिए नहीं${ot ? ", या ओवरटाइम मंज़ूर" : ""}।`,
      }[lang];
    default:
      return { en: "Reply YES or NO.", ta: "பதில்: ஆம் / இல்லை.", hi: "जवाब: हाँ / नहीं।" }[lang];
  }
}

export const advisoryMessage = (a: Advisory, lang: Lang) => `${advisoryBody(a, lang)} ${replyHint(a, lang)}`;

export interface QuickReply {
  label: string;
  text: string;
}

/** The same replies in the same order in every language. */
export function quickReplies(a: Advisory, lang: Lang): QuickReply[] {
  const q = (words: Record<Lang, string>): QuickReply => ({ label: words[lang], text: words[lang] });
  switch (a.kind) {
    case "prestart_hold": {
      const half = Math.max(5, Math.floor((a.prediction?.recommendedDelay ?? 10) / 10) * 5);
      return [
        q({ en: "Yes, will delay", ta: "ஆம், தாமதிக்கிறேன்", hi: "हाँ, देर से शुरू करेंगे" }),
        q({ en: `Only ${half} minutes`, ta: `${half} நிமிடம் மட்டும்`, hi: `सिर्फ़ ${half} मिनट` }),
        q({ en: "No, start as planned", ta: "இல்லை, திட்டப்படி தொடங்கு", hi: "नहीं, तय समय पर शुरू करो" }),
        q({ en: "Furnace can't wait", ta: "உலை காத்திருக்க முடியாது", hi: "भट्ठी रुक नहीं सकती" }),
      ];
    }
    case "solar_dip":
      return [q({ en: "OK, noted", ta: "சரி", hi: "ठीक है" })];
    case "replan": {
      const base = [
        q({ en: "Yes, adopt plan", ta: "ஆம், புதிய திட்டம்", hi: "हाँ, नया प्लान" }),
        q({ en: "No, keep current plan", ta: "இல்லை, பழைய திட்டம்", hi: "नहीं, पुराना प्लान" }),
      ];
      if (a.replan?.overtime) base.push(q({ en: "Approve overtime", ta: "ஓவர்டைம் சரி", hi: "ओवरटाइम मंज़ूर" }));
      return base;
    }
    default:
      return [
        q({ en: "Yes, doing it", ta: "ஆம், செய்கிறேன்", hi: "हाँ, करते हैं" }),
        q({ en: "No, not now", ta: "இல்லை, இப்போது முடியாது", hi: "नहीं, अभी नहीं" }),
      ];
  }
}

export function ackMessage(
  a: Advisory,
  decision: Decision,
  lang: Lang,
  at: number,
  minutes?: number,
  reason?: SupervisorResponse["reason"],
): string {
  const t = hhmm(at);
  const heat = (a.heatIndex ?? 0) + 1;
  if (reason === "cannot_wait") {
    const on = a.prediction ? hhmm(a.prediction.powerOnAt) : "";
    return {
      en: `Logged at ${t}: the furnace can't wait. Heat ${heat} starts as planned${on ? ` at ${on}` : ""}. No saving is counted.`,
      ta: `${t} பதிவு: உலை காத்திருக்க முடியாது. ஹீட் ${heat} திட்டப்படி${on ? ` ${on} மணிக்கு` : ""} தொடங்கும். சேமிப்பு கணக்கில் இல்லை.`,
      hi: `${t} दर्ज: भट्ठी रुक नहीं सकती। हीट ${heat} तय समय${on ? ` (${on} बजे)` : ""} पर शुरू होगी। कोई बचत नहीं गिनी जाएगी।`,
    }[lang];
  }
  if (decision === "noreply") {
    const on = a.kind === "prestart_hold" && a.prediction ? hhmm(a.prediction.powerOnAt) : "";
    return {
      en: `${NO_REPLY.en}${on ? ` Heat ${heat} starts as planned at ${on}.` : ""}`,
      ta: `${NO_REPLY.ta}${on ? ` ஹீட் ${heat} திட்டப்படி ${on} மணிக்கு தொடங்கும்.` : ""}`,
      hi: `${NO_REPLY.hi}${on ? ` हीट ${heat} तय समय पर ${on} बजे शुरू होगी।` : ""}`,
    }[lang];
  }
  if (decision === "reject") {
    const on = a.kind === "prestart_hold" && a.prediction ? hhmm(a.prediction.powerOnAt) : "";
    return {
      en: on
        ? `Logged at ${t}: no change. Heat ${heat} starts as planned at ${on}.`
        : `Logged at ${t}: no change. The plan continues as before.`,
      ta: on
        ? `${t} பதிவு: மாற்றம் இல்லை. ஹீட் ${heat} திட்டப்படி ${on} மணிக்கு தொடங்கும்.`
        : `${t} பதிவு: மாற்றம் இல்லை. திட்டம் தொடர்கிறது.`,
      hi: on
        ? `${t} दर्ज: कोई बदलाव नहीं। हीट ${heat} तय समय पर ${on} बजे शुरू होगी।`
        : `${t} दर्ज: कोई बदलाव नहीं। प्लान पहले जैसा चलेगा।`,
    }[lang];
  }
  if (a.kind === "prestart_hold" && a.prediction) {
    const raw = decision === "modify" ? Math.round(minutes ?? 0) : a.prediction.recommendedDelay;
    if (decision === "modify" && (!Number.isFinite(raw) || raw < 0 || raw > a.prediction.capMin)) {
      const on = hhmm(a.prediction.powerOnAt);
      return {
        en: `Logged at ${t}: no change (delay outside allowed range 0–${a.prediction.capMin} min). Heat ${heat} starts as planned at ${on}.`,
        ta: `${t} பதிவு: மாற்றம் இல்லை (தாமதம் 0–${a.prediction.capMin} நிமிட வரம்புக்கு வெளியே). ஹீட் ${heat} திட்டப்படி ${on} மணிக்கு தொடங்கும்.`,
        hi: `${t} दर्ज: कोई बदलाव नहीं (देरी 0–${a.prediction.capMin} मिनट की सीमा से बाहर)। हीट ${heat} तय समय पर ${on} बजे शुरू होगी।`,
      }[lang];
    }
    const d = raw;
    const on = hhmm(a.prediction.powerOnAt + d);
    return {
      en: `Logged at ${t}: heat ${heat} power-on at ${on}. UrjaLens sends no command; the furnace operator switches on.`,
      ta: `${t} பதிவு: ஹீட் ${heat} மின்சாரம் ${on} மணிக்கு. UrjaLens எந்த இயந்திரக் கட்டளையும் அனுப்பாது; ஆப்பரேட்டர் இயக்குவார்.`,
      hi: `${t} दर्ज: हीट ${heat} की बिजली ${on} बजे चालू होगी। UrjaLens मशीन को कोई कमांड नहीं भेजता; ऑपरेटर चालू करेगा।`,
    }[lang];
  }
  if (a.kind === "solar_dip")
    return { en: `Logged at ${t}.`, ta: `${t} பதிவு செய்யப்பட்டது.`, hi: `${t} दर्ज।` }[lang];
  return {
    en: `Logged at ${t}. Savings will be checked against metered energy. No equipment command was sent.`,
    ta: `${t} பதிவு செய்யப்பட்டது. சேமிப்பு மீட்டர் தரவுடன் சரிபார்க்கப்படும். எந்த இயந்திரக் கட்டளையும் அனுப்பப்படவில்லை.`,
    hi: `${t} दर्ज। बचत मीटर के आँकड़ों से जाँची जाएगी। किसी मशीन को कमांड नहीं भेजी गई।`,
  }[lang];
}

export function unclearWords(a: Advisory, parsed?: Extract<Parsed, { decision: "unclear" }>): Record<Lang, string> {
  const hold = a.kind === "prestart_hold";
  if (hold && parsed?.reason === "out_of_range") {
    const min = parsed.minMinutes ?? 0;
    const max = parsed.maxMinutes ?? a.prediction?.capMin ?? PREDICTION.maxDelayMin;
    const got = parsed.minutes;
    return {
      en: `${got !== undefined ? `${got} minutes is` : "That delay is"} outside the allowed range (${min}–${max} min). Tap a button, or reply with a delay from ${min} to ${max} minutes.`,
      ta: `${got !== undefined ? `${got} நிமிடம்` : "அந்த தாமதம்"} அனுமதிக்கப்பட்ட வரம்புக்கு (${min}–${max} நிமிடம்) வெளியே உள்ளது. ஒரு பொத்தானைத் தட்டவும் அல்லது ${min}–${max} நிமிடங்களுக்குள் பதிலளிக்கவும்.`,
      hi: `${got !== undefined ? `${got} मिनट` : "यह देरी"} अनुमत सीमा (${min}–${max} मिनट) से बाहर है। कोई बटन दबाएँ या ${min} से ${max} मिनट के बीच जवाब दें।`,
    };
  }
  if (hold && a.prediction && parsed?.reason === "ready_when") {
    const r = a.prediction.mouldReady;
    const [at, range] = [hhmm(r.p50), `${hhmm(r.p10)}-${hhmm(r.p90)}`];
    return {
      en: `UrjaLens expects the moulds about ${at} (range ${range}). Nothing changed. Tap a reply to decide.`,
      ta: `UrjaLens கணிப்பு: மோல்டுகள் சுமார் ${at}-க்குத் தயாராகும் (${range}). எதுவும் மாறவில்லை. முடிவு செய்ய ஒரு பதிலைத் தட்டவும்.`,
      hi: `UrjaLens का अनुमान: सांचे लगभग ${at} बजे तैयार होंगे (${range})। कुछ नहीं बदला। फ़ैसले के लिए कोई जवाब दबाएँ।`,
    };
  }
  if (hold && a.prediction && parsed?.reason === "from_now" && parsed.minutes !== undefined) {
    const n = parsed.minutes;
    const on = hhmm(a.prediction.powerOnAt);
    return {
      en: `UrjaLens did not understand: ${n} min from now, or ${n} min after ${on}? Nothing changes until you tap.`,
      ta: `UrjaLens-க்குப் புரியவில்லை: இப்போதிலிருந்து ${n} நிமிடமா, அல்லது ${on}-க்குப் பிறகு ${n} நிமிடமா? நீங்கள் தட்டும் வரை எதுவும் மாறாது.`,
      hi: `UrjaLens को समझ नहीं आया: अभी से ${n} मिनट, या ${on} के ${n} मिनट बाद? आपके दबाने तक कुछ नहीं बदलेगा।`,
    };
  }
  const range = hold && a.prediction ? ` (0–${a.prediction.capMin} min)` : "";
  return {
    en: `UrjaLens did not understand, so nothing changed. Tap one of the buttons, or reply with a clear YES, NO${hold ? `, or a delay${range}` : ""}.`,
    ta: `UrjaLens-க்குப் புரியவில்லை, அதனால் எதுவும் மாறவில்லை. ஒரு பொத்தானைத் தட்டவும், அல்லது தெளிவாக ஆம், இல்லை${hold ? ` அல்லது நிமிடங்கள்${range}` : ""} என்று பதிலளிக்கவும்.`,
    hi: `UrjaLens को समझ नहीं आया, इसलिए कुछ नहीं बदला। कोई बटन दबाएँ, या साफ़ तौर पर हाँ, नहीं${hold ? ` या मिनट${range}` : ""} में जवाब दें।`,
  };
}

/** The button that settles "after 10 minutes": counted from the planned start. Tapping it sends `text`. */
export function confirmOffer(a: Advisory, parsed?: Extract<Parsed, { decision: "unclear" }>) {
  if (a.kind !== "prestart_hold" || !a.prediction || parsed?.reason !== "from_now" || parsed.minutes === undefined) return undefined;
  const n = parsed.minutes;
  const [on, then] = [hhmm(a.prediction.powerOnAt), hhmm(a.prediction.powerOnAt + n)];
  return {
    label: {
      en: `${n} min after ${on}, so ${then}?`,
      ta: `${on}-க்குப் பிறகு ${n} நிமிடம், அதாவது ${then}?`,
      hi: `${on} के ${n} मिनट बाद, यानी ${then}?`,
    } as Record<Lang, string>,
    text: { en: `delay by ${n} min`, ta: `${n} நிமிடம் தாமதிக்கவும்`, hi: `${n} मिनट देर करो` } as Record<Lang, string>,
  };
}

/** Said on both screens when the host carries on without an answer. */
export const NO_REPLY: Record<Lang, string> = {
  en: "No reply. Plan unchanged.",
  ta: "பதில் இல்லை. திட்டம் மாறவில்லை.",
  hi: "जवाब नहीं आया। प्लान नहीं बदला।",
};

export function unclearMessage(a: Advisory, lang: Lang, parsed?: Extract<Parsed, { decision: "unclear" }>) {
  return unclearWords(a, parsed)[lang];
}
