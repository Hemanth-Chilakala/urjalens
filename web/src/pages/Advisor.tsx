import { lazy, Suspense, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  ClipboardList,
  Globe,
  Info,
  List,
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
import { answeredQuestion, browseMatches } from "../advisor/questions.ts";
import { TOPICS } from "../advisor/topics.ts";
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
import type { TrialActivityCounters } from "../advisor/UsabilityTrialPanel.tsx";
import "../advisor/advisor.css";

/** Its own file, so the question box does not wait for it. */
const VoiceHeatLogger = lazy(() => import("../advisor/VoiceHeatLogger.tsx").then((m) => ({ default: m.VoiceHeatLogger })));
/** The rules card under the answers. */
const AdvisorScope = lazy(() => import("../advisor/AdvisorScope.tsx").then((m) => ({ default: m.AdvisorScope })));
/** Off by default, so it is only fetched when test mode is opened. */
const UsabilityTrialPanel = lazy(() => import("../advisor/UsabilityTrialPanel.tsx").then((m) => ({ default: m.UsabilityTrialPanel })));

interface AskedTurn {
  id: string;
  question: string;
  autoDetectLang: boolean;
}

/** Full questions the Advisor is sure to answer. Tab, the arrow keys and Escape all work. */
function QuestionList({ id, text, lang, short, onAsk, onLeave }: {
  id: string;
  text: string;
  lang: AdvisorLang;
  /** While typing with the list closed: the few closest questions, without headings. */
  short: boolean;
  onAsk: (q: string) => void;
  onLeave: () => void;
}) {
  const isTa = lang === "ta";
  const groups = useMemo(() => browseMatches(text, lang), [text, lang]);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.preventDefault(); return onLeave(); }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll("button")];
    const next = all.indexOf(e.target as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
    if (next < 0) document.getElementById("adv-question-input")?.focus();
    else all[Math.min(next, all.length - 1)]?.focus();
  };
  const ask = (t: keyof typeof TOPICS) => (
    <li key={t}>
      <button type="button" className="adv-browse-btn" onClick={() => onAsk(TOPICS[t].question[lang])}>
        {TOPICS[t].question[lang]}
      </button>
    </li>
  );
  const closest = groups.flatMap((g) => g.topics).slice(0, 4);
  if (short && !closest.length) return null;
  return (
    <div id={id} className={`adv-browse${short ? " short" : ""}`} role="group" aria-label={isTa ? "கேட்கக்கூடிய கேள்விகள்" : "Questions you can ask"} onKeyDown={move}>
      {short ? (
        <ul>{closest.map(ask)}</ul>
      ) : groups.length ? (
        groups.map((g) => (
          <section key={g.group.en}>
            <h3>{g.group[lang]}</h3>
            <ul>{g.topics.map(ask)}</ul>
          </section>
        ))
      ) : (
        <p>{isTa ? "இந்தச் சொற்களுடன் பட்டியலில் கேள்வி இல்லை. உங்கள் கேள்வியை அப்படியே கேட்கலாம்." : "No listed question has those words. You can still ask yours."}</p>
      )}
    </div>
  );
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
  // Not sure what was meant: only the choices are shown, with no figure.
  const choosing = answer.classification.guardReason === "unsure";
  const { near = [], sure } = answer.classification;
  const reading = isUnsupported ? null : answeredQuestion(answer.classification, answer.lang);
  const others = sure === false ? near.map((t) => TOPICS[t].question[answer.lang]).filter((q) => q !== reading) : [];

  return (
    <article
      id={answer.id}
      tabIndex={-1}
      className={`adv-answer-card${choosing ? " choosing" : isUnsupported ? " unsupported" : ""}`}
      aria-label={answer.title}
    >
      <div className="adv-answer-question">
        <span>
          {isTa ? "கேள்வி: " : "Asked: "}
          <strong>{answer.question}</strong>
        </span>
        <span className="adv-classifier-meta">
          <span
            className={`adv-intent-tag${isUnsupported && !choosing ? " unsupported" : ""}`}
          >
            {choosing ? (isTa ? "தேர்வு செய்யுங்கள்" : "Pick one") : answer.classification.ask === "safe_limit" ? (isTa ? "பாதுகாப்பு" : "Safety") : TOPIC_LABELS[answer.classification.intent][answer.lang]}
          </span>
        </span>
      </div>

      {reading && (
        <div className="adv-reading">
          <span>
            {isTa ? "இதற்கான பதில்: " : "Answering: "}
            <strong>{reading}</strong>
          </span>
          {others.length > 0 && <span>{isTa ? "அல்லது இதையா?" : "Or did you mean"}</span>}
          {others.map((q) => (
            <button key={q} type="button" className="adv-chip-btn" onClick={() => onAskFollowUp(q)}>
              {q}
            </button>
          ))}
        </div>
      )}

      {/* A choice is one line and three questions: no heading, no figure. */}
      {!choosing && (
        <div className="adv-answer-head">
          <h3>{answer.title}</h3>
          {!isUnsupported && answer.classification.ask !== "safe_limit" && (
            <div className="adv-provenance-row">
              {answer.provenances.map((p) => (
                <ProvenanceTag key={p} value={p} />
              ))}
            </div>
          )}
        </div>
      )}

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

      {choosing ? (
        <ul className="adv-choices">
          {answer.suggestedFollowUps.map((f) => (
            <li key={f.question}>
              <button type="button" className="adv-browse-btn" onClick={() => onAskFollowUp(f.question)}>
                {f.question}
              </button>
            </li>
          ))}
        </ul>
      ) : answer.suggestedFollowUps.length > 0 && (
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

      {!choosing && (
        <div className="adv-stamp-line">
          <span>{answer.dataStamp}</span>
        </div>
      )}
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
  const [listOpen, setListOpen] = useState(false);
  /** Escape hides the suggestions until the text changes. */
  const [hushed, setHushed] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [trialModeOpen, setTrialModeOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [trialActivity, setTrialActivity] = useState<TrialActivityCounters>({
    queries: 0,
    evidenceClicks: 0,
    whatsappHandoffs: 0,
  });

  const slices = { health, plant, overview, heats, actions, schedule, mv, carbon, renewables, impact, validation };
  const queries = Object.values(slices);
  const snapshot = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(slices).map(([key, q]) => [key, { data: q.data, isPending: q.isPending, isError: q.isError, errorMessage: q.error?.message }]),
      ) as PlantDataSnapshot,
    queries.flatMap((q) => [q.data, q.isPending, q.isError, q.error]),
  );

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

  const submitQuestion = (raw: string, autoDetectLang = true): string | null => {
    const cleaned = raw.trim();
    if (!cleaned) return null;
    const id = `turn-${Date.now()}-${turns.length + 1}`;
    setTurns((prev) => [
      {
        id,
        question: cleaned,
        autoDetectLang,
      },
      ...prev,
    ]);
    setInput("");
    setListOpen(false);
    setTrialActivity((prev) => ({ ...prev, queries: prev.queries + 1 }));
    return id;
  };

  /** A tapped question goes away with its list or moves down, so the keyboard and the view go to the new answer. */
  const askTapped = (question: string) => {
    const id = submitQuestion(question, false);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.focus());
  };
  const leaveList = () => {
    setListOpen(false);
    setHushed(input);
    inputRef.current?.focus();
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
  const listShown = listOpen || (input.trim().length > 2 && input !== hushed);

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
              ? "உலாவியில் இயங்கும், வெளி AI இல்லை"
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
        <Suspense fallback={null}>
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
        </Suspense>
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
                    ? "ஒரு கேள்வியைத் தேர்ந்தெடுங்கள் அல்லது தட்டச்சு செய்யுங்கள். உறுதியாகப் புரியாவிட்டால் உங்களிடமே கேட்கும்."
                    : "Pick a question or type your own. If it is not sure what you mean, it asks you."}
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
                  ref={inputRef}
                  type="text"
                  autoComplete="off"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown" && listShown) {
                      e.preventDefault();
                      document.querySelector<HTMLButtonElement>("#adv-browse button")?.focus();
                    } else if (e.key === "Escape" && listShown) leaveList();
                  }}
                  placeholder={
                    isTa
                      ? "ஆங்கிலம் அல்லது தமிழில் கேளுங்கள் (உதா: நாளைய திட்டம் எவ்வளவு சேமிக்கும்?)"
                      : "Ask in English or Tamil (e.g. What does power cost at 7 pm?)"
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

              <div className="adv-browse-bar">
                <button
                  type="button"
                  className="adv-browse-toggle"
                  aria-expanded={listOpen}
                  aria-controls="adv-browse"
                  onClick={() => setListOpen((v) => !v)}
                >
                  <List size={14} aria-hidden="true" />
                  {isTa ? "என்னென்ன கேட்கலாம்?" : "What can I ask?"}
                </button>
                {listOpen && <span>{isTa ? "பெட்டியில் எழுதினால் பட்டியல் சுருங்கும்." : "Type in the box to shorten the list."}</span>}
              </div>
              {listShown && (
                <QuestionList id="adv-browse" text={input} lang={lang} short={!listOpen} onAsk={askTapped} onLeave={leaveList} />
              )}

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
                      onAskFollowUp={askTapped}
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
          <Suspense fallback={null}>
            <AdvisorScope isTa={isTa} />
          </Suspense>
        </div>

        <div className="adv-side-col">
          {voiceOpen ? (
            <Suspense fallback={<section className="card adv-voice-card" aria-busy="true" />}>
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
            </Suspense>
          ) : (
            // The logger is fetched only when someone opens it.
            <section className="card adv-voice-card" aria-labelledby="adv-voice-heading">
              <header className="card-header">
                <div>
                  <h2 id="adv-voice-heading">{isTa ? "குரல் & கைமுறை ஹீட் பதிவு" : "Log a heat by voice or by hand"}</h2>
                  <p>{isTa ? "அனுப்பும் முன் நீங்களே சரிபார்க்கலாம்." : "You check it before it goes to the WhatsApp simulator"}</p>
                </div>
              </header>
              <div className="card-body">
                <button type="button" onClick={() => setVoiceOpen(true)}>
                  {isTa ? "ஹீட் பதிவைத் திற" : "Open the heat logger"}
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
