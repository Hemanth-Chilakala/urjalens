import { useMemo, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import rawData from "../airleak.json";
import { num, rs } from "../lib/format";
import { ProvenanceTag, StackTable } from "../components/ui";
import {
  buildDailySeries,
  evaluateAtThreshold,
  illustrativeFoundryRsPerYear,
  type AirLeakData,
  type DetectorKey,
} from "./airLeakEval";
import "./evidence.css";

const data = rawData as AirLeakData;

const DETECTOR_META: Record<
  DetectorKey,
  { label: string; unit: string; step: number; min: number; summaryKey: keyof AirLeakData["models"] }
> = {
  power: { label: "Power-only (CT)", unit: "score", step: 0.1, min: 0.5, summaryKey: "power_only" },
  dutyPct: { label: "Fixed duty", unit: "%", step: 0.5, min: 4, summaryKey: "fixed_duty" },
  pressure: { label: "Power + pressure", unit: "score", step: 0.1, min: 0.5, summaryKey: "power_pressure" },
  iso: { label: "Isolation Forest", unit: "score", step: 0.01, min: 0.35, summaryKey: "isolation_forest" },
};

const MODEL_ROWS: { key: keyof AirLeakData["models"]; label: string; note: string }[] = [
  { key: "always_normal", label: "Always normal (baseline)", note: "Never alarms" },
  { key: "fixed_duty", label: "Fixed duty (baseline)", note: "Loaded share alone" },
  { key: "power_only", label: "Power-only explainable", note: "CT current only · duty, starts, cycle, off-time" },
  { key: "power_pressure", label: "Power + pressure", note: "Adds TP3 bar & low-pressure share" },
  { key: "isolation_forest", label: "Isolation Forest (numpy)", note: "Power-only, 100 trees, unsupervised" },
  { key: "rolling_delta_10pp", label: "Rolling 28 d duty delta", note: "≥ +10 pp vs trailing 28 days (product rule)" },
];

function fmtLead(lead: number | null): string {
  if (lead == null) return "missed";
  if (lead > 0) return `+${num(lead, 1)} h before`;
  if (lead < 0) return `${num(Math.abs(lead), 1)} h after`;
  return "at start";
}

function dayIndexAt(testStartIso: string, hourOffset: number): number {
  const start = Date.parse(testStartIso + "Z");
  const d = new Date(start + hourOffset * 3600_000).toISOString().slice(0, 10);
  const diffDays = Math.floor((Date.parse(d + "T00:00:00Z") - Date.parse(testStartIso.slice(0, 10) + "T00:00:00Z")) / 86400_000);
  return Math.max(0, diffDays);
}

function AlarmDot(props: { cx?: number; cy?: number; payload?: { alarmDuty?: number | null } }) {
  if (props.cx == null || props.cy == null || props.payload?.alarmDuty == null) return null;
  return (
    <circle
      cx={props.cx}
      cy={props.cy}
      r={3}
      fill="#c2410c"
      stroke="#ffffff"
      strokeWidth={0.75}
    />
  );
}

function fmtTableThreshold(key: keyof AirLeakData["models"], threshold: number | null): string {
  if (threshold == null) return "n/a";
  if (key === "fixed_duty") return `${num(threshold * 100, 1)}%`;
  if (key === "rolling_delta_10pp") return `+${num(threshold, 0)} pp`;
  if (key === "isolation_forest") return num(threshold, 3);
  return num(threshold, 2);
}

export default function AirLeakEvidence() {
  const [detector, setDetector] = useState<DetectorKey>("power");
  const [threshold, setThreshold] = useState<number>(data.protocol.lockedThresholds.power);

  const meta = DETECTOR_META[detector];
  const lockedThr = data.protocol.lockedThresholds[detector];
  const isLocked = Math.abs(threshold - lockedThr) < meta.step / 2;

  const evalResult = useMemo(
    () => evaluateAtThreshold(data, detector, isLocked ? lockedThr : threshold),
    [detector, isLocked, lockedThr, threshold],
  );
  const lockedRef = data.models[meta.summaryKey];
  const shownDetected = isLocked ? lockedRef.detected : evalResult.detectedCount;
  const shownDuring = isLocked ? lockedRef.detectedDuring : evalResult.detectedDuringCount;
  const shownFaPerWeek = isLocked ? lockedRef.faPerObsWeek : evalResult.faPerObsWeek;
  const shownFaEpisodes = isLocked ? lockedRef.faEpisodes : evalResult.falseAlarmEpisodes;
  const shownFaHoursWk = isLocked ? lockedRef.faHoursPerObsWeek : evalResult.faHoursPerObsWeek;
  const shownShare = isLocked ? lockedRef.healthyAlarmShare : evalResult.healthyAlarmShare;
  const shownFaHours = isLocked ? lockedRef.faHours : evalResult.falseAlarmHours;

  const daily = useMemo(
    () => buildDailySeries(data, evalResult.alarms),
    [evalResult.alarms],
  );

  const failureBands = useMemo(
    () =>
      data.failures.map((f, idx) => {
        const a = dayIndexAt(data.protocol.testStart, f.startH);
        const b = Math.max(a + 1, dayIndexAt(data.protocol.testStart, f.endH) + 1);
        return {
          id: f.id,
          x1: daily[Math.min(a, daily.length - 1)]?.day ?? "",
          x2: daily[Math.min(b, daily.length - 1)]?.day ?? "",
          dy: idx === 1 ? -1 : idx === 2 ? 10 : 0,
        };
      }),
    [daily],
  );

  const lockedPower = data.models.power_only;
  const lockedDuty = data.models.fixed_duty;
  const lockedIso = data.models.isolation_forest;
  const lockedRolling = data.models.rolling_delta_10pp;
  const febMed = data.monthly.find((m) => m.month === "2020-02")?.duty_median_pct ?? data.protocol.febMedianDutyPct;
  const healthyTestMed = useMemo(() => {
    const preH = data.protocol.preFaultH;
    const postH = data.protocol.postFaultH;
    const vals: number[] = [];
    for (let i = 0; i < data.series.duty.length; i++) {
      const raw = data.series.duty[i];
      if (raw == null) continue;
      const inBuf = data.failures.some((f) => i >= f.startH - preH && i <= f.endH + postH);
      if (!inBuf) vals.push(raw / data.series.scale.duty);
    }
    if (!vals.length) return febMed;
    vals.sort((a, b) => a - b);
    const mid = Math.floor(vals.length / 2);
    return vals.length % 2 ? vals[mid] : 0.5 * (vals[mid - 1] + vals[mid]);
  }, [febMed]);

  // Illustrative translation for a 10 pp leak using exact foundry config.
  const tenPpLoaded = illustrativeFoundryRsPerYear(data, 10, "loaded");
  const tenPpUnload = illustrativeFoundryRsPerYear(data, 10, "unload");

  const selectDetector = (next: DetectorKey) => {
    setDetector(next);
    setThreshold(data.protocol.lockedThresholds[next]);
  };

  return (
    <section className="air-evidence" id="air-leak-study" aria-labelledby="air-evidence-title">
      <div className="air-header">
        <div>
          <h2 id="air-evidence-title">Tested on a real compressor</h2>
          <p className="air-sub">
            MetroPT-3 air production unit · {num(data.source.rows)} readings · Feb–Aug 2020 · {data.source.license}
          </p>
        </div>
        <ProvenanceTag value="measured" />
      </div>

      <div className="air-verdict" role="note">
        <strong>
          Locked power-only detector caught {lockedPower.detected} of {lockedPower.total} documented air leaks — with{" "}
          {num(lockedPower.faPerObsWeek, 1)} false alarms per healthy week.
        </strong>
        <p>
          Normal duty drifted from {num(febMed, 1)}% in February to {num(healthyTestMed, 1)}% in March–August, so a
          fixed February cutoff fired too often. Using a rolling 28-day baseline (as our product’s health check does) kept{" "}
          {lockedRolling.detected} of {lockedRolling.total} detections and cut false alarms to{" "}
          {num(lockedRolling.faPerObsWeek, 1)} per week.
        </p>
      </div>

      <div className="air-kpis" aria-label="Live detector summary">
        <div className="air-kpi">
          <span className="air-kpi-label">
            Leaks caught {isLocked ? "(locked Feb p99)" : "(explored)"}
          </span>
          <span className={`air-kpi-value${shownDetected < evalResult.failureCount ? " warn" : ""}`}>
            {shownDetected} of {evalResult.failureCount}
          </span>
          <span className="air-kpi-note">{shownDuring} inside reported window</span>
        </div>
        <div className="air-kpi">
          <span className="air-kpi-label">False alarms / healthy week</span>
          <span className={`air-kpi-value${shownFaPerWeek >= 3 ? " warn" : ""}`}>
            {num(shownFaPerWeek, 1)}
          </span>
          <span className="air-kpi-note">
            {num(shownFaEpisodes)} episodes · {num(shownFaHoursWk, 1)} h/wk
          </span>
        </div>
        <div className="air-kpi">
          <span className="air-kpi-label">Healthy alarm share</span>
          <span className="air-kpi-value">{num(shownShare * 100, 1)}%</span>
          <span className="air-kpi-note">
            {num(shownFaHours)} of {num(evalResult.healthyValidHours)} valid h
          </span>
        </div>
        <div className="air-kpi">
          <span className="air-kpi-label">ML vs physics (locked p99)</span>
          <span className="air-kpi-value">
            {num(lockedIso.faEpisodes)} vs {num(lockedDuty.faEpisodes)}
          </span>
          <span className="air-kpi-note">Isolation Forest vs fixed duty FA episodes</span>
        </div>
      </div>

      <div className="air-chart-wrap">
        <div
          className="air-chart-box"
          role="img"
          aria-label={`Daily compressor loaded duty from March to August 2020 with four documented air leak windows F1 through F4 and alarm markers raised by ${meta.label} at threshold ${num(threshold, meta.step < 0.05 ? 2 : 1)}.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={daily} margin={{ top: 28, right: 12, bottom: 4, left: 0 }}>
              <CartesianGrid stroke="#e8e7e2" vertical={false} />
              <XAxis
                dataKey="day"
                tickLine={false}
                axisLine={false}
                minTickGap={34}
                tick={{ fontSize: 11, fill: "#69716b" }}
                tickFormatter={(v: string) => {
                  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep"];
                  const mm = Number(v.slice(5, 7));
                  return `${m[mm - 1] ?? v.slice(5, 7)} ${Number(v.slice(8, 10))}`;
                }}
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                width={44}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "#69716b" }}
                tickFormatter={(v: number) => `${v}%`}
              />
              <Tooltip
                contentStyle={{ border: "1px solid #d7ded9", borderRadius: 8, fontSize: 12 }}
                formatter={(val, name) => [
                  typeof val === "number" ? `${num(val, 1)}%` : "—",
                  String(name),
                ]}
              />
              {failureBands.map((b) => (
                <ReferenceArea
                  key={b.id}
                  x1={b.x1}
                  x2={b.x2}
                  fill="#fbe1e1"
                  fillOpacity={0.85}
                  stroke="#d98282"
                  strokeOpacity={0.75}
                  label={{
                    value: b.id,
                    position: "top",
                    offset: b.id === "F2" ? 13 : 4,
                    fontSize: 10,
                    fontWeight: 700,
                    fill: "#8f2020",
                  }}
                />
              ))}
              <ReferenceLine
                y={data.protocol.febP99DutyPct}
                stroke="#7a7974"
                strokeDasharray="4 4"
              />
              <Area
                type="monotone"
                dataKey="maxDuty"
                name="Daily peak hourly duty"
                stroke="#95a69c"
                fill="#dbe4de"
                fillOpacity={0.45}
                strokeWidth={1}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="meanDuty"
                name="Daily mean duty"
                stroke="#0b3d2e"
                strokeWidth={2}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Scatter
                dataKey="alarmDuty"
                name="Day with alarm"
                fill="#c2410c"
                shape={<AlarmDot />}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <ul className="air-legend" aria-label="Chart legend">
          <li>
            <span className="air-swatch" style={{ background: "#0b3d2e" }} />
            Daily mean duty
          </li>
          <li>
            <span className="air-swatch" style={{ background: "#95a69c", height: 8 }} />
            Daily peak hourly duty
          </li>
          <li>
            <span className="air-swatch dashed" />
            Feb p99 ({num(data.protocol.febP99DutyPct, 1)}%)
          </li>
          <li>
            <span className="air-swatch band" />
            Documented leak (F1–F4)
          </li>
          <li>
            <span className="air-swatch dot" />
            Alarm raised (live threshold)
          </li>
        </ul>
      </div>

      <div className="air-controls">
        <div>
          <div className="air-tabs" role="group" aria-label="Choose air-leak detector">
            {(Object.keys(DETECTOR_META) as DetectorKey[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={detector === key}
                onClick={() => selectDetector(key)}
              >
                {DETECTOR_META[key].label}
              </button>
            ))}
          </div>
          <div className="air-slider">
            <div className="air-slider-row">
              <label htmlFor="air-threshold-slider">Alarm threshold ({meta.label})</label>
              <span className="air-slider-value" aria-live="polite">
                {num(threshold, meta.step < 0.05 ? 2 : 1)}
                {meta.unit === "%" ? "%" : ""}
              </span>
            </div>
            <input
              id="air-threshold-slider"
              type="range"
              min={meta.min}
              max={data.protocol.sliderMax[detector]}
              step={meta.step}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
            <div className="air-slider-foot">
              <span>
                Locked Feb p99: {num(lockedThr, meta.step < 0.05 ? 2 : 1)}
                {meta.unit === "%" ? "%" : ""} · Moving the slider explores after the fact.
              </span>
              <button
                type="button"
                className="air-reset"
                disabled={isLocked}
                onClick={() => setThreshold(lockedThr)}
              >
                Reset to Feb p99
              </button>
            </div>
          </div>
        </div>

        <div className="air-failures" aria-label="Per-failure detection result">
          {data.failures.map((f, idx) => {
            const ev = evalResult.failures[idx];
            return (
              <div key={f.id} className={`air-failure-chip ${ev.detected ? "hit" : "miss"}`}>
                <strong>
                  <span>
                    {f.id} · {f.start.slice(5, 10)}
                  </span>
                  <span className={`chip-state ${ev.detected ? "hit" : "miss"}`}>
                    {ev.detected ? "Detected" : "Missed"}
                  </span>
                </strong>
                <small>
                  Duty {f.meanDutyPct != null ? `${num(f.meanDutyPct, 1)}%` : "—"} · {fmtLead(ev.leadHours)}
                </small>
              </div>
            );
          })}
        </div>
      </div>

      <div className="air-table-section">
        <h3>Locked February p99 comparison (no accuracy metric — 4 leaks in 6 months)</h3>
        <StackTable className="compact-stack">
          <thead>
            <tr>
              <th>Model</th>
              <th>Threshold</th>
              <th>Caught (warn / during)</th>
              <th>FA / obs week</th>
              <th>Healthy alarm share</th>
            </tr>
          </thead>
          <tbody>
            {MODEL_ROWS.map((row) => {
              const m = data.models[row.key];
              const active = meta.summaryKey === row.key;
              return (
                <tr key={row.key} className={active ? "air-table-row-active" : undefined}>
                  <td data-label="Model">
                    <strong>{row.label}</strong>
                    <span className="cell-sub">{row.note}</span>
                  </td>
                  <td data-label="Threshold">{fmtTableThreshold(row.key, m.threshold)}</td>
                  <td data-label="Caught">
                    {m.detected}/{m.total} ({m.detectedDuring} during)
                  </td>
                  <td data-label="FA / obs week">
                    {num(m.faPerObsWeek, 2)} ({num(m.faEpisodes)} ep.)
                  </td>
                  <td data-label="Healthy alarm share">{num(m.healthyAlarmShare * 100, 1)}%</td>
                </tr>
              );
            })}
          </tbody>
        </StackTable>
        <p className="air-table-note">
          2 consecutive valid calendar hours required to trigger an alarm. Healthy test set excludes [−48 h, +24 h] around
          each published leak ({num(data.protocol.validHours)} valid test hours total).
        </p>
      </div>

      <div className="air-foundry">
        <strong>Illustrative 1.5 t foundry translation (not Porto train savings):</strong> On Sri Murugan Castings’{" "}
        {num(data.foundry.compressor_prod_air_kw)} kW compressor over a {num(data.foundry.shift_hours_per_day)}-hour shift (
        {num(data.foundry.production_days_per_year)} days/yr at ₹{num(data.foundry.tariff_rs_per_kwh, 2)}/kWh base tariff),
        each +10 pp of excess loaded duty adds {num(data.foundry.shift_hours_per_day * 0.1, 1)} h/day, or about{" "}
        <strong>{rs(tenPpLoaded, true)}/year</strong> ({rs(tenPpUnload, true)}/year if replacing 8 kW unloaded running).
        MetroPT-3 is a train air unit, not a foundry compressor.
      </div>

      <details className="air-method">
        <summary>Method, pre-registered protocol and published failure reports (docs/AIR_LEAK_STUDY.md)</summary>
        <ul>
          <li>
            <strong>Chronological split:</strong> February 2020 calibrated all thresholds and models (0 published faults, 590
            valid hours). March–August 2020 tested untouched (3,622 valid hours across 4,420 calendar hours).
          </li>
          <li>
            <strong>Gaps &amp; state detection:</strong> Segments break at gaps &gt; 60 s or NaNs without filling. Hours need
            ≥ 1,800 s observed to be valid. Unsupervised 1D 3-means on February motor current separated OFF / UNLOADED / LOADED
            at {num(data.protocol.offThresholdA, 2)} A and {num(data.protocol.loadThresholdA, 2)} A.
          </li>
          <li>
            <strong>Why learning did not help here:</strong> February contains zero labelled faults, so supervised logistic
            regression would leak test labels. Unsupervised Isolation Forest (pure numpy, 100 trees) raised 201 false-alarm
            episodes vs 194 for fixed duty.
          </li>
          <li>
            <strong>Why composite power-only missed F1 &amp; F3 at higher thresholds:</strong> At 98.6–100% continuous duty
            there are zero load starts and no completed cycles inside the hour, pulling averaged z-scores down to ~5.0.
            Keeping duty as a standalone trigger avoids that saturation trap.
          </li>
          <li>
            <strong>Published failures (verbatim from source PDF):</strong> F1 (#1) 2020-04-18 00:00–23:59 · F2 (#1{" "}
            <em>sic</em>) 2020-05-29 23:30–2020-05-30 06:00 (“Maintenance on 30Apr at 12:00” <em>sic</em>) · F3 (#3)
            2020-06-05 10:00–2020-06-07 14:30 · F4 (#4) 2020-07-15 14:30–19:00.
          </li>
          <li>
            <strong>Sampling &amp; checksum:</strong> Raw logger ran at 1 Hz; distributed CSV is 10:1 (median 10 s / 0.1 Hz).
            Archive SHA-256: <code>{data.source.sha256.slice(0, 16)}…</code>. Regenerate via{" "}
            <code>python scripts/metropt_study.py path/to/metropt+3+dataset.zip</code>.
          </li>
        </ul>
        <p>
          Full write-up in the repository: <code>docs/AIR_LEAK_STUDY.md</code> and <code>docs/air_leak_study.json</code>.
          Notice also a minor rounding gap (±0.1%) from compact array quantization in this browser extract; the headline
          table above shows the exact full-precision Python values.
        </p>
      </details>

      <p className="air-source-line">
        Source: {data.source.authors} (2021),{" "}
        <a href={data.source.url} target="_blank" rel="noreferrer">
          {data.source.name}
        </a>{" "}
        (DOI{" "}
        <a href={`https://doi.org/${data.source.doi}`} target="_blank" rel="noreferrer">
          {data.source.doi}
        </a>
        ),{" "}
        <a href={data.source.licenseUrl} target="_blank" rel="noreferrer">
          {data.source.license}
        </a>
        .
      </p>
    </section>
  );
}
