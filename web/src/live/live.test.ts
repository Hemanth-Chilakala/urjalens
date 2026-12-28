/// <reference types="node" />
/** QR vectors, phone messages in three languages, verdicts and the lab link. */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { simulate } from "../lab/engine.ts";
import { HORIZON, LATENCY, type Advisory, type Decision, type Disruption, type SupervisorResponse } from "../lab/model.ts";
import { compare, silence, sources } from "../lab/outcome.ts";
import { SCENES } from "../lab/scenes.ts";
import { verificationRows } from "../lab/verify.ts";
import { LAST_POUR_SAME, NO_REPLY, SAFE_TO_WAIT, advisoryMessage, parseReply, quickReplies, validateReply } from "../lab/supervisor.ts";
import { HostLink, sameAnswer, type LinkState } from "./host.ts";
import { fromRelay, keptKey, relayDecides, type Kept } from "./decision.ts";
import { Seats, sendReply, takesView } from "./seat.ts";
import { liveAdvisory, liveOutcome, optionText } from "./messages.ts";
import { LANGS, PROTOCOL, type HostView, type Lang, type PhoneView } from "./protocol.ts";
import { formatBits, qrMatrix, qrPath, reedSolomon, versionBits } from "./qr.ts";
import { speakable } from "./speech.ts";
import { QUIET_WORDS, mostlyTiming, silentResult, verdict } from "./verdict.ts";
import { alertParts } from "./alert.ts";
import { Referee, type Settled } from "./referee.ts";
import { STRINGS } from "./strings.ts";
import vectors from "./qr.vectors.json" with { type: "json" };
import pairs from "../../../docs/paired_holds.json" with { type: "json" };

/* ---------- QR ---------- */

