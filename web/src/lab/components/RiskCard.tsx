import { Card } from "../../components/ui";
import { num, rs } from "../../lib/format";
import { ECON, PREDICTION, hhmm, type BranchResult } from "../model.ts";
import { QUIET } from "../outcome.ts";
import { HIST_BINS } from "../predict.ts";

export function RiskCard({ act, cursor }: { act: BranchResult; cursor: number }) {
  const withPred = act.heats.filter((h) => h.prediction && h.decisionAt <= cursor);
  const latest = withPred[withPred.length - 1];
  const p = latest?.prediction;
  const realised = withPred.filter((h) => h.tapStart >= 0 && h.tapStart <= cursor && h.prediction);
  const inBand = realised.filter(
    (h) => h.waitIfNoDelay >= h.prediction!.p10 - 0.5 && h.waitIfNoDelay <= h.prediction!.p90 + 0.5,
  ).length;
  const max = p ? Math.max(1, ...p.histogram) : 1;
  return (
    <Card
      title="Pre-start hold risk"
      sub="Before each power-on: how long would molten metal wait for moulds? 400 seeded outcomes per heat."
      provenance="modelled"
      id="lab-risk"
    >
      {!p ? (
        <p className="muted">The first forecast appears when heat 1 is charged at 06:00.</p>
      ) : (
        <div className="lab-risk">
          <div className="lab-risk-head">
            <div>
              <span className="lab-kicker">Heat {latest.index + 1} · forecast at {hhmm(p.decisionAt)}</span>
              <strong className={p.pOver10 >= PREDICTION.adviseMinPOver10 ? "lab-risk-high" : "lab-risk-low"}>
                {Math.round(p.pOver10 * 100)}% chance of waiting over 10 min
              </strong>
            </div>
            <span className={`chip ${p.advise ? "warning" : p.quiet === "low_risk" ? "good" : "neutral"}`}>
              {p.advise ? `Advise: delay ${p.recommendedDelay} min` : QUIET[p.quiet ?? "low_risk"].label}
            </span>
          </div>
          <svg viewBox="0 0 300 92" className="lab-hist" role="img" aria-label={`Predicted mould wait if started as planned: P10 ${num(p.p10)} min, median ${num(p.p50)} min, P90 ${num(p.p90)} min.`}>
            {p.histogram.map((c, i) => {
              const h = (c / max) * 64;
              return (
                <g key={i}>
                  <rect x={8 + i * 32} y={70 - h} width={26} height={h} rx={2} className={i >= 2 ? "lab-hist-bad" : "lab-hist-ok"} />
                  <text x={21 + i * 32} y={84} textAnchor="middle" className="lab-axis">
                    {i === HIST_BINS - 1 ? "40+" : i * 5}
                  </text>
                </g>
              );
            })}
          </svg>
          <p className="small">Minutes of mould wait if power-on is not delayed</p>
          {p.quiet && <p className="small"><b>No message sent:</b> {QUIET[p.quiet].why}</p>}
          <dl className="lab-dl">
            <div><dt>Moulds ready (P10-P90)</dt><dd>{hhmm(p.mouldReady.p10)}-{hhmm(p.mouldReady.p90)}</dd></div>
            <div><dt>Wait P10 / P50 / P90</dt><dd>{num(p.p10)} / {num(p.p50)} / {num(p.p90)} min</dd></div>
            <div><dt>Melt timing spread</dt><dd>±{p.meltSigma} min{p.meltSigma > 2 ? " (furnace meter offline)" : ""}</dd></div>
            <div><dt>Shift slack / delay cap</dt><dd>{num(p.slackMin)} / {p.capMin} min</dd></div>
            {p.recommendedDelay > 0 && (
              <>
                <div><dt>Expected energy saving</dt><dd>{num(p.savingKwh)} kWh · {rs(p.savingRs)}</dd></div>
                <div><dt>Risk if moulds arrive early</dt><dd>{Math.round(p.pTapDelay * 100)}% chance tap is later; P90 {num(p.p90TapDelay)} min</dd></div>
                <div><dt>Energy to reheat the furnace</dt><dd>{num(p.restartKwh)} kWh, already taken off</dd></div>
              </>
            )}
          </dl>
          <details className="lab-details">
            <summary>Estimated change by delay (vs starting on time)</summary>
            <p className="small">Shown separately from the expected energy saving above, which counts electricity charges only. Each row compares waiting against starting on time (0 min), including reheating, cooling, reject risk and time cost.</p>
            <table className="lab-mini-table">
              <thead><tr><th>Delay</th><th>Estimated change including delay and reject costs</th><th>Wait</th><th>Later tap</th></tr></thead>
              <tbody>
                {(() => {
                  const baseRs = p.options[0]?.expectedRs ?? 0;
                  return p.options.map((o) => {
                    const delta = o.expectedRs - baseRs;
                    const label = o.delay === 0
                      ? "₹0 (baseline)"
                      : Math.abs(delta) < 0.5
                        ? "₹0"
                        : `${delta < 0 ? "−" : "+"}${rs(Math.abs(delta))}`;
                    return (
                      <tr key={o.delay} className={o.delay === p.recommendedDelay ? "lab-row-best" : undefined}>
                        <td>{o.delay} min</td>
                        <td>{label}</td>
                        <td>{num(o.expectedWait, 1)} min</td>
                        <td>{num(o.expectedTapDelay, 1)} min</td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
            <p className="small">Estimated change = hold and reheating energy difference at the ToD price + standby + extra rejects at ₹25/kg + later tap (₹{ECON.idleRsPerMin}/min while the shift has slack, ₹{ECON.lostProductionRsPerMin}/min once it does not). Advice is raised when the best delay is ≥ {PREDICTION.adviseMinDelay} min and P(wait &gt; 10 min) ≥ {PREDICTION.adviseMinPOver10 * 100}%.</p>
          </details>
          {realised.length > 0 && (
            <p className="small lab-calib">
              Calibration so far: the realised no-delay wait fell inside the P10-P90 band for {inBand} of {realised.length} heat{realised.length === 1 ? "" : "s"}.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
