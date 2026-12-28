import type { N } from "../api/types";
export const num = (v: N | undefined, digits = 0) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : new Intl.NumberFormat("en-IN", {
        maximumFractionDigits: digits,
        minimumFractionDigits: digits,
        // 1087.4999999999 (solver float noise) must read 1,088 like the API's 1,087.5.
      }).format(Number(v.toPrecision(12)));
export const rs = (v: N | undefined, compact = true, digits = 0) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : compact && Math.abs(v) >= 1e7
      ? `₹${num(v / 1e7, 2)} crore`
      : compact && Math.abs(v) >= 1e5
        ? `₹${num(v / 1e5, 1)} lakh`
        : `₹${num(v, digits)}`;
export const pct = (v: N | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? "—" : `${num(v * 100, digits)}%`;
/** Signed percentage, e.g. "−13.3%" / "+4.0%". */
export const spct = (v: N | undefined, digits = 1) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : `${Number((Math.abs(v) * 100).toFixed(digits)) === 0 ? "" : v > 0 ? "+" : "−"}${num(Math.abs(v) * 100, digits)}%`;
/** "8.7 months" */
export const months = (v: N | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? "—" : `${num(v, digits)} months`;
/** One rupee style for text that comes from the API: "Rs 1,088" and
 * "Rs 289,476" become "₹1,088" and "₹2,89,476"; any other Western-grouped
 * number of a lakh or more is regrouped the Indian way. */
export const uiText = (v: string | null | undefined) =>
  (v ?? "")
    .replace(/\bRs\.?\s?(?=[-−]?\d)/g, "₹")
    .replace(/\bRs(?=\/)/g, "₹")
    // One 15-minute peak sets the month's demand charge; it need not repeat.
    .replace(/\/month demand-charge risk if repeated/g, " extra demand charge in any month with one peak like this")
    .replace(/\d{1,3}(?:,\d{3}){1,}(?:\.\d+)?/g, (m) => {
      const n = Number(m.replace(/,/g, ""));
      if (!Number.isFinite(n) || n < 1e5) return m;
      const digits = m.includes(".") ? m.split(".")[1].length : 0;
      return num(n, digits);
    });
export const time = (v: string) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(v));
export const date = (v: string) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(v));
/** "28 Nov 2026, 20:05" in IST. */
export const dateTime = (v: string) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(v));
/** "2026-11-30" -> "Mon 30 Nov" (or "Mon 30 Nov 2026"); calendar date, IST. */
export const dayLabel = (v: string, withYear = false) => {
  const d = new Date(`${v.slice(0, 10)}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return v;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.weekday} ${parts.day} ${parts.month}${withYear ? ` ${parts.year}` : ""}`;
};
const dayParts = (v: string) => {
  const d = new Date(`${v.slice(0, 10)}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  return {
    day: d.getUTCDate(),
    month: new Intl.DateTimeFormat("en-GB", {
      month: "short",
      timeZone: "Asia/Kolkata",
    }).format(d),
    key: v.slice(0, 7),
  };
};
/** "2026-11-01","2026-11-28" -> "1–28 Nov"; across months "30 Oct–28 Nov". */
export const dayRange = (first?: string | null, last?: string | null) => {
  const a = first ? dayParts(first) : null;
  const b = last ? dayParts(last) : null;
  if (!a && !b) return "";
  if (!a || !b) {
    const x = (a ?? b)!;
    return `${x.day} ${x.month}`;
  }
  if (first!.slice(0, 10) === last!.slice(0, 10)) return `${b.day} ${b.month}`;
  return a.key === b.key
    ? `${a.day}–${b.day} ${b.month}`
    : `${a.day} ${a.month}–${b.day} ${b.month}`;
};
/** "3 times · 1–28 Nov" / "Once · 28 Nov". */
export const occurrenceLabel = (
  n?: number,
  first?: string | null,
  last?: string | null,
) => {
  if (n == null) return "";
  const range = dayRange(first, last);
  const count = n === 1 ? "Once" : `${num(n)} times`;
  return range ? `${count} · ${range}` : count;
};
/** First letter upper-case only; the rest is rendered exactly as sent. */
export const sentence = (v: string) =>
  v ? v.charAt(0).toUpperCase() + v.slice(1) : v;
const acronyms: Record<string, string> = {
  apfc: "APFC",
  pf: "PF",
  cd: "CD",
  tod: "ToD",
  vfd: "VFD",
  kva: "kVA",
  kw: "kW",
  kwh: "kWh",
  sec: "SEC",
  oa: "OA",
  lpg: "LPG",
  ct: "CT",
};
/** "apfc_failure" -> "APFC failure"; "sunday_compressor" -> "Sunday compressor". */
export const humanise = (key: string) =>
  sentence(
    key
      .split(/[_\s]+/)
      .filter(Boolean)
      .map((w) => acronyms[w.toLowerCase()] ?? w.toLowerCase())
      .join(" "),
  );
export const hour = (v: string) => {
  const [h, m] = time(v).split(":").map(Number);
  return h + m / 60;
};
export const duration = (start: string, end: string) =>
  (new Date(end).getTime() - new Date(start).getTime()) / 60000;
