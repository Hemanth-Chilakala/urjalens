import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { analyseEnergyXray } from "../src/xray/analysis.ts";
import { parseLoadSurveyCsv } from "../src/xray/csv.ts";
import { fmtRsWithPeriod } from "../src/xray/format.ts";
import { buildDefaultMeasures } from "../src/xray/optimiser.ts";
import {
  EMPTY_BILL,
  SIMULATED_CALENDAR,
  SIMULATED_METADATA,
  buildSimulatedBundle,
} from "../src/xray/sample.ts";
import { TN_HT_2025_26, TN_HT_PROPOSED } from "../src/xray/tariff.ts";
import type { PlantCalendar } from "../src/xray/types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(__dirname, "../src");

/** Build a clean 15-minute CSV covering exact calendar months [startMonth..endMonth] in YYYY-MM. */
function buildCompleteMonthsCsv(
  months: Array<{ year: number; month: number }>,
  opts: {
    dayKw: number;
    nightKw: number;
    pf?: number;
    peakKva?: number;
  },
): string {
  const pf = opts.pf ?? 0.98;
  const lines: string[] = ["timestamp,kwh,kvah"];
  let peakInjected = false;

  for (const { year, month } of months) {
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let d = 1; d <= days; d++) {
      const dd = String(d).padStart(2, "0");
      const mm = String(month).padStart(2, "0");
      for (let slot = 0; slot < 96; slot++) {
        const hh = Math.floor(slot / 4);
        const mi = (slot % 4) * 15;
        const ts = `${year}-${mm}-${dd}T${String(hh).padStart(2, "0")}:${String(mi).padStart(2, "0")}:00+05:30`;
        const inShift = hh >= 6 && hh < 22;
        let kw = inShift ? opts.dayKw : opts.nightKw;
        if (!peakInjected && opts.peakKva != null && d === 10 && hh === 8 && mi === 0) {
          kw = opts.peakKva * pf;
          peakInjected = true;
        }
        const kwh = kw * 0.25;
        const kvah = kwh / pf;
        lines.push(`${ts},${kwh.toFixed(3)},${kvah.toFixed(3)}`);
      }
    }
  }
  return lines.join("\n");
}

