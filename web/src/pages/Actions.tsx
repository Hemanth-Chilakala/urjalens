import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useActions } from "../api/client";
import { ActionList } from "../components/ActionList";
import { Card, Metric, PageTitle, QueryView } from "../components/ui";
import { num, rs } from "../lib/format";
export default function Actions() {
  const [status, setStatus] = useState("open,assigned");
  // Same window as the Overview inbox (services.findings default).
  const [window, setWindow] = useState("24h");
  const [severity, setSeverity] = useState("all");
  const [owner, setOwner] = useState("all");
  const [params] = useSearchParams();
  const q = useActions({ status, window });
  // An API build that predates `window=24h` answers 422; switch the visible
  // selector to Today rather than showing an error or relabelling data.
  useEffect(() => {
    if (window === "24h" && q.isError && q.error.message.startsWith("422"))
      setWindow("today");
  }, [window, q.isError, q.error]);
  return (
    <>
      <PageTitle
        title="Actions"
        description="Waste findings with an owner, an evidence window and a monthly ₹ estimate"
        provenance="simulated"
      />
      <QueryView query={q}>
        {(d) => (
          <>
            <div className="metric-grid four">
              <Metric
                label="Open opportunity"
                value={rs(d.totals.open_rs_per_month)}
                unit="/month"
                provenance={d.provenance}
                note="Potential, not verified savings"
              />
              <Metric
                label="Completed actions"
                value={rs(d.totals.done_rs_per_month)}
                unit="/month"
                provenance={d.provenance}
                note="Monitor in Savings for verification"
              />
              <Metric
                label="Critical findings"
                value={num(d.totals.count_by_severity.critical)}
                provenance={d.provenance}
              />
              <Metric
                label="Warning findings"
                value={num(d.totals.count_by_severity.warning)}
                provenance={d.provenance}
              />
            </div>
            <Card
              title="Action inbox"
              id="action-inbox"
              provenance={d.provenance}
              className="section-gap"
            >
              <div className="filters">
                {[
                  [
                    "Status",
                    status,
                    setStatus,
                    [
                      ["open,assigned", "Open & assigned"],
                      ["done", "Done"],
                      ["dismissed", "Dismissed"],
                      ["", "All statuses"],
                    ],
                  ],
                  [
                    "Window",
                    window,
                    setWindow,
                    [
                      ["24h", "Last 24 hours"],
                      ["today", "Today"],
                      ["7d", "Last 7 days"],
                      ["30d", "Last 30 days"],
                    ],
                  ],
                  [
                    "Severity",
                    severity,
                    setSeverity,
                    [
                      ["all", "All severities"],
                      ["critical", "Critical"],
                      ["warning", "Warning"],
                      ["info", "Info"],
                    ],
                  ],
                  [
                    "Owner",
                    owner,
                    setOwner,
                    [
                      ["all", "All owners"],
                      ["maintenance", "Maintenance"],
                      ["production", "Production"],
                      ["electrical", "Electrical"],
                    ],
                  ],
                ].map(([label, value, setter, options]) => (
                  <label key={String(label)}>
                    {String(label)}
                    <select
                      value={String(value)}
                      onChange={(e) =>
                        (setter as (s: string) => void)(e.target.value)
                      }
                    >
                      {(options as string[][]).map(([v, l]) => (
                        <option value={v} key={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <ActionList
                full
                openId={params.get("finding")}
                actions={d.actions.filter(
                  (a) =>
                    (!status || status.split(",").includes(a.status)) &&
                    (severity === "all" || severity === a.severity) &&
                    (owner === "all" || owner === (a.assignee ?? a.owner_role)),
                )}
              />
            </Card>
            <p className="page-note">
              Action estimates can overlap. Verified whole-facility savings are
              shown on the Savings page and must not be added to these
              opportunities.
            </p>
          </>
        )}
      </QueryView>
    </>
  );
}
