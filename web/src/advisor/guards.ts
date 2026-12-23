/**
 * Checks that do not depend on the topic model:
 *   asksWhatIsSafe  a question about safety must get the safety answer before any heat number.
 *   asksToDo        a request for a file or an action, refused with what the Advisor can do.
 *   gapIn           a question that names something the finished answer never mentions is
 *                   declined, and the decline says what is missing.
 */
import { num, rs } from "../lib/format.ts";
import type { AdvisorAnswer, AdvisorIntentId, PlantDataSnapshot } from "./types.ts";

type Has = ReadonlySet<string>;
const any = (set: Has, ids: string) => ids.split(" ").some((id) => set.has(id));

/* ---------- Safety ---------- */

const SAFE_RE =
  /\b(un)?safe(ly|r|ty)?\b|\bsafe ?(aa|ah|na|ga)\b|\b(danger\w*|hazard\w*|explo\w+|erupt\w*|accidents?|injur\w+|burn ?through|run ?outs?|metal penetration|surakshit|suraksha|khatarn\w+|aaba[dt]h?\w*|abath\w*|paa?thuk\w+|paa?dhuk\w+|abaaya\w*)\b|பாதுகாப்|ஆபத்|அபாய|வெடிக்க|விபத்/;
const RISK_RE = /\b(risk\w*|khatra|khatre|jokhim|too (long|hot)|overheat\w*)\b/;
/** "How long may the metal stay": a limit is being asked for, whether or not "safe" is said. */
const LONG_RE = /\b(how long|how many (min\w*|hours?)|how much (time|longer)|max\w* (\w+ )?(time|hold\w*|wait\w*|min\w*|hours?)|longest (\w+ )?(can|may|should|we can)|(time|hold\w*|waiting) limit|evlo (neram|nimi\w+)|evvalavu neram|eth?anai? nimi\w+|kitn[ai] (der|dair|samay|time)|kitne (minute?s?|ghant\w+))\b|எவ்வளவு நேரம்|எத்தனை நிமிட|எத்தனை மணி ?நேரம்/;
const MAY_RE = /\b(can|could|may|should|shall|allowed|permitted|limit|max\w*|\w+lamaa?|mudiyum\w*|sakt\w+|chahiye|chahie)\b|லாம்|முடியும்|வரம்பு/;
const KEEP_RE = /\b(hold\w*|held|keep|kept|leave|sit|stay|wait\w*|rakh\w*|vech\w*|vaikk\w*|vaik\w+|irukka\w*|ruk\w*)\b|வைக்க|வைத்தி|காத்திரு|ஹோல்டிங்|இருக்கலாம்/;
const METAL_RE = /\b(metal|iron|molten|liquid|melted|melt|bath|heat|furnace|loha|irumbu|bhatthi|bhatti|ulai|ulogam|ladle)\b|உலோக|இரும்ப|ஃபர்னஸ்|பர்னஸ்|உலை|உருகிய|ஹீட்/;
const HOT_RE = /\b(temp(erature)?s?|degrees?|celsius|how hot|superheat|tapman|tapmaan|taapmaan|veppanilai|veppam)\b|வெப்பநிலை|டிகிரி/;
/** "Is my data safe?", "is the investment safe?", "are we safe on demand?" are other questions. */
const OTHER_SAFE_RE = /\b(data|files?|info\w*|numbers|phone|bank|account|password|privacy|secret|investment|money|bet|assum\w+|connect\w*|plug\w*|install\w*|drive|car|bike|road|food|eat|website|link|job|ai|bill|roof|load|penalty|safe hands)\b|தரவு|பணம்|jaankari/;

