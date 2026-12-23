/**
 * What waiting does to a hot coreless furnace, and the one heat cycle that the
 * simulator, the forecast and the re-planner all use.
 *
 * An empty hot furnace keeps losing heat through its lining. The next melt has
 * to put that heat back, which costs energy and minutes:
 *
 *   extra kWh = coldKwh x (1 - exp(-idle / tau)),  tau = coldKwh / emptyKw
 *
 * `idle` is every minute the furnace stood empty beyond the normal charging
 * time. The first minute costs emptyKw / 60 and the total can never pass the
 * energy a fully cold lining needs. Both branches of a comparison pay it.
 *
 * Sources and reasons are in docs/WORKBENCH.md. In short:
 *  G = UK Good Practice Guide 50, Efficient melting in coreless induction furnaces (ETSU, 2000).
 *  J = Otto Junker, Saving energy when melting metals in induction furnaces.
 */
import {
  AUX,
  COMPRESSOR,
  FURNACE,
  SHIFT_END,
  TEMP,
  type FurnaceState,
  type ThermalParams,
} from "./model.ts";
import { rangeSum } from "./plant.ts";

/** Values at the meter for a 1.5 t crucible. Chosen before the paired study was re-run. */
export const THERMAL: Record<"low" | "base" | "high", ThermalParams> = {
  /** Engineering estimate: 0.7 x base. Lid shut on the full bath. */
  low: { emptyKw: 35, coldKwh: 60, holdKw: 70 },
  /** Empty: 33 kW/t x 1.5 t (G Fig 11). Cold: 10% of a melt (G p. 9). Hold: lid open (G Fig 11, Table 4) plus standby. */
  base: { emptyKw: 50, coldKwh: 85, holdKw: FURNACE.holdKw },
  /** Lid open while empty (G Table 4); all heat stored in a 100 mm lining (estimate); lid-open hold scaled from 15 t (J). */
  high: { emptyKw: 80, coldKwh: 170, holdKw: 170 },
};

/** Engineering estimate: about when the lining face falls below 800 °C. A site must set its own. */
export const MAX_EMPTY_MIN = 60;

/** Spread of the restart energy around the site's value, used by the forecast only: triangular. */
export const RESTART_SPREAD = { low: 0.7, mode: 1, high: 1.6 } as const;

/** The simulated furnace reports all four conditions. A real site has to confirm each one. */
export const SIMULATED_FURNACE: FurnaceState = {
  hot: true,
  tapped: true,
  liningCleared: true,
  coolingOn: true,
};

export type Readiness = "ready" | "not_ready" | "unknown";

/** Timing advice needs all four conditions confirmed. Anything missing counts as unknown. */
export function readiness(f?: Partial<FurnaceState>): Readiness {
  const v = [f?.hot, f?.tapped, f?.liningCleared, f?.coolingOn];
  if (v.some((x) => x === false)) return "not_ready";
  return v.every((x) => x === true) ? "ready" : "unknown";
}

/** Extra meter kWh the next melt needs after the furnace stood empty for `emptyMin`. */
export function restartKwh(emptyMin: number, p: ThermalParams = THERMAL.base) {
  const idle = Math.max(0, emptyMin - FURNACE.chargeMin);
  if (p.coldKwh <= 0 || p.emptyKw <= 0) return 0;
  return p.coldKwh * (1 - Math.exp((-idle * p.emptyKw) / 60 / p.coldKwh));
}

const KWH_PER_MELT_MIN = FURNACE.meltKw / 60;
const PAUSE = FURNACE.pauseMin / 2;

export interface MeltPlan {
  /** Whole minutes of power-on, pauses included. */
  minutes: number;
  /** Mean power of the last minute, so the melt draws exactly the energy it needs. */
  lastKw: number;
  pause1: number;
  pause2: number;
}

/** Minute-by-minute shape of a melt that needs `kwh`, besides the two charging pauses. */
export function meltPlan(kwh: number): MeltPlan {
  const full = Math.max(1, Math.ceil(kwh / KWH_PER_MELT_MIN - 1e-9));
  const minutes = full + FURNACE.pauseMin;
  return {
    minutes,
    lastKw: (kwh - (full - 1) * KWH_PER_MELT_MIN) * 60,
    pause1: Math.floor(minutes * 0.3),
    pause2: Math.floor(minutes * 0.6),
  };
}

/** Furnace kW in minute `e` of the melt. */
export function meltKwAt(m: MeltPlan, e: number) {
  if ((e >= m.pause1 && e < m.pause1 + PAUSE) || (e >= m.pause2 && e < m.pause2 + PAUSE))
    return FURNACE.pauseKw;
  return e === m.minutes - 1 ? m.lastKw : FURNACE.meltKw;
}

/** Rs for a melt switched on at minute `on`; the same shape as `meltKwAt`, through prefix sums. */
export function meltRs(pre: Float64Array, m: MeltPlan, on: number) {
  const pauses =
    rangeSum(pre, on + m.pause1, on + m.pause1 + PAUSE) +
    rangeSum(pre, on + m.pause2, on + m.pause2 + PAUSE);
  const end = on + m.minutes;
  return (
    (FURNACE.meltKw * rangeSum(pre, on, end) -
      (FURNACE.meltKw - FURNACE.pauseKw) * pauses -
      (FURNACE.meltKw - m.lastKw) * rangeSum(pre, end - 1, end)) /
    60
  );
}

