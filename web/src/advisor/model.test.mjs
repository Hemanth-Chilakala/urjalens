/** The trained topic model: shipped weights, the example questions behind them, and how a reading is shown. */
import test from "node:test";
import assert from "node:assert/strict";

import * as C from "../api/fixtures/captured.ts";
import { num } from "../lib/format.ts";
import { fingerprint, phrases, train } from "../../scripts/train-advisor.mjs";
import { classifyQuestion } from "./classifier.ts";
import { HALF_A, HALF_B } from "./heldout.questions.mjs";
import { MODEL, TRAINED_ON } from "./model.ts";
import { answeredQuestion } from "./questions.ts";
import { LABELS, loadModel, predict } from "./predict.ts";
import { normalizeQuery, questionType, readEntities, readWords } from "./reading.ts";
import { buildAdvisorAnswer } from "./responder.ts";
import { snapshot } from "./testdata.mjs";
import { TOPICS, TOPIC_IDS } from "./topics.ts";

const ask = (q, options = {}) => buildAdvisorAnswer(q, "en", snapshot(), options);
const heats = C.heats.heats;
const top = (key) => [...heats].sort((a, b) => b[key] - a[key])[0];

test("the shipped weights were trained on exactly these example questions", () => {
  assert.equal(TRAINED_ON, fingerprint(), "run: node --experimental-strip-types scripts/train-advisor.mjs");
});

test("training again gives the shipped weights", () => {
  const again = loadModel(train(phrases()));
  const shipped = loadModel(MODEL);
  // Rounding may differ by one step between Node versions; nothing more.
  const ids = new Set([...again.rows.keys(), ...shipped.rows.keys()]);
  const missing = [...ids].filter((id) => !again.rows.has(id) || !shipped.rows.has(id));
  assert.ok(missing.length <= ids.size * 0.005, `${missing.length} of ${ids.size} rows differ`);
  const K = LABELS.length;
  let far = 0;
  for (const [id, a] of again.rows) {
    const b = shipped.rows.get(id);
    if (b != null) for (let k = 0; k < K; k++) if (Math.abs(again.weights[a * K + k] - shipped.weights[b * K + k]) > MODEL.scale * 1.01) far++;
  }
  assert.equal(far, 0);
});

test("the example questions are varied enough and hold none of the held-out ones", () => {
  const rows = phrases();
  const count = (f) => rows.filter(f).length;
  for (const id of TOPIC_IDS) assert.ok(count((r) => r.label === id) >= 60, `${id}: ${count((r) => r.label === id)}`);
  assert.ok(count((r) => r.label === "decline") >= 600);
  for (const lang of ["en", "tg", "hi", "ta"]) assert.ok(count((r) => r.lang === lang && r.label === "decline") >= 60, lang);
  const known = new Set(rows.map((r) => normalizeQuery(r.q)));
  assert.deepEqual([...HALF_A, ...HALF_B].map((x) => x.q).filter((q) => known.has(normalizeQuery(q))), []);
});

test("probabilities add up to one, and an empty question gives no topic", () => {
  const norm = normalizeQuery("why is power so dear");
  const words = readWords(norm);
  const p = predict({ words, type: questionType(norm), entities: readEntities(norm, norm, words.concepts) });
  assert.equal(p.length, LABELS.length);
  assert.ok(Math.abs(p.reduce((sum, r) => sum + r.p, 0) - 1) < 1e-6);
});

test("every topic is reached by its own question, in English and Tamil", () => {
  for (const id of TOPIC_IDS) for (const lang of ["en", "ta"]) assert.equal(classifyQuestion(TOPICS[id].question[lang], lang).topic, id, `${id}/${lang}`);
});

test("a question picked by hand is answered as picked, and a guess is either answered or put as a choice", () => {
  const q = "is it cheaper after ten at night";
  const other = ask(q, { topic: "tariff" });
  assert.equal(other.classification.topic, "tariff");
  assert.equal(other.classification.intent, "tariff_plant");
  // Every answer names the question it answers; an unsure reading is a choice of 3 questions.
  for (const r of phrases()) {
    const c = classifyQuestion(r.q);
    if (c.intent !== "unsupported") for (const lang of ["en", "ta"]) assert.ok(answeredQuestion(c, lang).length > 8, r.q);
    if (c.guardReason === "unsure") assert.ok(c.near.length === 3 && new Set(c.near).size === 3, r.q);
    else assert.ok((c.near ?? []).length <= 3);
    if (c.intent !== "unsupported") assert.ok(!(c.near ?? []).includes(c.topic), r.q);
  }
});

test("a decline offers the nearest questions, always three", () => {
  for (const q of ["blah blah", "tell me the salary of the melter", "is it", "something about the thing"]) {
    const a = ask(q);
    assert.equal(a.classification.intent, "unsupported", q);
    assert.equal(a.suggestedFollowUps.length, 3, q);
  }
});

test("a question about the week uses the days in the heat log and names them", () => {
  const long = top("hold_min");
  const a = ask("longest wait this week");
  assert.match(a.summary, new RegExp(`Heat ${long.heat_no} on `));
  assert.ok(a.summary.includes(`${num(long.hold_min)} minutes`), a.summary);
  assert.match(a.summary, /from 23 Nov to 28 Nov/);
  assert.match(ask("which was the worst heat this week").summary, /from 23 Nov to 28 Nov/);
  // Thursday is 26 Nov in the loaded data; no heats ran on Sunday.
  assert.match(ask("which was the worst heat on thursday").summary, /26 Nov/);
  assert.equal(ask("which was the worst heat on sunday").classification.intent, "unsupported");
});

