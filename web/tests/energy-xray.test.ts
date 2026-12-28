import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyseEnergyXray } from "../src/xray/analysis.ts";
import {
  LOAD_SURVEY_TEMPLATE_CSV,
  parseHeatLogCsv,
  parseLoadSurveyCsv,
  parseLocalTimestamp,
} from "../src/xray/csv.ts";
import {
  DEFAULT_OPTIMISER_ASSUMPTIONS,
  DEFAULT_OVERLAP_RULES,
  buildDefaultMeasures,
  computeIrrPct,
  computeNpv,
  evaluatePortfolio,
  optimiseRetrofits,
} from "../src/xray/optimiser.ts";
import {
  EMPTY_BILL,
  SIMULATED_CALENDAR,
  buildSimulatedBundle,
} from "../src/xray/sample.ts";
import {
  TN_HT_2025_26,
  TN_HT_PROPOSED,
  billableDemandKva,
  classifyBand,
  pfPenaltyRs,
  pfPenaltyShare,
  validateTariff,
} from "../src/xray/tariff.ts";
import type { OverlapRule, RetrofitMeasure } from "../src/xray/types.ts";

describe("Tariff engine (TNERC HT Tariff I, T.O. 7 of 2026)", () => {
  it("classifies live ToD bands accurately including midnight wrap", () => {
    assert.equal(classifyBand(0, TN_HT_2025_26).band, "night");
    assert.equal(classifyBand(4.75, TN_HT_2025_26).band, "night");
    assert.equal(classifyBand(5.0, TN_HT_2025_26).band, "normal");
    assert.equal(classifyBand(6.0, TN_HT_2025_26).band, "peak");
    assert.equal(classifyBand(9.75, TN_HT_2025_26).band, "peak");
    assert.equal(classifyBand(10.0, TN_HT_2025_26).band, "normal");
    assert.equal(classifyBand(17.75, TN_HT_2025_26).band, "normal");
    assert.equal(classifyBand(18.0, TN_HT_2025_26).band, "peak");
    assert.equal(classifyBand(21.75, TN_HT_2025_26).band, "peak");
    assert.equal(classifyBand(22.0, TN_HT_2025_26).band, "night");
    assert.equal(classifyBand(23.75, TN_HT_2025_26).band, "night");
  });

  it("classifies proposed peak-hour scenario separately from live order", () => {
    assert.equal(classifyBand(6.5, TN_HT_PROPOSED).band, "peak");
    assert.equal(classifyBand(9.0, TN_HT_PROPOSED).band, "normal");
    assert.equal(classifyBand(17.0, TN_HT_PROPOSED).band, "peak");
    assert.equal(classifyBand(22.5, TN_HT_PROPOSED).band, "peak");
    assert.equal(classifyBand(0.5, TN_HT_PROPOSED).band, "night");
    assert.ok(TN_HT_PROPOSED.warning?.includes("not a current TNERC"));
  });

  it("matches T.O. 7 of 2026 §3.1.1.6 low-PF compensation tiers exactly", () => {
    assert.equal(pfPenaltyShare(0.98, TN_HT_2025_26), 0);
    assert.equal(pfPenaltyShare(0.9, TN_HT_2025_26), 0);
    assert.ok(Math.abs(pfPenaltyShare(0.88, TN_HT_2025_26) - 0.02) < 1e-9);
    assert.ok(Math.abs(pfPenaltyShare(0.85, TN_HT_2025_26) - 0.05) < 1e-9);
    // Real jump at 0.85 boundary (whole deficit from 0.90 × 1.5%)
    assert.ok(Math.abs(pfPenaltyShare(0.84, TN_HT_2025_26) - 0.09) < 1e-9);
    assert.ok(Math.abs(pfPenaltyShare(0.8, TN_HT_2025_26) - 0.15) < 1e-9);
    assert.ok(Math.abs(pfPenaltyShare(0.74, TN_HT_2025_26) - 0.32) < 1e-9);
    assert.ok(Math.abs(pfPenaltyRs(100000, 0.84, TN_HT_2025_26) - 9000) < 1e-6);
  });

  it("applies 90% contract-demand floor for billable kVA", () => {
    const low = billableDemandKva(1670, 1900, TN_HT_2025_26);
    assert.equal(low.floorKva, 1710);
    assert.equal(low.billableKva, 1710);
    assert.equal(low.billedOnFloor, true);

    const high = billableDemandKva(1824.5, 1900, TN_HT_2025_26);
    assert.equal(high.billableKva, 1824.5);
    assert.equal(high.billedOnFloor, false);
  });

  it("validates custom tariff constraints", () => {
    assert.deepEqual(validateTariff(TN_HT_2025_26), []);
    const bad = {
      ...TN_HT_2025_26,
      energyRateRsPerUnit: -5,
      demandFloorShare: 1.5,
    };
    assert.ok(validateTariff(bad).length >= 2);
  });
});

