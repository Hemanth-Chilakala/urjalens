import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { LeadHeat } from "../api/types";
import source from "../industrial.json";
import pairs from "../../../docs/paired_holds.json";
import { summary as peak1 } from "../../../docs/peak_holdout.json";
import { summary as peak2 } from "../../../docs/peak_holdout_2.json";
import { parseLoadSurveyCsv } from "../xray/csv";
import AirLeakEvidence from "../evidence/AirLeakEvidence";
import "../evidence/evidence.css";

const n = (value: number, digits = 0) =>
  value.toLocaleString("en-IN", { maximumFractionDigits: digits });
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const choices = { Large: 858, Medium: 875, Small: 1222 };
type Size = keyof typeof choices;
type Asset = keyof typeof source.assets;

const clock = (minutesFrom06: number) => {
  const total = Math.round(minutesFrom06) + 360;
  const h = String(Math.floor(total / 60) % 24).padStart(2, "0");
  const m = String(((total % 60) + 60) % 60).padStart(2, "0");
  return `${h}:${m}`;
};

export function PairedSimulationSection() {
  const [delay, setDelay] = useState(60);
  const group = pairs.summary.find((row) => row.durationMin === delay)!;
  const long = pairs.summary.find((row) => row.durationMin === 90)!;
  const totalRuns = pairs.summary.reduce((sum, row) => sum + row.n, 0);
  const totalAdvised = pairs.summary.reduce((sum, row) => sum + row.advised, 0);
  const totalLower = pairs.summary.reduce((sum, row) => sum + row.lowerKwh, 0);
  const wide = pairs.wide;
  const exampleLoss = wide.losses[0];
  const worstLoss = wide.losses.reduce((a, b) => (b.rs < a.rs ? b : a));
  const guided = pairs.guided;
  return (
    <section className="benchmark sim-grid-card" aria-labelledby="paired-sim-title">
      <h2 id="paired-sim-title">When does waiting help?</h2>
      <p>
        First test: {totalRuns} paired simulations, independent of the public meter data. It always breaks the moulding
        line at {clock(guided.at)}. Across seeds 101 to 130, {totalAdvised} warnings were sent and {totalLower} of{" "}
        {totalAdvised} used less energy and passed checks. All {long.lateBothUnadvised} runs that ran past 22:00 had no
        advice.
      </p>
      <div className="bench-grid">
        <div>
          <h3>First test · incident fixed at {clock(guided.at)}</h3>
          <label>
            Simulated delay, as the estimated repair time
            <select value={delay} onChange={(e) => setDelay(Number(e.target.value))}>
              {pairs.summary.map((g) => (
                <option key={g.durationMin} value={g.durationMin}>
                  {g.durationMin ? g.durationMin + " minutes estimated" : "No delay"}
                </option>
              ))}
            </select>
          </label>
          <output aria-live="polite">
            {group.lowerKwh} of {group.n} used less energy and passed checks
          </output>
          <p>
            {group.advised} runs received advice. {group.n - group.pass} failed the finish-by-22:00 or quality checks.
            Median reduction across the {group.pass} qualifying pairs, including ties, was {n(group.medianKwh, 2)} kWh.
          </p>
          <p>Each square represents one seed from 101 to 130.</p>
          <div className="pair-grid" aria-hidden="true">
            {pairs.cases
              .filter((c) => c.durationMin === delay)
              .map((c) => (
                <span
                  key={c.seed}
                  className={!c.pass ? "excluded" : c.delta > 1e-6 ? "saved" : "other"}
                  title={"Seed " + c.seed + " · " + (!c.pass ? "excluded" : n(c.delta, 2) + " kWh reduction")}
                >
                  {!c.pass ? "×" : c.delta > 1e-6 ? "↓" : "–"}
                </span>
              ))}
          </div>
          <p>↓ Lower energy · – No reduction · × Excluded</p>
          <div className="sim-miss-callout" role="note">
            <strong>Wider test: incidents all through the day</strong>
            <p>
              We also broke the line every {wide.everyMin} minutes through the day for {wide.seeds.length} seeds (
              {wide.seeds.join(", ")}) and {wide.durations.join(" / ")}-minute repair estimates: {wide.n} shifts in all.
              These are correlated scenarios, not a field failure rate.
            </p>
            <p>
              UrjaLens warned in {wide.advised} of them, and we took the first warning in each: {wide.costLess} cost less and {wide.costMore} cost more ({wide.moreKwh}{" "}
              used more electricity and {wide.laterFinish} finished later inside the shift; {wide.pastShiftEnd} ran past
              22:00). {wide.creditedCostMore} of the {wide.costMore} losing runs were credited.
            </p>
            <p>
              Middle saving across the warned shifts: ₹{n(wide.medianRs)}. Worst loss: ₹{n(Math.abs(worstLoss.rs))} (seed{" "}
              {worstLoss.seed}, {worstLoss.durationMin}-minute estimate at {clock(worstLoss.at)}). Example you can
              reproduce in Factory Lab: seed {exampleLoss.seed}, {exampleLoss.durationMin}-minute estimate at{" "}
              {clock(exampleLoss.at)}, delayed {exampleLoss.delayMin} minutes — ₹{n(Math.abs(exampleLoss.rs))} more,{" "}
              {n(Math.abs(exampleLoss.delta), 1)} kWh more, last pour {clock(exampleLoss.lastPour[0])} to{" "}
              {clock(exampleLoss.lastPour[1])}.
            </p>
            <p>
              The guided shift in Factory Lab (₹{n(guided.rs)}, {n(guided.delta, 1)} kWh) is a good case, not a typical
              one.
            </p>
          </div>
        </div>
        <div>
          <h3>What counts as a fair comparison?</h3>
          <p>
            Both shifts must pour the target number of heats. The intervention must finish by 22:00 (not identical
            finish times inside the shift), preserve good tonnes, avoid extra rejects and keep tap readings in range.
            The model estimates quality; a real pilot needs a weighbridge and QA records.
          </p>
          <p>
            With a 90-minute delay at {clock(guided.at)}, {long.n - long.pass} of {long.n} runs failed these checks
            ({long.lateBothUnadvised} had no advice because no spare time remained). No savings credit is given for those
            runs.
          </p>
          <div className="sim-miss-callout" role="note">
            <strong>Heats in peak hours: two tests on simulated days</strong>
            <p>
              <strong>First test: {peak1.passed ? "passed" : "failed"}.</strong> The rule claimed a saving on{" "}
              {peak1.hits.k} of {peak1.hits.n} days when a cheaper time was possible. It also claimed one on{" "}
              {peak1.false_alarms_unavoidable.k} of {peak1.false_alarms_unavoidable.n} days when the plant had no
              choice.
            </p>
            <p>
              <strong>Second test, new days: {peak2.passed ? "passed" : "failed"}.</strong> We changed the rule: it now
              asks if the moulds were ready and claims no saving. It asked on {peak2.asked_when_avoidable.k} of{" "}
              {peak2.asked_when_avoidable.n} days when a cheaper time was possible, and on {peak2.asked_no_peak.k} of{" "}
              {peak2.asked_no_peak.n} days without peak melting.
            </p>
            <p>
              The honest answer was “no” for {peak2.answer_no.k} of {peak2.answer_no.n} questions. A “no” day means less
              than ₹500 was available that day, not that nothing could move (43 of the 60 had a smaller positive saving).
              Mould windows alone matched {peak2.word_for_word_yes.k} of {peak2.word_for_word_yes.n} named moves, but
              only <strong>52 of {peak2.answer_no.n}</strong> named single-heat moves fit the full constraints (observed
              heat shapes, order, 8-minute gaps, lunch and shift bounds, and mould windows). That is why the question
              no longer names a time or a per-heat rupee amount, and asks instead whether the sequence could move
              against a simplified whole-day plan. Field accuracy is untested.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function PublicEvidence({
  heat,
  includeAirLeak = true,
  includeSimulations = true,
}: {
  heat?: LeadHeat | null;
  includeAirLeak?: boolean;
  includeSimulations?: boolean;
}) {
  const [size, setSize] = useState<Size>("Small");
  const [asset, setAsset] = useState<Asset>("comp_a");
  const s = source.assets[asset];
  const [month, setMonth] = useState(s.sampleMonth);
  const m = s.months[month - 1];
  const site = heat?.site_sec_kwh_per_t_good;
  const replay = useMemo(() => {
    // Preserve the UTC clock as a wall-clock index only. This comparison does
    // not use India tariffs, production assumptions or hour-of-day conversion.
    const csv = [
      "timestamp,kwh",
      ...s.sample.flatMap((kwh, i) => {
        const iso = new Date(Date.UTC(2025, s.sampleMonth - 1, 1, 0, i * 15)).toISOString();
        return kwh == null ? [] : [iso.slice(0, 19) + "," + kwh];
      }),
    ].join("\n");
    const { blocks } = parseLoadSurveyCsv(csv, { fileName: asset + ".csv", provenance: "measured" });
    const kwh = blocks.reduce((a, b) => a + b.kwh, 0);
    const ref = s.months[s.sampleMonth - 1];
    const agrees = blocks.length === ref.expected && Math.abs(kwh - ref.kwh) < 0.001;
    return { agrees, kwh, rows: blocks.length };
  }, [asset, s]);

  return (
    <>
      {includeAirLeak && <AirLeakEvidence />}
      <section className="benchmark" aria-labelledby="reference-title">
        <h2 id="reference-title">Benchmarks and 2025 factory meter streams</h2>
        <div className="bench-grid">
          <div>
            <h3>Furnace electricity per tonne of liquid metal</h3>
            <p>
              A 2018 report for the Bureau of Energy Efficiency (BEE) on Ammarun Foundries in Coimbatore estimated{" "}
              <strong>695.8 kWh/t</strong> for a 1,500 kg crucible on a 1,000 kW supply.
            </p>
            {heat?.sec_kwh_per_t != null && (
              <p>
                Our <Link to="/heats">simulated heat {heat.heat_id}</Link> used{" "}
                <strong>{n(heat.sec_kwh_per_t, 1)} kWh/t</strong>. The 1,200 kW supply, operating conditions and
                observation period differ. A single heat cannot establish a saving against that report.
              </p>
            )}
            <p>
              <a href="https://web.archive.org/web/20220804224609/http://sidhiee.beeindia.gov.in/images/DigitalLibrary/637876946453666768.pdf">
                BEE project report, section 3.1.2, page 20 (archived copy)
              </a>
            </p>
          </div>
          <div>
            <h3>Site electricity per tonne of castings</h3>
            <label>
              Coimbatore induction foundry category
              <select value={size} onChange={(e) => setSize(e.target.value as Size)}>
                {Object.keys(choices).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <output>{n(choices[size])} kWh/t in the cluster study</output>
            {site != null && (
              <p>
                The twin used {n(site)} kWh/t of good castings over its counted production days,{" "}
                {n(Math.abs(site / choices[size] - 1) * 100, 1)}% {site >= choices[size] ? "above" : "below"} this
                reference. Its assumed 65% yield, grades and scope limit comparability. This gap is not a savings target.
              </p>
            )}
            <p>
              Source: BEE cluster mapping, table 4.2.6.4. BEE has taken its document library offline, so there is no
              link to open.
            </p>
          </div>
          <div>
            <h3>Measured factory loads · 2025 UTC</h3>
            <div className="stream-selects">
              <label>
                Equipment stream
                <select value={asset} onChange={(e) => setAsset(e.target.value as Asset)}>
                  <option>comp_a</option>
                  <option>comp_b</option>
                </select>
              </label>
              <label>
                Month
                <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                  {months.map((name, i) => (
                    <option value={i + 1} key={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <output>
              {m.days ? n(m.kwh, 2) + " kWh across " + m.days + " complete days" : "Insufficient data for a full day"}
            </output>
            <p>
              {n(m.valid)} of {n(m.expected)} intervals usable.{" "}
              {m.days > 0 && (
                <>
                  Peak 15-minute average {n(m.peak, 2)} kW. Between 22:00 and 05:00 UTC the meter recorded{" "}
                  {n(m.night, 2)} kWh. A production log is needed to identify waste.
                </>
              )}
            </p>
            <p>
              For the year, {n(35040 - s.observed)} intervals were absent and {n(s.observed - s.valid)} failed
              screening. No gaps were filled.
            </p>
          </div>
        </div>
        <details>
          <summary>Does the Energy X-Ray importer reproduce the public sample?</summary>
          <p role="status">
            <strong>{replay.agrees ? "Matched" : "Check required"}</strong> · {months[s.sampleMonth - 1]} 2025, {asset}.
            The browser parsed {n(replay.rows)} readings and summed {n(replay.kwh, 3)} kWh. The independent Python sum
            was {n(s.months[s.sampleMonth - 1].kwh, 3)} kWh. Tolerance is 0.001 kWh.
          </p>
          <p>
            The sample uses the month with the most complete days. We use the combined phase only, retain reliable
            non-negative 15-minute readings and exclude incomplete UTC days from totals. The check covers interval
            handling and energy arithmetic only. No rupee tariff or site savings apply to these equipment readings.
          </p>
          <Link to="/xray">Open Energy X-Ray</Link>
        </details>
        <p>
          Source for measured streams and adapted monthly summaries — {source.authors},{" "}
          <a href={"https://doi.org/" + source.doi}>Industrial Asset-Level Electrical Energy Dataset</a>,{" "}
          <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
        </p>
      </section>
      {includeSimulations && <PairedSimulationSection />}
    </>
  );
}
