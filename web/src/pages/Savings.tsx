import { ShieldCheck } from "lucide-react";
import { useMV } from "../api/client";
import { Card, Metric, PageTitle, QueryView } from "../components/ui";
import { Plot } from "../components/charts";
import { num, pct, rs } from "../lib/format";
export default function Savings() {
  const q = useMV();
  return (
    <>
      <PageTitle
        title="Savings you can stand behind."
        description="IPMVP verification adjusts the baseline for production, grade and operating conditions."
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
                note={`${d.reporting_period.start} – ${d.reporting_period.end}`}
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
                note={`CV(RMSE) ${pct(d.model.cv_rmse)} ≤25% · NMBE ${pct(d.model.nmbe)} within ±10%`}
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
                      fit:
                        r.liquid_t == null ||
                        d.model.intercept == null ||
                        d.model.coef.liquid_t == null
                          ? null
                          : d.model.intercept +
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
                      label: "Liquid-tonnes term + intercept",
                      color: "#52514e",
                      dash: true,
                    },
                  ]}
                  summary="X axis: liquid tonnes/day. Regression slice holds other feature contributions at zero; the full adjusted baseline is shown above."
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
                        <td>{r.measure}</td>
                        <td>{num(r.kwh_month)}</td>
                        <td>{rs(r.rs_month, false)}</td>
                        <td>{r.method}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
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
