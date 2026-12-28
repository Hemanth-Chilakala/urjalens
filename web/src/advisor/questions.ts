/** The question an answer is answering, in full words, and the list a visitor can browse. */
import { dayLabel } from "../lib/format.ts";
import { normalizeQuery, readWords } from "./reading.ts";
import { TOPICS, type TopicId } from "./topics.ts";
import type { AdvisorAsk, AdvisorIntentId, AdvisorLang, ClassificationResult, MachineChannel } from "./types.ts";

type Two = Record<AdvisorLang, string>;
const two = (en: string, ta: string): Two => ({ en, ta });

/** Questions inside a topic. Where a topic has the same `ask`, its own question is used. */
const ASKED: Partial<Record<AdvisorAsk, Two>> = {
  rate_at: two("What does a unit cost at that hour?", "அந்த நேரத்தில் ஒரு யூனிட் விலை என்ன?"),
  pf_rule: two("What does a low power factor cost?", "பவர் ஃபேக்டர் குறைந்தால் எவ்வளவு கூடுதல்?"),
  headroom: two("How much room is left before the contract demand?", "கான்ட்ராக்ட் டிமாண்டுக்கு முன் எவ்வளவு மீதம்?"),
  crossing: two("What does it cost to cross the contract demand?", "கான்ட்ராக்ட் டிமாண்டைத் தாண்டினால் எவ்வளவு செலவு?"),
  contract: two("What is the plant's contract demand?", "ஆலையின் கான்ட்ராக்ட் டிமாண்ட் எவ்வளவு?"),
  demand_risk: two("What is the demand charge risk?", "டிமாண்ட் கட்டண ஆபத்து எவ்வளவு?"),
  half_case: two("What if we save only half as much?", "பாதி மட்டும் சேமித்தால் என்ன?"),
  co2_saved: two("How much CO₂ would it save?", "எவ்வளவு CO₂ குறையும்?"),
  kit_price: two("What does the meter kit cost?", "மீட்டர் கிட் விலை என்ன?"),
  kit_parts: two("What is in the meter kit?", "மீட்டர் கிட்டில் என்னென்ன உள்ளன?"),
  used_today: two("How much power did we use today?", "இன்று எவ்வளவு மின்சாரம் பயன்படுத்தினோம்?"),
  energy_split: two("Where does the electricity go?", "மின்சாரம் எங்கே போகிறது?"),
  tonnes_today: two("How many tonnes did we melt?", "எத்தனை டன் உருக்கினோம்?"),
  target_today: two("How much is planned for today?", "இன்று எவ்வளவு உற்பத்தி திட்டம்?"),
  first_heat: two("Why does the first heat use more power?", "முதல் ஹீட் ஏன் அதிக மின்சாரம் எடுக்கிறது?"),
  by_day: two("Which day used the most power per tonne?", "எந்த நாளில் டன்னுக்கு அதிக மின்சாரம்?"),
  why_hold: two("Why did that heat wait so long?", "அந்த ஹீட் ஏன் இவ்வளவு நேரம் காத்திருந்தது?"),
  why_payback: two("Why does the payback take that long?", "முதலீடு திரும்ப ஏன் இவ்வளவு காலம்?"),
  why_saving: two("Where does the yearly saving come from?", "ஆண்டு சேமிப்பு எங்கிருந்து வருகிறது?"),
  why_missed: two("Why did the leak check miss two leaks?", "கசிவு சோதனை ஏன் இரண்டைத் தவறவிட்டது?"),
  not_counted: two("Are tax and finance cost counted?", "வரியும் நிதிச் செலவும் கணக்கில் உள்ளதா?"),
  with_study: two("What is the payback with the study included?", "ஆய்வுக் கட்டணமும் சேர்த்தால் எப்போது திரும்பும்?"),
  fix_first: two("What should we fix first?", "முதலில் எதைச் சரிசெய்ய வேண்டும்?"),
  plan_starts: two("When do the heats start in the next plan?", "அடுத்த திட்டத்தில் ஹீட்கள் எப்போது தொடங்கும்?"),
  day_off: two("Is tomorrow a production day?", "நாளை உற்பத்தி நாளா?"),
  peak_share: two("How much power is used in the peak hours?", "பீக் நேரத்தில் எவ்வளவு மின்சாரம் போகிறது?"),
  who_approves: two("Who approves the plan?", "திட்டத்தை யார் அனுமதிக்கிறார்?"),
  carbon_split: two("What makes up the carbon number?", "கார்பன் எண் எதிலிருந்து வருகிறது?"),
  sec_month: two("How much electricity per tonne of good castings?", "நல்ல வார்ப்பு டன்னுக்கு எவ்வளவு மின்சாரம்?"),
  max_demand: two("What is maximum demand, and what does it cost?", "அதிகபட்ச டிமாண்ட் என்றால் என்ன, அதன் செலவு என்ன?"),
  cd_cut: two("Should we cut the contract demand?", "கான்ட்ராக்ட் டிமாண்டைக் குறைக்கலாமா?"),
  harmonics: two("What should we do about harmonics?", "ஹார்மோனிக்ஸ் பற்றி என்ன செய்வது?"),
  contact: two("Who do we call for help?", "உதவிக்கு யாரை அழைப்பது?"),
  refund: two("Can we get our money back?", "பணம் திரும்பக் கிடைக்குமா?"),
};

