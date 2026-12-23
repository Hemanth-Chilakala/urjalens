/// <reference types="node" />
/**
 * Factory Lab engine tests. Run from web/:
 *   node --test src/lab/lab.test.ts
 * (Node >= 22.18 / 23.6 strips TypeScript types natively.)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildShared, heatDraws, simulate } from "./engine.ts";
import {
  FURNACE,
  QUALITY,
  SHIFT_END,
  type Advisory,
  type Decision,
  type Disruption,
  type Scenario,
  type SupervisorResponse,
} from "./model.ts";
import { bandMult, meterOk, priceArrays, prefix } from "./plant.ts";
import { predictHold } from "./predict.ts";
import { parseReply } from "./supervisor.ts";
import { SIMULATED_FURNACE } from "./thermal.ts";
import { creditGate, totals, verificationRows } from "./verify.ts";

const SEED = 2026;

/** Replies to every advisory as it appears, re-simulating until none is open. */
function autoRespond(
  disruptions: Disruption[],
  decide: (a: Advisory) => { decision: Decision; minutes?: number } = () => ({ decision: "accept" }),
  seed = SEED,
) {
  const responses: SupervisorResponse[] = [];
  for (let i = 0; i < 60; i++) {
    const sim = simulate({ seed, disruptions, responses });
    const open = sim.act.advisories
      .filter((a) => !responses.some((r) => r.advisoryId === a.id))
      .sort((a, b) => a.at - b.at)[0];
    if (!open) return { sim, responses };
    const d = decide(open);
    responses.push({ advisoryId: open.id, at: open.at + 2, text: d.decision, lang: "en", ...d });
  }
  throw new Error("advisories did not settle");
}

// 08:20, after heat 2's set is due but before heat 3 is charged at 08:36.
const mouldDelay: Disruption = { id: "md-1", kind: "mould_delay", at: 140, durationMin: 60 };

test("simulation is deterministic for the same scenario", () => {
  const sc: Scenario = { seed: SEED, disruptions: [mouldDelay], responses: [] };
  const a = totals(simulate(sc).none, 1080);
  const b = totals(simulate(sc).none, 1080);
  assert.deepEqual(a, b);
});

test("undisturbed day: 12 heats inside the shift, branches identical, no advice", () => {
  const sim = simulate({ seed: SEED, disruptions: [], responses: [] });
  for (const br of [sim.none, sim.act]) {
    const done = br.heats.filter((h) => h.tapEnd >= 0);
    assert.equal(done.length, 12);
    assert.ok(done[done.length - 1].tapEnd <= SHIFT_END, "last pour by 22:00");
  }
  assert.equal(sim.act.advisories.length, 0);
  assert.deepEqual(totals(sim.none, 1080), totals(sim.act, 1080));
});

test("TNERC time-of-day multipliers by sim minute", () => {
  assert.equal(bandMult(0), 1.25); // 06:00
  assert.equal(bandMult(239), 1.25); // 09:59
  assert.equal(bandMult(240), 1.0); // 10:00
  assert.equal(bandMult(720), 1.25); // 18:00
  assert.equal(bandMult(960), 0.95); // 22:00
});

test("tariff notice only applies from its own minute onward", () => {
  const notice: Disruption = { id: "t1", kind: "tariff", at: 420, startHour: 17, magnitude: 1.5 };
  const before = priceArrays([notice], 419).mult;
  const after = priceArrays([notice], 420).mult;
  assert.equal(before[660], 1.0); // 17:00 still normal before the notice is known
  assert.equal(after[660], 1.5);
  assert.equal(after[300], 1.0); // 11:00 unaffected
});

