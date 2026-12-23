import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  FlaskConical,
  Search,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { fixtureMode, useOverview, useValidation } from "../api/client";
import PublicEvidence, { PairedSimulationSection } from "../components/PublicEvidence";
import AirLeakEvidence from "../evidence/AirLeakEvidence";
import "../evidence/evidence.css";
import type {
  Phase,
  PhaseStatistics,
  PhaseStats as PhaseStatsRow,
  Validation,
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
import {
  dayRange,
  humanise,
  num,
  pct,
  rs,
  sentence,
  spct,
  uiText,
} from "../lib/format";
import { PHONE, useMediaQuery } from "../lib/useMediaQuery";

const COLLAPSED = 12;
const commands = [
  "docker build -t urjalens .",
  "docker run --rm -p 7860:7860 -e DEMO_AT=2026-11-28T20:05:00+05:30 -e PUBLIC_DEMO=1 urjalens",
  "",
  "pip install -e engine && python -m pytest -q engine/tests",
  "python scripts/metropt_study.py path/to/metropt+3+dataset.zip",
].join("\n");

function Assumptions({
  rows,
  collapsed = COLLAPSED,
}: {
  rows: Validation["assumptions"];
  collapsed?: number;
}) {
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const needle = search.trim().toLowerCase();
  const matches = needle
    ? rows.filter((a) =>
        `${a.group} ${a.name} ${a.source}`.toLowerCase().includes(needle),
      )
    : rows;
  // Searching always shows every match; otherwise the register is collapsed.
  const shown = needle || all ? matches : matches.slice(0, collapsed);
  return (
    <>
      <label className="search-field">
        <Search size={16} />
        <input
          aria-label="Search assumptions"
          placeholder="Search by name, group or source"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div>
        <StackTable className="assumptions-table">
          <thead>
            <tr>
              <th>Group</th>
              <th>Input</th>
              <th>Value</th>
              <th>Unit</th>
              <th>Provenance</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a, i) => (
              <tr key={i}>
                <td data-label="Group">{a.group}</td>
                <td data-label="Input">{a.name}</td>
                <td data-label="Value">
                  <span>
                    {a.value == null
                      ? "—"
                      : typeof a.value === "number"
                        ? num(a.value, Number.isInteger(a.value) ? 0 : 3)
                        : typeof a.value === "string"
                          ? a.value
                          : JSON.stringify(a.value)}
                    {a.unit ? <span className="inline-unit"> {a.unit}</span> : null}
                  </span>
                </td>
                <td data-label="Unit" className="unit-cell">
                  {a.unit}
                </td>
                <td data-label="Provenance">
                  <ProvenanceTag value={a.provenance} />
                </td>
                <td data-label="Source" className="wrap-cell">
                  {a.source}
                </td>
              </tr>
            ))}
          </tbody>
        </StackTable>
        {!matches.length && (
          <p className="empty">No assumptions match “{search}”.</p>
        )}
      </div>
      <div className="table-footer">
        <span>
          {needle
            ? `${num(matches.length)} of ${num(rows.length)} assumptions match`
            : `Showing ${num(shown.length)} of ${num(rows.length)}`}
        </span>
        {!needle && rows.length > collapsed && (
          <button aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${num(rows.length)} assumptions`}
          </button>
        )}
      </div>
    </>
  );
}

/** Long registers fold away on a phone (R2A: Evidence was 5,070 px tall). */
function Collapsible({
  phone,
  label,
  children,
}: {
  phone: boolean;
  label: string;
  children: ReactNode;
}) {
  if (!phone) return <>{children}</>;
  return (
    <details className="phone-collapse">
      <summary>{label}</summary>
      {children}
    </details>
  );
}

const PHASES: Phase[] = ["baseline", "adoption", "reporting"];

function PhaseStats({ s }: { s: PhaseStatistics }) {
  const rows: [string, (p: PhaseStatsRow) => string][] = [
    ["Production days", (p) => num(p.production_days)],
    ["Heats per day", (p) => num(p.heats_per_day, 2)],
    ["Liquid t per day", (p) => num(p.liquid_t_per_day, 2)],
    ["Good t per day (assumed yield)", (p) => num(p.good_t_per_day, 2)],
    ["Starts before 06:00", (p) => num(p.starts_before_shift)],
    ["Ends after 22:00", (p) => num(p.ends_after_shift)],
    ["Mean hold", (p) => `${num(p.mean_hold_min, 1)} min`],
    [`Heats over the ${s.nominal_cycle_min}-min cycle`, (p) => num(p.heats_over_nominal_cycle)],
  ];
  return (
    <Card
      title="Twin phase statistics"
      sub={`${uiText(s.wording)} Shift ${s.shift}; ${uiText(s.yield_label)}.`}
      provenance="simulated"
      className="section-gap"
    >
      <Collapsible phone={false} label="Phase statistics">
        <StackTable className="compact-stack">
          <thead>
            <tr>
              <th>Per phase</th>
              {PHASES.map((p) => (
                <th key={p}>{sentence(p)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, f]) => (
              <tr key={label}>
                <td data-label="Measure">{label}</td>
                {PHASES.map((p) => (
                  <td key={p} data-label={sentence(p)}>
                    {s.phases[p] ? f(s.phases[p]!) : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </StackTable>
        <p className="small">Over-cycle rule: {uiText(s.over_cycle_rule)}.</p>
      </Collapsible>
    </Card>
  );
}

export default function Evidence() {
  const reference = useOverview();
  const q = useValidation();
  const phone = useMediaQuery(PHONE);

  return (
    <>
      <PageTitle
        title="Evidence"
        description="Real-data checks first (including misses), then simulation tests, then assumptions"
        badge={
          <span
            className="mixed-badge"
            tabIndex={0}
            title="Each section below carries its own source tag: measured, simulated, modelled or assumption."
          >
            Mixed sources
          </span>
        }
      />

      <nav className="evidence-jump" aria-label="Evidence sections">
        <a href="#real-data">1. Real data tests</a>
        <a href="#simulation-tests">2. Simulation tests</a>
        <a href="#assumptions">3. Assumptions &amp; reproduce</a>
      </nav>

      {/* SECTION 1: Real data */}
      <div className="evidence-section-head" id="real-data">
        <h2>Real data tests</h2>
        <p>Measured third-party datasets with no foundry pilot yet. Misses are kept visible.</p>
      </div>

      <AirLeakEvidence />

      <QueryView query={q}>
        {(d) => {
          const hold = d.real_data.mv.holdout;
          const fitOk =
            d.real_data.mv.ashrae.cv_rmse_ok && d.real_data.mv.ashrae.nmbe_ok;
          const holdCv = hold?.out_of_sample_cv;
          return (
            <>
              <div className="evidence-lead fit-missed" role="note">
                <AlertTriangle size={20} />
                <div>
                  <strong className="fit-missed-title">
                    {d.real_data.mv.ashrae.cv_rmse_ok ? "Fit met" : "Fit missed"}
                    {holdCv != null
                      ? `: ${pct(holdCv, 2)} holdout CV vs ${pct(d.real_data.mv.ashrae.limits.cv_rmse, 0)} target`
                      : `: CV(RMSE) ${pct(d.real_data.mv.cv_rmse)} vs ${pct(d.real_data.mv.ashrae.limits.cv_rmse, 0)} threshold`}
                  </strong>
                  <p>
                    Real Korean steel-plant meter data ({num(d.real_data.dataset.rows)} readings, no heat log).{" "}
                    {uiText(d.real_data.mv.cv_rmse_label)}.
                    {hold &&
                      ` Holdout: ${pct(hold.out_of_sample_cv, 2)} CV out of sample on the last ${num(hold.test_days)} days (bias ${spct(hold.out_of_sample_bias, 1)}), trained on the first ${num(hold.train_days)}.`}
                  </p>
                  <p className="small">{uiText(d.real_data.mv.wording)}</p>
                </div>
                <ProvenanceTag value={d.real_data.provenance} />
              </div>

              <details className="method-box evidence-intro">
                <summary>How to read this page</summary>
                <p>
                  Foundry operations are simulated on the digital twin. MetroPT-3 and the UCI steel-plant check use real
                  third-party sensor readings. Indian tariff ₹ values on those readings, investment and scale-up results
                  are modelled; configured inputs are assumptions.
                  {fixtureMode
                    ? " Fixture mode is active: API values on this page are development examples, including the measured-data response."
                    : ""}
                </p>
              </details>

              <Card
                id="evidence-real"
                title="Real meter data · Korean steel plant (UCI 851)"
                sub={`${num(d.real_data.dataset.rows)} readings · ${d.real_data.dataset.interval_min}-minute meter data · DAEWOO Steel, Korea, 2018 · CC BY 4.0`}
                provenance={d.real_data.provenance}
                className="section-gap"
              >
                <div className="metric-grid four inset-metrics">
                  <Metric
                    label="Energy-weighted power factor"
                    value={num(d.real_data.power_factor.energy_weighted_pf, 3)}
                    provenance="measured"
                  />
                  <Metric
                    label="Peak energy exposure"
                    value={pct(d.real_data.tod.peak_kwh_share)}
                    provenance="measured"
                  />
                  <Metric
                    label="Night idle baseload"
                    value={num(d.real_data.idle_baseload.night_median_kw, 1)}
                    unit="kW"
                    provenance="measured"
                  />
                  <Metric
                    label="Load factor"
                    value={pct(d.real_data.demand.load_factor)}
                    provenance="measured"
                  />
                </div>
                <div className="grid-two">
                  <Plot
                    data={d.real_data.series.daily_profiles}
                    x="hour"
                    xType="number"
                    unit="kW"
                    series={[
                      { key: "weekday_kw", label: "Weekday" },
                      { key: "weekend_kw", label: "Weekend", color: "#898781" },
                    ]}
                    summary="Mean hourly weekday and weekend demand from measured Korean steel-plant readings. Clock is local to the source dataset."
                  />
                  <div className="stat-list">
                    <div>
                      <span>
                        Tariff counterfactual: TN PF compensation / year
                        <small>
                          {uiText(d.real_data.power_factor.pf_penalty_rule_text)}.{" "}
                          {uiText(d.real_data.power_factor.pf_penalty_basis)}{" "}
                          <ProvenanceTag value="modelled" />
                        </small>
                      </span>
                      <strong>{rs(d.real_data.power_factor.pf_penalty_rs_yr)}</strong>
                    </div>
                    <div>
                      <span>M&amp;V R²</span>
                      <strong>{num(d.real_data.mv.r2, 3)}</strong>
                    </div>
                    <div>
                      <span>CV(RMSE) · limit ≤25%</span>
                      <strong>{pct(d.real_data.mv.cv_rmse)}</strong>
                    </div>
                    <div>
                      <span>NMBE · limit ±10%</span>
                      <strong>{pct(d.real_data.mv.nmbe)}</strong>
                    </div>
                    <div>
                      <span>Prototype daily fit criteria</span>
                      <strong className={fitOk ? "" : "text-fail"}>
                        {fitOk ? "Met" : "Missed"}
                      </strong>
                    </div>
                    {hold && (
                      <div>
                        <span>
                          Out-of-sample CV · holdout
                          <small>
                            {dayRange(hold.test_period.start, hold.test_period.end)} · {num(hold.test_days)} days
                          </small>
                        </span>
                        <strong className={hold.out_of_sample_cv != null && hold.out_of_sample_cv > 0.25 ? "text-fail" : undefined}>
                          {pct(hold.out_of_sample_cv, 2)}
                        </strong>
                      </div>
                    )}
                  </div>
                </div>
                {d.real_data.assumptions.length > 0 && (
                  <details>
                    <summary>Method notes ({d.real_data.assumptions.length})</summary>
                    <ul>
                      {d.real_data.assumptions.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </Card>

              <div className="section-gap">
                <PublicEvidence
                  heat={reference.data?.lead_heat}
                  includeAirLeak={false}
                  includeSimulations={false}
                />
              </div>

              {/* SECTION 2: Simulation tests */}
              <div className="evidence-section-head" id="simulation-tests">
                <h2>Simulation tests</h2>
                <p>Paired digital-twin runs and synthetic stress tests against known ground truth.</p>
              </div>

              <PairedSimulationSection />

              <div className="grid-two section-gap">
                <Card
                  title="Heat detection against ground truth"
                  provenance="simulated"
                  action={<FlaskConical size={19} />}
                >
                  <div className="stat-list">
                    <div>
                      <span>Precision / recall</span>
                      <strong>
                        {pct(d.heat_detection.precision)} / {pct(d.heat_detection.recall)}
                      </strong>
                    </div>
                    <div>
                      <span>F1 score</span>
                      <strong>{num(d.heat_detection.f1, 3)}</strong>
                    </div>
                    <div>
                      <span>Median absolute kWh error</span>
                      <strong>{pct(d.heat_detection.median_abs_kwh_err_pct)}</strong>
                    </div>
                    <div>
                      <span>Median hold-time error</span>
                      <strong>{num(d.heat_detection.median_abs_hold_err_min, 1)} min</strong>
                    </div>
                    <div>
                      <span>Ground-truth heats</span>
                      <strong>{num(d.heat_detection.n_true)}</strong>
                    </div>
                  </div>
                </Card>
                <Card title="Reproducibility checks" provenance="modelled">
                  <ul className="verification-list">
                    <li>
                      <ShieldCheck size={19} />
                      <div>
                        <strong>
                          {d.scheduler.milp_equals_dp
                            ? "MILP equals DP"
                            : "MILP / DP mismatch"}
                        </strong>
                        <p>
                          {num(d.scheduler.cases_checked)} cases checked · production solve{" "}
                          {num(d.scheduler.production_solve_ms)} ms
                        </p>
                      </div>
                    </li>
                    <li>
                      <ShieldCheck size={19} />
                      <div>
                        <strong>
                          {d.round1_reproduced
                            ? "Legacy annual model reproduced exactly"
                            : "Legacy annual-model check not passed"}
                        </strong>
                        <p>Same configured assumptions; deterministic annual model.</p>
                      </div>
                    </li>
                    <li>
                      <FlaskConical size={19} />
                      <div>
                        <strong>
                          {d.tests
                            ? `${d.tests.label}: ${num(d.tests.passed)} of ${num(d.tests.total)} passed`
                            : "Test-run result not supplied"}
                        </strong>
                        <p>
                          {d.tests
                            ? `${Object.entries(d.tests.suites)
                                .map(([k, s]) => `${k} ${num(s.passed)}/${num(s.total)}`)
                                .join(" · ")} · ${d.tests.run_at}${d.tests.base_commit ? ` · commit ${d.tests.base_commit}${d.tests.dirty ? " plus uncommitted changes" : ""}` : ""}`
                            : "Use the commands below to run the current engine checks."}
                        </p>
                      </div>
                    </li>
                  </ul>
                </Card>
              </div>

              <Card
                title="Waste detective detection rates"
                sub="Events recovered from labelled twin ground truth"
                provenance="simulated"
                className="section-gap"
              >
                <Collapsible
                  phone={phone}
                  label={`Show ${Object.keys(d.detectives.by_type).length} event types`}
                >
                  <StackTable className="compact-stack">
                    <thead>
                      <tr>
                        <th>Event type</th>
                        <th>True events</th>
                        <th>Detected</th>
                        <th>Detection rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(d.detectives.by_type).map(([key, r]) => (
                        <tr key={key}>
                          <td data-label="Event type">{humanise(key)}</td>
                          <td data-label="True">{num(r.total)}</td>
                          <td data-label="Detected">{num(r.detected)}</td>
                          <td data-label="Rate">{pct(r.rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </StackTable>
                </Collapsible>
              </Card>

              {d.twin_phase_statistics && <PhaseStats s={d.twin_phase_statistics} />}

              {/* SECTION 3: Assumptions & reproduce */}
              <div className="evidence-section-head" id="assumptions">
                <h2>Assumptions &amp; reproduce</h2>
                <p>Searchable model inputs and commands to rebuild every check locally.</p>
              </div>

              <Card
                title="Assumptions register"
                sub="Search inputs, boundaries and sources."
                provenance="assumption"
                className="assumptions-card"
              >
                <Collapsible
                  phone={phone}
                  label={`Show the register (${num(d.assumptions.length)} inputs)`}
                >
                  <Assumptions rows={d.assumptions} collapsed={phone ? 6 : COLLAPSED} />
                </Collapsible>
              </Card>

              <Card
                title="Run it yourself"
                sub="Deterministic models. No LLM in the analysis path."
                provenance="modelled"
                action={<Terminal size={18} />}
                className="section-gap"
              >
                <p>
                  From the repository root, build the single-container product, run engine tests, or reproduce the
                  MetroPT-3 air-leak study from the verified UCI ZIP.
                </p>
                <pre>
                  <code>{commands}</code>
                </pre>
                <details>
                  <summary>Method notes</summary>
                  <ul>
                    <li>
                      The container serves the dashboard and API on http://localhost:7860.
                    </li>
                    <li>
                      The frontend does not execute these commands. Dataset attribution and analysis boundaries are
                      recorded alongside the engine.
                    </li>
                  </ul>
                </details>
              </Card>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
