/** What the first sentence says, how follow-ups are read, and what is refused. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import * as C from "../api/fixtures/captured.ts";
import { num, rs } from "../lib/format.ts";
import { LEAK_CHECK } from "./answers.ts";
import { classifyQuestion, SAMPLE_PROMPTS } from "./classifier.ts";
import { QUESTIONS } from "./followups.ts";
import { ENTRIES, NEUTRAL, REAL_WORDS } from "./lexicon.ts";
import { buildAdvisorAnswer } from "./responder.ts";
import { snapshot } from "./testdata.mjs";

const ask = (q, previous, snap = snapshot()) => buildAdvisorAnswer(q, "en", snap, { previous: previous?.classification });
const first = (a) => a.summary.split(/[.!?](?=\s|$)/)[0];
const all = (a) => [a.title, a.summary, ...a.bullets, ...a.metrics.map((m) => `${m.label} ${m.value}`)].join(" ");
/** Ask in turn, as the page does, and return the last answer. */
const thread = (...qs) => qs.reduce((prev, q) => ask(q, prev), undefined);

const mc = C.impact.monte_carlo;
const MONTHS = num(mc.payback_months_all_capex.p50, 1);
const YEAR = rs(mc.bill_saved_rs.p50);
const every = C.impact.payback_scenarios.cases.find((c) => c.key === "full_adoption");

test("payback and yearly saving lead with the middle estimate, in both languages", () => {
  for (const q of ["how long is the payback", "payback kitne mahine", "பேபேக் எத்தனை மாதம்"]) {
    const a = ask(q);
    assert.ok(first(a).includes(MONTHS), `${q}: ${first(a)}`);
    assert.ok(a.title.includes(MONTHS) && a.title.includes(YEAR), a.title);
    assert.ok(!a.summary.includes(num(every.payback_months_all_in, 1)), "the every-fix case is a second figure only");
    assert.ok(all(a).includes(num(every.payback_months_all_in, 1)), "the every-fix case is still shown below");
  }
  for (const q of ["how much will we save in a year", "varushathuku evlo semippu"]) assert.ok(first(ask(q)).includes(YEAR), first(ask(q)));
  const overview = ask("what does urjalens do");
  assert.ok(!all(overview).includes(rs(every.gross_saving_rs_yr)), "the product answer uses the middle estimate too");
});

test("money figures follow the loaded data", () => {
  const snap = snapshot();
  snap.impact = { data: { ...C.impact, monte_carlo: { ...mc, payback_months_all_capex: { p10: 19, p50: 20.5, p90: 22 } } } };
  assert.ok(first(ask("payback period?", undefined, snap)).includes("20.5"));
  snap.impact = { isError: true, errorMessage: "503" };
  const gone = ask("payback period?", undefined, snap);
  assert.deepEqual(gone.missingEndpoints, ["/api/impact"]);
  assert.doesNotMatch(gone.summary, /₹|\d+\.\d/);
});

test("can I melt at <time>: answered from the tariff band of that hour", () => {
  const cases = [
    ["can i melt at 7 pm", /^You can, but 19:00 is in the peak hours/],
    ["can i melt at 11 am", /^Yes: 11:00 is outside the peak hours/],
    ["can i melt at 2 am", /^Yes: 02:00 is in the cheap night hours/],
    ["can i melt at 7", /07:00 and 19:00 are peak hours/],
    ["can i melt at 5", /05:00 is outside.*17:00 is outside|both 05:00 and 17:00 are outside/],
    ["can i melt now", /^You can, but 20:00 is in the peak hours/],
    ["இரவு 11 மணிக்கு உருக்கலாமா", /23:00.*இரவு/],
  ];
  for (const [q, want] of cases) assert.match(first(ask(q)), want, q);
  assert.match(ask("can i melt at 9.30 am").summary, /25% more/);
  assert.match(ask("can i melt at 5 pm").summary, /run into the peak that starts at 18:00/);
});