test("heat physics: melt energy, hold power and casting yield", () => {
  const sim = simulate({ seed: SEED, disruptions: [], responses: [] });
  for (const h of sim.none.heats) {
    const expected = h.tonnes * FURNACE.secMeltKwhPerT;
    assert.ok(Math.abs(h.kwhMelt - expected) / expected < 0.05, `melt kWh near SEC for heat ${h.index + 1}`);
    assert.ok(Math.abs(h.kwhHold - (FURNACE.holdKw * h.holdMin) / 60) < 0.01);
    assert.ok(h.dipReading >= 1480 && h.dipReading <= 1530, "QA dip in window");
  }
  const t = totals(sim.none, 1080);
  assert.ok(Math.abs(t.castingTonnes - t.tonnes * QUALITY.castingYield) < 1e-9);
  // At the 2% base reject the good-casting yield is the reference 65%.
  const allBase = sim.none.heats.every((h) => h.rejectPct === QUALITY.baseRejectPct);
  if (allBase) assert.ok(Math.abs(t.goodTonnes / t.tonnes - 0.65) < 1e-9);
});

test("same conditions: shared mould line and per-heat draws", () => {
  const sim = simulate({ seed: SEED, disruptions: [mouldDelay], responses: [] });
  const n = sim.none.heats;
  const a = sim.act.heats;
  for (let k = 0; k < Math.min(n.length, a.length); k++) {
    assert.equal(n[k].tonnes, a[k].tonnes);
    assert.equal(n[k].mouldReady, a[k].mouldReady);
    // Minutes may differ, because a lining that stood empty longer needs reheating. The metal's own need may not.
    const own = (h: typeof n[number]) => h.kwhMelt - h.kwhRestart;
    assert.ok(Math.abs(own(n[k]) - own(a[k])) < 1e-9);
    assert.equal(n[k].chemMin, a[k].chemMin);
    assert.equal(n[k].tempMeltEnd, a[k].tempMeltEnd);
  }
  assert.equal(heatDraws(SEED, 3).tonnes, heatDraws(SEED, 3).tonnes);
});

test("mould delay: pre-start advice cuts hold energy without losing production", () => {
  const unanswered = simulate({ seed: SEED, disruptions: [mouldDelay], responses: [] });
  const waits = unanswered.none.heats.map((h) => h.mouldWait);
  // Realised repair is triangular(45, 60, 96) min, so heat 3 waits at least a few minutes.
  assert.ok(Math.max(...waits) > 0, "the delay creates a real mould wait");
  assert.ok(unanswered.shared.repairMin["md-1"] >= 45);
  assert.ok(unanswered.act.advisories.some((a) => a.kind === "prestart_hold"));

  const { sim, responses } = autoRespond([mouldDelay]);
  const n = totals(sim.none, 1080);
  const a = totals(sim.act, 1080);
  assert.ok(a.holdMin < n.holdMin, "less holding");
  assert.ok(a.kwh < n.kwh, "less energy");
  assert.ok(a.rs < n.rs, "lower cost");
  assert.equal(a.heats, n.heats);
  assert.ok(creditGate(n, a).credited);
  const rows = verificationRows(sim, responses, 1079).filter((r) => r.advisory.kind === "prestart_hold");
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.status === "verified" || r.status === "withheld"));
});

test("declining advice leaves the act branch equal to the twin", () => {
  const { sim } = autoRespond([mouldDelay], () => ({ decision: "reject" }));
  assert.deepEqual(totals(sim.none, 1080), totals(sim.act, 1080));
});

test("hold prediction is well formed and respects the slack cap", () => {
  const sh = buildShared({ seed: SEED, disruptions: [mouldDelay], responses: [] });
  const base = {
    seed: SEED,
    heatIndex: 2,
    decisionAt: 156,
    tonnes: 1.45,
    disruptions: [mouldDelay],
    mouldReady: sh.mouldReady,
    repairMin: sh.repairMin,
    pricePre: prefix(priceArrays([mouldDelay], 156).price),
    remainingAfter: 9,
    lastSetP50: 900,
    meterOffline: false,
    furnace: SIMULATED_FURNACE,
  };
  const p = predictHold(base);
  assert.ok(p.p10 <= p.p50 && p.p50 <= p.p90);
  assert.equal(p.histogram.reduce((s, c) => s + c, 0), 400);
  assert.ok(p.recommendedDelay <= p.capMin);
  assert.ok(p.recommendedDelay > 0, "a 60-min stoppage should advise a delay");
  const tight = predictHold({ ...base, remainingAfter: 13 });
  assert.equal(tight.capMin, 0, "no slack, no delay");
  assert.equal(tight.recommendedDelay, 0);
  const blind = predictHold({ ...base, meterOffline: true });
  assert.ok(blind.meltSigma > p.meltSigma, "meter loss widens melt uncertainty");
});