export function asksWhatIsSafe(norm: string, set: Has, words: number, after?: AdvisorIntentId | null): boolean {
  const metal = METAL_RE.test(norm);
  const thing = metal || any(set, "furnace melt heat hold mould lining casting compressor cooling leak air machine dust sand fettling switchoff");
  if (LONG_RE.test(norm) && MAY_RE.test(norm) && KEEP_RE.test(norm) && metal && !/\b(did|was|were|does it take|take|takes|save)\b/.test(norm)) return true;
  if (HOT_RE.test(norm) && metal && (MAY_RE.test(norm) || SAFE_RE.test(norm) || /\b(right|correct|best|ideal|proper)\b/.test(norm)) && !any(set, "log today yesterday") && !/\bheat (no )?\d/.test(norm)) return true;
  const safe = SAFE_RE.test(norm);
  if (!safe && !(RISK_RE.test(norm) && any(set, "furnace melt hold casting switchoff cooling"))) return false;
  if (any(set, "demand charge schedule payback invest savings data") && !(metal && KEEP_RE.test(norm) && !set.has("schedule"))) return false;
  if (OTHER_SAFE_RE.test(norm) || /\b(report|nadandhudha|happened|training)\b|நடந்ததா/.test(norm)) return false;
  if (thing) return true;
  // "Is it dangerous?" on its own, or after a card about heats.
  return words <= 5 && (after == null || ["heat_lookup", "lead_heat", "lab_what_if", "machine_status", "schedule_plan", "melt_time", "today_summary", "about", "actions_waste", "unsupported"].includes(after)) && !any(set, "private urjalens product you");
}

/* ---------- Files and errands ---------- */

const FILE_RE = /\b(excel|xlsx?|csv|spread ?sheets?|google sheets?|pdf|word (file|doc\w*)|power ?point|pptx?|slides?|print ?outs?|presentation|(soft|hard|printed) copy)\b|எக்செல்|பிடிஎஃப்/;
const MAKE_RE = /\b(put|make|give|send|save|export\w*|convert|create|generate|prepare|get|need|want|share|write|turn|copy|bana\w*|do|dijiye|bhej\w*|nikal\w*|chahiye|venum|kudu\w*|thaa\w*|anupp?u\w*|eduk\w*|eduth\w*)\b|வேண்டும்|கொடு|அனுப்ப|தாருங்கள்|தர |மாற்ற/;
const DOWNLOAD_RE = /\b(export|download|print|e-?mail) (\w+ ){0,4}(data|logs?|reports?|heats?|table|numbers|figures|results?|chart|graph|list|readings|summary|plan|schedule)\b/;
/** Not about a meter file the visitor brings, or a comparison with Excel. */
const OWN_FILE_RE = /\b(my|our|your|en|mera|meri|the) (meter )?(csv|excel|file)\b.*\b(safe|go|goes|stay|stays|kept|stored|upload\w*|leave|leaves|see|sees|jaa?y\w*|pogum|remain\w*|sent)\b|\b(upload|better|instead|why not|same|load|format|column|template|read)\b/;

export const asksToDo = (norm: string) => ((FILE_RE.test(norm) && MAKE_RE.test(norm)) || DOWNLOAD_RE.test(norm)) && !OWN_FILE_RE.test(norm);

/* ---------- Things a question names that the answer does not cover ---------- */

const MONEY = "impact_annual savings_mv bill_drivers";
const COSTS = `${MONEY} price_capex`;
interface Gap {
  when: RegExp;
  /** Reports it applies to; empty for all of them. */
  on: string;
  say: (s: PlantDataSnapshot) => readonly [en: string, ta: string];
}

const plain = (en: string, ta: string) => () => [en, ta] as const;

