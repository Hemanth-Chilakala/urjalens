import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  ClipboardList,
  Globe,
  Info,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  DEFAULT_PRODUCT,
  useActions,
  useCarbon,
  useHealth,
  useHeats,
  useImpact,
  useMV,
  useOverview,
  usePlant,
  useRenewables,
  useSchedule,
  useValidation,
} from "../api/client";
import { PageTitle, ProvenanceTag } from "../components/ui";
import { openSimulator } from "../components/WhatsApp";
import { SAMPLE_PROMPTS } from "../advisor/classifier.ts";
import { buildAdvisorAnswer } from "../advisor/responder.ts";
import type {
  AdvisorAnswer,
  AdvisorLang,
  PlantDataSnapshot,
} from "../advisor/types.ts";
import {
  UsabilityTrialPanel,
  type TrialActivityCounters,
} from "../advisor/UsabilityTrialPanel.tsx";
import { VoiceHeatLogger } from "../advisor/VoiceHeatLogger.tsx";
import "../advisor/advisor.css";

interface AskedTurn {
  id: string;
  question: string;
  autoDetectLang: boolean;
}

function AnswerCard({
  answer,
  onAskFollowUp,
  onEvidenceClick,
  onWhatsAppClick,
}: {
  answer: AdvisorAnswer;
  onAskFollowUp: (q: string) => void;
  onEvidenceClick: () => void;
  onWhatsAppClick: (intent: { text?: string; button_id?: string }) => void;
}) {
  const isUnsupported = answer.classification.intent === "unsupported";
  const isTa = answer.lang === "ta";

  return (
    <article
      className={`adv-answer-card${isUnsupported ? " unsupported" : ""}`}
      aria-label={answer.title}
    >
      <div className="adv-answer-question">
        <span>
          {isTa ? "கேள்வி: " : "Asked: "}
          <strong>{answer.question}</strong>
        </span>
        <span className="adv-classifier-meta">
          <span
            className={`adv-intent-tag${isUnsupported ? " unsupported" : ""}`}
          >
            {answer.classification.intent}
          </span>
          <span>
            {isTa ? "நம்பிக்கை" : "conf"}{" "}
            {answer.classification.confidence.toFixed(2)}
          </span>
        </span>
      </div>

      <div className="adv-answer-head">
        <h3>{answer.title}</h3>
        <div className="adv-provenance-row">
          {answer.provenances.map((p) => (
            <ProvenanceTag key={p} value={p} />
          ))}
        </div>
      </div>

      <p className="adv-answer-summary">{answer.summary}</p>

      {answer.metrics.length > 0 && (
        <div className="adv-metric-strip">
          {answer.metrics.map((m) => (
            <div className="adv-mini-metric" key={m.label}>
              <div className="adv-mini-metric-label">
                <span>{m.label}</span>
                <ProvenanceTag value={m.provenance} />
              </div>
              <div className="adv-mini-metric-val">{m.value}</div>
            </div>
          ))}
        </div>
      )}

      {answer.bullets.length > 0 && (
        <ul className="adv-bullets">
          {answer.bullets.map((b, idx) => (
            <li key={idx}>{b}</li>
          ))}
        </ul>
      )}

      <div className="adv-uncertainty" role="note">
        {isUnsupported ? (
          <ShieldAlert size={15} aria-hidden="true" />
        ) : (
          <Info size={15} aria-hidden="true" />
        )}
        <div>
          <strong>
            {isTa ? "நிச்சயமற்ற தன்மை & வரம்பு: " : "Uncertainty & limits: "}
          </strong>
          {answer.uncertainty}
        </div>
      </div>

      {answer.evidenceLinks.length > 0 && (
        <div className="adv-evidence-row">
          <span className="adv-evidence-label">
            {isTa ? "சான்று இணைப்புகள்" : "In-app evidence"}
          </span>
          {answer.evidenceLinks.map((link) =>
            link.kind === "whatsapp" ? (
              <button
                key={link.label}
                type="button"
                className="adv-evidence-link"
                onClick={() => onWhatsAppClick(link.whatsappIntent ?? {})}
              >
                <MessageCircle size={13} aria-hidden="true" />
                {link.label}
              </button>
            ) : (
              <Link
                key={`${link.to}-${link.label}`}
                to={link.to}
                className="adv-evidence-link"
                onClick={onEvidenceClick}
              >
                {link.label}
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            ),
          )}
        </div>
      )}

      {answer.suggestedFollowUps.length > 0 && (
        <div className="adv-followups">
          <span className="adv-evidence-label">
            {isTa ? "அடுத்து கேட்கலாம்" : "Try next"}
          </span>
          {answer.suggestedFollowUps.map((f) => (
            <button
              key={f.question}
              type="button"
              className="adv-chip-btn"
              onClick={() => onAskFollowUp(f.question)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      <div className="adv-stamp-line">
        <span>{answer.dataStamp}</span>
        {answer.classification.matchedTerms.length > 0 && (
          <span>
            {isTa ? "பொருந்திய சொற்கள்: " : "Matched cues: "}
            {answer.classification.matchedTerms.slice(0, 5).join(", ")}
          </span>
        )}
      </div>
    </article>
  );
}

export default function Advisor() {
  const health = useHealth();
  const plant = usePlant();
  const overview = useOverview();
  const heats = useHeats();
  const actions = useActions();
  const schedule = useSchedule();
  const mv = useMV();
  const carbon = useCarbon("last_30d", DEFAULT_PRODUCT);
  const renewables = useRenewables();
  const impact = useImpact();
  const validation = useValidation();

  const [lang, setLang] = useState<AdvisorLang>("en");
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<AskedTurn[]>([]);
  const [trialModeOpen, setTrialModeOpen] = useState(false);
  const [trialActivity, setTrialActivity] = useState<TrialActivityCounters>({
    queries: 0,
    evidenceClicks: 0,
    whatsappHandoffs: 0,
  });

  const snapshot: PlantDataSnapshot = useMemo(
    () => ({
      health: {
        data: health.data,
        isPending: health.isPending,
        isError: health.isError,
        errorMessage: health.error?.message,
      },
      plant: {
        data: plant.data,
        isPending: plant.isPending,
        isError: plant.isError,
        errorMessage: plant.error?.message,
      },
      overview: {
        data: overview.data,
        isPending: overview.isPending,
        isError: overview.isError,
        errorMessage: overview.error?.message,
      },
      heats: {
        data: heats.data,
        isPending: heats.isPending,
        isError: heats.isError,
        errorMessage: heats.error?.message,
      },
      actions: {
        data: actions.data,
        isPending: actions.isPending,
        isError: actions.isError,
        errorMessage: actions.error?.message,
      },
      schedule: {
        data: schedule.data,
        isPending: schedule.isPending,
        isError: schedule.isError,
        errorMessage: schedule.error?.message,
      },
      mv: {
        data: mv.data,
        isPending: mv.isPending,
        isError: mv.isError,
        errorMessage: mv.error?.message,
      },
      carbon: {
        data: carbon.data,
        isPending: carbon.isPending,
        isError: carbon.isError,
        errorMessage: carbon.error?.message,
      },
      renewables: {
        data: renewables.data,
        isPending: renewables.isPending,
        isError: renewables.isError,
        errorMessage: renewables.error?.message,
      },
      impact: {
        data: impact.data,
        isPending: impact.isPending,
        isError: impact.isError,
        errorMessage: impact.error?.message,
      },
      validation: {
        data: validation.data,
        isPending: validation.isPending,
        isError: validation.isError,
        errorMessage: validation.error?.message,
      },
    }),
    [
      health.data,
      health.isPending,
      health.isError,
      health.error,
      plant.data,
      plant.isPending,
      plant.isError,
      plant.error,
      overview.data,
      overview.isPending,
      overview.isError,
      overview.error,
      heats.data,
      heats.isPending,
      heats.isError,
      heats.error,
      actions.data,
      actions.isPending,
      actions.isError,
      actions.error,
      schedule.data,
      schedule.isPending,
      schedule.isError,
      schedule.error,
      mv.data,
      mv.isPending,
      mv.isError,
      mv.error,
      carbon.data,
      carbon.isPending,
      carbon.isError,
      carbon.error,
      renewables.data,
      renewables.isPending,
      renewables.isError,
      renewables.error,
      impact.data,
      impact.isPending,
      impact.isError,
      impact.error,
      validation.data,
      validation.isPending,
      validation.isError,
      validation.error,
    ],
  );

  const queries = [
    health,
    plant,
    overview,
    heats,
    actions,
    schedule,
    mv,
    carbon,
    renewables,
    impact,
    validation,
  ];
  const readyCount = queries.filter((q) => Boolean(q.data)).length;
  const errorCount = queries.filter((q) => q.isError).length;

  const answers = useMemo(
    () =>
      turns.map((turn) => ({
        ...buildAdvisorAnswer(turn.question, lang, snapshot, {
          autoDetectLang: turn.autoDetectLang,
        }),
        id: turn.id,
      })),
    [turns, lang, snapshot],
  );

  const submitQuestion = (raw: string, autoDetectLang = true) => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    setTurns((prev) => [
      {
        id: `turn-${Date.now()}-${prev.length + 1}`,
        question: cleaned,
        autoDetectLang,
      },
      ...prev,
    ]);
    setInput("");
    setTrialActivity((prev) => ({ ...prev, queries: prev.queries + 1 }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitQuestion(input, true);
  };

  const switchLanguage = (nextLang: AdvisorLang) => {
    setLang(nextLang);
    // When user manually switches UI language, render existing turns in that language.
    setTurns((prev) => prev.map((t) => ({ ...t, autoDetectLang: false })));
  };

  const refetchFailed = () => {
    queries.forEach((q) => {
      if (q.isError) void q.refetch();
    });
  };

  const isTa = lang === "ta";

  return (
    <div className="adv-page">
      <PageTitle
        title={isTa ? "ஆற்றல் ஆலோசகர்" : "Energy Advisor"}
        description={
          isTa
            ? "சாதனத்திலேயே இயங்கும் ஆங்கிலம்/தமிழ் ஆலோசகர் · தற்போதைய ஆலை API தரவு, சான்று இணைப்புகள் மற்றும் தெளிவான நிச்சயமற்ற குறிப்புகளுடன்"
            : "Grounded on-device English/Tamil energy assistant reading live plant API hooks, with in-app evidence links and explicit uncertainty"
        }
        badge={
          <span className="adv-badge-pill">
            <ShieldCheck size={12} aria-hidden="true" />
            {isTa
              ? "சாதனத்தில் இயங்கும் · வெளிப்புற LLM இல்லை"
              : "On-device · no external LLM"}
          </span>
        }
      >
        <div
          className="adv-lang-switch"
          role="group"
          aria-label={isTa ? "மொழி தேர்வு" : "Advisor language"}
        >
          <button
            type="button"
            className={lang === "en" ? "active" : undefined}
            aria-pressed={lang === "en"}
            onClick={() => switchLanguage("en")}
          >
            <Globe size={13} aria-hidden="true" />
            English
          </button>
          <button
            type="button"
            className={lang === "ta" ? "active" : undefined}
            aria-pressed={lang === "ta"}
            onClick={() => switchLanguage("ta")}
          >
            தமிழ்
          </button>
        </div>
        <button
          type="button"
          aria-expanded={trialModeOpen}
          onClick={() => setTrialModeOpen((v) => !v)}
        >
          <ClipboardList size={14} aria-hidden="true" />
          {isTa ? "பயனர் சோதனை முறை" : "Usability test mode"}
        </button>
      </PageTitle>

      <div className="adv-status-strip" role="status" aria-live="polite">
        <div className="adv-status-strip-left">
          <span
            className={`adv-status-dot${errorCount > 0 ? " warn" : ""}`}
            aria-hidden="true"
          />
          <strong>
            {isTa
              ? `ஆலை API தரவு: ${readyCount}/${queries.length} தயார்`
              : `Live API hooks: ${readyCount}/${queries.length} ready`}
          </strong>
          {health.data && (
            <span>
              {isTa ? "பதிப்பு" : "rev"} <code>{health.data.data_revision}</code>
            </span>
          )}
          {errorCount > 0 && (
            <button type="button" onClick={refetchFailed}>
              <RefreshCw size={12} aria-hidden="true" />
              {isTa
                ? `${errorCount} தோல்வி · மீண்டும் முயற்சி`
                : `Retry ${errorCount} unavailable`}
            </button>
          )}
        </div>
        <div className="adv-status-strip-right">
          <span className="adv-badge-pill neutral">
            {isTa
              ? "டெமோ ஆலை · மாதிரி + அளவிடப்பட்ட சான்று"
              : "Demo plant · simulated twin + measured UCI check"}
          </span>
        </div>
      </div>

      {trialModeOpen && (
        <UsabilityTrialPanel
          lang={lang}
          dataRevision={health.data?.data_revision ?? null}
          demoClock={health.data?.clock.at ?? null}
          activity={trialActivity}
          onResetTaskActivity={() =>
            setTrialActivity({
              queries: 0,
              evidenceClicks: 0,
              whatsappHandoffs: 0,
            })
          }
          onClose={() => setTrialModeOpen(false)}
        />
      )}

      <div className="adv-layout">
        <div className="adv-main-col">
          <section
            className="card"
            aria-labelledby="adv-assistant-heading"
          >
            <header className="card-header">
              <div>
                <h2 id="adv-assistant-heading">
                  {isTa
                    ? "ஆலை தரவு அடிப்படையிலான கேள்வி–பதில்"
                    : "Ask your plant data"}
                </h2>
                <p>
                  {isTa
                    ? "இலகுவான உள்ளூர் நோக்க வகைப்படுத்தி · ஆங்கிலம் அல்லது தமிழில் கேளுங்கள்; தெரியாதவற்றை ஊகிக்காது"
                    : "Lightweight local intent classifier · ask in English or Tamil; unsupported questions are refused clearly"}
                </p>
              </div>
              {turns.length > 0 && (
                <button type="button" onClick={() => setTurns([])}>
                  {isTa ? "உரையாடலை அழி" : "Clear thread"}
                </button>
              )}
            </header>

            <div className="card-body">
              <div
                className="adv-prompts-wrap"
                role="group"
                aria-label={isTa ? "மாதிரி கேள்விகள்" : "Suggested questions"}
              >
                {SAMPLE_PROMPTS[lang].map((p) => (
                  <button
                    key={p.question}
                    type="button"
                    className={`adv-chip-btn${p.intent === "unsupported" ? " guard" : ""}`}
                    onClick={() => submitQuestion(p.question, false)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <form className="adv-compose" onSubmit={handleSubmit}>
                <label className="sr-only" htmlFor="adv-question-input">
                  {isTa
                    ? "ஆலை ஆற்றல் கேள்வியை உள்ளிடவும்"
                    : "Ask a question about plant energy data"}
                </label>
                <input
                  id="adv-question-input"
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    isTa
                      ? "ஆங்கிலம் அல்லது தமிழில் கேளுங்கள் (உதா: நாளைய திட்டம் எவ்வளவு சேமிக்கும்?)"
                      : "Ask in English or Tamil (e.g. What is today's lead holding waste?)"
                  }
                />
                <button
                  type="submit"
                  className="primary"
                  disabled={!input.trim()}
                >
                  <Send size={15} aria-hidden="true" />
                  {isTa ? "கேள்" : "Ask"}
                </button>
              </form>

              <div className="adv-helper-line">
                <span>
                  {isTa
                    ? "எந்த வெளிப்புற AI API அழைப்பும் இல்லை · தமிழ் உரை உள்ளீடு தானாகத் தமிழ் பதிலைத் தரும்."
                    : "Zero external AI calls · typing in Tamil script automatically answers in Tamil."}
                </span>
                <span>
                  {isTa
                    ? "தமிழ் வாசகங்கள் ஆலை முன்னோட்ட மதிப்பாய்வுக்காக உருவாக்கப்பட்டுள்ளன."
                    : "Tamil copy drafted for native shop-floor review (docs/TRANSLATIONS.md)."}
                </span>
              </div>

              {answers.length === 0 ? (
                <div className="adv-thread">
                  <div className="adv-uncertainty" role="note">
                    <Info size={16} aria-hidden="true" />
                    <div>
                      <strong>
                        {isTa
                          ? "தொடங்க ஒரு கேள்வியைத் தேர்ந்தெடுக்கவும் அல்லது தட்டச்சு செய்யவும்."
                          : "Choose a prompt above or ask a question to begin."}
                      </strong>{" "}
                      {isTa
                        ? "ஒவ்வொரு பதிலும் நேரடி API எண்கள், மூல முத்திரை (Simulated / Modelled / Measured / Assumption), நிச்சயமற்ற வரம்பு மற்றும் செயலிக்குள் உள்ள சான்று இணைப்புகளைக் காட்டும்."
                        : "Every answer cites live API figures, provenance tags (Simulated / Modelled / Measured / Assumption), explicit uncertainty, and deep links to the underlying screen."}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="adv-thread" aria-live="polite">
                  {answers.map((ans) => (
                    <AnswerCard
                      key={ans.id}
                      answer={ans}
                      onAskFollowUp={(q) => submitQuestion(q, false)}
                      onEvidenceClick={() =>
                        setTrialActivity((prev) => ({
                          ...prev,
                          evidenceClicks: prev.evidenceClicks + 1,
                        }))
                      }
                      onWhatsAppClick={(intent) => {
                        openSimulator(intent);
                        setTrialActivity((prev) => ({
                          ...prev,
                          whatsappHandoffs: prev.whatsappHandoffs + 1,
                        }));
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="adv-side-col">
          <VoiceHeatLogger
            lang={lang}
            heatLogMode={health.data?.heat_log_mode ?? "preview"}
            onSimulatorHandoff={() =>
              setTrialActivity((prev) => ({
                ...prev,
                whatsappHandoffs: prev.whatsappHandoffs + 1,
              }))
            }
          />

          <section
            className="card"
            aria-labelledby="adv-scope-heading"
          >
            <header className="card-header">
              <div>
                <h2 id="adv-scope-heading">
                  {isTa
                    ? "இந்த ஆலோசகரின் வரம்பு & நேர்மை விதிகள்"
                    : "Scope & grounding guardrails"}
                </h2>
                <p>
                  {isTa
                    ? "எதைச் செய்ய முடியும், எதை மறுக்கும்"
                    : "What this local assistant covers and what it refuses"}
                </p>
              </div>
              <AlertTriangle size={16} aria-hidden="true" />
            </header>
            <div className="card-body">
              <ul className="adv-scope-list">
                <li>
                  <strong>{isTa ? "தரவு ஆதாரம்:" : "Grounded only:"}</strong>{" "}
                  {isTa
                    ? "தற்போதைய UrjaLens API கொக்கிகளிலிருந்து வரும் எண்களை மட்டுமே காட்டும்; API கிடைக்காவிட்டால் ஊகிக்காது."
                    : "Reads only live React Query API payloads; never fabricates numbers when an endpoint is loading or unavailable."}
                </li>
                <li>
                  <strong>{isTa ? "ஆபத்து ≠ சேமிப்பு:" : "Risk ≠ saving:"}</strong>{" "}
                  {isTa
                    ? "டிமாண்ட் கட்டண ஆபத்து எப்போதும் சேமிப்பு வாய்ப்புகளிலிருந்து தனியாகவே காட்டப்படும்."
                    : "Demand-charge risk is always reported separately from open monthly opportunity savings."}
                </li>
                <li>
                  <strong>{isTa ? "பாதுகாப்பு நிறுத்தம்:" : "Strict refusal:"}</strong>{" "}
                  {isTa
                    ? "ஃபர்னஸ்/PLC கட்டுப்பாடு, பொது உரையாடல், சரிபார்க்கப்பட்ட CBAM சான்றிதழ் உரிமைகோரல்கள் மற்றும் தெளிவற்ற கேள்விகளை வெளிப்படையாக மறுக்கும்."
                    : "Refuses out-of-domain queries, furnace/PLC control commands, real-customer claims, and ambiguous low-confidence inputs."}
                </li>
                <li>
                  <strong>{isTa ? "பயனர் சோதனை:" : "Usability trial:"}</strong>{" "}
                  {isTa
                    ? "பயனர் சோதனை முறை முற்றிலும் உள்ளூரில் இயங்கும்; கற்பனை பயனர்கள் எதுவும் சேர்க்கப்படவில்லை."
                    : "Timed usability test mode starts empty with zero fabricated participants and exports locally recorded JSON/CSV."}
                </li>
              </ul>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
