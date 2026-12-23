/**
 * Pre-start hold risk. Before power-on, estimate how long molten metal would
 * wait for a mould set and choose a power-on delay that minimises expected
 * cost over seeded Monte Carlo outcomes.
 *
 * Every sample plays out this heat and the rest of the shift twice, with and
 * without the delay, using the same heat cycle as the simulator (thermal.ts):
 *
 *   melt, hold and standby energy at each minute's price
 *   + the energy and minutes to reheat a lining that cooled while empty
 *   + extra rejects from long holds
 *   + cost of tapping later than necessary (crew idle while the day has slack,
 *     lost production once it does not).
 *
 * The later heats matter: a late start leaves the furnace empty for longer
 * now, but later heats then meet their moulds instead of waiting for them.
 * No advice is given unless both the kWh and the rupees are expected to fall.
 */
import {
  CHEM_HOLD,
  ECON,
  FURNACE,
  GRID_EF_KG_PER_KWH,
  HORIZON,
  PREDICTION,
  QUALITY,
  SHIFT_END,
  TEMP,
  nominalMeltMin,
  rejectPct,
  type Disruption,
  type FurnaceState,
  type HoldPrediction,
  type QuietReason,
  type ThermalParams,
} from "./model.ts";
import { rangeSum, sampleReady, sampleStops } from "./plant.ts";
import { hash, mulberry32, normal, quantile, triangularInv } from "./rng.ts";
import {
  MAX_EMPTY_MIN,
  RESTART_SPREAD,
  THERMAL,
  coolingKwh,
  coolingRs,
  cycleKwh,
  cycleRs,
  heatCycle,
  readiness,
  tailKwh,
  tailRs,
} from "./thermal.ts";

export interface PredictContext {
  seed: number;
  heatIndex: number;
  decisionAt: number;
  tonnes: number;
  disruptions: Disruption[];
  mouldReady: number[];
  repairMin: Record<string, number>;
  /** Prefix sums of the Rs/kWh price known at the decision. */
  pricePre: Float64Array;
  remainingAfter: number;
  lastSetP50: number;
  meterOffline: boolean;
  /** Left out or incomplete: unknown, so no timing advice. */
  furnace?: Partial<FurnaceState>;
  thermal?: ThermalParams;
  /** When the furnace was last emptied. Defaults to the decision minute. */
  prevTapEnd?: number;
  /** Planned starts of the heats after this one. */
  laterStarts?: number[];
  unavailableUntil?: number;
}

export const HIST_BINS = 9;

/** Rs of energy over [from, to) at `kw`, fractional minutes pro rata. */
export function energyRs(pricePre: Float64Array, kw: number, from: number, to: number) {
  if (to <= from) return 0;
  const a = Math.floor(from);
  const b = Math.floor(to);
  const n = pricePre.length - 1;
  const at = (i: number) => {
    const j = Math.min(n - 1, Math.max(0, i));
    return pricePre[j + 1] - pricePre[j];
  };
  let s = 0;
  if (a === b) s = at(a) * (to - from);
  else {
    s += at(a) * (a + 1 - from);
    s += rangeSum(pricePre, a + 1, b);
    s += at(b) * (to - b);
  }
  return (s * kw) / 60;
}

/** Energy of a melt as the forecast sees it: nominal need, blurred by `sigmaMin` minutes at full power. */
const sampleMeltKwh = (tonnes: number, sigmaMin: number, rand: () => number) =>
  tonnes * FURNACE.secMeltKwhPerT +
  (Math.max(-6, normal(rand(), rand()) * sigmaMin) * FURNACE.meltKw) / 60;

const sampleChem = (rand: () => number) =>
  CHEM_HOLD.min + Math.floor(rand() * (CHEM_HOLD.max - CHEM_HOLD.min + 1));

