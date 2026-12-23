/** Exogenous plant conditions shared by both branches: tariff, solar, mould
 * supply and meter availability. None of these depend on furnace decisions. */
import {
  DAY_START_HOUR,
  HORIZON,
  MOULD,
  SOLAR,
  TARIFF,
  type Disruption,
} from "./model.ts";
import { clamp, normal, triangularCdf, triangularInv, unit } from "./rng.ts";

/** Price arrays run past the horizon so look-ahead sums never fall off the end. */
export const PRICE_LEN = HORIZON + 300;

export const hourOf = (m: number) => (((DAY_START_HOUR + m / 60) % 24) + 24) % 24;

/** TNERC HT Tariff I time-of-day multiplier for a sim minute. */
export function bandMult(m: number): number {
  const h = hourOf(m);
  if (h >= 22 || h < 5) return TARIFF.night;
  if ((h >= 6 && h < 10) || (h >= 18 && h < 22)) return TARIFF.peak;
  return TARIFF.normal;
}

export const bandName = (m: number) => {
  const v = bandMult(m);
  return v === TARIFF.peak ? "peak" : v === TARIFF.night ? "night" : "normal";
};

/** Multiplier and Rs/kWh per minute, using only tariff notices issued by `knownAt`. */
export function priceArrays(disruptions: Disruption[], knownAt = Infinity) {
  const mult = new Float64Array(PRICE_LEN);
  const price = new Float64Array(PRICE_LEN);
  const notices = disruptions
    .filter((d) => d.kind === "tariff" && d.at <= knownAt)
    .sort((a, b) => a.at - b.at);
  for (let m = 0; m < PRICE_LEN; m++) {
    let v = bandMult(m);
    const h = hourOf(m);
    for (const n of notices) {
      if (m >= n.at && h >= (n.startHour ?? 18) && h < 22) v = n.magnitude ?? TARIFF.peak;
    }
    mult[m] = v;
    price[m] = v * TARIFF.energyRsPerKwh;
  }
  return { mult, price };
}

export function prefix(a: Float64Array) {
  const p = new Float64Array(a.length + 1);
  for (let i = 0; i < a.length; i++) p[i + 1] = p[i] + a[i];
  return p;
}

/** Sum of a[from..to) through its prefix array, clamped to the array. */
export function rangeSum(pre: Float64Array, from: number, to: number) {
  const n = pre.length - 1;
  const a = clamp(Math.floor(from), 0, n);
  const b = clamp(Math.floor(to), 0, n);
  return b > a ? pre[b] - pre[a] : 0;
}

/** Clear-sky AC output of the rooftop array for a December day, with any cloud dips. */
export function solarKw(m: number, disruptions: Disruption[]) {
  const h = DAY_START_HOUR + m / 60;
  const x = (h - SOLAR.riseHour) / (SOLAR.setHour - SOLAR.riseHour);
  let kw = x > 0 && x < 1 ? SOLAR.kwp * SOLAR.peakAcShare * Math.sin(Math.PI * x) : 0;
  for (const d of disruptions) {
    if (d.kind === "solar_dip" && m >= d.at && m < d.at + (d.durationMin ?? 120))
      kw *= 1 - clamp(d.magnitude ?? 0.7, 0, 1);
  }
  return kw;
}

const repairBounds = (d: Disruption) => {
  const D = Math.max(5, d.durationMin ?? 60);
  return { a: MOULD.repairLow * D, c: D, b: MOULD.repairHigh * D };
};

/** Realised repair time of a mould line stoppage, drawn from the same spread the predictor uses. */
export function repairDuration(seed: number, d: Disruption) {
  const { a, c, b } = repairBounds(d);
  return Math.round(triangularInv(unit(seed, "repair", d.id), a, c, b));
}

/** Remaining-duration sample conditional on the repair still running after `elapsed`. */
export function conditionalRepair(d: Disruption, elapsed: number, u: number) {
  const { a, c, b } = repairBounds(d);
  const fe = triangularCdf(elapsed, a, c, b);
  if (fe >= 1) return elapsed + 1;
  return Math.max(elapsed + 1, triangularInv(fe + u * (1 - fe), a, c, b));
}

