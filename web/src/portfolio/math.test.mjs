import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HEALTH_MIN_MONTHS,
  buildEnergySankey,
  buildRecognitionSummary,
  computeEnergyBalance,
  computePortfolioBenchmark,
  detectComparabilityCautions,
  evaluateEquipmentTrends,
  evaluateMonthlyRecord,
  filterActionsForRecognition,
  formatMonthShort,
  getAvailableMonths,
  linearRegression,
  median,
  monthToIndex,
  validateActionVerification,
} from "./math.ts";

const siteA = {
  id: "s-a",
  name: "Alpha Foundry",
  code: "ALP",
  city: "Coimbatore",
  state: "TN",
  furnaceType: "Induction",
  metalGrade: "SG iron",
  nameplateKw: 1500,
  solarCapacityKw: 200,
  gridEmissionFactorKgPerKwh: 0.716,
  origin: "local_entry",
};

const siteB = {
  ...siteA,
  id: "s-b",
  name: "Beta Foundry",
  code: "BET",
  solarCapacityKw: 0,
};

const siteC = {
  ...siteA,
  id: "s-c",
  name: "Gamma Pilot",
  code: "GAM",
};

function makeRecord(overrides = {}) {
  return {
    id: "r-1",
    siteId: siteA.id,
    month: "2026-11",
    gridKwh: 380000,
    solarSelfConsumedKwh: 18000,
    dgKwh: 2000,
    feeders: {
      meltingKwh: 250000,
      holdingKwh: 35000,
      heatTreatKwh: 42000,
      compressorsKwh: 36000,
      auxiliariesKwh: 32000,
    },
    feedersMeteredCount: 5,
    goodTonnes: 500,
    liquidTonnes: 700,
    powerFactor: 0.96,
    electricityBillRs: 3200000,
    origin: "local_entry",
    ...overrides,
  };
}

describe("computeEnergyBalance", () => {
  it("classifies a tightly closed feeder balance (<= 2% residual) as balanced", () => {
    const bal = computeEnergyBalance(makeRecord());
    assert.equal(bal.totalSupplyKwh, 400000);
    assert.equal(bal.subMeteredKwh, 395000);
    assert.equal(bal.residualKwh, 5000);
    assert.ok(Math.abs((bal.absResidualPct ?? 0) - 1.25) < 1e-9);
    assert.ok(Math.abs((bal.closurePct ?? 0) - 98.75) < 1e-9);
    assert.equal(bal.status, "balanced");
  });

  it("classifies a 2–5% residual as minor_gap", () => {
    const bal = computeEnergyBalance(
      makeRecord({
        feeders: {
          meltingKwh: 245000,
          holdingKwh: 35000,
          heatTreatKwh: 40000,
          compressorsKwh: 35000,
          auxiliariesKwh: 30000,
        },
      }),
    );
    // 385,000 / 400,000 -> residual 15,000 = 3.75%
    assert.equal(bal.status, "minor_gap");
    assert.ok(Math.abs((bal.absResidualPct ?? 0) - 3.75) < 1e-9);
  });

  it("flags > 5% unmetered residual as imbalanced", () => {
    const bal = computeEnergyBalance(
      makeRecord({
        feeders: {
          meltingKwh: 220000,
          holdingKwh: 30000,
          heatTreatKwh: 35000,
          compressorsKwh: 35000,
          auxiliariesKwh: 30000,
        },
      }),
    );
    assert.equal(bal.status, "imbalanced");
    assert.ok(Math.abs((bal.absResidualPct ?? 0) - 12.5) < 1e-9);
  });

  it("flags over-metered feeders (> 1% above supply) as imbalanced", () => {
    const bal = computeEnergyBalance(
      makeRecord({
        feeders: {
          meltingKwh: 280000,
          holdingKwh: 40000,
          heatTreatKwh: 42000,
          compressorsKwh: 36000,
          auxiliariesKwh: 32000,
        },
      }),
    );
    // 430,000 vs 400,000 -> -30,000 (-7.5%)
    assert.equal(bal.residualKwh, -30000);
    assert.equal(bal.status, "imbalanced");
  });

  it("handles zero total supply gracefully as missing_supply", () => {
    const bal = computeEnergyBalance(
      makeRecord({ gridKwh: 0, solarSelfConsumedKwh: 0, dgKwh: 0 }),
    );
    assert.equal(bal.status, "missing_supply");
    assert.equal(bal.closurePct, null);
    assert.equal(bal.absResidualPct, null);
  });

  it("clamps negative inputs to 0 without NaN propagation", () => {
    const bal = computeEnergyBalance(
      makeRecord({ gridKwh: -1000, solarSelfConsumedKwh: 10000, dgKwh: 0 }),
    );
    assert.equal(bal.gridKwh, 0);
    assert.equal(bal.totalSupplyKwh, 10000);
    assert.ok(Number.isFinite(bal.residualKwh));
  });
});

