import {
  Bar,
  BarChart,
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
import { fmtMonthLabel, fmtNum, fmtRs } from "../format.ts";
import type {
  BandSummary,
  CashFlowPoint,
  DiurnalPoint,
  HeatAnalysisSummary,
  MonthlySummary,
  TariffConfig,
} from "../types.ts";

const BRAND = "#0b3d2e";
const GREEN = "#0b5e0b";
const ACCENT = "#2f9d68";
const AMBER = "#b67c05";
const RED = "#b52b2b";
const MUTED = "#6d7269";

const BAND_COLORS: Record<string, string> = {
  peak: "#c94a3a",
  normal: "#4e7a67",
  night: "#2a7b4f",
  solar: "#d69e2e",
};

export function BandExposureChart({ bands }: { bands: BandSummary[] }) {
  const data = bands.map((b) => ({
    name: b.label,
    band: b.band,
    kwh: Math.round(b.kwh),
    costRs: Math.round(b.costRs),
    sharePct: Number((b.kwhShare * 100).toFixed(1)),
    rate: b.rateRsPerUnit,
    fill: BAND_COLORS[b.band] ?? BRAND,
  }));

  if (data.length === 0) return null;

  return (
    <figure className="xray-chart">
      <div className="xray-chart-canvas" role="img" aria-label="Energy and cost by time-of-day tariff band">
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={data} margin={{ top: 12, right: 16, left: 6, bottom: 8 }}>
            <CartesianGrid stroke="#eceee6" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#52514e" }} />
            <YAxis
              yAxisId="left"
              tickFormatter={(v) => `${fmtNum(Number(v) / 1000, 0)}k`}
              tick={{ fontSize: 12, fill: MUTED }}
              width={48}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              tickFormatter={(v) => fmtRs(Number(v), true)}
              tick={{ fontSize: 12, fill: MUTED }}
              width={68}
            />
            <Tooltip
              formatter={(value, name) => {
                const n = Number(value);
                if (name === "kWh") return [`${fmtNum(n)} kWh`, "Energy"];
                return [fmtRs(n, false), "Energy charge"];
              }}
              contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #d9dbd4" }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar yAxisId="left" dataKey="kwh" name="kWh" fill="#0b3d2e" radius={[4, 4, 0, 0]} />
            <Bar yAxisId="right" dataKey="costRs" name="Cost (₹)" fill="#2f9d68" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        Active energy (kWh) and tariff energy charge (₹) grouped by ToD band.
      </figcaption>
    </figure>
  );
}

export function MonthlyMdChart({
  monthly,
  contractDemandKva,
  floorKva,
}: {
  monthly: MonthlySummary[];
  contractDemandKva: number;
  floorKva: number;
}) {
  const data = monthly
    .filter((m) => m.maxKva != null)
    .map((m) => ({
      month: fmtMonthLabel(m.month) + (m.isComplete ? "" : "*"),
      maxKva: Number((m.maxKva ?? 0).toFixed(1)),
      billableKva: Number((m.billableKva ?? 0).toFixed(1)),
    }));

  if (data.length === 0) return null;

  const yMax = Math.ceil(
    Math.max(contractDemandKva * 1.06, ...data.map((d) => d.maxKva * 1.08), 100) /
      50,
  ) * 50;

  return (
    <figure className="xray-chart">
      <div className="xray-chart-canvas" role="img" aria-label="Monthly maximum demand compared with floor and contract demand">
        <ResponsiveContainer width="100%" height={245}>
          <ComposedChart data={data} margin={{ top: 18, right: 16, left: 6, bottom: 8 }}>
            <CartesianGrid stroke="#eceee6" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#52514e" }} />
            <YAxis
              domain={[0, yMax]}
              tickFormatter={(v) => `${fmtNum(Number(v))}`}
              tick={{ fontSize: 12, fill: MUTED }}
              width={52}
            />
            <Tooltip
              formatter={(value, name) => [`${fmtNum(Number(value), 1)} kVA`, String(name)]}
              contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #d9dbd4" }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <ReferenceLine
              y={floorKva}
              stroke={AMBER}
              strokeDasharray="5 4"
              strokeWidth={1.5}
              label={{ value: `Floor ${fmtNum(floorKva)}`, position: "insideTopRight", fill: AMBER, fontSize: 12 }}
            />
            <ReferenceLine
              y={contractDemandKva}
              stroke={RED}
              strokeWidth={1.5}
              label={{ value: `CD ${fmtNum(contractDemandKva)}`, position: "insideTopLeft", fill: RED, fontSize: 12 }}
            />
            <Bar dataKey="maxKva" name="Recorded MD (kVA)" fill={BRAND} radius={[4, 4, 0, 0]} maxBarSize={54} />
            <Line dataKey="billableKva" name="Billable kVA" type="monotone" stroke={ACCENT} strokeWidth={2} dot={{ r: 3 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        Recorded monthly MD vs billable floor ({fmtNum(floorKva)} kVA) and contract demand ({fmtNum(contractDemandKva)} kVA). Asterisk (*) indicates incomplete month.
      </figcaption>
    </figure>
  );
}

export function DiurnalProfileChart({
  diurnal,
  tariff,
  anomalyLabel,
}: {
  diurnal: DiurnalPoint[];
  tariff: TariffConfig;
  anomalyLabel: string | null;
}) {
  if (diurnal.length === 0) return null;
  const peakBands = tariff.todWindows.filter((w) => w.band === "peak");

  const data = diurnal.map((d) => ({
    slot: d.slotLabel,
    hour: d.hour,
    weekdayKw: d.weekdayKw != null ? Number(d.weekdayKw.toFixed(1)) : null,
    sundayKw: d.sundayKw != null ? Number(d.sundayKw.toFixed(1)) : null,
    anomalyKw: d.anomalyKw != null ? Number(d.anomalyKw.toFixed(1)) : null,
  }));

  return (
    <figure className="xray-chart">
      <div className="xray-chart-canvas" role="img" aria-label="24-hour median load profile comparing weekday, Sunday, and anomaly night">
        <ResponsiveContainer width="100%" height={265}>
          <ComposedChart data={data} margin={{ top: 14, right: 16, left: 6, bottom: 8 }}>
            <CartesianGrid stroke="#eceee6" strokeDasharray="3 3" vertical={false} />
            {peakBands.map((w) => {
              const s = `${String(Math.floor(w.startHour)).padStart(2, "0")}:00`;
              const eIdx = Math.min(23, Math.max(0, Math.floor(w.endHour) - 1));
              const e = `${String(eIdx).padStart(2, "0")}:00`;
              return (
                <ReferenceArea
                  key={w.id}
                  x1={s}
                  x2={e}
                  fill="#c94a3a"
                  fillOpacity={0.08}
                />
              );
            })}
            <XAxis dataKey="slot" tick={{ fontSize: 12, fill: "#52514e" }} interval={2} />
            <YAxis
              tickFormatter={(v) => `${fmtNum(Number(v))}`}
              tick={{ fontSize: 12, fill: MUTED }}
              width={50}
            />
            <Tooltip
              formatter={(value, name) => [`${fmtNum(Number(value), 1)} kW`, String(name)]}
              contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #d9dbd4" }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line dataKey="weekdayKw" name="Weekday median (kW)" stroke={BRAND} strokeWidth={2.2} dot={false} connectNulls />
            <Line dataKey="sundayKw" name="Sunday/off-day median (kW)" stroke={GREEN} strokeWidth={2} strokeDasharray="4 3" dot={false} connectNulls />
            {anomalyLabel && (
              <Line
                dataKey="anomalyKw"
                name={`Anomaly day (${anomalyLabel})`}
                stroke={RED}
                strokeWidth={2}
                dot={{ r: 2 }}
                connectNulls
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        Median hourly kW profile with shaded peak-tariff windows. Anomaly curve highlights the largest overnight spike day.
      </figcaption>
    </figure>
  );
}

export function HeatScatterChart({ heat }: { heat: HeatAnalysisSummary }) {
  const scatterData = heat.points.map((p) => ({
    day: p.day,
    liquidTonnes: Number(p.liquidTonnes.toFixed(2)),
    kwh: Math.round(p.kwh),
    kwhPerTGood: Math.round(p.kwhPerTGood),
    isOutlier: p.isOutlier,
  }));

  const normalPoints = scatterData.filter((d) => !d.isOutlier);
  const outlierPoints = scatterData.filter((d) => d.isOutlier);

  const minX = Math.min(...scatterData.map((d) => d.liquidTonnes));
  const maxX = Math.max(...scatterData.map((d) => d.liquidTonnes));
  const lineData =
    heat.interceptKwhPerDay != null && heat.slopeKwhPerTLiquid != null
      ? [
          {
            liquidTonnes: minX,
            pred: Math.round(heat.interceptKwhPerDay + heat.slopeKwhPerTLiquid * minX),
          },
          {
            liquidTonnes: maxX,
            pred: Math.round(heat.interceptKwhPerDay + heat.slopeKwhPerTLiquid * maxX),
          },
        ]
      : [];

  return (
    <figure className="xray-chart">
      <div className="xray-chart-canvas" role="img" aria-label="Daily electricity consumption versus liquid metal tonnes">
        <ResponsiveContainer width="100%" height={255}>
          <ComposedChart margin={{ top: 14, right: 16, left: 6, bottom: 12 }}>
            <CartesianGrid stroke="#eceee6" strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="liquidTonnes"
              name="Liquid t"
              domain={["dataMin - 0.5", "dataMax + 0.5"]}
              tick={{ fontSize: 12, fill: "#52514e" }}
              unit=" t"
            />
            <YAxis
              type="number"
              dataKey="kwh"
              name="Daily kWh"
              tickFormatter={(v) => `${fmtNum(Number(v) / 1000, 1)}k`}
              tick={{ fontSize: 12, fill: MUTED }}
              width={52}
            />
            <Tooltip
              cursor={{ strokeDasharray: "3 3" }}
              formatter={(value, name) => {
                if (name === "Liquid t") return [`${fmtNum(Number(value), 2)} t`, "Liquid metal"];
                return [`${fmtNum(Number(value))} kWh`, String(name)];
              }}
              contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #d9dbd4" }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Scatter name="Normal day" data={normalPoints} fill={BRAND} />
            {outlierPoints.length > 0 && (
              <Scatter name="Outlier day (≥8% residual)" data={outlierPoints} fill={RED} />
            )}
            {lineData.length === 2 && (
              <Line
                data={lineData}
                type="linear"
                dataKey="pred"
                name="OLS fit"
                stroke={ACCENT}
                strokeWidth={2}
                dot={false}
                legendType="line"
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        Daily site kWh vs logged liquid tonnes ({heat.matchedDays} matched days). OLS slope:{" "}
        {fmtNum(heat.slopeKwhPerTLiquid)} kWh/t liquid · intercept: {fmtNum(heat.interceptKwhPerDay)} kWh/day · R² ={" "}
        {fmtNum(heat.rSquared, 2)}.
      </figcaption>
    </figure>
  );
}

export function CashFlowChart({ cashFlow }: { cashFlow: CashFlowPoint[] }) {
  if (cashFlow.length < 2) return null;

  return (
    <figure className="xray-chart">
      <div className="xray-chart-canvas" role="img" aria-label="Cumulative net cash flow over analysis horizon with sensitivity bands">
        <ResponsiveContainer width="100%" height={265}>
          <ComposedChart data={cashFlow} margin={{ top: 16, right: 18, left: 10, bottom: 8 }}>
            <CartesianGrid stroke="#eceee6" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#52514e" }} />
            <YAxis
              tickFormatter={(v) => fmtRs(Number(v), true)}
              tick={{ fontSize: 12, fill: MUTED }}
              width={72}
            />
            <Tooltip
              formatter={(value, name) => [fmtRs(Number(value), false), String(name)]}
              contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #d9dbd4" }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <ReferenceLine y={0} stroke="#52514e" strokeWidth={1.3} />
            <Line
              dataKey="cumHighRs"
              name="Optimistic (115% saving)"
              stroke={ACCENT}
              strokeWidth={1.6}
              strokeDasharray="4 3"
              dot={false}
            />
            <Line
              dataKey="cumBaseRs"
              name="Base cumulative cash flow"
              stroke={BRAND}
              strokeWidth={2.5}
              dot={{ r: 3 }}
            />
            <Line
              dataKey="cumLowRs"
              name="Conservative (65% saving)"
              stroke={AMBER}
              strokeWidth={1.8}
              strokeDasharray="5 3"
              dot={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        Undiscounted cumulative net cash flow (Year 0 = −capex). Sensitivity lines show 65% conservative and 115% optimistic annual saving realisation.
      </figcaption>
    </figure>
  );
}
