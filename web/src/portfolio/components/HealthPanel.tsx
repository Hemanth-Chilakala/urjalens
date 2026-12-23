import { AlertTriangle, CheckCircle2, Clock, Eye } from "lucide-react";
import { num } from "../../lib/format";
import {
  HEALTH_METRIC_META,
  HEALTH_MIN_MONTHS,
  formatMonthShort,
} from "../math";
import type { EquipmentTrendResult } from "../types";

const STATUS_LABEL: Record<EquipmentTrendResult["status"], string> = {
  warning: "Warning",
  watch: "Watch",
  insufficient_data: "Insufficient data",
  stable: "Stable",
};

function TrendSparkline({ item }: { item: EquipmentTrendResult }) {
  const w = 320;
  const h = 76;
  const padX = 24;
  const padY = 12;

  const vals = item.points.map((p) => p.value);
  if (item.warningThreshold !== null) vals.push(item.warningThreshold);
  if (item.criticalThreshold !== null) vals.push(item.criticalThreshold);
  if (item.baselineMean !== null) vals.push(item.baselineMean);

  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const span = maxVal - minVal || Math.abs(maxVal) * 0.1 || 1;
  const yMin = minVal - span * 0.12;
  const yMax = maxVal + span * 0.12;

  const toX = (idx: number) =>
    item.points.length <= 1
      ? w / 2
      : padX + (idx / (item.points.length - 1)) * (w - padX * 2);
  const toY = (v: number) =>
    h - padY - ((v - yMin) / (yMax - yMin)) * (h - padY * 2);

  const stroke =
    item.status === "warning"
      ? "#a62323"
      : item.status === "watch"
        ? "#b07405"
        : item.status === "insufficient_data"
          ? "#777c75"
          : "#0b5e0b";

  const path = item.points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(p.value).toFixed(1)}`)
    .join(" ");

  return (
    <svg
      className="pf-sparkline"
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`Monthly trend sparkline for ${item.assetName} ${item.metricLabel}: ${item.points.map((p) => `${formatMonthShort(p.month)} ${p.value} ${item.unit}`).join(", ")}`}
    >
      {item.warningThreshold !== null && (
        <line
          x1={padX}
          x2={w - padX}
          y1={toY(item.warningThreshold)}
          y2={toY(item.warningThreshold)}
          stroke="#c19740"
          strokeDasharray="4 3"
          strokeWidth={1}
        />
      )}
      {item.criticalThreshold !== null && (
        <line
          x1={padX}
          x2={w - padX}
          y1={toY(item.criticalThreshold)}
          y2={toY(item.criticalThreshold)}
          stroke="#c95b5b"
          strokeDasharray="3 3"
          strokeWidth={1}
        />
      )}
      {item.baselineMean !== null && (
        <line
          x1={padX}
          x2={w - padX}
          y1={toY(item.baselineMean)}
          y2={toY(item.baselineMean)}
          stroke="#6d7269"
          strokeDasharray="2 4"
          strokeWidth={1}
        />
      )}
      <path d={path} fill="none" stroke={stroke} strokeWidth={2.2} />
      {item.points.map((p, i) => (
        <circle
          key={p.month}
          cx={toX(i)}
          cy={toY(p.value)}
          r={3.5}
          fill={stroke}
          stroke="#fff"
          strokeWidth={1.2}
        >
          <title>
            {formatMonthShort(p.month)}: {num(p.value, item.unit === "PF" ? 2 : 1)}{" "}
            {item.unit}
          </title>
        </circle>
      ))}
      <text x={padX} y={h - 1} fontSize="8.5" fill="#6d716a" textAnchor="start">
        {formatMonthShort(item.points[0].month)}
      </text>
      {item.points.length > 1 && (
        <text
          x={w - padX}
          y={h - 1}
          fontSize="8.5"
          fill="#6d716a"
          textAnchor="end"
        >
          {formatMonthShort(item.points[item.points.length - 1].month)}
        </text>
      )}
    </svg>
  );
}

export function HealthPanel({
  trends,
  filterSiteId,
}: {
  trends: EquipmentTrendResult[];
  filterSiteId: string | "all";
}) {
  const visible =
    filterSiteId === "all"
      ? trends
      : trends.filter((t) => t.siteId === filterSiteId);

  const counts = {
    warning: visible.filter((t) => t.status === "warning").length,
    watch: visible.filter((t) => t.status === "watch").length,
    insufficient_data: visible.filter((t) => t.status === "insufficient_data").length,
    stable: visible.filter((t) => t.status === "stable").length,
  };

  return (
    <div className="pf-stack">
      <details className="pf-method-box">
        <summary>
          Transparent trend-warning method &amp; insufficient-data gate (not ML failure prediction)
        </summary>
        <ul>
          <li>
            <strong>Insufficient-data gate:</strong> At least{" "}
            <strong>{HEALTH_MIN_MONTHS} distinct valid monthly readings</strong>{" "}
            are required before a trend status or alert is raised. Series with
            fewer than {HEALTH_MIN_MONTHS} months are explicitly gated as{" "}
            <em>Insufficient data</em> — never labelled “Healthy”.
          </li>
          <li>
            <strong>Trend statistic:</strong> Ordinary least-squares (OLS) slope
            using actual calendar-month spacing (gaps preserved), baseline mean
            over the earlier half of logged months (minimum 2), and goodness of
            fit <strong>R²</strong> to suppress random noise alarms.
          </li>
          <li>
            <strong>Rule thresholds:</strong> <em>Warning</em> triggers on a
            critical threshold crossing, or an adverse slope meeting the metric
            warning rate with <strong>R² ≥ 0.55</strong> and minimum absolute
            shift. <em>Watch</em> triggers on a watch threshold crossing or a
            moderate adverse slope with <strong>R² ≥ 0.45</strong>.
          </li>
          <li>
            <strong>What this does NOT claim:</strong> Monthly aggregates cannot
            predict exact failure dates, remaining useful life (RUL), bearing
            defect frequencies, or root cause. Use alerts to schedule physical
            inspection (IR thermography, vibration spectrum, oil/grease check).
          </li>
        </ul>
      </details>

      <div className="pf-controls" style={{ fontSize: 12 }}>
        <span className="pf-badge warning">{counts.warning} warning</span>
        <span className="pf-badge watch">{counts.watch} watch</span>
        <span className="pf-badge insufficient_data">
          {counts.insufficient_data} insufficient data
        </span>
        <span className="pf-badge stable">{counts.stable} stable</span>
      </div>

      {visible.length === 0 ? (
        <div className="pf-note-box">
          No equipment readings logged for this selection. Add monthly readings
          in the Data Entry tab.
        </div>
      ) : (
        <div className="pf-health-grid">
          {visible.map((item) => {
            const digits = item.unit === "PF" ? 2 : 1;
            const meta = HEALTH_METRIC_META[item.metric];
            return (
              <article
                key={item.key}
                className={`pf-health-card ${item.status}`}
              >
                <div className="pf-health-head">
                  <div>
                    <h3>{item.assetName}</h3>
                    <div className="pf-health-sub">
                      {item.siteName} · {item.metricLabel}
                    </div>
                  </div>
                  <span className={`pf-badge ${item.status}`}>
                    {item.status === "warning" ? (
                      <AlertTriangle size={11} />
                    ) : item.status === "watch" ? (
                      <Eye size={11} />
                    ) : item.status === "insufficient_data" ? (
                      <Clock size={11} />
                    ) : (
                      <CheckCircle2 size={11} />
                    )}
                    {STATUS_LABEL[item.status]}
                  </span>
                </div>

                <TrendSparkline item={item} />

                <dl className="pf-health-metrics">
                  <div>
                    <dt>Latest ({item.latestMonth ? formatMonthShort(item.latestMonth) : "—"})</dt>
                    <dd>
                      {item.latestValue !== null
                        ? `${num(item.latestValue, digits)} ${item.unit}`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Baseline mean</dt>
                    <dd>
                      {item.baselineMean !== null
                        ? `${num(item.baselineMean, digits)} ${item.unit}`
                        : `Gate ${item.sampleCount}/${item.minRequired}`}
                    </dd>
                  </div>
                  <div>
                    <dt>Slope / R²</dt>
                    <dd>
                      {item.gateMet && item.slopePerMonth !== null
                        ? `${item.slopePerMonth >= 0 ? "+" : "−"}${num(Math.abs(item.slopePerMonth), digits)}/mo · R² ${num(item.rSquared ?? 0, 2)}`
                        : "Gated"}
                    </dd>
                  </div>
                </dl>

                <p className="pf-health-reason">
                  {item.reasons[0]}
                  {item.noisyTrend ? " (Noisy series — inspect manually.)" : ""}
                </p>

                <div className="pf-health-caveat">
                  {meta.basisNote} Thresholds:{" "}
                  {item.warningThreshold !== null
                    ? `watch ${item.warningThreshold} ${item.unit}`
                    : "no watch limit"}
                  {" / "}
                  {item.criticalThreshold !== null
                    ? `crit ${item.criticalThreshold} ${item.unit}`
                    : "no critical limit"}
                  . <em>{item.limitationNote}</em>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
