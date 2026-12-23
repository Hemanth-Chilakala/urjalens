// Paired single-incident scenarios. The reply never reads hidden repair times.
// This tests the simulator, not a real plant.
//   node scripts/paired-holds.mjs [out.json]
// Runs on worker threads; the numbers do not depend on how many.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { simulate } from "../src/lab/engine.ts";
import { HORIZON, LATENCY, SHIFT_END, TARIFF, TEMP } from "../src/lab/model.ts";
import { compare } from "../src/lab/outcome.ts";
import { THERMAL } from "../src/lab/thermal.ts";
import { totals } from "../src/lab/verify.ts";

const DELAYS = [0, 30, 60, 90];
const SEEDS = Array.from({ length: 30 }, (_, i) => 101 + i);
// Separate seeds for forecast against simulation, so the study seeds stay untouched.
const CHECK_SEEDS = Array.from({ length: 200 }, (_, i) => 1001 + i);
// The study above always breaks the moulding line at 07:25. This wider set breaks it every
// 15 minutes of the shift, on the three seeds the lab offers. It is reported, not tuned on.
const WIDE = { seeds: [2026, 7, 42], minutes: Array.from({ length: 60 }, (_, i) => i * 15), id: "mould_delay-1" };
// Published by commit 5bc6b56, when waiting cost nothing and holding drew 170 kW.
const BEFORE = {
  commit: "5bc6b56",
  summary: [
    { durationMin: 0, advised: 0, pass: 30, lowerKwh: 0, medianKwh: 0 },
    { durationMin: 30, advised: 2, pass: 30, lowerKwh: 2, medianKwh: 0 },
    { durationMin: 60, advised: 29, pass: 30, lowerKwh: 29, medianKwh: 68.33 },
    { durationMin: 90, advised: 6, pass: 15, lowerKwh: 6, medianKwh: 0 },
  ],
  guided: { seed: 7, durationMin: 60, kwh: 90.2, rs: 1404 },
};

/** Where the kWh went. The parts add up to the site difference. */
function breakdown(none, act, delta, rs) {
  const s = (b, f) => b.heats.reduce((v, h) => v + f(h), 0);
  const diff = (f) => s(none, f) - s(act, f);
  const energised = diff((h) => h.tapStart - h.powerOn);
  const holding = diff((h) => h.kwhHold);
  const restart = diff((h) => h.kwhRestart);
  const reheat = diff((h) => h.reheatKwh);
  const cooling = (energised * 14) / 60;
  const furnace = (b) => b.series.furnace.reduce((v, kw) => v + kw / 60, 0);
  const standby = furnace(none) - furnace(act) - holding - restart - reheat;
  const flatRs = delta * TARIFF.energyRsPerKwh;
  return { holding, restart, reheat, standby, cooling, other: delta - holding - restart - reheat - standby - cooling, flatRs, timingRs: rs - flatRs };
}

function runCase({ seed, durationMin, thermal, forecastThermal, at = 85, id = "mould-test" }) {
  const disruptions = durationMin ? [{ id, kind: "mould_delay", at, durationMin }] : [];
  const sc = { seed, disruptions, thermal, forecastThermal };
  const before = simulate({ ...sc, responses: [] });
  const adv = before.act.advisories.find((a) => a.kind === "prestart_hold" && a.at >= at);
  const responses = adv ? [{ advisoryId: adv.id, decision: "accept", at: adv.at + LATENCY.replyMin, text: "Accept", lang: "en" }] : [];
  const result = adv ? simulate({ ...sc, responses }) : before;
  const a = totals(result.none, HORIZON);
  const b = totals(result.act, HORIZON);
  assert.deepEqual(a, totals(before.none, HORIZON));
  if (!adv) assert.deepEqual(a, b);
  const pass =
    b.heats === a.heats && b.heats === result.act.targetHeats && b.lastPour <= SHIFT_END &&
    b.goodTonnes >= a.goodTonnes - 1e-8 && b.rejectKg <= a.rejectKg + 1e-6 &&
    result.act.heats.every((h) => h.dipReading >= TEMP.qaMin && h.dipReading <= TEMP.qaMax);
  const lateBoth = a.lastPour > SHIFT_END && b.lastPour > SHIFT_END;
  const delta = a.kwh - b.kwh;
  const rs = a.rs - b.rs;
  const row = { seed, durationMin, advised: !!adv, pass, delta, rs, lateBoth, group: adv ? "advised" : lateBoth ? "late_both" : "not_advised" };
  if (adv) {
    const p = adv.prediction;
    row.at = at;
    row.delayMin = p.recommendedDelay;
    row.credited = compare(result, HORIZON).credited;
    row.lastPour = [a.lastPour, b.lastPour];
    row.forecast = { kwh: p.savingKwh, rs: p.savingRs, p10: p.savingKwhP10, p90: p.savingKwhP90, restartKwh: p.restartKwh, breakEvenKwh: p.breakEvenKwh, breakEvenRsKwh: p.breakEvenRsKwh };
    row.parts = breakdown(result.none, result.act, delta, rs);
  } else row.quiet = [...new Set(before.act.heats.map((h) => h.prediction?.quiet).filter((q) => q && q !== "low_risk"))];
  return row;
}

