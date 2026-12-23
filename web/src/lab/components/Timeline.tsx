import { HORIZON, SHIFT_END, hhmm, type Disruption, type HeatRec, type SimResult } from "../model.ts";

const W = 1000;
const L = 62;
const R = 12;
const x = (m: number) => L + (Math.max(0, Math.min(HORIZON, m)) / HORIZON) * (W - L - R);

const KIND_LABEL: Record<Disruption["kind"], string> = {
  mould_delay: "Mould delay",
  compressor_idle: "Compressor idle",
  air_leak: "Air leak",
  tariff: "Tariff notice",
  solar_dip: "Solar dip",
  urgent_order: "Urgent order",
  charge_delay: "Charge delay",
  meter_loss: "Meter loss",
};

export const kindLabel = (k: Disruption["kind"]) => KIND_LABEL[k];

type Seg = { from: number; to: number; cls: string; label: string };

/** Gantt segments of a heat, clipped to what has happened by `cursor`. */
export function heatSegments(h: HeatRec, cursor: number): Seg[] {
  const segs: Seg[] = [];
  const add = (from: number, to: number, cls: string, label: string) => {
    const b = Math.min(to < 0 ? cursor : to, cursor);
    if (from >= 0 && b > from) segs.push({ from, to: b, cls, label });
  };
  const chargeEnd = h.decisionAt + 4;
  add(h.decisionAt, chargeEnd, "seg-charge", "charging");
  add(chargeEnd, h.powerOn, "seg-wait", "delayed power-on");
  if (h.powerOn >= 0) add(h.powerOn, h.meltEnd, "seg-melt", "melt");
  if (h.meltEnd >= 0) {
    const chemEnd = h.meltEnd + h.chemMin;
    add(h.meltEnd, h.tapStart >= 0 ? Math.min(chemEnd, h.tapStart) : chemEnd, "seg-chem", "sampling hold");
    if (h.tapStart < 0 || h.tapStart > chemEnd) add(chemEnd, h.tapStart, "seg-hold", "waiting for moulds");
  }
  if (h.tapStart >= 0) add(h.tapStart, h.tapEnd, "seg-tap", "tap");
  return segs;
}

function bands(mult: Float64Array) {
  const out: { from: number; to: number; v: number }[] = [];
  for (let m = 0; m < HORIZON; m++) {
    const last = out[out.length - 1];
    if (last && last.v === mult[m]) last.to = m + 1;
    else out.push({ from: m, to: m + 1, v: mult[m] });
  }
  return out;
}

