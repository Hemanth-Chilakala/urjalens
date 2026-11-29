import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useActions } from "../api/client";
import { ActionList } from "../components/ActionList";
import { Card, Metric, PageTitle, QueryView } from "../components/ui";
import { num, rs, uiText } from "../lib/format";
import { PHONE, useMediaQuery } from "../lib/useMediaQuery";
type Option = [string, string];
function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Option[];
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => (
          <option value={v} key={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
export default function Actions() {
  const phone = useMediaQuery(PHONE);
  const [status, setStatus] = useState("open,assigned");
  // Same window as the Overview inbox.
  const [window, setWindow] = useState("24h");
  const [severity, setSeverity] = useState("all");
  const [owner, setOwner] = useState("all");
  const [params] = useSearchParams();
  const q = useActions({ status, window });
  const main = (
    <>
      <Select
        label="Status"
        value={status}
        onChange={setStatus}
        options={[
          ["open,assigned", "Open & assigned"],
          ["done", "Done"],
          ["dismissed", "Dismissed"],
          ["", "All statuses"],
        ]}
      />
      <Select
        label="Window"
        value={window}
        onChange={setWindow}
        options={[
          ["24h", "Last 24 hours"],
          ["today", "Today"],
          ["7d", "Last 7 days"],
          ["30d", "Last 30 days"],
        ]}
      />
    </>
  );
  const optional = (
    <>
      <Select
        label="Severity"
        value={severity}
        onChange={setSeverity}
        options={[
          ["all", "All severities"],
          ["critical", "Critical"],
          ["warning", "Warning"],
          ["info", "Info"],
        ]}
      />
      <Select
        label="Owner"
        value={owner}
        onChange={setOwner}
        options={[
          ["all", "All owners"],
          ["maintenance", "Maintenance"],
          ["production", "Production"],
          ["electrical", "Electrical"],
        ]}
      />
    </>
  );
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
            <p className="totals-headline">{uiText(d.totals.text)}</p>
            <div className="totals-block">
              <div className="metric-grid four actions-metrics">
                <Metric
                  label="Open opportunity"
                  value={rs(d.totals.open_rs_per_month)}
                  unit="/month"
                  provenance={d.provenance}
                  note={`${num(d.totals.opportunity_root_causes)} root causes, one price each`}
                />
                <Metric
                  label="Demand-charge risk"
                  value={rs(d.totals.risk_rs_per_month)}
                  unit="/month"
                  provenance={d.provenance}
                  note="If a spike repeats; never in the open total"
                />
                <Metric
                  label="Completed actions"
                  value={rs(d.totals.done_rs_per_month)}
                  unit="/month"
                  provenance={d.provenance}
                  note="Track the effect on Savings"
                />
                <Metric
                  label="Open cards"
                  value={num(d.totals.open_cards)}
                  provenance={d.provenance}
                  note={`${num(d.totals.information_items)} ₹0 information item${d.totals.information_items === 1 ? "" : "s"}`}
                />
              </div>
              <p className="totals-note">
                Estimates can overlap between findings and are not verified
                savings. Do not add them to the twin estimate on Savings.
              </p>
            </div>
            <Card
              title="Action inbox"
              id="action-inbox"
              provenance={d.provenance}
              className="section-gap"
            >
              <div className="filters">
                {main}
                {phone ? (
                  <details className="more-filters">
                    <summary>
                      More filters
                      {severity !== "all" || owner !== "all" ? " (on)" : ""}
                    </summary>
                    <div className="filters">{optional}</div>
                  </details>
                ) : (
                  optional
                )}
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
              {uiText(d.totals.basis)} A demand spike is shown as a risk: a
              recorded maximum cannot be undone this month.
            </p>
          </>
        )}
      </QueryView>
    </>
  );
}
