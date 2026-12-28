/**
 * Trains the Energy Advisor's topic classifier from the example questions in
 * src/advisor/training/ and writes src/advisor/model.ts. Full-batch, no random numbers.
 *
 *   node --experimental-strip-types scripts/train-advisor.mjs            train and write
 *   ... --cv                       5-fold cross-validation on our own phrases, writes nothing
 *   ... --test <file.tsv> [--v]    score the shipped weights on "label<TAB>question" lines
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { classifyQuestion, LIMITS } from "../src/advisor/classifier.ts";
import { LABELS, SIZE, features, hash, loadModel, stem, table } from "../src/advisor/predict.ts";
import { normalizeQuery, questionType, readEntities, readWords } from "../src/advisor/reading.ts";
import { TOPICS, related } from "../src/advisor/topics.ts";

const DIR = new URL("../src/advisor/training/", import.meta.url);
const OUT = new URL("../src/advisor/model.ts", import.meta.url);
const K = LABELS.length;

/** Every example question: { label, lang, q }. */
export function phrases() {
  const out = [];
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".txt")).sort()) {
    let label, lang;
    for (const line of readFileSync(new URL(file, DIR), "utf8").split(/\r?\n/)) {
      const head = line.match(/^\[(\w+) (en|tg|hi|ta)\]$/);
      if (head) [, label, lang] = head;
      else if (line.trim()) out.push({ label, lang, q: line.trim() });
    }
  }
  const bad = out.find((x) => !LABELS.includes(x.label));
  if (bad) throw new Error(`unknown topic ${bad.label}`);
  // The same question in two scripts is one example.
  const seen = new Set();
  return out.filter((r) => { const k = normalizeQuery(r.q); return !seen.has(k) && seen.add(k); });
}

export const fingerprint = (rows = phrases()) =>
  createHash("sha256").update(rows.map((r) => `${r.label}\t${r.q}`).join("\n")).digest("hex").slice(0, 16);

const read = (q) => {
  const norm = normalizeQuery(q);
  const words = readWords(norm);
  return { words, type: questionType(norm), entities: readEntities(q, norm, words.concepts) };
};

/** One typing slip in the longest word, the same slip every time: swap, drop or double a letter. */
function slip(q) {
  if (/[\u0B80-\u0BFF]/.test(q)) return null;
  const words = q.split(" ");
  const i = words.reduce((b, w, k) => (w.length > words[b].length ? k : b), 0);
  const w = words[i];
  if (w.length < 5) return null;
  const h = hash(q);
  const at = 1 + (h % (w.length - 2));
  words[i] = [w.slice(0, at) + w[at + 1] + w[at] + w.slice(at + 2), w.slice(0, at) + w.slice(at + 1), w.slice(0, at) + w[at] + w.slice(at)][h % 3];
  return words.join(" ");
}

export const SETTINGS = { steps: 150, pace: 4, l1: 4e-6, l2: 1e-6, slipWeight: 0.35, declineWeight: 1.8, step: 1.3, minCount: 2 };
// For experiments only: ADVISOR_SET='{"l1":1e-5}'
if (process.env.ADVISOR_SET) {
  const { size, ...rest } = JSON.parse(process.env.ADVISOR_SET);
  Object.assign(SETTINGS, rest);
  Object.assign(SIZE, size);
}

/** The writing half of the range coder in predict.ts. */
function writer() {
  const odds = new Uint16Array(2048).fill(1024);
  const bytes = [];
  let low = 0, range = 0xffffffff, held = 0, waiting = 1;
  const shift = () => {
    if (low < 0xff000000 || low > 0xffffffff) {
      const carry = low > 0xffffffff ? 1 : 0;
      for (; waiting; waiting--) { bytes.push((held + carry) & 255); held = 255; }
      held = Math.floor(low / 0x1000000) & 255;
    }
    waiting++;
    low = (low % 0x1000000) * 256;
  };
  const coder = (c, bit) => {
    const bound = (range >>> 11) * odds[c];
    if (bit) { low += bound; range -= bound; odds[c] -= odds[c] >> 5; }
    else { range = bound; odds[c] += (2048 - odds[c]) >> 5; }
    while (range < 0x1000000) { range = (range << 8) >>> 0; shift(); }
    return bit;
  };
  return { coder, finish: () => { for (let i = 0; i < 5; i++) shift(); return Buffer.from(bytes).toString("base64").replace(/=+$/, ""); } };
}

