import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  MessageCircle,
} from "lucide-react";
import { Link } from "react-router-dom";
import { usePlant } from "../api/client";
import type {
  Finding,
  Kpi,
  LeadHeat,
  Overview as OverviewData,
  Plant,
} from "../api/types";
import { ActionList } from "../components/ActionList";
import { Gantt, LoadChart } from "../components/charts";
import { Card, SourceLabel } from "../components/ui";
import { openSimulator } from "../components/WhatsApp";
import { UncountedDays } from "./UncountedDays";
import { useDaySplit } from "../pages/days";
import {
  dateTime,
  dayLabel,
  humanise,
  num,
  rs,
  time,
  uiText,
} from "../lib/format";
const healthLabel = { ok: "OK", warning: "Check", critical: "Act now" };
/** Tariff name, billing unit and the demand floor, from /plant. */
function TariffLine({ plant }: { plant?: Plant }) {
  const t = plant?.tariff;
  if (!t) return null;
  const floor = t.demand_floor_kva;
  return (
    <details className="tariff-line">
      <summary>
        Tariff: {rs(t.energy_rs_per_unit, false, 2)} a unit, more in the peak
        bands
      </summary>
      <p>
        {t.name}, billed in {t.billing_unit}. Demand costs{" "}
        {rs(t.demand_rs_per_kva_month, false)} per kVA a month
        {floor != null
          ? ` on the highest 15 minutes or ${num(floor)} kVA, whichever is more${t.demand_floor_share != null ? ` (${num(t.demand_floor_share * 100)}% of the ${num(plant?.contract_demand_kva)} kVA contract)` : ""}`
          : " on the recorded maximum"}
        .
      </p>
    </details>
  );
}
function LeadCard({ h }: { h: LeadHeat }) {
  return (
    <section className="card lead-card" aria-labelledby="lead-title">
      <h3 id="lead-title">
        Heat {h.heat_no} waited {num(h.hold_min)} minutes
      </h3>
      <p>
        {time(h.hold_start)} to {time(h.hold_end)}. Good practice is{" "}
        {num(h.practice_hold_min)} minutes.
      </p>
      <dl className="lead-facts">
        <div>
          <dt>Lost on this heat</dt>
          <dd>{rs(h.excess_rs, false)}</dd>
        </div>
        <div>
          <dt>If it keeps happening</dt>
          <dd>
            {rs(h.cause_rs_per_month, false)} <small>a month</small>
          </dd>
        </div>
        <div>
          <dt>Energy per liquid tonne</dt>
          <dd>
            {num(h.sec_kwh_per_t)} <small>kWh</small>
          </dd>
        </div>
        <div>
          <dt>Target for {h.grade ?? "this grade"}</dt>
          <dd>
            {num(h.target_sec_kwh_per_t)} <small>kWh</small>
          </dd>
        </div>
      </dl>
      <div className="lead-links">
        <Link
          className="button primary"
          to={`/heats?heat=${encodeURIComponent(h.heat_id)}`}
        >
          Open heat detail
          <ArrowRight size={14} />
        </Link>
        {h.action_id && (
          <Link
            className="text-link"
            to={`/actions?finding=${encodeURIComponent(h.action_id)}`}
          >
            Assign it to {humanise(h.owner_role).toLowerCase()}
          </Link>
        )}
      </div>
      <details>
        <summary>How the loss is worked out</summary>
        <p>
          {num(h.excess_kwh)} kWh used after the practice hold.{" "}
          {uiText(h.excess_basis)}. Monthly figure:{" "}
          {uiText(h.cause_basis).toLowerCase()}. {h.scenario_note}
        </p>
      </details>
    </section>
  );
}
/** "Twin" is our word, not the owner's. */
const plainLabel = (label: string, days?: string) => {
  const plain = label
    .replace(/\bon (the )?twin\b/i, "on the simulated plant")
    .replace(/^Carbon intensity$/, "Carbon per tonne of castings, materials and electricity");
  return days ? plain.replace(/\b\d+ usable days\b/, days) : plain;
};
/** The other plant figures as rows; the source and period open in place. */
function Vitals({ kpis, risk }: { kpis: Kpi[]; risk?: Finding }) {
  const days = useDaySplit()?.short;
  return (
    <Card title="Plant figures" className="vitals">
      {kpis.map((k) => {
        const money = k.unit.startsWith("₹");
        return (
          <details key={k.id}>
            <summary>
              <span className="vital-label">{plainLabel(k.label, days)}</span>
              <strong>
                {k.value == null ? "—" : money ? `₹${k.display}` : k.display}{" "}
                <small>{money ? k.unit.replace("₹", "").trim() : k.unit}</small>
              </strong>
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <p>
              {k.delta_label && <b>{uiText(k.delta_label)}. </b>}
              {uiText(k.context)}
            </p>
          </details>
        );
      })}
      {risk && (
        <Link
          className="vital-risk"
          to={`/actions?finding=${encodeURIComponent(risk.id)}`}
        >
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>
              Risk: {rs(risk.rs_per_month, false)} in any month with one such peak
            </strong>
            {risk.title}. Not counted in any saving.
          </span>
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      )}
    </Card>
  );
}
function ScheduleCard({ d }: { d: OverviewData }) {
  const s = d.schedule;
  const planId = s.plan_id;
  // Approval expires at the first heat, even if later heats remain.
  const canSend =
    planId &&
    s.optimised.length > 0 &&
    s.optimised.every((start) => Date.parse(start) > Date.parse(d.now));
  const saving = s.reference_feasible ? s.saving_rs_day : null;
  // The API's own arithmetic line carries the energy moved out of the peak.
  const moved = s.napkin?.match(/([\d,.]+) kWh of furnace energy leaves the peak/)?.[1];
  return (
    <Card
      title={
        !s.is_today && s.day
          ? `Heat plan for ${dayLabel(s.day)}`
          : "Today’s heat plan"
      }
      sub="The usual plan above, the plan with less melting in peak hours below"
      provenance="modelled"
      className="overview-schedule"
    >
      <div className="plan-row">
        <Gantt
          baseline={s.baseline}
          optimised={s.optimised}
          minutes={s.heat_minutes}
          bands={d.load.bands}
        />
        <div className="plan-side">
          {saving == null ? (
            <p>Saving not shown: the reference plan breaks a constraint.</p>
          ) : (
            <p>
              <strong>{rs(saving, false)} less</strong>
              on this simulated day. Same {num(s.optimised.length)} heats
              {moved ? `, ${moved} kWh less melting in peak hours` : ", less melting in peak hours"}.
            </p>
          )}
          <div className="button-row">
            <Link to="/scheduler" className="button primary">
              Plan the next production day
              <ArrowRight size={14} />
            </Link>
            <button
              disabled={!canSend}
              onClick={() =>
                planId && openSimulator({ button_id: `plan:${planId}` })
              }
            >
              <MessageCircle size={15} />
              {canSend
                ? "Send to supervisor (simulator)"
                : planId && s.optimised.length
                  ? "Plan already started"
                  : "No plan to send"}
            </button>
          </div>
          {s.napkin && (
            <details>
              <summary>Show the arithmetic</summary>
              <p>{uiText(s.napkin)}</p>
            </details>
          )}
        </div>
      </div>
    </Card>
  );
}
const SHOWN = 3;
export default function TodayPlant({ d }: { d: OverviewData }) {
  const plant = usePlant();
  const pf = d.load.contract_demand_pf;
  const cd = d.load.contract_demand_kw;
  const open = d.action_totals.open_cards;
  const check = d.machine_health.filter((m) => m.status !== "ok");
  const normal = d.machine_health.filter((m) => m.status === "ok");
  const peak = d.load.bands.find((b) => b.band === "peak")?.multiplier;
  return (
    <section className="today source-simulated" aria-labelledby="today-title">
      <div className="today-head">
        <div>
          <h2 id="today-title">Today at {plant.data?.name ?? "the plant"}</h2>
          <p>
            {dateTime(d.now)} IST. {d.heats_today.done} of{" "}
            {d.heats_today.planned} heats done.
          </p>
        </div>
        <SourceLabel value="simulated" />
      </div>
      <div className="today-grid">
        <div className="today-col">
          <Card
            id="overview-load"
            title="Power drawn against the tariff"
            sub={
              peak
                ? `A unit costs ${num((peak - 1) * 100)}% more in the pink hours`
                : undefined
            }
            className="overview-load"
          >
            <LoadChart
              points={d.load.points}
              plan={d.load.plan}
              bands={d.load.bands}
              now={d.now}
              cd={cd}
              cdLabel={
                cd == null
                  ? undefined
                  : `Contract limit ${num(cd)} kW${pf != null ? ` at power factor ${num(pf, 3)}` : ""}`
              }
            />
            <TariffLine plant={plant.data} />
          </Card>
          <Card
            title="Action inbox"
            sub={`Last 24 hours: ${uiText(d.action_totals.text)}`}
            className="overview-actions"
          >
            <ActionList actions={d.actions.slice(0, SHOWN)} />
            <Link to="/actions" className="all-actions">
              {open > SHOWN ? `See all ${num(open)} open actions` : "Open the inbox"}
              <ArrowRight size={14} />
            </Link>
          </Card>
        </div>
        <div className="today-col">
          {d.lead_heat && <LeadCard h={d.lead_heat} />}
          <Vitals
            kpis={d.kpis.filter((k) => k.id !== "sec")}
            risk={d.actions.find((a) => a.kind === "risk")}
          />
          <Card title="Machine health" sub="Read from current sensors on each feeder">
            <ul className="health-list">
              {check.map((m) => (
                <li key={m.channel}>
                  <span className={`health-indicator ${m.status}`} aria-hidden="true">
                    !
                  </span>
                  <div>
                    <strong>{m.label}</strong>
                    <p>{uiText(m.note)}</p>
                  </div>
                  <span className={`chip ${m.status}`}>
                    {healthLabel[m.status] ?? m.status}
                  </span>
                </li>
              ))}
            </ul>
            {normal.length > 0 && (
              <div className="health-normal">
                <strong>Running normally</strong>
                <ul>
                  {normal.map((m) => (
                    <li key={m.channel}>{m.label}</li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        </div>
      </div>
      <UncountedDays days={d.uncounted_days} limit={2} />
      <ScheduleCard d={d} />
    </section>
  );
}
