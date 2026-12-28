import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MessageCircle,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  useApproval,
  useApprove,
  useOptimise,
  usePlant,
  useRenewables,
  useSchedule,
  useSensitivity,
} from "../api/client";
import type {
  OptimiseRequest,
  PlanApproval,
  Schedule,
  ScheduleExplanation,
  SensitivityRow,
} from "../api/types";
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
  ProvenanceTag,
  QueryView,
} from "../components/ui";
import { openSimulator } from "../components/WhatsApp";
import CarbonExperiment from "../dispatch/CarbonExperiment";
import {
  dateTime,
  dayLabel,
  hour,
  num,
  pct,
  rs,
  sentence,
  time,
  uiText,
} from "../lib/format";
import { PHONE, useMediaQuery } from "../lib/useMediaQuery";
const maxPeak = (s: Schedule) =>
  Math.max(
    1,
    ...s.bands.filter((b) => b.band === "peak").map((b) => b.multiplier),
  );
/** One headline sentence from the explanation, e.g. "580 kWh of melting
 * leaves the peak = 580 × ₹7.50 × 25% = ₹1,088/day". */
/** Which limit stops the plan, and the one change that helps. */
function limitAdvice(result: Schedule) {
  const { n_heats, slot_minutes, power_supplies, contract_demand_kw } = result.inputs;
  const { minutes, profile_kw } = result.heat_cycle;
  const shift = result.infeasible?.shift_minutes;
  const supplies = Math.max(1, power_supplies ?? 1);
  if (shift && minutes) {
    const fits = Math.floor(shift / minutes) * supplies;
    if (n_heats > fits)
      return `Furnace time is the limit. This shift fits at most ${num(fits)} heats of ${num(minutes)} minutes on ${supplies === 1 ? "one supply" : `${num(supplies)} supplies`}. Move a heat to another shift.`;
  }
  const base = result.load.flatMap((p) => (p.base_kw == null ? [] : [Number(p.base_kw) - Number(p.pv_kw ?? 0)]));
  const oneMelt = Math.max(0, ...(profile_kw ?? [])) + (base.length ? Math.min(...base) : 0);
  if (contract_demand_kw != null && oneMelt > contract_demand_kw)
    return `Contract demand is the limit. One melt with the rest of the plant needs about ${num(oneMelt)} kW and the limit is ${num(contract_demand_kw)} kW. Raise the contract demand.`;
  return `The shift is long enough, so moulds or contract demand are the limit. Start with more moulds ready, or let more moulds wait, and check the ${num(slot_minutes)}-minute plan again.`;
}