export function train(rows, s = SETTINGS) {
  // A word is known when enough example questions use it; the rest teach the model what a strange word means.
  const seen = new Map();
  for (const r of rows) for (const w of new Set(read(r.q).words.tokens.map(stem))) seen.set(w, (seen.get(w) ?? 0) + 1);
  const known = new Set([...seen].filter(([, n]) => n >= s.minCount).map(([w]) => w));
  const isKnown = (w) => known.has(w);

  const perLabel = new Map();
  for (const r of rows) perLabel.set(r.label, (perLabel.get(r.label) ?? 0) + 1);
  const mean = rows.length / perLabel.size;
  const samples = [];
  const count = new Map();
  for (const r of rows) {
    const y = LABELS.indexOf(r.label);
    const base = Math.sqrt(mean / perLabel.get(r.label)) * (r.label === "decline" ? s.declineWeight * Math.sqrt(perLabel.get("decline") / mean) * 0.8 : 1);
    for (const [q, w] of [[r.q, base], [slip(r.q), base * s.slipWeight]]) {
      if (!q) continue;
      const x = [...features(read(q), isKnown)];
      const norm = Math.sqrt(x.reduce((a, [, v]) => a + v * v, 0)) || 1;
      if (q === r.q) for (const [id] of x) count.set(id, (count.get(id) ?? 0) + 1);
      samples.push({ x: x.map(([id, v]) => [id, v / norm]), y, w });
    }
  }
  const ids = [...count].filter(([, n]) => n >= s.minCount).map(([id]) => id).sort((a, b) => a - b);
  const row = new Map(ids.map((id, i) => [id, i]));
  for (const t of samples) {
    const kept = t.x.filter(([id]) => row.has(id));
    t.i = Int32Array.from(kept, ([id]) => row.get(id) * K);
    t.v = Float64Array.from(kept, ([, v]) => v);
  }
  const total = samples.reduce((a, t) => a + t.w, 0);
  const n = ids.length * K;

  // Accelerated proximal gradient (FISTA) on the weighted log loss with L1 and L2.
  let W = new Float64Array(n + K);
  let Y = new Float64Array(n + K);
  const G = new Float64Array(n + K);
  const z = new Float64Array(K);
  let mom = 1;
  // Each feature gets its own step: a rare word learns as fast as a common one.
  const lr = new Float64Array(ids.length + 1);
  for (const t of samples) {
    const spread = (1 + t.v.reduce((a, v) => a + v, 0)) * t.w / total / 2;
    for (let j = 0; j < t.i.length; j++) lr[t.i[j] / K] += t.v[j] * spread;
    lr[ids.length] += spread;
  }
  for (let r = 0; r < lr.length; r++) lr[r] = s.pace / (lr[r] + s.l2);
  for (let step = 0; step < s.steps; step++) {
    G.fill(0);
    for (const t of samples) {
      for (let k = 0; k < K; k++) z[k] = Y[n + k];
      for (let j = 0; j < t.i.length; j++) { const a = t.i[j], v = t.v[j]; for (let k = 0; k < K; k++) z[k] += v * Y[a + k]; }
      let top = -Infinity;
      for (let k = 0; k < K; k++) if (z[k] > top) top = z[k];
      let sum = 0;
      for (let k = 0; k < K; k++) sum += z[k] = Math.exp(z[k] - top);
      const w = t.w / total;
      for (let k = 0; k < K; k++) z[k] = w * (z[k] / sum - (k === t.y ? 1 : 0));
      for (let j = 0; j < t.i.length; j++) { const a = t.i[j], v = t.v[j]; for (let k = 0; k < K; k++) G[a + k] += v * z[k]; }
      for (let k = 0; k < K; k++) G[n + k] += z[k];
    }
    const next = (1 + Math.sqrt(1 + 4 * mom * mom)) / 2;
    const beta = (mom - 1) / next;
    mom = next;
    const N = new Float64Array(n + K);
    for (let a = 0; a < n + K; a++) {
      const rate = lr[(a / K) | 0];
      let v = Y[a] - rate * (G[a] + (a < n ? s.l2 * Y[a] : 0));
      if (a < n) v = Math.sign(v) * Math.max(0, Math.abs(v) - rate * s.l1);
      N[a] = v;
      Y[a] = v + beta * (v - W[a]);
    }
    W = N;
  }

  // Whole-number weights, in the shape model.ts stores. A word's row stays even when it is all zero: it marks a known word.
  const q = Array.from(W, (v) => Math.round(v / s.step) || 0);
  const words = new Set([...known].map((w) => hash(`w:${w}`)));
  const table_ = ids.map((id, r) => ({ id, cells: Int16Array.from(q.slice(r * K, r * K + K)) })).filter((r) => words.has(r.id) || r.cells.some(Boolean));
  const out = writer();
  table(out.coder, table_.length, (i) => table_[i]);
  return { data: out.finish(), rows: table_.length, scale: s.step, bias: q.slice(n) };
}

/* ---------- Scoring ---------- */

/*
 * Four results. "right": a full answer to the thing asked, or a refusal where one is due.
 * "offered": no answer, but the wanted question is among the choices. "missed": no answer and no
 * useful choice. "wrong": a full answer to something else.
 */
