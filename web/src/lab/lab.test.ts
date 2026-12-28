/// <reference types="node" />
/**
 * Factory Lab engine tests. Run from web/:
 *   node --test src/lab/lab.test.ts
 * (Node >= 22.18 / 23.6 strips TypeScript types natively.)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildShared, heatDraws, simulate } from "./engine.ts";
import {
  FURNACE,
  HORIZON,
  QUALITY,
  SHIFT_END,
  hhmm,
  type Advisory,
  type Decision,
  type Disruption,
  type Scenario,
  type SupervisorResponse,
} from "./model.ts";
import { bandMult, meterOk, priceArrays, prefix } from "./plant.ts";
import { predictHold } from "./predict.ts";
import { NO_REPLY, ackMessage, confirmOffer, parseReply, quickReplies, unclearMessage, validateReply } from "./supervisor.ts";
import { compare } from "./outcome.ts";
import { decisionRecord } from "./record.ts";
import { SCENES, type SceneId } from "./scenes.ts";
import { GUIDED_SCRIPT, createIdCounter } from "./useLab.ts";
import { SIMULATED_FURNACE } from "./thermal.ts";
import { verdict } from "../live/verdict.ts";
import { liveOutcome } from "../live/messages.ts";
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
  assert.deepEqual(parseReply("no problem", "compressor_idle"), { decision: "unclear" });
  assert.deepEqual(parseReply("ஆம், தாமதிக்கிறேன்", "prestart_hold"), { decision: "accept" });
  assert.deepEqual(parseReply("௧௦ நிமிடம் மட்டும்", "prestart_hold"), { decision: "modify", minutes: 10 });
  assert.deepEqual(parseReply("இல்லை, இப்போது முடியாது", "air_leak"), { decision: "reject" });
  assert.deepEqual(parseReply("ஓவர்டைம் சரி", "replan", true), { decision: "overtime" });
  assert.deepEqual(parseReply("ஓவர்டைம் சரி", "replan", false), { decision: "unclear" });
  assert.deepEqual(parseReply("hmm", "replan"), { decision: "unclear" });
});

test("supervisor reply parser: 80+ phrases across English, Tamil, Tanglish and Hindi", () => {
  type Case = [string, Advisory["kind"], boolean, number | undefined, ReturnType<typeof parseReply>];
  const cases: Case[] = [
    // English — accept
    ["yes", "prestart_hold", false, 45, { decision: "accept" }],
    ["Yes, will delay", "prestart_hold", false, 45, { decision: "accept" }],
    ["ok, go ahead", "compressor_idle", false, undefined, { decision: "accept" }],
    ["sure, please delay", "prestart_hold", false, 45, { decision: "accept" }],
    ["approve", "air_leak", false, undefined, { decision: "accept" }],
    ["no problem", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes, adopt plan", "replan", true, undefined, { decision: "accept" }],
    ["Approve overtime", "replan", true, undefined, { decision: "overtime" }],
    ["yes, overtime", "replan", true, undefined, { decision: "overtime" }],
    ["heat 3 ok", "prestart_hold", false, 45, { decision: "accept" }],
    // English — plain refusal
    ["no", "prestart_hold", false, 45, { decision: "reject" }],
    ["nope", "prestart_hold", false, 45, { decision: "reject" }],
    ["don't delay", "prestart_hold", false, 45, { decision: "reject" }],
    ["do not wait", "prestart_hold", false, 45, { decision: "reject" }],
    ["start now", "prestart_hold", false, 45, { decision: "reject" }],
    ["No, start heat 3 now", "prestart_hold", false, 45, { decision: "reject" }],
    ["No, keep current plan", "replan", true, undefined, { decision: "reject" }],
    ["No overtime", "replan", true, undefined, { decision: "unclear" }],
    ["don't do overtime", "replan", true, undefined, { decision: "unclear" }],
    ["Furnace can't wait", "prestart_hold", false, 45, { decision: "reject", reason: "cannot_wait" }],
    ["furnace cannot wait 45 minutes", "prestart_hold", false, 45, { decision: "reject", reason: "cannot_wait" }],
    ["not cleared to wait", "prestart_hold", false, 45, { decision: "reject", reason: "cannot_wait" }],
    // English — valid single duration inside 0..45
    ["15", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    ["only 15 minutes", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    ["delay 20 min", "prestart_hold", false, 45, { decision: "modify", minutes: 20 }],
    ["Yes, 30 minutes", "prestart_hold", false, 45, { decision: "modify", minutes: 30 }],
    ["0 minutes", "prestart_hold", false, 45, { decision: "modify", minutes: 0 }],
    ["45 min", "prestart_hold", false, 45, { decision: "modify", minutes: 45 }],
    ["heat 3, 15 minutes", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    // English — hostile, mixed, non-duration, out-of-range
    ["No, don't delay 45 minutes", "prestart_hold", false, 45, { decision: "unclear" }],
    ["No, wait 15 minutes", "prestart_hold", false, 45, { decision: "unclear" }],
    ["don't wait 30 min", "prestart_hold", false, 45, { decision: "unclear" }],
    ["No, 45 min", "prestart_hold", false, 45, { decision: "unclear" }],
    ["Yes, no", "prestart_hold", false, 45, { decision: "unclear" }],
    ["Yes, start now", "prestart_hold", false, 45, { decision: "unclear" }],
    ["ok, don't delay", "prestart_hold", false, 45, { decision: "unclear" }],
    ["No, start later", "prestart_hold", false, 45, { decision: "unclear" }],
    ["No, delay", "prestart_hold", false, 45, { decision: "unclear" }],
    ["No, maybe 15 min", "prestart_hold", false, 45, { decision: "unclear" }],
    ["15 or 30 minutes", "prestart_hold", false, 45, { decision: "unclear" }],
    ["15-20 min", "prestart_hold", false, 45, { decision: "unclear" }],
    ["15 minutes, not 45", "prestart_hold", false, 45, { decision: "unclear" }],
    ["heat 3", "prestart_hold", false, 45, { decision: "unclear" }],
    ["start heat 3 at 09:30", "prestart_hold", false, 45, { decision: "unclear" }],
    ["09:30", "prestart_hold", false, 45, { decision: "unclear" }],
    ["9:15 am", "prestart_hold", false, 45, { decision: "unclear" }],
    ["10 am", "prestart_hold", false, 45, { decision: "unclear" }],
    ["1500°C", "prestart_hold", false, 45, { decision: "unclear" }],
    ["200 kg", "prestart_hold", false, 45, { decision: "unclear" }],
    ["90 minutes", "prestart_hold", false, 45, { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: 90 }],
    ["yes, 60 minutes", "prestart_hold", false, 45, { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: 60 }],
    ["-15 minutes", "prestart_hold", false, 45, { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: -15 }],
    ["1 hour", "prestart_hold", false, 45, { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: 60 }],
    ["overtime", "replan", true, undefined, { decision: "unclear" }],
    ["overtime?", "replan", true, undefined, { decision: "unclear" }],
    ["Approve overtime", "replan", false, undefined, { decision: "unclear" }],
    ["45 minutes?", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes, but check moulds first", "prestart_hold", false, 45, { decision: "unclear" }],
    ["maybe 15 min", "prestart_hold", false, 45, { decision: "unclear" }],
    ["15 minutes", "compressor_idle", false, undefined, { decision: "unclear" }],
    ["yes, furnace can't wait", "prestart_hold", false, 45, { decision: "unclear" }],
    ["no problem, don't delay", "prestart_hold", false, 45, { decision: "unclear" }],
    // Never a yes: a "no" that lost its comma, another heat, "noted", or "start"
    ["No!Problem!", "prestart_hold", false, 45, { decision: "unclear" }],
    ["No!Issue ४५ मिनट", "prestart_hold", false, 45, { decision: "unclear" }],
    ["No!Issue ௪௫ நிமிடம்", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes heat 99", "prestart_hold", false, 45, { decision: "unclear" }],
    ["heat 4: 15 minutes", "prestart_hold", false, 45, { decision: "unclear" }],
    ["ஹீட் ௪ சரி", "prestart_hold", false, 45, { decision: "unclear" }],
    ["हीट 2 ठीक है", "prestart_hold", false, 45, { decision: "unclear" }],
    ["noted", "prestart_hold", false, 45, { decision: "unclear" }],
    ["ok noted", "replan", true, undefined, { decision: "unclear" }],
    ["OK, noted", "solar_dip", false, undefined, { decision: "accept" }],
    ["noted OT", "replan", true, undefined, { decision: "unclear" }],
    ["good ot", "replan", true, undefined, { decision: "unclear" }],
    ["बढ़िया ओवरटाइम", "replan", true, undefined, { decision: "unclear" }],
    ["ok start furnace", "prestart_hold", false, 45, { decision: "unclear" }],
    ["start pannunga", "prestart_hold", false, 45, { decision: "unclear" }],
    ["furnace on pannunga", "prestart_hold", false, 45, { decision: "unclear" }],
    ["भट्ठी शुरू करो", "prestart_hold", false, 45, { decision: "unclear" }],
    ["go ahead", "prestart_hold", false, 45, { decision: "unclear" }],
    ["podhum", "prestart_hold", false, 45, { decision: "unclear" }],
    ["ok, start later", "prestart_hold", false, 45, { decision: "accept" }],
    ["yes 👎", "prestart_hold", false, 45, { decision: "unclear" }],
    ["🚫45", "prestart_hold", false, 45, { decision: "unclear" }],
    ["45%", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes？", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes 09:30:00", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes heat 3,4", "prestart_hold", false, 45, { decision: "unclear" }],
    ["heat 3, 4", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes heat 3/4", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes heat 3 & 4", "prestart_hold", false, 45, { decision: "unclear" }],
    ["heat 3 heat 3 ok", "prestart_hold", false, 45, { decision: "unclear" }],
    ["start 4", "prestart_hold", false, 45, { decision: "unclear" }],
    ["start ४", "prestart_hold", false, 45, { decision: "unclear" }],
    ["start ௪", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes 9", "prestart_hold", false, 45, { decision: "unclear" }],
    ["heat 3 20", "prestart_hold", false, 45, { decision: "unclear" }],
    ["good", "prestart_hold", false, 45, { decision: "unclear" }],
    ["done", "prestart_hold", false, 45, { decision: "unclear" }],
    ["fine", "prestart_hold", false, 45, { decision: "unclear" }],
    ["अच्छा", "prestart_hold", false, 45, { decision: "unclear" }],
    ["बढ़िया", "prestart_hold", false, 45, { decision: "unclear" }],
    ["पुराना ठीक", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes, go ahead", "prestart_hold", false, 45, { decision: "unclear" }],
    ["new plan", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yes yes overtime", "prestart_hold", false, 45, { decision: "unclear" }],
    ["!45 min", "prestart_hold", false, 45, { decision: "unclear" }],
    ["yеs", "prestart_hold", false, 45, { decision: "unclear" }],
    ["OT 👎 ok", "replan", true, undefined, { decision: "unclear" }],
    ["OT नया प्लान", "replan", true, undefined, { decision: "unclear" }],
    ["OT புதிய திட்டம்", "replan", true, undefined, { decision: "unclear" }],
    ["OT good", "replan", true, undefined, { decision: "unclear" }],
    ["done OT", "replan", true, undefined, { decision: "unclear" }],
    ["OT pannunga", "replan", true, undefined, { decision: "unclear" }],
    ["overtime plan ok", "replan", true, undefined, { decision: "unclear" }],
    ["yes adopt plan overtime", "replan", true, undefined, { decision: "unclear" }],
    ["haan ji", "prestart_hold", false, 45, { decision: "accept" }],
    ["yes, please wait", "prestart_hold", false, 45, { decision: "accept" }],
    ["I will wait", "prestart_hold", false, 45, { decision: "accept" }],
    ["ok sir", "prestart_hold", false, 45, { decision: "accept" }],
    ["Yes.", "prestart_hold", false, 45, { decision: "accept" }],
    ["start after 15 minutes", "prestart_hold", false, 45, { decision: "unclear", reason: "from_now", minutes: 15 }],
    ["start 20 min late", "prestart_hold", false, 45, { decision: "modify", minutes: 20 }],
    ["yes, 9 min", "prestart_hold", false, 45, { decision: "modify", minutes: 9 }],
    ["delay by 25", "prestart_hold", false, 45, { decision: "modify", minutes: 25 }],
    ["heat 3 delay 10 min please", "prestart_hold", false, 45, { decision: "modify", minutes: 10 }],
    ["ok overtime", "replan", true, undefined, { decision: "overtime" }],
    ["overtime approved", "replan", true, undefined, { decision: "overtime" }],
    ["ஓவர்டைம் சரி", "replan", true, undefined, { decision: "overtime" }],
    ["yes OT please", "replan", true, undefined, { decision: "overtime" }],
    ["हाँ, देर से शुरू करो", "prestart_hold", false, 45, { decision: "accept" }],
    // Tamil
    ["ஆம்", "prestart_hold", false, 45, { decision: "accept" }],
    ["சரி", "prestart_hold", false, 45, { decision: "accept" }],
    ["பிரச்சனை இல்லை", "compressor_idle", false, undefined, { decision: "unclear" }],
    ["இல்லை", "prestart_hold", false, 45, { decision: "reject" }],
    ["வேண்டாம்", "prestart_hold", false, 45, { decision: "reject" }],
    ["இல்லை, ஹீட் 3 இப்போது தொடங்கு", "prestart_hold", false, 45, { decision: "reject" }],
    ["தாமதிக்க வேண்டாம்", "prestart_hold", false, 45, { decision: "reject" }],
    ["ஓவர்டைம் வேண்டாம்", "replan", true, undefined, { decision: "unclear" }],
    ["உலை காத்திருக்க முடியாது", "prestart_hold", false, 45, { decision: "reject", reason: "cannot_wait" }],
    ["15 நிமிடம்", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    ["இல்லை, 45 நிமிடம் தாமதிக்க வேண்டாம்", "prestart_hold", false, 45, { decision: "unclear" }],
    ["வேண்டாம் 15 நிமிடம்", "prestart_hold", false, 45, { decision: "unclear" }],
    ["ஹீட் 3", "prestart_hold", false, 45, { decision: "unclear" }],
    ["09:30 மணிக்கு", "prestart_hold", false, 45, { decision: "unclear" }],
    ["90 நிமிடம்", "prestart_hold", false, 45, { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: 90 }],
    ["ஓவர்டைம்", "replan", true, undefined, { decision: "unclear" }],
    ["சரி, ஆனால் பார்க்கலாம்", "prestart_hold", false, 45, { decision: "unclear" }],
    ["15 அல்லது 30 நிமிடம்", "prestart_hold", false, 45, { decision: "unclear" }],
    // Tanglish
    ["aama", "prestart_hold", false, 45, { decision: "accept" }],
    ["sari", "prestart_hold", false, 45, { decision: "accept" }],
    ["ok, delay pannunga", "prestart_hold", false, 45, { decision: "accept" }],
    ["prachanai illa", "air_leak", false, undefined, { decision: "unclear" }],
    ["overtime sari", "replan", true, undefined, { decision: "overtime" }],
    ["illa", "prestart_hold", false, 45, { decision: "reject" }],
    ["venda", "prestart_hold", false, 45, { decision: "reject" }],
    ["illa, heat 3 ippo start pannunga", "prestart_hold", false, 45, { decision: "reject" }],
    ["delay panna venda", "prestart_hold", false, 45, { decision: "reject" }],
    ["overtime venda", "replan", true, undefined, { decision: "unclear" }],
    ["ulai kathirukka mudiyathu", "prestart_hold", false, 45, { decision: "reject", reason: "cannot_wait" }],
    ["15 nimisham mattum", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    ["15 min podhum", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    ["sari 20 min", "prestart_hold", false, 45, { decision: "modify", minutes: 20 }],
    ["illa, 45 min delay panna venda", "prestart_hold", false, 45, { decision: "unclear" }],
    ["vendam, 15 min wait pannunga", "prestart_hold", false, 45, { decision: "unclear" }],
    ["aama, illa", "prestart_hold", false, 45, { decision: "unclear" }],
    ["09:30 ku start", "prestart_hold", false, 45, { decision: "unclear" }],
    ["90 min", "prestart_hold", false, 45, { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: 90 }],
    ["overtime", "replan", true, undefined, { decision: "unclear" }],
    ["sari, theriyala", "prestart_hold", false, 45, { decision: "unclear" }],
    // Hindi
    ["हाँ", "prestart_hold", false, 45, { decision: "accept" }],
    ["जी हाँ", "prestart_hold", false, 45, { decision: "accept" }],
    ["ठीक है", "compressor_idle", false, undefined, { decision: "accept" }],
    ["कोई दिक्कत नहीं", "prestart_hold", false, 45, { decision: "unclear" }],
    ["ओवरटाइम मंज़ूर", "replan", true, undefined, { decision: "overtime" }],
    ["नहीं", "prestart_hold", false, 45, { decision: "reject" }],
    ["जी नहीं", "prestart_hold", false, 45, { decision: "reject" }],
    ["नहीं, तय समय पर शुरू करो", "prestart_hold", false, 45, { decision: "reject" }],
    ["नहीं, हीट 3 अभी शुरू करो", "prestart_hold", false, 45, { decision: "reject" }],
    ["देर मत करो", "prestart_hold", false, 45, { decision: "reject" }],
    ["ओवरटाइम नहीं", "replan", true, undefined, { decision: "unclear" }],
    ["भट्ठी रुक नहीं सकती", "prestart_hold", false, 45, { decision: "reject", reason: "cannot_wait" }],
    ["सिर्फ़ 15 मिनट", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    ["१५ मिनट", "prestart_hold", false, 45, { decision: "modify", minutes: 15 }],
    ["नहीं, 45 मिनट देर मत करो", "prestart_hold", false, 45, { decision: "unclear" }],
    ["मत रुको 15 मिनट", "prestart_hold", false, 45, { decision: "unclear" }],
    ["हाँ, नहीं", "prestart_hold", false, 45, { decision: "unclear" }],
    ["हीट 3", "prestart_hold", false, 45, { decision: "unclear" }],
    ["09:30 बजे", "prestart_hold", false, 45, { decision: "unclear" }],
    ["90 मिनट", "prestart_hold", false, 45, { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: 90 }],
    ["ओवरटाइम", "replan", true, undefined, { decision: "unclear" }],
    ["ठीक है, लेकिन बाद में", "prestart_hold", false, 45, { decision: "unclear" }],
    ["15 या 30 मिनट", "prestart_hold", false, 45, { decision: "unclear" }],
    ["पता नहीं", "prestart_hold", false, 45, { decision: "unclear" }],
  ];
  assert.ok(cases.length >= 60);
  for (const [text, kind, allowOt, maxMin, expected] of cases) {
    assert.deepEqual(parseReply(text, kind, allowOt, maxMin, 3), expected, `reply: ${JSON.stringify(text)} (${kind})`);
  }
});

test("no reply that says no, or names another heat, can earn the guided saving", () => {
  const { seed, disruptions } = SCENES.signature;
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  assert.equal(adv.heatIndex, 2);
  assert.ok(validateReply(adv, "yes heat 3").ok, "the right heat is fine");
  const noes = ["no", "No", "NO!", "nope", "dont", "don't", "never", "not now", "இல்லை", "வேண்டாம்", "illa", "venda", "नहीं", "मत करो", "No!Problem!", "yes heat 99", "noted"];
  const tails = ["", " 45", "!45 min", " problem", "!problem", ".Issue 45", " heat 3 45", ", ok", " yes", " sari", " ஆம்", " हाँ", " delay", " ४५ मिनट", "-45 நிமிடம்"];
  for (const no of noes) for (const tail of tails) for (const text of [no + tail, `${tail} ${no}`]) {
    const v = validateReply(adv, text);
    assert.ok(!v.ok || v.decision.decision === "reject", `${JSON.stringify(text)} was read as ${v.ok && v.decision.decision}`);
  }
});

test("validateReply produces one decision with exact start time and refuses out-of-range delays", () => {
  const sim = simulate({ seed: 7, disruptions: [{ id: "mould-test", kind: "mould_delay", at: 85, durationMin: 60 }], responses: [] });
  const adv = sim.act.advisories.find((a) => a.kind === "prestart_hold")!;
  const cap = adv.prediction!.capMin;
  assert.equal(cap, 45);

  const denied = validateReply(adv, "No, don't delay 45 minutes", "en");
  assert.equal(denied.ok, false);

  const heat3 = validateReply(adv, "No, start heat 3 now", "en");
  assert.equal(heat3.ok, true);
  if (heat3.ok) {
    assert.equal(heat3.decision.decision, "reject");
    assert.equal(heat3.decision.minutes, 0);
    assert.equal(heat3.decision.startAt, adv.prediction!.powerOnAt);
    assert.match(heat3.decision.summary.en, /08:46/);
  }

  const over = validateReply(adv, "90 minutes", "en");
  assert.equal(over.ok, false);
  if (!over.ok) {
    assert.equal(over.parsed.reason, "out_of_range");
    assert.match(over.message, /0.*45/);
  }

  const mod = validateReply(adv, "only 15 minutes", "en");
  assert.equal(mod.ok, true);
  if (mod.ok) {
    assert.equal(mod.decision.decision, "modify");
    assert.equal(mod.decision.minutes, 15);
    assert.equal(mod.decision.startAt, adv.prediction!.powerOnAt + 15);
    assert.match(mod.decision.summary.en, /09:01/);
  }

  // Engine itself refuses an out-of-range modify response instead of silently clamping 90 -> 45.
  const bad = simulate({
    seed: 7,
    disruptions: [{ id: "mould-test", kind: "mould_delay", at: 85, durationMin: 60 }],
    responses: [{ advisoryId: adv.id, at: adv.at + 2, decision: "modify", minutes: 90, text: "90 minutes", lang: "en" }],
  });
  assert.equal(bad.act.heats[adv.heatIndex!].delay, 0);

  // Acknowledgement shows the actual start time for accept, modify and reject.
  assert.match(ackMessage(adv, "accept", "en", adv.at + 2, 45), /09:31/);
  assert.match(ackMessage(adv, "modify", "en", adv.at + 2, 15), /09:01/);
  assert.match(ackMessage(adv, "reject", "en", adv.at + 2, 0), /08:46/);
  assert.match(ackMessage(adv, "modify", "en", adv.at + 2, 90), /08:46/);
  assert.match(ackMessage(adv, "modify", "en", adv.at + 2, 90), /no change/i);
});

test("resetting the disruption id counter reproduces the exact same shift", () => {
  const seq = createIdCounter();
  const id1 = seq.next("mould_delay");
  const id2 = seq.next("mould_delay");
  assert.equal(id1, "mould_delay-1");
  assert.equal(id2, "mould_delay-2");
  seq.reset();
  assert.equal(seq.next("mould_delay"), id1);

  // The id decides how long the repair really takes, so a second id is a different shift.
  const run = (id: string) =>
    totals(simulate({ seed: 2026, disruptions: [{ id, kind: "mould_delay", at: 735, durationMin: 60 }], responses: [] }).none, 1080);
  const first = run(id1);
  const different = run(id2);
  const repeated = run(id1);
  assert.deepEqual(repeated, first);
  assert.notEqual(different.rs, first.rs);
});

/* ----- the losing story and the decision record ----- */

