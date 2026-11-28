import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Band, N, Provenance, SeriesPoint } from "../api/types";
import { hour, num, time } from "../lib/format";
import { Empty } from "./ui";
export const green = "#0b5e0b",
  grey = "#898781",
  amber = "#b67c05";
function NowPill({
  viewBox,
  value,
}: {
  viewBox?: { x?: number; y?: number };
  value?: string;
}) {
  const x = viewBox?.x ?? 0,
    y = (viewBox?.y ?? 0) - 24;
  return (
    <g>
      <rect x={x - 28} y={y} width={56} height={18} rx={4} fill="#0b3d2e" />
      <text x={x} y={y + 12} fill="white" fontSize={9} textAnchor="middle">
        {value}
      </text>
    </g>
  );
}
type Row = Record<string, string | number | null | number[]>;
export interface ChartSeries {
  key: string;
  label: string;
  color?: string;
  type?: "line" | "area" | "bar" | "scatter";
  dash?: boolean;
  step?: boolean;
  axis?: "left" | "right";
  stack?: string;
}
export function Plot({
  data,
  series,
  x = "date",
  unit = "",
  rightUnit = "",
  height = 255,
  bands = [],
  now,
  reference,
  summary,
  xType = "category",
  xDomain,
  markers = [],
  phases = false,
  yDomain,
  yTickDigits,
}: {
  yDomain?: [number, number];
  /** Fixed decimals for left-axis ticks; 0 also disables fractional ticks. */
  yTickDigits?: number;
  data: Row[];
  series: ChartSeries[];
  x?: string;
  unit?: string;
  rightUnit?: string;
  height?: number;
  bands?: {
    start: string | number;
    end: string | number;
    label?: string;
    color: string;
  }[];
  now?: number;
  reference?: { value: number; label: string };
  summary: string;
  xType?: "number" | "category";
  xDomain?: [number, number];
  markers?: { value: number; label: string; color?: string }[];
  phases?: boolean;
}) {
  if (!data.length) return <Empty />;
  // Left-axis extent (ranges count both ends; stacked series count their sum)
  // so the axis gets round ticks such as 0 / 10,000 / 20,000, never -270 / 8,730.
  const leftValues: number[] = [];
  const left = series.filter((s) => s.axis !== "right");
  for (const row of data) {
    const stacks: Record<string, number> = {};
    for (const s of left) {
      const v = row[s.key];
      if (Array.isArray(v)) leftValues.push(...v.filter(Number.isFinite));
      else if (typeof v === "number" && Number.isFinite(v)) {
        if (s.stack) stacks[s.stack] = (stacks[s.stack] ?? 0) + v;
        else leftValues.push(v);
      }
    }
    leftValues.push(...Object.values(stacks));
  }
  const axis = yDomain
    ? niceAxis(yDomain[0], yDomain[1])
    : niceAxis(
        Math.min(0, ...leftValues),
        Math.max(0, reference?.value ?? 0, ...leftValues),
      );
  const phaseBands = phases
    ? (["baseline", "adoption", "reporting"] as const)
        .map((p, i) => {
          const rows = data.filter((r) => r.phase === p);
          return rows.length
            ? {
                start: String(rows[0][x]),
                end: String(rows.at(-1)?.[x]),
                label: p[0].toUpperCase() + p.slice(1),
                color: ["#efefeb", "#fdf1c2", "#e9f4e9"][i],
              }
            : null;
        })
        .filter((r) => r !== null)
        // Close the gap between adjacent categories so bands meet.
        .map((b, i, all) => (all[i + 1] ? { ...b, end: all[i + 1].start } : b))
    : [];
  return (
    <figure className="chart">
      <div style={{ height }} role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={{
              top: 25,
              right: series.some((s) => s.axis === "right") ? 30 : 14,
              bottom: 5,
              left: 0,
            }}
          >
            <CartesianGrid stroke="#e8e7e2" vertical={false} />
            <XAxis
              dataKey={x}
              type={xType}
              domain={xDomain}
              allowDuplicatedCategory={false}
              tickLine={false}
              axisLine={false}
              minTickGap={35}
              tick={{ fontSize: 11, fill: "#77756e" }}
              tickFormatter={(v) =>
                x === "hour"
                  ? `${String(Math.floor(Number(v))).padStart(2, "0")}:00`
                  : x === "ts"
                    ? time(String(v))
                    : String(v).match(/^\d{4}-\d{2}-\d{2}/)
                      ? String(v).slice(5)
                      : Number.isFinite(Number(v))
                        ? num(Number(v), Number(v) < 10 ? 1 : 0)
                        : String(v)
              }
            />
            <YAxis
              yAxisId="left"
              tickLine={false}
              axisLine={false}
              width={57}
              tick={{ fontSize: 11, fill: "#77756e" }}
              domain={axis.domain}
              ticks={axis.ticks}
              allowDecimals={yTickDigits !== 0}
              tickFormatter={(v) =>
                num(
                  Number(v),
                  yTickDigits ?? (Number(v) > 0 && Number(v) < 10 ? 2 : 0),
                )
              }
              label={{
                value: unit,
                position: "insideTopLeft",
                dy: -24,
                fill: "#77756e",
                fontSize: 10,
              }}
            />
            {series.some((s) => s.axis === "right") && (
              <YAxis
                yAxisId="right"
                orientation="right"
                axisLine={false}
                tickLine={false}
                width={48}
                tick={{ fontSize: 11 }}
                label={{
                  value: rightUnit,
                  angle: 90,
                  position: "insideRight",
                  fontSize: 10,
                }}
              />
            )}
            <Tooltip
              contentStyle={{
                border: "1px solid #e1e0d9",
                borderRadius: 8,
                fontSize: 12,
              }}
              labelFormatter={(v) =>
                x === "hour"
                  ? `${String(Math.floor(Number(v))).padStart(2, "0")}:${String(Math.round((Number(v) % 1) * 60)).padStart(2, "0")}`
                  : String(v)
              }
              formatter={(v, name) => [
                typeof v === "number"
                  ? num(v, Math.abs(v) < 10 ? 2 : 0)
                  : String(v),
                name,
              ]}
            />
            {[...bands, ...phaseBands].map((b, i) => (
              <ReferenceArea
                key={i}
                yAxisId="left"
                x1={b.start}
                x2={b.end}
                fill={b.color}
                fillOpacity={0.7}
                label={{
                  value: b.label ?? "",
                  className: "tod-label",
                  position: "insideTop",
                  fontSize: 10,
                  fill: "#7a6b44",
                }}
              />
            ))}
            {reference && (
              <ReferenceLine
                yAxisId="left"
                y={reference.value}
                stroke={grey}
                strokeDasharray="4 4"
                label={{
                  value: reference.label,
                  className: "cd-label",
                  position: "insideTopLeft",
                  fontSize: 10,
                  fill: grey,
                }}
              />
            )}
            {now !== undefined && (
              <ReferenceLine
                yAxisId="left"
                x={now}
                stroke="#0b3d2e"
                strokeDasharray="3 3"
                label={
                  <NowPill
                    value={`Now ${String(Math.floor(now)).padStart(2, "0")}:${String(Math.round((now % 1) * 60)).padStart(2, "0")}`}
                  />
                }
              />
            )}
            {markers.map((m) => (
              <ReferenceLine
                key={m.label}
                yAxisId="left"
                x={m.value}
                stroke={m.color ?? green}
                strokeDasharray="3 3"
                label={{ value: m.label, position: "top", fontSize: 10 }}
              />
            ))}
            {series.map((s) => {
              const props = {
                dataKey: s.key,
                name: s.label,
                stroke: s.color ?? green,
                fill: s.color ?? green,
                yAxisId: s.axis ?? "left",
              };
              return s.type === "bar" ? (
                <Bar
                  key={s.key}
                  {...props}
                  radius={[3, 3, 0, 0]}
                  barSize={18}
                  maxBarSize={28}
                />
              ) : s.type === "scatter" ? (
                <Scatter key={s.key} {...props} />
              ) : s.type === "area" ? (
                <Area
                  key={s.key}
                  {...props}
                  stackId={s.stack}
                  fillOpacity={0.14}
                  type={s.step ? "stepAfter" : "monotone"}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              ) : (
                <Line
                  key={s.key}
                  {...props}
                  type={s.step ? "stepAfter" : "monotone"}
                  strokeWidth={2}
                  strokeDasharray={s.dash ? "5 4" : undefined}
                  dot={false}
                  activeDot={{ r: 3 }}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              );
            })}
            <Legend
              iconType="plainline"
              iconSize={16}
              wrapperStyle={{ fontSize: 11, paddingTop: 10 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <figcaption>{summary}</figcaption>
    </figure>
  );
}
/** Round axis: a 1/2/2.5/5 × 10^n step giving about `count` intervals. */
export function niceAxis(
  lo: number,
  hi: number,
  count = 4,
): { domain: [number, number]; ticks: number[] } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { domain: [0, 1], ticks: [0, 1] };
  if (hi <= lo) hi = lo + (Math.abs(lo) || 1);
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const a = Math.floor(lo / step + 1e-9) * step,
    b = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let t = a; t <= b + step / 2; t += step) ticks.push(Number(t.toPrecision(12)));
  return { domain: [a, b], ticks };
}
/** Y domain around the data, rounded to `step`, with headroom at the top so
 * band labels drawn inside the top of the plot never sit on the line. */
