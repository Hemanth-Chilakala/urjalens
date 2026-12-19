import { useState, type CSSProperties } from "react";
import { FlaskConical, Pause, Play, RotateCcw, Route, SkipBack, SkipForward } from "lucide-react";
import { Card, PageTitle } from "../components/ui";
import { AdvisoryChat } from "../lab/components/AdvisoryChat.tsx";
import { FactoryFloor } from "../lab/components/FactoryFloor.tsx";
import { Comparison, HeatLog, History, InjectPanel, PlanCard } from "../lab/components/Panels.tsx";
import { RiskCard } from "../lab/components/RiskCard.tsx";
import { Timeline } from "../lab/components/Timeline.tsx";
import { GRID_EF_KG_PER_KWH, HORIZON, QUALITY, TARIFF, hhmm } from "../lab/model.ts";
import { SPEEDS, useLab } from "../lab/useLab.ts";
import "./FactoryLab.css";

const SEEDS = [2026, 7, 42];

export default function FactoryLab() {
  const lab = useLab();
  const [view, setView] = useState<"act" | "none">("act");
  const { sim, cursor } = lab;
  const injectReason = lab.pending
    ? "Reply to the open advisory first."
    : !lab.atLiveEdge
      ? `You are replaying ${hhmm(cursor)}. Return to the live edge (${hhmm(lab.liveEdge)}) to inject.`
      : "";
  return (
    <div className="lab-page">
      <PageTitle
        title="Factory Lab"
        description="Run a simulated shift, disrupt it and see whether acting on UrjaLens advice beats doing nothing under identical conditions."
        badge={
          <span className="lab-badge">
            <FlaskConical size={13} /> Simulated sandbox
          </span>
        }
      />
      <div className="lab-banner" role="note">
        <strong>Can a later start prevent a costly hold?</strong> Replay a mould delay, reply as the supervisor and compare the whole day. Both simulated shifts run locally with identical conditions. No machine commands are sent.
        <button className="primary" onClick={lab.replayDelay}>Replay a mould delay</button>
      </div>

      <section className="card lab-controls" aria-label="Simulation controls">
        <div className="lab-clock" aria-live="off">
          <span>Sim clock</span>
          <strong>{hhmm(cursor)}</strong>
          <small>{lab.atLiveEdge ? "live edge" : `replay · live ${hhmm(lab.liveEdge)}`}</small>
        </div>
        <div className="button-row">
          {lab.playing ? (
            <button className="primary" onClick={lab.pause}>
              <Pause size={14} /> Pause
            </button>
          ) : (
            <button className="primary" onClick={lab.play} disabled={!!lab.pending || cursor >= HORIZON - 1}>
              <Play size={14} /> {cursor === 0 ? "Run shift" : "Resume"}
            </button>
          )}
          <button onClick={() => lab.stepBy(-15)} aria-label="Back 15 minutes" disabled={cursor === 0}>
            <SkipBack size={14} /> 15 min
          </button>
          <button onClick={() => lab.stepBy(15)} aria-label="Forward 15 minutes" disabled={!!lab.pending}>
            15 min <SkipForward size={14} />
          </button>
          <button onClick={lab.reset}>
            <RotateCcw size={14} /> Reset
          </button>
          <button onClick={lab.loadScript} title="Resets, then schedules six disruptions through the day">
            <Route size={14} /> Load guided incident day
          </button>
        </div>
        <div className="lab-seg" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button key={s} aria-pressed={lab.speed === s} onClick={() => lab.setSpeed(s)}>
              {s} min/s
            </button>
          ))}
        </div>
        <label className="lab-field lab-seed">
          <span>Seed</span>
          <select value={lab.seed} onChange={(e) => lab.setSeed(Number(e.target.value))}>
            {SEEDS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="lab-scrub">
          <span className="sr-only">Playback position</span>
          <input
            type="range"
            min={0}
            max={HORIZON - 1}
            step={1}
            value={cursor}
            onChange={(e) => lab.scrub(Number(e.target.value))}
            aria-valuetext={`${hhmm(cursor)}, live edge ${hhmm(lab.liveEdge)}`}
            style={{ "--live": `${(lab.liveEdge / (HORIZON - 1)) * 100}%` } as CSSProperties}
          />
          <span className="lab-scrub-ticks" aria-hidden="true">
            <span>06:00</span><span>10:00</span><span>14:00</span><span>18:00</span><span>22:00</span><span>24:00</span>
          </span>
        </label>
      </section>

      <div className="lab-grid">
        <div className="lab-main">
          <Card
            title="Factory floor"
            sub={view === "act" ? "With UrjaLens advice, as the supervisor answered." : "No-intervention twin under the same conditions."}
            provenance="simulated"
            action={
              <div className="lab-seg" role="group" aria-label="Branch shown">
                <button aria-pressed={view === "act"} onClick={() => setView("act")}>With UrjaLens</button>
                <button aria-pressed={view === "none"} onClick={() => setView("none")}>No intervention</button>
              </div>
            }
          >
            <FactoryFloor branch={view === "act" ? sim.act : sim.none} shared={sim.shared} cursor={cursor} />
          </Card>
          <Card title="Load and heats" sub="Incomer kW for both branches against TNERC time-of-day bands; heats below." provenance="simulated">
            <Timeline sim={sim} cursor={cursor} disruptions={lab.disruptions} />
          </Card>
        </div>
        <aside className="lab-side" aria-label="Advisories and disruptions">
          <AdvisoryChat
            chat={lab.chat}
            advisories={sim.act.advisories}
            pending={lab.pending}
            lang={lab.lang}
            setLang={lab.setLang}
            onReply={(a, t) => lab.respond(a, t)}
            onSkip={lab.skip}
          />
          <InjectPanel cursor={cursor} enabled={!injectReason} reason={injectReason} onInject={lab.inject} />
          <RiskCard act={sim.act} cursor={cursor} />
        </aside>
      </div>

      <div className="lab-two section-gap">
        <Comparison sim={sim} cursor={cursor} />
        <PlanCard advisories={sim.act.advisories} responses={lab.responses} cursor={cursor} />
      </div>
      <div className="section-gap">
        <History sim={sim} responses={lab.responses} cursor={cursor} />
      </div>
      <div className="section-gap">
        <HeatLog sim={sim} cursor={cursor} />
      </div>

      <Card title="Model and assumptions" sub="What the lab calculates and what it does not." provenance="assumption" className="section-gap" id="lab-assumptions">
        <div className="lab-assume">
          <section>
            <h3>Plant</h3>
            <ul>
              <li>One 1.5 t crucible, 1,200 kW supply; 1.45 t charges at 585 kWh/t, melted at 1,160 kW with two 3-min charging pauses (about 50 min).</li>
              <li>Sampling hold 5-9 min at 170 kW, then tap when a mould set is ready. Bath drifts 0.35 °C/min while held; below {1485} °C it is reheated to 1,500 °C at 0.5 kWh/°C before the dip.</li>
              <li>Plan: 12 heats every 78 min from 06:00. Moulding line finishes a set every ~75 min (±2.5 min); repairs take 0.75-1.6× the estimate.</li>
              <li>Auxiliaries about 190 kW in shift; compressor C1 37 kW loaded / 11 kW unloaded, 6.2 m³/min. Rooftop solar 200 kWp (clear December day) is always used on site.</li>
            </ul>
          </section>
          <section>
            <h3>Money, carbon and quality</h3>
            <ul>
              <li>{TARIFF.name}: ₹{TARIFF.energyRsPerKwh}/kWh, peak ×1.25 (06-10, 18-22), night ×0.95. Tariff notices in the lab are hypothetical.</li>
              <li>Grid CO₂ {GRID_EF_KG_PER_KWH} kg/kWh (CEA v22.0). Demand charges are compared against the 1,710 kVA billing floor, not monetised.</li>
              <li>Casting yield {(QUALITY.castingYield * 100).toFixed(1)}% of liquid metal before rejects (65% good at the 2% base reject). Rejects rise 0.04 points per hold minute beyond 20 min (illustrative; calibrate on the reject log).</li>
              <li>Savings are credited only with the same or more heats and good castings, no later delivery and no worse QA than the twin.</li>
            </ul>
          </section>
          <section>
            <h3>Limits</h3>
            <ul>
              <li>The predictor knows only disruptions that have happened; it cannot foresee new ones. The twin comparison is only possible in simulation; a real plant needs a production-adjusted baseline.</li>
              <li>Planning uses P50 mould forecasts and nominal melt times. Labour, refractory wear and chemistry other than hold time are not modelled.</li>
              <li>Deterministic: the same seed, disruptions and replies always give the same day.</li>
            </ul>
          </section>
        </div>
      </Card>
    </div>
  );
}
