import { useImpact } from "../api/client";
import { Card, Metric, PageTitle, QueryView } from "../components/ui";
import { Plot } from "../components/charts";
import { num, pct, rs } from "../lib/format";
export default function Impact() {
  const q = useImpact();
  return (
    <>
      <PageTitle
        title="The upside, with the uncertainty."
        description="Annual engineering scenarios, Monte Carlo sensitivity and the scale of a repeatable retrofit."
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
          const max = Math.max(
            ...d.tornado.map((t) => t.saving_high_rs ?? 0),
            1,
          );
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
                      note="Annual bill saving · Monte Carlo"
                    />
                  ),
                )}
                <Metric
                  label="Payback under 12 months"
                  value={pct(m.prob_payback_under_12_months)}
                  note={`${num(m.draws)} seeded Monte Carlo draws`}
                />
              </div>
              <div className="grid-two section-gap">
                <Card
                  title="Annual savings distribution"
                  sub="Joint uncertainty across technical performance and sustained adoption"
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
                    unit="Draws"
                    series={[
                      { key: "count", label: "Simulation draws", type: "bar" },
                    ]}
                    markers={values.flatMap((v, i) =>
                      v == null
                        ? []
                        : [
                            {
                              value: v / 1e5,
                              label: `P${[10, 50, 90][i]}`,
                              color: i === 1 ? "#0b5e0b" : "#898781",
                            },
                          ],
                    )}
                    summary="X axis: annual bill saving in ₹ lakh. P10 is the lower saving outcome; P90 is the upper saving outcome."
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
                title="Round-1 scenarios, reproduced"
                sub="Fixed engineering model · distinct from the live twin and probabilistic outcomes above"
                provenance={d.provenance}
                className="section-gap"
              >
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Scenario</th>
                        <th>Bill saving / year</th>
                        <th>Bill reduction</th>
                        <th>Context</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Base case</td>
                        <td>{rs(d.round1.summary.bill_saved_rs)}</td>
                        <td>{pct(d.round1.summary.bill_saved_pct)}</td>
                        <td>
                          {num(d.round1.baseline.sec_site_kwh_per_t_good)} →{" "}
                          {num(d.round1.urjalens.sec_site_kwh_per_t_good)} kWh/t
                          good
                        </td>
                      </tr>
                      <tr>
                        <td>Conservative</td>
                        <td>{rs(d.round1.conservative.bill_saved_rs)}</td>
                        <td>{pct(d.round1.conservative.bill_saved_pct)}</td>
                        <td>Lower implementation performance</td>
                      </tr>
                      {d.round1.tod_sensitivity.map((t, i) => (
                        <tr key={i}>
                          <td>ToD sensitivity</td>
                          <td>{rs(t.saving_rs)}</td>
                          <td>{pct(t.saving_pct)}</td>
                          <td>
                            Solar ×{num(t.solar_mult, 2)} · peak ×
                            {num(t.peak_mult, 2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card
                title="Where the annual saving comes from"
                sub="Sequential attribution in the annual model"
                provenance={d.provenance}
                className="section-gap"
              >
                <div className="measure-bars">
                  {d.round1.measures.map((r) => (
                    <div key={r.measure}>
                      <span>{r.measure}</span>
                      <div>
                        <i
                          style={{
                            width: `${Math.max(0, ((r.rs_saved ?? 0) / Math.max(...d.round1.measures.map((v) => v.rs_saved ?? 0), 1)) * 100)}%`,
                          }}
                        />
                      </div>
                      <strong>{rs(r.rs_saved)}</strong>
                    </div>
                  ))}
                </div>
              </Card>
              <Card
                title={`${num(d.scale.plants)} plants, one repeatable intervention`}
                sub="Linear replication of identical plants, not a fleet forecast"
                provenance={d.provenance}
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