test("the heat that used the most power is judged on units, not units per tonne", () => {
  const day = heats.filter((h) => h.heat_id.startsWith("20261128"));
  const most = [...day].sort((a, b) => b.kwh - a.kwh)[0];
  const a = ask("which heat used the most power today");
  assert.match(a.summary, new RegExp(`^Heat ${most.heat_no} used the most power`));
  assert.ok(a.summary.includes(`${num(most.kwh)} kWh for`), a.summary);
});

test("AI is answered with what is true of the product, and how it was developed is left to the entrant", () => {
  for (const q of ["Did AI build this?", "Was this made with ChatGPT?", "is this answer written by ai", "AI se banaya hai kya", "இதை AI உருவாக்கியதா?"]) {
    const a = ask(q);
    assert.equal(a.classification.ask, "uses_ai", q);
    const text = [a.title, a.summary, ...a.bullets].join(" ");
    assert.match(a.summary, a.lang === "ta" ? /ஜெனரேட்டிவ் AI இல்லை/ : /^No generative AI writes these answers or works out a saving\. A small text classifier picks the topic, and fixed rules pick a prepared answer\.$/, q);
    assert.match(text, a.lang === "ta" ? /Hemanth/ : /can't answer how the project was developed/, q);
    assert.doesNotMatch(text, /coding|assistant|helped build|நிரல் உதவி/i, q);
  }
});

test("doing better than before compares the two periods in the data", () => {
  const { value, baseline_value, days, baseline_days } = C.overview.sec_comparison.primary;
  const a = ask("Are we using less power than before?");
  for (const n of [value, baseline_value, days, baseline_days]) assert.ok(a.summary.includes(num(n)), a.summary);
  assert.match(a.summary, value < baseline_value ? /^Yes/ : /^No/);
});

test("years and months outside the data are declined", () => {
  for (const q of ["what was our bill in 2021", "how much did we save last year", "how many heats in march"]) assert.equal(ask(q).classification.intent, "unsupported", q);
});

test("the machine that uses the most and the one that wastes the most are told apart", () => {
  const points = C.overview.load.points;
  const share = points.reduce((s, p) => s + p.furnace_kw, 0) / points.reduce((s, p) => s + p.incomer_kw, 0);
  assert.ok(share > 0.5);
  for (const q of ["which machine uses the most power", "which motor eats the most units"]) {
    const a = ask(q);
    assert.match(a.summary, /^The induction furnace uses the most/, q);
    assert.ok(a.summary.includes(`${Math.round(share * 100)}%`), a.summary);
  }
  assert.match(ask("which machine wastes the most").summary, /^Air compressor wastes the most/);
  assert.equal(ask("which machine used the most power yesterday").classification.intent, "unsupported");
});

test("late moulds: the first sentence says when the plan holds", () => {
  assert.match(ask("is the plan safe if moulds are late").summary, /^The heat plan only holds if the moulds are ready on time\./);
});

test("the rate at an hour is a tariff question; melting at an hour is not", () => {
  const rate = ask("what is the unit rate at 7 pm");
  assert.equal(rate.classification.intent, "tariff_plant");
  assert.match(rate.summary, /^19:00 is in the peak hours, so each unit costs ₹9\.38/);
  assert.equal(ask("can we run a heat at 8 pm").classification.intent, "melt_time");
});

test("days and heats spoken as words", () => {
  assert.match(ask("how did the previous day go").summary, /27 Nov/);
  assert.match(ask("how was the day before yesterday").summary, /26 Nov/);
  assert.equal(classifyQuestion("show me heat number ten").entities.heatNo, 10);
  assert.equal(classifyQuestion("why was the fifth melt slow").entities.heatNo, 5);
  assert.equal(classifyQuestion("how many units does one heat take").entities.heatNo, null);
});

test("tomorrow's readings are not known today", () => {
  assert.equal(ask("what will be the highest kva tomorrow").classification.intent, "unsupported");
  assert.equal(ask("which heat will be worst tomorrow").classification.intent, "unsupported");
});

test("doubt about a leak alert gets the test results, a plain leak question gets the compressor", () => {
  for (const q of ["can a power meter really find an air leak", "does the leak alert prove anything", "leak alert, can i trust it"]) assert.equal(ask(q).classification.intent, "leak_check", q);
  assert.equal(ask("is my compressor leaking").classification.intent, "machine_status");
});

test("a shared word is not enough: questions from elsewhere are declined", () => {
  for (const q of ["import tariff on toys in america", "is there light on jupiter", "my horoscope for today please", "how much is the train ticket", "bill of materials for a sofa", "roman empire peak"])
    assert.equal(ask(q).classification.intent, "unsupported", q);
});

test("what a judge asks first is answered", () => {
  const first = {
    privacy: ["does my file leave this computer", "will schneider see my numbers"],
    control: ["can this switch off my furnace", "do i have to follow the plan"],
    real: ["is this a real plant", "which numbers are measured"],
    customers: ["has any foundry tried it", "who uses this"],
    price: ["what is the upfront cost", "is there a monthly fee"],
    payback: ["when does it break even"],
    product: ["what does this do", "give me the elevator pitch"],
    schneider: ["how is this different from ecostruxure", "is this just an energy monitor"],
    uses_ai: ["how much did ai help you"],
    fix: ["where should i start to save power"],
    today: ["how are we doing today"],
    bill_why: ["what is the biggest reason for my bill"],
    demand: ["how close are we to the limit"],
  };
  for (const [topic, list] of Object.entries(first)) for (const q of list) assert.equal(classifyQuestion(q).topic, topic, q);
});
