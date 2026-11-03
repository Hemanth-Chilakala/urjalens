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
export const hour = (v: string) => {
  const [h, m] = time(v).split(":").map(Number);
  return h + m / 60;
};
export const duration = (start: string, end: string) =>
  (new Date(end).getTime() - new Date(start).getTime()) / 60000;
