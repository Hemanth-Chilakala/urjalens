import {
  AlertTriangle,
  ArrowRight,
  Check,
  Flame,
  MessageCircle,
  ShieldCheck,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useOverview, usePlant } from "../api/client";
import type {
  Finding,
  Kpi,
  LeadHeat,
  Overview as OverviewData,
  Plant,
} from "../api/types";
import { ActionList } from "../components/ActionList";
import { Gantt, LoadChart } from "../components/charts";
import {
  Card,
  PageTitle,
  PassportButtons,
  ProvenanceTag,
  QueryView,
} from "../components/ui";
import { openSimulator } from "../components/WhatsApp";
import {
  dateTime,
  dayLabel,
  humanise,
  num,
  rs,
  time,
  uiText,
} from "../lib/format";
const healthLabel = { ok: "OK", warning: "Warning", critical: "Critical" };
function scheduleSub(s: OverviewData["schedule"]) {
  if (!s.is_today && s.day)
    return `Plan for ${dayLabel(s.day)} · reference vs optimised`;
  return "Today · reference vs optimised";
}
/** Tariff name, billing unit and the demand floor, from /plant. */
function TariffLine({ plant }: { plant?: Plant }) {
  const t = plant?.tariff;
  if (!t) return null;
  const floor = t.demand_floor_kva;
  return (
    <p className="tariff-line">
      <strong>{t.name}</strong>
      <span>
        Billed in {t.billing_unit} · {rs(t.energy_rs_per_unit, false, 2)}/
        {t.billing_unit}
      </span>
      <span>
        Demand {rs(t.demand_rs_per_kva_month, false)}/kVA·month
        {floor != null
          ? ` on max(15-min MD, ${num(floor)} kVA floor${t.demand_floor_share != null ? ` = ${num(t.demand_floor_share * 100)}% of ${num(plant?.contract_demand_kva)} kVA` : ""})`
          : " on recorded MD"}
      </span>
      <ProvenanceTag value={t.provenance} />
    </p>
  );
}
function ScheduleSummary({ s }: { s: OverviewData["schedule"] }) {
  const notShown = !s.reference_feasible || s.saving_rs_day == null;
  return (
    <>
      <div className="schedule-summary-line">
        <span className="schedule-facts">
          {num(s.optimised.length)} heats · {num(s.heat_minutes)}-min cycle on{" "}
          {num(s.slot_minutes)}-min slots · {num(s.heats_moved_out_of_peak)}{" "}
          starts moved out of peak
        </span>
        {notShown ? (
          <span className="schedule-saving neutral">
            Saving not shown: the reference plan breaks a constraint
          </span>
        ) : (
          <span className="schedule-saving">
            <Check size={14} />
            Saves {rs(s.saving_rs_day, false)}/day vs the reference plan
          </span>
        )}
      </div>
      {s.napkin && <p className="napkin small">{uiText(s.napkin)}</p>}
    </>
  );
}
/** R2-D19: the first 30 seconds lead with one heat and its owner. */
function LeadCard({ h }: { h: LeadHeat }) {
  return (
    <section className="card lead-card" aria-labelledby="lead-title">
      <div className="lead-top">
        <span className="eyebrow">
          <Flame size={14} /> Lead finding · {dateTime(h.hold_start)}
        </span>
        <ProvenanceTag value={h.provenance} />
      </div>
      <h2 id="lead-title">
        Heat {h.heat_id} held {num(h.hold_min)} min (practice{" "}
        {num(h.practice_hold_min)})
      </h2>
      <dl className="lead-facts">
        <div>
          <dt>Heat energy</dt>
          <dd>
            {num(h.kwh)} <small>kWh</small>
          </dd>
        </div>
        <div>
          <dt>Specific energy</dt>
          <dd>
            {num(h.sec_kwh_per_t)} <small>kWh/t</small>
            <span className="lead-vs">
              vs {h.grade} target {num(h.target_sec_kwh_per_t)}
            </span>
          </dd>
        </div>
        <div>
          <dt>Excess on this heat</dt>
          <dd>{rs(h.excess_rs, false)}</dd>
        </div>
        <div>
          <dt>If it recurs, about</dt>
          <dd>
            {rs(h.cause_rs_per_month, false)}
            <small>/month</small>
          </dd>
        </div>
      </dl>
      <p className="lead-owner">
        Owner: <strong>{humanise(h.owner_role)}</strong> · {h.scenario_note}
      </p>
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
            Assign the action
            <ArrowRight size={14} />
          </Link>
        )}
      </div>
      <p className="small muted">
        {num(h.tonnes, 2)} t liquid · excess {num(h.excess_kwh)} kWh after the
        practice hold, priced at each minute’s ToD rate
      </p>
    </section>
  );
}
function KpiTile({ k, className = "" }: { k: Kpi; className?: string }) {
  const money = k.unit.startsWith("₹");
  return (
    <section className={`card kpi ${className}`}>
      <div className="kpi-label">{k.label}</div>
      <div className="kpi-value">
        {k.value == null ? "—" : money ? `₹${k.display}` : k.display}
        <span>{money ? k.unit.replace("₹", "").trim() : k.unit}</span>
      </div>
      {k.delta_label && (
        <span
          className={`chip ${k.delta_good === true ? "good" : k.delta_good === false ? "critical" : "neutral"}`}
        >
          {uiText(k.delta_label)}
        </span>
      )}
      <p title={uiText(k.context)}>{uiText(k.context)}</p>
      <ProvenanceTag value={k.provenance} />
    </section>
  );
}
/** The demand spike is a risk: shown apart, never added to savings. */
function RiskTile({ f }: { f: Finding }) {
  return (
    <section className="card kpi risk-tile">
      <div className="kpi-label">
        <AlertTriangle size={14} /> Risk, not a saving
      </div>
      <div className="kpi-value">
        {rs(f.rs_per_month)}
        <span>/month if repeated</span>
      </div>
      <p>{f.title}. Demand-charge exposure; not counted in any saving.</p>
      <Link
        className="text-link"
        to={`/actions?finding=${encodeURIComponent(f.id)}`}
      >
        Review the risk
        <ArrowRight size={14} />
      </Link>
    </section>
  );
}
export default function Overview() {
  const q = useOverview();
  const plant = usePlant();
  return (
    <QueryView query={q}>
      {(d) => {
        const sec = d.kpis.find((k) => k.id === "sec");
        const others = d.kpis.filter((k) => k.id !== "sec");
        const risk = d.actions.find((a) => a.kind === "risk");
        const pf = d.load.contract_demand_pf;
        const load = (
          <Card
            id="overview-load"
            title="Today’s load vs ToD tariff"
            sub="Incomer demand · 15-minute intervals · plan from today's schedule"
            provenance={d.load.provenance}
            className="overview-load"
          >
            <LoadChart
              points={d.load.points}
              plan={d.load.plan}
              bands={d.load.bands}
              now={d.now}
              cd={d.load.contract_demand_kw}
              cdLabel={
                pf != null && d.load.contract_demand_kw != null
                  ? `CD × assumed PF ${num(pf, 3)} = ${num(d.load.contract_demand_kw)} kW`
                  : undefined
              }
              annotations={d.annotations}
            />
            <TariffLine plant={plant.data} />
          </Card>
        );
        const actions = (
          <Card
            title="Action inbox"
            sub={`Last 24 hours · ${uiText(d.action_totals.text)}`}
            provenance="simulated"
            className="overview-actions"
            action={
              <Link to="/actions" className="text-link">
                All actions
                <ArrowRight size={14} />
              </Link>
            }
          >
            <ActionList actions={d.actions} />
          </Card>
        );
        const planId = d.schedule.plan_id;
        // Approval expires at the first heat, even if later heats remain.
        const canSendPlan = planId && d.schedule.optimised.length > 0 &&
          d.schedule.optimised.every(start => Date.parse(start) > Date.parse(d.now));
        const schedule = (
          <Card
            title="Heat schedule"
            sub={scheduleSub(d.schedule)}
            provenance="modelled"
            className="overview-schedule"
          >
            <ScheduleSummary s={d.schedule} />
            <Gantt
              baseline={d.schedule.baseline}
              optimised={d.schedule.optimised}
              minutes={d.schedule.heat_minutes}
              bands={d.load.bands}
            />
            <div className="schedule-actions">
              <button
                className="primary"
                disabled={!canSendPlan}
                onClick={() =>
                  planId && openSimulator({ button_id: `plan:${planId}` })
                }
              >
                <MessageCircle size={15} />
                {canSendPlan ? "Send this plan to the supervisor (simulator)"
                  : planId && d.schedule.optimised.length ? "Plan already started" : "No plan to send"}
              </button>
              <Link to="/scheduler" className="text-link">
                Plan the next production day
                <ArrowRight size={14} />
              </Link>
            </div>
          </Card>
        );
        const health = (
          <Card
            title="Machine health"
            sub="From CT-channel signatures"
            provenance="simulated"
            className="overview-health"
          >
            <ul className="health-list">
              {d.machine_health.map((m) => (
                <li key={m.channel}>
                  <span className={`health-indicator ${m.status}`}>
                    {m.status === "ok" ? <Check size={13} /> : "!"}
                  </span>
                  <div>
                    <strong>{m.label}</strong>
                    <p>{uiText(m.note)}</p>
                  </div>
                  <span
                    className={`chip ${m.status === "ok" ? "good" : m.status}`}
                  >
                    {healthLabel[m.status] ?? m.status}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        );
        const passport = (
          <Card
            title="Emissions worksheet"
            provenance={d.passport.provenance}
            className="overview-passport"
            action={<ShieldCheck size={18} />}
          >
            <p className="muted">
              {d.passport.status_label} · t CO₂ / t good casting · last 30 full
              days · illustrative
            </p>
            <div className="passport-mini-row">
              <span>
                CBAM embedded<small>Direct + precursor</small>
              </span>
              <strong>{num(d.passport.cbam_embedded_t_co2_per_t, 3)}</strong>
            </div>
            <div className="passport-mini-row">
              <span>
                Electricity · indirect<small>Buyer Scope 3 disclosure</small>
              </span>
              <strong>{num(d.passport.indirect_t_co2_per_t, 3)}</strong>
            </div>
            <p className="small">
              Electricity is reported separately from CBAM embedded emissions
              for iron & steel.
            </p>
            <PassportButtons />
          </Card>
        );
        return (
          <>
            <PageTitle
              title="Overview"
              description="Simulated Coimbatore foundry · today’s operation against the TN time-of-day tariff"
              provenance="simulated"
            >
              <a className="text-link" href="/demo.html">Watch demo (4:17)</a>
              <div className="date-label">
                {dateTime(d.now)} IST · {d.heats_today.done} of{" "}
                {d.heats_today.planned} heats done
              </div>
            </PageTitle>
            <Link className="lab-launch" to="/lab">
              <Flame size={24} aria-hidden="true" />
              <span><strong>Could you prevent the next furnace delay?</strong>
              <small>Change mould readiness and see what happens to cost, quality and delivery in a separate simulation.</small></span>
              <b>Run the factory lab <ArrowRight size={16} /></b>
            </Link>
            <div className="lead-row">
              {d.lead_heat ? <LeadCard h={d.lead_heat} /> : null}
              <div className="lead-side">
                {sec && <KpiTile k={sec} />}
                {risk && <RiskTile f={risk} />}
              </div>
            </div>
            <div className="kpi-grid four">
              {others.map((k) => (
                <KpiTile key={k.id} k={k} />
              ))}
            </div>
            <div className="overview-grid">
              <div className="overview-col">
                {load}
                {schedule}
                {passport}
              </div>
              <div className="overview-col">
                {actions}
                {health}
              </div>
            </div>
            {d.lead_heat && (
              <p className="page-note">
                Lead heat hold window {time(d.lead_heat.hold_start)}–
                {time(d.lead_heat.hold_end)}. {uiText(d.lead_heat.excess_basis)}
                . Monthly figure: {uiText(d.lead_heat.cause_basis).toLowerCase()}
                .
              </p>
            )}
          </>
        );
      }}
    </QueryView>
  );
}