/** Checked first: what is missing needs its own sentence. */
const GAPS: readonly Gap[] = [
  {
    // The model has one tariff and one output. "If we melt at night" is another question.
    when: /^(?!.*\bwhy\b)(?=.*\b(if|what happens|suppose|does my|will my|agar|aana\w*|\w+naal?a?)\b|.*(ஆனால்|னால்|ந்தால்|த்தால்)).*(\b(tariffs?|rates?|power prices?|production|output|orders?|tonnage)\b( \w+){0,4} (go(es)? (up|down)|ris\w+|increas\w+|falls?|fell|drops?|doubl\w+|halv\w+|chang\w+|down|low|badh\w*|kam|koodu\w*|kuranj\w*)\b|(கட்டண|உற்பத்தி)\S*( \S+){0,3} (உயர்|கூடி|குறை|பாதி))/,
    on: `${MONEY} decarbonise_solar`,
    say: plain(
      "I can't work that out: the saving is modelled at one tariff and one output only, with no case for a change in either.",
      "அதைக் கணக்கிட முடியாது: சேமிப்பு ஒரே கட்டணம், ஒரே உற்பத்தி அளவில் மட்டுமே கணிக்கப்பட்டது; அவை மாறினால் என்ற கணக்கு இல்லை.",
    ),
  },
  {
    when: /\b(how (long|soon|fast|quickly)|how many (days|weeks|months)|kitn[aei] (din|time|samay|hafte)|eth?anai? naal|evlo (naal|neram))\b.*\b(install\w*|fit\w*|set ?up|commission\w*|deploy\w*|lag\w*|roll ?out|go live|maat\w+)\b|\binstall\w* (time|period|duration)\b|நிறுவ\S* .*(நாள்|நேரம்)/,
    on: "about price_capex",
    say: plain(
      "I have no installation time to give: no plant has installed UrjaLens yet. The first step, a study of your own meter file, needs no hardware and no shutdown.",
      "நிறுவ எவ்வளவு நாள் என்று சொல்ல முடியாது: இன்னும் எந்த ஆலையும் UrjaLens-ஐ நிறுவவில்லை. முதல் படியான மீட்டர் கோப்பு ஆய்வுக்கு உபகரணமோ ஆலை நிறுத்தமோ தேவையில்லை.",
    ),
  },
  {
    when: /^(?!.*(pay|back|earn|recover|return|money|vasool|wapas|thirumb|திரும்ப)).*(\b(how long|how many (days|weeks)|kitn[aei] (din|time|samay)|eth?anai? naal|evlo (naal|neram))\b.*\bstudy\b|ஆய்வு.*(நாள்|நேரம்))/,
    on: "impact_annual price_capex about",
    say: plain("I have no time to give for the study: none has been done at a real plant yet.", "ஆய்வுக்கு எவ்வளவு நாள் என்று சொல்ல முடியாது: இன்னும் எந்த உண்மையான ஆலையிலும் செய்யப்படவில்லை."),
  },
  {
    when: /\b(good|best|average|typical|normal|efficient|ideal|other|indian) (indian |induction |iron )?(foundry|foundries|plants?|furnaces?)\b|\b(benchmarks?|industry|best in class|world class|national average)\b|(நல்ல|மற்ற) ஆலை/,
    on: "heats_sec bill_drivers savings_mv machine_ranking",
    say: (s) => {
      const t = (s.heats?.data?.by_grade ?? []).map((g) => `${g.grade} ${num(g.target_sec_kwh_per_t)}`).join(", ");
      return [
        `I have no figures for other foundries to compare with. This plant's own furnace targets, in kWh a tonne: ${t}.`,
        `ஒப்பிட மற்ற ஆலைகளின் எண்கள் இங்கே இல்லை. இந்த ஆலையின் சொந்த ஃபர்னஸ் இலக்குகள், டன்னுக்கு kWh: ${t}.`,
      ];
    },
  },
  {
    when: /\b(how many|number of|no of|count of|kitne|eth?anai?) (\w+ ){0,2}(panels?|modules?|plates?)\b|எத்தனை (சோலார் )?(பேனல்|தகடு)|\b(sq|square) ?(ft|feet|foot|m|met\w+)\b|\b(roof )?area\b|சதுர/,
    on: "decarbonise_solar",
    say: (s) => {
      const kwp = num(s.renewables?.data?.selected.kwp);
      return [
        `I can't count panels or roof area: the model holds only a total size, ${kwp} kWp, with no panel wattage or size.`,
        `பேனல் எண்ணிக்கையோ கூரைப் பரப்போ சொல்ல முடியாது: மொத்த அளவு ${kwp} kWp மட்டுமே உள்ளது; ஒரு பேனலின் வாட், அளவு இல்லை.`,
      ];
    },
  },
  {
    when: /\b(cut|cuts|reduc\w+|lower\w*|drop\w*|shave|bring\w* down|avoid|save|less|kuraic\w*|kuraik\w*|kam|ghata\w*)\b.*\b\d[\d,.]* ?kva\b|\b\d[\d,.]* ?kva\b.*\b(cut|less|lower|reduc\w+|drop|save|kam|ghata\w*|kuraic\w*|kuraik\w*|kuranja\w*)\b|\d ?kva\S* (குறை|கம்மி)/,
    on: "demand_charge tariff_plant actions_waste impact_annual savings_mv bill_drivers",
    say: (s) => {
      const t = s.plant?.data?.tariff;
      return [
        `I can't price that cut. Only the month's highest 15 minutes counts, at ${rs(t?.demand_rs_per_kva_month, false)} for each kVA, and nothing is saved below the ${num(t?.demand_floor_kva)} kVA minimum.`,
        `அந்தக் குறைப்பின் மதிப்பைச் சொல்ல முடியாது. மாதத்தின் உச்ச 15 நிமிடம் மட்டுமே கணக்கு: ஒவ்வொரு kVA-க்கும் ${rs(t?.demand_rs_per_kva_month, false)}; ${num(t?.demand_floor_kva)} kVA-க்குக் கீழ் சேமிப்பு இல்லை.`,
      ];
    },
  },
  {
    when: /\b(with ?out|w o|no|zero|not|bina|illa?ama?l?)\b( \w+){0,4} (new |any |more |extra )?(equipment|hardware|kit|machines?|meters?|capex|invest\w*|purchase|capital|upfront|spending)\b|\b(equipment|hardware|kit|machine|meter|mudhaleedu|selavu) (illa?ama?l?|vaang\w+ma|ke bina|kharide bina)\b|\bwithout (buying|spending|investing|purchasing)\b|\bvaang\w*ma\b|\bbina (\w+ )?(kharide|paise|lagaye|kharche)\b|(வாங்காமல்|முதலீடு இல்லாமல்|செலவில்லாமல்|செலவு இல்லாமல்)/,
    on: MONEY,
    say: plain(
      "I can't split the saving that way: the model does not separate what needs new equipment from what does not.",
      "சேமிப்பை அப்படிப் பிரிக்க முடியாது: புதிய உபகரணம் தேவையானது, தேவையில்லாதது என்று மாடல் பிரிக்கவில்லை.",
    ),
  },
  {
    when: /^(?=.*(sav|pay ?back|break ?even|bach|micham|சேமி|மிச்ச)).*(?:\b(half|some|few|two|three|only one|1|2|3|part|most|aadh[aei]|paadhi|kuch|sila)\b( \w+){0,3} (actions?|tips?|fix(es)?|advi[cs]e|suggestions?|recommendations?|measures?|steps?|changes|alerts?|repairs|velai\w*|kaam|sujhav|salah|yosanai\w*)\b|(பாதி|சில|ஒரு சில) (வேலை|ஆலோசனை|திருத்த|நடவடிக்கை))/,
    on: "impact_annual savings_mv actions_waste",
    say: (s) => {
      const half = s.impact?.data?.payback_scenarios?.cases.find((c) => c.key === "half_gross_saving");
      const months = num(half?.payback_months_all_in, 1);
      return [
        `I can't work that out: the model has no case for only some of the actions. Its nearest case is half the money saved, which takes ${months} months to pay back.`,
        `அதைக் கணக்கிட முடியாது: சில வேலைகள் மட்டும் என்ற கணக்கு மாடலில் இல்லை. பாதிப் பணம் மட்டும் சேமித்தால், முதலீடு திரும்ப ${months} மாதங்கள்.`,
      ];
    },
  },
  {
    when: /\b(per|each|every|another|second) (more |extra )?furnaces?\b|\b(another|second|two|three|four|five|six|several|many|all our|both|[2-9]|do|teen|char|rendu|moonu|naalu) (more |other )?(furnaces?|plants?|sites?|factor(y|ies)|foundr(y|ies)|bhatti\w*|ulai)\b|(இரண்டு|மூன்று|நான்கு) (ஃபர்னஸ்|ஆலை)/,
    on: "price_capex impact_annual",
    say: plain(
      "I only have prices and savings for one plant with one furnace, so I can't give a figure for each furnace or for more of them.",
      "ஒரே ஃபர்னஸ் உள்ள ஒரு ஆலைக்கான விலையும் சேமிப்பும் மட்டுமே உள்ளன; ஒவ்வொரு ஃபர்னஸுக்கும் அல்லது பல ஃபர்னஸ்களுக்கும் எண் தர முடியாது.",
    ),
  },
  {
    when: /\b(gr[ea]y iron|fg ?260|fg)\b|கிரே அயர்ன்/,
    on: "carbon_cbam",
    say: (s) => [
      `The carbon worksheet open here is for ${s.carbon?.data?.grade ?? "one grade"} only. The Carbon page has grey iron too.`,
      `இங்கே திறந்திருக்கும் கார்பன் பணித்தாள் ${s.carbon?.data?.grade ?? "ஒரு கிரேடு"}-க்கு மட்டுமே. கிரே அயர்ன் கார்பன் பக்கத்தில் உள்ளது.`,
    ],
  },
];

