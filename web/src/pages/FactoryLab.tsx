import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { FlaskConical, Pause, Play, RotateCcw, Route, SkipBack, SkipForward, Undo2 } from "lucide-react";
import { Card, PageTitle } from "../components/ui";
import { AdvisoryChat } from "../lab/components/AdvisoryChat.tsx";
import { FactoryFloor } from "../lab/components/FactoryFloor.tsx";
import { Comparison, HeatLog, History, InjectPanel, PlanCard } from "../lab/components/Panels.tsx";
import { RiskCard } from "../lab/components/RiskCard.tsx";
import { StoryStrip } from "../lab/components/StoryStrip.tsx";
import { Timeline } from "../lab/components/Timeline.tsx";
import { FURNACE, GRID_EF_KG_PER_KWH, HORIZON, QUALITY, TARIFF, hhmm } from "../lab/model.ts";
import { silence } from "../lab/outcome.ts";
import { DEFAULT_SEED, SPEEDS, useLab } from "../lab/useLab.ts";
import { lessMotion, useStory } from "../lab/useStory.ts";
import { PhonePanel } from "../live/PhonePanel.tsx";
import { useLiveLab } from "../live/useLiveLab.ts";
import "./FactoryLab.css";

const SEEDS = [DEFAULT_SEED, 7, 42];

const show = (id: string) =>
  document.getElementById(id)?.scrollIntoView({ block: "start", behavior: lessMotion() ? "auto" : "smooth" });

