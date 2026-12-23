import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowRight } from "lucide-react";
import {
  DEFAULT_PRODUCT,
  useCarbon,
  useCarbonProducts,
} from "../api/client";
import {
  Card,
  PageTitle,
  PassportButtons,
  QueryView,
  StackTable,
} from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import type { CarbonPassport } from "../api/types";
import { date, humanise, num, pct, uiText } from "../lib/format";
const BIN = 0.01;
const COLORS = {
  direct: "#0b3d2e",
  precursor: "#5a9b62",
  other: "#b7c9a8",
  indirect: "#d3d3cb",
};
/** Heats per 0.01 tCO₂/t bin, contiguous from the lowest to highest value. */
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
    bin: `${((lo + i) * BIN).toFixed(2)} t`,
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
          label: "Counted under CBAM",
          color: "#52514e",
          dash: true,
        },
      ]}
      summary="By week. The gap between the lines is electricity and alloying metals, which CBAM does not count for castings."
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
/** Heats whose meter reading and pour log disagree get no carbon figure. */
function LeftOut({ d }: { d: CarbonPassport }) {
  const out = d.coverage.excluded_heats ?? [];
  if (!out.length) return null;
  return (
    <p className="coverage-line">
      <strong>
        {num(out.length)} {out.length === 1 ? "heat" : "heats"} left out:
      </strong>{" "}
      the meter and the pour log disagree. Check{" "}
      {out.map((h) => `${h.heat_id} (${h.grade})`).join(", ")} in the pour log.
    </p>
  );
}
/** EU default vs this worksheet's (unverified) embedded value (R2-D13). */
function DefaultBox({ d }: { d: CarbonPassport }) {
  const x = d.default_comparison;
  if (!x) return null;
  return (
    <Card
      title="For reference: the EU default value"
      sub={`CN ${x.cn_code} · ${x.jurisdiction} · ${x.year}`}
      provenance="assumption"
      className="default-box section-gap"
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
            Partial and unverified, so the gap is not a saving a buyer can
            claim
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
      <p className="small">
        {uiText(x.caveat)} Source: {uiText(x.source)}.
      </p>
    </Card>
  );
}
/** Electricity is the part UrjaLens changes, so it leads; the rest is stated as it stands. */
function PassportHero({
  d,
  before,
}: {
  d: CarbonPassport;
  before: CarbonPassport | undefined;
}) {
  const now = d.indirect_t_co2_per_t;
  const was = before?.indirect_t_co2_per_t;
  const fell = was != null && now != null && was > now;
  const cbamWas = before?.cbam_embedded_t_co2_per_t;
  const cbamSame =
    cbamWas != null && num(cbamWas, 3) === num(d.cbam_embedded_t_co2_per_t, 3);
  return (
    <div className="hero-pair">
      <div>
        <span className="eyebrow">Carbon from electricity</span>
        <div className="hero-value">
          {fell && (
            <>
              <b className="hero-was">{num(was, 3)}</b>
              <ArrowRight size={18} aria-label="to" />
            </>
          )}
          {num(now, 3)}
          <span>t CO₂/t good</span>
        </div>
        <p>
          {fell && `Down ${pct((was - now) / was)} from the baseline period. `}
          {num(d.electricity_kwh_per_t)} kWh a tonne ×{" "}
          {num(d.grid_ef_t_per_mwh, 3)} t/MWh.
        </p>
      </div>
      <div>
        <span className="eyebrow">Site fuels and pig iron</span>
        <div className="hero-value">
          {num(d.cbam_embedded_t_co2_per_t, 3)}
          <span>t CO₂/t good</span>
        </div>
        <p>
          The part CBAM counts.
          {cbamSame ? " Unchanged: saving power does not move it." : ""}
        </p>
      </div>
    </div>
  );
}
function StillNeeded() {
  return (
    <Card
      title="What we still need from the plant"
      sub="Until these arrive the worksheet runs on assumed figures"
    >
      <ul className="fact-list needs-list">
        <li>
          <strong>Charge sheets.</strong> What went into each heat, in kilograms.
          Today the mix is assumed for the grade.
        </li>
        <li>
          <strong>Supplier factors.</strong> The pig-iron maker’s own verified
          emissions. Today a published default stands in.
        </li>
        <li>
          <strong>Verified process emissions.</strong> Fuel bills, recarburiser
          and other direct sources, checked by an accredited verifier.
        </li>
        <li>
          <strong>Customs classification.</strong> A broker’s confirmation of the
          CN code for each part.
        </li>
      </ul>
    </Card>
  );
}
function ChargeMix({ d }: { d: CarbonPassport }) {
  const m = d.charge_mix;
  return (
    <Card
      title={`What goes into the furnace · ${m.grade}`}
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
  const baseline = useCarbon("baseline", product, period !== "baseline");
  return (
    <>
      <PageTitle
        title="Carbon"
        description="Carbon in each tonne of castings, set out the way an EU buyer asks for it under CBAM, the EU’s carbon border charge"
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
                  <strong>Simulated · unverified.</strong> This is not a
                  CBAM declaration. A real one needs a monitoring plan and an
                  accredited verifier.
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
                    <PassportHero
                      d={d}
                      before={period === "baseline" ? undefined : baseline.data}
                    />
                    <PassportButtons
                      period={period}
                      product={product}
                      share={d.share}
                    />
                  </div>
                  <div className="passport-breakdown">
                    <span className="breakdown-title">
                      Total footprint, t CO₂ per tonne of good castings:{" "}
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
                <LeftOut d={d} />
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
              <div className="grid-two section-gap">
                <StillNeeded />
                {d.trend?.length ? (
                  <Card
                    title="Footprint week by week"
                    sub="t CO₂ per tonne of good castings"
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
              </div>
              <div className="grid-two section-gap">
                <ChargeMix d={d} />
                <Card
                  title="Footprint heat by heat"
                  sub={`${num(d.heats.length)} heats of ${d.grade}, ${num(d.good_t, 1)} good tonnes in this period`}
                  provenance={d.provenance}
                >
                  <Plot
                    data={histogram(d.heats)}
                    x="bin"
                    unit="Heats"
                    yTickDigits={0}
                    series={[
                      { key: "heats", label: "Heats in each 0.01 t step", type: "bar" },
                    ]}
                    summary="Total footprint of each heat, electricity included. This is wider than the CBAM figure."
                  />
                </Card>
              </div>
              <DefaultBox d={d} />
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
