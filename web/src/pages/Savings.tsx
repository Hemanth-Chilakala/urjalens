import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useMV } from "../api/client";
import type { Commercials, MV, Reconciliation } from "../api/types";
import {
  Card,
  Empty,
  Metric,
  PageTitle,
  QueryView,
  StackTable,
} from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import {
  date,
  dayRange,
  humanise,
  months,
  num,
  pct,
  rs,
  spct,
  uiText,
} from "../lib/format";
const measureLabel: Record<string, string> = {
  furnace: "Furnace practice",
  compressor: "Compressed air",
  cooling: "Cooling interlock + VFD",
  lighting: "Lighting",
};
const range = (start?: string | null, end?: string | null) =>
  start && end ? `${date(start)} – ${date(end)}` : "—";
function ExcludedDays({ d }: { d: MV }) {
  const days = d.excluded_days;
  if (!days.length) return null;
  return (
    <details className="excluded-days">
      <summary>
        {uiText(
          d.exclusions?.text ??
            `${days.length} days excluded by meter or heat-data checks`,
        )}
      </summary>
      <ul>
        {days.map((x) => (
          <li key={x.date}>
            <strong>{date(x.date)}</strong> · {x.phase ?? ""}{" "}
            {x.check ? `· ${x.check} check` : ""} · {uiText(x.reason)}
          </li>
        ))}
      </ul>
    </details>
  );
}
function ReconciliationCard({ r }: { r: Reconciliation }) {
  const share =
    r.verified_share == null ? null : Math.max(0, Math.min(1, r.verified_share));
  return (
    <Card
      title="Reconciliation with the annual model"
      sub={`Energy measures, ${uiText(r.period)}`}
      provenance={r.provenance}
      className="section-gap"
    >
      <div className="grid-two reconciliation">
        <div>
          <div className="stat-list">
            <div>
              <span>
                Modelled energy saving, operational
                <small>Annual model (TN tariff), practice measures</small>
              </span>
              <strong>{num(r.modelled_operational_kwh_30d)} kWh</strong>
            </div>
            <div>
              <span>
                Modelled, scheduling–cooling interaction
                <small>
                  Cooling window moves with the plan ({rs(r.scheduling_cooling_interaction_rs_yr)}/yr)
                </small>
              </span>
              <strong>{num(r.modelled_scheduling_cooling_kwh_30d)} kWh</strong>
            </div>
            <div>
              <span>
                Modelled total
                <small>{rs(r.energy_measures_rs_30d_modelled)} per 30 days</small>
              </span>
              <strong>{num(r.modelled_kwh_30d)} kWh</strong>
            </div>
            <div>
              <span>
                Estimated on twin
                <small>
                  30-day equivalent of {num(r.days)} usable days ·{" "}
                  {rs(r.verified_rs_30d)}
                </small>
              </span>
              <strong>{num(r.verified_kwh_30d)} kWh</strong>
            </div>
          </div>
          <div className="share-bar" aria-hidden="true">
            <span style={{ width: `${(share ?? 0) * 100}%` }} />
          </div>
          <p className="small">
            The twin estimate is {pct(r.verified_share, 0)} of the modelled
            kWh saving and {pct(r.verified_share_of_operational, 0)} of its
            operational part.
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
                <th>Modelled ₹ per 30 days</th>
                <th>How it is checked</th>
              </tr>
            </thead>
            <tbody>
              {r.tariff_measures.map((t) => (
                <tr key={t.measure}>
                  <td data-label="Measure">{t.measure}</td>
                  <td data-label="₹ per 30 days">{rs(t.rs_30d_modelled, false)}</td>
                  <td data-label="Checked by" className="wrap-cell">
                    {uiText(t.verified_by)}
                  </td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      </div>
      <p className="small reconciliation-note">
        {uiText(r.note).replace(/\s*\((?:in )?the legacy Round-1[^)]*\)/i, "")}
      </p>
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
      sub={`Reporting period ${range(w.start ?? d.reporting_period.start, w.end ?? d.reporting_period.end)} · ${num(w.days)} usable days · 90% band on kWh`}
      provenance={d.provenance}
    >
      <Plot
        data={rows}
        unit="kWh"
        height={240}
        series={[
          {
            key: "interval",
            label: "90% uncertainty band (kWh)",
            type: "area",
            color: "#a4cba5",
          },
          { key: "cum_saving", label: "Cumulative avoided energy" },
        ]}
        summary="Adjusted baseline minus actual, summed over usable reporting days. The band is the 90% regression uncertainty on kWh; it is not a guaranteed saving."
      />
    </Card>
  );
}
/** Pro and Zero cash flows on the 30-day equivalent, with the conservative
 * sensitivity and the lender downside (R2-D6, R2-D7). */
function CashFlows({ c }: { c: Commercials }) {
  const pr = c.pro.run_rate,
    pc = c.pro.conservative,
    zr = c.zero.run_rate,
    zc = c.zero.conservative,
    lr = c.lender_downside.run_rate,
    lc = c.lender_downside.conservative;
  return (
    <div className="grid-two section-gap">
      <Card
        title="UrjaLens Pro · owner buys the kit"
        sub={`Capex ${rs(c.capex.all_in_rs)} all-in (${rs(c.capex.savings_bundle_plus_full_kit_rs)} kit + savings bundle) · ${uiText(c.capex.label)}`}
        provenance="modelled"
      >
        <StackTable className="compact-stack">
          <thead>
            <tr>
              <th>Per month</th>
              <th>30-day equivalent</th>
              <th>Conservative</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="Per month">Estimated saving</td>
              <td data-label="30-day equiv.">{rs(pr.saving_rs_month)}</td>
              <td data-label="Conservative">{rs(pc.saving_rs_month)}</td>
            </tr>
            <tr>
              <td data-label="Per month">Less SaaS</td>
              <td data-label="30-day equiv.">{rs(pr.saas_rs_month, false)}</td>
              <td data-label="Conservative">{rs(pc.saas_rs_month, false)}</td>
            </tr>
            <tr className="primary-row">
              <td data-label="Per month">Payback, all-in (headline)</td>
              <td data-label="30-day equiv.">{months(pr.payback_months_all_in)}</td>
              <td data-label="Conservative">{months(pc.payback_months_all_in)}</td>
            </tr>
            <tr>
              <td data-label="Per month">Payback, kit + savings bundle</td>
              <td data-label="30-day equiv.">{months(pr.payback_months_savings_bundle)}</td>
              <td data-label="Conservative">{months(pc.payback_months_savings_bundle)}</td>
            </tr>
            <tr>
              <td data-label="Per month">Net after all-in capex, 36 months</td>
              <td data-label="30-day equiv.">{rs(pr.cash_36m.net_after_all_in_rs)}</td>
              <td data-label="Conservative">{rs(pc.cash_36m.net_after_all_in_rs)}</td>
            </tr>
          </tbody>
        </StackTable>
        <p className="small">{uiText(c.pro.basis)}</p>
      </Card>
      <Card
        title="UrjaLens Zero · financier funds the kit"
        sub={`Principal ${rs(c.zero.principal_rs)} (Full kit + savings bundle) · plant pays ${pct(zr.share, 0)} of estimated savings`}
        provenance="modelled"
      >
        <div className="zero-share">
          <div style={{ width: `${(1 - zr.share) * 100}%` }}>
            Plant keeps {pct(1 - zr.share, 0)}
          </div>
          <span>Fee {pct(zr.share, 0)}</span>
        </div>
        <StackTable className="compact-stack">
          <thead>
            <tr>
              <th>Per month</th>
              <th>30-day equivalent</th>
              <th>Conservative</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="Per month">Share invoice</td>
              <td data-label="30-day equiv.">{rs(zr.invoice_rs_month)}</td>
              <td data-label="Conservative">{rs(zc.invoice_rs_month)}</td>
            </tr>
            <tr>
              <td data-label="Per month">Plant keeps</td>
              <td data-label="30-day equiv.">{rs(zr.plant_keeps_rs_month)}</td>
              <td data-label="Conservative">{rs(zc.plant_keeps_rs_month)}</td>
            </tr>
            <tr className="primary-row">
              <td data-label="Per month">Principal recovered in</td>
              <td data-label="30-day equiv.">{months(zr.recovery_months)}</td>
              <td data-label="Conservative">{months(zc.recovery_months)}</td>
            </tr>
            <tr>
              <td data-label="Per month">
                Lender downside: savings {pct(c.lender_downside.shortfall, 0)} short
              </td>
              <td data-label="30-day equiv.">{months(lr.downside.recovery_months)}</td>
              <td data-label="Conservative">{months(lc.downside.recovery_months)}</td>
            </tr>
            <tr>
              <td data-label="Per month">Break-even shortfall (36 months)</td>
              <td data-label="30-day equiv.">{pct(lr.break_even_shortfall, 0)}</td>
              <td data-label="Conservative">{pct(lc.break_even_shortfall, 0)}</td>
            </tr>
          </tbody>
        </StackTable>
        <p className="small">
          <strong>Invoice rule:</strong> {uiText(c.invoice_rule)}
        </p>
        <p className="small">{uiText(lr.basis)}</p>
      </Card>
    </div>
  );
}
export default function Savings() {
  const q = useMV();
  return (
    <>
      <QueryView query={q}>
        {(d) =>
          d.status === "insufficient_data" || !d.money || !d.model ? (
            <>
              <PageTitle
                title="Savings (M&V)"
                description="Whole-facility estimate on the digital twin against a production-adjusted baseline"
                provenance="simulated"
              />
              <Card
                title="Not enough usable days to estimate savings"
                provenance={d.provenance}
              >
                <Empty>
                  {uiText(d.insufficient_reason) ||
                    "Days that fail the meter or heat-data checks are excluded. There are not yet enough usable reporting days, so no ₹ figure is shown."}
                </Empty>
                <ExcludedDays d={d} />
              </Card>
            </>
          ) : (
            <SavingsBody d={d} money={d.money} model={d.model} />
          )
        }
      </QueryView>
    </>
  );
}
function SavingsBody({
  d,
  money: m,
  model,
}: {
  d: MV;
  money: NonNullable<MV["money"]>;
  model: NonNullable<MV["model"]>;
}) {
  const fitOk = model.ashrae.cv_rmse_ok && model.ashrae.nmbe_ok;
  const h = d.holdout;
  return (
    <>
      <PageTitle
        title="Savings (M&V)"
        description={`${pct(d.verified.avoided_pct)} of the adjusted baseline · ${num(m.measured_kwh)} kWh over ${num(m.days)} usable days · 90% range ${num(m.kwh_range_90.low)}–${num(m.kwh_range_90.high)} kWh · simulated twin, production-adjusted with the same assumed yield`}
        provenance="simulated"
      />
      <Cumulative d={d} />
      <div className="metric-grid four section-gap money-block">
        <Metric
          label={`Measured · ${num(m.days)} usable days`}
          value={rs(m.measured_rs, false)}
          provenance="simulated"
          note={
            <>
              Avoided electricity at each day’s TN energy rate ·{" "}
              {dayRange(d.reporting_period.start, d.reporting_period.end)}. No
              rupee band: the 90% band is on kWh.
            </>
          }
        />
        <Metric
          label="30-day equivalent (run-rate)"
          value={rs(m.run_rate_rs_30d, false)}
          unit="/30 days"
          provenance="modelled"
          note={uiText(m.run_rate_formula)}
        />
        <Metric
          label="Annualised"
          value={rs(m.annual_rs_yr)}
          unit="/year"
          provenance="modelled"
          note={`${uiText(m.annualisation)} · ${num(m.annual_kwh_yr)} kWh/yr`}
        />
        <Metric
          label="Conservative sensitivity"
          value={rs(m.conservative_rs_month, false)}
          unit="/month"
          provenance="modelled"
          note={`${spct(m.conservative_change)} · excluded days earn nothing (${rs(m.conservative_rs_yr)}/yr)`}
        />
      </div>
      <p className="small money-scope">{uiText(m.scope)}</p>
      <ExcludedDays d={d} />
      <div className="metric-grid three section-gap">
        <Metric
          label="Avoided energy (twin)"
          value={num(m.measured_kwh)}
          unit="kWh"
          provenance={d.provenance}
          note={`90% range ${num(m.kwh_range_90.low)}–${num(m.kwh_range_90.high)} kWh (±${pct(m.kwh_band_90.relative)}, regression only; n′ = ${num(model.n_effective, 1)} of ${num(model.n)} days)`}
        />
        <Metric
          label="Baseline fit"
          value={
            <span className={`fit-verdict ${fitOk ? "ok" : "fail"}`}>
              {fitOk ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
              {fitOk ? "Meets prototype criteria" : "Misses prototype criteria"}
            </span>
          }
          provenance={d.provenance}
          note={
            <>
              CV(RMSE) {pct(model.cv_rmse)} (limit ≤
              {pct(model.ashrae.limits.cv_rmse, 0)}) · NMBE {pct(model.nmbe)}{" "}
              (limit ±{pct(model.ashrae.limits.nmbe, 0)}). Twin data is less
              noisy than a real plant; the Korean meter data misses these
              criteria (Evidence).
            </>
          }
        />
        <Metric
          label="Chronological holdout (twin)"
          value={h ? pct(h.out_of_sample_cv, 2) : "—"}
          unit="CV out of sample"
          provenance={d.provenance}
          note={
            h
              ? `Trained on ${num(h.train_days)} baseline days (${dayRange(h.train_period.start, h.train_period.end)}), tested on the next ${num(h.test_days)}: bias ${spct(h.out_of_sample_bias, 2)}; training CV(RMSE) ${pct(h.training_cv_rmse, 2)}.`
              : "No holdout available."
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
          summary="Avoided energy is the adjusted baseline minus actual energy in the reporting period. Shaded phases distinguish fitting, adoption and reporting."
        />
      </Card>
      <CashFlows c={d.commercials} />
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
                  model.intercept == null ||
                  model.coef.liquid_t == null
                    ? null
                    : model.intercept +
                      (model.coef.production_day ?? 0) +
                      model.coef.liquid_t * r.liquid_t,
              }))
              .sort((a, b) => (a.liquid_t ?? 0) - (b.liquid_t ?? 0))}
            x="liquid_t"
            xType="number"
            unit="kWh/day"
            series={[
              { key: "baseline", label: "Baseline", type: "scatter", color: "#898781" },
              { key: "adoption", label: "Adoption", type: "scatter", color: "#b67c05" },
              { key: "reporting", label: "Reporting", type: "scatter" },
              { key: "fit", label: "Baseline fit, production days", color: "#52514e", dash: true },
            ]}
            summary="X axis: liquid tonnes/day. The dashed line is the baseline model on a production day (intercept + production-day term + kWh per tonne)."
          />
        </Card>
        <Card
          title="By-measure attribution, normalised"
          sub="Sub-meter engineering estimates explain the result; they are not separate savings."
          provenance={d.provenance}
        >
          <StackTable>
            <thead>
              <tr>
                <th>Measure</th>
                <th>kWh per 30 days</th>
                <th>₹/month</th>
                <th>Normalisation</th>
              </tr>
            </thead>
            <tbody>
              {d.by_measure.map((r) => (
                <tr key={r.measure}>
                  <td data-label="Measure">
                    {measureLabel[r.measure] ?? humanise(r.measure)}
                  </td>
                  <td data-label="kWh / 30 d">{num(r.kwh_30d)}</td>
                  <td data-label="₹/month">{rs(r.rs_month, false)}</td>
                  <td data-label="Normalisation" className="wrap-cell">
                    {uiText(r.normalisation)}
                  </td>
                </tr>
              ))}
            </tbody>
          </StackTable>
          {d.by_measure[0]?.note && (
            <p className="small">{uiText(d.by_measure[0].note)}</p>
          )}
        </Card>
      </div>
      {d.reconciliation && <ReconciliationCard r={d.reconciliation} />}
      <Card
        title="Real-data fit check"
        sub={d.real_data.dataset}
        provenance={d.real_data.provenance}
        className="section-gap"
      >
        <p className="fit-missed-line">
          <AlertTriangle size={16} />
          Fit missed on real meter data: {uiText(d.real_data.cv_rmse_label)} vs
          the 25% threshold
          {d.real_data.holdout
            ? `; out of sample ${pct(d.real_data.holdout.out_of_sample_cv, 2)}`
            : ""}
          .
        </p>
        <p className="small">{uiText(d.real_data.wording)}</p>
      </Card>
      <p className="page-note">{uiText(d.labels.method)}. {uiText(m.band_note)}</p>
    </>
  );
}
