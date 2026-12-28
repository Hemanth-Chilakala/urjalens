import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Award,
  BarChart3,
  Database,
  Download,
  FileText,
  Info,
  Printer,
  Wrench,
} from "lucide-react";
import { Card, PageTitle, ProvenanceTag } from "../components/ui";
import { num, rs } from "../lib/format";
import { ConfirmDialog, type ConfirmDialogProps } from "../portfolio/components/ConfirmDialog";
import { DataEntryPanel } from "../portfolio/components/DataEntryPanel";
import { EnergySankey } from "../portfolio/components/EnergySankey";
import { HealthPanel } from "../portfolio/components/HealthPanel";
import { PrintableReport } from "../portfolio/components/PrintableReport";
import { RecognitionPanel } from "../portfolio/components/RecognitionPanel";
import { SiteComparison } from "../portfolio/components/SiteComparison";
import {
  createDemoPortfolioState,
  createEmptyPortfolioState,
} from "../portfolio/fixtures";
import {
  buildRecognitionSummary,
  computePortfolioBenchmark,
  evaluateEquipmentTrends,
  evaluateMonthlyRecord,
  filterActionsForRecognition,
  formatMonthShort,
  getAvailableMonths,
} from "../portfolio/math";
import "../portfolio/portfolio.css";
import {
  buildInvalidBackupFilename,
  loadPortfolioState,
  recoverPortfolioState,
  savePortfolioState,
  type RecoveryResult,
} from "../portfolio/storage";
import type { MonthlyEvaluation, PortfolioState } from "../portfolio/types";

type PortfolioTab = "compare" | "health" | "recognition" | "report" | "entry";