describe("buildEnergySankey conservation invariants", () => {
  it("conserves kWh across all nodes for normal balanced supply", () => {
    const bal = computeEnergyBalance(makeRecord());
    const sankey = buildEnergySankey(bal);
    assert.equal(sankey.conserved, true);
    assert.equal(sankey.busTotalKwh, 400000);
    assert.ok(sankey.nodes.some((n) => n.id === "fdr_unmetered"));
    assert.ok(!sankey.nodes.some((n) => n.id === "src_overmeter_gap"));
  });

  it("inserts an explicit over-metered QA inflow node and keeps conservation true", () => {
    const bal = computeEnergyBalance(
      makeRecord({
        feeders: {
          meltingKwh: 280000,
          holdingKwh: 40000,
          heatTreatKwh: 42000,
          compressorsKwh: 36000,
          auxiliariesKwh: 32000,
        },
      }),
    );
    const sankey = buildEnergySankey(bal);
    assert.equal(sankey.conserved, true);
    assert.equal(sankey.busTotalKwh, 430000);
    const gapNode = sankey.nodes.find((n) => n.id === "src_overmeter_gap");
    assert.ok(gapNode);
    assert.equal(gapNode.valueKwh, 30000);
  });

  it("returns empty graph when total supply and sub-meters are zero", () => {
    const bal = computeEnergyBalance(
      makeRecord({
        gridKwh: 0,
        solarSelfConsumedKwh: 0,
        dgKwh: 0,
        feeders: {
          meltingKwh: 0,
          holdingKwh: 0,
          heatTreatKwh: 0,
          compressorsKwh: 0,
          auxiliariesKwh: 0,
        },
      }),
    );
    const sankey = buildEnergySankey(bal);
    assert.equal(sankey.nodes.length, 0);
    assert.equal(sankey.conserved, true);
  });
});

