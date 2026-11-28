import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, MessageCircle } from "lucide-react";
import { useOptimise, useRenewables, useSchedule } from "../api/client";
import type { OptimiseRequest, Schedule } from "../api/types";
import {
  BandLegend,
  bandSummary,
  Gantt,
  Plot,
  todBands,
} from "../components/charts";
import {
  Card,
  ErrorCard,
  Metric,
  PageTitle,
  QueryView,
} from "../components/ui";
import { openSimulator } from "../components/WhatsApp";
import { dayLabel, hour, num, rs, sentence } from "../lib/format";
import { PHONE, useMediaQuery } from "../lib/useMediaQuery";
const maxPeak = (s: Schedule) =>
  Math.max(
    1,
    ...s.bands.filter((b) => b.band === "peak").map((b) => b.multiplier),
  );
function Workbench({
  initial,
  roofLimit,
}: {
  initial: Schedule;
  roofLimit: number | null;
}) {
  const phone = useMediaQuery(PHONE);
  const [inputs, setInputs] = useState<OptimiseRequest>(() => ({
    n_heats: initial.inputs.n_heats,
    buffer_max: initial.inputs.buffer_max,
    mould_stock0: initial.inputs.mould_stock0,
    contract_demand_kva: initial.inputs.contract_demand_kva,
    solar_kwp: initial.inputs.solar_kwp,
    power_supplies: initial.inputs.power_supplies,
    peak_multiplier: maxPeak(initial),
  }));
  const [result, setResult] = useState(initial);
  // Inputs behind the displayed result; differs from `inputs` while stale.
  const [shownKey, setShownKey] = useState(() => JSON.stringify(inputs));
  const solve = useOptimise();
  const sequence = useRef(0);
  const lastInputs = useRef(JSON.stringify(inputs));
  useEffect(() => {
    const next = JSON.stringify(inputs);
    if (lastInputs.current === next) return;
    lastInputs.current = next;
    const ticket = ++sequence.current;
    const id = setTimeout(() => {
      solve.mutate(inputs, {
        onSuccess: (d) => {
          if (ticket !== sequence.current) return;
          setResult(d);
          setShownKey(next);
        },
      });
    }, 450);
    return () => clearTimeout(id);
  }, [inputs]);
  const controls: [
    keyof OptimiseRequest,
    string,
    number,
    number,
    number,
    string,
  ][] = [
    ["n_heats", "Heats", 8, 14, 1, "heats"],
    ["buffer_max", "Mould buffer", 1, 6, 1, "heats"],
    ["mould_stock0", "Initial mould stock", 0, 6, 1, "heats"],
    ["contract_demand_kva", "Contract demand", 1200, 2400, 50, "kVA"],
    ["solar_kwp", "Rooftop solar", 0, roofLimit ?? 0, 25, "kWp"],
    ["peak_multiplier", "Peak tariff multiplier", 1, 1.6, 0.05, "×"],
  ];
  const r = result.result;
  const stale = shownKey !== JSON.stringify(inputs);
  const pending = solve.isPending || stale;
  const feasible = r.status !== "infeasible" && r.starts.length > 0;
  const planId = result.plan_id;
  const canSend = !pending && feasible && !!planId;
  const sendHint = pending
    ? solve.isError
      ? "The displayed plan is stale: the last re-solve failed."
      : "Wait for the re-solve to finish."
    : !feasible
      ? "No feasible plan to send."
      : !planId
        ? "This solve has no plan id, so it cannot be sent."
        : `Sends plan ${planId}, exactly as shown, to this browser’s simulator.`;
  const ref = result.reference;
  const savingShown = r.saving_rs != null && ref?.feasible !== false;
  const cycle = result.heat_cycle;
  const minutes = cycle?.minutes ?? result.inputs.heat_minutes;
  const rolledFrom =
    result.rolled_from ??
    (result.day === initial.day ? initial.rolled_from : null);
  const sliders = (
    <div className="range-controls">
      {controls.map(([key, label, min, max, step, unit]) => (
        <label key={key} htmlFor={key}>
          <span>
            {label}
            <strong>
              {num(inputs[key], step < 1 ? 2 : 0)} {unit}
            </strong>
          </span>
          <input
            id={key}
            type="range"
            min={min}
            max={max}
            step={step}
            disabled={key === "solar_kwp" && roofLimit === null}
            value={inputs[key] ?? 0}
            onChange={(e) =>
              setInputs({ ...inputs, [key]: Number(e.target.value) })
            }
          />
          <small>
            {min}–{max} {unit}
          </small>
        </label>
      ))}
      {roofLimit === null && (
        <p>Solar sizing is unavailable until the roof limit loads.</p>
      )}
    </div>
  );
  const constraints = (
    <Card
      id="schedule-controls"
      title={phone ? undefined : "Constraints"}
      sub={phone ? undefined : "Production limits · changes re-solve automatically"}
      provenance={phone ? undefined : "assumption"}
      className="constraints-card"
    >
      {phone ? (
        <details className="constraints-details">
          <summary>
            Constraints · {num(inputs.n_heats)} heats ·{" "}
            {num(inputs.contract_demand_kva)} kVA · peak ×
            {num(inputs.peak_multiplier, 2)}
          </summary>
          {sliders}
        </details>
      ) : (
        sliders
      )}
    </Card>
  );
  const cycleNote = cycle ? (
    <p className="cycle-note">
      Heat cycle {num(cycle.minutes)} min incl. tap, from the twin’s furnace
      physics; melt ~{num(cycle.melt_kw)} kW, hold ~{num(cycle.hold_kw)} kW
      {result.inputs.slot_minutes
        ? ` · ${num(result.inputs.slot_minutes)}-min slots`
        : ""}
      .
    </p>
  ) : null;
  const planCard = (
    <Card
      title="Heat plan · reference and optimised"
      sub={
        pending
          ? "Solving updated constraints…"
          : `Next production day · ${dayLabel(result.day, true)}`
      }
      provenance={result.provenance}
    >
      {rolledFrom && (
        <p className="muted-note">
          {dayLabel(rolledFrom)} is a non-production day; showing the next
          production day.
        </p>
      )}
      {cycleNote}
      <Gantt
        baseline={result.baseline_slots.map((s) => s.start)}
        optimised={result.optimised_slots.map((s) => s.start)}
        minutes={minutes}
        bands={result.bands}
      />
      {r.status === "infeasible" && (
        <p className="inline-error">
          No feasible schedule. Increase contract demand or mould capacity, or
          reduce heats.
        </p>
      )}
    </Card>
  );
  const loadCard = (
    <Card title="Production load and solar generation" provenance={result.provenance}>
      <Plot
        data={result.load.map((p) => ({
          ...p,
          hour: hour(p.ts),
          net_kw:
            p.base_kw == null ||
            p.furnace_optimised_kw == null ||
            p.pv_kw == null
              ? null
              : Number(p.base_kw) +
                Number(p.furnace_optimised_kw) -
                Number(p.pv_kw),
        }))}
        x="hour"
        xType="number"
        xDomain={[0, 24]}
        unit="kW"
        series={[
          {
            key: "base_kw",
            label: "Base load",
            type: "area",
            color: "#898781",
            stack: "load",
          },
          {
            key: "furnace_optimised_kw",
            label: "Furnace",
            type: "area",
            step: true,
            stack: "load",
          },
          { key: "pv_kw", label: "PV generation", color: "#b67c05" },
          {
            key: "net_kw",
            label: "Net grid demand",
            color: "#0b3d2e",
            step: true,
            dash: true,
          },
        ]}
        bands={todBands(result.bands)}
        reference={{
          value: result.inputs.contract_demand_kva * 0.982,
          label: "CD × assumed PF 0.982",
        }}
        summary={`Base and furnace demand (per-slot heat profile), PV output and resulting grid demand. Contract demand converted to kW using the stated PF assumption. ${bandSummary(result.bands)}.`}
      />
      <BandLegend bands={result.bands} />
    </Card>
  );
  const strip = (
    <div className="schedule-strip" aria-label="Plan summary">
      <div>
        <strong>{num(result.inputs.n_heats)}</strong>
        <span>heats · {num(minutes)}-min cycle</span>
      </div>
      <div>
        <strong>{num(r.heats_moved_out_of_peak)}</strong>
        <span>peak starts moved</span>
      </div>
      <div>
        <strong>{savingShown ? rs(r.saving_rs, false) : "Not shown"}</strong>
        <span>
          {savingShown ? "/day vs reference" : "reference breaks a constraint"}
        </span>
      </div>
    </div>
  );
  const referenceCard = ref ? (
    <Card
      title="Reference plan"
      sub={sentence(ref.method)}
      provenance={result.provenance}
      className="section-gap"
      action={
        <span className={`chip ${ref.feasible ? "good" : "warning"}`}>
          {ref.feasible ? "Feasible" : "Breaks a constraint"}
        </span>
      }
    >
      <div className="grid-two reference-grid">
        <div>
          <h3 className="sub-heading">
            {ref.feasible
              ? "The saving is measured against this plan"
              : "Saving not shown"}
          </h3>
          {ref.violations.length ? (
            <ViolationList items={ref.violations} />
          ) : (
            <p className="small">
              Same constraints as the optimised plan; only the tariff is
              ignored.
            </p>
          )}
        </div>
        <div>
          <h3 className="sub-heading">Why not the usual start hours</h3>
          {ref.configured_violations.length ? (
            <ViolationList items={ref.configured_violations} />
          ) : (
            <p className="small">The usual start hours meet every constraint.</p>
          )}
        </div>
      </div>
    </Card>
  ) : null;
  const send = (
    <Card
      title={
        r.status === "optimal"
          ? `Solved to optimality in ${num(r.solve_ms)} ms (MILP, HiGHS)`
          : `Solver: ${r.status}`
      }
      provenance={result.provenance}
      className="section-gap"
    >
      {r.binding_constraints.length > 0 && (
        <ul className="check-list">
          {r.binding_constraints.map((c) => (
            <li key={c}>
              <CheckCircle2 size={16} />
              {c}
            </li>
          ))}
        </ul>
      )}
      <div className="send-row">
        <button
          className="primary"
          disabled={!canSend}
          onClick={() =>
            planId && openSimulator({ button_id: `plan:${planId}` })
          }
        >
          <MessageCircle size={16} />
          Send this plan to the supervisor (simulator)
        </button>
        <p className="small" role="status">
          {sendHint}
        </p>
      </div>
    </Card>
  );
  const metrics = (
    <div className="metric-grid four section-gap">
      <Metric
        label="Energy-cost saving"
        value={savingShown ? rs(r.saving_rs, false) : "Not shown"}
        unit={savingShown ? "/day" : undefined}
        note={
          savingShown
            ? "Against the tariff-blind reference plan"
            : "The reference plan breaks a constraint"
        }
      />
      <Metric
        label="Annualised saving"
        value={savingShown ? rs(result.annual_saving_rs) : "Not shown"}
        note="Schedule-only benefit; not additive to the twin estimate"
      />
      <Metric
        label="Heats moved out of peak"
        value={num(r.heats_moved_out_of_peak)}
        note="Peak-band starts, reference minus optimised"
      />
      <Metric
        label="Solver status"
        value={sentence(r.status)}
        note={`${num(r.solve_ms)} ms · MILP / HiGHS`}
      />
    </div>
  );
  return (
    <>
      {phone ? (
        <div className="stack">
          {strip}
          {planCard}
          {constraints}
          {loadCard}
        </div>
      ) : (
        <div className="scheduler-layout">
          {constraints}
          <div className="stack">
            {planCard}
            {loadCard}
          </div>
        </div>
      )}
      {solve.isError && (
        <p className="inline-error" role="alert">
          Could not optimise. Showing the last successful plan.{" "}
          {solve.error.message}
        </p>
      )}
      {metrics}
      {referenceCard}
      {send}
      <details className="method-box section-gap">
        <summary>How the optimiser works</summary>
        <p>
          <strong>Objective:</strong> minimise time-of-day electricity cost for
          the requested production.
        </p>
        <p>
          <strong>Decision variables:</strong> choose the start slot and power
          supply for each heat. Each heat uses a per-slot power profile: melt
          power while melting, hold power while holding, zero at tap.
        </p>
        <p>
          <strong>Constraints:</strong> do not overlap heats on one supply, keep
          enough moulds ready, respect mould storage, finish within the shift
          and stay below contract demand. Solar reduces imported electricity; no
          battery is assumed.
        </p>
        <p>
          <strong>Reference:</strong> the same model with a flat tariff and an
          objective of staying close to the usual start hours. A saving is
          reported only when that reference is feasible.
        </p>
      </details>
    </>
  );
}
function ViolationList({ items }: { items: string[] }): ReactNode {
  return (
    <ul className="violation-list">
      {items.map((v) => (
        <li key={v}>
          <AlertTriangle size={14} />
          {v}
        </li>
      ))}
    </ul>
  );
}
export default function Scheduler() {
  const q = useSchedule();
  const roof = useRenewables();
  return (
    <>
      <PageTitle
        title="Scheduler"
        description="Next production day’s melting plan against ToD tariff, mould capacity and contract demand"
        provenance="modelled"
      />
      <QueryView query={q}>
        {(d) => (
          <Workbench
            initial={d}
            roofLimit={roof.data?.solar.roof_limit_kwp ?? null}
          />
        )}
      </QueryView>
      {roof.isError && (
        <ErrorCard error={roof.error} retry={() => void roof.refetch()} />
      )}
    </>
  );
}