/** Energy and whole minutes to bring a cooled bath back to temperature. */
export function reheatPlan(temp: number) {
  if (temp >= TEMP.reheatBelow) return { kwh: 0, minutes: 0 };
  const kwh = (TEMP.reheatTo - temp) * TEMP.kwhPerDeg;
  return { kwh, minutes: Math.max(1, Math.ceil(kwh / KWH_PER_MELT_MIN - 1e-9)) };
}

export interface HeatInput {
  /** When the furnace was last emptied. */
  prevEnd: number;
  /** When charging starts. */
  start: number;
  delay: number;
  /** Melt energy with a fully hot lining. */
  kwh: number;
  chem: number;
  mouldReady: number;
  tempMeltEnd: number;
  /** Forecast only: multiplies the restart energy. */
  restartFactor?: number;
}

export interface HeatCycle {
  restart: number;
  powerOn: number;
  melt: MeltPlan;
  meltEnd: number;
  /** Mould wait: minutes held after the metal was ready. */
  wait: number;
  holdEnd: number;
  reheatKwh: number;
  tapStart: number;
  tapEnd: number;
}

/** One heat from the previous tap to its own, on whole minutes. */
export function heatCycle(h: HeatInput, p: ThermalParams): HeatCycle {
  const powerOn = h.start + FURNACE.chargeMin + h.delay;
  const restart = restartKwh(powerOn - h.prevEnd, p) * (h.restartFactor ?? 1);
  const melt = meltPlan(h.kwh + restart);
  const meltEnd = powerOn + melt.minutes;
  const ready = meltEnd + h.chem;
  const holdEnd = Math.max(ready, h.mouldReady);
  const re = reheatPlan(h.tempMeltEnd - TEMP.driftPerMin * (holdEnd - meltEnd));
  const tapStart = holdEnd + re.minutes;
  return {
    restart,
    powerOn,
    melt,
    meltEnd,
    wait: holdEnd - ready,
    holdEnd,
    reheatKwh: re.kwh,
    tapStart,
    tapEnd: tapStart + FURNACE.tapMin,
  };
}

const COOLING_EXTRA_KW = AUX.coolingOnKw - AUX.coolingIdleKw;

/** Shop load that stays on past 22:00 only because a heat is still running. */
export const AFTER_SHIFT_KW =
  AUX.sandRunKw +
  AUX.fettlingKw +
  AUX.dustKw +
  AUX.lightingKw -
  AUX.nightLightingKw +
  AUX.coolingIdleKw +
  COMPRESSOR.ratedKw * COMPRESSOR.demandLineRunning +
  COMPRESSOR.unloadedKw * (1 - COMPRESSOR.demandLineRunning);

/** Furnace kWh from the previous tap to this one: standby, melt, hold, reheat, tapping. */
export const cycleKwh = (c: HeatCycle, kwh: number, prevEnd: number, p: ThermalParams) =>
  kwh +
  c.restart +
  c.reheatKwh +
  (FURNACE.pauseKw * FURNACE.pauseMin +
    p.holdKw * (c.holdEnd - c.meltEnd) +
    FURNACE.standbyKw * (c.powerOn - prevEnd + FURNACE.tapMin)) /
    60;

/** Rs for the same energy at the price of each minute. */
export function cycleRs(pre: Float64Array, c: HeatCycle, prevEnd: number, p: ThermalParams) {
  let kwMin =
    p.holdKw * rangeSum(pre, c.meltEnd, c.holdEnd) +
    FURNACE.standbyKw * (rangeSum(pre, prevEnd, c.powerOn) + rangeSum(pre, c.tapStart, c.tapEnd));
  if (c.reheatKwh > 0) {
    const n = c.tapStart - c.holdEnd;
    const last = (c.reheatKwh - (n - 1) * KWH_PER_MELT_MIN) * 60;
    kwMin +=
      FURNACE.meltKw * rangeSum(pre, c.holdEnd, c.tapStart - 1) +
      last * rangeSum(pre, c.tapStart - 1, c.tapStart);
  }
  return meltRs(pre, c.melt, c.powerOn) + kwMin / 60;
}

/** Cooling water pumps run harder while metal is in the furnace. */
export const coolingKwh = (c: HeatCycle) => (COOLING_EXTRA_KW * (c.tapStart - c.powerOn)) / 60;
export const coolingRs = (pre: Float64Array, c: HeatCycle) =>
  (COOLING_EXTRA_KW * rangeSum(pre, c.powerOn, c.tapStart)) / 60;

/** What follows the last tap: standby to 22:00, or the shop load kept on after it. */
export const tailKwh = (end: number) =>
  (end < SHIFT_END ? FURNACE.standbyKw * (SHIFT_END - end) : AFTER_SHIFT_KW * (end - SHIFT_END)) / 60;
export const tailRs = (pre: Float64Array, end: number) =>
  (end < SHIFT_END
    ? FURNACE.standbyKw * rangeSum(pre, end, SHIFT_END)
    : AFTER_SHIFT_KW * rangeSum(pre, SHIFT_END, end)) / 60;
