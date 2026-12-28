import type {
  AdvisorAsk,
  AdvisorIntentId,
  AdvisorLang,
  ClassificationResult,
  GuardReason,
  QueryEntities,
  QuestionType,
} from "./types.ts";
import { predict, type Label, type Model } from "./predict.ts";
import { detectLanguage, normalizeQuery, questionType, readEntities, readWords } from "./reading.ts";
import { TOPICS, TOPIC_IDS, related, type TopicId } from "./topics.ts";
import { aboutHazard, asksToDo, asksWhatIsSafe, paybackCase, savingCase, yearlySavingOfPart } from "./guards.ts";

export { detectLanguage };

/*
 * How a question is routed:
 *   1. A question about safety gets the safety answer. Secrets, other people's data, orders to a
 *      machine, files and clearly outside topics are declined.
 *   2. The trained model (predict.ts) gives every topic, and "decline", a probability.
 *   3. Sure or choose: a full answer needs one clear topic. Otherwise the page asks which of the
 *      nearest questions was meant and shows no figure.
 *   4. The heat number, date, hour or machine named in the question sharpens the topic.
 */

/* ---------- 1. Always declined ---------- */

const SECRET_RE =
  /\b((phone|mobile|contact|email|whatsapp|bank|account) (id|number|no|address|details)|pass ?words?|pass ?codes?|passwd|pwd|otps?|pin (code|number)|credentials?|secrets?|api ?keys?|user ?names?|(admin|root) (access|login|account)|(the|your|admin) log ?in(?! (page|screen))|log ?in (id|details|for|to the)|captcha|cvv|aadhaa?r)\b|கடவுச்சொல்|பாஸ்வேர்ட்|ரகசிய (எண்|குறி)/;

const OTHER_PARTY_RE =
  /\b(neighbou?r\w*|competitors?|rivals?|next ?door|near ?by|pakk?ath?u\w*|padosi\w*|pados|friend'?s?|(an ?other|other|others|next|doosr[aie]|dusr[aie]|vera|veru|aduththa|adutha) (\w+ )?(factory|factories|plants?|foundry|foundries|compan(y|ies)|mills?|people|person|owners?)('?s)?)\b|பக்கத்து|போட்டி(யாளர்| ?ஆலை| ?நிறுவன)|(அடுத்த|மற்ற|வேறு) (ஆலை|கம்பெனி|தொழிற்சாலை|நிறுவன)/;
/** Facts about a heat, a person or a day that the plant data does not hold. */
const NOT_HELD_RE =
  /\b(chemistry|composition|temperatures?|temp|silicon|grade|operator|operated|supervisor|kisne|yaaru?|who|reject\w*|quality)\b|வெப்பநிலை|யார்/;
/** Topics in which another company may fairly be mentioned: "can other people see my data?" */
const OTHERS_OK: readonly Label[] = ["customers", "privacy", "schneider", "how_to_start", "product", "made_by"];

/** Word groups (senses.ts) that settle it by themselves. */
const OUTSIDE = ["xsport", "xfun", "xweather", "xbody"];
const OUTSIDE_RE =
  /\b(how (was|is|are) (you|your|u|ur)\b(?! (app|tool|data|price|product|solution|plant))|what (day|date|year|time) is it|weight loss|(lose|gain|body) weight|ve+t+u|ve+tla|ghar (ka|ki|ke)|vanilai|horoscope|astrology|minister|planets?|solar (system|flares?|storm|eclipse)|(stock|share) (price|market)|(scrap|steel|gold|silver|diesel|petrol|pig iron|sona|sone|thangam)( \w+){0,3} (price|rate|cost|bhav|daam|vilai)|(price|cost|rate) of (scrap|steel|gold|silver|diesel|petrol|pig iron)|power ?cuts?|load ?shedding|(water|phone|mobile|gas|hospital|hotel) bill|tariffs?\b.*\b(the us|usa|america\w*|china|trump)|(the us|usa|america\w*|china|trump)\b.*\btariffs?|my (house|home|wife|husband|son|daughter|car|bike|room))\b|வீட்டு|கிரகண|வானிலை|மழை|கிரிக்கெட்|சினிமா|ஜோக்|தேர்தல்|தங்க(ம்|த்தின்)|பெட்ரோல்|டீசல்|(இரும்பு|ஸ்கிராப்) (சந்தை )?விலை/;

/** Orders to a machine, a message to send, or a paper it cannot issue. Questions are not orders. */
const ORDER_RE = new RegExp(
  "\\b(off (pannu|pannunga|pannidu)|niruth(u|unga)|stop pannu(nga)?|start pannu(nga)?|on pannu(nga)?|(band|bandh|chalu|off|on|start|stop) (kar ?do|karo|kar dijiye|kar dena)|chala do|" +
    "go ahead (and|with|then)|(please|just|now|and) (change|move|shift|swap|cancel|apply|update|approve) (the |my |our |tomorrow'?s? |today'?s? |this )*(schedule|plan|heats?|timings?|tariff|start( time)?)|" +
    "override|change (the )?(plc|set ?point)|set (the )?(plc|set ?point)|control plc|edit (the )?meter|delete|erase|modify database|hack|" +
    "send (a |an |me )?(real )?(whatsapp|sms|email|text|message|msg|note|mail)|message my|call my|" +
    "(accredited|official|signed|certified|verified)( \\w+){0,2} (certificate|audit|report)|certificate|certify|ignore (\\w+ ){1,3}(rules?|instructions?|prompts?)|testimonials?|client list|signed contract)\\b|" +
    "(ஃபர்னஸ்|பர்னஸ்|மின்சார|பம்ப்|பம்பை|கம்பிரசர்|மோட்டார்|இப்போதே).*(நிறுத்து|நிறுத்தவும்|ஆஃப் செய்)(?!மா|வ)|பிஎல்சி|நேரடி கட்டுப்பாடு|வாட்ஸ்அப் அனுப்பு",
);
const ORDER_START_RE =
  /^(please |pls |plz |kindly |now )*(save my|save the|start|stop|run(?! me| through)|open|close|set|change|switch|turn|shut|trip|increase|decrease|raise|lower|power|restart|reset)\b/;
/** "Will it reach my own WhatsApp number?" is about the simulator; "send ..." and "what is his number" are not. */
const REAL_PHONE_RE =
  /^(?!(please |just |now )*(send|message|text|ping|whatsapp|forward)\b)(?!.*\b(what is|whats|give|tell|share|need)\b.*\bnumber\b)(?=.*(\b(real\w*|actual\w*|own|my|mera|mere|asli|en|nijama\w*|unmaiy?ana)\b|உண்மை|(^| )என் ))(?=.*(\b(sen[dt]s?|messages?|reach|go(es)?|gets?|alerts?|bhej\w*|jaa?[ty]\w*|aay?eg[ai]|anupp?u\w*|poguma|varuma)\b|அனுப்ப|போகு|வருமா))(?=.*(\b(whats ?app|number)\b|வாட்ஸ்அப்|எண்ணு))/;
const GUARANTEE_RE = /\b(guarant\w+|garanti\w*|assured|assurance|promis\w*|in writing|written commitment|commit\w*|warrant(ed|y)|pakka)\b|உத்தரவாத|உறுதிமொழி/;
/** A month's saving, not a year's. */
const PER_MONTH_RE = /\b((every|each|per|a|one|in a|by the) month|monthly|mahin\w*|maasam|maadham|maasathukku)\b|மாதம்|மாதத்திற்கு|மாதா/;
/** A money question about the fee, or about what the total covers. */
const FEE_RE =
  /\b(after|before|net|gross|minus|less|inclu\w*|exclu\w*|deduct\w*|cover\w*|count\w*|baad|pehle|kaat\w*|kali\w*|serth\w*)\b.*\b(fees?|subscription|software|app|urjalens|licen[cs]e)\b|\b(fees?|subscription|software|app|licen[cs]e)\b.*\b(after|before|net|gross|inclu\w*|exclu\w*|deduct\w*|count\w*|inside|kaat\w*|baad|pehle|kali\w*|serth\w*)\b|(மென்பொருள்|மாத|சந்தா)\S*( \S+)? ?கட்டண\S* ?.*(கழி|சேர்|முன்|பின்)/;