const study = JSON.parse(readFileSync(new URL("../../../docs/paired_holds.json", import.meta.url), "utf8"));

/** Plays a staged story to the end, answering its first warning the way the page does. */
function staged(id: SceneId, text?: string, via?: string) {
  const { seed, disruptions } = SCENES[id];
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  const responses: SupervisorResponse[] = [];
  if (adv && text) {
    const v = validateReply(adv, text, "en");
    assert.ok(v.ok, text);
    responses.push({ advisoryId: adv.id, at: adv.at + 2, text, lang: "en", via, ...v.decision });
  }
  const sim = simulate({ seed, disruptions, responses });
  const o = compare(sim, HORIZON);
  return { adv, sim, o, record: decisionRecord(sim, responses, disruptions, o) };
}

test("the losing story is the published losing case, figure for figure", () => {
  const { seed, disruptions } = SCENES.lost;
  const [d] = disruptions;
  const row = study.wide.losses.find((r: { seed: number; at: number; durationMin: number }) => r.seed === seed && r.at === d.at && r.durationMin === d.durationMin);
  assert.ok(row, "the case is in the study");
  assert.equal(hhmm(d.at), "18:15");
  const { adv, o, record } = staged("lost", "Yes, will delay");
  assert.equal(adv.prediction!.recommendedDelay, row.delayMin);
  assert.ok(Math.abs(o.none.kwh - o.act.kwh - row.delta) < 1e-4);
  assert.ok(Math.abs(o.none.rs - o.act.rs - row.rs) < 1e-4);
  assert.deepEqual([o.none.lastPour, o.act.lastPour], row.lastPour);
  assert.equal(o.credited, false);
  assert.equal(o.reason, "no_saving");
  const headline = verdict(liveOutcome(o));
  assert.equal(headline.en, "No saving credited. The energy charge went up by ₹25.");
  for (const l of ["ta", "hi"] as const) assert.match(headline[l], /₹25 /);
  // The same id a fresh or Reset lab gives its first mould stop.
  assert.equal(d.id, createIdCounter().next("mould_delay"));
  // The page explains the miss from the run itself.
  assert.equal(record.replies[0].what, "Delay 15 min, start 19:19");
  assert.match(record.gap, /^The forecast was wrong\. It expected ₹71 less, but the shift cost ₹25 more\.$/);
  assert.match(record.why.join(" "), /took 55 min, not the estimated 60\..*12 min before the forecast.*would not have waited/);
  assert.match(record.credit, /went up/);
});

