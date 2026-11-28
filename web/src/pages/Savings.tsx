import { ShieldCheck } from "lucide-react";
import { useMV } from "../api/client";
import type { MV, Reconciliation } from "../api/types";
import {
  Card,
  Empty,
  Metric,
  PageTitle,
  QueryView,
  StackTable,
} from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import { date, humanise, num, pct, rs } from "../lib/format";
const measureLabel: Record<string, string> = {
  furnace: "Furnace practice",
  compressor: "Compressed air",
  cooling: "Cooling interlock + VFD",
  lighting: "Lighting",
};
/** D5 wording; older API builds still send the IPMVP option names. */
const methodLabel = (m: string) =>
  /option b|sub-?meter/i.test(m) ? "Sub-meter engineering estimate" : m;
const range = (start?: string | null, end?: string | null) =>
  start && end ? `${date(start)} – ${date(end)}` : "—";
function ExcludedDays({ days }: { days: NonNullable<MV["excluded_days"]> }) {
  if (!days.length) return null;
  return (
    <details className="excluded-days">
      <summary>
        {num(days.length)} day{days.length === 1 ? "" : "s"} excluded by the
        coverage gate (below 95% of minutes)
      </summary>
      <ul>
        {days.map((d) => (
          <li key={d.date}>
            <strong>{date(d.date)}</strong> · {d.reason}
          </li>
        ))}
      </ul>
    </details>
  );
}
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
      sub="Energy measures per month: annual model (TN tariff) vs the estimate on the twin"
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
                Estimated on twin
                <small>
                  {window?.days
                    ? `30-day equivalent of the last ${window.days} completed days, ${range(window.start, window.end)}`
                    : "30-day equivalent of the reporting period"}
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
            The twin estimate is {pct(r.verified_share, 0)} of the modelled kWh
            saving.
          </p>
        </div>
        <div>
          <h3 className="sub-heading">
            Tariff measures that a kWh estimate cannot see
          </h3>
          <StackTable>
            <thead>
              <tr>
                <th>Measure</th>
                <th>Modelled ₹/month</th>
                <th>How it is checked</th>
              </tr>
            </thead>
            <tbody>
              {r.tariff_measures.map((t) => (
                <tr key={t.measure}>
                  <td data-label="Measure">{t.measure}</td>
                  <td data-label="Modelled ₹/month">
                    {rs(t.rs_month_modelled, false)}
                  </td>
                  <td data-label="How it is checked" className="wrap-cell">
                    {t.verified_by}
                  </td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      </div>
      <p className="small reconciliation-note">{r.note}</p>
    </Card>
  );
}
function Cumulative({ d }: { d: MV }) {
  const w = d.verified_window;
  const rows = d.series
    .filter((r) => r.phase === "reporting")
    .map((r) => ({
      ...r,
      interval:
        r.cum_lo == null || r.cum_hi == null ? null : [r.cum_lo, r.cum_hi],
    }));
  return (
    <Card
      id="mv-verified"
      title="Cumulative avoided energy · estimated on twin"
      sub={`Reporting period ${range(w?.start ?? d.reporting_period.start, w?.end ?? d.reporting_period.end)}${w?.days ? ` · ${w.days} completed days` : ""} · 90% band`}
      provenance={d.provenance}
    >
      <Plot
        data={rows}
        unit="kWh"
        height={240}
        series={[
          {
            key: "interval",
            label: "90% uncertainty band",
            type: "area",
            color: "#a4cba5",
          },
          { key: "cum_saving", label: "Cumulative avoided energy" },
        ]}
        summary="Adjusted baseline minus actual, summed over completed reporting days. The band is the 90% regression uncertainty; it is not a guaranteed saving."
      />
    </Card>
  );
}
export default function Savings() {
  const q = useMV();
  return (
    <>
      <PageTitle
        title="Savings (M&V)"
        description="Whole-facility estimate on the digital twin against a production-adjusted baseline"
        provenance="simulated"
      />
      <QueryView query={q}>
        {(d) =>
          d.status === "insufficient_data" ? (
            <Card
              title="Not enough complete days to estimate savings"
              provenance={d.provenance}
            >
              <Empty>
                Days with less than 95% of minutes are excluded. There are not
                yet enough complete reporting days for an estimate, so no ₹
                figure is shown.
              </Empty>
              <ExcludedDays days={d.excluded_days ?? []} />
            </Card>
          ) : (
            <>
              <Cumulative d={d} />
              <div className="metric-grid four section-gap">
                <Metric
                  label="Estimated avoided energy (twin)"
                  value={num(d.verified.avoided_kwh)}
                  unit="kWh"
                  provenance={d.provenance}
                  note={
                    <>
                      ±{num(d.verified.absolute_uncertainty_kwh_90)} kWh (90%,
                      regression) · {pct(d.verified.avoided_pct)} of adjusted
                      baseline
                    </>
                  }
                />
                <Metric
                  label="Estimated value of avoided electricity"
                  value={rs(d.verified.avoided_rs)}
                  provenance={d.provenance}
                  note={`Energy charge only · ${d.verified_window?.days ? `${d.verified_window.days} completed days` : "reporting period"}`}
                />
                <Metric
                  label="Uncertainty · 90%"
                  value={`±${pct(d.verified.fractional_uncertainty_90)}`}
                  provenance={d.provenance}
                  note={`Autocorrelation-adjusted, n′ = ${num(d.model.n_effective, 1)} of ${num(d.model.n)} days`}
                />
                <Metric
                  label="Prototype daily fit criteria"
                  value={
                    d.model.ashrae.cv_rmse_ok && d.model.ashrae.nmbe_ok
                      ? "Met"
                      : "Not met"
                  }
                  provenance={d.provenance}
                  note={
                    <>
                      CV(RMSE) {pct(d.model.cv_rmse)} (limit ≤
                      {pct(d.model.ashrae.limits.cv_rmse, 0)}) · NMBE{" "}
                      {pct(d.model.nmbe)} (limit ±
                      {pct(d.model.ashrae.limits.nmbe, 0)})
                      <span className="metric-aside">
                        Twin data is less noisy than a real plant. The real
                        Korean meter data does not meet these criteria (see
                        below).
                      </span>
                    </>
                  }
                />
              </div>
              {d.excluded_days?.length ? (
                <ExcludedDays days={d.excluded_days} />
              ) : null}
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
                  summary="Avoided energy is the adjusted baseline minus actual energy in the reporting period. Shaded phases distinguish fitting, adoption and reporting."
                />
              </Card>
              <div className="grid-two section-gap">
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
                    summary="X axis: liquid tonnes/day. The dashed line is the baseline model on a production day (intercept + production-day term + kWh per tonne)."
                  />
                </Card>
                <Card
                  title="By-measure attribution"
                  sub="Sub-meter engineering estimates explain the result; they are not separate savings."
                  provenance={d.provenance}
                >
                  <StackTable>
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
                          <td data-label="Measure">
                            {measureLabel[r.measure] ?? humanise(r.measure)}
                          </td>
                          <td data-label="kWh/month">{num(r.kwh_month)}</td>
                          <td data-label="₹/month">
                            {rs(r.rs_month, false)}
                          </td>
                          <td data-label="Method" className="wrap-cell">
                            {methodLabel(r.method)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </StackTable>
                </Card>
              </div>
              {d.reconciliation && (
                <ReconciliationCard
                  r={d.reconciliation}
                  window={d.verified_window}
                />
              )}
              <div className="grid-two section-gap">
                <Card
                  title="UrjaLens Zero"
                  sub="Pay from estimated savings · illustrative terms"
                  provenance={d.provenance}
                >
                  <div className="zero-share">
                    <div
                      style={{ width: `${(1 - d.zero_capex.share) * 100}%` }}
                    >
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
                    Energy-only basis. On a real site the share would be
                    invoiced against an agreed M&V plan; terms are subject to a
                    signed agreement.
                  </p>
                </Card>
                <Card
                  title="Real-data fit check"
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
                      <span>Prototype daily fit criteria</span>
                      <strong>
                        {d.real_data.ashrae.cv_rmse_ok &&
                        d.real_data.ashrae.nmbe_ok
                          ? "Met"
                          : "Not met"}
                      </strong>
                    </div>
                  </div>
                  <p className="small">
                    Tests the method on real meter data with no heat log; it
                    does not verify this simulated foundry’s savings.
                  </p>
                </Card>
              </div>
            </>
          )
        }
      </QueryView>
    </>
  );
}
