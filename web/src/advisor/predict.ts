/**
 * The topic model: multinomial logistic regression on words, word pairs, how words
 * sound, plant concepts and question type. Trained offline by web/scripts/train-advisor.mjs on the example
 * questions in training/. Nothing is sent anywhere and no text is generated.
 */
import { MODEL } from "./model.ts";
import { TAMIL_SCRIPT_RE, sound, tamilSkeleton, type Words } from "./reading.ts";
import { skeleton, spellTamil } from "./script.ts";
import { TOPIC_IDS, type TopicId } from "./topics.ts";
import type { QueryEntities, QuestionType } from "./types.ts";

export type Label = TopicId | "decline";
export const LABELS: readonly Label[] = [...TOPIC_IDS, "decline"];

/** 17-bit hash: features are stored as numbers, not text. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return ((h ^ (h >>> 12)) >>> 0) & 0x1ffff;
}

/** One spelling per word: "maasam" and "masam", or the Tamil word without its vowel signs. */
export const stem = (t: string) => (TAMIL_SCRIPT_RE.test(t) ? tamilSkeleton(t).slice(0, 7) : sound(t).replace(/(?<=..[^s])s$/, ""));

export interface Read {
  words: Words;
  type: QuestionType | null;
  entities: QueryEntities;
}

/** How loudly each kind of evidence speaks; set by cross-validation on the training phrases. */
export const SIZE = { word: 1, pair: 0.35, sound: 0.2, concept: 1.4, type: 0.6, both: 0.7, strange: 0.6 };

/** Feature values of a question, before scaling. `known` says whether training ever saw a word. */
export function features({ words, type, entities: e }: Read, known: (word: string) => boolean): Map<number, number> {
  const out = new Map<number, number>();
  const add = (name: string, value: number) => {
    const id = hash(name);
    out.set(id, Math.max(out.get(id) ?? 0, value));
  };
  const stems = words.tokens.map(stem);
  stems.forEach((s, i) => {
    add(`w:${s}`, SIZE.word);
    add(`b:${stems[i - 1] ?? "^"} ${s}`, SIZE.pair);
  });
  if (stems.length) add(`b:${stems.at(-1)} $`, SIZE.pair);
  // The same word in another script, or in another spelling.
  for (const t of words.tokens) {
    const bones = skeleton(TAMIL_SCRIPT_RE.test(t) ? spellTamil(t) : t);
    if (bones.length >= 2) add(`x:${bones}`, SIZE.sound);
  }
  const ids = [...words.concepts, ...words.senses].sort();
  ids.forEach((c, i) => {
    add(`c:${c}`, SIZE.concept);
    add(`t:${type} ${c}`, SIZE.type);
    for (const d of ids.slice(i + 1)) add(`p:${c} ${d}`, SIZE.both);
  });
  add(`t:${type}`, SIZE.type);
  if (ids.length === 0) add("c:none", 0.8);
  if (e.heatNo != null) add("e:heatNo", 1);
  if (e.hours?.length) add("e:hour", 1);
  if (e.machineChannel) add("e:machine", 0.8);
  if (e.isHypothetical) add("e:if", 0.6);
  if (e.relativeDay || e.isoDate || e.monthDay || e.weekday != null) add("e:day", 0.6);
  const strange = stems.filter((s) => !known(s)).length;
  if (strange) {
    add("u:any", SIZE.strange);
    add(`u:${Math.min(strange, 4)}`, SIZE.strange);
    if (strange * 2 >= stems.length) add("u:half", 1);
  }
  add(`n:${Math.min(stems.length, 4)}`, 0.3);
  return out;
}

export interface Model {
  /** Row of each feature in `weights`. */
  rows: ReadonlyMap<number, number>;
  /** rows x labels. */
  weights: ArrayLike<number>;
  bias: ArrayLike<number>;
}

/* ---------- Compact storage: an adaptive binary range coder (as in LZMA) over base64 ---------- */

/** Codes one bit under a context. The reader returns the bit; the writer in train-advisor.mjs returns what it wrote. */
export type Coder = (context: number, bit?: number) => number;

function reader(text: string): Coder {
  const bytes = atob(text);
  const odds = new Uint16Array(2048).fill(1024);
  let at = 0;
  const next = () => bytes.charCodeAt(at++) || 0;
  let range = 0xffffffff;
  let code = 0;
  for (let i = 0; i < 5; i++) code = ((code << 8) | next()) >>> 0;
  return (c) => {
    const bound = (range >>> 11) * odds[c];
    const bit = code < bound ? 0 : 1;
    if (bit) {
      code -= bound;
      range -= bound;
      odds[c] -= odds[c] >> 5;
    } else {
      range = bound;
      odds[c] += (2048 - odds[c]) >> 5;
    }
    while (range < 0x1000000) {
      code = ((code << 8) | next()) >>> 0;
      range = (range << 8) >>> 0;
    }
    return bit;
  };
}

/** A whole number above 0: its length in bits, then the bits. */
function whole(coder: Coder, base: number, n = 0): number {
  const size = n ? 32 - Math.clz32(n) : 0;
  let bits = 1;
  while (coder(base + bits, Number(bits < size))) bits++;
  let v = 1;
  for (let i = bits - 2; i >= 0; i--) v = v * 2 + coder(base + 32 + i, (n >> i) & 1);
  return v;
}

/** Runs the same steps to write a table and to read it: (feature id, weights in whole steps) for each row. */
export function table(coder: Coder, count: number, row: (i: number) => { id: number; cells: Int16Array }): void {
  let last = -1;
  for (let i = 0; i < count; i++) {
    const r = row(i);
    r.id = last += whole(coder, 0, r.id - last);
    let filled = 0;
    for (let k = 0; k < r.cells.length; k++) {
      const v = r.cells[k];
      if (!coder(128 + (k >> 3) * 8 + Math.min(filled, 6), v ? 1 : 0)) continue;
      filled++;
      const negative = coder(512 + k, v < 0 ? 1 : 0);
      const size = whole(coder, 640, Math.abs(v));
      r.cells[k] = negative ? -size : size;
    }
  }
}

let loaded: Model | null = null;
export function loadModel(m: typeof MODEL = MODEL): Model {
  if (m === MODEL && loaded) return loaded;
  const weights = new Float32Array(m.rows * LABELS.length);
  const read: { id: number; cells: Int16Array }[] = [];
  table(reader(m.data), m.rows, () => {
    read.push({ id: 0, cells: new Int16Array(LABELS.length) });
    return read.at(-1)!;
  });
  read.forEach((r, i) => r.cells.forEach((v, k) => (weights[i * LABELS.length + k] = v * m.scale)));
  const model: Model = { rows: new Map(read.map((r, i) => [r.id, i])), weights, bias: m.bias.map((v) => v * m.scale) };
  if (m === MODEL) loaded = model;
  return model;
}

/** Probability of every label, highest first. */
export function predict(read: Read, model: Model = loadModel()): { label: Label; p: number }[] {
  const x = features(read, (w) => model.rows.has(hash(`w:${w}`)));
  let norm = 0;
  for (const v of x.values()) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  const score = LABELS.map((_, k) => model.bias[k] ?? 0);
  for (const [id, v] of x) {
    const row = model.rows.get(id);
    if (row == null) continue;
    for (let k = 0; k < score.length; k++) score[k] += (v / norm) * model.weights[row * LABELS.length + k];
  }
  const top = Math.max(...score);
  const e = score.map((s) => Math.exp(s - top));
  const sum = e.reduce((a, b) => a + b, 0);
  return LABELS.map((label, k) => ({ label, p: e[k] / sum })).sort((a, b) => b.p - a.p);
}