describe("CSV parsing, validation, and gap detection", () => {
  it("parses ISO, naive ISO, and DD/MM/YYYY timestamps cleanly", () => {
    const a = parseLocalTimestamp("2026-11-01T06:15:00+05:30");
    assert.ok(a && a.year === 2026 && a.month === 11 && a.day === 1 && a.hour === 6 && a.minute === 15);
    const b = parseLocalTimestamp("01/11/2026 06:30");
    assert.ok(b && b.year === 2026 && b.month === 11 && b.day === 1 && b.hour === 6 && b.minute === 30);
    const c = parseLocalTimestamp("2026-11-01 24:00");
    assert.ok(c && c.day === 2 && c.hour === 0 && c.minute === 0);
  });

  it("detects 15-min interval, gaps, duplicates, and skips invalid rows without filling", () => {
    const csv = [
      "timestamp,kwh,kvarh_lag,kvarh_lead",
      "2026-11-01 00:00,10,2,0",
      "2026-11-01 00:15,10,2,0",
      "2026-11-01 00:15,99,2,0", // same time, different reading
      "bad-ts,10,2,0", // invalid
      "2026-11-01 01:00,10,2,0", // 2 missing blocks: 00:30 & 00:45
    ].join("\n");
    const parsed = parseLoadSurveyCsv(csv, { contractDemandKva: 1900 });
    assert.equal(parsed.validation.intervalMin, 15);
    assert.equal(parsed.validation.validBlocks, 3);
    assert.equal(parsed.validation.expectedBlocks, 5);
    assert.equal(parsed.validation.missingBlocks, 2);
    assert.equal(parsed.validation.duplicateCount, 1);
    assert.equal(parsed.validation.conflictCount, 1, "10 and 99 kWh cannot both be right");
    assert.equal(parsed.validation.skippedCount, 1);
    assert.equal(parsed.validation.gaps.length, 1);
    assert.equal(parsed.validation.gaps[0].missingMinutes, 30);
    assert.equal(parsed.blocks[0].kwh, 10);
  });

  it("supports 30-min interval and emits MD caution warning", () => {
    const csv = [
      "timestamp,kwh,kvah",
      "2026-11-01 00:00,50,52",
      "2026-11-01 00:30,55,58",
      "2026-11-01 01:00,52,55",
    ].join("\n");
    const parsed = parseLoadSurveyCsv(csv);
    assert.equal(parsed.validation.intervalMin, 30);
    assert.equal(parsed.blocks[0].kw, 100);
    assert.ok(parsed.validation.warnings.some((w) => w.includes("30-minute")));
  });

  // 15-minute blocks from 1 Oct 2026, with any separator, date style and value.
  const survey = (
    n: number,
    {
      sep = ",",
      kwh = "200",
      stamp = (iso: string) => iso.slice(0, 16).replace("T", " "),
      from = Date.UTC(2026, 9, 1),
    } = {},
  ) =>
    [
      ["timestamp", "kwh", "kvah"].join(sep),
      ...Array.from({ length: n }, (_, i) =>
        [stamp(new Date(from + i * 900000).toISOString()), kwh, kwh].join(sep),
      ),
    ].join("\n");
  const warned = (csv: string, re: RegExp) =>
    parseLoadSurveyCsv(csv, { contractDemandKva: 1900 }).validation.warnings.some((w) =>
      re.test(w),
    );

  it("reads semicolon and tab files, with decimal commas", () => {
    for (const sep of [";", "\t"]) {
      const plain = parseLoadSurveyCsv(survey(960, { sep }));
      assert.equal(plain.blocks.length, 960);
      assert.equal(plain.blocks[0].kwh, 200);
      const comma = parseLoadSurveyCsv(survey(960, { sep, kwh: "1.200,5" }));
      assert.equal(comma.blocks[0].kwh, 1200.5);
    }
    // Digit grouping still means thousands.
    assert.equal(parseLoadSurveyCsv(survey(960, { sep: ";", kwh: "1,200.5" })).blocks[0].kwh, 1200.5);
    assert.equal(parseLoadSurveyCsv(survey(960, { kwh: '"1,200.5"' })).blocks[0].kwh, 1200.5);
    assert.equal(
      parseHeatLogCsv("date;heats;liquid_tonnes\n2026-11-02;12;18.0")[0].liquidTonnes,
      18,
    );
  });

  it("refuses month-first dates instead of loading the wrong days", () => {
    const us = (iso: string) =>
      `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}`;
    const indian = (iso: string) =>
      `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}`;
    assert.throws(() => parseLoadSurveyCsv(survey(2880, { stamp: us })), /month\/day\/year/);
    assert.equal(parseLoadSurveyCsv(survey(2880, { stamp: indian })).blocks.length, 2880);
  });

  it("warns about short, future, oversized and part-skipped files", () => {
    const month = survey(2880);
    assert.deepEqual(
      parseLoadSurveyCsv(month, { contractDemandKva: 1900 }).validation.warnings,
      [],
    );
    assert.ok(warned(survey(8), /Only 1 day/));
    assert.ok(warned(survey(960, { from: Date.now() + 90 * 86400000 - (Date.now() % 900000) }), /in the future/));
    assert.ok(warned(survey(960, { kwh: "1e9" }), /ten times the contract demand/));
    assert.ok(warned(month + "\n2026-11-02 00:00,-5,5", /1 of 2,881 rows skipped/));
  });

  it("handles end-labelled meter export timestamps correctly", () => {
    const csv = [
      "timestamp,kwh,kvah",
      "2026-11-01 06:15,100,102",
      "2026-11-01 06:30,100,102",
    ].join("\n");
    const parsed = parseLoadSurveyCsv(csv, { timestampLabel: "end" });
    assert.equal(parsed.blocks[0].ts, "2026-11-01T06:00:00+05:30");
  });

  it("parses the downloadable load survey template and rejects unsupported intervals", () => {
    assert.ok(LOAD_SURVEY_TEMPLATE_CSV.includes("timestamp,kwh,kvah"));
    assert.throws(() =>
      parseLoadSurveyCsv("timestamp,kwh\n2026-11-01 00:00,1\n2026-11-01 00:05,1\n2026-11-01 00:10,1"),
    );
  });

  it("parses daily heat-log CSV rows", () => {
    const log = parseHeatLogCsv(
      "date,heats,liquid_tonnes,note\n2026-11-02,12,18.0,Grey\n03/11/2026,11,16.5,SG",
    );
    assert.equal(log.length, 2);
    assert.equal(log[1].day, "2026-11-03");
    assert.equal(log[1].liquidTonnes, 16.5);
  });
});

