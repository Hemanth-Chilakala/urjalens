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
  buildSimulatedBundle,
} from "../src/xray/sample.ts";
import { TN_HT_2025_26 } from "../src/xray/tariff.ts";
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
});
