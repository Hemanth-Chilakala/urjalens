import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { RotateCcw } from "lucide-react";
import { useHeat } from "../api/client";
import type { HeatDetail, LeadHeat } from "../api/types";
import { dayLabel, duration, num, rs, time } from "../lib/format";
import { useMediaQuery } from "../lib/useMediaQuery";
const MELT_MS = 1500;
const HOLD_MS = 3600;
/** Rupees lost up to each minute: the API's excess cost for this heat, spread
 * over its own excess windows by furnace power. The last value is the API's. */
function costCurve(d: HeatDetail, h: LeadHeat) {
  const inExcess = (ts: string) =>
    h.excess_windows.some(
      (w) => Date.parse(ts) >= Date.parse(w.start) && Date.parse(ts) < Date.parse(w.end),
    );
  let sum = 0;
  const cumulative = d.trace.map((p) => {
    if (inExcess(p.ts)) sum += Number(p.furnace_kw) || 0;
    return sum;
  });
  return cumulative.map((v) => (sum ? (v / sum) * (h.excess_rs ?? 0) : 0));
}
/** Middle of the longest full-power stretch, where "Melting" fits. */
function widestMelt(points: { m: number; kw: number }[], top: number) {
  let best = [0, 0];
  let from = -1;
  for (const p of points) {
    if (p.kw < top * 0.8) from = -1;
    else {
      if (from < 0) from = p.m;
      if (p.m - from > best[1] - best[0]) best = [from, p.m];
    }
  }
  return { mid: (best[0] + best[1] + 1) / 2, length: best[1] - best[0] + 1 };
}
/** Opens on the finished heat, so the figures always match the words beside
 * them. Replay plays the melt, then the wait with the cost running. */