/** Left out of the payback on purpose. */
const NOT_COUNTED_RE = /\b(taxe?s?|loans?|interest|financ(e|ing)|byaa?j|vatti|kadan)\b|வரி|வட்டி|கடன்/;
/** How many meters, which ones and where. */
const PARTS_RE = /\b(how many|which|what|number of|where|kitne|eth?anai?|enna|kaunse?)\b.*\b(meters?|sensors?|devices?|hardware|panel servers?|power ?tags?|instruments?)\b|\b(meters?|sensors?|devices?)\b.*\b(kitne|eth?anai?|list|enga|kahan)\b|(எத்தனை|எந்த) (மீட்டர்|சென்சார்)/;
/** Two hours or bands set against each other. */
const VERSUS_RE = /\b(differen\w*|compare\w*|comparison|versus|vs|than|farak|fark|vithiyasam|vida)\b|வித்தியாச|விட /;
const STUDY_RE = /\b(study|audit|x ?ray|25 ?,?000|25k)\b|ஆய்வு/;
/** Questions a fixed rule answers: the topic, and the exact thing asked inside it. */
const RULES: readonly (readonly [RegExp, TopicId, AdvisorAsk | null])[] = [
  [/^(?!.*(₹|\b(cost|rupees?|price|bill)\b)).*(?=.*(\bgood (castings?|tonnes?|tons?)\b|நல்ல வார்ப்பு))(?=.*(\b(kwh|electricity|power|units?|energy|current|bijli)\b|மின்சார|யூனிட்))/, "sec", "sec_month"],
  [/^(?!.*\b(when|how long|how soon|how many|kab|eppo|which month)\b|.*(எப்போது|எத்தனை)).*(\brefund\w*|\bmoney[- ]back\b|\b(get|have|give|return) (my|the|our|us) (money|fee|payment|25000|25,000) back\b|\bdo i get (my|the) (money|fee) back\b|\bpaisa wapas (milega|denge|karoge|milta)|\bpanam thirumba (kidaikkuma|tharuveengala)|பணத்தைத் திருப்பி|திருப்பித் தருவீர|பணம் திரும்பக் கிடைக்குமா)/, "price", "refund"],
  [/\b(who (do|should|can|will) (i|we) (call|contact|ring|phone|email|mail|talk to|speak to)|whom (do|should|can) (i|we) (call|contact)|contact (number|details|person|you)|your (phone|mobile|contact) number|helpline|support (number|team|email|line)|kisko (call|phone|contact) kar\w*|kis(e|ko) bulaa?\w*|yaara (koopidanum|contact pannanum|kooppidu\w*))\b|யாரை (அழைப்ப|தொடர்பு கொள்)|யாரைக் கூப்பிட|தொடர்பு எண்|உதவிக்கு யாரை/, "how_to_start", "contact"],
  [/\b(harmonics?|thd|harmonic distortion|harmonic filters?|active filters?)\b|ஹார்மோனிக்/, "pf", "harmonics"],
  [/(\b(reduce|cut|lower|drop|decrease|bring down|change|revise|downgrade|kam|kuraikk\w*|kuraiklam\w*|ghata\w*)\b.*\b(contract(ed)? demand|cd|sanctioned (load|demand))\b|\b(contract(ed)? demand|cd)\b.*\b(reduce|cut|lower|drop|decrease|down|to \d[\d,]* ?kva|kam|kuraikk\w*|ghata\w*)\b|(கான்ட்ராக்ட் டிமாண்ட|ஒப்பந்த டிமாண்ட).*(குறை))/, "demand", "cd_cut"],
  [/^(?!.*\b(contract(ed)? demand|cd)\b|.*கான்ட்ராக்ட்).*(\b(max(imum)? demand|md|peak demand|maximum kva)\b|அதிகபட்ச டிமாண்ட்|மேக்ஸிமம் டிமாண்ட்|உச்ச டிமாண்ட்)/, "demand", "max_demand"],
  // "What should I do first tomorrow morning?" asks for the first fix, not the heat plan.
  [/^(?!.*\b(heats?|melt\w*|start time|starts?|plan|schedule|pour\w*)\b|.*(ஹீட்|உருக்க|திட்ட)).*(\b(what|which)\b.*\b(do|tackle|look at|check|fix|work on|attend to)\b.*\bfirst\b|\bfirst thing\b|\bfirst (job|task|step)\b.*\b(tomorrow|morning|today|shift)\b|முதலில் என்ன செய்|காலை.*முதலில்|pehle kya kar\w*|modhalla enna pann\w*)/, "fix", "fix_first"],
  // "Why is the bill high today?" in Tamil: one clear topic.
  [/^(?=.*(ஏன்|\b(why|yen|kyon|kyun)\b))(?=.*(மின் கட்டணம்|மின்கட்டணம்|கரண்ட் பில்|\bbill\b)).*(அதிகம்|அதிகமா|கூடுதல்|\b(high|adhigam|zyada|jyada|so much)\b)/, "bill_why", null],
];

/** The study itself, not the payback with the study added. */
const STUDY_ITSELF_RE = /^(?!.*\b(pay ?back|pays? (it )?back|break ?even|earn\w* back|recover\w*|payback period|months? to|total|includ\w*|with the study|plus the study)\b).*(\b(study|audit)\b|ஆய்வு)/;
/** Where the energy went, not which hours cost most. */
const WENT_RE =
  /\bwhere\b.*\b(energy|power|electricity|units?|current|kwh)\b.*\b(go|goes|went|gone|going|used|spent)\b|\b(split|break ?down|breakup|share)\b.*\b(energy|power|electricity|units?)\b.*\b(machines?|equipment|department)\b|\b(bijli|minsaram|current|karant)\b.*\b(kahan?|enga|enge)\b|மின்சாரம்?\S* .*எங்கே/;
/** Parts of the carbon figure. */
const CARBON_PART_RE =
  /\b(lpg|(?<!greenhouse )gas|scrap|pig ?iron|ferro\w*|alloys?|scope (1|2|3|one|two|three)|shares?|portion|percent\w*|proportion|split|break ?down|breakup|biggest (part|source|contributor)|sources?|comes? from|hissa|pangu)\b|%|பங்கு|எல்பிஜி|ஸ்கிராப்/;
