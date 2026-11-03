import { useMemo, useState } from "react";
import { ArrowUpDown } from "lucide-react";
import { useHeat, useHeats, useMV } from "../api/client";
import type { Heat, Heats as HeatsResponse } from "../api/types";
import { Card, Drawer, Metric, PageTitle, QueryView } from "../components/ui";
import { Plot } from "../components/charts";
import { date, duration, num, pct, rs, time } from "../lib/format";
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
                summary={`Grade benchmark ${num(d.benchmark_sec_kwh_per_t)} kWh/t liquid. Waste estimate ${num(d.waste_kwh)} kWh.`}
              />
            </Card>
          </>
        )}
      </QueryView>
    </Drawer>
  );
}
function Trend({ data }: { data: HeatsResponse["trend"] }) {
  const q = useMV();
  return (
    <QueryView query={q}>
      {(mv) => (
        <Plot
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
export default function Heats() {
  const q = useHeats();
  const [sort, setSort] = useState<keyof Heat>("start");
  const [asc, setAsc] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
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
        title="Every heat tells a story."
        description="Follow specific energy, identify long holds and trace each heat back to its power signature."
        provenance="simulated"
      />
      <QueryView query={q}>
        {(d) => (
          <>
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
                          {num(g.heats)} heats · target{" "}
                          {num(g.target_sec_kwh_per_t)} kWh/t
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
                    {rows.map((h) => (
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
                        <td>{num(duration(h.start, h.end))} min</td>
                        <td>{num(h.kwh)} kWh</td>
                        <td>{num(h.hold_min)} min</td>
                        <td>{num(h.tonnes, 2)} t</td>
                        <td>{num(h.sec_kwh_per_t)} kWh/t</td>
                        <td>
                          {h.flag ? (
                            <span className="chip warning">{h.flag}</span>
                          ) : (
                            "Clear"
                          )}
                        </td>
                        <td>
                          {h.in_peak ? (
                            <span className="chip critical">In peak</span>
                          ) : (
                            "No"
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
            </Card>
            <p className="page-note">
              Detection against twin ground truth: precision{" "}
              {pct(d.detection.precision)}, recall {pct(d.detection.recall)};
              median absolute energy error{" "}
              {pct(d.detection.median_abs_kwh_err_pct)}. This validates
              detection on the twin, not an unseen site.
            </p>
          </>
        )}
      </QueryView>
      {selected && <Detail id={selected} onClose={() => setSelected(null)} />}
    </>
  );
}