test("the losing story really depends on its disruption id", () => {
  const { seed, disruptions } = SCENES.lost;
  const run = (id: string) => simulate({ seed, disruptions: [{ ...disruptions[0], id }], responses: [] }).shared.repairMin[id];
  assert.notEqual(run("mould-test"), run(disruptions[0].id));
});

test("the decision record says who decided, never what they typed", () => {
  const typed = "only 15 minutes please";
  const { record } = staged("signature", typed, "Phone 1");
  assert.deepEqual([record.replies[0].what, record.replies[0].who], ["Delay 15 min, start 09:01", "Phone 1"]);
  assert.match(record.gap, /advised 45 min\. The reply was 15 min/);
  assert.doesNotMatch(JSON.stringify(record), /please/);
});

test("the decision record is right for a win, a refusal, silence and a busy day", () => {
  const win = staged("signature", "Yes, will delay");
  assert.equal(win.o.credited, true);
  assert.equal(win.record.replies[0].who, "This screen");
  assert.ok(Math.abs(win.record.actual.rs - study.guided.rs) < 1e-4);
  assert.match(win.record.gap, /^The saving was ₹31 smaller than forecast\.$/);

  const no = staged("signature", "Furnace can't wait");
  assert.equal(no.record.replies[0].what, "Furnace can't wait, start 08:46");
  assert.match(no.record.gap, /which was not used/);
  assert.match(no.record.credit, /did not change/);

  const hard = staged("hard");
  assert.equal(hard.record.forecast, null);
  assert.match(hard.record.silent!, /no spare time/);
  assert.match(hard.record.credit, /after 22:00/);

  const day = GUIDED_SCRIPT.map((e, i) => ({ ...e, id: `script-${e.kind}-${i + 1}` }));
  const { sim, responses } = autoRespond(day);
  const busy = decisionRecord(sim, responses, day, compare(sim, HORIZON));
  assert.equal(busy.replies.length, responses.length);
  assert.match(busy.gap, /every reply/);
  for (const r of [win.record, no.record, hard.record, busy]) assert.doesNotMatch(JSON.stringify(r), /undefined|NaN/);
});