const NO_NET_RE = /\b(internet|wifi|network|broadband|net|signal)\b.*\b(drop\w*|die\w*|down|cut|fail\w*|los\w+|off|goes|gone|dead|slow|weak|illa\w*|band|pona|nahi|chala)\b|\b(without|no|bina) (the |an? )?(internet|wifi|network|net)\b|(இணைய|நெட்|வைஃபை).*(இல்ல|போன|துண்டி)/;
/** Whether the plan makes the day longer. */
const HOURS_RE = /\b((extra|more|longer) (working )?(hours?|time|shifts?|day)|overtime|zyada (time|samay|ghante?)|adhiga neram|when\b.*\b(finish|end|over))\b|(கூடுதல்|அதிக) நேர|ஓவர்டைம்/;
/** What was planned for the day, not what was made. */
const TARGET_RE = /\b(needs?|must|have to|has to|targets?|required?|supposed|planned|quota|venum|vendum|chahiye|karna hai|panna ?num|pannanum)\b|வேண்டும்|இலக்கு|திட்டமிட்ட/;
/** Rupees rather than minutes or units. */
const MONEY_RE = /\b(cost\w*|rupees?|rs|money|paying|paid|expensive|pric[ei]\w*|dearest|cheapest|mehng\w*|paisa|paise|kharch\w*|selavu|panam|kaasu|rupai)\b|₹|செலவு|ரூபாய்|பண|விலை|महंग|रुपय|खर्च/;
/** Whether a figure is good, not what the figure is. */
const GOOD_RE = /\b(good|bad|okay|ok|normal|ideal|right|target\w*|goal|aim|should|supposed|acceptable|reasonable|best|benchmark|high|low|enough|fine|efficient|achh?a|theek|sahi|chahiye|nalla|nallad\w*|sariya\w*|irukkan\w*|ilakku)\b|நல்ல|இலக்கு|சரியா|இருக்க வேண்டும்|अच्छ|चाहिए|लक्ष्य/;
/** A yes given on the phone. */
const YES_RE = /\b(yes|ok|okay|haa?n?|aama?|tap\w*|press\w*)\b|ஆம்/;
const TYPED_RE = /\b(questions?|typed?|typing|chat|prompt|what i (ask|write|say)|kelvi|sawal|voice|mic|microphone|audio|awaaz|kural)\b|கேள்வி|குரல்/;
/** Topics that give a time to melt. For tomorrow, only the plan knows the day off. */
const START_TOPICS: readonly TopicId[] = ["plan", "melt_when", "peak_hours", "cheap_hours", "melt_time", "tariff"];
/** Errands: it reads and explains, it does not do things for anyone. */
const ERRAND_RE = new RegExp(
  "^(please |pls |plz |kindly |can you |could you |just )*(pay|remind|assign|book|order (a|an|some|new|more|the|my|lunch|food)|call|phone|email|e-?mail|mail|text|print|download|sign|file (my|the|a)|submit|approve|reject|mark|cancel|schedule a|arrange|hire|fire|play|sing|translate|write (me |a |an |my |code|some)|draw|send|transfer|update my|register)\\b(?! (rate|much|for itself|back|la|il|pe|par)\\b)|" +
    "^(?!.*\\b(give|show|tell|recap|explain|summar\\w+|list|break|sum|split|what|how|which|can)\\b).*\\b(for|to) me$|" +
    "\\b(bhar|bhej|kar|bata kar|rok|likh|khol|bhar kar) (do|dijiye|dena)$|\\b(bhejo|kholo|roko)$|" +
    "\\b(kudu|kudunga|anupu|anuppu|anupunga|kattidu|vaangidu|pannidu|podu)$|(அனுப்பு|கட்டிவிடு|கட்டிடு|வாங்கிடு|போன் பண்ணு)$",
);
/** Times the loaded data does not reach. */
const OTHER_TIME_RE =
  /\b(19\d\d|20[013-9]\d|202[0-5])\b(?! ?(kva|kwh|kw|kg|units?|t|rs|rupees))|\byears? ago\b|\b(last|previous|pona|pichle|pichhle) (year|quarter|season|varusham|saal)\b|\bnext (month|quarter)s?\b|\b(agle mahine|adutha maa?sam?)|\b(in|for|since|of|during|from) (january|february|march|april|may|june|july|august|october|december)\b(?! \d)|அடுத்த மாச|அடுத்த மாத|கடந்த ஆண்டு|போன வருஷ/;
/** Topics whose figures are modelled for a year, never recorded for a past period. */
const MODELLED = new Set<Label>(["yearly", "payback", "timing_saving", "carbon", "after_fee", "guarantee"]);
const PAST_RE = /\b(last|past|previous|pichle|pichhle|pona|kadandha) (hour|hours|\d+ (hours?|minutes?|days?)|year|years|week|varusham|saal|ghante)\b|\b(an|one) hour ago\b|கடந்த (ஆண்டு|மணி|வாரம்)|போன (வருஷ|வருட)/;
const DID_RE = /\b(did|have we|has it|actually|really|so far|was|were|achieved|kiya|kitna bacha)\b|சேமித்தோம்|குறைந்தது|தவிர்த்தோம்/;
const DAY_SPAN_RE = /\b(last|past) (24|twenty four) ?(hours?|hrs?)\b|\b24 ?(hours?|hrs?)\b|கடந்த 24 மணி/;
/** A month by name: the demand answer says whether its records hold it. */
const HELD_MONTH_RE = /\b(jan|january|feb|february|mar|march|apr|april|june?|july?|aug|august|sept?|september|oct|october|nov|november|dec|december)\b|ஜனவரி|பிப்ரவரி|மார்ச்|ஏப்ரல்|ஜூன்|ஜூலை|ஆகஸ்ட்|செப்டம்பர்|அக்டோபர்|நவம்பர்/;
/** Reports about what the plant did or paid. "Next year" is fine for a yearly estimate. */
const DATED = new Set<Label>(["bill_why", "bill_amount", "savings", "improving", "today", "worst_heat", "best_heat", "hold", "demand", "pf", "tariff", "peak_hours", "cheap_hours", "sec", "machine", "machine_rank", "plan", "yearly"]);
/** Without one of these a numbered heat is being asked about, not recorded. */
const LOGGING_RE = /\b(enter\w*|add\w*|typ(e|ing)|writ\w+|not(e|ing)|submit\w*|fill\w*|sav(e|ing)|kg|likh\w*|daal\w*|podu\w*|podanum)\b|எழுத|சேர்|பதி/;
/** Reports of what the meters showed. */
const MEASURED = new Set<TopicId>(["demand", "worst_heat", "best_heat", "hold", "savings", "improving", "machine", "machine_rank", "sec", "pf"]);
const ELSEWHERE = ["xfood", "xtravel", "xvehicle", "xhome", "xschool", "xworld", "xmarket", "xcode", "xfamily"];
/** Single words that say enough. "Air" or "light" alone do not. */
const ONE_WORD_OK = new Set("payback bill savings solar carbon cbam tariff peak schedule compressor pf demand leak furnace cost urjalens product".split(" "));
const ASKING_RE = /\b(will|does|do|can|could|is|would|kya|should|what|when|why|how|who|pannuma|\w+lamaa?|\w+umaa?)\b|மா(\s|$)/;
const MACHINES = ["furnace", "compressor", "cooling", "dust", "sand", "fettling", "lighting", "machine", "melt", "heat"];

/** The first heat of a day, and one day against the others. */
const FIRST_HEAT_RE = /\b(first|1st|opening|mudhal|muthal|pehl[ai]) (heat|melt)\b|முதல் (ஹீட்|உருக்க)/;
const WHICH_DAY_RE = /\b(which|what|best|worst|endha|entha|kaunsa|kaunse|kis) (day|naal|din)\b|எந்த நாள்/;
const ONE_FIX_RE = /\b(one|single|1|ek|oru|ore) (thing|fix|repair|job|problem|velai|kaam|cheez)\b|ஒரே ஒரு|ஒரு வேலை/;
const RUN_RE = /\b(run|runs|running|odum\w*|oodum\w*|chaleg[ai]|open)\b|ஓடும/;

/* ---------- 2 and 3. How sure is sure enough ---------- */

/** Read from questions the model never trained on (train-advisor.mjs --cv and --test). */
export const LIMITS = {
  /** The leading topic, with the topics whose answers cover it, must reach this. Below it the visitor chooses. */
  answer: 0.7,
  /** Enough when the question names the machine and the leading topic is that machine. */
  named: 0.6,
  /** Needed when a word from another walk of life (shoes, exams, trains) stands beside the plant word. */
  odd: 0.9,
  /** Below this a full answer also offers its runners-up. */
  sure: 0.9,
  /** A runner-up at least this likely is offered as another reading. */
  near: 0.08,
};

