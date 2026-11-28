import type { N } from "../api/types";
export const num = (v: N | undefined, digits = 0) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : new Intl.NumberFormat("en-IN", {
        maximumFractionDigits: digits,
        minimumFractionDigits: digits,
      }).format(v);
export const rs = (v: N | undefined, compact = true, digits = 0) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : compact && Math.abs(v) >= 1e7
      ? `₹${num(v / 1e7, 2)} crore`
      : compact && Math.abs(v) >= 1e5
        ? `₹${num(v / 1e5, 1)} lakh`
        : `₹${num(v, digits)}`;
export const pct = (v: N | undefined, digits = 1) =>
  v == null ? "—" : `${num(v * 100, digits)}%`;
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