test("Reed-Solomon matches the published 1-M example", () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(reedSolomon(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test("format and version bits match the tables in ISO/IEC 18004", () => {
  const bits = ["101010000010010", "101000100100101", "101111001111100", "101101101001011", "100010111111001", "100000011001110", "100111110010111", "100101010100000"];
  bits.forEach((b, mask) => assert.equal(formatBits(mask).toString(2).padStart(15, "0"), b));
  assert.equal(versionBits(7).toString(2).padStart(18, "0"), "000111110010010100");
});

test("matrices equal those of an independent encoder for every mask", () => {
  assert.ok(vectors.cases.length >= 80);
  for (const v of vectors.cases) {
    const m = qrMatrix(v.text, v.mask);
    assert.equal(m.length, v.size, v.text);
    const rows = m.map((r) => r.map((x) => (x ? "1" : "0")).join("")).join("\n");
    assert.equal(createHash("sha256").update(rows).digest("hex"), v.sha256, `${v.text} mask ${v.mask}`);
  }
});

test("the automatic mask is one of the eight valid symbols, and long text is refused", () => {
  const text = "https://example.org/phone/K7PQ4";
  const auto = JSON.stringify(qrMatrix(text));
  assert.ok([0, 1, 2, 3, 4, 5, 6, 7].some((m) => JSON.stringify(qrMatrix(text, m)) === auto));
  const { d, size } = qrPath(text);
  assert.equal(size, qrMatrix(text).length + 8);
  assert.ok(d.startsWith("M4 4h7v1h-7z"));
  assert.throws(() => qrMatrix("x".repeat(400)));
});

/* ---------- messages ---------- */

const delay = (durationMin: number, at = 85): Disruption => ({ id: "mould-test", kind: "mould_delay", at, durationMin });
function run(seed: number, disruptions: Disruption[], decision?: Decision, minutes?: number) {
  const open = simulate({ seed, disruptions, responses: [] });
  const adv = open.act.advisories[0] as Advisory | undefined;
  const responses: SupervisorResponse[] =
    adv && decision ? [{ advisoryId: adv.id, at: adv.at + LATENCY.replyMin, decision, minutes, text: "", lang: "en" }] : [];
  return { adv, outcome: compare(simulate({ seed, disruptions, responses }), HORIZON) };
}

const inr = (v: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(v));

test("signature story: the verdict repeats what the simulation computed", () => {
  const { adv, outcome: o } = run(7, [delay(60)], "accept");
  assert.equal(adv?.kind, "prestart_hold");
  assert.equal(o.credited, true);
  assert.equal(o.act.heats, o.none.heats);
  const v = verdict(liveOutcome(o));
  assert.equal(v.en, `Same ${o.act.heats} heats. ₹${inr(o.none.rs - o.act.rs)} less energy charge, ${inr(o.none.kwh - o.act.kwh)} kWh less.`);
  for (const l of LANGS) for (const part of [`${o.act.heats} `, `${inr(o.none.kwh - o.act.kwh)} kWh`, `₹${inr(o.none.rs - o.act.rs)}`]) assert.ok(v[l].includes(part), v[l]);
});

test("a heat is not credited when its shift fails delivery", () => {
  // Accept the first warning, then leave an urgent order unanswered: both shifts run late.
  const disruptions: Disruption[] = [delay(60), { id: "u", kind: "urgent_order", at: 560, magnitude: 1 }];
  const adv = simulate({ seed: 7, disruptions, responses: [] }).act.advisories[0];
  const responses: SupervisorResponse[] = [{ advisoryId: adv.id, at: adv.at + 2, decision: "accept", text: "Yes", lang: "en" }];
  const sim = simulate({ seed: 7, disruptions, responses });
  const shift = compare(sim, HORIZON);
  assert.equal(shift.reason, "late");
  const row = verificationRows(sim, responses, HORIZON - 1).find((r) => r.id === adv.id)!;
  assert.equal(row.status, "withheld");
  assert.match(row.evidence, /^This delay used less, but the shift ran late, so no saving is credited\./);
  for (const l of LANGS) assert.doesNotMatch(verdict(liveOutcome(shift))[l], /₹/);
  // Before the shift is over nothing is credited yet.
  const early = verificationRows(sim, responses, 400).find((r) => r.id === adv.id)!;
  assert.equal(early.status, "tracking");
});

test("the warning says when waiting is safe, and \"can't wait\" keeps the plan with a reason", () => {
  const { adv } = run(7, [delay(60)]);
  const m = liveAdvisory(adv!, "run1.x");
  const last = m.options.length - 1;
  assert.equal(m.options[last].label.en, "Furnace can't wait");
  for (const l of LANGS) {
    assert.ok(m.safety?.[l] === SAFE_TO_WAIT[l] && advisoryMessage(adv!, l).includes(SAFE_TO_WAIT[l]));
    assert.deepEqual(parseReply(m.options[last].label[l], "prestart_hold"), { decision: "reject", reason: "cannot_wait" });
  }
  assert.deepEqual(parseReply("furnace cannot wait 45 minutes", "prestart_hold"), { decision: "reject", reason: "cannot_wait" });
  assert.deepEqual(parseReply("No, start as planned", "prestart_hold"), { decision: "reject" });
  const responses: SupervisorResponse[] = [{ advisoryId: adv!.id, at: adv!.at + 2, decision: "reject", reason: "cannot_wait", text: "", lang: "en" }];
  const sim = simulate({ seed: 7, disruptions: [delay(60)], responses });
  assert.equal(compare(sim, HORIZON).credited, false);
  const row = verificationRows(sim, responses, HORIZON - 1).find((r) => r.id === adv!.id)!;
  assert.equal(row.status, "declined");
  assert.match(row.evidence, /can't wait.*no saving is credited/);
});

test("honest cases: no advice, no change and a failed check claim nothing", () => {
  const hard = run(42, [delay(90)]);
  assert.equal(hard.adv, undefined);
  assert.equal(hard.outcome.credited, false);
  assert.match(verdict(liveOutcome(hard.outcome)).en, /sent no advice.*ran late.*No saving is credited/);
  const no = run(7, [delay(60)], "reject").outcome;
  assert.equal(no.credited, false);
  assert.equal(verdict(liveOutcome(no)).en, `Same ${no.act.heats} heats. No change, so no saving.`);
  const late = liveOutcome(run(7, [delay(60)], "accept").outcome);
  for (const l of LANGS) assert.doesNotMatch(verdict({ ...late, credited: false, reason: "late" })[l], /₹|kWh/);
});

const KINDS: Disruption[] = [
  delay(60),
  { id: "c", kind: "compressor_idle", at: 250 },
  { id: "l", kind: "air_leak", at: 300, magnitude: 1.5 },
  { id: "m", kind: "meter_loss", at: 330, durationMin: 40, meter: "furnace" },
  { id: "s", kind: "solar_dip", at: 200, durationMin: 120, magnitude: 0.7 },
  { id: "t", kind: "tariff", at: 420, startHour: 17, magnitude: 1.5 },
  { id: "u", kind: "urgent_order", at: 560, magnitude: 1 },
  { id: "d", kind: "charge_delay", at: 300, durationMin: 45 },
];
const allAdvisories = () => KINDS.flatMap((d) => simulate({ seed: 7, disruptions: [d], responses: [] }).act.advisories.slice(0, 1));

test("the parts of the difference add up, and timing is named when it is most of the money", () => {
  const { seed, disruptions } = SCENES.signature;
  const adv = simulate({ seed, disruptions, responses: [] }).act.advisories[0];
  const sim = simulate({ seed, disruptions, responses: [{ advisoryId: adv.id, at: adv.at + 2, decision: "accept", text: "Yes", lang: "en" }] });
  const o = compare(sim, HORIZON);
  const s = sources(sim, o, HORIZON);
  assert.ok(Math.abs(s.holding + s.reheat + s.standby + s.other - (o.none.kwh - o.act.kwh)) < 1e-6);
  assert.ok(Math.abs(s.energyRs + s.timingRs - (o.none.rs - o.act.rs)) < 1e-6);
  assert.ok(s.holding > 0 && s.reheat < 0 && s.standby < 0, "less holding, more reheating and standby");
  assert.ok(Math.abs(s.other - (o.none.kwh - o.none.furnaceKwh - o.act.kwh + o.act.furnaceKwh)) < 1e-6);
  assert.equal(mostlyTiming(liveOutcome(o)) !== null, s.timingRs > s.energyRs);
  // More energy at a lower charge must say "more".
  const dearer = { ...liveOutcome(o), act: { ...liveOutcome(o).act, kwh: o.none.kwh + 12 } };
  assert.match(verdict(dearer).en, /12 kWh more/);
});

test("no message is sent, and the reason is given, when the furnace state is unknown", () => {
  const { seed, disruptions } = SCENES.signature;
  const sim = simulate({ seed, disruptions, responses: [], furnace: { hot: true, tapped: true, coolingOn: true } });
  assert.equal(sim.act.advisories.filter((a) => a.kind === "prestart_hold").length, 0);
  assert.equal(silence(sim, 300)?.quiet, "furnace_unknown");
});

test("the staged stories are what the page says they are", () => {
  const play = (id: keyof typeof SCENES) => simulate({ ...SCENES[id], responses: [] });
  assert.ok(play("signature").act.advisories.some((a) => a.kind === "prestart_hold"), "the signature story sends a warning");
  // "The repair used up the spare time": a real risk, and slack is the reason for silence.
  const hard = play("hard");
  assert.equal(hard.act.advisories.length, 0);
  const risky = hard.act.heats.filter((h) => h.prediction && h.prediction.pOver10 >= 0.2);
  assert.ok(risky.length > 0);
  assert.equal(risky[0].prediction!.quiet, "no_slack");
  assert.equal(silence(hard, 250)?.quiet, "no_slack");
  assert.equal(compare(hard, HORIZON - 1).reason, "late");
});

test("every advisory fits the relay limits and is complete in three languages", () => {
  const seen = new Set<string>();
  for (const a of allAdvisories()) {
    seen.add(a.kind);
    const m = liveAdvisory(a, `run1.${a.id}`);
    assert.match(m.id, /^[A-Za-z0-9_.:-]{1,40}$/);
    assert.ok(m.options.length >= 1 && m.options.length <= 4);
    for (const l of LANGS) {
      for (const s of [m.title[l], ...m.options.map((o) => o.label[l])]) assert.ok(s && [...s].length <= 60, s);
      for (const s of [m.ask[l], m.text[l], m.why![l], ...(m.safety ? [m.safety[l]] : []), advisoryMessage(a, l)]) {
        assert.ok(s && s.length <= 700, s);
        assert.doesNotMatch(s, /undefined|NaN/);
      }
      if (l !== "en") assert.match(m.ask[l], l === "ta" ? /[\u0b80-\u0bff]/ : /[\u0900-\u097f]/);
    }
  }
  assert.equal(seen.size, 6);
});

test("a tapped reply means the same thing in every language", () => {
  for (const a of allAdvisories()) {
    const want = quickReplies(a, "en").map((q) => parseReply(q.text, a.kind, !!a.replan?.overtime));
    assert.ok(want.every((w) => w.decision !== "unclear"));
    for (const l of ["ta", "hi"] as Lang[])
      assert.deepEqual(want.map((_, i) => parseReply(optionText(a, `r${i}`, l), a.kind, !!a.replan?.overtime)), want, `${a.kind} ${l}`);
  }
});

test("typed Hindi replies", () => {
  assert.deepEqual(parseReply("हाँ", "prestart_hold"), { decision: "accept" });
  assert.deepEqual(parseReply("जी नहीं", "prestart_hold"), { decision: "reject" });
  assert.deepEqual(parseReply("कोई दिक्कत नहीं", "air_leak"), { decision: "unclear" });
  assert.deepEqual(parseReply("सिर्फ १५ मिनट", "prestart_hold"), { decision: "modify", minutes: 15 });
  assert.deepEqual(parseReply("ओवरटाइम मंज़ूर", "replan", true), { decision: "overtime" });
  assert.deepEqual(parseReply("पता", "replan"), { decision: "unclear" });
});

test("speech text has no symbols a voice would skip", () => {
  assert.equal(speakable("saves about 16 kWh (₹1,04,000).", "en"), "saves about 16 units, 104000 rupees.");
  assert.equal(speakable("~11 நிமிடம், ₹949", "ta"), "சுமார் 11 நிமிடம், 949 ரூபாய்");
  assert.equal(speakable("09:51-09:58", "hi"), "09:51 से 09:58");
});

test("the phone asks first; the money line is only where the money really comes from the cheaper hour", () => {
  const morning = liveAdvisory(simulate({ ...SCENES.signature, responses: [] }).act.advisories[0], "run1.a");
  assert.equal(morning.deadline, "08:46");
  assert.deepEqual(morning.safety, SAFE_TO_WAIT);
  assert.equal(morning.why!.en, "Most of the expected ₹944 comes from melting after 10:00, when the unit price drops. That is why 45 min, though the metal would wait only 11.");
  assert.match(morning.text.en, /is expected to save about 33 kWh \(₹944\)/);
  for (const l of LANGS) {
    for (const part of ["₹944", "10:00", "45", "11"]) assert.ok(morning.why![l].includes(part), morning.why![l]);
    // The forecast, split so 33 kWh and ₹944 add up; never the result (₹913, 27.9 kWh).
    for (const part of ["33 kWh", "₹944", "₹247", "₹697"]) assert.ok(morning.text[l].includes(part), morning.text[l]);
    assert.doesNotMatch(morning.why![l] + morning.text[l], /913|27\.9/);
    // An older phone page shows `text` only, so the safety line stays in it; the new page shows it once.
    assert.ok(morning.text[l].endsWith(SAFE_TO_WAIT[l]));
  }
  // The evening warning that lost: the price does not drop, so no such line.
  const evening = liveAdvisory(simulate({ ...SCENES.lost, responses: [] }).act.advisories[0], "run1.b");
  for (const l of LANGS) {
    assert.doesNotMatch(evening.why![l] + evening.text[l], /10:00|22:00|₹71-|Most of/);
    assert.ok(evening.why![l].includes("10") && evening.safety![l] === SAFE_TO_WAIT[l]);
  }
  assert.match(evening.why!.en, /^Moulds ready about \d\d:\d\d\. Starting on plan, molten metal would wait about 10 min and burn power\.$/);
  // Other warnings have no safety line, and their one line is their whole text.
  for (const a of allAdvisories().filter((x) => x.kind !== "prestart_hold")) {
    const m = liveAdvisory(a, "run1.c");
    assert.equal(m.safety, undefined);
    assert.deepEqual(m.why, m.text);
  }
});

test("\"last pour time unchanged\" is said only when no forecast run moves the last pour", () => {
  const morning = simulate({ ...SCENES.signature, responses: [] }).act.advisories[0];
  const evening = simulate({ ...SCENES.lost, responses: [] }).act.advisories[0];
  assert.equal(morning.prediction!.pLastPourLater, 0);
  assert.ok(evening.prediction!.pLastPourLater > 0.2, "the evening delay moves the last pour in some runs");
  const [m, e] = [liveAdvisory(morning, "run1.a"), liveAdvisory(evening, "run1.b")];
  assert.deepEqual(m.pour, LAST_POUR_SAME);
  assert.equal(e.pour, undefined);
  for (const l of LANGS) {
    assert.ok(m.text[l].includes(LAST_POUR_SAME[l]) && advisoryMessage(morning, l).includes(LAST_POUR_SAME[l]));
    assert.ok(!e.text[l].includes(LAST_POUR_SAME[l]) && !advisoryMessage(evening, l).includes(LAST_POUR_SAME[l]));
    const p = alertParts(m, l);
    assert.equal(p.pour, LAST_POUR_SAME[l]);
    assert.ok(!p.more.includes(LAST_POUR_SAME[l]), "shown once, above the replies");
    assert.equal(p.spoken.split(LAST_POUR_SAME[l]).length, 2);
    assert.ok(STRINGS[l].paused.includes("#") && STRINGS[l].noChange && STRINGS[l].failed !== "தோல்வி");
  }
});

test("a shift with no warning says why, that it ran late and that nothing counts, and lists no checks", () => {
  const hard = liveOutcome(compare(simulate({ ...SCENES.hard, responses: [] }), HORIZON));
  assert.equal(hard.advised, false);
  assert.equal(hard.quiet, "no_slack");
  for (const l of LANGS) {
    assert.match(silentResult(hard)[l], /22:00/);
    assert.doesNotMatch(silentResult(hard)[l], /₹|kWh/);
    for (const words of Object.values(QUIET_WORDS)) assert.ok(words[l].length > 10 && !/undefined/.test(words[l]));
  }
  assert.equal(silentResult(hard).en, "Both shifts finished after 22:00. No saving is credited.");
  // A shift with a warning carries no silence reason.
  const { outcome } = run(7, [delay(60)], "accept");
  assert.equal(liveOutcome(outcome).quiet, null);
  for (const l of LANGS) assert.ok(NO_REPLY[l] && [...NO_REPLY[l]].length <= 60);
});

test("the safety line shows and is spoken exactly once, from a new or an older lab", () => {
  const adv = simulate({ ...SCENES.signature, responses: [] }).act.advisories[0];
  const fresh = liveAdvisory(adv, "run1.a");
  // An older lab sent the safety line inside `text`, and no `why` or `safety`.
  const older = { ...fresh, why: undefined, safety: undefined, text: Object.fromEntries(LANGS.map((l) => [l, `${fresh.text[l]}`])) as typeof fresh.text };
  const count = (hay: string, needle: string) => hay.split(needle).length - 1;
  for (const l of LANGS) {
    assert.equal(STRINGS[l].safeToWait, SAFE_TO_WAIT[l], "the phone's copy matches the lab's");
    for (const a of [fresh, older]) {
      const p = alertParts(a, l);
      assert.equal(p.safety, SAFE_TO_WAIT[l]);
      assert.equal(count(p.spoken, SAFE_TO_WAIT[l]), 1, `${l} spoken`);
      assert.ok(!p.more.includes(SAFE_TO_WAIT[l]) && p.more.length > 20, `${l} more`);
    }
    // An older phone page draws title, text and question: the condition is there too.
    assert.ok(fresh.text[l].includes(SAFE_TO_WAIT[l]));
  }
  // A warning that is not about waiting carries no safety line.
  const other = liveAdvisory(allAdvisories().find((a) => a.kind === "compressor_idle")!, "run1.c");
  assert.equal(alertParts(other, "ta").safety, "");
});

/* ---------- one decision per warning ---------- */

function referee(clock = { t: 0 }) {
  let current: string | undefined = "r1";
  const ref = new Referee(() => undefined, () => clock.t);
  ref.current = () => current;
  const applied: string[] = [];
  const set = (id: string | undefined) => (current = id);
  return { ref, applied, set, clock };
}
const decided = (by: "phone" | "vote" | "lab", id = "r1") =>
  ({ id, mode: "first", no_votes: false, tally: {}, votes: 0, seconds_left: null, texts: [], decision: { by, option: "r0", text: null, label: "Phone 1", tie: false } }) as NonNullable<HostView["round"]>;
const later = (got: Settled) => {
  let done!: (v: Settled) => void;
  const p = new Promise<Settled>((r) => (done = r));
  return { settle: () => p, give: () => done(got) };
};

test("one decision: without phones the lab applies at once", () => {
  const { ref, applied } = referee();
  ref.decide("r1", () => applied.push("lab"), () => Promise.resolve("unknown"), false, true);
  assert.deepEqual(applied, ["lab"]);
  ref.decide("r1", () => applied.push("again"), () => Promise.resolve("ours"), false, true);
  assert.deepEqual(applied, ["lab"]);
});

test("one decision: with phones the lab waits for the relay's winner", async () => {
  for (const [got, want] of [["ours", ["lab"]], ["theirs", []]] as const) {
    const { ref, applied } = referee();
    const s = later(got);
    ref.decide("r1", () => applied.push("lab"), s.settle, true, true);
    assert.deepEqual(applied, [], "nothing changes before the relay answers");
    s.give();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(applied, want);
  }
});

test("one decision: the lab is reconnecting, a phone answers, and the lab's own answer is dropped", () => {
  // Astra review 4: tap Yes on the phone, Continue without a reply on the host while the host is offline.
  const { ref, applied } = referee();
  ref.decide("r1", () => applied.push("lab skip"), () => Promise.resolve("unknown"), true, false);
  assert.deepEqual(applied, []);
  ref.seen(decided("phone"), true);
  assert.deepEqual(applied, [], "the phone's Yes is applied by the reply path, the skip never");
  assert.equal(ref.waiting(), null);
  // The reverse order: the lab's settle got there first and its answer was lost on the way back.
  const b = referee();
  b.ref.decide("r1", () => b.applied.push("lab skip"), () => Promise.resolve("unknown"), true, true);
  b.ref.seen(decided("lab"), true);
  b.ref.seen(decided("lab"), true);
  assert.deepEqual(b.applied, ["lab skip"]);
});

test("one decision: a lost settle is sent again when the room shows no decision", async () => {
  const { ref, applied } = referee();
  let asked = 0;
  ref.decide("r1", () => applied.push("lab"), () => Promise.resolve(++asked === 1 ? "unknown" : "ours"), true, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(applied, []);
  ref.seen({ ...decided("lab"), decision: null }, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([asked, applied], [2, ["lab"]]);
});

test("one decision: after 8 s without the relay, carrying on alone retires the room first", () => {
  const { ref, applied, clock } = referee();
  const order: string[] = [];
  ref.decide("r1", () => order.push("apply"), () => new Promise<Settled>(() => undefined), true, false);
  clock.t = 8001;
  assert.ok(ref.waiting()! > 8000);
  ref.goSolo(() => order.push("retire"));
  assert.deepEqual(order, ["retire", "apply"]);
  ref.seen(decided("phone"), true);
  assert.deepEqual(order, ["retire", "apply"]);
  assert.equal(applied.length, 0);
});

test("one decision: a late answer from an earlier shift or room never applies", () => {
  // Astra review 5: a typed yes read for run 1 arrives after the story started again.
  const { ref, set } = referee();
  const token = ref.token();
  set("run2.hold-2");
  assert.equal(ref.valid(token, "r1", "r1"), false, "another warning is pending");
  set("r1");
  ref.invalidate();
  assert.equal(ref.valid(token, "r1", "r1"), false, "reset or new code");
  assert.equal(ref.valid(ref.token(), "r1", "r2"), false, "the relay answered for another round");
  assert.equal(ref.valid(ref.token(), "r1", "r1"), true);
  // A held answer from before a reset never applies.
  const held: string[] = [];
  ref.decide("r1", () => held.push("old"), () => Promise.resolve("unknown"), true, false);
  ref.invalidate();
  ref.seen(decided("lab"), true);
  assert.deepEqual(held, []);
});

/* ---------- lab link ---------- */

const view = (v: number, more: Partial<HostView> = {}): HostView => ({ v, code: "K7PQ4", closed: false, present: 0, joined: 0, round: null, ...more });
type Handler = (path: string, init: RequestInit) => [number, unknown] | Promise<[number, unknown]>;

async function withServer(handler: Handler, body: (log: string[]) => Promise<void>) {
  const real = globalThis.fetch;
  const log: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const path = String(url).replace("/api/live/", "");
    log.push(`${init.method} ${path}`);
    const answer = Promise.resolve(handler(path, init));
    const aborted = new Promise<never>((_, no) => init.signal?.addEventListener("abort", () => no(new Error("aborted"))));
    const [status, data] = await Promise.race([answer, aborted]);
    return new Response(JSON.stringify(data), { status });
  }) as typeof fetch;
  try {
    await body(log);
  } finally {
    globalThis.fetch = real;
  }
}
const memory = (room: { code: string; token: string } | null = null) => ({ get: () => room, set: (r: typeof room) => void (room = r) });
const never = () => new Promise<[number, unknown]>(() => undefined);
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), "timed out");
};

test("link: opens a room, holds a poll once a phone is in, and reports a restart", async () => {
  let joined = false;
  let restarted = false;
  await withServer(
    (path) => {
      if (path === "rooms") return [201, { ...view(1, { joined: 1, present: 1 }), host_token: "secret" }];
      if (restarted) return [404, { error: "room_gone", detail: "gone" }];
      if (path.endsWith("since=1")) return [200, view(2, { joined: 1, present: 1 })];
      joined = true;
      return new Promise((r) => setTimeout(() => ((restarted = true), r([200, view(3, { joined: 2, present: 2 })])), 30));
    },
    async (log) => {
      const states: LinkState[] = [];
      const store = memory();
      const link = new HostLink((s) => states.push(s), store);
      await link.start();
      assert.ok(joined);
      assert.equal(log[0], "POST rooms");
      assert.deepEqual(states.map((s) => s.status), ["open", "open", "open", "lost"]);
      assert.equal(store.get(), null, "the dead room is forgotten");
    },
  );
});

test("link: resumes the room of this tab and opens a new one when it is gone", async () => {
  for (const known of [true, false])
    await withServer(
      (path) => {
        if (path === "rooms") return [201, { ...view(1, { code: "NEW44" }), host_token: "n" }];
        if (path === "rooms/OLD33/host?hold=0") return known ? [200, view(9, { code: "OLD33" })] : [404, { error: "room_gone" }];
        return never();
      },
      async () => {
        const link = new HostLink(() => undefined, memory({ code: "OLD33", token: "t" }));
        void link.start();
        await until(() => link.state.status === "open");
        assert.equal(link.state.view?.code, known ? "OLD33" : "NEW44");
        link.stop();
      },
    );
});

test("link: a copied lab tab opens its own room", async () => {
  await withServer(
    (path) => (path === "rooms" ? [201, { ...view(1, { code: "NEW44" }), host_token: "n" }] : never()),
    async (log) => {
      const store = memory({ code: "OLD33", token: "t" });
      const link = new HostLink(() => undefined, store, undefined, async (code) => code !== "OLD33");
      void link.start();
      await until(() => link.state.status === "open");
      assert.equal(link.state.view?.code, "NEW44");
      assert.equal(store.get()?.code, "NEW44");
      assert.ok(!log.some((l) => l.includes("OLD33")), "the first tab's room is left alone");
      link.stop();
    },
  );
});

test("lab: the parts of the guided saving match the published study", () => {
  const disruptions = [{ id: "mould-test", kind: "mould_delay" as const, at: 85, durationMin: pairs.guided.durationMin }];
  const scenario = { seed: pairs.guided.seed, disruptions };
  const adv = simulate({ ...scenario, responses: [] }).act.advisories.find((a) => a.kind === "prestart_hold")!;
  const sim = simulate({ ...scenario, responses: [{ advisoryId: adv.id, decision: "accept", at: adv.at + LATENCY.replyMin, text: "Accept", lang: "en" }] });
  const s = sources(sim, compare(sim, HORIZON), HORIZON);
  const p = pairs.guided.parts;
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} against ${b}`);
  close(s.holding, p.holding + p.reheat);
  close(s.reheat, p.restart);
  close(s.standby, p.standby);
  close(s.other, p.cooling + p.other);
  close(s.energyRs, p.flatRs);
  close(s.timingRs, p.timingRs);
});

test("link: this screen's answer stands only when the relay says it took it first", async () => {
  const decided = (by: string, d: object = { option: "r0" }) =>
    view(5, { round: { id: "r1", mode: "first", no_votes: false, tally: {}, votes: 0, seconds_left: null, texts: [], decision: { by, text: null, label: "Phone 1", tie: false, ...d } } as unknown as HostView["round"] });
  // The relay's lab decision counts as this answer only with the same content: an earlier Yes from
  // this screen is not this "Continue without a reply" (Astra recheck B6; this case used to say "ours").
  const skip = { option: null, kind: "noreply" };
  for (const [answer, ours] of [[decided("phone"), false], [decided("vote"), false], [decided("lab"), false], [decided("lab", skip), true], [decided("phone", skip), false]] as const) {
    await withServer(
      (path) => (path === "rooms" ? [201, { ...view(1), host_token: "s" }] : path.endsWith("settle") ? [200, answer] : never()),
      async () => {
        const link = new HostLink(() => undefined, memory());
        void link.start();
        await until(() => link.state.status === "open");
        assert.equal(await link.settleFirst("r1", null, { decision_kind: "noreply", summary: NO_REPLY }), ours ? "ours" : "theirs");
        link.stop();
      },
    );
  }
  // Nothing came back: nobody knows yet, so the lab does not carry on alone.
  await withServer(
    (path) => (path === "rooms" ? [201, { ...view(1), host_token: "s" }] : path.endsWith("settle") ? [409, { error: "advisory_closed" }] : never()),
    async () => {
      const link = new HostLink(() => undefined, memory());
      void link.start();
      await until(() => link.state.status === "open");
      assert.equal(await link.settleFirst("r1", "r0"), "unknown");
      link.stop();
    },
  );
});

test("link: no relay means no phones, and nothing throws", async () => {
  await withServer(() => [404, { detail: "API endpoint not found" }], async () => {
    const link = new HostLink(() => undefined, memory());
    await link.start();
    assert.equal(link.state.status, "unavailable");
    assert.equal(await link.publish({ run: "r1" }), false);
  });
});

test("link: messages keep their order across a network failure", async () => {
  const got: string[] = [];
  let fail = true;
  await withServer(
    (path, init) => {
      if (path === "rooms") return [201, { ...view(1), host_token: "s" }];
      if (path.endsWith("publish")) {
        if (fail) {
          fail = false;
          throw new Error("network");
        }
        got.push(JSON.parse(String(init.body)).state.phase);
        return [200, view(1 + got.length)];
      }
      return never();
    },
    async () => {
      const link = new HostLink(() => undefined, memory());
      void link.start();
      await until(() => link.state.status === "open");
      void link.publish({ run: "r1", state: { phase: "running" } });
      await link.publish({ run: "r1", state: { phase: "alert" } });
      assert.deepEqual(got, ["running", "alert"]);
      link.stop();
    },
  );
});

/* ---------- Astra recheck: the relay decides, and every screen shows that one decision ---------- */

const holdAdvisory = () => run(7, [delay(60)]).adv!;
const roundWith = (decision: NonNullable<HostView["round"]>["decision"], id = "r1") =>
  ({ id, mode: "first", no_votes: false, tally: {}, votes: 0, seconds_left: null, texts: [], decision }) as NonNullable<HostView["round"]>;
const lab = (d: object) => ({ by: "lab", text: null, label: null, tie: false, option: null, ...d }) as const;

test("B5: with a room open and no phone known yet, the lab's answer still waits for the relay", async () => {
  const at = (status: LinkState["status"], joined = 0): LinkState => ({ status, view: view(3, { joined }), at: 0 });
  assert.equal(relayDecides(true, at("open")), true, "zero phones known, but one may join between polls");
  assert.equal(relayDecides(true, at("reconnecting")), true);
  for (const s of ["opening", "lost", "idle", "unavailable"] as const) assert.equal(relayDecides(true, { status: s, view: null, at: 0 }), false, s);
  assert.equal(relayDecides(false, at("open", 1)), false, "the offline file has no relay");
  // The race of the review: a phone joins after the last short poll and carries on without a reply;
  // the lab taps Yes before its next poll. The relay keeps the phone's answer, and so does the lab.
  const phoneFirst = view(4, { joined: 1, round: roundWith({ by: "phone", option: null, text: null, label: "Phone 1", tie: false, kind: "noreply" }) });
  await withServer(
    (path) => (path === "rooms" ? [201, { ...view(1), host_token: "s" }] : path.endsWith("settle") ? [200, phoneFirst] : never()),
    async () => {
      const link = new HostLink(() => undefined, memory());
      void link.start();
      await until(() => link.state.status === "open");
      const { ref, applied } = referee();
      const meta = { decision_kind: "accept" as const, summary: NO_REPLY };
      ref.decide("r1", () => applied.push("lab yes"), () => link.settleFirst("r1", "r0", meta), relayDecides(true, link.state), true, (d) => sameAnswer(d, "r0", meta));
      await until(() => ref.waiting() === null);
      assert.deepEqual(applied, [], "the lab's Yes never applies");
      const act = fromRelay(holdAdvisory(), phoneFirst.round!, "en", () => undefined);
      assert.deepEqual(act, { skip: true }, "the lab applies the phone's no-reply instead");
      link.stop();
    },
  );
});

test("B6: an answer the relay already holds is applied from its own content, never replaced", async () => {
  const adv = holdAdvisory();
  const yes = quickReplies(adv, "en")[0].text;
  const res = validateReply(adv, yes, "en");
  assert.ok(res.ok);
  const meta = { decision_kind: res.decision.decision, minutes: res.decision.minutes, summary: res.decision.summary };
  // The lab taps Yes; the relay commits it but its answer is late. Meanwhile the warning leaves the screen.
  const { ref, applied, set } = referee();
  const s = later("ours");
  ref.decide("r1", () => applied.push("yes"), s.settle, true, true, (d) => sameAnswer(d, "r0", meta));
  set(undefined);
  s.give();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(applied, [], "not applied to another moment of the shift");
  set("r1");
  // Back at the warning, the relay still holds Yes: the lab shows Yes, with the words it typed.
  const relay = roundWith(lab({ option: "r0", kind: res.decision.decision, minutes: res.decision.minutes ?? null, summary: res.decision.summary }));
  const kept = new Map<string, Kept>([[keptKey.lab("r1"), { decision: res.decision, text: yes }]]);
  const act = fromRelay(adv, relay, "en", (k) => kept.get(k));
  assert.ok(act && !act.skip && act.decision.decision === res.decision.decision && act.text === yes && act.via === undefined);
  // Continue without a reply now: the relay answers with that Yes, which is not this answer.
  assert.equal(sameAnswer(relay.decision!, null, { decision_kind: "noreply", summary: NO_REPLY }), false);
  assert.equal(sameAnswer(relay.decision!, "r0", meta), true);
  const skip: string[] = [];
  ref.decide("r1", () => skip.push("skip"), () => Promise.resolve("theirs"), true, true, (d) => sameAnswer(d, null, { decision_kind: "noreply" }));
  await new Promise((r) => setTimeout(r, 0));
  ref.seen(relay, true);
  assert.deepEqual(skip, [], "the skip never applies over the Yes the relay holds");
  // Without its own words the lab rebuilds the same decision from the relay's content.
  const rebuilt = fromRelay(adv, relay, "en", () => undefined);
  assert.ok(rebuilt && !rebuilt.skip && rebuilt.decision.decision === res.decision.decision);
});

test("I2: a typed safety refusal keeps its words and reason when the poll brings the decision first", () => {
  const adv = holdAdvisory();
  const typed = "The furnace cannot wait";
  const res = validateReply(adv, typed, "en");
  assert.ok(res.ok && res.decision.reason === "cannot_wait");
  const d = { by: "phone", option: null, text: null, label: "Phone 1", tie: false, kind: res.decision.decision, summary: res.decision.summary, rev: 3 } as const;
  const kept = new Map<string, Kept>([[keptKey.text("r1", "Phone 1", 3), { decision: res.decision, text: typed }]]);
  const act = fromRelay(adv, roundWith(d), "en", (k) => kept.get(k));
  assert.ok(act && !act.skip);
  assert.deepEqual([act.text, act.decision.reason, act.via], [typed, "cannot_wait", "Phone 1"]);
  // Another typed attempt of the same phone is not this one; the relay's own reason still travels.
  const other = fromRelay(adv, roundWith({ ...d, rev: 4, reason: "cannot_wait" }), "en", (k) => kept.get(k));
  assert.ok(other && !other.skip && other.decision.reason === "cannot_wait" && other.text === res.decision.summary.en);
});

test("I1: a publication counts only once the relay took it, and is sent again while it is current", async () => {
  let fails = 7;
  const got: string[] = [];
  await withServer(
    (path, init) => {
      if (path === "rooms") return [201, { ...view(1), host_token: "s" }];
      if (path.endsWith("publish")) {
        if (fails-- > 0) return [503, { error: "unavailable" }];
        got.push(JSON.parse(String(init.body)).run);
        return [200, view(2)];
      }
      return never();
    },
    async () => {
      const link = new HostLink(() => undefined, memory(), undefined, undefined, () => 0);
      void link.start();
      await until(() => link.state.status === "open");
      assert.equal(await link.publish({ run: "k1.1", state: { phase: "alert" } }), true, "more than five failures, still published");
      assert.deepEqual(got, ["k1.1"]);
      // A message the lab no longer shows is not sent again.
      fails = 99;
      let current = true;
      const done = link.publish({ run: "k1.1", state: { phase: "running" } }, () => current);
      await new Promise((r) => setTimeout(r, 20));
      current = false;
      assert.equal(await done, false);
      link.stop();
    },
  );
});

test("I12: the lab states its decision protocol when it opens or resumes a room", async () => {
  const seen: string[] = [];
  await withServer(
    (path, init) => {
      seen.push(`${path.split("?")[0]} ${(init.headers as Record<string, string>)["X-Live-Protocol"]}`);
      if (path === "rooms") return [201, { ...view(1), host_token: "s" }];
      if (path.startsWith("rooms/OLD33/host")) return [200, view(9, { code: "OLD33" })];
      return path.endsWith("publish") ? [200, view(2)] : never();
    },
    async () => {
      for (const room of [null, { code: "OLD33", token: "t" }]) {
        const link = new HostLink(() => undefined, memory(room));
        void link.start();
        await until(() => link.state.status === "open");
        await link.publish({ run: "r1" });
        link.stop();
      }
      assert.ok(seen.length >= 4 && seen.every((l) => l.endsWith(` ${PROTOCOL}`)), seen.join(", "));
    },
  );
});

test("B9: a phone's reply belongs to the room and seat it was sent from", async () => {
  // Tap, the answer is slow, the room closes and the phone joins a new code; then the first send fails.
  const posts: string[] = [];
  let answer!: (v: [number, unknown]) => void;
  const phoneView = (code: string, v: number) => ({ v, code, closed: false, you: "Phone 1", lab_away: false, state: { phase: "alert" }, round: null, outcome: null }) as PhoneView;
  await withServer(
    (path, init) => {
      posts.push(`${path} ${(init.headers as Record<string, string>)["X-Live-Phone"]}`);
      return new Promise((r) => (answer = r));
    },
    async () => {
      const seats = new Seats();
      const first = seats.next();
      const sent = sendReply(first, { code: "OLD33", token: "old" }, { advisory_id: "r1", option: "noreply" }, async () => undefined);
      await until(() => posts.length === 1);
      seats.next(); // the room ended, then the phone joined the new code
      answer([503, { error: "unavailable" }]);
      assert.deepEqual(await sent, { ok: false, error: "stale" });
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(posts, ["rooms/OLD33/reply old"], "never sent again, and never to the new room");
      // A late success of the old room changes nothing either.
      const again = seats.next();
      const late = sendReply(again, { code: "OLD33", token: "old" }, { advisory_id: "r1", option: "r0" });
      await until(() => posts.length === 2);
      seats.next();
      answer([200, phoneView("OLD33", 901)]);
      assert.deepEqual(await late, { ok: false, error: "stale" });
    },
  );
  // Room codes are compared before versions: the old room's v901 never replaces the new room's v102.
  assert.equal(takesView("NEW44", phoneView("NEW44", 102), phoneView("OLD33", 901)), false);
  assert.equal(takesView("NEW44", phoneView("NEW44", 102), phoneView("NEW44", 101)), false);
  assert.equal(takesView("NEW44", phoneView("NEW44", 102), phoneView("NEW44", 103)), true);
  assert.equal(takesView("NEW44", null, phoneView("NEW44", 5)), true);
});

test("S6: only a furnace start goes ahead without a reply; other requests record no reply and change nothing", () => {
  const start = { en: /start as planned/, ta: /திட்டப்படி தொடங்கும்/, hi: /शुरू होगा/ };
  for (const l of LANGS) {
    assert.match(STRINGS[l].paused, start[l]);
    assert.doesNotMatch(STRINGS[l].pausedOther, start[l]);
    assert.ok(STRINGS[l].pausedOther.length > 20);
  }
});

test("B5: a room nobody joined goes to sleep closed, so the lab's own answers cannot lose to a late phone", async () => {
  const clock = { t: 0 };
  await withServer(
    (path) => (path === "rooms" ? [201, { ...view(1), host_token: "s" }] : path.includes("/close") ? [200, { closed: true }] : [200, view(2)]),
    async (log) => {
      const store = memory();
      const link = new HostLink(() => undefined, store, () => clock.t, undefined, () => 0);
      void link.start();
      await until(() => link.state.status === "open");
      clock.t = 16 * 60_000;
      await until(() => link.state.status === "idle" && log.includes("POST rooms/K7PQ4/close?unused=1"));
      assert.equal(store.get(), null);
      assert.equal(relayDecides(true, link.state), false, "the lab now answers at once");
    },
  );
});

test("B5: when a phone joined just before an unused room goes to sleep, the relay keeps deciding", async () => {
  const clock = { t: 0 };
  let closes = 0;
  await withServer(
    (path) => {
      if (path === "rooms") return [201, { ...view(1), host_token: "s" }];
      // The first request is lost; the relay answers the second with a room somebody joined.
      if (path.includes("/close")) return ++closes === 1 ? [503, { error: "unavailable" }] : [200, view(5, { joined: 1, present: 1 })];
      return path.includes("since=") ? never() : [200, view(2)];
    },
    async () => {
      const seen: string[] = [];
      const link = new HostLink((s) => seen.push(s.status), memory(), () => clock.t, undefined, () => 0);
      void link.start();
      await until(() => link.state.status === "open");
      clock.t = 16 * 60_000;
      await until(() => link.state.view?.joined === 1);
      assert.equal(relayDecides(true, link.state), true);
      assert.ok(!seen.includes("idle"), "never answered on its own in between");
      link.stop();
    },
  );
});

test("each publication has its own rising number, kept on a retry and higher after a reload", async () => {
  const got: number[] = [];
  let fail = true;
  await withServer(
    (path, init) => {
      if (path === "rooms") return [201, { ...view(1), host_token: "s" }];
      if (path.startsWith("rooms/OLD33/host")) return [200, view(9, { code: "OLD33", seq: 7 })];
      if (!path.endsWith("publish")) return never();
      got.push(JSON.parse(String(init.body)).seq);
      fail = !fail;
      return fail ? [200, view(2)] : [503, { error: "unavailable" }];
    },
    async () => {
      for (const room of [null, { code: "OLD33", token: "t" }]) {
        const link = new HostLink(() => undefined, memory(room), undefined, undefined, () => 0);
        void link.start();
        await until(() => link.state.status === "open");
        await link.publish({ run: "r1" });
        await link.publish({ run: "r1" });
        link.stop();
      }
      assert.deepEqual(got, [1, 1, 2, 2, 1008, 1008, 1009, 1009]);
    },
  );
});
