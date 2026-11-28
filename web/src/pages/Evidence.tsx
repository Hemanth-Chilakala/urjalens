import { useState } from "react";
import { FlaskConical, Search, ShieldCheck, Terminal } from "lucide-react";
import { fixtureMode, useValidation } from "../api/client";
import type { Validation } from "../api/types";
import {
  Card,
  Metric,
  PageTitle,
  ProvenanceTag,
  QueryView,
  StackTable,
} from "../components/ui";
import { Plot } from "../components/charts";
import { humanise, num, pct, rs } from "../lib/format";
const COLLAPSED = 12;
const commands = [
  "docker build -t urjalens .",
  "docker run --rm -p 7860:7860 urjalens",
  "",
  "pip install -e engine && python -m pytest -q engine/tests",
].join("\n");
function Assumptions({ rows }: { rows: Validation["assumptions"] }) {
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const needle = search.trim().toLowerCase();
  const matches = needle
    ? rows.filter((a) =>
        `${a.group} ${a.name} ${a.source}`.toLowerCase().includes(needle),
      )
    : rows;
  // Searching always shows every match; otherwise the register is collapsed.
  const shown = needle || all ? matches : matches.slice(0, COLLAPSED);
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
        {!needle && rows.length > COLLAPSED && (
          <button aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${num(rows.length)} assumptions`}
          </button>
        )}
      </div>
    </>
  );
}
export default function Evidence() {
  const q = useValidation();
  return (
    <>
      <PageTitle
        title="Evidence"
        description="Real-data validation, twin ground truth and the assumptions register"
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
      <QueryView query={q}>
        {(d) => (
          <>
            <p className="evidence-lead">
              <ShieldCheck size={18} />
              <span>
                <strong>
                  Korean meter data: {num(d.real_data.dataset.rows)} readings ·
                  daily fit CV(RMSE) {pct(d.real_data.mv.cv_rmse)} · no heat
                  log
                </strong>
                <ProvenanceTag value={d.real_data.provenance} />
              </span>
            </p>
            <details className="method-box evidence-intro">
              <summary>How to read this page</summary>
              <p>
                Foundry operations are simulated on the digital twin. The UCI
                steel-plant check uses real meter readings. Indian tariff ₹
                values on those readings, investment and scale-up results are
                modelled; configured inputs are assumptions.
                {fixtureMode
                  ? " Fixture mode is active: all values on this page are development examples, including the measured-data response."
                  : ""}
              </p>
            </details>
            <Card
              id="evidence-real"
              title="Real meter data · UCI steel plant"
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
                      {d.real_data.power_factor.pf_penalty_rs_yr != null
                        ? "Tariff counterfactual: TN PF penalty / year"
                        : "Tariff counterfactual: kVAh penalty / year"}
                      <small>
                        {d.real_data.power_factor.pf_penalty_rs_yr != null
                          ? "TN HT PF rule (below 0.90) applied to the Korean readings' monthly PF"
                          : "Indian kVAh tariff applied to Korean readings"}{" "}
                        <ProvenanceTag value="modelled" />
                      </small>
                    </span>
                    <strong>
                      {rs(
                        d.real_data.power_factor.pf_penalty_rs_yr ??
                          d.real_data.power_factor.kvah_penalty_rs_yr,
                      )}
                    </strong>
                  </div>
                  <div>
                    <span>M&V R²</span>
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
                    <strong>
                      {d.real_data.mv.ashrae.cv_rmse_ok &&
                      d.real_data.mv.ashrae.nmbe_ok
                        ? "Met"
                        : "Not met"}
                    </strong>
                  </div>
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
                      {pct(d.heat_detection.precision)} /{" "}
                      {pct(d.heat_detection.recall)}
                    </strong>
                  </div>
                  <div>
                    <span>F1 score</span>
                    <strong>{num(d.heat_detection.f1, 3)}</strong>
                  </div>
                  <div>
                    <span>Median absolute kWh error</span>
                    <strong>
                      {pct(d.heat_detection.median_abs_kwh_err_pct)}
                    </strong>
                  </div>
                  <div>
                    <span>Median hold-time error</span>
                    <strong>
                      {num(d.heat_detection.median_abs_hold_err_min, 1)} min
                    </strong>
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
                        {num(d.scheduler.cases_checked)} cases checked ·
                        production solve {num(d.scheduler.production_solve_ms)}{" "}
                        ms
                      </p>
                    </div>
                  </li>
                  <li>
                    <ShieldCheck size={19} />
                    <div>
                      <strong>
                        {d.round1_reproduced
                          ? "Round-1 results reproduced"
                          : "Round-1 check not passed"}
                      </strong>
                      <p>
                        Same configured assumptions; deterministic annual model.
                      </p>
                    </div>
                  </li>
                  <li>
                    <FlaskConical size={19} />
                    <div>
                      <strong>
                        {d.tests
                          ? `${d.tests.passed}/${d.tests.total} tests passed`
                          : "Test-run result not supplied"}
                      </strong>
                      <p>
                        {d.tests
                          ? `Last run ${d.tests.run_at}`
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
            </Card>
            <Card
              title="Assumptions register"
              sub="Search inputs, boundaries and sources."
              provenance="assumption"
              className="section-gap"
            >
              <Assumptions rows={d.assumptions} />
            </Card>
            <Card
              title="Run it yourself"
              sub="Deterministic models. No LLM in the analysis path."
              provenance="modelled"
              action={<Terminal size={18} />}
              className="section-gap"
            >
              <p>
                From the repository root, build the single-container product or
                run the engine checks locally.
              </p>
              <pre>
                <code>{commands}</code>
              </pre>
              <details>
                <summary>Method notes</summary>
                <ul>
                  <li>
                    The container serves the dashboard and API on
                    http://localhost:7860.
                  </li>
                  <li>
                    The frontend does not execute these commands. Dataset
                    attribution and analysis boundaries are recorded alongside
                    the engine.
                  </li>
                </ul>
              </details>
            </Card>
          </>
        )}
      </QueryView>
    </>
  );
}
