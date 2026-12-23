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
  buildDailySeriesFromArrays,
  evaluateDev,
  evaluateHoldout,
  illustrativeFoundryRsPerYear,
  type AirLeakData,
  type DatasetView,
} from "./airLeakEval";
import "./evidence.css";

const data = rawData as AirLeakData;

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

function fmtLeadPlain(lead: number | null): string {
  if (lead == null) return "missed";
  if (lead > 0) return `${num(lead, 1)} h early`;
  if (lead < 0) return `${num(Math.abs(lead), 1)} h after start`;
  return "at start";
}

function dayIndexAt(startIso: string, hourOffset: number): number {
  const startMs = Date.parse(startIso + "Z");
  const d = new Date(startMs + hourOffset * 3600_000).toISOString().slice(0, 10);
  const diffDays = Math.floor(
    (Date.parse(d + "T00:00:00Z") - Date.parse(startIso.slice(0, 10) + "T00:00:00Z")) / 86400_000,
  );
  return Math.max(0, diffDays);
}

function leadRangeLabel(leads: (number | null)[]): string {
  const vals = leads.filter((v): v is number => v != null);
  if (!vals.length) return "Not triggered";
  const max = Math.max(...vals);
  const min = Math.min(...vals);
  if (vals.length === 1) return fmtLeadPlain(vals[0]);
  return `${fmtLeadPlain(max)} to ${fmtLeadPlain(min)}`;
}

