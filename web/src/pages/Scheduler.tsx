import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MessageCircle } from "lucide-react";
import {
  useOptimise,
  useRenewables,
  useSchedule,
  useSimulate,
} from "../api/client";
import type { OptimiseRequest, Schedule } from "../api/types";
import { Gantt, Plot, todBands } from "../components/charts";
import {
  Card,
  ErrorCard,
  Metric,
  PageTitle,
  QueryView,
} from "../components/ui";
import { dayLabel, hour, num, rs, sentence } from "../lib/format";
import { phone } from "../components/WhatsApp";
function Workbench({
  initial,
  roofLimit,
}: {
  initial: Schedule;
  roofLimit: number | null;
}) {
  const [inputs, setInputs] = useState<OptimiseRequest>({
    n_heats: initial.inputs.n_heats,
    buffer_max: initial.inputs.buffer_max,
    mould_stock0: initial.inputs.mould_stock0,
    contract_demand_kva: initial.inputs.contract_demand_kva,
    solar_kwp: initial.inputs.solar_kwp,
    power_supplies: initial.inputs.power_supplies,
    peak_multiplier: 1.2,
  });
  const [result, setResult] = useState(initial);
  const solve = useOptimise();
  const send = useSimulate();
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
          if (ticket === sequence.current) setResult(d);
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
  const rolledFrom =
    result.rolled_from ??
    (result.day === initial.day ? initial.rolled_from : null);
  return (
    <>
      <div className="scheduler-layout">
        <Card
          id="schedule-controls"
          title="Constraints"
          sub="Production limits · changes re-solve automatically"
          provenance="assumption"
        >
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
        </Card>
        <div className="stack">
          <Card
            title="Heat plan · before and optimised"
            sub={
              solve.isPending
                ? "Solving updated constraints…"
                : `Plan for ${dayLabel(result.day, true)}`
            }
            provenance={result.provenance}
          >
            {rolledFrom && (
              <p className="muted-note">
                {dayLabel(rolledFrom)} is a non-production day; showing the next
                production day.
              </p>
            )}
            <Gantt
              baseline={result.baseline_slots.map((s) => s.start)}
              optimised={result.optimised_slots.map((s) => s.start)}
              minutes={result.inputs.heat_minutes}
            />
            {r.status === "infeasible" && (
              <p className="inline-error">
                No feasible schedule. Increase contract demand or mould
                capacity, or reduce heats.
              </p>
            )}
          </Card>
          <Card
            title="Production load and solar generation"
            provenance={result.provenance}
          >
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
              summary="Base and furnace demand, PV output and resulting grid demand. Contract demand converted to kW using the stated PF assumption."
            />
          </Card>
        </div>
      </div>
      {solve.isError && (
        <p className="inline-error" role="alert">
          Could not optimise. Showing the last successful plan.{" "}
          {solve.error.message}
        </p>
      )}
      <div className="metric-grid four section-gap">
        <Metric
          label="Energy-cost saving"
          value={rs(r.saving_rs, false)}
          unit="/day"
        />
        <Metric
          label="Annualised saving"
          value={rs(result.annual_saving_rs)}
          note="Schedule-only benefit; not additive to M&V"
        />
        <Metric
          label="Heats moved out of peak"
          value={num(r.heats_moved_out_of_peak)}
        />
        <Metric
          label="Solver status"
          value={sentence(r.status)}
          note={`${num(r.solve_ms)} ms · MILP / HiGHS`}
        />
      </div>
      <Card
        title={
          r.status === "optimal"
            ? `Solved to optimality in ${num(r.solve_ms)} ms (MILP, HiGHS)`
            : `Solver: ${r.status}`
        }
        provenance={result.provenance}
        className="section-gap"
      >
        <ul className="check-list">
          {r.binding_constraints.map((c) => (
            <li key={c}>
              <CheckCircle2 size={16} />
              {c}
            </li>
          ))}
        </ul>
        <button
          className="primary"
          disabled={send.isPending || r.status !== "optimal"}
          onClick={() => {
            window.dispatchEvent(new Event("urjalens:whatsapp"));
            send.mutate({ phone, text: "plan", lang: "en" });
          }}
        >
          <MessageCircle size={16} />
          Send plan to supervisor on WhatsApp
        </button>
        {send.isError && (
          <p role="alert" className="inline-error">
            Plan message failed. {send.error.message}
          </p>
        )}
      </Card>
      <details className="method-box section-gap">
        <summary>How the optimiser works</summary>
        <p>
          <strong>Objective:</strong> minimise time-of-day electricity cost for
          the requested production.
        </p>
        <p>
          <strong>Decision variables:</strong> choose the start slot and power
          supply for each heat.
        </p>
        <p>
          <strong>Constraints:</strong> do not overlap heats on one supply, keep
          enough moulds ready, respect mould storage, finish within the shift
          and stay below contract demand. Solar reduces imported electricity; no
          battery is assumed.
        </p>
      </details>
    </>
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
