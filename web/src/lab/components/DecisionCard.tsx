import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { num, rs } from "../../lib/format";
import { SHIFT_END, hhmm, type Disruption, type SimResult, type SupervisorResponse } from "../model.ts";
import type { Outcome } from "../outcome.ts";
import { decisionRecord } from "../record.ts";
import { verificationRows } from "../verify.ts";

const SHOWN = 3;
const money = (v: number) => (Math.abs(v) < 0.5 ? "No change" : `${rs(Math.abs(v), false)} ${v > 0 ? "less" : "more"}`);
const energy = (v: number, digits: number) =>
  Math.abs(v) < 0.05 ? "No change" : `${num(Math.abs(v), digits)} kWh ${v > 0 ? "less" : "more"}`;
/** Green only for a saving that counts: a shift that made less also used less. */
const tone = (v: number, near: number, credited: boolean) => (Math.abs(v) < near ? "" : v < 0 ? "lab-bad" : credited ? "lab-good" : "");

/** The whole decision on one screen: reply, forecast, result, last pour, checks, credit. */
export function DecisionCard({ sim, responses, disruptions, o, upTo }: {
  sim: SimResult;
  responses: SupervisorResponse[];
  disruptions: Disruption[];
  o: Outcome;
  upTo: number;
}) {
  const r = decisionRecord(sim, responses, disruptions, o);
  const later = Math.round(o.act.lastPour - o.none.lastPour);
  // Nothing changed (a refusal, or no reply): the charge check reads "no change", not a failure.
  const same = Math.abs(r.actual.rs) < 0.5 && Math.abs(r.actual.kwh) < 0.05;
  const checks = [
    ...o.checks,
    { id: "charge", label: "Lower energy charge", ok: r.actual.rs > 0.005, detail: "", same },
  ];
  const evidence = sim.act.advisories.length === 1 && r.replies.length === 1 ? verificationRows(sim, responses, upTo)[0]?.evidence : "";
  // With no forecast and no difference, a table would only say "none" four times.
  const plain = !r.forecast && Math.abs(r.actual.rs) < 0.5 && Math.abs(r.actual.kwh) < 0.05;
  return (
    <section className={`lab-gate lab-record ${o.credited ? "ok" : "held"}`} aria-label="Decision record">
      <div className={`lab-record-grid${plain ? " plain" : ""}`}>
        <div>
          <h3>Decision</h3>
          {r.replies.length === 0 && (
            <>
              <strong>{r.silent ? "No warning sent" : "No reply yet"}</strong>
              <p>{r.silent ? `Reason: ${r.silent}` : "The plan was kept."}</p>
            </>
          )}
          {r.replies.slice(0, SHOWN).map((x) => (
            <div key={x.id} className="lab-record-reply">
              <strong>{x.what}</strong>
              <p>{x.about}, warned {hhmm(x.at)}. Decided by: <b>{x.who.replace(/^(Phone|This) /, "$1\u00a0")}</b></p>
            </div>
          ))}
          {r.replies.length > SHOWN && <p>{r.replies.length - SHOWN} more in the list of warnings below.</p>}
          {/* The replay runs on after the first decision, so later warnings were never shown on any screen. */}
          {r.unanswered > 0 && r.replies.length > 0 && (
            <p>{r.unanswered === 1 ? "1 later warning was" : `${r.unanswered} later warnings were`} not shown in this replay, so the plan stayed as it was.</p>
          )}
        </div>
        {plain ? <div>
          <h3>Energy and cost</h3>
          <strong>No change</strong>
          <p>{r.silent ? "No warning, so no forecast." : r.gap}</p>
        </div> : <div>
          <table>
            <thead>
              <tr><td /><th scope="col">Forecast</th><th scope="col">Result</th></tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Energy charge</th>
                <td>{r.forecast ? money(r.forecast.rs) : "None"}</td>
                <td className={`lab-actual ${tone(r.actual.rs, 0.5, o.credited)}`}>{money(r.actual.rs)}</td>
              </tr>
              <tr>
                <th scope="row">Energy</th>
                <td>{r.forecast ? energy(r.forecast.kwh, 0) : "None"}</td>
                <td className={`lab-actual ${tone(r.actual.kwh, 0.05, o.credited)}`}>{energy(r.actual.kwh, 1)}</td>
              </tr>
            </tbody>
          </table>
          {r.gap && <p className="lab-record-gap">{r.gap}</p>}
        </div>}
        <div>
          <h3>Last pour</h3>
          <strong>{hhmm(o.none.lastPour)} without, {hhmm(o.act.lastPour)} with</strong>
          <p>
            {later === 0 ? "Same time" : `${Math.abs(later)} min ${later > 0 ? "later" : "earlier"}`}
            {o.act.lastPour > SHIFT_END ? ", after the shift end at 22:00." : ", before the shift ends at 22:00."}
          </p>
        </div>
        <div>
          <h3>Does it count?</h3>
          <strong className="lab-credit">
            {o.credited ? <CheckCircle2 size={18} aria-hidden="true" /> : <AlertTriangle size={18} aria-hidden="true" />}
            {o.credited ? "Credited" : "Not credited"}
          </strong>
          <p>{r.credit}</p>
        </div>
      </div>
      <ul className="lab-record-checks" aria-label="Checks before any saving counts">
        {checks.map((c) => (
          <li key={c.id} className={c.ok || ("same" in c && c.same) ? "" : "lab-bad"}>
            {c.ok ? "✓" : "same" in c && c.same ? "–" : "✗"} {c.label}{"same" in c && c.same && !c.ok ? ": no change" : !c.ok && c.detail ? `: ${c.detail}` : ""}
          </li>
        ))}
      </ul>
      {r.why.length > 0 && <p className="lab-record-why"><b>What really happened:</b> {r.why.join(" ")}</p>}
      {evidence && (
        <details className="lab-details">
          <summary>Meter evidence</summary>
          <p>{evidence}</p>
        </details>
      )}
    </section>
  );
}
