import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import {
  DEFAULT_PRODUCT,
  useCarbon,
  useCarbonProducts,
} from "../api/client";
import {
  Card,
  Metric,
  PageTitle,
  PassportButtons,
  QueryView,
} from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import type { CarbonPassport } from "../api/types";
import { date, num, pct } from "../lib/format";
const BIN = 0.05;
const COLORS = {
  direct: "#0b3d2e",
  precursor: "#5a9b62",
  other: "#b7c9a8",
  indirect: "#d3d3cb",
};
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
        { key: "t_co2_per_t_good", label: "Total footprint" },
        {
          key: "cbam_embedded_t_co2_per_t",
          label: "CBAM embedded",
          color: "#52514e",
          dash: true,
        },
      ]}
      summary="Weekly intensity across the dataset, by week start. Total includes other upstream and indirect electricity; CBAM embedded is direct + precursor only."
    />
  );
}
function Coverage({ d }: { d: CarbonPassport }) {
  const c = d.coverage;
  if (!c) return null;
  return (
    <p className="coverage-line">
      <strong>
        {num(c.heats_matched)} of {num(c.heats_detected)} heats matched
      </strong>
      {c.furnace_kwh_unmatched != null &&
        `; ${num(c.furnace_kwh_unmatched)} kWh unmatched furnace energy excluded`}
      {c.share_furnace_kwh_matched != null &&
        ` (${pct(c.share_furnace_kwh_matched)} of furnace kWh matched)`}
      .
    </p>
  );
}
export default function Carbon() {
  const [params] = useSearchParams();
  const [period, setPeriod] = useState(params.get("period") ?? "last_30d");
  const [product, setProduct] = useState(
    params.get("product") ?? DEFAULT_PRODUCT,
  );
  const products = useCarbonProducts();
  const q = useCarbon(period, product);
  return (
    <>
      <PageTitle
        title="Carbon"
        description="Illustrative supplier emissions worksheet per product, with the CBAM boundary; electricity disclosed separately"
        provenance="simulated"
      >
        <label className="inline-label">
          Product
          <select value={product} onChange={(e) => setProduct(e.target.value)}>
            {(products.data?.length
              ? products.data
              : [{ key: product, product: "Default product", grade: "" }]
            ).map((p) => (
              <option key={p.key} value={p.key}>
                {p.grade ? `${p.grade} · ` : ""}
                {p.product.split(/[,(]/)[0].trim()}
              </option>
            ))}
          </select>
        </label>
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
        {(d) => {
          const other = d.other_upstream_t_co2_per_t ?? null;
          const parts = [
            ["Direct · site fuels", d.direct_t_co2_per_t, COLORS.direct, ""],
            [
              "Precursor · pig iron",
              d.precursor_t_co2_per_t,
              COLORS.precursor,
              "",
            ],
            ...(other != null
              ? [
                  [
                    "Other upstream · not counted under CBAM",
                    other,
                    COLORS.other,
                    "outside-row",
                  ] as const,
                ]
              : []),
            [
              "Indirect · electricity",
              d.indirect_t_co2_per_t,
              COLORS.indirect,
              "outside-row",
            ],
          ] as const;
          return (
            <>
              <div className="unverified-banner" role="note">
                <AlertTriangle size={18} />
                <span>
                  <strong>Simulated · unverified.</strong> Digital-twin data for
                  a demo plant. Not a CBAM declaration; actual embedded values
                  need a CBAM-methodology determination and verification.
                </span>
              </div>
              <Card
                id="carbon-passport"
                title={d.title ?? "Illustrative supplier emissions worksheet"}
                sub={`${d.product} · ${d.installation} · ${date(d.period_start)} – ${date(d.period_end)}`}
                provenance={d.provenance}
                action={
                  <span className="chip neutral">
                    {d.cbam.covered
                      ? "CN heading match (illustrative)"
                      : "No CN heading match"}{" "}
                    · CN {d.cbam.cn_code}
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
                    <p>Direct + precursor · other upstream and electricity excluded</p>
                  </div>
                  <div className="passport-breakdown">
                    <span className="breakdown-title">
                      Composition of the total footprint (t CO₂/t good) ·{" "}
                      <strong>{num(d.total_t_co2_per_t, 3)}</strong>
                    </span>
                    <div className="breakdown-bar">
                      {parts.map(([label, v, color]) => (
                        <span
                          key={label}
                          style={{ flex: v ?? 0, background: color }}
                        />
                      ))}
                    </div>
                    <div className="stat-list">
                      {parts.map(([label, v, color, cls]) => (
                        <div key={label} className={cls || undefined}>
                          <span>
                            <i style={{ background: color }} />
                            {label}
                          </span>
                          <strong>{num(v, 3)}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <Coverage d={d} />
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
                <PassportButtons period={period} product={product} />
              </Card>
              <div className="metric-grid three section-gap">
                <Metric
                  label="Total footprint"
                  value={num(d.total_t_co2_per_t, 3)}
                  unit="t CO₂/t good"
                  provenance={d.provenance}
                  note="CBAM embedded + other upstream + electricity"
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
                  note={d.grade ? `Grade ${d.grade} heats only` : undefined}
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
                        { key: "t_co2_per_t_good", label: "Total footprint" },
                      ]}
                      summary="Monthly total footprint includes direct, precursor, other upstream and indirect electricity emissions."
                    />
                  </Card>
                )}
                <Card
                  title="Per-heat intensity distribution"
                  sub={`${num(d.heats.length)} matched heats in the selected period`}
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
                    summary="Total footprint allocated to each heat, including electricity; a different boundary from CBAM embedded emissions."
                  />
                </Card>
              </div>
              <p className="page-note">
                Method: {d.method} · Grid EF {num(d.grid_ef_t_per_mwh, 3)} t
                CO₂/MWh
                {d.grid_ef_source ? ` · ${d.grid_ef_source}` : ""}
              </p>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