describe("Audit review checks: INR impact bases (period, month, year)", () => {
  it("assigns explicit rsPeriod to every finding with rsImpact and formats period/month/year", () => {
    const csv = buildCompleteMonthsCsv(
      [
        { year: 2026, month: 1 },
        { year: 2026, month: 2 },
        { year: 2026, month: 3 },
      ],
      { dayKw: 1000, nightKw: 6, peakKva: 1500 },
    );
    const survey = parseLoadSurveyCsv(csv, {
      fileName: "plant_3m.csv",
      provenance: "measured",
    });
    const analysis = analyseEnergyXray(
      survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );

    const validPeriods = new Set(["period", "month", "year"]);
    for (const f of analysis.findings) {
      if (f.rsImpact != null) {
        assert.ok(
          f.rsPeriod != null && validPeriods.has(f.rsPeriod),
          `Finding ${f.id} has rsImpact=${f.rsImpact} without valid rsPeriod (${String(f.rsPeriod)})`,
        );
      } else {
        assert.equal(f.rsPeriod, null, `Finding ${f.id} has null rsImpact but non-null rsPeriod`);
      }
    }

    assert.equal(
      analysis.findings.find((f) => f.id === "peak_exposure")?.rsPeriod,
      "period",
    );
    assert.equal(
      analysis.findings.find((f) => f.id === "md_floor")?.rsPeriod,
      "month",
    );
    assert.equal(
      analysis.findings.find((f) => f.id === "cd_rightsizing")?.rsPeriod,
      "year",
    );
    assert.equal(
      analysis.findings.find((f) => f.id === "power_factor")?.rsPeriod,
      "period",
    );

    assert.match(fmtRsWithPeriod(150000, "period", true), /\(period\)$/);
    assert.match(fmtRsWithPeriod(69611, "month", false), /\/month$/);
    assert.match(fmtRsWithPeriod(350000, "year", false), /\/year$/);
    assert.equal(fmtRsWithPeriod(null, "year", false), "—");
  });

  it("renders labeled INR bases in EnergyXray findings and PrintReport", () => {
    const pageSrc = readFileSync(resolve(WEB_SRC, "pages/EnergyXray.tsx"), "utf8");
    const printSrc = readFileSync(resolve(WEB_SRC, "xray/components/PrintReport.tsx"), "utf8");
    assert.match(pageSrc, /fmtRsWithPeriod\(f\.rsImpact,\s*f\.rsPeriod/);
    assert.match(printSrc, /fmtRsWithPeriod\(f\.rsImpact,\s*f\.rsPeriod/);
  });
});

describe("Audit review checks: Night base load without anomalies", () => {
  it("marks night_baseload as info with null rsImpact and kwhImpact when no anomaly occurs", () => {
    // High steady night load (35 kW) with zero anomalous spike nights
    const csv = buildCompleteMonthsCsv(
      [{ year: 2026, month: 5 }],
      { dayKw: 800, nightKw: 35 },
    );
    const survey = parseLoadSurveyCsv(csv, {
      fileName: "steady_night.csv",
      provenance: "measured",
    });
    const analysis = analyseEnergyXray(
      survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );

    assert.equal(analysis.nightBaseLoad.anomalies.length, 0);
    assert.ok((analysis.nightBaseLoad.estimatedAnnualBaseloadRs ?? 0) > 0);

    const nightFinding = analysis.findings.find((f) => f.id === "night_baseload");
    assert.ok(nightFinding, "Expected night_baseload finding");
    assert.equal(nightFinding.severity, "info");
    assert.equal(nightFinding.kind, "info");
    assert.equal(nightFinding.rsImpact, null);
    assert.equal(nightFinding.rsPeriod, null);
    assert.equal(nightFinding.kwhImpact, null);

    // Optimiser defaults must not credit unverified off-shift baseline when no anomaly exists
    const measures = buildDefaultMeasures(analysis);
    const shutdown = measures.find((m) => m.id === "zero_shutdown");
    assert.ok(shutdown);
    assert.equal(shutdown.annualRsSaved, 0);
    assert.equal(shutdown.annualKwhSaved, 0);
  });

  it("still flags critical opportunity with period impact when a night anomaly exists", () => {
    const bundle = buildSimulatedBundle();
    const analysis = analyseEnergyXray(
      bundle.survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      bundle.heatLog,
    );
    const nightFinding = analysis.findings.find((f) => f.id === "night_baseload");
    assert.ok(nightFinding);
    assert.equal(nightFinding.severity, "critical");
    assert.equal(nightFinding.kind, "opportunity");
    assert.ok((nightFinding.rsImpact ?? 0) > 0);
    assert.equal(nightFinding.rsPeriod, "period");
    assert.ok((nightFinding.kwhImpact ?? 0) > 0);
  });
});

describe("Audit review checks: Unconfirmed assumptions & CD recommendation gates", () => {
  const threeMonthHighHeadroomCsv = buildCompleteMonthsCsv(
    [
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
      { year: 2026, month: 3 },
    ],
    { dayKw: 1100, nightKw: 8, peakKva: 1500 },
  );

  it("withholds recommended CD when site assumptions are unconfirmed", () => {
    const survey = parseLoadSurveyCsv(threeMonthHighHeadroomCsv, {
      fileName: "imported_plant.csv",
      provenance: "measured",
    });
    const unconfirmed = analyseEnergyXray(
      survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: false },
    );

    assert.equal(unconfirmed.assumptionsConfirmed, false);
    assert.equal(unconfirmed.recommendedCd, null);
    assert.ok(unconfirmed.cdCandidates.every((c) => !c.isRecommended));
    assert.equal(
      unconfirmed.findings.find((f) => f.id === "cd_rightsizing"),
      undefined,
    );
    assert.ok(
      unconfirmed.cdRecommendationBlockedReason?.toLowerCase().includes("confirm"),
    );

    // UI and print report carry explicit unconfirmed assumptions banners
    const pageSrc = readFileSync(resolve(WEB_SRC, "pages/EnergyXray.tsx"), "utf8");
    const printSrc = readFileSync(resolve(WEB_SRC, "xray/components/PrintReport.tsx"), "utf8");
    assert.match(pageSrc, /Unconfirmed site assumptions/);
    assert.match(pageSrc, /setAssumptionsConfirmed\(false\)/);
    assert.match(printSrc, /UNCONFIRMED SITE ASSUMPTIONS/);
  });

  it("requires at least 3 complete months before recommending CD reduction", () => {
    const twoMonthsCsv = buildCompleteMonthsCsv(
      [
        { year: 2026, month: 1 },
        { year: 2026, month: 2 },
      ],
      { dayKw: 900, nightKw: 6, peakKva: 1200 },
    );
    const survey = parseLoadSurveyCsv(twoMonthsCsv, {
      fileName: "two_months.csv",
      provenance: "measured",
    });
    const analysis = analyseEnergyXray(
      survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );

    assert.equal(analysis.monthly.filter((m) => m.isComplete).length, 2);
    assert.equal(analysis.recommendedCd, null);
    assert.ok(analysis.cdCandidates.every((c) => !c.isRecommended));
  });

  it("requires at least 10% headroom over observed peak before recommending CD reduction", () => {
    // Peak 1,700 kVA under 1,900 kVA CD -> 10% headroom needs >= 1,870 kVA,
    // so the largest lower step (1,850 kVA, 8.8% headroom) must NOT be recommended.
    const tightHeadroomCsv = buildCompleteMonthsCsv(
      [
        { year: 2026, month: 1 },
        { year: 2026, month: 2 },
        { year: 2026, month: 3 },
      ],
      { dayKw: 1200, nightKw: 6, peakKva: 1700 },
    );
    const survey = parseLoadSurveyCsv(tightHeadroomCsv, {
      fileName: "tight_headroom.csv",
      provenance: "measured",
    });
    const tight = analyseEnergyXray(
      survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );
    assert.equal(tight.monthly.filter((m) => m.isComplete).length, 3);
    assert.equal(tight.recommendedCd, null);
    assert.ok(tight.cdCandidates.every((c) => !c.isRecommended));

    // Simulated bundle also peaks at 1,824.5 kVA (1.4% below 1,850 kVA) -> must not recommend
    const bundle = buildSimulatedBundle();
    const simAnalysis = analyseEnergyXray(
      bundle.survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      bundle.heatLog,
    );
    assert.equal(simAnalysis.recommendedCd, null);
  });

  it("recommends CD reduction when confirmed, >=3 complete months, and >=10% headroom over peak", () => {
    const survey = parseLoadSurveyCsv(threeMonthHighHeadroomCsv, {
      fileName: "confirmed_3m.csv",
      provenance: "measured",
    });
    const cal: PlantCalendar = { ...SIMULATED_CALENDAR, contractDemandKva: 1900 };
    const analysis = analyseEnergyXray(
      survey,
      TN_HT_2025_26,
      cal,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );

    assert.equal(analysis.monthly.filter((m) => m.isComplete).length, 3);
    assert.ok(analysis.recommendedCd, "Expected a safe CD recommendation");
    assert.ok(
      analysis.recommendedCd.candidateCdKva >= 1500 * 1.1 - 1e-6,
      `Expected candidate CD >= 1650 kVA, got ${analysis.recommendedCd.candidateCdKva}`,
    );
    assert.equal(analysis.recommendedCd.isRecommended, true);
    assert.equal(analysis.cdRecommendationBlockedReason, null);
    const cdFinding = analysis.findings.find((f) => f.id === "cd_rightsizing");
    assert.ok(cdFinding);
    assert.equal(cdFinding.rsPeriod, "year");
  });
});

describe("Audit review checks: Drop md_kva alias for PF", () => {
  it("ignores md_kva for apparent energy and PF calculation when no kvah/kvarh/pf is supplied", () => {
    const csv = [
      "timestamp,kwh,md_kva",
      "2026-11-01 06:00,200,1500",
      "2026-11-01 06:15,210,1500",
      "2026-11-01 06:30,190,1500",
    ].join("\n");
    const parsed = parseLoadSurveyCsv(csv);

    assert.equal(parsed.validation.hasReactiveData, false);
    assert.equal(parsed.validation.reactiveSource, "none");
    assert.ok(parsed.blocks.every((b) => b.kvah === null && b.kva === null && b.pf === null));
    assert.ok(parsed.validation.warnings.some((w) => w.includes("md_kva")));

    const analysis = analyseEnergyXray(
      parsed,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
    );
    assert.equal(analysis.overallBillingPf, null);
    assert.equal(analysis.totalPfPenaltyRs, null);
    assert.equal(
      analysis.findings.find((f) => f.id === "power_factor"),
      undefined,
    );
  });

  it("uses explicit pf column rather than md_kva when both are present", () => {
    const csv = [
      "timestamp,kwh,md_kva,pf",
      "2026-11-01 06:00,200,1800,0.98",
      "2026-11-01 06:15,200,1800,0.98",
    ].join("\n");
    const parsed = parseLoadSurveyCsv(csv);

    assert.equal(parsed.validation.hasReactiveData, true);
    assert.ok(Math.abs((parsed.blocks[0].pf ?? 0) - 0.98) < 1e-4);
  });
});

describe("Audit review checks: Optimiser planning-assumption labels & preserved parent fixes", () => {
  it("labels optimiser measures and UI/print impacts as planning assumptions", () => {
    const bundle = buildSimulatedBundle();
    const analysis = analyseEnergyXray(
      bundle.survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      bundle.heatLog,
    );

    for (const m of [...buildDefaultMeasures(null), ...buildDefaultMeasures(analysis)]) {
      assert.match(
        m.sourceLabel.toLowerCase(),
        /planning assumption/,
        `Measure ${m.id} sourceLabel "${m.sourceLabel}" should state planning assumption`,
      );
    }

    const optSrc = readFileSync(
      resolve(WEB_SRC, "xray/components/OptimiserSection.tsx"),
      "utf8",
    );
    const printSrc = readFileSync(
      resolve(WEB_SRC, "xray/components/PrintReport.tsx"),
      "utf8",
    );
    assert.doesNotMatch(optSrc, /className="provenance modelled"/);
    assert.match(optSrc, /Planning assumption/);
    assert.match(printSrc, /planning assumption/i);
  });

  it("preserves parent fixes: annualisation, 30-min CD block, renamed sample detection, zero savings on uploads", () => {
    // Renamed sample detection
    const bundle = buildSimulatedBundle();
    assert.equal(
      parseLoadSurveyCsv(bundle.sampleCsv28d, { fileName: "renamed.csv" }).provenance,
      "simulated",
    );

    // Annualisation factor computed from observed days
    const analysis = analyseEnergyXray(
      bundle.survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      bundle.heatLog,
    );
    assert.ok(analysis.observedDays > 100 && analysis.observedDays < 130);
    assert.ok(Math.abs(analysis.annualisationFactor - 365 / analysis.observedDays) < 1e-6);

    // 30-min interval blocks CD recommendations
    const csv30 = [
      "timestamp,kwh,kvah",
      "2026-06-01 00:00,200,210",
      "2026-06-01 00:30,200,210",
      "2026-06-01 01:00,200,210",
    ].join("\n");
    const res30 = analyseEnergyXray(
      parseLoadSurveyCsv(csv30),
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );
    assert.equal(res30.demandCaution30Min, true);
    assert.equal(res30.recommendedCd, null);

    // Zero savings on uploaded CSVs preserved in EnergyXray.tsx
    const pageSrc = readFileSync(resolve(WEB_SRC, "pages/EnergyXray.tsx"), "utf8");
    assert.match(pageSrc, /if \(rawCsvText\)/);
    assert.match(pageSrc, /annualKwhSaved:\s*0,\s*annualRsSaved:\s*0/);
  });

  it("shows owners no internal file names and one sample button", () => {
    const pageSrc = readFileSync(resolve(WEB_SRC, "pages/EnergyXray.tsx"), "utf8");
    const printSrc = readFileSync(resolve(WEB_SRC, "xray/components/PrintReport.tsx"), "utf8");
    const internal = /[A-Z_]{6,}\.md/;
    assert.doesNotMatch(pageSrc, internal);
    assert.doesNotMatch(printSrc, internal);
    assert.doesNotMatch(SIMULATED_METADATA.notes, internal);
    for (const t of [TN_HT_2025_26, TN_HT_PROPOSED]) assert.doesNotMatch(t.sourceNote, internal);
    // Check scripts press "Try simulated example"; it is the only sample button.
    assert.equal(pageSrc.match(/<Sparkles size=\{15\} \/> Try simulated example/g)?.length, 1);
    assert.doesNotMatch(pageSrc, /Load simulated example|Open simulated Coimbatore foundry/);
  });
});

describe("A02: Apparent power completeness, kW lower bound, impossible kVAh, PF coverage", () => {
  function buildA02MissingPeakKvaCsv(): string {
    const months = [
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
      { year: 2026, month: 3 },
    ];
    const lines = ["timestamp,kwh,kvah"];
    for (const { year, month } of months) {
      const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
      for (let d = 1; d <= days; d++) {
        const dd = String(d).padStart(2, "0");
        const mm = String(month).padStart(2, "0");
        for (let slot = 0; slot < 96; slot++) {
          const hh = Math.floor(slot / 4);
          const mi = (slot % 4) * 15;
          const ts = `${year}-${mm}-${dd}T${String(hh).padStart(2, "0")}:${String(mi).padStart(2, "0")}:00+05:30`;
          if (hh === 12 && mi === 15) {
            lines.push(`${ts},450,`);
          } else {
            lines.push(`${ts},100,125`);
          }
        }
      }
    }
    return lines.join("\n");
  }

  /** Three full months at 100 kWh / 125 kVAh, with extra rows for 1 January 12:15. */
  function withExtraRows(extra: string[]) {
    const at = "2026-01-01T12:15:00+05:30";
    const lines = buildA02MissingPeakKvaCsv().split("\n").map((l) => (l.endsWith(",450,") ? l.replace(",450,", ",100,125") : l));
    const i = lines.findIndex((l) => l.startsWith(at));
    lines.splice(i, 1, ...extra.map((e) => `${at},${e}`));
    const survey = parseLoadSurveyCsv(lines.join("\n"), {
      fileName: "duplicates.csv", provenance: "measured", timestampLabel: "start",
      contractDemandKva: SIMULATED_CALENDAR.contractDemandKva,
    });
    return { survey, analysis: analyseEnergyXray(survey, TN_HT_2025_26, SIMULATED_CALENDAR, EMPTY_BILL, null, { assumptionsConfirmed: true }) };
  }

  it("never lets a conflicting duplicate row hide the highest demand, whichever row comes first", () => {
    for (const extra of [["100,125", "450,460"], ["450,460", "100,125"], ["100,125", "450,460", "100,125"], ["100,", "450,"]]) {
      const { survey, analysis } = withExtraRows(extra);
      const why = JSON.stringify(extra);
      const floor = extra[0].endsWith(",") ? 1800 : 1840;
      assert.equal(survey.validation.conflictCount, 1, why);
      assert.equal(analysis.recommendedCd, null, why);
      assert.ok(analysis.cdCandidates.every((c) => !c.isRecommended), why);
      const jan = analysis.monthly.find((m) => m.month === "2026-01")!;
      assert.equal(jan.isKvaComplete, false, why);
      assert.equal(jan.maxKva, null, why);
      assert.equal(jan.minDemandKva, floor, why);
      assert.equal(analysis.topDemandBlocks[0].kva, floor, why);
      assert.match(analysis.cdRecommendationBlockedReason!, /two different meter readings/, why);
      assert.ok(survey.validation.warnings.some((w) => /more than once with different readings/.test(w)), why);
    }
  });

  it("still accepts a file whose repeated rows agree", () => {
    for (const extra of [["100,125", "100,125"], ["100,", "100,125"], ["100,125", "100,"]]) {
      const { survey, analysis } = withExtraRows(extra);
      assert.equal(survey.validation.conflictCount, 0);
      assert.equal(survey.validation.duplicateCount, 1);
      assert.equal(survey.validation.missingReactiveBlocks, 0);
      assert.ok(analysis.monthly.every((m) => m.isKvaComplete));
      assert.ok(analysis.recommendedCd, "a clean 500 kVA load must still get advice");
    }
  });

  it("withholds CD reduction and uses kW as lower bound when peak intervals lack apparent power", () => {
    const survey = parseLoadSurveyCsv(buildA02MissingPeakKvaCsv(), {
      fileName: "a02_missing_kva.csv",
      provenance: "measured",
      timestampLabel: "start",
      contractDemandKva: SIMULATED_CALENDAR.contractDemandKva,
    });
    const analysis = analyseEnergyXray(
      survey,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );

    assert.equal(analysis.recommendedCd, null);
    assert.ok(analysis.cdCandidates.every((c) => !c.isRecommended));
    assert.ok(analysis.cdRecommendationBlockedReason, "Must explain why CD recommendation is withheld");
    // Single sentence with the highest provable load (1,800 kVA)
    assert.match(analysis.cdRecommendationBlockedReason!, /1,800 kVA or more/i);
    assert.doesNotMatch(analysis.cdRecommendationBlockedReason!.trim().replace(/\.$/, ""), /\.\s+[A-Z]/);

    // Months missing apparent power cannot report bogus 500 kVA MD or be called complete for demand
    for (const m of analysis.monthly) {
      assert.equal(m.maxKva, null, `Month ${m.month} must not report partial 500 kVA as full MD`);
      assert.ok(m.maxKw >= 1799.9);
      assert.ok((m.minDemandKva ?? 0) >= 1799.9);
      assert.equal(m.isKvaComplete, false);
    }
    // 1,800 kW is 94.7% of 1,900 kVA CD -> counted above 90% floor
    assert.ok(analysis.blocksAbove90PctCd >= 90);

    // PF must use only intervals with BOTH kWh and kVAh (100/125 = 0.800, not 9950/11875 = 0.838)
    assert.ok(analysis.overallBillingPf != null);
    assert.ok(Math.abs(analysis.overallBillingPf! - 0.8) < 1e-4, `Expected PF 0.800, got ${analysis.overallBillingPf}`);
    // PF compensation must apply only to covered intervals (95 of 96 intervals/day), not the uncovered 450 kWh row
    const jan = analysis.monthly[0];
    const janCoveredEnergyCost = jan.pfCoveredEnergyCostRs ?? -1;
    assert.ok(janCoveredEnergyCost > 0 && janCoveredEnergyCost < jan.energyCostRs);
    assert.ok(Math.abs((jan.pfPenaltyRs ?? 0) - janCoveredEnergyCost * 0.15) < 1e-3);

    const pfFinding = analysis.findings.find((f) => f.id === "power_factor");
    assert.ok(pfFinding, "Expected power_factor finding");
    assert.match(pfFinding.summary + " " + pfFinding.rsBasis, /99\.0%|95\.5%|cover/i);
  });

  it("requires every interval of a month to call it complete (missing peak and missing day fail)", () => {
    const fullCsv = buildCompleteMonthsCsv(
      [
        { year: 2026, month: 1 },
        { year: 2026, month: 2 },
        { year: 2026, month: 3 },
      ],
      { dayKw: 900, nightKw: 6, peakKva: 1200 },
    );
    const lines = fullCsv.split("\n");

    // 1. Drop a single peak interval in January
    const missingPeakCsv = lines
      .filter((l) => !l.startsWith("2026-01-10T08:00"))
      .join("\n");
    const peakRes = analyseEnergyXray(
      parseLoadSurveyCsv(missingPeakCsv, { fileName: "missing_peak.csv", provenance: "measured" }),
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );
    assert.equal(peakRes.monthly[0].isComplete, false, "Month missing 1 peak block must not be complete");
    assert.equal(peakRes.recommendedCd, null);
    assert.ok(peakRes.cdRecommendationBlockedReason);

    // 2. Drop one whole day in February (still 96.4% coverage, 27/28 days)
    const missingDayCsv = lines
      .filter((l) => !l.startsWith("2026-02-15T"))
      .join("\n");
    const dayRes = analyseEnergyXray(
      parseLoadSurveyCsv(missingDayCsv, { fileName: "missing_day.csv", provenance: "measured" }),
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );
    assert.equal(dayRes.monthly[1].isComplete, false, "Month missing a whole day must not be complete");
    assert.equal(dayRes.recommendedCd, null);
  });

  it("handles 30-minute input and unaligned 15-minute timestamps explicitly", () => {
    // 3 full months of 30-min data
    const lines30 = ["timestamp,kwh,kvah"];
    for (const { year, month } of [
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
      { year: 2026, month: 3 },
    ]) {
      const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
      for (let d = 1; d <= days; d++) {
        const dd = String(d).padStart(2, "0");
        const mm = String(month).padStart(2, "0");
        for (let slot = 0; slot < 48; slot++) {
          const hh = Math.floor(slot / 2);
          const mi = (slot % 2) * 30;
          const ts = `${year}-${mm}-${dd}T${String(hh).padStart(2, "0")}:${String(mi).padStart(2, "0")}:00+05:30`;
          const kwh = hh === 8 && mi === 0 ? 600 : 200;
          const kvah = kwh / 0.96;
          lines30.push(`${ts},${kwh.toFixed(2)},${kvah.toFixed(2)}`);
        }
      }
    }
    const res30 = analyseEnergyXray(
      parseLoadSurveyCsv(lines30.join("\n"), { fileName: "three_months_30m.csv", provenance: "measured" }),
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );
    assert.equal(res30.demandCaution30Min, true);
    assert.equal(res30.recommendedCd, null);
    assert.match(res30.cdRecommendationBlockedReason ?? "", /30-minute/i);
    assert.match(res30.cdRecommendationBlockedReason ?? "", /1,250 kVA or more/i);

    // Unaligned 15-min timestamps (:07, :22, :37, :52)
    const linesUnaligned = ["timestamp,kwh,kvah"];
    for (const { year, month } of [
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
      { year: 2026, month: 3 },
    ]) {
      const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
      for (let d = 1; d <= days; d++) {
        const dd = String(d).padStart(2, "0");
        const mm = String(month).padStart(2, "0");
        for (let slot = 0; slot < 96; slot++) {
          const hh = Math.floor(slot / 4);
          const mi = (slot % 4) * 15 + 7;
          const ts = `${year}-${mm}-${dd}T${String(hh).padStart(2, "0")}:${String(mi).padStart(2, "0")}:00+05:30`;
          linesUnaligned.push(`${ts},200,210`);
        }
      }
    }
    const resUnaligned = analyseEnergyXray(
      parseLoadSurveyCsv(linesUnaligned.join("\n"), { fileName: "unaligned_15m.csv", provenance: "measured" }),
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );
    assert.equal(resUnaligned.recommendedCd, null);
    assert.match(resUnaligned.cdRecommendationBlockedReason ?? "", /align/i);
  });

  it("counts and flags impossible kVAh < kWh without silently repairing it into PF or CD advice", () => {
    const baseLines = buildCompleteMonthsCsv(
      [
        { year: 2026, month: 1 },
        { year: 2026, month: 2 },
        { year: 2026, month: 3 },
      ],
      { dayKw: 400, nightKw: 400, pf: 0.8 },
    ).split("\n");
    // Corrupt 3 rows with impossible kVAh < kWh (300 kWh, 200 kVAh -> 1,200 kW)
    for (const idx of [10, 3100, 6200]) {
      const ts = baseLines[idx].split(",")[0];
      baseLines[idx] = `${ts},300,200`;
    }
    const parsed = parseLoadSurveyCsv(baseLines.join("\n"), {
      fileName: "impossible_kvah.csv",
      provenance: "measured",
    });
    assert.equal(parsed.validation.kvahAnomalyCount, 3);
    assert.equal(parsed.blocks[9].kvah, null, "Impossible kVAh < kWh must not be repaired to kWh");
    assert.equal(parsed.blocks[9].kva, null);
    assert.equal(parsed.blocks[9].pf, null);
    assert.equal(parsed.blocks[9].kw, 1200);

    const analysis = analyseEnergyXray(
      parsed,
      TN_HT_2025_26,
      SIMULATED_CALENDAR,
      EMPTY_BILL,
      null,
      { assumptionsConfirmed: true },
    );
    assert.equal(analysis.recommendedCd, null);
    assert.match(analysis.cdRecommendationBlockedReason ?? "", /1,200 kVA or more/i);
    assert.ok(Math.abs((analysis.overallBillingPf ?? 0) - 0.8) < 1e-4);
    const dq = analysis.findings.find((f) => f.id === "data_quality");
    assert.ok(dq && /kVAh/i.test(dq.summary));
  });
});

describe("A06: Optimiser interaction rules, residual capping, synergy guard, exact search", () => {
  it("never creates cash from two zeroed measures on an uploaded file", async () => {
    const { DEFAULT_OPTIMISER_ASSUMPTIONS, DEFAULT_OVERLAP_RULES, optimiseRetrofits } = await import(
      "../src/xray/optimiser.ts"
    );
    const uploaded = buildDefaultMeasures(null).map((m) => ({
      ...m,
      pinned: (m.id === "zero_shift_plan" || m.id === "cooling_vfd" ? "in" : "out") as "in" | "out",
      annualKwhSaved: 0,
      annualRsSaved: 0,
      annualCo2TonOverride: null,
      sourceLabel: "Enter site estimates",
      derivedFromXray: false,
    }));

    const res = optimiseRetrofits(uploaded, DEFAULT_OVERLAP_RULES, DEFAULT_OPTIMISER_ASSUMPTIONS);
    assert.equal(res.best.grossAnnualRsSaved, 0);
    assert.equal(res.best.overlapRsDeduction, 0);
    assert.equal(res.best.appliedOverlaps.length, 0);
    assert.equal(res.best.totalOmRs, 18000);
    assert.equal(res.best.netAnnualRsSaved, -18000);
  });

  it("ignores sample interaction rules on uploaded measures even after user enters positive savings", async () => {
    const { DEFAULT_OPTIMISER_ASSUMPTIONS, DEFAULT_OVERLAP_RULES, optimiseRetrofits } = await import(
      "../src/xray/optimiser.ts"
    );
    const uploaded = buildDefaultMeasures(null).map((m) => {
      if (m.id === "zero_shutdown") {
        return {
          ...m,
          pinned: "in" as const,
          annualKwhSaved: 15000,
          annualRsSaved: 100000,
          annualCo2TonOverride: null,
          sourceLabel: "Enter site estimates",
          derivedFromXray: false,
        };
      }
      if (m.id === "comp_autostop") {
        return {
          ...m,
          pinned: "in" as const,
          annualKwhSaved: 30000,
          annualRsSaved: 200000,
          annualCo2TonOverride: null,
          sourceLabel: "Enter site estimates",
          derivedFromXray: false,
        };
      }
      return {
        ...m,
        pinned: "out" as const,
        annualKwhSaved: 0,
        annualRsSaved: 0,
        sourceLabel: "Enter site estimates",
        derivedFromXray: false,
      };
    });

    const res = optimiseRetrofits(uploaded, DEFAULT_OVERLAP_RULES, DEFAULT_OPTIMISER_ASSUMPTIONS);
    assert.equal(res.best.overlapRsDeduction, 0);
    assert.equal(res.best.appliedOverlaps.length, 0);
    assert.equal(res.best.netAnnualRsSaved, 300000 - 8000);
  });

  it("caps deductions by eligible residuals after realisation, deduplicates pairs, and blocks unentered synergies", async () => {
    const { DEFAULT_OPTIMISER_ASSUMPTIONS, evaluatePortfolio, optimiseRetrofits } = await import(
      "../src/xray/optimiser.ts"
    );
    const base = buildDefaultMeasures(null);
    const custom = base
      .filter((m) => ["zero_shutdown", "comp_autostop", "lighting_timers", "zero_shift_plan", "cooling_vfd"].includes(m.id))
      .map((m) => {
        if (m.id === "zero_shutdown") return { ...m, annualRsSaved: 40000, annualKwhSaved: 5000 };
        if (m.id === "comp_autostop") return { ...m, annualRsSaved: 200000, annualKwhSaved: 25000 };
        if (m.id === "lighting_timers") return { ...m, annualRsSaved: 80000, annualKwhSaved: 10000 };
        return m;
      });
    const byId = new Map(custom.map((m) => [m.id, m]));

    // 1. Cap single rule by min(realised A, realised B) at 50% realisation -> min(20k, 100k) = 20k
    const smallCap = evaluatePortfolio(
      ["zero_shutdown", "comp_autostop"],
      byId,
      [
        {
          id: "r1",
          measureA: "zero_shutdown",
          measureB: "comp_autostop",
          rsPenaltyPerYear: 120000,
          kwhPenaltyPerYear: 16000,
          co2PenaltyOverride: null,
          reason: "oversized rule",
        },
      ],
      { ...DEFAULT_OPTIMISER_ASSUMPTIONS, realisationPct: 50 },
    );
    assert.equal(smallCap.overlapRsDeduction, 20000);
    assert.equal(smallCap.overlapKwhDeduction, 2500);

    // 2. Two rules sharing zero_shutdown (realised 40k): 30k + 25k -> capped to 30k + 10k = 40k
    const sharedCap = evaluatePortfolio(
      ["zero_shutdown", "comp_autostop", "lighting_timers"],
      byId,
      [
        {
          id: "r1",
          measureA: "zero_shutdown",
          measureB: "comp_autostop",
          rsPenaltyPerYear: 30000,
          kwhPenaltyPerYear: 4000,
          co2PenaltyOverride: null,
          reason: "first overlap",
        },
        {
          id: "r2",
          measureA: "zero_shutdown",
          measureB: "lighting_timers",
          rsPenaltyPerYear: 25000,
          kwhPenaltyPerYear: 3000,
          co2PenaltyOverride: null,
          reason: "second overlap",
        },
      ],
      DEFAULT_OPTIMISER_ASSUMPTIONS,
    );
    assert.equal(sharedCap.overlapRsDeduction, 40000);
    assert.equal(sharedCap.overlapKwhDeduction, 5000);

    // 3. Duplicate rules for the same unordered pair must not double-deduct
    const dupEval = evaluatePortfolio(
      ["comp_autostop", "lighting_timers"],
      byId,
      [
        {
          id: "d1",
          measureA: "comp_autostop",
          measureB: "lighting_timers",
          rsPenaltyPerYear: 20000,
          kwhPenaltyPerYear: 2000,
          co2PenaltyOverride: null,
          reason: "pair once",
        },
        {
          id: "d2",
          measureA: "lighting_timers",
          measureB: "comp_autostop",
          rsPenaltyPerYear: 20000,
          kwhPenaltyPerYear: 2000,
          co2PenaltyOverride: null,
          reason: "duplicate reversed pair",
        },
      ],
      DEFAULT_OPTIMISER_ASSUMPTIONS,
    );
    assert.equal(dupEval.overlapRsDeduction, 20000);

    // 4. Negative deduction (synergy) ignored unless userEntered: true
    const unenteredSynergy = evaluatePortfolio(
      ["zero_shift_plan", "cooling_vfd"],
      byId,
      [
        {
          id: "syn1",
          measureA: "zero_shift_plan",
          measureB: "cooling_vfd",
          rsPenaltyPerYear: -25000,
          kwhPenaltyPerYear: 0,
          co2PenaltyOverride: 0,
          reason: "sample synergy",
        },
      ],
      DEFAULT_OPTIMISER_ASSUMPTIONS,
    );
    assert.equal(unenteredSynergy.overlapRsDeduction, 0);

    const userSynergy = evaluatePortfolio(
      ["zero_shift_plan", "cooling_vfd"],
      byId,
      [
        {
          id: "syn2",
          measureA: "zero_shift_plan",
          measureB: "cooling_vfd",
          rsPenaltyPerYear: -25000,
          kwhPenaltyPerYear: 0,
          co2PenaltyOverride: 0,
          reason: "site-verified synergy",
          userEntered: true,
        },
      ],
      DEFAULT_OPTIMISER_ASSUMPTIONS,
    );
    assert.equal(userSynergy.overlapRsDeduction, -25000);

    // 5. Exact search matches brute-force enumeration over all subsets
    const rules = [
      {
        id: "r1",
        measureA: "zero_shutdown",
        measureB: "comp_autostop",
        rsPenaltyPerYear: 120000,
        kwhPenaltyPerYear: 16000,
        co2PenaltyOverride: null,
        reason: "overlap",
      },
      {
        id: "r2",
        measureA: "zero_shutdown",
        measureB: "lighting_timers",
        rsPenaltyPerYear: 55000,
        kwhPenaltyPerYear: 7400,
        co2PenaltyOverride: null,
        reason: "overlap",
      },
    ];
    const assumptions = { ...DEFAULT_OPTIMISER_ASSUMPTIONS, budgetRs: 350000, objective: "npv" as const };
    const optRes = optimiseRetrofits(custom, rules, assumptions);
    assert.equal(optRes.solver, "exact");
    let bruteBest = -Infinity;
    for (let mask = 0; mask < (1 << custom.length); mask++) {
      const ids: string[] = [];
      let cap = 0;
      for (let i = 0; i < custom.length; i++) {
        if (mask & (1 << i)) {
          ids.push(custom[i].id);
          cap += custom[i].capexRs;
        }
      }
      if (cap > assumptions.budgetRs) continue;
      const ev = evaluatePortfolio(ids, byId, rules, assumptions);
      if (ev.objectiveScore > bruteBest) bruteBest = ev.objectiveScore;
    }
    assert.ok(Math.abs(optRes.best.objectiveScore - bruteBest) < 1e-6);
  });
});

describe("Bill fields copied from the file are never a check", () => {
  const bundle = buildSimulatedBundle();
  const base = analyseEnergyXray(bundle.survey, TN_HT_2025_26, SIMULATED_CALENDAR, EMPTY_BILL, bundle.heatLog);
  const nov = base.monthly.find((m) => m.month === "2026-11")!;
  const own = {
    ...EMPTY_BILL,
    month: "2026-11",
    billedKwh: Math.round(nov.totalKwh),
    peakKwh: Math.round(nov.peakKwh),
    nightKwh: Math.round(nov.nightKwh),
    normalKwh: Math.round(nov.normalKwh + nov.solarKwh),
  };
  const run = (bill: typeof own) =>
    analyseEnergyXray(bundle.survey, TN_HT_2025_26, SIMULATED_CALENDAR, bill, bundle.heatLog);
  const finding = (a: ReturnType<typeof run>) => a.findings.find((f) => f.id === "bill_reconciliation")!;

  it("shows no match and no measured verdict for copied fields", () => {
    const a = run({ ...own, copied: ["billedKwh", "peakKwh", "nightKwh", "normalKwh"] });
    const filled = a.reconciliation.filter((r) => r.billValue != null);
    assert.ok(filled.length >= 4);
    assert.ok(filled.every((r) => r.status === "copied"));
    assert.doesNotMatch(a.reconciliationSummary, /match/i);
    assert.match(a.reconciliationSummary, /check nothing/);
    assert.equal(finding(a).provenance, "assumption");
    assert.equal(finding(a).confidence, "low");
  });

  it("counts a field the user typed over, and keeps a simulated sample simulated", () => {
    const a = run({ ...own, copied: ["peakKwh", "nightKwh", "normalKwh"] });
    assert.equal(a.reconciliation.find((r) => r.key === "total_kwh")!.status, "match");
    assert.match(a.reconciliationSummary, /3 field\(s\) copied from the file are not counted/);
    assert.equal(finding(a).provenance, "simulated");
    const typed = run(own);
    assert.equal(finding(typed).provenance, "simulated");
    assert.notEqual(finding(typed).provenance, "measured");
  });

  it("labels the fill button as an illustration on screen and in print", () => {
    const pageSrc = readFileSync(resolve(WEB_SRC, "pages/EnergyXray.tsx"), "utf8");
    const printSrc = readFileSync(resolve(WEB_SRC, "xray/components/PrintReport.tsx"), "utf8");
    assert.match(pageSrc, /Fill with the file&apos;s own totals, to see the layout/);
    assert.doesNotMatch(pageSrc, /Match file totals/);
    assert.match(pageSrc, /copied: COPIED_FIELDS/);
    assert.match(printSrc, /COPIED FROM FILE, NOT A CHECK/);
    assert.match(printSrc, /reconciliationSummary/);
  });
});

describe("X-Ray headline shows only what the file shows", () => {
  it("keeps library planning values out of the cards and drops the IRR", () => {
    const pageSrc = readFileSync(resolve(WEB_SRC, "pages/EnergyXray.tsx"), "utf8");
    const optSrc = readFileSync(resolve(WEB_SRC, "xray/components/OptimiserSection.tsx"), "utf8");
    assert.doesNotMatch(pageSrc, /Budget scenario, net saving/);
    assert.match(pageSrc, /Unexplained night load/);
    assert.match(pageSrc, /Planning values, not from your file/);
    assert.doesNotMatch(optSrc, /IRR/);
    assert.match(optSrc, /of selected spend, not the whole budget/);
  });

  it("explains why every contract-demand candidate saves the same and why the safe level is above today's", () => {
    const bundle = buildSimulatedBundle();
    const a = analyseEnergyXray(bundle.survey, TN_HT_2025_26, SIMULATED_CALENDAR, EMPTY_BILL, bundle.heatLog, {
      assumptionsConfirmed: true,
    });
    assert.ok(a.cdCandidates.length > 1);
    const first = a.cdCandidates[0].annualSavingCompleteMonthsRs;
    assert.ok(a.cdCandidates.every((c) => Math.abs(c.annualSavingCompleteMonthsRs - first) < 1));
    const floor = SIMULATED_CALENDAR.contractDemandKva * TN_HT_2025_26.demandFloorShare;
    const capped = (floor - a.cdCandidates[0].peakMdCompleteKva) * TN_HT_2025_26.demandRateRsPerKvaMonth * 12;
    assert.ok(Math.abs(first - capped) < 1);
    assert.ok(a.cdCandidates[0].peakMdAllKva * 1.1 > SIMULATED_CALENDAR.contractDemandKva);
    const pageSrc = readFileSync(resolve(WEB_SRC, "pages/EnergyXray.tsx"), "utf8");
    assert.match(pageSrc, /Every candidate gives the same/);
    assert.match(pageSrc, /It does not mean you should raise it/);
  });
});