function headline(x: ScheduleExplanation | null): string | null {
  if (!x) return null;
  const terms = x.terms.filter((t) => Math.abs(t.rs) > 0.5);
  if (!terms.length)
    return `No furnace energy leaves the peak band: ${rs(x.saving_rs ?? 0, false)}/day`;
  const t = terms[0];
  if (terms.length === 1 && t.band === "peak" && x.rs_per_kwh != null)
    return `${num(t.kwh_moved_out)} kWh of melting leaves the peak = ${num(t.kwh_moved_out)} × ${rs(x.rs_per_kwh, false, 2)} × ${pct(t.multiplier - 1, 0)} = ${rs(x.saving_rs, false)} on this simulated day`;
  return uiText(x.napkin);
}
/** Human text for the server's approval result (P3 plan store). */
function approvalText(a: PlanApproval | undefined, error: unknown) {
  if (a?.status === "approved")
    return {
      ok: true,
      text: `Approved for ${dayLabel(a.day ?? "")} at ${dateTime(a.approved_at ?? "")} IST in this session${a.replaces ? `; replaces plan ${a.replaces}` : ""}.`,
    };
  if (a?.status === "already_approved")
    return { ok: true, text: "Already approved: nothing changed (approval is idempotent)." };
  if (error instanceof ApiError) {
    const reason = (error.body as PlanApproval | null)?.reason;
    const why: Record<string, string> = {
      stale: "the data changed since this plan was computed (stale). Re-solve, then approve.",
      expired: "its first planned start has passed (expired).",
      superseded: "a newer plan for the same day and inputs exists (superseded).",
      unknown: "this session cannot see that plan id.",
    };
    return { ok: false, text: `Not approved: ${why[reason ?? ""] ?? error.message}` };
  }
  if (error instanceof Error) return { ok: false, text: `Not approved: ${error.message}` };
  return null;
}
function Workbench({
  initial,
  roofLimit,
  shiftEnd,
}: {
  initial: Schedule;
  roofLimit: number | null;
  shiftEnd: number;
}) {
  const phone = useMediaQuery(PHONE);
  const [inputs, setInputs] = useState<OptimiseRequest>(() => ({
    n_heats: initial.inputs.n_heats,
    buffer_max: initial.inputs.buffer_max,
    mould_stock0: initial.inputs.mould_stock0,
    contract_demand_kva: initial.inputs.contract_demand_kva,
    solar_kwp: initial.inputs.solar_kwp,
    peak_multiplier: maxPeak(initial),
  }));
  const [result, setResult] = useState(initial);
  // The inputs behind the displayed result; differs from `inputs` while stale.
  const [shownKey, setShownKey] = useState(() => JSON.stringify(inputs));
  const solve = useOptimise();
  const approve = useApprove();
  const sequence = useRef(0);
  const lastInputs = useRef(JSON.stringify(inputs));
  useEffect(() => {
    const next = JSON.stringify(inputs);
    if (lastInputs.current === next) return;
    lastInputs.current = next;
    const ticket = ++sequence.current;
    const id = setTimeout(() => {
      // Only the changed inputs are sent: an n_heats in the request switches
      // the server to mould supply matched to the heat count (disclosed).
      const changed = Object.fromEntries(
        Object.entries(inputs).filter(
          ([k, v]) =>
            v !==
            (k === "peak_multiplier"
              ? maxPeak(initial)
              : initial.inputs[k as keyof Schedule["inputs"]]),
        ),
      ) as OptimiseRequest;
      solve.mutate(changed, {
        onSuccess: (d) => {
          if (ticket !== sequence.current) return;
          setResult(d);
          setShownKey(next);
          approve.reset();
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
    ["buffer_max", "Moulds that can wait", 1, 6, 1, "heats"],
    ["mould_stock0", "Moulds ready at the start", 0, 6, 1, "heats"],
    ["contract_demand_kva", "Contract demand", 1200, 2400, 50, "kVA"],
    ["solar_kwp", "Rooftop solar", 0, roofLimit ?? 0, 25, "kWp"],
    ["peak_multiplier", "Peak price", 1, 1.6, 0.05, "×"],
  ];
  const r = result.result;
  const stale = shownKey !== JSON.stringify(inputs);
  const pending = solve.isPending || stale;
  const infeasible = result.infeasible ?? (r.status === "infeasible" ? { reason: "No feasible schedule under these limits." } : null);
  const feasible = !infeasible && r.starts.length > 0;
  const planId = result.plan_id;
  const canSend = !pending && feasible && !!planId;
  const ref = result.reference;
  const savingShown = r.saving_rs != null && ref.feasible;
  const cycle = result.heat_cycle;
  const minutes = cycle.minutes;
  const slot = result.inputs.slot_minutes;
  const lastEnd = result.optimised_slots.at(-1)?.end;
  const finishGap = lastEnd ? shiftEnd - hour(lastEnd) : null;
  const sentence1 = feasible ? headline(result.explanation) : null;
  const approval = approvalText(approve.data, approve.error);
  // Server state of this exact plan in this session: shows a phone approval too.
  const approvalState = useApproval(canSend ? planId : null).data;
  const approvedText =
    approvalState?.approved && approvalState.approved_at
      ? `Approved ${
          approvalState.approved_by?.startsWith("demo-")
            ? "on the supervisor's phone (simulator)"
            : approvalState.approved_by
              ? `by ${approvalState.approved_by}`
              : "on this page"
        } at ${dateTime(approvalState.approved_at)} IST.`
      : approvalState?.other_plan_approved
        ? `Another plan (${approvalState.other_plan_approved}) is approved for this day in this session.`
        : null;
  const sendHint = pending
    ? solve.isError
      ? "The displayed plan is stale: the last re-solve failed."
      : "Wait for the re-solve to finish."
    : !feasible
      ? "No feasible plan to send."
      : "Sends this exact plan to the WhatsApp simulator in this tab.";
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
      <p className="small">
        {result.inputs.mould_supply === "fixed"
          ? `Moulds arrive at a fixed ${num(result.inputs.mould_sets_per_hour, 2)} sets an hour.`
          : `Mould supply is matched to your heat count: ${num(result.inputs.mould_sets_per_hour, 3)} sets an hour.`}
      </p>
      {roofLimit === null && (
        <p>Solar sizing is unavailable until the roof limit loads.</p>
      )}
    </div>
  );
  const constraints = (
    <Card
      id="schedule-controls"
      title={phone ? undefined : "Your limits"}
      sub={phone ? undefined : "Move a slider and the plan updates"}
      provenance={phone ? undefined : "assumption"}
      className="constraints-card"
    >
      {phone ? (
        <details className="constraints-details">
          <summary>
            Your limits: {num(inputs.n_heats)} heats ·{" "}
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
  // Date, result and the send/approve action in one place.
  const summary = (
    <Card
      title={result.next_production_day ?? `Next production day · ${dayLabel(result.day)}`}
      sub={
        pending
          ? "Solving updated constraints…"
          : result.custom
            ? "Solved for the limits you set"
            : "Standard plan"
      }
      provenance={result.provenance}
      className="plan-summary"
    >
      {result.rolled_from && (
        <p className="muted-note">
          {dayLabel(result.rolled_from)} is a day off, so this plans the next
          working day.
        </p>
      )}
      {infeasible ? (
        <div className="infeasible-box" role="status">
          <XCircle size={18} />
          <div>
            <strong>No feasible plan for {num(result.inputs.n_heats)} heats</strong>
            <p>{limitAdvice(result)}</p>
            <p className="small">
              {uiText(infeasible.reason)}. Nothing was stored or sent.
            </p>
          </div>
        </div>
      ) : (
        <>
          <p className="plan-headline">
            {savingShown ? sentence1 : "Saving not shown: the reference plan breaks a constraint."}
          </p>
          <ul className="plan-facts">
            <li>
              <strong>{num(r.starts.length)}</strong> heats
            </li>
            <li>
              <strong>{num(r.heats_moved_out_of_peak)}</strong> heat starts
              moved out of the peak
            </li>
            <li>
              Last heat finishes <strong>{lastEnd ? time(lastEnd) : "—"}</strong>
              {finishGap != null &&
                ` (shift ends ${String(shiftEnd).padStart(2, "0")}:00${finishGap < 0 ? ", overruns" : ""})`}
            </li>
          </ul>
          <p className="muted-note">
            This is one simulated day. A heat can start in the same band and still
            melt less in the peak, so heat starts moved and energy moved are counted
            apart: {num(result.explanation?.peak_kwh_moved)} kWh of melting leaves
            the peak.
          </p>
          {result.inputs.mould_supply !== "fixed" && (
            <p className="supply-note">
              <strong>
                This result assumes {num(result.inputs.mould_sets_per_hour, 3)}{" "}
                mould sets an hour,
              </strong>{" "}
              matched to {num(result.inputs.n_heats)} heats. The standard plan
              keeps its own fixed supply, so do not compare the two savings
              directly.
            </p>
          )}
          {result.explanation && (
            <details>
              <summary>Show the full arithmetic</summary>
              <p className="small">{uiText(result.explanation.text)}</p>
            </details>
          )}
        </>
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
          Send to supervisor (simulator)
        </button>
        <button
          disabled={!canSend || approve.isPending}
          onClick={() => planId && approve.mutate({ plan_id: planId })}
        >
          {approve.isPending ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />}
          Approve this plan
        </button>
      </div>
      <p className="small" role="status">
        {sendHint}
        {planId && feasible && result.expires_at
          ? ` Approval closes at the first start, ${dateTime(result.expires_at)} IST.`
          : ""}
      </p>
      {approval && !(approval.ok && approvedText) && (
        <p className={`approval-status ${approval.ok ? "ok" : "fail"}`} role="status">
          {approval.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
          {approval.text}
        </p>
      )}
      {approvedText && (
        <p className={`approval-status ${approvalState?.approved ? "ok" : "fail"}`} role="status">
          {approvalState?.approved ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
          {approvedText}
        </p>
      )}
    </Card>
  );
  const cycleNote = (
    <details className="cycle-note">
      <summary>
        One heat takes {num(cycle.quantile_minutes)} min at p
        {num((cycle.quantile ?? 0.75) * 100)}, rounded {cycle.rounding} to{" "}
        {num(minutes)} min
      </summary>
      <p>
        <strong>Cycle:</strong> p{num((cycle.quantile ?? 0.75) * 100)}{" "}
        {num(cycle.quantile_minutes)} min rounded {cycle.rounding} to{" "}
        {num(minutes)} min on {num(slot)}-minute slots ({num(cycle.melt_slots)}{" "}
        melt, {num(cycle.hold_slots)} hold, {num(cycle.tap_slots)} tap; melt{" "}
        {num(cycle.melt_kw)} kW, hold {num(cycle.hold_kw)} kW,{" "}
        {num(cycle.kwh_per_heat, 1)} kWh/heat).
      </p>
      <p>
        <strong>Moulds:</strong>{" "}
        {result.inputs.mould_supply === "fixed"
          ? "fixed supply. "
          : "matched to the requested heat count (custom solve). "}
        {uiText(result.inputs.mould_basis)}
      </p>
    </details>
  );
  const planCard = (
    <Card
      title="Heat plan"
      sub={`${dayLabel(result.day, true)}. Reference: same limits, tariff ignored. Optimised: less melting in the peak.`}
      provenance={result.provenance}
    >
      {feasible ? (
        <Gantt
          baseline={result.baseline_slots.map((s) => s.start)}
          optimised={result.optimised_slots.map((s) => s.start)}
          minutes={minutes}
          bands={result.bands}
        />
      ) : (
        <p className="empty">There is no plan to draw for these limits.</p>
      )}
      {cycleNote}
    </Card>
  );
  const pf = result.inputs.power_factor;
  const loadCard = (
    <Card title="Power through the day" provenance={result.provenance}>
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
            color: "#6d7269",
            stack: "load",
          },
          {
            key: "furnace_optimised_kw",
            label: "Furnace",
            type: "area",
            step: true,
            stack: "load",
          },
          { key: "pv_kw", label: "Solar", color: "#b67c05" },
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
          value: result.inputs.contract_demand_kw,
          label: `Contract limit ${num(result.inputs.contract_demand_kw)} kW at power factor ${num(pf, 3)}`,
        }}
        summary={`Base and furnace demand (${num(slot)}-minute heat profile), solar output and resulting grid demand. ${uiText(result.inputs.pf_basis)}. ${bandSummary(result.bands)}.`}
        caption={`The dashed limit is the contract demand times the power factor. ${uiText(result.inputs.pf_basis)}.`}
      />
      <BandLegend bands={result.bands} />
    </Card>
  );
  const metrics = (
    <div className="metric-grid four section-gap">
      <Metric
        label="Saved on this simulated day"
        value={savingShown ? rs(r.saving_rs, false) : "Not shown"}
        note={
          savingShown
            ? "Against the same plan with the tariff ignored"
            : infeasible
              ? "No feasible plan"
              : "The reference plan breaks a constraint"
        }
      />
      <Metric
        label="A year at this rate"
        value={savingShown ? rs(result.annual_saving_rs) : "Not shown"}
        note="This one day repeated on 300 production days, not a forecast. Scheduling only; not added to the estimate on Savings."
      />
      <Metric
        label="Melting moved out of the peak"
        value={num(result.explanation?.peak_kwh_moved)}
        unit="kWh"
        note={`${num(result.explanation?.heat_equivalents_moved, 2)} of one heat’s ${num(cycle.kwh_per_heat, 1)} kWh`}
      />
      <Metric
        label="Solver result"
        value={sentence(r.status)}
        note={`Found in ${num(r.solve_ms)} ms by HiGHS, an open-source optimiser`}
      />
    </div>
  );
  const referenceCard = (
    <Card
      title="What the saving is compared with"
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
              ? "A plan that ignores the tariff"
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
  );
  return (
    <>
      {phone ? (
        <div className="stack">
          {summary}
          {planCard}
          {constraints}
          {loadCard}
        </div>
      ) : (
        <div className="scheduler-layout">
          {constraints}
          <div className="stack">
            {summary}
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
      <SensitivityCard />
      {referenceCard}
      <details className="method-box section-gap">
        <summary>How the optimiser works</summary>
        <p>
          <strong>Objective:</strong> minimise time-of-day electricity cost for
          the requested production.
        </p>
        <p>
          <strong>Decision variables:</strong> the start slot ({num(slot)}{" "}
          min) and power supply of each heat. Each heat draws a per-slot
          profile: melt power while melting, hold power while holding, zero at
          tap.
        </p>
        <p>
          <strong>Constraints:</strong> no overlapping heats on one supply,
          enough moulds ready, mould storage, finish within the shift, and
          below contract demand × the assumed PF {num(pf, 3)} in every slot.
          Solar reduces imported electricity; no battery is assumed.
        </p>
        <p>
          <strong>Reference:</strong> the same model with a flat tariff and an
          objective of staying close to the usual start hours. A saving is
          reported only when that reference is feasible.
        </p>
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
      </details>
    </>
  );
}
const cell = (r?: SensitivityRow) =>
  !r ? "—" : r.feasible && r.saving_rs_day != null ? rs(r.saving_rs_day, false) : "Infeasible";
/** ₹/day of the default next-day plan, one input changed at a time. */
function SensitivityCard() {
  const q = useSensitivity();
  const d = q.data;
  const rows = d?.rows ?? [];
  const g = (group: SensitivityRow["group"]) => rows.filter((r) => r.group === group);
  const fixed = g("heats");
  const matched = g("heats_matched");
  const proposed = g("proposed_bands")[0];
  return (
    <Card
      title="How sensitive is the saving?"
      sub="Rupees a day for the standard plan when one input changes"
      provenance="modelled"
      className="section-gap sensitivity-card"
    >
      {q.isPending || d?.status === "pending" ? (
        <p className="pending-note" role="status">
          <Loader2 size={15} className="spin" />
          Working out this table. It takes about 15 seconds the first time;
          the rest of the page is ready.
        </p>
      ) : q.isError ? (
        <ErrorCard error={q.error} retry={() => void q.refetch()} />
      ) : (
        <div className="sensitivity-grid">
          <section>
            <h3 className="sub-heading">Heat cycle</h3>
            <div className="table-scroll">
              <table className="sens-table">
              <thead>
                <tr>
                  <th>Cycle</th>
                  <th>₹/day</th>
                </tr>
              </thead>
              <tbody>
                {g("cycle").map((r) => (
                  <tr key={r.label} className={r.cycle_min === 75 ? "primary-row" : undefined}>
                    <td data-label="Cycle">
                      {num(r.cycle_min)} min{r.cycle_min === 75 ? " (default: p75 71 min rounded up)" : ""}
                    </td>
                    <td data-label="₹/day">{cell(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
          <section>
            <h3 className="sub-heading">Heats per day</h3>
            <div className="table-scroll">
              <table className="sens-table">
              <thead>
                <tr>
                  <th>Heats</th>
                  <th>Fixed 0.75 sets/h</th>
                  <th>Matched n/16 sets/h</th>
                </tr>
              </thead>
              <tbody>
                {fixed.map((r) => (
                  <tr key={r.label} className={r.n_heats === 12 ? "primary-row" : undefined}>
                    <td data-label="Heats">{num(r.n_heats)}</td>
                    <td data-label="Fixed">{cell(r)}</td>
                    <td data-label="Matched">
                      {cell(matched.find((m) => m.n_heats === r.n_heats))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
          <section>
            <h3 className="sub-heading">Opening mould stock</h3>
            <div className="table-scroll">
              <table className="sens-table">
              <thead>
                <tr>
                  <th>Sets ready at 06:00</th>
                  <th>₹/day</th>
                </tr>
              </thead>
              <tbody>
                {g("mould_stock").map((r) => (
                  <tr key={r.label} className={r.mould_stock0 === 4 ? "primary-row" : undefined}>
                    <td data-label="Sets">{num(r.mould_stock0)}</td>
                    <td data-label="₹/day">{cell(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
          {proposed && (
            <section>
              <h3 className="sub-heading">Tariff bands</h3>
              <div className="proposed-row">
                <span className="chip warning">Proposed, not ordered</span>
                <p>
                  Peak 06–08 and 17–24, night rebate 00–05:{" "}
                  <strong>{cell(proposed)}/day</strong>.{" "}
                  {uiText(proposed.note)}. The live tariff is unchanged.
                </p>
              </div>
            </section>
          )}
        </div>
      )}
      {d?.basis && <p className="small">{uiText(d.basis)} {d.base_load ? `${uiText(d.base_load)}.` : ""}</p>}
      {d?.status === "ok" && (
        <p className="small muted">
          Computed once for plan day {dayLabel(d.day)}
          {d.computed_ms != null ? ` in ${num(d.computed_ms / 1000, 1)} s` : ""}
          {d.cache ? ` (${d.cache})` : ""}. <ProvenanceTag value="modelled" />
        </p>
      )}
    </Card>
  );
}
function ViolationList({ items }: { items: string[] }): ReactNode {
  return (
    <ul className="violation-list">
      {items.map((v) => (
        <li key={v}>
          <AlertTriangle size={14} />
          {uiText(v)}
        </li>
      ))}
    </ul>
  );
}
export default function Scheduler() {
  const q = useSchedule();
  const roof = useRenewables();
  const plant = usePlant();
  return (
    <>
      <PageTitle
        title="Scheduler"
        description="When to start each heat on the next production day, so less melting falls in the expensive hours"
        provenance="modelled"
      />
      <QueryView query={q}>
        {(d) => (
          <Workbench
            initial={d}
            roofLimit={roof.data?.solar.roof_limit_kwp ?? null}
            shiftEnd={plant.data?.shift.end_hour ?? 22}
          />
        )}
      </QueryView>
      {roof.isError && (
        <ErrorCard error={roof.error} retry={() => void roof.refetch()} />
      )}
      {/* Optional, separate experiment: collapsed until opened, never changes the plan above. */}
      {q.data && (
        <CarbonExperiment roofLimit={roof.data?.solar.roof_limit_kwp ?? null} />
      )}
    </>
  );
}
