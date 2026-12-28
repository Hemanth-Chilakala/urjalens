import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  FileJson,
  FileSpreadsheet,
  Info,
  Lock,
  Printer,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { PageTitle, ProvenanceTag } from "../components/ui";
import "./EnergyXray.css";
import { CONTACT, STUDY_RS } from "./ownerFacts";
import { MIN_CD_HEADROOM_FACTOR, analyseEnergyXray } from "../xray/analysis.ts";
import {
  HEAT_LOG_TEMPLATE_CSV,
  LOAD_SURVEY_TEMPLATE_CSV,
  parseHeatLogCsv,
  parseLoadSurveyCsv,
} from "../xray/csv.ts";
import {
  fmtHourWindow,
  fmtMonthLabel,
  fmtNum,
  fmtPf,
  fmtRs,
  fmtRsWithPeriod,
  fmtTsShort,
} from "../xray/format.ts";
import {
  DEFAULT_OPTIMISER_ASSUMPTIONS,
  DEFAULT_OVERLAP_RULES,
  buildDefaultMeasures,
  optimiseRetrofits,
} from "../xray/optimiser.ts";
import {
  EMPTY_BILL,
  SIMULATED_CALENDAR,
  SIMULATED_METADATA,
  buildSimulatedBundle,
} from "../xray/sample.ts";
import { TN_HT_2025_26 } from "../xray/tariff.ts";
import {
  BandExposureChart,
  DiurnalProfileChart,
  HeatScatterChart,
  MonthlyMdChart,
} from "../xray/components/XrayCharts.tsx";
import { OptimiserSection } from "../xray/components/OptimiserSection.tsx";
import {
  PrintReport,
  downloadTextFile,
  triggerPrintReport,
} from "../xray/components/PrintReport.tsx";
import { TariffEditor } from "../xray/components/TariffEditor.tsx";
import type {
  AuditFinding,
  BillInput,
  BillNumberField,
  HeatLogDay,
  OptimiserAssumptions,
  ParsedSurvey,
  PlantCalendar,
  ReportMetadata,
  RetrofitMeasure,
  TariffConfig,
  TimestampLabel,
} from "../xray/types.ts";

type XrayTab =
  | "findings"
  | "tariff"
  | "overnight"
  | "bill"
  | "optimiser"
  | "report";

const TABS: Array<{ id: XrayTab; label: string }> = [
  { id: "findings", label: "Audit Findings" },
  { id: "tariff", label: "Tariff & Demand" },
  { id: "overnight", label: "Overnight & Heats" },
  { id: "bill", label: "Bill Reconciliation" },
  { id: "optimiser", label: "Budget Optimiser" },
  { id: "report", label: "Report & Export" },
];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MIN_CONTRACT_DEMAND_KVA = 10;
const MAX_CONTRACT_DEMAND_KVA = 50000;

/** Pick the highest-severity data warning so it appears right beside "Loaded". */
function pickMostSeriousWarning(warnings: readonly string[]): string | null {
  if (warnings.length === 0) return null;
  const rank = (w: string): number => {
    if (/more than ten times the contract demand/i.test(w)) return 100;
    if (/more than once with different readings/i.test(w)) return 97;
    if (/impossible kVAh < kWh/i.test(w)) return 95;
    if (/rows skipped/i.test(w)) return 90;
    if (/No valid kVAh or kvarh/i.test(w)) return 85;
    if (/missing apparent power/i.test(w)) return 80;
    if (/in the future/i.test(w)) return 75;
    if (/missing block/i.test(w)) return 70;
    if (/^Only \d+ day/i.test(w)) return 65;
    if (/30-minute intervals/i.test(w)) return 60;
    if (/not aligned/i.test(w)) return 50;
    if (/md_kva/i.test(w)) return 40;
    if (/duplicate timestamp/i.test(w)) return 30;
    if (/out-of-order/i.test(w)) return 25;
    if (/decimal points/i.test(w)) return 15;
    return 10;
  };
  let best = warnings[0];
  let bestRank = rank(best);
  for (let i = 1; i < warnings.length; i++) {
    const r = rank(warnings[i]);
    if (r > bestRank) {
      best = warnings[i];
      bestRank = r;
    }
  }
  return best;
}

function formatWarningSuffix(warnings: readonly string[]): string {
  const top = pickMostSeriousWarning(warnings);
  if (!top) return "";
  if (warnings.length === 1) {
    return ` — 1 data warning: ${top}`;
  }
  return ` — ${warnings.length} data warnings. Most serious: ${top}`;
}

