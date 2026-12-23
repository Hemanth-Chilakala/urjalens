/**
 * Answers whose first sentence gives exactly the thing asked: the hours, the worst heat, the
 * months, the yes or no. Longer topic reports live in responder.ts. Every figure is read from
 * the loaded plant data. A missing figure returns { missing } and is never guessed.
 */
import type {
  AdvisorLang,
  AdvisorMetric,
  ClassificationResult,
  EvidenceLink,
  PlantDataSnapshot,
} from "./types.ts";
import type { Finding, Heat, Impact, Plant, Provenance } from "../api/types.ts";
import { dayLabel, num, pct, rs, time } from "../lib/format.ts";
import { channelDisplayName, cleanProse, fmtHeatLabel, fmtShortDate, heatDayIso, shiftIsoDate } from "./text.ts";

export interface Direct {
  title: string;
  summary: string;
  bullets?: string[];
  metrics?: AdvisorMetric[];
  provenances?: Provenance[];
  uncertainty?: string;
  evidenceLinks?: EvidenceLink[];
}
export interface Missing {
  missing: (keyof PlantDataSnapshot)[];
}
/** The day asked about has no heats on record. */
export interface NoHeats {
  noHeats: string;
}

/** One plain sentence for each term a visitor may ask about. */
export const MEANINGS: Partial<Record<ClassificationResult["intent"], Record<AdvisorLang, string>>> = {
  carbon_cbam: { en: "CBAM is the EU's carbon charge on imports such as iron and steel goods.", ta: "CBAM என்பது இரும்பு, எஃகு போன்ற இறக்குமதிகளுக்கு EU விதிக்கும் கார்பன் கட்டணம்." },
  heats_sec: { en: "Energy per tonne (SEC) is the electricity used to melt one tonne of metal.", ta: "டன்னுக்கு மின்சாரம் (SEC) என்பது ஒரு டன் உலோகத்தை உருக்கத் தேவையான மின்சாரம்." },
  lead_heat: { en: "Holding is keeping molten iron hot in the furnace while it waits to be poured.", ta: "ஹோல்டிங் என்பது ஊற்றும் வரை உருகிய இரும்பை ஃபர்னஸில் சூடாக வைத்திருப்பது." },
  machine_status: { en: "Power factor shows how much of the current drawn does useful work; 1.0 is best.", ta: "பவர் ஃபேக்டர் என்பது எடுக்கும் மின்னோட்டத்தில் எவ்வளவு பயனுள்ளதாக வேலை செய்கிறது என்பதைக் காட்டும்; 1.0 சிறந்தது." },
  demand_charge: { en: "The demand charge is a monthly fee on the highest 15 minutes of power the plant draws.", ta: "டிமாண்ட் கட்டணம் என்பது ஆலை எடுக்கும் உச்ச 15 நிமிட மின்சாரத்திற்கான மாதக் கட்டணம்." },
};

/** Leak rule results on public compressor readings. A test checks them against src/airleak.json. */
export const LEAK_CHECK = {
  builtOn: { year: 2020, caught: 4, total: 4 },
  unseen: { year: 2022, caught: 0, total: 2 },
} as const;

export function leakCheckLine(lang: AdvisorLang): string {
  const { builtOn: a, unseen: b } = LEAK_CHECK;
  return lang === "ta"
    ? `பொதுவில் கிடைக்கும் கம்பிரசர் அளவீடுகளில், எங்கள் கசிவு விதி அது உருவாக்கப்பட்ட ${a.year} தரவில் ${a.caught} of ${a.total}, அது பார்க்காத ${b.year} தரவில் ${b.caught} of ${b.total} கசிவுகளைக் கண்டறிந்தது`
    : `On public compressor readings, our leak rule caught ${a.caught} of ${a.total} leaks in the ${a.year} data it was built on and ${b.caught} of ${b.total} in ${b.year} data it had never seen`;
}

/** The changes counted in the yearly saving, in plain words. */
const MEASURE_NAMES: Record<string, Record<AdvisorLang, string>> = {
  idle_switch_off: { en: "switching off idle machines", ta: "சும்மா ஓடும் இயந்திரங்களை நிறுத்துதல்" },
  air_leaks: { en: "fixing air leaks", ta: "காற்று கசிவைச் சரிசெய்தல்" },
  cooling_interlock: { en: "running the cooling pumps only when needed", ta: "குளிரூட்டும் பம்புகளைத் தேவையானபோது மட்டும் இயக்குதல்" },
  furnace_holding_lid: { en: "shorter furnace waits and lid repair", ta: "ஃபர்னஸ் காத்திருப்பைக் குறைத்தல், மூடியைச் சரிசெய்தல்" },
  tod_scheduling: { en: "melting outside the peak hours", ta: "பீக் நேரத்திற்கு வெளியே உருக்குதல்" },
};

const clock = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;

type Band = "peak" | "night" | "normal";
/** Bands of the day in order, with the night band joined across midnight. */
function bandHours(tariff: Plant["tariff"], band: Band): [number, number][] {
  const out = tariff.bands.filter((b) => b.band === band).map((b): [number, number] => [b.start_hour, b.end_hour]);
  const last = out.at(-1);
  if (out.length > 1 && out[0][0] === 0 && last?.[1] === 24) return [[last[0], out[0][1]], ...out.slice(1, -1)];
  return out;
}

const spans = (hours: [number, number][], lang: AdvisorLang) =>
  hours.map(([a, b]) => (lang === "ta" ? `${clock(a)}–${clock(b)}` : `${clock(a)} to ${clock(b)}`)).join(lang === "ta" ? ", " : " and ");

function tariffFacts(p: Plant) {
  const t = p.tariff;
  const mult = (band: Band) => t.bands.find((b) => b.band === band)?.multiplier ?? 1;
  const price = (band: Band) => `₹${num(t.energy_rs_per_unit * mult(band), 2)}`;
  const at = (h: number): Band => (t.bands.find((b) => h >= b.start_hour && h < b.end_hour)?.band ?? "normal") as Band;
  return { t, mult, price, at, more: pct(mult("peak") - 1, 0), less: pct(1 - mult("night"), 0) };
}

/** Middle estimate first, then the every-fix case, then half of it. Same figures as the Overview page. */
function moneyFacts(i: Impact) {
  const m = i.monte_carlo;
  const p = i.payback_scenarios;
  const find = (key: string) => p?.cases.find((c) => c.key === key);
  const net = m.bill_saved_rs.p50 == null ? null : m.bill_saved_rs.p50 - (p?.saas_rs_per_year ?? 0);
  const study = p?.capex_cases.exclusions.match(/Rs\.? ?([\d,]+) Energy X-Ray/);
  return {
    m,
    all: i.capex.payback_basis.all_in_rs,
    compliance: i.capex.compliance_rs,
    kitAndRepairs: p?.capex_cases.savings_bundle_rs ?? null,
    kitMonths: net && net > 0 && p?.capex_cases.savings_bundle_rs ? p.capex_cases.savings_bundle_rs / (net / 12) : null,
    every: find("full_adoption"),
    half: find("half_gross_saving"),
    study: study ? Number(study[1].replace(/,/g, "")) : null,
    monthly: p?.saas_rs_per_year != null ? p.saas_rs_per_year / 12 : null,
  };
}

