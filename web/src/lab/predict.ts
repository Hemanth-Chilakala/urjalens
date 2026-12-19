/**
 * Pre-start hold risk. Before power-on, estimate how long molten metal would
 * wait for a mould set and choose a power-on delay that minimises expected
 * cost over seeded Monte Carlo outcomes:
 *
 *   hold energy at 170 kW + extra rejects from long holds
 *   + standby power while waiting + any tariff change on the melt window
 *   + cost of tapping later than necessary (crew idle while the day has slack,
 *     lost production once it does not).
 *
 * This is the newsvendor trade-off: delay to a high wait quantile when
 * furnace time is cheap, and barely at all when the shift has no slack.
 */
import {
  CHEM_HOLD,
  ECON,
  FURNACE,
  GRID_EF_KG_PER_KWH,
  PREDICTION,
  QUALITY,
  SHIFT_END,
  nominalMeltMin,
  rejectPct,
  type Disruption,
  type HoldPrediction,
} from "./model.ts";
import { forecastReady, rangeSum } from "./plant.ts";
import { hash, mulberry32, normal, quantile } from "./rng.ts";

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

export function predictHold(ctx: PredictContext): HoldPrediction {
  const rand = mulberry32(hash(ctx.seed, "pred", ctx.heatIndex, ctx.decisionAt));
  const S = PREDICTION.samples;
  const meltNom = nominalMeltMin(ctx.tonnes);
  // Melt progress is tracked from furnace kWh; without the meter only the timer is left.
  const meltSigma = ctx.meterOffline ? 4.5 : 1.5;
  const powerOn0 = ctx.decisionAt + FURNACE.chargeMin;
  const melt = new Float64Array(S);
  const chem = new Float64Array(S);
  const ready = new Float64Array(S);
  const wait0 = new Float64Array(S);
  const tap0 = new Float64Array(S);
  for (let i = 0; i < S; i++) {
    melt[i] = Math.max(meltNom - 6, meltNom + normal(rand(), rand()) * meltSigma);
    chem[i] = CHEM_HOLD.min + rand() * (CHEM_HOLD.max - CHEM_HOLD.min);
    ready[i] = forecastReady(
      ctx.seed,
      ctx.heatIndex,
      ctx.disruptions,
      ctx.mouldReady,
      ctx.repairMin,
      ctx.decisionAt,
      rand,
    );
    const r0 = powerOn0 + melt[i] + chem[i];
    wait0[i] = Math.max(0, ready[i] - r0);
    tap0[i] = Math.max(r0, ready[i]);
  }
  const sortedWait = Float64Array.from(wait0).sort();
  const sortedReady = Float64Array.from(ready).sort();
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
  const capMin = Math.max(
    0,
    Math.min(PREDICTION.maxDelayMin, Math.floor(Math.max(0, slackMin) / 5) * 5),
  );
  // Rejects are a share of casting weight, not of liquid metal.
  const kg = ctx.tonnes * 1000 * QUALITY.castingYield;
  const options: HoldPrediction["options"] = [];
  const perOption: { kwh: number; energyRs: number; tapDelays: Float64Array }[] = [];
  for (let d = 0; d <= capMin; d += 5) {
    let total = 0;
    let energy = 0;
    let kwh = 0;
    let waitSum = 0;
    let delaySum = 0;
    const tapDelays = new Float64Array(S);
    for (let i = 0; i < S; i++) {
      const powerOn = powerOn0 + d;
      const meltEnd = powerOn + melt[i];
      const r = meltEnd + chem[i];
      const tap = Math.max(r, ready[i]);
      const hold = tap - meltEnd;
      const e =
        energyRs(ctx.pricePre, FURNACE.meltKw, powerOn, meltEnd) +
        energyRs(ctx.pricePre, FURNACE.holdKw, meltEnd, tap) +
        energyRs(ctx.pricePre, FURNACE.standbyKw, powerOn0, powerOn);
      const rej =
        ((rejectPct(hold) - QUALITY.baseRejectPct) / 100) * kg * QUALITY.rejectRsPerKg;
      const tapDelay = tap - tap0[i];
      const late =
        ECON.idleRsPerMin * tapDelay +
        ECON.lostProductionRsPerMin * Math.max(0, tapDelay - Math.max(0, slackMin));
      total += e + rej + late;
      energy += e;
      kwh += (FURNACE.holdKw * hold + FURNACE.standbyKw * d) / 60;
      waitSum += Math.max(0, ready[i] - r);
      delaySum += tapDelay;
      tapDelays[i] = tapDelay;
    }
    options.push({
      delay: d,
      expectedRs: total / S,
      expectedWait: waitSum / S,
      expectedTapDelay: delaySum / S,
    });
    perOption.push({ kwh: kwh / S, energyRs: energy / S, tapDelays });
  }
  let best = 0;
  for (let i = 1; i < options.length; i++)
    if (options[i].expectedRs < options[best].expectedRs - 1e-9) best = i;
  const rec = options[best].delay;
  const delays = Float64Array.from(perOption[best].tapDelays).sort();
  let late = 0;
  for (const v of delays) if (v > 0.5) late++;
  const savingKwh = perOption[0].kwh - perOption[best].kwh;
  const pOver10 = over10 / S;
  return {
    heatIndex: ctx.heatIndex,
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
    savingKwh,
    savingRs: perOption[0].energyRs - perOption[best].energyRs,
    savingCo2: savingKwh * GRID_EF_KG_PER_KWH,
    pTapDelay: late / S,
    p90TapDelay: quantile(delays, 0.9),
    meltSigma,
    advise: rec >= PREDICTION.adviseMinDelay && pOver10 >= PREDICTION.adviseMinPOver10,
  };
}