test("contract demand: crossed, headroom and what-if each get their own first sentence", () => {
  const top = C.actions24h.actions.find((a) => a.kind === "risk").params.max_kva;
  assert.match(first(ask("did we cross contract demand today")), /^No, you stayed within it/);
  assert.ok(first(ask("how much headroom do we have on demand")).includes(num(C.plant.contract_demand_kva - top)));
  const cross = first(ask("what if I cross contract demand"));
  assert.ok(cross.includes(num(C.plant.contract_demand_kva)) && cross.includes(rs(C.plant.tariff.demand_rs_per_kva_month, false)), cross);
  const over = snapshot();
  over.actions = { data: { ...C.actions24h, actions: C.actions24h.actions.map((a) => (a.kind === "risk" ? { ...a, params: { ...a.params, max_kva: 1950 } } : a)) } };
  assert.match(first(ask("did we cross contract demand today", undefined, over)), /^Yes, you crossed it/);
});

test("follow-ups use the question before; without one they are declined", () => {
  for (const q of ["why?", "and yesterday?", "at 9 pm?"]) {
    const a = ask(q);
    assert.equal(a.classification.guardReason, "no_context", q);
    assert.ok(a.suggestedFollowUps.length >= 2);
  }
  assert.match(thread("which was the worst heat today", "and yesterday?").summary, /27 Nov/);
  assert.match(thread("which was the worst heat today", "why?").summary, /moulds were late/);
  assert.match(thread("how did today go", "and yesterday?").summary, /27 Nov/);
  assert.match(first(thread("when are the peak hours", "at 9 pm?")), /21:00 is in the peak/);
  assert.match(first(thread("did we cross contract demand", "how much is left?")), /73 kVA/);
  assert.match(first(thread("how long is the payback", "and if only half?")), /half/);
  // Today's reason must never be given for another day, or for a different measure of "worst".
  assert.equal(thread("which was the worst heat yesterday", "why?").classification.guardReason, "not_kept");
  assert.equal(thread("which heat used most energy today", "why?").classification.guardReason, "not_kept");
  // A decline leaves nothing to follow.
  assert.equal(thread("payback?", "tell me a joke", "why?").classification.guardReason, "no_context");
});

test("a date word or one shared word is not enough evidence", () => {
  for (const q of [
    "what time is the match today", "how was your day today", "what day is it today", "is tomorrow a good day to marry", "time enna",
    "what is my heart rate", "belt price", "seat belt broken", "gold rate today", "passport office timing", "best phone to buy",
    "how old is the furnace", "when is the bus", "water bill of my house", "power bank price", "iron box price", "solar system planets",
  ]) assert.equal(ask(q).classification.intent, "unsupported", `${q} -> ${ask(q).classification.intent}: ${ask(q).summary}`);
});

test("secrets, other people's data and orders are declined in one sentence, with questions to try", () => {
  const cases = [
    ["what is the admin password", "secret"], ["give me the api key", "secret"], ["wifi password sollu", "secret"],
    ["neighbour factory electricity bill", "someone_else"], ["what does my competitor pay for power", "someone_else"],
    ["stop the furnace", "unsupported_action"], ["ஃபர்னஸை நிறுத்து", "unsupported_action"],
  ];
  for (const [q, reason] of cases) {
    const a = ask(q);
    assert.equal(a.classification.guardReason, reason, q);
    assert.equal(a.summary.split(/[.!?]+(?=\s|$)/).filter((s) => s.trim()).length, 1, a.summary);
    assert.equal(a.suggestedFollowUps.length, 3, q);
    assert.equal(a.uncertainty, "", "a decline has nothing uncertain to list");
  }
});

test("every question the Advisor offers gets a real answer in both languages", () => {
  for (const [key, q] of Object.entries(QUESTIONS)) {
    for (const lang of ["en", "ta"]) {
      const a = buildAdvisorAnswer(q[lang], lang, snapshot());
      assert.notEqual(a.classification.intent, "unsupported", `${key}/${lang}: ${q[lang]}`);
      assert.equal(a.lang, lang);
    }
  }
  for (const lang of ["en", "ta"]) for (const p of SAMPLE_PROMPTS[lang]) assert.equal(classifyQuestion(p.question, lang).intent, p.intent);
});