function usePlayhead(end: number, meltEnd: number, still: boolean) {
  const [t, setT] = useState(end);
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (still || run === 0) {
      setT(end);
      return;
    }
    let raf = 0;
    let from: number | null = null;
    const tick = (now: number) => {
      from ??= now;
      const ms = now - from;
      const next =
        ms < MELT_MS
          ? (ms / MELT_MS) * meltEnd
          : meltEnd + ((ms - MELT_MS) / HOLD_MS) * (end - meltEnd);
      setT(Math.min(end, next));
      if (next < end) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [end, meltEnd, still, run]);
  return { t, replay: () => setRun((r) => r + 1) };
}
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}
function Trace({ d, h }: { d: HeatDetail; h: LeadHeat }) {
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const { ref, width } = useWidth();
  const at = (ts: string) => duration(d.heat.start, ts);
  const end = at(h.hold_end);
  const ready = at(h.hold_start);
  const limit = Math.min(end, ready + (h.practice_hold_min ?? 0));
  const { t, replay } = usePlayhead(end, ready, still);
  const cost = useMemo(() => costCurve(d, h), [d, h]);
  const narrow = width < 520;
  const height = narrow ? 230 : 290;
  const pad = { l: narrow ? 0 : 46, r: 2, t: 14, b: 26 };
  const top = Math.max(...d.trace.map((p) => Number(p.furnace_kw) || 0)) * 1.06;
  const x = (m: number) => pad.l + (m / end) * (width - pad.l - pad.r);
  const y = (kw: number) => pad.t + (1 - kw / top) * (height - pad.t - pad.b);
  const base = y(0);
  const points = d.trace
    .map((p) => ({ m: at(p.ts), kw: Number(p.furnace_kw) || 0 }))
    .filter((p) => p.m < end);
  const melt = widestMelt(points, top);
  // The word needs about 64 px of solid bar; on a phone it is left out.
  const meltLabel = x(melt.length) - x(0) > 64 ? melt.mid : Infinity;
  const area = (a: number, b: number) => {
    const upto = Math.min(b, t);
    if (upto <= a) return "";
    let path = `M${x(a)} ${base}`;
    for (const p of points) {
      if (p.m + 1 <= a || p.m >= upto) continue;
      path += `L${x(Math.max(a, p.m)).toFixed(1)} ${y(p.kw).toFixed(1)}L${x(Math.min(p.m + 1, upto)).toFixed(1)} ${y(p.kw).toFixed(1)}`;
    }
    return `${path}L${x(upto)} ${base}Z`;
  };
  const shown = cost[Math.min(cost.length - 1, Math.max(0, Math.floor(t)))] ?? 0;
  const lost = t >= end ? (h.excess_rs ?? 0) : shown;
  const waited = Math.max(0, Math.min(end, t) - ready);
  const summary = `Furnace power for heat ${h.heat_no}. It melted from ${time(d.heat.start)} to ${time(h.hold_start)}, then held liquid iron until ${time(h.hold_end)}: ${num(h.hold_min)} minutes against ${num(h.practice_hold_min)} in good practice. The extra wait used ${num(h.excess_kwh)} kWh and cost ${rs(h.excess_rs, false)}.`;
  return (
    <>
      <div className="trace-plot" ref={ref} role="img" aria-label={summary}>
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {t > limit && (
              <rect
                className="trace-wait"
                x={x(limit)}
                y={pad.t}
                width={x(t) - x(limit)}
                height={base - pad.t}
              />
            )}
            {!narrow &&
              [0, 500, 1000].map((kw) => (
                <g key={kw}>
                  <line className="trace-grid" x1={pad.l} x2={width} y1={y(kw)} y2={y(kw)} />
                  <text x={pad.l - 8} y={y(kw) + 4} textAnchor="end">
                    {num(kw)}
                  </text>
                </g>
              ))}
            <path className="trace-melt" d={area(0, ready)} />
            {t >= meltLabel && (
              <text className="trace-label" x={x(meltLabel)} y={base - 14} textAnchor="middle">
                Melting
              </text>
            )}
            <path className="trace-hold" d={area(ready, limit)} />
            <path className="trace-excess" d={area(limit, end)} />
            <line className="trace-base" x1={pad.l} x2={width} y1={base} y2={base} />
            {t < end && <line className="trace-now" x1={x(t)} x2={x(t)} y1={pad.t} y2={base} />}
            <text x={x(0)} y={height - 6}>
              {time(d.heat.start)}
            </text>
            <text x={x(ready)} y={height - 6} textAnchor="middle">
              {time(h.hold_start)}
            </text>
            <text x={width - 2} y={height - 6} textAnchor="end">
              {time(h.hold_end)}
            </text>
          </svg>
        )}
        {width > 0 && (
          <div
            className="trace-meter"
            aria-hidden="true"
            style={{ left: x(ready), width: width - x(ready) }}
          >
            {waited > 0 && (
              <>
                <span>Iron waiting</span>
                <strong>{num(Math.floor(waited))} min</strong>
                <b>{rs(lost, false)} lost</b>
              </>
            )}
          </div>
        )}
      </div>
      {!still && (
        <button className="trace-replay" onClick={replay}>
          <RotateCcw size={13} /> Replay
        </button>
      )}
    </>
  );
}
/** The opening picture: one real screen of the product, not an illustration. */
export function HoldTrace({ h }: { h: LeadHeat }) {
  const q = useHeat(h.heat_id);
  return (
    <figure className="hold-trace">
      <figcaption>
        <strong>Furnace power, kW</strong>
        <span>
          Heat {h.heat_no} · {dayLabel(h.start)} · simulated plant
        </span>
      </figcaption>
      {q.data ? (
        <Trace d={q.data} h={h} />
      ) : (
        <div className={`trace-plot ${q.isError ? "" : "skeleton dark"}`}>
          {q.isError && (
            <p className="trace-error">
              The furnace trace did not load.{" "}
              <button onClick={() => void q.refetch()}>Try again</button>
            </p>
          )}
        </div>
      )}
      <p className="trace-words">
        The iron was ready at {time(h.hold_start)}.{" "}
        {/mould/i.test(h.scenario_note) ? "The moulds were late." : "Nobody poured it."}{" "}
        The furnace kept it hot for {num(h.hold_min)} minutes;{" "}
        {num(h.practice_hold_min)} is good practice.{" "}
        <Link to={`/heats?heat=${encodeURIComponent(h.heat_id)}`}>See this heat</Link>
      </p>
    </figure>
  );
}
export function TraceSkeleton({ slow }: { slow: boolean }) {
  return (
    <div className="hold-trace" role="status">
      <div className="trace-caption-space">
        {slow
          ? "The demo server is waking up. This takes a few seconds."
          : "Loading the furnace trace…"}
      </div>
      <div className="trace-plot skeleton dark" />
      <div className="trace-words" />
    </div>
  );
}
