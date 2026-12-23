import { COMPRESSOR, PHASES, TEMP, hhmm, type BranchResult, type Shared } from "../model.ts";
import { bandName, inStops } from "../plant.ts";

const PHASE_LABEL: Record<string, string> = {
  idle: "Idle, empty",
  charging: "Charging scrap",
  waiting: "Charged, power-on delayed",
  melting: "Melting",
  holding: "Holding molten metal",
  reheat: "Reheating before tap",
  tapping: "Tapping to ladle",
};

function bathColour(temp: number) {
  if (!Number.isFinite(temp)) return "#8b8f86";
  const x = Math.max(0, Math.min(1, (temp - 1150) / 380));
  const r = 200 + Math.round(55 * x);
  const g = 70 + Math.round(150 * x);
  const b = 20 + Math.round(40 * x);
  return `rgb(${r},${g},${b})`;
}

/** On a phone the drawing scrolls sideways: start at the furnace, in the middle. */
const showFurnace = (el: HTMLElement | null) => {
  if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
};

export function FactoryFloor({
  branch,
  shared,
  cursor,
}: {
  branch: BranchResult;
  shared: Shared;
  cursor: number;
}) {
  const m = Math.max(0, Math.min(cursor, branch.series.phase.length - 1));
  const s = branch.series;
  const phase = PHASES[s.phase[m]];
  const kw = s.furnace[m];
  const temp = s.temp[m];
  const heat = branch.heats.find(
    (h) => h.decisionAt <= m && (h.tapEnd < 0 || h.tapEnd > m),
  );
  const ready = shared.mouldReady.filter((t) => t <= m).length;
  const used = branch.heats.filter((h) => h.tapStart >= 0 && h.tapStart <= m).length;
  const buffer = Math.max(0, ready - used);
  const lineRun = !inStops(m, shared.lineStops) && m < 960;
  const c2 = s.c2On[m] === 1;
  const c1Kw = s.compressor[m] - (c2 ? COMPRESSOR.unloadedKw : 0);
  const leak = s.leak[m];
  const solar = s.solar[m];
  const furnaceOk = shared.furnaceMeterOk[m] === 1;
  const incomerOk = shared.incomerMeterOk[m] === 1;
  const band = bandName(m);
  const price = shared.price[m];

  let fill = 0;
  if (phase === "charging" || phase === "waiting") fill = 0.55;
  else if (phase === "melting" && heat) fill = 0.45 + 0.5 * Math.min(1, (m - heat.powerOn + 1) / heat.meltMin);
  else if (phase === "holding" || phase === "reheat") fill = 0.95;
  else if (phase === "tapping" && heat) fill = 0.95 * (1 - (m - heat.tapStart) / 6);
  const solid = phase === "charging" || phase === "waiting";
  const energised = phase === "melting" || phase === "holding" || phase === "reheat";
  const holdLong = phase === "holding" && heat && m - heat.meltEnd > heat.chemMin;

  const crucibleTop = 120;
  const crucibleBottom = 290;
  const fillTop = crucibleBottom - (crucibleBottom - crucibleTop - 10) * fill;

  const summary = `${hhmm(m)}: furnace ${PHASE_LABEL[phase].toLowerCase()}${heat ? ` (heat ${heat.index + 1})` : ""}, ${Math.round(kw)} kW. ${buffer} mould set${buffer === 1 ? "" : "s"} ready, moulding line ${lineRun ? "running" : "stopped"}. Compressor C1 ${c1Kw.toFixed(0)} kW${c2 ? ", standby C2 running unloaded" : ""}${leak > 0 ? `, leak ${leak.toFixed(1)} m³/min` : ""}. Solar ${Math.round(solar)} kW. ${band} tariff ₹${price.toFixed(2)}/kWh.`;

  return (
    <figure className="lab-floor" ref={showFurnace}>
      <svg viewBox="0 0 880 360" role="img" aria-label={summary}>
        <defs>
          <linearGradient id="lab-roof" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#2b4c7e" />
            <stop offset="1" stopColor="#1d355a" />
          </linearGradient>
          <pattern id="lab-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#c43c3c" strokeWidth="2" />
          </pattern>
          <radialGradient id="lab-glow">
            <stop offset="0" stopColor="#ffb347" stopOpacity="0.55" />
            <stop offset="1" stopColor="#ffb347" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect x="0" y="0" width="880" height="360" rx="10" fill="#f7f8f3" />
        {/* Roof solar */}
        <g>
          {Array.from({ length: 8 }, (_, i) => (
            <rect key={i} x={30 + i * 38} y={16} width={34} height={22} rx={2} fill="url(#lab-roof)" opacity={0.35 + 0.65 * Math.min(1, solar / 160)} />
          ))}
          <text x={30} y={56} className="lab-svg-label">
            Rooftop solar 200 kWp · {Math.round(solar)} kW
          </text>
        </g>
        {/* Moulding line */}
        <g>
          <text x={30} y={176} className="lab-svg-title">Moulding line</text>
          <text x={30} y={192} className={`lab-svg-label ${lineRun ? "" : "lab-svg-alert"}`}>
            {lineRun ? "Running · 1 set per ~75 min" : m >= 960 ? "Shift ended" : "Stopped · breakdown repair"}
          </text>
          <rect x={30} y={222} width={300} height={14} rx={7} fill={lineRun ? "#cfd8cf" : "url(#lab-hatch)"} stroke="#9aa69a" />
          {Array.from({ length: 6 }, (_, i) => {
            const filled = i < Math.min(6, buffer);
            return (
              <g key={i} transform={`translate(${290 - i * 46} 200)`}>
                <rect width={38} height={22} rx={3} fill={filled ? "#6f5a43" : "#ffffff"} stroke={filled ? "#4d3e2e" : "#c6c9c1"} strokeDasharray={filled ? undefined : "3 3"} />
                {filled && <circle cx={19} cy={11} r={5} fill="#2d241b" />}
              </g>
            );
          })}
          <text x={30} y={258} className="lab-svg-label">
            {buffer} mould set{buffer === 1 ? "" : "s"} ready to pour
          </text>
        </g>
        {/* Ladle path */}
        {phase === "tapping" && (
          <path d="M 400 200 C 370 180, 345 190, 335 205" className="lab-pour" fill="none" stroke="#ff8a1f" strokeWidth={5} strokeLinecap="round" />
        )}
        {/* Furnace */}
        <g>
          {energised && <circle cx={460} cy={210} r={110} fill="url(#lab-glow)" className="lab-glow" />}
          <path d={`M 405 ${crucibleTop} L 515 ${crucibleTop} L 505 ${crucibleBottom} L 415 ${crucibleBottom} Z`} fill="#3a3f3b" stroke="#202421" strokeWidth={2} />
          {fill > 0 && (
            <rect x={418} y={fillTop} width={84} height={crucibleBottom - fillTop - 3} fill={solid ? "#8b8f86" : bathColour(temp)} className={energised ? "lab-bath" : undefined} />
          )}
          {Array.from({ length: 7 }, (_, i) => (
            <line key={i} x1={398} x2={522} y1={crucibleTop + 18 + i * 22} y2={crucibleTop + 18 + i * 22} stroke={energised ? "#e4a43c" : "#7c6a4b"} strokeWidth={4} strokeLinecap="round" opacity={0.85} />
          ))}
          <text x={460} y={96} textAnchor="middle" className="lab-svg-title">
            Induction furnace · 1.5 t
          </text>
          <text x={460} y={112} textAnchor="middle" className={`lab-svg-label ${holdLong ? "lab-svg-alert" : ""}`}>
            {PHASE_LABEL[phase]}
            {heat ? ` · heat ${heat.index + 1}` : ""}
          </text>
          <text x={460} y={316} textAnchor="middle" className="lab-svg-value">
            {Math.round(kw)} kW
          </text>
          <text x={460} y={334} textAnchor="middle" className="lab-svg-label">
            {Number.isFinite(temp) && phase !== "melting"
              ? `Bath ${Math.round(temp)} °C · QA ${TEMP.qaMin}-${TEMP.qaMax}`
              : phase === "melting"
                ? "Bath temperature estimated while melting"
                : " "}
          </text>
        </g>
        {/* Compressors and header */}
        <g>
          <text x={610} y={36} className="lab-svg-title">Compressor house</text>
          <g transform="translate(610 48)">
            <rect width={104} height={58} rx={6} fill="#ffffff" stroke="#a9b3a6" />
            <text x={10} y={22} className="lab-svg-label">C1 duty</text>
            <text x={10} y={44} className="lab-svg-value-sm">{c1Kw.toFixed(0)} kW</text>
          </g>
          <g transform="translate(726 48)">
            <rect width={104} height={58} rx={6} fill={c2 ? "#fff3d3" : "#ffffff"} stroke={c2 ? "#d39a20" : "#a9b3a6"} className={c2 ? "lab-pulse" : undefined} />
            <text x={10} y={22} className="lab-svg-label">C2 standby</text>
            <text x={10} y={44} className="lab-svg-value-sm">{c2 ? `${COMPRESSOR.unloadedKw} kW unloaded` : "Off"}</text>
          </g>
          <path d="M 660 106 L 660 150 L 300 150 L 300 196" fill="none" stroke="#6d8fb0" strokeWidth={4} />
          <text x={530} y={144} className="lab-svg-label">Air header</text>
          {leak > 0 && (
            <g transform="translate(600 150)" className="lab-leak">
              <circle r={7} fill="#cde3f7" stroke="#6d8fb0" />
              <circle cx={10} cy={-8} r={5} fill="#e3f0fb" />
              <circle cx={18} cy={-16} r={3.5} fill="#eef6fc" />
              <text x={-34} y={24} className="lab-svg-label lab-svg-alert">
                Leak {leak.toFixed(1)} m³/min
              </text>
            </g>
          )}
        </g>
        {/* Meters and tariff */}
        <g transform="translate(610 210)">
          <rect width={220} height={128} rx={8} fill="#ffffff" stroke="#c6c9c1" />
          <text x={14} y={24} className="lab-svg-label">Incomer meter</text>
          <text x={206} y={24} textAnchor="end" className={`lab-svg-value-sm ${incomerOk ? "" : "lab-svg-alert"}`}>
            {incomerOk ? `${Math.round(s.incomer[m])} kW` : "OFFLINE"}
          </text>
          <text x={14} y={52} className="lab-svg-label">Furnace sub-meter</text>
          <text x={206} y={52} textAnchor="end" className={`lab-svg-value-sm ${furnaceOk ? "" : "lab-svg-alert"}`}>
            {furnaceOk ? `${Math.round(kw)} kW` : "OFFLINE"}
          </text>
          <text x={14} y={80} className="lab-svg-label">Tariff band</text>
          <text x={206} y={80} textAnchor="end" className="lab-svg-value-sm">
            {band} · ₹{price.toFixed(2)}
          </text>
          <text x={14} y={108} className="lab-svg-label">Sim clock</text>
          <text x={206} y={108} textAnchor="end" className="lab-svg-value-sm">
            {hhmm(m)}
          </text>
        </g>
      </svg>
      <figcaption className="sr-only">{summary}</figcaption>
    </figure>
  );
}
