import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleSlash, Zap } from "lucide-react";
import { Card, StackTable } from "../../components/ui";
import { num, rs } from "../../lib/format";
import {
  HORIZON,
  QUALITY,
  TEMP,
  hhmm,
  type Advisory,
  type Disruption,
  type DisruptionKind,
  type Guardrail,
  type SimResult,
  type SupervisorResponse,
} from "../model.ts";
import { liveOutcome } from "../../live/messages.ts";
import { verdict } from "../../live/verdict.ts";
import { DecisionCard } from "./DecisionCard.tsx";
import type { Step } from "../useStory.ts";
import { compare, sources, type Outcome } from "../outcome.ts";
import { demandNote, verificationRows, type VStatus } from "../verify.ts";
import { HeatLanes, kindLabel } from "./Timeline.tsx";

/* ---------------- Disruption injection ---------------- */

type Field = { key: keyof Disruption; label: string; options: [number | string, string][] };
const DISRUPTIONS: { kind: DisruptionKind; blurb: string; fields: Field[] }[] = [
  { kind: "mould_delay", blurb: "Sand mixer breakdown stops the moulding line. Repair time is uncertain (0.75-1.6× estimate).", fields: [{ key: "durationMin", label: "Repair estimate", options: [[30, "30 min"], [60, "60 min"], [90, "90 min"]] }] },
  { kind: "compressor_idle", blurb: "Standby compressor C2 is left running unloaded.", fields: [] },
  { kind: "air_leak", blurb: "A leak opens on the moulding air header.", fields: [{ key: "magnitude", label: "Leak", options: [[1, "1.0 m³/min"], [1.5, "1.5 m³/min"], [2.5, "2.5 m³/min"]] }] },
  { kind: "tariff", blurb: "Hypothetical grid-stress notice raises the evening rate.", fields: [{ key: "startHour", label: "From", options: [[16, "16:00"], [17, "17:00"], [18, "18:00"]] }, { key: "magnitude", label: "Rate", options: [[1.5, "×1.50"], [2, "×2.00"]] }] },
  { kind: "solar_dip", blurb: "Cloud cuts rooftop solar output.", fields: [{ key: "durationMin", label: "For", options: [[60, "1 h"], [120, "2 h"], [240, "4 h"]] }, { key: "magnitude", label: "Loss", options: [[0.5, "50%"], [0.7, "70%"], [0.9, "90%"]] }] },
  { kind: "urgent_order", blurb: "Buyer adds castings due today.", fields: [{ key: "magnitude", label: "Extra", options: [[1, "1 heat"], [2, "2 heats"]] }] },
  { kind: "charge_delay", blurb: "Charge material arrives late: no new heat can start.", fields: [{ key: "durationMin", label: "For", options: [[20, "20 min"], [45, "45 min"], [90, "90 min"]] }] },
  { kind: "meter_loss", blurb: "A meter stops reporting (communication loss).", fields: [{ key: "meter", label: "Meter", options: [["furnace", "Furnace"], ["incomer", "Incomer"]] }, { key: "durationMin", label: "For", options: [[30, "30 min"], [60, "60 min"], [120, "2 h"]] }] },
];

