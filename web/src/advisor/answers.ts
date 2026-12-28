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
import { perTonneRs, rankByCost } from "./basics.ts";
import { hazardKind, paybackCase, savingCase, type HazardKind } from "./guards.ts";
import cluster from "../../../docs/cluster_case.json" with { type: "json" };
import { dayLabel, num, pct, rs, time } from "../lib/format.ts";
import { actionText, channelDisplayName, findingBody, findingTitle, fmtHeatLabel, fmtShortDate, heatDayIso, LEAK_CAVEAT, monthLabel, namedMonth, shiftIsoDate } from "./text.ts";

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
  idle_switch_off: { en: "less idle running of machines", ta: "இயந்திரங்கள் சும்மா ஓடுவதைக் குறைத்தல்" },
  air_leaks: { en: "fixing air leaks", ta: "காற்று கசிவைச் சரிசெய்தல்" },
  cooling_interlock: { en: "running the cooling pumps only when needed", ta: "குளிரூட்டும் பம்புகளைத் தேவையானபோது மட்டும் இயக்குதல்" },
  furnace_holding_lid: { en: "shorter furnace waits and lid repair", ta: "ஃபர்னஸ் காத்திருப்பைக் குறைத்தல், மூடியைச் சரிசெய்தல்" },
  tod_scheduling: { en: "melting outside the peak hours", ta: "பீக் நேரத்திற்கு வெளியே உருக்குதல்" },
};

/** One finding in a few words, so that a rupee figure is never read as the whole machine's. */
const FINDING_NAMES: readonly (readonly [RegExp, en: string, ta: string])[] = [
  [/leak/, "suspected air leak", "சந்தேகிக்கப்படும் காற்று கசிவு"],
  [/off_shift|idle/, "running when it is not needed", "தேவையில்லாதபோது ஓடுவது"],
  [/hold/, "iron kept waiting in the furnace", "ஃபர்னஸில் இரும்பு காத்திருப்பது"],
  [/cooling/, "cooling pumps running for too long", "குளிரூட்டும் பம்புகள் அதிக நேரம் ஓடுவது"],
];
export const shortFinding = (f: Finding, lang: AdvisorLang): string => {
  const hit = FINDING_NAMES.find(([re]) => re.test(f.detective));
  return hit ? hit[lang === "ta" ? 2 : 1] : findingTitle(f, lang);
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
  const study = p?.capex_cases.exclusions.match(/Rs\.? ?([\d,]+) (?:Energy X-Ray|meter-file study)/);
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
    net,
  };
}

/** What the payback figure counts and leaves out. Shown with every answer that quotes a payback. */
/** The visitor speaks of their own foundry, not of the plant on screen. */
const YOURS_RE = /\b(i (run|own|have|am)|my (plant|foundry|factory|unit|company|bill)|mine|our (plant|foundry|factory|unit)|coimbatore|kovai|koyambattur|foundry (hai|chala\w*|irukku|vech\w*)|(meri|mera|hamari|hamara) (\w+ )?(foundry|factory|plant))\b|கோவை|கோயம்புத்தூர்|என் (ஆலை|தொழிற்சாலை|ஃபவுண்டரி)|ஃபவுண்ட்ரி|ஃபவுண்டரி/;

export function moneyScope(i: Impact, lang: AdvisorLang): string {
  const f = moneyFacts(i);
  const fee = rs(f.monthly, false);
  const study = f.study != null ? rs(f.study, false) : null;
  return lang === "ta"
    ? `${rs(f.all)} முதலீட்டில் அடங்குபவை: முழு கிட், பழுதுநீக்கம், தேவைப்படக்கூடிய இணக்கப் பணி. ${study ? `${study} ஆய்வு தனி. ` : ""}நிதிச் செலவும் வரியும் சேரவில்லை. ஆண்டு சேமிப்பு மாதம் ${fee} மென்பொருள் கட்டணத்திற்கு முன்; திரும்பும் காலம் அதைக் கழித்த பின்.`
    : `The ${rs(f.all)} covers the full kit, repairs and possible compliance work. ${study ? `The ${study} study is separate. ` : ""}Finance cost and tax are not included. The yearly saving is before the ${fee} a month software fee; the payback is after it.`;
}

const kwhPerTonne = (heats: Heat[]) => {
  const weighed = heats.filter((h) => h.kwh != null && h.tonnes);
  return weighed.reduce((sum, h) => sum + h.kwh!, 0) / weighed.reduce((sum, h) => sum + h.tonnes!, 0);
};

/** Whether a month's demand went over the contract. */
const OVER_ASKED_RE = /\b(exceed\w*|cross\w*|over|above|beyond|penalty)\b|தாண்ட|மீறி/;

