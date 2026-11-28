import { useState } from "react";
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
} from "../lib/format";
import { Empty, ProvenanceTag, QueryView } from "./ui";
import { Plot } from "./charts";
function Evidence({ finding }: { finding: Finding }) {
  const e = finding.evidence[0];
  if (!e) return <Empty>No evidence window attached to this finding.</Empty>;
  return (
    <>
      <p>
        {typeof finding.params.basis === "string"
          ? finding.params.basis
          : humanise(finding.root_cause)}
      </p>
      {finding.evidence.map((e, i) => (
        <p key={i}>
          <strong>
            {time(e.start)}–{time(e.end)}
          </strong>{" "}
          · {e.detail} · {num(e.kwh)} kWh
        </p>
      ))}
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
  return (
    <>
      {!actions.length && <Empty>No open actions. Nice work.</Empty>}
      <ol className="action-list">
        {actions.map((a, i) => {
          const risk = a.kind === "risk";
          const seen = occurrenceLabel(a.occurrences, a.first_seen, a.last_seen);
          return (
          <li key={a.id} className={risk ? "risk" : undefined}>
            <div className="action-rank">{i + 1}</div>
            <div className="action-content">
              <div className="action-line">
                <span className={`chip ${a.severity}`}>
                  {sentence(a.severity)}
                </span>
                {risk && <span className="chip risk-chip">Risk</span>}
                <ProvenanceTag value={a.provenance} />
                <span className="action-status">
                  {risk && a.status === "done" ? "Noted" : sentence(a.status)}
                </span>
              </div>
              <div className="action-title-row">
                <h3>{a.title}</h3>
                <strong className="impact-number">
                  {a.rs_per_month > 0 ? rs(a.rs_per_month) : "No ₹ charge"}
                  <small>
                    {risk
                      ? "/month demand-charge risk if repeated"
                      : a.rs_per_month > 0
                        ? "/month potential"
                        : "under the TN tariff"}
                  </small>
                </strong>
              </div>
              {seen && <p className="occurrences">{seen}</p>}
              <p>{a.body}</p>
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
                      {risk ? "Noted" : "Mark done"}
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
