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
  AdvisorIntentId,
  AdvisorLang,
  PlantDataSnapshot,
} from "../advisor/types.ts";

const TOPIC_LABELS: Record<AdvisorIntentId, Record<AdvisorLang, string>> = {
  lead_heat: { en: "Holding waste", ta: "ஹோல்டிங் வீண்" },
  heat_lookup: { en: "Heat check", ta: "ஹீட் விவரம்" },
  lab_what_if: { en: "Factory Lab", ta: "Factory Lab" },
  actions_waste: { en: "Open actions", ta: "திறந்த வேலைகள்" },
  bill_drivers: { en: "Bill drivers", ta: "கட்டண காரணங்கள்" },
  demand_charge: { en: "Demand risk", ta: "டிமாண்ட் ஆபத்து" },
  machine_ranking: { en: "Machine waste", ta: "இயந்திர வீண்" },
  machine_status: { en: "Machine check", ta: "இயந்திர நிலை" },
  today_summary: { en: "Today", ta: "இன்று" },
  schedule_plan: { en: "Heat plan", ta: "உற்பத்தி திட்டம்" },
  savings_mv: { en: "Savings", ta: "சேமிப்பு" },
  heats_sec: { en: "Energy per tonne", ta: "டன்னுக்கு மின்சாரம்" },
  carbon_cbam: { en: "Carbon", ta: "கார்பன்" },
  decarbonise_solar: { en: "Solar & clean power", ta: "சோலார்" },
  tariff_plant: { en: "Tariff", ta: "மின் கட்டணம்" },
  evidence_limits: { en: "Real vs simulated", ta: "உண்மை vs மாதிரி" },
  impact_annual: { en: "Payback & annual", ta: "பேபேக்" },
  price_capex: { en: "Pricing", ta: "விலை" },
  product_overview: { en: "About UrjaLens", ta: "UrjaLens அறிமுகம்" },
  approval_control: { en: "Control & approval", ta: "அனுமதி & கட்டுப்பாடு" },
  voice_log_help: { en: "Heat log", ta: "ஹீட் பதிவு" },
  melt_time: { en: "Melting hours", ta: "உருக்கும் நேரம்" },
  leak_check: { en: "Leak check", ta: "கசிவு சோதனை" },
  about: { en: "About UrjaLens", ta: "UrjaLens அறிமுகம்" },
  unsupported: { en: "Outside plant data", ta: "வரம்பிற்கு வெளியே" },
};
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
            {TOPIC_LABELS[answer.classification.intent][answer.lang]}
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

      {!isUnsupported && answer.uncertainty && (
        <div className="adv-uncertainty" role="note">
          <Info size={15} aria-hidden="true" />
          <div>
            <strong>
              {isTa ? "நிச்சயமற்ற தன்மை & வரம்பு: " : "What is uncertain: "}
            </strong>
            {answer.uncertainty}
          </div>
        </div>
      )}

      {answer.evidenceLinks.length > 0 && (
        <div className="adv-evidence-row">
          <span className="adv-evidence-label">
            {isTa ? "சான்று இணைப்புகள்" : "See the source"}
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
            {isUnsupported
              ? isTa
                ? "கேட்கக்கூடிய கேள்விகள்"
                : "Questions I can answer"
              : isTa
                ? "அடுத்து கேட்கலாம்"
                : "Try next"}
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

  // Newest first on screen, but read oldest first: "why?" uses the question just before it.
  const answers = useMemo(() => {
    const done: AdvisorAnswer[] = [];
    for (const turn of [...turns].reverse()) {
      const answer = buildAdvisorAnswer(turn.question, lang, snapshot, {
        autoDetectLang: turn.autoDetectLang,
        previous: done[0]?.classification,
      });
      done.unshift({ ...answer, id: turn.id });
    }
    return done;
  }, [turns, lang, snapshot]);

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
            ? "ஆங்கிலம் அல்லது தமிழில் ஆலைத் தரவு பற்றிக் கேளுங்கள். ஒவ்வொரு பதிலும் எண்கள், ஆதாரம் மற்றும் நிச்சயமற்ற குறிப்புகளைக் காட்டும்."
            : "Ask about the plant in English or Tamil. Every answer shows its numbers, where they come from and what is uncertain."
        }
        badge={
          <span className="adv-badge-pill">
            <ShieldCheck size={12} aria-hidden="true" />
            {isTa
              ? "சாதனத்தில் இயங்கும் · வெளிப்புற LLM இல்லை"
              : "Runs in your browser, no outside AI"}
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
              ? `ஆலைத் தரவு: ${readyCount}/${queries.length} தயார்`
              : readyCount === queries.length ? "Plant data loaded" : `Loading plant data: ${readyCount} of ${queries.length}`}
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
              : "Simulated plant, plus one check on real factory data"}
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
                    : "Pick a question or type your own. It says so when it cannot answer."}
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
                      : "Ask in English or Tamil (e.g. Can I melt at 7 pm?)"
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
                    ? "தமிழில் தட்டச்சு செய்தால் தமிழிலேயே பதில் வரும்."
                    : "Type in Tamil script and it answers in Tamil."}
                </span>
                <span>
                  {isTa
                    ? "தமிழ் வாசகங்கள் ஆலை முன்னோட்ட மதிப்பாய்வுக்காக உருவாக்கப்பட்டுள்ளன."
                    : "The Tamil text still needs a review by a native speaker."}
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
                          : "Choose a question above to begin."}
                      </strong>{" "}
                      {isTa
                        ? "ஒவ்வொரு பதிலும் எண்கள் வந்த பக்கத்திற்கான நேரடி இணைப்பைக் காட்டும்."
                        : "Each answer links to the page its numbers come from."}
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
          <section
            className="card"
            aria-labelledby="adv-scope-heading"
          >
            <header className="card-header">
              <div>
                <h2 id="adv-scope-heading">
                  {isTa
                    ? "இந்த ஆலோசகரின் வரம்பு & நேர்மை விதிகள்"
                    : "What it will and will not do"}
                </h2>
                <p>
                  {isTa
                    ? "எதைச் செய்ய முடியும், எதை மறுக்கும்"
                    : "The rules behind every answer"}
                </p>
              </div>
              <AlertTriangle size={16} aria-hidden="true" />
            </header>
            <div className="card-body">
              <ul className="adv-scope-list">
                <li>
                  <strong>{isTa ? "தரவு ஆதாரம்:" : "Plant data only."}</strong>{" "}
                  {isTa
                    ? "மற்ற பக்கங்களில் உள்ள அதே ஆலை எண்களை மட்டுமே காட்டும்; தரவு இல்லாவிட்டால் வெளிப்படையாகச் சொல்லும்."
                    : "It reads the same figures as the other pages. If one is missing, it says so."}
                </li>
                <li>
                  <strong>{isTa ? "ஆபத்து ≠ சேமிப்பு:" : "A risk is not a saving."}</strong>{" "}
                  {isTa
                    ? "டிமாண்ட் கட்டண ஆபத்து எப்போதும் சேமிப்பு வாய்ப்புகளிலிருந்து தனியாகவே காட்டப்படும்."
                    : "Demand-charge risk is never added to the savings you could make."}
                </li>
                <li>
                  <strong>{isTa ? "பாதுகாப்பு நிறுத்தம்:" : "No control."}</strong>{" "}
                  {isTa
                    ? "ஃபர்னஸ்/PLC கட்டுப்பாடு, பொது உரையாடல், சரிபார்க்கப்பட்ட CBAM சான்றிதழ் உரிமைகோரல்கள் மற்றும் தெளிவற்ற கேள்விகளை வெளிப்படையாக மறுக்கும்."
                    : "It cannot operate the furnace. It turns down unclear or unrelated questions."}
                </li>
                <li>
                  <strong>{isTa ? "பயனர் சோதனை:" : "Test mode."}</strong>{" "}
                  {isTa
                    ? "பயனர் சோதனை முறை முற்றிலும் உள்ளூரில் இயங்கும்; கற்பனை பயனர்கள் எதுவும் சேர்க்கப்படவில்லை."
                    : "Times real people doing real tasks. It starts empty, and results stay in this browser until you export them."}
                </li>
              </ul>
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
        </div>
      </div>
    </div>
  );
}