/** Union of [start, end) intervals, sorted. */
export function union(intervals: [number, number][]) {
  const s = [...intervals].filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Finish time of a set whose undisturbed finish is `base`, after line stoppages. */
export function readyAfterStops(base: number, stops: [number, number][]) {
  let t = base;
  for (const [a, b] of stops) if (a < t) t += b - a;
  return t;
}

export const baseSetTime = (k: number) =>
  k === 0 ? -30 : MOULD.offsetMin + MOULD.cycleMin * k;

export const setJitter = (seed: number, k: number) =>
  k === 0
    ? 0
    : clamp(
        normal(unit(seed, "jit-a", k), unit(seed, "jit-b", k)) * MOULD.jitterSdMin,
        -6,
        6,
      );

export function lineStops(seed: number, disruptions: Disruption[]) {
  const repairMin: Record<string, number> = {};
  const raw: [number, number][] = [];
  for (const d of disruptions) {
    if (d.kind !== "mould_delay") continue;
    const r = repairDuration(seed, d);
    repairMin[d.id] = r;
    raw.push([d.at, d.at + r]);
  }
  return { stops: union(raw), repairMin };
}

export function mouldReadyTimes(seed: number, stops: [number, number][], count: number) {
  return Array.from({ length: count }, (_, k) =>
    Math.round(readyAfterStops(baseSetTime(k) + setJitter(seed, k), stops)),
  );
}

/** One sample of every line stoppage known at `tau`; the same repair time then holds for all later sets. */
export function sampleStops(
  seed: number,
  disruptions: Disruption[],
  repairMin: Record<string, number>,
  tau: number,
  rand: () => number,
) {
  const known: [number, number][] = [];
  for (const d of disruptions) {
    if (d.kind !== "mould_delay" || d.at > tau) continue;
    const r = repairMin[d.id] ?? repairDuration(seed, d);
    known.push([d.at, d.at + (d.at + r <= tau ? r : conditionalRepair(d, tau - d.at, rand()))]);
  }
  return union(known);
}

/** Finish minute of set k under sampled stoppages. A set already finished is known exactly. */
export function sampleReady(
  k: number,
  stops: [number, number][],
  realised: number[],
  tau: number,
  rand: () => number,
) {
  const jitter = clamp(normal(rand(), rand()) * MOULD.jitterSdMin, -6, 6);
  const real = realised[k];
  if (real != null && real <= tau) return real;
  return Math.max(Math.round(readyAfterStops(baseSetTime(k) + jitter, stops)), tau + 1);
}

/**
 * One forecast of set k's finish time as known at `tau`. With `rand` it is a
 * Monte Carlo sample; without, the conditional median (planning value).
 * Sets already finished are observed exactly. Future stoppages are unknown.
 */
export function forecastReady(
  seed: number,
  k: number,
  disruptions: Disruption[],
  realised: number[],
  repairMin: Record<string, number>,
  tau: number,
  rand?: () => number,
) {
  const real = realised[k];
  if (real != null && real <= tau) return real;
  const jitter = rand ? clamp(normal(rand(), rand()) * MOULD.jitterSdMin, -6, 6) : 0;
  const known: [number, number][] = [];
  for (const d of disruptions) {
    if (d.kind !== "mould_delay" || d.at > tau) continue;
    const r = repairMin[d.id] ?? repairDuration(seed, d);
    const elapsed = tau - d.at;
    const dur =
      d.at + r <= tau ? r : conditionalRepair(d, elapsed, rand ? rand() : 0.5);
    known.push([d.at, d.at + dur]);
  }
  const t = readyAfterStops(baseSetTime(k) + jitter, union(known));
  return Math.max(t, tau + 1);
}

export function meterOk(disruptions: Disruption[], meter: "furnace" | "incomer") {
  const ok = new Uint8Array(HORIZON).fill(1);
  for (const d of disruptions) {
    if (d.kind !== "meter_loss" || (d.meter ?? "furnace") !== meter) continue;
    const end = Math.min(HORIZON, d.at + (d.durationMin ?? 30));
    for (let m = Math.max(0, d.at); m < end; m++) ok[m] = 0;
  }
  return ok;
}

export const inStops = (m: number, stops: [number, number][]) =>
  stops.some(([a, b]) => m >= a && m < b);