export function predictHold(ctx: PredictContext): HoldPrediction {
  const rand = mulberry32(hash(ctx.seed, "pred", ctx.heatIndex, ctx.decisionAt));
  const S = PREDICTION.samples;
  const th = ctx.thermal ?? THERMAL.base;
  const pre = ctx.pricePre;
  const k = ctx.heatIndex;
  // Melt progress is tracked from furnace kWh; without the meter only the timer is left.
  const meltSigma = ctx.meterOffline ? 4.5 : 1.5;
  const powerOn0 = ctx.decisionAt + FURNACE.chargeMin;
  const prevEnd0 = ctx.prevTapEnd ?? ctx.decisionAt;
  const starts = [ctx.decisionAt];
  for (const s of ctx.laterStarts ?? []) {
    if (!Number.isFinite(s)) break;
    starts.push(Math.max(s, ctx.unavailableUntil ?? 0));
  }
  const J = starts.length;

  // One set of draws, shared by every delay option.
  const kwh = new Float64Array(S * J);
  const chem = new Float64Array(S * J);
  const ready = new Float64Array(S * J);
  const factor = new Float64Array(S);
  for (let i = 0; i < S; i++) {
    const stops = sampleStops(ctx.seed, ctx.disruptions, ctx.repairMin, ctx.decisionAt, rand);
    factor[i] = triangularInv(rand(), RESTART_SPREAD.low, RESTART_SPREAD.mode, RESTART_SPREAD.high);
    for (let j = 0; j < J; j++) {
      const n = i * J + j;
      kwh[n] = sampleMeltKwh(j ? FURNACE.tonnesNominal : ctx.tonnes, j ? 1.5 : meltSigma, rand);
      chem[n] = sampleChem(rand);
      ready[n] = sampleReady(k + j, stops, ctx.mouldReady, ctx.decisionAt, rand);
    }
  }

  // Running totals of the no-delay path: later options stop once they are back in step with it.
  const end0 = new Float64Array(S * J);
  const cum0 = Array.from({ length: 4 }, () => new Float64Array(S * J));
  const total0 = Array.from({ length: 4 }, () => new Float64Array(S));
  const last0 = new Float64Array(S);
  const wait0 = new Float64Array(S);
  const tap0 = new Float64Array(S);
  const out = { kwh: 0, rs: 0, reject: 0, restart: 0, wait: 0, tap: 0, last: 0 };

  /** Play sample `i` from this heat to the end of the shift. */
  const play = (i: number, delay: number, base: boolean) => {
    let e = 0;
    let rs = 0;
    let reject = 0;
    let restart = 0;
    let prev = prevEnd0;
    for (let j = 0; j < J; j++) {
      const n = i * J + j;
      const start = j ? Math.max(starts[j], prev) : starts[0];
      if (j && start > HORIZON - 90) break;
      const c = heatCycle(
        {
          prevEnd: prev,
          start,
          delay: j ? 0 : delay,
          kwh: kwh[n],
          chem: chem[n],
          mouldReady: ready[n],
          tempMeltEnd: TEMP.meltEnd,
          restartFactor: factor[i],
        },
        th,
      );
      e += cycleKwh(c, kwh[n], prev, th) + coolingKwh(c);
      rs += cycleRs(pre, c, prev, th) + coolingRs(pre, c);
      // Rejects are a share of casting weight, not of liquid metal.
      reject +=
        ((rejectPct(c.tapStart - c.meltEnd) - QUALITY.baseRejectPct) / 100) *
        (j ? FURNACE.tonnesNominal : ctx.tonnes) *
        1000 *
        QUALITY.castingYield *
        QUALITY.rejectRsPerKg;
      restart += c.restart;
      prev = c.tapEnd;
      if (!j) {
        out.wait = c.wait;
        out.tap = c.tapStart;
      }
      if (base) {
        end0[n] = prev;
        cum0[0][n] = e;
        cum0[1][n] = rs;
        cum0[2][n] = reject;
        cum0[3][n] = restart;
      } else if (prev === end0[n]) {
        out.kwh = total0[0][i] + e - cum0[0][n];
        out.rs = total0[1][i] + rs - cum0[1][n];
        out.reject = total0[2][i] + reject - cum0[2][n];
        out.restart = total0[3][i] + restart - cum0[3][n];
        out.last = last0[i];
        return;
      }
    }
    out.kwh = e + tailKwh(prev);
    out.rs = rs + tailRs(pre, prev);
    out.reject = reject;
    out.restart = restart;
    out.last = prev;
  };

  for (let i = 0; i < S; i++) {
    play(i, 0, true);
    total0[0][i] = out.kwh;
    total0[1][i] = out.rs;
    total0[2][i] = out.reject;
    total0[3][i] = out.restart;
    last0[i] = out.last;
    wait0[i] = out.wait;
    tap0[i] = out.tap;
  }
  const sortedWait = Float64Array.from(wait0).sort();
  const sortedReady = Float64Array.from({ length: S }, (_, i) => ready[i * J]).sort();
  const sortedTap = Float64Array.from(tap0).sort();
  const histogram = new Array<number>(HIST_BINS).fill(0);
  let over10 = 0;
  let sumWait = 0;
  for (const w of wait0) {
    histogram[Math.min(HIST_BINS - 1, Math.floor(w / 5))]++;
    if (w > 10) over10++;
    sumWait += w;
  }
  const slackMin = Math.round(
    SHIFT_END -
      Math.max(
        quantile(sortedTap, 0.5) + FURNACE.tapMin + ctx.remainingAfter * ECON.minCycleMin,
        ctx.lastSetP50 + FURNACE.tapMin,
      ),
  );
  const step5 = (v: number) => Math.floor(Math.max(0, v) / 5) * 5;
  const slackCap = Math.min(PREDICTION.maxDelayMin, step5(slackMin));
  const idleCap = step5(MAX_EMPTY_MIN - (powerOn0 - prevEnd0));
  const capMin = Math.min(slackCap, idleCap);

  const options: HoldPrediction["options"] = [];
  const per: { kwh: Float64Array; meanKwh: number; rs: number; restart: number; tapDelays: Float64Array }[] = [];
  // Shown per option: this heat's melt and hold, plus what the delay changes over the shift.
  const anchor =
    (ctx.tonnes * FURNACE.secMeltKwhPerT * rangeSum(pre, powerOn0, powerOn0 + nominalMeltMin(ctx.tonnes))) /
    nominalMeltMin(ctx.tonnes);
  for (let d = 0; d <= capMin; d += 5) {
    const saved = new Float64Array(S);
    const tapDelays = new Float64Array(S);
    let total = 0;
    let sumKwh = 0;
    let sumRs = 0;
    let sumRestart = 0;
    let sumWaitD = 0;
    let sumDelay = 0;
    for (let i = 0; i < S; i++) {
      play(i, d, false);
      saved[i] = total0[0][i] - out.kwh;
      tapDelays[i] = out.tap - tap0[i];
      const lateMin = Math.max(0, out.last - SHIFT_END) - Math.max(0, last0[i] - SHIFT_END);
      total +=
        out.rs - total0[1][i] + out.reject - total0[2][i] +
        ECON.idleRsPerMin * tapDelays[i] +
        ECON.lostProductionRsPerMin * lateMin;
      sumKwh += saved[i];
      sumRs += total0[1][i] - out.rs;
      sumRestart += out.restart - total0[3][i];
      sumWaitD += out.wait;
      sumDelay += tapDelays[i];
    }
    options.push({
      delay: d,
      expectedRs: anchor + total / S,
      expectedWait: sumWaitD / S,
      expectedTapDelay: sumDelay / S,
    });
    per.push({ kwh: saved, meanKwh: sumKwh / S, rs: sumRs / S, restart: sumRestart / S, tapDelays });
  }

  // The cheapest delay among those that are expected to save both energy and money.
  let best = 0;
  for (let i = 1; i < options.length; i++)
    if (per[i].meanKwh > 0 && per[i].rs > 0 && options[i].expectedRs < options[best].expectedRs - 1e-9)
      best = i;
  const state = readiness(ctx.furnace);
  const pOver10 = over10 / S;
  const quiet: QuietReason | null =
    pOver10 < PREDICTION.adviseMinPOver10
      ? "low_risk"
      : state !== "ready"
        ? state === "unknown"
          ? "furnace_unknown"
          : "furnace_not_ready"
        : slackCap < PREDICTION.adviseMinDelay
          ? "no_slack"
          : idleCap < PREDICTION.adviseMinDelay
            ? "idle_limit"
            : options[best].delay < PREDICTION.adviseMinDelay
              ? "no_net_saving"
              : null;
  if (quiet) best = 0;
  const rec = options[best].delay;
  const b = per[best];
  const delays = Float64Array.from(b.tapDelays).sort();
  const savedSorted = Float64Array.from(b.kwh).sort();
  let late = 0;
  for (const v of delays) if (v > 0.5) late++;
  const priceAt = Math.max(0.01, rangeSum(pre, powerOn0 + rec, powerOn0 + rec + 1));
  return {
    heatIndex: k,
    decisionAt: ctx.decisionAt,
    powerOnAt: powerOn0,
    p10: quantile(sortedWait, 0.1),
    p50: quantile(sortedWait, 0.5),
    p90: quantile(sortedWait, 0.9),
    pOver10,
    expectedWait: sumWait / S,
    histogram,
    mouldReady: {
      p10: quantile(sortedReady, 0.1),
      p50: quantile(sortedReady, 0.5),
      p90: quantile(sortedReady, 0.9),
    },
    options,
    recommendedDelay: rec,
    capMin,
    slackMin,
    savingKwh: b.meanKwh,
    savingRs: b.rs,
    savingCo2: b.meanKwh * GRID_EF_KG_PER_KWH,
    pTapDelay: late / S,
    p90TapDelay: quantile(delays, 0.9),
    meltSigma,
    advise: quiet === null,
    quiet,
    restartKwh: b.restart,
    breakEvenKwh: b.meanKwh,
    breakEvenRsKwh: b.rs / priceAt,
    savingKwhP10: quantile(savedSorted, 0.1),
    savingKwhP90: quantile(savedSorted, 0.9),
    emptyMin: powerOn0 + rec - prevEnd0,
  };
}