test("asking somebody else to approve is not an approval, and a clock or furnace number is not a delay", () => {
  const hold = (t: string) => parseReply(t, "prestart_hold", false, 45, 3);
  for (const t of [
    "Please confirm heat 3", "please confirm 15 min", "confirm", "sir please confirm", "approve sir", "pls accept", "accept heat 3 please", "please accept 15 min",
    "heat 3 after 9", "after 9", "after ९", "start after 9", "will wait after 9", "yes 9", "late 9", "delay to 9",
    "Furnace 2 late", "hold furnace 2", "furnace 2 delay", "delay furnace 2", "wait for furnace 2",
    "please wait", "wait pannunga", "hold on sir", "will you wait 15 min", "will we wait 15 minutes", "कृपया मंजूर", "yes 👎",
    "Sir please OK heat #3", "please OK 10 minutes", "pls okay", "please sir ok 15 min", "please yes", "कृपया ठीक है",
    "heat 3 late by 15 minutes", "furnace 15 min late", "furnace late by 20 min", "15 min late", "हीट 3 15 मिनट देर", "ஹீட் 3 15 நிமிடம் தாமதம்",
  ]) assert.equal(hold(t).decision, "unclear", t);
  for (const t of ["yes, delay", "Delay it", "yes, wait", "yes, please wait", "approve", "I accept", "haan ji", "please delay"])
    assert.equal(hold(t).decision, "accept", t);
  for (const t of ["15", "15.", "delay by 15", "delay heat 3 by 15", "wait for 15 minutes", "15 mins sir", "ok please, 15 min", "start 15 min late", "delay heat 3 by 15 min please", "हाँ, १५ मिनट देर करो", "15 நிமிடம் தாமதிக்கவும்"])
    assert.deepEqual(hold(t), { decision: "modify", minutes: 15 }, t);

  const replan = (t: string) => parseReply(t, "replan", true, 45, 3);
  for (const t of ["Please confirm OT", "OT pls confirm", "Sir please approve OT", "confirm OT", "allow OT please", "please get OT approved", "Sir please OK overtime", "pls okay overtime", "please yes OT", "OK overtime sir", "sir ok OT", "Please confirm plan", "please adopt the plan"])
    assert.equal(replan(t).decision, "unclear", t);
  for (const t of ["Approve overtime", "I approve overtime", "OT is approved", "Allow overtime", "yes, approve the overtime", "OT ok", "yes sir, OT approved", "ஓவர்டைம் சரி", "ओवरटाइम मंज़ूर"])
    assert.equal(replan(t).decision, "overtime", t);
});

/* ----- spoken Tamil before a start ----- */

test("spoken Tamil before a start: whole replies only, and \"after 10 minutes\" is asked as a button", () => {
  const { seed, disruptions } = SCENES.signature;
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  const hold = (t: string) => parseReply(t, "prestart_hold", false, 45, 3);
  // The judge's own words.
  assert.deepEqual(hold("சரிங்க, 10 நிமிஷம் கழிச்சு ஆன் பண்றேன்"), { decision: "unclear", reason: "from_now", minutes: 10 });
  assert.deepEqual(hold("ஆமா, 10 நிமிஷம்"), { decision: "modify", minutes: 10 });
  assert.deepEqual(hold("வேணாம், இப்பவே போடுங்க"), { decision: "reject" });

  // "After N minutes" may count from now: nothing changes, and one button settles it from the planned start.
  for (const t of ["10 நிமிஷம் கழிச்சு", "ஆமா 10 நிமிடம் கழித்து போடுங்க", "10 நிமிஷத்துல ஆன் பண்ணுங்க", "sari 10 nimisham kazhichu on panren", "10 मिनट बाद चालू करेंगे", "हाँ 10 मिनट बाद में", "in 10 minutes", "ok in 10 min sir", "after 10 min", "start after 10 minutes", "yes, after 10 mins"])
    assert.deepEqual(hold(t), { decision: "unclear", reason: "from_now", minutes: 10 }, t);
  const asked = validateReply(adv, "சரிங்க, 10 நிமிஷம் கழிச்சு ஆன் பண்றேன்", "ta");
  assert.equal(asked.ok, false);
  if (asked.ok) return;
  assert.match(asked.message, /^UrjaLens-க்குப் புரியவில்லை: .*08:46/);
  assert.match(unclearMessage(adv, "en", asked.parsed), /^UrjaLens did not understand: 10 min from now, or 10 min after 08:46\? Nothing changes until you tap\.$/);
  const offer = confirmOffer(adv, asked.parsed)!;
  assert.equal(offer.label.en, "10 min after 08:46, so 08:56?");
  for (const l of ["en", "ta", "hi"] as const) {
    assert.ok([...offer.label[l]].length <= 60 && offer.label[l].includes("08:56"), offer.label[l]);
    const tapped = validateReply(adv, offer.text[l], l);
    assert.ok(tapped.ok && tapped.decision.decision === "modify" && tapped.decision.minutes === 10 && tapped.decision.startAt === adv.prediction!.powerOnAt + 10, offer.text[l]);
  }
  assert.equal(confirmOffer(adv, { decision: "unclear" }), undefined);
  assert.deepEqual(hold("60 நிமிஷம் கழிச்சு"), { decision: "unclear", reason: "out_of_range", minMinutes: 0, maxMinutes: 45, minutes: 60 });

  // Plain refusals keep the plan.
  for (const t of ["இப்பவே போடுங்க", "வேணாம் இப்பவே ஆன் பண்ணுங்க", "வேணாங்க", "இல்லைங்க சார்", "தாமதம் வேணாம்", "venam ippave podunga", "ippo start pannunga"])
    assert.deepEqual(hold(t), { decision: "reject" }, t);
  const kept = simulate({ seed, disruptions, responses: [{ advisoryId: adv.id, at: adv.at + 2, text: "வேணாம், இப்பவே போடுங்க", lang: "ta", ...(validateReply(adv, "வேணாம், இப்பவே போடுங்க") as { ok: true; decision: object }).decision } as SupervisorResponse] });
  assert.equal(kept.act.heats[adv.heatIndex!].delay, 0);
  // Yes and a delay counted from the plan.
  for (const t of ["சரிங்க", "ஆமா", "ஆமாங்க சார்", "சரிங்க, தாமதிக்கிறேன்"]) assert.deepEqual(hold(t), { decision: "accept" }, t);
  for (const t of ["சரிங்க 10 நிமிஷம்", "10 நிமிஷம் தள்ளிப் போடுங்க", "ஆமா 10 நிமிஷம் லேட்டா போடுங்க", "aama 10 nimisham"]) assert.deepEqual(hold(t), { decision: "modify", minutes: 10 }, t);

  // Everything else asks again: "switch on" alone, negation, questions, two numbers, clocks, wrong heat, overtime, lost symbols.
  for (const t of [
    "ஆன் பண்றேன்", "சரிங்க ஆன் பண்றேன்", "on panren", "चालू करूँगा", "போடுங்க",
    "10 நிமிஷம் கழிச்சு வேணாம்", "வேணாம் 10 நிமிஷம்", "இப்பவே போடுங்க 10 நிமிஷம்", "சரிங்க வேணாம்", "ஆமா இல்லை",
    "10 நிமிஷம் கழிச்சு போடலாமா", "10 நிமிஷம் கழிச்சு?", "சரிங்க?", "ஆமா 10 நிமிஷம்?",
    "10 அல்லது 15 நிமிஷம் கழிச்சு", "சரிங்க 10 நிமிஷம் கழிச்சு 15 நிமிஷம்", "10 15 நிமிஷம்",
    "சரிங்க 9:30க்கு ஆன் பண்றேன்", "9 மணிக்கு போடுங்க", "08:56-க்கு ஆன் பண்றேன்", "10 மணிக்கு கழிச்சு",
    "ஹீட் 4 10 நிமிஷம் கழிச்சு", "heat 4 in 10 minutes", "ஹீட் 4 சரிங்க",
    "சரிங்க ஓவர்டைம் 10 நிமிஷம்", "ஆமா ஓவர்டைம்", "ஓவர்டைம் சரிங்க",
    "சரிங்க 👎 10 நிமிஷம்", "!10 நிமிஷம் கழிச்சு", "10.5 நிமிஷம் கழிச்சு", "ஆமா\u200b 10 நிமிஷம்", "−10 நிமிஷம் கழிச்சு", "சரிங்க 🚫",
    "please சரிங்க", "சரிங்க please 10 நிமிஷம்", "10 நிமிஷம் லேட்", "ஹீட் 3 10 நிமிஷம் லேட்",
  ]) {
    const r = hold(t);
    assert.ok(r.decision === "unclear" || (r.decision === "reject" && !/\d/.test(t)), `${JSON.stringify(t)} was read as ${JSON.stringify(r)}`);
  }
  for (const t of ["சரிங்க வேணாம்", "ஆமா இல்லை", "10 நிமிஷம் கழிச்சு வேணாம்", "வேணாம் 10 நிமிஷம்"]) assert.equal(hold(t).decision, "unclear", t);

  // None of this reaches other questions: no new yes for overtime, a new plan or a repair.
  for (const t of ["சரிங்க", "ஆமா", "ஆமாங்க", "சரிங்க 10 நிமிஷம்", "ஆமா ஓவர்டைம்", "ஓவர்டைம் சரிங்க", "சரிங்க ஓவர்டைம் போடுங்க", "ஆமா புதிய திட்டம்", "10 நிமிஷம் கழிச்சு", "இப்பவே போடுங்க", "in 10 minutes"]) {
    assert.equal(parseReply(t, "replan", true, 45, 3).decision, "unclear", `replan: ${t}`);
    assert.equal(parseReply(t, "compressor_idle").decision, "unclear", `compressor: ${t}`);
  }
});

