import { Link } from "react-router-dom";
import { useImpact, useOverview } from "../api/client";
import { num, pct, rs } from "../lib/format";
/** The one figure of each kind that every owner page quotes, from the API. */
export function Quoted() {
  const d = useOverview().data;
  const i = useImpact().data;
  if (!d || !i) return null;
  const pair = d.sec_comparison?.primary;
  const after = pair ? pair.value : d.kpis.find((k) => k.id === "sec")?.value;
  const before = pair?.baseline_value ?? d.lead_heat?.baseline_site_sec_kwh_per_t_good;
  const cut = before && after != null ? 1 - after / before : null;
  const m = i.monte_carlo;
  return (
    <p className="owner-line quoted">
      The main figures we quote:{" "}
      {cut != null && (
        <>
          {pct(cut)} less electricity per good tonne
          {pair ? `, on ${num(pair.days)} counted production days after the fixes against ${num(pair.baseline_days)} before` : ""}
          ; then, from the yearly model,{" "}
        </>
      )}
      {rs(m.bill_saved_rs.p50)} a year before the software fee,{" "}
      {num(m.payback_months_all_capex.p50, 1)} months to earn back{" "}
      {rs(i.capex.payback_basis.all_in_rs)} after it, and {num(m.t_co2_saved.p50)} t CO₂
      a year. See <Link to="/impact">Impact</Link>. This page checks the saving day by
      day.
    </p>
  );
}