if (!isMainThread) {
  parentPort.on("message", ({ i, job }) => parentPort.postMessage({ i, row: runCase(job) }));
} else {
  const jobs = [];
  const add = (tag, job) => jobs.push({ tag, job });
  for (const durationMin of DELAYS) for (const seed of SEEDS) add("main", { seed, durationMin });
  add("guided", { seed: 7, durationMin: 60 });
  const restarts = ["low", "base", "high"];
  const spec = (r, h) => ({ emptyKw: THERMAL[r].emptyKw, coldKwh: THERMAL[r].coldKwh, holdKw: THERMAL[h].holdKw });
  for (const r of restarts)
    for (const h of restarts)
      for (const durationMin of DELAYS.slice(1)) {
        for (const seed of SEEDS) add(`grid/${r}/${h}/${durationMin}`, { seed, durationMin, thermal: spec(r, h) });
        if (durationMin === 60) add(`gridguided/${r}/${h}`, { seed: 7, durationMin, thermal: spec(r, h) });
      }
  // The forecast uses base values while the real furnace loses more, or less.
  for (const r of ["low", "high"])
    for (const seed of SEEDS) add(`wrong/${r}`, { seed, durationMin: 60, thermal: spec(r, "base"), forecastThermal: THERMAL.base });
  for (const seed of CHECK_SEEDS) add("check", { seed, durationMin: 60 });
  for (const seed of WIDE.seeds)
    for (const durationMin of DELAYS.slice(1))
      for (const at of WIDE.minutes) add("wide", { seed, durationMin, at, id: WIDE.id });

  const rows = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(jobs.length, Math.max(1, availableParallelism() - 2)) }, () =>
      new Promise((resolve, reject) => {
        const w = new Worker(new URL(import.meta.url));
        const give = () => (next < jobs.length ? w.postMessage({ i: next, job: jobs[next++].job }) : void w.terminate().then(resolve));
        w.on("message", ({ i, row }) => { rows[i] = row; give(); });
        w.on("error", reject);
        give();
      }),
    ),
  );
  const pick = (tag) => rows.filter((_, i) => jobs[i].tag === tag);
  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  const quant = (a, q) => {
    const b = [...a].sort((x, y) => x - y);
    if (!b.length) return null;
    const p = q * (b.length - 1);
    const lo = Math.floor(p);
    return b[lo] + (b[Math.ceil(p)] - b[lo]) * (p - lo);
  };
  const median = (a) => quant(a, 0.5);
  const summarise = (rs) => {
    const ok = rs.filter((r) => r.pass);
    const adv = rs.filter((r) => r.advised);
    return {
      n: rs.length,
      advised: adv.length,
      pass: ok.length,
      lowerKwh: ok.filter((r) => r.delta > 1e-6).length,
      higherKwh: ok.filter((r) => r.delta < -1e-6).length,
      medianKwh: median(ok.map((r) => r.delta)),
      medianRs: median(ok.map((r) => r.rs)),
      advisedPass: adv.filter((r) => r.pass).length,
      advisedLowerKwh: adv.filter((r) => r.pass && r.delta > 1e-6).length,
      advisedMoreKwh: adv.filter((r) => r.delta < -1e-6).length,
      advisedMedianKwh: median(adv.map((r) => r.delta)),
      advisedMedianRs: median(adv.map((r) => r.rs)),
      advisedMinKwh: adv.length ? Math.min(...adv.map((r) => r.delta)) : null,
      notAdvisedOnTime: rs.filter((r) => r.group === "not_advised").length,
      lateBoth: rs.filter((r) => r.lateBoth).length,
      lateBothUnadvised: rs.filter((r) => r.group === "late_both").length,
    };
  };
  const cases = pick("main");
  const summary = DELAYS.map((durationMin) => ({ durationMin, ...summarise(cases.filter((c) => c.durationMin === durationMin)) }));
  const sensitivity = restarts.flatMap((restart) =>
    restarts.flatMap((holding) =>
      DELAYS.slice(1).map((durationMin) => {
        const g = durationMin === 60 ? pick(`gridguided/${restart}/${holding}`)[0] : null;
        return {
          restart, holding, ...spec(restart, holding), durationMin,
          ...summarise(pick(`grid/${restart}/${holding}/${durationMin}`)),
          guided: g && { advised: g.advised, kwh: g.delta, rs: g.rs, delayMin: g.delayMin ?? 0 },
        };
      }),
    ),
  );
  const wrongValue = ["low", "high"].map((actual) => ({ forecast: "base", actual, durationMin: 60, ...summarise(pick(`wrong/${actual}`)) }));
  const parts = DELAYS.slice(1).map((durationMin) => {
    const adv = cases.filter((c) => c.durationMin === durationMin && c.advised);
    const keys = ["holding", "restart", "reheat", "standby", "cooling", "other", "flatRs", "timingRs"];
    return { durationMin, n: adv.length, meanKwh: mean(adv.map((c) => c.delta)), meanRs: mean(adv.map((c) => c.rs)), ...Object.fromEntries(keys.map((k) => [k, mean(adv.map((c) => c.parts[k]))])) };
  });
  const checked = pick("check").filter((r) => r.advised);
  const err = checked.map((r) => r.forecast.kwh - r.delta);
  const errRs = checked.map((r) => r.forecast.rs - r.rs);
  const sd = (a) => Math.sqrt(mean(a.map((v) => (v - mean(a)) ** 2)));
  const forecastCheck = {
    seeds: [CHECK_SEEDS[0], CHECK_SEEDS.at(-1)], durationMin: 60, advised: checked.length,
    meanForecastKwh: mean(checked.map((r) => r.forecast.kwh)), meanSimulatedKwh: mean(checked.map((r) => r.delta)),
    biasKwh: mean(err), sdKwh: sd(err), biasRs: mean(errRs), sdRs: sd(errRs),
    insideP10P90: mean(checked.map((r) => +(r.delta >= r.forecast.p10 - 1e-9 && r.delta <= r.forecast.p90 + 1e-9))),
    simulatedLoss: checked.filter((r) => r.delta < -1e-6).length,
  };
  const guided = pick("guided")[0];
  const wideRows = pick("wide");
  const warned = wideRows.filter((r) => r.advised);
  const dearer = warned.filter((r) => r.rs < -0.005);
  const wide = {
    seeds: WIDE.seeds, everyMin: 15, durations: DELAYS.slice(1), n: wideRows.length, advised: warned.length,
    costLess: warned.filter((r) => r.rs > 0.005).length, costMore: dearer.length,
    moreKwh: warned.filter((r) => r.delta < -1e-6).length,
    laterFinish: warned.filter((r) => r.lastPour[1] > r.lastPour[0]).length,
    pastShiftEnd: warned.filter((r) => r.lastPour[1] > SHIFT_END).length,
    credited: warned.filter((r) => r.credited).length, creditedCostMore: dearer.filter((r) => r.credited).length,
    medianRs: median(warned.map((r) => r.rs)), worstRs: Math.min(...warned.map((r) => r.rs)), totalRs: warned.reduce((s, r) => s + r.rs, 0),
    losses: dearer.map(({ seed, durationMin, at, delayMin, delta, rs, lastPour }) => ({ seed, durationMin, at, delayMin, delta, rs, lastPour })),
  };
  const out = { thermal: THERMAL, before: BEFORE, summary, guided, breakdown: parts, sensitivity, wrongValue, forecastCheck, wide, cases };
  const r1 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 100) / 100 : v]));
  console.table(summary.map(r1));
  console.log("guided", JSON.stringify(guided, null, 1));
  console.table(parts.map(r1));
  console.table(sensitivity.map((s) => ({ restart: s.restart, hold: s.holding, min: s.durationMin, adv: s.advised, pass: s.pass, less: s.advisedLowerKwh, more: s.advisedMoreKwh, medKwh: s.advisedMedianKwh?.toFixed(1), medRs: s.advisedMedianRs?.toFixed(0), g: s.guided && `${s.guided.advised ? s.guided.kwh.toFixed(1) + " kWh Rs " + s.guided.rs.toFixed(0) : "silent"}` })));
  console.table(wrongValue.map(r1));
  console.log("forecast", r1(forecastCheck));
  console.log("wide", JSON.stringify(wide));
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, (_, v) => (typeof v === "number" ? Math.round(v * 1e4) / 1e4 : v), 1) + "\n");
}