export default function FactoryLab() {
  const lab = useLab();
  const story = useStory(lab);
  const [view, setView] = useState<"act" | "none">("act");
  const { sim, cursor } = lab;
  const step = story.now?.step;
  // After the staged decision the shift runs to its end; later warnings stay unanswered.
  const pending = step === "decide" || step === "run" || step === "result" ? undefined : lab.pending;
  const live = useLiveLab(lab, story.now, pending);

  // Bring each moment into view, so nothing important happens off screen.
  useEffect(() => {
    if (step === "fail") show("lab-stage");
    else if (step === "warn") show(window.matchMedia("(max-width: 1100px)").matches ? "lab-chat" : "lab-stage");
    else if (step === "run" || step === "result") show("lab-compare");
  }, [step, lab.run]);

  /** Any use of the clock controls takes over from the story. */
  const { leave } = story;
  const own = useCallback((f: () => void) => () => { leave(); f(); }, [leave]);
  // An answer on its way to the relay belongs to the warning on screen: nothing may rewind or restart until it is settled.
  const settling = !!live.held;
  const settlingWhy = "Waiting for the phone link to confirm the answer. Rewind, reset and replays are off until then.";
  const injectReason = pending
    ? "Reply to the open advisory first."
    : !lab.atLiveEdge
      ? `You are replaying ${hhmm(cursor)}. Return to the live edge (${hhmm(lab.liveEdge)}) to inject.`
      : "";
  return (
    <div className="lab-page">
      <PageTitle
        title="Factory Lab"
        description="One simulated foundry shift. One warning. Your decision."
        badge={
          <span className="lab-badge">
            <FlaskConical size={13} /> Simulated
          </span>
        }
      />
      <section className={`lab-hero${live.enabled ? "" : " solo"}`} aria-labelledby="lab-hero-title">
        <div className="lab-hero-text">
          <h2 id="lab-hero-title">The moulds are late. Do you still start the furnace?</h2>
          <p>
            Molten iron cannot wait for free: holding it burns power. UrjaLens warns the supervisor before the melt.
            Decide, then see the same shift finish with and without that decision.
          </p>
          <div className="lab-hero-actions">
            <button className="primary lab-go" onClick={() => void story.play("signature")} disabled={settling}>
              <Play size={18} aria-hidden="true" /> Replay a mould delay
            </button>
            {step === "result" && story.now?.advised && (
              <button onClick={() => void story.play(story.now!.scene, true)} disabled={settling}><Undo2 size={15} aria-hidden="true" /> Decide again</button>
            )}
            <button onClick={() => void story.play("hard")} disabled={settling}>Try a 90-minute repair estimate</button>
            <button onClick={() => void story.play("lost")} disabled={settling}>See a warning that lost</button>
          </div>
        </div>
        <PhonePanel live={live} />
      </section>

      <div id="lab-stage" />
      <StoryStrip lab={lab} story={story} live={live} />

      <section className="card lab-controls" aria-label="Simulation controls">
        <div className="lab-clock" aria-live="off">
          <span>Sim clock</span>
          <strong>{hhmm(cursor)}</strong>
          <small>{lab.atLiveEdge ? "live edge" : `replay · live ${hhmm(lab.liveEdge)}`}</small>
        </div>
        <div className="button-row">
          {lab.playing || step === "run" ? (
            <button className="primary" onClick={own(lab.pause)}>
              <Pause size={14} /> Pause
            </button>
          ) : (
            <button className="primary" onClick={own(lab.play)} disabled={!!pending || cursor >= HORIZON - 1}>
              <Play size={14} /> {cursor === 0 ? "Run shift" : "Resume"}
            </button>
          )}
          <button onClick={own(() => lab.stepBy(-15))} aria-label="Back 15 minutes" disabled={cursor === 0 || settling} title={settling ? settlingWhy : undefined}>
            <SkipBack size={14} /> 15 min
          </button>
          <button onClick={own(() => lab.stepBy(15))} aria-label="Forward 15 minutes" disabled={!!pending}>
            15 min <SkipForward size={14} />
          </button>
          <button onClick={own(lab.reset)} disabled={settling} title={settling ? settlingWhy : undefined}>
            <RotateCcw size={14} /> Reset
          </button>
          <button onClick={own(lab.loadScript)} disabled={settling} title={settling ? settlingWhy : "Resets, then schedules six disruptions through the day"}>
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
          <select value={lab.seed} disabled={settling} onChange={(e) => { leave(); lab.setSeed(Number(e.target.value)); }}>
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
            disabled={settling}
            onChange={(e) => { leave(); lab.scrub(Number(e.target.value)); }}
            aria-valuetext={`${hhmm(cursor)}, live edge ${hhmm(lab.liveEdge)}`}
            style={{ "--live": `${(lab.liveEdge / (HORIZON - 1)) * 100}%` } as CSSProperties}
          />
          <span className="lab-scrub-ticks" aria-hidden="true">
            <span>06:00</span><span>10:00</span><span>14:00</span><span>18:00</span><span>22:00</span><span>24:00</span>
          </span>
        </label>
        {settling && live.slow && <p className="lab-settling" role="status">{settlingWhy}</p>}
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
          <InjectPanel cursor={cursor} enabled={!injectReason} reason={injectReason} onInject={(k, p) => { leave(); lab.inject(k, p); }} />
        </div>
        <aside className="lab-side" aria-label="Advisories and disruptions">
          <AdvisoryChat
            chat={lab.chat}
            advisories={sim.act.advisories}
            pending={pending}
            lang={lab.lang}
            setLang={lab.setLang}
            onReply={live.answerHere}
            onSkip={live.skipHere}
            live={live}
            quiet={silence(sim, cursor)}
          />
          <RiskCard act={sim.act} cursor={cursor} />
        </aside>
      </div>

      <div className="section-gap">
        <Comparison sim={sim} cursor={cursor} run={lab.run} step={step} responses={lab.responses} disruptions={lab.disruptions} />
      </div>
      <div className="section-gap lab-maybe">
        <PlanCard advisories={sim.act.advisories} responses={lab.responses} cursor={cursor} />
      </div>
      {/* With one warning or none, the finished shift's decision record above already says all of this. */}
      {(cursor < HORIZON - 1 || sim.act.advisories.length > 1) && (
        <div className="section-gap">
          <History sim={sim} responses={lab.responses} cursor={cursor} />
        </div>
      )}
      <div className="section-gap">
        <HeatLog sim={sim} cursor={cursor} />
      </div>

      <Card title="Model and assumptions" sub="What the lab calculates and what it does not." provenance="assumption" className="section-gap" id="lab-assumptions">
        <div className="lab-assume">
          <section>
            <h3>Plant</h3>
            <ul>
              <li>One 1.5 t crucible, 1,200 kW supply; 1.45 t charges at 585 kWh/t, melted at 1,160 kW with two 3-min charging pauses (about 50 min).</li>
              <li>Sampling hold 5-9 min at {FURNACE.holdKw} kW, then tap when a mould set is ready. Bath drifts 0.35 °C/min while held; below {1485} °C it is reheated to 1,500 °C at 0.5 kWh/°C before the dip.</li>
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
              <li>Savings are credited only when the order is finished by 22:00, no pour is outside the quality limits, good castings are the same or more, the site meter has no gap and the energy charge is lower.</li>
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