const SAFE = two("Is this safe?", "இது பாதுகாப்பானதா?");

/** Reports a question can reach without one topic behind it. */
const REPORTS: Partial<Record<AdvisorIntentId, Two>> = {
  schedule_plan: two("What is the next heat plan, and what does it save?", "அடுத்த ஹீட் திட்டம் என்ன, எவ்வளவு சேமிக்கும்?"),
  heat_lookup: two("How did that day's heats go?", "அந்த நாளின் ஹீட்கள் எப்படி?"),
  actions_waste: two("What is open to fix?", "சரிசெய்ய என்னென்ன உள்ளன?"),
  tariff_plant: two("What does a unit of electricity cost?", "ஒரு யூனிட் மின்சார விலை என்ன?"),
};

const MACHINES: Partial<Record<MachineChannel, Two>> = {
  furnace: two("the furnace", "ஃபர்னஸ்"),
  cooling: two("the cooling system", "குளிரூட்டும் அமைப்பு"),
  dust_collector: two("the dust collector", "தூசி சேகரிப்பான்"),
  sand_plant: two("the sand plant", "மணல் ஆலை"),
  fettling: two("fettling", "ஃபெட்லிங்"),
  lighting: two("the lighting", "விளக்குகள்"),
  office: two("the office", "அலுவலகம்"),
};
const MEANT: Partial<Record<AdvisorIntentId, Two>> = {
  carbon_cbam: two("What is CBAM?", "CBAM என்றால் என்ன?"),
  heats_sec: two("What is energy per tonne?", "டன்னுக்கு மின்சாரம் (SEC) என்றால் என்ன?"),
  lead_heat: two("What is holding?", "ஹோல்டிங் என்றால் என்ன?"),
  machine_status: two("What is power factor?", "பவர் ஃபேக்டர் என்றால் என்ன?"),
  demand_charge: two("What is a demand charge?", "டிமாண்ட் கட்டணம் என்றால் என்ன?"),
};

/** Every question an answer may say it is answering, for the tests. */
export const ASKED_QUESTIONS = ASKED;