export default function Portfolio() {
  const [initial] = useState(() => loadPortfolioState());
  const [state, setState] = useState<PortfolioState>(initial.state);
  const [storageWarning, setStorageWarning] = useState<string | null>(
    initial.storageWarning,
  );
  const [invalidRawData, setInvalidRawData] = useState<string | null>(
    initial.invalidRawData,
  );
  const [recoveryPreview, setRecoveryPreview] = useState<RecoveryResult | null>(
    null,
  );
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [hasUnsavedSessionEdits, setHasUnsavedSessionEdits] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<Omit<
    ConfirmDialogProps,
    "onCancel"
  > | null>(null);
  const [activeTab, setActiveTab] = useState<PortfolioTab>("compare");
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const months = getAvailableMonths(initial.state.monthlyRecords);
    return months.length > 0 ? months[months.length - 1] : "2026-11";
  });
  const [selectedSiteId, setSelectedSiteId] = useState<string>(
    () => initial.state.sites[0]?.id ?? "",
  );
  const [healthSiteFilter, setHealthSiteFilter] = useState<string | "all">(
    "all",
  );

  // Persist only on explicit user changes — never overwrite empty or invalid
  // localStorage payloads automatically on mount.
  const commitState = (
    next: PortfolioState,
    options?: { replaceInvalid?: boolean },
  ): string | null => {
    setState(next);
    setRecoveryNotice(null);
    if (invalidRawData !== null && !options?.replaceInvalid) {
      setHasUnsavedSessionEdits(true);
      setStorageWarning(
        "Your changes are held in this session only so the unvalidated saved record is NOT overwritten. Export a raw backup or confirm replacing saved data to persist.",
      );
      return null;
    }
    const warn = savePortfolioState(next);
    if (warn) {
      setStorageWarning(warn);
      return warn;
    }
    setInvalidRawData(null);
    setRecoveryPreview(null);
    setHasUnsavedSessionEdits(false);
    setStorageWarning(null);
    return null;
  };

  // Clean up print class if browser triggers afterprint.
  useEffect(() => {
    const onAfterPrint = () => {
      document.body.classList.remove("pf-printing");
    };
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("afterprint", onAfterPrint);
      document.body.classList.remove("pf-printing");
    };
  }, []);

  const availableMonths = useMemo(
    () => getAvailableMonths(state.monthlyRecords),
    [state.monthlyRecords],
  );

  const activeMonth = availableMonths.includes(selectedMonth)
    ? selectedMonth
    : availableMonths.length > 0
      ? availableMonths[availableMonths.length - 1]
      : selectedMonth;

  const siteMap = useMemo(
    () => new Map(state.sites.map((s) => [s.id, s])),
    [state.sites],
  );

  const evaluations = useMemo<MonthlyEvaluation[]>(() => {
    const rows: MonthlyEvaluation[] = [];
    for (const rec of state.monthlyRecords) {
      if (rec.month !== activeMonth) continue;
      const site = siteMap.get(rec.siteId);
      if (!site) continue;
      rows.push(evaluateMonthlyRecord(rec, site));
    }
    return rows;
  }, [state.monthlyRecords, activeMonth, siteMap]);

  const benchmark = useMemo(
    () => computePortfolioBenchmark(activeMonth, evaluations),
    [activeMonth, evaluations],
  );

  const activeSiteId = evaluations.some((e) => e.site.id === selectedSiteId)
    ? selectedSiteId
    : evaluations[0]?.site.id ?? state.sites[0]?.id ?? "";

  const selectedEvaluation =
    evaluations.find((e) => e.site.id === activeSiteId) ?? null;

  const trends = useMemo(
    () => evaluateEquipmentTrends(state.equipmentReadings, state.sites),
    [state.equipmentReadings, state.sites],
  );

  const recognitionFilter = useMemo(
    () => filterActionsForRecognition(state.teamActions, state.sites),
    [state.teamActions, state.sites],
  );

  const recognitionSummary = useMemo(
    () => buildRecognitionSummary(state.teamActions, state.sites),
    [state.teamActions, state.sites],
  );

  const hasDemoData =
    state.sites.some((s) => s.origin === "fictional_demo") ||
    state.monthlyRecords.some((r) => r.origin === "fictional_demo");
  const hasLocalData =
    state.sites.some((s) => s.origin === "local_entry") ||
    state.monthlyRecords.some((r) => r.origin === "local_entry");

  const healthAlertCount = trends.filter(
    (t) => t.status === "warning" || t.status === "watch",
  ).length;
  const verifiedTotal = recognitionSummary.reduce(
    (sum, r) => sum + r.verifiedCount,
    0,
  );

  const handlePrint = () => {
    setActiveTab("report");
    document.body.classList.add("pf-printing");
    // Give React a frame to mount the report view if invoked from another tab.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
      });
    });
  };

  const handleExportInvalidRaw = () => {
    if (invalidRawData === null) return;
    const blob = new Blob([invalidRawData], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = buildInvalidBackupFilename();
    a.click();
    URL.revokeObjectURL(url);
    setRecoveryNotice("Downloaded raw backup of the unvalidated saved record.");
  };

  const handleAttemptRecovery = () => {
    if (invalidRawData === null) return;
    setRecoveryNotice(null);
    setRecoveryPreview(recoverPortfolioState(invalidRawData));
  };

  const syncSelectionForState = (next: PortfolioState) => {
    const months = getAvailableMonths(next.monthlyRecords);
    if (months.length > 0) setSelectedMonth(months[months.length - 1]);
    setSelectedSiteId(next.sites[0]?.id ?? "");
  };

  const handleLoadRecoveredView = () => {
    if (!recoveryPreview?.state) return;
    const recovered = recoveryPreview.state;
    setState(recovered);
    syncSelectionForState(recovered);
    setHasUnsavedSessionEdits(true);
    setRecoveryNotice(
      "Loaded valid recovered records into this session for inspection. Your original saved record in localStorage is still preserved.",
    );
  };

  const handleRequestReplaceWithRecovered = () => {
    if (!recoveryPreview?.state) return;
    const recovered = recoveryPreview.state;
    setPendingConfirm({
      title: "Replace saved data with recovered records?",
      message: `This will save ${recovered.sites.length} sites, ${recovered.monthlyRecords.length} monthly records, ${recovered.equipmentReadings.length} equipment readings, and ${recovered.teamActions.length} team actions into browser storage.`,
      warningNote:
        "This permanently overwrites the original unvalidated localStorage payload. Export the raw backup first if you still need to inspect skipped entries.",
      confirmLabel: "Save recovered data",
      danger: true,
      onConfirm: () => {
        const warn = commitState(recovered, { replaceInvalid: true });
        if (!warn) {
          syncSelectionForState(recovered);
          setRecoveryNotice(
            "Replaced saved browser data with the validated recovered records.",
          );
        }
      },
    });
  };

  const handleRequestSaveSessionReplace = () => {
    setPendingConfirm({
      title: "Replace unvalidated saved data with current session?",
      message: `This will overwrite the preserved invalid record in browser storage with your current session (${state.sites.length} sites, ${state.monthlyRecords.length} monthly records).`,
      warningNote:
        "Export the raw backup first if you want a copy of the original unvalidated data.",
      confirmLabel: "Replace saved data",
      danger: true,
      onConfirm: () => {
        const warn = commitState(state, { replaceInvalid: true });
        if (!warn) {
          setRecoveryNotice("Saved current session to browser storage.");
        }
      },
    });
  };

  const handleResetDemo = () => {
    const demo = createDemoPortfolioState();
    const warn = commitState(demo, { replaceInvalid: true });
    if (!warn) {
      syncSelectionForState(demo);
    }
  };

  const handleClearAll = () => {
    commitState(createEmptyPortfolioState(), { replaceInvalid: true });
    setSelectedSiteId("");
  };

  const handleImportState = (imported: PortfolioState) => {
    const warn = commitState(imported, { replaceInvalid: true });
    if (!warn) {
      syncSelectionForState(imported);
    }
  };

  return (
    <div className="pf-root">
      <PageTitle
        title="Portfolio"
        description="Compare several sites fairly, and leave out any month whose meters do not add up"
        badge={
          <span className={`pf-badge ${hasDemoData ? "demo" : "local"}`}>
            {hasDemoData && hasLocalData
              ? "Fictional demo + local entries"
              : hasDemoData
                ? "Fictional demo data"
                : "Local browser data"}
          </span>
        }
      >
        <button
          type="button"
          className="pf-no-print"
          onClick={() => setActiveTab("entry")}
        >
          <Database size={14} /> Manage sites &amp; data
        </button>
        <button
          type="button"
          className="primary pf-no-print"
          onClick={handlePrint}
        >
          <Printer size={14} /> Print report
        </button>
      </PageTitle>

      {hasDemoData && (
        <aside className="pf-demo-banner pf-no-print" aria-label="Dataset notice">
          <div className="pf-demo-banner-main">
            <Info size={16} />
            <div>
              <strong>These sites are fictional.</strong> They show how the
              page handles good data, bad data and missing data. Add your own
              monthly figures under Data entry; they stay in this browser.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab("entry")}
            style={{ flexShrink: 0 }}
          >
            Enter real site data
          </button>
        </aside>
      )}

      {(storageWarning || invalidRawData !== null) && (
        <div
          className="pf-storage-warn pf-recovery-banner pf-no-print"
          role="alert"
        >
          {storageWarning && <p>{storageWarning}</p>}
          {invalidRawData !== null && (
            <div className="pf-recovery-actions">
              <button type="button" onClick={handleExportInvalidRaw}>
                <Download size={14} /> Export raw backup
              </button>
              <button type="button" onClick={handleAttemptRecovery}>
                <Wrench size={14} /> Attempt recovery
              </button>
              {hasUnsavedSessionEdits && (
                <button
                  type="button"
                  className="pf-btn-danger"
                  onClick={handleRequestSaveSessionReplace}
                >
                  Replace saved data with session
                </button>
              )}
            </div>
          )}
          {recoveryPreview && (
            <div className="pf-recovery-preview">
              {recoveryPreview.error ? (
                <p>
                  <strong>Recovery unavailable:</strong> {recoveryPreview.error}
                </p>
              ) : recoveryPreview.state ? (
                <>
                  <p>
                    <strong>Recoverable entries found:</strong>{" "}
                    {recoveryPreview.state.sites.length} sites,{" "}
                    {recoveryPreview.state.monthlyRecords.length} monthly
                    records, {recoveryPreview.state.equipmentReadings.length}{" "}
                    readings, {recoveryPreview.state.teamActions.length} actions.
                  </p>
                  {recoveryPreview.notes.length > 0 && (
                    <ul className="pf-recovery-notes">
                      {recoveryPreview.notes.map((n, idx) => (
                        <li key={idx}>{n}</li>
                      ))}
                    </ul>
                  )}
                  <div className="pf-recovery-actions">
                    <button type="button" onClick={handleLoadRecoveredView}>
                      Load recovered into view
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={handleRequestReplaceWithRecovered}
                    >
                      Save recovered &amp; replace stored
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      )}

      {recoveryNotice && (
        <div className="pf-feedback ok pf-no-print" role="status">
          {recoveryNotice}
        </div>
      )}

      <div className="pf-toolbar pf-no-print">
        <div className="pf-tabs" role="tablist" aria-label="Portfolio views">
          <button
            type="button"
            role="tab"
            className="pf-tab"
            aria-selected={activeTab === "compare"}
            onClick={() => setActiveTab("compare")}
          >
            <BarChart3 size={14} /> Compare sites
          </button>
          <button
            type="button"
            role="tab"
            className="pf-tab"
            aria-selected={activeTab === "health"}
            onClick={() => setActiveTab("health")}
          >
            <Activity size={14} /> Equipment health
            <span
              className={`pf-tab-count ${healthAlertCount > 0 ? "warn" : ""}`}
            >
              {healthAlertCount}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            className="pf-tab"
            aria-selected={activeTab === "recognition"}
            onClick={() => setActiveTab("recognition")}
          >
            <Award size={14} /> Team recognition
            <span className="pf-tab-count">{verifiedTotal}</span>
          </button>
          <button
            type="button"
            role="tab"
            className="pf-tab"
            aria-selected={activeTab === "report"}
            onClick={() => setActiveTab("report")}
          >
            <FileText size={14} /> Monthly report
          </button>
          <button
            type="button"
            role="tab"
            className="pf-tab"
            aria-selected={activeTab === "entry"}
            onClick={() => setActiveTab("entry")}
          >
            <Database size={14} /> Data entry
          </button>
        </div>

        <div className="pf-controls">
          {availableMonths.length > 0 && (
            <label className="pf-field-inline">
              Month
              <select
                value={activeMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                aria-label="Reporting month"
              >
                {availableMonths
                  .slice()
                  .reverse()
                  .map((m) => (
                    <option key={m} value={m}>
                      {formatMonthShort(m)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {evaluations.length > 0 && activeTab !== "health" && activeTab !== "recognition" && (
            <label className="pf-field-inline">
              Site shown
              <select
                value={activeSiteId}
                onChange={(e) => setSelectedSiteId(e.target.value)}
                aria-label="Site for energy flow Sankey"
              >
                {evaluations.map((ev) => (
                  <option key={ev.site.id} value={ev.site.id}>
                    {ev.site.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(activeTab === "health" || activeTab === "recognition") && (
            <label className="pf-field-inline">
              Filter site
              <select
                value={healthSiteFilter}
                onChange={(e) => setHealthSiteFilter(e.target.value)}
                aria-label="Filter by site"
              >
                <option value="all">All sites</option>
                {state.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {activeTab === "compare" && (
        <div className="pf-stack">
          <section className="pf-kpi-strip" aria-label="Portfolio monthly summary">
            <div className="pf-kpi-card">
              <div className="pf-kpi-label">
                <span>Average of comparable sites</span>
                <ProvenanceTag value={hasDemoData && !hasLocalData ? "simulated" : "modelled"} />
              </div>
              <div className="pf-kpi-value">
                {benchmark.weightedSecComparable !== null
                  ? num(benchmark.weightedSecComparable, 0)
                  : "—"}
                <small>kWh/good t</small>
              </div>
              <div className="pf-kpi-note">
                Weighted by output, {benchmark.comparableCount} comparable{" "}
                {benchmark.comparableCount === 1 ? "site" : "sites"} in{" "}
                {formatMonthShort(activeMonth)}
                {benchmark.excludedCount > 0
                  ? ` (${benchmark.excludedCount} left out by the meter check)`
                  : ""}
                {benchmark.localEntriesOnly && benchmark.fictionalExcludedCount > 0
                  ? ` · ${benchmark.fictionalExcludedCount} fictional excluded`
                  : ""}
                {benchmark.comparabilityCautions.length > 0
                  ? ". Furnaces and grades differ, so read it as a guide."
                  : "."}
              </div>
            </div>

            <div className="pf-kpi-card">
              <div className="pf-kpi-label">
                <span>Best comparable site</span>
              </div>
              <div className="pf-kpi-value">
                {benchmark.bestSecComparable
                  ? num(benchmark.bestSecComparable.sec, 0)
                  : "—"}
                <small>kWh/good t</small>
              </div>
              <div className="pf-kpi-note">
                {benchmark.bestSecComparable
                  ? benchmark.bestSecComparable.siteName
                  : "No comparable site for this month."}
              </div>
            </div>

            <div className="pf-kpi-card">
              <div className="pf-kpi-label">
                <span>Total electricity</span>
              </div>
              <div className="pf-kpi-value">
                {num(benchmark.totalSupplyKwhAll / 1000, 0)}
                <small>MWh</small>
              </div>
              <div className="pf-kpi-note">
                {num(benchmark.totalGoodTonnesAll, 1)} good tonnes across{" "}
                {benchmark.siteCountTotal} reporting{" "}
                {benchmark.siteCountTotal === 1 ? "site" : "sites"}.
              </div>
            </div>

            <div className="pf-kpi-card">
              <div className="pf-kpi-label">
                <span>Bills reported</span>
              </div>
              <div className="pf-kpi-value">
                {benchmark.sitesWithBillCount > 0
                  ? rs(benchmark.totalBillRsReported, true)
                  : "—"}
              </div>
              <div className="pf-kpi-note">
                About {num(benchmark.totalEstimatedCo2Tonnes, 0)} t CO₂e on assumed
                grid and diesel factors.
              </div>
            </div>
          </section>

          <Card
            title={`Where the energy goes · ${selectedEvaluation?.site.name ?? "Select a site"}`}
            sub={`${formatMonthShort(activeMonth)}. Supply on the left, sub-meters on the right. The gap between them is the check.`}
            provenance={
              selectedEvaluation?.record.origin === "fictional_demo"
                ? "simulated"
                : "measured"
            }
          >
            {selectedEvaluation ? (
              <EnergySankey
                balance={selectedEvaluation.balance}
                title={`${selectedEvaluation.site.name} (${formatMonthShort(activeMonth)})`}
              />
            ) : (
              <div className="pf-note-box">
                No site record available for {formatMonthShort(activeMonth)}.
              </div>
            )}
          </Card>

          <Card
            title={`Electricity per good tonne, site by site · ${formatMonthShort(activeMonth)}`}
            sub="Same boundary for every site. A site is left out when its meters do not add up."
            provenance={hasDemoData && !hasLocalData ? "simulated" : "modelled"}
          >
            {hasDemoData && !hasLocalData && <FictionalSecNote evaluations={evaluations} />}
            <SiteComparison
              evaluations={evaluations}
              benchmark={benchmark}
              selectedSiteId={activeSiteId}
              onSelectSite={setSelectedSiteId}
            />
          </Card>
        </div>
      )}

      {activeTab === "health" && (
        <Card
          title="Machines drifting from normal"
          sub="Monthly trend and limit checks. A machine needs four months of readings before it is judged."
          provenance={hasDemoData && !hasLocalData ? "simulated" : "modelled"}
        >
          <HealthPanel trends={trends} filterSiteId={healthSiteFilter} />
        </Card>
      )}

      {activeTab === "recognition" && (
        <Card
          title="Credit for finished work"
          sub="Counts actions with evidence that a second person has signed off. It does not claim a saving for them."
          provenance={hasDemoData && !hasLocalData ? "simulated" : "modelled"}
        >
          <RecognitionPanel
            summary={recognitionSummary}
            actions={state.teamActions}
            sites={state.sites}
            filterSiteId={healthSiteFilter}
            fictionalExcludedCount={recognitionFilter.fictionalExcludedCount}
          />
        </Card>
      )}

      {activeTab === "report" && (
        <PrintableReport
          month={activeMonth}
          evaluations={evaluations}
          benchmark={benchmark}
          selectedEvaluation={selectedEvaluation}
          trends={trends}
          actions={state.teamActions}
          sites={state.sites}
          hasDemoData={hasDemoData}
          hasLocalData={hasLocalData}
          onPrint={handlePrint}
        />
      )}

      {activeTab === "entry" && (
        <Card
          title="Your own sites"
          sub="Sites, monthly meter readings, equipment readings and actions. Everything stays in this browser."
          provenance="assumption"
        >
          <DataEntryPanel
            state={state}
            hasInvalidSavedData={invalidRawData !== null}
            onChange={(next) => {
              commitState(next);
            }}
            onImportState={handleImportState}
            onResetDemo={handleResetDemo}
            onClearAll={handleClearAll}
          />
        </Card>
      )}

      {pendingConfirm && (
        <ConfirmDialog
          {...pendingConfirm}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}

/** The fictional sites' figures are made up and lower than a real induction foundry's. */
function FictionalSecNote({ evaluations }: { evaluations: { kwhPerGoodTonne: number | null }[] }) {
  const secs = evaluations
    .map((e) => e.kwhPerGoodTonne)
    .filter((v): v is number => v != null && Number.isFinite(v));
  if (!secs.length) return null;
  const lo = Math.min(...secs);
  const hi = Math.max(...secs);
  return (
    <div className="pf-note-box">
      These are fictional sites with made-up figures, there to show the layout.
      {lo < 1000 &&
        ` Their ${num(lo, 0)} to ${num(hi, 0)} kWh per good tonne is below the 1,000 to 1,200 that TERI (2015) reports for Coimbatore induction units, so do not read them as a benchmark.`}
    </div>
  );
}