describe("evaluateMonthlyRecord and computePortfolioBenchmark", () => {
  it("computes boundary SEC, yield, cost/tonne, and CO2e accurately", () => {
    const ev = evaluateMonthlyRecord(makeRecord(), siteA);
    assert.equal(ev.comparability, "comparable");
    assert.equal(ev.kwhPerGoodTonne, 800); // 400,000 / 500
    assert.ok(Math.abs((ev.meltingKwhPerLiquidTonne ?? 0) - 250000 / 700) < 1e-6);
    assert.ok(Math.abs((ev.yieldPct ?? 0) - (500 / 700) * 100) < 1e-6);
    assert.equal(ev.costPerGoodTonneRs, 6400); // 3,200,000 / 500
    // CO2e = (380,000 * 0.716 + 2,000 * 0.85) / 1000 = (272,080 + 1,700) / 1000 = 273.78 t
    assert.ok(Math.abs(ev.estimatedCo2Tonnes - 273.78) < 1e-6);
  });

  it("fails QA when good tonnes exceed liquid tonnes", () => {
    const ev = evaluateMonthlyRecord(
      makeRecord({ goodTonnes: 750, liquidTonnes: 700 }),
      siteA,
    );
    assert.equal(ev.comparability, "not_comparable");
    assert.ok(ev.qaChecks.some((c) => c.code === "good_tonnes" && c.severity === "fail"));
  });

  it("warns on low power factor (< 0.90) without excluding from SEC benchmark", () => {
    const ev = evaluateMonthlyRecord(makeRecord({ powerFactor: 0.87 }), siteA);
    assert.equal(ev.comparability, "comparable_with_caveats");
    assert.ok(ev.qaChecks.some((c) => c.code === "power_factor" && c.severity === "warn"));
  });

  it("excludes QA-failed sites from weighted, mean, and median benchmarks", () => {
    const evA = evaluateMonthlyRecord(makeRecord({ id: "ra", siteId: siteA.id, gridKwh: 380000, solarSelfConsumedKwh: 20000, dgKwh: 0, goodTonnes: 500 }), siteA); // 800 kWh/t
    const evB = evaluateMonthlyRecord(
      makeRecord({
        id: "rb",
        siteId: siteB.id,
        gridKwh: 200000,
        solarSelfConsumedKwh: 0,
        dgKwh: 0,
        goodTonnes: 200,
        liquidTonnes: 300,
        feeders: {
          meltingKwh: 120000,
          holdingKwh: 25000,
          heatTreatKwh: 20000,
          compressorsKwh: 20000,
          auxiliariesKwh: 13000,
        },
      }),
      siteB,
    ); // 1000 kWh/t, 1% residual -> comparable
    const evC = evaluateMonthlyRecord(
      makeRecord({
        id: "rc",
        siteId: siteC.id,
        gridKwh: 100000,
        solarSelfConsumedKwh: 0,
        dgKwh: 0,
        goodTonnes: 100,
        liquidTonnes: 150,
        feeders: {
          meltingKwh: 50000,
          holdingKwh: 0,
          heatTreatKwh: 0,
          compressorsKwh: 0,
          auxiliariesKwh: 0,
        },
      }),
      siteC,
    ); // 50% residual -> excluded!

    assert.equal(evC.comparability, "not_comparable");
    const bm = computePortfolioBenchmark("2026-11", [evA, evB, evC]);
    assert.equal(bm.siteCountTotal, 3);
    assert.equal(bm.comparableCount, 2);
    assert.equal(bm.excludedCount, 1);
    // Weighted = (400,000 + 200,000) / (500 + 200) = 600,000 / 700 = 857.142...
    assert.ok(Math.abs((bm.weightedSecComparable ?? 0) - 600000 / 700) < 1e-6);
    assert.equal(bm.simpleMeanSecComparable, 900);
    assert.equal(bm.medianSecComparable, 900);
    assert.equal(bm.bestSecComparable?.siteId, siteA.id);
    assert.equal(bm.worstSecComparable?.siteId, siteB.id);
    assert.equal(bm.localEntriesOnly, true);
    assert.equal(bm.fictionalExcludedCount, 0);
  });

  it("excludes fictional demo sites from rankings and totals when local entries exist", () => {
    const demoSite = {
      ...siteB,
      id: "s-demo",
      name: "Demo Foundry",
      origin: "fictional_demo",
    };
    const evLocal = evaluateMonthlyRecord(
      makeRecord({
        id: "r-local",
        siteId: siteA.id,
        gridKwh: 450000,
        solarSelfConsumedKwh: 0,
        dgKwh: 0,
        goodTonnes: 500,
        liquidTonnes: 700,
        feeders: {
          meltingKwh: 290000,
          holdingKwh: 40000,
          heatTreatKwh: 45000,
          compressorsKwh: 40000,
          auxiliariesKwh: 32000,
        },
        electricityBillRs: 4000000,
      }),
      siteA,
    ); // 900 kWh/t
    const evDemo = evaluateMonthlyRecord(
      makeRecord({
        id: "r-demo",
        siteId: demoSite.id,
        gridKwh: 250000,
        solarSelfConsumedKwh: 0,
        dgKwh: 0,
        goodTonnes: 500,
        liquidTonnes: 700,
        feeders: {
          meltingKwh: 160000,
          holdingKwh: 25000,
          heatTreatKwh: 25000,
          compressorsKwh: 20000,
          auxiliariesKwh: 18000,
        },
        electricityBillRs: 1000000,
        origin: "fictional_demo",
      }),
      demoSite,
    ); // 500 kWh/t fictional!

    const bm = computePortfolioBenchmark("2026-11", [evLocal, evDemo]);
    assert.equal(bm.localEntriesOnly, true);
    assert.equal(bm.fictionalExcludedCount, 1);
    assert.equal(bm.siteCountTotal, 1);
    assert.equal(bm.comparableCount, 1);
    assert.equal(bm.bestSecComparable?.siteId, siteA.id);
    assert.equal(bm.worstSecComparable?.siteId, siteA.id);
    assert.equal(bm.weightedSecComparable, 900);
    assert.equal(bm.totalBillRsReported, 4000000);
    assert.equal(bm.totalSupplyKwhAll, 450000);
  });

  it("keeps fictional demo sites ranked when no local entries exist", () => {
    const demoSite = { ...siteA, id: "s-d1", origin: "fictional_demo" };
    const evDemo = evaluateMonthlyRecord(
      makeRecord({ id: "r-d1", siteId: demoSite.id, origin: "fictional_demo" }),
      demoSite,
    );
    const bm = computePortfolioBenchmark("2026-11", [evDemo]);
    assert.equal(bm.localEntriesOnly, false);
    assert.equal(bm.fictionalExcludedCount, 0);
    assert.equal(bm.comparableCount, 1);
  });

  it("detects comparability cautions for differing furnace types, metal grades, and heat-treat scope", () => {
    const evA = evaluateMonthlyRecord(makeRecord({ id: "ca", siteId: siteA.id }), siteA);
    const diffSite = {
      ...siteB,
      furnaceType: "Coreless induction (900 kW)",
      metalGrade: "FG 260 grey iron",
    };
    const evB = evaluateMonthlyRecord(
      makeRecord({
        id: "cb",
        siteId: diffSite.id,
        gridKwh: 380000,
        solarSelfConsumedKwh: 18000,
        dgKwh: 2000,
        feeders: {
          meltingKwh: 292000,
          holdingKwh: 35000,
          heatTreatKwh: 0,
          compressorsKwh: 36000,
          auxiliariesKwh: 32000,
        },
      }),
      diffSite,
    );

    const cautions = detectComparabilityCautions([evA, evB]);
    const codes = cautions.map((c) => c.code);
    assert.ok(codes.includes("furnace_mismatch"));
    assert.ok(codes.includes("grade_mismatch"));
    assert.ok(codes.includes("heat_treat_scope"));

    // Matching furnace, grade, and heat-treat scope should produce no cautions.
    const evMatch = evaluateMonthlyRecord(
      makeRecord({ id: "cm", siteId: siteB.id }),
      siteB,
    );
    assert.deepEqual(detectComparabilityCautions([evA, evMatch]), []);
  });
});

