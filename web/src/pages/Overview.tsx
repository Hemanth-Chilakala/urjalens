import { ArrowRight, Check, MessageCircle, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useOverview, usePlant } from "../api/client";
import type { Overview as OverviewData, Plant } from "../api/types";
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
import { date, dayLabel, num, rs } from "../lib/format";
const healthLabel = { ok: "OK", warning: "Warning", critical: "Critical" };
function scheduleSub(s: OverviewData["schedule"]) {
  if (s.is_today === false && s.day)
    return `Plan for ${dayLabel(s.day)} · reference vs optimised`;
  return "Today · reference vs optimised";
}
/** D1: tariff name, billing unit and the demand floor, from /plant. */
function TariffLine({ plant }: { plant?: Plant }) {
  const t = plant?.tariff;
  if (!t) return null;
  const unit = t.billing_unit ?? "kVAh";
  const energy = t.energy_rs_per_unit ?? t.energy_rs_per_kvah;
  const floor =
    t.demand_floor_kva ??
    (t.demand_floor_share != null && plant
      ? t.demand_floor_share * plant.contract_demand_kva
      : null);
  return (
    <p className="tariff-line">
      <strong>{t.name ?? "Configured tariff"}</strong>
      <span>
        Billed in {unit} · {rs(energy, false, 2)}/{unit}
      </span>
      <span>
        Demand {rs(t.demand_rs_per_kva_month, false)}/kVA·month
        {floor != null
          ? ` on max(15-min MD, ${num(floor)} kVA floor${t.demand_floor_share != null ? ` = ${num(t.demand_floor_share * 100)}% of ${num(plant?.contract_demand_kva)} kVA` : ""})`
          : " on recorded MD"}
      </span>
      {t.provenance && <ProvenanceTag value={t.provenance} />}
    </p>
  );
}
function ScheduleSummary({ s }: { s: OverviewData["schedule"] }) {
  const notShown = s.reference_feasible === false || s.saving_rs_day == null;
  return (
    <div className="schedule-summary-line">
      <span className="schedule-facts">
        {num(s.optimised.length)} heats · {num(s.heat_minutes)}-min cycle ·{" "}
        {num(s.heats_moved_out_of_peak)} moved out of peak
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
  );
}
export default function Overview() {
  const q = useOverview();
  const plant = usePlant();
  return (
    <QueryView query={q}>
      {(d) => {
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
              annotations={d.annotations}
            />
            <TariffLine plant={plant.data} />
          </Card>
        );
        const actions = (
          <Card
            title="Action inbox"
            sub="Last 24 hours · ranked by monthly ₹ impact"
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
                disabled={!planId}
                title={planId ? undefined : "This plan has no plan id yet"}
                onClick={() =>
                  planId && openSimulator({ button_id: `plan:${planId}` })
                }
              >
                <MessageCircle size={15} />
                Send this plan to the supervisor (simulator)
              </button>
              <Link to="/scheduler" className="text-link">
                Explore the optimiser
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
                    <p>{m.note}</p>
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
              {d.passport.status_label} · t CO₂ / t good casting · illustrative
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
              description="Today’s operation against the ToD tariff"
              provenance="simulated"
            >
              <div className="date-label">
                <span className="online-dot" />
                {date(d.date)} · Live
              </div>
            </PageTitle>
            <div className="kpi-grid">
              {d.kpis.map((k) => (
                <section className="card kpi" key={k.id}>
                  <div className="kpi-label">{k.label}</div>
                  <div className="kpi-value">
                    {k.value == null ? "—" : k.display}
                    <span>{k.unit}</span>
                  </div>
                  {k.delta_label && (
                    <span
                      className={`chip ${k.delta_good === true ? "good" : k.delta_good === false ? "critical" : "neutral"}`}
                    >
                      {k.delta_label}
                    </span>
                  )}
                  <p title={k.context}>{k.context}</p>
                  <ProvenanceTag value={k.provenance} />
                </section>
              ))}
            </div>
            {/* Two independent columns on desktop; on narrow screens the
                columns dissolve and `order` sets the phone sequence. */}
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
          </>
        );
      }}
    </QueryView>
  );
}