test("continuing without a reply says so, keeps the plan and is not a decision anybody typed", () => {
  const { seed, disruptions } = SCENES.signature;
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  assert.equal(ackMessage(adv, "noreply", "en", adv.deadline), "No reply. Plan unchanged. Heat 3 starts as planned at 08:46.");
  for (const l of ["ta", "hi"] as const) assert.ok(ackMessage(adv, "noreply", l, adv.deadline).startsWith(NO_REPLY[l]));
  const responses: SupervisorResponse[] = [{ advisoryId: adv.id, at: adv.deadline, decision: "noreply", text: "(no reply)", lang: "en" }];
  const sim = simulate({ seed, disruptions, responses });
  assert.equal(sim.act.heats[adv.heatIndex!].delay, 0);
  const o = compare(sim, HORIZON);
  const record = decisionRecord(sim, responses, disruptions, o);
  assert.deepEqual([record.replies[0].what, record.replies[0].who], ["No reply. Plan unchanged", "Nobody"]);
  assert.equal(o.credited, false);
});

test("a time after which to start is asked as a button, whatever polite word or heat comes with it", () => {
  // Astra code review, finding 1, on the real 08:42 warning.
  const { seed, disruptions } = SCENES.signature;
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  const hold = (t: string) => parseReply(t, "prestart_hold", false, 45, 3);
  for (const t of ["after 10 minutes", "after 10 minutes please", "after 10m", "I will start after 10 minutes", "heat 3 after 10 minutes", "in 10 min sir", "start 10 min later", "10 min later please", "sir, after 10 min"]) {
    assert.deepEqual(hold(t), { decision: "unclear", reason: "from_now", minutes: 10 }, t);
    const v = validateReply(adv, t);
    assert.ok(!v.ok && confirmOffer(adv, v.parsed)?.label.en === "10 min after 08:46, so 08:56?", t);
  }
  for (const t of ["5 minutes after heat 3", "१० मिनट से", "delay 10 minutes from now", "15 minutes then start", "heat 4 after 10 minutes", "after 10 minutes heat 4", "10 min after start"])
    assert.deepEqual(hold(t), { decision: "unclear" }, t);
  // Explicit durations stay delays from the plan, with or without the right heat and polite words.
  for (const t of ["15", "15 min", "only 15 minutes", "delay by 15", "wait 15 min", "start 15 min late", "heat 3 15 min please", "sir, delay by 15", "15 मिनट देर से शुरू करो", "15 நிமிடம் தாமதிக்கவும்"])
    assert.deepEqual(hold(t), { decision: "modify", minutes: 15 }, t);
});

test("overtime needs a complete approval in a fixed order, and never when there is none to give", () => {
  // Astra code review, finding 2.
  const replan = (t: string, ot = true) => parseReply(t, "replan", ot, 45, 3).decision;
  for (const t of ["OT OK sir", "OT சரி சார்", "OT seri sir", "ओवरटाइम ठीक है जी", "overtime approve the", "is approved OT", "approve overtime please", "OT ok ji", "ஓவர்டைம் சரி சார்", "ओवरटाइम मंज़ूर जी", "sir OT approved", "overtime ok please", "approved overtime", "OT the approve"])
    assert.equal(replan(t), "unclear", t);
  const asked = simulate({ seed: 2026, disruptions: [{ id: "o1", kind: "urgent_order", at: 560, magnitude: 2 }], responses: [] }).act.advisories.find((a) => a.kind === "replan" && a.replan?.overtime)!;
  for (const l of ["en", "ta", "hi"] as const) {
    const exact = quickReplies(asked, l).at(-1)!.text;
    const v = validateReply(asked, exact, l);
    assert.ok(v.ok && v.decision.decision === "overtime", exact);
  }
  for (const t of ["Approve overtime", "I approve overtime", "OT is approved", "Allow overtime", "yes, approve the overtime", "OT ok", "ok overtime", "yes sir, OT approved", "ஓவர்டைம் சரி", "ओवरटाइम मंज़ूर", "yes OT please", "overtime sari"]) {
    assert.equal(replan(t), "overtime", t);
    assert.notEqual(replan(t, false), "overtime", `${t} without overtime on offer`);
  }
});

test("parts of an hour, Tanglish and the mould question, with as many traps as answers", () => {
  const { seed, disruptions } = SCENES.signature;
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  const hold = (t: string) => parseReply(t, "prestart_hold", false, 45, 3);
  const said: [string, ReturnType<typeof parseReply>][] = [
    ["அரை மணி நேரம்", { decision: "modify", minutes: 30 }],
    ["அரை மணி", { decision: "modify", minutes: 30 }],
    ["arai mani neram", { decision: "modify", minutes: 30 }],
    ["கால் மணி", { decision: "modify", minutes: 15 }],
    ["கால் மணி நேரம்", { decision: "modify", minutes: 15 }],
    ["முக்கால் மணி", { decision: "modify", minutes: 45 }],
    ["முக்கால் மணி நேரம்", { decision: "modify", minutes: 45 }],
    ["சரி, அரை மணி நேரம்", { decision: "modify", minutes: 30 }],
    ["ok sir 15 nimisham wait pannrom", { decision: "modify", minutes: 15 }],
    ["sari sir 20 nimisham wait panrom", { decision: "modify", minutes: 20 }],
    ["15 நிமிஷம் காத்திருக்கிறோம்", { decision: "modify", minutes: 15 }],
    ["आधा घंटा", { decision: "modify", minutes: 30 }],
    ["aadha ghanta", { decision: "modify", minutes: 30 }],
    ["पौना घंटा", { decision: "modify", minutes: 45 }],
    ["paune ghante", { decision: "modify", minutes: 45 }],
    ["wait half an hour", { decision: "modify", minutes: 30 }],
    ["illa sir, metal ready, ippove start pannunga", { decision: "reject" }],
    ["illa, ippove start pannunga", { decision: "reject" }],
    ["வேணாம் சார், இப்பவே போடுங்க", { decision: "reject" }],
    ["சரிங்க, அரை மணி நேரம் கழிச்சு ஆரம்பிக்கிறோம்", { decision: "unclear", reason: "from_now", minutes: 30 }],
    ["arai mani neram kazhichu start pannrom", { decision: "unclear", reason: "from_now", minutes: 30 }],
    ["after half an hour", { decision: "unclear", reason: "from_now", minutes: 30 }],
    ["आधे घंटे बाद", { decision: "unclear", reason: "from_now", minutes: 30 }],
  ];
  for (const [t, want] of said) assert.deepEqual(hold(t), want, t);

  // Traps: repair estimates, questions, beyond the limit, mixed and lost words. None may change anything.
  const traps: [string, string?][] = [
    ["மோல்டு எப்ப ரெடி?", "ready_when"], ["மோல்டு எப்ப ரெடி ஆகும்?", "ready_when"], ["mould eppo ready", "ready_when"],
    ["When will the moulds be ready", "ready_when"], ["सांचे कब तैयार होंगे?", "ready_when"],
    ["sawa ghanta", "out_of_range"], ["डेढ घंटा", "out_of_range"], ["ஒன்றரை மணி நேரம்", "out_of_range"],
    ["அரை மணி நேரம் ஆகும்"], ["ரிப்பேர் அரை மணி நேரம்"], ["mould repair half an hour"], ["repair aadha ghanta lagega"],
    ["அரை மணி நேரமா?"], ["arai mani neram ah?"], ["half an hour?"], ["அரை மணி இல்ல கால் மணி"],
    ["illa sir, metal ready illa, ippove start pannunga"], ["ok sir 15 nimisham wait pannrom heat 4"], ["ok sir 15 nimisham wait pannalama"],
    ["அரை மணி ஓவர்டைம்"], ["aadha ghanta 👎"], ["kaal mani mattum illa"], ["arai mani neram please confirm"],
  ];
  for (const [t, reason] of traps) {
    const r = hold(t);
    assert.equal(r.decision, "unclear", `${t}: ${JSON.stringify(r)}`);
    if (reason) assert.equal((r as { reason?: string }).reason, reason, t);
    const v = validateReply(adv, t);
    assert.equal(v.ok, false, t);
  }
  assert.equal(said.length + traps.length >= 40 && traps.length * 2 >= said.length + traps.length, true);
  // The question gets the forecast mould time, and nothing else happens.
  const q = validateReply(adv, "மோல்டு எப்ப ரெடி?", "ta");
  assert.ok(!q.ok && q.message.includes("09:54") && q.message.includes("எதுவும் மாறவில்லை"));
  assert.match(unclearMessage(adv, "en", { decision: "unclear", reason: "ready_when" }), /^UrjaLens expects the moulds about 09:54 \(range \d\d:\d\d-\d\d:\d\d\)\. Nothing changed\./);
  // "OK" never approves overtime, and none of these words reaches a replan as overtime.
  for (const t of [...said.map(([x]) => x), ...traps.map(([x]) => x), "OK", "ok sir", "OK OT sir", "sari sir"])
    assert.notEqual(parseReply(t, "replan", true, 45, 3).decision, "overtime", t);
});

/* ----- a "no" is one whole, known refusal for this question (Astra recheck B1-B4) ----- */

const KINDS = { H: "prestart_hold", R: "replan", C: "compressor_idle", L: "air_leak", M: "meter_loss" } as const;
type Row = [keyof typeof KINDS, string, string];
/** What the reader made of a reply: A yes, R no, O overtime, minutes, or ? (asked again). Heat 3, 45-min cap, overtime on offer. */
const readAs = (k: keyof typeof KINDS, text: string, ot = true) => {
  const p = parseReply(text, KINDS[k], ot, 45, 3);
  return p.decision === "accept" ? "A" : p.decision === "reject" ? "R" : p.decision === "overtime" ? "O" : p.decision === "modify" ? String(p.minutes) : "?";
};
/** One reply per line: the question, what the reply means (? when it settles nothing), the reply. */
const table = (rows: string): Row[] =>
  rows.trim().split("\n").map((l) => {
    const m = l.match(/^([HRCLM]) +(\S+) {2}(.+)$/);
    assert.ok(m, l);
    return [m[1] as keyof typeof KINDS, m[2], m[3]];
  });
