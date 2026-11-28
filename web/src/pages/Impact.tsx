import { useImpact } from "../api/client";
import type { Impact as ImpactData } from "../api/types";
import {
  Card,
  Metric,
  PageTitle,
  ProvenanceTag,
  QueryView,
  StackTable,
} from "../components/ui";
import { Plot } from "../components/charts";
import { num, pct, rs } from "../lib/format";
/** Scenarios from the API, or the Round-1 summary for older builds. */
function scenarios(d: ImpactData) {
  if (d.scenarios?.length) {
    const order = (k: string) => (k === "tn_ht" ? 0 : k === "round1" ? 1 : 2);
    return [...d.scenarios].sort((a, b) => order(a.key) - order(b.key));
  }
  return [
    {
      key: "round1",
      label: "Round-1 illustrative tariff (legacy, reproducible)",
      bill_rs: d.round1.baseline.total_cost_rs,
      bill_saved_rs: d.round1.summary.bill_saved_rs,
      bill_saved_pct: d.round1.summary.bill_saved_pct,
      kwh_saved: d.round1.summary.kwh_saved,
      t_co2_saved: d.round1.summary.t_co2_saved,
      payback_months: d.round1.summary.payback_months_all_capex,
      provenance: d.provenance,
    },
  ];
}
export default function Impact() {
  const q = useImpact();
  return (
    <>
      <PageTitle
        title="Impact"
        description="Annual savings under the TN tariff, the assumed-draw range, sensitivity and a cluster scale-up"
        provenance="modelled"
      />
      <QueryView query={q}>
        {(d) => {
          const m = d.monte_carlo;
          const values = [
            m.bill_saved_rs.p10,
            m.bill_saved_rs.p50,
            m.bill_saved_rs.p90,
          ];
          const drawsLabel =
            m.label ?? `${num(m.draws)} of ${num(m.draws)} assumed draws`;
          const max = Math.max(
            ...d.tornado.map((t) => t.saving_high_rs ?? 0),
            1,
          );
          const measures = d.scenarios_measures?.tn_ht ?? d.round1.measures;
          const measuresTn = !!d.scenarios_measures?.tn_ht;
          const ladderMax = Math.max(
            ...(d.ladder ?? []).map((r) => r.high_rs_yr ?? r.value_rs_yr ?? 0),
            1,
          );
          // P10 label left of its line, P90 right, P50 above: no collisions.
          const anchors = ["end", "middle", "start"] as const;
          return (
            <>
              <div className="metric-grid four">
                {["P10 · downside", "P50 · central", "P90 · upside"].map(
                  (l, i) => (
                    <Metric
                      key={l}
                      label={l}
                      value={rs(values[i])}
                      unit="/year"
                      note={`Annual bill saving · ${drawsLabel}`}
                    />
                  ),
                )}
                <Metric
                  label="Share of assumed draws with payback < 12 months"
                  value={pct(m.prob_payback_under_12_months)}
                  note="Conditional on the assumed input ranges; not a guarantee"
                />
              </div>
              {d.ladder?.length ? (
                <Card
                  title="Savings ladder"
                  sub="Each figure answers a different question; they are not added together"
                  provenance={d.provenance}
                  className="section-gap"
                >
                  <ol className="ladder">
                    {d.ladder.map((r) => (
                      <li key={r.key}>
                        <div className="ladder-head">
                          <strong>{r.label}</strong>
                          <ProvenanceTag value={r.provenance} />
                        </div>
                        <div className="ladder-value">
                          {rs(r.value_rs_yr)}
                          <small>/year</small>
                          {r.low_rs_yr != null && r.high_rs_yr != null && (
                            <small className="ladder-range">
                              {rs(r.low_rs_yr)} – {rs(r.high_rs_yr)}
                            </small>
                          )}
                        </div>
                        <div className="ladder-track" aria-hidden="true">
                          {r.low_rs_yr != null && r.high_rs_yr != null && (
                            <i
                              className="range"
                              style={{
                                left: `${(r.low_rs_yr / ladderMax) * 100}%`,
                                width: `${((r.high_rs_yr - r.low_rs_yr) / ladderMax) * 100}%`,
                              }}
                            />
                          )}
                          <i
                            className="point"
                            style={{
                              left: `${((r.value_rs_yr ?? 0) / ladderMax) * 100}%`,
                            }}
                          />
                        </div>
                        <p>{r.basis}</p>
                      </li>
                    ))}
                  </ol>
                </Card>
              ) : null}
              <div className="grid-two section-gap">
                <Card
                  title="Annual savings distribution"
                  sub={`TN scenario · ${drawsLabel}`}
                  provenance={d.provenance}
                >
                  <Plot
                    data={m.histogram.counts.map((count, i) => ({
                      saving_lakh:
                        (m.histogram.bin_edges[i] +
                          m.histogram.bin_edges[i + 1]) /
                        2 /
                        1e5,
                      count,
                    }))}
                    x="saving_lakh"
                    xType="number"
                    xDomain={
                      m.histogram.bin_edges.length > 1
                        ? [
                            Math.floor(m.histogram.bin_edges[0] / 1e5),
                            Math.ceil(m.histogram.bin_edges.at(-1)! / 1e5),
                          ]
                        : undefined
                    }
                    unit="Draws"
                    series={[
                      { key: "count", label: "Assumed draws", type: "bar" },
                    ]}
                    markers={values.flatMap((v, i) =>
                      v == null
                        ? []
                        : [
                            {
                              value: v / 1e5,
                              label: `P${[10, 50, 90][i]}`,
                              color: i === 1 ? "#0b5e0b" : "#6b6a64",
                              anchor: anchors[i],
                              row: i === 1 ? 0 : 1,
                            },
                          ],
                    )}
                    summary="X axis: annual bill saving in ₹ lakh. P10 is the lower outcome and P90 the upper outcome across the assumed input ranges."
                  />
                </Card>
                <Card
                  title="What moves the result?"
                  sub="One input at a time · low-to-high annual bill saving"
                  provenance={d.provenance}
                >
                  <div className="tornado">
                    {d.tornado.map((t) => (
                      <div key={t.param}>
                        <div className="tornado-label">
                          <span>{t.label}</span>
                          <small>
                            {rs(t.saving_low_rs)} – {rs(t.saving_high_rs)}
                          </small>
                        </div>
                        <div className="tornado-track">
                          <span
                            style={{
                              left: `${(Math.min(t.saving_low_rs ?? 0, t.saving_high_rs ?? 0) / max) * 100}%`,
                              width: `${(Math.abs((t.saving_high_rs ?? 0) - (t.saving_low_rs ?? 0)) / max) * 100}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="small">
                    Ranges isolate each assumption; they are not a joint
                    confidence interval.
                  </p>
                </Card>
              </div>
              <Card
                title="Scenarios"
                sub="TN HT tariff is the primary case; Round-1 is kept so its numbers stay reproducible"
                provenance={d.provenance}
                className="section-gap"
              >
                <StackTable>
                  <thead>
                    <tr>
                      <th>Scenario</th>
                      <th>Bill saving / year</th>
                      <th>Bill reduction</th>
                      <th>kWh saved</th>
                      <th>t CO₂ saved</th>
                      <th>Payback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scenarios(d).map((s) => (
                      <tr key={s.key} className={s.key === "tn_ht" ? "primary-row" : undefined}>
                        <td data-label="Scenario" className="wrap-cell">
                          {s.label}
                        </td>
                        <td data-label="Bill saving / year">
                          {rs(s.bill_saved_rs)}
                        </td>
                        <td data-label="Bill reduction">
                          {pct(s.bill_saved_pct)}
                        </td>
                        <td data-label="kWh saved">{num(s.kwh_saved)}</td>
                        <td data-label="t CO₂ saved">{num(s.t_co2_saved)}</td>
                        <td data-label="Payback">
                          {num(s.payback_months, 1)} months
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </StackTable>
                <details className="round1-details">
                  <summary>Round-1 detail (legacy)</summary>
                  <StackTable>
                    <thead>
                      <tr>
                        <th>Case</th>
                        <th>Bill saving / year</th>
                        <th>Bill reduction</th>
                        <th>Context</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td data-label="Case">Base case</td>
                        <td data-label="Bill saving / year">
                          {rs(d.round1.summary.bill_saved_rs)}
                        </td>
                        <td data-label="Bill reduction">
                          {pct(d.round1.summary.bill_saved_pct)}
                        </td>
                        <td data-label="Context">
                          {num(d.round1.baseline.sec_site_kwh_per_t_good)} →{" "}
                          {num(d.round1.urjalens.sec_site_kwh_per_t_good)} kWh/t
                          good
                        </td>
                      </tr>
                      <tr>
                        <td data-label="Case">Conservative</td>
                        <td data-label="Bill saving / year">
                          {rs(d.round1.conservative.bill_saved_rs)}
                        </td>
                        <td data-label="Bill reduction">
                          {pct(d.round1.conservative.bill_saved_pct)}
                        </td>
                        <td data-label="Context">
                          Lower implementation performance
                        </td>
                      </tr>
                      {d.round1.tod_sensitivity.map((t, i) => (
                        <tr key={i}>
                          <td data-label="Case">ToD sensitivity</td>
                          <td data-label="Bill saving / year">
                            {rs(t.saving_rs)}
                          </td>
                          <td data-label="Bill reduction">
                            {pct(t.saving_pct)}
                          </td>
                          <td data-label="Context">
                            Solar ×{num(t.solar_mult, 2)} · peak ×
                            {num(t.peak_mult, 2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </StackTable>
                </details>
              </Card>
              <Card
                title="Where the annual saving comes from"
                sub={`Sequential attribution in the annual model · ${measuresTn ? "TN HT scenario" : "Round-1 scenario"}`}
                provenance={d.provenance}
                className="section-gap"
              >
                <div className="measure-bars">
                  {measures.map((r) => (
                    <div key={r.measure}>
                      <span>{r.measure}</span>
                      <div>
                        <i
                          style={{
                            width: `${Math.max(0, ((r.rs_saved ?? 0) / Math.max(...measures.map((v) => v.rs_saved ?? 0), 1)) * 100)}%`,
                          }}
                        />
                      </div>
                      <strong>
                        {(r.rs_saved ?? 0) > 0 ? rs(r.rs_saved) : "₹0"}
                      </strong>
                    </div>
                  ))}
                </div>
              </Card>
              <Card
                title={`${num(d.scale.plants)} plants${d.scale.avg_plant_gwh != null ? ` × ${num(d.scale.avg_plant_gwh, 1)} GWh/yr average plant` : ""}`}
                sub={
                  d.scale.method ??
                  "Linear replication of identical plants, not a fleet forecast"
                }
                provenance={d.scale.provenance ?? d.provenance}
                className="section-gap scale-card"
              >
                <div className="scale-grid">
                  <div>
                    <strong>{num(d.scale.gwh_yr)}</strong>
                    <span>GWh avoided / year</span>
                  </div>
                  <div>
                    <strong>{num(d.scale.t_co2_yr)}</strong>
                    <span>t CO₂ avoided / year</span>
                  </div>
                  <div>
                    <strong>₹{num(d.scale.rs_crore_yr)}</strong>
                    <span>crore saved / year</span>
                  </div>
                </div>
                <p className="small">
                  Conservative scale: {num(d.scale.conservative.gwh_yr)} GWh ·{" "}
                  {num(d.scale.conservative.t_co2_yr)} t CO₂ · ₹
                  {num(d.scale.conservative.rs_crore_yr)} crore/year.
                </p>
              </Card>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
