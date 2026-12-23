import test from "node:test";
import assert from "node:assert/strict";
import data from "../airleak.json" with { type: "json" };
import {
  buildDailySeriesFromArrays,
  evaluateDev,
  evaluateHoldout,
  illustrativeFoundryRsPerYear,
} from "./airLeakEval.ts";

test("holdout browser evaluation reproduces locked Python one-shot result", () => {
  const locked = evaluateHoldout(data, "delta", data.holdout.rule.delta_pp, data.holdout.rule.persistence_hours);
  const ref = data.holdout.models.locked_rolling;
  const airHits = locked.failures.filter((f) => f.id === "H1" || f.id === "H2").filter((f) => f.detected).length;
  assert.equal(airHits, ref.airLeakDetected);
  assert.equal(locked.falseAlarmEpisodes, ref.faEpisodes);
  assert.equal(locked.epWith98Pct, ref.supervisor.episodes_with_98pct_hour);

  // 2-hour persistence comparator catches H1 (Clients pipe rupture).
  const twoH = evaluateHoldout(data, "delta", 10, 2);
  const ref2 = data.holdout.models.rolling_10pp_2h;
  const air2 = twoH.failures.filter((f) => f.id === "H1" || f.id === "H2").filter((f) => f.detected).length;
  assert.equal(air2, ref2.airLeakDetected);
});

test("dev MetroPT-3 browser evaluation reproduces Python study results", () => {
  const rolling = evaluateDev(data, "delta", 20, 3);
  assert.equal(rolling.detectedCount, data.devLockedEval.detected);
  assert.equal(rolling.falseAlarmEpisodes, data.devLockedEval.faEpisodes);
  assert.equal(rolling.epWith98Pct, data.devSupervisor.episodes_with_98pct_hour);

  const pairs = [
    ["power", "power_only", data.protocol.lockedThresholds.power],
    ["dutyPct", "fixed_duty", data.protocol.lockedThresholds.dutyPct],
    ["iso", "isolation_forest", data.protocol.lockedThresholds.iso],
  ];
  for (const [det, key, thr] of pairs) {
    const res = evaluateDev(data, det, thr, 2);
    const ref = data.models[key];
    assert.equal(res.detectedCount, ref.detected);
    assert.ok(
      Math.abs(res.faPerObsWeek - ref.faPerObsWeek) <= 0.35,
      `${det}: fa/wk ${res.faPerObsWeek} vs python ${ref.faPerObsWeek}`,
    );
  }
});

test("monotonicity: raising threshold never increases alarm hours", () => {
  const low = evaluateHoldout(data, "delta", 5, 3);
  const mid = evaluateHoldout(data, "delta", 20, 3);
  const high = evaluateHoldout(data, "delta", 50, 3);
  assert.ok(low.alarmHoursTotal >= mid.alarmHoursTotal);
  assert.ok(mid.alarmHoursTotal >= high.alarmHoursTotal);
});

test("daily series preserves nulls and matches period length", () => {
  const res = evaluateHoldout(data, "delta", 20, 3);
  const daily = buildDailySeriesFromArrays(
    data.holdout.evalStart,
    data.holdout.series.duty,
    data.holdout.series.scale.duty,
    res.alarms,
  );
  assert.equal(daily.length, Math.ceil(data.holdout.hours / 24));
  assert.ok(daily.some((d) => d.meanDuty != null));
});

test("foundry translation matches config arithmetic", () => {
  assert.equal(illustrativeFoundryRsPerYear(data, 10, "loaded"), 144000);
  assert.equal(illustrativeFoundryRsPerYear(data, 10, "unload"), 115200);
  assert.equal(illustrativeFoundryRsPerYear(data, -5, "loaded"), 0);
});
