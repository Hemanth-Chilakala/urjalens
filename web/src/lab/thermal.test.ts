/// <reference types="node" />
/** The cost of waiting, the shared heat cycle and the forecast checked against the simulator. */
import test from "node:test";
import assert from "node:assert/strict";
import { heatDraws, simulate } from "./engine.ts";
import { FURNACE, HORIZON, PHASES, SHIFT_END, TARIFF, TEMP, type BranchResult, type Disruption, type Scenario, type SimResult } from "./model.ts";
import { prefix, priceArrays } from "./plant.ts";
import { plannedHeat, planRemaining } from "./planner.ts";
import { predictHold, type PredictContext } from "./predict.ts";
import {
  MAX_EMPTY_MIN,
  SIMULATED_FURNACE,
  THERMAL,
  coolingKwh,
  coolingRs,
  cycleKwh,
  cycleRs,
  heatCycle,
  meltKwAt,
  meltPlan,
  meltRs,
  readiness,
  reheatPlan,
  restartKwh,
  tailKwh,
  tailRs,
} from "./thermal.ts";
import { totals, verificationRows } from "./verify.ts";

const near = (a: number, b: number, tol = 1e-6, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}`);
const delay = (durationMin: number, at = 85): Disruption => ({ id: "mould-test", kind: "mould_delay", at, durationMin });
const sum = (a: Float64Array, from = 0, to = a.length) => a.subarray(from, to).reduce((s, v) => s + v, 0);

/** Accept (or change) the first pre-start advice, as the paired study does. */
function acceptFirst(sc: Omit<Scenario, "responses">, minutes?: number) {
  const open = simulate({ ...sc, responses: [] });
  const adv = open.act.advisories.find((a) => a.kind === "prestart_hold");
  const responses: Scenario["responses"] = adv
    ? [{ advisoryId: adv.id, at: adv.at + 2, decision: minutes == null ? "accept" : "modify", minutes, text: "", lang: "en" }]
    : [];
  return { adv, responses, sim: adv ? simulate({ ...sc, responses }) : open };
}

const MIXED: Disruption[] = [
  delay(60),
  { id: "t", kind: "tariff", at: 420, startHour: 17, magnitude: 1.5 },
  { id: "c", kind: "charge_delay", at: 300, durationMin: 45 },
  { id: "u", kind: "urgent_order", at: 560, magnitude: 1 },
];

function assertBalanced(b: BranchResult, holdKw: number, th = THERMAL.base) {
  let inHeats = 0;
  let prev = 0;
  for (const h of b.heats) {
    assert.ok(h.tapEnd > 0, "every heat is tapped");
    near(h.kwhRestart, restartKwh(h.powerOn - prev, th), 1e-9, "restart");
    near(h.kwhMelt, heatDraws(SEED, h.index).kwh + h.kwhRestart + (FURNACE.pauseKw * FURNACE.pauseMin) / 60, 1e-6, "melt");
    const re = h.reheatKwh > 0;
    const held = Math.round((h.kwhHold / holdKw) * 60);
    if (!re) assert.equal(held, h.holdMin);
    else {
      const cooled = h.tempMeltEnd - TEMP.driftPerMin * held;
      assert.ok(cooled < TEMP.reheatBelow);
      near(h.reheatKwh, (TEMP.reheatTo - cooled) * TEMP.kwhPerDeg, 1e-6, "reheat");
    }
    near(h.kwh, h.kwhMelt + h.kwhHold + h.reheatKwh + h.kwhStandby, 1e-9, "heat total");
    inHeats += h.kwh;
    prev = h.tapEnd;
  }
  const idle = PHASES.indexOf("idle");
  let idleKwh = 0;
  b.series.furnace.forEach((kw, m) => {
    if (b.series.phase[m] !== idle) return;
    assert.ok(kw === FURNACE.standbyKw || (kw === 0 && m >= SHIFT_END), "idle is standby or shut");
    idleKwh += kw / 60;
  });
  near(sum(b.series.furnace) / 60, inHeats + idleKwh, 1e-6, "trace total");
}

let SEED = 7;
test("energy balance: every kWh in the trace is accounted for in both branches", () => {
  for (const seed of [7, 101, 109, 118, 2026])
    for (const disruptions of [[], [delay(60)], [delay(90)], MIXED])
      for (const thermal of [THERMAL.base, THERMAL.high]) {
        SEED = seed;
        const { sim } = acceptFirst({ seed, disruptions, thermal });
        assertBalanced(sim.none, thermal.holdKw, thermal);
        assertBalanced(sim.act, thermal.holdKw, thermal);
      }
});

test("the forecast's heat cycle reproduces the simulator to the minute, kWh and rupee", () => {
  for (const seed of [7, 104, 112, 130]) {
    const disruptions = [delay(90)];
    const { sim } = acceptFirst({ seed, disruptions });
    const pre = prefix(priceArrays(disruptions).price);
    for (const b of [sim.none, sim.act]) {
      let prev = 0;
      let kwh = 0;
      let rs = 0;
      let cool = 0;
      for (const h of b.heats) {
        const need = heatDraws(seed, h.index).kwh;
        const c = heatCycle(
          { prevEnd: prev, start: h.decisionAt, delay: h.delay, kwh: need, chem: h.chemMin, mouldReady: h.mouldReady, tempMeltEnd: h.tempMeltEnd },
          THERMAL.base,
        );
        assert.deepEqual([c.powerOn, c.meltEnd, c.tapStart, c.tapEnd], [h.powerOn, h.meltEnd, h.tapStart, h.tapEnd]);
        kwh += cycleKwh(c, need, prev, THERMAL.base);
        rs += cycleRs(pre, c, prev, THERMAL.base);
        cool += coolingKwh(c) + 0 * coolingRs(pre, c);
        prev = h.tapEnd;
      }
      if (prev <= SHIFT_END) {
        kwh += tailKwh(prev);
        rs += tailRs(pre, prev);
      }
      near(kwh, sum(b.series.furnace) / 60, 1e-6, "kWh");
      near(rs, b.series.furnace.reduce((s, kw, m) => s + (kw / 60) * sim.shared.price[m], 0), 1e-5, "Rs");
      const energised = b.heats.reduce((s, h) => s + h.tapStart - h.powerOn, 0);
      near(cool, (14 * energised) / 60, 1e-9, "cooling");
    }
  }
});

test("melt cost across a tariff change prices the pauses at pause power", () => {
  const { price } = priceArrays([]);
  const pre = prefix(price);
  const need = 853.17;
  const m = meltPlan(need);
  let across = 0;
  for (let on = 170; on <= 245; on++) {
    let kwh = 0;
    let rs = 0;
    for (let e = 0; e < m.minutes; e++) {
      kwh += meltKwAt(m, e) / 60;
      rs += (meltKwAt(m, e) / 60) * price[on + e];
    }
    near(kwh, need + 2.5, 1e-9);
    near(meltRs(pre, m, on), rs, 1e-6);
    if (price[on] !== price[on + m.minutes - 1]) {
      across++;
      // The old forecast billed the pauses as melting; six minutes at 1,160 kW is about Rs 850.
      const flat = (FURNACE.meltKw * (pre[on + m.minutes] - pre[on])) / 60;
      assert.ok(flat - rs > 6 * 18 * TARIFF.energyRsPerKwh, "flat pricing overstates the melt");
    }
  }
  assert.ok(across > 40, "the 10:00 change is inside the melt");
});

test("restart energy: free only at the normal turnaround, grows, then levels off at a cold lining", () => {
  for (const p of Object.values(THERMAL)) {
    assert.equal(restartKwh(0, p), 0);
    assert.equal(restartKwh(FURNACE.chargeMin, p), 0);
    near(restartKwh(FURNACE.chargeMin + 1, p), p.emptyKw / 60, 0.02);
    let last = 0;
    for (let m = FURNACE.chargeMin + 1; m < 600; m++) {
      const v = restartKwh(m, p);
      assert.ok(v > last && v < p.coldKwh);
      last = v;
    }
    near(restartKwh(1e5, p), p.coldKwh, 1e-6);
  }
  for (const m of [10, 30, 60, 200])
    assert.ok(restartKwh(m, THERMAL.low) < restartKwh(m, THERMAL.base) && restartKwh(m, THERMAL.base) < restartKwh(m, THERMAL.high));
});

test("reheat bills the energy needed, not a full minute at rated power", () => {
  const temp = 1500.392 - 49 * TEMP.driftPerMin;
  const r = reheatPlan(temp);
  assert.equal(r.minutes, 1);
  near(r.kwh, 8.38, 0.01);
  const { none } = simulate({ seed: 7, disruptions: [delay(90)], responses: [] });
  const h = none.heats.find((x) => x.reheatKwh > 0)!;
  assert.ok(h.reheatKwh < 19, `${h.reheatKwh} kWh`);
  near(none.series.furnace[h.tapStart - 1], h.reheatKwh * 60, 1e-6);
});

test("zero delay changes nothing, and the same scenario gives the same day", () => {
  for (const seed of [7, 101, 115]) {
    const zero = acceptFirst({ seed, disruptions: [delay(60)] }, 0);
    if (zero.adv) assert.deepEqual(totals(zero.sim.none, HORIZON), totals(zero.sim.act, HORIZON));
    const control = simulate({ seed, disruptions: [], responses: [] });
    assert.equal(control.act.advisories.length, 0);
    assert.deepEqual(totals(control.none, HORIZON), totals(control.act, HORIZON));
    const a = acceptFirst({ seed, disruptions: [delay(60)] }).sim;
    const b = acceptFirst({ seed, disruptions: [delay(60)] }).sim;
    assert.deepEqual(a.act.heats, b.act.heats);
    assert.deepEqual(a.act.series.incomer, b.act.series.incomer);
  }
});

test("timing advice needs every furnace condition confirmed", () => {
  assert.equal(readiness(), "unknown");
  assert.equal(readiness({ ...SIMULATED_FURNACE, liningCleared: null }), "unknown");
  assert.equal(readiness({ ...SIMULATED_FURNACE, liningCleared: null, coolingOn: false }), "not_ready");
  assert.equal(readiness(SIMULATED_FURNACE), "ready");
  const quiet = (furnace: Scenario["furnace"]) => {
    const s = simulate({ seed: 7, disruptions: [delay(60)], responses: [], furnace });
    assert.equal(s.act.advisories.filter((a) => a.kind === "prestart_hold").length, 0);
    assert.deepEqual(totals(s.none, HORIZON), totals(s.act, HORIZON));
    return s.act.heats[2].prediction!;
  };
  assert.equal(quiet({}).quiet, "furnace_unknown");
  assert.equal(quiet({}).recommendedDelay, 0);
  assert.equal(quiet({ ...SIMULATED_FURNACE, tapped: null }).quiet, "furnace_unknown");
  assert.equal(quiet({ ...SIMULATED_FURNACE, coolingOn: false }).quiet, "furnace_not_ready");
});

function context(sim: SimResult, over: Partial<PredictContext> = {}): PredictContext {
  const h = sim.act.heats[2];
  const disruptions = [delay(60)];
  return {
    seed: 7,
    heatIndex: 2,
    decisionAt: h.decisionAt,
    tonnes: h.tonnes,
    disruptions,
    mouldReady: sim.shared.mouldReady,
    repairMin: sim.shared.repairMin,
    pricePre: prefix(priceArrays(disruptions).price),
    remainingAfter: 9,
    lastSetP50: 870,
    meterOffline: false,
    furnace: SIMULATED_FURNACE,
    prevTapEnd: sim.act.heats[1].tapEnd,
    laterStarts: sim.act.plan.slice(3),
    ...over,
  };
}

test("silent when waiting costs more than it saves, or the furnace would stand empty too long", () => {
  const sim = simulate({ seed: 7, disruptions: [delay(60)], responses: [] });
  const base = predictHold(context(sim));
  assert.equal(base.advise, true);
  assert.equal(base.quiet, null);
  assert.ok(base.savingKwh > 0 && base.savingRs > 0 && base.restartKwh > 0);
  assert.equal(base.breakEvenKwh, base.savingKwh);
  assert.ok(base.breakEvenRsKwh > 0);
  assert.ok(base.savingKwhP10 <= base.savingKwh && base.savingKwh <= base.savingKwhP90);
  assert.ok(base.emptyMin <= MAX_EMPTY_MIN);

  const costly = predictHold(context(sim, { thermal: { emptyKw: 100, coldKwh: 170, holdKw: 70 } }));
  assert.equal(costly.quiet, "no_net_saving");
  assert.equal(costly.advise, false);
  assert.equal(costly.recommendedDelay, 0);

  const long = predictHold(context(sim, { prevTapEnd: sim.act.heats[2].decisionAt - 50 }));
  assert.equal(long.quiet, "idle_limit");
  assert.equal(long.advise, false);
});

test("break-even: the simulated saving goes when restart energy rises past it", () => {
  // Raise only the restart loss, keep the accepted delay, and find where the kWh saving ends.
  const saved = (emptyKw: number) => {
    const thermal = { ...THERMAL.base, emptyKw, coldKwh: 400 };
    const sc = { seed: 7, disruptions: [delay(60)], thermal, forecastThermal: THERMAL.base };
    const { sim } = acceptFirst(sc);
    return totals(sim.none, HORIZON).kwh - totals(sim.act, HORIZON).kwh;
  };
  assert.ok(saved(0) > saved(50) && saved(50) > saved(150));
  assert.ok(saved(0) > 0 && saved(150) < 0);
});

test("a delay's row covers the heats it moves and adds up to the shift's furnace difference", () => {
  const { sim, responses, adv } = acceptFirst({ seed: 7, disruptions: [delay(60)] });
  const row = verificationRows(sim, responses, HORIZON - 1).find((r) => r.id === adv!.id)!;
  const n = totals(sim.none, HORIZON);
  const a = totals(sim.act, HORIZON);
  assert.equal(row.status, "verified");
  // Both branches finish at the same minute here, so nothing falls outside the row.
  assert.equal(n.lastPour, a.lastPour);
  near(row.kwh!, n.furnaceKwh - a.furnaceKwh, 1e-6);
});

test("re-plans pay for standing empty too", () => {
  const pricePre = prefix(priceArrays([]).price);
  const input = { from: 100, freeAt: 100, unavailableUntil: 0, firstHeat: 0, heatCount: 1, tonnes: 1.45, mouldP50: [0], pricePre, endLimit: SHIFT_END };
  const hot = plannedHeat(input, 0, 100, 100);
  const cooled = plannedHeat(input, 0, 100, 40);
  near(cooled.kwh - hot.kwh, restartKwh(64) + (FURNACE.standbyKw * 60) / 60, 1e-9);
  // 07:40 is peak price, so an unlimited plan would sit empty until 10:00.
  const chosen = planRemaining(input).heats[0];
  assert.ok(chosen.powerOn - input.freeAt <= MAX_EMPTY_MIN);
  assert.equal(planRemaining({ ...input, mayWait: false }).heats[0].start, 100);
  // A furnace already empty for longer starts as soon as it can.
  assert.equal(planRemaining({ ...input, prevTapEnd: 0 }).heats[0].start, 100);
});

test("the forecast is close to the simulated saving on average", () => {
  const err: number[] = [];
  for (let seed = 1; seed <= 24; seed++) {
    const { adv, sim } = acceptFirst({ seed, disruptions: [delay(60)] });
    if (adv) err.push(adv.prediction!.savingKwh - (totals(sim.none, HORIZON).kwh - totals(sim.act, HORIZON).kwh));
  }
  assert.ok(err.length >= 12, `${err.length} advised`);
  const mean = err.reduce((s, v) => s + v, 0) / err.length;
  assert.ok(Math.abs(mean) < 10, `mean error ${mean.toFixed(1)} kWh`);
});
