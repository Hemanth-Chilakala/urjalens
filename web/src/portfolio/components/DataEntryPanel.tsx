import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Download, RotateCcw, Trash2, Upload } from "lucide-react";
import { num } from "../../lib/format";
import {
  DEFAULT_GRID_EF_KG_PER_KWH,
  HEALTH_METRIC_META,
  computeEnergyBalance,
  formatMonthShort,
  validateActionVerification,
} from "../math";
import {
  exportPortfolioJson,
  makeLocalId,
  parsePortfolioImport,
} from "../storage";
import { ConfirmDialog, type ConfirmDialogProps } from "./ConfirmDialog";
import type {
  ActionStatus,
  AttributionStatus,
  EquipmentReading,
  HealthMetricKey,
  MonthlyRecord,
  PortfolioState,
  Site,
  TeamAction,
} from "../types";

type EntrySection = "sites" | "monthly" | "equipment" | "actions";

function parseOptNum(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseReqNum(val: string): number {
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function DataEntryPanel({
  state,
  hasInvalidSavedData = false,
  onChange,
  onImportState,
  onResetDemo,
  onClearAll,
}: {
  state: PortfolioState;
  hasInvalidSavedData?: boolean;
  onChange: (next: PortfolioState) => void;
  onImportState: (imported: PortfolioState) => void;
  onResetDemo: () => void;
  onClearAll: () => void;
}) {
  const [section, setSection] = useState<EntrySection>("monthly");
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<Omit<
    ConfirmDialogProps,
    "onCancel"
  > | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const invalidOverwriteNote = hasInvalidSavedData
    ? "Confirming will permanently overwrite your unvalidated saved localStorage record. Use Export raw backup in the warning banner above first if you need it."
    : null;
  const persistHint = hasInvalidSavedData
    ? "Updated in this session only (saved invalid record was NOT overwritten)."
    : "Saved to browser local storage.";

  const defaultSiteId = state.sites[0]?.id ?? "";

  // Site form state
  const [siteName, setSiteName] = useState("");
  const [siteCode, setSiteCode] = useState("");
  const [siteCity, setSiteCity] = useState("");
  const [siteState, setSiteState] = useState("");
  const [furnaceType, setFurnaceType] = useState("Induction furnace");
  const [metalGrade, setMetalGrade] = useState("SG / Grey iron");
  const [nameplateKw, setNameplateKw] = useState("1000");
  const [solarKw, setSolarKw] = useState("0");
  const [gridEf, setGridEf] = useState(String(DEFAULT_GRID_EF_KG_PER_KWH));

  // Monthly record form state
  const [mSiteId, setMSiteId] = useState(defaultSiteId);
  const [mMonth, setMMonth] = useState("2026-11");
  const [gridKwh, setGridKwh] = useState("");
  const [solarKwh, setSolarKwh] = useState("0");
  const [dgKwh, setDgKwh] = useState("0");
  const [meltingKwh, setMeltingKwh] = useState("");
  const [holdingKwh, setHoldingKwh] = useState("0");
  const [heatTreatKwh, setHeatTreatKwh] = useState("0");
  const [compressorsKwh, setCompressorsKwh] = useState("0");
  const [auxKwh, setAuxKwh] = useState("0");
  const [goodTonnes, setGoodTonnes] = useState("");
  const [liquidTonnes, setLiquidTonnes] = useState("");
  const [powerFactor, setPowerFactor] = useState("");
  const [billRs, setBillRs] = useState("");
  const [mNotes, setMNotes] = useState("");

  // Equipment reading form state
  const [eSiteId, setESiteId] = useState(defaultSiteId);
  const [eAssetName, setEAssetName] = useState("");
  const [eAssetType, setEAssetType] = useState("Pump / motor");
  const [eMetric, setEMetric] = useState<HealthMetricKey>("winding_temp_c");
  const [eMonth, setEMonth] = useState("2026-11");
  const [eValue, setEValue] = useState("");
  const [eWarn, setEWarn] = useState("");
  const [eCrit, setECrit] = useState("");

  // Team action form state
  const [aSiteId, setASiteId] = useState(defaultSiteId);
  const [aMonth, setAMonth] = useState("2026-11");
  const [aTitle, setATitle] = useState("");
  const [aTeam, setATeam] = useState("");
  const [aPerson, setAPerson] = useState("");
  const [aCategory, setACategory] =
    useState<TeamAction["category"]>("maintenance");
  const [aStatus, setAStatus] = useState<ActionStatus>("logged");
  const [aEvidence, setAEvidence] = useState("");
  const [aVerifier, setAVerifier] = useState("");
  const [aObserved, setAObserved] = useState("");
  const [aAttr, setAAttr] = useState<AttributionStatus>("not_claimed");
  const [aMvRef, setAMvRef] = useState("");

  const activeMSiteId = state.sites.some((s) => s.id === mSiteId)
    ? mSiteId
    : defaultSiteId;
  const activeESiteId = state.sites.some((s) => s.id === eSiteId)
    ? eSiteId
    : defaultSiteId;
  const activeASiteId = state.sites.some((s) => s.id === aSiteId)
    ? aSiteId
    : defaultSiteId;

  const livePreviewBalance = computeEnergyBalance({
    id: "preview",
    siteId: activeMSiteId,
    month: mMonth,
    gridKwh: parseReqNum(gridKwh),
    solarSelfConsumedKwh: parseReqNum(solarKwh),
    dgKwh: parseReqNum(dgKwh),
    feeders: {
      meltingKwh: parseReqNum(meltingKwh),
      holdingKwh: parseReqNum(holdingKwh),
      heatTreatKwh: parseReqNum(heatTreatKwh),
      compressorsKwh: parseReqNum(compressorsKwh),
      auxiliariesKwh: parseReqNum(auxKwh),
    },
    goodTonnes: parseReqNum(goodTonnes),
    liquidTonnes: parseOptNum(liquidTonnes),
    powerFactor: parseOptNum(powerFactor),
    electricityBillRs: parseOptNum(billRs),
    origin: "local_entry",
  });

  const handleAddSite = (e: FormEvent) => {
    e.preventDefault();
    if (!siteName.trim()) {
      setFeedback({ kind: "err", text: "Site name is required." });
      return;
    }
    const newSite: Site = {
      id: makeLocalId("site"),
      name: siteName.trim(),
      code: siteCode.trim() || siteName.trim().slice(0, 6).toUpperCase(),
      city: siteCity.trim() || "Unspecified",
      state: siteState.trim() || "India",
      furnaceType: furnaceType.trim() || "Induction furnace",
      metalGrade: metalGrade.trim() || "Cast iron",
      nameplateKw: Math.max(0, parseReqNum(nameplateKw)),
      solarCapacityKw: Math.max(0, parseReqNum(solarKw)),
      gridEmissionFactorKgPerKwh:
        parseOptNum(gridEf) ?? DEFAULT_GRID_EF_KG_PER_KWH,
      origin: "local_entry",
    };
    onChange({
      ...state,
      updatedAt: new Date().toISOString(),
      sites: [...state.sites, newSite],
    });
    setMSiteId(newSite.id);
    setESiteId(newSite.id);
    setASiteId(newSite.id);
    setSiteName("");
    setSiteCode("");
    setSiteCity("");
    setSiteState("");
    setFeedback({
      kind: "ok",
      text: `Added local site "${newSite.name}". ${persistHint}`,
    });
  };

  const requestDeleteSite = (siteId: string) => {
    const site = state.sites.find((s) => s.id === siteId);
    if (!site) return;
    const recCount = state.monthlyRecords.filter(
      (r) => r.siteId === siteId,
    ).length;
    const eqCount = state.equipmentReadings.filter(
      (r) => r.siteId === siteId,
    ).length;
    const actCount = state.teamActions.filter(
      (a) => a.siteId === siteId,
    ).length;
    setPendingConfirm({
      title: `Remove site "${site.name}"?`,
      message: `This will remove "${site.name}" along with ${recCount} monthly ${recCount === 1 ? "record" : "records"}, ${eqCount} equipment ${eqCount === 1 ? "reading" : "readings"}, and ${actCount} team ${actCount === 1 ? "action" : "actions"}.`,
      warningNote: hasInvalidSavedData
        ? "Your unvalidated saved localStorage record will stay untouched until you export or replace it."
        : null,
      confirmLabel: "Remove site",
      danger: true,
      onConfirm: () => {
        onChange({
          ...state,
          updatedAt: new Date().toISOString(),
          sites: state.sites.filter((s) => s.id !== siteId),
          monthlyRecords: state.monthlyRecords.filter(
            (r) => r.siteId !== siteId,
          ),
          equipmentReadings: state.equipmentReadings.filter(
            (r) => r.siteId !== siteId,
          ),
          teamActions: state.teamActions.filter((a) => a.siteId !== siteId),
        });
        setFeedback({
          kind: "ok",
          text: `Removed site "${site.name}" and its linked records. ${persistHint}`,
        });
      },
    });
  };

  const handleAddMonthly = (e: FormEvent) => {
    e.preventDefault();
    if (!activeMSiteId) {
      setFeedback({ kind: "err", text: "Create a site first." });
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(mMonth)) {
      setFeedback({ kind: "err", text: "Month must use YYYY-MM format." });
      return;
    }
    const newRec: MonthlyRecord = {
      id: makeLocalId("rec"),
      siteId: activeMSiteId,
      month: mMonth,
      gridKwh: parseReqNum(gridKwh),
      solarSelfConsumedKwh: parseReqNum(solarKwh),
      dgKwh: parseReqNum(dgKwh),
      feeders: {
        meltingKwh: parseReqNum(meltingKwh),
        holdingKwh: parseReqNum(holdingKwh),
        heatTreatKwh: parseReqNum(heatTreatKwh),
        compressorsKwh: parseReqNum(compressorsKwh),
        auxiliariesKwh: parseReqNum(auxKwh),
      },
      goodTonnes: parseReqNum(goodTonnes),
      liquidTonnes: parseOptNum(liquidTonnes),
      powerFactor: parseOptNum(powerFactor),
      electricityBillRs: parseOptNum(billRs),
      origin: "local_entry",
      notes: mNotes.trim() || undefined,
    };
    // Replace existing record for same site + month so monthly comparisons stay 1:1.
    const filtered = state.monthlyRecords.filter(
      (r) => !(r.siteId === newRec.siteId && r.month === newRec.month),
    );
    onChange({
      ...state,
      updatedAt: new Date().toISOString(),
      monthlyRecords: [...filtered, newRec],
    });
    setMNotes("");
    setFeedback({
      kind: "ok",
      text: `Saved ${formatMonthShort(mMonth)} monthly data. Balance status: ${livePreviewBalance.status.replace("_", " ")}. ${persistHint}`,
    });
  };

  const handleDeleteMonthly = (id: string) => {
    onChange({
      ...state,
      updatedAt: new Date().toISOString(),
      monthlyRecords: state.monthlyRecords.filter((r) => r.id !== id),
    });
  };

  const handleAddReading = (e: FormEvent) => {
    e.preventDefault();
    if (!activeESiteId || !eAssetName.trim() || !eValue.trim()) {
      setFeedback({
        kind: "err",
        text: "Site, asset name, and numeric reading are required.",
      });
      return;
    }
    const val = parseOptNum(eValue);
    if (val === null) {
      setFeedback({ kind: "err", text: "Reading must be a valid number." });
      return;
    }
    const reading: EquipmentReading = {
      id: makeLocalId("eq"),
      siteId: activeESiteId,
      assetName: eAssetName.trim(),
      assetType: eAssetType.trim() || "Plant asset",
      metric: eMetric,
      month: eMonth,
      value: val,
      warningThreshold: parseOptNum(eWarn),
      criticalThreshold: parseOptNum(eCrit),
      origin: "local_entry",
    };
    const filtered = state.equipmentReadings.filter(
      (r) =>
        !(
          r.siteId === reading.siteId &&
          r.assetName.toLowerCase() === reading.assetName.toLowerCase() &&
          r.metric === reading.metric &&
          r.month === reading.month
        ),
    );
    onChange({
      ...state,
      updatedAt: new Date().toISOString(),
      equipmentReadings: [...filtered, reading],
    });
    setEValue("");
    setFeedback({
      kind: "ok",
      text: `Saved ${HEALTH_METRIC_META[eMetric].label} reading for "${reading.assetName}" (${formatMonthShort(eMonth)}).`,
    });
  };

  const handleAddAction = (e: FormEvent) => {
    e.preventDefault();
    if (!activeASiteId || !aTitle.trim() || !aTeam.trim()) {
      setFeedback({
        kind: "err",
        text: "Site, action title, and team/role are required.",
      });
      return;
    }
    const errors = validateActionVerification({
      status: aStatus,
      verificationEvidence: aEvidence,
      verifierName: aVerifier,
      attributionStatus: aAttr,
      mvReference: aMvRef,
    });
    if (errors.length > 0) {
      setFeedback({ kind: "err", text: errors.join(" ") });
      return;
    }
    const action: TeamAction = {
      id: makeLocalId("act"),
      siteId: activeASiteId,
      month: aMonth,
      title: aTitle.trim(),
      teamOrRole: aTeam.trim(),
      personName: aPerson.trim(),
      category: aCategory,
      status: aStatus,
      verificationEvidence: aEvidence.trim(),
      verifierName: aVerifier.trim(),
      verifiedDate:
        aStatus === "verified" ? new Date().toISOString().slice(0, 10) : null,
      observedNote: aObserved.trim(),
      attributionStatus: aAttr,
      mvReference: aMvRef.trim(),
      origin: "local_entry",
    };
    onChange({
      ...state,
      updatedAt: new Date().toISOString(),
      teamActions: [action, ...state.teamActions],
    });
    setATitle("");
    setAEvidence("");
    setAObserved("");
    setAMvRef("");
    setFeedback({
      kind: "ok",
      text: `Saved action "${action.title}" with status "${action.status}".`,
    });
  };

  const handleExport = () => {
    const json = exportPortfolioJson(state);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `urjalens-portfolio-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({ kind: "ok", text: "Exported portfolio JSON backup." });
  };

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { state: imported, error } = parsePortfolioImport(text);
      if (error || !imported) {
        setFeedback({ kind: "err", text: error ?? "Failed to import JSON." });
      } else {
        setPendingConfirm({
          title: "Replace saved data with imported JSON?",
          message: `Importing "${file.name}" will replace the current portfolio (${state.sites.length} sites, ${state.monthlyRecords.length} monthly records, ${state.equipmentReadings.length} readings, ${state.teamActions.length} actions) with ${imported.sites.length} sites, ${imported.monthlyRecords.length} monthly records, ${imported.equipmentReadings.length} readings, and ${imported.teamActions.length} actions.`,
          warningNote: invalidOverwriteNote,
          confirmLabel: "Replace saved data",
          danger: true,
          onConfirm: () => {
            onImportState(imported);
            setFeedback({
              kind: "ok",
              text: `Imported ${imported.sites.length} sites and ${imported.monthlyRecords.length} monthly records (local only).`,
            });
          },
        });
      }
    } catch {
      setFeedback({ kind: "err", text: "Could not read selected file." });
    } finally {
      e.target.value = "";
    }
  };

  const siteMap = new Map(state.sites.map((s) => [s.id, s]));

  return (
    <div className="pf-stack">
      <div className="pf-toolbar">
        <p style={{ fontSize: 12, color: "#4d564f" }}>
          All edits stay strictly in this browser (<code>localStorage</code>).
          Nothing is uploaded to any server.
        </p>
        <div className="pf-import-export">
          <button type="button" onClick={handleExport}>
            <Download size={14} /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={14} /> Import JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            aria-label="Import portfolio JSON file"
            onChange={(e) => void handleImport(e)}
          />
          <button
            type="button"
            onClick={() => {
              setPendingConfirm({
                title: "Reset to fictional demo data?",
                message: `This will replace the current portfolio (${state.sites.length} sites, ${state.monthlyRecords.length} monthly records, ${state.equipmentReadings.length} readings, ${state.teamActions.length} actions) with the 3 fictional demo sites.`,
                warningNote: invalidOverwriteNote,
                confirmLabel: "Reset to demo data",
                danger: true,
                onConfirm: () => {
                  onResetDemo();
                  setFeedback({
                    kind: "ok",
                    text: "Restored fictional demo dataset (3 sites).",
                  });
                },
              });
            }}
          >
            <RotateCcw size={14} /> Reset demo data
          </button>
          <button
            type="button"
            className="pf-btn-danger"
            onClick={() => {
              setPendingConfirm({
                title: "Clear all portfolio data?",
                message: `This will delete all ${state.sites.length} sites, ${state.monthlyRecords.length} monthly records, ${state.equipmentReadings.length} equipment readings, and ${state.teamActions.length} team actions from this browser.`,
                warningNote: invalidOverwriteNote,
                confirmLabel: "Clear all data",
                danger: true,
                onConfirm: () => {
                  onClearAll();
                  setFeedback({
                    kind: "ok",
                    text: "Cleared all local portfolio entries. Add your own sites to begin.",
                  });
                },
              });
            }}
          >
            <Trash2 size={14} /> Clear all
          </button>
        </div>
      </div>

      <div className="pf-entry-tabs" role="tablist" aria-label="Data entry sections">
        {(
          [
            ["monthly", "Monthly energy & output"],
            ["sites", "Sites"],
            ["equipment", "Equipment readings"],
            ["actions", "Team actions & verification"],
          ] as [EntrySection, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="pf-tab"
            aria-selected={section === id}
            onClick={() => {
              setSection(id);
              setFeedback(null);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          role={feedback.kind === "err" ? "alert" : "status"}
          className={`pf-feedback ${feedback.kind}`}
        >
          {feedback.text}
        </div>
      )}

      {section === "sites" && (
        <div className="pf-stack">
          <form onSubmit={handleAddSite} className="pf-form-grid">
            <div className="pf-field">
              <label htmlFor="pf-site-name">Site name *</label>
              <input
                id="pf-site-name"
                required
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder="e.g. Unit 2 - Hosur Foundry"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-code">Short code</label>
              <input
                id="pf-site-code"
                value={siteCode}
                onChange={(e) => setSiteCode(e.target.value)}
                placeholder="e.g. HOS-02"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-city">City</label>
              <input
                id="pf-site-city"
                value={siteCity}
                onChange={(e) => setSiteCity(e.target.value)}
                placeholder="e.g. Hosur"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-state">State</label>
              <input
                id="pf-site-state"
                value={siteState}
                onChange={(e) => setSiteState(e.target.value)}
                placeholder="e.g. Tamil Nadu"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-furnace">Furnace type</label>
              <input
                id="pf-site-furnace"
                value={furnaceType}
                onChange={(e) => setFurnaceType(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-grade">Metal grade</label>
              <input
                id="pf-site-grade"
                value={metalGrade}
                onChange={(e) => setMetalGrade(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-kw">Nameplate load (kW)</label>
              <input
                id="pf-site-kw"
                type="number"
                min="0"
                step="any"
                value={nameplateKw}
                onChange={(e) => setNameplateKw(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-solar">Solar capacity (kW)</label>
              <input
                id="pf-site-solar"
                type="number"
                min="0"
                step="any"
                value={solarKw}
                onChange={(e) => setSolarKw(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-site-ef">Grid EF assumption (kg CO₂/kWh)</label>
              <input
                id="pf-site-ef"
                type="number"
                min="0"
                step="0.001"
                value={gridEf}
                onChange={(e) => setGridEf(e.target.value)}
              />
            </div>
            <div className="pf-field span-full">
              <div className="pf-form-actions" style={{ marginTop: 0 }}>
                <button type="submit" className="primary">
                  Add site (local only)
                </button>
              </div>
            </div>
          </form>

          <div className="pf-table-wrap">
            <table className="pf-table">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Location</th>
                  <th>Grade &amp; furnace</th>
                  <th className="num">Solar kW</th>
                  <th>Origin</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {state.sites.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>
                      <span className="pf-cell-sub">{s.code}</span>
                    </td>
                    <td>
                      {s.city}, {s.state}
                    </td>
                    <td>
                      {s.metalGrade}
                      <span className="pf-cell-sub">{s.furnaceType}</span>
                    </td>
                    <td className="num">{num(s.solarCapacityKw)}</td>
                    <td>
                      <span
                        className={`pf-badge ${s.origin === "fictional_demo" ? "demo" : "local"}`}
                      >
                        {s.origin === "fictional_demo"
                          ? "Fictional demo"
                          : "Local entry"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="pf-btn-danger"
                        style={{ minHeight: 28, padding: "4px 8px", fontSize: 12 }}
                        onClick={() => requestDeleteSite(s.id)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {state.sites.length === 0 && (
                  <tr>
                    <td colSpan={6}>No sites yet. Add one above or reset demo data.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === "monthly" && (
        <div className="pf-stack">
          <form onSubmit={handleAddMonthly}>
            <div className="pf-form-grid">
              <div className="pf-field">
                <label htmlFor="pf-m-site">Site *</label>
                <select
                  id="pf-m-site"
                  value={activeMSiteId}
                  onChange={(e) => setMSiteId(e.target.value)}
                >
                  {state.sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-month">Month (YYYY-MM) *</label>
                <input
                  id="pf-m-month"
                  type="month"
                  required
                  value={mMonth}
                  onChange={(e) => setMMonth(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-good">Good castings (tonnes) *</label>
                <input
                  id="pf-m-good"
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={goodTonnes}
                  onChange={(e) => setGoodTonnes(e.target.value)}
                  placeholder="e.g. 520"
                />
              </div>

              <div className="pf-field">
                <label htmlFor="pf-m-grid">Grid import (kWh) *</label>
                <input
                  id="pf-m-grid"
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={gridKwh}
                  onChange={(e) => setGridKwh(e.target.value)}
                  placeholder="e.g. 340000"
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-solar">Solar self-consumed (kWh)</label>
                <input
                  id="pf-m-solar"
                  type="number"
                  min="0"
                  step="any"
                  value={solarKwh}
                  onChange={(e) => setSolarKwh(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-dg">DG backup (kWh)</label>
                <input
                  id="pf-m-dg"
                  type="number"
                  min="0"
                  step="any"
                  value={dgKwh}
                  onChange={(e) => setDgKwh(e.target.value)}
                />
              </div>

              <div className="pf-field">
                <label htmlFor="pf-m-melt">Feeder: Melting (kWh)</label>
                <input
                  id="pf-m-melt"
                  type="number"
                  min="0"
                  step="any"
                  value={meltingKwh}
                  onChange={(e) => setMeltingKwh(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-hold">Feeder: Holding (kWh)</label>
                <input
                  id="pf-m-hold"
                  type="number"
                  min="0"
                  step="any"
                  value={holdingKwh}
                  onChange={(e) => setHoldingKwh(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-ht">Feeder: Heat treat (kWh)</label>
                <input
                  id="pf-m-ht"
                  type="number"
                  min="0"
                  step="any"
                  value={heatTreatKwh}
                  onChange={(e) => setHeatTreatKwh(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-comp">Feeder: Compressors (kWh)</label>
                <input
                  id="pf-m-comp"
                  type="number"
                  min="0"
                  step="any"
                  value={compressorsKwh}
                  onChange={(e) => setCompressorsKwh(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-aux">Feeder: Auxiliaries (kWh)</label>
                <input
                  id="pf-m-aux"
                  type="number"
                  min="0"
                  step="any"
                  value={auxKwh}
                  onChange={(e) => setAuxKwh(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-liq">Liquid metal (tonnes, optional)</label>
                <input
                  id="pf-m-liq"
                  type="number"
                  min="0"
                  step="any"
                  value={liquidTonnes}
                  onChange={(e) => setLiquidTonnes(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-pf">Avg power factor (0–1)</label>
                <input
                  id="pf-m-pf"
                  type="number"
                  min="0"
                  max="1"
                  step="0.01"
                  value={powerFactor}
                  onChange={(e) => setPowerFactor(e.target.value)}
                  placeholder="e.g. 0.95"
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-bill">Electricity bill (₹, optional)</label>
                <input
                  id="pf-m-bill"
                  type="number"
                  min="0"
                  step="any"
                  value={billRs}
                  onChange={(e) => setBillRs(e.target.value)}
                />
              </div>
              <div className="pf-field">
                <label htmlFor="pf-m-notes">Notes (optional)</label>
                <input
                  id="pf-m-notes"
                  value={mNotes}
                  onChange={(e) => setMNotes(e.target.value)}
                  placeholder="Outage, alloy change, meter swap…"
                />
              </div>
            </div>

            <div className="pf-live-preview" aria-live="polite">
              <span>
                <strong>Live balance preview:</strong> Supply{" "}
                {num(livePreviewBalance.totalSupplyKwh)} kWh vs sub-metered{" "}
                {num(livePreviewBalance.subMeteredKwh)} kWh
              </span>
              <span>
                Residual:{" "}
                <strong>
                  {livePreviewBalance.residualKwh < 0 ? "−" : ""}
                  {num(Math.abs(livePreviewBalance.residualKwh))} kWh
                  {livePreviewBalance.absResidualPct !== null
                    ? ` (${num(livePreviewBalance.absResidualPct, 1)}%)`
                    : ""}
                </strong>
              </span>
              <span className={`pf-badge ${livePreviewBalance.status}`}>
                {livePreviewBalance.status.replace("_", " ")}
              </span>
            </div>

            <div className="pf-form-actions">
              <button type="submit" className="primary" disabled={!activeMSiteId}>
                Save monthly record (replaces same site/month)
              </button>
            </div>
          </form>

          <div className="pf-table-wrap">
            <table className="pf-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Site</th>
                  <th className="num">Supply kWh</th>
                  <th className="num">Good t</th>
                  <th className="num">Closure</th>
                  <th>Origin</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {state.monthlyRecords
                  .slice()
                  .sort(
                    (a, b) =>
                      b.month.localeCompare(a.month) ||
                      a.siteId.localeCompare(b.siteId),
                  )
                  .map((r) => {
                    const bal = computeEnergyBalance(r);
                    return (
                      <tr key={r.id}>
                        <td>{formatMonthShort(r.month)}</td>
                        <td>{siteMap.get(r.siteId)?.name ?? r.siteId}</td>
                        <td className="num">{num(bal.totalSupplyKwh)}</td>
                        <td className="num">{num(r.goodTonnes, 1)}</td>
                        <td className="num">
                          {bal.closurePct !== null
                            ? `${num(bal.closurePct, 1)}%`
                            : "—"}
                        </td>
                        <td>
                          <span
                            className={`pf-badge ${r.origin === "fictional_demo" ? "demo" : "local"}`}
                          >
                            {r.origin === "fictional_demo"
                              ? "Fictional demo"
                              : "Local entry"}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="pf-btn-danger"
                            style={{ minHeight: 28, padding: "4px 8px", fontSize: 12 }}
                            onClick={() => handleDeleteMonthly(r.id)}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === "equipment" && (
        <form onSubmit={handleAddReading}>
          <div className="pf-form-grid">
            <div className="pf-field">
              <label htmlFor="pf-e-site">Site *</label>
              <select
                id="pf-e-site"
                value={activeESiteId}
                onChange={(e) => setESiteId(e.target.value)}
              >
                {state.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="pf-field">
              <label htmlFor="pf-e-asset">Asset name *</label>
              <input
                id="pf-e-asset"
                required
                value={eAssetName}
                onChange={(e) => setEAssetName(e.target.value)}
                placeholder="e.g. Furnace cooling pump #2"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-e-type">Asset type</label>
              <input
                id="pf-e-type"
                value={eAssetType}
                onChange={(e) => setEAssetType(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-e-metric">Metric</label>
              <select
                id="pf-e-metric"
                value={eMetric}
                onChange={(e) => setEMetric(e.target.value as HealthMetricKey)}
              >
                {(Object.keys(HEALTH_METRIC_META) as HealthMetricKey[]).map(
                  (k) => (
                    <option key={k} value={k}>
                      {HEALTH_METRIC_META[k].label} ({HEALTH_METRIC_META[k].unit})
                    </option>
                  ),
                )}
              </select>
            </div>
            <div className="pf-field">
              <label htmlFor="pf-e-month">Month (YYYY-MM) *</label>
              <input
                id="pf-e-month"
                type="month"
                required
                value={eMonth}
                onChange={(e) => setEMonth(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-e-val">
                Reading ({HEALTH_METRIC_META[eMetric].unit}) *
              </label>
              <input
                id="pf-e-val"
                type="number"
                step="any"
                required
                value={eValue}
                onChange={(e) => setEValue(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-e-warn">Watch threshold (optional)</label>
              <input
                id="pf-e-warn"
                type="number"
                step="any"
                value={eWarn}
                onChange={(e) => setEWarn(e.target.value)}
                placeholder={
                  HEALTH_METRIC_META[eMetric].defaultWarningThreshold !== null
                    ? String(HEALTH_METRIC_META[eMetric].defaultWarningThreshold)
                    : ""
                }
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-e-crit">Critical threshold (optional)</label>
              <input
                id="pf-e-crit"
                type="number"
                step="any"
                value={eCrit}
                onChange={(e) => setECrit(e.target.value)}
                placeholder={
                  HEALTH_METRIC_META[eMetric].defaultCriticalThreshold !== null
                    ? String(HEALTH_METRIC_META[eMetric].defaultCriticalThreshold)
                    : ""
                }
              />
            </div>
          </div>
          <p className="pf-cell-sub" style={{ marginTop: 10, fontSize: 12 }}>
            Note: Trend warnings stay gated as <em>Insufficient data</em> until
            at least 4 distinct monthly readings exist for the same site, asset,
            and metric.
          </p>
          <div className="pf-form-actions">
            <button type="submit" className="primary" disabled={!activeESiteId}>
              Save reading
            </button>
          </div>
        </form>
      )}

      {section === "actions" && (
        <form onSubmit={handleAddAction}>
          <div className="pf-form-grid">
            <div className="pf-field">
              <label htmlFor="pf-a-site">Site *</label>
              <select
                id="pf-a-site"
                value={activeASiteId}
                onChange={(e) => setASiteId(e.target.value)}
              >
                {state.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-month">Month *</label>
              <input
                id="pf-a-month"
                type="month"
                required
                value={aMonth}
                onChange={(e) => setAMonth(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-cat">Category</label>
              <select
                id="pf-a-cat"
                value={aCategory}
                onChange={(e) =>
                  setACategory(e.target.value as TeamAction["category"])
                }
              >
                <option value="melting">Melting</option>
                <option value="scheduling">Scheduling</option>
                <option value="compressed_air">Compressed air</option>
                <option value="power_quality">Power quality</option>
                <option value="metering">Metering</option>
                <option value="maintenance">Maintenance</option>
              </select>
            </div>
            <div className="pf-field span-full">
              <label htmlFor="pf-a-title">Action completed / planned *</label>
              <input
                id="pf-a-title"
                required
                value={aTitle}
                onChange={(e) => setATitle(e.target.value)}
                placeholder="e.g. Repaired 8 air header leaks during planned outage"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-team">Team or shift *</label>
              <input
                id="pf-a-team"
                required
                value={aTeam}
                onChange={(e) => setATeam(e.target.value)}
                placeholder="e.g. Utilities Team (Shift B)"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-person">Person (optional)</label>
              <input
                id="pf-a-person"
                value={aPerson}
                onChange={(e) => setAPerson(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-status">Status</label>
              <select
                id="pf-a-status"
                value={aStatus}
                onChange={(e) => setAStatus(e.target.value as ActionStatus)}
              >
                <option value="logged">Logged</option>
                <option value="submitted">Submitted</option>
                <option value="needs_evidence">Needs evidence</option>
                <option value="verified">Verified (requires evidence + verifier)</option>
              </select>
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-ev">Verification evidence ref</label>
              <input
                id="pf-a-ev"
                value={aEvidence}
                onChange={(e) => setAEvidence(e.target.value)}
                placeholder="Work order #, photo log, meter sheet"
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-ver">Verifier name (second person)</label>
              <input
                id="pf-a-ver"
                value={aVerifier}
                onChange={(e) => setAVerifier(e.target.value)}
              />
            </div>
            <div className="pf-field">
              <label htmlFor="pf-a-attr">Attribution boundary</label>
              <select
                id="pf-a-attr"
                value={aAttr}
                onChange={(e) => setAAttr(e.target.value as AttributionStatus)}
              >
                <option value="not_claimed">No causal saving claimed</option>
                <option value="correlational_only">
                  Correlational only (not credited)
                </option>
                <option value="mv_adjusted">
                  M&amp;V adjusted (ref required)
                </option>
              </select>
            </div>
            {aAttr === "mv_adjusted" && (
              <div className="pf-field">
                <label htmlFor="pf-a-mvref">M&amp;V baseline reference *</label>
                <input
                  id="pf-a-mvref"
                  value={aMvRef}
                  onChange={(e) => setAMvRef(e.target.value)}
                  placeholder="Report ID / regression spec"
                />
              </div>
            )}
            <div className="pf-field span-full">
              <label htmlFor="pf-a-obs">Observed note (optional)</label>
              <textarea
                id="pf-a-obs"
                value={aObserved}
                onChange={(e) => setAObserved(e.target.value)}
                placeholder="Document caveats (e.g. grade mix changed alongside action)."
              />
            </div>
          </div>
          <div className="pf-form-actions">
            <button type="submit" className="primary" disabled={!activeASiteId}>
              Save action
            </button>
          </div>
        </form>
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
