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
import { NO_REPLY, SAFE_TO_WAIT, advisoryMessage, parseReply, quickReplies } from "../lab/supervisor.ts";
import { HostLink, type LinkState } from "./host.ts";
import { liveAdvisory, liveOutcome, optionText } from "./messages.ts";
import { LANGS, type HostView, type Lang } from "./protocol.ts";
import { formatBits, qrMatrix, qrPath, reedSolomon, versionBits } from "./qr.ts";
import { speakable } from "./speech.ts";
import { QUIET_WORDS, mostlyTiming, silentResult, verdict } from "./verdict.ts";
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
  assert.equal(morning.why!.en, "Most of the ₹944 comes from melting after 10:00, when the unit price drops. That is why 45 min, though the metal would wait only 11.");
  for (const l of LANGS) {
    for (const part of ["₹944", "10:00", "45", "11"]) assert.ok(morning.why![l].includes(part), morning.why![l]);
    // The forecast, split so 33 kWh and ₹944 add up; never the result (₹913, 27.9 kWh).
    for (const part of ["33 kWh", "₹944", "₹247", "₹697"]) assert.ok(morning.text[l].includes(part), morning.text[l]);
    assert.doesNotMatch(morning.why![l] + morning.text[l], /913|27\.9/);
    assert.ok(!morning.text[l].includes(SAFE_TO_WAIT[l]), "the safety line is shown once, above the replies");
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

test("link: this screen's answer stands only when the relay took it first", async () => {
  const decided = (by: string) => view(5, { round: { id: "r1", mode: "first", no_votes: false, tally: {}, votes: 0, seconds_left: null, texts: [], decision: { by, option: "r0", text: null, label: "Phone 1", tie: false } } as HostView["round"] });
  for (const [answer, ours] of [[decided("phone"), false], [decided("vote"), false], [decided("lab"), true]] as const) {
    await withServer(
      (path) => (path === "rooms" ? [201, { ...view(1), host_token: "s" }] : path.endsWith("settle") ? [200, answer] : never()),
      async () => {
        const link = new HostLink(() => undefined, memory());
        void link.start();
        await until(() => link.state.status === "open");
        assert.equal(await link.settleFirst("r1", null, { decision_kind: "noreply", summary: NO_REPLY }), ours);
        link.stop();
      },
    );
  }
  // Nothing reached the relay: the lab carries on alone.
  await withServer(
    (path) => (path === "rooms" ? [201, { ...view(1), host_token: "s" }] : path.endsWith("settle") ? [409, { error: "advisory_closed" }] : never()),
    async () => {
      const link = new HostLink(() => undefined, memory());
      void link.start();
      await until(() => link.state.status === "open");
      assert.equal(await link.settleFirst("r1", "r0"), true);
      link.stop();
    },
  );
});

test("link: no relay means no phones, and nothing throws", async () => {
  await withServer(() => [404, { detail: "API endpoint not found" }], async () => {
    const link = new HostLink(() => undefined, memory());
    await link.start();
    assert.equal(link.state.status, "unavailable");
    await link.publish({ clear: true });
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
      void link.publish({ state: { phase: "running" } });
      await link.publish({ state: { phase: "alert" } });
      assert.deepEqual(got, ["running", "alert"]);
      link.stop();
    },
  );
});
