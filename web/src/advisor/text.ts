/** Names, dates and labels shared by the Advisor's answers. */
import type { AdvisorLang, PlantDataSnapshot } from "./types.ts";
import type { Heat, LeadHeat } from "../api/types.ts";
import { humanise, num, time, uiText } from "../lib/format.ts";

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