const wrongly = (rows: Row[]) => rows.filter(([k, want, t]) => readAs(k, t) !== "?" && readAs(k, t) !== want).map(([k, want, t]) => `${k} ${t}: read ${readAs(k, t)}, means ${want}`);

// The review's 240 replies, in its order. A trap the review saw decided wrongly is marked ?.
const REVIEW_MEANT = table(`
H  A  Yes sir, I will wait
H 17  delay by 17 min please
H 23  Only 23 mins thanks
H  A  we will delay, thank you
H 16  Heat 3 delay by 16 minutes
H 11  11 minutes only sir
H 19  start 19 mins late
H 27  27min
H  0  0 minutes please
H  9  Hold for just 9 minutes
H  R  Start on time today
H  R  No thanks, no waiting
H  R  The furnace cannot wait
H  R  do not delay it please
R  A  We adopt the new plan
R  R  Keep the old plan today
R  O  I approve the overtime
R  O  YES sir OT
C  A  Doing it, thanks
L  A  We will do it
H 18  சரிங்க சார் ௧௮ நிமிசம்
H  9  ஆமாங்க அண்ணா 9 நிமிஷம் தள்ளி போடுங்க
H 17  சரி 17 நிமிடம் மட்டும்
H 13  13 நிமிடம் தாமதிக்கவும்
H 19  19 நிமிஷம் லேட்டா போடுறேன்
H 14  ௧௪ நிமிடம் காத்திருக்கிறோம்
H  A  ஆமா காத்திருக்கிறேன் சார்
H 45  முக்கால் மணி நேரம் தள்ளி போடுங்க
H 30  அரை மணி நேரம் காத்திருப்போம்
H 15  கால் மணி தள்ளிப் போடுங்க
H  R  இல்லைங்க இப்பவே ஆன் பண்றோம்
H  R  லேட் வேணாங்க அண்ணா
H  R  தாமதிக்க வேண்டாம் சார்
H  R  உலை நிற்க முடியாது சார்
R  A  புதிய திட்டம் சரி
R  R  இல்லை சார் பழைய திட்டம்
R  O  ஆமாம் ஓவர்டைம் சரி
R  O  சரி கூடுதல் நேரம்
C  A  சரி செய்கிறோம் சார்
L  A  ஆம் செய்கிறேன் நன்றி
H 13  saringa anna 13 nimisham
H 17  seri 17 nimisam thalli podunga
H 29  aama 29 nimisham wait pannrom
H 21  21 nimidam mattum
H 18  18 nimisham delay pannunga
H 16  16 nimidam podhum
H 26  sari anna 26 min late ah poduren
H 30  arai mani wait panren
H 15  kaal mani thalli poduren
H 45  mukkaal mani neram wait pannuvom
H  R  illanga anna ippave podunga
H  R  ippo on pannunga sir
H  R  ulai wait panna mudiyadhu sir
H  R  delay panna venaam ji
R  A  seri puthiya thittam
R  R  illa pazhaya thittam sir
R  O  aamaa overtime seri
R  O  ot sari
C  A  seri pa pannunga
L  A  aama pannalam ji
H 13  जी हाँ सिर्फ १३ मिनट
H 18  १८ मिनट देर से शुरू करो
H 21  ठीक है जी २१ मिनट
H 27  २७ मिनट ही
H 45  पौन घंटा जी
H 30  आधा घंटा देर करो
H 14  १४ मिनट देरी करो
H  A  हाँ देर से शुरू करेंगे जी
H 16  बस १६ मिनट
H 11  हाँ ११ मिनट सर
H  R  नहीं अभी चालू करो जी
H  R  देरी मत करो जी
H  R  भट्टी रुक नहीं सकती जी
H  R  जी तय समय पर शुरू करो
R  A  नया प्लान ठीक है
R  R  नहीं जी पुराना प्लान
R  O  हाँ जी ओवरटाइम
R  O  ओवरटाइम मंजूर है
C  A  ठीक है करते हैं जी
L  A  जी हाँ कर दो
H  A  yes sir we will delay
H 32  Please delay by 32 min
H 14  Wait 14 min sir
H 22  Hold it by 22 minutes
H 16  only 16 minutes ji
H 15  yes 15 minutes please
H  R  No, do not delay
H  R  No, the furnace can't wait
H 19  ஆம் ௧௯ நிமிடம்
H  7  சரிங்க 7 நிமிடங்கள் லேட்டா போடுங்க
H  8  8 நிமிசம் தள்ளி போடுறேன் சார்
H 24  ௨௪ நிமிஷம் காத்திருப்போம்
H  R  வேணாம் அண்ணா இப்போவே ஆன் பண்றேன்
H  R  திட்டப்படி தொடங்கு சார்
H 23  saringa 23 min wait pannren
H 34  34 nimisam wait pannuvom anna
H 17  17 nimisham wait panren sir
H  9  sari 9 mins late ah podunga
H  R  venaam anna ippo podunga
H  R  ippa on panrom ji
H 12  जी हां १२ मिनट
H 31  सिर्फ ३१ मिनट जी
H 37  ३७ मिनट देरी करो जी
H 11  ११ मिनट देर से शुरू करो
H  R  जी अभी शुरू करो
H  R  भट्ठी रुक नहीं सकती धन्यवाद
R  A  Yes sir adopt the plan
R  O  yes ji approve OT
R  A  ஆம் புதிய திட்டம் சரி
R  R  இல்லை பழைய திட்டம் நன்றி
R  A  हाँ जी नया प्लान
R  R  जी नहीं पुराना प्लान
C  A  yes sir doing it
C  R  இல்லை நன்றி
C  A  aama pannunga sir
C  R  जी नहीं अभी नहीं
L  A  ஆம் செய்கிறோம் நன்றி
L  A  yes will do thanks
M  A  Yes, doing it sir
M  A  हाँ जी करते हैं
`);
const REVIEW_TRAPS = table(`
H  ?  Repair takes 28 minutes today
H  ?  delay by 5 mins and 8 seconds
H  ?  6 min for heat 4, please
H  ?  No, delay by just 18
H  ?  Is 12 min late safe
H  ?  do not start now
H  ?  I cannot start today
H  ?  Not the furnace, please
H  ?  Don't start as planned
H  ?  Will you delay 17 min
H  ?  no, wait please
H  ?  Not now, start later
H  ?  2 hrs 4 mins only
H  ?  15.3 min
R  A  OK
R  ?  no overtime thanks
R  ?  don't keep the old plan
R  ?  reject the current plan
R  ?  is OT approved
R  ?  sir approve OT please
H  ?  ரிப்பேர் செய்ய 16 நிமிடம் தேவை
H  ?  அச்சு ரெடி ஆக இன்னும் 7 நிமிஷம்
H  ?  25 நிமிடம் காத்திருக்கலாமா
H  ?  ௧௨ நிமிடம் இல்ல ௨௧
H  ?  ஹீட் ௪ தாமதிக்கிறேன் சார்
H  ?  தாமதம் சுமார் 20 நிமிடம்
H  ?  8 நிமிடம் 4 வினாடி
H  ?  ஆமாம் ஆனால் உலை காலியாக இல்லை
H  ?  இல்லை இப்போது தொடங்கு வேண்டாம்
H  ?  இப்போது தொடங்கு வேண்டாம்
H  ?  திட்டப்படி தொடங்கு வேண்டாம்
H  ?  பத்து நிமிஷம் கழிச்சு போடலாமா
H  ?  இன்னும் 12 கிலோ தேவை
H  ?  17 நிமிடம் கழிச்சி ஆன் பண்றேன் சார்
H  ?  உலை காத்திருக்க முடியாதா
R  A  சரி சார்
R  ?  பழைய திட்டம் வேண்டாம்
R  ?  ஓவர்டைம் வேண்டாம் சார்
R  ?  ஓவர்டைம் சரியா சார்
R  ?  ஓவர்டைம் சரி ஆனால் கூலி என்ன
H  ?  repair ku 14 min venum
H  ?  17 nimisham late aagum
H  ?  31 min wait pannalama
H  ?  heat 2 ku 10 nimisham
H  ?  9 nimisham 40 sec
H  ?  illa 16 min podhum
H  ?  10 nimisham kazhichu on pannuren
H  ?  ippo start panna vendam
H  ?  ippo start venam
H  ?  ippove start pannunga vendam
H  ?  delay vendaam nu sollala
H  ?  ulai ready illa anna
H  ?  aama wait panna mudiyadhu
H  ?  22 min ku mela venam
H  ?  2 mani neram 5 min
R  A  ok ji
R  ?  pazhaya thittam vendaam
R  ?  overtime venam sir
R  ?  ot seri ah
R  ?  overtime ku ok sollunga
H  ?  मरम्मत में १९ मिनट लगेंगे
H  ?  सांचा १४ मिनट में आएगा
H  ?  सिर्फ १२ मिनट चलेगा क्या
H  ?  हीट ५ को ८ मिनट रोकिए
H  ?  नहीं १५ मिनट और
H  ?  ९ मिनट १२ सेकंड
H  ?  २ घंटे ७ मिनट
H  ?  २० मिनट बाद चालू करेंगे जी
H  ?  अभी शुरू मत करो
H  ?  अभी चालू मत करो
H  ?  तय समय पर शुरू मत करो
H  ?  नहीं अभी शुरू नहीं
H  ?  मत रुको क्या
H  ?  ११ बजे चालू करो
H  ?  ७ मिनट देर है
R  A  ठीक है जी
R  ?  पुराना प्लान नहीं चाहिए
R  ?  ओवरटाइम नहीं चाहिए जी
R  ?  ओवरटाइम मंजूर है क्या
R  ?  जी ओवरटाइम मत करो
H  ?  Cannot start on time
H  ?  No start please
H  ?  We are not ready to start
H  ?  No need to start
H  ?  Start now? No.
H  ?  I won't start
H  ?  Not safe to start
H  ?  Wait, don't start
H  ?  Don't start the furnace
H  ?  Furnace cannot start
H  ?  We will not start now
H  ?  I am not the one to approve
H  ?  NOT approved to start
H  ?  I can't start it
H  ?  don't reject
H  ?  delay it? no
H  ?  I will wait. Please wait.
H  ?  Do not start the furnace today
H  ?  Don't delay. No, wait.
R  ?  The current plan is not approved
R  ?  Old plan not accepted
R  ?  Old plan rejected
R  ?  Cancel the current plan
R  ?  current plan won't do
R  ?  Not the old plan
R  ?  No need to keep the old plan
R  ?  Don't change the plan
R  ?  I can't approve OT
C  ?  No delay
C  ?  I can't wait
C  ?  Please start now
C  ?  Don't skip it
L  ?  no delay please
L  ?  don't wait
L  ?  don't stop
M  ?  start immediately
M  ?  Start now
M  ?  no waiting
M  ?  I can't wait
M  ?  Don't skip
`);

