import { SOLAR } from "../lab/model";
import { useEffect, useRef, useState } from "react";
import { Droplets, Flame, Leaf, Sun } from "lucide-react";
import { useRenewablePlan, useRenewables } from "../api/client";
import type { FuelCase, MeltingCase, OaCo2, Renewables } from "../api/types";
import { Card, PageTitle, QueryView, StackTable } from "../components/ui";
import { Plot } from "../components/charts";
import { hour, num, pct, rs, uiText } from "../lib/format";
const jumps = [
  ["solar", "Rooftop solar"],
  ["open-access", "Open access"],
  ["green-tariff", "Green tariff"],
  ["fuel-switch", "Fuel switch"],
  ["water", "Water"],
] as const;
function JumpLinks() {
  return (
    <nav className="jump-links" aria-label="Sections on this page">
      {jumps.map(([id, label]) => (
        <a
          key={id}
          href={`#${id}`}
          onClick={(e) => {
            e.preventDefault();
            document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
function Co2Cases({ co2 }: { co2: OaCo2 }) {
  return (
    <div className="stat-list">
      <div>
        <span>
          CO₂ avoided, attributes retired for the plant
          <small>GEOA green certificate or RECs retired</small>
        </span>
        <strong>{num(co2.attributes_retired_t_yr)} t/yr</strong>
      </div>
      <div>
        <span>
          CO₂ avoided, attributes not retired
          <small>The grid factor still applies</small>
        </span>
        <strong>{num(co2.attributes_not_retired_t_yr)} t/yr</strong>
      </div>
    </div>
  );
}
/** t CO₂/yr change of a switch: an increase is shown as an increase. */
function Co2Change({ c }: { c: FuelCase }) {
  const saved = c.t_co2_saved_yr;
  if (saved == null) return <span>—</span>;
  return saved < 0 ? (
    <span className="chip critical">+{num(-saved, 1)} t CO₂/yr increase</span>
  ) : (
    <span className="chip good">−{num(saved, 1)} t CO₂/yr</span>
  );
}
function Planner({ initial }: { initial: Renewables }) {
  const [d, setData] = useState(initial);
  const [kwp, setKwp] = useState(initial.selected.kwp);
  const mutation = useRenewablePlan();
  const seq = useRef(0);
  const lastKwp = useRef(kwp);
  useEffect(() => {
    if (lastKwp.current === kwp) return;
    lastKwp.current = kwp;
    const ticket = ++seq.current;
    const id = setTimeout(
      () =>
        mutation.mutate(
          { kwp },
          {
            onSuccess: (r) => {
              if (ticket === seq.current) setData(r);
            },
          },
        ),
      450,
    );
    return () => clearTimeout(id);
  }, [kwp]);
  const f = {
    ...d.fuel_switch.cupola_vs_induction,
    ...d.fuel_switch.melting,
  } as Partial<MeltingCase>;
  const l = d.fuel_switch.ladle_preheat;
  const s = d.selected;
  const oa = d.open_access;
  const after = d.open_access_after_rooftop;
  const gt = d.green_tariff;
  const synergy = d.schedule_with_solar.saving_rs_day_extra;
  const networkNote = d.solar.assumptions.find((a) => /network charge/i.test(a));
  return (
    <>
      <JumpLinks />
      <div className="grid-solar section-gap">
        <Card
          id="solar"
          title="Rooftop solar sized around production"
          sub="Move the slider to size the system"
          provenance={d.solar.provenance}
          action={<Sun size={19} />}
        >
          <div className="grid-two solar-grid">
            <Plot
              data={d.solar.rows.map((r) => ({
                kwp: r.kwp,
                payback_yr: r.payback_yr,
                npv_lakh: r.npv_rs == null ? null : r.npv_rs / 1e5,
              }))}
              x="kwp"
              xType="number"
              unit="NPV · ₹ lakh"
              rightUnit="Payback · yr"
              series={[
                { key: "npv_lakh", label: "NPV" },
                { key: "payback_yr", label: "Simple payback", axis: "right", color: "#6d7269" },
              ]}
              markers={[
                {
                  value: d.solar.recommended_kwp,
                  label: `Recommended ${num(d.solar.recommended_kwp)} kWp`,
                  anchor: "end",
                },
              ]}
              height={360}
              summary={`Across: system size in kWp, up to the assumed roof limit of ${num(d.solar.roof_limit_kwp)} kWp. NPV is the lifetime saving in today’s money, less the cost.`}
            />
            <div className="solar-selector">
              <span className="eyebrow">Your system</span>
              <label htmlFor="solar-size">
                <strong>
                  {num(kwp)} <span>kWp</span>
                </strong>
                {s.label && kwp === s.kwp && (
                  <span className="chip neutral size-label">{s.label}</span>
                )}
                <input
                  id="solar-size"
                  type="range"
                  min="0"
                  max={d.solar.roof_limit_kwp}
                  step="50"
                  value={kwp}
                  onChange={(e) => setKwp(Number(e.target.value))}
                />
              </label>
              <div className="stat-list">
                <div>
                  <span>Used on site</span>
                  <strong>{pct(s.self_share)}</strong>
                </div>
                <div>
                  <span>Simple payback</span>
                  <strong>{num(s.payback_yr, 1)} years</strong>
                </div>
                <div>
                  <span>Annual energy-cost saving</span>
                  <strong>{rs(s.saving_rs_yr)}</strong>
                </div>
                {s.zero_export && (
                  <div>
                    <span>
                      If export earns nothing
                      <small>Spare solar is switched off</small>
                    </span>
                    <strong className="stat-pair">
                      {rs(s.zero_export.saving_rs_yr)}/yr
                      <small>payback {num(s.zero_export.payback_yr, 1)} years</small>
                    </strong>
                  </div>
                )}
                <div>
                  <span>CO₂ avoided</span>
                  <strong>{num(s.t_co2_yr, 1)} t/year</strong>
                </div>
              </div>
              {mutation.isPending && <p role="status">Updating solar plan…</p>}
              {mutation.isError && (
                <p role="alert" className="inline-error">
                  Plan update failed. Showing the last result. {mutation.error.message}
                </p>
              )}
            </div>
          </div>
          {networkNote && <div className="info-note">{uiText(networkNote)}</div>}
          <p className="small">
            The yearly plant has no rooftop solar today, and the assumed roof holds at
            most {num(d.solar.roof_limit_kwp)} kWp, so this is a new system, not an
            addition. The Factory lab is a separate, simpler shift model that already
            has {num(SOLAR.kwp)} kWp; the two are never added.
          </p>
          <details>
            <summary>Solar assumptions</summary>
            <ul>
              {d.solar.assumptions.map((a) => (
                <li key={a}>{uiText(a)}</li>
              ))}
            </ul>
          </details>
        </Card>
        <Card title="Would moving heats to midday help?" provenance={d.provenance}>
          <div className="hero-value">
            {rs(synergy ?? 0, false)}
            <span>/day extra</span>
          </div>
          <p className="small">
            {uiText(
              d.schedule_with_solar.note ??
                "Additional scheduling value when melting follows solar generation.",
            )}
          </p>
          <Plot
            data={d.day_profile.map((p) => ({ ...p, hour: hour(p.ts) }))}
            x="hour"
            xType="number"
            xDomain={[0, 24]}
            unit="kW"
            height={330}
            series={[
              { key: "load_kw", label: "Plant load", step: true, color: "#6d7269" },
              { key: "pv_kw", label: "PV generation", type: "area", color: "#b67c05" },
            ]}
            summary="A typical production day. Solar offsets what the plant draws at that moment; the rest is exported."
          />
        </Card>
      </div>
      <Card
        id="open-access"
        title="Buying green power from outside: the price to beat"
        sub="Green Energy Open Access. No saving is claimed without a generator’s quote."
        provenance={oa.provenance}
        className="section-gap"
        action={<Leaf size={18} />}
      >
        <span className={`chip ${oa.eligible ? "good" : "warning"}`}>
          {oa.eligible ? "Eligible for screening" : "Eligibility needs review"}
        </span>
        <div className="oa-grid">
          <div>
            <span className="eyebrow">Break-even generator tariff</span>
            <div className="hero-value">
              {rs(oa.break_even_generator_rs_per_kwh, false, 2)}
              <span>/kWh</span>
            </div>
            <p className="small">
              {rs(oa.break_even_generator_with_as_rs_per_kwh, false, 2)}/kWh if
              the additional surcharge applies. Avoided grid rate{" "}
              {rs(oa.grid_rs_per_kwh, false, 2)}/kWh ({uiText(oa.avoided_rate_basis)}) −
              wheeling {rs(oa.wheeling_rs_per_kwh, false, 2)} − CSS{" "}
              {rs(oa.css_rs_per_kwh, false, 2)}, before losses.
            </p>
            <p className="small">{uiText(oa.break_even_note)}</p>
          </div>
          <div>
            <StackTable className="charges-table compact-stack">
              <thead>
                <tr>
                  <th>Charge</th>
                  <th>₹/kWh</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {oa.charges.map((c) => (
                  <tr key={c.name}>
                    <td data-label="Charge">{c.name}</td>
                    <td data-label="₹/kWh">
                      {c.rs_per_kwh == null ? "—" : num(c.rs_per_kwh, 2)}
                    </td>
                    <td data-label="Source" className="wrap-cell">
                      {uiText(c.source)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </div>
        </div>
        <div className="grid-two section-gap">
          <section>
            <h3 className="sub-heading">Without rooftop solar</h3>
            <p className="small">
              Covers {num(oa.covered_kwh_yr)} kWh/yr ({pct(oa.coverage_share, 0)}
              ) in {num(oa.supply_hours[0])}:00–{num(oa.supply_hours[1])}:00.{" "}
              {uiText(oa.residual_note)}
            </p>
            <Co2Cases co2={oa.co2} />
          </section>
          {after && (
            <section>
              <h3 className="sub-heading">
                After {num(after.rooftop_kwp)} kWp rooftop (residual load)
              </h3>
              <p className="small">
                Covers {num(after.covered_kwh_yr)} kWh/yr (
                {pct(after.coverage_share, 0)}). Break-even{" "}
                {rs(after.break_even_generator_rs_per_kwh, false, 2)}/kWh (
                {rs(after.break_even_generator_with_as_rs_per_kwh, false, 2)} with
                the additional surcharge). {uiText(after.residual_note)}
              </p>
              <Co2Cases co2={after.co2} />
            </section>
          )}
        </div>
        <div className="info-note">{uiText(oa.green_attributes_note)}</div>
        <details>
          <summary>Open-access assumptions ({oa.assumptions.length + 1})</summary>
          <ul>
            <li>{uiText(d.full_green_supply_note)}</li>
            {oa.assumptions.map((a) => (
              <li key={a}>{uiText(a)}</li>
            ))}
          </ul>
        </details>
      </Card>
      <div className="grid-two section-gap">
        {gt && (
          <Card
            id="green-tariff"
            title="Paying the utility for green power"
            sub="TNPDCL green tariff. Not in any saving above."
            provenance="modelled"
          >
            <div className="stat-list">
              <div>
                <span>Premium<small>{uiText(gt.source)}</small></span>
                <strong>
                  +{pct(gt.premium_share, 0)} · {rs(gt.extra_rs_per_kwh, false, 2)}/kWh
                </strong>
              </div>
              <div>
                <span>Cost per tonne CO₂ (market-based)</span>
                <strong>{rs(gt.rs_per_t_co2, false)}/t</strong>
              </div>
              <div>
                <span>
                  Whole load, per year
                  <small>{num(gt.annual_kwh)} kWh</small>
                </span>
                <strong className="stat-pair">
                  {rs(gt.annual_extra_rs)}
                  <small>{num(gt.annual_t_co2_market_based)} t CO₂ market-based</small>
                </strong>
              </div>
            </div>
            <p className="small">{uiText(gt.scope)}</p>
          </Card>
        )}
        <Card
          id="water"
          title="Water saved by stopping the cooling pumps on time"
          provenance={d.water.provenance}
          action={<Droplets size={18} />}
        >
          <div className="hero-value">
            {num(d.water.water_m3_yr)}
            <span>m³/year</span>
          </div>
          <p>
            It also avoids {num(d.water.cooling_kwh_saved_yr)} kWh a year. The
            furnace maker’s coil-cooling time is kept.
          </p>
          <details>
            <summary>Water assumptions ({d.water.assumptions.length})</summary>
            <ul>
              {d.water.assumptions.map((a) => (
                <li key={a}>{uiText(a)}</li>
              ))}
            </ul>
          </details>
        </Card>
      </div>
      <Card
        id="fuel-switch"
        title="Going electric only helps on cleaner power"
        sub="Fuel switching, operating emissions only"
        provenance={d.fuel_switch.provenance}
        className="section-gap"
        action={<Flame size={18} />}
      >
        <div className="grid-two fuel-grid">
          <section>
            <h3>Ladle preheat: LPG → electric</h3>
            <p className="unit-note">t CO₂ per year · change against LPG today</p>
            <div className="stat-list">
              <div>
                <span>LPG today</span>
                <strong>{num(l.lpg_t_co2_yr, 1)}</strong>
              </div>
              <div>
                <span>
                  Electric · current grid
                  <small><Co2Change c={l.grid} /></small>
                </span>
                <strong>{num(l.grid.t_co2_yr, 1)}</strong>
              </div>
              <div>
                <span>
                  Electric · solar mix
                  <small><Co2Change c={l.solar_mix} /></small>
                </span>
                <strong>{num(l.solar_mix.t_co2_yr, 1)}</strong>
              </div>
              <div>
                <span>
                  Electric · green OA
                  <small>
                    <Co2Change c={l.green_open_access} />{" "}
                    {l.green_open_access.label ? uiText(l.green_open_access.label) : ""}
                  </small>
                </span>
                <strong>{num(l.green_open_access.t_co2_yr, 1)}</strong>
              </div>
            </div>
            <p className="small">
              On today’s grid, electric preheat saves {rs(l.grid.saving_rs_yr)}/yr
              but raises CO₂; it cuts CO₂ only with retired green attributes.
            </p>
          </section>
          <section>
            <h3>Melting: cupola vs induction</h3>
            <p className="unit-note">t CO₂ per t liquid metal</p>
            <Plot
              data={[
                { source: "Grid", cupola: f.cupola_t_co2_per_t ?? null, induction: f.induction_grid_t_co2_per_t ?? null },
                { source: "Grid + solar", cupola: f.cupola_t_co2_per_t ?? null, induction: f.induction_solar_mix_t_co2_per_t ?? null },
                { source: "Green OA", cupola: f.cupola_t_co2_per_t ?? null, induction: f.induction_green_t_co2_per_t ?? null },
              ]}
              x="source"
              unit="t CO₂/t liquid"
              height={220}
              series={[
                { key: "cupola", label: "Cupola", color: "#6d7269", type: "bar" },
                { key: "induction", label: "Induction", type: "bar" },
              ]}
              summary="A cupola burns coke; an induction furnace runs on electricity."
            />
          </section>
        </div>
        <div className="info-note fuel-verdict">
          <span>
            {uiText(f.verdict)} Break-even grid EF: {num(f.break_even_grid_ef, 3)}{" "}
            {f.break_even_grid_ef_unit}.{" "}
            {f.break_even_coke_note ? uiText(f.break_even_coke_note) : ""}
          </span>
        </div>
        <details>
          <summary>
            Fuel-switching assumptions ({d.fuel_switch.assumptions.length})
          </summary>
          <ul>
            {d.fuel_switch.assumptions.map((a) => (
              <li key={a}>{uiText(a)}</li>
            ))}
          </ul>
        </details>
      </Card>
    </>
  );
}
export default function Decarbonise() {
  const q = useRenewables();
  return (
    <>
      <PageTitle
        title="Decarbonise"
        description="Which clean-energy steps pay back at this plant, and which would raise its carbon today"
        provenance="modelled"
      />
      <QueryView query={q}>{(d) => <Planner initial={d} />}</QueryView>
    </>
  );
}