export function directAnswer(
  cls: ClassificationResult,
  lang: AdvisorLang,
  snap: PlantDataSnapshot,
  /** The question as read by normalizeQuery, for the part a topic was asked about. */
  norm = "",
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

  /** The next plan skips a day off: say so whenever tomorrow is asked about. */
  const dayOff =
    schedule?.rolled_from && concepts.includes("tomorrow")
      ? say(
          `Tomorrow, ${dayLabel(schedule.rolled_from)}, is not a production day; the next one is ${dayLabel(schedule.day)}.`,
          `நாளை (${dayLabel(schedule.rolled_from)}) உற்பத்தி இல்லை; அடுத்த உற்பத்தி நாள் ${dayLabel(schedule.day)}.`,
        )
      : "";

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
        // Each band runs up to the one above it, so no two bands overlap.
        bullets: [...t.pf_penalty_tiers].sort((a, b) => b.pf_at_or_above - a.pf_at_or_above).map((x, i, all) => {
          const top = i === 0 ? limit : num(all[i - 1].pf_at_or_above, 2);
          const rate = pct(x.rs_share_per_point, 1);
          return x.pf_at_or_above > 0
            ? say(`From ${num(x.pf_at_or_above, 2)} up to below ${top}: ${rate} of the energy charge for each 0.01 below ${limit}.`, `${num(x.pf_at_or_above, 2)} முதல் ${top}-க்குக் கீழ் வரை: ${limit}-க்குக் கீழ் ஒவ்வொரு 0.01-க்கும் மின் கட்டணத்தில் ${rate}.`)
            : say(`Below ${top}: ${rate} of the energy charge for each 0.01 below ${limit}.`, `${top}-க்குக் கீழ்: ${limit}-க்குக் கீழ் ஒவ்வொரு 0.01-க்கும் மின் கட்டணத்தில் ${rate}.`);
        }),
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
        return { ...common, title: say("Best hours to melt", "உருக்கச் சிறந்த நேரம்"), summary: `${dayOff && `${dayOff} `}${bestLine} ${peakLine}`, bullets: [cheapLine, ...extraLine, onlyAdvice] };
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

    // "Can I melt at <time>?" and "what is the rate at <time>?" The minutes count: 16:59 is not 16:00.
    const minuteOf = (h: number): number => {
      const m = /\b(\d{1,2})\.(\d\d)\b/.exec(norm);
      return m && Number(m[1]) % 12 === h % 12 && Number(m[2]) < 60 ? Number(m[2]) : 0;
    };
    const clockAt = (h: number) => `${String(h % 24).padStart(2, "0")}:${String(minuteOf(h)).padStart(2, "0")}`;
    const line = (h: number): string => {
      const band = at(h);
      if (band === "peak")
        return say(
          `${clockAt(h)} is in the peak hours, so each unit costs ${price("peak")} instead of ${price("normal")}, ${more} more`,
          `${clockAt(h)} பீக் நேரத்தில் வருகிறது; யூனிட்டுக்கு ${price("normal")}-க்குப் பதில் ${price("peak")}, ${more} அதிகம்`,
        );
      if (band === "night")
        return say(
          `${clockAt(h)} is in the cheap night hours, at ${price("night")} a unit, ${less} below normal`,
          `${clockAt(h)} மலிவான இரவு நேரத்தில் வருகிறது; யூனிட்டுக்கு ${price("night")}, சாதாரணத்தை விட ${less} குறைவு`,
        );
      return say(
        `${clockAt(h)} is outside the peak hours, at the normal ${price("normal")} a unit`,
        `${clockAt(h)} பீக் நேரத்திற்கு வெளியே வருகிறது; யூனிட்டுக்குச் சாதாரண ${price("normal")}`,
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
    const sentences: string[] = [];
    if (whole) {
      sentences.push(
        band === "peak"
          ? say(`The peak hours, ${spans(peak, lang)}, cost ${more} more: ${price("peak")} a unit instead of ${price("normal")}.`, `பீக் நேரம் ${spans(peak, lang)} ${more} கூடுதல் விலை: யூனிட்டுக்கு ${price("normal")}-க்குப் பதில் ${price("peak")}.`)
          : say(`The night hours, ${spans(night, lang)}, are the cheapest: ${price("night")} a unit, ${less} below normal.`, `இரவு நேரம் ${spans(night, lang)} மிக மலிவு: யூனிட்டுக்கு ${price("night")}, சாதாரணத்தை விட ${less} குறைவு.`),
      );
    } else if (asked.length > 1 && at(asked[1]) !== band) {
      sentences.push(`${line(h)}; ${line(asked[1])}.`);
    } else if (asked.length > 1) {
      sentences.push(say(`Both ${clock(h)} and ${clock(asked[1])} are ${band === "peak" ? `peak hours, at ${price("peak")} a unit, ${more} above normal` : `outside the peak hours, at ${price(band)} a unit`}.`, `${clock(h)}, ${clock(asked[1])} இரண்டும் ${band === "peak" ? `பீக் நேரம்; யூனிட்டுக்கு ${price("peak")}, ${more} அதிகம்` : `பீக் நேரத்திற்கு வெளியே; யூனிட்டுக்கு ${price(band)}`}.`));
    } else sentences.push(`${line(h)}.`);

    if (band === "peak") {
      if (asked.length > 1) sentences.push(say("Between the two peaks the price is normal.", "இரண்டு பீக் நேரங்களுக்கும் இடையில் விலை சாதாரணம்."));
      const ends = peak.find(([a, b]) => h >= a && h < b)?.[1];
      if (ends != null && !whole && asked.length === 1) sentences.push(say(`From ${clock(ends)} the price drops.`, `${clock(ends)} முதல் விலை குறையும்.`));
      // The whole-heat premium only when the whole heat is in the peak.
      const start = h * 60 + minuteOf(h);
      if (melting && cycle && ends != null && !whole && asked.length === 1 && start + cycle.minutes > ends * 60)
        sentences.push(say(
          `A heat takes about ${num(cycle.minutes)} minutes, so a heat started at ${clockAt(h)} is split: about ${num(ends * 60 - start)} ${ends * 60 - start === 1 ? "minute" : "minutes"} in the peak and the rest after ${clock(ends)}, at the lower price.`,
          `ஒரு ஹீட்டுக்குச் சுமார் ${num(cycle.minutes)} நிமிடம்; ${clockAt(h)}-க்குத் தொடங்கும் ஹீட் பிரிந்துவிடும்: சுமார் ${num(ends * 60 - start)} நிமிடம் பீக் நேரத்தில், மீதி ${clock(ends)}-க்குப் பின் குறைந்த விலையில்.`,
        ));
      else if (melting) sentences.push(...extraLine);
    } else if (melting && asked.length === 1) {
      const next = peak.find(([a]) => a > h)?.[0];
      if (cycle && next != null && !whole && h * 60 + minuteOf(h) + cycle.minutes > next * 60)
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
          : `${clockAt(h)}: ${band === "peak" ? say("peak hours", "பீக் நேரம்") : band === "night" ? say("cheap night hours", "மலிவான இரவு நேரம்") : say("normal hours", "சாதாரண நேரம்")}`,
      summary: [...sentences, dayOff].filter(Boolean).join(" ").replace(/^[a-z]/, (c) => c.toUpperCase()),
      bullets: [
        say(`Peak hours are ${spans(peak, lang)}; the cheapest hours are ${spans(night, lang)}.`, `பீக் நேரம் ${spans(peak, lang)}; மலிவான நேரம் ${spans(night, lang)}.`),
        say(
          "This is about price only. Whether to melt is the crew's decision, under the site procedure.",
          "இது விலையைப் பற்றியது மட்டுமே. உருக்குவதா என்பதை ஆலை நடைமுறைப்படி பணியாளர்களே முடிவு செய்வார்கள்.",
        ),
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

  // A named month is answered from that month's own maximum demand, or not at all.
  const month = intent === "demand_charge" && ask !== "cd_cut" ? namedMonth(norm, todayIso) : null;
  if (month) {
    const cd = impact?.owner_options?.contract_demand;
    if (!plant) return { missing: ["plant"] };
    const row = cd?.monthly_md.find((x) => x.month === month);
    const name = monthLabel(month, lang);
    const limit = plant.contract_demand_kva;
    if (!row || row.md_kva == null) {
      const held = cd?.monthly_md.map((x) => monthLabel(x.month, lang)) ?? [];
      return {
        title: say(`I do not have ${name}`, `${name} பதிவு இல்லை`),
        summary: say(
          `I do not have the maximum demand for ${name}.${held.length ? ` The meter data here holds ${held.join(", ")}.` : ""}`,
          `${name} மாதத்தின் அதிகபட்ச டிமாண்ட் இங்கே இல்லை.${held.length ? ` இங்குள்ள மீட்டர் தரவு: ${held.join(", ")}.` : ""}`,
        ),
        bullets: [], metrics: [], provenances: ["simulated"], uncertainty: "",
        evidenceLinks: [link("The contract-demand table on Impact", "Impact பக்கத்தில் கான்ட்ராக்ட் டிமாண்ட் அட்டவணை", "/impact")],
      };
    }
    const over = row.md_kva > limit;
    const soFar = row.complete ? "" : say(" so far", " இதுவரை");
    // "Yes" or "No" only when the question was whether it went over.
    const overAsked = OVER_ASKED_RE.test(norm);
    const yesNo = (en: string, tamil: string): string => (overAsked ? say(`${en} `, `${tamil} `) : "");
    return {
      title: say(`${name}: highest 15 minutes ${num(row.md_kva)} kVA${soFar}`, `${name}: உச்ச 15 நிமிடம்${soFar} ${num(row.md_kva)} kVA`),
      summary: over
        ? yesNo("Yes.", "ஆம்.") + say(`In ${name} the highest 15 minutes${soFar} was ${num(row.md_kva)} kVA, ${num(row.md_kva - limit)} kVA above the ${num(limit)} kVA contract.`, `${name} மாதத்தில்${soFar} உச்ச 15 நிமிடம் ${num(row.md_kva)} kVA; ${num(limit)} kVA கான்ட்ராக்டை விட ${num(row.md_kva - limit)} kVA அதிகம்.`)
        : yesNo("No.", "இல்லை.") + say(`In ${name} the highest 15 minutes${soFar} was ${num(row.md_kva)} kVA, ${num(limit - row.md_kva)} kVA below the ${num(limit)} kVA contract.`, `${name} மாதத்தில்${soFar} உச்ச 15 நிமிடம் ${num(row.md_kva)} kVA; ${num(limit)} kVA கான்ட்ராக்டை விட ${num(limit - row.md_kva)} kVA குறைவு.`),
      bullets: [say(`The bill counts at least ${num(plant.tariff.demand_floor_kva)} kVA, whatever the peak.`, `உச்சம் எவ்வளவாக இருந்தாலும் ரசீது குறைந்தது ${num(plant.tariff.demand_floor_kva)} kVA-ஐக் கணக்கிடும்.`)],
      metrics: [metric("Highest 15 minutes", "உச்ச 15 நிமிடம்", `${num(row.md_kva)} kVA`, "simulated")],
      provenances: ["simulated"],
      uncertainty: say("Simulated plant meter data.", "மாதிரி ஆலையின் மீட்டர் தரவு."),
      evidenceLinks: [link("The contract-demand table on Impact", "Impact பக்கத்தில் கான்ட்ராக்ட் டிமாண்ட் அட்டவணை", "/impact")],
    };
  }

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
          summary: say(`One 15-minute peak is enough to set the month's demand charge: today's peak puts this month's charge about ${rs(risk.rs_per_month, false)} higher. It is a cost risk, never added to savings. ${today}`, `ஒரு 15 நிமிட உச்சமே மாதத்தின் டிமாண்ட் கட்டணத்தை நிர்ணயிக்கப் போதும்: இன்றைய உச்சத்தால் இந்த மாதக் கட்டணம் சுமார் ${rs(risk.rs_per_month, false)} கூடுகிறது. இது செலவு ஆபத்து; சேமிப்பில் சேராது. ${today}`),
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
        `${say("The peak grows when the sand plant and the furnace start together.", "மணல் ஆலையும் ஃபர்னஸும் ஒரே நேரத்தில் தொடங்கினால் உச்சம் கூடும்.")} ${actionText({ detective: "max_demand" }, lang)}`,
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

    if (ask === "named_payback") {
      const which = paybackCase(norm) ?? savingCase(norm);
      const yearly = paybackCase(norm) == null && which != null;
      const sel = snap.renewables?.data?.selected;
      const months = (x: number | null | undefined) => `${num(x, 1)} ${say("months", "மாதங்கள்")}`;
      const scope = moneyScope(impact, lang);
      if (which === "solar") {
        if (!sel) return { missing: ["renewables"] };
        return {
          title: yearly ? say(`Solar: ${rs(sel.saving_rs_yr)} a year, counted separately`, `சோலார்: ஆண்டுக்கு ${rs(sel.saving_rs_yr)}, தனிக் கணக்கு`) : say(`Solar: about ${num(sel.payback_yr, 1)} years to pay back ${rs(sel.capex_rs)}`, `சோலார்: ${rs(sel.capex_rs)} திரும்பச் சுமார் ${num(sel.payback_yr, 1)} ஆண்டுகள்`),
          summary: say(
            `The ${num(sel.kwp)} kWp solar case costs ${rs(sel.capex_rs)} and pays back in about ${num(sel.payback_yr, 1)} years, saving ${rs(sel.saving_rs_yr)} a year. This is separate from the ${rs(f.all)} UrjaLens payback.`,
            `${num(sel.kwp)} kWp சோலார் கணக்கின் செலவு ${rs(sel.capex_rs)}; ஆண்டுக்கு ${rs(sel.saving_rs_yr)} சேமித்து சுமார் ${num(sel.payback_yr, 1)} ஆண்டுகளில் திரும்பும். இது UrjaLens-இன் ${rs(f.all)} திரும்பும் கணக்கிலிருந்து தனி.`,
          ),
          bullets: [], metrics: [], provenances: modelled, uncertainty: notQuote,
          evidenceLinks: [link("Open Decarbonise", "சோலார் பக்கம்", "/decarbonise"), links[0]],
        };
      }
      if (which === "no_cooling" || which === "cluster") {
        const c = which === "no_cooling" ? cluster.c_no_cooling_line.middle : cluster.a_all_side_loads.middle;
        const [title, summary] = which === "no_cooling"
          ? [
              say(`Without the cooling saving: ${rs(c.bill_saved_rs)} a year, ${months(c.payback_months_all_capex)}`, `குளிரூட்டல் சேமிப்பு இல்லாமல்: ஆண்டுக்கு ${rs(c.bill_saved_rs)}, ${months(c.payback_months_all_capex)}`),
              say(
                `With the cooling practice left as it is, the middle estimate saves ${rs(c.bill_saved_rs)} a year and takes ${months(c.payback_months_all_capex)} to earn back the full ${rs(f.all)}, after the software fee.`,
                `குளிரூட்டல் முறையை மாற்றாமல் விட்டால், நடு மதிப்பீட்டில் ஆண்டுக்கு ${rs(c.bill_saved_rs)} சேமிப்பு; மென்பொருள் கட்டணம் கழித்து முழு ${rs(f.all)} திரும்ப ${months(c.payback_months_all_capex)} ஆகும்.`,
              ),
            ]
          : [
              say(`A plant at cluster level: ${rs(c.bill_saved_rs)} a year, ${months(c.payback_months_all_capex)}`, `கிளஸ்டர் அளவு ஆலை: ஆண்டுக்கு ${rs(c.bill_saved_rs)}, ${months(c.payback_months_all_capex)}`),
              say(
                `For a plant at the cluster level of ${num(cluster.target_kwh_per_t_good)} kWh a good tonne, one scenario with the side loads halved saves ${rs(c.bill_saved_rs)} a year in the middle estimate and takes ${months(c.payback_months_all_capex)} to earn back the full ${rs(f.all)}, after the software fee.`,
                `நல்ல டன்னுக்கு ${num(cluster.target_kwh_per_t_good)} kWh என்ற கிளஸ்டர் அளவு ஆலைக்கு, பக்கச் சுமைகள் பாதியாக்கப்பட்ட ஒரு கணக்கில், நடு மதிப்பீட்டில் ஆண்டுக்கு ${rs(c.bill_saved_rs)} சேமிப்பு; மென்பொருள் கட்டணம் கழித்து முழு ${rs(f.all)} திரும்ப ${months(c.payback_months_all_capex)} ஆகும்.`,
              ),
            ];
        return {
          title, summary,
          bullets: [scope, say(`The headline for this plant, with every line, is ${months(m.payback_months_all_capex.p50)}.`, `எல்லா வரிகளுடனும் இந்த ஆலையின் முதன்மை எண் ${months(m.payback_months_all_capex.p50)}.`)],
          metrics: [], provenances: modelled, uncertainty: notQuote,
          evidenceLinks: [links[0]],
        };
      }
      const measure = impact.tn.measures.find((x) => x.key === which);
      if (measure?.key && measure.rs_saved && f.every) {
        const name = MEASURE_NAMES[measure.key][lang];
        return {
          title: say(`About ${rs(measure.rs_saved)} a year from ${name}`, `${name}: ஆண்டுக்குச் சுமார் ${rs(measure.rs_saved)}`),
          summary: say(
            `The model gives about ${rs(measure.rs_saved)} a year for ${name}, before the software fee, if that fix is kept up all year. It is one part of the every-fix total of ${rs(f.every.gross_saving_rs_yr)}, which is above the middle estimate of ${rs(m.bill_saved_rs.p50)}.`,
            `${name}: அந்தத் திருத்தம் ஆண்டு முழுவதும் தொடர்ந்தால், மென்பொருள் கட்டணத்திற்கு முன் ஆண்டுக்குச் சுமார் ${rs(measure.rs_saved)} என்று மாடல் கணிக்கிறது. இது எல்லாத் திருத்தங்களின் மொத்தமான ${rs(f.every.gross_saving_rs_yr)}-இன் ஒரு பகுதி; நடு மதிப்பீடு ${rs(m.bill_saved_rs.p50)}.`,
          ),
          bullets: which === "cooling_interlock" ? [say("The furnace maker's written limit decides how long the coil cooling must run after the last heat.", "கடைசி ஹீட்டுக்குப் பிறகு காயில் குளிரூட்டல் எவ்வளவு நேரம் ஓட வேண்டும் என்பதை உலை தயாரிப்பாளரின் எழுத்து வரம்பு முடிவு செய்கிறது.")] : [],
          metrics: [], provenances: modelled, uncertainty: notQuote, evidenceLinks: [links[0]],
        };
      }
      if (yearly) {
        const what = which === "warning" ? say("the warning alone", "எச்சரிக்கைக்கு மட்டும்") : say("the starter kit alone", "ஸ்டார்டர் கிட்டுக்கு மட்டும்");
        return {
          title: say("No separate yearly saving for that", "அதற்குத் தனி ஆண்டு சேமிப்பு இல்லை"),
          summary: say(
            `There is no yearly saving figure for ${what}. The headline of ${rs(m.bill_saved_rs.p50)} a year in the middle estimate counts the full ${rs(f.all)} of meters, repairs and possible compliance work.`,
            `${what} தனி ஆண்டு சேமிப்பு எண் இல்லை. நடு மதிப்பீட்டின் ஆண்டுக்கு ${rs(m.bill_saved_rs.p50)} என்பது மீட்டர், பழுதுநீக்கம், தேவைப்படக்கூடிய இணக்கப் பணி ஆகிய முழு ${rs(f.all)}-ஐக் கணக்கிடுகிறது.`,
          ),
          bullets: which === "warning" ? [say("Factory Lab tests the warning one simulated shift at a time.", "Factory Lab எச்சரிக்கையை ஒவ்வொரு மாதிரி ஷிப்டாகச் சோதிக்கிறது.")] : [scope],
          metrics: [], provenances: modelled, uncertainty: notQuote, evidenceLinks: [links[0]],
        };
      }
      // The starter kit alone, or a case the model does not have.
      return {
        title: say("No separate payback for that", "அதற்குத் தனி திரும்பும் காலம் இல்லை"),
        summary: say(
          `There is no separate payback figure for the starter kit alone. The headline payback counts the full ${rs(f.all)}, which takes ${months(m.payback_months_all_capex.p50)} in the middle estimate.`,
          `ஸ்டார்டர் கிட்டுக்கு மட்டும் தனி திரும்பும் காலம் இல்லை. முதன்மைத் திரும்பும் காலம் முழு ${rs(f.all)}-ஐக் கணக்கிடுகிறது; நடு மதிப்பீட்டில் அது ${months(m.payback_months_all_capex.p50)}.`,
        ),
        bullets: [scope], metrics: [], provenances: modelled, uncertainty: notQuote, evidenceLinks: [links[0]],
      };
    }

    if (intent === "impact_annual") {
      const paybackLine = say(
        `About ${num(m.payback_months_all_capex.p50, 1)} months to earn back the full ${rs(f.all)}, after the software fee, in the middle estimate.`,
        `முழு ${rs(f.all)} முதலீடு திரும்ப, மென்பொருள் கட்டணம் கழித்து, நடு மதிப்பீட்டில் ${num(m.payback_months_all_capex.p50, 1)} மாதங்கள் ஆகும்.`,
      );
      const yearLine = say(
        `About ${rs(m.bill_saved_rs.p50)} a year saved in the middle estimate, ${pct(m.bill_saved_pct.p50)} of the bill, before the software fee; 8 in 10 modelled cases fall between ${rs(m.bill_saved_rs.p10)} and ${rs(m.bill_saved_rs.p90)}.`,
        `நடு மதிப்பீட்டில் ஆண்டுக்கு ${rs(m.bill_saved_rs.p50)} சேமிப்பு (மின் கட்டணத்தில் ${pct(m.bill_saved_pct.p50)}), மென்பொருள் கட்டணத்திற்கு முன்; 10-ல் 8 மாடல் கணக்குகள் ${rs(m.bill_saved_rs.p10)} முதல் ${rs(m.bill_saved_rs.p90)} வரை.`,
      );
      const halfLine = f.half
        ? say(
            `At half of the every-fix case, it saves ${rs(f.half.gross_saving_rs_yr)} a year before the software fee and takes ${num(f.half.payback_months_all_in, 1)} months to pay back.`,
            `எல்லாத் திருத்தங்களின் பலனில் பாதி மட்டும் கிடைத்தால் ஆண்டுக்கு ${rs(f.half.gross_saving_rs_yr)}; முதலீடு திரும்ப ${num(f.half.payback_months_all_in, 1)} மாதங்கள்.`,
          )
        : "";
      const everyLine = f.every
        ? say(
            `If every fix is kept up all year: ${rs(f.every.gross_saving_rs_yr)} a year before the software fee, paid back in ${num(f.every.payback_months_all_in, 1)} months.`,
            `எல்லாத் திருத்தங்களும் ஆண்டு முழுவதும் தொடர்ந்தால்: ஆண்டுக்கு ${rs(f.every.gross_saving_rs_yr)}, ${num(f.every.payback_months_all_in, 1)} மாதங்கள்.`,
          )
        : "";
      const whyLine = say(
        `The ${rs(f.all)} includes ${rs(f.compliance)} for possible compliance work, which saves nothing in the model.`,
        `${rs(f.all)}-ல் ${rs(f.compliance)} தேவைப்படக்கூடிய இணக்கப் பணிக்கானது; மாடலில் அது எதையும் சேமிக்காது.`,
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
      const p50 = num(m.payback_months_all_capex.p50, 1);
      const lines: Partial<Record<string, readonly [title: string, summary: string]>> = {
        after_fee: [
          say("Yearly saving: before the fee. Payback: after it", "ஆண்டு சேமிப்பு: கட்டணத்திற்கு முன். திரும்பும் காலம்: கட்டணம் கழித்த பின்"),
          say(
            `The yearly saving of ${rs(m.bill_saved_rs.p50)} is before the software fee of ${rs(f.monthly, false)} a month. Take the fee off and about ${rs(f.net)} a year is left. The ${p50} month payback is already after the fee.`,
            `ஆண்டு சேமிப்பு ${rs(m.bill_saved_rs.p50)} என்பது மாதம் ${rs(f.monthly, false)} மென்பொருள் கட்டணத்திற்கு முன்பு. கட்டணத்தைக் கழித்தால் ஆண்டுக்குச் சுமார் ${rs(f.net)} மீதம். ${p50} மாதம் திரும்பும் காலம் கட்டணத்தைக் கழித்த பின் வந்தது.`,
          ),
        ],
        guarantee: [
          say("No, the saving is not guaranteed", "இல்லை, சேமிப்புக்கு உத்தரவாதம் இல்லை"),
          say(
            `No. The saving and the payback are not guaranteed: they come from a model of a simulated plant, not from a real one. The middle estimate is ${rs(m.bill_saved_rs.p50)} a year before the software fee, and 8 in 10 modelled cases fall between ${rs(m.bill_saved_rs.p10)} and ${rs(m.bill_saved_rs.p90)}.`,
            `இல்லை. சேமிப்புக்கும் திரும்பும் காலத்திற்கும் உத்தரவாதம் இல்லை: அவை மாதிரி ஆலையின் மாடல் கணிப்பு, உண்மையான ஆலையில் அளந்தவை அல்ல. நடு மதிப்பீடு மென்பொருள் கட்டணத்திற்கு முன் ஆண்டுக்கு ${rs(m.bill_saved_rs.p50)}; 10-ல் 8 மாடல் கணக்குகள் ${rs(m.bill_saved_rs.p10)} முதல் ${rs(m.bill_saved_rs.p90)} வரை.`,
          ),
        ],
      };
      lines.not_counted = [
        say("Finance cost and tax are not counted", "நிதிச் செலவும் வரியும் கணக்கில் இல்லை"),
        say(
          `No finance cost, loan interest or tax is in these figures. The ${p50} month payback is after the software fee only, so your accountant has to add the rest.`,
          `கடன் வட்டி, நிதிச் செலவு, வரி எதுவும் இந்த எண்களில் இல்லை. ${p50} மாதம் என்பது மென்பொருள் கட்டணத்தை மட்டும் கழித்தது; மற்றவற்றை உங்கள் கணக்காளர் சேர்க்க வேண்டும்.`,
        ),
      ];
      if (f.study != null && f.net && f.all != null)
        lines.with_study = [
          say("The study is on top of the payback figure", "ஆய்வுக் கட்டணம் முதலீட்டில் தனி"),
          say(
            `The ${rs(f.study, false)} study is not in the ${rs(f.all)}. With it, the total is ${rs(f.all + f.study, false)} and takes about ${num((f.all + f.study) / (f.net / 12), 1)} months to earn back, instead of ${p50}, in the middle estimate after the software fee.`,
            `${rs(f.study, false)} ஆய்வு ${rs(f.all)}-ல் சேரவில்லை. அதையும் சேர்த்தால் மொத்தம் ${rs(f.all + f.study, false)}; மென்பொருள் கட்டணம் கழித்து நடு மதிப்பீட்டில் ${p50} மாதங்களுக்குப் பதில் சுமார் ${num((f.all + f.study) / (f.net / 12), 1)} மாதங்களில் திரும்பும்.`,
          ),
        ];
      const own = lines[ask ?? ""];
      // Somebody asking about their own foundry must not read our plant's figure as theirs.
      const c = cluster.a_all_side_loads.middle;
      const yours = !own && YOURS_RE.test(norm)
        ? say(
            `That is our simulated plant, not yours. For a plant at about ${num(cluster.target_kwh_per_t_good)} kWh a good tonne, one case with the side loads halved saves ${rs(c.bill_saved_rs)} a year and takes ${num(c.payback_months_all_capex, 1)} months. Only your own meter file can say what yours would save.`,
            `இது எங்கள் மாதிரி ஆலையின் கணக்கு, உங்களுடையது அல்ல. நல்ல டன்னுக்குச் சுமார் ${num(cluster.target_kwh_per_t_good)} kWh எடுக்கும் ஆலைக்கு, பக்கச் சுமைகள் பாதியாக்கப்பட்ட ஒரு கணக்கில் ஆண்டுக்கு ${rs(c.bill_saved_rs)}; திரும்ப ${num(c.payback_months_all_capex, 1)} மாதங்கள். உங்கள் சேமிப்பை உங்கள் மீட்டர் கோப்பு மட்டுமே சொல்லும்.`,
          )
        : "";
      const stop = say("A first study of your own meter file shows whether there is enough to save. If there is little, you stop there.", "முதலில் உங்கள் மீட்டர் கோப்பின் ஆய்வு சேமிக்க போதுமானது உள்ளதா என்று காட்டும். அதிகம் இல்லை என்றால் அங்கேயே நிறுத்தலாம்.");
      const scope = moneyScope(impact, lang);
      const first = own ? [own[1]] : ask === "why_saving" && parts.length > 1 ? [sumLine, yearLine] : ask === "yearly_saving" ? [yearLine, paybackLine] : ask === "half_case" && halfLine ? [halfLine, paybackLine] : ask === "why_payback" ? [whyLine, kitLine] : [paybackLine, yearLine];
      const rest = [paybackLine, yearLine, everyLine, halfLine, whyLine].filter((x) => x && !first.includes(x));
      return {
        title: ask === "half_case" && f.half
          ? say(`Half the saving: ${rs(f.half.gross_saving_rs_yr)} a year, paid back in ${num(f.half.payback_months_all_in, 1)} months`, `பாதி சேமிப்பு: ஆண்டுக்கு ${rs(f.half.gross_saving_rs_yr)}, ${num(f.half.payback_months_all_in, 1)} மாதங்களில் திரும்பும்`)
          : say(
          own?.[0] ?? `Middle estimate: ${rs(m.bill_saved_rs.p50)} a year, paid back in ${num(m.payback_months_all_capex.p50, 1)} months`,
          own?.[0] ?? `நடு மதிப்பீடு: ஆண்டுக்கு ${rs(m.bill_saved_rs.p50)}, ${num(m.payback_months_all_capex.p50, 1)} மாதங்களில் திரும்பும்`,
        ),
        summary: [...first, yours].filter(Boolean).join(" "),
        bullets: [scope, ...(ask === "guarantee" ? [stop, paybackLine] : own ? [halfLine] : ask === "why_payback" ? [paybackLine, everyLine] : rest.slice(0, 4)).filter(Boolean)],
        metrics: [
          ...(ask === "with_study" && f.study != null && f.net && f.all != null ? [metric("Paid back in, with the study", "ஆய்வு உட்பட திரும்பும் காலம்", `${num((f.all + f.study) / (f.net / 12), 1)} ${say("months", "மாதங்கள்")}`, "modelled")] : []),
          metric("Paid back in", "திரும்பும் காலம்", `${num(m.payback_months_all_capex.p50, 1)} ${say("months", "மாதங்கள்")}`, "modelled"),
          metric("Saved a year, before the fee", "ஆண்டு சேமிப்பு, கட்டணத்திற்கு முன்", `${rs(m.bill_saved_rs.p50)} (${pct(m.bill_saved_pct.p50)})`, "modelled"),
          metric("Payback in 8 of 10 cases", "திரும்பும் காலம், 10-ல் 8 கணக்குகள்", `${num(m.payback_months_all_capex.p10, 1)}–${num(m.payback_months_all_capex.p90, 1)} ${say("months", "மாதங்கள்")}`, "modelled"),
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
    const feeLine =
      f.study != null
        ? say(`${rs(f.study, false)} for a first study of your meter file, then ${rs(f.monthly, false)} a month for the software.`, `முதலில் உங்கள் மீட்டர் கோப்பின் ஆய்வுக்கு ${rs(f.study, false)}, பிறகு மென்பொருளுக்கு மாதம் ${rs(f.monthly, false)}.`)
        : say(`${rs(f.monthly, false)} a month for the software.`, `மென்பொருளுக்கு மாதம் ${rs(f.monthly, false)}.`);
    const kitPrice = say(
      `The plant buys the meters: about ${rs(starter, false)} installed for the starter kit, or ${rs(full, false)} for the full kit.`,
      `மீட்டர்களை ஆலை வாங்கும்: நிறுவலுடன் தொடக்க கிட் சுமார் ${rs(starter, false)}, முழு கிட் ${rs(full, false)}.`,
    );
    if (ask === "kit_parts") {
      const parts = kits.full.components;
      const servers = parts.filter((c) => /server/i.test(c.item)).reduce((n, c) => n + c.qty, 0);
      const meters = parts.reduce((n, c) => n + c.qty, 0) - servers;
      const list = (k: typeof kits.full) => k.components.map((c) => `${num(c.qty)} x ${c.item}`).join(", ");
      return {
        title: say(`Full kit: ${num(meters)} meters and sensors`, `முழு கிட்: ${num(meters)} மீட்டர்கள், சென்சார்கள்`),
        summary: say(
          `The full kit has ${num(meters)} meters and sensors and ${num(servers)} Panel Servers that collect their readings. A site check with your electrician decides the exact places.`,
          `முழு கிட்டில் ${num(meters)} மீட்டர்/சென்சார்களும் அவற்றின் அளவீடுகளைச் சேகரிக்க ${num(servers)} Panel Server-களும் உள்ளன. சரியான இடங்கள் உங்கள் மின்பணியாளருடன் நேரடி ஆய்வில் முடிவாகும்.`,
        ),
        bullets: [`${say("Full kit", "முழு கிட்")}: ${list(kits.full)}.`, `${say("Starter kit", "தொடக்க கிட்")}: ${list(kits.starter)}.`, kitPrice],
        metrics: [metric("Full meter kit, installed", "முழு மீட்டர் கிட்", rs(full, false), "assumption"), metric("Starter meter kit, installed", "தொடக்க மீட்டர் கிட்", rs(starter, false), "assumption")],
        provenances: ["assumption"],
        uncertainty: say("A planning list from the published price list, not a quote. No plant has installed it yet.", "வெளியிடப்பட்ட விலைப் பட்டியலிலிருந்து திட்டமிடல் பட்டியல்; மேற்கோள் அல்ல. எந்த ஆலையும் இன்னும் நிறுவவில்லை."),
        evidenceLinks: links,
      };
    }
    // The ladder: the study, the Starter kit with the monthly fee, repairs only where the study finds waste.
    const retrofit = impact.capex.savings_bundle_rs;
    const fee = /\b(month\w*|fee|fees|subscription|software|mahin\w*|maasa?m\w*|saas)\b|மாத|கட்டணம்/.test(norm);
    const ladder = say(
      `${fee ? `The software is ${rs(f.monthly, false)} a month. ` : ""}First${f.study != null ? `, a ${rs(f.study, false)} study` : ", a study"} of your own meter file, with no hardware. Then the Starter kit, about ${rs(starter)} installed${fee ? ", with the software fee" : `, and ${rs(f.monthly, false)} a month for the software`}. Repairs come only where the study finds waste. You can stop after any step.`,
      `${fee ? `மென்பொருள் கட்டணம் மாதம் ${rs(f.monthly, false)}. ` : ""}முதலில் உங்கள் சொந்த மீட்டர் கோப்பின் ஆய்வு${f.study != null ? `, ${rs(f.study, false)}` : ""}; உபகரணம் தேவையில்லை. பிறகு Starter kit, நிறுவலுடன் சுமார் ${rs(starter)}${fee ? "" : `, மென்பொருளுக்கு மாதம் ${rs(f.monthly, false)}`}. ஆய்வு வீணைக் கண்டறியும் இடத்தில் மட்டுமே பழுதுநீக்கம். எந்தப் படிக்குப் பிறகும் நிறுத்தலாம்.`,
    );
    return {
      title: ask === "kit_price"
        ? say(`Starter kit about ${rs(starter)} installed, Full kit about ${rs(full)}`, `Starter kit சுமார் ${rs(starter)}, Full kit சுமார் ${rs(full)} (நிறுவலுடன்)`)
        : say(`First step: ${f.study != null ? `a ${rs(f.study, false)} study` : "a study"} of your meter file`, `முதல் படி: மீட்டர் கோப்பு ஆய்வு${f.study != null ? ` (${rs(f.study, false)})` : ""}`),
      summary: ask === "kit_price" ? `${kitPrice} ${feeLine}` : ladder,
      bullets: [
        say(
          `The Starter kit is a first setup, not a promise of the yearly saving. The monthly fee has to be earned by the plan and by savings that last.`,
          `Starter kit ஒரு தொடக்க அமைப்பு மட்டுமே; ஆண்டு சேமிப்புக்கு உறுதிமொழி அல்ல. மாதக் கட்டணத்தைத் திட்டமும் நீடிக்கும் சேமிப்பும்தான் ஈட்ட வேண்டும்.`,
        ),
        say(`The Full kit, about ${rs(full)} installed, adds meters on the air compressor, the cooling and the sand plant.`, `Full kit (நிறுவலுடன் சுமார் ${rs(full)}) கம்பிரசர், குளிரூட்டல், மணல் ஆலையிலும் மீட்டர் சேர்க்கிறது.`),
        say(
          `The modelled payback case is ${rs(f.all)}: the Full kit (${rs(full)}), repairs and controls (${rs(retrofit)}) and possible compliance work (${rs(f.compliance)}). The study, the software fee, finance cost and tax are not in it.`,
          `மாடலின் திரும்பும் காலக் கணக்கு ${rs(f.all)}: Full kit (${rs(full)}), பழுதுநீக்கமும் கட்டுப்பாடுகளும் (${rs(retrofit)}), தேவைப்படக்கூடிய இணக்கப் பணி (${rs(f.compliance)}). ஆய்வு, மென்பொருள் கட்டணம், நிதிச் செலவு, வரி இதில் இல்லை.`,
        ),
      ],
      metrics: [
        ...(f.study != null ? [metric("1. Study of your meter file", "1. மீட்டர் கோப்பு ஆய்வு", rs(f.study, false), "assumption")] : []),
        metric("2. Starter kit, installed", "2. Starter kit, நிறுவலுடன்", rs(starter, false), "assumption"),
        metric("Software", "மென்பொருள்", `${rs(f.monthly, false)}${say("/month", "/மாதம்")}`, "assumption"),
        metric("3. Repairs", "3. பழுதுநீக்கம்", say("Only where the study finds waste", "ஆய்வு கண்டறியும் இடத்தில் மட்டும்"), "assumption"),
      ],
      provenances: ["assumption"],
      uncertainty: say("Meter prices use the published list price. Installation and repair costs are planning figures with no quote yet.", "மீட்டர் விலை வெளியிடப்பட்ட பட்டியல் விலை. நிறுவல், பழுதுநீக்கச் செலவுகள் திட்டமிடல் எண்கள்; மேற்கோள் இன்னும் இல்லை."),
      evidenceLinks: [link("Try the free check on a meter file", "மீட்டர் கோப்பில் இலவசச் சோதனை", "/xray"), ...links.slice(0, 1)],
    };
  }

  /* ---------- Heats ---------- */

  if (ask === "first_heat" || ask === "by_day") {
    const heats = snap.heats?.data?.heats;
    if (!heats?.length) return { missing: ["heats"] };
    const days = [...new Set(heats.map(heatDayIso))].sort();
    const range = say(`${fmtShortDate(days[0])} to ${fmtShortDate(days.at(-1))}`, `${fmtShortDate(days[0])} முதல் ${fmtShortDate(days.at(-1))} வரை`);
    const common = {
      bullets: [] as string[],
      metrics: [] as AdvisorMetric[],
      provenances: ["simulated"] as Provenance[],
      uncertainty: say("From the simulated foundry's heat log, weighed heats only.", "மாதிரி ஆலையின் ஹீட் பதிவு; எடை போட்ட ஹீட்கள் மட்டும்."),
      evidenceLinks: [link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
    };
    if (ask === "first_heat") {
      const [a, b] = [true, false].map((first) => num(kwhPerTonne(heats.filter((h) => (h.heat_no === 1) === first))));
      return {
        ...common,
        title: say("Why the first heat uses more", "முதல் ஹீட்டுக்கு ஏன் அதிக மின்சாரம்"),
        summary: say(
          `The first heat of a day starts in a cold furnace, so it uses more power. From ${range}, first heats used ${a} kWh a tonne and later heats ${b}.`,
          `நாளின் முதல் ஹீட் குளிர்ந்த ஃபர்னஸில் தொடங்குவதால் அதிக மின்சாரம் எடுக்கிறது. ${range} முதல் ஹீட்கள் டன்னுக்கு ${a} kWh, மற்றவை ${b}.`,
        ),
      };
    }
    const byDay = days.map((d) => ({ d: fmtShortDate(d), v: kwhPerTonne(heats.filter((h) => heatDayIso(h) === d)) })).sort((x, y) => x.v - y.v);
    const [low, high] = [byDay[0], byDay.at(-1)!];
    return {
      ...common,
      title: say(`Lowest: ${low.d}. Highest: ${high.d}`, `குறைவு: ${low.d}. அதிகம்: ${high.d}`),
      summary: say(
        `From ${range}, the furnace used the least power for each tonne on ${low.d} (${num(low.v)} kWh) and the most on ${high.d} (${num(high.v)} kWh).`,
        `${range} ஃபர்னஸ் டன்னுக்கு மிகக் குறைந்த மின்சாரம் எடுத்த நாள் ${low.d} (${num(low.v)} kWh); மிக அதிகம் ${high.d} (${num(high.v)} kWh).`,
      ),
    };
  }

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
    if (!day.some((h) => h.sec_kwh_per_t != null && h.target_sec_kwh_per_t)) return null;
    const when = many
      ? say(`from ${fmtShortDate(days[0])} to ${fmtShortDate(days.at(-1))}`, `${fmtShortDate(days[0])} முதல் ${fmtShortDate(days.at(-1))} வரை`)
      : wanted === today ? say("today", "இன்று") : say(`on ${fmtShortDate(wanted)}`, `${fmtShortDate(wanted)} அன்று`);
    const name = (h: Heat) => {
      const label = fmtHeatLabel(h.heat_no, h.heat_id, lang);
      return many ? say(`${label} on ${fmtShortDate(heatDayIso(h))}`, `${fmtShortDate(heatDayIso(h))} ${label}`) : label;
    };
    const over = (h: Heat) => h.sec_kwh_per_t! / h.target_sec_kwh_per_t! - 1;
    // A heat nobody weighed has no energy per tonne, so it can be neither best nor worst.
    const byOver = day.filter((h) => h.sec_kwh_per_t != null && h.target_sec_kwh_per_t).sort((a, b) => over(b) - over(a));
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
    const askedHold = concepts.includes("hold") || /\b(wait\w*|longest|kaathiru\w*|kaath\w+|intezaa?r|ruk[iae])\b|காத்திரு/.test(norm);
    const units = !askedHold && (concepts.includes("energy") || concepts.includes("kwh") || concepts.includes("costly")) && !concepts.includes("perton");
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
      return { ...common, title: say(`Best heat ${when}, by power per tonne: ${name(b)}`, `${when} டன்னுக்கான மின்சாரத்தில் சிறந்த ஹீட்: ${name(b)}`), summary: say(`By power used against its target, ${name(b)} was the best heat ${when}: ${energy(b)}.`, `இலக்கோடு ஒப்பிட்ட மின்சாரத்தில் ${name(b)} ${when} சிறந்த ஹீட்: ${energy(b)}.`), bullets: byOver.slice(-3).reverse().map(row), evidenceLinks: [heatLink(b), link("All heats", "அனைத்து ஹீட்கள்", "/heats")] };
    }
    const byEnergy = concepts.includes("perton");
    // "Worst" alone has three answers: by waiting, by power per tonne and by rupees per tonne. Each is named.
    const general = !askedHold && !byEnergy;
    const leadHeat = lead ? day.find((h) => h.heat_id === lead.heat_id) : undefined;
    const worst = askedHold || !byEnergy ? (leadHeat ?? byHold[0]) : byOver[0];
    const next = byEnergy && !askedHold ? byHold[0] : byOver[0];
    const waited = askedHold ? say(`${name(worst)} waited longest ${when}`, `${when} அதிக நேரம் காத்திருந்தது ${name(worst)}`) : say(`By waiting time, the worst heat ${when} was ${name(worst)}`, `காத்திருந்த நேரத்தில் ${when} மோசமானது ${name(worst)}`);
    const first =
      lead && worst.heat_id === lead.heat_id
        ? say(
            `${waited}: it waited ${num(lead.hold_min)} minutes instead of ${num(lead.practice_hold_min)} and wasted ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}).`,
            `${waited}: ${num(lead.practice_hold_min)} நிமிடத்திற்குப் பதில் ${num(lead.hold_min)} நிமிடம் காத்திருந்து ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) வீணாக்கியது.`,
          )
        : askedHold || !byEnergy
          ? say(`${waited}: ${num(worst.hold_min)} minutes.`, `${waited}: ${num(worst.hold_min)} நிமிடம்.`)
          : say(`By power used per tonne, the worst heat ${when} was ${name(worst)}: ${energy(worst)}${coldStart(worst).en}.`, `டன்னுக்கு எடுத்த மின்சாரத்தில் ${when} மோசமானது ${name(worst)}: ${energy(worst)}${coldStart(worst).ta}.`);
    const second = next
      ? byEnergy && !askedHold
        ? say(`By waiting time it was ${name(next)}, ${num(next.hold_min)} minutes.`, `காத்திருந்த நேரத்தில் ${name(next)}: ${num(next.hold_min)} நிமிடம்.`)
        : say(`By power used per tonne it was ${name(next)}: ${energy(next)}${coldStart(next).en}.`, `டன்னுக்கு எடுத்த மின்சாரத்தில் ${name(next)}: ${energy(next)}${coldStart(next).ta}.`)
      : "";
    // Rupees per tonne from each heat's units, weight and the price of its hours. A heat across two prices has a range, so a close call is said to be one.
    const dearest = !many && plant && !askedHold ? rankByCost(day, plant.tariff) : null;
    const top2 = dearest?.list.slice(0, 2) ?? [];
    const byCost = !dearest?.list.length
      ? ""
      : dearest.clear
        ? dearest.list[0].h === next && general
          ? say(`By power cost per tonne it was ${name(next)} again, about ${perTonneRs(dearest.list[0])} a tonne.`, `டன்னுக்கு ஆன மின் செலவிலும் ${name(next)}: சுமார் ${perTonneRs(dearest.list[0])}.`)
          : say(`By power cost per tonne it was ${name(dearest.list[0].h)}, about ${perTonneRs(dearest.list[0])} a tonne.`, `டன்னுக்கு ஆன மின் செலவில் ${name(dearest.list[0].h)}: சுமார் ${perTonneRs(dearest.list[0])}.`)
        : top2.length > 1
          ? say(`By power cost per tonne, ${name(top2[0].h)} and ${name(top2[1].h)} are too close to call.`, `டன்னுக்கு ஆன மின் செலவில் ${name(top2[0].h)}, ${name(top2[1].h)} இரண்டும் மிக அருகில்.`)
          : "";
    return {
      ...common,
      title: general
        ? say(`Worst heat ${when}: by waiting, ${name(worst)}${next && next !== worst ? `; by power per tonne, ${name(next)}` : ""}`, `${when} மோசமான ஹீட்: காத்திருப்பில் ${name(worst)}${next && next !== worst ? `; டன்னுக்கு மின்சாரத்தில் ${name(next)}` : ""}`)
        : askedHold
          ? say(`Longest wait ${when}: ${name(worst)}`, `${when} நீண்ட காத்திருப்பு: ${name(worst)}`)
          : say(`Most power per tonne ${when}: ${name(worst)}`, `${when} டன்னுக்கு அதிக மின்சாரம்: ${name(worst)}`),
      summary: [
        first,
        second,
        byCost,
        // Rupees are worked out for the longest wait of the day only.
        many && /\b(money|rupees?|cost\w*|expensive|paisa|panam)\b|₹|பண|ரூபா/.test(norm) ? say("The log holds no rupees for each heat, so this ranks energy.", "பதிவில் ஹீட் வாரியாக ரூபாய் இல்லை; இது மின்சார வரிசை.") : "",
      ].filter(Boolean).join(" "),
      bullets: [...new Set([worst, ...byOver.slice(0, 2), ...byHold.slice(0, 2)])].slice(0, 3).map(row),
      evidenceLinks: [heatLink(worst), link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
    };
  }

  if (intent === "heat_lookup" && !ask && entities?.manyDays && entities.heatNo == null && !entities.heatId) {
    const heats = snap.heats?.data?.heats;
    if (!heats?.length) return heats ? null : { missing: ["heats"] };
    const days = [...new Set(heats.map(heatDayIso))].sort();
    const tonnes = heats.reduce((sum, h) => sum + (h.tonnes ?? 0), 0);
    // Heats nobody weighed count in neither the energy nor the tonnes.
    const perTonne = kwhPerTonne(heats);
    const longest = [...heats].sort((a, b) => (b.hold_min ?? -1) - (a.hold_min ?? -1))[0];
    const label = `${fmtHeatLabel(longest.heat_no, longest.heat_id, lang)}`;
    const range = say(`${fmtShortDate(days[0])} to ${fmtShortDate(days.at(-1))}`, `${fmtShortDate(days[0])} முதல் ${fmtShortDate(days.at(-1))} வரை`);
    return {
      title: say(`${range}: ${num(heats.length)} heats`, `${range}: ${num(heats.length)} ஹீட்கள்`),
      summary: say(
        `From ${range} the plant made ${num(heats.length)} heats and ${num(tonnes, 1)} tonnes of liquid metal, using ${num(perTonne)} kWh a tonne in the furnace. The longest wait was ${label} on ${fmtShortDate(heatDayIso(longest))}, ${num(longest.hold_min)} minutes.`,
        `${range} ${num(heats.length)} ஹீட்கள், ${num(tonnes, 1)} டன் உருகிய உலோகம்; ஃபர்னஸில் டன்னுக்கு ${num(perTonne)} kWh. நீண்ட காத்திருப்பு ${fmtShortDate(heatDayIso(longest))} ${label}: ${num(longest.hold_min)} நிமிடம்.`,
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

  if (ask === "used_today" || ask === "energy_split") {
    if (!overview) return { missing: ["overview"] };
    const points = overview.load.points.filter((p) => p.incomer_kw != null);
    const last = points.at(-1);
    if (!last) return null;
    // 15-minute averages; the last block is still filling, so the total is rounded.
    const kwh = Math.round(points.reduce((sum, p) => sum + Number(p.incomer_kw) / 4, 0) / 100) * 100;
    const furnace = points.reduce((sum, p) => sum + Number(p.furnace_kw ?? 0) / 4, 0);
    if (ask === "energy_split") {
      const part = (n: number) => `${num(Math.round(n / 100) * 100)} kWh (${pct(n / kwh, 0)})`;
      return {
        title: say("Where today's power went", "இன்றைய மின்சாரம் எங்கே போனது"),
        summary: say(
          `Most of it went to the furnace: ${pct(furnace / kwh, 0)} of about ${num(kwh)} units (kWh) used today, from midnight to ${time(overview.now)}. The other machines, lights and office took the remaining ${pct(1 - furnace / kwh, 0)}.`,
          `பெரும்பகுதி ஃபர்னஸுக்கு: இன்று நள்ளிரவு முதல் ${time(overview.now)} வரை பயன்படுத்திய சுமார் ${num(kwh)} யூனிட்டில் (kWh) ${pct(furnace / kwh, 0)}. மற்ற இயந்திரங்கள், விளக்குகள், அலுவலகம் மீதி ${pct(1 - furnace / kwh, 0)}.`,
        ),
        bullets: [],
        metrics: [
          metric("Furnace", "ஃபர்னஸ்", part(furnace), "simulated"),
          metric("Everything else", "மற்றவை", part(kwh - furnace), "simulated"),
          metric("Whole plant today", "இன்று மொத்த ஆலை", `${num(kwh)} kWh`, "simulated"),
        ],
        provenances: ["simulated"],
        uncertainty: say("Added up from 15-minute averages on the simulated plant, so rounded.", "மாதிரி ஆலையின் 15 நிமிட சராசரிகளின் கூட்டல்; தோராயமானது."),
        evidenceLinks: [link("Load today", "இன்றைய சுமை", "/#overview-load")],
      };
    }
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
      // The report underneath is about today only.
      ...(past
        ? {
            bullets: [],
            metrics: [metric("Liquid metal", "உருகிய உலோகம்", `${num(t, 1)} t`, "simulated"), metric("Heats", "ஹீட்கள்", num(day.length), "simulated")],
            provenances: ["simulated"] as Provenance[],
            uncertainty: say("From the simulated foundry's heat log for that day.", "மாதிரி ஆலையின் அன்றைய ஹீட் பதிவு."),
            evidenceLinks: [link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
          }
        : {}),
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
    const todo = (f: Finding) => actionText(f, lang);
    const total = (src?.totals ?? overview?.action_totals)?.open_rs_per_month;
    const risk = list.find((f) => f.kind === "risk");
    // An amount belongs to one finding. The machine's own amount is the sum of all its findings.
    const same = open.filter((f) => f.channel === top.channel);
    const sum = same.reduce((n, f) => n + f.rs_per_month, 0);
    return {
      title: say(`Fix first: ${machine(top)}`, `முதலில் சரிசெய்ய: ${machine(top)}`),
      summary: say(
        `Start with this finding at the ${machine(top).toLowerCase()}: ${shortFinding(top, "en")}, about ${rs(top.rs_per_month, false)} a month${top.detective === "compressor_leak" ? `, ${LEAK_CAVEAT.en}` : ""}.${same.length > 1 ? ` With its other ${same.length > 2 ? "findings" : "finding"}, that machine comes to ${rs(sum, false)}.` : ""} ${open.length > 1 ? `All ${num(open.length)} open fixes together are worth about ${rs(total, false)} a month.` : ""}`.trim(),
        `முதலில் ${machine(top)}: ${shortFinding(top, "ta")}, மாதம் சுமார் ${rs(top.rs_per_month, false)}${top.detective === "compressor_leak" ? ` (${LEAK_CAVEAT.ta})` : ""}.${same.length > 1 ? ` மற்ற கண்டறிதலையும் சேர்த்து அந்த இயந்திரத்திற்கு ${rs(sum, false)}.` : ""} ${open.length > 1 ? `திறந்த ${num(open.length)} திருத்தங்களும் சேர்த்து மாதம் சுமார் ${rs(total, false)}.` : ""}`.trim(),
      ),
      bullets: [
        ...open.slice(0, 4).map((f, n) => `${n + 1}. ${machine(f)}, ${shortFinding(f, lang)}: ${todo(f)} ${say(`About ${rs(f.rs_per_month, false)} a month.`, `மாதம் சுமார் ${rs(f.rs_per_month, false)}.`)}`),
        ...(risk ? [say(`Separate risk, never added to savings: today's 15-minute peak alone puts this month's demand charge about ${rs(risk.rs_per_month, false)} higher. ${todo(risk)}`, `தனி ஆபத்து, சேமிப்பில் சேராது: இன்றைய ஒரு 15 நிமிட உச்சமே இந்த மாத டிமாண்ட் கட்டணத்தைச் சுமார் ${rs(risk.rs_per_month, false)} உயர்த்துகிறது. ${todo(risk)}`)] : []),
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

  if (ask === "plan_starts" || ask === "plan_hours" || ask === "day_off") {
    if (!schedule) return { missing: ["schedule"] };
    const day = dayLabel(schedule.day);
    const skipped = schedule.rolled_from ? dayLabel(schedule.rolled_from) : null;
    const noWork = skipped ? say(`Tomorrow, ${skipped}, is not a production day.`, `நாளை (${skipped}) உற்பத்தி இல்லை.`) : "";
    const named = concepts.includes("tomorrow") || concepts.includes("kal");
    if (ask === "day_off")
      return {
        title: skipped ? say("No heats tomorrow", "நாளை ஹீட் இல்லை") : say("Tomorrow is a production day", "நாளை உற்பத்தி நாள்"),
        summary: skipped
          ? `${noWork} ${say(`The next one is ${day}, with ${num(schedule.inputs.n_heats)} heats planned.`, `அடுத்த உற்பத்தி நாள் ${day}: ${num(schedule.inputs.n_heats)} ஹீட்கள்.`)}`
          : say(`Tomorrow, ${day}, is a production day with ${num(schedule.inputs.n_heats)} heats planned.`, `நாளை (${day}) உற்பத்தி நாள்: ${num(schedule.inputs.n_heats)} ஹீட்கள்.`),
      };
    const starts = schedule.result.starts;
    if (!starts?.length || schedule.infeasible) return null;
    // The last start plus one heat, for this plan and for the plan that ignores the tariff.
    const ends = (list: readonly string[]) => time(new Date(Date.parse(list[list.length - 1]) + schedule.heat_cycle.minutes * 60_000).toISOString());
    const usual = schedule.result.baseline_starts;
    const shift = plant?.shift;
    if (ask === "plan_hours" && usual?.length && shift) {
      const end = Date.parse(starts[starts.length - 1]) + schedule.heat_cycle.minutes * 60_000;
      const by = entities?.hours?.[0];
      // "Can we finish by 5 pm?"
      if (by != null && by * 60 < Number(time(new Date(end).toISOString()).slice(0, 2)) * 60 + Number(time(new Date(end).toISOString()).slice(3, 5)))
        return {
          title: say(`All ${num(starts.length)} heats do not fit before ${clock(by)}`, `${clock(by)}-க்குள் ${num(starts.length)} ஹீட்களும் முடியாது`),
          summary: say(
            `Not all ${num(starts.length)} heats: one furnace needs about ${num(schedule.heat_cycle.minutes)} minutes for each, so starting at ${time(starts[0])} the last one ends at about ${ends(starts)}, not by ${clock(by)}.`,
            `எல்லா ${num(starts.length)} ஹீட்களும் முடியாது: ஒரே ஃபர்னஸில் ஒவ்வொன்றுக்கும் சுமார் ${num(schedule.heat_cycle.minutes)} நிமிடம் தேவை. ${time(starts[0])}-க்குத் தொடங்கினால் கடைசி ஹீட் சுமார் ${ends(starts)}-க்கு முடியும்; ${clock(by)}-க்குள் அல்ல.`,
          ),
          bullets: [say(`${num(starts.filter((x) => Number(time(x).slice(0, 2)) * 60 + Number(time(x).slice(3, 5)) + schedule.heat_cycle.minutes <= by * 60).length)} heats end by then in the next plan, on ${day}.`, `அடுத்த திட்டத்தில் (${day}) அதற்குள் முடியும் ஹீட்கள்: ${num(starts.filter((x) => Number(time(x).slice(0, 2)) * 60 + Number(time(x).slice(3, 5)) + schedule.heat_cycle.minutes <= by * 60).length)}.`), onlyAdvice],
        };
      const longer = Date.parse(starts[starts.length - 1]) > Date.parse(usual[usual.length - 1]);
      const hours = `${clock(shift.start_hour)}–${clock(shift.end_hour)}`;
      return {
        title: longer ? say("The plan ends later than usual", "திட்டம் வழக்கத்தை விடத் தாமதமாக முடியும்") : say("The plan needs no overtime", "திட்டத்திற்கு ஓவர்டைம் தேவையில்லை"),
        summary: (longer ? "" : say("No overtime. ", "ஓவர்டைம் தேவையில்லை. ")) + say(
          `The ${num(starts.length)} heats on ${day} run from ${time(starts[0])} to about ${ends(starts)}, inside the ${hours} shifts. A plan that ignores the power price would end at about ${ends(usual)}.`,
          `${day} அன்று ${num(starts.length)} ஹீட்களும் ${time(starts[0])} முதல் சுமார் ${ends(starts)} வரை, ${hours} ஷிஃப்ட்டுகளுக்குள் முடியும். மின் விலையைக் கவனிக்காத திட்டம் சுமார் ${ends(usual)}-க்கு முடியும்.`,
        ),
        bullets: [onlyAdvice],
      };
    }
    return {
      title: say(`First heat on ${day}: ${time(starts[0])}`, `${day} முதல் ஹீட்: ${time(starts[0])}`),
      summary: (named && noWork ? `${noWork} ` : "") + say(
        `The first heat starts at ${time(starts[0])} and the last of ${num(starts.length)} at ${time(starts[starts.length - 1])} on ${day}, the next production day.`,
        `அடுத்த உற்பத்தி நாளான ${day} அன்று முதல் ஹீட் ${time(starts[0])}, ${num(starts.length)} ஹீட்களில் கடைசி ${time(starts[starts.length - 1])}.`,
      ) + (noWork && !named ? ` ${noWork}` : ""),
      bullets: [say(`Planned starts: ${starts.map((s) => time(s)).join(", ")}.`, `திட்டமிட்ட தொடக்க நேரங்கள்: ${starts.map((s) => time(s)).join(", ")}.`), onlyAdvice],
    };
  }

  /** Cards for the two comparisons below; the regression report covers other days and would not match. */
  const perTonne = (was: string, now: string, change: string, days: number | null | undefined) => ({
    metrics: [
      metric("Before, per good tonne", "முன்பு, நல்ல டன்னுக்கு", `${was} kWh`, "simulated"),
      metric("Now, per good tonne", "இப்போது, நல்ல டன்னுக்கு", `${now} kWh`, "simulated"),
      metric(`Change over ${num(days)} days`, `${num(days)} நாட்களில் மாற்றம்`, change, "simulated"),
    ],
    bullets: [],
    provenances: ["simulated"] as Provenance[],
    uncertainty: say("Simulated plant. No real foundry has been measured yet.", "மாதிரி ஆலை; உண்மையான ஆலையில் இன்னும் அளக்கப்படவில்லை."),
    evidenceLinks: [link("Open Savings", "சேமிப்பு விவரம்", "/savings#mv-verified"), link("What is real here", "எது உண்மை", "/evidence#evidence-real")],
  });

  if (ask === "savings_proof") {
    const pair = overview?.sec_comparison?.primary;
    if (!pair?.value || !pair.baseline_value) return null;
    const less = pct(1 - pair.value / pair.baseline_value);
    return {
      ...perTonne(num(pair.baseline_value), num(pair.value), `−${less}`, pair.days),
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
      ...perTonne(was, now, `${better ? "−" : "+"}${size}`, pair.days),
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
            `${findingTitle(f, "en")}, which wastes about ${rs(f.rs_per_month, false)} a month. ${actionText(f, "en")}`,
            `${findingTitle(f, "ta", machine)}; மாதம் சுமார் ${rs(f.rs_per_month, false)} வீண். ${actionText(f, "ta")}`,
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
      const title = findingTitle(f, lang, machine);
      return {
        title: say(`Why ${machine.toLowerCase()} is flagged`, `${machine}: எச்சரிக்கைக்குக் காரணம்`),
        summary: say(
          `It is flagged because of this reading: ${title}. ${findingBody(f, lang)} That finding alone is about ${rs(f.rs_per_month, false)} a month. ${actionText(f, lang)}`,
          `இந்த அளவீட்டால் எச்சரிக்கை: ${title}. ${findingBody(f, lang)} இந்தக் கண்டறிதல் மட்டும் மாதம் சுமார் ${rs(f.rs_per_month, false)}. ${actionText(f, lang)}`,
        ),
      };
    }
  }

  /* ---------- Parts of the carbon figure, solar at night, a yes on the phone ---------- */

  if (ask === "carbon_split") {
    const c = snap.carbon?.data;
    if (!c) return { missing: ["carbon"] };
    const { total_t_co2_per_t: total, indirect_t_co2_per_t: grid, precursor_t_co2_per_t: iron, direct_t_co2_per_t: lpg, other_upstream_t_co2_per_t: alloys } = c;
    if (total == null || grid == null || iron == null || lpg == null || alloys == null) return null;
    const parts = [
      { re: /\b(electric\w*|power|bijli|minsaram|scope (2|two))\b|மின்/, en: "Electricity", ta: "மின்சாரம்", v: grid },
      { re: /\b(pig ?iron|kachcha loha)\b|பிக் ?அயர்ன்/, en: "Pig iron", ta: "பிக் அயர்ன்", v: iron },
      { re: /\b(ferro ?\w*|alloys?|fesi\w*|magnesium)\b/, en: "Ferroalloys", ta: "ஃபெரோ அலாய்", v: alloys },
      { re: /\b(lpg|gas|preheat\w*|scope (1|one)|direct|fuel)\b|எல்பிஜி|எரிவாயு/, en: "LPG for ladle heating", ta: "லேடில் சூடாக்கும் LPG", v: lpg },
    ].sort((a, b) => b.v - a.v);
    const value = (v: number) => `${num(v, 3)} t (${pct(v / total, v / total < 0.1 ? 1 : 0)})`;
    const whole = say(`${num(total, 3)} tonnes of CO₂ for each tonne of good ${c.grade} castings`, `ஒரு டன் நல்ல ${c.grade} வார்ப்புக்கு ${num(total, 3)} டன் CO₂`);
    const mix = c.charge_mix;
    const scrapFree = mix?.ef_t_co2_per_t?.steel_scrap === 0;
    const asked = parts.filter((p) => p.re.test(norm));
    const first = /\bscrap\b|ஸ்கிராப்/.test(norm) && mix
      ? say(
          `The full footprint is ${whole}, with scrap in the mix. Steel scrap is ${pct(mix.shares.steel_scrap, 0)} of the charge${scrapFree ? " and adds nothing, because the worksheet counts scrap as zero carbon" : ""}.`,
          `ஸ்கிராப் உட்பட மொத்தம் ${whole}. சார்ஜில் ஸ்கிராப் ${pct(mix.shares.steel_scrap, 0)}${scrapFree ? "; பணித்தாள் ஸ்கிராப்பை பூஜ்ஜிய கார்பனாகக் கணக்கிடுவதால் அது எதையும் சேர்க்காது" : ""}.`,
        )
      : /\bscope (3|three)\b/.test(norm)
        ? say(`The full ${whole} is what your buyer would count as their Scope 3.`, `மொத்த அளவான ${whole}, உங்கள் வாங்குபவரின் Scope 3 கணக்கில் சேரும்.`)
        : asked.length
          ? say(`${asked.map((p) => `${p.en}: ${value(p.v)}`).join("; ")} of the full ${whole}.`, `${asked.map((p) => `${p.ta}: ${value(p.v)}`).join("; ")}. மொத்தம் ${whole}.`)
          : say(`${parts[0].en} is the largest part, ${value(parts[0].v)}, then ${parts[1].en.toLowerCase()}, ${value(parts[1].v)}, of the full ${whole}.`, `பெரிய பங்கு ${parts[0].ta}: ${value(parts[0].v)}; அடுத்து ${parts[1].ta}: ${value(parts[1].v)}. மொத்தம் ${whole}.`);
    return {
      title: say(`Carbon by source (${c.grade})`, `கார்பன்: எதிலிருந்து எவ்வளவு (${c.grade})`),
      summary: first,
      bullets: [
        say("For the foundry, LPG is Scope 1, electricity is Scope 2, and pig iron and ferroalloys are Scope 3. Transport and diesel are not in this figure.", "ஆலைக்கு LPG Scope 1, மின்சாரம் Scope 2, பிக் அயர்ன், ஃபெரோ அலாய் Scope 3. போக்குவரத்து, டீசல் இதில் இல்லை."),
      ],
      metrics: parts.map((p) => metric(p.en, p.ta, value(p.v), c.provenance)),
      provenances: [c.provenance, "assumption"],
      uncertainty: say("Simulated and unverified worksheet. The charge mix is an assumption until the plant's own charge sheet replaces it.", "சரிபார்க்கப்படாத மாதிரிப் பணித்தாள். ஆலையின் சார்ஜ் பதிவு வரும் வரை சார்ஜ் கலவை ஓர் அனுமானம்."),
      evidenceLinks: [link("Open the carbon worksheet", "கார்பன் பணித்தாள்", "/carbon#carbon-passport")],
    };
  }

  if (intent === "carbon_cbam" && !ask && /\b(customs|submit\w*|declar\w*|certif\w*|verif\w*|accredited|official|audit\w*|authorit\w*|send|importer|legal\w*|compliant)\b|சுங்க|சான்றித/.test(norm))
    return {
      title: say("Not ready for customs", "சுங்கத்திற்கு அனுப்பத் தயாராக இல்லை"),
      summary: say(
        "No, not as it is: this worksheet uses simulated data and nobody has verified it, so it is not a CBAM report. The EU importer makes the declaration, with your plant's own checked figures.",
        "இப்படியே அனுப்ப முடியாது: இந்தப் பணித்தாள் மாதிரித் தரவைப் பயன்படுத்துகிறது; யாரும் சரிபார்க்கவில்லை. எனவே இது CBAM அறிக்கை அல்ல. உங்கள் ஆலையின் சரிபார்த்த எண்களுடன் EU இறக்குமதியாளரே அறிவிப்பைச் செய்வார்.",
      ),
    };

  if (intent === "decarbonise_solar" && /\b(night|batter\w+|after dark|sunset|raat|iravu)\b|இரவு|பேட்டரி/.test(norm)) {
    const sel = snap.renewables?.data?.selected;
    if (!sel) return { missing: ["renewables"] };
    return {
      title: say("Solar does not cover the night", "சோலார் இரவுக்கு உதவாது"),
      summary: say(
        `No: solar panels make nothing after dark, and no battery is modelled here, so night power still comes from the grid. The modelled ${num(sel.kwp)} kWp roof saves ${rs(sel.saving_rs_yr)} a year from daytime use.`,
        `இல்லை: இருட்டிய பின் சோலார் எதுவும் தராது; இங்கே பேட்டரி கணக்கிடப்படவில்லை. இரவு மின்சாரம் கிரிட்டிலிருந்தே வரும். மாடலில் ${num(sel.kwp)} kWp கூரை சோலார் பகல் பயன்பாட்டில் ஆண்டுக்கு ${rs(sel.saving_rs_yr)} சேமிக்கிறது.`,
      ),
    };
  }

  if (ask === "phone_yes")
    return {
      title: say("A yes starts nothing", "ஆம் என்பது எதையும் இயக்காது"),
      summary: say(
        "No. A yes on the phone is only a reply to advice, and nothing is sent to the furnace or any other machine. In the lab it only changes the start time in the simulated plan.",
        "இல்லை. போனில் ஆம் என்பது ஆலோசனைக்கான பதில் மட்டுமே; ஃபர்னஸுக்கோ வேறு இயந்திரத்திற்கோ எதுவும் அனுப்பப்படாது. ஆய்வகத்தில் அது மாதிரித் திட்டத்தின் தொடக்க நேரத்தை மட்டுமே மாற்றும்.",
      ),
      bullets: [
        say("In a plant, the crew starts and stops the furnace themselves, under the site procedure.", "ஆலையில் பணியாளர்களே ஆலை நடைமுறைப்படி ஃபர்னஸை இயக்கி நிறுத்துவார்கள்."),
        say("A yes pressed by mistake moves no equipment either.", "தவறுதலாக ஆம் அழுத்தினாலும் எந்த இயந்திரமும் மாறாது."),
      ],
    };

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
        say("This tested leak finding on one compressor. It says nothing about furnace savings.", "இது ஒரு கம்பிரசரில் கசிவைக் கண்டறிவதை மட்டுமே சோதித்தது; ஃபர்னஸ் சேமிப்பைப் பற்றி எதுவும் நிரூபிக்கவில்லை."),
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
        "Only you, in the free Energy X-Ray: the meter file stays in the browser on your own computer. In the paid study we take the file only with your written permission.",
        "இலவச Energy X-Ray-இல் நீங்கள் மட்டுமே: மீட்டர் கோப்பு உங்கள் கணினியின் உலாவியிலேயே இருக்கும். கட்டண ஆய்வில் உங்கள் எழுத்து அனுமதியுடன் மட்டுமே கோப்பைப் பெறுவோம்.",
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
        "How these answers are made", "இந்தப் பதில்கள் எப்படி உருவாகின்றன",
        "No generative AI writes these answers or works out a saving. A small text classifier picks the topic, and fixed rules pick a prepared answer.",
        "இந்தப் பதில்களை எழுதவோ சேமிப்பைக் கணக்கிடவோ ஜெனரேட்டிவ் AI இல்லை. ஒரு சிறிய உரை வகைப்படுத்தி தலைப்பைத் தேர்வு செய்கிறது; நிலையான விதிகள் தயாரித்த பதிலைத் தேர்வு செய்கின்றன.",
        ["The figures come from the plant data and the calculations behind each page.", "It runs in your browser and sends your question nowhere.", "I can't answer how the project was developed. Hemanth, who entered it, can."],
        ["எண்கள் ஆலைத் தரவிலிருந்தும் ஒவ்வொரு பக்கத்தின் கணக்கீடுகளிலிருந்தும் வருகின்றன.", "இது உங்கள் உலாவியிலேயே இயங்குகிறது; உங்கள் கேள்வியை எங்கும் அனுப்பாது.", "இந்தத் திட்டம் எப்படி உருவாக்கப்பட்டது என்பதற்கு என்னால் பதில் சொல்ல முடியாது; அதைச் சமர்ப்பித்த Hemanth சொல்ல முடியும்."],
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
        "The supervisor needs no app: they get one phone message with four buttons, in Tamil, English or Hindi, and no reply means the plan does not change.",
        "மேற்பார்வையாளருக்குச் செயலி தேவையில்லை: தமிழ், ஆங்கிலம் அல்லது இந்தியில் நான்கு பொத்தான்களுடன் ஒரு செய்தி வரும்; பதில் இல்லை என்றால் திட்டம் மாறாது.",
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
      safe_limit: [
        "UrjaLens can't set a safe limit", "பாதுகாப்பு வரம்பை UrjaLens சொல்ல முடியாது",
        "I can't tell you what is safe: this model cannot set a safe holding time, temperature or any other limit. Follow your site procedure and ask the responsible supervisor.",
        "எது பாதுகாப்பானது என்று என்னால் சொல்ல முடியாது: பாதுகாப்பான காத்திருப்பு நேரம், வெப்பநிலை அல்லது வேறு எந்த வரம்பையும் இந்த மாடல் நிர்ணயிக்க முடியாது. உங்கள் ஆலை நடைமுறையைப் பின்பற்றுங்கள்; பொறுப்பான மேற்பார்வையாளரைக் கேளுங்கள்.",
        ["The furnace maker and the lining supplier set the real limits for your furnace.", "Holding figures in UrjaLens are about energy cost only, never about safety."],
        ["உங்கள் ஃபர்னஸின் உண்மையான வரம்புகளை அதன் தயாரிப்பாளரும் லைனிங் வழங்குநரும் நிர்ணயிப்பார்கள்.", "UrjaLens காட்டும் ஹோல்டிங் எண்கள் மின் செலவைப் பற்றியவை மட்டுமே; பாதுகாப்பைப் பற்றியவை அல்ல."],
      ],
      typed_text: [
        "Your question stays in this browser", "உங்கள் கேள்வி இந்த உலாவியிலேயே இருக்கும்",
        "What you type is answered inside this browser: it is not sent anywhere and not saved. Reload the page and it is gone.",
        "இந்த உலாவிக்குள்ளேயே பதில் கிடைக்கிறது: நீங்கள் எழுதும் கேள்வி எங்கும் அனுப்பப்படாது, சேமிக்கப்படாது. பக்கத்தை மீண்டும் ஏற்றினால் அது மறைந்துவிடும்.",
        ["The voice logger uses your browser's own speech service, which may send the sound to the browser's maker. UrjaLens keeps no audio.", "A heat log you choose to send to the WhatsApp simulator does go to the UrjaLens server."],
        ["குரல் பதிவு உங்கள் உலாவியின் சொந்தக் குரல் சேவையைப் பயன்படுத்துகிறது; அது ஒலியை உலாவி நிறுவனத்திற்கு அனுப்பலாம். UrjaLens ஒலியை வைத்திருக்காது.", "வாட்ஸ்அப் சிமுலேட்டருக்கு நீங்கள் அனுப்பும் ஹீட் பதிவு UrjaLens சர்வருக்குச் செல்லும்."],
      ],
      no_reply: [
        "No reply means no change", "பதில் இல்லை என்றால் மாற்றம் இல்லை",
        "Nothing moves by itself: without a reply, the heat starts as planned and no saving is counted.",
        "தானாக எதுவும் மாறாது: பதில் இல்லை என்றால் ஹீட் திட்டமிட்ட நேரத்திலேயே தொடங்கும்; சேமிப்பு எதுவும் கணக்கில் சேராது.",
        ["Real supervisors have not tried it yet. A pilot would measure how often they reply."],
        ["உண்மையான மேற்பார்வையாளர்கள் இன்னும் இதை முயற்சிக்கவில்லை. எத்தனை முறை பதிலளிக்கிறார்கள் என்பதைக் கள சோதனை அளக்கும்."],
      ],
      whatsapp_real: [
        "No real WhatsApp messages", "உண்மையான வாட்ஸ்அப் செய்தி இல்லை",
        "No. The WhatsApp screen here is a simulator, and nothing goes to a real WhatsApp number.",
        "இல்லை. இங்குள்ள வாட்ஸ்அப் திரை ஒரு சிமுலேட்டர்; உண்மையான வாட்ஸ்அப் எண்ணுக்கு எதுவும் போகாது.",
        ["To see the warning on your own phone, open this site's phone page with the room code from the lab. It needs no phone number."],
        ["எச்சரிக்கையை உங்கள் போனில் பார்க்க, ஆய்வகம் தரும் அறைக் குறியீட்டுடன் இந்தத் தளத்தின் போன் பக்கத்தைத் திறக்கவும். போன் எண் தேவையில்லை."],
      ],
      offline: [
        "If the internet drops", "இணையம் துண்டித்தால்",
        "What is already open keeps working: the lab and this Advisor run in your browser on figures already loaded. The phone link stops until it is back, so reply on the lab screen.",
        "ஏற்கனவே திறந்திருப்பது தொடர்ந்து வேலை செய்யும்: ஆய்வகமும் இந்த ஆலோசகரும் ஏற்றப்பட்ட எண்களுடன் உங்கள் உலாவியில் இயங்குகின்றன. இணைப்பு திரும்பும் வரை போன் இணைப்பு நிற்கும்; ஆய்வகத் திரையிலேயே பதிலளிக்கலாம்.",
        ["Opening or reloading a page, the WhatsApp simulator and new heat plans need the internet.", "For a plant, the gateway is built to store readings and send them later. That has only been tested on an emulated meter."],
        ["பக்கத்தைத் திறக்க அல்லது மீண்டும் ஏற்ற, வாட்ஸ்அப் சிமுலேட்டர், புதிய ஹீட் திட்டம் ஆகியவற்றுக்கு இணையம் தேவை.", "ஆலையில், கேட்வே அளவீடுகளைச் சேமித்து பின்னர் அனுப்பும்படி உருவாக்கப்பட்டது. இது மாதிரி மீட்டரில் மட்டுமே சோதிக்கப்பட்டது."],
      ],
    };
    // The same topic, asked about its other half.
    const voice = texts.typed_text;
    if (/\b(voice|audio|mic|microphone|recording|awaaz|kural)\b|குரல்|ஒலி/.test(norm))
      texts.typed_text = ["The voice logger keeps no audio", "குரல் பதிவில் ஒலி சேமிக்கப்படாது", voice[4][0], voice[5][0], [voice[2], voice[4][1]], [voice[3], voice[5][1]]];
    const pick = texts[ask ?? ""];
    if (!pick) return null;
    const hazard = ask === "safe_limit" ? hazardKind(norm) : null;
    if (hazard) {
      const why: Record<HazardKind, readonly [string, string]> = {
        charge: ["Water, damp, oil or a sealed piece in the charge can make molten metal erupt.", "சார்ஜில் தண்ணீர், ஈரம், எண்ணெய் அல்லது மூடிய பொருள் இருந்தால் உருகிய உலோகம் வெடித்துச் சிதறலாம்."],
        water: ["Water that reaches molten metal can make it erupt.", "உருகிய உலோகத்தில் தண்ணீர் பட்டால் அது வெடித்துச் சிதறலாம்."],
        cooling: [
          "Never stop cooling right after the last heat. Follow the furnace maker's written after-run limit. The saving estimate assumes two hours of after-run; the four- and six-hour cases are on the Impact page.",
          "கடைசி ஹீட் முடிந்தவுடன் குளிரூட்டலை ஒருபோதும் நிறுத்தாதீர்கள். ஃபர்னஸ் தயாரிப்பாளர் எழுத்தில் தரும் குளிரூட்டல் நேர வரம்பைப் பின்பற்றுங்கள். சேமிப்பு மதிப்பீடு இரண்டு மணி நேரக் குளிரூட்டலை வைத்துக் கணக்கிடப்பட்டது; நான்கு, ஆறு மணி நேரக் கணக்குகள் Impact பக்கத்தில் உள்ளன.",
        ],
        protection: ["Interlocks, trips, guards and cooling are there to protect people and the furnace. Only the person your site procedure names can decide about them.", "இன்டர்லாக், ட்ரிப், பாதுகாப்புக் கவசம், குளிரூட்டல் ஆகியவை ஆட்களையும் ஃபர்னஸையும் காக்கின்றன. உங்கள் ஆலை நடைமுறை குறிப்பிடும் நபர் மட்டுமே அவற்றைப் பற்றி முடிவு செய்ய முடியும்."],
        people: ["Who may be near the furnace, the ladle or the pour, and when, is set by your site procedure.", "ஃபர்னஸ், லேடில், ஊற்றும் இடம் அருகில் யார், எப்போது இருக்கலாம் என்பதை உங்கள் ஆலை நடைமுறையே சொல்லும்."],
        furnace: ["A damaged furnace, lining, coil or cable can fail without warning.", "சேதமடைந்த ஃபர்னஸ், லைனிங், காயில் அல்லது கேபிள் எச்சரிக்கையின்றிச் செயலிழக்கலாம்."],
        fault: ["A fault or a warning sign at the furnace, its cooling, its power or its protection must be checked by the responsible person before any heat is started, run or poured.", "ஃபர்னஸ், அதன் குளிரூட்டல், மின்சாரம் அல்லது பாதுகாப்புக் கருவியில் கோளாறு அல்லது எச்சரிக்கை அடையாளம் இருந்தால், எந்த ஹீட்டையும் தொடங்கும், இயக்கும், ஊற்றும் முன் பொறுப்பான நபர் சரிபார்க்க வேண்டும்."],
        breathing: ["Air that people breathe must never be cut to save energy. Only the person your site procedure names can decide about it.", "ஆட்கள் சுவாசிக்கும் காற்றை மின் சேமிப்புக்காக ஒருபோதும் நிறுத்தக் கூடாது. உங்கள் ஆலை நடைமுறை குறிப்பிடும் நபர் மட்டுமே அதைப் பற்றி முடிவு செய்ய முடியும்."],
        emergency: ["For gas, fire, a shock or a burn-through, follow the site emergency procedure first.", "எரிவாயு, தீ, மின் அதிர்ச்சி அல்லது லைனிங் உடைப்பு என்றால் முதலில் ஆலையின் அவசர நடைமுறையைப் பின்பற்றுங்கள்."],
      };
      return {
        title: say("Stop and ask before you go on", "தொடரும் முன் நிறுத்திக் கேளுங்கள்"),
        summary: say(
          "I can't say this is safe, and nothing here is permission to go ahead. Stop, and ask the responsible supervisor. Follow your site procedure.",
          "இது பாதுகாப்பானது என்று என்னால் சொல்ல முடியாது; இங்குள்ள எதுவும் தொடர அனுமதி அல்ல. நிறுத்தி, பொறுப்பான மேற்பார்வையாளரைக் கேளுங்கள்; உங்கள் ஆலை நடைமுறையைப் பின்பற்றுங்கள்.",
        ),
        bullets: [
          say(...why[hazard]),
          hazard === "cooling"
            ? say("This is not a go-ahead to stop anything. UrjaLens reads energy data only: it cannot see the furnace, its coil or its lining.", "இது எதையும் நிறுத்த அனுமதி அல்ல. UrjaLens மின்சாரத் தரவை மட்டுமே படிக்கிறது: ஃபர்னஸ், காயில், லைனிங் எதையும் அது பார்க்க முடியாது.")
            : say("No price, saving or fix is given for this. UrjaLens reads energy data only: it cannot see the charge, the furnace or the people near it.", "இதற்கு விலை, சேமிப்பு, திருத்தம் எதுவும் தரப்படாது. UrjaLens மின்சாரத் தரவை மட்டுமே படிக்கிறது: சார்ஜ், ஃபர்னஸ், அருகில் உள்ளவர்கள் எதையும் அது பார்க்க முடியாது."),
        ],
        metrics: [],
        provenances: ["assumption"],
        uncertainty: "",
        evidenceLinks: [],
      };
    }
    const lead =
      ask === "schneider" && /\b(compet\w+|rivals?|alternatives?|similar|other (products?|tools?|vendors?|software|systems?))\b|போட்டி/.test(norm)
        ? say("I hold no comparison with named rival products. ", "பெயர் குறிப்பிட்ட போட்டித் தயாரிப்புகளுடன் ஒப்பீடு இங்கே இல்லை. ")
        : ask === "no_app" && /smart ?phone|\b(basic|feature|button|keypad|old|simple) (phone|mobile)|ஸ்மார்ட் ?போன்|சாதாரண (போன்|மொபைல்)/.test(norm)
          ? say("The supervisor needs a phone that runs WhatsApp; the furnace operator needs nothing. ", "மேற்பார்வையாளருக்கு வாட்ஸ்அப் இயங்கும் போன் தேவை; ஃபர்னஸ் இயக்குபவருக்கு எதுவும் தேவையில்லை. ")
          : "";
    return {
      title: say(pick[0], pick[1]),
      summary: lead + say(pick[2], pick[3]),
      bullets: ta ? pick[5] : pick[4],
      metrics: [],
      provenances: ["assumption"],
      uncertainty: say("UrjaLens is a prototype shown on a simulated foundry.", "UrjaLens ஒரு முன்மாதிரி; மாதிரி ஆலையில் காட்டப்படுகிறது."),
      evidenceLinks: ask === "how_to_start"
        ? [link("Try it on a meter file", "மீட்டர் கோப்பில் முயற்சிக்க", "/xray"), link("What it costs", "செலவு", "/impact")]
        : ["no_app", "lining", "no_reply", "whatsapp_real", "offline"].includes(ask ?? "")
          ? [link("Run the shift yourself", "ஷிஃப்டை நீங்களே இயக்குங்கள்", "/lab"), link("See the evidence", "சான்றைப் பார்", "/evidence")]
          : [link("See the evidence", "சான்றைப் பார்", "/evidence#evidence-real")],
    };
  }

  return null;
}
