import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowRight, ArrowUpDown, Search } from "lucide-react";
import { useHeat, useHeats, useMV } from "../api/client";
import type { Heat, Heats as HeatsResponse } from "../api/types";
import { Card, Drawer, Metric, PageTitle, QueryView } from "../components/ui";
import { paddedDomain, Plot } from "../components/charts";
import {
  date,
  duration,
  humanise,
  num,
  pct,
  rs,
  time,
  uiText,
} from "../lib/format";
function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useHeat(id);
  return (
    <Drawer title="Heat energy breakdown" onClose={onClose}>
      <QueryView query={q}>
        {(d) => (
          <>
            <p className="drawer-intro">
              Heat {d.heat.heat_no ?? "unmatched"} ·{" "}
              {d.heat.grade ?? "Grade not logged"} · {date(d.heat.start)}
            </p>
            <div className="metric-grid two">
              <Metric
                label="Specific energy · liquid"
                value={num(d.heat.sec_kwh_per_t)}
                unit="kWh/t"
                provenance={d.provenance}
              />
              <Metric
                label="Avoidable holding waste"
                value={num(d.waste_kwh)}
                unit="kWh"
                note={rs(d.waste_rs, false)}
                provenance={d.provenance}
              />
            </div>
            <Card title="One-minute furnace trace" provenance={d.provenance}>
              <Plot
                data={d.trace.map((p) => {
                  const row: Record<string, string | number | null> = {
                    minute: duration(d.heat.start, p.ts),
                  };
                  d.phases.forEach((ph) => {
                    row[ph.name] =
                      new Date(p.ts) >= new Date(ph.start) &&
                      new Date(p.ts) <= new Date(ph.end)
                        ? p.furnace_kw
                        : null;
                  });
                  return row;
                })}
                x="minute"
                xType="number"
                unit="kW"
                series={d.phases.map((p, i) => ({
                  key: p.name,
                  label: p.name,
                  color: ["#898781", "#0b5e0b", "#b67c05", "#477a85"][i],
                  step: true,
                }))}
                summary={`Grade practice target ${num(d.benchmark_sec_kwh_per_t)} kWh/t liquid. Holding waste estimate ${num(d.waste_kwh)} kWh.`}
              />
            </Card>
            <p className="small">
              {num(d.heat.kwh)} kWh ÷ {num(d.heat.tonnes, 2)} t liquid tapped ={" "}
              {num(d.heat.sec_kwh_per_t)} kWh/t against the{" "}
              {d.heat.grade ?? "grade"} practice target{" "}
              {num(d.benchmark_sec_kwh_per_t)} kWh/t. Waste:{" "}
              {uiText(d.waste_basis)}.
            </p>
          </>
        )}
      </QueryView>
    </Drawer>
  );
}
const PAGE = 25;
const withUnit = (v: number | null, unit: string, digits = 0) =>
  v == null || !Number.isFinite(v) ? "—" : `${num(v, digits)} ${unit}`;
const flagChip: Record<string, [string, string]> = {
  long_hold: ["warning", "Long hold"],
  high_sec: ["warning", "High SEC"],
  possible_merged: ["warning", "Check: possible merged heats"],
  missing_log: ["neutral", "No log entry"],
  implausible_tonnage: ["warning", "Implausible tonnage"],
};
/** The heat with the longest hold on the most recent day in the list. */
function longestHoldToday(heats: Heat[]) {
  const last = heats.reduce<string>(
    (m, h) => (h.start.slice(0, 10) > m ? h.start.slice(0, 10) : m),
    "",
  );
  return heats
    .filter((h) => h.start.slice(0, 10) === last && h.hold_min != null)
    .reduce<Heat | null>(
      (a, h) => (a == null || (h.hold_min ?? 0) > (a.hold_min ?? 0) ? h : a),
      null,
    );
}
function FlagChip({ flag }: { flag: string | null }) {
  if (!flag) return <span className="muted-cell">Clear</span>;
  const [tone, label] = flagChip[flag] ?? ["warning", humanise(flag)];
  return <span className={`chip ${tone}`}>{label}</span>;
}
function Trend({ data }: { data: HeatsResponse["trend"] }) {
  const q = useMV();
  return (
    <QueryView query={q}>
      {(mv) => (
        <Plot
          yDomain={paddedDomain(
            data.map((r) => r.mean_sec_kwh_per_t),
            20,
            10,
          )}
          data={data.map((r) => ({
            ...r,
            phase:
              r.date <= mv.baseline_period.end.slice(0, 10)
                ? "baseline"
                : r.date < mv.reporting_period.start.slice(0, 10)
                  ? "adoption"
                  : "reporting",
          }))}
          series={[
            { key: "mean_sec_kwh_per_t", label: "Daily mean furnace SEC" },
          ]}
          unit="kWh/t liquid"
          phases
          summary="Phase boundaries follow the M&V baseline and reporting periods; the intervening days are adoption."
        />
      )}
    </QueryView>
  );
}
/** Compact preview of the longest hold: date, grade, hold, kWh/t vs target
 * and the liquid-tonne denominator (R2A, Heats). */