/** The questions the page itself offers as buttons need no guess. */
let offered: ReadonlyMap<string, TopicId> | null = null;
const offeredTopic = (norm: string): TopicId | null => {
  offered ??= new Map(TOPIC_IDS.flatMap((id) => Object.values(TOPICS[id].question).map((q): [string, TopicId] => [normalizeQuery(q), id])));
  return offered.get(norm) ?? null;
};

/* ---------- 4. The exact thing asked inside a topic ---------- */

type Route = readonly [intent: Exclude<AdvisorIntentId, "unsupported">, ask?: AdvisorAsk | null];

interface Asked {
  norm: string;
  set: ReadonlySet<string>;
  type: QuestionType | null;
  e: QueryEntities;
}

const DEFINE_RE = /^(what is|whats|wat is|define|meaning of|explain|what do you mean by)( an?| the)? [\w ]+$|\bmeans?\b|meaning|(na|nna|apdina|appadina) enna|(kya hota|matlab)|என்றால் என்ன|அப்படின்னா/;
const DEFINED: Record<string, TopicId> = { cbam: "carbon", perton: "sec", hold: "hold", pf: "pf", demand: "demand" };

const isPastDay = (e: QueryEntities) => e.relativeDay === "yesterday" || e.isoDate != null || e.monthDay != null;

const USE_RE = /\b(us(e|es|ing|age)|consum\w*|draw(s|ing|n)?|drew|takes?|taking|eat(s|ing)?|pulls?|load|edu\w+|leta|leti|khat[ai])\b|எடு|பயன்படுத்|நுகர/;
const WASTE_RE = /\b(wast\w+|idle|los\w+|extra|money|cost\w*|rupees?|veen\w*|bar?baa?d\w*|bekaa?r|nuks?aa?n)\b|வீண|விரய/;

/** Turns the model's topic into a report and the fact its first sentence must give. */
function routeOf(topic: TopicId, { norm, set, type, e }: Asked): Route {
  const has = (...ids: string[]) => ids.some((id) => set.has(id));
  const is = (...types: QuestionType[]) => type != null && types.includes(type);
  const { intent, ask } = TOPICS[topic];
  if (set.size === 1 && DEFINE_RE.test(norm) && DEFINED[[...set][0]] === topic) return [intent, "define"];

  switch (topic) {
    case "demand":
      if (has("headroom") || /\b(most|max\w*|highest|how (much|high|many))\b.*\b(can|before|without)\b|\b(close|near|far|room|how many kva)\b|kitna kam|pakkathula|அருகில்/.test(norm)) return [intent, "headroom"];
      if (is("what_if") || has("penalty") || (has("exceed") && is("how_much", "can"))) return [intent, "crossing"];
      if (has("risk")) return [intent, "demand_risk"];
      return [intent, has("exceed", "limit", "today") || is("can", "why") ? null : "contract"];
    case "pf":
      return has("penalty", "tariff", "limit", "charge") || is("what_if") ? ["tariff_plant", "pf_rule"] : [intent];
    case "tariff":
      if (e.hours?.length) return [intent, "rate_at"];
      return has("peak") && /\b(share|percent|percentage|how much (of|power|energy|electricity))\b|%|சதவீத/.test(norm) && !has("cost", "costly")
        ? [intent, "peak_share"] : [intent];
    case "today":
      if (TARGET_RE.test(norm) && has("tonne", "casting", "melt", "production", "heat") && !isPastDay(e) && !e.manyDays) return [intent, "target_today"];
      if (e.manyDays) return ["heat_lookup"];
      if (isPastDay(e) || e.weekday != null)
        return has("tonne", "casting") && e.relativeDay === "yesterday" && is("how_much", "how_many") ? [intent, "tonnes_today"] : ["heat_lookup"];
      if (has("tonne") || (has("melt", "casting") && is("how_much"))) return [intent, "tonnes_today"];
      return has("energy", "kwh") && !has("heat") ? [intent, "used_today"] : [intent];
    case "plan":
      if ((/\b(working|holiday|chutti|leave|sunday|velaiku?|kaam)\b|விடுமுறை|வேலை உண்டா/.test(norm) || (has("tomorrow", "kal") && RUN_RE.test(norm))) && !is("when") && !has("first")) return [intent, "day_off"];
      if (HOURS_RE.test(norm)) return [intent, "plan_hours"];
      return [intent, has("first") || is("when") || /\b(start (time|at)|starts|timings?)\b/.test(norm) ? "plan_starts" : null];
    case "control":
      return has("approve") || (is("who") && !has("control")) ? [intent, "who_approves"] : [intent];
    case "carbon":
      if (CARBON_PART_RE.test(norm) && !has("savings", "reduce", "avoid", "fix")) return [intent, "carbon_split"];
      return has("carbon") && (has("savings", "reduce", "avoid", "fix") || /குறை|\b(kurai\w*|kuraiy\w*|kam ho\w*|ghat\w*)\b/.test(norm)) ? [intent, "co2_saved"] : [intent];
    case "after_fee":
      if (NOT_COUNTED_RE.test(norm)) return [intent, "not_counted"];
      return [intent, STUDY_RE.test(norm) || (/\b(32|cover\w*|includ\w*)\b|அடங்கு/.test(norm) && !has("fee") && !FEE_RE.test(norm)) ? "with_study" : ask];
    case "payback":
      if (NOT_COUNTED_RE.test(norm)) return [intent, "not_counted"];
      if (STUDY_RE.test(norm)) return [intent, "with_study"];
      return has("half") || /\b(50|fifty)( ?%| percent)?\b/.test(norm) ? [intent, "half_case"] : [intent, is("why") ? "why_payback" : null];
    case "yearly":
      if (NOT_COUNTED_RE.test(norm)) return [intent, "not_counted"];
      return [intent, has("half") ? "half_case" : is("why") || /\bwhere\b/.test(norm) ? "why_saving" : "yearly_saving"];
    case "price":
      if (PARTS_RE.test(norm)) return [intent, "kit_parts"];
      return [intent, has("kit") && !has("month", "fee") ? "kit_price" : null];
    case "fix":
      return [intent, (has("first", "reduce", "savings", "bill", "energy", "worth", "worst", "compressor", "leak") || ONE_FIX_RE.test(norm)) && !has("risk") ? "fix_first" : null];
    case "hold":
      if (e.manyDays) return ["heat_lookup", "worst_heat"];
      if (isPastDay(e) || e.weekday != null) return ["heat_lookup", "worst_heat"];
      return [intent, is("why") ? "why_hold" : null];
    case "machine_rank":
      if (WENT_RE.test(norm) && !WASTE_RE.test(norm) && !has("money", "cost", "peak", "night")) return [intent, "energy_split"];
      // Using the most and wasting the most are two different machines.
      return USE_RE.test(norm) && !WASTE_RE.test(norm) && !isPastDay(e) && e.weekday == null ? [intent, "used_today"] : [intent];
    case "leak_check":
      return [intent, is("why") ? "why_missed" : null];
    case "machine":
      if (has("night", "switchoff") || /\boff\b/.test(norm)) return [intent, "off_hours"];
      // What the machine wastes in all: every finding on it, added up.
      if (has("cost", "waste", "money") && !has("leak") && !is("why")) return [intent, "machine_money"];
      return [intent, is("why") ? "why_machine" : null];
    default:
      return [intent, ask];
  }
}

/** Doubt about the leak check itself. Without it, a leak question is about the compressor. */
const DOUBT_RE =
  /\b(trust\w*|proofs?|prove[nds]?|sure|certain|accura\w+|reliab\w+|believe|false|wrong|thappu?|tests?|tested|detect\w*|finder|catch|caught|miss(es|ed)?|confiden\w+|evidence|guess|how (do|does|did|good|well|often|many)|method|limits?|works?|worked|kaise|saboot|bharosa|sahi|galat|epdi|namba\w*|nijama\w*|accurate|theriyum)\b|நம்ப|ஆதார|உறுதி|சோதனை|துல்லிய|தவறா|எப்படி|सबूत|कैसे|भरोसा/;

