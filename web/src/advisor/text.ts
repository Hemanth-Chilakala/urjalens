/** Names, dates and labels shared by the Advisor's answers. */
import type { AdvisorLang, PlantDataSnapshot } from "./types.ts";
import type { Finding, Heat, LeadHeat } from "../api/types.ts";
import { humanise, num, rs, time, uiText } from "../lib/format.ts";

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Format "2026-11-28" or ISO timestamp as "28 Nov". */
export function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const mon = SHORT_MONTHS[Number(m[2]) - 1];
  return mon ? `${Number(m[3])} ${mon}` : iso;
}

/** Format heat as "Heat 2" (EN) or "ஹீட் 2" (TA), never exposing raw IDs like 20261128-02. */
export function fmtHeatLabel(
  heatNo: number | null | undefined,
  heatId?: string | null,
  lang: AdvisorLang = "en",
): string {
  let n: number | null | undefined = null;
  if (heatId) {
    const m = heatId.match(/-(\d{1,2})$/);
    if (m) n = Number(m[1]);
  }
  if (n == null) n = heatNo;
  if (n != null && Number.isFinite(n)) {
    return lang === "ta" ? `ஹீட் ${num(n)}` : `Heat ${num(n)}`;
  }
  return lang === "ta" ? "ஹீட்" : "Heat";
}

/** Format ISO timestamp as "28 Nov, 20:05" (no YYYY-MM-DD). */
export function fmtShortDateTime(iso: string): string {
  return `${fmtShortDate(iso)}, ${time(iso)}`;
}

/** Clean API prose so rupees follow Indian formatting and no raw ISO dates or long heat IDs leak into visible text. */
export function cleanProse(raw: string | null | undefined, lang: AdvisorLang = "en"): string {
  const t = uiText(raw);
  return t
    .replace(/\bAir-leak proxy: about\b/g, lang === "ta" ? "சாத்தியமான காற்று கசிவு:" : "possible air leak,")
    .replace(/\bHeat\s+20\d{6}-(\d{1,2})\b/gi, (_, n) => fmtHeatLabel(Number(n), null, lang))
    .replace(/\b20\d{6}-(\d{1,2})\b/g, (_, n) => fmtHeatLabel(Number(n), null, lang))
    .replace(/\b(20\d{2}-\d{2}-\d{2})\b/g, (iso) => fmtShortDate(iso));
}

