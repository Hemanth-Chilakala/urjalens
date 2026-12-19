import { useEffect, useRef, useState } from "react";
import {
  Check,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Play,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import type {
  AdvisorLang,
  UsabilityInputMode,
  UsabilityObservation,
  UsabilityOutcome,
  UsabilityRole,
  UsabilityTaskId,
} from "./types.ts";
import {
  buildExportPayload,
  clearObservations,
  formatElapsedSeconds,
  loadObservations,
  observationsToCsv,
  saveObservations,
  summarizeObservations,
  USABILITY_TASKS,
} from "./usability.ts";

export interface TrialActivityCounters {
  queries: number;
  evidenceClicks: number;
  whatsappHandoffs: number;
}

interface UsabilityTrialPanelProps {
  lang: AdvisorLang;
  dataRevision?: string | null;
  demoClock?: string | null;
  activity: TrialActivityCounters;
  onResetTaskActivity: () => void;
  onClose: () => void;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function UsabilityTrialPanel({
  lang,
  dataRevision = null,
  demoClock = null,
  activity,
  onResetTaskActivity,
  onClose,
}: UsabilityTrialPanelProps) {
  const [observations, setObservations] = useState<UsabilityObservation[]>(() =>
    loadObservations(),
  );
  const [participantCode, setParticipantCode] = useState("");
  const [role, setRole] = useState<UsabilityRole>("furnace_supervisor");
  const [taskId, setTaskId] = useState<UsabilityTaskId>("T1");
  const [taskLang, setTaskLang] = useState<AdvisorLang | "mixed">(lang);
  const [inputMode, setInputMode] = useState<UsabilityInputMode>("typed");
  const [outcome, setOutcome] = useState<UsabilityOutcome>("completed");
  const [frictionCount, setFrictionCount] = useState(0);
  const [notes, setNotes] = useState("");

  // Stopwatch state
  const [running, setRunning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const startedAtRef = useRef<number | null>(null);
  const accumulatedRef = useRef(0);

  const [copied, setCopied] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [statusNote, setStatusNote] = useState("");

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      if (startedAtRef.current != null) {
        setElapsedMs(accumulatedRef.current + (Date.now() - startedAtRef.current));
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [running]);

  const startTimer = () => {
    if (running) return;
    if (accumulatedRef.current === 0) {
      onResetTaskActivity();
    }
    startedAtRef.current = Date.now();
    setRunning(true);
    setStatusNote("");
  };

  const stopTimer = () => {
    if (!running) return;
    if (startedAtRef.current != null) {
      accumulatedRef.current += Date.now() - startedAtRef.current;
      startedAtRef.current = null;
      setElapsedMs(accumulatedRef.current);
    }
    setRunning(false);
  };

  const resetTimer = () => {
    setRunning(false);
    startedAtRef.current = null;
    accumulatedRef.current = 0;
    setElapsedMs(0);
    onResetTaskActivity();
  };

  const currentTask =
    USABILITY_TASKS.find((t) => t.id === taskId) ?? USABILITY_TASKS[0];
  const summary = summarizeObservations(observations);

  const handleRecord = () => {
    stopTimer();
    const totalMs =
      startedAtRef.current != null
        ? accumulatedRef.current + (Date.now() - startedAtRef.current)
        : elapsedMs;
    const elapsedSeconds = Number((totalMs / 1000).toFixed(1));
    const code = participantCode.trim() || "UNLABELLED";

    const obs: UsabilityObservation = {
      id: `obs-${Date.now()}-${observations.length + 1}`,
      recordedAt: new Date().toISOString(),
      participantCode: code,
      role,
      taskId,
      language: taskLang,
      inputMode,
      elapsedSeconds,
      outcome,
      frictionCount: Math.max(0, Math.round(frictionCount)),
      advisorQueriesDuringTask: activity.queries,
      evidenceLinksClickedDuringTask: activity.evidenceClicks,
      whatsappHandoffsDuringTask: activity.whatsappHandoffs,
      notes: notes.trim(),
    };

    const next = [obs, ...observations];
    setObservations(next);
    saveObservations(next);
    setNotes("");
    setFrictionCount(0);
    resetTimer();
    setConfirmClear(false);
    setStatusNote(
      lang === "ta"
        ? `${taskId} பதிவு உள்ளூரில் சேமிக்கப்பட்டது (${formatElapsedSeconds(elapsedSeconds)}).`
        : `Recorded ${taskId} locally (${formatElapsedSeconds(elapsedSeconds)}).`,
    );
  };

  const handleExportJson = () => {
    if (!observations.length) return;
    const payload = buildExportPayload(observations, {
      dataRevision,
      demoClock,
    });
    triggerDownload(
      `urjalens-usability-trial-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      "application/json",
    );
  };

  const handleExportCsv = () => {
    if (!observations.length) return;
    triggerDownload(
      `urjalens-usability-trial-${new Date().toISOString().slice(0, 10)}.csv`,
      observationsToCsv(observations),
      "text/csv;charset=utf-8",
    );
  };

  const handleCopyJson = () => {
    if (!observations.length) return;
    const payload = buildExportPayload(observations, {
      dataRevision,
      demoClock,
    });
    void navigator.clipboard
      .writeText(JSON.stringify(payload, null, 2))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      })
      .catch(() => {
        setStatusNote(
          lang === "ta"
            ? "நகலெடுக்க முடியவில்லை — JSON பதிவிறக்கத்தைப் பயன்படுத்தவும்."
            : "Clipboard unavailable — use Download JSON instead.",
        );
      });
  };

  const handleClearAll = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    clearObservations();
    setObservations([]);
    setConfirmClear(false);
    setStatusNote(
      lang === "ta"
        ? "உள்ளூர் சோதனை பதிவுகள் அனைத்தும் அழிக்கப்பட்டன."
        : "Cleared all local trial observations.",
    );
  };

  return (
    <section
      className="card adv-trial-panel"
      aria-labelledby="adv-trial-heading"
    >
      <header className="card-header">
        <div>
          <h2 id="adv-trial-heading" className="adv-inline-heading">
            <ClipboardList size={16} aria-hidden="true" />
            {lang === "ta"
              ? "தனிப்பட்ட நேர அளவீட்டு பயனர் சோதனை முறை (உள்ளூர் மட்டும்)"
              : "Private timed usability test mode (local browser only)"}
          </h2>
          <p>
            {lang === "ta"
              ? "கற்பனை பயனர்கள் இல்லை · சோதனை பதிவுகள் உலாவியில் மட்டுமே சேமிக்கப்பட்டு JSON/CSV ஆக ஏற்றுமதி செய்யப்படும் (docs/USER_TRIAL.md)"
              : "No fabricated users · observations stay in this browser and export as JSON or CSV (protocol: docs/USER_TRIAL.md)"}
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={
            lang === "ta" ? "சோதனை பலகையை மூடு" : "Close usability test panel"
          }
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>

      <div className="card-body adv-trial-body">
        <div className="adv-trial-grid">
          <div className="adv-trial-form">
            <div className="adv-trial-fields">
              <label htmlFor="adv-trial-pid">
                <span>
                  {lang === "ta"
                    ? "பங்கேற்பாளர் குறியீடு (பெயர் வேண்டாம்)"
                    : "Anonymous code (no names/PII)"}
                </span>
                <input
                  id="adv-trial-pid"
                  type="text"
                  maxLength={24}
                  value={participantCode}
                  onChange={(e) => setParticipantCode(e.target.value)}
                  placeholder="e.g. P01"
                />
              </label>

              <label htmlFor="adv-trial-role">
                <span>{lang === "ta" ? "பங்கு" : "Role"}</span>
                <select
                  id="adv-trial-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UsabilityRole)}
                >
                  <option value="furnace_supervisor">
                    {lang === "ta" ? "ஃபர்னஸ் மேற்பார்வையாளர்" : "Furnace supervisor"}
                  </option>
                  <option value="foundry_owner">
                    {lang === "ta" ? "ஆலை உரிமையாளர்" : "Foundry owner"}
                  </option>
                  <option value="maintenance">
                    {lang === "ta" ? "பராமரிப்பு பொறியாளர்" : "Maintenance lead"}
                  </option>
                  <option value="energy_auditor">
                    {lang === "ta" ? "ஆற்றல் தணிக்கையாளர்" : "Energy auditor"}
                  </option>
                  <option value="other">
                    {lang === "ta" ? "மற்றவை" : "Other"}
                  </option>
                </select>
              </label>

              <label htmlFor="adv-trial-task">
                <span>{lang === "ta" ? "பணி (T1–T5)" : "Task (T1–T5)"}</span>
                <select
                  id="adv-trial-task"
                  value={taskId}
                  onChange={(e) => setTaskId(e.target.value as UsabilityTaskId)}
                >
                  {USABILITY_TASKS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title[lang]}
                    </option>
                  ))}
                </select>
              </label>

              <label htmlFor="adv-trial-lang">
                <span>{lang === "ta" ? "பயன்படுத்திய மொழி" : "Language used"}</span>
                <select
                  id="adv-trial-lang"
                  value={taskLang}
                  onChange={(e) =>
                    setTaskLang(e.target.value as AdvisorLang | "mixed")
                  }
                >
                  <option value="en">English</option>
                  <option value="ta">தமிழ்</option>
                  <option value="mixed">Mixed (EN + TA)</option>
                </select>
              </label>

              <label htmlFor="adv-trial-mode">
                <span>{lang === "ta" ? "உள்ளீட்டு முறை" : "Input mode"}</span>
                <select
                  id="adv-trial-mode"
                  value={inputMode}
                  onChange={(e) =>
                    setInputMode(e.target.value as UsabilityInputMode)
                  }
                >
                  <option value="typed">Typed / chips</option>
                  <option value="voice">Voice capture</option>
                  <option value="manual_fallback">Manual fallback</option>
                  <option value="mixed">Mixed</option>
                </select>
              </label>

              <label htmlFor="adv-trial-outcome">
                <span>{lang === "ta" ? "முடிவு" : "Outcome"}</span>
                <select
                  id="adv-trial-outcome"
                  value={outcome}
                  onChange={(e) =>
                    setOutcome(e.target.value as UsabilityOutcome)
                  }
                >
                  <option value="completed">Completed</option>
                  <option value="assisted">Completed with assistance</option>
                  <option value="failed">Could not complete</option>
                  <option value="skipped">Skipped</option>
                </select>
              </label>

              <label htmlFor="adv-trial-friction">
                <span>
                  {lang === "ta" ? "தடைகள் / பிழைகள்" : "Friction / errors"}
                </span>
                <input
                  id="adv-trial-friction"
                  type="number"
                  min={0}
                  max={99}
                  value={frictionCount}
                  onChange={(e) =>
                    setFrictionCount(Math.max(0, Number(e.target.value) || 0))
                  }
                />
              </label>
            </div>

            <div className="adv-task-brief">
              <strong>{currentTask.title[lang]}</strong>
              <p>{currentTask.prompt[lang]}</p>
              <small>
                {lang === "ta" ? "சரிபார்ப்பு: " : "Check: "}
                {currentTask.expectedCheck[lang]}
              </small>
            </div>

            <label className="adv-notes-field" htmlFor="adv-trial-notes">
              <span>
                {lang === "ta"
                  ? "கண்காணிப்புக் குறிப்புகள் (தனிப்பட்ட தகவல்கள் வேண்டாம்)"
                  : "Facilitator observation notes (do not include personal identifiers)"}
              </span>
              <textarea
                id="adv-trial-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  lang === "ta"
                    ? "உதா: தமிழ் வாசகத்தில் தெளிவின்மை, குரல் பிழை, சான்று இணைப்பை உடனே கண்டறிந்தார்…"
                    : "e.g. Hesitated on provenance label; understood demand risk separation; voice misheard 1450…"
                }
              />
            </label>
          </div>

          <div className="adv-timer-box">
            <div className="adv-timer-readout">
              <Clock size={18} aria-hidden="true" />
              <span className="adv-timer-digits">
                {formatElapsedSeconds(elapsedMs / 1000)}
              </span>
              <span className="adv-timer-state">
                {running
                  ? lang === "ta"
                    ? "ஓடுகிறது"
                    : "Running"
                  : lang === "ta"
                    ? "நிறுத்தப்பட்டது"
                    : "Stopped"}
              </span>
            </div>

            <div className="adv-timer-actions">
              {running ? (
                <button type="button" className="adv-btn-danger" onClick={stopTimer}>
                  <Square size={14} aria-hidden="true" />
                  {lang === "ta" ? "நிறுத்து" : "Stop"}
                </button>
              ) : (
                <button type="button" className="primary" onClick={startTimer}>
                  <Play size={14} aria-hidden="true" />
                  {lang === "ta" ? "நேரத்தைத் தொடங்கு" : "Start timer"}
                </button>
              )}
              <button type="button" onClick={resetTimer}>
                <RotateCcw size={14} aria-hidden="true" />
                {lang === "ta" ? "மீட்டமை" : "Reset"}
              </button>
            </div>

            <dl className="adv-activity-counters">
              <div>
                <dt>{lang === "ta" ? "கேள்விகள்" : "Queries"}</dt>
                <dd>{activity.queries}</dd>
              </div>
              <div>
                <dt>{lang === "ta" ? "சான்றுகள்" : "Evidence clicks"}</dt>
                <dd>{activity.evidenceClicks}</dd>
              </div>
              <div>
                <dt>{lang === "ta" ? "சிமுலேட்டர்" : "Simulator"}</dt>
                <dd>{activity.whatsappHandoffs}</dd>
              </div>
            </dl>

            <button
              type="button"
              className="primary adv-record-btn"
              onClick={handleRecord}
            >
              {lang === "ta" ? "பதிவைச் சேமி" : "Record observation"}
            </button>

            {statusNote && (
              <p className="adv-status-line ok" role="status">
                {statusNote}
              </p>
            )}
          </div>
        </div>

        <div className="adv-trial-footer">
          <div className="adv-trial-summary">
            <strong>
              {lang === "ta"
                ? `பதிவான சோதனைகள்: ${summary.totalObservations}`
                : `Recorded observations: ${summary.totalObservations}`}
            </strong>
            <span>
              {summary.totalObservations > 0
                ? lang === "ta"
                  ? `${summary.uniqueParticipants} பங்கேற்பாளர்கள் · ${summary.completedCount} முடிந்தது · இடைநிலை ${summary.medianElapsedSeconds ?? "—"} வி`
                  : `${summary.uniqueParticipants} participant code(s) · ${summary.completedCount} completed · median ${summary.medianElapsedSeconds ?? "—"}s`
                : lang === "ta"
                  ? "இதுவரை எந்தப் பதிவும் இல்லை — கற்பனை தரவு எதுவும் இல்லை."
                  : "Empty — zero pre-populated or fabricated trials."}
            </span>
          </div>

          <div className="adv-export-actions">
            <button
              type="button"
              disabled={observations.length === 0}
              onClick={handleExportJson}
            >
              <Download size={14} aria-hidden="true" />
              JSON
            </button>
            <button
              type="button"
              disabled={observations.length === 0}
              onClick={handleExportCsv}
            >
              <Download size={14} aria-hidden="true" />
              CSV
            </button>
            <button
              type="button"
              disabled={observations.length === 0}
              onClick={handleCopyJson}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied
                ? lang === "ta"
                  ? "நகலெடுக்கப்பட்டது"
                  : "Copied"
                : lang === "ta"
                  ? "JSON நகலெடு"
                  : "Copy JSON"}
            </button>
            <button
              type="button"
              disabled={observations.length === 0}
              onClick={handleClearAll}
              className={confirmClear ? "adv-btn-danger" : undefined}
            >
              {confirmClear
                ? lang === "ta"
                  ? "உறுதியாக அழிக்கவா?"
                  : "Confirm clear all?"
                : lang === "ta"
                  ? "உள்ளூர் பதிவு அழி"
                  : "Clear local data"}
            </button>
          </div>
        </div>

        {observations.length > 0 && (
          <div className="table-scroll adv-trial-table-wrap">
            <table className="adv-trial-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Task</th>
                  <th>Time</th>
                  <th>Outcome</th>
                  <th>Lang / Mode</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {observations.slice(0, 12).map((o) => (
                  <tr key={o.id}>
                    <td>{o.participantCode}</td>
                    <td>{o.taskId}</td>
                    <td>{formatElapsedSeconds(o.elapsedSeconds)}</td>
                    <td>{o.outcome}</td>
                    <td>
                      {o.language} · {o.inputMode}
                    </td>
                    <td className="adv-notes-cell">{o.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
