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
  StackTable,
} from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import type { CarbonPassport } from "../api/types";
import { date, humanise, num, pct, uiText } from "../lib/format";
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
      data={trend.map((w) => ({
        week_start: w.week_start,
        phase: w.phase,
        t_co2_per_t_good: w.t_co2_per_t_good,
        cbam_embedded_t_co2_per_t: w.cbam_embedded_t_co2_per_t,
      }))}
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
  return (
    <p className="coverage-line">
      <strong>
        {num(c.heats_matched)} of {num(c.heats_detected)} heats matched
      </strong>
      {c.furnace_kwh_unmatched != null &&
        `; ${num(c.furnace_kwh_unmatched)} kWh unmatched furnace energy excluded`}
      {c.share_furnace_kwh_matched != null &&
        ` (${pct(c.share_furnace_kwh_matched)} of furnace kWh matched)`}
      {c.aux_kwh_unallocated != null &&
        `; unallocated auxiliary energy ${num(c.aux_kwh_unallocated)} kWh, LPG ${num(c.lpg_t_co2_unallocated, 1)} t CO₂`}
      .
    </p>
  );
}
/** EU default vs this worksheet's (unverified) embedded value (R2-D13). */
function DefaultBox({ d }: { d: CarbonPassport }) {
  const x = d.default_comparison;
  if (!x) return null;
  return (
    <Card
      title="EU default value vs this worksheet"
      sub={`CN ${x.cn_code} · ${x.jurisdiction} · ${x.year}`}
      provenance="assumption"
      className="section-gap default-box"
    >
      <div className="default-grid">
        <div>
          <span className="eyebrow">EU default for India</span>
          <div className="hero-value small-hero">
            {num(x.default_t_co2e_per_t, 3)}
            <span>t CO₂e/t</span>
          </div>
          <p>
            {num(x.default_with_markup_t_co2e_per_t, 3)} with the {x.year}{" "}
            mark-up of {pct(x.markup, 0)}
          </p>
        </div>
        <div>
          <span className="eyebrow">This worksheet (unverified)</span>
          <div className="hero-value small-hero">
            {num(x.worksheet_cbam_embedded_t_co2_per_t, 3)}
            <span>t CO₂e/t</span>
          </div>
          <p>
            Default is {num(x.ratio_default_to_worksheet, 1)}× higher (
            {num(x.difference_t_co2e_per_t, 3)} t/t more)
          </p>
        </div>
      </div>
      <ul className="fact-list">
        <li>
          <strong>Free-allocation adjustment {pct(x.free_allocation_adjustment)}</strong>{" "}
          in {x.year}: {uiText(x.free_allocation_note)}
        </li>
        <li>
          <strong>{num(x.importer_threshold_t_per_year)} t</strong> per year
          importer threshold
        </li>
        <li>
          Certificate sales from <strong>{date(x.certificate_sales_from)}</strong>;
          first annual declaration by{" "}
          <strong>{date(x.first_declaration_by)}</strong>
        </li>
        <li>{uiText(x.markup_note)}</li>
      </ul>
      <p className="caveat">
        <AlertTriangle size={15} /> {uiText(x.caveat)}
      </p>
      <p className="small">Source: {uiText(x.source)}</p>
    </Card>
  );
}
function ChargeMix({ d }: { d: CarbonPassport }) {
  const m = d.charge_mix;
  return (
    <Card
      title={`Charge mix · ${m.grade}`}
      sub={uiText(m.label)}
      provenance="assumption"
    >
      <StackTable className="compact-stack">
        <thead>
          <tr>
            <th>Input</th>
            <th>Share of charge</th>
            <th>t CO₂e/t input</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(m.shares).map(([k, v]) => (
            <tr key={k}>
              <td data-label="Input">{humanise(k)}</td>
              <td data-label="Share">{pct(v, 0)}</td>
              <td data-label="t CO₂e/t">{num(m.ef_t_co2_per_t[k], 3)}</td>
            </tr>
          ))}
        </tbody>
      </StackTable>
      <div className="info-note lever">
        <strong>{uiText(d.pig_iron_lever.text)}</strong>
        <span>{uiText(d.pig_iron_lever.formula)}</span>
      </div>
      <p className="small">{uiText(m.pig_iron_ef_note)}</p>
      {d.direct_inventory.length > 0 && (
        <details>
          <summary>Direct-emission inventory ({d.direct_inventory.length})</summary>
          <ul>
            {d.direct_inventory.map((x) => (
              <li key={x.source}>
                <strong>{x.source}</strong> ·{" "}
                {x.included ? "included" : "not included"}
                {x.t_co2 != null ? ` · ${num(x.t_co2, 1)} t CO₂` : ""} ·{" "}
                {uiText(x.basis)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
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
            <option value="last_30d">Last 30 full days</option>
            <option value="reporting">Reporting period</option>
            <option value="baseline">Baseline period</option>
          </select>
        </label>
      </PageTitle>
      <QueryView query={q}>
        {(d) => {
          const parts = [
            ["Direct · site fuels", d.direct_t_co2_per_t, COLORS.direct, ""],
            ["Precursor · pig iron", d.precursor_t_co2_per_t, COLORS.precursor, ""],
            [
              "Other upstream · not counted under CBAM",
              d.other_upstream_t_co2_per_t,
              COLORS.other,
              "outside-row",
            ],
            ["Indirect · electricity", d.indirect_t_co2_per_t, COLORS.indirect, "outside-row"],
          ] as const;
          return (
            <>
              <div className="unverified-banner" role="note">
                <AlertTriangle size={18} />
                <span>
                  <strong>Simulated · unverified.</strong> Digital-twin data for
                  a demo plant. Not a CBAM declaration; actual values need a
                  monitoring plan and verification.
                </span>
              </div>
              <Card
                id="carbon-passport"
                title={d.title}
                sub={`${d.product} · ${d.period_label}`}
                provenance={d.provenance}
                action={
                  <span className="chip neutral">
                    CN {d.cn_code} · {uiText(d.cn_note)}
                  </span>
                }
              >
                <div className="passport-hero">
                  <div>
                    <div className="hero-pair">
                      <div>
                        <span className="eyebrow">CBAM embedded emissions</span>
                        <div className="hero-value">
                          {num(d.cbam_embedded_t_co2_per_t, 3)}
                          <span>t CO₂/t good</span>
                        </div>
                        <p>Direct + precursor (pig iron)</p>
                      </div>
                      <div>
                        <span className="eyebrow">Electricity intensity</span>
                        <div className="hero-value">
                          {num(d.electricity_kwh_per_t)}
                          <span>kWh/t good</span>
                        </div>
                        <p>
                          = {num(d.indirect_t_co2_per_t, 3)} t CO₂/t at{" "}
                          {num(d.grid_ef_t_per_mwh, 3)} t/MWh (indirect,
                          reported separately)
                        </p>
                      </div>
                    </div>
                    <PassportButtons
                      period={period}
                      product={product}
                      share={d.share}
                    />
                  </div>
                  <div className="passport-breakdown">
                    <span className="breakdown-title">
                      Composition of the total footprint (t CO₂/t good) ·{" "}
                      <strong>{num(d.total_t_co2_per_t, 3)}</strong>
                    </span>
                    <div className="breakdown-bar">
                      {parts.map(([label, v, color]) => (
                        <span key={label} style={{ flex: v ?? 0, background: color }} />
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
                <div className="info-note">{uiText(d.cbam.note)}</div>
                {d.notes.length > 0 && (
                  <details className="notes-details">
                    <summary>Boundaries and notes ({d.notes.length})</summary>
                    <ul>
                      {d.notes.map((n) => (
                        <li key={n}>{uiText(n)}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </Card>
              <DefaultBox d={d} />
              <div className="grid-two section-gap">
                <ChargeMix d={d} />
                <div className="stack">
                  <Metric
                    label="Total footprint"
                    value={num(d.total_t_co2_per_t, 3)}
                    unit="t CO₂/t good"
                    provenance={d.provenance}
                    note="CBAM embedded + other upstream + electricity"
                  />
                  <Metric
                    label="Good castings in period"
                    value={num(d.good_t, 1)}
                    unit="tonnes"
                    provenance={d.provenance}
                    note={`Grade ${d.grade} heats only · good tonnes at an assumed casting yield`}
                  />
                </div>
              </div>
              <div className="grid-two section-gap">
                {d.trend?.length ? (
                  <Card
                    title="Weekly product intensity"
                    sub="Baseline, adoption and reporting phases shaded"
                    provenance={d.provenance}
                  >
                    <WeeklyTrend trend={d.trend} />
                  </Card>
                ) : (
                  <Card title="Monthly product intensity" provenance={d.provenance}>
                    <Plot
                      data={d.monthly}
                      x="month"
                      unit="t CO₂/t good"
                      series={[{ key: "t_co2_per_t_good", label: "Total footprint" }]}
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
                      { key: "heats", label: "Heats per 0.05 t CO₂/t bin", type: "bar" },
                    ]}
                    summary="Total footprint allocated to each heat, including electricity; a different boundary from CBAM embedded emissions."
                  />
                </Card>
              </div>
              <p className="page-note">
                Method: {uiText(d.method)} · Grid EF {num(d.grid_ef_t_per_mwh, 3)} t
                CO₂/MWh · {uiText(d.grid_ef_source)} · Worksheet {d.passport_id},
                revision {d.data_revision}.
              </p>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