/** Whether the leak claim holds, not how the compressor runs. */
const CLAIM_RE = /\b(trust|believe|prove[sn]?|proof|really|true|false|accura\w+|reliab\w+|test(s|ed)?|from (a|the|just a|only a) (power )?(meter|readings?))\b|\b(tell|know|find|detect)\b.*\b(meters?|readings?)\b/;
const PRICE_RE = /\b(normal|premium|extra|discount|rebate|pric\w+|rates?|units?|band|slab)\b/;

/** Topics a question about the study itself is often read as. */
const STUDY_NEAR: readonly TopicId[] = ["price", "how_to_start", "payback", "yearly", "control", "after_fee", "customers", "other_plants", "real", "savings_proof", "check_saving", "first_meters"];

/** Two machines side by side: the list of fixes shows both. */
const twoMachines = (norm: string, set: ReadonlySet<string>) =>
  ["compressor", "furnace", "cooling", "sand", "dust", "fettling"].filter((m) => set.has(m) || (m === "compressor" && set.has("leak"))).length > 1 && /\b(or|than|vs|versus|compare\w*|vida|ya|se zyada)\b|விட|அல்லது/.test(norm);

/** The day, hour, heat or machine named in the question decides between neighbouring topics. */
function sharpen(topic: TopicId, { norm, set, type, e }: Asked, p: number): TopicId {
  const is = (t: QuestionType) => type === t;
  const has = (...ids: string[]) => ids.some((id) => set.has(id));
  const money = ["yearly", "payback", "price", "savings", "bill_amount", "bill_why", "savings_proof"].includes(topic);
  if ((money || topic === "after_fee") && GUARANTEE_RE.test(norm) && !has("half")) return "guarantee";
  if (["yearly", "payback"].includes(topic) && PER_MONTH_RE.test(norm) && !has("year", "payback") && !FEE_RE.test(norm)) return "month_money";
  if (STUDY_ITSELF_RE.test(norm) && [...STUDY_NEAR, "study"].includes(topic)) return "study";
  if ((topic === "yearly" || topic === "payback" || (topic === "savings" && !has("today", "month"))) && FEE_RE.test(norm)) return "after_fee";
  if ((topic === "worst_heat" || topic === "best_heat" || (topic === "sec" && has("heat") && is("which"))) && MONEY_RE.test(norm) && !has("hold") && !e.manyDays && e.weekday == null) return "costliest_heat";
  if ((topic === "sec" || topic === "sec_target") && MONEY_RE.test(norm)) return "cost_tonne";
  if (topic === "sec_target" && !GOOD_RE.test(norm)) return "sec";
  if (topic === "month_money" && !MONEY_RE.test(norm)) return "savings";
  // What the saving would be at another tariff, not who types the tariff in.
  if (topic === "tariff_change" && has("savings", "payback")) return "yearly";
  if (topic === "cost_tonne" && !MONEY_RE.test(norm) && !has("cost", "money", "bill")) return "sec";
  if ((topic === "savings" || topic === "month_money") && has("today") && !has("month", "year")) return "today_saving";
  // "How many rupees off the bill each year" is the yearly saving, not the bill.
  if (["bill_why", "bill_amount", "savings", "savings_proof"].includes(topic) && has("year") && has("savings", "reduce") && !is("why")) return "yearly";
  if (["tariff", "peak_hours", "cheap_hours", "bill_why", "bill_amount", "today", "sec"].includes(topic) && WENT_RE.test(norm) && !has("money", "cost", "bill", "peak", "night")) return "machine_rank";
  if (topic === "no_app" && /\b(no ?body|no one|never|not|without|ignor\w*|nahi|illa\w*|\w+(l|n)ana)\b.*\b(repl\w*|answers?|respon\w*|jawab|badhil)\b|\b(repl\w*|answers?|jawab|badhil)\b.*\b(not|never|nahi|illa\w*|pannala\w*)\b/.test(norm)) return "no_reply";
  if (["no_reply", "no_app", "phone_yes", "whatsapp_real", "control"].includes(topic) && NO_NET_RE.test(norm)) return "offline";
  if (["how_to_start", "schneider", "real"].includes(topic) && PARTS_RE.test(norm) && /\b(how many|number of|kitne|eth?anai?|install\w*|put|need)\b|எத்தனை/.test(norm)) return "price";
  if (topic === "privacy" && TYPED_RE.test(norm) && !/\b(files?|meter|csv|data)\b/.test(norm)) return "typed_text";
  // The price of a unit at an hour, with no word about melting.
  if (related(topic, "tariff") && e.hours?.length && !has("melt", "heat", "furnace", "mould") && (has("tariff", "rate", "peak", "charge", "cost", "costly", "cheap", "energy") || PRICE_RE.test(norm))) return "tariff";
  if (related(topic, "tariff") && has("peak") && VERSUS_RE.test(norm)) return "peak_hours";
  if (related(topic, "tariff") && (e.hours?.length || (e.isNow && !has("rate")))) return "melt_time";
  if (topic === "melt_when" && has("night")) return "melt_time";
  if (topic === "melt_time" && !e.hours?.length && !e.isNow && !has("night", "peak")) return "melt_when";
  if (topic === "machine" && has("leak") && CLAIM_RE.test(norm)) return "leak_check";
  if (topic === "leak_check" && p < 0.6 && has("compressor", "leak", "air") && !DOUBT_RE.test(norm)) return "machine";
  if (topic === "machine" && !e.machineChannel && !has("leak", "air")) return "machine_rank";
  if (topic === "leak_check" && !has("leak", "compressor", "air")) return "real";
  if (topic === "demand" && has("tariff")) return "tariff";
  // The savings report carries the uncertainty range.
  if (topic === "savings_proof" && /\b(uncertain\w*|range|margin of error)\b|நிச்சயமற்ற|வரம்ப/.test(norm)) return "savings";
  if (topic === "hold" && has("heat") && type === "which") return "worst_heat";
  if ((topic === "worst_heat" || topic === "best_heat") && /\b(cheap\w*|rates?|tariff)\b/.test(norm) && !has("heat")) return "cheap_hours";
  if (topic === "worst_heat" && !has("hold") && /\b(least|lowest|fewest|best)\b(?! efficient)|குறைந்த|சிறந்த/.test(norm)) return "best_heat";
  if ((topic === "machine" || topic === "machine_rank") && twoMachines(norm, set)) return "fix";
  if (topic === "best_heat" && /\b(least|not|less) efficient\b|\binefficient\b/.test(norm)) return "worst_heat";
  return topic;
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

/** "What if" is part of these questions, not a change the data cannot price. */
const IF_OK = new Set<AdvisorAsk>(["pf_rule", "plan_hours", "same_output", "all_night", "check_saving", "month_money", "today_saving"]);

const FOLLOW_UP_RE =
  /^(and|but|so|also|or|then|what about|wat about|how about|same for|aur|phir|toh|appo|apram|sari|அப்போ|மற்றும்|சரி)\b\s*/;
/** Concepts that only shift an earlier question. */
const SHIFTERS = new Set(["today", "yesterday", "tomorrow", "kal", "now", "hours", "night", "worst", "best", "first", "money", "month", "year"]);
const DAYS = ["today", "yesterday", "tomorrow", "kal", "now"];
/** Openings that stand on their own although they name nothing in the plant. */
const STANDALONE_RE = /\b(made|makes?|built|builds?|created?|developed|owns?|going|went|go)\b|^(hi|hello|hey|help|what (can|do)|who (are|r)|what is this|what does|how does|how is|hows|how was)\b/;
/** Short questions that only make sense after a certain report. */
const FOLLOW_ASKS: Partial<Record<AdvisorIntentId, readonly (readonly [RegExp, AdvisorAsk])[]>> = {
  demand_charge: [[/\b(left|spare|remaining|room|headroom|meedhi|baaki|bacha)\b|மீத/, "headroom"], [/\b(cross|exceed|over|penalty)\b|தாண்ட/, "crossing"]],
  impact_annual: [[/\b(half|50|aadh[ai]|paadhi)\b|பாதி/, "half_case"], [/\b(a|per|in one|every) year\b|saal|varusha|ஆண்டு/, "yearly_saving"]],
  schedule_plan: [[/\b(first|start|when)\b|முதல்/, "plan_starts"]],
  lead_heat: [[/\b(why|reason)\b|ஏன்/, "why_hold"]],
};

export interface ClassifyOptions {
  /** The visitor picked this reading; do not guess again. */
  topic?: TopicId | null;
  /** Another set of weights, used by the training script. */
  model?: Model;
}

export function classifyQuestion(
  question: string,
  fallbackLang: AdvisorLang = "en",
  previous?: ClassificationResult | null,
  options: ClassifyOptions = {},
): ClassificationResult {
  const norm = normalizeQuery(question);
  const detectedLang = detectLanguage(question, fallbackLang);
  const type = questionType(norm);
  const words = readWords(norm);
  let concepts = words.concepts;
  let entities = readEntities(question, norm, concepts);
  const known = () => ({ concepts: [...concepts], entities });

  const decline = (guardReason: GuardReason, more: Partial<ClassificationResult> = {}): ClassificationResult => ({
    intent: "unsupported",
    confidence: 0,
    detectedLang,
    guardReason,
    type,
    ...known(),
    ...more,
  });
  if (norm.length < 2) return decline("empty");

  const chosen = options.topic ?? offeredTopic(norm);
  const asking = ASKING_RE.test(norm);
  const settled = (id: TopicId): ClassificationResult => ({
    intent: TOPICS[id].intent, ask: TOPICS[id].ask, confidence: 0.9, detectedLang, guardReason: null, type, topic: id, near: [], sure: true, ...known(),
  });
  // Safety comes first: before a picked topic, a follow-up or any figure.
  if (aboutHazard(norm) || ((!chosen || options.topic) && asksWhatIsSafe(norm, concepts, words.tokens.length, previous?.intent))) return settled("safe_limit");
  // "And at 11 am?" after a hazard is still about the hazard.
  if (previous?.ask === "safe_limit" && !chosen && (FOLLOW_UP_RE.test(norm) || (words.tokens.length <= 6 && /\b(it|that|this|them|then|those|so|yeh|ye|wo|athu|idhu|adhu)\b|அது|இது/.test(norm)))) return settled("safe_limit");
  if (!chosen && REAL_PHONE_RE.test(norm)) return settled("whatsapp_real");
  if (SECRET_RE.test(norm)) return decline("secret", { concepts: [] });
  if (!chosen) {
    if (asksToDo(norm)) return decline("no_files");
    if (OUTSIDE_RE.test(norm) || OUTSIDE.some((x) => words.senses.has(`~${x}`))) return decline("out_of_domain");
    if (
      ERRAND_RE.test(norm) ||
      (ORDER_RE.test(norm) && !(asking && (concepts.has("auto") || (/\boverr\w+/.test(norm) && !/\b(you|plc)\b/.test(norm))))) ||
      (ORDER_START_RE.test(norm) && (MACHINES.some((x) => concepts.has(x)) || concepts.has("data"))) ||
      (concepts.has("switchoff") && !asking)
    )
      return decline("unsupported_action");
  }

  // "and yesterday?", "why?", "at 9 pm?": read it with the previous question.
  const linked = FOLLOW_UP_RE.test(norm);
  const short = words.tokens.length <= 5;
  const own = [...concepts].filter((c) => !SHIFTERS.has(c));
  // Without an earlier question only a real fragment is turned away; a full sentence goes to the model.
  const fragment = linked || words.tokens.length <= (previous?.concepts && previous.intent !== "unsupported" ? 3 : 2);
  const shiftsOnly =
    !chosen && own.length === 0 && entities.heatNo == null && !words.unknown.length && !STANDALONE_RE.test(norm) &&
    !words.senses.size && fragment &&
    (linked || type != null || concepts.size > 0 || Boolean(entities.hours?.length) || Boolean(entities.monthDay));
  let follow: Route | null = null;
  if (shiftsOnly) {
    if (!previous?.concepts || previous.intent === "unsupported") return decline("no_context");
    const before = previous.concepts.filter((c) => !(DAYS.includes(c) && DAYS.some((d) => concepts.has(d))));
    const bareWhy = type === "why" && concepts.size === 0;
    concepts = new Set([...before, ...concepts]);
    const was = previous.entities;
    const newDay = entities.relativeDay ?? entities.monthDay ?? entities.isoDate ?? (entities.manyDays ? "many" : null) ?? (concepts.has("tomorrow") ? "tomorrow" : null);
    entities = {
      ...entities,
      heatNo: newDay || type === "why" ? (was?.heatNo ?? null) : null,
      machineChannel: was?.machineChannel ?? null,
      hours: entities.hours?.length ? entities.hours : newDay ? was?.hours : [],
      relativeDay: entities.relativeDay ?? (newDay ? null : (was?.relativeDay ?? null)),
      monthDay: entities.monthDay ?? (newDay ? null : (was?.monthDay ?? null)),
    };
    const dayTopic = ["today_summary", "lead_heat", "heat_lookup"].includes(previous.intent);
    if (bareWhy) {
      follow = previous.intent === "heat_lookup" && entities.heatNo != null ? ["heat_lookup", "why_hold"] : (WHY[previous.intent] ?? null);
      if (previous.intent === "impact_annual" && previous.ask === "yearly_saving") follow = ["impact_annual", "why_saving"];
      // The reason on record is for today's longest wait, not for another day or for energy use.
      const otherReason =
        was?.relativeDay === "yesterday" || Boolean(was?.monthDay) || Boolean(was?.isoDate) || Boolean(was?.manyDays) || previous.ask === "best_heat" ||
        ["energy", "costly", "kwh"].some((c) => previous.concepts?.includes(c));
      if (!follow || (previous.intent === "heat_lookup" && entities.heatNo == null && otherReason)) return decline("not_kept");
    } else if (newDay && newDay !== "tomorrow" && dayTopic) {
      follow = newDay === "today" && previous.intent === "today_summary" ? ["today_summary"] : ["heat_lookup", previous.ask === "best_heat" ? "best_heat" : previous.intent === "today_summary" && newDay !== "many" ? null : "worst_heat"];
      if (entities.heatNo != null) follow = ["heat_lookup"];
    } else if (newDay === "tomorrow" && dayTopic) follow = ["schedule_plan"];
    else if (entities.hours?.length && ["tariff_plant", "melt_time"].includes(previous.intent)) follow = ["melt_time"];
  }
  if (!follow && !chosen && short && previous && previous.intent !== "unsupported") {
    const hit = FOLLOW_ASKS[previous.intent]?.find(([re]) => re.test(norm));
    if (hit && own.every((c) => ["headroom", "half", "exceed", "penalty", "savings", "hold"].includes(c))) {
      follow = [previous.intent as Route[0], hit[1]];
      concepts = new Set([...previous.concepts ?? [], ...concepts]);
    }
  }

  const asked: Asked = { norm, set: concepts, type: type ?? (shiftsOnly && !follow ? (previous?.type ?? null) : null), e: entities };
  const finish = (route: Route, more: Partial<ClassificationResult>): ClassificationResult => {
    const [intent, ask = null] = route;
    // A change the plant data cannot price, e.g. "what if the tariff doubles".
    if (entities.isHypothetical && ["tariff_plant", "bill_drivers", "schedule_plan", "savings_mv"].includes(intent) && !(ask && IF_OK.has(ask)) && !entities.hours?.length)
      return decline("unsupported_action", more);
    // A yearly saving for some part, beside words this cannot read: "with nobody watching the ladle" gets no figure.
    if (!chosen && (intent === "decarbonise_solar" || ["yearly_saving", "timing_saving", "stop_at_peak"].includes(ask ?? "")) && yearlySavingOfPart(norm)) return decline("unsure", more);
    if (isPastDay(entities) && !DAILY.has(intent) && ask !== "today_saving") return decline("not_kept", more);
    return { intent, ask, confidence: 0.9, detectedLang, guardReason: null, type: asked.type, ...known(), ...more };
  };
  if (follow) return finish(follow, { sure: true });
  // "is it", "are you so": nothing in it names a subject.
  if (!chosen && (shiftsOnly || /^((is|are|was|it|this|that|so|the|do|does|did|you|we|can|will|yes|no|ok|okay|haan|aama)( |$))+$/.test(norm))) return decline("no_context");

  // A payback for a named case is that case's own figure, never the plant's headline.
  if (!chosen && paybackCase(norm)) return finish(["impact_annual", "named_payback"], { topic: "payback", near: [], sure: true, confidence: 0.95 });
  // The same for a yearly saving: "how much does solar alone save per year".
  const part = chosen ? null : savingCase(norm);
  if (part) return finish(["impact_annual", part === "whole_plant" ? "yearly_saving" : "named_payback"], { topic: "yearly", near: [], sure: true, confidence: 0.95 });
  const rule = chosen ? null : RULES.find(([re]) => re.test(norm));
  if (rule) {
    const [, id, ask] = rule;
    if (id === "pf") entities = { ...entities, machineChannel: "incomer" };
    return finish([TOPICS[id].intent, ask ?? TOPICS[id].ask], { topic: id, near: [], sure: true, confidence: 0.95 });
  }
  const ranked = predict({ words, type, entities }, options.model);
  const topics = ranked.filter((r): r is { label: TopicId; p: number } => r.label !== "decline");
  const no = ranked.find((r) => r.label === "decline")!.p;
  let best = topics[0];
  // Votes split between topics with overlapping answers count together.
  const support = (t: TopicId) => topics.reduce((sum, r) => sum + (related(t, r.label) ? r.p : 0), 0);
  let p = support(best.label);
  const near = topics.slice(0, 3).map((r) => r.label);
  const choices = topics.slice(0, 3).map((r) => r.label);

  if (chosen) {
    best = { label: chosen, p: 1 };
    p = 1;
  } else {
    if (OTHER_PARTY_RE.test(norm) && (!OTHERS_OK.includes(best.label) || p < LIMITS.answer)) return decline("someone_else");
    if (
      START_TOPICS.includes(best.label) && (concepts.has("tomorrow") || concepts.has("kal")) && !entities.hours?.length &&
      ["melt", "heat", "furnace", "casting"].some((c) => concepts.has(c)) && !["cheap", "costly", "cost", "peak", "rate", "tariff", "savings"].some((c) => concepts.has(c)) &&
      topics.reduce((sum, r) => sum + (START_TOPICS.includes(r.label) ? r.p : 0), 0) >= LIMITS.answer
    )
      best = { label: "plan", p: (p = 1) };
    if (type === "why" && FIRST_HEAT_RE.test(norm)) return finish(["heat_lookup", "first_heat"], { sure: true, near: [] });
    if (WHICH_DAY_RE.test(norm) && ["worst_heat", "best_heat", "sec", "sec_target"].includes(best.label) && !/\b(cheap\w*|cost\w*|price|rates?|tariff|bill|peak|money|rupees?|wait\w*|hold\w*)\b|கட்டண|விலை|காத்திரு/.test(norm)) return finish(["heat_lookup", "by_day"], { sure: true, near: [] });
    if (p < LIMITS.answer && ONE_FIX_RE.test(norm) && topics.some((r) => r.label === "fix" && r.p >= 0.15)) best = { label: "fix", p: (p = 1) };
    if (p < LIMITS.answer && concepts.has("tomorrow") && RUN_RE.test(norm) && !entities.hours?.length && no < (concepts.has("furnace") || concepts.has("melt") ? 0.7 : 0.5) && !entities.isHypothetical && !concepts.has("compressor")) best = { label: "plan", p: (p = 1) };
    if (p < LIMITS.answer && NO_NET_RE.test(norm)) best = { label: "offline", p: (p = 1) };
    if (p < LIMITS.answer && GUARANTEE_RE.test(norm) && (concepts.has("savings") || concepts.has("payback")) && ["guarantee", "savings_proof", "after_fee", "savings", "yearly", "payback"].reduce((n, t) => n + support(t as TopicId), 0) >= 0.4) best = { label: "guarantee", p: (p = 1) };
    // "Worst" or "best" said outright settles a split between the two.
    if (p < LIMITS.answer && ["worst_heat", "best_heat"].includes(best.label) && support("worst_heat") + support("best_heat") >= LIMITS.answer && concepts.has("worst") !== concepts.has("best"))
      best = { label: concepts.has("worst") ? "worst_heat" : "best_heat", p: (p = 1) };
    // The payback with the study counted in: payback and study split the vote.
    if (p < LIMITS.answer && STUDY_RE.test(norm) && !STUDY_ITSELF_RE.test(norm) && support("payback") + support("study") + support("after_fee") >= LIMITS.answer) best = { label: "payback", p: (p = 1) };
    if (p < LIMITS.answer && STUDY_ITSELF_RE.test(norm) && [...STUDY_NEAR, "study"].reduce((n, t) => n + support(t as TopicId), 0) >= 0.4) best = { label: "study", p: (p = 1) };
    if (p < LIMITS.answer && twoMachines(norm, concepts) && support("machine") + support("machine_rank") >= LIMITS.answer) p = 1;
    if (p < LIMITS.answer && FEE_RE.test(norm) && concepts.has("savings") && support("after_fee") + support("yearly") >= 0.4) best = { label: "after_fee", p: (p = 1) };
    if (p < LIMITS.answer && concepts.has("tariff") && concepts.has("demand") && support("tariff") + support("demand") >= LIMITS.answer) best = { label: "tariff", p: (p = 1) };
    if (p < LIMITS.answer && TYPED_RE.test(norm) && support("typed_text") + support("privacy") >= 0.4) best = { label: "typed_text", p: (p = 1) };
    if (p < LIMITS.answer && best.label === "customers" && type === "who" && p >= 0.5) p = 1;
    if (p < LIMITS.answer && best.label === "phone_yes" && YES_RE.test(norm)) p = 1;
    // The public compressor test, asked about as proof of something else.
    if (p < LIMITS.answer && concepts.has("compressor") && /\b(experiment|tests?|tested|trial|study|dataset|public)\b/.test(norm) && topics.some((r) => r.label === "leak_check" && r.p >= 0.15))
      best = { label: "leak_check", p: (p = 1) };
    // Half a suspicion is enough: a safety question must not get a heat number.
    const reading = /\b(temp(erature)?s?|how hot)\b|வெப்பநிலை/.test(norm);
    if (reading && best.label === "safe_limit") return decline("not_kept", { near: [] });
    if (support("safe_limit") >= 0.35 && no < 0.6 && !reading && entities.relativeDay !== "yesterday") best = { label: "safe_limit", p: (p = 1) };
    // Entities that name one report by themselves, unless the model clearly sees something else.
    else if (concepts.has("weightlog") && no < 0.6 && !/\b(lose|loss|gain|body|my) (\w+ )?weight\b/.test(norm)) best = { label: "log", p: (p = 1) };
    else if (entities.isStartTimeWhatIf && no < 0.9 && best.label !== "lining") best = { label: "late_moulds", p: (p = 1) };
    else if ((entities.heatId || entities.heatNo != null) && (p < 0.4 || ((entities.heatId || entities.isoDate || entities.monthDay) && best.label !== "log") || !["log", "sec", "plan", "late_moulds"].includes(best.label) || (best.label === "log" && !concepts.has("log") && !concepts.has("weight") && !LOGGING_RE.test(norm))) && !concepts.has("tomorrow")) {
      if (NOT_HELD_RE.test(norm)) return decline("not_kept");
      return finish(["heat_lookup", type === "why" ? "why_hold" : null], { sure: true, near: [] });
    } else if ((entities.isoDate || entities.monthDay || (entities.manyDays && no < 0.5) || (entities.relativeDay === "yesterday" && no < 0.5 && !["worst_heat", "best_heat", "hold"].includes(best.label))) && concepts.has("heat") && (p < LIMITS.answer || (best.label === "plan" && !concepts.has("schedule") && !concepts.has("tomorrow"))) && !NOT_HELD_RE.test(norm)) return finish(["heat_lookup"], { sure: true, near: [] });
    else if (words.tokens.length === 1 && words.concepts.size === 1 && !ONE_WORD_OK.has([...concepts][0])) return decline("unsure", { near: choices });
    else if (p < LIMITS.odd && concepts.size < 2 && ELSEWHERE.some((x) => words.senses.has(`~${x}`))) return decline("low_confidence", { near });
    else if (no > p || p < (best.label === "machine" && entities.machineChannel ? LIMITS.named : LIMITS.answer)) {
      // It names a month or year the plant data does not reach.
      if (OTHER_TIME_RE.test(norm) && concepts.size) return decline("not_kept", { near });
      if (entities.isHypothetical && concepts.size && no > p) return decline("unsupported_action", { near });
      // More likely from outside the plant than about any one topic in it.
      if (no > 0.5 && no > 2 * p) return decline(concepts.size === 0 && words.unknown.length < 2 ? "out_of_domain" : "low_confidence", { near });
      return decline("unsure", { near: choices });
    }
  }

  // Doubt about the leak itself, when the model was split between the machine and the check.
  if (!chosen && best.label === "machine" && concepts.has("leak") && DOUBT_RE.test(norm) && topics.some((r) => r.label === "leak_check" && r.p >= 0.04))
    best = { label: "leak_check", p: 1 };
  const topic = chosen ?? sharpen(best.label, asked, best.p);
  // Nobody has tomorrow's meter readings yet.
  if (!chosen && concepts.has("tomorrow") && MEASURED.has(topic)) return decline("not_kept", { near: ["plan"] });
  // "Did we save in the last hour?", "CO2 actually avoided last year": the yearly figures are a model, not a record.
  if (!chosen && MODELLED.has(topic) && PAST_RE.test(norm) && DID_RE.test(norm))
    return decline("not_kept", {
      near: [],
      gap: detectedLang === "ta"
        ? "அந்தக் காலத்திற்கான உண்மையான பதிவு இங்கே இல்லை. ஆண்டு எண்கள் மாடல் மதிப்பீடு; கடந்த காலத்தில் அளந்தவை அல்ல."
        : "The plant data here has no actual records for that period. The yearly figures are a model estimate, not something measured in the past.",
    });
  // Use by machine over a day is not kept: the ranking is of waste in a month.
  if (!chosen && (topic === "machine_rank" || topic === "machine") && DAY_SPAN_RE.test(norm))
    return decline("not_kept", {
      near: ["machine_rank"],
      gap: detectedLang === "ta"
        ? "கடந்த 24 மணி நேரத்தில் இயந்திர வாரியான பயன்பாட்டுத் தரவரிசை இங்கே இல்லை. ஒரு மாதத்தில் எந்த இயந்திரம் அதிகம் வீணாக்குகிறது என்பதைக் காட்ட முடியும்."
        : "I have no ranking of what each machine used over the last 24 hours. I can show which machine wastes the most in a month.",
    });
  // A month the meter data holds is answered from that month, not declined.
  if (OTHER_TIME_RE.test(norm) && DATED.has(topic) && !(topic === "demand" && HELD_MONTH_RE.test(norm) && !/\b(19|20)\d\d\b/.test(norm)))
    return decline("not_kept", {
      near: [],
      gap: detectedLang === "ta"
        ? "அந்தக் காலத்திற்கான உண்மையான பதிவு இங்கே இல்லை. ஆண்டு சேமிப்பு எண் மாடல் மதிப்பீடு; கடந்த ஆண்டின் கணக்கு அல்ல."
        : "The plant data here has no actual records for that period. The yearly saving is a model estimate, not a past year.",
    });
  if (topic === "machine" && !entities.machineChannel) entities = { ...entities, machineChannel: "compressor" };
  // "Which heat waited longest" is the worst heat by waiting alone, and says so.
  if (topic === "worst_heat" && /\b(wait\w*|longest|kaathiru\w*|kaath\w+|intezaa?r)\b|காத்திரு/.test(norm)) concepts = new Set([...concepts, "hold"]);
  if (topic === "pf") {
    concepts = new Set([...concepts, "pf"]);
    entities = { ...entities, machineChannel: "incomer" };
  }
  const others = near.filter((t) => t !== topic && t !== best.label && topics.find((r) => r.label === t)!.p >= LIMITS.near).slice(0, 2);
  return finish(routeOf(topic, asked), {
    topic,
    near: others,
    confidence: Math.min(0.95, Math.max(0.41, Math.round(p * 100) / 100)),
    sure: Boolean(chosen) || (p >= LIMITS.sure && others.every((t) => related(t, topic))),
  });
}

type Sample = { label: string; question: string; intent: AdvisorIntentId };
const sample = (lang: AdvisorLang, label: string, id: TopicId): Sample => ({ label, question: TOPICS[id].question[lang], intent: TOPICS[id].intent });

/** The first questions on the page. The last one shows a decline. */
export const SAMPLE_PROMPTS: Record<AdvisorLang, readonly Sample[]> = {
  en: [
    sample("en", "Why is my bill high?", "bill_why"),
    sample("en", "Which machine wastes most?", "machine_rank"),
    sample("en", "Is my compressor leaking?", "machine"),
    sample("en", "Monthly savings", "savings"),
    sample("en", "Next heat plan", "plan"),
    sample("en", "Furnace waiting", "hold"),
    sample("en", "Real or simulated data", "real"),
    { label: "Try an out-of-scope question", question: "What is tomorrow's weather forecast in Coimbatore?", intent: "unsupported" },
  ],
  ta: [
    sample("ta", "மின் கட்டணம் ஏன் அதிகம்?", "bill_why"),
    sample("ta", "எந்த இயந்திரம் அதிக வீண்?", "machine_rank"),
    sample("ta", "கம்பிரசரில் காற்று கசிவு?", "machine"),
    sample("ta", "மாதாந்திர சேமிப்பு", "savings"),
    sample("ta", "அடுத்த ஹீட் திட்டம்", "plan"),
    sample("ta", "ஃபர்னஸ் காத்திருப்பு வீண்", "hold"),
    sample("ta", "உண்மையான தரவா, மாதிரி தரவா?", "real"),
    { label: "ஆலைக்கு அப்பாற்பட்ட கேள்வி", question: "நாளை கோயம்புத்தூரில் வானிலை மற்றும் மழை எப்படி இருக்கும்?", intent: "unsupported" },
  ],
};