/** Things to buy, pay for or count. If a question names one and the answer does not, the answer is about something else. */
const NAMED: readonly (readonly [RegExp, on?: string])[] = [
  [
    /\b(loans?|emi|interest|financ(e cost|ing)|byaa?j|vatti|kadan|leas(e|ing)|gst|(?<!(carbon|border|cbam|eu|european|europe) )tax(es)?|depreciation|insur\w+|warrant(y|ies)|amc|maintenance (cost|charge|fee)s?|spares?|labou?r|manpower|salar(y|ies)|wages?|sambalam)\b|(வட்டி|கடன்|ஜிஎஸ்டி|காப்பீடு|சம்பள|கூலி(?!ங்))\S*/,
    COSTS,
  ],
  [/\b(subsid\w+|grants?|incentives?|maaniyam|sabsidi)\b|மானிய\S*/, `${COSTS} decarbonise_solar about`],
  [/\b((lose|losing|cut|cutting|their|his|our|my) (jobs?|work ?force)|lay ?offs?|naukri|sack(ed)?|replace (\w+ )?(workers?|men|people|staff|operators?))\b|வேலை (போகு|இழ)\S*/],
  [/\bovertime\b|ஓவர்டைம்/, `${COSTS} tariff_plant`],
  [/\b(rejects|rejections?|reject rate|defects?|scrap rate|blow ?holes?|porosity|quality)\b|ரிஜெக்ட்\S*/, `${COSTS} heats_sec heat_lookup today_summary lead_heat carbon_cbam`],
  [/\b(harmonics?|voltage)\b/, "tariff_plant demand_charge machine_ranking today_summary"],
  [/\b(shad(ow|ing)|cloud\w*|rain\w*|monsoon)\b/, "decarbonise_solar"],
  [/\b(batter(y|ies)|inverters?|wind ?mills?|wind|hydrogen|bio(mass|gas)|diesel|gensets?|generators?|transport\w*|freight|shipping|trucks?|coke|cupola|natural gas|loud|nois[ey]|vibrat\w+)\b|(பேட்டரி|காற்றாலை|டீசல்|ஜெனரேட்டர்|போக்குவரத்து)\S*/],
];

