import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Play } from "lucide-react";
import { useImpact, useOverview } from "../api/client";
import type { Impact, Overview as OverviewData } from "../api/types";
import { ErrorCard } from "../components/ui";
import { num, pct, rs } from "../lib/format";
import { HoldTrace, TraceSkeleton } from "../shell/HoldTrace";
import { offerPath } from "../shell/path";
// Charts are the largest download; the opening view does not wait for them.
const loadToday = () => import("../shell/TodayPlant");
const TodayPlant = lazy(loadToday);
/** True once a request has been pending long enough to need an explanation. */
function useSlow(pending: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) return setSlow(false);
    const id = setTimeout(() => setSlow(true), 2500);
    return () => clearTimeout(id);
  }, [pending]);
  return slow;
}
function Proof({
  value,
  unit,
  to,
  link,
  children,
  loading,
}: {
  value: ReactNode;
  unit: string;
  to: string;
  link: string;
  children: ReactNode;
  loading: boolean;
}) {
  return (
    <li>
      {loading ? (
        <>
          <div className="skeleton proof-value-space" />
          <div className="skeleton proof-text-space" />
        </>
      ) : (
        <>
          <p className="proof-value">
            {value} <span>{unit}</span>
          </p>
          <p>{children}</p>
        </>
      )}
      <Link to={to}>
        {link}
        <ArrowRight size={14} />
      </Link>
    </li>
  );
}
function Proofs({ d, i }: { d?: OverviewData; i?: Impact }) {
  const sec = d?.kpis.find((k) => k.id === "sec");
  // The API's own like-for-like pair when it sends one; the older fields otherwise.
  const pair = d?.sec_comparison?.primary;
  const after = pair ? pair.value : sec?.value;
  const before =
    pair?.baseline_value ?? d?.lead_heat?.baseline_site_sec_kwh_per_t_good;
  const cut = before && after != null ? 1 - after / before : null;
  const half = i?.payback_scenarios?.cases.find(
    (c) => c.key === "half_gross_saving",
  );
  // The middle of the simulated years, not the case where every fix is kept up.
  const mid = i?.monte_carlo;
  return (
    <section className="proofs" aria-labelledby="proofs-title">
      <div className="proofs-head">
        <h2 id="proofs-title">What stopping the waste is worth</h2>
        <p>
          Energy per tonne is from the simulated plant. The yearly figures are
          modelled on the Tamil Nadu tariff.
        </p>
      </div>
      <ul>
        <Proof
          loading={!d}
          value={
            <>
              {before != null && (
                <>
                  <s aria-label={`from ${num(before)}`}>{num(before)}</s>
                  <ArrowRight size={18} aria-label="to" />
                </>
              )}
              {num(after)}
            </>
          }
          unit="kWh per tonne"
          to="/savings"
          link="How it is measured"
        >
          Electricity for each tonne of good castings
          {cut != null ? `, ${pct(cut)} less than before UrjaLens` : ""}
          {pair ? `, on ${num(pair.days)} days with every heat weighed.` : "."}
        </Proof>
        <Proof
          loading={!i}
          value={rs(mid?.bill_saved_rs.p50)}
          unit="a year"
          to="/impact"
          link="Where it comes from"
        >
          {pct(mid?.bill_saved_pct.p50)} off the electricity bill. Middle of{" "}
          {num(mid?.draws)} model runs; 8 in 10 fall between{" "}
          {rs(mid?.bill_saved_rs.p10)} and {rs(mid?.bill_saved_rs.p90)}.
        </Proof>
        <Proof
          loading={!i}
          value={num(mid?.payback_months_all_capex.p50, 1)}
          unit="months"
          to="/impact"
          link="What it costs"
        >
          To earn back the full {rs(i?.capex.payback_basis.all_in_rs)}: meters,
          repairs and compliance equipment.
          {half &&
            ` If only half the full saving arrives, ${num(half.payback_months_all_in, 1)} months.`}
        </Proof>
        <Proof
          loading={!i}
          value={num(mid?.t_co2_saved.p50)}
          unit={"t CO₂ a year"}
          to="/carbon"
          link="Carbon per casting"
        >
          Avoided by using {num(mid?.kwh_saved.p50)} fewer units of grid
          electricity.
        </Proof>
      </ul>
    </section>
  );
}
export default function Overview() {
  const q = useOverview();
  const impact = useImpact();
  const slow = useSlow(q.isPending);
  useEffect(() => void loadToday(), []);
  const lead = q.data?.lead_heat;
  return (
    <>
      <section className="hero">
        <div className="hero-story">
          <h1>
            Iron waits. <em>Money burns.</em> Nobody sees it until the bill.
          </h1>
          <p>
            UrjaLens warns the shift supervisor before the melt starts, on their
            phone, in Tamil or English. It counts a saving only if the foundry
            still pours the same good metal.
          </p>
          <div className="hero-actions">
            <Link className="cta" to="/lab" onClick={offerPath}>
              Run the shift yourself
              <ArrowRight size={18} />
            </Link>
            <a className="cta quiet" href="/demo.html">
              <Play size={16} />
              Watch the film
            </a>
          </div>
          <p className="hero-honest">
            This foundry is simulated. The meter import and the savings method
            are also tested on public readings from real factories, including
            where they miss. <Link to="/evidence">See the evidence</Link>
          </p>
        </div>
        {q.isError ? (
          <div className="hold-trace">
            <ErrorCard error={q.error} retry={() => void q.refetch()} />
          </div>
        ) : !q.data ? (
          <TraceSkeleton slow={slow} />
        ) : lead ? (
          <HoldTrace h={lead} />
        ) : (
          <div className="hold-trace hold-none">
            <strong>No long furnace wait today</strong>
            <p>
              {q.data.heats_today.done} of {q.data.heats_today.planned} heats
              are done. Run a delay in Factory lab to see one.
            </p>
          </div>
        )}
      </section>
      <Proofs d={q.data} i={impact.data} />
      {impact.isError && (
        <p className="inline-error" role="alert">
          The yearly figures did not load.{" "}
          <button onClick={() => void impact.refetch()}>Try again</button>
        </p>
      )}
      {!q.isError && (
        <Suspense fallback={<TodaySkeleton />}>
          {q.data ? <TodayPlant d={q.data} /> : <TodaySkeleton />}
        </Suspense>
      )}
    </>
  );
}
function TodaySkeleton() {
  return (
    <div className="today today-skeleton" aria-hidden="true">
      <div className="skeleton heading" />
      <div className="today-grid">
        <div className="today-col">
          <div className="card skeleton tall" />
          <div className="card skeleton tall" />
        </div>
        <div className="today-col">
          <div className="card skeleton" />
          <div className="card skeleton" />
          <div className="card skeleton" />
        </div>
      </div>
    </div>
  );
}
