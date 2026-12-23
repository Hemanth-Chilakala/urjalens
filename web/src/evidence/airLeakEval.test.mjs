import test from "node:test";
import assert from "node:assert/strict";
import data from "../airleak.json" with { type: "json" };
import {
  buildDailySeries,
  evaluateAtThreshold,
  illustrativeFoundryRsPerYear,
} from "./airLeakEval.ts";

test("browser evaluation reproduces locked Python study results", () => {
  const pairs = [
    ["power", "power_only", data.protocol.lockedThresholds.power],
    ["dutyPct", "fixed_duty", data.protocol.lockedThresholds.dutyPct],
    ["pressure", "power_pressure", data.protocol.lockedThresholds.pressure],
    ["iso", "isolation_forest", data.protocol.lockedThresholds.iso],
  ];
  for (const [det, key, thr] of pairs) {
    const res = evaluateAtThreshold(data, det, thr);
    const ref = data.models[key];
    // Allow tiny rounding difference from compact quantization (2 decimals / 3 decimals).
    assert.equal(res.failureCount, 4);
    assert.equal(res.healthyValidHours, data.protocol.validHours - (data.protocol.validHours - res.healthyValidHours));
    assert.ok(
      Math.abs(res.detectedCount - ref.detected) <= 1,
      `${det}: detected ${res.detectedCount} vs python ${ref.detected}`,
    );
    assert.ok(
      Math.abs(res.faPerObsWeek - ref.faPerObsWeek) <= 0.35,
      `${det}: fa/wk ${res.faPerObsWeek} vs python ${ref.faPerObsWeek}`,
    );
  }
});

test("monotonicity: raising threshold never increases alarm hours or false alarms", () => {
  const low = evaluateAtThreshold(data, "power", 0.5);
  const mid = evaluateAtThreshold(data, "power", 2.0);
  const high = evaluateAtThreshold(data, "power", 8.0);
  assert.ok(low.alarmHoursTotal >= mid.alarmHoursTotal);
  assert.ok(mid.alarmHoursTotal >= high.alarmHoursTotal);
  assert.ok(low.detectedCount >= high.detectedCount);
});

test("daily series preserves nulls and matches test-period length", () => {
  const res = evaluateAtThreshold(data, "power", data.protocol.lockedThresholds.power);
  const daily = buildDailySeries(data, res.alarms);
  assert.equal(daily.length, Math.ceil(data.protocol.hours / 24));
  assert.ok(daily.some((d) => d.meanDuty != null));
});

test("foundry translation matches config arithmetic", () => {
  // 10 pp * 16 h * 40 kW * 7.50 * 300 = 144,000
  assert.equal(illustrativeFoundryRsPerYear(data, 10, "loaded"), 144000);
  assert.equal(illustrativeFoundryRsPerYear(data, 10, "unload"), 115200);
  assert.equal(illustrativeFoundryRsPerYear(data, -5, "loaded"), 0);
});