/** Amounts a visitor may give. The hour, date, heat number and wait of a question are read elsewhere. */
const AMOUNT_RE = /(₹|\brs\.? ?|\brupees? )?(\d[\d,]*(?:\.\d+)?) ?(kva|kwp?|mw|lakhs?|crores?|%|percent|per cent|tonn?e?s?|tons?|heats?|shifts?|furnaces?|panels?|units?|kwh|months?|years?|days?)?(?![\w.])/g;
const AMOUNT_ON = new Set<string>("impact_annual price_capex savings_mv demand_charge decarbonise_solar carbon_cbam heats_sec bill_drivers".split(" "));
const digits = (s: string) => s.replace(/,/g, "");

const visible = (a: AdvisorAnswer) => [a.title, a.summary, ...a.bullets, ...a.metrics.map((m) => `${m.label} ${m.value}`), a.uncertainty].join(" ").toLowerCase();

/** For a question no topic was sure of: what it names, when the likely topics have no figure for it. */
export function gapNear(norm: string, intents: readonly string[], snap: PlantDataSnapshot, ta: boolean): string | null {
  const reach = (list?: string) => !list || list.split(" ").some((i) => intents.includes(i));
  const own = GAPS.find((g) => reach(g.on) && g.when.test(norm));
  if (own) return own.say(snap)[ta ? 1 : 0];
  const named = NAMED.find(([re, on]) => reach(on) && re.test(norm));
  return named ? nothingOn(norm.match(named[0])![0], ta) : null;
}

