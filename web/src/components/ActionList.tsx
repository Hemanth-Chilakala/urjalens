import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, Check, X } from "lucide-react";
import { useTimeseries, useUpdateAction } from "../api/client";
import type { Finding } from "../api/types";
import {
  humanise,
  num,
  occurrenceLabel,
  pct,
  rs,
  sentence,
  time,
  uiText,
} from "../lib/format";
import { Empty, ProvenanceTag, QueryView } from "./ui";
import { Plot } from "./charts";
/** Holding evidence names its heat and that heat's own SEC vs its grade
 * practice target (R2-D12). */
function heatEvidence(f: Finding) {
  const e = f.evidence.find((x) => x.heat_id);
  if (!e) return null;
  const m = e.meta ?? {};
  return {
    heat: e.heat_id!,
    text: [
      `Heat ${e.heat_id}`,
      m.grade,
      m.hold_min != null
        ? `hold ${num(m.hold_min)} min vs ${num(m.practice_hold_min)} practice`
        : null,
      m.sec_kwh_per_t != null
        ? `${num(m.sec_kwh_per_t)} kWh/t vs ${m.grade ?? "grade"} target ${num(m.practice_target_kwh_per_t)}`
        : null,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
/** The demand card read against the billing floor, so a block under the
 * contract demand can still be a cost. */
function FloorLine({ f }: { f: Finding }) {
  const p = f.params;
  const floor = typeof p.billable_floor_kva === "number" ? p.billable_floor_kva : null;
  const share = typeof p.floor_share === "number" ? p.floor_share : null;
  const peak = typeof p.max_kva === "number" ? p.max_kva : null;
  if (floor == null || share == null || peak == null || peak <= floor) return null;
  return (
    <p className="floor-line">
      The bill charges the higher of the month&apos;s highest 15 minutes and{" "}
      {num(share * 100)}% of the {num(floor / share)} kVA contract ({num(floor)} kVA).
      This block is {num(peak - floor)} kVA above that, so it costs money even
      below the contract. One 15-minute block this high is enough to set that
      month&apos;s demand charge.
    </p>
  );
}
const electricalProxy = (f: Finding) =>
  f.detective === "compressor_leak" || /leak/i.test(f.root_cause);
function Evidence({ finding }: { finding: Finding }) {
  const e = finding.evidence[0];
  if (!e) return <Empty>No evidence window attached to this finding.</Empty>;
  // Daily occurrences repeat the same window text; show each window once.
  const windows = [
    ...new Map(
      finding.evidence.map((x) => [`${x.start}|${x.detail}`, x]),
    ).values(),
  ];
  return (
    <>
      <p>
        {typeof finding.params.basis === "string"
          ? uiText(finding.params.basis)
          : humanise(finding.root_cause)}
      </p>
      {windows.map((e, i) => (
        <p key={i}>
          <strong>
            {time(e.start)}–{time(e.end)}
          </strong>{" "}
          · {uiText(e.detail)}
          {e.kwh != null ? ` · ${num(e.kwh)} kWh` : ""}
        </p>
      ))}
      {finding.price_basis && (
        <p className="muted">₹/month: {uiText(finding.price_basis)}</p>
      )}
      <EvidenceChart start={e.start} end={e.end} channel={e.channel} />
      <p className="muted">
        Detection confidence {pct(finding.confidence)} ·{" "}
        {finding.channel.replaceAll("_", " ")}
      </p>
    </>
  );
}
function EvidenceChart({
  start,
  end,
  channel,
}: {
  start: string;
  end: string;
  channel: string;
}) {
  const q = useTimeseries({ start, end, channels: channel, res: "15min" });
  return (
    <QueryView query={q}>
      {(d) => (
        <>
          <ProvenanceTag value={d.provenance} />
          <Plot
            data={d.points}
            x="ts"
            unit="kW"
            height={170}
            series={[
              { key: channel, label: channel.replaceAll("_", " "), step: true },
            ]}
            summary={`Evidence window ${time(start)}–${time(end)} at ${d.resolution} resolution.`}
          />
        </>
      )}
    </QueryView>
  );
}
export function ActionList({
  actions,
  full = false,
  openId,
}: {
  actions: Finding[];
  full?: boolean;
  openId?: string | null;
}) {
  const [expanded, setExpanded] = useState<string | null>(openId ?? null);
  const mutation = useUpdateAction();
  // A link to one finding (Overview lead card) scrolls it into view once.
  useEffect(() => {
    if (!openId) return;
    const id = setTimeout(
      () =>
        document
          .getElementById(`action-${openId}`)
          ?.scrollIntoView({ block: "center" }),
      300,
    );
    return () => clearTimeout(id);
  }, [openId]);
  return (
    <>
      {!actions.length && <Empty>No open actions. Nice work.</Empty>}
      <ol className="action-list">
        {actions.map((a, i) => {
          const risk = a.kind === "risk";
          const question = a.kind === "question";
          const seen = occurrenceLabel(a.occurrences, a.first_seen, a.last_seen);
          const heat = heatEvidence(a);
          return (
          <li
            key={a.id}
            id={`action-${a.id}`}
            className={risk ? "risk" : undefined}
          >
            <div className="action-rank">{i + 1}</div>
            <div className="action-content">
              <div className="action-line">
                <span className={`chip ${a.severity}`}>
                  {sentence(a.severity)}
                </span>
                {risk && <span className="chip risk-chip">Risk</span>}
                {question && <span className="chip neutral">Question</span>}
                {electricalProxy(a) && (
                  <span className="chip neutral">
                    Estimate from electricity use, inspect first, not proven
                  </span>
                )}
                <ProvenanceTag value={a.provenance} />
                <span className="action-status">
                  {risk && a.status === "done" ? "Noted" : sentence(a.status)}
                </span>
              </div>
              <div className="action-title-row">
                <h3>{a.title}</h3>
                <strong className="impact-number">
                  {question
                    ? rs(a.to_confirm_rs ?? null, false)
                    : a.rs_per_month > 0
                      ? rs(a.rs_per_month)
                      : "No ₹ charge"}
                  <small>
                    {question
                      ? "simplified whole-day plan, to confirm"
                      : risk
                      ? " extra demand charge in any month with one peak like this"
                      : a.rs_per_month > 0
                        ? "/month potential"
                        : "under the TN tariff"}
                  </small>
                </strong>
              </div>
              {seen && <p className="occurrences">{seen}</p>}
              <p>{uiText(a.body)}</p>
              {risk && <FloorLine f={a} />}
              {heat && (
                <p className="heat-evidence">
                  <Link to={`/heats?heat=${encodeURIComponent(heat.heat)}`}>
                    {heat.text}
                  </Link>
                </p>
              )}
              <div className="action-controls">
                <label className="sr-only" htmlFor={`assign-${a.id}`}>
                  Assign {a.title}
                </label>
                <select
                  id={`assign-${a.id}`}
                  disabled={mutation.isPending}
                  value={a.assignee ?? ""}
                  onChange={(e) =>
                    mutation.mutate({
                      id: a.id,
                      status: "assigned",
                      assignee: e.target.value,
                    })
                  }
                >
                  <option value="" disabled>
                    Assign owner
                  </option>
                  <option value="maintenance">Maintenance</option>
                  <option value="production">Production</option>
                  <option value="electrical">Electrical</option>
                </select>
                <button
                  aria-expanded={expanded === a.id}
                  onClick={() => setExpanded(expanded === a.id ? null : a.id)}
                >
                  View evidence
                  <ChevronDown size={13} />
                </button>
                {full && (
                  <>
                    <button
                      disabled={mutation.isPending || a.status === "done"}
                      onClick={() =>
                        mutation.mutate(
                          risk
                            ? { id: a.id, status: "done", note: "noted" }
                            : { id: a.id, status: "done" },
                        )
                      }
                    >
                      <Check size={14} />
                      {risk ? "Noted" : question ? "Answered" : "Mark done"}
                    </button>
                    <button
                      disabled={mutation.isPending || a.status === "dismissed"}
                      onClick={() =>
                        mutation.mutate({ id: a.id, status: "dismissed" })
                      }
                    >
                      <X size={14} />
                      Dismiss
                    </button>
                  </>
                )}
              </div>
              {expanded === a.id && (
                <div className="evidence-window">
                  <Evidence finding={a} />
                </div>
              )}
            </div>
          </li>
          );
        })}
      </ol>
      {mutation.isError && (
        <p className="inline-error" role="alert">
          Update failed. Previous status restored. {mutation.error.message}
        </p>
      )}
    </>
  );
}