export function answeredQuestion(c: ClassificationResult, lang: AdvisorLang): string {
  const ta = lang === "ta";
  const e = c.entities;
  const on = e?.isoDate ?? (e?.monthDay ? `2026-${e.monthDay}` : null);
  const day = e?.relativeDay === "yesterday" ? (ta ? " (நேற்று)" : " (yesterday)") : on ? ` (${dayLabel(on)})` : "";
  if (c.ask === "define" && MEANT[c.intent]) return MEANT[c.intent]![lang];
  if (c.ask === "first_heat") return ASKED.first_heat![lang];
  if (c.intent === "heat_lookup" && e?.heatNo != null) {
    if (c.ask === "why_hold") return ta ? `ஹீட் ${e.heatNo} ஏன் காத்திருந்தது?${day}` : `Why did Heat ${e.heatNo} wait?${day}`;
    return ta ? `ஹீட் ${e.heatNo} எப்படி இருந்தது?${day}` : `How did Heat ${e.heatNo} go?${day}`;
  }
  if (c.intent === "melt_time" || c.ask === "rate_at") {
    const h = e?.hours?.map((x) => `${String(x % 24).padStart(2, "0")}:00`);
    if (h?.length) return ta ? `${h.join(", ")} மணிக்கு மின்சார விலை என்ன?` : `What does power cost at ${h.join(" and ")}?`;
    if (e?.isNow) return ta ? "இப்போது மின்சார விலை என்ன?" : "What does power cost now?";
    if (c.concepts?.includes("night") && !c.concepts.includes("peak")) return ta ? "இரவில் மின்சார விலை என்ன?" : "What does power cost at night?";
  }
  if (c.intent === "machine_status" && e?.machineChannel !== "incomer") {
    const m = MACHINES[e?.machineChannel ?? "compressor"]?.[lang] ?? (ta ? "ஏர் கம்பிரசர்" : "the air compressor");
    if (c.ask === "off_hours") return ta ? `வேலை இல்லாதபோது ${m} ஓடுகிறதா?` : `Does ${m} run when it is not needed?`;
    if (c.ask === "why_machine") return ta ? `${m}: ஏன் எச்சரிக்கை?` : `Why is ${m} flagged?`;
    if (c.ask === "machine_money") return ta ? `${m} மாதம் எவ்வளவு வீணாக்குகிறது?` : `How much does ${m} waste in a month?`;
    if (m !== (ta ? "ஏர் கம்பிரசர்" : "the air compressor")) return ta ? `${m}: இப்போதைய நிலை என்ன?` : `How is ${m} running?`;
    return TOPICS.machine.question[lang];
  }
  if (c.ask === "safe_limit") return SAFE[lang];
  if (c.ask === "plan_hours" && e?.hours?.length) {
    const by = `${String(e.hours[0] % 24).padStart(2, "0")}:00`;
    return ta ? `எல்லா ஹீட்களும் ${by}-க்குள் முடியுமா?` : `Can all the heats finish by ${by}?`;
  }
  if (c.intent === "heat_lookup" && (c.ask === "worst_heat" || c.ask === "best_heat" || c.ask === "costliest_heat")) {
    const waited = c.ask === "worst_heat" && c.concepts?.includes("hold");
    const q = waited ? two("Which heat waited longest today?", "இன்று எந்த ஹீட் அதிக நேரம் காத்திருந்தது?")[lang] : TOPICS[c.ask].question[lang];
    if (!day && !e?.manyDays) return q;
    const span = e?.manyDays ? (ta ? " (பதிவில் உள்ள எல்லா நாட்களும்)" : " (every day in the log)") : day;
    return q.replace(ta ? /இன்று /u : / today\?$/, ta ? "" : "?") + span;
  }
  if (c.ask && ASKED[c.ask]) return ASKED[c.ask]![lang] + day;
  const own = Object.values(TOPICS).find((t) => t.intent === c.intent && t.ask === (c.ask ?? null));
  if (!c.ask && c.intent !== own?.intent && REPORTS[c.intent]) return REPORTS[c.intent]![lang] + day;
  if (!c.ask && (c.intent === "schedule_plan" || c.intent === "heat_lookup" || (c.intent === "actions_waste"))) return REPORTS[c.intent]![lang] + day;
  return (own ?? (c.topic ? TOPICS[c.topic] : TOPICS.product)).question[lang] + day;
}

/** "What can I ask?" */
export const BROWSE: readonly { group: Two; topics: readonly TopicId[] }[] = [
  { group: two("Today", "இன்று"), topics: ["today", "worst_heat", "today_saving"] },
  { group: two("Money", "பணம்"), topics: ["bill_why", "cost_tonne", "month_money", "yearly", "payback", "price", "study"] },
  { group: two("Furnace and plan", "ஃபர்னஸ், திட்டம்"), topics: ["plan", "same_output", "overtime", "all_night", "stop_at_peak"] },
  { group: two("Machines", "இயந்திரங்கள்"), topics: ["machine_rank", "fix", "machine"] },
  { group: two("Carbon", "கார்பன்"), topics: ["carbon", "carbon_scope", "solar"] },
  { group: two("Data and trust", "தரவு, நம்பகம்"), topics: ["real", "other_plants", "check_saving", "missing_readings", "leak_check"] },
  { group: two("Pilot", "கள சோதனை"), topics: ["decision", "first_meters", "cloud", "say_no"] },
];

const SKIP = new Set("a an the is are was do does did it its we i my our us of in on for to and or what which how when who why can will this that much many with by at be get tell show me you your".split(" "));

/** Browse questions that share words or meanings with the text typed so far, closest first. Empty text gives them all. */
export function browseMatches(text: string, lang: AdvisorLang): { group: Two; topics: TopicId[] }[] {
  const all = BROWSE.map((g) => ({ group: g.group, topics: [...g.topics] }));
  const norm = normalizeQuery(text);
  const typed = norm.split(" ").filter((w) => w.length > 1 && !SKIP.has(w));
  if (!typed.length) return all;
  const { concepts } = readWords(norm);
  const score = (g: Two, id: TopicId) => {
    const q = TOPICS[id].question;
    const own = normalizeQuery(`${q.en} ${q.ta} ${g.en} ${g.ta}`).split(" ");
    const meant = readWords(normalizeQuery(q[lang])).concepts;
    return typed.filter((w) => own.some((o) => o.startsWith(w))).length * 2 + [...concepts].filter((c) => meant.has(c)).length;
  };
  return all
    .map((g) => {
      const scored = g.topics.map((id) => ({ id, s: score(g.group, id) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
      return { group: g.group, topics: scored.map((x) => x.id), best: scored[0]?.s ?? 0 };
    })
    .filter((g) => g.topics.length)
    .sort((a, b) => b.best - a.best)
    .map(({ group, topics }) => ({ group, topics }));
}