describe("Simulated Energy X-Ray analysis invariants", () => {
  const bundle = buildSimulatedBundle();
  const analysis = analyseEnergyXray(
    bundle.survey,
    TN_HT_2025_26,
    SIMULATED_CALENDAR,
    EMPTY_BILL,
    bundle.heatLog,
  );

  it("reproduces key ENERGY_XRAY_SAMPLE.md structural checks", () => {
    assert.equal(bundle.survey.provenance, "simulated");
    assert.equal(bundle.survey.validation.intervalMin, 15);
    assert.ok(bundle.survey.validation.coveragePct >= 99.5);
    assert.equal(analysis.monthly.length, 4);

    // 3 of 4 months billed on 1,710 kVA floor; Nov 28 06:30 peaks at 1,824.5 kVA
    const floorMonths = analysis.monthly.filter((m) => m.billedOnFloor === true).length;
    assert.equal(floorMonths, 3);
    const nov = analysis.monthly.find((m) => m.month === "2026-11");
    assert.ok(nov && Math.abs((nov.maxKva ?? 0) - 1824.5) < 0.2);

    // Detects 28 Nov night anomaly (~50 kW vs ~5 kW baseline)
    assert.ok(analysis.nightBaseLoad.anomalies.length >= 1);
    assert.equal(analysis.nightBaseLoad.anomalies[0].day, "2026-11-28");
    assert.ok(analysis.nightBaseLoad.anomalies[0].medianKw > 40);
    assert.ok((analysis.nightBaseLoad.baselineNightMedianKw ?? 99) < 10);

    // Full kit can trace an unexplained night anomaly, but the first advice is to investigate
    assert.equal(analysis.metering.decision, "full_kit");
    assert.match(analysis.metering.firstStep, /^Investigate first/);
    assert.match(analysis.metering.rationale.join(" "), /only if the load repeats/);

    // The whole peak surcharge is exposure, not a saving
    const peak = analysis.findings.find((f) => f.id === "peak_exposure")!;
    assert.equal(peak.kind, "exposure");
    assert.match(peak.summary, /exposure, not a saving/);

    // Shown numbers run without gaps; ids are unchanged
    assert.deepEqual(
      analysis.findings.map((f) => f.number),
      analysis.findings.map((_, i) => String(i + 1)),
    );
    assert.ok(analysis.findings.some((f) => f.id === "night_baseload"));

    // Heat analysis matches November production days
    assert.ok(analysis.heatAnalysis && analysis.heatAnalysis.matchedDays >= 20);
  });

  it("reconciles bill lines cleanly and flags mismatches above 3%", () => {
    const nov = analysis.monthly.find((m) => m.month === "2026-11")!;
    const reconciled = analyseEnergyXray(
      bundle.survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      {
        ...EMPTY_BILL,
        month: "2026-11",
        billedKwh: Math.round(nov.totalKwh), // match
        peakKwh: Math.round(nov.peakKwh * 0.85), // mismatch > 3%
        billedKva: Number((nov.billableKva ?? 0).toFixed(1)),
      },
      bundle.heatLog,
    );
    const kwhLine = reconciled.reconciliation.find((r) => r.key === "total_kwh")!;
    const peakLine = reconciled.reconciliation.find((r) => r.key === "peak_kwh")!;
    assert.equal(kwhLine.status, "match");
    assert.equal(peakLine.status, "mismatch");
  });
});

