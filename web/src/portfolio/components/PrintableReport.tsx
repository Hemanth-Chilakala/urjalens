import { Printer } from "lucide-react";
import { num, rs } from "../../lib/format";
import {
  HEALTH_MIN_MONTHS,
  filterActionsForRecognition,
  formatMonthShort,
} from "../math";
import type {
  EquipmentTrendResult,
  MonthlyEvaluation,
  PortfolioBenchmark,
  Site,
  TeamAction,
} from "../types";
import { EnergySankey } from "./EnergySankey";

export function PrintableReport({
  month,
  evaluations,
  benchmark,
  selectedEvaluation,
  trends,
  actions,
  sites,
  hasDemoData,
  hasLocalData,
  onPrint,
}: {
  month: string;
  evaluations: MonthlyEvaluation[];
  benchmark: PortfolioBenchmark;
  selectedEvaluation: MonthlyEvaluation | null;
  trends: EquipmentTrendResult[];
  actions: TeamAction[];
  sites: Site[];
  hasDemoData: boolean;
  hasLocalData: boolean;
  onPrint: () => void;
}) {
  const { pool: rankedActions } = filterActionsForRecognition(actions, sites);
  const verifiedThisMonth = rankedActions.filter(
    (a) =>
      a.month === month &&
      a.status === "verified" &&
      a.verificationEvidence.trim().length > 0 &&
      a.verifierName.trim().length > 0,
  );
  const flaggedHealth = trends.filter(
    (t) =>
      t.status === "warning" ||
      t.status === "watch" ||
      t.status === "insufficient_data",
  );

  const originLabel =
    hasDemoData && hasLocalData
      ? "Mixed: Fictional demo + local browser entries"
      : hasDemoData
        ? "Fictional simulated demo data (not real plant measurements)"
        : "Local browser data entries (unverified)";

  return (
    <div className="pf-stack">
      <div className="pf-toolbar pf-no-print">
        <p style={{ fontSize: 12, color: "#4d564f" }}>
          Print-ready A4/Letter layout for {formatMonthShort(month)}. Use your
          browser’s “Save as PDF” destination to archive or share.
        </p>
        <button type="button" className="primary" onClick={onPrint}>
          <Printer size={15} /> Print monthly report
        </button>
      </div>

      <article className="pf-report-sheet" aria-label={`Monthly portfolio report for ${formatMonthShort(month)}`}>
        <header className="pf-report-header">
          <div>
            <h2>UrjaLens · Owner Portfolio Monthly Report</h2>
            <p>
              Reporting period: <strong>{formatMonthShort(month)}</strong> ·{" "}
              {evaluations.length}{" "}
              {evaluations.length === 1 ? "site" : "sites"} reported (
              {benchmark.comparableCount} comparable, {benchmark.excludedCount}{" "}
              excluded by QA)
            </p>
          </div>
          <div className="pf-report-meta">
            <div>
              <strong>Data status:</strong> {originLabel}
            </div>
            <div>Generated locally · {new Date().toISOString().slice(0, 10)}</div>
            <div>No server upload · no external audit sign-off</div>
          </div>
        </header>

        <section className="pf-report-section">
          <h3>1. Portfolio summary ({formatMonthShort(month)})</h3>
          <dl className="pf-balance-summary" style={{ marginBottom: 0 }}>
            <div className="pf-mini-stat">
              <dt>Weighted comparable SEC</dt>
              <dd>
                {benchmark.weightedSecComparable !== null
                  ? `${num(benchmark.weightedSecComparable, 0)} kWh/good t`
                  : "—"}
              </dd>
            </div>
            <div className="pf-mini-stat">
              <dt>Total supply energy (all sites)</dt>
              <dd>{num(benchmark.totalSupplyKwhAll)} kWh</dd>
            </div>
            <div className="pf-mini-stat">
              <dt>Good castings (all sites)</dt>
              <dd>{num(benchmark.totalGoodTonnesAll, 1)} t</dd>
            </div>
            <div className="pf-mini-stat">
              <dt>Reported bills ({benchmark.sitesWithBillCount}/{evaluations.length})</dt>
              <dd>
                {benchmark.sitesWithBillCount > 0
                  ? rs(benchmark.totalBillRsReported, true)
                  : "—"}
              </dd>
            </div>
          </dl>
        </section>

        <section className="pf-report-section">
          <h3>2. Site comparison &amp; QA gate (comparable kWh / good tonne)</h3>
          {benchmark.localEntriesOnly && benchmark.fictionalExcludedCount > 0 && (
            <p className="pf-cell-sub" style={{ marginBottom: 8, fontSize: 12 }}>
              Note: {benchmark.fictionalExcludedCount} fictional demo{" "}
              {benchmark.fictionalExcludedCount === 1 ? "site is" : "sites are"}{" "}
              excluded from benchmark averages, rankings, and portfolio totals
              because local entries are present.
            </p>
          )}
          {benchmark.comparabilityCautions.length > 0 && (
            <div className="pf-caution-box" style={{ marginBottom: 10 }}>
              <strong>Comparability cautions:</strong>{" "}
              {benchmark.comparabilityCautions
                .map((c) => `${c.label} (${c.values.join(" vs ")})`)
                .join(" · ")}
              . Cross-site SEC rankings are directional only.
            </div>
          )}
          <div className="pf-table-wrap">
            <table className="pf-table">
              <thead>
                <tr>
                  <th>Site &amp; furnace</th>
                  <th className="num">Supply kWh</th>
                  <th className="num">Good t</th>
                  <th className="num">kWh/good t</th>
                  <th className="num">Yield</th>
                  <th className="num">Balance closure</th>
                  <th className="num">PF</th>
                  <th>QA / Benchmark status</th>
                </tr>
              </thead>
              <tbody>
                {evaluations.map((ev) => {
                  const fictionalExcluded =
                    benchmark.localEntriesOnly &&
                    (ev.site.origin === "fictional_demo" ||
                      ev.record.origin === "fictional_demo");
                  return (
                    <tr
                      key={ev.record.id}
                      className={
                        fictionalExcluded
                          ? "pf-row-fictional"
                          : ev.comparability === "not_comparable"
                            ? "pf-row-excluded"
                            : undefined
                      }
                    >
                      <td>
                        <strong>{ev.site.name}</strong>
                        <span className="pf-cell-sub">
                          {ev.site.metalGrade} · {ev.site.furnaceType}
                        </span>
                      </td>
                      <td className="num">{num(ev.balance.totalSupplyKwh)}</td>
                      <td className="num">{num(ev.record.goodTonnes, 1)}</td>
                      <td className="num">
                        <strong>
                          {ev.kwhPerGoodTonne !== null
                            ? num(ev.kwhPerGoodTonne, 0)
                            : "—"}
                        </strong>
                      </td>
                      <td className="num">
                        {ev.yieldPct !== null ? `${num(ev.yieldPct, 1)}%` : "—"}
                      </td>
                      <td className="num">
                        {ev.balance.closurePct !== null
                          ? `${num(ev.balance.closurePct, 1)}%`
                          : "—"}
                      </td>
                      <td className="num">
                        {ev.record.powerFactor !== null
                          ? num(ev.record.powerFactor, 2)
                          : "—"}
                      </td>
                      <td>
                        {fictionalExcluded
                          ? "Excluded (fictional demo; local entries present)"
                          : ev.comparability === "not_comparable"
                            ? `Excluded: ${ev.exclusionReasons[0] ?? "QA fail"}`
                            : ev.comparability === "comparable_with_caveats"
                              ? `Included (${ev.qaWarnCount} warning${ev.qaWarnCount === 1 ? "" : "s"})`
                              : "Included (all QA passed)"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {selectedEvaluation && (
          <section className="pf-report-section">
            <h3>
              3. Energy flow snapshot — {selectedEvaluation.site.name} (
              {formatMonthShort(month)})
            </h3>
            <EnergySankey
              balance={selectedEvaluation.balance}
              title={selectedEvaluation.site.name}
              compact
            />
          </section>
        )}

        <section className="pf-report-section">
          <h3>
            4. Equipment health trend watch &amp; insufficient-data gates
          </h3>
          {flaggedHealth.length === 0 ? (
            <p style={{ fontSize: 12, color: "#545a55" }}>
              No watch, warning, or insufficient-data flags across tracked
              equipment series.
            </p>
          ) : (
            <div className="pf-table-wrap">
              <table className="pf-table">
                <thead>
                  <tr>
                    <th>Site &amp; asset</th>
                    <th>Metric</th>
                    <th>Status</th>
                    <th>Basis / gate note</th>
                  </tr>
                </thead>
                <tbody>
                  {flaggedHealth.map((t) => (
                    <tr key={t.key}>
                      <td>
                        <strong>{t.assetName}</strong>
                        <span className="pf-cell-sub">{t.siteName}</span>
                      </td>
                      <td>{t.metricLabel}</td>
                      <td>
                        <span className={`pf-badge ${t.status}`}>
                          {t.status.replace("_", " ")}
                        </span>
                      </td>
                      <td>{t.reasons[0]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="pf-cell-sub" style={{ marginTop: 8 }}>
            Method: rule-based OLS monthly slope + threshold check requiring ≥{" "}
            {HEALTH_MIN_MONTHS} monthly readings. Not predictive maintenance or
            failure-date forecasting.
          </p>
        </section>

        <section className="pf-report-section">
          <h3>
            5. Verified team actions ({formatMonthShort(month)})
          </h3>
          {verifiedThisMonth.length === 0 ? (
            <p style={{ fontSize: 12, color: "#545a55" }}>
              No actions with complete evidence and second-person verification
              recorded for {formatMonthShort(month)}.
            </p>
          ) : (
            <div className="pf-table-wrap">
              <table className="pf-table">
                <thead>
                  <tr>
                    <th>Team</th>
                    <th>Action</th>
                    <th>Evidence &amp; verifier</th>
                    <th>Attribution</th>
                  </tr>
                </thead>
                <tbody>
                  {verifiedThisMonth.map((a) => (
                    <tr key={a.id}>
                      <td>{a.teamOrRole}</td>
                      <td>{a.title}</td>
                      <td>
                        {a.verificationEvidence} (by {a.verifierName})
                      </td>
                      <td>{a.attributionStatus.replace("_", " ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <footer className="pf-report-footer">
          <strong>Methodology &amp; limitations:</strong> Comparable kWh/good
          tonne uses total plant supply (grid + solar self-consumed + DG) divided
          by good casting tonnes; sites failing critical QA (such as feeder
          balance residual &gt; 5% or over-metering &gt; 1%) are excluded from
          benchmark averages. Estimated CO₂e uses assumed grid factors (default
          0.716 kg CO₂/kWh) and 0.85 kg CO₂e/kWh DG backup and is not a verified
          CBAM report. Equipment trends screen monthly aggregates only and do
          not diagnose root cause or predict failure dates. Team recognition
          counts evidence-verified operational actions only and does not claim
          unadjusted causal kWh or ₹ savings.
        </footer>
      </article>
    </div>
  );
}