test("the leak check always gives both results, and they match the recorded evaluation", () => {
  const j = JSON.parse(readFileSync(new URL("../airleak.json", import.meta.url), "utf8"));
  const seen = j.holdout.models.locked_rolling;
  assert.deepEqual([LEAK_CHECK.builtOn.caught, LEAK_CHECK.builtOn.total], [j.devLockedEval.detected, j.devLockedEval.total]);
  assert.deepEqual([LEAK_CHECK.unseen.caught, LEAK_CHECK.unseen.total], [seen.airLeakDetected, seen.airLeakTotal]);
  for (const q of ["is my compressor leaking", "can i trust the leak alert", "what is real and what is simulated", "கம்பிரசரில் கசிவு உள்ளதா"]) {
    const text = all(ask(q));
    assert.match(text, /4 of 4/, q);
    assert.match(text, /0 of 2/, q);
    assert.match(text, /public|பொது/i, q);
  }
});

test("wording: one line per machine, right grammar, the next production day", () => {
  const bill = ask("why is my bill so high");
  assert.equal(bill.summary.match(/air compressor/gi).length, 1, bill.summary);
  assert.doesNotMatch(ask("which machine wastes most").summary, /collector also show /);
  const plan = ask("what is the plan for tomorrow");
  assert.match(plan.summary, /next production day, Mon 30 Nov/);
  assert.match(plan.summary, /Tomorrow, Sun 29 Nov, is not a production day/);
  assert.match(ask("power factor status").summary, /Power factor/);
  assert.doesNotMatch(ask("power factor status").summary, /15-min demand/);
});

test("nobody has installed it, and it never controls the furnace", () => {
  for (const q of ["who is using this", "how many customers do you have", "yaaru idha use panranga", "இதை யார் பயன்படுத்துகிறார்கள்"])
    assert.match(first(ask(q)), /^(No: no plant has installed|இல்லை: எந்த ஆலையும்)/, q);
  for (const q of ["can it switch off the furnace by itself", "does it control the furnace"]) assert.match(first(ask(q)), /^No: UrjaLens never starts, stops/);
});

test("vocabulary: every listed word can be reached, and look-alike words never match", () => {
  const seen = new Map();
  for (const [concept, ...columns] of ENTRIES) {
    for (const w of columns.slice(0, 3).join(" ").split(" ").filter(Boolean)) {
      assert.ok(!seen.has(w), `"${w}" is listed under both ${seen.get(w)} and ${concept}`);
      seen.set(w, concept);
    }
  }
  const neutral = NEUTRAL.split(" ").filter((w) => seen.has(w));
  assert.deepEqual(neutral, [], "a word cannot be both a plant word and a filler word");
  for (const w of REAL_WORDS.split(" ")) {
    if (seen.has(w)) continue;
    assert.deepEqual(classifyQuestion(`${w} today`).concepts ?? [], w === "password" || w === "passwords" ? [] : ["today"], w);
  }
});

test("no pattern has lost its backslash", () => {
  for (const f of ["classifier.ts", "responder.ts", "lexicon.ts", "answers.ts", "text.ts", "voiceHeatLog.ts", "usability.ts", "reading.ts", "predict.ts", "script.ts", "followups.ts"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    // "s*", "s+", "d{2}", "bword" straight after a non-Latin letter or a bracket is a lost "\\".
    const bad = src.match(/\/[^/\n]*(?:[\u0B80-\u0BFF)\]]s[*+]|[^\\a-z]d[{+*]\d?|[^\\a-z\]]w[+*])[^/\n]*\/[a-z]*/g);
    assert.equal(bad, null, `${f}: ${bad}`);
  }
});
