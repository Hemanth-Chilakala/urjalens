import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { useCarbon } from "../api/client";
import {
  Card,
  Metric,
  PageTitle,
  PassportButtons,
  QueryView,
} from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import type { CarbonPassport } from "../api/types";
import { date, num } from "../lib/format";
const BIN = 0.05;
/** Heats per 0.05 tCO₂/t bin, contiguous from the lowest to highest value. */
function histogram(heats: CarbonPassport["heats"]) {
  const v = heats
    .map((h) => h.t_co2_per_t_good)
    .filter((x): x is number => x != null && Number.isFinite(x));
  if (!v.length) return [];
  // Integer bin indices avoid floating-point edge drift.
  const idx = (x: number) => Math.floor(x / BIN + 1e-9);
  const lo = idx(Math.min(...v)),
    hi = idx(Math.max(...v));
  const counts = new Map<number, number>();
  v.forEach((x) => counts.set(idx(x), (counts.get(idx(x)) ?? 0) + 1));
  return Array.from({ length: hi - lo + 1 }, (_, i) => ({
    bin: `${((lo + i) * BIN).toFixed(2)}–${((lo + i + 1) * BIN).toFixed(2)}`,
    heats: counts.get(lo + i) ?? 0,
  }));
}
function WeeklyTrend({
  trend,
}: {
  trend: NonNullable<CarbonPassport["trend"]>;
}) {
  return (
    <Plot
      data={trend.map((w) => ({ ...w }))}
      x="week_start"
      unit="t CO₂/t good"
      phases
      yDomain={paddedDomain(
        trend.flatMap((w) => [w.t_co2_per_t_good, w.cbam_embedded_t_co2_per_t]),
        0.05,
        0.05,
        0.15,
      )}
      series={[
        { key: "t_co2_per_t_good", label: "Total product footprint" },
        {
          key: "cbam_embedded_t_co2_per_t",
          label: "CBAM embedded",
          color: "#52514e",
          dash: true,
        },
      ]}
      summary="Weekly intensity across the 120-day dataset, by week start. Total includes indirect electricity; CBAM embedded is direct + precursor only."
    />
  );
}
export default function Carbon() {
  const [params] = useSearchParams();
  const [period, setPeriod] = useState(params.get("period") ?? "last_30d");
  const q = useCarbon(period);
  return (
    <>
      <PageTitle
        title="Carbon"
        description="Product carbon passport with the CBAM boundary; electricity disclosed separately"
        provenance="simulated"
      >
        <label className="inline-label">
          Period
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="last_30d">Last 30 days</option>
            <option value="reporting">Reporting period</option>
            <option value="baseline">Baseline period</option>
          </select>
        </label>
      </PageTitle>
      <QueryView query={q}>
        {(d) => (
          <>
            <Card
              id="carbon-passport"
              title={d.product}
              sub={`${d.installation} · ${date(d.period_start)} – ${date(d.period_end)}`}
              provenance={d.provenance}
              action={
                <span className="chip good">
                  <ShieldCheck size={14} />
                  {d.cbam.covered ? "CBAM covered" : "Outside CBAM"} · CN{" "}
                  {d.cbam.cn_code}
                </span>
              }
            >
              <div className="passport-hero">
                <div>
                  <span className="eyebrow">CBAM embedded emissions</span>
                  <div className="hero-value">
                    {num(d.cbam_embedded_t_co2_per_t, 3)}
                    <span>t CO₂/t good</span>
                  </div>
                  <p>Direct + precursor · electricity excluded</p>
                </div>
                <div className="passport-breakdown">
                  <div className="breakdown-bar">
                    <span
                      style={{
                        flex: d.direct_t_co2_per_t ?? 0,
                        background: "#0b3d2e",
                      }}
                    />
                    <span
                      style={{
                        flex: d.precursor_t_co2_per_t ?? 0,
                        background: "#5a9b62",
                      }}
                    />
                    <span
                      style={{
                        flex: d.indirect_t_co2_per_t ?? 0,
                        background: "#d3d3cb",
                      }}
                    />
                  </div>
                  <div className="stat-list">
                    <div>
                      <span>
                        <i style={{ background: "#0b3d2e" }} />
                        Direct · site fuels
                      </span>
                      <strong>{num(d.direct_t_co2_per_t, 3)}</strong>
                    </div>
                    <div>
                      <span>
                        <i style={{ background: "#5a9b62" }} />
                        Precursor · input materials
                      </span>
                      <strong>{num(d.precursor_t_co2_per_t, 3)}</strong>
                    </div>
                    <div className="indirect-row">
                      <span>
                        <i style={{ background: "#d3d3cb" }} />
                        Indirect · electricity
                      </span>
                      <strong>{num(d.indirect_t_co2_per_t, 3)}</strong>
                    </div>
                  </div>
                </div>
              </div>
              <div className="info-note">{d.cbam.note}</div>
              {d.notes.length > 0 && (
                <details className="notes-details">
                  <summary>Boundaries and notes ({d.notes.length})</summary>
                  <ul>
                    {d.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </details>
              )}
              <PassportButtons period={period} />
            </Card>
            <div className="metric-grid three section-gap">
              <Metric
                label="Total product footprint"
                value={num(d.total_t_co2_per_t, 3)}
                unit="t CO₂/t good"
                provenance={d.provenance}
              />
              <Metric
                label="Electricity intensity"
                value={num(d.electricity_kwh_per_t)}
                unit="kWh/t good"
                provenance={d.provenance}
              />
              <Metric
                label="Good castings in period"
                value={num(d.good_t, 1)}
                unit="tonnes"
                provenance={d.provenance}
              />
            </div>
            <div className="grid-two section-gap">
              {d.trend?.length ? (
                <Card
                  title="Weekly product intensity"
                  sub="Baseline, adoption and reporting phases shaded"
                  provenance={d.trend[0].provenance ?? d.provenance}
                >
                  <WeeklyTrend trend={d.trend} />
                </Card>
              ) : (
                <Card
                  title="Monthly product intensity"
                  provenance={d.provenance}
                >
                  <Plot
                    data={d.monthly}
                    x="month"
                    unit="t CO₂/t good"
                    series={[
                      {
                        key: "t_co2_per_t_good",
                        label: "Total product footprint",
                      },
                    ]}
                    summary="Monthly total product emissions include direct, precursor and indirect electricity emissions."
                  />
                </Card>
              )}
              <Card
                title="Per-heat intensity distribution"
                sub={`${num(d.heats.length)} heats in the selected period`}
                provenance={d.provenance}
              >
                <Plot
                  data={histogram(d.heats)}
                  x="bin"
                  unit="Heats"
                  yTickDigits={0}
                  series={[
                    {
                      key: "heats",
                      label: "Heats per 0.05 t CO₂/t bin",
                      type: "bar",
                    },
                  ]}
                  summary="Total product footprint allocated to each heat, including electricity; this is a different boundary from CBAM embedded emissions."
                />
              </Card>
            </div>
            <p className="page-note">
              Method: {d.method} · Grid EF {num(d.grid_ef_t_per_mwh, 3)} t
              CO₂/MWh. The passport supports buyer disclosure; regulatory
              verification remains a separate step.
            </p>
          </>
        )}
      </QueryView>
    </>
  );
}
