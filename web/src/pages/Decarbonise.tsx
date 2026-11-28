import { useEffect, useRef, useState } from "react";
import { Leaf, Sun, Droplets } from "lucide-react";
import { useRenewablePlan, useRenewables } from "../api/client";
import type { Renewables } from "../api/types";
import { Card, PageTitle, QueryView } from "../components/ui";
import { Plot } from "../components/charts";
import { hour, num, pct, rs } from "../lib/format";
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
  const f = d.fuel_switch.cupola_vs_induction;
  const l = d.fuel_switch.ladle_preheat;
  return (
    <>
      <Card
        id="solar-planner"
        title="Size solar around your production"
        sub="Maximise NPV within available rooftop area."
        provenance={d.solar.provenance}
        action={<Sun size={19} />}
      >
        <div className="grid-two">
          <Plot
            data={d.solar.rows.map((r) => ({
              ...r,
              npv_lakh: r.npv_rs == null ? null : r.npv_rs / 1e5,
            }))}
            x="kwp"
            xType="number"
            unit="NPV · ₹ lakh"
            rightUnit="Payback · yr"
            series={[
              { key: "npv_lakh", label: "25-year NPV" },
              {
                key: "payback_yr",
                label: "Simple payback",
                axis: "right",
                color: "#898781",
              },
            ]}
            markers={[
              {
                value: d.solar.recommended_kwp,
                label: `Recommended ${num(d.solar.recommended_kwp)} kWp`,
              },
            ]}
            summary="Installed capacity in kWp. NPV and simple payback reflect the configured yield, self-use, export tariff and capital costs."
          />
          <div className="solar-selector">
            <span className="eyebrow">Your selected system</span>
            <label htmlFor="solar-size">
              <strong>
                {num(kwp)} <span>kWp</span>
              </strong>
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
                <span>Annual generation</span>
                <strong>{num(d.selected.gen_kwh)} kWh</strong>
              </div>
              <div>
                <span>Self-consumption</span>
                <strong>{pct(d.selected.self_share)}</strong>
              </div>
              <div>
                <span>Annual energy-cost saving</span>
                <strong>{rs(d.selected.saving_rs_yr)}</strong>
              </div>
              <div>
                <span>Simple payback</span>
                <strong>{num(d.selected.payback_yr, 1)} years</strong>
              </div>
              <div>
                <span>CO₂ avoided</span>
                <strong>{num(d.selected.t_co2_yr, 1)} t/year</strong>
              </div>
            </div>
            {mutation.isPending && <p role="status">Updating solar plan…</p>}
            {mutation.isError && (
              <p role="alert" className="inline-error">
                Plan update failed. Showing the last result.{" "}
                {mutation.error.message}
              </p>
            )}
          </div>
        </div>
        <details>
          <summary>Solar assumptions</summary>
          <ul>
            {d.solar.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
      </Card>
      <div className="grid-two section-gap">
        <Card title="A typical production day" provenance={d.provenance}>
          <Plot
            data={d.day_profile.map((p) => ({ ...p, hour: hour(p.ts) }))}
            x="hour"
            xType="number"
            xDomain={[0, 24]}
            unit="kW"
            series={[
              {
                key: "load_kw",
                label: "Plant load",
                step: true,
                color: "#898781",
              },
              {
                key: "pv_kw",
                label: "PV generation",
                type: "area",
                color: "#b67c05",
              },
            ]}
            summary="15-minute production-day profile. PV offsets coincident plant demand; generation beyond demand is exported."
          />
        </Card>
        <Card
          title="Make solar and melting work together"
          provenance={d.provenance}
        >
          <div className="hero-value">
            {rs(d.schedule_with_solar.saving_rs_day_extra, false)}
            <span>/day extra</span>
          </div>
          <p>
            Additional scheduling value when melting follows available solar
            generation.
          </p>
          <div className="info-note">
            {d.schedule_with_solar.note ??
              "Evaluate this with the energy model. Do not add it to the full solar saving without checking overlap."}
          </div>
        </Card>
      </div>
      <div className="grid-two section-gap">
        <Card
          title="Green Energy Open Access"
          provenance={d.open_access.provenance}
          action={<Leaf size={18} />}
        >
          <span
            className={`chip ${d.open_access.eligible ? "good" : "warning"}`}
          >
            {d.open_access.eligible
              ? "Eligible for screening"
              : "Eligibility needs review"}
          </span>
          <div className="stat-list">
            <div>
              <span>Grid energy</span>
              <strong>{rs(d.open_access.grid_rs_per_kwh, false, 2)}/kWh</strong>
            </div>
            <div>
              <span>Green OA landed energy</span>
              <strong>
                {rs(d.open_access.landed_rs_per_kwh, false, 2)}/kWh
              </strong>
            </div>
            <div>
              <span>Potential annual saving</span>
              <strong>{rs(d.open_access.annual_saving_rs)}</strong>
            </div>
          </div>
          {d.open_access.assumptions.map((a) => (
            <p className="small" key={a}>
              {a}
            </p>
          ))}
        </Card>
        <Card
          title="Water saved by safe interlocking"
          provenance={d.water.provenance}
          action={<Droplets size={18} />}
        >
          <div className="hero-value">
            {num(d.water.water_m3_yr)}
            <span>m³/year</span>
          </div>
          {d.water.assumptions.map((a) => (
            <p key={a}>{a}</p>
          ))}
          <p className="small">
            Avoided cooling energy: {num(d.water.cooling_kwh_saved_yr)}{" "}
            kWh/year. Safe furnace-coil after-run is retained.
          </p>
        </Card>
      </div>
      <Card
        title="Fuel switching: check the electricity source"
        provenance={d.fuel_switch.provenance}
        className="section-gap"
      >
        <div className="grid-two">
          <div>
            <h3>LPG ladle preheat → electric</h3>
            <div className="stat-list">
              <div>
                <span>LPG operating emissions</span>
                <strong>{num(l.lpg_t_co2_yr, 1)} t CO₂/year</strong>
              </div>
              <div>
                <span>Electric · current grid</span>
                <strong>{num(l.grid.t_co2_yr, 1)} t CO₂/year</strong>
              </div>
              <div>
                <span>Electric · solar mix</span>
                <strong>{num(l.solar_mix.t_co2_yr, 1)} t CO₂/year</strong>
              </div>
              <div>
                <span>Electric · green OA</span>
                <strong>
                  {num(l.green_open_access.t_co2_yr, 1)} t CO₂/year
                </strong>
              </div>
            </div>
          </div>
          <Plot
            data={[
              {
                source: "Grid",
                cupola: f.cupola_t_co2_per_t,
                induction: f.induction_grid_t_co2_per_t,
              },
              {
                source: "Grid + solar",
                cupola: f.cupola_t_co2_per_t,
                induction: f.induction_solar_mix_t_co2_per_t,
              },
              {
                source: "Green OA",
                cupola: f.cupola_t_co2_per_t,
                induction: f.induction_green_t_co2_per_t,
              },
            ]}
            x="source"
            unit="t CO₂/t liquid"
            series={[
              { key: "cupola", label: "Cupola", color: "#898781", type: "bar" },
              { key: "induction", label: "Induction", type: "bar" },
            ]}
            summary="Operating emissions per liquid tonne for cupola vs induction. Capital, precursor and yield differences are excluded."
          />
        </div>
        <div className="info-note">
          {f.verdict} Break-even grid EF: {num(f.break_even_grid_ef, 3)}{" "}
          {f.break_even_grid_ef_unit}.
        </div>
        {d.fuel_switch.assumptions.map((a) => (
          <p className="small" key={a}>
            {a}
          </p>
        ))}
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
        description="Rooftop solar, green open access, fuel switching and cooling-water options for this plant"
        provenance="modelled"
      />
      <QueryView query={q}>{(d) => <Planner initial={d} />}</QueryView>
    </>
  );
}