export default function AirLeakEvidence() {
  const [view, setView] = useState<DatasetView>("holdout");
  const [threshold, setThreshold] = useState<number>(data.holdout.rule.delta_pp);
  const [persistence, setPersistence] = useState<number>(data.holdout.rule.persistence_hours);

  const isHoldout = view === "holdout";
  const lockedThr = data.holdout.rule.delta_pp;
  const lockedPers = data.holdout.rule.persistence_hours;
  const isLocked = threshold === lockedThr && persistence === lockedPers;

  const evalResult = useMemo(
    () =>
      isHoldout
        ? evaluateHoldout(data, "delta", threshold, persistence)
        : evaluateDev(data, "delta", threshold, persistence),
    [isHoldout, persistence, threshold],
  );

  const daily = useMemo(() => {
    if (isHoldout) {
      return buildDailySeriesFromArrays(
        data.holdout.evalStart,
        data.holdout.series.duty,
        data.holdout.series.scale.duty,
        evalResult.alarms,
      );
    }
    return buildDailySeriesFromArrays(
      data.protocol.testStart,
      data.series.duty,
      data.series.scale.duty,
      evalResult.alarms,
    );
  }, [evalResult.alarms, isHoldout]);

  const bands = useMemo(() => {
    if (isHoldout) {
      return data.holdout.failures.map((f) => {
        const a = dayIndexAt(data.holdout.evalStart, f.startH);
        const b = Math.max(a + 1, dayIndexAt(data.holdout.evalStart, f.endH) + 1);
        return {
          id: f.id,
          label: f.inScope ? f.id : `${f.id} oil`,
          inScope: f.inScope,
          x1: daily[Math.min(a, daily.length - 1)]?.day ?? "",
          x2: daily[Math.min(b, daily.length - 1)]?.day ?? "",
          offset: 4,
        };
      });
    }
    return data.failures.map((f, idx) => {
      const a = dayIndexAt(data.protocol.testStart, f.startH);
      const b = Math.max(a + 1, dayIndexAt(data.protocol.testStart, f.endH) + 1);
      return {
        id: f.id,
        label: f.id,
        inScope: true,
        x1: daily[Math.min(a, daily.length - 1)]?.day ?? "",
        x2: daily[Math.min(b, daily.length - 1)]?.day ?? "",
        offset: idx === 1 ? 13 : 4,
      };
    });
  }, [daily, isHoldout]);

  // Exact locked metrics for headline display (zero rounding mismatch).
  const holdRef = data.holdout.models.locked_rolling;
  const hold2h = data.holdout.models.rolling_10pp_2h;
  const devRef = data.devLockedEval;
  const devSup = data.devSupervisor;

  const liveAirHits = isHoldout
    ? evalResult.failures.filter((f) => f.id === "H1" || f.id === "H2").filter((f) => f.detected).length
    : evalResult.detectedCount;
  const liveAirTotal = isHoldout ? 2 : evalResult.failureCount;
  const shownHits = isLocked ? (isHoldout ? holdRef.airLeakDetected : devRef.detected) : liveAirHits;
  const shownAlarmsWk = isLocked ? (isHoldout ? holdRef.faPerObsWeek : devRef.faPerObsWeek) : evalResult.faPerObsWeek;
  const shownAlarmsCount = isLocked ? (isHoldout ? holdRef.faEpisodes : devRef.faEpisodes) : evalResult.falseAlarmEpisodes;
  const shownAlarmsMo = isLocked
    ? isHoldout
      ? holdRef.supervisor.episodes_per_cal_month
      : devSup.episodes_per_cal_month
    : evalResult.faPerCalMonth;
  const shown98Share = isLocked
    ? isHoldout
      ? holdRef.supervisor.episodes_with_98pct_hour
      : devSup.episodes_with_98pct_hour
    : evalResult.epWith98Pct;
  const shownLeads = isLocked
    ? isHoldout
      ? holdRef.failures.filter((f) => f.id !== "H3").map((f) => f.leadHours)
      : devRef.failures.map((f) => f.leadHours)
    : evalResult.failures.filter((f) => !isHoldout || f.id !== "H3").map((f) => f.leadHours);

  const tenPpLoaded = illustrativeFoundryRsPerYear(data, 10, "loaded");
  const tenPpUnload = illustrativeFoundryRsPerYear(data, 10, "unload");

  const refBaseline = isHoldout
    ? data.holdout.healthyEvalMedianDutyPct ?? 12.8
    : 11.0;

  const switchView = (next: DatasetView) => {
    setView(next);
    setThreshold(lockedThr);
    setPersistence(lockedPers);
  };

  return (
    <section className="air-evidence" id="air-leak-study" aria-labelledby="air-evidence-title">
      <div className="air-header">
        <div>
          <h2 id="air-evidence-title">What a real compressor taught us</h2>
          <p className="air-sub">
            Public readings from metro train compressors with documented air leaks, not a foundry. CC BY 4.0.
          </p>
        </div>
        <ProvenanceTag value="measured" />
      </div>

      <div className="air-verdict" role="note">
        <div className="air-both">
          <p>
            <span>2020 data, used to build the rule</span>
            <strong>
              {devRef.detected} of {devRef.total} leaks caught
            </strong>
            <small>{num(devRef.faEpisodes)} unexplained alarms in six months</small>
          </p>
          <p>
            <span>2022 data, never seen before, one run</span>
            <strong>
              {holdRef.airLeakDetected} of {holdRef.airLeakTotal} leaks caught
            </strong>
            <small>{num(holdRef.faEpisodes)} unexplained alarms in four months</small>
          </p>
        </div>
        <p>
          We fixed the rule first, then ran it once on the new data. It missed both leaks. One stopped for an hour, which
          reset our count of three hours in a row. The other lasted 30 minutes. Comparison rules that wait two hours
          caught the first one, but we had already chosen three, so we do not claim it.
        </p>
        <p className="air-learned">
          <strong>What this means for UrjaLens:</strong> this rule is not switched on in the product. A leak finding asks
          for an inspection, and its rupee value stays an estimate until the meter shows the drop. On the 2020 data, a machine-learning model did no better than a
          simple load limit.
        </p>
      </div>

      <div className="air-kpis" aria-label="Compressor test summary">
        <div className="air-kpi">
          <span className="air-kpi-label">Leaks caught</span>
          <span className={`air-kpi-value${shownHits < liveAirTotal ? " warn" : ""}`}>
            {shownHits} of {liveAirTotal}
          </span>
          <span className="air-kpi-note">
            {isHoldout ? "The oil leak (H3) was out of scope from the start" : "Data the rule was built on"}
          </span>
        </div>
        <div className="air-kpi">
          <span className="air-kpi-label">Alarms a week</span>
          <span className={`air-kpi-value${shownAlarmsWk >= 2 ? " warn" : ""}`}>
            {num(shownAlarmsWk, 1)}
          </span>
          <span className="air-kpi-note">
            {num(shownAlarmsCount)} total · {num(shownAlarmsMo, 1)}/mo
            {shownAlarmsCount > 0 ? ` · ${shown98Share}/${shownAlarmsCount} at ≥98% load` : ""}
          </span>
        </div>
        <div className="air-kpi">
          <span className="air-kpi-label">How early</span>
          <span className="air-kpi-value air-kpi-compact">{leadRangeLabel(shownLeads)}</span>
          <span className="air-kpi-note">
            {isHoldout && isLocked
              ? `2-h comparators caught H1 ${fmtLeadPlain(hold2h.failures[0].leadHours)}`
              : "Relative to reported failure start"}
          </span>
        </div>
        <div className="air-kpi">
          <span className="air-kpi-label">What it needs</span>
          <span className="air-kpi-value air-kpi-compact">1 clip-on sensor</span>
          <span className="air-kpi-note">Motor current only · no pressure sensor</span>
        </div>
      </div>

      <div className="air-dataset-bar" role="group" aria-label="Choose compressor dataset">
        <button
          type="button"
          aria-pressed={isHoldout}
          onClick={() => switchView("holdout")}
        >
          2022: new data, one run
        </button>
        <button
          type="button"
          aria-pressed={!isHoldout}
          onClick={() => switchView("dev")}
        >
          2020: data the rule was built on
        </button>
      </div>

      <div className="air-chart-wrap">
        <div
          className="air-chart-box"
          role="img"
          aria-label={`Daily compressor loaded share for ${isHoldout ? "MetroPT 2022 holdout" : "MetroPT-3 2020 development"} with documented failure bands and alarms raised at +${threshold} percentage points for ${persistence} hours in a row.`}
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
              {bands.map((b) => (
                <ReferenceArea
                  key={b.id}
                  x1={b.x1}
                  x2={b.x2}
                  fill={b.inScope ? "#fbe1e1" : "#f0f0ec"}
                  fillOpacity={0.85}
                  stroke={b.inScope ? "#d98282" : "#9c9b94"}
                  strokeDasharray={b.inScope ? undefined : "3 3"}
                  label={{
                    value: b.label,
                    position: "top",
                    offset: b.offset,
                    fontSize: 10,
                    fontWeight: 700,
                    fill: b.inScope ? "#8f2020" : "#5e5d58",
                  }}
                />
              ))}
              <ReferenceLine y={refBaseline} stroke="#7a7974" strokeDasharray="4 4" />
              <Area
                type="monotone"
                dataKey="maxDuty"
                name="Daily peak hourly load"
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
                name="Daily mean load"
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
            Daily mean load
          </li>
          <li>
            <span className="air-swatch" style={{ background: "#95a69c", height: 8 }} />
            Daily peak hourly load
          </li>
          <li>
            <span className="air-swatch dashed" />
            Healthy median (~{num(refBaseline, 1)}%)
          </li>
          <li>
            <span className="air-swatch band" />
            Documented air leak
          </li>
          {isHoldout && (
            <li>
              <span className="air-swatch oil" />
              Oil leak (out of scope)
            </li>
          )}
          <li>
            <span className="air-swatch dot" />
            Alarm raised
          </li>
        </ul>
      </div>

      <div className="air-controls">
        <div>
          <p className="air-rule-plain">
            <strong>Rule:</strong> {data.holdout.rule.plain_sentence}
          </p>
          <div className="air-slider">
            <div className="air-slider-row">
              <label htmlFor="air-threshold-slider">Jump above 28-day median</label>
              <span className="air-slider-value" aria-live="polite">
                +{num(threshold, 0)} pp · {persistence} h in a row
              </span>
            </div>
            <input
              id="air-threshold-slider"
              type="range"
              min={5}
              max={60}
              step={5}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
            <div className="air-tabs" role="group" aria-label="Hours in a row">
              {[2, 3, 4].map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={persistence === p}
                  onClick={() => setPersistence(p)}
                >
                  {p} h in a row
                </button>
              ))}
              <button
                type="button"
                className="air-reset"
                disabled={isLocked}
                onClick={() => {
                  setThreshold(lockedThr);
                  setPersistence(lockedPers);
                }}
              >
                Reset to locked rule
              </button>
            </div>
            <div className="air-slider-foot">
              <span>Moving the slider explores trade-offs after the fact. The headline above uses the locked rule.</span>
            </div>
          </div>
        </div>

        <div className="air-failures" aria-label="Per-failure result">
          {(isHoldout ? data.holdout.failures : data.failures).map((f, idx) => {
            const ev = evalResult.failures[idx];
            const outOfScope = "inScope" in f && !f.inScope;
            return (
              <div
                key={f.id}
                className={`air-failure-chip ${outOfScope ? "neutral" : ev.detected ? "hit" : "miss"}`}
              >
                <strong>
                  <span>
                    {f.id} · {f.start.slice(5, 10)}
                    {outOfScope ? " (oil)" : ""}
                  </span>
                  <span className={`chip-state ${outOfScope ? "neutral" : ev.detected ? "hit" : "miss"}`}>
                    {ev.detected ? "Caught" : outOfScope ? "Out of scope" : "Missed"}
                  </span>
                </strong>
                <small>
                  Load {f.meanDutyPct != null ? `${num(f.meanDutyPct, 1)}%` : "—"} · {fmtLeadPlain(ev.leadHours)}
                </small>
              </div>
            );
          })}
        </div>
      </div>

      <div className="air-table-section">
        <h3>{isHoldout ? "2022 holdout comparison (one run, no retuning)" : "2020 first study (development data)"}</h3>
        {isHoldout ? (
          <StackTable className="compact-stack">
            <thead>
              <tr>
                <th>Rule</th>
                <th>Air leaks caught</th>
                <th>Oil leak (H3)</th>
                <th>Alarms / week</th>
                <th>Alarms / month</th>
              </tr>
            </thead>
            <tbody>
              {(
                ["locked_rolling", "rolling_10pp_2h", "fixed_duty", "power_only_old", "always_normal"] as const
              ).map((k) => {
                const m = data.holdout.models[k];
                const h3 = m.failures.find((f) => f.id === "H3");
                return (
                  <tr key={k} className={k === "locked_rolling" ? "air-table-row-active" : undefined}>
                    <td data-label="Rule">
                      <strong>{m.label}</strong>
                    </td>
                    <td data-label="Air leaks">
                      {m.airLeakDetected} of {m.airLeakTotal}
                    </td>
                    <td data-label="Oil leak">{h3?.detected ? "Caught" : "Missed"}</td>
                    <td data-label="Alarms / week">
                      {num(m.faPerObsWeek, 2)} ({num(m.faEpisodes)})
                    </td>
                    <td data-label="Alarms / month">{num(m.supervisor.episodes_per_cal_month, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </StackTable>
        ) : (
          <StackTable className="compact-stack">
            <thead>
              <tr>
                <th>Rule</th>
                <th>Leaks caught</th>
                <th>Alarms / week</th>
                <th>≥98% load runs</th>
                <th>Healthy alarm share</th>
              </tr>
            </thead>
            <tbody>
              <tr className="air-table-row-active">
                <td data-label="Rule">
                  <strong>Locked rule (28 d, +20 pp, 3 h)</strong>
                  <span className="cell-sub">Selected from wide 2020 plateau</span>
                </td>
                <td data-label="Leaks caught">
                  {devRef.detected} of {devRef.total}
                </td>
                <td data-label="Alarms / week">
                  {num(devRef.faPerObsWeek, 2)} ({num(devRef.faEpisodes)})
                </td>
                <td data-label="≥98% load runs">
                  {devSup.episodes_with_98pct_hour}/{devSup.episodes} (
                  {num(devSup.share_episodes_with_98pct_hour * 100, 0)}%)
                </td>
                <td data-label="Healthy share">{num(devRef.healthyAlarmShare * 100, 1)}%</td>
              </tr>
              {(["fixed_duty", "power_only", "power_pressure", "isolation_forest", "always_normal"] as const).map(
                (k) => {
                  const m = data.models[k];
                  const names: Record<typeof k, string> = {
                    fixed_duty: "Static baseline duty (2 h)",
                    power_only: "Static multi-feature current (2 h)",
                    power_pressure: "Static current + pressure (2 h)",
                    isolation_forest: "Unsupervised ML (Isolation Forest)",
                    always_normal: "Always normal (baseline)",
                  };
                  return (
                    <tr key={k}>
                      <td data-label="Rule">{names[k]}</td>
                      <td data-label="Leaks caught">
                        {m.detected} of {m.total}
                      </td>
                      <td data-label="Alarms / week">
                        {num(m.faPerObsWeek, 2)} ({num(m.faEpisodes)})
                      </td>
                      <td data-label="≥98% load runs">—</td>
                      <td data-label="Healthy share">{num(m.healthyAlarmShare * 100, 1)}%</td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </StackTable>
        )}
        <p className="air-table-note">
          {isHoldout
            ? `2022 holdout had zero unlabelled 98–100% load runs outside the documented failures (healthy median drifted from ${num(data.holdout.calMedianDutyPct ?? 8.8, 1)}% in January to ${num(data.holdout.healthyEvalMedianDutyPct ?? 12.8, 1)}% in Feb–Jun).`
            : `On 2020 data, all ${devSup.episodes} unexplained alarms from the locked rule (${num(devSup.episodes_per_cal_month, 1)}/calendar month) hit 98–100% load (${devSup.alarm_hours_98pct} of ${devSup.alarm_hours_in_episodes} alarm hours).`}
        </p>
      </div>

      <div className="air-foundry">
        <strong>Illustrative 1.5 t foundry translation (not Porto train savings):</strong> On Sri Murugan Castings’{" "}
        {num(data.foundry.compressor_prod_air_kw)} kW compressor over a {num(data.foundry.shift_hours_per_day)}-hour shift (
        {num(data.foundry.production_days_per_year)} days/yr at ₹{num(data.foundry.tariff_rs_per_kwh, 2)}/kWh base tariff),
        each +10 pp of excess load adds {num(data.foundry.shift_hours_per_day * 0.1, 1)} h/day, or about{" "}
        <strong>{rs(tenPpLoaded, true)}/year</strong> ({rs(tenPpUnload, true)}/year if replacing 8 kW unloaded running).
        Both MetroPT datasets come from metro train air units, not foundry compressors.
      </div>

      <details className="air-method">
        <summary>Method, SHA-256 lock, statistics details and published failure tables (docs/AIR_LEAK_STUDY.md)</summary>
        <ul>
          <li>
            <strong>Lock before holdout:</strong> Locked at <code>{data.holdout.lockTimestampUtc}</code>. Rule file{" "}
            <code>engine/urjalens/air_health.py</code> SHA-256:{" "}
            <code>{data.holdout.ruleSha256.slice(0, 16)}…</code>. Dataset MD5:{" "}
            <code>{data.holdout.source.md5}</code>. Verified against <em>Scientific Data</em> 2022 (DOI{" "}
            <a href={`https://doi.org/${data.holdout.source.paper_doi}`} target="_blank" rel="noreferrer">
              {data.holdout.source.paper_doi}
            </a>
            ).
          </li>
          <li>
            <strong>Why 2020 static rules raised ~10 alarms/week:</strong> Using February 2020’s 99th percentile cutoff
            (Feb p99: 11.5% duty) failed when summer duty drifted from 6.0% to 11.0%. Adding pressure (TP3 bar) gave 208
            FA episodes vs 207 for power-only; unsupervised Isolation Forest (pure numpy, 100 trees) gave 201 vs 194 for
            fixed duty.
          </li>
          <li>
            <strong>Why 2022 holdout caught 0 of 2 air leaks:</strong> H1 (2022-02-28 21:53–2022-03-01 02:00, Clients)
            spiked to 61.9% (+52.5 pp), paused at 0.0% during hour 23:00, then hit 60.4% (+51.0 pp) and 99.7% (+90.3
            pp)—breaking the 3-consecutive-hour rule. H2 (2022-03-23 14:54–15:24, Air Dryer) peaked at 19.3% (+9.3 pp)
            hourly load. H3 (2022-05-30 12:00–2022-06-02 06:18, Oil Leak) averaged 10.6% load.
          </li>
          <li>
            <strong>Why no accuracy figure:</strong> Failures are sparse (~1% of total hours), so an always-normal rule
            scores ~99% accuracy while catching nothing.
          </li>
          <li>
            <strong>State self-calibration:</strong> Unsupervised 1D 3-means on the first month’s{" "}
            <code>Motor_current</code> separates off / unloaded / loaded at{" "}
            {num(data.holdout.offThresholdA, 2)} A and {num(data.holdout.loadThresholdA, 2)} A (2022) and{" "}
            {num(data.protocol.offThresholdA, 2)} A and {num(data.protocol.loadThresholdA, 2)} A (2020).
          </li>
          <li>
            <strong>Gaps &amp; validity:</strong> Segments break at gaps &gt; 60 s or NaNs without filling; hours need ≥
            1,800 s observed. Pre-fault warning zone is [−48 h, end]; post-fault exclusion buffer is (end, +24 h].
          </li>
        </ul>
      </details>

      <p className="air-source-line">
        Sources:{" "}
        <a href={data.holdout.source.url} target="_blank" rel="noreferrer">
          MetroPT 2022 (Zenodo 6854240)
        </a>{" "}
        &amp;{" "}
        <a href={data.source.url} target="_blank" rel="noreferrer">
          MetroPT-3 2020 (UCI 791)
        </a>
        , both CC BY 4.0.
      </p>
    </section>
  );
}