function HoldPreview({
  h,
  rule,
  onOpen,
}: {
  h: Heat;
  rule: number;
  onOpen: () => void;
}) {
  const over =
    h.sec_kwh_per_t != null && h.target_sec_kwh_per_t
      ? h.sec_kwh_per_t / h.target_sec_kwh_per_t - 1
      : null;
  return (
    <div className="hold-preview">
      <button className="inspect-link" onClick={onOpen}>
        <Search size={14} />
        Inspect the longest hold today: H{h.heat_no ?? "—"} ·{" "}
        {num(h.hold_min)} min at {time(h.start)}
        <ArrowRight size={14} />
      </button>
      <dl className="hold-facts">
        <div>
          <dt>Heat</dt>
          <dd>
            {h.heat_id}
            <small>{date(h.start)}</small>
          </dd>
        </div>
        <div>
          <dt>Grade</dt>
          <dd>{h.grade ?? "Not logged"}</dd>
        </div>
        <div>
          <dt>Hold</dt>
          <dd>
            {num(h.hold_min)} min
            <small>flag above {num(rule)} min</small>
          </dd>
        </div>
        <div>
          <dt>Specific energy</dt>
          <dd>
            {num(h.sec_kwh_per_t)} kWh/t
            <small>
              vs target {num(h.target_sec_kwh_per_t)}
              {over != null && ` (${over >= 0 ? "+" : ""}${pct(over, 0)})`}
            </small>
          </dd>
        </div>
        <div>
          <dt>Denominator</dt>
          <dd>
            {num(h.tonnes, 2)} t liquid
            <small>{num(h.kwh)} kWh ÷ tonnes tapped</small>
          </dd>
        </div>
      </dl>
    </div>
  );
}
export default function Heats() {
  const q = useHeats();
  const [params, setParams] = useSearchParams();
  const [sort, setSort] = useState<keyof Heat>("start");
  const [asc, setAsc] = useState(false);
  const selected = params.get("heat");
  const setSelected = (id: string | null) =>
    setParams(id ? { heat: id } : {}, { replace: true });
  const [limit, setLimit] = useState(PAGE);
  const rows = useMemo(
    () =>
      [...(q.data?.heats ?? [])].sort((a, b) => {
        const av = a[sort],
          bv = b[sort];
        if (av == null) return 1;
        if (bv == null) return -1;
        if (sort === "end")
          return (
            (duration(a.start, a.end) - duration(b.start, b.end)) *
            (asc ? 1 : -1)
          );
        return (
          (typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av).localeCompare(String(bv))) * (asc ? 1 : -1)
        );
      }),
    [q.data, sort, asc],
  );
  const sortBy = (k: keyof Heat) => {
    if (sort === k) setAsc(!asc);
    else {
      setSort(k);
      setAsc(true);
    }
  };
  return (
    <>
      <PageTitle
        title="Heats"
        description="Heats detected from furnace power, with specific energy, hold time and log matching"
        provenance="simulated"
      />
      <QueryView query={q}>
        {(d) => {
          const longest = longestHoldToday(d.heats);
          return (
          <>
            {longest && (
              <HoldPreview
                h={longest}
                rule={d.flag_rules.long_hold_min}
                onOpen={() => setSelected(longest.heat_id)}
              />
            )}
            <Card
              title="120-day specific energy trend"
              sub="Furnace electricity per tonne of liquid metal · different boundary from site SEC per good tonne"
              provenance={d.provenance}
            >
              <Trend data={d.trend} />
            </Card>
            <div className="grid-two section-gap">
              <Card title="By grade" provenance={d.provenance}>
                <div className="stat-list">
                  {d.by_grade.map((g) => (
                    <div key={g.grade}>
                      <strong>
                        {g.grade}
                        <small>
                          {num(g.heats)} heats · practice target{" "}
                          {num(g.target_sec_kwh_per_t)} kWh/t
                          {g.melt_benchmark_kwh_per_t != null &&
                            ` · melt benchmark ${num(g.melt_benchmark_kwh_per_t)} kWh/t`}
                        </small>
                      </strong>
                      <b>
                        {num(g.mean_sec_kwh_per_t)}
                        <small>kWh/t liquid</small>
                      </b>
                    </div>
                  ))}
                </div>
              </Card>
              <Card title="By shift" provenance={d.provenance}>
                <div className="stat-list">
                  {d.by_shift.map((s) => (
                    <div key={s.shift}>
                      <strong>
                        Shift {s.shift}
                        <small>
                          {num(s.heats)} heats · {num(s.mean_hold_min, 1)} min
                          average hold
                        </small>
                      </strong>
                      <b>
                        {num(s.mean_sec_kwh_per_t)}
                        <small>kWh/t liquid</small>
                      </b>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
            <Card
              title="Detected heats"
              sub="Select a heat to inspect its one-minute trace."
              provenance={d.provenance}
              className="section-gap"
            >
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {(
                        [
                          ["heat_no", "Heat"],
                          ["start", "Start · IST"],
                          ["end", "Duration"],
                          ["kwh", "Energy"],
                          ["hold_min", "Hold"],
                          ["tonnes", "Liquid"],
                          ["sec_kwh_per_t", "SEC"],
                          ["flag", "Flags"],
                          ["in_peak", "Peak"],
                        ] as [keyof Heat, string][]
                      ).map(([k, l]) => (
                        <th
                          key={k}
                          aria-sort={
                            sort === k
                              ? asc
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                        >
                          <button
                            className="sort-button"
                            onClick={() => sortBy(k)}
                          >
                            {l}
                            <ArrowUpDown size={11} />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, limit).map((h) => (
                      <tr
                        key={h.heat_id}
                        onClick={() => setSelected(h.heat_id)}
                        className="clickable-row"
                      >
                        <td>
                          <button
                            className="table-link"
                            onClick={() => setSelected(h.heat_id)}
                          >
                            H{h.heat_no ?? "—"}
                          </button>
                        </td>
                        <td>
                          {date(h.start)} · {time(h.start)}
                        </td>
                        <td>{withUnit(duration(h.start, h.end), "min")}</td>
                        <td>{withUnit(h.kwh, "kWh")}</td>
                        <td>{withUnit(h.hold_min, "min")}</td>
                        <td>{withUnit(h.tonnes, "t", 2)}</td>
                        <td>{withUnit(h.sec_kwh_per_t, "kWh/t")}</td>
                        <td>
                          <FlagChip flag={h.flag} />
                        </td>
                        <td>
                          {h.in_peak ? (
                            <span className="chip critical">In peak</span>
                          ) : (
                            <span className="muted-cell">No</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rows.length && (
                  <p className="empty">No detected heats in this period.</p>
                )}
              </div>
              {/* Phones: compact row cards with the key columns only. */}
              <ul className="heat-cards" aria-label="Detected heats">
                {rows.slice(0, limit).map((h) => (
                  <li key={h.heat_id}>
                    <button
                      className="heat-card"
                      onClick={() => setSelected(h.heat_id)}
                    >
                      <span className="heat-card-id">H{h.heat_no ?? "—"}</span>
                      <span className="heat-card-time">
                        {date(h.start)}
                        <small>{time(h.start)}</small>
                      </span>
                      <span className="heat-card-num">
                        {withUnit(h.hold_min, "min")}
                        <small>hold</small>
                      </span>
                      <span className="heat-card-num">
                        {withUnit(h.sec_kwh_per_t, "")}
                        <small>kWh/t</small>
                      </span>
                      <span className="heat-card-flag">
                        <FlagChip flag={h.flag} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {rows.length > PAGE && (
                <div className="table-footer">
                  <span>
                    Showing {num(Math.min(limit, rows.length))} of{" "}
                    {num(rows.length)}
                  </span>
                  {limit < rows.length ? (
                    <button onClick={() => setLimit(limit + PAGE)}>
                      Show {Math.min(PAGE, rows.length - limit)} more
                    </button>
                  ) : (
                    <button onClick={() => setLimit(PAGE)}>Show fewer</button>
                  )}
                </div>
              )}
            </Card>
            <p className="page-note">
              Detection against twin ground truth: precision{" "}
              {pct(d.detection.precision)}, recall {pct(d.detection.recall)};
              median absolute energy error{" "}
              {pct(d.detection.median_abs_kwh_err_pct)}. This validates
              detection on the twin, not an unseen site.
            </p>
          </>
          );
        }}
      </QueryView>
      {selected && <Detail id={selected} onClose={() => setSelected(null)} />}
    </>
  );
}
