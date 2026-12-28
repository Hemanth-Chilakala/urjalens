import {
  fmtHourWindow,
  fmtMonths,
  fmtNum,
  fmtPf,
  fmtRs,
  fmtRsWithPeriod,
  fmtShortDate,
  fmtTsShort,
} from "../format.ts";
import type {
  DataValidationReport,
  OptimiserAssumptions,
  OptimiserResult,
  PlantCalendar,
  ReportMetadata,
  TariffConfig,
  XrayAnalysis,
} from "../types.ts";

interface PrintReportProps {
  metadata: ReportMetadata;
  provenance: "measured" | "simulated";
  validation: DataValidationReport;
  tariff: TariffConfig;
  calendar: PlantCalendar;
  analysis: XrayAnalysis;
  optimiser: OptimiserResult;
  assumptions: OptimiserAssumptions;
}

export function triggerPrintReport(metadata: ReportMetadata) {
  const prevTitle = document.title;
  const safeName = (metadata.plantName || "plant")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  document.title = `UrjaLens-Energy-XRay-${safeName}-${metadata.reportDate || "report"}`;
  const restore = () => {
    document.title = prevTitle;
    window.removeEventListener("afterprint", restore);
  };
  window.addEventListener("afterprint", restore);
  window.print();
}

export function downloadTextFile(
  fileName: string,
  content: string,
  mimeType: string,
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Clean, A4 print-optimised personalised Energy X-Ray report.
 * Always rendered in DOM inside `.xray-print-only` so `window.print()` produces
 * a crisp PDF without interactive sliders, chrome, or navigation bars.
 */
export function PrintReport({
  metadata,
  provenance,
  validation,
  tariff,
  calendar,
  analysis,
  optimiser,
  assumptions,
}: PrintReportProps) {
  return (
    <article className="xray-print-only" aria-label="Printable Energy X-Ray Report">
      <header className="xray-print-header">
        <div>
          <p className="xray-print-kicker">
            URJALENS 2.0 · ENERGY X-RAY & RETROFIT BUDGET PLAN
          </p>
          <h1>{metadata.plantName || "Unnamed Plant"}</h1>
          <p className="xray-print-meta">
            {metadata.city}, {metadata.state} · Ref: {metadata.reportRef || "—"} · Date:{" "}
            {metadata.reportDate ? fmtShortDate(metadata.reportDate) : "—"} · Prepared by:{" "}
            {metadata.preparedBy || "UrjaLens Browser-Local"}
          </p>
        </div>
        <div className="xray-print-badge">
          <strong>{provenance === "simulated" ? "SIMULATED SAMPLE" : "PRIVATE LOCAL ANALYSIS"}</strong>
          <span>{provenance === "simulated" ? "Not a real customer" : "Processed in browser"}</span>
        </div>
      </header>

      {provenance === "simulated" && (
        <div className="xray-print-callout">
          <strong>SIMULATED PLANT DISCLOSURE:</strong> A made-up 15-minute meter file for a separate sample plant, not the plant on the other UrjaLens pages. Its findings come from this file; the retrofit costs and savings in section 6 are planning values, not from the file. Not a real customer, bill, or BEE energy audit.
        </div>
      )}

      {!analysis.assumptionsConfirmed && (
        <div className="xray-print-callout">
          <strong>UNCONFIRMED SITE ASSUMPTIONS:</strong> Contract demand ({fmtNum(calendar.contractDemandKva)} kVA), shift window ({fmtHourWindow(calendar.shiftStartHour, calendar.shiftEndHour)}), and tariff ({tariff.name}) were inherited from sample defaults and have not been explicitly confirmed for this plant. Demand floor, overnight base-load, and tariff figures depend on these assumptions; no contract-demand reduction is recommended until confirmed.
        </div>
      )}

      {metadata.notes && (
        <p className="xray-print-notes">
          <strong>Notes:</strong> {metadata.notes}
        </p>
      )}

      <section className="xray-print-section">
        <h2>1. Input data & tariff basis</h2>
        <div className="xray-print-kv-grid">
          <div>
            <span>Period analysed</span>
            <strong>{analysis.periodLabel}</strong>
          </div>
          <div>
            <span>Meter interval & coverage</span>
            <strong>
              {validation.intervalMin}-min · {fmtNum(validation.coveragePct, 1)}% ({validation.validBlocks}/{validation.expectedBlocks} blocks)
            </strong>
          </div>
          <div>
            <span>Tariff basis</span>
            <strong>{tariff.name}</strong>
          </div>
          <div>
            <span>Rates (excl. E-Tax)</span>
            <strong>
              ₹{fmtNum(tariff.energyRateRsPerUnit, 2)}/{tariff.billingUnit} · ₹{fmtNum(tariff.demandRateRsPerKvaMonth)}/kVA · {Math.round(tariff.demandFloorShare * 100)}% floor
            </strong>
          </div>
          <div>
            <span>Contract demand &amp; shifts</span>
            <strong>
              {fmtNum(calendar.contractDemandKva)} kVA · {fmtHourWindow(calendar.shiftStartHour, calendar.shiftEndHour)}
              {!analysis.assumptionsConfirmed ? " (UNCONFIRMED)" : ""}
            </strong>
          </div>
        </div>
        <p className="xray-print-small">{tariff.sourceNote}</p>
      </section>

      <section className="xray-print-section">
        <h2>2. Executive summary & metering decision</h2>
        <div className="xray-print-kv-grid">
          <div>
            <span>Total active energy</span>
            <strong>{fmtNum(analysis.totalKwh)} kWh</strong>
          </div>
          <div>
            <span>Peak share / surcharge (period)</span>
            <strong>
              {fmtNum(analysis.peakShare * 100, 1)}% · {fmtRs(analysis.peakPremiumRs, false)} (period)
            </strong>
          </div>
          <div>
            <span>Overall billing PF</span>
            <strong>
              {fmtPf(analysis.overallBillingPf)}
              {analysis.overallBillingPf != null &&
                analysis.overallPfCoveragePct < 99.95 &&
                ` (${fmtNum(analysis.overallPfCoveragePct, 1)}% intervals covered)`}
            </strong>
          </div>
          <div>
            <span>Scope 2 CO₂ (grid)</span>
            <strong>{fmtNum(analysis.totalCo2Tonnes, 1)} t CO₂</strong>
          </div>
        </div>
        <div className="xray-print-decision">
          <strong>Recommended next step: {analysis.metering.firstStep}</strong>
          <p>{analysis.metering.rationale.join(" ")}</p>
          {analysis.metering.decision !== "stop" && (
            <p>
              {analysis.metering.firstStep.startsWith("Investigate") ? "If that does not explain it: " : ""}
              {analysis.metering.label} · {analysis.metering.costRangeLabel}
            </p>
          )}
        </div>
      </section>

      <section className="xray-print-section">
        <h2>3. Energy audit findings & evidence</h2>
        <table className="xray-print-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Finding</th>
              <th>Impact / Basis</th>
              <th>Evidence & recommended action</th>
            </tr>
          </thead>
          <tbody>
            {analysis.findings.map((f) => (
              <tr key={f.id}>
                <td>{f.number}</td>
                <td>
                  <strong>{f.title}</strong>
                  <div className="xray-print-small">
                    {f.severity.toUpperCase()} · {f.kind === "exposure" ? "exposure, not a saving · " : ""}
                    {f.provenance}
                  </div>
                </td>
                <td>
                  {f.rsImpact != null ? (
                    <strong>{fmtRsWithPeriod(f.rsImpact, f.rsPeriod, false)}</strong>
                  ) : (
                    "—"
                  )}
                  <div className="xray-print-small">{f.rsBasis}</div>
                </td>
                <td>
                  <div>{f.summary}</div>
                  <div className="xray-print-small">
                    <strong>Action:</strong> {f.recommendation}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="xray-print-section">
        <h2>4. ToD tariff band breakdown</h2>
        <table className="xray-print-table">
          <thead>
            <tr>
              <th>Band</th>
              <th>Multiplier</th>
              <th>Rate</th>
              <th>kWh</th>
              <th>Share</th>
              <th>Energy charge (₹)</th>
            </tr>
          </thead>
          <tbody>
            {analysis.bandTotals.map((b) => (
              <tr key={b.band}>
                <td>{b.label}</td>
                <td>×{b.multiplier.toFixed(2)}</td>
                <td>₹{b.rateRsPerUnit.toFixed(2)}</td>
                <td>{fmtNum(b.kwh)}</td>
                <td>{fmtNum(b.kwhShare * 100, 1)}%</td>
                <td>{fmtRs(b.costRs, false)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="xray-print-section">
        <h2>5. Top demand blocks & bill reconciliation</h2>
        <table className="xray-print-table">
          <thead>
            <tr>
              <th>Line</th>
              <th>File value</th>
              <th>Bill value</th>
              <th>Variance</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {analysis.reconciliation.map((r) => (
              <tr key={r.key}>
                <td>{r.label}</td>
                <td>
                  {r.fileValue == null
                    ? "—"
                    : r.unit === "₹"
                      ? fmtRs(r.fileValue, false)
                      : `${fmtNum(r.fileValue, r.unit === "kVA" ? 1 : 0)} ${r.unit}`}
                </td>
                <td>
                  {r.billValue == null
                    ? "—"
                    : r.unit === "₹"
                      ? fmtRs(r.billValue, false)
                      : `${fmtNum(r.billValue, r.unit === "kVA" ? 1 : 0)} ${r.unit}`}
                </td>
                <td>
                  {r.diffPct == null
                    ? "—"
                    : `${r.diffPct >= 0 ? "+" : "−"}${fmtNum(Math.abs(r.diffPct) * 100, 1)}%`}
                </td>
                <td>{r.status === "copied" ? "COPIED FROM FILE, NOT A CHECK" : r.status.toUpperCase()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="xray-print-small">{analysis.reconciliationSummary}</p>
        {analysis.topDemandBlocks.length > 0 && (
          <p className="xray-print-small">
            Highest block:{" "}
            {fmtTsShort(analysis.topDemandBlocks[0].ts)} —{" "}
            {fmtNum(analysis.topDemandBlocks[0].kva ?? analysis.topDemandBlocks[0].kw, 1)}{" "}
            {analysis.topDemandBlocks[0].kva != null ? "kVA" : "kW"}.
          </p>
        )}
      </section>

      <section className="xray-print-section">
        <h2>6. Planning values, not from the file: retrofit portfolio</h2>
        <p className="xray-print-small">
          <strong>Planning assumptions:</strong> Portfolio capex, savings, payback, NPV, and CO₂ impacts below are planning assumptions with no vendor quote unless replaced with verified site estimates and bids.
        </p>
        <div className="xray-print-kv-grid">
          <div>
            <span>Budget ceiling</span>
            <strong>{fmtRs(assumptions.budgetRs, false)}</strong>
          </div>
          <div>
            <span>Selected capex (planning assumption)</span>
            <strong>{fmtRs(optimiser.best.totalCapexRs, false)}</strong>
          </div>
          <div>
            <span>Net annual saving (planning assumption)</span>
            <strong>{fmtRs(optimiser.best.netAnnualRsSaved, false)}/yr</strong>
          </div>
          <div>
            <span>Payback on the selected spend / {assumptions.horizonYears}-yr NPV (planning assumption)</span>
            <strong>
              {fmtMonths(optimiser.best.simplePaybackMonths, 1)} · {fmtRs(optimiser.best.npvRs)}
            </strong>
          </div>
        </div>
        <table className="xray-print-table">
          <thead>
            <tr>
              <th>Selected measure</th>
              <th>Category</th>
              <th>Capex</th>
              <th>Gross ₹/yr</th>
              <th>O&M ₹/yr</th>
            </tr>
          </thead>
          <tbody>
            {optimiser.best.measures.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td>
                <td>{m.category}</td>
                <td>{fmtRs(m.capexRs, false)}</td>
                <td>{fmtRs(m.annualRsSaved, false)}</td>
                <td>{fmtRs(m.annualOmRs, false)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="xray-print-small">
          Solver: {optimiser.solver}. Overlap adjustments: −{fmtRs(optimiser.best.overlapRsDeduction, false)}/yr. Discount rate: {assumptions.discountRatePct}%, escalation: {assumptions.tariffEscalationPct}%/yr, realisation: {assumptions.realisationPct}%, EF: {assumptions.gridEfTonPerMwh} t CO₂/MWh. Net CO₂ abated: {fmtNum(optimiser.best.netAnnualCo2Ton, 1)} t/yr.
        </p>
      </section>

      <section className="xray-print-section">
        <h2>7. Limitations & disclaimer</h2>
        <ul className="xray-print-list">
          {analysis.metering.limitations.map((lim, i) => (
            <li key={i}>{lim}</li>
          ))}
        </ul>
        <p className="xray-print-small">
          Energy X-Ray alone is not a detailed energy audit by a BEE-empanelled auditor and does not qualify for the TN PEACE audit subsidy unless delivered with one. All retrofit costs and savings are planning assumptions with no vendor quote unless replaced with confirmed bids.
        </p>
      </section>
    </article>
  );
}
