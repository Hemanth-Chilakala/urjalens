import { Link } from "react-router-dom";
import { ArrowRight, Mail } from "lucide-react";
import type { Impact } from "../api/types";
import { num, rs } from "../lib/format";
import { CONTACT, STUDY_RS } from "./ownerFacts";
/** "How a foundry starts": the cheapest step first, the full case after it. */
export function OwnerStart({ i }: { i?: Impact }) {
  const starter = i?.capex.kits.starter;
  const full = i?.capex.kits.full;
  const year = i?.payback_scenarios?.saas_rs_per_year;
  const fee = year == null ? i?.commercials.pro.run_rate.saas_rs_month : year / 12;
  const mid = i?.monte_carlo;
  return (
    <section className="owner-start" aria-labelledby="owner-start-title">
      <div className="owner-start-head">
        <h2 id="owner-start-title">How a foundry starts</h2>
        <p>Small steps. You can stop after any of them.</p>
      </div>
      <ol className="owner-steps">
        <li>
          <strong>
            Study of your own meter file <b>{rs(STUDY_RS, false)}</b>
          </strong>
          <p>
            We study your HT meter file, bill and heat log: about 3.5 working days of our time,
            over two to three weeks. No hardware. You can stop there.
          </p>
        </li>
        <li>
          <strong>
            Starter kit{starter && <b>about {rs(starter.installed_planning_rs)}</b>} installed
          </strong>
          <p>
            Then {fee != null ? rs(fee, false) : "a fee"} a month for the software. Meters on
            the main supply and the furnace.
          </p>
        </li>
        <li>
          <strong>Repairs only where waste is found</strong>
          <p>Each one priced against the waste the meters show.</p>
        </li>
      </ol>
      {i && (
        <p className="owner-full">
          Everything at once is {rs(i.capex.payback_basis.all_in_rs)}: the Full kit{" "}
          {rs(full?.installed_planning_rs)}, repairs {rs(i.capex.savings_bundle_rs)} and possible
          compliance work {rs(i.capex.compliance_rs)}. In the middle estimate it saves{" "}
          {rs(mid?.bill_saved_rs.p50)} a year before the software fee, and earns everything back
          in {num(mid?.payback_months_all_capex.p50, 1)} months after it.
        </p>
      )}
      <div className="owner-next">
        <p>
          <strong>Next step:</strong> ask your electricity company or your integrator for the 15
          or 30 minute load survey of your HT meter, with the bill and the heat log of the same
          month. If you cannot get it, ask us how to log it.
        </p>
        <div className="owner-next-actions">
          <Link className="button primary" to="/xray">
            Open Energy X-Ray
            <ArrowRight size={15} />
          </Link>
          <a className="button" href={`mailto:${CONTACT}`}>
            <Mail size={15} />
            {CONTACT}
          </a>
        </div>
        <p className="owner-adds">
          Energy X-Ray is a separate free check: it reads the file in your own browser and the
          file stays there. The paid study is different: with your written permission we take
          the file, visit the site, check the data, match it against your bill and heat log,
          and go through what to do with you.
        </p>
      </div>
    </section>
  );
}