export function paddedDomain(
  values: (N | undefined)[],
  pad: number,
  step: number,
  headroom = 0.25,
): [number, number] | undefined {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x));
  if (!v.length) return undefined;
  const lo = Math.min(...v),
    hi = Math.max(...v);
  const range = Math.max(hi - lo, step);
  const round = (x: number) => Math.round(x / step) * step;
  return [
    Math.max(0, round(Math.floor((lo - pad) / step) * step)),
    round(Math.ceil((hi + Math.max(pad, range * headroom)) / step) * step),
  ];
}
export const todBands = (bands: Band[]) =>
  bands
    .filter((b) => b.band !== "normal")
    .map((b) => ({
      start: hour(b.start),
      end: hour(b.end),
      label: `${b.band === "solar" ? "Solar" : "Peak"} ×${num(b.multiplier, 2)}`,
      color: b.band === "solar" ? "#fdf1c2" : "#fbe1e1",
    }));
export function LoadChart({
  points,
  plan = [],
  bands,
  now,
  cd,
  annotations = [],
}: {
  points: SeriesPoint[];
  plan?: SeriesPoint[];
  bands: Band[];
  now?: string;
  cd?: N;
  annotations?: { ts?: string; label: string }[];
}) {
  // Earliest occurrence per label, in time order, at most four.
  const seen = new Set<string>();
  const notes = [...annotations]
    .sort((a, b) => (a.ts ?? "").localeCompare(b.ts ?? ""))
    .filter((a) => {
      const key = a.label.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
  const rows = new Map<number, Row>();
  points.forEach((p) => rows.set(hour(p.ts), { ...p, hour: hour(p.ts) }));
  plan.forEach((p) =>
    rows.set(hour(p.ts), { ...rows.get(hour(p.ts)), ...p, hour: hour(p.ts) }),
  );
  const last = points.at(-1);
  if (last && plan.length)
    rows.set(hour(last.ts), {
      ...rows.get(hour(last.ts)),
      plan_kw: last.incomer_kw,
    });
  return (
    <>
      <Plot
        data={[...rows.values()].sort(
          (a, b) => Number(a.hour) - Number(b.hour),
        )}
        x="hour"
        xType="number"
        xDomain={[0, 24]}
        unit="kW"
        height={300}
        series={[
          {
            key: "incomer_kw",
            label: "Actual incomer",
            step: true,
            type: "area",
          },
          {
            key: "plan_kw",
            label: "Plan",
            color: "#0b3d2e",
            dash: true,
            step: true,
          },
        ]}
        bands={todBands(bands)}
        now={now ? hour(now) : undefined}
        reference={
          cd == null
            ? undefined
            : { value: cd, label: `CD equivalent ${num(cd)} kW` }
        }
        summary="15-minute incomer demand; actual readings end at the live clock, followed by the proposed plan. Solar 09–17; peak 18–22."
      />
      {notes.length > 0 && (
        <ul className="annotations" aria-label="Detected events today">
          {notes.map((a) => (
            <li key={a.label}>
              <span className="dot amber" />
              {a.ts && <time dateTime={a.ts}>{time(a.ts)}</time>}
              {a.ts && <span aria-hidden="true">·</span>}
              <span>{a.label}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
export function Gantt({
  baseline,
  optimised,
  minutes = 60,
  provenance: _provenance,
}: {
  baseline: string[];
  optimised: string[];
  minutes?: number;
  provenance?: Provenance;
}) {
  const x = (h: number) => 110 + ((h - 6) / 16) * 850;
  return (
    <figure
      className="gantt"
      tabIndex={0}
      role="img"
      aria-label={`Before and optimised heat schedule from 06:00 to 22:00. ${optimised.length} optimised heats.`}
    >
      <svg viewBox="0 0 990 170">
        <rect
          x={x(9)}
          y="12"
          width={x(17) - x(9)}
          height="134"
          fill="#fdf1c2"
        />
        <rect
          x={x(18)}
          y="12"
          width={x(22) - x(18)}
          height="134"
          fill="#fbe1e1"
        />
        <text x={x(12)} y="28" textAnchor="middle">
          Solar hours
        </text>
        <text x={x(20)} y="28" textAnchor="middle">
          Evening peak
        </text>
        {Array.from({ length: 9 }, (_, i) => 6 + i * 2).map((h) => (
          <g key={h}>
            <line x1={x(h)} x2={x(h)} y1="34" y2="146" stroke="#e1e0d9" />
            <text x={x(h)} y="164" textAnchor="middle">
              {String(h).padStart(2, "0")}:00
            </text>
          </g>
        ))}
        {[baseline, optimised].map((arr, row) => (
          <g key={row}>
            <text
              x="2"
              y={row ? 114 : 65}
              className={row ? "gantt-strong" : ""}
            >
              {row ? "Optimised" : "Before"}
            </text>
            {arr.map((start, i) => {
              const h = hour(start);
              const peak = h + minutes / 60 > 18 && h < 22;
              return (
                <g key={start}>
                  <title>
                    H{i + 1}: {time(start)}, {minutes} min
                    {peak ? " · peak tariff" : ""}
                  </title>
                  <rect
                    x={x(h) + 2}
                    y={row ? 92 : 45}
                    width={Math.max(8, (minutes / 60 / 16) * 850 - 4)}
                    height={row ? 36 : 29}
                    rx="4"
                    fill={row ? "#0b3d2e" : peak ? "#fff" : "#e8e7e2"}
                    stroke={row ? "#0b3d2e" : peak ? "#d03b3b" : "#cfcec7"}
                    strokeDasharray={!row && peak ? "4 3" : undefined}
                  />
                  <text
                    x={x(h + minutes / 120)}
                    y={row ? 114 : 64}
                    fill={row ? "#fff" : "#52514e"}
                    textAnchor="middle"
                  >
                    H{i + 1}
                  </text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>
      <figcaption>
        One rectangle per heat. Red outlines identify baseline heats exposed to
        the evening peak.
        <span className="gantt-scroll-hint">
          Scroll horizontally to compare all heat slots.
        </span>
      </figcaption>
    </figure>
  );
}
