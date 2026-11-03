import { ArrowDown, ArrowRight, Check, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useOverview } from "../api/client";
import { ActionList } from "../components/ActionList";
import { Gantt, LoadChart } from "../components/charts";
import {
  Card,
  PageTitle,
  PassportButtons,
  ProvenanceTag,
  QueryView,
} from "../components/ui";
import { date, num, rs } from "../lib/format";
export default function Overview() {
  const q = useOverview();
  return (
    <QueryView query={q}>
      {(d) => (
        <>
          <PageTitle
            eyebrow="Live operating view"
            title="A clearer view of your energy."
            description="Your plant’s performance, priorities and next best moves."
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
                <span
                  className={`chip ${k.delta_good === true ? "good" : k.delta_good === false ? "critical" : "neutral"}`}
                >
                  {k.delta_good === true ? <ArrowDown size={12} /> : null}
                  {k.delta_label}
                </span>
                <p>{k.context}</p>
                <ProvenanceTag value={k.provenance} />
              </section>
            ))}
          </div>
          <div className="overview-grid">
            <Card
              id="overview-load"
              title="Today’s load vs ToD tariff"
              sub="Incomer demand · 15-minute intervals"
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
            </Card>
            <Card
              title="Action inbox"
              sub="Today’s priorities, ranked by monthly ₹ impact"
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
            <Card
              title="Heat schedule"
              sub="Before vs optimised · 06:00–22:00"
              provenance="modelled"
              className="overview-schedule"
            >
              <div className="schedule-saving">
                <Check size={14} />
                {d.schedule.heats_moved_out_of_peak} heats moved out of peak ·
                saves {rs(d.schedule.saving_rs_day, false)}/day
              </div>
              <Gantt
                baseline={d.schedule.baseline}
                optimised={d.schedule.optimised}
                minutes={d.schedule.heat_minutes}
              />
              <Link to="/scheduler" className="text-link">
                Explore the optimiser
                <ArrowRight size={14} />
              </Link>
            </Card>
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
                      {m.status === "ok" ? "OK" : m.status}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card
              title="Carbon Passport"
              provenance={d.passport.provenance}
              className="overview-passport"
              action={<ShieldCheck size={18} />}
            >
              <p className="muted">
                {d.passport.status_label} · t CO₂ / t good casting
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
          </div>
        </>
      )}
    </QueryView>
  );
}
