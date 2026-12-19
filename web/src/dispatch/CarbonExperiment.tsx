import { useEffect, useMemo, useState } from "react";
import { FlaskConical, Loader2, Play, Plus, Trash2 } from "lucide-react";
import { ApiError, fixtureMode } from "../api/client";
import { amber, BandLegend, grey, Plot, todBands } from "../components/charts";
import { Card, ErrorCard, Metric } from "../components/ui";
import { hour, num, pct, rs, sentence, time, uiText } from "../lib/format";
import { useDispatchPresets, useDispatchRun } from "./api";
import {
  abatementCost,
  buildRequest,
  frontierRows,
  gridWindow,
  hourLabel,
  removeWindow,
  requestKey,
  setEnd,
  splitWindow,
  windowProblem,
  type DispatchPlan,
  type DispatchResult,
  type GridWindow,
  type RateWindow,
  type UserTariff,
} from "./model";
import "./dispatch.css";

type Win = { start_hour: number; end_hour: number };

/** Contiguous hour-window table: edit end hours and values, split or merge rows. */
function WindowEditor<W extends Win>({
  id,
  windows,
  value,
  setValue,
  label,
  step,
  max,
  maxWindows,
  onChange,
}: {
  id: string;
  windows: W[];
  value: (w: W) => number;
  setValue: (w: W, v: number) => W;
  label: string;
  step: number;
  max: number;
  maxWindows: number;
  onChange: (w: W[]) => void;
}) {
  return (
    <div className="table-scroll">
      <table className="sens-table dispatch-windows">
        <thead>
          <tr>
            <th>From</th>
            <th>To (h)</th>
            <th>{label}</th>
            <th>
              <span className="sr-only">Row actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {windows.map((w, i) => (
            <tr key={`${i}-${w.start_hour}`}>
              <td data-label="From">{hourLabel(w.start_hour)}</td>
              <td data-label="To">
                {i === windows.length - 1 ? (
                  "24:00"
                ) : (
                  <input
                    aria-label={`${id} row ${i + 1} end hour`}
                    className="dispatch-input"
                    type="number"
                    min={w.start_hour + 0.25}
                    max={windows[i + 1].end_hour - 0.25}
                    step={0.25}
                    value={w.end_hour}
                    onChange={(e) =>
                      onChange(setEnd(windows, i, Number(e.target.value)))
                    }
                  />
                )}
              </td>
              <td data-label={label}>
                <input
                  aria-label={`${id} row ${i + 1} ${label}`}
                  className="dispatch-input"
                  type="number"
                  min={0}
                  max={max}
                  step={step}
                  value={value(w)}
                  onChange={(e) =>
                    onChange(
                      windows.map((x, j) =>
                        j === i ? setValue(x, Number(e.target.value)) : x,
                      ),
                    )
                  }
                />
              </td>
              <td className="dispatch-row-actions">
                <button
                  type="button"
                  className="icon-button"
                  title="Split this window"
                  aria-label={`Split ${id} row ${i + 1}`}
                  disabled={windows.length >= maxWindows || w.end_hour - w.start_hour < 0.5}
                  onClick={() => onChange(splitWindow(windows, i))}
                >
                  <Plus size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  title="Merge into the neighbouring window"
                  aria-label={`Remove ${id} row ${i + 1}`}
                  disabled={windows.length <= 1}
                  onClick={() => onChange(removeWindow(windows, i))}
                >
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PLAN_COLORS: Record<DispatchPlan["key"], string> = {
  tariff: "#0b3d2e",
  carbon: "#0b5e0b",
  state_tariff: "#5b6fa8",
  default: grey,
};

function PlanTable({ r }: { r: DispatchResult }) {
  const user = !!r.state_tariff;
  return (
    <div className="table-scroll">
      <table className="sens-table dispatch-plans">
        <thead>
          <tr>
            <th>Plan</th>
            <th>Energy charge</th>
            {user && <th>User tariff</th>}
            <th>Grid CO2</th>
            <th>Grid import</th>
            <th>PV used</th>
            <th>Furnace on PV</th>
            <th>PV spilled</th>
            <th>Heats</th>
          </tr>
        </thead>
        <tbody>
          {r.plans.map((p) =>
            p.feasible ? (
              <tr key={p.key} className={p.key === "carbon" ? "primary-row" : undefined}>
                <td data-label="Plan">
                  <span className="dispatch-swatch" style={{ background: PLAN_COLORS[p.key] }} />
                  {p.label}
                  {p.status === "time_limit" && (
                    <span className="chip warning">Time limit</span>
                  )}
                </td>
                <td data-label="Energy charge">{rs(p.energy_rs, false)}</td>
                {user && <td data-label="User tariff">{rs(p.state_energy_rs, false)}</td>}
                <td data-label="Grid CO2">{num(p.carbon_kg)} kg</td>
                <td data-label="Grid import">{num(p.grid_import_kwh)} kWh</td>
                <td data-label="PV used">
                  {num(p.pv_self_use_kwh)} kWh
                  {p.pv_self_use_share != null ? ` (${pct(p.pv_self_use_share, 0)})` : ""}
                </td>
                <td data-label="Furnace on PV">{num(p.furnace_on_pv_kwh)} kWh</td>
                <td data-label="PV spilled">{num(p.pv_spilled_kwh)} kWh</td>
                <td data-label="Heats">{num(p.heats)}</td>
              </tr>
            ) : (
              <tr key={p.key}>
                <td data-label="Plan">{p.label}</td>
                <td colSpan={user ? 8 : 7}>
                  No feasible plan ({sentence(p.status)}).
                  {p.violations?.length ? ` ${uiText(p.violations[0])}` : ""}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

function Results({ r }: { r: DispatchResult }) {
  const by = Object.fromEntries(r.plans.map((p) => [p.key, p])) as Partial<
    Record<DispatchPlan["key"], DispatchPlan>
  >;
  const tariff = by.tariff;
  const carbon = by.carbon;
  const c = r.comparison;
  const frontier = frontierRows(r.frontier);
  const chartPlans = r.plans.filter((p) => p.feasible && p.key !== "default");
  const userCost =
    tariff && by.state_tariff?.feasible ? abatementCost(tariff, by.state_tariff) : null;
  const load = useMemo(
    () => r.series.map((row) => ({ ...row, hour: hour(String(row.ts)) })),
    [r.series],
  );
  return (
    <>
      {c ? (
        <p className="plan-headline">{uiText(c.text)}</p>
      ) : (
        <p className="plan-headline">
          No comparison: the tariff or carbon plan is infeasible under these limits.
        </p>
      )}
      {c && (
        <div className="metric-grid four section-gap">
          <Metric
            label="Grid CO2 avoided"
            value={num(c.carbon_saved_kg)}
            unit="kg/day"
            note={`Carbon plan vs tariff plan, ${num(r.n_heats)} heats each`}
          />
          <Metric
            label="Extra energy charge"
            value={rs(c.extra_energy_rs, false)}
            unit="/day"
            note={`Configured tariff (${r.tariff_name})`}
          />
          <Metric
            label="Implied cost of CO2 avoided"
            value={c.rs_per_t_co2 != null ? rs(c.rs_per_t_co2, false) : "—"}
            unit={c.rs_per_t_co2 != null ? "/t CO2" : undefined}
            note={
              c.rs_per_t_co2 == null
                ? "No CO2 avoided under this scenario"
                : c.rs_per_t_co2 <= 0
                  ? "Negative: the carbon plan is also cheaper"
                  : "Extra ₹ ÷ t CO2 avoided"
            }
          />
          <Metric
            label="Furnace energy on PV"
            value={`${c.furnace_on_pv_change_kwh >= 0 ? "+" : ""}${num(c.furnace_on_pv_change_kwh)}`}
            unit="kWh"
            note={`Grid import ${c.grid_import_change_kwh >= 0 ? "+" : ""}${num(c.grid_import_change_kwh)} kWh`}
          />
        </div>
      )}
      <h3 className="sub-heading section-gap">Plans at the same throughput</h3>
      <PlanTable r={r} />
      {c && !c.same_throughput && (
        <p className="inline-error" role="alert">
          Throughput differs between plans; do not compare these numbers.
        </p>
      )}
      {userCost != null && (
        <p className="small">
          The user-tariff plan avoids CO2 against the tariff plan at {rs(userCost, false)}/t on
          the configured tariff.
        </p>
      )}
      <div className="grid-two section-gap dispatch-charts">
        <div>
          <h3 className="sub-heading">Cost–carbon trade-off</h3>
          {frontier.length >= 2 && c && c.carbon_saved_kg > 0.5 ? (
            <Plot
              data={[...frontier]
                .sort((a, b) => a.carbon_kg - b.carbon_kg)
                .map((p) => ({ carbon_kg: p.carbon_kg, energy_rs: p.energy_rs, point: p.energy_rs }))}
              x="carbon_kg"
              xType="number"
              unit="₹/day"
              height={230}
              series={[
                { key: "energy_rs", label: "Least-cost plan at this CO2", color: PLAN_COLORS.tariff },
                { key: "point", label: "Solved plans", type: "scatter", color: PLAN_COLORS.carbon },
              ]}
              summary={`Energy charge (₹/day) of the least-cost plan for each grid-CO2 cap (kg/day), from the carbon plan (${num(carbon?.carbon_kg)} kg) to the tariff plan (${num(tariff?.carbon_kg)} kg).`}
            />
          ) : (
            <p className="small">
              No trade-off to draw: under this scenario the tariff plan already has the lowest
              grid CO2 (or a plan is infeasible).
            </p>
          )}
          {frontier.length > 0 && (
            <div className="table-scroll">
              <table className="sens-table">
                <thead>
                  <tr>
                    <th>Point</th>
                    <th>Grid CO2</th>
                    <th>Energy charge</th>
                  </tr>
                </thead>
                <tbody>
                  {frontier.map((p) => (
                    <tr key={`${p.source}-${p.share}`}>
                      <td data-label="Point">
                        {p.source === "tariff"
                          ? "Tariff plan"
                          : p.source === "carbon"
                            ? "Carbon plan"
                            : `${pct(p.share, 0)} of the CO2 gap closed`}
                      </td>
                      <td data-label="Grid CO2">{num(p.carbon_kg)} kg</td>
                      <td data-label="Energy charge">{rs(p.energy_rs, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div>
          <h3 className="sub-heading">Grid import and solar by slot</h3>
          <Plot
            data={load}
            x="hour"
            xType="number"
            xDomain={[0, 24]}
            unit="kW"
            rightUnit="t/MWh"
            height={230}
            series={[
              ...chartPlans.map((p) => ({
                key: `import_${p.key}_kw`,
                label: `Import · ${p.label}`,
                color: PLAN_COLORS[p.key],
                step: true,
                dash: p.key !== "carbon",
              })),
              { key: "pv_kw", label: "PV generation", color: amber },
              {
                key: "ef_t_per_mwh",
                label: "Scenario grid factor",
                color: "#a35a5a",
                axis: "right" as const,
                step: true,
                dash: true,
              },
            ]}
            bands={r.bands ? todBands(r.bands) : []}
            summary={`Grid import per ${num(r.slot_minutes)}-minute slot for each plan, modelled PV for ${num(r.solar_kwp)} kWp and the scenario grid factor (right axis).`}
          />
          {r.bands && <BandLegend bands={r.bands} />}
        </div>
      </div>
      <h3 className="sub-heading section-gap">Heat starts</h3>
      <div className="table-scroll">
        <table className="sens-table dispatch-starts">
          <thead>
            <tr>
              <th>Plan</th>
              <th>Starts (IST)</th>
            </tr>
          </thead>
          <tbody>
            {r.plans
              .filter((p) => p.feasible)
              .map((p) => (
                <tr key={p.key}>
                  <td data-label="Plan">{p.label}</td>
                  <td data-label="Starts" className="dispatch-wrap">
                    {(p.starts ?? []).map((s) => time(s)).join(" · ")}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        {uiText(r.note)} {num(r.n_heats)} heats of {num(r.kwh_per_heat, 1)} kWh on{" "}
        {num(r.slot_minutes)}-minute slots; solved in {num(r.solve_ms / 1000, 1)} s.
      </p>
    </>
  );
}

const copyTariff = (
  t: { name: string; billing_unit: "kWh" | "kVAh"; windows: RateWindow[] },
): UserTariff => ({
  name: "My tariff scenario",
  billing_unit: t.billing_unit,
  windows: t.windows.map((w) => ({
    start_hour: w.start_hour,
    end_hour: w.end_hour,
    rs_per_unit: Math.round(w.rs_per_unit * 10000) / 10000,
  })),
});

/** Optional experiment on the Scheduler page: tariff vs grid-carbon objective
 * at the same throughput. Nothing is fetched or solved until it is opened and
 * run; it never changes the default plan. */
export default function CarbonExperiment({ roofLimit }: { roofLimit: number | null }) {
  const [open, setOpen] = useState(false);
  const presets = useDispatchPresets(open && !fixtureMode);
  const run = useDispatchRun();
  const [presetKey, setPresetKey] = useState("illustrative_solar_dip");
  const [grid, setGrid] = useState<GridWindow[]>([]);
  const [edited, setEdited] = useState(false);
  const maxKwp = Math.max(0, roofLimit ?? 0);
  const [solarKwp, setSolarKwp] = useState(() => Math.min(200, maxKwp));
  const [frontierPoints, setFrontierPoints] = useState(3);
  const [tariffOn, setTariffOn] = useState(false);
  const [tariff, setTariff] = useState<UserTariff | null>(null);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const p = presets.data;
  const preset = p?.grid.find((g) => g.key === presetKey) ?? p?.grid[0];
  useEffect(() => {
    if (preset && !grid.length) setGrid(preset.windows.map(gridWindow));
  }, [preset, grid.length]);
  useEffect(() => {
    if (roofLimit != null) setSolarKwp((v) => Math.min(v || Math.min(200, roofLimit), roofLimit));
  }, [roofLimit]);
  const limits = p?.limits;
  const gridProblem = limits
    ? windowProblem(grid, (w) => w.t_co2_per_mwh, limits.max_ef_t_per_mwh, limits.max_windows)
    : null;
  const tariffProblem =
    tariffOn && tariff && limits
      ? windowProblem(tariff.windows, (w) => w.rs_per_unit, limits.max_rate_rs_per_unit, limits.max_windows) ??
        (tariff.name.trim() ? null : "Name the tariff scenario.")
      : null;
  const body =
    preset && grid.length
      ? buildRequest({
          solarKwp,
          preset,
          edited,
          grid,
          frontierPoints,
          tariff: tariffOn ? tariff : null,
        })
      : null;
  const key = body ? requestKey(body) : null;
  const stale = !!run.data && shownKey !== key;
  const problem = gridProblem ?? tariffProblem;
  const start = () => {
    if (!body || problem) return;
    const k = key;
    run.mutate(body, { onSuccess: () => setShownKey(k) });
  };
  const errorText =
    run.error instanceof ApiError && run.error.status === 422
      ? `The server rejected these inputs: ${run.error.message}`
      : run.error?.message;
  return (
    <Card
      id="carbon-experiment"
      title="Carbon-aware solar experiment"
      sub="Optional · tariff vs grid-carbon objective at the same throughput · the default plan above is unchanged"
      provenance="modelled"
      className="section-gap dispatch-card"
      action={<span className="chip info">Experiment · not stored</span>}
    >
      {!open ? (
        <div className="dispatch-intro">
          <p className="small">
            Re-solves the same heat-start model (same heats, cycle, mould, buffer and
            contract-demand limits) once to minimise the energy charge and once to minimise
            grid CO2 under grid factors you choose, with modelled rooftop PV. Optionally adds a
            second tariff with rates you enter. Grid factors are a scenario, not hourly grid data.
          </p>
          <button type="button" onClick={() => setOpen(true)}>
            <FlaskConical size={15} />
            Open experiment
          </button>
        </div>
      ) : fixtureMode ? (
        <p className="small">
          This experiment needs the live API (it runs the MILP); it is not available with
          development fixtures.
        </p>
      ) : presets.isPending ? (
        <p className="pending-note" role="status">
          <Loader2 size={15} className="spin" />
          Loading scenario presets…
        </p>
      ) : presets.isError ? (
        <ErrorCard error={presets.error} retry={() => void presets.refetch()} />
      ) : p && preset ? (
        <>
          <div className="grid-two dispatch-setup">
            <section>
              <h3 className="sub-heading">Solar and grid-carbon scenario</h3>
              <div className="range-controls">
                <label htmlFor="dispatch-kwp">
                  <span>
                    Rooftop solar
                    <strong>{num(solarKwp)} kWp</strong>
                  </span>
                  <input
                    id="dispatch-kwp"
                    type="range"
                    min={0}
                    max={maxKwp}
                    step={25}
                    disabled={roofLimit === null}
                    value={solarKwp}
                    onChange={(e) => setSolarKwp(Number(e.target.value))}
                  />
                  <small>
                    0–{num(maxKwp)} kWp (roof limit){roofLimit === null ? " · loading roof limit" : ""}
                  </small>
                </label>
              </div>
              <div className="filters dispatch-filters">
                <label>
                  Grid-factor preset
                  <select
                    value={preset.key}
                    onChange={(e) => {
                      const next = p.grid.find((g) => g.key === e.target.value);
                      setPresetKey(e.target.value);
                      if (next) setGrid(next.windows.map(gridWindow));
                      setEdited(false);
                    }}
                  >
                    {p.grid.map((g) => (
                      <option key={g.key} value={g.key}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Trade-off points
                  <select
                    value={frontierPoints}
                    onChange={(e) => setFrontierPoints(Number(e.target.value))}
                  >
                    {Array.from({ length: p.limits.max_frontier_points + 1 }, (_, i) => (
                      <option key={i} value={i}>
                        {i === 0 ? "None (fastest)" : `${i} between the plans`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="small">
                <span className={`chip ${preset.kind.includes("assumption") ? "warning" : "neutral"}`}>
                  {sentence(preset.kind)}
                </span>{" "}
                {uiText(preset.basis)}
                {edited ? " Edited by you." : ""}
              </p>
              <WindowEditor
                id="Grid factor"
                windows={grid}
                value={(w) => w.t_co2_per_mwh}
                setValue={(w, v) => ({ ...w, t_co2_per_mwh: v })}
                label="t CO2/MWh"
                step={0.01}
                max={p.limits.max_ef_t_per_mwh}
                maxWindows={p.limits.max_windows}
                onChange={(w) => {
                  setGrid(w);
                  setEdited(true);
                }}
              />
              {gridProblem && (
                <p className="inline-error" role="alert">
                  Grid factors: {gridProblem}
                </p>
              )}
            </section>
            <section>
              <h3 className="sub-heading">Second tariff scenario (optional)</h3>
              <label className="dispatch-check">
                <input
                  type="checkbox"
                  checked={tariffOn}
                  onChange={(e) => {
                    setTariffOn(e.target.checked);
                    if (e.target.checked && !tariff) setTariff(copyTariff(p.configured_tariff));
                  }}
                />
                Also solve and price a tariff with rates I enter
              </label>
              {tariffOn && tariff ? (
                <>
                  <p className="small">
                    Starting values are a copy of the configured tariff ({uiText(p.configured_tariff.name)})
                    so the table is complete; replace them with the rates you want to test. These are
                    your inputs, not an official tariff of any state. Energy charges only.
                  </p>
                  <div className="filters dispatch-filters">
                    <label>
                      Scenario name
                      <input
                        className="dispatch-input wide"
                        type="text"
                        maxLength={80}
                        value={tariff.name}
                        onChange={(e) => setTariff({ ...tariff, name: e.target.value })}
                      />
                    </label>
                    <label>
                      Billed unit
                      <select
                        value={tariff.billing_unit}
                        onChange={(e) =>
                          setTariff({ ...tariff, billing_unit: e.target.value as "kWh" | "kVAh" })
                        }
                      >
                        <option value="kWh">₹/kWh</option>
                        <option value="kVAh">₹/kVAh (kWh ÷ assumed PF)</option>
                      </select>
                    </label>
                  </div>
                  <WindowEditor
                    id="Tariff"
                    windows={tariff.windows}
                    value={(w) => w.rs_per_unit}
                    setValue={(w, v) => ({ ...w, rs_per_unit: v })}
                    label={`₹/${tariff.billing_unit}`}
                    step={0.05}
                    max={p.limits.max_rate_rs_per_unit}
                    maxWindows={p.limits.max_windows}
                    onChange={(w) => setTariff({ ...tariff, windows: w })}
                  />
                  {tariffProblem && (
                    <p className="inline-error" role="alert">
                      Tariff: {tariffProblem}
                    </p>
                  )}
                </>
              ) : (
                <p className="small">
                  Off. The comparison uses the configured tariff ({uiText(p.configured_tariff.name)}).
                </p>
              )}
            </section>
          </div>
          <div className="send-row">
            <button
              type="button"
              className="primary"
              disabled={!body || !!problem || run.isPending}
              onClick={start}
            >
              {run.isPending ? <Loader2 size={15} className="spin" /> : <Play size={15} />}
              {run.data ? "Re-run experiment" : "Run experiment"}
            </button>
          </div>
          <p className="small" role="status">
            {run.isPending
              ? "Solving several MILPs on the server (typically a few seconds)…"
              : stale
                ? "Inputs changed: the results below are for the previous inputs. Re-run to update."
                : "Runs only when you click; identical runs are served from the server cache."}
          </p>
          {run.isError && (
            <p className="inline-error" role="alert">
              Could not run the experiment. {errorText}
            </p>
          )}
          {run.data && (
            <div className={stale ? "dispatch-stale" : undefined}>
              <Results r={run.data} />
            </div>
          )}
          <details className="method-box section-gap">
            <summary>Assumptions, constraints and limits of this experiment</summary>
            <p>
              <strong>Objectives:</strong> tariff plan = least energy charge, ties broken by lower
              grid CO2; carbon plan = least grid CO2, ties broken by lower energy charge; trade-off
              points = least energy charge with grid CO2 capped between the two.
            </p>
            <ul className="dispatch-list">
              {p.constraints.map((x) => (
                <li key={x}>{uiText(x)}</li>
              ))}
            </ul>
            <ul className="dispatch-list">
              {p.assumptions.map((x) => (
                <li key={x}>{uiText(x)}</li>
              ))}
            </ul>
            <p>
              The default next-day plan, its saving and approval are not affected. Experiment
              results are not stored or sent to the supervisor.
            </p>
          </details>
        </>
      ) : null}
    </Card>
  );
}
