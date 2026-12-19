import { Award, CheckCircle2, ShieldAlert } from "lucide-react";
import { formatMonthShort } from "../math";
import type { RecognitionEntry, Site, TeamAction } from "../types";

const STATUS_LABEL: Record<TeamAction["status"], string> = {
  logged: "Logged",
  submitted: "Submitted",
  needs_evidence: "Needs evidence",
  verified: "Verified",
};

const ATTR_LABEL: Record<TeamAction["attributionStatus"], string> = {
  not_claimed: "No causal saving claimed",
  correlational_only: "Correlational only — not credited",
  mv_adjusted: "M&V adjusted (ref cited)",
};

export function RecognitionPanel({
  summary,
  actions,
  sites,
  filterSiteId,
  fictionalExcludedCount = 0,
}: {
  summary: RecognitionEntry[];
  actions: TeamAction[];
  sites: Site[];
  filterSiteId: string | "all";
  fictionalExcludedCount?: number;
}) {
  const siteMap = new Map(sites.map((s) => [s.id, s]));
  const visibleSummary =
    filterSiteId === "all"
      ? summary
      : summary.filter((e) => e.siteId === filterSiteId);
  const visibleActions = (
    filterSiteId === "all"
      ? actions
      : actions.filter((a) => a.siteId === filterSiteId)
  )
    .slice()
    .sort((a, b) => b.month.localeCompare(a.month));

  const totalVerified = visibleSummary.reduce(
    (sum, e) => sum + e.verifiedCount,
    0,
  );
  const maxVerified = Math.max(
    ...visibleSummary.map((e) => e.verifiedCount),
    0,
  );

  return (
    <div className="pf-stack">
      <div className="pf-note-box">
        <strong>Fairness rule — no unsupported attribution:</strong> Team
        recognition counts <strong>only evidence-verified operational actions</strong>{" "}
        signed off by a second person (work order, meter log, audit sheet, or
        photo ref). Teams are <strong>never</strong> ranked on raw monthly kWh
        or ₹ bill drops because output volume, alloy mix, weather, and outages
        confound unadjusted comparisons.
      </div>

      {fictionalExcludedCount > 0 && (
        <div className="pf-note-box" role="note">
          <strong>Fictional demo actions excluded from rankings:</strong>{" "}
          {fictionalExcludedCount} fictional demo{" "}
          {fictionalExcludedCount === 1 ? "action is" : "actions are"} excluded
          from recognition counts and “Verified lead” rankings because local
          entries are present.
        </div>
      )}

      {visibleSummary.length === 0 ? (
        <div className="pf-note-box">
          No team actions logged for this selection yet. Add and verify actions
          in the Data Entry tab.
        </div>
      ) : (
        <div className="pf-recog-grid">
          {visibleSummary.map((entry) => {
            const isTop =
              entry.verifiedCount > 0 && entry.verifiedCount === maxVerified;
            return (
              <article
                key={`${entry.siteId}-${entry.teamOrRole}`}
                className={`pf-recog-card ${isTop ? "top" : ""}`}
              >
                <div className="pf-bar-head">
                  <strong>{entry.teamOrRole}</strong>
                  {isTop && (
                    <span className="pf-badge verified">
                      <Award size={11} /> Verified lead
                    </span>
                  )}
                </div>
                <span className="pf-cell-sub" style={{ marginTop: 0 }}>
                  {entry.siteName}
                </span>
                <div className="pf-recog-count">
                  {entry.verifiedCount}
                  <span>
                    verified {entry.verifiedCount === 1 ? "action" : "actions"}
                  </span>
                </div>
                <div className="pf-controls" style={{ gap: 6 }}>
                  <span className="pf-badge neutral">
                    {entry.pendingCount} pending
                  </span>
                  {entry.needsEvidenceCount > 0 && (
                    <span className="pf-badge needs_evidence">
                      {entry.needsEvidenceCount} needs evidence
                    </span>
                  )}
                  {entry.correlationalOnlyCount > 0 && (
                    <span className="pf-badge correlational_only">
                      {entry.correlationalOnlyCount} correlational note
                    </span>
                  )}
                  {entry.mvAdjustedCount > 0 && (
                    <span className="pf-badge mv_adjusted">
                      {entry.mvAdjustedCount} M&amp;V ref
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="pf-table-wrap">
        <table className="pf-table">
          <thead>
            <tr>
              <th>Month</th>
              <th>Site &amp; team</th>
              <th>Action</th>
              <th>Verification status</th>
              <th>Evidence &amp; verifier</th>
              <th>Attribution boundary</th>
            </tr>
          </thead>
          <tbody>
            {visibleActions.map((a) => {
              const siteName = siteMap.get(a.siteId)?.name ?? a.siteId;
              const strictlyVerified =
                a.status === "verified" &&
                a.verificationEvidence.trim().length > 0 &&
                a.verifierName.trim().length > 0;
              return (
                <tr key={a.id}>
                  <td>{formatMonthShort(a.month)}</td>
                  <td>
                    <strong>{a.teamOrRole}</strong>
                    <span className="pf-cell-sub">
                      {siteName} · {a.personName || "—"}
                    </span>
                  </td>
                  <td>
                    <strong>{a.title}</strong>
                    {a.observedNote && (
                      <span className="pf-cell-sub">{a.observedNote}</span>
                    )}
                  </td>
                  <td>
                    <span
                      className={`pf-badge ${strictlyVerified ? "verified" : a.status === "needs_evidence" ? "needs_evidence" : "neutral"}`}
                    >
                      {strictlyVerified ? (
                        <CheckCircle2 size={11} />
                      ) : a.status === "needs_evidence" ? (
                        <ShieldAlert size={11} />
                      ) : null}
                      {a.status === "verified" && !strictlyVerified
                        ? "Incomplete proof"
                        : STATUS_LABEL[a.status]}
                    </span>
                  </td>
                  <td>
                    {strictlyVerified ? (
                      <>
                        <span>{a.verificationEvidence}</span>
                        <span className="pf-cell-sub">
                          Verified by {a.verifierName}
                          {a.verifiedDate ? ` · ${a.verifiedDate}` : ""}
                        </span>
                      </>
                    ) : (
                      <span className="pf-cell-sub">
                        Missing evidence ref or verifier sign-off — not counted
                        in recognition totals.
                      </span>
                    )}
                  </td>
                  <td>
                    <span className={`pf-badge ${a.attributionStatus}`}>
                      {ATTR_LABEL[a.attributionStatus]}
                    </span>
                    {a.mvReference && (
                      <span className="pf-cell-sub">Ref: {a.mvReference}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="pf-cell-sub" style={{ fontSize: 11 }}>
        Total verified actions shown: <strong>{totalVerified}</strong>. Actions
        with “Correlational only” describe an observed meter change alongside
        operational completion; they are intentionally excluded from causal
        savings claims until regression-adjusted M&amp;V is attached.
      </p>
    </div>
  );
}