describe("linearRegression & median helpers", () => {
  it("fits an exact linear slope with R² = 1", () => {
    const reg = linearRegression([0, 1, 2, 3], [10, 12.5, 15, 17.5]);
    assert.ok(reg);
    assert.ok(Math.abs(reg.slope - 2.5) < 1e-9);
    assert.ok(Math.abs(reg.intercept - 10) < 1e-9);
    assert.ok(Math.abs(reg.rSquared - 1) < 1e-9);
  });

  it("returns R² = 1 and slope = 0 for a flat series", () => {
    const reg = linearRegression([0, 1, 2, 3], [50, 50, 50, 50]);
    assert.ok(reg);
    assert.equal(reg.slope, 0);
    assert.equal(reg.rSquared, 1);
  });

  it("computes median for odd, even, and empty arrays", () => {
    assert.equal(median([]), null);
    assert.equal(median([30, 10, 20]), 20);
    assert.equal(median([40, 10, 30, 20]), 25);
  });
});

describe("evaluateEquipmentTrends", () => {
  it("gates series with fewer than 4 months as insufficient_data", () => {
    const readings = [
      { id: "e1", siteId: siteA.id, assetName: "Pump 1", assetType: "Pump", metric: "winding_temp_c", month: "2026-09", value: 70, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
      { id: "e2", siteId: siteA.id, assetName: "Pump 1", assetType: "Pump", metric: "winding_temp_c", month: "2026-10", value: 78, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
      { id: "e3", siteId: siteA.id, assetName: "Pump 1", assetType: "Pump", metric: "winding_temp_c", month: "2026-11", value: 90, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
    ];
    const [res] = evaluateEquipmentTrends(readings, [siteA]);
    assert.equal(res.sampleCount, 3);
    assert.equal(res.minRequired, HEALTH_MIN_MONTHS);
    assert.equal(res.gateMet, false);
    assert.equal(res.status, "insufficient_data");
  });

  it("raises warning on sustained rising temperature trend", () => {
    const vals = [64, 67, 70, 73, 76, 79];
    const readings = vals.map((value, i) => ({
      id: `t-${i}`,
      siteId: siteA.id,
      assetName: "Cooling pump #2",
      assetType: "Pump",
      metric: "winding_temp_c",
      month: `2026-${String(i + 6).padStart(2, "0")}`,
      value,
      warningThreshold: 75,
      criticalThreshold: 85,
      origin: "local_entry",
    }));
    const [res] = evaluateEquipmentTrends(readings, [siteA]);
    assert.equal(res.gateMet, true);
    assert.equal(res.status, "warning");
    assert.ok((res.slopePerMonth ?? 0) > 2.9);
    assert.ok((res.rSquared ?? 0) > 0.99);
  });

  it("suppresses false trend warnings when series is noisy (low R²)", () => {
    const readings = [
      { id: "n1", siteId: siteA.id, assetName: "Fan", assetType: "Fan", metric: "winding_temp_c", month: "2026-06", value: 60, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
      { id: "n2", siteId: siteA.id, assetName: "Fan", assetType: "Fan", metric: "winding_temp_c", month: "2026-07", value: 70, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
      { id: "n3", siteId: siteA.id, assetName: "Fan", assetType: "Fan", metric: "winding_temp_c", month: "2026-08", value: 58, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
      { id: "n4", siteId: siteA.id, assetName: "Fan", assetType: "Fan", metric: "winding_temp_c", month: "2026-09", value: 71, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
      { id: "n5", siteId: siteA.id, assetName: "Fan", assetType: "Fan", metric: "winding_temp_c", month: "2026-10", value: 62, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
      { id: "n6", siteId: siteA.id, assetName: "Fan", assetType: "Fan", metric: "winding_temp_c", month: "2026-11", value: 68, warningThreshold: 75, criticalThreshold: 85, origin: "local_entry" },
    ];
    const [res] = evaluateEquipmentTrends(readings, [siteA]);
    assert.equal(res.status, "stable");
    assert.ok((res.rSquared ?? 1) < 0.45);
  });

  it("handles lower-is-worse metrics like power factor accurately", () => {
    const readings = [0.92, 0.91, 0.9, 0.89, 0.87].map((value, i) => ({
      id: `pf-${i}`,
      siteId: siteB.id,
      assetName: "APFC panel",
      assetType: "Capacitor bank",
      metric: "power_factor",
      month: `2026-${String(i + 7).padStart(2, "0")}`,
      value,
      warningThreshold: 0.92,
      criticalThreshold: 0.88,
      origin: "local_entry",
    }));
    const [res] = evaluateEquipmentTrends(readings, [siteB]);
    assert.equal(res.status, "warning");
    assert.ok((res.slopePerMonth ?? 0) < 0);
  });

  it("preserves calendar-month gaps in regression slope", () => {
    // 2026-01 -> 2026-03 -> 2026-05 -> 2026-07: +2 per calendar month, +4 per reading step
    const readings = [
      { id: "g1", siteId: siteA.id, assetName: "Motor", assetType: "Motor", metric: "winding_temp_c", month: "2026-01", value: 60, warningThreshold: 90, criticalThreshold: 100, origin: "local_entry" },
      { id: "g2", siteId: siteA.id, assetName: "Motor", assetType: "Motor", metric: "winding_temp_c", month: "2026-03", value: 64, warningThreshold: 90, criticalThreshold: 100, origin: "local_entry" },
      { id: "g3", siteId: siteA.id, assetName: "Motor", assetType: "Motor", metric: "winding_temp_c", month: "2026-05", value: 68, warningThreshold: 90, criticalThreshold: 100, origin: "local_entry" },
      { id: "g4", siteId: siteA.id, assetName: "Motor", assetType: "Motor", metric: "winding_temp_c", month: "2026-07", value: 72, warningThreshold: 90, criticalThreshold: 100, origin: "local_entry" },
    ];
    const [res] = evaluateEquipmentTrends(readings, [siteA]);
    assert.ok(Math.abs((res.slopePerMonth ?? 0) - 2) < 1e-9);
  });
});

describe("action verification & recognition", () => {
  it("rejects verified status without evidence reference or verifier name", () => {
    const errors = validateActionVerification({
      status: "verified",
      verificationEvidence: "   ",
      verifierName: "",
      attributionStatus: "not_claimed",
      mvReference: "",
    });
    assert.equal(errors.length, 2);
  });

  it("rejects mv_adjusted attribution without M&V reference", () => {
    const errors = validateActionVerification({
      status: "logged",
      verificationEvidence: "",
      verifierName: "",
      attributionStatus: "mv_adjusted",
      mvReference: " ",
    });
    assert.equal(errors.length, 1);
  });

  it("counts only strictly verified actions in team recognition", () => {
    const actions = [
      {
        id: "a1",
        siteId: siteA.id,
        month: "2026-11",
        title: "Fixed leaks",
        teamOrRole: "Utilities",
        personName: "A",
        category: "compressed_air",
        status: "verified",
        verificationEvidence: "WO-101",
        verifierName: "Supervisor B",
        verifiedDate: "2026-11-10",
        observedNote: "",
        attributionStatus: "correlational_only",
        mvReference: "",
        origin: "local_entry",
      },
      {
        id: "a2",
        siteId: siteA.id,
        month: "2026-11",
        title: "Unproven verified flag",
        teamOrRole: "Utilities",
        personName: "A",
        category: "maintenance",
        status: "verified",
        verificationEvidence: "",
        verifierName: "",
        verifiedDate: null,
        observedNote: "",
        attributionStatus: "not_claimed",
        mvReference: "",
        origin: "local_entry",
      },
      {
        id: "a3",
        siteId: siteA.id,
        month: "2026-11",
        title: "Claim without evidence",
        teamOrRole: "Meltshop",
        personName: "C",
        category: "scheduling",
        status: "needs_evidence",
        verificationEvidence: "",
        verifierName: "",
        verifiedDate: null,
        observedNote: "",
        attributionStatus: "correlational_only",
        mvReference: "",
        origin: "local_entry",
      },
    ];
    const summary = buildRecognitionSummary(actions, [siteA]);
    const utilities = summary.find((s) => s.teamOrRole === "Utilities");
    const meltshop = summary.find((s) => s.teamOrRole === "Meltshop");
    assert.equal(utilities?.verifiedCount, 1);
    assert.equal(utilities?.correlationalOnlyCount, 1);
    assert.equal(meltshop?.verifiedCount, 0);
    assert.equal(meltshop?.needsEvidenceCount, 1);
  });

  it("excludes fictional demo actions from recognition rankings when local actions exist", () => {
    const demoSite = { ...siteB, id: "s-demo", name: "Demo Plant", origin: "fictional_demo" };
    const actions = [
      {
        id: "a-demo",
        siteId: demoSite.id,
        month: "2026-11",
        title: "Demo verified 1",
        teamOrRole: "Demo Team",
        personName: "X",
        category: "maintenance",
        status: "verified",
        verificationEvidence: "WO-DEMO",
        verifierName: "V",
        verifiedDate: "2026-11-10",
        observedNote: "",
        attributionStatus: "not_claimed",
        mvReference: "",
        origin: "fictional_demo",
      },
      {
        id: "a-local",
        siteId: siteA.id,
        month: "2026-11",
        title: "Local verified",
        teamOrRole: "Local Team",
        personName: "Y",
        category: "maintenance",
        status: "verified",
        verificationEvidence: "WO-1",
        verifierName: "Lead",
        verifiedDate: "2026-11-12",
        observedNote: "",
        attributionStatus: "not_claimed",
        mvReference: "",
        origin: "local_entry",
      },
    ];
    const filtered = filterActionsForRecognition(actions, [siteA, demoSite]);
    assert.equal(filtered.localOnly, true);
    assert.equal(filtered.fictionalExcludedCount, 1);

    const summary = buildRecognitionSummary(actions, [siteA, demoSite]);
    assert.equal(summary.length, 1);
    assert.equal(summary[0].teamOrRole, "Local Team");
  });
});

describe("month helpers", () => {
  it("parses month index, formats cleanly, and deduplicates sorted months", () => {
    assert.equal(monthToIndex("2026-11") - monthToIndex("2026-08"), 3);
    assert.ok(Number.isNaN(monthToIndex("2026-13")));
    assert.equal(formatMonthShort("2026-11"), "Nov 2026");
    assert.deepEqual(
      getAvailableMonths([
        makeRecord({ month: "2026-11" }),
        makeRecord({ month: "2026-09" }),
        makeRecord({ month: "2026-11" }),
      ]),
      ["2026-09", "2026-11"],
    );
  });
});