export function heatDayIso(h: Heat): string {
  if (h.start && /^\d{4}-\d{2}-\d{2}/.test(h.start)) {
    return h.start.slice(0, 10);
  }
  const m = h.heat_id.match(/^(\d{4})(\d{2})(\d{2})-/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

export function leadHeatDayIso(lead: LeadHeat): string {
  const m = lead.heat_id.match(/^(\d{4})(\d{2})(\d{2})-/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

export function channelDisplayName(
  channel: string,
  plant: PlantDataSnapshot["plant"],
  ov: PlantDataSnapshot["overview"],
  lang: AdvisorLang,
): string {
  const taMap: Record<string, string> = {
    furnace: "இண்டக்ஷன் ஃபர்னஸ்",
    compressor: "ஏர் கம்பிரசர்",
    cooling: "குளிரூட்டும் டவர் & பம்புகள்",
    dust_collector: "தூசி சேகரிப்பான்",
    sand_plant: "மணல் ஆலை & மோல்டிங்",
    fettling: "ஃபெட்லிங் & ஷாட் பிளாஸ்ட்",
    lighting: "விளக்குகள் & மின்விசிறிகள்",
    office: "அலுவலகம் & பிற",
    incomer: "இன்கமர் / APFC",
    incomer_kvar: "பவர் ஃபேக்டர்",
    incomer_kw: "இன்கமர் / டிமாண்ட்",
  };
  if (lang === "ta" && taMap[channel]) return taMap[channel];
  if (channel === "incomer_kvar") return "Power factor";
  const fromHealth = ov?.data?.machine_health.find((m) => m.channel === channel)?.label;
  if (fromHealth) return fromHealth;
  const fromPlant = plant?.data?.channels.find((c) => c.id === channel)?.label;
  if (fromPlant) return fromPlant;
  return humanise(channel);
}

/**
 * What to do about a finding. Never an order to switch or isolate anything: a person who is
 * authorised for the work is asked to check it, under the site's own procedure.
 */
const TODO: Record<string, Record<AdvisorLang, string>> = {
  max_demand: {
    en: "Ask the supervisor to check whether the sand plant and furnace starts can be spaced apart, under the site procedure.",
    ta: "மணல் ஆலை, ஃபர்னஸ் தொடக்கங்களுக்கு இடையே இடைவெளி விட முடியுமா என்று ஆலை நடைமுறைப்படி சரிபார்க்க மேற்பார்வையாளரைக் கேளுங்கள்.",
  },
  compressor_leak: {
    en: "Ask authorised maintenance to look for air leaks and repair them, under the site procedure.",
    ta: "காற்று கசிவைத் தேடி ஆலை நடைமுறைப்படி சரிசெய்ய, அனுமதி பெற்ற பராமரிப்புப் பணியாளரைக் கேளுங்கள்.",
  },
  off_shift_idle: {
    en: "Ask authorised maintenance to check whether it needs to run outside working hours, under the site procedure.",
    ta: "வேலை நேரத்திற்கு வெளியே இது ஓட வேண்டுமா என்று ஆலை நடைமுறைப்படி சரிபார்க்க, அனுமதி பெற்ற பராமரிப்புப் பணியாளரைக் கேளுங்கள்.",
  },
  furnace_holding: {
    en: "Ask the supervisor to confirm the moulds are ready before the next heat.",
    ta: "அடுத்த ஹீட்டுக்கு முன் மோல்டுகள் தயாரா என்று உறுதிசெய்ய மேற்பார்வையாளரைக் கேளுங்கள்.",
  },
  cooling_after_run: {
    en: "Ask authorised maintenance to check how long cooling must run after a heat, against the furnace maker's requirement and the site procedure.",
    ta: "ஹீட்டுக்குப் பின் குளிரூட்டல் எவ்வளவு நேரம் ஓட வேண்டும் என்பதை, ஃபர்னஸ் தயாரிப்பாளரின் தேவை, ஆலை நடைமுறை ஆகியவற்றுடன் சரிபார்க்க அனுமதி பெற்ற பராமரிப்புப் பணியாளரைக் கேளுங்கள்.",
  },
  power_factor: {
    en: "Ask an authorised electrician to check the power factor panel, under the site procedure.",
    ta: "பவர் ஃபேக்டர் பேனலை ஆலை நடைமுறைப்படி சரிபார்க்க, அனுமதி பெற்ற மின்பணியாளரைக் கேளுங்கள்.",
  },
};
export const actionText = (f: Pick<Finding, "detective">, lang: AdvisorLang): string =>
  (TODO[f.detective] ?? {
    en: "Ask authorised maintenance to check it on site, under the site procedure.",
    ta: "ஆலை நடைமுறைப்படி நேரில் சரிபார்க்க, அனுமதி பெற்ற பராமரிப்புப் பணியாளரைக் கேளுங்கள்.",
  })[lang];

/** Said first wherever the air-leak amount appears: it is a proxy from power readings, not a measured leak. */
export const LEAK_CAVEAT = {
  en: "an estimate from electricity use, not proven: inspect first",
  ta: "மின்சாரப் பயன்பாட்டிலிருந்து ஒரு மதிப்பீடு மட்டுமே, நிரூபிக்கப்படவில்லை: முதலில் ஆய்வு செய்யுங்கள்",
} as const;

/** The finding's title. The engine writes it in English, so the Tamil one is built from the same figures. */
export function findingTitle(f: Finding, lang: AdvisorLang, machine = ""): string {
  if (lang === "ta") {
    const p = f.params as Record<string, unknown>;
    const n = (key: string, digits = 0) => (typeof p?.[key] === "number" ? num(p[key] as number, digits) : null);
    const from = typeof p?.start === "string" && typeof p?.end === "string" ? `${time(p.start)}–${time(p.end)}` : null;
    const text =
      f.detective === "max_demand" && n("max_kva") ? `15 நிமிட டிமாண்ட் ${n("max_kva")} kVA-ஐ எட்டியது`
      : f.detective === "compressor_leak" && n("leak_pct") ? `கம்பிரசர் சுமையில் சுமார் ${n("leak_pct")}% காற்று கசிவாக இருக்கலாம்`
      : f.detective === "off_shift_idle" && from ? `${machine || "இந்த இயந்திரம்"} உற்பத்தி இல்லாத ${from} நேரத்தில் ஓடியது`
      : f.detective === "furnace_holding" && n("max_hold_min") ? `ஃபர்னஸ் ஹோல்டிங் ${n("max_hold_min")} நிமிடத்தை எட்டியது`
      : f.detective === "cooling_after_run" && n("hours_run") ? `கடைசி ஹீட்டுக்குப் பின் குளிரூட்டல் ${n("hours_run", 1)} மணி நேரம் ஓடியது`
      : f.detective === "power_factor" && n("day_pf") ? `பவர் ஃபேக்டர் ${n("day_pf", 2)} ஆகக் குறைந்தது`
      : null;
    if (text) return text;
  }
  return cleanProse(f.title, lang);
}

/** The finding's reading, without the engine's own action line. */
export function findingBody(f: Finding, lang: AdvisorLang): string {
  const p = f.params as Record<string, unknown>;
  // One 15-minute block sets the month's demand charge: it does not need to happen again.
  if (f.kind === "risk")
    return lang === "ta"
      ? `ஒரு 15 நிமிட உச்சமே போதும்: இந்த மாத டிமாண்ட் கட்டணம் சுமார் ${rs(f.rs_per_month, false)} கூடுகிறது.`
      : `One 15-minute block is enough: it puts this month's demand charge about ${rs(f.rs_per_month, false)} higher.`;
  if (lang === "ta" && typeof p?.kw === "number" && typeof p?.hours === "number")
    return `${num(p.kw)} kW, ${num(p.hours, 1)} மணி நேரம்${typeof p.rs_per_day === "number" ? `; அன்று ${rs(p.rs_per_day, false)}` : ""}.`;
  const action = typeof p?.action === "string" ? p.action : "";
  const body = (action ? (f.body ?? "").replace(action, "") : (f.body ?? "")).replace(/[\s·]+$/, "");
  return body ? `${cleanProse(body, lang).replace(/\.$/, "")}.` : "";
}

/* ---------- Months ---------- */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTHS_TA = ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"];
const FULL_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
export const monthLabel = (ym: string, lang: AdvisorLang) => {
  const i = Number(ym.slice(5, 7)) - 1;
  const en = FULL_MONTHS[i];
  return lang === "ta" ? `${MONTHS_TA[i]} ${ym.slice(0, 4)}` : `${en[0].toUpperCase()}${en.slice(1)} ${ym.slice(0, 4)}`;
};

/** "In September", "last month", "கடந்த மாதம்": the month asked about, as YYYY-MM. Null for this month or none. */
export function namedMonth(norm: string, todayIso: string | null): string | null {
  if (!todayIso) return null;
  const year = Number(todayIso.slice(0, 4));
  const now = Number(todayIso.slice(5, 7));
  const ym = (m: number) => (m < 1 ? `${year - 1}-${String(m + 12).padStart(2, "0")}` : `${year}-${String(m).padStart(2, "0")}`);
  if (/\b(last|previous|pichle|pichhle|pona|poona) (calendar )?(month|mahine|maasam|masam)\b|கடந்த மாத|போன மாச|முந்தைய மாத/.test(norm)) return ym(now - 1);
  const ta = MONTHS_TA.findIndex((m, i) => i !== 4 && norm.includes(m));
  // "May" is also a verb: only "in may" names the month.
  const en = MONTHS.findIndex((m, k) => new RegExp(m === "may" ? "\\b(in|during|for) may\\b" : `\\b(${m}|${FULL_MONTHS[k]}${m === "sep" ? "|sept" : ""})\\b`).test(norm));
  const i = en >= 0 ? en : ta;
  if (i < 0) return null;
  const m = i + 1;
  const y = /\b(20\d\d)\b/.exec(norm)?.[1];
  const named = `${y ?? (m > now ? year - 1 : year)}-${String(m).padStart(2, "0")}`;
  return named === ym(now) ? null : named;
}
