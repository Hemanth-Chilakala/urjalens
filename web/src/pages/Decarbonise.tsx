import { useEffect, useRef, useState } from "react";
import { Leaf, Sun, Droplets } from "lucide-react";
import { useRenewablePlan, useRenewables } from "../api/client";
import type { MeltingCase, Renewables } from "../api/types";
import { Card, PageTitle, QueryView, StackTable } from "../components/ui";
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
  // `melting` (contract) overrides the older `cupola_vs_induction` fields.
  const f = {
    ...d.fuel_switch.cupola_vs_induction,
    ...d.fuel_switch.melting,
  } as Partial<MeltingCase>;
  const l = d.fuel_switch.ladle_preheat;
  const s = d.selected;
  const oa = d.open_access;
  const synergy = d.schedule_with_solar.saving_rs_day_extra;
  const coke = f.break_even_coke_ratio;
  return (
    <>
      <Card
        id="solar-planner"
        title="Size solar around your production"
        sub="Maximise NPV within the assumed rooftop area."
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
            summary={`Installed capacity in kWp, tested up to the assumed ${num(d.solar.roof_limit_kwp)} kWp roof limit. NPV and simple payback reflect the configured yield, self-use, export value and capital cost.`}
          />
          <div className="solar-selector">
            <span className="eyebrow">Your selected system</span>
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
                <span>Self-consumption</span>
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
                    Zero-export sensitivity
                    <small>Exported energy curtailed, earns nothing</small>
                  </span>
                  <strong className="stat-pair">
                    {rs(s.zero_export.saving_rs_yr)}/yr
                    <small>
                      payback {num(s.zero_export.payback_yr, 1)} years
                    </small>
                  </strong>
                </div>
              )}
              <div>
                <span>Annual generation</span>
                <strong>{num(s.gen_kwh)} kWh</strong>
              </div>
              <div>
                <span>CO₂ avoided</span>
                <strong>{num(s.t_co2_yr, 1)} t/year</strong>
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
          {synergy ? (
            <>
              <div className="hero-value">
                {rs(synergy, false)}
                <span>/day extra</span>
              </div>
              <p>
                Additional scheduling value when melting follows available
                solar generation.
              </p>
            </>
          ) : (
            <p className="synergy-none">
              No extra scheduling value at this size.
            </p>
          )}
          <div className="info-note">
            {d.schedule_with_solar.note ??
              "Evaluate this with the energy model. Do not add it to the full solar saving without checking overlap."}
          </div>
        </Card>
      </div>
      <div className="grid-two section-gap">
        <Card
          title="Green Energy Open Access · screening"
          provenance={oa.provenance}
          action={<Leaf size={18} />}
        >
          <span className={`chip ${oa.eligible ? "good" : "warning"}`}>
            {oa.eligible ? "Eligible for screening" : "Eligibility needs review"}
          </span>
          <div className="stat-list">
            {oa.coverage_share != null && (
              <div>
                <span>
                  Load solar OA can cover
                  <small>Daytime hours only</small>
                </span>
                <strong>{pct(oa.coverage_share, 0)}</strong>
              </div>
            )}
            <div>
              <span>Grid energy</span>
              <strong>{rs(oa.grid_rs_per_kwh, false, 2)}/kWh</strong>
            </div>
            <div>
              <span>Landed price</span>
              <strong>
                {oa.landed_rs_per_kwh == null || oa.landed_rs_per_kwh_note
                  ? oa.landed_rs_per_kwh_note
                    ? `${oa.landed_rs_per_kwh_note[0].toUpperCase()}${oa.landed_rs_per_kwh_note.slice(1)}`
                    : "Quote needed"
                  : `${rs(oa.landed_rs_per_kwh, false, 2)}/kWh`}
              </strong>
            </div>
            {oa.annual_saving_rs != null && (
              <div>
                <span>Indicative annual saving</span>
                <strong>{rs(oa.annual_saving_rs)}</strong>
              </div>
            )}
          </div>
          {oa.charges?.length ? (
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
                      {c.rs_per_kwh == null ? "Quote" : num(c.rs_per_kwh, 2)}
                    </td>
                    <td data-label="Source" className="wrap-cell">
                      {c.source}
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          ) : null}
          {oa.green_attributes_note && (
            <div className="info-note">{oa.green_attributes_note}</div>
          )}
          {oa.assumptions.map((a) => (
            <p className="small" key={a}>
              {a}
            </p>
          ))}
        </Card>
        <Card
          title="Water saved by a correct cooling after-run"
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
            kWh/year. The furnace OEM’s coil-cooling requirement is kept.
          </p>
        </Card>
      </div>
      <Card
        title="Fuel switching: check the electricity source"
        sub="Operating emissions only"
        provenance={d.fuel_switch.provenance}
        className="section-gap"
      >
        <div className="grid-two fuel-grid">
          <section>
            <h3>Ladle preheat: LPG → electric</h3>
            <p className="unit-note">Declared unit: t CO₂ per year</p>
            <div className="stat-list">
              <div>
                <span>LPG today</span>
                <strong>{num(l.lpg_t_co2_yr, 1)}</strong>
              </div>
              <div>
                <span>Electric · current grid</span>
                <strong>{num(l.grid.t_co2_yr, 1)}</strong>
              </div>
              <div>
                <span>Electric · solar mix</span>
                <strong>{num(l.solar_mix.t_co2_yr, 1)}</strong>
              </div>
              <div>
                <span>Electric · green OA</span>
                <strong>{num(l.green_open_access.t_co2_yr, 1)}</strong>
              </div>
            </div>
          </section>
          <section>
            <h3>Melting: cupola vs induction</h3>
            <p className="unit-note">Declared unit: t CO₂ per t liquid metal</p>
            <Plot
              data={[
                {
                  source: "Grid",
                  cupola: f.cupola_t_co2_per_t ?? null,
                  induction: f.induction_grid_t_co2_per_t ?? null,
                },
                {
                  source: "Grid + solar",
                  cupola: f.cupola_t_co2_per_t ?? null,
                  induction: f.induction_solar_mix_t_co2_per_t ?? null,
                },
                {
                  source: "Green OA",
                  cupola: f.cupola_t_co2_per_t ?? null,
                  induction: f.induction_green_t_co2_per_t ?? null,
                },
              ]}
              x="source"
              unit="t CO₂/t liquid"
              height={220}
              series={[
                { key: "cupola", label: "Cupola", color: "#898781", type: "bar" },
                { key: "induction", label: "Induction", type: "bar" },
              ]}
              summary="Operating emissions per liquid tonne for cupola vs induction. Capital, precursor and yield differences are excluded."
            />
          </section>
        </div>
        <div className="info-note fuel-verdict">
          <span>
            {f.verdict} Break-even grid EF: {num(f.break_even_grid_ef, 3)}{" "}
            {f.break_even_grid_ef_unit}.
            {coke != null && (
              <>
                {" "}
                Break-even coke ratio: <strong>{num(coke, 3)}</strong>{" "}
                {f.break_even_coke_ratio_unit ?? "t coke/t liquid metal"}. A
                cupola using more coke than this emits more than induction on
                today’s grid.
              </>
            )}
          </span>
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
        description="Rooftop solar, green open access, fuel switching and cooling-water options, screened for this plant"
        provenance="modelled"
      />
      <QueryView query={q}>{(d) => <Planner initial={d} />}</QueryView>
    </>
  );
}