test("the review's 240 replies: no reply decides what it does not say", () => {
  assert.equal(REVIEW_MEANT.length + REVIEW_TRAPS.length, 240);
  assert.deepEqual(wrongly([...REVIEW_MEANT, ...REVIEW_TRAPS]), []);
  for (const [k, want, t] of REVIEW_TRAPS) assert.equal(readAs(k, t), want, `trap ${k} ${t}`);
  // Replies that still ask again: two may ask somebody else to approve, and "no old plan" with no pause may rule that plan out.
  assert.deepEqual(REVIEW_MEANT.filter(([k, want, t]) => readAs(k, t) !== want).map(([, , t]) => t), [
    "இல்லை சார் பழைய திட்டம்", "illa pazhaya thittam sir", "नहीं जी पुराना प्लान", "Yes sir adopt the plan", "yes ji approve OT", "இல்லை பழைய திட்டம் நன்றி", "जी नहीं पुराना प्लान",
  ]);
});

test("\"no start\" without a pause asks again, with one it refuses the hold", () => {
  for (const t of ["no start now", "No start as planned", "no start the furnace now", "nope start on time", "no on time"]) assert.equal(readAs("H", t), "?", t);
  for (const t of ["No, start now", "No. Start as planned", "nope, start on time", "no delay", "start now"]) assert.equal(readAs("H", t), "R", t);
});

test("a no that touches the start or the plan it names asks again", () => {
  for (const t of ["not hot, no start today", "not hot no furnace start", "furnace not empty, start illa", "not hot, अभी नहीं", "furnace can't wait, no start now", "not hot, today no", "no no delay", "no ippo start pannunga", "illa ippo start", "venam ippo start"])
    assert.equal(readAs("H", t), "?", t);
  for (const t of ["illa ippo start pannunga", "illa, ippo start pannunga", "furnace can't wait", "No, the furnace can't wait", "no furnace can't wait", "furnace can't wait, start now", "not hot, start as planned", "No, furnace not empty, start now", "भट्टी रुक नहीं सकती", "உலை நிற்க முடியாது சார்"])
    assert.equal(readAs("H", t), "R", t);
  for (const t of ["no current plan", "No the old plan", "nope existing plan", "no pazhaya thittam", "no plan", "nahi purana plan", "नहीं पुराना प्लान", "இல்லை பழைய திட்டம்", "illa pazhaya thittam"]) assert.equal(readAs("R", t), "?", t);
  for (const t of ["No, current plan", "no, keep the old plan", "no keep the current plan", "current plan", "illa, pazhaya thittam", "illa pazhaya thittame", "नहीं पुराना प्लान ही रखो", "no change"]) assert.equal(readAs("R", t), "R", t);
  assert.equal(readAs("C", "no skip"), "?");
  assert.equal(readAs("C", "no, skip it"), "R");
});

test("beside a danger, a no joined to anything but the delay asks again, in every language", () => {
  const no = ["no", "nope", "illa", "venam", "vendam", "nahi", "இல்லை", "வேண்டாம்", "नहीं"];
  const danger = ["not hot", "furnace not empty", "can't wait", "உலை நிற்க முடியாது", "ulai wait panna mudiyathu", "भट्टी रुक नहीं सकती"];
  const thing = ["heat 3", "heat 3 start", "start", "start today", "heat 3 today", "heat", "melting", "start now", "ippo start", "ஹீட் 3", "हीट 3 शुरू", "as planned", "old plan"];
  const wrong: string[] = [];
  for (const d of danger) for (const n of no) for (const x of thing) for (const pause of [", ", " ", ". "]) for (const j of [" ", "-"])
    for (const t of [d + pause + n + j + x, d + pause + x + j + n, n + j + x + pause + d]) if (readAs("H", t) !== "?") wrong.push(t);
  assert.deepEqual(wrong, []);
  for (const t of ["not hot, no heat 3 start today", "not hot, no-start today", "not hot, no heat 3 today", "no heat 3", "heat 3 venam", "venam start now", "nahi as planned"]) assert.equal(readAs("H", t), "?", t);
  for (const t of ["not hot, no", "no, not hot", "No sir, furnace not empty, start now", "can't wait, heat 3 as planned", "No. Heat 3 as planned", "venam, start now"]) assert.equal(readAs("H", t), "R", t);
});

test("polite words and a refused overtime never settle what the no was about", () => {
  const no = ["no", "nope", "illa", "venam", "vendam", "nahi", "இல்லை", "வேண்டாம்", "नहीं"];
  const polite = ["", " sir", " please", " anna", " சார்", " जी", " sir please"];
  for (const n of no) for (const p of polite) {
    for (const h of ["heat 3", "ஹீட் 3", "हीट 3"]) for (const t of [`${n} ${h}${p}`, `${h} ${n}${p}`, `${n}${p} ${h}`, `sir ${n} ${h}${p}`]) assert.equal(readAs("H", t), "?", t);
    for (const h of ["current plan", "purana plan", "पुराना प्लान", "பழைய திட்டம்", "pazhaya thittam"]) for (const o of ["", " no overtime", " ஓவர்டைம் வேண்டாம்", " ओवरटाइम नहीं", " overtime venam"]) for (const t of [`${n} ${h}${p}${o}`, `${n} ${h}${o}${p}`]) assert.equal(readAs("R", t), "?", t);
  }
  for (const t of ["ஹீட் 3, வேண்டாம் சார்", "Heat 3, venam sir", "not hot, no- start today", "not hot, no--start today", "Heat 3, sir, no", "not hot, heat 3, venam sir"]) assert.equal(readAs("H", t), "?", t);
  for (const t of ["No we can't wait", "No sir we cannot wait", "No the furnace can't wait", "No, we can't wait", "No, heat 3 as planned", "no heat 3 delay"]) assert.equal(readAs("H", t), "R", t);
  for (const t of ["keep current plan no overtime", "no, keep the old plan, no overtime", "current plan, no overtime"]) assert.equal(readAs("R", t), "R", t);
});

test("a no in any language beside an English plan name asks again", () => {
  for (const n of ["no", "nahi", "venam", "illa", "vendam", "இல்லை", "வேண்டாம்", "नहीं"]) for (const p of ["current plan", "the current plan", "old plan", "existing plan", "same plan"]) {
    for (const t of [`${n} ${p}`, `${n}-${p}`, `${p} ${n}`, `${n} ${p} sir`]) assert.equal(readAs("R", t), "?", t);
    for (const t of [`${n}, ${p}`, `${n} keep ${p}`]) assert.equal(readAs("R", t), "R", t);
  }
});

