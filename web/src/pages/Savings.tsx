import { ShieldCheck } from "lucide-react";
import { useMV } from "../api/client";
import type { MV, Reconciliation } from "../api/types";
import { Card, Metric, PageTitle, QueryView } from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import { date, humanise, num, pct, rs } from "../lib/format";
const measureLabel: Record<string, string> = {
  furnace: "Furnace practice",
  compressor: "Compressed air",
  cooling: "Cooling interlock + VFD",
  lighting: "Lighting",
};
const range = (start?: string | null, end?: string | null) =>
  start && end ? `${date(start)} – ${date(end)}` : "—";
function ReconciliationCard({
  r,
  window,
}: {
  r: Reconciliation;
  window: MV["verified_window"];
}) {
  const share =
    r.verified_share == null
      ? null
      : Math.max(0, Math.min(1, r.verified_share));
  return (
    <Card
      title="Reconciliation with the annual model"
      sub="Energy measures per month: annual engineering model vs IPMVP-verified"
      provenance={r.provenance}
      className="section-gap"
    >
      <div className="grid-two reconciliation">
        <div>
          <div className="stat-list">
            <div>
              <span>
                Modelled energy saving
                <small>Annual model, energy measures only</small>
              </span>
              <strong className="stat-pair">
                {num(r.modelled_kwh_month)} kWh
                <small>{rs(r.energy_measures_rs_month_modelled)}/month</small>
              </strong>
            </div>
            <div>
              <span>
                Verified energy saving
                <small>
                  {window?.days
                    ? `IPMVP Option C · last ${window.days} reporting days, ${range(window.start, window.end)}`
                    : "IPMVP Option C · reporting period"}
                </small>
              </span>
              <strong className="stat-pair">
                {num(r.verified_kwh_month)} kWh
                <small>{rs(r.verified_rs_month)}/month</small>
              </strong>
            </div>
          </div>
          <div className="share-bar" aria-hidden="true">
            <span style={{ width: `${(share ?? 0) * 100}%` }} />
          </div>
          <p className="small">
            Verified is {pct(r.verified_share, 0)} of the modelled kWh saving.
          </p>
        </div>
        <div>
          <h3 className="sub-heading">
            Tariff measures that kWh-based M&V cannot see
          </h3>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Measure</th>
                  <th>Modelled ₹/month</th>
                  <th>How it is verified</th>
                </tr>
              </thead>
              <tbody>
                {r.tariff_measures.map((t) => (
                  <tr key={t.measure}>
                    <td>{t.measure}</td>
                    <td>{rs(t.rs_month_modelled, false)}</td>
                    <td className="wrap-cell">{t.verified_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <p className="small reconciliation-note">{r.note}</p>
    </Card>
  );
}
export default function Savings() {
  const q = useMV();
  return (
    <>
      <PageTitle
        title="Savings (M&V)"
        description="IPMVP Option C verification against a production-adjusted baseline"
        provenance="simulated"
      />
      <QueryView query={q}>
        {(d) => (
          <>
            <div id="mv-verified" className="metric-grid four">
              <Metric
                label="Verified avoided energy"
                value={num(d.verified.avoided_kwh)}
                unit="kWh"
                provenance={d.provenance}
                note={`${pct(d.verified.avoided_pct)} of adjusted baseline`}
              />
              <Metric
                label="Verified avoided cost"
                value={rs(d.verified.avoided_rs)}
                provenance={d.provenance}
                note={`Reporting period ${range(d.reporting_period.start, d.reporting_period.end)}`}
              />
              <Metric
                label="Uncertainty · 90% confidence"
                value={`±${pct(d.verified.fractional_uncertainty_90)}`}
                provenance={d.provenance}
                note={`±${num(d.verified.absolute_uncertainty_kwh_90)} kWh`}
              />
              <Metric
                label="ASHRAE Guideline 14"
                value={
                  d.model.ashrae.cv_rmse_ok && d.model.ashrae.nmbe_ok
                    ? "Meets limits"
                    : "Outside limits"
                }
                provenance={d.provenance}
                note={
                  <>
                    CV(RMSE) {pct(d.model.cv_rmse)} ≤25% · NMBE{" "}
                    {pct(d.model.nmbe)} within ±10%
                    <span className="metric-aside">
                      Twin data is less noisy than a real plant; expect a wider
                      band on site (see the real-data check below).
                    </span>
                  </>
                }
              />
            </div>
            <Card
              title="Actual vs adjusted baseline"
              sub="Whole-facility daily electricity · baseline, adoption and reporting windows"
              provenance={d.provenance}
              className="section-gap"
            >
              <Plot
                data={d.series}
                yDomain={paddedDomain(
                  d.series.flatMap((r) => [r.baseline, r.actual]),
                  500,
                  1000,
                )}
                series={[
                  {
                    key: "baseline",
                    label: "Adjusted baseline",
                    color: "#898781",
                    dash: true,
                  },
                  { key: "actual", label: "Actual with UrjaLens" },
                ]}
                unit="kWh/day"
                phases
                summary="Avoided energy is the adjusted baseline minus actual energy in the reporting period. Shaded phases distinguish fitting, adoption and verification."
              />
            </Card>
            <div className="grid-two section-gap">
              <Card
                title="Cumulative avoided energy"
                sub="90% confidence interval"
                provenance={d.provenance}
              >
                <Plot
                  data={d.series
                    .filter((r) => r.phase === "reporting")
                    .map((r) => ({
                      ...r,
                      interval:
                        r.cum_lo == null || r.cum_hi == null
                          ? null
                          : [r.cum_lo, r.cum_hi],
                    }))}
                  unit="kWh"
                  series={[
                    {
                      key: "interval",
                      label: "90% uncertainty band",
                      type: "area",
                      color: "#a4cba5",
                    },
                    { key: "cum_saving", label: "Cumulative saving" },
                  ]}
                  summary="The band shows lower and upper cumulative savings at 90% confidence; it is not a guaranteed saving."
                />
              </Card>
              <Card
                title="Production and electricity"
                sub="Baseline regression against liquid tonnes"
                provenance={d.provenance}
              >
                <Plot
                  data={d.scatter
                    .map((r) => ({
                      ...r,
                      baseline: r.phase === "baseline" ? r.kwh : null,
                      adoption: r.phase === "adoption" ? r.kwh : null,
                      reporting: r.phase === "reporting" ? r.kwh : null,
                      // Fitted line on production days only (it includes the
                      // production-day term); Sundays sit at the intercept.
                      fit:
                        r.liquid_t == null ||
                        r.liquid_t <= 0 ||
                        d.model.intercept == null ||
                        d.model.coef.liquid_t == null
                          ? null
                          : d.model.intercept +
                            (d.model.coef.production_day ?? 0) +
                            d.model.coef.liquid_t * r.liquid_t,
                    }))
                    .sort((a, b) => (a.liquid_t ?? 0) - (b.liquid_t ?? 0))}
                  x="liquid_t"
                  xType="number"
                  unit="kWh/day"
                  series={[
                    {
                      key: "baseline",
                      label: "Baseline",
                      type: "scatter",
                      color: "#898781",
                    },
                    {
                      key: "adoption",
                      label: "Adoption",
                      type: "scatter",
                      color: "#b67c05",
                    },
                    { key: "reporting", label: "Reporting", type: "scatter" },
                    {
                      key: "fit",
                      label: "Baseline fit, production days",
                      color: "#52514e",
                      dash: true,
                    },
                  ]}
                  summary="X axis: liquid tonnes/day. The dashed line is the baseline model on a production day (intercept + production-day term + kWh per tonne); points below it in adoption and reporting are avoided energy."
                />
              </Card>
            </div>
            <Card
              title="By-measure attribution"
              sub="Sub-meter estimates explain the opportunity; whole-facility verification remains the headline."
              provenance={d.provenance}
              className="section-gap"
            >
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Measure</th>
                      <th>kWh/month</th>
                      <th>₹/month</th>
                      <th>Method</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.by_measure.map((r) => (
                      <tr key={r.measure}>
                        <td>
                          {measureLabel[r.measure] ?? humanise(r.measure)}
                        </td>
                        <td>{num(r.kwh_month)}</td>
                        <td>{rs(r.rs_month, false)}</td>
                        <td>{r.method}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            {d.reconciliation && (
              <ReconciliationCard
                r={d.reconciliation}
                window={d.verified_window}
              />
            )}
            <div className="grid-two section-gap">
              <Card
                title="UrjaLens Zero"
                sub="Pay from verified savings"
                provenance={d.provenance}
              >
                <div className="zero-share">
                  <div style={{ width: `${(1 - d.zero_capex.share) * 100}%` }}>
                    Plant keeps {pct(1 - d.zero_capex.share, 0)}
                  </div>
                  <span>Fee {pct(d.zero_capex.share, 0)}</span>
                </div>
                <div className="stat-list">
                  <div>
                    <span>Plant keeps each month</span>
                    <strong>{rs(d.zero_capex.plant_keeps_rs_month)}</strong>
                  </div>
                  <div>
                    <span>Share invoice each month</span>
                    <strong>{rs(d.zero_capex.invoice_rs_month)}</strong>
                  </div>
                </div>
                <p className="small">
                  No verified savings, no share invoice. Commercial terms remain
                  subject to the signed agreement.
                </p>
              </Card>
              <Card
                title="Real-data M&V check"
                provenance={d.real_data.provenance}
                action={<ShieldCheck size={18} />}
              >
                <h3>{d.real_data.dataset}</h3>
                <div className="stat-list">
                  <div>
                    <span>R²</span>
                    <strong>{num(d.real_data.r2, 3)}</strong>
                  </div>
                  <div>
                    <span>CV(RMSE) / NMBE</span>
                    <strong>
                      {pct(d.real_data.cv_rmse)} / {pct(d.real_data.nmbe)}
                    </strong>
                  </div>
                  <div>
                    <span>Daily ASHRAE fit limits</span>
                    <strong>
                      {d.real_data.ashrae.cv_rmse_ok &&
                      d.real_data.ashrae.nmbe_ok
                        ? "Met"
                        : "Not met"}
                    </strong>
                  </div>
                </div>
                <p className="small">
                  Validates the analysis method on real meter data; it does not
                  verify this simulated foundry’s savings.
                </p>
              </Card>
            </div>
          </>
        )}
      </QueryView>
    </>
  );
}