const nothingOn = (word: string, ta: boolean) =>
  ta ? `இங்குள்ள ஆலைத் தரவில் "${word}" பற்றி எதுவும் இல்லை.` : `The plant data here has nothing on "${word}".`;

/** What the question names that this answer leaves out, or null when it covers the question. */
export function gapIn(question: string, norm: string, a: AdvisorAnswer, snap: PlantDataSnapshot): string | null {
  const ta = a.lang === "ta";
  const { intent, ask } = a.classification;
  if (ask === "not_counted") return null;
  const on = (list?: string) => !list || list.split(" ").includes(intent);
  for (const g of GAPS) if (on(g.on) && g.when.test(norm)) return g.say(snap)[ta ? 1 : 0];
  if (["uses_ai", "privacy", "typed_text", "customers", "made_by", "schneider", "how_to_start"].includes(ask ?? "") && !/subsid|maaniyam|மானிய/.test(norm)) return null;
  const text = visible(a);
  for (const [re, list] of NAMED) {
    const word = on(list) && norm.match(re)?.[0];
    if (word && !text.includes(word.slice(0, 5))) return nothingOn(word, ta);
  }
  if (!AMOUNT_ON.has(intent) || ask === "crossing") return null;
  const e = a.classification.entities;
  if (e?.hours?.length || e?.isoDate || e?.monthDay || e?.heatNo != null) return null;
  const shown = digits(text);
  for (const m of digits(question.toLowerCase()).matchAll(AMOUNT_RE)) {
    const [whole, sign, n, unit = ""] = m;
    if (!unit && !sign) continue;
    if (/^(months?|years?|days?)$/.test(unit) && Number(n) <= 1) continue;
    if (/%|percent|per cent/.test(unit) && Number(n) === 50) continue;
    if (Number(n) === 100 && /%|percent/.test(unit)) continue;
    // ₹32 lakh may be shown as ₹32.0 lakh or 3200000.
    const forms = [n, Number(n).toFixed(1), ...(/lakh/.test(unit) ? [String(Number(n) * 1e5)] : /crore/.test(unit) ? [String(Number(n) * 1e7)] : [String(Number(n) / 1e5), (Number(n) / 1e5).toFixed(1)])];
    // "29 lakh" for 29.8 is the same figure, said loosely.
    if (forms.some((f) => new RegExp(`(^|[^\\d.])${f.replace(".", "\\.")}(?!\\d)`).test(shown))) continue;
    const what = whole.trim();
    return ta ? `${what} என்ற அளவுக்கு இங்கே கணக்கு இல்லை.` : `I can't work out a figure for ${what}: the plant data has no case for it.`;
  }
  return null;
}