// 80 new replies, half of them traps. Every trap must ask again.
const FRESH_MEANT = table(`
H  R  no sir, do not delay
H  R  Start the furnace on time
H  R  start it right away
H  R  nope, start as planned
H  R  வேண்டாம் சார், திட்டப்படி தொடங்குங்க
H  R  தாமதம் வேணாம் அண்ணா
H  R  delay vendam sir
H  R  illa anna, time ku start pannunga
H  R  nahi ji, der mat karo
H  R  नहीं जी, अभी चालू कर दो
H  R  देर नहीं, धन्यवाद
H  R  Furnace not empty
H 20  20 minutes please sir
H 10  सिर्फ 10 मिनट सर
H  A  ok sir
H  A  haan ji
H 15  15 min
H  A  sari sir
H  R  nahi
H  R  no thank you
R  R  No, stay with the current plan
R  R  keep the existing plan, no overtime
R  R  பழைய திட்டமே போதும்
R  R  pazhaya thittam podhum sir
R  R  नहीं, पुराना प्लान ही रखो
R  A  yes sir
R  O  ओवरटाइम मंजूर
R  A  हाँ जी
R  R  no sir
R  O  approve overtime
C  R  not now sir
C  R  இப்போ முடியாது
C  A  yes, will do
L  R  ippo mudiyadhu anna
L  R  अभी नहीं जी
L  A  ok
M  R  nahi, aaj nahin
M  R  can't do it today
M  A  sari
M  R  illa
`);
const FRESH_TRAPS = table(`
H  ?  Don't start yet
H  ?  do not start on time
H  ?  Start? Not now
H  ?  no, start later
H  ?  never start on time
H  ?  I don't want to start now
H  ?  start now?
H  ?  please don't start the furnace now
H  ?  இப்போ ஆரம்பிக்க வேண்டாம்
H  ?  திட்டப்படி தொடங்க முடியாது
H  ?  thittappadi start panna mudiyadhu
H  ?  ippo on panna vendam
H  ?  abhi shuru mat karo
H  ?  समय पर शुरू नहीं होगा
H  ?  देर मत करो क्या
H  ?  no delay?
H  ?  furnace can't wait, don't start
H  ?  ulai wait panna mudiyadhu, delay pannunga
H  ?  not as planned
H  ?  no, no, wait
R  ?  no overtime please
R  ?  no OT, sir
R  ?  ஓவர்டைம் வேணாம்
R  ?  ओवरटाइम मत करो
R  ?  don't use the old plan
R  ?  old plan is not ok
R  ?  பழைய திட்டம் இல்லை
R  ?  purana plan nahi
R  ?  not the current plan, sir
R  ?  OK, but no overtime
C  ?  no delay sir
C  ?  start now
C  ?  don't wait
L  ?  ippo start pannunga
L  ?  अभी शुरू करो
L  ?  don't skip it please
M  ?  can't wait
M  ?  do not delay
M  ?  no need to wait
M  ?  अभी मत रुको
`);

test("80 new replies: the meant ones decide, the traps ask again", () => {
  assert.deepEqual([FRESH_MEANT.length, FRESH_TRAPS.length], [40, 40]);
  for (const [k, want, t] of [...FRESH_MEANT, ...FRESH_TRAPS]) assert.equal(readAs(k, t), want, `${k} ${t}`);
});

test("a negated start is never a refusal of the delay, and never permission to delay", () => {
  // Astra recheck B1, every reply it names.
  for (const t of [
    "do not start now", "I cannot start today", "Not the furnace, please", "Don't start as planned",
    "இல்லை இப்போது தொடங்கு வேண்டாம்", "இப்போது தொடங்கு வேண்டாம்", "திட்டப்படி தொடங்கு வேண்டாம்",
    "ippo start venam", "ippove start pannunga vendam", "ippo start panna vendam",
    "अभी शुरू मत करो", "अभी चालू मत करो", "तय समय पर शुरू मत करो", "नहीं अभी शुरू नहीं",
    "Cannot start on time", "No start please", "No need to start", "I won't start", "Don't start the furnace", "Furnace cannot start",
    "We will not start now", "NOT approved to start", "I can't start it", "don't reject", "Do not start the furnace today",
  ]) assert.equal(readAs("H", t), "?", t);
  // On the real seed-7 warning.
  const sim = simulate({ seed: 7, disruptions: [{ id: "mould-test", kind: "mould_delay", at: 85, durationMin: 60 }], responses: [] });
  const adv = sim.act.advisories.find((a) => a.kind === "prestart_hold")!;
  for (const t of ["Don't start the furnace", "do not start now"]) {
    const v = validateReply(adv, t);
    assert.ok(!v.ok && /did not understand, so nothing changed/.test(v.message), t);
  }
  // A refusal of the hold, and the safety refusals, work as before.
  for (const t of ["No, start as planned", "do not delay", "no delay", "start now", "Start on time today", "No thanks, no waiting", "जी तय समय पर शुरू करो", "தாமதிக்க வேண்டாம் சார்", "delay panna venaam ji"])
    assert.equal(readAs("H", t), "R", t);
  for (const t of ["Furnace can't wait", "The furnace cannot wait", "No, the furnace can't wait", "furnace cannot wait 45 minutes", "भट्ठी रुक नहीं सकती धन्यवाद", "ulai wait panna mudiyadhu sir"])
    assert.deepEqual(parseReply(t, "prestart_hold", false, 45, 3), { decision: "reject", reason: "cannot_wait" }, t);
  // A safety refusal beside a negated order is not one.
  for (const t of ["furnace can't wait, don't start", "can't wait, don't start now", "furnace cannot wait, not now"]) assert.equal(readAs("H", t), "?", t);
});

test("a negated current plan, and declining overtime alone, ask which plan", () => {
  // Astra recheck B2 and B3.
  for (const t of [
    "don't keep the old plan", "reject the current plan", "பழைய திட்டம் வேண்டாம்", "pazhaya thittam vendaam", "पुराना प्लान नहीं चाहिए",
    "The current plan is not approved", "Old plan not accepted", "Old plan rejected", "Cancel the current plan", "Not the old plan", "No need to keep the old plan",
    "no overtime thanks", "ஓவர்டைம் வேண்டாம் சார்", "overtime venam sir", "ओवरटाइम नहीं चाहिए जी", "जी ओवरटाइम मत करो",
  ]) for (const ot of [true, false]) assert.equal(readAs("R", t, ot), "?", `${t} (overtime ${ot ? "" : "not "}on offer)`);
  for (const t of ["No, keep current plan", "Keep the old plan today", "no overtime, keep the current plan", "இல்லை சார், பழைய திட்டம்", "नहीं जी, पुराना प्लान", "no"])
    assert.equal(readAs("R", t), "R", t);
  // The real urgent order: "no overtime thanks" no longer chooses the plan that runs into overtime.
  const asked = simulate({ seed: 2026, disruptions: [{ id: "o1", kind: "urgent_order", at: 560, magnitude: 2 }], responses: [] }).act.advisories.find((a) => a.kind === "replan" && a.replan?.overtime)!;
  assert.equal(validateReply(asked, "no overtime thanks").ok, false);
  const kept = validateReply(asked, "No, keep current plan");
  assert.ok(kept.ok && kept.decision.decision === "reject");
  // "OK" and "yes" adopt the regular plan, never overtime.
  for (const t of ["OK", "ok", "yes", "Yes sir", "ok ji", "சரி சார்", "ठीक है जी", "haan ji", "sari"]) {
    assert.equal(readAs("R", t), "A", t);
    assert.notEqual(readAs("R", t, false), "O", t);
  }
});

test("for a check, a standby or a meter, start words and \"no delay\" are never a refusal", () => {
  // Astra recheck B4, on the real warnings at minute 330.
  const at330 = (kind: "compressor_idle" | "air_leak" | "meter_loss") => {
    const d = { id: `${kind}-1`, kind, at: 330, durationMin: 60, meter: "furnace" } as Disruption;
    return simulate({ seed: SEED, disruptions: [d], responses: [] }).act.advisories.find((a) => a.kind === kind)!;
  };
  const traps = {
    compressor_idle: ["No delay", "I can't wait", "Please start now", "Don't skip it"],
    air_leak: ["no delay please", "don't wait", "don't stop"],
    meter_loss: ["start immediately", "Start now", "no waiting", "I can't wait", "Don't skip"],
  };
  for (const [kind, list] of Object.entries(traps) as [keyof typeof traps, string[]][]) {
    const adv = at330(kind);
    assert.ok(adv, kind);
    for (const t of list) assert.equal(validateReply(adv, t).ok, false, `${kind}: ${t}`);
    for (const l of ["en", "ta", "hi"] as const) {
      const [yes, no] = quickReplies(adv, l).map((q) => validateReply(adv, q.text, l));
      assert.ok(yes.ok && yes.decision.decision === "accept" && no.ok && no.decision.decision === "reject", `${kind} ${l}`);
    }
  }
});

test("everyday replies and their polite forms still decide", () => {
  const hold: [string, string][] = [
    ["yes", "A"], ["yes sir", "A"], ["ok", "A"], ["ok ji", "A"], ["sari", "A"], ["sari sir", "A"], ["haan", "A"], ["haan ji", "A"],
    ["15 min", "15"], ["15 min please", "15"], ["no", "R"], ["no sir", "R"], ["illa", "R"], ["illa sir", "R"],
    ["start now", "R"], ["start now please", "R"], ["nahi", "R"], ["nahi ji", "R"], ["नहीं जी", "R"], ["இல்லைங்க சார்", "R"],
  ];
  for (const [t, want] of hold) assert.equal(readAs("H", t), want, t);
  for (const k of ["R", "C", "L", "M"] as const)
    for (const [t, want] of [["yes", "A"], ["ok", "A"], ["haan ji", "A"], ["no", "R"], ["no sir", "R"], ["illa", "R"], ["nahi", "R"], ["जी नहीं", "R"]])
      assert.equal(readAs(k, t), want, `${k} ${t}`);
});

test("all 135 confirmation texts still give their minutes from the planned start", () => {
  const { seed, disruptions } = SCENES.signature;
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  let n = 0;
  for (let m = 1; m <= adv.prediction!.capMin; m++)
    for (const l of ["en", "ta", "hi"] as const) {
      const offer = confirmOffer(adv, { decision: "unclear", reason: "from_now", minutes: m })!;
      const v = validateReply(adv, offer.text[l], l);
      assert.ok(v.ok && v.decision.decision === "modify" && v.decision.minutes === m && v.decision.startAt === adv.prediction!.powerOnAt + m, offer.text[l]);
      n++;
    }
  assert.equal(n, 135);
});