describe("Budget-constrained retrofit optimiser", () => {
  it("computes NPV and IRR accurately", () => {
    // Capex 100, saving 50/yr for 3 yrs at 10% -> -100 + 50/1.1 + 50/1.21 + 50/1.331 = 24.34
    const npv = computeNpv(100, 50, 3, 10, 0);
    assert.ok(Math.abs(npv - 24.3426) < 0.01);
    const irr = computeIrrPct(100, 50, 3, 0);
    assert.ok(irr != null && irr > 23 && irr < 24);
  });

  it("beats greedy ROI sorting when budget + overlap constraints favor another subset", () => {
    // Classic knapsack counterexample where greedy picks A (high ROI ratio) leaving unspent budget
    // while exact picks B + C with higher total NPV.
    const measures: RetrofitMeasure[] = [
      {
        id: "a",
        name: "A (high ROI, awkward size)",
        category: "retrofit",
        capexRs: 600,
        annualKwhSaved: 1000,
        annualRsSaved: 360, // ROI 0.60
        annualOmRs: 0,
        annualCo2TonOverride: null,
        requires: [],
        requiresAny: [],
        excludes: [],
        creditedToSavings: true,
        note: "",
        enabled: true,
        sourceLabel: "test",
        pinned: "auto",
      },
      {
        id: "b",
        name: "B",
        category: "retrofit",
        capexRs: 500,
        annualKwhSaved: 900,
        annualRsSaved: 280, // ROI 0.56
        annualOmRs: 0,
        annualCo2TonOverride: null,
        requires: [],
        requiresAny: [],
        excludes: [],
        creditedToSavings: true,
        note: "",
        enabled: true,
        sourceLabel: "test",
        pinned: "auto",
      },
      {
        id: "c",
        name: "C",
        category: "retrofit",
        capexRs: 500,
        annualKwhSaved: 900,
        annualRsSaved: 280, // ROI 0.56
        annualOmRs: 0,
        annualCo2TonOverride: null,
        requires: [],
        requiresAny: [],
        excludes: [],
        creditedToSavings: true,
        note: "",
        enabled: true,
        sourceLabel: "test",
        pinned: "auto",
      },
    ];
    const res = optimiseRetrofits(measures, [], {
      ...DEFAULT_OPTIMISER_ASSUMPTIONS,
      budgetRs: 1000,
      objective: "npv",
    });
    assert.equal(res.solver, "exact");
    assert.deepEqual([...res.greedyBaseline.selectedIds].sort(), ["a"]);
    assert.deepEqual([...res.best.selectedIds].sort(), ["b", "c"]);
    assert.ok(res.best.netAnnualRsSaved > res.greedyBaseline.netAnnualRsSaved);
  });

  it("shows no payback without a positive saving, and keeps a free positive measure immediate", () => {
    // An uploaded file starts with every measure out and no saving.
    const none = buildDefaultMeasures(null).map((m) => ({
      ...m,
      pinned: "out" as const,
      annualKwhSaved: 0,
      annualRsSaved: 0,
    }));
    const empty = optimiseRetrofits(none, DEFAULT_OVERLAP_RULES, DEFAULT_OPTIMISER_ASSUMPTIONS);
    assert.equal(empty.best.totalCapexRs, 0);
    assert.ok(empty.best.netAnnualRsSaved <= 0);
    assert.equal(empty.best.simplePaybackMonths, null);
    assert.ok(empty.sensitivity.cells.every((c) => c.paybackMonths === null));

    const free = optimiseRetrofits(buildDefaultMeasures(null), DEFAULT_OVERLAP_RULES, {
      ...DEFAULT_OPTIMISER_ASSUMPTIONS,
      budgetRs: 0,
    });
    assert.ok(free.best.netAnnualRsSaved > 0);
    assert.equal(free.best.simplePaybackMonths, 0);
  });

  it("enforces mutual exclusions, prerequisite dependencies, and overlap deductions", () => {
    const measures = buildDefaultMeasures(null);
    // Test 1: ₹0 budget selects zero-cost actions only and respects zero-cost capex ceiling
    const zeroRes = optimiseRetrofits(measures, DEFAULT_OVERLAP_RULES, {
      ...DEFAULT_OPTIMISER_ASSUMPTIONS,
      budgetRs: 0,
    });
    assert.equal(zeroRes.best.totalCapexRs, 0);
    assert.ok(zeroRes.best.selectedIds.includes("zero_shift_plan"));

    // Test 2: Pinning harmonic filter without metering fails feasibility when dependencies enforced
    const pinnedFilter = measures.map((m) =>
      m.id === "harmonic_filter"
        ? { ...m, pinned: "in" as const }
        : m.id === "starter_kit" || m.id === "full_kit"
          ? { ...m, pinned: "out" as const }
          : m,
    );
    const blocked = optimiseRetrofits(pinnedFilter, DEFAULT_OVERLAP_RULES, {
      ...DEFAULT_OPTIMISER_ASSUMPTIONS,
      budgetRs: 2000000,
      includeCompliance: true,
      enforceDependencies: true,
    });
    assert.equal(blocked.feasibleSubsets, 0);

    // Test 3: Mutual exclusion prevents starter_kit and full_kit together
    const withBothAllowed = optimiseRetrofits(measures, DEFAULT_OVERLAP_RULES, {
      ...DEFAULT_OPTIMISER_ASSUMPTIONS,
      budgetRs: 3500000,
      includeCompliance: true,
      enforceDependencies: true,
    });
    const sel = new Set(withBothAllowed.best.selectedIds);
    assert.ok(!(sel.has("starter_kit") && sel.has("full_kit")));

    // Test 4: Overlap penalty applies when both overlapping measures are selected
    const pairRule: OverlapRule[] = [
      {
        id: "test_ov",
        measureA: "zero_shutdown",
        measureB: "comp_autostop",
        rsPenaltyPerYear: 100000,
        kwhPenaltyPerYear: 13000,
        co2PenaltyOverride: null,
        reason: "overlap test",
      },
    ];
    const byId = new Map(measures.map((m) => [m.id, m]));
    const evalPair = evaluatePortfolio(
      ["zero_shutdown", "comp_autostop"],
      byId,
      pairRule,
      DEFAULT_OPTIMISER_ASSUMPTIONS,
    );
    assert.equal(evalPair.overlapRsDeduction, 100000);
    assert.equal(evalPair.appliedOverlaps.length, 1);
    assert.ok(
      evalPair.netAnnualRsSaved <
        evalPair.grossAnnualRsSaved - evalPair.totalOmRs,
    );
  });
});