test("urgent order: twin runs into overtime; accepted re-plan does not", () => {
  const order: Disruption = { id: "o1", kind: "urgent_order", at: 560, magnitude: 1 };
  const { sim } = autoRespond([order]);
  const adv = sim.act.advisories.find((a) => a.kind === "replan");
  assert.ok(adv?.replan);
  const n = totals(sim.none, 1080);
  const a = totals(sim.act, 1080);
  assert.equal(n.heats, 13);
  assert.ok(n.lastPour > SHIFT_END, "twin pours after 22:00");
  assert.equal(a.heats, 13);
  assert.ok(a.lastPour <= n.lastPour);
  const ids = adv.replan.guardrails.map((g) => g.id).sort();
  assert.deepEqual(ids, ["completion", "production", "qa", "reject"]);
});

test("standby compressor switched off saves its unloaded power", () => {
  const idle: Disruption = { id: "c1", kind: "compressor_idle", at: 250 };
  const { sim } = autoRespond([idle]);
  const n = totals(sim.none, 1080);
  const a = totals(sim.act, 1080);
  const offAt = 250 + 10 + 2 + 3;
  const expected = (11 * (1080 - offAt)) / 60;
  assert.ok(Math.abs(n.compressorKwh - a.compressorKwh - expected) < 0.5);
});

test("meter loss marks minutes offline only for the chosen meter", () => {
  const d: Disruption = { id: "m1", kind: "meter_loss", at: 100, durationMin: 30, meter: "furnace" };
  const f = meterOk([d], "furnace");
  const i = meterOk([d], "incomer");
  assert.equal(f[99], 1);
  assert.equal(f[100], 0);
  assert.equal(f[129], 0);
  assert.equal(f[130], 1);
  assert.equal(i[110], 1);
});

test("credit gate withholds savings when production or delivery is worse", () => {
  const sim = simulate({ seed: SEED, disruptions: [], responses: [] });
  const n = totals(sim.none, 1080);
  assert.equal(creditGate(n, { ...n, heats: n.heats - 1 }).credited, false);
  assert.equal(creditGate(n, { ...n, goodTonnes: n.goodTonnes - 0.1 }).credited, false);
  assert.equal(creditGate(n, { ...n, overtimeMin: n.overtimeMin + 10 }).credited, false);
  assert.equal(creditGate(n, { ...n, qaFails: n.qaFails + 1 }).credited, false);
  assert.equal(creditGate(n, { ...n, rs: n.rs - 100 }).credited, true);
});

test("supervisor reply parser: English and Tamil", () => {
  assert.deepEqual(parseReply("Yes, will delay", "prestart_hold"), { decision: "accept" });
  assert.deepEqual(parseReply("only 15 minutes", "prestart_hold"), { decision: "modify", minutes: 15 });
  assert.deepEqual(parseReply("No, start as planned", "prestart_hold"), { decision: "reject" });
  assert.deepEqual(parseReply("no problem", "compressor_idle"), { decision: "accept" });
  assert.deepEqual(parseReply("ஆம், தாமதிக்கிறேன்", "prestart_hold"), { decision: "accept" });
  assert.deepEqual(parseReply("௧௦ நிமிடம் மட்டும்", "prestart_hold"), { decision: "modify", minutes: 10 });
  assert.deepEqual(parseReply("இல்லை, இப்போது முடியாது", "air_leak"), { decision: "reject" });
  assert.deepEqual(parseReply("ஓவர்டைம் சரி", "replan", true), { decision: "overtime" });
  assert.deepEqual(parseReply("ஓவர்டைம் சரி", "replan", false), { decision: "accept" });
  assert.deepEqual(parseReply("hmm", "replan"), { decision: "unclear" });
});
