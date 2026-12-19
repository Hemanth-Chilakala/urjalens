import type { ImpactPeriod } from "./types.ts";

export function fmtNum(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(Number(v.toPrecision(12)));
}

export function fmtRs(
  v: number | null | undefined,
  compact = true,
  digits = 0,
): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "−" : "";
  const abs = Math.abs(v);
  if (compact && abs >= 1e7) return `${sign}₹${fmtNum(abs / 1e7, 2)} crore`;
  if (compact && abs >= 1e5) return `${sign}₹${fmtNum(abs / 1e5, 2)} lakh`;
  return `${sign}₹${fmtNum(abs, digits)}`;
}

export function fmtImpactPeriod(period: ImpactPeriod | null | undefined): string {
  switch (period) {
    case "period":
      return "(period)";
    case "month":
      return "/month";
    case "year":
      return "/year";
    default:
      return "";
  }
}

export function fmtRsWithPeriod(
  v: number | null | undefined,
  period: ImpactPeriod | null | undefined,
  compact = true,
  digits = 0,
): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const amount = fmtRs(v, compact, digits);
  if (!period) return amount;
  return period === "period"
    ? `${amount} (period)`
    : `${amount}${fmtImpactPeriod(period)}`;
}

export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${fmtNum(v * 100, digits)}%`;
}

export function fmtSignedPct(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const prefix = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${prefix}${fmtNum(Math.abs(v) * 100, digits)}%`;
}

export function fmtMonths(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v === 0) return "Immediate";
  return `${fmtNum(v, digits)} months`;
}

export function fmtPf(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return fmtNum(v, 3);
}

export function fmtShortDate(isoDay: string): string {
  const m = isoDay.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDay;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

export function fmtMonthLabel(ym: string): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return new Intl.DateTimeFormat("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

export function fmtClock(ts: string): string {
  const m = ts.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : ts;
}

export function fmtTsShort(ts: string): string {
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
  if (!m) return ts;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const day = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(d);
  return `${day} ${m[4]}`;
}

export function fmtHourWindow(startHour: number, endHour: number): string {
  const fmt = (h: number) => {
    const normalized = ((h % 24) + 24) % 24;
    const hh = Math.floor(normalized);
    const mm = Math.round((normalized - hh) * 60);
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  };
  const endLabel = endHour === 24 ? "24:00" : fmt(endHour);
  return `${fmt(startHour)}–${endLabel}`;
}
