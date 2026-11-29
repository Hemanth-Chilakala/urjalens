import { useImpact } from "../api/client";
import type { Impact as ImpactData, Kit } from "../api/types";
import {
  Card,
  Metric,
  PageTitle,
  ProvenanceTag,
  QueryView,
  StackTable,
} from "../components/ui";
import { Plot } from "../components/charts";
import { months, num, pct, rs, uiText } from "../lib/format";
const PLANNING = "planning assumption, no quote";
function KitTable({ kit }: { kit: Kit }) {
  return (
    <section>
      <h3 className="sub-heading">
        {kit.label} · {rs(kit.mrp_rs, false)} MRP
      </h3>
      <StackTable className="compact-stack">
        <thead>
          <tr>
            <th>Schneider item</th>
            <th>Ref</th>
            <th>Qty</th>
            <th>Line MRP</th>
          </tr>
        </thead>
        <tbody>
          {kit.components.map((c) => (
            <tr key={c.key}>
              <td data-label="Item">{c.item}</td>
              <td data-label="Ref">{c.ref}</td>
              <td data-label="Qty">{num(c.qty)}</td>
              <td data-label="Line MRP">{rs(c.line_mrp_rs, false)}</td>
            </tr>
          ))}
          <tr className="primary-row">
            <td data-label="Item">Installed planning figure</td>
            <td data-label="Ref">—</td>
            <td data-label="Qty">—</td>
            <td data-label="Line MRP">
              {rs(kit.installed_planning_rs)}{" "}
              <small>
                range {rs(kit.installed_range_rs[0])}–{rs(kit.installed_range_rs[1])}
              </small>
            </td>
          </tr>
        </tbody>
      </StackTable>
      <p className="small">Installation, cabling and commissioning: {uiText(kit.installed_label)}.</p>
    </section>
  );
}
function Capex({ d }: { d: ImpactData }) {
  const c = d.capex;
  return (
    <Card
      title="Assumed capex"
      sub={uiText(c.price_list)}
      provenance="assumption"
      className="section-gap"
    >
      <div className="grid-two">
        <KitTable kit={c.kits.full} />
        <KitTable kit={c.kits.starter} />
      </div>
      <div className="grid-two section-gap">
        <section>
          <h3 className="sub-heading">
            Savings bundle · {rs(c.savings_bundle_rs)} · earns the TN savings
          </h3>
          <StackTable className="compact-stack">
            <thead>
              <tr>
                <th>Item</th>
                <th>₹</th>
                <th>Basis</th>
              </tr>
            </thead>
            <tbody>
              {c.savings_bundle.map((x) => (
                <tr key={x.item}>
                  <td data-label="Item">
                    {x.item}
                    {x.measure && <small className="cell-sub">{x.measure}</small>}
                  </td>
                  <td data-label="₹">{rs(x.rs)}</td>
                  <td data-label="Basis">{uiText(x.label || PLANNING)}</td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </section>
        <section>
          <h3 className="sub-heading">
            Compliance items · {rs(c.compliance_rs)} · not credited to TN savings
          </h3>
          <StackTable className="compact-stack">
            <thead>
              <tr>
                <th>Item</th>
                <th>₹</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {c.compliance_items.map((x) => (
                <tr key={x.item}>
                  <td data-label="Item">{x.item}</td>
                  <td data-label="₹">{rs(x.rs)}</td>
                  <td data-label="Note" className="wrap-cell">
                    {uiText(x.note)} · {x.credited_to_tn_savings ? "credited" : "not credited to TN savings"} ·{" "}
                    {uiText(x.label || PLANNING)}
                  </td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </section>
      </div>
      <p className="small">
        Totals: kit + savings bundle {rs(c.payback_basis.savings_bundle_plus_full_kit_rs)} ·
        all-in {rs(c.payback_basis.all_in_rs)}. Schneider lines are MRP (an
        invoice may not exceed MRP); every non-Schneider line is a planning
        assumption with no quote. GST applies to the non-Schneider lines.
      </p>
    </Card>
  );
}
export default function Impact() {
  const q = useImpact();
  return (
    <>
      <PageTitle
        title="Impact"
        description="Annual savings under the TN tariff, assumed capex and payback, the downside, and a cluster scenario"
        provenance="modelled"
      />
      <QueryView query={q}>
        {(d) => {
          const tn = d.scenarios.find((s) => s.key === "tn_ht");
          const legacy = d.scenarios.find((s) => s.key === "round1");
          const sum = d.tn.summary;
          const cons = d.tn.conservative;
          const m = d.monte_carlo;
          const values = [m.bill_saved_rs.p10, m.bill_saved_rs.p50, m.bill_saved_rs.p90];
          const max = Math.max(...d.tornado.map((t) => t.saving_high_rs ?? 0), 1);
          const measures = d.scenarios_measures.tn_ht ?? d.measures;
          // The legacy Round-1 rung is shown only as the labelled history row.
          const ladder = d.ladder.filter((r) => r.key !== "round1_modelled");
          const ladderMax = Math.max(...ladder.map((r) => r.high_rs_yr ?? r.value_rs_yr ?? 0), 1);
          const anchors = ["end", "middle", "start"] as const;
          const cd = d.owner_options?.contract_demand;
          const gt = d.owner_options?.green_tariff;
          return (
            <>
              <section className="card impact-hero">
                <div className="impact-hero-main">
                  <span className="eyebrow">
                    TN model · {uiText(d.tn.tariff)}
                  </span>
                  <div className="hero-value">
                    {rs(sum.bill_saved_rs)}
                    <span>/year · {pct(sum.bill_saved_pct)} of the bill</span>
                  </div>
                  <p>
                    {num(sum.kwh_saved)} kWh and {num(sum.t_co2_saved)} t CO₂ a
                    year on the modelled annual plant, full sustained adoption.
                  </p>
                  <ProvenanceTag value="modelled" />
                </div>
                <dl className="impact-hero-facts">
                  <div className="headline">
                    <dt>Payback, all-in (headline)</dt>
                    <dd>{months(d.paybacks.all_in_months)}</dd>
                    <small>{rs(d.capex.payback_basis.all_in_rs)} incl. compliance items</small>
                  </div>
                  <div>
                    <dt>Payback, kit + savings bundle</dt>
                    <dd>{months(d.paybacks.savings_bundle_months)}</dd>
                    <small>{rs(d.capex.payback_basis.savings_bundle_plus_full_kit_rs)}</small>
                  </div>
                  <div>
                    <dt>Downside (conservative)</dt>
                    <dd>{rs(cons.bill_saved_rs)}/yr</dd>
                    <small>
                      {pct(cons.bill_saved_pct)} · payback {months(d.paybacks.conservative_all_in_months)} all-in
                    </small>
                  </div>
                </dl>
              </section>
              <Capex d={d} />
              <Card
                title="Savings ladder"
                sub="Each figure answers a different question; they are not added together"
                provenance={d.provenance}
                className="section-gap"
              >
                <ol className="ladder">
                  {ladder.map((r) => {
                    const lo = r.low_rs_yr;
                    const hi = r.high_rs_yr ?? r.value_rs_yr;
                    return (
                      <li key={r.key}>
                        <div className="ladder-head">
                          <strong>{uiText(r.label)}</strong>
                          <ProvenanceTag value={r.provenance} />
                        </div>
                        <div className="ladder-value">
                          {rs(r.value_rs_yr)}
                          <small>/year</small>
                          {lo != null && (
                            <small className="ladder-range">
                              {r.high_rs_yr != null
                                ? `${rs(lo)} – ${rs(r.high_rs_yr)}`
                                : `conservative low ${rs(lo)}`}
                            </small>
                          )}
                        </div>
                        <div className="ladder-track" aria-hidden="true">
                          {lo != null && hi != null && (
                            <i
                              className="range"
                              style={{
                                left: `${(lo / ladderMax) * 100}%`,
                                width: `${((hi - lo) / ladderMax) * 100}%`,
                              }}
                            />
                          )}
                          <i
                            className="point"
                            style={{ left: `${((r.value_rs_yr ?? 0) / ladderMax) * 100}%` }}
                          />
                        </div>
                        <p>{uiText(r.basis)}</p>
                      </li>
                    );
                  })}
                </ol>
              </Card>
              <div className="grid-two section-gap">
                {d.bridge && (
                  <Card
                    title="Scheduler to annual ToD measure"
                    sub="Daily scheduler saving × production days + the cooling interaction = the ToD line"
                    provenance="modelled"
                  >
                    <p className="bridge-sum">
                      {rs(d.bridge.daily_saving_rs, false)}/day ×{" "}
                      {num(d.bridge.production_days)} days ={" "}
                      {rs(d.bridge.daily_x_days_rs, false)} + cooling{" "}
                      {rs(d.bridge.items.find((i) => /cooling/i.test(i.item))?.rs_yr ?? 0, false)} ={" "}
                      <strong>{rs(d.bridge.annual_tod_measure_rs, false)}/yr</strong>
                      {d.bridge.reconciles ? " (reconciles)" : " (does not reconcile)"}
                    </p>
                    <StackTable className="compact-stack">
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th>₹/yr</th>
                          <th>Basis</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.bridge.items.map((i) => (
                          <tr key={i.item}>
                            <td data-label="Item">{i.item}</td>
                            <td data-label="₹/yr">{rs(Math.abs(i.rs_yr ?? 0) < 0.5 ? 0 : i.rs_yr, false)}</td>
                            <td data-label="Basis" className="wrap-cell">{uiText(i.basis)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </StackTable>
                  </Card>
                )}
                <Card
                  title="Where the annual saving comes from"
                  sub="Sequential attribution in the TN annual model"
                  provenance={d.provenance}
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
                        <strong>{(r.rs_saved ?? 0) > 0 ? rs(r.rs_saved) : "₹0"}</strong>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
              <div className="grid-two section-gap">
                <Card
                  title="Annual savings distribution"
                  sub={`TN scenario · ${m.label}`}
                  provenance={d.provenance}
                >
                  <div className="metric-grid three inset-metrics">
                    {["P10", "P50", "P90"].map((l, i) => (
                      <Metric key={l} label={l} value={rs(values[i])} unit="/yr" />
                    ))}
                  </div>
                  <Plot
                    data={m.histogram.counts.map((count, i) => ({
                      saving_lakh:
                        (m.histogram.bin_edges[i] + m.histogram.bin_edges[i + 1]) / 2 / 1e5,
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
                    series={[{ key: "count", label: "Assumed draws", type: "bar" }]}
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
                    summary="X axis: annual bill saving in ₹ lakh across the assumed input ranges."
                  />
                  <p className="small">
                    {m.label}: {pct(m.prob_payback_under_12_months)} of them pay
                    back all-in within 12 months. This describes the assumed
                    ranges, not a probability for a real plant.{" "}
                    {uiText(m.peak_multiplier_note)}
                  </p>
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
                              width: `${Math.max(0.6, (Math.abs((t.saving_high_rs ?? 0) - (t.saving_low_rs ?? 0)) / max) * 100)}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="small">
                    Other inputs at their Monte Carlo mode (adoption 90%), so
                    the bars centre below the TN base case. Ranges isolate each
                    assumption; they are not a joint confidence interval.
                  </p>
                </Card>
              </div>
              {(cd || gt) && (
                <Card
                  title="Owner options · not in the headline"
                  sub="Bill levers the owner can file for; not added to any saving above"
                  provenance="modelled"
                  className="section-gap"
                >
                  <div className="grid-two">
                    {cd && (
                      <section>
                        <h3 className="sub-heading">
                          Contract-demand right-sizing (now {num(cd.current_cd_kva)} kVA, floor{" "}
                          {num(cd.current_floor_kva)} kVA)
                        </h3>
                        <StackTable className="compact-stack">
                          <thead>
                            <tr>
                              <th>New CD</th>
                              <th>Saving, complete months</th>
                              <th>Incl. November to date</th>
                            </tr>
                          </thead>
                          <tbody>
                            {cd.rows.map((r, i) => {
                              const inc = cd.including_current_month.rows[i];
                              return (
                                <tr key={r.contract_demand_kva}>
                                  <td data-label="New CD">{num(r.contract_demand_kva)} kVA</td>
                                  <td data-label="Complete months">
                                    {rs(r.saving_rs_yr)}/yr{r.levy_risk ? " · levy risk" : ""}
                                  </td>
                                  <td data-label="Incl. November">
                                    {inc ? `${rs(inc.saving_rs_yr)}/yr${inc.levy_risk ? " · levy risk" : ""}` : "—"}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </StackTable>
                        <p className="small">
                          Months used: {cd.months_used.join(", ")}. {uiText(cd.current_month_note)}
                        </p>
                        <p className="small">{uiText(cd.basis)}</p>
                      </section>
                    )}
                    {gt && (
                      <section>
                        <h3 className="sub-heading">TNPDCL green tariff</h3>
                        <div className="stat-list">
                          <div>
                            <span>Premium</span>
                            <strong>
                              +{pct(gt.premium_share, 0)} · {rs(gt.extra_rs_per_kwh, false, 2)}/kWh
                            </strong>
                          </div>
                          <div>
                            <span>Cost per t CO₂ (market-based)</span>
                            <strong>{rs(gt.rs_per_t_co2, false)}</strong>
                          </div>
                          <div>
                            <span>Whole load, per year</span>
                            <strong>{rs(gt.annual_extra_rs)}</strong>
                          </div>
                        </div>
                        <p className="small">{uiText(gt.scope)}</p>
                        {d.proposed_bands && (
                          <p className="small">
                            <span className="chip warning">{uiText(d.proposed_bands.status)}</span>{" "}
                            {uiText(d.proposed_bands.label)}: {rs(d.proposed_bands.bill_saved_rs)}/yr
                            (ToD measure {rs(d.proposed_bands.tod_measure_rs)}). Scenario only.
                          </p>
                        )}
                      </section>
                    )}
                  </div>
                </Card>
              )}
              <Card
                title="Scenarios"
                sub="The TN tariff is the primary case"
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
                      <th>Payback, all-in</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tn && (
                      <tr className="primary-row">
                        <td data-label="Scenario" className="wrap-cell">{uiText(tn.label)}</td>
                        <td data-label="Bill saving / year">{rs(tn.bill_saved_rs)}</td>
                        <td data-label="Bill reduction">{pct(tn.bill_saved_pct)}</td>
                        <td data-label="kWh saved">{num(tn.kwh_saved)}</td>
                        <td data-label="t CO₂ saved">{num(tn.t_co2_saved)}</td>
                        <td data-label="Payback">{months(tn.payback_months_all_in ?? tn.payback_months)}</td>
                      </tr>
                    )}
                    {legacy && (
                      <tr className="history-row">
                        <td data-label="Scenario" className="wrap-cell">
                          Round-1 history · legacy reproduction on the illustrative kVAh tariff (not comparable)
                        </td>
                        <td data-label="Bill saving / year">{rs(legacy.bill_saved_rs)}</td>
                        <td data-label="Bill reduction">{pct(legacy.bill_saved_pct)}</td>
                        <td data-label="kWh saved">{num(legacy.kwh_saved)}</td>
                        <td data-label="t CO₂ saved">{num(legacy.t_co2_saved)}</td>
                        <td data-label="Payback">{months(legacy.payback_months)}</td>
                      </tr>
                    )}
                  </tbody>
                </StackTable>
              </Card>
              <Card
                title={d.scale.label}
                sub={uiText(d.scale.method)}
                provenance={d.scale.provenance}
                className="section-gap scale-card"
              >
                <div className="scale-grid">
                  <div>
                    <strong>about {num(d.scale.presentation.gwh_saved)}</strong>
                    <span>GWh avoided / year</span>
                  </div>
                  <div>
                    <strong>about {num(d.scale.presentation.kt_co2_saved)}</strong>
                    <span>kt CO₂ avoided / year</span>
                  </div>
                  <div>
                    <strong>about ₹{num(d.scale.presentation.rs_crore_saved)}</strong>
                    <span>crore saved / year</span>
                  </div>
                </div>
                <p className="small">
                  Per site about {num(d.scale.presentation.per_site_mwh_saved)} MWh/yr;
                  ten sites about {num(d.scale.presentation.per_10_sites_gwh_saved, 1)} GWh/yr.
                  Conservative: {uiText(d.scale.conservative.presentation.text)}.
                </p>
              </Card>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