const RESULTS = ["right", "offered", "missed", "wrong"];
const add = (t, key, what) => (t[key] ??= { right: 0, offered: 0, missed: 0, wrong: 0, n: 0, full: 0 }, t[key][what]++, t[key].n++, t[key]);
const mark = (t, key, [what, full]) => { const row = add(t, key, what); if (full) row.full++; };
const show = (name, t) => {
  for (const [k, v] of Object.entries(t))
    console.log(`${name} ${k.padEnd(13)} n=${String(v.n).padStart(4)}  ${RESULTS.map((r) => `${r} ${String(v[r]).padStart(4)}`).join("  ")}  full answers ${String(v.full).padStart(4)}, right ${v.full ? (100 * (v.full - v.wrong) / v.full).toFixed(1) : "-"}%`);
};

const FOLDS = 5;
function foldOf(rows) {
  const nth = new Map();
  return rows.map((r) => { const key = `${r.label} ${r.lang}`; const i = nth.get(key) ?? 0; nth.set(key, i + 1); return i % FOLDS; });
}
const topicOf = (c) => c.intent === "unsupported" ? "decline" : (c.topic ?? c.intent);
/** How one reading of a phrase with a known topic turned out: [result, was it a full answer]. */
function judge(c, label) {
  const full = c.intent !== "unsupported";
  if (label === "decline") return [full ? "wrong" : "right", full];
  if (!full) return [(c.near ?? []).some((t) => related(t, label)) ? "offered" : "missed", false];
  const want = TOPICS[label];
  return [c.topic ? (related(c.topic, label) ? "right" : "wrong") : c.intent === want.intent ? "right" : "wrong", true];
}
const SHIPPED = { ...LIMITS };
/** The shipped limit first, then other values of `answer`. */
const STEPS_OF_CERTAINTY = [SHIPPED, ...[0.5, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9].map((answer) => ({ answer, named: answer - 0.1 }))];
const named = (s) => (s === SHIPPED ? "shipped" : `${s.answer}`);
/** One fold: train on the other four and read the fifth. */
function readFold(f, rows = phrases()) {
  const fold = foldOf(rows);
  const raw = train(rows.filter((_, i) => fold[i] !== f));
  if (f === 0) console.error(`model ${gzipSync(JSON.stringify(raw)).length} bytes zipped`);
  const model = loadModel(raw);
  return rows.flatMap((r, i) => {
    if (fold[i] !== f) return [];
    return [{ ...r, at: STEPS_OF_CERTAINTY.map((limits) => {
      Object.assign(LIMITS, limits);
      const c = classifyQuestion(r.q, "en", null, { model });
      return [...judge(c, r.label), topicOf(c), c.confidence, (c.near ?? []).join(",")];
    }) }];
  });
}
/** Folds run side by side, one process each. */
async function crossValidate() {
  const parts = await Promise.all(Array.from({ length: FOLDS }, (_, f) => new Promise((ok, no) =>
    execFile(process.execPath, ["--experimental-strip-types", "--no-warnings", fileURLToPath(import.meta.url), "--fold", String(f)], { maxBuffer: 1 << 28 }, (e, out, err) => { if (err) console.log(err.trim()); if (e) no(e); else ok(JSON.parse(out)); }))));
  return parts.flat();
}

/** Labels of the outside question lists, as the reports that answer them. */
export const ACCEPT = {
  bill: (c) => c.intent === "bill_drivers",
  demand: (c) => c.intent === "demand_charge" || c.ask === "pf_rule",
  machine_rank: (c) => c.intent === "machine_ranking",
  machine_status: (c) => c.intent === "machine_status",
  actions: (c) => c.intent === "actions_waste",
  about: (c) => c.intent === "product_overview" || (c.intent === "about" && !["customers", "privacy", "cloud", "tariff_change", "missing_readings"].includes(c.ask)),
  customers: (c) => c.intent === "about" && ["customers", "other_plants"].includes(c.ask),
  privacy: (c) => c.intent === "about" && ["privacy", "cloud", "typed_text"].includes(c.ask),
  carbon: (c) => c.intent === "carbon_cbam",
  solar: (c) => c.intent === "decarbonise_solar",
  heat_one: (c) => c.intent === "heat_lookup" && (c.entities.heatNo != null || c.entities.heatId != null),
  heat_worst: (c) => (c.intent === "heat_lookup" && c.ask === "worst_heat") || c.intent === "lead_heat",
  payback: (c) => c.intent === "impact_annual" && c.ask !== "timing_saving",
  price: (c) => c.intent === "price_capex",
  savings_month: (c) => c.intent === "savings_mv" && !["today_saving", "check_saving"].includes(c.ask),
  today: (c) => c.intent === "today_summary",
  yesterday: (c) => ["heat_lookup", "today_summary"].includes(c.intent) && c.entities.relativeDay === "yesterday",
  control: (c) => c.intent === "approval_control",
  leak_check: (c) => c.intent === "leak_check",
  melt_time: (c) => c.intent === "melt_time" || ["melt_when", "cheap_hours", "peak_hours"].includes(c.ask),
  tariff: (c) => c.intent === "tariff_plant",
  plan: (c) => c.intent === "schedule_plan",
  real_or_simulated: (c) => c.intent === "evidence_limits" || c.ask === "other_plants" || c.ask === "customers",
  decline: (c) => c.intent === "unsupported",
};

