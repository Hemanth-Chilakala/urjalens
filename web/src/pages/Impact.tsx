import cluster from "../../../docs/cluster_case.json";
import { useImpact } from "../api/client";
import type {
  Impact as ImpactData,
  Kit,
  PaybackCase,
  PaybackScenarios,
} from "../api/types";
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
import "./owner.css";
import { AuditorFold } from "./AuditorFold";
import { STUDY_RS } from "./ownerFacts";
import { Link } from "react-router-dom";
const PLANNING = "planning assumption, no quote";
function KitTable({ kit }: { kit: Kit }) {
  return (
    <section>
      <h3 className="sub-heading">
        {kit.label}, {rs(kit.mrp_rs, false)} at list price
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
              {rs(kit.installed_planning_rs)}
              <small className="cell-sub">
                {rs(kit.installed_range_rs[0])} to {rs(kit.installed_range_rs[1])}
              </small>
            </td>
          </tr>
        </tbody>
      </StackTable>
      <p className="small">Installed figure adds cabling and commissioning.</p>
    </section>
  );
}
function Capex({ d }: { d: ImpactData }) {
  const c = d.capex;
  return (
    <Card
      title="What it costs"
      sub={uiText(c.price_list)}
      provenance="assumption"
      className="section-gap"
    >
      <div className="grid-two kit-pair">
        <KitTable kit={c.kits.full} />
        <KitTable kit={c.kits.starter} />
      </div>
      <div className="grid-two section-gap">
        <section>
          <h3 className="sub-heading">
            Savings bundle, {rs(c.savings_bundle_rs)}: these fixes earn the saving
          </h3>
          <StackTable className="compact-stack">
            <thead>
              <tr>
                <th>Item</th>
                <th>Cost</th>
              </tr>
            </thead>
            <tbody>
              {c.savings_bundle.map((x) => (
                <tr key={x.item}>
                  <td data-label="Item">
                    {x.item}
                    {x.measure && <small className="cell-sub">{x.measure}</small>}
                  </td>
                  <td data-label="Cost">{rs(x.rs)}</td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </section>
        <section>
          <h3 className="sub-heading">
            Compliance items, {rs(c.compliance_rs)}: no saving credited
          </h3>
          <StackTable className="compact-stack">
            <thead>
              <tr>
                <th>Item</th>
                <th>Cost</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {c.compliance_items.map((x) => (
                <tr key={x.item}>
                  <td data-label="Item">{x.item}</td>
                  <td data-label="Cost">{rs(x.rs)}</td>
                  <td data-label="Note" className="wrap-cell">
                    {uiText(x.note)}
                    {x.credited_to_tn_savings ? ". Credited." : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </section>
      </div>
      <p className="small">
        Kit and savings bundle {rs(c.payback_basis.savings_bundle_plus_full_kit_rs)};
        everything {rs(c.payback_basis.all_in_rs)}. Schneider lines are list
        price (MRP, taxes included), which an invoice may not exceed. Every other
        line is a{" "}
        {PLANNING}, and GST is extra on those.
      </p>
      <p className="small">
        A foundry does not have to start here. The first step is a{" "}
        {rs(STUDY_RS, false)} study of its own meter file with no hardware, then
        the Starter kit. <Link className="text-link" to="/">How a foundry starts</Link>
      </p>
    </Card>
  );
}
/** Payback cases side by side. The owner sees the middle and the half case;
 * auditors also get the every-fix case, the kit-and-repairs row and the furnace assumption. */
function Cases({
  p,
  mid,
  auditor = false,
}: {
  p: PaybackScenarios;
  mid: number | null;
  auditor?: boolean;
}) {
  const find = (key: string) => p.cases.find((c) => c.key === key);
  const full = find("full_adoption");
  const half = find("half_gross_saving");
  const noFurnace = find("without_furnace_sec_assumption");
  if (!full || !half) return null;
  type Case = Pick<
    PaybackCase,
    | "gross_saving_rs_yr"
    | "net_saving_after_saas_rs_yr"
    | "payback_months_all_in"
    | "payback_months_savings_bundle"
  >;
  const net = mid == null ? null : mid - (p.saas_rs_per_year ?? 0);
  const back = (cost: number | null) =>
    net && net > 0 && cost != null ? cost / (net / 12) : null;
  const middle: Case = {
    gross_saving_rs_yr: mid,
    net_saving_after_saas_rs_yr: net,
    payback_months_all_in: back(p.capex_cases.all_in_rs),
    payback_months_savings_bundle: back(p.capex_cases.savings_bundle_rs),
  };
  const rows: [string, (c: Case) => string][] = [
    ["Saved a year", (c) => rs(c.gross_saving_rs_yr)],
    [
      `After the software fee, ${rs(p.saas_rs_per_year, false)} a year`,
      (c) => rs(c.net_saving_after_saas_rs_yr),
    ],
    [
      `Months to earn back ${rs(p.capex_cases.all_in_rs)}, everything`,
      (c) => num(c.payback_months_all_in, 1),
    ],
    ...(auditor
      ? ([
          [
            `Months to earn back ${rs(p.capex_cases.savings_bundle_rs)}, kit and repairs`,
            (c: Case) => num(c.payback_months_savings_bundle, 1),
          ],
        ] as [string, (c: Case) => string][])
      : []),
  ];
  const cols: [string, Case][] = auditor
    ? [
        ["Middle estimate", middle],
        ["Every fix kept up", full],
        ["Half of that", half],
      ]
    : [
        ["Middle estimate", middle],
        ["If only half the full saving arrives", half],
      ];
  return (
    <div className="two-cases">
      <table>
        <caption>
          {auditor ? "Three cases for the same foundry" : "What it costs and when it pays back"}
        </caption>
        <thead>
          <tr>
            <td />
            {cols.map(([label]) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value], i) => (
            <tr key={label} className={i === 2 ? "lead-row" : undefined}>
              <th scope="row">{label}</th>
              {cols.map(([col, c]) => (
                <td key={col}>{value(c)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!auditor ? (
        <>
        <p>
          {rs(p.capex_cases.all_in_rs)} is the Full kit, the repairs and possible
          compliance equipment that earns nothing back.{" "}
          {uiText(p.capex_cases.exclusions)}
        </p>
        {middle.payback_months_savings_bundle != null && (
          <p>
            Without the {rs(p.capex_cases.compliance_rs)} of possible compliance work
            for the grid rules, the other {rs(p.capex_cases.savings_bundle_rs)} pays
            back in about {num(middle.payback_months_savings_bundle, 1)} months on the
            same middle estimate.
          </p>
        )}
        <OtherPlants />
        </>
      ) : (
      <p>
        The furnace part assumes{" "}
        {num(p.inputs.furnace_sec_baseline_kwh_per_t_liquid)} falls to{" "}
        {num(p.inputs.furnace_sec_after_kwh_per_t_liquid)} kWh per liquid tonne:
        a gross shorter-hold scenario with no extra empty wait (no extra standby
        or lining loss), where the annual slot shape keeps total energy but
        approximates the price.
        {noFurnace &&
          (noFurnace.gross_saving_rs_yr ?? 0) > 0 &&
          ` Without that, the full case is ${rs(noFurnace.gross_saving_rs_yr)} a year and everything pays back in ${months(noFurnace.payback_months_all_in)}.`}{" "}
        {uiText(p.capex_cases.exclusions)}
      </p>
      )}
    </div>
  );
}
/** The same yearly model for a plant that differs from ours, from scripts/cluster_case.py. */
function OtherPlants() {
  const rows: [string, typeof cluster.a_all_side_loads.middle][] = [
    [
      `Your plant uses about ${num(cluster.target_kwh_per_t_good)} kWh per good tonne, TERI's upper figure for Coimbatore. One case, with our side loads halved.`,
      cluster.a_all_side_loads.middle,
    ],
    [
      "The furnace maker allows no cut in coil cooling, so the largest line is lost. We found no published limit in hours.",
      cluster.c_no_cooling_line.middle,
    ],
  ];
  return (
    <table className="section-gap">
      <caption>If your plant is not like ours</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">Saved a year</th>
          <th scope="col">Months to earn back everything</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, m]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{rs(m.bill_saved_rs)}</td>
            <td>{num(m.payback_months_all_capex, 1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
/** Cooling is the largest line; its after-run hours are the assumption an owner asks about. */
function CoolingCases({ d }: { d: ImpactData }) {
  const rows = [2, 4, 6]
    .map((h) => d.cooling_after_run?.find((c) => c.after_run_h === h))
    .filter((c) => c != null);
  if (rows.length < 3) return null;
  const list = (f: (c: (typeof rows)[number]) => number | null) =>
    rows.map((c) => rs(f(c))).join(", ");
  // Each 2 extra hours keeps the pumps running: kWh lost / (2 h × production days) is their kW.
  const [a, b] = rows;
  const days = d.bridge?.production_days;
  const kwh = (a.cooling_measure_kwh ?? 0) - (b.cooling_measure_kwh ?? 0);
  const rupees = (a.cooling_measure_rs ?? 0) - (b.cooling_measure_rs ?? 0);
  const kw = days ? kwh / (2 * days) : null;
  return (
    <p className="owner-line cooling-cases">
      Cooling assumes the coil cooling stops 2 hours after the last heat. If it runs
      2, 4 or 6 hours after the last heat, the cooling line is{" "}
      {list((c) => c.cooling_measure_rs)} a year and the every-fix total{" "}
      {list((c) => c.bill_saved_rs)}.
      {kw != null &&
        kwh > 0 &&
        ` Each extra 2 hours keeps the ${num(kw)} kW pumps running 2 hours on ${num(days)} production days: ${num(kw)} × 2 × ${num(days)} = ${num(kwh)} kWh, about ${rs(rupees)} a year.`}{" "}
      Follow the furnace maker&apos;s written limit.
    </p>
  );
}
export default function Impact() {
  const q = useImpact();
  return (
    <>
      <PageTitle
        title="Impact"
        description="A year of savings on the Tamil Nadu tariff, what the kit costs, and what happens if things go worse"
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
                  <span className="eyebrow">Saved in a year, middle estimate</span>
                  <div className="hero-value">
                    {rs(m.bill_saved_rs.p50)}
                    <span>a year</span>
                  </div>
                  <p>
                    Before the software fee. The middle of {num(m.draws)} simulated
                    years of this plant, with {num(m.t_co2_saved.p50)} t CO₂ avoided.{" "}
                    {uiText(d.tn.tariff)}.
                  </p>
                  <h2 className="sub-heading">Where it comes from, with every fix kept up</h2>
                  <div className="measure-bars">
                    {measures.map((r) => (
                      <div key={r.measure}>
                        <span>{r.label ?? r.measure}</span>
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
                  <p className="owner-line">
                    The bars assume every fix is kept up all year, so they add up
                    to more than the middle estimate.
                  </p>
                  <CoolingCases d={d} />
                </div>
                {d.payback_scenarios ? (
                  <Cases p={d.payback_scenarios} mid={m.bill_saved_rs.p50} />
                ) : (
                <dl className="impact-hero-facts">
                  <div className="headline">
                    <dt>Payback on everything</dt>
                    <dd>{months(d.paybacks.all_in_months)}</dd>
                    <small>{rs(d.capex.payback_basis.all_in_rs)}, including compliance items that earn nothing back</small>
                  </div>
                  <div>
                    <dt>Payback on the parts that save</dt>
                    <dd>{months(d.paybacks.savings_bundle_months)}</dd>
                    <small>{rs(d.capex.payback_basis.savings_bundle_plus_full_kit_rs)} for the kit and savings bundle</small>
                  </div>
                  <div>
                    <dt>Worse case</dt>
                    <dd>{rs(cons.bill_saved_rs)} a year</dd>
                    <small>
                      {pct(cons.bill_saved_pct)} of the bill; payback {months(d.paybacks.conservative_all_in_months)}
                    </small>
                  </div>
                </dl>
                )}
              </section>
              <Capex d={d} />
              {(cd || gt) && (
                <Card
                  title="More the owner could file for"
                  sub="Not included in any saving above"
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
                        <p className="small">
                          One 15-minute peak above the floor is enough to set that
                          month&apos;s demand charge.
                        </p>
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
                        <details>
                          <summary>Months used and method</summary>
                          <p className="small">
                            Months used: {cd.months_used.join(", ")}.{" "}
                            {uiText(cd.current_month_note)}
                          </p>
                          <p className="small">{uiText(cd.basis)}</p>
                        </details>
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
              <AuditorFold>
                {d.payback_scenarios && (
                  <div className="section-gap">
                    <Cases p={d.payback_scenarios} mid={m.bill_saved_rs.p50} auditor />
                  </div>
                )}
                <p className="owner-line">
                  With every fix kept up all year: {rs(sum.bill_saved_rs)},{" "}
                  {num(sum.kwh_saved)} kWh and {num(sum.t_co2_saved)} t CO₂. The
                  middle estimate is {pct(m.bill_saved_pct.p50)} of the bill; 8 in 10
                  of the {num(m.draws)} simulated years fall between{" "}
                  {rs(m.bill_saved_rs.p10)} and {rs(m.bill_saved_rs.p90)}.
                </p>
              <Card
                title="Three ways to state the saving"
                sub="Each answers a different question. They are not added together."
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
                <Card
                  title="If the assumptions are off"
                  sub={`Yearly saving across ${m.label}`}
                  provenance={d.provenance}
                >
                  <div className="metric-grid three inset-metrics">
                    {["P10", "P50", "P90"].map((l, i) => (
                      <Metric key={l} label={`${["Low", "Middle", "High"][i]} (${l})`} value={rs(values[i])} />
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
                  sub="Yearly saving when one input moves from low to high"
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
                    One input moves at a time; the rest stay at their most likely
                    value, with 90% of the fixes kept up. That is why the bars
                    sit below the full-adoption figure above.
                  </p>
                </Card>
              </div>
              <Card
                title="Tamil Nadu tariff against our round 1 figure"
                sub="Round 1 used an illustrative tariff, so the two are not comparable"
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
              {d.bridge && (
                <details className="method-box section-gap">
                  <summary>
                    How the scheduler’s daily saving becomes the yearly tariff
                    line
                  </summary>
                  <p className="small">
                    The yearly model does not plan each day by itself. It uses
                    representative production and idle days, so one planned day
                    times the production days, plus the cooling window, gives the
                    yearly scheduling line.
                  </p>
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
                </details>
              )}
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
              </AuditorFold>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