function nullableNum(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Bill fields that "Fill with the file's own totals" copies. */
const COPIED_FIELDS: BillNumberField[] = [
  "billedKwh",
  "peakKwh",
  "nightKwh",
  "normalKwh",
  "billedKva",
  "pfCompensationRs",
  "harmonicsCompensationRs",
  "excessDemandLevyRs",
];

const KIND_LABEL: Record<AuditFinding["kind"], string> = {
  opportunity: "opportunity",
  exposure: "exposure, not a saving",
  risk: "risk",
  owner_option: "owner option",
  compliance: "compliance",
  data_quality: "data quality",
  info: "information",
};

export default function EnergyXray() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const heatInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<XrayTab>("findings");
  const [rawCsvText, setRawCsvText] = useState<string | null>(null);
  const [rawFileName, setRawFileName] = useState<string>("uploaded.csv");
  const [timestampLabel, setTimestampLabel] = useState<TimestampLabel>("start");
  const [survey, setSurvey] = useState<ParsedSurvey | null>(null);
  const [uploadError, setUploadError] = useState<string>("");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [statusHasWarnings, setStatusHasWarnings] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const [tariff, setTariff] = useState<TariffConfig>({
    ...TN_HT_2025_26,
    pfTiers: TN_HT_2025_26.pfTiers.map((t) => ({ ...t })),
    todWindows: TN_HT_2025_26.todWindows.map((w) => ({ ...w })),
  });
  const [calendar, setCalendar] = useState<PlantCalendar>({
    ...SIMULATED_CALENDAR,
    weeklyOffDays: [...SIMULATED_CALENDAR.weeklyOffDays],
    holidays: [],
  });
  const [cdInput, setCdInput] = useState<string>(
    String(SIMULATED_CALENDAR.contractDemandKva),
  );
  const [cdError, setCdError] = useState<string>("");
  const [holidaysText, setHolidaysText] = useState("");
  const [bill, setBill] = useState<BillInput>({ ...EMPTY_BILL });
  const [heatLog, setHeatLog] = useState<HeatLogDay[] | null>(null);
  const [metadata, setMetadata] = useState<ReportMetadata>({
    ...SIMULATED_METADATA,
    plantName: "",
    notes: "",
    reportRef: `XRAY-${new Date().toISOString().slice(0, 10)}`,
    reportDate: new Date().toISOString().slice(0, 10),
  });

  const [assumptionsConfirmed, setAssumptionsConfirmed] = useState(false);
  const [expandedFinding, setExpandedFinding] = useState<string | null>(
    "peak_exposure",
  );
  const [showTemplate, setShowTemplate] = useState(false);

  // Optimiser state
  const [optAssumptions, setOptAssumptions] = useState<OptimiserAssumptions>({
    ...DEFAULT_OPTIMISER_ASSUMPTIONS,
    gridEfTonPerMwh: TN_HT_2025_26.gridEfTonPerMwh,
  });
  const [customMeasures, setCustomMeasures] = useState<RetrofitMeasure[] | null>(
    null,
  );

  const analysis = useMemo(() => {
    if (!survey) return null;
    return analyseEnergyXray(survey, tariff, calendar, bill, heatLog, {
      assumptionsConfirmed,
    });
  }, [survey, tariff, calendar, bill, heatLog, assumptionsConfirmed]);

  const effectiveMeasures = useMemo(() => {
    if (customMeasures) return customMeasures;
    const library = buildDefaultMeasures(analysis);
    // Plant-wide meter data cannot establish feeder-specific savings. Require
    // site evidence before assigning a benefit to an uploaded survey.
    if (rawCsvText) return library.map(m => ({
      ...m, pinned: "out" as const, annualKwhSaved: 0, annualRsSaved: 0,
      annualCo2TonOverride: null, sourceLabel: "Enter site estimates", derivedFromXray: false,
    }));
    return library;
  }, [customMeasures, analysis, rawCsvText]);

  const optimiserResult = useMemo(
    () =>
      optimiseRetrofits(
        effectiveMeasures,
        DEFAULT_OVERLAP_RULES,
        optAssumptions,
      ),
    [effectiveMeasures, optAssumptions],
  );

  const handleTariffChange = (next: TariffConfig) => {
    setTariff(next);
    setOptAssumptions((prev) => ({
      ...prev,
      gridEfTonPerMwh: next.gridEfTonPerMwh,
    }));
  };

  const commitContractDemand = (raw: string): number => {
    const trimmed = raw.trim();
    const n = Number(trimmed);
    if (
      !trimmed ||
      !Number.isFinite(n) ||
      n < MIN_CONTRACT_DEMAND_KVA ||
      n > MAX_CONTRACT_DEMAND_KVA
    ) {
      setCdError(
        `Enter a contract demand between ${fmtNum(MIN_CONTRACT_DEMAND_KVA)} and ${fmtNum(MAX_CONTRACT_DEMAND_KVA)} kVA. Keeping ${fmtNum(calendar.contractDemandKva)} kVA.`,
      );
      return calendar.contractDemandKva;
    }
    const valid = Math.round(n * 10) / 10;
    setCalendar((c) => ({ ...c, contractDemandKva: valid }));
    setCdInput(String(valid));
    setCdError("");
    return valid;
  };

  const clearSurveyOnUploadError = (fileName: string, reason: string) => {
    const prevLabel = survey?.label ?? null;
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (heatInputRef.current) heatInputRef.current.value = "";
    setSurvey(null);
    setRawCsvText(null);
    setHeatLog(null);
    setCustomMeasures(null);
    setBill({ ...EMPTY_BILL });
    setAssumptionsConfirmed(false);
    setStatusMessage("");
    setStatusHasWarnings(false);
    const cleanedReason = reason.endsWith(".") ? reason : `${reason}.`;
    setUploadError(
      prevLabel
        ? `Could not load "${fileName}": ${cleanedReason} Previous results (${prevLabel}) were cleared.`
        : `Could not load "${fileName}": ${cleanedReason}`,
    );
  };

  const parseAndLoadCsv = (
    text: string,
    fileName: string,
    labelMode: TimestampLabel,
  ) => {
    try {
      const parsed = parseLoadSurveyCsv(text, {
        fileName,
        label: fileName,
        provenance: "measured",
        timestampLabel: labelMode,
        contractDemandKva: calendar.contractDemandKva,
      });
      setRawCsvText(text);
      setRawFileName(fileName);
      setSurvey(parsed);
      setHeatLog(null);
      setCustomMeasures(null);
      setUploadError("");
      const warnSuffix = formatWarningSuffix(parsed.validation.warnings);
      setStatusHasWarnings(parsed.validation.warnings.length > 0);
      setStatusMessage(
        `Loaded ${fmtNum(parsed.validation.validBlocks)} ${parsed.validation.intervalMin}-min blocks (${fmtNum(parsed.validation.coveragePct, 1)}% coverage) locally in your browser${warnSuffix || "."}`,
      );
      if (text !== rawCsvText || fileName !== rawFileName) {
        setAssumptionsConfirmed(false);
        setBill({ ...EMPTY_BILL });
        setMetadata((m) => ({ ...m, plantName: "Uploaded plant", city: "", state: "", contactName: "", notes: "",
          reportRef: "XRAY-" + new Date().toISOString().slice(0,10) }));
      }
      setExpandedFinding(parsed.validation.hasReactiveData ? "peak_exposure" : "night_baseload");
    } catch (err) {
      clearSurveyOnUploadError(
        fileName,
        err instanceof Error ? err.message : "Could not parse the uploaded CSV.",
      );
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name)) {
      clearSurveyOnUploadError(
        file.name,
        "Please select a .csv or .txt load-survey file.",
      );
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      clearSurveyOnUploadError(
        file.name,
        "Choose a survey up to 10 MB. Split larger exports by year.",
      );
      return;
    }
    const text = await file.text();
    parseAndLoadCsv(text, file.name, timestampLabel);
  };

  const handleTimestampLabelChange = (mode: TimestampLabel) => {
    setTimestampLabel(mode);
    if (rawCsvText && survey) {
      parseAndLoadCsv(rawCsvText, rawFileName, mode);
    }
  };

  const handleHeatFileSelected = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseHeatLogCsv(text);
      setHeatLog(parsed);
      setUploadError("");
      setStatusHasWarnings(false);
      setStatusMessage(`Loaded ${parsed.length} daily heat-log row(s) locally.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not parse heat log CSV.";
      setUploadError(
        survey
          ? `Could not load heat log "${file.name}": ${msg} The meter survey (${survey.label}) below is unchanged.`
          : `Could not load heat log "${file.name}": ${msg}`,
      );
    }
  };

  const loadSimulatedExample = () => {
    const bundle = buildSimulatedBundle();
    setSurvey(bundle.survey);
    setHeatLog(bundle.heatLog);
    setCalendar(bundle.calendar);
    setCdInput(String(bundle.calendar.contractDemandKva));
    setCdError("");
    setAssumptionsConfirmed(true);
    setHolidaysText("");
    setMetadata(bundle.metadata);
    setRawCsvText(null);
    setRawFileName(bundle.survey.validation.fileName);
    setBill({ ...EMPTY_BILL });
    setCustomMeasures(null);
    setUploadError("");
    const warnSuffix = formatWarningSuffix(bundle.survey.validation.warnings);
    setStatusHasWarnings(bundle.survey.validation.warnings.length > 0);
    setStatusMessage(
      `Loaded the simulated sample plant (Aug–Nov 2026, 15-min blocks; all numbers are simulated)${warnSuffix || "."}`,
    );
    setExpandedFinding("night_baseload");
    setTab("findings");
  };

  const downloadSampleCsv = () => {
    const bundle = buildSimulatedBundle();
    downloadTextFile(
      "urjalens-sample-load-survey-28d-simulated.csv",
      bundle.sampleCsv28d,
      "text/csv;charset=utf-8",
    );
    setStatusHasWarnings(false);
    setStatusMessage("Downloaded a 28-day simulated 15-minute sample file. If you upload it, it is read like your own file: no saving is assumed until you enter site estimates.");
  };

  const clearData = () => {
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (heatInputRef.current) heatInputRef.current.value = "";
    setMetadata((m) => ({ ...m, plantName: "", city: "", state: "", contactName: "", notes: "", reportRef: "" }));
    setRawFileName("uploaded.csv");
    setHolidaysText("");
    setCalendar({ ...SIMULATED_CALENDAR, holidays: [] });
    setCdInput(String(SIMULATED_CALENDAR.contractDemandKva));
    setCdError("");
    setAssumptionsConfirmed(false);
    setSurvey(null);
    setRawCsvText(null);
    setHeatLog(null);
    setCustomMeasures(null);
    setBill({ ...EMPTY_BILL });
    setUploadError("");
    setStatusHasWarnings(false);
    setStatusMessage("Cleared the survey, heat log, site details and bill. Tariff and planning settings remain.");
  };

  /** A typed value is the user's own; it no longer counts as copied. */
  const editBill = (patch: Partial<BillInput>) =>
    setBill((b) => ({
      ...b,
      ...patch,
      copied: b.copied?.filter((k) => !(k in patch)),
    }));

  const fillBillFromSelectedMonth = () => {
    if (!analysis) return;
    const target =
      bill.month !== "all"
        ? analysis.monthly.find((m) => m.month === bill.month)
        : null;
    if (target) {
      setBill({
        ...bill,
        billedKwh: Math.round(target.totalKwh),
        peakKwh: Math.round(target.peakKwh),
        nightKwh: Math.round(target.nightKwh),
        normalKwh: Math.round(target.normalKwh + target.solarKwh),
        billedKva:
          target.billableKva != null ? Number(target.billableKva.toFixed(1)) : null,
        pfCompensationRs:
          target.pfPenaltyRs != null ? Math.round(target.pfPenaltyRs) : null,
        harmonicsCompensationRs: 0,
        excessDemandLevyRs: 0,
        copied: COPIED_FIELDS,
      });
    } else {
      setBill({
        ...bill,
        billedKwh: Math.round(analysis.totalKwh),
        peakKwh: Math.round(
          analysis.bandTotals.find((b) => b.band === "peak")?.kwh ?? 0,
        ),
        nightKwh: Math.round(
          analysis.bandTotals.find((b) => b.band === "night")?.kwh ?? 0,
        ),
        normalKwh: Math.round(
          (analysis.bandTotals.find((b) => b.band === "normal")?.kwh ?? 0) +
            (analysis.bandTotals.find((b) => b.band === "solar")?.kwh ?? 0),
        ),
        billedKva: analysis.monthly.reduce<number | null>(
          (acc, m) =>
            m.billableKva == null
              ? acc
              : acc == null
                ? Number(m.billableKva.toFixed(1))
                : Math.max(acc, Number(m.billableKva.toFixed(1))),
          null,
        ),
        pfCompensationRs:
          analysis.totalPfPenaltyRs != null
            ? Math.round(analysis.totalPfPenaltyRs)
            : null,
        harmonicsCompensationRs: 0,
        excessDemandLevyRs: 0,
        copied: COPIED_FIELDS,
      });
    }
  };

  const toggleOffDay = (dow: number) => {
    setCalendar((prev) => {
      const exists = prev.weeklyOffDays.includes(dow);
      return {
        ...prev,
        weeklyOffDays: exists
          ? prev.weeklyOffDays.filter((d) => d !== dow)
          : [...prev.weeklyOffDays, dow].sort(),
      };
    });
  };

  const updateHolidays = (raw: string) => {
    setHolidaysText(raw);
    const parsed = raw
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));
    setCalendar((prev) => ({ ...prev, holidays: parsed }));
  };

  const exportJsonSummary = () => {
    if (!analysis || !survey) return;
    const payload = {
      generatedAt: new Date().toISOString(),
      privacy: "Processed locally in browser; no server upload",
      metadata,
      provenance: survey.provenance,
      assumptionsConfirmed,
      validation: survey.validation,
      tariff,
      calendar,
      bill,
      analysis: {
        periodLabel: analysis.periodLabel,
        totalKwh: analysis.totalKwh,
        peakShare: analysis.peakShare,
        peakPremiumRs: analysis.peakPremiumRs,
        nightRebateRs: analysis.nightRebateRs,
        overallBillingPf: analysis.overallBillingPf,
        totalCo2Tonnes: analysis.totalCo2Tonnes,
        metering: analysis.metering,
        findings: analysis.findings,
        bandTotals: analysis.bandTotals,
        monthly: analysis.monthly,
        reconciliation: analysis.reconciliation,
      },
      optimiser: {
        impactBasis: "planning_assumption",
        assumptions: optAssumptions,
        solver: optimiserResult.solver,
        best: optimiserResult.best,
        zeroCostOnly: optimiserResult.zeroCostOnly,
      },
    };
    downloadTextFile(
      `urjalens-xray-summary-${metadata.reportDate || "export"}.json`,
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8",
    );
  };

  const worstAnomaly = analysis?.nightBaseLoad.anomalies[0] ?? null;
  const cdNote = (() => {
    const c = analysis?.cdCandidates ?? [];
    if (!c.length) return null;
    const floor = calendar.contractDemandKva * tariff.demandFloorShare;
    const same = c.every((x) => Math.abs(x.annualSavingCompleteMonthsRs - c[0].annualSavingCompleteMonthsRs) < 1);
    const safe = c[0].peakMdAllKva * MIN_CD_HEADROOM_FACTOR;
    const parts: string[] = [];
    if (same && c[0].annualSavingCompleteMonthsRs > 0)
      parts.push(
        `Every candidate gives the same ${fmtRs(c[0].annualSavingCompleteMonthsRs)} a year: on the complete months the bill cannot fall below the highest complete month, ${fmtNum(c[0].peakMdCompleteKva, 0)} kVA, so only ${fmtNum(floor - c[0].peakMdCompleteKva, 0)} kVA of today's ${fmtNum(floor, 0)} kVA floor can be saved, whatever the new contract demand.`,
      );
    if (safe > calendar.contractDemandKva)
      parts.push(
        `The minimum safe contract demand, ${fmtNum(safe, 0)} kVA, is 10% above the highest load in the file (${fmtNum(c[0].peakMdAllKva, 1)} kVA). It sits above today's ${fmtNum(calendar.contractDemandKva)} kVA, so there is no safe room to cut, and no cut is recommended. It does not mean you should raise it.`,
      );
    return parts.join(" ") || null;
  })();
  // The cards above the tabs show only what the file itself shows.
  const nightAnomalies = analysis?.nightBaseLoad.anomalies ?? [];
  const nightAnomalyRs = nightAnomalies.reduce((s, a) => s + a.estCostRs, 0);

  return (
    <div className="xray-page">
      <div className="xray-screen-only">
        <PageTitle
          title="Energy X-Ray"
          description="Drop in the 15 or 30 minute load survey of your HT meter. See where the money goes and what to fix first. To get the file, ask your electricity company or your integrator for the load survey of the same months as your bills."
          badge={
            <span className="xray-privacy-badge">
              <Lock size={12} /> Your file stays in this browser
            </span>
          }
        >
          <button type="button" onClick={loadSimulatedExample}>
            <Sparkles size={15} /> Try simulated example
          </button>
          {survey && analysis && (
            <button
              type="button"
              className="primary"
              onClick={() => triggerPrintReport(metadata)}
            >
              <Printer size={15} /> Print / Save PDF
            </button>
          )}
        </PageTitle>

        {/* Privacy & Upload Hero */}
        <section className="card xray-upload-card">
          <div className="xray-upload-grid">
            <div
              className={`xray-dropzone${isDragOver ? " dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                void handleFileSelected(e.dataTransfer.files[0]);
              }}
            >
              <Upload size={26} color="#0b3d2e" />
              <div>
                <strong>Drop a 15- or 30-minute meter file here (CSV)</strong>
                <p className="small">
                  Nothing is uploaded. Dates can be 2026-11-28 or 28/11/2026.
                </p>
              </div>
              <div className="button-row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.txt"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Upload load survey CSV file"
                  onChange={(e) => {
                    void handleFileSelected(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className="primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FileSpreadsheet size={15} /> Choose CSV file
                </button>
                {survey && (
                  <button type="button" onClick={clearData}>
                    <Trash2 size={15} /> Clear data
                  </button>
                )}
              </div>
              <div className="xray-upload-options">
                <label className="xray-inline-select">
                  <span>Timestamp convention</span>
                  <select
                    value={timestampLabel}
                    onChange={(e) =>
                      handleTimestampLabelChange(e.target.value as TimestampLabel)
                    }
                  >
                    <option value="start">Start-labelled (e.g. 06:00 = 06:00–06:15)</option>
                    <option value="end">End-labelled (e.g. 06:15 = 06:00–06:15, meter export)</option>
                  </select>
                </label>
                <label className="xray-inline-select">
                  <span>Contract demand (kVA)</span>
                  <input
                    id="xray-contract-demand-input"
                    type="text"
                    inputMode="decimal"
                    value={cdInput}
                    aria-invalid={cdError ? "true" : undefined}
                    aria-describedby={cdError ? "xray-cd-error" : undefined}
                    onChange={(e) => {
                      setCdInput(e.target.value);
                      if (cdError) setCdError("");
                    }}
                    onBlur={() => commitContractDemand(cdInput)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitContractDemand(cdInput);
                      }
                    }}
                  />
                  {cdError && (
                    <span
                      id="xray-cd-error"
                      role="alert"
                      className="small"
                      style={{ color: "#9e2626", fontWeight: 500 }}
                    >
                      {cdError}
                    </span>
                  )}
                </label>
              </div>
            </div>

            <div className="xray-template-box">
              <div className="xray-template-head">
                <strong>Templates & sample data</strong>
                <span className="provenance assumption"><span />No hardware</span>
              </div>
              <p className="small">
                Columns: <code>timestamp, kwh, kvah, kvarh_lag, kvarh_lead</code> (also accepts <code>kw</code>, <code>kva</code>, or <code>pf</code>).
              </p>
              <div className="button-row">
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      "urjalens-load-survey-template.csv",
                      LOAD_SURVEY_TEMPLATE_CSV,
                      "text/csv;charset=utf-8",
                    )
                  }
                >
                  <Download size={14} /> Template CSV
                </button>
                <button type="button" onClick={downloadSampleCsv}>
                  <Download size={14} /> Sample CSV (28d)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      "urjalens-heat-log-template.csv",
                      HEAT_LOG_TEMPLATE_CSV,
                      "text/csv;charset=utf-8",
                    )
                  }
                >
                  <Download size={14} /> Heat log CSV
                </button>
                <button
                  type="button"
                  onClick={() => setShowTemplate(!showTemplate)}
                  aria-expanded={showTemplate}
                >
                  {showTemplate ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {showTemplate ? "Hide format" : "Show format"}
                </button>
              </div>
              {showTemplate && (
                <pre className="xray-template-pre">{LOAD_SURVEY_TEMPLATE_CSV}</pre>
              )}
              <div className="xray-heat-upload">
                <input
                  ref={heatInputRef}
                  type="file"
                  accept=".csv,.txt"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Upload optional daily heat log CSV"
                  onChange={(e) => {
                    void handleHeatFileSelected(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => heatInputRef.current?.click()}
                  disabled={!survey}
                >
                  <Upload size={13} />{" "}
                  {heatLog
                    ? `Heat log: ${heatLog.length} days (replace)`
                    : "Optional: Upload heat log CSV"}
                </button>
              </div>
            </div>
          </div>

          {uploadError && (
            <div className="xray-banner error" role="alert">
              <AlertTriangle size={15} /> <span>{uploadError}</span>
            </div>
          )}
          {statusMessage && !uploadError && (
            <div
              className={`xray-banner ${statusHasWarnings ? "warning" : "good"}`}
              role="status"
            >
              {statusHasWarnings ? (
                <AlertTriangle size={15} />
              ) : (
                <ShieldCheck size={15} />
              )}{" "}
              <span>{statusMessage}</span>
            </div>
          )}
        </section>

        {/* Empty welcome state before data is loaded */}
        {!survey || !analysis ? (
          <section className="card xray-welcome section-gap">
            <div className="card-body">
              <div className="xray-welcome-grid">
                <div>
                  <h2>No hardware needed</h2>
                  <p className="muted" style={{ marginTop: 6 }}>
                    It checks what you pay in peak hours, whether your contract demand fits, power factor, and what runs at night. Then it picks the repairs that fit your budget.
                  </p>
                  <p className="small" style={{ marginTop: 10 }}>
                    This free check reads the file in your browser, and the file
                    stays there. The paid {fmtRs(STUDY_RS, false)} study is separate:
                    with your written permission we take the file, visit the site,
                    check the data, match it against your bill and heat log, and go
                    through what to do with you, about 3.5 working days of our time
                    over two to three weeks. No file yet? Write to{" "}
                    <a href={`mailto:${CONTACT}`}>{CONTACT}</a> and ask how to log it.
                  </p>
                </div>
                <div className="xray-welcome-note">
                  <strong>Before you rely on it</strong>
                  <p className="small">
                    &ldquo;Try simulated example&rdquo; loads a made-up sample plant,
                    separate from the plant on the other pages. No customer has used
                    this yet. Rates are from TNERC HT Tariff I (T.O. 7 of 2026); check
                    them against your own bill.
                  </p>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <>
            {/* Simulation Disclosure Banner */}
            {survey.provenance === "simulated" && (
              <div className="xray-banner warning section-gap" role="note">
                <Info size={16} />
                <span>
                  <strong>SIMULATED SAMPLE PLANT · NOT A REAL CUSTOMER.</strong> A made-up 15-minute meter file for a separate sample plant, not the plant on the other pages. The findings come from this file. Repair costs and savings under Budget Optimiser are planning values, not from the file.
                </span>
              </div>
            )}

            {/* Unconfirmed Site Assumptions Banner */}
            {!assumptionsConfirmed && (
              <div className="xray-banner warning section-gap" role="alert">
                <AlertTriangle size={16} />
                <div style={{ flex: 1 }}>
                  <div>
                    <strong>Unconfirmed site assumptions.</strong> Imported files inherit the sample plant&apos;s contract demand ({fmtNum(calendar.contractDemandKva)} kVA), shift hours ({fmtHourWindow(calendar.shiftStartHour, calendar.shiftEndHour)}), off-days ({calendar.weeklyOffDays.length > 0 ? calendar.weeklyOffDays.map((d) => WEEKDAYS[d]).join(", ") : "None"}), and tariff ({tariff.name}). Demand floor, overnight base-load, and printable report figures rely on these values, and contract-demand recommendations are withheld until explicitly confirmed.
                  </div>
                  <div className="button-row" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => setAssumptionsConfirmed(true)}
                    >
                      <ShieldCheck size={14} /> Confirm contract, shifts &amp; tariff
                    </button>
                    <button type="button" onClick={() => setTab("overnight")}>
                      Edit shifts &amp; calendar
                    </button>
                    <button type="button" onClick={() => setTab("tariff")}>
                      Edit tariff &amp; demand
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Data Validation & Gap Strip */}
            <section className="card section-gap xray-validation-strip">
              <div className="xray-val-row">
                <div className="xray-val-main">
                  <strong>{survey.label}</strong>
                  <span className={`chip ${survey.validation.status === "good" ? "good" : survey.validation.status === "partial" ? "warning" : "critical"}`}>
                    Coverage {fmtNum(survey.validation.coveragePct, 1)}%
                  </span>
                  <span className="chip info">{survey.validation.intervalMin}-min blocks</span>
                  <ProvenanceTag value={survey.provenance} />
                  {survey.validation.missingBlocks > 0 && (
                    <span className="chip warning">
                      {survey.validation.missingBlocks} missing block(s) (not filled)
                    </span>
                  )}
                  {!survey.validation.hasReactiveData && (
                    <span className="chip critical">No kVAh/kvarh — PF & kVA unavailable</span>
                  )}
                </div>
                <span className="small">
                  {fmtNum(survey.validation.validBlocks)} valid · {fmtNum(survey.validation.daysSpanned)} days ·{" "}
                  {survey.validation.timestampLabel}-labelled · reactive: {survey.validation.reactiveSource}
                </span>
              </div>
              {survey.validation.warnings.length > 0 && (
                <details className="xray-val-details">
                  <summary>
                    Data quality notes & gaps ({survey.validation.warnings.length} notice(s)
                    {survey.validation.gaps.length > 0 ? `, ${survey.validation.gaps.length} gap window(s)` : ""})
                  </summary>
                  <ul className="xray-bullet-list">
                    {survey.validation.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                  {survey.validation.gaps.length > 0 && (
                    <div className="table-scroll" style={{ marginTop: 8 }}>
                      <table className="xray-compact-table">
                        <thead>
                          <tr>
                            <th>Gap start</th>
                            <th>Gap end</th>
                            <th>Missing blocks</th>
                            <th>Missing minutes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {survey.validation.gaps.map((g, i) => (
                            <tr key={i}>
                              <td>{fmtTsShort(g.startTs)}</td>
                              <td>{fmtTsShort(g.endTs)}</td>
                              <td>{g.missingBlocks}</td>
                              <td>{g.missingMinutes} min</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {survey.validation.issues.length > 0 && (
                    <div className="table-scroll" style={{ marginTop: 8 }}>
                      <table className="xray-compact-table">
                        <thead>
                          <tr>
                            <th>Row</th>
                            <th>Reason</th>
                            <th>Snippet</th>
                          </tr>
                        </thead>
                        <tbody>
                          {survey.validation.issues.slice(0, 8).map((iss, i) => (
                            <tr key={i}>
                              <td>{iss.row}</td>
                              <td>{iss.reason}</td>
                              <td><code>{iss.raw}</code></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </details>
              )}
            </section>

            {/* Executive KPI Cards */}
            <div className="metric-grid four section-gap">
              <section className="card metric">
                <div className="metric-label">
                  Peak energy share
                  <ProvenanceTag value="modelled" />
                </div>
                <div className="metric-value">
                  {fmtNum(analysis.peakShare * 100, 1)}
                  <span>%</span>
                </div>
                <div className="metric-note">
                  Peak premium {fmtRs(analysis.peakPremiumRs)} (period) · Total {fmtNum(analysis.totalKwh)} kWh
                </div>
              </section>
              <section className="card metric">
                <div className="metric-label">
                  Max recorded MD
                  <ProvenanceTag value={survey.provenance} />
                </div>
                <div className="metric-value">
                  {analysis.topDemandBlocks[0]?.kva != null
                    ? fmtNum(analysis.topDemandBlocks[0].kva, 1)
                    : fmtNum(analysis.topDemandBlocks[0]?.kw, 1)}
                  <span>{analysis.topDemandBlocks[0]?.kva != null ? "kVA" : "kW"}</span>
                </div>
                <div className="metric-note">
                  {fmtTsShort(analysis.topDemandBlocks[0]?.ts ?? "")} · Floor{" "}
                  {fmtNum(calendar.contractDemandKva * tariff.demandFloorShare)} kVA
                </div>
              </section>
              <section className="card metric">
                <div className="metric-label">
                  Billing PF
                  <ProvenanceTag value={survey.provenance} />
                </div>
                <div className="metric-value">{fmtPf(analysis.overallBillingPf)}</div>
                <div className="metric-note">
                  {analysis.totalPfPenaltyRs != null && analysis.totalPfPenaltyRs > 0
                    ? `Compensation: ${fmtRs(analysis.totalPfPenaltyRs, false)}`
                    : analysis.overallBillingPf != null
                      ? `₹0 compensation (≥ ${tariff.pfPenaltyBelow.toFixed(2)})`
                      : "Needs kVAh or kvarh"}
                  {analysis.overallBillingPf != null &&
                    analysis.overallPfCoveragePct < 99.95 &&
                    ` (${fmtNum(analysis.overallPfCoveragePct, 1)}% intervals covered)`}
                </div>
              </section>
              <section className="card metric">
                <div className="metric-label">
                  Unexplained night load
                  <ProvenanceTag value={survey.provenance} />
                </div>
                <div className="metric-value">
                  {nightAnomalies.length > 0 ? fmtRs(nightAnomalyRs, false) : "None"}
                  {nightAnomalies.length > 0 && <span>(period)</span>}
                </div>
                <div className="metric-note">
                  {nightAnomalies.length > 0
                    ? `${nightAnomalies.length} night(s) above the normal ${fmtNum(analysis.nightBaseLoad.baselineNightMedianKw, 1)} kW · walk the plant first`
                    : analysis.nightBaseLoad.baselineNightMedianKw != null
                      ? `A normal night draws ${fmtNum(analysis.nightBaseLoad.baselineNightMedianKw, 1)} kW`
                      : "Not enough night blocks in the file"}
                </div>
              </section>
            </div>

            {/* Accessible Tab Bar */}
            <nav
              className="xray-tablist section-gap"
              role="tablist"
              aria-label="Energy X-Ray sections"
            >
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={`xray-tab${tab === t.id ? " active" : ""}`}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </nav>

            {/* Tab Panels */}
            <div className="xray-tabpanel" role="tabpanel">
              {tab === "findings" && (
                <>
                  {/* Metering Decision Banner */}
                  <section className="card xray-decision-card">
                    <div className="xray-decision-main">
                      <div>
                        <span className="eyebrow">Recommended next step</span>
                        <h2>{analysis.metering.firstStep}</h2>
                        <p className="small" style={{ marginTop: 4 }}>
                          {analysis.metering.rationale.join(" ")}
                          {analysis.metering.decision !== "stop" &&
                            ` ${analysis.metering.firstStep.startsWith("Investigate") ? "If that does not explain it: " : ""}${analysis.metering.label} · ${analysis.metering.costRangeLabel}.`}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => setTab("optimiser")}
                      >
                        Planning values, not from your file
                      </button>
                    </div>
                    {analysis.metering.triggers.length > 0 && (
                      <div className="xray-trigger-row">
                        {analysis.metering.triggers.map((tr, i) => (
                          <span key={i} className="chip warning">
                            {tr}
                          </span>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Audit Findings Accordion */}
                  <section className="card section-gap">
                    <header className="card-header">
                      <div>
                        <h2>Energy audit findings with evidence</h2>
                        <p>
                          Generated live from the loaded CSV, active tariff rules, plant calendar, bill fields, and heat log.
                        </p>
                      </div>
                      <span className="chip info">{analysis.findings.length} findings</span>
                    </header>
                    <div className="card-body xray-findings-list">
                      {analysis.findings.map((f) => {
                        const open = expandedFinding === f.id;
                        return (
                          <article
                            key={f.id}
                            className={`xray-finding severity-${f.severity}`}
                          >
                            <button
                              type="button"
                              className="xray-finding-head"
                              aria-expanded={open}
                              onClick={() => setExpandedFinding(open ? null : f.id)}
                            >
                              <span className="xray-finding-num">{f.number}</span>
                              <div className="xray-finding-title">
                                <div className="xray-finding-tags">
                                  <strong>{f.title}</strong>
                                  <span
                                    className={`chip ${
                                      f.severity === "critical"
                                        ? "critical"
                                        : f.severity === "warning"
                                          ? "warning"
                                          : "info"
                                    }`}
                                  >
                                    {f.severity}
                                  </span>
                                  <span className="chip neutral">{KIND_LABEL[f.kind]}</span>
                                  <ProvenanceTag value={f.provenance} />
                                </div>
                                <p className="small">{f.summary}</p>
                              </div>
                              <div className="xray-finding-impact">
                                {f.rsImpact != null ? (
                                  <strong>{fmtRsWithPeriod(f.rsImpact, f.rsPeriod, true)}</strong>
                                ) : (
                                  <span>—</span>
                                )}
                                <small>{f.confidence} conf.</small>
                              </div>
                              {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                            </button>
                            {open && (
                              <div className="xray-finding-body">
                                <p>
                                  <strong>Recommended action:</strong> {f.recommendation}
                                </p>
                                <p className="small">
                                  <strong>Basis:</strong> {f.rsBasis}
                                </p>
                                {f.evidence.length > 0 && (
                                  <div className="xray-evidence-grid">
                                    {f.evidence.map((ev, i) => (
                                      <div key={i} className="xray-ev-box">
                                        <span className="small">{ev.window} · {ev.metric}</span>
                                        <strong>{ev.value}</strong>
                                        <span className="small">{ev.detail}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {f.cannotSeeNote && (
                                  <p className="xray-cannot-see">
                                    <AlertTriangle size={13} />{" "}
                                    <span>
                                      <strong>Limit without sub-metering:</strong> {f.cannotSeeNote}
                                    </span>
                                  </p>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </section>

                  {/* Explicit Limitations Box */}
                  <section className="card section-gap">
                    <header className="card-header">
                      <div>
                        <h2>What Energy X-Ray cannot see without sub-metering</h2>
                        <p>
                          The HT tariff meter stops at the site boundary, so it cannot see inside the plant.
                        </p>
                      </div>
                    </header>
                    <div className="card-body">
                      <ul className="xray-bullet-list">
                        {analysis.metering.limitations.map((lim, i) => (
                          <li key={i}>{lim}</li>
                        ))}
                      </ul>
                      <p className="small" style={{ marginTop: 10 }}>
                        The X-Ray alone is not a detailed energy audit by a BEE-empanelled auditor and does not qualify for the TN PEACE audit subsidy unless delivered with one.
                      </p>
                    </div>
                  </section>
                </>
              )}

              {tab === "tariff" && (
                <>
                  <section className="card">
                    <header className="card-header">
                      <div>
                        <h2>Tariff configuration & custom editor</h2>
                        <p>
                          Switch between TNERC HT Tariff I (T.O. 7 of 2026), proposed peak hours scenario, or your own custom utility tariff.
                        </p>
                      </div>
                      <ProvenanceTag value="assumption" />
                    </header>
                    <div className="card-body">
                      <TariffEditor tariff={tariff} onChange={handleTariffChange} />
                    </div>
                  </section>

                  {analysis.demandCaution30Min && (
                    <div className="xray-banner warning section-gap" role="alert">
                      <AlertTriangle size={16} />
                      <span>
                        <strong>Demand caution (30-min interval):</strong> Your uploaded file uses 30-minute blocks. TNERC HT Tariff I integrates MD over <strong>15 minutes (§3.1.1.8)</strong>, so true billed kVA spikes may be higher than shown.
                      </span>
                    </div>
                  )}

                  <div className="grid-two section-gap">
                    <section className="card">
                      <header className="card-header">
                        <div>
                          <h2>Tariff exposure by ToD band</h2>
                          <p>
                            Peak surcharge {fmtRs(analysis.peakPremiumRs, false)} · Night rebate earned{" "}
                            {fmtRs(analysis.nightRebateRs, false)} (loaded period)
                          </p>
                        </div>
                      </header>
                      <div className="card-body">
                        <BandExposureChart bands={analysis.bandTotals} />
                        <div className="table-scroll" style={{ marginTop: 12 }}>
                          <table className="xray-compact-table">
                            <thead>
                              <tr>
                                <th>Band</th>
                                <th>Mult</th>
                                <th>Rate</th>
                                <th>kWh</th>
                                <th>Share</th>
                                <th>Charge (₹)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {analysis.bandTotals.map((b) => (
                                <tr key={b.band}>
                                  <td>{b.label}</td>
                                  <td>×{b.multiplier.toFixed(2)}</td>
                                  <td>₹{b.rateRsPerUnit.toFixed(2)}</td>
                                  <td>{fmtNum(b.kwh)}</td>
                                  <td>{fmtNum(b.kwhShare * 100, 1)}%</td>
                                  <td>{fmtRs(b.costRs, false)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </section>

                    <section className="card">
                      <header className="card-header">
                        <div>
                          <h2>Monthly MD vs {Math.round(tariff.demandFloorShare * 100)}% floor</h2>
                          <p>
                            Blocks ≥90% CD: {analysis.blocksAbove90PctCd} · ≥95% CD:{" "}
                            {analysis.blocksAbove95PctCd} · &gt;100% CD: {analysis.blocksAbove100PctCd}
                          </p>
                        </div>
                      </header>
                      <div className="card-body">
                        <MonthlyMdChart
                          monthly={analysis.monthly}
                          contractDemandKva={calendar.contractDemandKva}
                          floorKva={calendar.contractDemandKva * tariff.demandFloorShare}
                        />
                        <div className="table-scroll" style={{ marginTop: 12 }}>
                          <table className="xray-compact-table">
                            <thead>
                              <tr>
                                <th>Month</th>
                                <th>kWh</th>
                                <th>Max MD</th>
                                <th>Billable</th>
                                <th>PF</th>
                                <th>PF Comp</th>
                              </tr>
                            </thead>
                            <tbody>
                              {analysis.monthly.map((m) => (
                                <tr key={m.month}>
                                  <td>
                                    {fmtMonthLabel(m.month)}
                                    {!m.isComplete && <small className="cell-sub">partial ({m.daysPresent}d)</small>}
                                  </td>
                                  <td>{fmtNum(m.totalKwh)}</td>
                                  <td>
                                    {m.maxKva != null
                                      ? `${fmtNum(m.maxKva, 1)} kVA`
                                      : m.minDemandKva > 0
                                        ? `≥ ${fmtNum(m.minDemandKva, 0)} kVA (kW floor)`
                                        : `${fmtNum(m.maxKw, 1)} kW`}
                                  </td>
                                  <td>
                                    {m.billableKva != null ? fmtNum(m.billableKva, 1) : "—"}
                                    {m.billedOnFloor && <small className="cell-sub">on floor</small>}
                                  </td>
                                  <td>{fmtPf(m.billingPf)}</td>
                                  <td>{m.pfPenaltyRs != null ? fmtRs(m.pfPenaltyRs, false) : "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </section>
                  </div>

                  {/* Contract-Demand Right-Sizing & Top Demand Blocks */}
                  <div className="grid-two section-gap">
                    <section className="card">
                      <header className="card-header">
                        <div>
                          <h2>Contract-demand right-sizing check</h2>
                          <p>
                            Owner lever — verify TN Supply Code procedure and excess-demand levy before reducing CD.
                          </p>
                        </div>
                      </header>
                      <div className="card-body">
                        {analysis.cdCandidates.length > 0 && analysis.cdRecommendationBlockedReason && (
                          <div className="xray-banner warning" style={{ marginTop: 0, marginBottom: 10 }} role="note">
                            <AlertTriangle size={15} />
                            <span>{analysis.cdRecommendationBlockedReason}</span>
                          </div>
                        )}
                        {analysis.cdCandidates.length === 0 ? (
                          <p className="muted">
                            {analysis.cdRecommendationBlockedReason ??
                              "Needs kVAh/kvarh data to evaluate contract demand."}
                          </p>
                        ) : (
                          <div className="table-scroll">
                            <table className="xray-compact-table">
                              <thead>
                                <tr>
                                  <th>Candidate CD</th>
                                  <th>New floor</th>
                                  <th>Saving (complete mo)</th>
                                  <th>Exceed blocks</th>
                                  <th>Note</th>
                                </tr>
                              </thead>
                              <tbody>
                                {analysis.cdCandidates.map((c) => (
                                  <tr
                                    key={c.candidateCdKva}
                                    className={c.isRecommended ? "primary-row" : undefined}
                                  >
                                    <td>
                                      <strong>{fmtNum(c.candidateCdKva)} kVA</strong>
                                      {c.isRecommended && <small className="cell-sub">candidate</small>}
                                    </td>
                                    <td>{fmtNum(c.candidateFloorKva)} kVA</td>
                                    <td>{fmtRs(c.annualSavingCompleteMonthsRs)}/yr</td>
                                    <td>
                                      {c.exceedBlocksAll}
                                      {c.exceedBlocksAll > 0 && c.exceedBlocksComplete === 0 && (
                                        <small className="cell-sub">partial mo only</small>
                                      )}
                                    </td>
                                    <td className="wrap-cell small">{c.note}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {cdNote && <p className="small" style={{ marginTop: 10 }}>{cdNote}</p>}
                      </div>
                    </section>

                    <section className="card">
                      <header className="card-header">
                        <div>
                          <h2>Demand caution: top 10 peak blocks</h2>
                          <p>Highest recorded integration windows in the dataset</p>
                        </div>
                      </header>
                      <div className="card-body">
                        <div className="table-scroll">
                          <table className="xray-compact-table">
                            <thead>
                              <tr>
                                <th>Timestamp</th>
                                <th>Demand</th>
                                <th>Active kW</th>
                                <th>PF</th>
                                <th>% of CD</th>
                                <th>Band</th>
                              </tr>
                            </thead>
                            <tbody>
                              {analysis.topDemandBlocks.map((b) => (
                                <tr key={b.ts}>
                                  <td>{fmtTsShort(b.ts)}</td>
                                  <td>
                                    <strong>
                                      {b.kva != null
                                        ? `${fmtNum(b.kva, 1)} kVA`
                                        : `${fmtNum(b.kw, 1)} kW`}
                                    </strong>
                                  </td>
                                  <td>{fmtNum(b.kw, 1)}</td>
                                  <td>{fmtPf(b.pf)}</td>
                                  <td>
                                    {b.pctOfCd != null ? (
                                      <span
                                        className={`chip ${
                                          b.pctOfCd > 100
                                            ? "critical"
                                            : b.pctOfCd >= 95
                                              ? "warning"
                                              : "info"
                                        }`}
                                      >
                                        {fmtNum(b.pctOfCd, 1)}%
                                      </span>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                  <td>{b.band}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </section>
                  </div>
                </>
              )}

              {tab === "overnight" && (
                <>
                  {/* Calendar Editor */}
                  <section className="card">
                    <header className="card-header">
                      <div>
                        <h2>Plant calendar & shift boundaries</h2>
                        <p>Controls overnight, off-shift, Sunday base load, and yield calculations.</p>
                      </div>
                      {!assumptionsConfirmed && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => setAssumptionsConfirmed(true)}
                        >
                          <ShieldCheck size={14} /> Confirm site assumptions
                        </button>
                      )}
                    </header>
                    <div className="card-body">
                      <div className="xray-form-grid">
                        <label className="xray-field">
                          <span>Shift start (h)</span>
                          <input
                            type="number"
                            min={0}
                            max={23}
                            value={calendar.shiftStartHour}
                            onChange={(e) =>
                              setCalendar((c) => ({
                                ...c,
                                shiftStartHour: Math.max(0, Math.min(23, Number(e.target.value) || 0)),
                              }))
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Shift end (h)</span>
                          <input
                            type="number"
                            min={1}
                            max={24}
                            value={calendar.shiftEndHour}
                            onChange={(e) =>
                              setCalendar((c) => ({
                                ...c,
                                shiftEndHour: Math.max(1, Math.min(24, Number(e.target.value) || 22)),
                              }))
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Casting yield (%)</span>
                          <input
                            type="number"
                            min={20}
                            max={100}
                            value={Math.round(calendar.castingYield * 100)}
                            onChange={(e) =>
                              setCalendar((c) => ({
                                ...c,
                                castingYield:
                                  Math.max(20, Math.min(100, Number(e.target.value) || 65)) / 100,
                              }))
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Night anomaly min Δ (kW)</span>
                          <input
                            type="number"
                            min={5}
                            step={5}
                            value={calendar.nightAnomalyMinDeltaKw}
                            onChange={(e) =>
                              setCalendar((c) => ({
                                ...c,
                                nightAnomalyMinDeltaKw: Math.max(1, Number(e.target.value) || 15),
                              }))
                            }
                          />
                        </label>
                        <label className="xray-field xray-field-wide">
                          <span>Holidays (comma-separated YYYY-MM-DD)</span>
                          <input
                            type="text"
                            placeholder="e.g. 2026-11-08, 2026-11-15"
                            value={holidaysText}
                            onChange={(e) => updateHolidays(e.target.value)}
                          />
                        </label>
                      </div>
                      <div className="xray-weekday-row" role="group" aria-label="Weekly off days">
                        <span className="small">Weekly off day(s):</span>
                        {WEEKDAYS.map((name, idx) => {
                          const active = calendar.weeklyOffDays.includes(idx);
                          return (
                            <button
                              key={name}
                              type="button"
                              className={active ? "primary" : ""}
                              aria-pressed={active}
                              onClick={() => toggleOffDay(idx)}
                            >
                              {name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Overnight Load Metrics & Diurnal Chart */}
                  <div className="metric-grid four section-gap">
                    <section className="card metric">
                      <div className="metric-label">Normal night median</div>
                      <div className="metric-value">
                        {fmtNum(analysis.nightBaseLoad.baselineNightMedianKw, 1)}
                        <span>kW</span>
                      </div>
                      <div className="metric-note">
                        Shift {fmtHourWindow(calendar.shiftStartHour, calendar.shiftEndHour)}
                      </div>
                    </section>
                    <section className="card metric">
                      <div className="metric-label">Sunday / off-day median</div>
                      <div className="metric-value">
                        {fmtNum(analysis.nightBaseLoad.sundayMedianKw, 1)}
                        <span>kW</span>
                      </div>
                      <div className="metric-note">
                        {analysis.nightBaseLoad.sundayBlocksAnalyzed} blocks analysed
                      </div>
                    </section>
                    <section className="card metric">
                      <div className="metric-label">Flagged night anomalies</div>
                      <div className="metric-value">
                        {analysis.nightBaseLoad.anomalies.length}
                      </div>
                      <div className="metric-note">
                        {worstAnomaly
                          ? `Worst: ${worstAnomaly.day} (${fmtNum(worstAnomaly.medianKw, 0)} kW)`
                          : "No spike nights above threshold"}
                      </div>
                    </section>
                    <section className="card metric">
                      <div className="metric-label">Est. annual base load</div>
                      <div className="metric-value">
                        {fmtRs(analysis.nightBaseLoad.estimatedAnnualBaseloadRs)}
                        <span>/yr</span>
                      </div>
                      <div className="metric-note">
                        Heuristic · {fmtNum(analysis.nightBaseLoad.estimatedAnnualBaseloadKwh)} kWh/yr
                      </div>
                    </section>
                  </div>

                  <div className="grid-two section-gap">
                    <section className="card">
                      <header className="card-header">
                        <div>
                          <h2>24-hour median load profile</h2>
                          <p>Typical production day vs Sunday vs worst anomaly night</p>
                        </div>
                      </header>
                      <div className="card-body">
                        <DiurnalProfileChart
                          diurnal={analysis.nightBaseLoad.diurnal}
                          tariff={tariff}
                          anomalyLabel={worstAnomaly ? worstAnomaly.day : null}
                        />
                        {analysis.nightBaseLoad.anomalies.length > 0 && (
                          <div className="table-scroll" style={{ marginTop: 12 }}>
                            <table className="xray-compact-table">
                              <thead>
                                <tr>
                                  <th>Date</th>
                                  <th>Window</th>
                                  <th>Median kW</th>
                                  <th>Excess kWh</th>
                                  <th>Est. cost</th>
                                </tr>
                              </thead>
                              <tbody>
                                {analysis.nightBaseLoad.anomalies.slice(0, 8).map((a) => (
                                  <tr key={a.day}>
                                    <td>{a.day}</td>
                                    <td>{a.windowLabel}</td>
                                    <td>
                                      <strong>{fmtNum(a.medianKw, 1)} kW</strong>
                                      <small className="cell-sub">
                                        vs {fmtNum(a.baselineMedianKw, 1)} kW
                                      </small>
                                    </td>
                                    <td>+{fmtNum(a.excessKwh, 0)} kWh</td>
                                    <td>{fmtRs(a.estCostRs, false)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </section>

                    <section className="card">
                      <header className="card-header">
                        <div>
                          <h2>Heat log vs daily energy (SEC)</h2>
                          <p>
                            {analysis.heatAnalysis
                              ? `Site ${fmtNum(analysis.heatAnalysis.siteKwhPerTGood)} kWh/t good (${fmtNum(analysis.heatAnalysis.yieldPct, 0)}% yield)`
                              : "Optional: upload a heat log CSV to correlate kWh with heats & tonnes"}
                          </p>
                        </div>
                      </header>
                      <div className="card-body">
                        {analysis.heatAnalysis ? (
                          <>
                            <HeatScatterChart heat={analysis.heatAnalysis} />
                            <div className="xray-kv-inline">
                              <div>
                                <span className="small">Mean kWh / heat</span>
                                <strong>{fmtNum(analysis.heatAnalysis.siteKwhPerHeat)}</strong>
                              </div>
                              <div>
                                <span className="small">Range (good t)</span>
                                <strong>
                                  {fmtNum(analysis.heatAnalysis.minKwhPerTGood)}–
                                  {fmtNum(analysis.heatAnalysis.maxKwhPerTGood)}
                                </strong>
                              </div>
                              <div>
                                <span className="small">Non-scaling share</span>
                                <strong>
                                  {analysis.heatAnalysis.nonScalingSharePct != null
                                    ? `${fmtNum(analysis.heatAnalysis.nonScalingSharePct, 1)}%`
                                    : "—"}
                                </strong>
                              </div>
                              <div>
                                <span className="small">Outlier days</span>
                                <strong>{analysis.heatAnalysis.outlierDays}</strong>
                              </div>
                            </div>
                          </>
                        ) : (
                          <div className="xray-empty-mini">
                            <p className="muted">
                              No heat log loaded for this period. Upload a CSV with columns{" "}
                              <code>date, heats, liquid_tonnes</code> to see kWh/t good and the non-scaling base share.
                            </p>
                            <button
                              type="button"
                              onClick={() => heatInputRef.current?.click()}
                            >
                              <Upload size={14} /> Upload heat log CSV
                            </button>
                          </div>
                        )}
                      </div>
                    </section>
                  </div>
                </>
              )}

              {tab === "bill" && (
                <div className="grid-two">
                  <section className="card">
                    <header className="card-header">
                      <div>
                        <h2>HT bill fields</h2>
                        <p>
                          Type the figures printed on your HT bill (they stay in this browser). Only typed figures are a check; copied ones are marked.
                        </p>
                      </div>
                      <button type="button" onClick={fillBillFromSelectedMonth}>
                        Fill with the file&apos;s own totals, to see the layout
                      </button>
                    </header>
                    <div className="card-body">
                      <div className="xray-form-grid">
                        <label className="xray-field xray-field-wide">
                          <span>Compare against period</span>
                          <select
                            value={bill.month}
                            onChange={(e) => editBill({ month: e.target.value })}
                          >
                            <option value="all">Entire loaded period</option>
                            {analysis.monthly.map((m) => (
                              <option key={m.month} value={m.month}>
                                {fmtMonthLabel(m.month)} {m.isComplete ? "" : "(partial)"}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="xray-field">
                          <span>Billed kWh</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="From bill"
                            value={bill.billedKwh ?? ""}
                            onChange={(e) =>
                              editBill({ billedKwh: nullableNum(e.target.value) })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Peak kWh</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="From bill"
                            value={bill.peakKwh ?? ""}
                            onChange={(e) =>
                              editBill({ peakKwh: nullableNum(e.target.value) })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Night kWh</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="From bill"
                            value={bill.nightKwh ?? ""}
                            onChange={(e) =>
                              editBill({ nightKwh: nullableNum(e.target.value) })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Normal kWh</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="Optional"
                            value={bill.normalKwh ?? ""}
                            onChange={(e) =>
                              editBill({ normalKwh: nullableNum(e.target.value) })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Billed kVA</span>
                          <input
                            type="number"
                            min={0}
                            step="0.1"
                            placeholder="From bill"
                            value={bill.billedKva ?? ""}
                            onChange={(e) =>
                              editBill({ billedKva: nullableNum(e.target.value) })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Low-PF compensation (₹)</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="₹0 if PF ≥ 0.90"
                            value={bill.pfCompensationRs ?? ""}
                            onChange={(e) =>
                              editBill({
                                pfCompensationRs: nullableNum(e.target.value),
                              })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Harmonics compensation (₹)</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="Bill line 16"
                            value={bill.harmonicsCompensationRs ?? ""}
                            onChange={(e) =>
                              editBill({
                                harmonicsCompensationRs: nullableNum(e.target.value),
                              })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Excess-demand levy (₹)</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="Bill line 14"
                            value={bill.excessDemandLevyRs ?? ""}
                            onChange={(e) =>
                              editBill({
                                excessDemandLevyRs: nullableNum(e.target.value),
                              })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Electricity tax (₹, excl. model)</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="Bill line 18"
                            value={bill.electricityTaxRs ?? ""}
                            onChange={(e) =>
                              editBill({
                                electricityTaxRs: nullableNum(e.target.value),
                              })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Total bill amount (₹)</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="Optional cross-check"
                            value={bill.totalBillRs ?? ""}
                            onChange={(e) =>
                              editBill({ totalBillRs: nullableNum(e.target.value) })
                            }
                          />
                        </label>
                        <label className="xray-field xray-field-wide">
                          <span>Tariff order cited on bill</span>
                          <input
                            type="text"
                            value={bill.tariffOrderRef}
                            onChange={(e) =>
                              editBill({ tariffOrderRef: e.target.value })
                            }
                          />
                        </label>
                      </div>
                      <div className="button-row" style={{ marginTop: 12 }}>
                        <button
                          type="button"
                          onClick={() => setBill({ ...EMPTY_BILL, month: bill.month })}
                        >
                          <RotateCcw size={14} /> Clear bill fields
                        </button>
                      </div>
                    </div>
                  </section>

                  <section className="card">
                    <header className="card-header">
                      <div>
                        <h2>Line-by-line reconciliation</h2>
                        <p>{analysis.reconciliationSummary}</p>
                      </div>
                    </header>
                    <div className="card-body">
                      <div className="table-scroll">
                        <table className="xray-compact-table">
                          <thead>
                            <tr>
                              <th>Bill line</th>
                              <th>File total</th>
                              <th>Bill value</th>
                              <th>Variance</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {analysis.reconciliation.map((r) => (
                              <tr key={r.key}>
                                <td>
                                  <strong>{r.label}</strong>
                                  <small className="cell-sub">{r.hint}</small>
                                </td>
                                <td>
                                  {r.fileValue == null
                                    ? "—"
                                    : r.unit === "₹"
                                      ? fmtRs(r.fileValue, false)
                                      : `${fmtNum(r.fileValue, r.unit === "kVA" ? 1 : 0)} ${r.unit}`}
                                </td>
                                <td>
                                  {r.billValue == null
                                    ? "—"
                                    : r.unit === "₹"
                                      ? fmtRs(r.billValue, false)
                                      : `${fmtNum(r.billValue, r.unit === "kVA" ? 1 : 0)} ${r.unit}`}
                                </td>
                                <td>
                                  {r.diff == null
                                    ? "—"
                                    : `${r.diff >= 0 ? "+" : "−"}${
                                        r.unit === "₹"
                                          ? fmtRs(Math.abs(r.diff), false)
                                          : fmtNum(Math.abs(r.diff), r.unit === "kVA" ? 1 : 0)
                                      }${
                                        r.diffPct != null
                                          ? ` (${r.diffPct >= 0 ? "+" : "−"}${fmtNum(Math.abs(r.diffPct) * 100, 1)}%)`
                                          : ""
                                      }`}
                                </td>
                                <td>
                                  <span
                                    className={`chip ${
                                      r.status === "match"
                                        ? "good"
                                        : r.status === "minor"
                                          ? "warning"
                                          : r.status === "mismatch"
                                            ? "critical"
                                            : "neutral"
                                    }`}
                                  >
                                    {r.status === "copied" ? "copied, not a check" : r.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {tab === "optimiser" && rawCsvText && (
                <p className="xray-banner warning">Uploaded files start with zero savings. In the measure library, enter site-specific benefits, check costs and change Out to Auto for each option you want to evaluate. The example plant uses separate assumptions.</p>
              )}
              {tab === "optimiser" && (
                <div className="xray-banner warning" role="note" style={{ marginTop: 0, marginBottom: 12 }}>
                  <Info size={16} />
                  <span>
                    <strong>Planning values, not from your file.</strong> The repairs, costs and
                    savings here come from a library of typical values. They are never added to
                    the findings or the cards above. A site visit and quotes replace them.
                  </span>
                </div>
              )}
              {tab === "optimiser" && (
                <OptimiserSection
                  measures={effectiveMeasures}
                  onChangeMeasures={setCustomMeasures}
                  overlapRules={DEFAULT_OVERLAP_RULES}
                  assumptions={optAssumptions}
                  onChangeAssumptions={setOptAssumptions}
                  onResetDefaults={() => {
                    setCustomMeasures(null);
                    setOptAssumptions({
                      ...DEFAULT_OPTIMISER_ASSUMPTIONS,
                      gridEfTonPerMwh: tariff.gridEfTonPerMwh,
                    });
                  }}
                />
              )}

              {tab === "report" && (
                <div className="grid-two">
                  <section className="card">
                    <header className="card-header">
                      <div>
                        <h2>Personalise PDF report</h2>
                        <p>
                          Fields appear directly on the A4 print-to-PDF header. Everything stays in your browser.
                        </p>
                      </div>
                    </header>
                    <div className="card-body">
                      <div className="xray-form-grid">
                        <label className="xray-field">
                          <span>Plant name</span>
                          <input
                            type="text"
                            value={metadata.plantName}
                            onChange={(e) =>
                              setMetadata({ ...metadata, plantName: e.target.value })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>City</span>
                          <input
                            type="text"
                            value={metadata.city}
                            onChange={(e) =>
                              setMetadata({ ...metadata, city: e.target.value })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>State</span>
                          <input
                            type="text"
                            value={metadata.state}
                            onChange={(e) =>
                              setMetadata({ ...metadata, state: e.target.value })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Contact / Owner</span>
                          <input
                            type="text"
                            value={metadata.contactName}
                            onChange={(e) =>
                              setMetadata({ ...metadata, contactName: e.target.value })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Prepared by</span>
                          <input
                            type="text"
                            value={metadata.preparedBy}
                            onChange={(e) =>
                              setMetadata({ ...metadata, preparedBy: e.target.value })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Report reference</span>
                          <input
                            type="text"
                            value={metadata.reportRef}
                            onChange={(e) =>
                              setMetadata({ ...metadata, reportRef: e.target.value })
                            }
                          />
                        </label>
                        <label className="xray-field">
                          <span>Report date</span>
                          <input
                            type="date"
                            value={metadata.reportDate}
                            onChange={(e) =>
                              setMetadata({ ...metadata, reportDate: e.target.value })
                            }
                          />
                        </label>
                        <label className="xray-field xray-field-wide">
                          <span>Notes / disclaimers</span>
                          <textarea
                            rows={3}
                            value={metadata.notes}
                            onChange={(e) =>
                              setMetadata({ ...metadata, notes: e.target.value })
                            }
                          />
                        </label>
                      </div>
                      {!assumptionsConfirmed && (
                        <div className="xray-banner warning" style={{ marginTop: 12 }} role="note">
                          <AlertTriangle size={15} />
                          <span>
                            Printable PDF and JSON exports will include an <strong>Unconfirmed site assumptions</strong> warning until you confirm contract demand, shifts, and tariff.
                          </span>
                        </div>
                      )}
                      <div className="button-row" style={{ marginTop: 14 }}>
                        {!assumptionsConfirmed && (
                          <button
                            type="button"
                            onClick={() => setAssumptionsConfirmed(true)}
                          >
                            <ShieldCheck size={15} /> Confirm site assumptions
                          </button>
                        )}
                        <button
                          type="button"
                          className="primary"
                          onClick={() => triggerPrintReport(metadata)}
                        >
                          <Printer size={15} /> Print / Save as PDF
                        </button>
                        <button type="button" onClick={exportJsonSummary}>
                          <FileJson size={15} /> Export JSON summary
                        </button>
                      </div>
                    </div>
                  </section>

                  <section className="card">
                    <header className="card-header">
                      <div>
                        <h2>What your PDF includes</h2>
                        <p>Formatted cleanly for A4 print with interactive UI stripped</p>
                      </div>
                    </header>
                    <div className="card-body">
                      <ul className="xray-bullet-list">
                        <li>Plant header, provenance/simulation disclosure, report reference and notes</li>
                        <li>Data coverage summary, interval type, tariff preset and assumptions</li>
                        <li>Executive KPIs and metering recommendation (Stop / Starter / Full kit)</li>
                        <li>All generated audit findings with severity, basis and evidence</li>
                        <li>ToD tariff band breakdown table and monthly MD/PF check</li>
                        <li>Bill reconciliation lines and top peak block summary</li>
                        <li>Optimal budget-constrained retrofit portfolio, overlap adjustments & CO₂</li>
                        <li>Explicit limitations and non-BEE-audit disclaimer</li>
                      </ul>
                    </div>
                  </section>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Print-only A4 PDF report */}
      {survey && analysis && (
        <PrintReport
          metadata={metadata}
          provenance={survey.provenance}
          validation={survey.validation}
          tariff={tariff}
          calendar={calendar}
          analysis={analysis}
          optimiser={optimiserResult}
          assumptions={optAssumptions}
        />
      )}
    </div>
  );
}