export function Timeline({
  sim,
  cursor,
  disruptions,
}: {
  sim: SimResult;
  cursor: number;
  disruptions: Disruption[];
}) {
  const H = 210;
  const top = 18;
  const bottom = H - 22;
  const yMax = 1600;
  const y = (kw: number) => bottom - (Math.min(yMax, kw) / yMax) * (bottom - top);
  const line = (a: Float64Array) => {
    const pts: string[] = [];
    for (let m = 0; m <= cursor && m < HORIZON; m += 2) pts.push(`${x(m).toFixed(1)},${y(a[m]).toFixed(1)}`);
    return pts.join(" ");
  };
  const gaps: [number, number][] = [];
  for (let m = 0; m < Math.min(cursor, HORIZON); m++) {
    if (sim.shared.furnaceMeterOk[m] && sim.shared.incomerMeterOk[m]) continue;
    const last = gaps[gaps.length - 1];
    if (last && last[1] === m) last[1] = m + 1;
    else gaps.push([m, m + 1]);
  }
  const shown = disruptions.filter((d) => d.at <= cursor);
  const ticks = Array.from({ length: 10 }, (_, i) => i * 120);
  return (
    <div className="lab-timeline">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Incomer load from 06:00 to ${hhmm(cursor)} for both branches, with tariff bands and ${shown.length} injected events.`}>
        {bands(sim.shared.mult).map((b) => (
          <rect key={b.from} x={x(b.from)} y={top} width={x(b.to) - x(b.from)} height={bottom - top} className={b.v > 1.3 ? "band-stress" : b.v > 1 ? "band-peak" : b.v < 1 ? "band-night" : "band-normal"} />
        ))}
        {gaps.map(([a, b]) => (
          <rect key={a} x={x(a)} y={top} width={Math.max(1, x(b) - x(a))} height={bottom - top} fill="url(#lab-gap)" />
        ))}
        <defs>
          <pattern id="lab-gap" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#b9b6ad" strokeWidth="1.5" />
          </pattern>
        </defs>
        {[0, 400, 800, 1200, 1600].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e4e3dc" />
            <text x={L - 6} y={y(v) + 3} textAnchor="end" className="lab-axis">{v}</text>
          </g>
        ))}
        {ticks.map((m) => (
          <text key={m} x={x(m)} y={H - 6} textAnchor="middle" className="lab-axis">{hhmm(m)}</text>
        ))}
        <line x1={x(SHIFT_END)} x2={x(SHIFT_END)} y1={top} y2={bottom} stroke="#8a877e" strokeDasharray="4 3" />
        <text x={x(SHIFT_END) + 4} y={top + 10} className="lab-axis">shift end</text>
        <polyline points={line(sim.none.series.incomer)} fill="none" stroke="#9c9a92" strokeWidth={1.4} strokeDasharray="4 2" />
        <polyline points={line(sim.act.series.incomer)} fill="none" stroke="#0b5e0b" strokeWidth={1.6} />
        {shown.map((d) => (
          <g key={d.id}>
            <line x1={x(d.at)} x2={x(d.at)} y1={top} y2={bottom} stroke="#b52b2b" strokeOpacity={0.5} />
            <path d={`M ${x(d.at) - 5} ${top - 8} L ${x(d.at) + 5} ${top - 8} L ${x(d.at)} ${top} Z`} fill="#b52b2b">
              <title>{`${kindLabel(d.kind)} at ${hhmm(d.at)}`}</title>
            </path>
          </g>
        ))}
        <line x1={x(cursor)} x2={x(cursor)} y1={top - 4} y2={bottom} stroke="#0b3d2e" strokeWidth={2} />
        <text x={L} y={11} className="lab-axis">kW at incomer</text>
      </svg>
      <div className="lab-legend" aria-hidden="true">
        <span><i className="lg-act" />With UrjaLens</span>
        <span><i className="lg-none" />No intervention (same conditions)</span>
        <span><i className="lg-peak" />Peak ×1.25</span>
        <span><i className="lg-stress" />Raised by notice</span>
        <span><i className="lg-night" />Night ×0.95</span>
        <span><i className="lg-gap" />Meter gap</span>
      </div>
      <HeatLanes sim={sim} cursor={cursor} />
    </div>
  );
}

/** Both branches heat by heat, up to the clock. */
export function HeatLanes({ sim, cursor }: { sim: SimResult; cursor: number }) {
  const rows: [string, HeatRec[]][] = [
    ["No intervention", sim.none.heats],
    ["With UrjaLens", sim.act.heats],
  ];
  return (
    <>
      <div className="lab-lanes">
      <svg viewBox={`0 0 ${W} 84`} className="lab-gantt" role="img" aria-label="Heat timeline for both branches: charging, delayed power-on, melt, sampling hold, mould wait and tap.">
        {rows.map(([label, heats], r) => (
          <g key={label} transform={`translate(0 ${6 + r * 38})`}>
            <text x={0} y={18} className="lab-axis lab-gantt-label">{r === 0 ? "Without" : "With"}</text>
            <rect x={L} y={4} width={W - L - R} height={22} fill="#f3f3ee" rx={3} />
            {heats.flatMap((h) =>
              heatSegments(h, cursor).map((s, i) => (
                <rect key={`${h.index}-${i}`} x={x(s.from)} y={4} width={Math.max(0.8, x(s.to) - x(s.from))} height={22} className={s.cls}>
                  <title>{`${label}, heat ${h.index + 1}: ${s.label} ${hhmm(s.from)}-${hhmm(s.to)}`}</title>
                </rect>
              )),
            )}
            {heats
              .filter((h) => h.powerOn >= 0 && h.powerOn <= cursor)
              .map((h) => (
                <text key={h.index} x={x(h.powerOn) + 2} y={19} className="lab-gantt-num">{h.index + 1}</text>
              ))}
          </g>
        ))}
        <line x1={x(cursor)} x2={x(cursor)} y1={4} y2={82} stroke="#0b3d2e" strokeWidth={2} />
      </svg>
      </div>
      <div className="lab-legend" aria-hidden="true">
        <span><i className="seg-melt" />Melt</span>
        <span><i className="seg-chem" />Sampling hold</span>
        <span><i className="seg-hold" />Waiting for moulds</span>
        <span><i className="seg-wait" />Delayed power-on (20 kW)</span>
        <span><i className="seg-tap" />Tap</span>
      </div>
    </>
  );
}