export const guessLang = (q) => {
  if (/[\u0B80-\u0BFF]/.test(q)) return "ta";
  if (/\b(hai|kya|kitn[aei]|kab|kaun|kaise|kyu\w*|kyon|ka|ki|ke|mein|se|hua|hui|kar\w*|bijli|kal|aaj|nahi|mera|ho)\b/i.test(q)) return "hi";
  if (/\b(evlo|enna|epdi|eppo|yen|panna\w*|pannu\w*|iruk\w*|irukka|namma|indha|endha|inniku|nethu|naalai\w*|yaaru?|la|ku|ah|idhu|aagum|\w+(uma|lama|udhu|uthu))\b/i.test(q)) return "tg";
  return "en";
};

/** Scores a list of outside questions at every limit. The label may be a topic, several, or one of ACCEPT. */
export function scoreFile(path, model, verbose) {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.split("\t"));
  const known = (l) => ACCEPT[l] || TOPICS[l];
  const one = (c, l) => {
    if (l === "decline" || TOPICS[l]) return judge(c, l);
    const full = c.intent !== "unsupported";
    if (full) return [ACCEPT[l](c) ? "right" : "wrong", true];
    return [(c.near ?? []).some((t) => ACCEPT[l]({ ...TOPICS[t], entities: c.entities ?? {} })) ? "offered" : "missed", false];
  };
  for (const limits of STEPS_OF_CERTAINTY) {
    Object.assign(LIMITS, limits);
    const t = {}, misses = [];
    for (const [labels, q] of lines) {
      if (!q || !labels.split("|").every(known)) { if (limits === SHIPPED) console.log("skipped:", labels, q); continue; }
      const c = classifyQuestion(q, "en", null, { model });
      const got = labels.split("|").map((l) => one(c, l)).sort((a, b) => RESULTS.indexOf(a[0]) - RESULTS.indexOf(b[0]))[0];
      mark(t, "all", got);
      if (limits !== SHIPPED) continue;
      mark(t, guessLang(q), got);
      mark(t, labels === "decline" ? "must decline" : "answerable", got);
      if (got[0] !== "right") misses.push(`${got[0].padEnd(8)} ${labels.padEnd(18)} ${q}  -> ${topicOf(c)}/${c.ask ?? ""} ${c.guardReason ?? c.confidence} ${(c.near ?? []).join(",")}`);
    }
    Object.assign(LIMITS, SHIPPED);
    show(`list@${named(limits)}`, t);
    if (verbose && misses.length) console.log(misses.sort().reverse().join("\n"));
  }
}

const args = process.argv.slice(2);
if (process.argv[1]?.endsWith("train-advisor.mjs")) await main();
async function main() {
  const began = Date.now();
  if (args.includes("--test")) scoreFile(args[args.indexOf("--test") + 1], undefined, args.includes("--v"));
  else if (args.includes("--fold")) {
    process.stdout.write(JSON.stringify(readFold(Number(args[args.indexOf("--fold") + 1]))));
    return;
  } else if (args.includes("--cv")) {
    const done = await crossValidate();
    STEPS_OF_CERTAINTY.forEach((limits, i) => {
      const t = {};
      const misses = [];
      for (const r of done) {
        const [what, full, got, p, near] = r.at[i];
        mark(t, "all", [what, full]);
        if (i) continue;
        mark(t, r.label === "decline" ? "must decline" : "answerable", [what, full]);
        mark(t, r.lang, [what, full]);
        if (what !== "right") misses.push(`${what} ${r.label} <- ${r.q} -> ${got} ${p} ${near}`);
      }
      show(`cv@${named(limits)}`, t);
      if (args.includes("--v") && misses.length) console.log(misses.sort().join("\n"));
    });
  } else {
    const rows = phrases();
    const m = train(rows);
    writeFileSync(OUT, `// Written by web/scripts/train-advisor.mjs from ${rows.length} example questions. Do not edit.\nexport const TRAINED_ON = "${fingerprint(rows)}";\nexport const MODEL = ${JSON.stringify(m)};\n`);
    console.log(`${rows.length} questions, ${K} labels, model ${JSON.stringify(m).length} bytes`);
  }
  console.log(`${((Date.now() - began) / 1000).toFixed(1)} s`);
}