export function directAnswer(
  cls: ClassificationResult,
  lang: AdvisorLang,
  snap: PlantDataSnapshot,
): Direct | Missing | NoHeats | null {
  const ta = lang === "ta";
  const say = (en: string, tamil: string) => (ta ? tamil : en);
  const link = (en: string, tamil: string, to: string): EvidenceLink => ({ label: say(en, tamil), to });
  const metric = (en: string, tamil: string, value: string, provenance: Provenance): AdvisorMetric => ({ label: say(en, tamil), value, provenance });

  const { intent, ask, entities, concepts = [], type } = cls;
  const plant = snap.plant?.data;
  const overview = snap.overview?.data;
  const impact = snap.impact?.data;
  const schedule = snap.schedule?.data;
  const nowIso = snap.health?.data?.clock.at ?? overview?.now;
  const todayIso = nowIso?.slice(0, 10) ?? null;

  const onlyAdvice = say(
    "UrjaLens only advises. A person decides, and nothing is switched on or off.",
    "UrjaLens ஆலோசனை மட்டுமே தரும். மனிதரே முடிவு செய்கிறார்; எதையும் அது இயக்காது, நிறுத்தாது.",
  );
  const confirmBill = say(
    "Tamil Nadu high-tension tariff as published; check it against the plant's own bill.",
    "வெளியிடப்பட்ட தமிழ்நாடு HT கட்டணம்; ஆலையின் மின் ரசீதுடன் சரிபார்க்கவும்.",
  );

  /* ---------- Hours and tariff ---------- */

  if (intent === "melt_time" || (intent === "tariff_plant" && (ask === "peak_hours" || ask === "cheap_hours" || ask === "melt_when" || ask === "rate_at" || ask === "pf_rule"))) {
    if (!plant) return { missing: ["plant"] };
    const { t, price, at, more, less } = tariffFacts(plant);
    const peak = bandHours(t, "peak");
    const night = bandHours(t, "night");
    const normalInShift = bandHours(t, "normal")
      .map(([a, b]): [number, number] => [Math.max(a, plant.shift.start_hour), Math.min(b, plant.shift.end_hour)])
      .filter(([a, b]) => b > a);
    const shift = `${clock(plant.shift.start_hour)}–${clock(plant.shift.end_hour)}`;
    const cycle = schedule?.heat_cycle;
    const heatKwh = cycle?.kwh_per_heat ?? null;
    const extra = heatKwh != null ? heatKwh * t.energy_rs_per_unit * (tariffFacts(plant).mult("peak") - 1) : null;
    const metrics = [
      metric(`Peak hours (+${more})`, `பீக் நேரம் (+${more})`, `${spans(peak, lang)} · ${price("peak")}`, t.provenance),
      metric("Normal hours", "சாதாரண நேரம்", price("normal"), t.provenance),
      metric(`Night hours (−${less})`, `இரவு நேரம் (−${less})`, `${spans(night, lang)} · ${price("night")}`, t.provenance),
    ];
    const common = {
      metrics,
      provenances: [t.provenance] as Provenance[],
      uncertainty: confirmBill,
      evidenceLinks: [
        link("Load and tariff hours today", "இன்றைய சுமை & கட்டண நேரம்", "/#overview-load"),
        link("Plan heats around the peak", "பீக் நேரத்தைத் தவிர்க்கும் திட்டம்", "/scheduler#schedule-controls"),
      ],
    };
    const extraLine =
      extra != null
        ? [say(
            `One heat takes about ${num(heatKwh)} kWh, so melting it in the peak costs about ${rs(extra, false)} more.`,
            `ஒரு ஹீட்டுக்குச் சுமார் ${num(heatKwh)} kWh தேவை; பீக் நேரத்தில் உருக்கினால் சுமார் ${rs(extra, false)} கூடுதல்.`,
          )]
        : [];

    if (ask === "pf_rule") {
      const pf = overview?.kpis.find((k) => k.id === "pf");
      const limit = num(t.pf_penalty_below, 2);
      return {
        ...common,
        title: say(`Power factor: extra charge below ${limit}`, `பவர் ஃபேக்டர்: ${limit}-க்குக் கீழ் கூடுதல் கட்டணம்`),
        summary: say(
          `If the month's power factor falls below ${limit}, the utility adds a charge to the energy bill; at ${limit} or above there is none.${pf ? ` This plant is at ${pf.display}.` : ""}`,
          `மாத சராசரி பவர் ஃபேக்டர் ${limit}-க்குக் கீழ் சென்றால் மின் கட்டணத்தில் கூடுதல் தொகை சேரும்; ${limit} அல்லது அதற்கு மேல் இருந்தால் இல்லை.${pf ? ` இந்த ஆலையில் இப்போது ${pf.display}.` : ""}`,
        ),
        bullets: t.pf_penalty_tiers.map((x) =>
          say(
            `At ${num(x.pf_at_or_above, 2)} or above but below ${limit}: ${pct(x.rs_share_per_point, 1)} of the energy charge for each 0.01 below ${limit}.`,
            `${num(x.pf_at_or_above, 2)} முதல் ${limit} வரை: ${limit}-க்குக் கீழ் ஒவ்வொரு 0.01-க்கும் மின் கட்டணத்தில் ${pct(x.rs_share_per_point, 1)}.`,
          ),
        ).slice(0, 2),
      };
    }

    if (intent === "tariff_plant" && ask !== "rate_at") {
      const cheapLine = say(
        `Power is cheapest from ${spans(night, lang)}: ${price("night")} a unit, ${less} below the normal ${price("normal")}.`,
        `மின்சாரம் மலிவான இரவு நேரம் ${spans(night, lang)}: யூனிட்டுக்கு ${price("night")}, சாதாரண ${price("normal")}-ஐ விட ${less} குறைவு.`,
      );
      const peakLine = say(
        `Power costs most in the peak hours, ${spans(peak, lang)}: ${price("peak")} a unit, ${more} above the normal ${price("normal")}.`,
        `மின்சாரம் அதிக விலையுள்ள பீக் நேரம் ${spans(peak, lang)}: யூனிட்டுக்கு ${price("peak")}, சாதாரண ${price("normal")}-ஐ விட ${more} அதிகம்.`,
      );
      const bestLine = say(
        `The best melting hours inside this plant's ${shift} shifts are ${spans(normalInShift.filter(([a, b]) => b - a > 1), lang)}, outside the peak.`,
        `இந்த ஆலையின் ${shift} ஷிஃப்டுகளுக்குள் உருக்கச் சிறந்த நேரம் ${spans(normalInShift.filter(([a, b]) => b - a > 1), lang)}; அது பீக் நேரத்திற்கு வெளியே.`,
      );
      if (ask === "cheap_hours")
        return { ...common, title: say(`Cheapest power: ${spans(night, lang)}`, `மலிவான மின்சாரம்: ${spans(night, lang)}`), summary: `${cheapLine} ${bestLine}`, bullets: [peakLine] };
      if (ask === "melt_when")
        return { ...common, title: say("Best hours to melt", "உருக்கச் சிறந்த நேரம்"), summary: `${bestLine} ${peakLine}`, bullets: [cheapLine, ...extraLine, onlyAdvice] };
      return {
        ...common,
        title: say(`Peak hours: ${spans(peak, lang)}`, `பீக் நேரம்: ${spans(peak, lang)}`),
        summary: `${peakLine} ${cheapLine}`,
        bullets: [
          ...(type === "why"
            ? [say("The state tariff order sets this extra charge because demand on the grid is highest then.", "மின் கட்டமைப்பில் தேவை அதிகமாக இருப்பதால் மாநில கட்டண ஆணை இந்தக் கூடுதல் கட்டணத்தை விதிக்கிறது.")]
            : []),
          bestLine,
          ...extraLine,
        ],
      };
    }

    // "Can I melt at <time>?" and "what is the rate at <time>?"
    const line = (h: number): string => {
      const band = at(h);
      if (band === "peak")
        return say(
          `${clock(h)} is in the peak hours, so each unit costs ${price("peak")} instead of ${price("normal")}, ${more} more`,
          `${clock(h)} பீக் நேரத்தில் வருகிறது; யூனிட்டுக்கு ${price("normal")}-க்குப் பதில் ${price("peak")}, ${more} அதிகம்`,
        );
      if (band === "night")
        return say(
          `${clock(h)} is in the cheap night hours, at ${price("night")} a unit, ${less} below normal`,
          `${clock(h)} மலிவான இரவு நேரத்தில் வருகிறது; யூனிட்டுக்கு ${price("night")}, சாதாரணத்தை விட ${less} குறைவு`,
        );
      return say(
        `${clock(h)} is outside the peak hours, at the normal ${price("normal")} a unit`,
        `${clock(h)} பீக் நேரத்திற்கு வெளியே வருகிறது; யூனிட்டுக்குச் சாதாரண ${price("normal")}`,
      );
    };
    const named = entities?.hours ?? [];
    const wantsNight = concepts.includes("night");
    const wantsPeak = concepts.includes("peak");
    const nowHour = nowIso ? Number(time(nowIso).slice(0, 2)) : null;
    const asked = named.length ? named : entities?.isNow && nowHour != null ? [nowHour] : wantsPeak && !wantsNight ? [peak[0][0]] : [night[0][0]];
    const whole = !named.length && !(entities?.isNow && nowHour != null);
    const h = asked[0];
    const band = at(h);
    const melting = concepts.some((c) => c === "melt" || c === "heat" || c === "furnace");
    const yes = type === "can" && melting ? (band === "peak" ? say("You can, but ", "உருக்கலாம், ஆனால் ") : say("Yes: ", "ஆம்: ")) : "";
    const sentences: string[] = [];
    if (whole) {
      sentences.push(
        band === "peak"
          ? say(`${yes}the peak hours, ${spans(peak, lang)}, cost ${more} more: ${price("peak")} a unit instead of ${price("normal")}.`, `${yes}பீக் நேரம் ${spans(peak, lang)} ${more} கூடுதல் விலை: யூனிட்டுக்கு ${price("normal")}-க்குப் பதில் ${price("peak")}.`)
          : say(`${yes}the night hours, ${spans(night, lang)}, are the cheapest: ${price("night")} a unit, ${less} below normal.`, `${yes}இரவு நேரம் ${spans(night, lang)} மிக மலிவு: யூனிட்டுக்கு ${price("night")}, சாதாரணத்தை விட ${less} குறைவு.`),
      );
    } else if (asked.length > 1 && at(asked[1]) !== band) {
      sentences.push(`${line(h)}; ${line(asked[1])}.`);
    } else if (asked.length > 1) {
      sentences.push(say(`${yes}both ${clock(h)} and ${clock(asked[1])} are ${band === "peak" ? `peak hours, at ${price("peak")} a unit, ${more} above normal` : `outside the peak hours, at ${price(band)} a unit`}.`, `${yes}${clock(h)}, ${clock(asked[1])} இரண்டும் ${band === "peak" ? `பீக் நேரம்; யூனிட்டுக்கு ${price("peak")}, ${more} அதிகம்` : `பீக் நேரத்திற்கு வெளியே; யூனிட்டுக்கு ${price(band)}`}.`));
    } else sentences.push(`${yes}${line(h)}.`);

    if (band === "peak") {
      if (asked.length > 1) sentences.push(say("Between the two peaks the price is normal.", "இரண்டு பீக் நேரங்களுக்கும் இடையில் விலை சாதாரணம்."));
      const ends = peak.find(([a, b]) => h >= a && h < b)?.[1];
      if (ends != null && !whole && asked.length === 1) sentences.push(say(`From ${clock(ends)} the price drops.`, `${clock(ends)} முதல் விலை குறையும்.`));
      if (melting) sentences.push(...extraLine);
    } else if (melting && asked.length === 1) {
      const next = peak.find(([a]) => a > h)?.[0];
      if (cycle && next != null && !whole && h * 60 + cycle.minutes > next * 60)
        sentences.push(say(`A heat takes about ${num(cycle.minutes)} minutes, so it would run into the peak that starts at ${clock(next)}.`, `ஒரு ஹீட்டுக்குச் சுமார் ${num(cycle.minutes)} நிமிடம் ஆகும்; எனவே அது ${clock(next)}-க்குத் தொடங்கும் பீக் நேரத்திற்குள் செல்லும்.`));
      if (h < plant.shift.start_hour || h >= plant.shift.end_hour)
        sentences.push(say(`This plant works ${shift}, so a night heat needs people on site.`, `இந்த ஆலை ${shift} இயங்குகிறது; இரவு ஹீட்டுக்கு ஆட்கள் தேவை.`));
    }
    return {
      ...common,
      title: whole
        ? say(band === "peak" ? "Melting in the peak hours" : "Melting at night", band === "peak" ? "பீக் நேரத்தில் உருக்குதல்" : "இரவில் உருக்குதல்")
        : asked.length > 1
          ? say(`Power at ${clock(h)} and ${clock(asked[1])}`, `${clock(h)}, ${clock(asked[1])} மின் விலை`)
          : `${clock(h)}: ${band === "peak" ? say("peak hours", "பீக் நேரம்") : band === "night" ? say("cheap night hours", "மலிவான இரவு நேரம்") : say("normal hours", "சாதாரண நேரம்")}`,
      summary: sentences.join(" ").replace(/^[a-z]/, (c) => c.toUpperCase()),
      bullets: [
        say(`Peak hours are ${spans(peak, lang)}; the cheapest hours are ${spans(night, lang)}.`, `பீக் நேரம் ${spans(peak, lang)}; மலிவான நேரம் ${spans(night, lang)}.`),
        onlyAdvice,
      ],
    };
  }

  if (ask === "peak_share") {
    if (!overview) return { missing: ["overview"] };
    const kpi = overview.kpis.find((k) => k.id === "peak_share");
    if (!kpi) return null;
    return {
      title: say(`Peak-hour share: ${kpi.display}%`, `பீக் நேரப் பங்கு: ${kpi.display}%`),
      summary: say(`${kpi.display}% of the plant's power is used in the peak hours, over the last 7 full production days.`, `கடந்த 7 முழு உற்பத்தி நாட்களில் ஆலையின் ${kpi.display}% மின்சாரம் பீக் நேரத்தில் பயன்படுத்தப்பட்டது.`),
    };
  }

  /* ---------- Contract demand ---------- */

  if (intent === "demand_charge" && (ask === "contract" || ask === "demand_risk")) {
    const risk = (snap.actions?.data?.actions ?? overview?.actions ?? []).find((f) => f.kind === "risk");
    const max = risk?.params?.max_kva;
    if (!plant || !risk || typeof max !== "number") return null;
    const today = say(`Today's highest 15 minutes was ${num(max)} kVA.`, `இன்றைய உச்ச 15 நிமிடம் ${num(max)} kVA.`);
    return ask === "contract"
      ? {
          title: say(`Contract demand: ${num(plant.contract_demand_kva)} kVA`, `கான்ட்ராக்ட் டிமாண்ட்: ${num(plant.contract_demand_kva)} kVA`),
          summary: say(
            `The contract demand is ${num(plant.contract_demand_kva)} kVA, charged at ${rs(plant.tariff.demand_rs_per_kva_month, false)} a month for each kVA of the month's highest 15 minutes, with a minimum of ${num(plant.tariff.demand_floor_kva)} kVA. ${today}`,
            `கான்ட்ராக்ட் டிமாண்ட் ${num(plant.contract_demand_kva)} kVA; மாதத்தின் உச்ச 15 நிமிடத்தின் ஒவ்வொரு kVA-க்கும் ${rs(plant.tariff.demand_rs_per_kva_month, false)}, குறைந்தபட்சம் ${num(plant.tariff.demand_floor_kva)} kVA. ${today}`,
          ),
        }
      : {
          title: say(`Demand risk: ${rs(risk.rs_per_month, false)} a month`, `டிமாண்ட் ஆபத்து: மாதம் ${rs(risk.rs_per_month, false)}`),
          summary: say(`${rs(risk.rs_per_month, false)} a month if today's peak is repeated; this is a risk and is never added to savings. ${today}`, `இன்றைய உச்சம் மீண்டும் வந்தால் மாதம் ${rs(risk.rs_per_month, false)}; இது ஆபத்து, சேமிப்பில் சேராது. ${today}`),
        };
  }

  if (intent === "demand_charge" && (ask === "headroom" || ask === "crossing")) {
    if (!plant) return { missing: ["plant"] };
    const list = snap.actions?.data?.actions ?? overview?.actions ?? [];
    const max = list.find((f) => f.kind === "risk")?.params?.max_kva;
    const top = typeof max === "number" ? max : null;
    const limit = plant.contract_demand_kva;
    const left = top != null ? limit - top : null;
    const rate = rs(plant.tariff.demand_rs_per_kva_month, false);
    const where =
      left == null
        ? ""
        : left >= 0
          ? say(`Today's highest 15 minutes reached ${num(top)} kVA, ${num(left)} kVA below the limit.`, `இன்றைய உச்ச 15 நிமிடம் ${num(top)} kVA; வரம்பிற்கு ${num(left)} kVA குறைவு.`)
          : say(`Today's highest 15 minutes reached ${num(top)} kVA, ${num(-left)} kVA over the limit.`, `இன்றைய உச்ச 15 நிமிடம் ${num(top)} kVA; வரம்பை விட ${num(-left)} kVA அதிகம்.`);
    const rule = say(
      `If any 15 minutes goes above your ${num(limit)} kVA contract, you pay ${rate} for every kVA of that peak for the whole month.`,
      `ஏதேனும் 15 நிமிடம் ${num(limit)} kVA கான்ட்ராக்ட் டிமாண்டைத் தாண்டினால், அந்த உச்சத்தின் ஒவ்வொரு kVA-க்கும் மாதம் முழுவதும் ${rate} செலுத்த வேண்டும்.`,
    );
    if (ask === "headroom" && left == null) return null;
    return {
      title:
        ask === "headroom"
          ? say(`${num(Math.max(0, left ?? 0))} kVA left below the contract`, `கான்ட்ராக்ட் டிமாண்டிற்கு ${num(Math.max(0, left ?? 0))} kVA மீதம்`)
          : say(`Going over ${num(limit)} kVA`, `${num(limit)} kVA தாண்டினால்`),
      summary:
        ask === "headroom"
          ? say(
              `You had ${num(Math.max(0, left ?? 0))} kVA to spare today: the highest 15 minutes was ${num(top)} kVA against a ${num(limit)} kVA contract.`,
              `இன்று ${num(Math.max(0, left ?? 0))} kVA மீதம் இருந்தது: உச்ச 15 நிமிடம் ${num(top)} kVA, கான்ட்ராக்ட் ${num(limit)} kVA.`,
            )
          : `${rule} ${where}`,
      bullets: [
        ...(ask === "headroom" ? [rule] : []),
        say(
          `Below ${num(plant.tariff.demand_floor_kva)} kVA the charge stays the same, because the bill counts at least ${pct(plant.tariff.demand_floor_share, 0)} of the contract.`,
          `${num(plant.tariff.demand_floor_kva)} kVA-க்குக் கீழ் கட்டணம் மாறாது; ரசீது கான்ட்ராக்டின் ${pct(plant.tariff.demand_floor_share, 0)}-ஐக் குறைந்தபட்சமாகக் கணக்கிடுகிறது.`,
        ),
        say("The utility can also add an excess-demand levy. That is not in this figure, so check your supply agreement.", "மின் வாரியம் கூடுதல் டிமாண்ட் அபராதமும் சேர்க்கலாம். அது இந்த எண்ணில் இல்லை; உங்கள் ஒப்பந்தத்தைப் பார்க்கவும்."),
        say("Starting the sand plant and the furnace a few minutes apart keeps the peak down.", "மணல் ஆலையையும் ஃபர்னஸையும் சில நிமிட இடைவெளியில் தொடங்கினால் உச்சம் குறையும்."),
      ],
      uncertainty: say("One month's highest 15 minutes sets the charge. This is a risk, so it is never counted as a saving.", "ஒரு மாதத்தின் உச்ச 15 நிமிடமே கட்டணத்தை முடிவு செய்கிறது. இது ஆபத்து; சேமிப்பாகக் கணக்கிடப்படாது."),
    };
  }

  /* ---------- Money ---------- */

  if (intent === "impact_annual" || intent === "price_capex" || ask === "co2_saved" || ask === "bill_amount") {
    if (!impact) return { missing: ["impact"] };
    const f = moneyFacts(impact);
    const m = f.m;
    const modelled: Provenance[] = ["modelled"];
    const links = [
      link("Open Impact", "ஆண்டு தாக்கம் & பேபேக்", "/impact"),
      link("Savings on the simulated plant", "மாதிரி ஆலையின் சேமிப்பு", "/savings#mv-verified"),
    ];
    const notQuote = say(
      "Modelled on the Tamil Nadu tariff, not measured at a real plant. Installation has no quote yet.",
      "தமிழ்நாடு கட்டணத்தில் மாடல் கணிப்பு; உண்மையான ஆலையில் அளக்கப்படவில்லை. நிறுவல் விலை மேற்கோள் இன்னும் இல்லை.",
    );

    if (ask === "co2_saved")
      return {
        title: say(`CO₂ avoided: about ${num(m.t_co2_saved.p50)} tonnes a year`, `தவிர்க்கப்படும் CO₂: ஆண்டுக்குச் சுமார் ${num(m.t_co2_saved.p50)} டன்`),
        summary: say(
          `About ${num(m.t_co2_saved.p50)} tonnes of CO₂ a year in the middle estimate, from using ${num(m.kwh_saved.p50)} fewer units of grid power.`,
          `நடு மதிப்பீட்டில் ஆண்டுக்குச் சுமார் ${num(m.t_co2_saved.p50)} டன் CO₂; ${num(m.kwh_saved.p50)} யூனிட் மின்சாரம் குறைவதால்.`,
        ),
        bullets: [], metrics: [], provenances: modelled, uncertainty: notQuote,
        evidenceLinks: [link("Open Carbon", "கார்பன் பக்கம்", "/carbon"), links[0]],
      };

    if (ask === "bill_amount") {
      const bill = impact.scenarios.find((s) => s.key === "tn_ht")?.bill_rs ?? null;
      if (bill == null) return null;
      return {
        title: say(`Bill before fixes: about ${rs(bill)} a year`, `திருத்தங்களுக்கு முன் மின் கட்டணம்: ஆண்டுக்குச் சுமார் ${rs(bill)}`),
        summary: say(
          `This simulated plant's electricity bill is about ${rs(bill / 12)} a month, or ${rs(bill)} a year, before any fix. The middle estimate cuts ${pct(m.bill_saved_pct.p50)} of it.`,
          `இந்த மாதிரி ஆலையின் மின் கட்டணம் திருத்தங்களுக்கு முன் மாதம் சுமார் ${rs(bill / 12)}, ஆண்டுக்கு ${rs(bill)}. நடு மதிப்பீட்டில் அதில் ${pct(m.bill_saved_pct.p50)} குறையும்.`,
        ),
      };
    }

    if (intent === "impact_annual") {
      const paybackLine = say(
        `About ${num(m.payback_months_all_capex.p50, 1)} months to earn back the full ${rs(f.all)}, in the middle estimate.`,
        `முழு ${rs(f.all)} முதலீடு திரும்ப நடு மதிப்பீட்டில் ${num(m.payback_months_all_capex.p50, 1)} மாதங்கள் ஆகும்.`,
      );
      const yearLine = say(
        `About ${rs(m.bill_saved_rs.p50)} a year saved in the middle estimate, ${pct(m.bill_saved_pct.p50)} of the bill; 8 in 10 modelled cases fall between ${rs(m.bill_saved_rs.p10)} and ${rs(m.bill_saved_rs.p90)}.`,
        `நடு மதிப்பீட்டில் ஆண்டுக்கு ${rs(m.bill_saved_rs.p50)} சேமிப்பு (கட்டணத்தில் ${pct(m.bill_saved_pct.p50)}); 10-ல் 8 மாடல் கணக்குகள் ${rs(m.bill_saved_rs.p10)} முதல் ${rs(m.bill_saved_rs.p90)} வரை.`,
      );
      const halfLine = f.half
        ? say(
            `At half of the every-fix case, it saves ${rs(f.half.gross_saving_rs_yr)} a year and takes ${num(f.half.payback_months_all_in, 1)} months to pay back.`,
            `எல்லாத் திருத்தங்களின் பலனில் பாதி மட்டும் கிடைத்தால் ஆண்டுக்கு ${rs(f.half.gross_saving_rs_yr)}; முதலீடு திரும்ப ${num(f.half.payback_months_all_in, 1)} மாதங்கள்.`,
          )
        : "";
      const everyLine = f.every
        ? say(
            `If every fix is kept up all year: ${rs(f.every.gross_saving_rs_yr)} a year and ${num(f.every.payback_months_all_in, 1)} months.`,
            `எல்லாத் திருத்தங்களும் ஆண்டு முழுவதும் தொடர்ந்தால்: ஆண்டுக்கு ${rs(f.every.gross_saving_rs_yr)}, ${num(f.every.payback_months_all_in, 1)} மாதங்கள்.`,
          )
        : "";
      const whyLine = say(
        `The ${rs(f.all)} counts everything, including ${rs(f.compliance)} of compliance equipment that saves nothing in the model.`,
        `எல்லாச் செலவும் சேர்க்கப்பட்டுள்ளது: ${rs(f.all)}-ல் ${rs(f.compliance)} இணக்க உபகரணங்கள்; மாடலில் அவை எதையும் சேமிக்காது.`,
      );
      const kitLine = f.kitMonths != null
        ? say(`Meters and repairs alone (${rs(f.kitAndRepairs)}) come back in ${num(f.kitMonths, 1)} months in the middle estimate.`, `மீட்டர், பழுதுநீக்கம் மட்டும் (${rs(f.kitAndRepairs)}) நடு மதிப்பீட்டில் ${num(f.kitMonths, 1)} மாதங்களில் திரும்பும்.`)
        : "";
      const parts = impact.tn.measures.filter((x) => (x.rs_saved ?? 0) > 0).sort((a, b) => (b.rs_saved ?? 0) - (a.rs_saved ?? 0));
      const label = (x: (typeof parts)[number]) => MEASURE_NAMES[(x as { key?: string }).key ?? ""]?.[lang] ?? x.measure;
      const sumLine = say(
        `The saving comes from ${num(parts.length)} changes; the largest are ${parts.slice(0, 2).map(label).join(" and ")}.`,
        `சேமிப்பு ${num(parts.length)} மாற்றங்களிலிருந்து வருகிறது; பெரியவை: ${parts.slice(0, 2).map(label).join(", ")}.`,
      );
      const first = ask === "why_saving" && parts.length > 1 ? [sumLine, yearLine] : ask === "yearly_saving" ? [yearLine, paybackLine] : ask === "half_case" && halfLine ? [halfLine, paybackLine] : ask === "why_payback" ? [whyLine, kitLine] : [paybackLine, yearLine];
      const rest = [paybackLine, yearLine, everyLine, halfLine, whyLine].filter((x) => x && !first.includes(x));
      return {
        title: say(
          `Middle estimate: ${rs(m.bill_saved_rs.p50)} a year, paid back in ${num(m.payback_months_all_capex.p50, 1)} months`,
          `நடு மதிப்பீடு: ஆண்டுக்கு ${rs(m.bill_saved_rs.p50)}, ${num(m.payback_months_all_capex.p50, 1)} மாதங்களில் திரும்பும்`,
        ),
        summary: first.filter(Boolean).join(" "),
        bullets: ask === "why_payback" ? [paybackLine, everyLine].filter(Boolean) : rest.slice(0, 4),
        metrics: [
          metric("Paid back in", "திரும்பும் காலம்", `${num(m.payback_months_all_capex.p50, 1)} ${say("months", "மாதங்கள்")}`, "modelled"),
          metric("Saved a year", "ஆண்டு சேமிப்பு", `${rs(m.bill_saved_rs.p50)} (${pct(m.bill_saved_pct.p50)})`, "modelled"),
          metric("8 in 10 cases", "10-ல் 8 கணக்குகள்", `${num(m.payback_months_all_capex.p10, 1)}–${num(m.payback_months_all_capex.p90, 1)} ${say("months", "மாதங்கள்")}`, "modelled"),
        ],
        provenances: modelled,
        uncertainty: notQuote,
        evidenceLinks: links,
      };
    }

    // Price
    const kits = impact.capex.kits;
    const starter = kits.starter.installed_planning_rs;
    const full = kits.full.installed_planning_rs;
    const zero = impact.commercials;
    const feeLine =
      f.study != null
        ? say(`${rs(f.study, false)} for a first study of your meter file, then ${rs(f.monthly, false)} a month for the software.`, `முதலில் உங்கள் மீட்டர் கோப்பின் ஆய்வுக்கு ${rs(f.study, false)}, பிறகு மென்பொருளுக்கு மாதம் ${rs(f.monthly, false)}.`)
        : say(`${rs(f.monthly, false)} a month for the software.`, `மென்பொருளுக்கு மாதம் ${rs(f.monthly, false)}.`);
    const kitPrice = say(
      `The plant buys the meters: about ${rs(starter, false)} installed for the starter kit, or ${rs(full, false)} for the full kit.`,
      `மீட்டர்களை ஆலை வாங்கும்: நிறுவலுடன் தொடக்க கிட் சுமார் ${rs(starter, false)}, முழு கிட் ${rs(full, false)}.`,
    );
    return {
      title: say(`Price: ${f.study != null ? `${rs(f.study, false)}, then ` : ""}${rs(f.monthly, false)} a month`, `விலை: ${f.study != null ? `${rs(f.study, false)}, பிறகு ` : ""}மாதம் ${rs(f.monthly, false)}`),
      summary: ask === "kit_price" ? `${kitPrice} ${feeLine}` : `${feeLine} ${kitPrice}`,
      bullets: [
        say("The study needs no hardware and no shutdown. If there is little to save, you stop there.", "ஆய்வுக்கு உபகரணமோ ஆலை நிறுத்தமோ தேவையில்லை. சேமிக்க அதிகம் இல்லை என்றால் அங்கேயே நிறுத்தலாம்."),
        say(
          `Everything together, with repairs (${rs(impact.capex.savings_bundle_rs, false)}) and compliance equipment (${rs(f.compliance, false)}): ${rs(f.all, false)}.`,
          `பழுதுநீக்கம் (${rs(impact.capex.savings_bundle_rs, false)}), இணக்க உபகரணங்கள் (${rs(f.compliance, false)}) உட்பட மொத்தம்: ${rs(f.all, false)}.`,
        ),
        ...(zero?.zero?.run_rate?.share != null
          ? [say(`A no-upfront option is also modelled: it finances ${rs(zero.zero.principal_rs, false)} and takes ${pct(zero.zero.run_rate.share, 0)} of the estimated saving.`, `முன்பணம் இல்லாத திட்டமும் மாடலில் உள்ளது: ${rs(zero.zero.principal_rs, false)} நிதியுதவி, மதிப்பிடப்பட்ட சேமிப்பில் ${pct(zero.zero.run_rate.share, 0)} பங்கு.`)]
          : []),
      ],
      metrics: [
        ...(f.study != null ? [metric("First study", "முதல் ஆய்வு", rs(f.study, false), "assumption")] : []),
        metric("Software", "மென்பொருள்", `${rs(f.monthly, false)}${say("/month", "/மாதம்")}`, "assumption"),
        metric("Starter meter kit, installed", "தொடக்க மீட்டர் கிட்", rs(starter, false), "assumption"),
        metric("Full meter kit, installed", "முழு மீட்டர் கிட்", rs(full, false), "assumption"),
      ],
      provenances: ["assumption"],
      uncertainty: say("Meter prices use the published list price. Installation and repair costs are planning figures with no quote yet.", "மீட்டர் விலை வெளியிடப்பட்ட பட்டியல் விலை. நிறுவல், பழுதுநீக்கச் செலவுகள் திட்டமிடல் எண்கள்; மேற்கோள் இன்னும் இல்லை."),
      evidenceLinks: links,
    };
  }

  /* ---------- Heats ---------- */

  if (intent === "heat_lookup" && (ask === "worst_heat" || ask === "best_heat")) {
    const heats = snap.heats?.data?.heats;
    if (!heats) return { missing: ["heats"] };
    const days = [...new Set(heats.map(heatDayIso))].sort();
    const today = todayIso ?? days.at(-1) ?? "";
    const wanted =
      entities?.isoDate ??
      (entities?.monthDay ? (days.find((d) => d.endsWith(entities.monthDay ?? "")) ?? `${today.slice(0, 4)}-${entities.monthDay}`) : null) ??
      (entities?.relativeDay === "yesterday" ? shiftIsoDate(today, -1) : today);
    // "This week" means every day the heat log holds, and the answer names those days.
    const many = Boolean(entities?.manyDays);
    const day = many ? heats : heats.filter((h) => heatDayIso(h) === wanted);
    if (!day.length) return { noHeats: wanted };
    const when = many
      ? say(`from ${fmtShortDate(days[0])} to ${fmtShortDate(days.at(-1))}`, `${fmtShortDate(days[0])} முதல் ${fmtShortDate(days.at(-1))} வரை`)
      : wanted === today ? say("today", "இன்று") : say(`on ${fmtShortDate(wanted)}`, `${fmtShortDate(wanted)} அன்று`);
    const name = (h: Heat) => {
      const label = fmtHeatLabel(h.heat_no, h.heat_id, lang);
      return many ? say(`${label} on ${fmtShortDate(heatDayIso(h))}`, `${fmtShortDate(heatDayIso(h))} ${label}`) : label;
    };
    const over = (h: Heat) => (h.sec_kwh_per_t != null && h.target_sec_kwh_per_t ? h.sec_kwh_per_t / h.target_sec_kwh_per_t - 1 : -9);
    const byOver = [...day].sort((a, b) => over(b) - over(a));
    const byHold = [...day].sort((a, b) => (b.hold_min ?? -1) - (a.hold_min ?? -1));
    const lead = !many && overview?.lead_heat && overview.lead_heat.heat_id.startsWith(wanted.replace(/-/g, "")) ? overview.lead_heat : null;
    const heatLink = (h: Heat) => link(many ? `Open ${name(h)}` : `Open ${name(h)} (${fmtShortDate(wanted)})`, many ? name(h) : `${name(h)} (${fmtShortDate(wanted)})`, `/heats?heat=${encodeURIComponent(h.heat_id)}`);
    const energy = (h: Heat) => say(`${num(h.sec_kwh_per_t)} kWh a tonne against a target of ${num(h.target_sec_kwh_per_t)}`, `டன்னுக்கு ${num(h.sec_kwh_per_t)} kWh (இலக்கு ${num(h.target_sec_kwh_per_t)})`);
    const coldStart = (h: Heat) => (h.heat_no === 1 ? { en: ", as the first heat in a cold furnace", ta: "; அது குளிர்ந்த ஃபர்னஸில் முதல் ஹீட்" } : { en: "", ta: "" });
    const row = (h: Heat) => `${name(h)} (${h.grade ?? "—"}): ${say(`${num(h.hold_min)} min hold`, `${num(h.hold_min)} நிமிட ஹோல்டிங்`)}, ${energy(h)}.`;
    const common = {
      metrics: [] as AdvisorMetric[],
      provenances: ["simulated"] as Provenance[],
      uncertainty: say("From the simulated foundry's heat log. The first heat of a day starts in a cold furnace, so it always uses more.", "மாதிரி ஆலையின் ஹீட் பதிவு. நாளின் முதல் ஹீட் குளிர்ந்த ஃபர்னஸில் தொடங்குவதால் எப்போதும் அதிகம் எடுக்கும்."),
    };
    // "Which heat used the most power" asks for units, not units per tonne.
    const units = (concepts.includes("energy") || concepts.includes("kwh") || concepts.includes("costly")) && !concepts.includes("perton");
    const byUnits = [...day].filter((h) => h.kwh != null).sort((a, b) => (b.kwh ?? 0) - (a.kwh ?? 0));
    if (units && byUnits.length) {
      const least = ask === "best_heat";
      const h = least ? byUnits.at(-1)! : byUnits[0];
      const far = byOver[0];
      const word = say(least ? "least" : "most", least ? "குறைந்த" : "அதிக");
      return {
        ...common,
        title: say(`${name(h)} used the ${word} power ${when}`, `${when} ${word} மின்சாரம்: ${name(h)}`),
        summary: say(
          `${name(h)} used the ${word} power ${many ? `of the ${num(day.length)} heats ` : ""}${when}: ${num(h.kwh)} kWh for ${num(h.tonnes, 2)} tonnes${h.heat_no === 1 && !least ? ", as the first heat in a cold furnace" : ""}.${least ? "" : ` For each tonne, ${far === h ? "it was also the furthest above target" : `${name(far)} was the furthest above target`}: ${energy(far)}.`}`,
          `${name(h)} ${when} ${word} மின்சாரம் எடுத்தது: ${num(h.tonnes, 2)} டன்னுக்கு ${num(h.kwh)} kWh.${least ? "" : ` டன் கணக்கில் இலக்கை அதிகம் தாண்டியது ${name(far)}: ${energy(far)}.`}`,
        ),
        bullets: (least ? byUnits.slice(-3).reverse() : byUnits.slice(0, 3)).map((x) => `${name(x)} (${x.grade ?? "—"}): ${num(x.kwh)} kWh, ${energy(x)}.`),
        evidenceLinks: [heatLink(h), link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
      };
    }
    if (ask === "best_heat") {
      const b = byOver.at(-1)!;
      return { ...common, title: say(`Best heat ${when}: ${name(b)}`, `${when} சிறந்த ஹீட்: ${name(b)}`), summary: say(`${name(b)} was the best heat ${when}: ${energy(b)}.`, `${name(b)} ${when} சிறந்த ஹீட்: ${energy(b)}.`), bullets: byOver.slice(-3).reverse().map(row), evidenceLinks: [heatLink(b), link("All heats", "அனைத்து ஹீட்கள்", "/heats")] };
    }
    const byEnergy = concepts.includes("perton");
    const askedHold = concepts.includes("hold");
    const leadHeat = lead ? day.find((h) => h.heat_id === lead.heat_id) : undefined;
    const worst = askedHold ? byHold[0] : byEnergy || !leadHeat ? byOver[0] : leadHeat;
    const next = worst === byOver[0] ? byHold.find((h) => h !== worst) : byOver.find((h) => h !== worst);
    const first =
      lead && worst.heat_id === lead.heat_id
        ? say(
            `${name(worst)} ${askedHold ? `waited longest ${when}` : `was the worst heat ${when}`}: it waited ${num(lead.hold_min)} minutes instead of ${num(lead.practice_hold_min)} and wasted ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}).`,
            `${name(worst)} ${when} ${askedHold ? "அதிக நேரம் காத்திருந்த" : "மோசமான"} ஹீட்: ${num(lead.practice_hold_min)} நிமிடத்திற்குப் பதில் ${num(lead.hold_min)} நிமிடம் காத்திருந்து ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) வீணாக்கியது.`,
          )
        : askedHold
          ? say(`${name(worst)} waited longest ${when}: ${num(worst.hold_min)} minutes.`, `${name(worst)} ${when} அதிக நேரம் காத்திருந்தது: ${num(worst.hold_min)} நிமிடம்.`)
          : say(`${name(worst)} was the worst heat ${when} for energy: ${energy(worst)}${coldStart(worst).en}.`, `${name(worst)} ${when} மின்சாரத்தில் மோசமான ஹீட்: ${energy(worst)}${coldStart(worst).ta}.`);
    const second = next
      ? worst === byOver[0]
        ? say(`The longest other wait was ${name(next)}, ${num(next.hold_min)} minutes.`, `மற்றவற்றில் நீண்ட காத்திருப்பு ${name(next)}: ${num(next.hold_min)} நிமிடம்.`)
        : say(`${name(next)} was further above its energy target: ${energy(next)}${coldStart(next).en}.`, `${name(next)} மின்சார இலக்கை விட அதிகம் எடுத்தது: ${energy(next)}${coldStart(next).ta}.`)
      : "";
    return {
      ...common,
      title: say(`Worst heat ${when}: ${name(worst)}`, `${when} மோசமான ஹீட்: ${name(worst)}`),
      summary: `${first} ${second}`.trim(),
      bullets: [...new Set([worst, ...byOver.slice(0, 2), ...byHold.slice(0, 2)])].slice(0, 3).map(row),
      evidenceLinks: [heatLink(worst), link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
    };
  }

  if (intent === "heat_lookup" && !ask && entities?.manyDays && entities.heatNo == null && !entities.heatId) {
    const heats = snap.heats?.data?.heats;
    if (!heats?.length) return heats ? null : { missing: ["heats"] };
    const days = [...new Set(heats.map(heatDayIso))].sort();
    const tonnes = heats.reduce((sum, h) => sum + (h.tonnes ?? 0), 0);
    const kwh = heats.reduce((sum, h) => sum + (h.kwh ?? 0), 0);
    const longest = [...heats].sort((a, b) => (b.hold_min ?? -1) - (a.hold_min ?? -1))[0];
    const label = `${fmtHeatLabel(longest.heat_no, longest.heat_id, lang)}`;
    const range = say(`${fmtShortDate(days[0])} to ${fmtShortDate(days.at(-1))}`, `${fmtShortDate(days[0])} முதல் ${fmtShortDate(days.at(-1))} வரை`);
    return {
      title: say(`${range}: ${num(heats.length)} heats`, `${range}: ${num(heats.length)} ஹீட்கள்`),
      summary: say(
        `From ${range} the plant made ${num(heats.length)} heats and ${num(tonnes, 1)} tonnes of liquid metal, using ${num(kwh / tonnes)} kWh a tonne in the furnace. The longest wait was ${label} on ${fmtShortDate(heatDayIso(longest))}, ${num(longest.hold_min)} minutes.`,
        `${range} ${num(heats.length)} ஹீட்கள், ${num(tonnes, 1)} டன் உருகிய உலோகம்; ஃபர்னஸில் டன்னுக்கு ${num(kwh / tonnes)} kWh. நீண்ட காத்திருப்பு ${fmtShortDate(heatDayIso(longest))} ${label}: ${num(longest.hold_min)} நிமிடம்.`,
      ),
      bullets: [],
      metrics: [],
      provenances: ["simulated"],
      uncertainty: say("From the simulated foundry's heat log, which holds only these days.", "மாதிரி ஆலையின் ஹீட் பதிவு; இதில் இந்த நாட்கள் மட்டுமே உள்ளன."),
      evidenceLinks: [link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
    };
  }

  if (ask === "why_hold") {
    const lead = overview?.lead_heat;
    if (!overview) return { missing: ["overview"] };
    if (!lead) return null;
    const name = fmtHeatLabel(lead.heat_no, lead.heat_id, lang);
    return {
      title: say(`Why ${name} waited ${num(lead.hold_min)} minutes`, `${name} ஏன் ${num(lead.hold_min)} நிமிடம் காத்திருந்தது`),
      summary: say(
        `${name} waited ${num(lead.hold_min)} minutes because its moulds were late: the simulation adds that delay on purpose. The furnace kept the iron hot past the usual ${num(lead.practice_hold_min)} minutes, which cost ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}).`,
        `மோல்டுகள் தாமதமானதால் ${name} ${num(lead.hold_min)} நிமிடம் காத்திருந்தது: இந்தத் தாமதம் மாதிரியில் வேண்டுமென்றே சேர்க்கப்பட்டது. வழக்கமான ${num(lead.practice_hold_min)} நிமிடத்திற்கு மேல் இரும்பைச் சூடாக வைத்ததால் ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) செலவானது.`,
      ),
    };
  }

  if (ask === "used_today") {
    if (!overview) return { missing: ["overview"] };
    const points = overview.load.points.filter((p) => p.incomer_kw != null);
    const last = points.at(-1);
    if (!last) return null;
    // 15-minute averages; the last block is still filling, so the total is rounded.
    const kwh = Math.round(points.reduce((sum, p) => sum + Number(p.incomer_kw) / 4, 0) / 100) * 100;
    const furnace = points.reduce((sum, p) => sum + Number(p.furnace_kw ?? 0) / 4, 0);
    // Over half of the whole plant is more than any other machine can take.
    if (intent === "machine_ranking" && furnace <= kwh / 2) return null;
    if (intent === "machine_ranking") return {
      title: say("Biggest power user: induction furnace", "அதிக மின்சாரம் பயன்படுத்துவது: இண்டக்ஷன் ஃபர்னஸ்"),
      summary: say(
        `The induction furnace uses the most: ${pct(furnace / kwh, 0)} of the plant's ${num(kwh)} units (kWh) today, up to ${time(overview.now)}. The list below ranks waste, not use.`,
        `இண்டக்ஷன் ஃபர்னஸ்தான் அதிகம் பயன்படுத்துகிறது: இன்று ${time(overview.now)} வரை ஆலையின் ${num(kwh)} யூனிட்டில் (kWh) ${pct(furnace / kwh, 0)}. கீழே உள்ள பட்டியல் வீணைக் காட்டுகிறது, பயன்பாட்டை அல்ல.`,
      ),
    };
    return {
      title: say(`Power used today: about ${num(kwh)} units`, `இன்று பயன்படுத்திய மின்சாரம்: சுமார் ${num(kwh)} யூனிட்`),
      summary: say(
        `The plant has used about ${num(kwh)} units (kWh) today, up to ${time(overview.now)}. The furnace took ${pct(furnace / kwh, 0)} of it.`,
        `ஆலை இன்று ${time(overview.now)} வரை சுமார் ${num(kwh)} யூனிட் (kWh) பயன்படுத்தியுள்ளது. அதில் ${pct(furnace / kwh, 0)} ஃபர்னஸ்.`,
      ),
    };
  }

  if (ask === "tonnes_today") {
    const past = entities?.relativeDay === "yesterday" && todayIso != null;
    const wanted = past ? shiftIsoDate(todayIso, -1) : todayIso;
    const on = past ? say(`on ${fmtShortDate(wanted)}`, `${fmtShortDate(wanted)} அன்று`) : say("today", "இன்று");
    const day = (snap.heats?.data?.heats ?? []).filter((h) => heatDayIso(h) === wanted);
    if (!snap.heats?.data) return { missing: ["heats"] };
    if (!day.length) return { noHeats: wanted ?? "" };
    if ( day.some((h) => h.tonnes == null)) return null;
    const t = day.reduce((sum, h) => sum + (h.tonnes ?? 0), 0);
    return {
      title: say(`Metal melted ${on}: ${num(t, 1)} tonnes`, `${on} உருக்கிய உலோகம்: ${num(t, 1)} டன்`),
      summary: say(`${num(t, 1)} tonnes of liquid metal in ${num(day.length)} heats ${on}. That is before scrap and gating are removed.`, `${on} ${num(day.length)} ஹீட்களில் ${num(t, 1)} டன் உருகிய உலோகம். கழிவு நீக்கும் முன் உள்ள எடை.`),
    };
  }

  /* ---------- Work, plan, savings ---------- */

  if (ask === "fix_first") {
    const src = snap.actions?.data ?? null;
    const list = src?.actions ?? overview?.actions;
    if (!list) return { missing: ["actions"] };
    const open = list
      .filter((f) => (f.status === "open" || f.status === "assigned") && f.kind !== "risk" && f.kind !== "question" && f.rs_per_month > 0)
      .sort((a, b) => b.rs_per_month - a.rs_per_month);
    const top = open[0];
    if (!top) return null;
    const machine = (f: Finding) => channelDisplayName(f.channel, snap.plant, snap.overview, lang);
    const todo = (f: Finding) => (typeof f.params?.action === "string" ? f.params.action : cleanProse(f.title, lang));
    const total = (src?.totals ?? overview?.action_totals)?.open_rs_per_month;
    const risk = list.find((f) => f.kind === "risk");
    return {
      title: say(`Fix first: ${machine(top)}`, `முதலில் சரிசெய்ய: ${machine(top)}`),
      summary: say(
        `Start with the ${machine(top).toLowerCase()}, which wastes the most: about ${rs(top.rs_per_month, false)} a month. ${open.length > 1 ? `All ${num(open.length)} open fixes together are worth about ${rs(total, false)} a month.` : ""}`.trim(),
        `முதலில் ${machine(top)}: இதில்தான் அதிக வீண், மாதம் சுமார் ${rs(top.rs_per_month, false)}. ${open.length > 1 ? `திறந்த ${num(open.length)} திருத்தங்களும் சேர்த்து மாதம் சுமார் ${rs(total, false)}.` : ""}`.trim(),
      ),
      bullets: [
        ...open.slice(0, 4).map((f, n) => `${n + 1}. ${machine(f)}: ${todo(f)} ${say(`About ${rs(f.rs_per_month, false)} a month.`, `மாதம் சுமார் ${rs(f.rs_per_month, false)}.`)}`),
        ...(risk ? [say(`Separate risk, never added to savings: ${rs(risk.rs_per_month, false)} a month if today's demand peak repeats. ${todo(risk)}`, `தனி ஆபத்து, சேமிப்பில் சேராது: இன்றைய டிமாண்ட் உச்சம் மீண்டும் வந்தால் மாதம் ${rs(risk.rs_per_month, false)}. ${todo(risk)}`)] : []),
      ],
    };
  }

  if (ask === "who_approves")
    return {
      title: say("People approve every plan", "ஒவ்வொரு திட்டத்தையும் மனிதரே அனுமதிக்கிறார்"),
      summary: say(
        "The plant owner or the shift supervisor approves the plan; until then nothing changes on the floor. UrjaLens never starts or stops the furnace.",
        "ஆலை உரிமையாளர் அல்லது ஷிஃப்ட் மேற்பார்வையாளர் திட்டத்தை அனுமதிக்கிறார்; அதுவரை தளத்தில் எதுவும் மாறாது. UrjaLens ஃபர்னஸை இயக்காது, நிறுத்தாது.",
      ),
    };

  if (ask === "plan_starts" || ask === "day_off") {
    if (!schedule) return { missing: ["schedule"] };
    const day = dayLabel(schedule.day);
    const skipped = schedule.rolled_from ? dayLabel(schedule.rolled_from) : null;
    const noWork = skipped ? say(`Tomorrow, ${skipped}, is not a production day.`, `நாளை (${skipped}) உற்பத்தி இல்லை.`) : "";
    if (ask === "day_off")
      return {
        title: skipped ? say("No heats tomorrow", "நாளை ஹீட் இல்லை") : say("Tomorrow is a production day", "நாளை உற்பத்தி நாள்"),
        summary: skipped
          ? `${noWork} ${say(`The next one is ${day}, with ${num(schedule.inputs.n_heats)} heats planned.`, `அடுத்த உற்பத்தி நாள் ${day}: ${num(schedule.inputs.n_heats)} ஹீட்கள்.`)}`
          : say(`Tomorrow, ${day}, is a production day with ${num(schedule.inputs.n_heats)} heats planned.`, `நாளை (${day}) உற்பத்தி நாள்: ${num(schedule.inputs.n_heats)} ஹீட்கள்.`),
      };
    const starts = schedule.result.starts;
    if (!starts?.length || schedule.infeasible) return null;
    return {
      title: say(`First heat on ${day}: ${time(starts[0])}`, `${day} முதல் ஹீட்: ${time(starts[0])}`),
      summary: say(
        `The first heat starts at ${time(starts[0])} and the last of ${num(starts.length)} at ${time(starts[starts.length - 1])} on ${day}, the next production day.`,
        `அடுத்த உற்பத்தி நாளான ${day} அன்று முதல் ஹீட் ${time(starts[0])}, ${num(starts.length)} ஹீட்களில் கடைசி ${time(starts[starts.length - 1])}.`,
      ) + (noWork ? ` ${noWork}` : ""),
      bullets: [say(`Planned starts: ${starts.map((s) => time(s)).join(", ")}.`, `திட்டமிட்ட தொடக்க நேரங்கள்: ${starts.map((s) => time(s)).join(", ")}.`), onlyAdvice],
    };
  }

  if (ask === "savings_proof") {
    const pair = overview?.sec_comparison?.primary;
    if (!pair?.value || !pair.baseline_value) return null;
    const less = pct(1 - pair.value / pair.baseline_value);
    return {
      title: say("How a saving is counted", "சேமிப்பு எப்படிக் கணக்கிடப்படுகிறது"),
      summary: say(
        `We divide the site's electricity by tonnes of good castings, so making less never counts as a saving. It fell from ${num(pair.baseline_value)} to ${num(pair.value)} kWh a tonne, ${less} less, on ${num(pair.days)} days with every heat weighed.`,
        `ஆலையின் மின்சாரத்தை நல்ல வார்ப்புகளின் டன்னால் வகுக்கிறோம்; உற்பத்தி குறைந்தால் அது சேமிப்பாகாது. எல்லா ஹீட்களும் எடை போடப்பட்ட ${num(pair.days)} நாட்களில் டன்னுக்கு ${num(pair.baseline_value)}-லிருந்து ${num(pair.value)} kWh ஆகக் குறைந்தது (${less}).`,
      ),
    };
  }

  if (ask === "improving") {
    const pair = overview?.sec_comparison?.primary;
    if (!overview) return { missing: ["overview"] };
    if (!pair?.value || !pair.baseline_value) return null;
    const change = pair.value / pair.baseline_value - 1;
    const was = num(pair.baseline_value);
    const now = num(pair.value);
    const size = pct(Math.abs(change));
    const better = change < 0;
    return {
      title: better ? say(`Better: ${size} less power for each good tonne`, `முன்னேற்றம்: நல்ல டன்னுக்கு ${size} குறைந்த மின்சாரம்`) : say(`Not better: ${size} more power for each good tonne`, `முன்னேற்றம் இல்லை: நல்ல டன்னுக்கு ${size} அதிக மின்சாரம்`),
      summary: say(
        `${better ? "Yes" : "No"}: each tonne of good castings now takes ${now} kWh, against ${was} before, which is ${size} ${better ? "less" : "more"}. That compares ${num(pair.days)} recent days with ${num(pair.baseline_days)} earlier ones on the simulated plant.`,
        `${better ? "ஆம்" : "இல்லை"}: ஒரு டன் நல்ல வார்ப்புக்கு இப்போது ${now} kWh; முன்பு ${was} (${size} ${better ? "குறைவு" : "அதிகம்"}). இது மாதிரி ஆலையின் சமீபத்திய ${num(pair.days)} நாட்களை முந்தைய ${num(pair.baseline_days)} நாட்களுடன் ஒப்பிடுகிறது.`,
      ),
    };
  }

  if (intent === "machine_status" && ask === "off_hours") {
    const list = snap.actions?.data?.actions ?? overview?.actions;
    if (!list) return { missing: ["actions"] };
    const channel = entities?.machineChannel ?? "";
    const machine = channelDisplayName(channel, snap.plant, snap.overview, lang);
    const f = list.find((x) => x.channel === channel && (x.detective.includes("off_shift") || x.detective.includes("cooling")));
    return f
      ? {
          title: say(`${machine}: ran when it was not needed`, `${machine}: தேவையில்லாதபோது ஓடியது`),
          summary: say(
            `${cleanProse(f.title, "en")}, which wastes about ${rs(f.rs_per_month, false)} a month. ${typeof f.params.action === "string" ? f.params.action : ""}`.trim(),
            `${cleanProse(f.title, "ta")}; மாதம் சுமார் ${rs(f.rs_per_month, false)} வீண். ${typeof f.params.action === "string" ? f.params.action : ""}`.trim(),
          ),
        }
      : {
          title: say(`${machine}: nothing flagged outside working hours`, `${machine}: வேலை நேரத்திற்கு வெளியே எச்சரிக்கை இல்லை`),
          summary: say(`Nothing is flagged for the ${machine.toLowerCase()} running outside working hours.`, `${machine} வேலை நேரத்திற்கு வெளியே ஓடியதாக எச்சரிக்கை இல்லை.`),
        };
  }

  if (intent === "machine_status" && ask === "why_machine") {
    const list = snap.actions?.data?.actions ?? overview?.actions ?? [];
    const f = list
      .filter((x) => x.channel === entities?.machineChannel && x.kind !== "risk" && x.kind !== "question")
      .sort((a, b) => b.rs_per_month - a.rs_per_month)[0];
    if (f) {
      const machine = channelDisplayName(f.channel, snap.plant, snap.overview, lang);
      const title = cleanProse(f.title, lang);
      return {
        title: say(`Why ${machine.toLowerCase()} is flagged`, `${machine}: எச்சரிக்கைக்குக் காரணம்`),
        summary: say(
          `It is flagged because of this reading: ${title}. ${cleanProse(f.body, lang)} That is about ${rs(f.rs_per_month, false)} a month.`,
          `இந்த அளவீட்டால் எச்சரிக்கை: ${title}. ${cleanProse(f.body, lang)} மாதம் சுமார் ${rs(f.rs_per_month, false)}.`,
        ),
      };
    }
  }

  /* ---------- Leak check ---------- */

  if (intent === "leak_check") {
    const missed = say(
      "One missed leak was broken up by an hour's pause, and the rule needs three hours in a row. The other lasted only 30 minutes.",
      "தவறவிட்ட ஒரு கசிவின் நடுவே ஒரு மணி நேர இடைவெளி இருந்தது; விதிக்குத் தொடர்ந்து மூன்று மணி நேரம் தேவை. மற்றொன்று 30 நிமிடம் மட்டுமே நீடித்தது.",
    );
    return {
      title: say("Leak check: good on old data, missed on new", "கசிவு சோதனை: பழைய தரவில் சரி, புதிய தரவில் தவறவிட்டது"),
      summary: ask === "why_missed" ? `${missed} ${leakCheckLine(lang)}.` : `${leakCheckLine(lang)}. ${say("So it can only ask for an inspection, and it is not switched on in this app.", "எனவே அது ஆய்வைக் கேட்க மட்டுமே முடியும்; இந்தச் செயலியில் அது இயக்கப்படவில்லை.")}`,
      bullets: [
        ...(ask === "why_missed" ? [] : [missed]),
        say("The rule was fixed before the second test and was not changed after seeing the result.", "இரண்டாவது சோதனைக்கு முன்பே விதி பூட்டப்பட்டது; முடிவைப் பார்த்த பிறகு மாற்றப்படவில்லை."),
        say("The compressor finding in this app is a separate, simpler estimate from power readings. It also needs an inspection.", "இந்தச் செயலியில் உள்ள கம்பிரசர் எச்சரிக்கை மின் அளவீட்டிலிருந்து வரும் தனி, எளிய மதிப்பீடு. அதற்கும் நேரடி ஆய்வு தேவை."),
      ],
      metrics: [
        metric(`${LEAK_CHECK.builtOn.year} data it was built on`, `உருவாக்கப்பட்ட ${LEAK_CHECK.builtOn.year} தரவு`, `${LEAK_CHECK.builtOn.caught} of ${LEAK_CHECK.builtOn.total}`, "measured"),
        metric(`${LEAK_CHECK.unseen.year} data it had not seen`, `பார்க்காத ${LEAK_CHECK.unseen.year} தரவு`, `${LEAK_CHECK.unseen.caught} of ${LEAK_CHECK.unseen.total}`, "measured"),
      ],
      provenances: ["measured"],
      uncertainty: say("Real compressor readings from a public dataset, not from this foundry. A pilot has to show whether the alert earns trust.", "பொதுத் தரவிலிருந்து உண்மையான கம்பிரசர் அளவீடுகள்; இந்த ஆலையுடையவை அல்ல. ஒரு கள சோதனையே நம்பகத்தன்மையைக் காட்டும்."),
      evidenceLinks: [link("See the evidence", "சான்றைப் பார்", "/evidence")],
    };
  }

  /* ---------- About UrjaLens ---------- */

  if (intent === "about") {
    const f = impact ? moneyFacts(impact) : null;
    const texts: Record<string, [title: string, titleTa: string, first: string, firstTa: string, more: string[], moreTa: string[]]> = {
      customers: [
        "No customer yet", "இன்னும் வாடிக்கையாளர் இல்லை",
        "No: no plant has installed or used UrjaLens yet, and the foundry shown here is simulated.",
        "இல்லை: எந்த ஆலையும் இன்னும் UrjaLens-ஐ நிறுவவோ பயன்படுத்தவோ இல்லை; இங்கே காட்டப்படுவது மாதிரி ஆலை.",
        ["The next step is one foundry for 90 days, read-only first."],
        ["அடுத்த படி: ஒரு ஆலையில் 90 நாள், முதலில் படிக்க மட்டும்."],
      ],
      privacy: [
        "Who sees your data", "உங்கள் தரவை யார் பார்ப்பார்கள்",
        "Only you: in the study, your meter file stays in the browser on your own computer.",
        "நீங்கள் மட்டுமே: ஆய்வில் உங்கள் மீட்டர் கோப்பு உங்கள் கணினியின் உலாவியிலேயே இருக்கும்.",
        ["In a pilot the data stays yours. It is used only for the pilot, and nothing is published without your written permission."],
        ["கள சோதனையிலும் தரவு உங்களுடையதே. அதற்கு மட்டுமே பயன்படுத்தப்படும்; உங்கள் எழுத்து அனுமதி இல்லாமல் எதுவும் வெளியிடப்படாது."],
      ],
      schneider: [
        "What it adds to a meter", "மீட்டருக்கு மேல் இது தருவது",
        "A meter measures the energy; UrjaLens adds which heat it was, whether the moulds were ready and who should act.",
        "மீட்டர் மின்சாரத்தை அளக்கிறது; அது எந்த ஹீட், மோல்டுகள் தயாரா, யார் செயல்பட வேண்டும் என்பதை UrjaLens சேர்க்கிறது.",
        ["Use both: Schneider Electric's meters and Panel Server measure and store, and UrjaLens reads from them.", "The gateway is built to read a Panel Server. So far it has only been tested on an emulated meter."],
        ["இரண்டையும் பயன்படுத்துங்கள்: Schneider Electric மீட்டர்களும் Panel Server-உம் அளந்து சேமிக்கும்; UrjaLens அவற்றிலிருந்து படிக்கும்.", "கேட்வே Panel Server-ஐப் படிக்க உருவாக்கப்பட்டது. இதுவரை மாதிரி மீட்டரில் மட்டுமே சோதிக்கப்பட்டது."],
      ],
      uses_ai: [
        "Where AI was used", "AI எங்கே பயன்படுத்தப்பட்டது",
        "AI coding assistants helped build and test UrjaLens. No generative AI writes these answers or calculates a saving.",
        "UrjaLens-ஐ உருவாக்கவும் சோதிக்கவும் AI நிரல் உதவியாளர்கள் உதவின. இந்தப் பதில்களை எழுதவோ சேமிப்பைக் கணக்கிடவோ ஜெனரேட்டிவ் AI பயன்படுத்தப்படவில்லை.",
        ["On this page a small text classifier, trained on our own example questions, picks the topic. The figures come from the plant data."],
        ["இந்தப் பக்கத்தில், எங்கள் சொந்த மாதிரிக் கேள்விகளில் பயிற்சி பெற்ற ஒரு சிறிய உரை வகைப்படுத்தி தலைப்பைத் தேர்வு செய்கிறது. எண்கள் ஆலைத் தரவிலிருந்து வருகின்றன."],
      ],
      made_by: [
        "Who made UrjaLens", "UrjaLens-ஐ உருவாக்கியவர்",
        "It is a solo entry to a Schneider Electric hackathon, not a Schneider Electric product.",
        "இது Schneider Electric நடத்தும் ஹேக்கத்தானுக்கான தனிநபர் படைப்பு; Schneider Electric தயாரிப்பு அல்ல.",
        ["It is a prototype shown on a simulated foundry."],
        ["இது மாதிரி ஆலையில் காட்டப்படும் முன்மாதிரி."],
      ],
      lining: [
        "Waiting and the furnace lining", "காத்திருப்பும் ஃபர்னஸ் லைனிங்கும்",
        "It could, if the furnace waits too long or heats and cools more often than it should, so the wait is limited.",
        "ஃபர்னஸ் அதிக நேரம் காத்திருந்தாலோ அடிக்கடி சூடாகிக் குளிர்ந்தாலோ பாதிக்கலாம்; அதனால் காத்திருப்புக்கு வரம்பு உள்ளது.",
        ["The limit is an engineering estimate. The furnace maker and lining supplier have to set the real one before UrjaLens advises anything.", "If the furnace cannot be idled, UrjaLens gives no timing advice."],
        ["அந்த வரம்பு ஒரு பொறியியல் மதிப்பீடு. UrjaLens ஆலோசனை தரும் முன் ஃபர்னஸ் தயாரிப்பாளரும் லைனிங் வழங்குநரும் உண்மையான வரம்பை நிர்ணயிக்க வேண்டும்.", "ஃபர்னஸை நிறுத்தி வைக்க முடியாவிட்டால் UrjaLens நேர ஆலோசனை தராது."],
      ],
      no_app: [
        "One message, four buttons", "ஒரு செய்தி, நான்கு பொத்தான்கள்",
        "The supervisor needs no app: they get one phone message with four buttons, in Tamil or English, and no reply means the plan does not change.",
        "மேற்பார்வையாளருக்குச் செயலி தேவையில்லை: தமிழில் அல்லது ஆங்கிலத்தில் நான்கு பொத்தான்களுடன் ஒரு செய்தி வரும்; பதில் இல்லை என்றால் திட்டம் மாறாது.",
        ["This has not been tested with real supervisors yet. A pilot would measure whether they reply."],
        ["உண்மையான மேற்பார்வையாளர்களுடன் இன்னும் சோதிக்கப்படவில்லை. அவர்கள் பதிலளிக்கிறார்களா என்பதைக் கள சோதனை அளக்கும்."],
      ],
      how_to_start: [
        "Start with your meter file", "உங்கள் மீட்டர் கோப்புடன் தொடங்குங்கள்",
        `Start with a study of the meter file you already have${f?.study != null ? `, for ${rs(f.study, false)}` : ""}: no hardware and no shutdown.`,
        `உங்களிடம் ஏற்கனவே உள்ள மீட்டர் கோப்பின் ஆய்வுடன் தொடங்குங்கள்${f?.study != null ? ` (${rs(f.study, false)})` : ""}: உபகரணமோ ஆலை நிறுத்தமோ தேவையில்லை.`,
        ["If there is little to save, you stop there. If there is, meters and a read-only trial follow."],
        ["சேமிக்க அதிகம் இல்லை என்றால் அங்கேயே நிறுத்தலாம். இருந்தால் மீட்டர்களும் படிக்க மட்டுமான சோதனையும் தொடரும்."],
      ],
    };
    const pick = texts[ask ?? ""];
    if (!pick) return null;
    return {
      title: say(pick[0], pick[1]),
      summary: say(pick[2], pick[3]),
      bullets: ta ? pick[5] : pick[4],
      metrics: [],
      provenances: ["assumption"],
      uncertainty: say("UrjaLens is a prototype shown on a simulated foundry.", "UrjaLens ஒரு முன்மாதிரி; மாதிரி ஆலையில் காட்டப்படுகிறது."),
      evidenceLinks: ask === "how_to_start"
        ? [link("Try it on a meter file", "மீட்டர் கோப்பில் முயற்சிக்க", "/xray"), link("What it costs", "செலவு", "/impact")]
        : ask === "no_app" || ask === "lining"
          ? [link("Run the shift yourself", "ஷிஃப்டை நீங்களே இயக்குங்கள்", "/lab"), link("See the evidence", "சான்றைப் பார்", "/evidence")]
          : [link("See the evidence", "சான்றைப் பார்", "/evidence#evidence-real")],
    };
  }

  return null;
}
