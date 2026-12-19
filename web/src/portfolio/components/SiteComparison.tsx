import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, ShieldAlert } from "lucide-react";
import { num, rs } from "../../lib/format";
import { formatMonthShort } from "../math";
import type { MonthlyEvaluation, PortfolioBenchmark } from "../types";

const COMP_LABEL: Record<MonthlyEvaluation["comparability"], string> = {
  comparable: "Comparable",
  comparable_with_caveats: "Caveats",
  not_comparable: "Excluded (QA fail)",
};

export function SiteComparison({
  evaluations,
  benchmark,
  selectedSiteId,
  onSelectSite,
}: {
  evaluations: MonthlyEvaluation[];
  benchmark: PortfolioBenchmark;
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
}) {
  const [expandedSiteId, setExpandedSiteId] = useState<string | null>(null);

  if (evaluations.length === 0) {
    return (
      <div className="pf-note-box">
        No monthly records exist for {formatMonthShort(benchmark.month)}. Add
        records in Data Entry or pick another month.
      </div>
    );
  }

  const maxSec = Math.max(
    ...evaluations.map((e) => e.kwhPerGoodTonne ?? 0),
    benchmark.weightedSecComparable ?? 0,
    100,
  );
  const scaleMax = maxSec * 1.12;
  const benchmarkLeftPct =
    benchmark.weightedSecComparable !== null
      ? Math.min(100, (benchmark.weightedSecComparable / scaleMax) * 100)
      : null;

  const isFictionalExcluded = (ev: MonthlyEvaluation) =>
    benchmark.localEntriesOnly &&
    (ev.site.origin === "fictional_demo" ||
      ev.record.origin === "fictional_demo");

  const sorted = [...evaluations].sort((a, b) => {
    const aFic = isFictionalExcluded(a) ? 1 : 0;
    const bFic = isFictionalExcluded(b) ? 1 : 0;
    if (aFic !== bFic) return aFic - bFic;
    const aEx = a.comparability === "not_comparable" ? 1 : 0;
    const bEx = b.comparability === "not_comparable" ? 1 : 0;
    if (aEx !== bEx) return aEx - bEx;
    return (a.kwhPerGoodTonne ?? Infinity) - (b.kwhPerGoodTonne ?? Infinity);
  });

  return (
    <div className="pf-stack">
      {benchmark.localEntriesOnly && benchmark.fictionalExcludedCount > 0 && (
        <div className="pf-note-box" role="note">
          <strong>Fictional demo sites excluded from rankings:</strong>{" "}
          {benchmark.fictionalExcludedCount} fictional demo{" "}
          {benchmark.fictionalExcludedCount === 1 ? "site is" : "sites are"}{" "}
          shown below for reference only and excluded from weighted average,
          median, best/worst ranking, and portfolio totals because local site
          entries are present.
        </div>
      )}

      {benchmark.comparabilityCautions.length > 0 && (
        <div className="pf-caution-box" role="note" aria-label="Comparability cautions">
          <div className="pf-caution-head">
            <AlertTriangle size={15} />
            <strong>Comparability cautions across ranked sites</strong>
          </div>
          <ul className="pf-caution-list">
            {benchmark.comparabilityCautions.map((c) => (
              <li key={c.code}>
                <span className="pf-badge warn">{c.label}</span>
                <span>{c.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="pf-bar-list" role="list" aria-label="Comparable kWh per good tonne by site">
        {sorted.map((ev) => {
          const fictionalExcluded = isFictionalExcluded(ev);
          const sec = ev.kwhPerGoodTonne;
          const widthPct =
            sec !== null ? Math.min(100, (sec / scaleMax) * 100) : 0;
          const fillClass = fictionalExcluded
            ? "fictional"
            : ev.comparability === "not_comparable"
              ? "excluded"
              : ev.comparability === "comparable_with_caveats"
                ? "caveat"
                : "";
          const deltaVsBench =
            !fictionalExcluded &&
            sec !== null &&
            benchmark.weightedSecComparable !== null &&
            ev.comparability !== "not_comparable"
              ? sec - benchmark.weightedSecComparable
              : null;

          return (
            <div className="pf-bar-item" role="listitem" key={ev.record.id}>
              <div className="pf-bar-head">
                <span className="pf-bar-title">
                  <button
                    type="button"
                    style={{
                      padding: "2px 8px",
                      minHeight: 26,
                      fontWeight: selectedSiteId === ev.site.id ? 700 : 600,
                      borderColor:
                        selectedSiteId === ev.site.id ? "#0b3d2e" : undefined,
                      background:
                        selectedSiteId === ev.site.id ? "#eef5ee" : undefined,
                    }}
                    onClick={() => onSelectSite(ev.site.id)}
                  >
                    {ev.site.name}
                  </button>
                  <span
                    className={`pf-badge ${ev.record.origin === "fictional_demo" ? "demo" : "local"}`}
                  >
                    {ev.record.origin === "fictional_demo"
                      ? "Fictional demo"
                      : "Local entry"}
                  </span>
                  <span className={`pf-badge ${ev.comparability}`}>
                    {ev.comparability === "comparable" ? (
                      <CheckCircle2 size={11} />
                    ) : ev.comparability === "comparable_with_caveats" ? (
                      <AlertTriangle size={11} />
                    ) : (
                      <ShieldAlert size={11} />
                    )}
                    {COMP_LABEL[ev.comparability]}
                  </span>
                  {fictionalExcluded && (
                    <span className="pf-badge fictional_excluded">
                      Not ranked (demo)
                    </span>
                  )}
                </span>
                <span className="pf-bar-val">
                  {sec !== null ? `${num(sec, 0)} kWh/good t` : "—"}
                </span>
              </div>

              <div className="pf-bar-track" aria-hidden="true">
                <div
                  className={`pf-bar-fill ${fillClass}`}
                  style={{ width: `${Math.max(2, widthPct)}%` }}
                />
                {benchmarkLeftPct !== null && (
                  <div
                    className="pf-benchmark-line"
                    style={{ left: `${benchmarkLeftPct}%` }}
                    title={`Portfolio weighted avg: ${num(benchmark.weightedSecComparable ?? 0, 0)} kWh/good t`}
                  />
                )}
              </div>

              <div className="pf-bar-meta">
                <span>
                  {ev.site.metalGrade} · {ev.site.furnaceType}
                </span>
                <span>
                  Boundary: {num(ev.balance.totalSupplyKwh)} kWh ÷{" "}
                  {num(ev.record.goodTonnes, 1)} good t
                </span>
                <span>
                  Closure:{" "}
                  {ev.balance.closurePct !== null
                    ? `${num(ev.balance.closurePct, 1)}%`
                    : "—"}
                </span>
                {deltaVsBench !== null && (
                  <span>
                    vs weighted avg:{" "}
                    {deltaVsBench > 0 ? "+" : deltaVsBench < 0 ? "−" : ""}
                    {num(Math.abs(deltaVsBench), 0)} kWh/t
                  </span>
                )}
                {fictionalExcluded ? (
                  <span style={{ color: "#72500c", fontWeight: 600 }}>
                    Excluded from ranking (local entries present)
                  </span>
                ) : (
                  ev.comparability === "not_comparable" && (
                    <span style={{ color: "#a62323", fontWeight: 600 }}>
                      Excluded from benchmark average
                    </span>
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>

      {benchmark.weightedSecComparable !== null && (
        <p className="pf-cell-sub" style={{ fontSize: 11 }}>
          Vertical dark marker = output-weighted comparable benchmark:{" "}
          <strong>{num(benchmark.weightedSecComparable, 0)} kWh/good t</strong>{" "}
          (simple mean:{" "}
          {benchmark.simpleMeanSecComparable !== null
            ? num(benchmark.simpleMeanSecComparable, 0)
            : "—"}
          , median:{" "}
          {benchmark.medianSecComparable !== null
            ? num(benchmark.medianSecComparable, 0)
            : "—"}
          ). Boundary uses total supply (grid + solar self-consumed + DG) so
          under-metered sites cannot appear artificially efficient.
        </p>
      )}

      <div className="pf-table-wrap">
        <table className="pf-table">
          <thead>
            <tr>
              <th>Site & grade</th>
              <th className="num">kWh / good t</th>
              <th className="num">Melting / liq. t</th>
              <th className="num">Yield</th>
              <th className="num">Closure</th>
              <th className="num">PF</th>
              <th className="num">₹ / good t</th>
              <th className="num">kg CO₂e / t*</th>
              <th>QA status</th>
              <th className="pf-no-print">Checks</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((ev) => {
              const isOpen = expandedSiteId === ev.record.id;
              const fictionalExcluded = isFictionalExcluded(ev);
              return (
                <tr
                  key={ev.record.id}
                  className={
                    fictionalExcluded
                      ? "pf-row-fictional"
                      : ev.comparability === "not_comparable"
                        ? "pf-row-excluded"
                        : undefined
                  }
                >
                  <td>
                    <strong>{ev.site.name}</strong>
                    <span className="pf-cell-sub">
                      {ev.site.city} · {ev.site.metalGrade} ·{" "}
                      {ev.site.furnaceType}
                    </span>
                    {fictionalExcluded && (
                      <span className="pf-cell-sub" style={{ color: "#72500c" }}>
                        Fictional demo — excluded from rankings
                      </span>
                    )}
                  </td>
                  <td className="num">
                    <strong>
                      {ev.kwhPerGoodTonne !== null
                        ? num(ev.kwhPerGoodTonne, 0)
                        : "—"}
                    </strong>
                  </td>
                  <td className="num">
                    {ev.meltingKwhPerLiquidTonne !== null
                      ? num(ev.meltingKwhPerLiquidTonne, 0)
                      : "—"}
                  </td>
                  <td className="num">
                    {ev.yieldPct !== null ? `${num(ev.yieldPct, 1)}%` : "—"}
                  </td>
                  <td className="num">
                    {ev.balance.closurePct !== null
                      ? `${num(ev.balance.closurePct, 1)}%`
                      : "—"}
                  </td>
                  <td className="num">
                    {ev.record.powerFactor !== null
                      ? num(ev.record.powerFactor, 2)
                      : "—"}
                  </td>
                  <td className="num">
                    {ev.costPerGoodTonneRs !== null
                      ? rs(ev.costPerGoodTonneRs, false)
                      : "—"}
                  </td>
                  <td className="num">
                    {ev.estimatedCo2KgPerGoodTonne !== null
                      ? num(ev.estimatedCo2KgPerGoodTonne, 0)
                      : "—"}
                  </td>
                  <td>
                    <span className={`pf-badge ${ev.comparability}`}>
                      {COMP_LABEL[ev.comparability]}
                    </span>
                    <span className="pf-cell-sub">
                      {ev.qaPassCount} pass · {ev.qaWarnCount} warn ·{" "}
                      {ev.qaFailCount} fail
                    </span>
                  </td>
                  <td className="pf-no-print">
                    <button
                      type="button"
                      style={{ minHeight: 28, padding: "4px 8px", fontSize: 11 }}
                      aria-expanded={isOpen}
                      onClick={() =>
                        setExpandedSiteId(isOpen ? null : ev.record.id)
                      }
                    >
                      {isOpen ? (
                        <>
                          Hide <ChevronUp size={13} />
                        </>
                      ) : (
                        <>
                          QA <ChevronDown size={13} />
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {expandedSiteId && (() => {
        const ev = evaluations.find((e) => e.record.id === expandedSiteId);
        if (!ev) return null;
        return (
          <div className="pf-card" style={{ padding: 14, border: "1px solid var(--line)", borderRadius: 10, background: "#fafbf8" }}>
            <div className="pf-bar-head" style={{ marginBottom: 10 }}>
              <strong>
                QA checks · {ev.site.name} · {formatMonthShort(ev.record.month)}
              </strong>
              <button
                type="button"
                style={{ minHeight: 28, padding: "3px 9px", fontSize: 11 }}
                onClick={() => setExpandedSiteId(null)}
              >
                Close
              </button>
            </div>
            <ul className="pf-qa-list">
              {ev.qaChecks.map((c) => (
                <li className="pf-qa-item" key={c.code}>
                  <span className={`pf-badge ${c.severity}`}>
                    {c.severity.toUpperCase()}
                  </span>
                  <div>
                    <strong>{c.label}</strong>
                    <span>{c.detail}</span>
                  </div>
                </li>
              ))}
            </ul>
            {ev.record.notes && (
              <p className="pf-cell-sub" style={{ marginTop: 10, fontSize: 11 }}>
                Entry note: {ev.record.notes}
              </p>
            )}
          </div>
        );
      })()}

      <p className="pf-cell-sub" style={{ fontSize: 11 }}>
        *Estimated Scope 2+1 electricity emissions use each site’s assumed grid
        emission factor (default 0.716 kg CO₂/kWh) and 0.85 kg CO₂e/kWh for DG
        backup. Not a verified CBAM or GHG Protocol audit figure. Cross-site SEC
        differences can reflect metal grade, heat-treatment scope, and yield —
        not operator efficiency alone.
      </p>
    </div>
  );
}