export function InjectPanel({
  cursor,
  enabled,
  reason,
  onInject,
}: {
  cursor: number;
  enabled: boolean;
  reason: string;
  onInject: (k: DisruptionKind, p: Partial<Disruption>) => void;
}) {
  const [kind, setKind] = useState<DisruptionKind>("mould_delay");
  const [vals, setVals] = useState<Record<string, number | string>>({});
  const def = DISRUPTIONS.find((d) => d.kind === kind)!;
  const value = (f: Field) => vals[`${kind}.${String(f.key)}`] ?? f.options[Math.min(1, f.options.length - 1)][0];
  return (
    <Card title="Inject a disruption" sub={`Takes effect at the sim clock, ${hhmm(cursor)}. Both branches see it.`} id="lab-inject">
      <div className="lab-inject">
        <label className="lab-field">
          <span>Disruption</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as DisruptionKind)}>
            {DISRUPTIONS.map((d) => (
              <option key={d.kind} value={d.kind}>{kindLabel(d.kind)}</option>
            ))}
          </select>
        </label>
        {def.fields.map((f) => (
          <label className="lab-field" key={String(f.key)}>
            <span>{f.label}</span>
            <select
              value={String(value(f))}
              onChange={(e) => {
                const raw = e.target.value;
                const opt = f.options.find((o) => String(o[0]) === raw);
                setVals((v) => ({ ...v, [`${kind}.${String(f.key)}`]: opt ? opt[0] : raw }));
              }}
            >
              {f.options.map(([v, l]) => (
                <option key={String(v)} value={String(v)}>{l}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="small">{def.blurb}</p>
      <button
        className="primary"
        disabled={!enabled}
        onClick={() =>
          onInject(kind, Object.fromEntries(def.fields.map((f) => [f.key, value(f)])) as unknown as Partial<Disruption>)
        }
      >
        <Zap size={14} /> Inject at {hhmm(cursor)}
      </button>
      {!enabled && <p className="small lab-note" role="status">{reason}</p>}
    </Card>
  );
}

/* ---------------- Same-condition comparison ---------------- */

const NOT_CREDITED = {
  meter_gap: "Site meter gap. The model can compare paths but cannot check the saving.",
  incomplete: "Order incomplete. Select Whole day to see the projected outcome.",
  late: "Delivery falls outside the planned shift.",
  quality: "A tap falls outside the quality window.",
  checks: "The production or quality check failed.",
  no_saving: "No reduction in the energy charge.",
};

/** Verdict first, then the figures behind it. */
export function Comparison({ sim, cursor, run, step, responses, disruptions }: {
  sim: SimResult;
  cursor: number;
  run: number;
  step?: Step;
  responses: SupervisorResponse[];
  disruptions: Disruption[];
}) {
  const [scope, setScope] = useState<"now" | "eod">("now");
  useEffect(() => setScope("now"), [run]);
  useEffect(() => {
    if (step === "result") setScope("eod");
  }, [step]);
  const upTo = scope === "now" ? cursor : HORIZON;
  const o = compare(sim, upTo);
  const { none: n, act: a, reason } = o;
  const whole = upTo >= HORIZON - 1;
  const running = step === "run" && !whole;
  const less = n.kwh - a.kwh;
  const line = running
    ? `Finishing both shifts… ${hhmm(cursor)}`
    : whole
      ? verdict(liveOutcome(o)).en
      : Math.abs(less) < 0.5
        ? "No difference so far. Both shifts are the same until a decision changes one."
        : `So far: ${num(Math.abs(less))} kWh ${less > 0 ? "less" : "more"} than without advice.`;
  const rows: [string, number, number, (v: number) => string, boolean][] = [
    ["Grid energy", n.kwh, a.kwh, (v) => `${num(v)} kWh`, true],
    ["Energy charge", n.rs, a.rs, (v) => rs(v, false), true],
    ["CO₂ (grid 0.675 kg/kWh)", n.co2, a.co2, (v) => `${num(v)} kg`, true],
    ["Furnace hold", n.holdMin, a.holdMin, (v) => `${num(v)} min`, true],
    ["of which waiting for moulds", n.mouldWaitMin, a.mouldWaitMin, (v) => `${num(v)} min`, true],
    ["Heats poured", n.heats, a.heats, (v) => num(v), false],
    ["Good castings", n.goodTonnes*1000, a.goodTonnes*1000, (v) => `${num(v, 1)} kg`, false],
    ["Expected rejects", n.rejectKg, a.rejectKg, (v) => `${num(v, 1)} kg`, true],
    ["Taps outside QA window", n.qaFails, a.qaFails, (v) => num(v), true],
  ];
  return (
    <Card
      title="Same shift, run twice"
      sub="Identical disruptions, mould line, solar, tariff and furnace physics. Only the decisions differ."
      provenance="simulated"
      id="lab-compare"
      action={
        <div className="lab-seg" role="group" aria-label="Comparison window">
          <button aria-pressed={scope === "now"} onClick={() => setScope("now")}>To {hhmm(cursor)}</button>
          <button aria-pressed={scope === "eod"} onClick={() => setScope("eod")}>Whole day</button>
        </div>
      }
    >
      <p className={`lab-verdict${whole ? (o.credited ? " good" : " held") : ""}`} id="lab-verdict">{line}</p>
      {whole && <DecisionCard sim={sim} responses={responses} disruptions={disruptions} o={o} upTo={upTo} />}
      <HeatLanes sim={sim} cursor={Math.min(upTo, HORIZON - 1)} />
      <div className="lab-result">
        <StackTable className="lab-compare-table">
          <thead>
            <tr><th>Measure</th><th>No intervention</th><th>With UrjaLens</th><th>Difference</th></tr>
          </thead>
          <tbody>
            {rows.map(([label, nv, av, f, lowerBetter]) => {
              const d = av - nv;
              const good = Math.abs(d) < 1e-6 ? "" : (d < 0) === lowerBetter ? "lab-good" : "lab-bad";
              return (
                <tr key={label}>
                  <td data-label="Measure">{label}</td>
                  <td data-label="No intervention">{f(nv)}</td>
                  <td data-label="With UrjaLens">{f(av)}</td>
                  <td data-label="Difference" className={good}>{Math.abs(d) < 1e-6 ? "same" : `${d > 0 ? "+" : "−"}${f(Math.abs(d))}`}</td>
                </tr>
              );
            })}
          </tbody>
        </StackTable>
        <div className="lab-why">
          {!whole && <h3>Checks before any saving counts</h3>}
          {!whole && <div className={`lab-gate ${reason ? "held" : "ok"}`} role="status">
            {reason ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            <div>
              <strong>
                {reason
                  ? "Saving not credited. " + NOT_CREDITED[reason]
                  : `Energy charge ${rs(n.rs - a.rs, false)} lower · ${num(Math.abs(less),1)} kWh ${less >= 0 ? "less" : "more"} · ${num(Math.abs(n.co2 - a.co2),1)} kg CO₂ ${a.co2 <= n.co2 ? "less" : "more"}`}
              </strong>
              <ul>
                {o.checks.map((c) => (
                  <li key={c.id} className={c.ok ? "" : "lab-bad"}>{c.ok ? "✓" : "✗"} {c.label}: {c.detail}</li>
                ))}
              </ul>
            </div>
          </div>}
          {whole && <Whence sim={sim} o={o} upTo={upTo} />}
          <p className="small">
            {scope === "eod" && sim.act.advisories.some((x) => !responses.some((r) => r.advisoryId === x.id)) ? "Whole day assumes no further replies; later advice left unanswered is treated as not acted on. " : ""}
            The simulation assumes a hot, fully tapped furnace that is cleared to wait. Demand charges are not part of the energy charge. {demandNote(Math.max(n.peak15Kw, a.peak15Kw))} Good castings = liquid × {num(QUALITY.castingYield * 100, 1)}% casting yield × (1 − reject %), which is the reference plant's {num(QUALITY.referenceGoodYield * 100)}% at the 2% base reject.
          </p>
        </div>
      </div>
    </Card>
  );
}

/** Where the difference comes from, in energy and in rupees. */
function Whence({ sim, o, upTo }: { sim: SimResult; o: Outcome; upTo: number }) {
  const first = sim.act.heats.find((h) => h.delay > 0 && h.tapEnd >= 0 && h.tapEnd <= upTo);
  if (!first) return null;
  // The forecast is for the advised delay, so it only describes a heat that waited that long.
  const p = first.prediction && Math.abs(first.delay - first.prediction.recommendedDelay) < 1 ? first.prediction : null;
  const s = sources(sim, o, upTo);
  const parts: [string, number][] = [
    ["Holding molten metal", s.holding],
    ["Reheating the furnace lining", s.reheat],
    ["Standby while the furnace is empty", s.standby],
    ["Cooling pumps and other loads", s.other],
  ];
  return (
    <>
      <h3>Where the difference comes from</h3>
      <dl className="lab-dl lab-share">
        {parts.map(([label, v]) => (
          <div key={label}><dt>{label}</dt><dd>{v < -0.05 ? "+" : v > 0.05 ? "−" : ""}{num(Math.abs(v), 1)} kWh</dd></div>
        ))}
      </dl>
      <p className="small" id="lab-whence">
        In rupees: about {rs(Math.abs(s.energyRs), false)} {s.energyRs >= 0 ? "less" : "more"} from the energy used, and about {rs(Math.abs(s.timingRs), false)} {s.timingRs >= 0 ? "less from melting in cheaper hours" : "more from melting in dearer hours"}.
      </p>
      {p && p.advise && (
        <p className="small" id="lab-break-even">
          Break-even: the forecast already takes off {num(p.restartKwh)} kWh to reheat the furnace. If reheating took {num(p.breakEvenKwh)} kWh more over the shift, this delay would save no energy.
        </p>
      )}
    </>
  );
}

/* ---------------- Re-plan and guardrails ---------------- */

const GuardIcon = ({ s }: { s: Guardrail["status"] }) =>
  s === "pass" ? <CheckCircle2 size={15} className="lab-good" /> : s === "warn" ? <AlertTriangle size={15} className="lab-warn" /> : <CircleSlash size={15} className="lab-bad" />;

export function PlanCard({ advisories, responses, cursor }: { advisories: Advisory[]; responses: SupervisorResponse[]; cursor: number }) {
  const list = advisories.filter((a) => a.kind === "replan" && a.at <= cursor);
  const adv = list[list.length - 1];
  if (!adv?.replan) return null;
  const p = adv.replan;
  const r = responses.find((x) => x.advisoryId === adv.id);
  const cur = new Map(p.current.heats.map((h) => [h.heatIndex, h]));
  const ot = new Map((p.overtime?.heats ?? []).map((h) => [h.heatIndex, h]));
  const ids = [...new Set([...p.current.heats.map((h) => h.heatIndex), ...p.proposed.heats.map((h) => h.heatIndex), ...p.proposed.dropped])].sort((x, y) => x - y);
  const prop = new Map(p.proposed.heats.map((h) => [h.heatIndex, h]));
  return (
    <Card
      title="Re-plan with guardrails"
      sub={`Computed ${hhmm(adv.at)} after ${kindLabel(p.reason).toLowerCase()}. ${r ? `Supervisor: ${r.decision === "accept" ? "adopted" : r.decision === "overtime" ? "adopted with overtime" : "kept current plan"}.` : "Awaiting supervisor."}`}
      provenance="modelled"
      id="lab-plan"
    >
      <ul className="lab-guards">
        {p.guardrails.map((g) => (
          <li key={g.id}><GuardIcon s={g.status} /><div><strong>{g.label}</strong><span>{g.detail}</span></div></li>
        ))}
      </ul>
      {p.overtimeGuardrails && (
        <details className="lab-details">
          <summary>Overtime option (pour by 23:00)</summary>
          <ul className="lab-guards">
            {p.overtimeGuardrails.map((g) => (
              <li key={g.id}><GuardIcon s={g.status} /><div><strong>{g.label}</strong><span>{g.detail}</span></div></li>
            ))}
          </ul>
        </details>
      )}
      <StackTable className="lab-plan-table">
        <thead>
          <tr><th>Heat</th><th>Current start</th><th>Proposed start</th>{p.overtime && <th>Overtime option</th>}<th>Moulds wait</th><th>Expected ₹</th></tr>
        </thead>
        <tbody>
          {ids.map((k) => {
            const c = cur.get(k);
            const q = prop.get(k);
            const o = ot.get(k);
            return (
              <tr key={k}>
                <td data-label="Heat">{k + 1}</td>
                <td data-label="Current start">{c ? hhmm(c.start) : "-"}{c && c.end > 960 ? " ⚠" : ""}</td>
                <td data-label="Proposed start">{q ? hhmm(q.start) : <span className="lab-bad">not scheduled</span>}</td>
                {p.overtime && <td data-label="Overtime option">{o ? hhmm(o.start) : "-"}</td>}
                <td data-label="Moulds wait">{q ? `${num(q.wait)} min` : "-"}</td>
                <td data-label="Expected ₹">{q ? rs(q.costRs, false) : "-"}</td>
              </tr>
            );
          })}
        </tbody>
      </StackTable>
      <p className="small">
        Expected energy cost of remaining heats: current plan {rs(p.current.costRs, false)} (last pour {hhmm(p.current.lastEnd)}), proposed {rs(p.proposed.costRs, false)} (last pour {p.proposed.heats.length ? hhmm(p.proposed.lastEnd) : "-"}). Planning uses P50 mould forecasts and nominal melt times; actual heats can differ.
      </p>
    </Card>
  );
}

/* ---------------- Heat log with QA evidence ---------------- */

export function HeatLog({ sim, cursor }: { sim: SimResult; cursor: number }) {
  const done = (h: { tapEnd: number }) => h.tapEnd >= 0 && h.tapEnd <= cursor;
  const rows = sim.act.heats.filter(done);
  return (
    <Card title="Heat log and QA evidence" sub="Completed heats. Dip readings are simulated immersion-thermocouple values before tap." provenance="simulated" id="lab-heats">
      {rows.length === 0 ? (
        <p className="muted">No heat has been poured yet.</p>
      ) : (
        <StackTable className="lab-heat-table">
          <thead>
            <tr><th>Heat</th><th>Power-on</th><th>Tap</th><th>Hold (twin)</th><th>Mould wait (twin)</th><th>kWh (twin)</th><th>Dip °C</th><th>Reject</th></tr>
          </thead>
          <tbody>
            {rows.map((h) => {
              const n = sim.none.heats[h.index];
              const nd = n && done(n);
              const qa = h.dipReading >= TEMP.qaMin && h.dipReading <= TEMP.qaMax;
              return (
                <tr key={h.index}>
                  <td data-label="Heat">{h.index + 1}{h.delay > 0 ? <span className="chip info">+{h.delay} min</span> : null}</td>
                  <td data-label="Power-on">{hhmm(h.powerOn)}</td>
                  <td data-label="Tap">{hhmm(h.tapStart)}</td>
                  <td data-label="Hold (twin)">{num(h.holdMin)} ({nd ? num(n.holdMin) : "-"}) min</td>
                  <td data-label="Mould wait (twin)">{num(h.mouldWait)} ({nd ? num(n.mouldWait) : "-"}) min</td>
                  <td data-label="kWh (twin)">{num(h.kwh)} ({nd ? num(n.kwh) : "-"})</td>
                  <td data-label="Dip °C"><span className={`chip ${qa ? "good" : "critical"}`}>{h.dipReading}</span>{h.reheatKwh > 0 ? <small> reheated</small> : null}</td>
                  <td data-label="Reject">{num(h.rejectPct, 1)}%</td>
                </tr>
              );
            })}
          </tbody>
        </StackTable>
      )}
    </Card>
  );
}

/* ---------------- Action verification history ---------------- */

const STATUS: Record<VStatus, [string, string]> = {
  awaiting: ["Awaiting", "neutral"],
  tracking: ["Tracking", "info"],
  verified: ["Credited", "good"],
  estimated: ["Estimated", "warning"],
  unverifiable: ["Unverifiable", "critical"],
  declined: ["Declined", "neutral"],
  withheld: ["Not credited", "critical"],
  info: ["Logged", "neutral"],
};

export function History({ sim, responses, cursor }: { sim: SimResult; responses: SupervisorResponse[]; cursor: number }) {
  const rows = verificationRows(sim, responses, cursor);
  return (
    <Card title="Every warning and what it did" sub="Each reply, and what the simulated meters show against the same shift without it." provenance="simulated" id="lab-history">
      {rows.length === 0 ? (
        <p className="muted">No advisories yet.</p>
      ) : (
        <StackTable className="lab-history-table">
          <thead>
            <tr><th>Time</th><th>Advisory</th><th>Reply</th><th>Status</th><th>Saving</th><th>Evidence</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const [label, cls] = STATUS[r.status];
              return (
                <tr key={r.id}>
                  <td data-label="Time">{hhmm(r.advisory.at)}</td>
                  <td data-label="Advisory">{r.action?.summary ?? r.advisory.kind.replace("_", " ")}</td>
                  <td data-label="Reply" lang={r.response && !r.response.via ? r.response.lang : undefined}>{!r.response ? "-" : r.response.via ? r.response.summary?.en : `“${r.response.text}”`}</td>
                  <td data-label="Status"><span className={`chip ${cls}`}>{label}</span></td>
                  <td data-label="Saving">
                    {r.kwh != null && r.status !== "withheld"
                      ? `${num(r.kwh)} kWh · ${rs(r.rs ?? 0, false)} · ${num(r.co2 ?? 0)} kg CO₂`
                      : "-"}
                  </td>
                  <td data-label="Evidence" className="wrap-cell">{r.evidence}</td>
                </tr>
              );
            })}
          </tbody>
        </StackTable>
      )}
      <p className="small">Per-action savings can overlap (a re-plan window includes delayed heats). The comparison card's total is the exact branch difference.</p>
    </Card>
  );
}
