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
import { UncountedDays } from "../shell/UncountedDays";
import { AuditorFold } from "./AuditorFold";
import { Quoted } from "./Quoted";
import { daySplit } from "./days";
import "./owner.css";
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
function ReconciliationCard({ r, days }: { r: Reconciliation; days?: string }) {
  const share =
    r.verified_share == null ? null : Math.max(0, Math.min(1, r.verified_share));
  return (
    <Card
      title="Does it agree with the yearly model?"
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
                  30-day equivalent of {days ?? "the counted days"} ·{" "}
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
            Savings on the bill that kWh cannot show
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
      title="Electricity saved so far"
      sub={`${range(w.start ?? d.reporting_period.start, w.end ?? d.reporting_period.end)}, ${daySplit(d)?.short ?? "counted days only"}`}
      provenance={d.provenance}
    >
      <Plot
        data={rows}
        unit="kWh"
        height={240}
        series={[
          {
            key: "interval",
            label: "90% range",
            type: "area",
            color: "#a4cba5",
          },
          { key: "cum_saving", label: "Saved, running total" },
        ]}
        summary="Expected use for the same tonnes minus actual use, added up day by day. The band is the uncertainty of the regression, not a guarantee."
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
        title="If the owner buys the kit"
        sub={`UrjaLens Pro. ${rs(c.capex.all_in_rs)} all-in, or ${rs(c.capex.savings_bundle_plus_full_kit_rs)} for the kit and savings bundle: ${uiText(c.capex.label)}.`}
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
              <td data-label="Per month">Payback on everything</td>
              <td data-label="30-day equiv.">{months(pr.payback_months_all_in)}</td>
              <td data-label="Conservative">{months(pc.payback_months_all_in)}</td>
            </tr>
            <tr>
              <td data-label="Per month">Payback, kit and savings bundle</td>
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
        title={`Financing illustration for ${rs(c.zero.principal_rs)}`}
        sub={`A lender buys the kit and is repaid ${pct(zr.share, 0)} of the estimated savings. The owner covers any compliance work.`}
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
        <details>
          <summary>Invoice rule and basis</summary>
          <p className="small">{uiText(c.invoice_rule)}</p>
          <p className="small">{uiText(lr.basis)}</p>
        </details>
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
                title="Savings"
                description="Electricity saved, against what the plant would have used for the same tonnes"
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
                <UncountedDays days={d.uncounted_days} />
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
  const split = daySplit(d);
  const counted = split ? `the ${split.short}` : "the counted days";
  return (
    <>
      <PageTitle
        title="Savings"
        description={`Each day is compared with what the plant would have used for the same tonnes. ${split ? `${split.text[0].toUpperCase()}${split.text.slice(1)}.` : ""} The other days fail the meter or heat checks.`}
        provenance="simulated"
      />
      <Cumulative d={d} />
      <div className="metric-grid two section-gap money-block">
        <Metric
          label="Saved on the counted days"
          value={rs(m.measured_rs, false)}
          provenance="simulated"
          note={
            <>
              The total of {counted}, {num(m.measured_kwh)} kWh, at each
              day’s energy rate ({dayRange(d.reporting_period.start, d.reporting_period.end)}).
              Days we left out earn nothing.
            </>
          }
        />
        <Metric
          label="Does the expected line fit?"
          value={
            <span className={`fit-verdict ${fitOk ? "ok" : "fail"}`}>
              {fitOk ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
              {fitOk ? "Yes, within our limits" : "No, outside our limits"}
            </span>
          }
          provenance={d.provenance}
          note={`Typical daily error ${pct(model.cv_rmse)} against a ${pct(model.ashrae.limits.cv_rmse, 0)} limit. Simulated data is less noisy than a real plant.`}
        />
      </div>
      <Quoted />
      <Card
        title="What the plant used, and what it would have used"
        sub="Whole-plant electricity each day. The dashed line adjusts for the tonnes melted."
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
              label: "Expected without UrjaLens",
              color: "#6d7269",
              dash: true,
            },
            { key: "actual", label: "Actual with UrjaLens" },
          ]}
          unit="kWh/day"
          phases
          summary="The saving is the gap between the two lines in the reporting period. The baseline period fits the model; adoption is not counted."
        />
      </Card>
      <UncountedDays days={d.uncounted_days} />
      <ExcludedDays d={d} />
      <Card
        title="The same method on a real factory: it missed"
        sub={d.real_data.dataset}
        provenance={d.real_data.provenance}
        className="section-gap"
      >
        <p className="fit-missed-line">
          <AlertTriangle size={16} />
          {d.real_data.holdout
            ? `Typical daily error ${pct(d.real_data.holdout.out_of_sample_cv, 2)} on ${num(d.real_data.holdout.test_days)} days it had not seen, against our 25% limit.`
            : "It missed our 25% limit for typical daily error."}
        </p>
        <p className="small">{uiText(d.real_data.wording)}</p>
      </Card>
      <AuditorFold>
      <p className="small">
        {
          `The plant used ${pct(d.verified.avoided_pct)} less electricity than it would have for the same tonnes: ` +
          `${num(m.measured_kwh)} kWh over ${counted}.` +
          (m.sample_mix && m.production_only
            ? ` Counts ${num(m.sample_mix.retained_production_days)} of ${num(m.sample_mix.total_production_days)} production days and ` +
              `${num(m.sample_mix.retained_idle_days)} of ${num(m.sample_mix.total_idle_days)} idle days ` +
              `(${pct(m.sample_mix.retained_idle_share)} idle vs ${pct(m.sample_mix.reporting_idle_share)} in the reporting period); ` +
              `on production days alone it is ${pct(m.production_only.avoided_pct)} ` +
              `(${num(m.production_only.avoided_kwh)} kWh, ${rs(m.production_only.avoided_rs, false)}).`
            : "")
        }
      </p>
      <div className="metric-grid four section-gap">
        <Metric
          label="Saved on the counted days"
          value={rs(m.measured_rs, false)}
          provenance="simulated"
          note={
            <>
              {dayRange(d.reporting_period.start, d.reporting_period.end)}, at
              each day’s energy rate.
            </>
          }
        />
        <Metric
          label="At this rate, 30 days"
          value={rs(m.run_rate_rs_30d, false)}
          provenance="modelled"
          note={
            <>
              {uiText(m.run_rate_formula)} (unweighted sample
              {m.sample_mix
                ? `: ${num(m.sample_mix.retained_production_days)} prod, ${num(m.sample_mix.retained_idle_days)} idle`
                : ""}
              )
            </>
          }
        />
        <Metric
          label="Annualised, calendar-weighted"
          value={rs(m.annual_rs_yr)}
          provenance="modelled"
          note={`${uiText(m.annualisation)} · ${num(m.annual_kwh_yr)} kWh/yr${m.unweighted_annual_rs_yr != null ? ` (unweighted sample: ${rs(m.unweighted_annual_rs_yr)})` : ""}`}
        />
        <Metric
          label="Cautious case: the total of the counted days"
          value={rs(m.conservative_rs_month, false)}
          provenance="modelled"
          note={`${spct(m.conservative_change)}: days we excluded earn nothing. ${rs(m.conservative_rs_yr)} a year.`}
        />
      </div>
      <p className="small money-scope">{uiText(m.scope)}</p>
      <p className="small">
        Why Overview shows different figures: it compares electricity per tonne before and after. This page compares each
        day with what the same tonnes should have used. The yearly figure here stretches {counted} over a year;
        Overview and Impact use the full-year model.
      </p>
      <div className="metric-grid three section-gap">
        <Metric
          label="Electricity saved"
          value={num(m.measured_kwh)}
          unit="kWh"
          provenance={d.provenance}
          note={`90% range ${num(m.kwh_range_90.low)}–${num(m.kwh_range_90.high)} kWh (±${pct(m.kwh_band_90.relative)}, regression only; ${num(model.n_effective, 1)} effective of ${num(model.n)} days)`}
        />
        <Metric
          label="Does the baseline fit?"
          value={
            <span className={`fit-verdict ${fitOk ? "ok" : "fail"}`}>
              {fitOk ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
              {fitOk ? "Meets prototype criteria" : "Misses prototype criteria"}
            </span>
          }
          provenance={d.provenance}
          note={
            <>
              Typical daily error, CV(RMSE): {pct(model.cv_rmse)}, limit{" "}
              {pct(model.ashrae.limits.cv_rmse, 0)}. Bias, NMBE:{" "}
              {pct(model.nmbe)}, limit ±{pct(model.ashrae.limits.nmbe, 0)}.
              Simulated data is less noisy than a real plant.
            </>
          }
        />
        <Metric
          label="Error on days it had not seen"
          value={h ? pct(h.out_of_sample_cv, 2) : "—"}
          provenance={d.provenance}
          note={
            h
              ? `Fitted on ${num(h.train_days)} days (${dayRange(h.train_period.start, h.train_period.end)}), tested on the next ${num(h.test_days)}. Bias ${spct(h.out_of_sample_bias, 2)}; error on the fitted days ${pct(h.training_cv_rmse, 2)}.`
              : "No holdout available."
          }
        />
      </div>
      <CashFlows c={d.commercials} />
      <div className="grid-two section-gap">
        <Card
          title="More tonnes, more electricity"
          sub="Each dot is a day. Green dots below the line are savings."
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
            height={400}
            series={[
              { key: "baseline", label: "Baseline", type: "scatter", color: "#6d7269" },
              { key: "adoption", label: "Adoption", type: "scatter", color: "#b67c05" },
              { key: "reporting", label: "Reporting", type: "scatter" },
              { key: "fit", label: "Baseline fit, production days", color: "#52514e", dash: true },
            ]}
            summary="Across: liquid tonnes a day. The dashed line is the baseline model for a production day."
          />
        </Card>
        <Card
          title="Which fixes did the work"
          sub="Sub-meter estimates. They explain the total and are not added to it."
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
      {d.reconciliation && <ReconciliationCard r={d.reconciliation} days={split?.short} />}
      <p className="small">{uiText(d.real_data.cv_rmse_label)} on the real factory.</p>
      <p className="page-note">{uiText(d.labels.method)}. {uiText(m.band_note)}</p>
      </AuditorFold>
    </>
  );
}
