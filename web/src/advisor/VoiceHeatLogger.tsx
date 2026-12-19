import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  MessageCircle,
  Mic,
  MicOff,
  RotateCcw,
  Square,
} from "lucide-react";
import { openSimulator } from "../components/WhatsApp";
import type { AdvisorLang, HeatGradeCode } from "./types.ts";
import {
  getSpeechRecognitionCtor,
  isSpeechRecognitionSupported,
  MAX_HEAT_NO,
  MAX_WEIGHT_KG,
  MIN_HEAT_NO,
  MIN_WEIGHT_KG,
  parseHeatLogInput,
  validateHeatLogDraft,
  VOICE_SAMPLE_TRANSCRIPTS,
  type BrowserSpeechRecognition,
} from "./voiceHeatLog.ts";

interface VoiceHeatLoggerProps {
  lang: AdvisorLang;
  heatLogMode?: "preview" | "commit";
  onSimulatorHandoff?: (command: string, usedVoice: boolean) => void;
}

type MicStatus = "idle" | "listening" | "captured" | "error" | "unsupported";

export function VoiceHeatLogger({
  lang,
  heatLogMode = "preview",
  onSimulatorHandoff,
}: VoiceHeatLoggerProps) {
  const speechSupported = isSpeechRecognitionSupported();
  const [voiceLang, setVoiceLang] = useState<"en-IN" | "ta-IN">(
    lang === "ta" ? "ta-IN" : "en-IN",
  );
  const [consentChecked, setConsentChecked] = useState(false);
  const [micStatus, setMicStatus] = useState<MicStatus>(
    speechSupported ? "idle" : "unsupported",
  );
  const [micMessage, setMicMessage] = useState("");
  const [rawTranscript, setRawTranscript] = useState("");
  const [usedVoiceForDraft, setUsedVoiceForDraft] = useState(false);

  // Editable review draft fields (never auto-sent).
  const [heatNoInput, setHeatNoInput] = useState("");
  const [gradeInput, setGradeInput] = useState<HeatGradeCode | "">("");
  const [weightKgInput, setWeightKgInput] = useState("");
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [lastSent, setLastSent] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  useEffect(() => {
    setVoiceLang(lang === "ta" ? "ta-IN" : "en-IN");
  }, [lang]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ignore cleanup errors if speech engine already stopped.
      }
      recognitionRef.current = null;
    };
  }, []);

  const applyTranscriptToDraft = (text: string, fromVoice: boolean) => {
    setRawTranscript(text);
    setUsedVoiceForDraft(fromVoice);
    const parsed = parseHeatLogInput(text, lang);
    setHeatNoInput(parsed.heatNo != null ? String(parsed.heatNo) : "");
    setGradeInput(parsed.grade ?? "");
    setWeightKgInput(parsed.weightKg != null ? String(parsed.weightKg) : "");
    setParseWarnings(parsed.warnings);
    setLastSent(null);
  };

  const stopListening = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore if already stopped.
    }
    recognitionRef.current = null;
    setMicStatus((prev) => (prev === "listening" ? "idle" : prev));
  };

  const startListening = () => {
    if (!consentChecked) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMicStatus("unsupported");
      setMicMessage(
        lang === "ta"
          ? "இந்த உலாவியில் குரல் அங்கீகாரம் இல்லை. கீழே கைமுறையாகப் பதிவு செய்யவும்."
          : "Browser speech recognition is not supported here. Use the manual entry fields below.",
      );
      return;
    }

    try {
      recognitionRef.current?.abort();
    } catch {
      // Ignore prior session errors.
    }

    const rec = new Ctor();
    rec.lang = voiceLang;
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setMicStatus("listening");
      setMicMessage(
        lang === "ta"
          ? "கேட்கிறது… உதாரணம்: “ஹீட் 7 எஸ்ஜி 1450 கிலோ”"
          : "Listening… e.g. “Heat 7 SG 1450 kg”",
      );
    };

    rec.onresult = (event) => {
      const pieces: string[] = [];
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const alt = res?.[0];
        if (alt?.transcript) pieces.push(alt.transcript);
      }
      const transcript = pieces.join(" ").trim();
      if (transcript) {
        applyTranscriptToDraft(transcript, true);
        setMicStatus("captured");
        setMicMessage(
          lang === "ta"
            ? "குரல் உரையாக மாற்றப்பட்டது. கீழே உள்ள மதிப்புகளைச் சரிபார்த்து அனுப்பவும்."
            : "Transcript captured. Review and edit the parsed fields below before sending.",
        );
      } else {
        setMicStatus("error");
        setMicMessage(
          lang === "ta"
            ? "தெளிவான பேச்சு பதிவாகவில்லை. மீண்டும் முயற்சிக்கவும் அல்லது கைமுறையாக உள்ளிடவும்."
            : "No speech detected. Try again or enter the heat details manually.",
        );
      }
    };

    rec.onerror = (event) => {
      setMicStatus("error");
      const code = event.error;
      if (code === "not-allowed" || code === "service-not-allowed") {
        setMicMessage(
          lang === "ta"
            ? "மைக்ரோஃபோன் அனுமதி மறுக்கப்பட்டது. கைமுறைப் படிவத்தைப் பயன்படுத்தவும்."
            : "Microphone permission was denied. You can log the heat manually below.",
        );
      } else if (code === "no-speech") {
        setMicMessage(
          lang === "ta"
            ? "பேச்சு கேட்கவில்லை. மைக்கிற்கு அருகில் பேசவும் அல்லது கைமுறையாக உள்ளிடவும்."
            : "No speech heard. Speak clearly near the mic or use manual entry below.",
        );
      } else {
        setMicMessage(
          lang === "ta"
            ? `குரல் பிழை (${code}). கைமுறைப் படிவத்தைப் பயன்படுத்தவும்.`
            : `Voice recognition error (${code}). Use manual entry below instead.`,
        );
      }
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setMicStatus((prev) => (prev === "listening" ? "idle" : prev));
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      setMicStatus("error");
      setMicMessage(
        lang === "ta"
          ? "மைக்ரோஃபோனைத் தொடங்க முடியவில்லை. கைமுறைப் படிவத்தைப் பயன்படுத்தவும்."
          : "Could not start microphone capture. Use manual entry below.",
      );
    }
  };

  const parsedHeatNo =
    heatNoInput.trim() === "" ? null : Number.parseInt(heatNoInput, 10);
  const parsedGrade: HeatGradeCode | null =
    gradeInput === "SG" || gradeInput === "FG" ? gradeInput : null;
  const parsedWeightKg =
    weightKgInput.trim() === "" ? null : Number.parseFloat(weightKgInput);

  const validation = validateHeatLogDraft(
    {
      heatNo: Number.isNaN(parsedHeatNo) ? null : parsedHeatNo,
      grade: parsedGrade,
      weightKg: Number.isNaN(parsedWeightKg) ? null : parsedWeightKg,
    },
    lang,
  );

  const hasAnyDraftInput =
    heatNoInput.trim() !== "" ||
    gradeInput !== "" ||
    weightKgInput.trim() !== "";

  const tonnesDisplay =
    parsedWeightKg != null && Number.isFinite(parsedWeightKg) && parsedWeightKg > 0
      ? `${(parsedWeightKg / 1000).toFixed(3)} t`
      : "—";

  const handleReset = () => {
    stopListening();
    setRawTranscript("");
    setHeatNoInput("");
    setGradeInput("");
    setWeightKgInput("");
    setParseWarnings([]);
    setLastSent(null);
    setUsedVoiceForDraft(false);
    setMicMessage("");
    setMicStatus(speechSupported ? "idle" : "unsupported");
  };

  const handleSendToSimulator = () => {
    if (!validation.valid || !validation.canonicalCommand) return;
    const cmd = validation.canonicalCommand;
    openSimulator({ text: cmd });
    setLastSent(cmd);
    onSimulatorHandoff?.(cmd, usedVoiceForDraft);
  };

  return (
    <section
      className="card adv-voice-card"
      aria-labelledby="adv-voice-heading"
    >
      <header className="card-header">
        <div>
          <h2 id="adv-voice-heading">
            {lang === "ta"
              ? "குரல் & கைமுறை ஹீட் பதிவு"
              : "Voice & manual heat logging"}
          </h2>
          <p>
            {lang === "ta"
              ? "விருப்பத்திற்குரிய ஆங்கிலம்/தமிழ் குரல் உள்ளீடு · அனுப்பும் முன் மனித சரிபார்ப்பு கட்டாயம்"
              : "Optional English/Tamil voice capture · reviewed before passing to WhatsApp simulator"}
          </p>
        </div>
        <span className="adv-badge-pill">
          {speechSupported
            ? lang === "ta"
              ? "குரல் + கைமுறை"
              : "Voice + Manual"
            : lang === "ta"
              ? "கைமுறை மட்டும்"
              : "Manual fallback"}
        </span>
      </header>

      <div className="card-body adv-voice-body">
        <div className="adv-privacy-box" role="note">
          <div className="adv-privacy-title">
            <Lock size={14} aria-hidden="true" />
            <strong>
              {lang === "ta"
                ? "மைக்ரோஃபோன் அனுமதி & தனியுரிமை அறிவிப்பு"
                : "Microphone permission & privacy notice"}
            </strong>
          </div>
          <p>
            {lang === "ta"
              ? "குரல் பதிவு நீங்கள் தொடங்கும்போது மட்டுமே இயங்கும். UrjaLens ஒலியைப் பதிவு செய்யாது அல்லது சேமிக்காது. ஆனால் உலாவியின் Web Speech API (Chrome/Edge) உரையாக மாற்ற உலாவி நிறுவனத்தின் பேச்சு சேவையைப் பயன்படுத்தலாம். கீழே கைமுறை உள்ளீடு எப்போதும் உள்ளது."
              : "Voice capture starts only when you press Listen. UrjaLens does not record or store audio, though your browser's Web Speech API may process audio via the browser vendor's speech service. Manual entry below requires no microphone."}
          </p>
          <label className="adv-consent-row">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
            />
            <span>
              {lang === "ta"
                ? "உலாவி குரல் அங்கீகார விவரத்தைப் புரிந்துகொண்டு, இந்த ஹீட் பதிவிற்கு மைக்ரோஃபோனைப் பயன்படுத்த ஒப்புக்கொள்கிறேன்."
                : "I understand how browser speech recognition works and want to enable microphone capture for this entry."}
            </span>
          </label>
        </div>

        <div className="adv-voice-controls">
          <label className="adv-field-inline" htmlFor="adv-voice-lang">
            <span>{lang === "ta" ? "குரல் மொழி" : "Speech language"}</span>
            <select
              id="adv-voice-lang"
              value={voiceLang}
              onChange={(e) =>
                setVoiceLang(e.target.value as "en-IN" | "ta-IN")
              }
            >
              <option value="en-IN">English (India · en-IN)</option>
              <option value="ta-IN">தமிழ் (இந்தியா · ta-IN)</option>
            </select>
          </label>

          <div className="adv-voice-buttons">
            {micStatus === "listening" ? (
              <button
                type="button"
                className="adv-btn-danger"
                onClick={stopListening}
              >
                <Square size={14} aria-hidden="true" />
                {lang === "ta" ? "நிறுத்து" : "Stop listening"}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={!speechSupported || !consentChecked}
                onClick={startListening}
                title={
                  !speechSupported
                    ? "Browser speech recognition unavailable"
                    : !consentChecked
                      ? "Acknowledge the privacy notice first"
                      : undefined
                }
              >
                {speechSupported ? (
                  <Mic size={14} aria-hidden="true" />
                ) : (
                  <MicOff size={14} aria-hidden="true" />
                )}
                {lang === "ta" ? "குரல் பதிவு தொடங்கு" : "Start voice capture"}
              </button>
            )}
            <button type="button" onClick={handleReset}>
              <RotateCcw size={14} aria-hidden="true" />
              {lang === "ta" ? "அழி" : "Clear"}
            </button>
          </div>
        </div>

        {micMessage && (
          <p
            className={`adv-status-line ${micStatus === "error" || micStatus === "unsupported" ? "warn" : micStatus === "captured" ? "ok" : ""}`}
            role="status"
            aria-live="polite"
          >
            {micMessage}
          </p>
        )}

        <div className="adv-transcript-block">
          <label htmlFor="adv-free-transcript">
            {lang === "ta"
              ? "உரை / கைமுறை வாக்கியம் (உதா: ஹீட் 7 எஸ்ஜி 1450 கிலோ)"
              : "Captured transcript or typed shorthand (e.g. Heat 7 SG 1450 kg)"}
          </label>
          <div className="adv-transcript-row">
            <input
              id="adv-free-transcript"
              type="text"
              value={rawTranscript}
              onChange={(e) => applyTranscriptToDraft(e.target.value, false)}
              placeholder={
                lang === "ta"
                  ? "ஹீட் 7 எஸ்ஜி 1450 கிலோ அல்லது H 7 SG 1450"
                  : "Heat 7 SG 1450 kg  or  H 7 SG 1450"
              }
            />
          </div>
          <div className="adv-sample-row">
            <span>
              {lang === "ta"
                ? "மைக் இல்லாமல் மாதிரி உரை:"
                : "Test parser without mic:"}
            </span>
            {VOICE_SAMPLE_TRANSCRIPTS[lang].map((sample) => (
              <button
                key={sample.transcript}
                type="button"
                className="adv-chip-btn"
                onClick={() => applyTranscriptToDraft(sample.transcript, false)}
              >
                {sample.label}
              </button>
            ))}
          </div>
        </div>

        <fieldset className="adv-review-box">
          <legend>
            {lang === "ta"
              ? "படி 2 · அனுப்பும் முன் சரிபார்க்கவும் / திருத்தவும்"
              : "Step 2 · Review & edit before sending"}
          </legend>

          {usedVoiceForDraft && (
            <p className="adv-review-alert">
              <AlertTriangle size={14} aria-hidden="true" />
              {lang === "ta"
                ? "குரல் வழியாக நிரப்பப்பட்டது — எண்களையும் கிரேடையும் கட்டாயம் சரிபார்க்கவும்."
                : "Populated from voice transcript — verify heat number, grade, and weight before sending."}
            </p>
          )}

          <div className="adv-draft-grid">
            <label htmlFor="adv-heat-no">
              <span>{lang === "ta" ? "ஹீட் எண்" : "Heat #"}</span>
              <input
                id="adv-heat-no"
                type="number"
                inputMode="numeric"
                min={MIN_HEAT_NO}
                max={MAX_HEAT_NO}
                value={heatNoInput}
                onChange={(e) => {
                  setHeatNoInput(e.target.value);
                  setLastSent(null);
                }}
                placeholder="7"
              />
            </label>

            <label htmlFor="adv-heat-grade">
              <span>{lang === "ta" ? "கிரேடு" : "Grade"}</span>
              <select
                id="adv-heat-grade"
                value={gradeInput}
                onChange={(e) => {
                  setGradeInput(e.target.value as HeatGradeCode | "");
                  setLastSent(null);
                }}
              >
                <option value="">
                  {lang === "ta" ? "தேர்வு செய்க…" : "Select grade…"}
                </option>
                <option value="SG">SG · SG500-7 (Ductile)</option>
                <option value="FG">FG · FG260 (Grey iron)</option>
              </select>
            </label>

            <label htmlFor="adv-heat-weight">
              <span>
                {lang === "ta"
                  ? `எடை (கிலோ · ${tonnesDisplay})`
                  : `Weight (kg · ${tonnesDisplay})`}
              </span>
              <input
                id="adv-heat-weight"
                type="number"
                inputMode="numeric"
                min={MIN_WEIGHT_KG}
                max={MAX_WEIGHT_KG}
                step={10}
                value={weightKgInput}
                onChange={(e) => {
                  setWeightKgInput(e.target.value);
                  setLastSent(null);
                }}
                placeholder="1450"
              />
            </label>
          </div>

          {parseWarnings.length > 0 && (
            <ul className="adv-warning-list">
              {parseWarnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          {hasAnyDraftInput && !validation.valid && (
            <ul className="adv-error-list" role="alert">
              {validation.errors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          )}

          <div className="adv-command-preview">
            <div>
              <span className="adv-command-label">
                {lang === "ta"
                  ? "வாட்ஸ்அப் சிமுலேட்டர் கட்டளை"
                  : "Canonical WhatsApp command"}
              </span>
              <code className="adv-command-code">
                {validation.canonicalCommand ?? "H <no> <SG|FG> <kg>"}
              </code>
            </div>
            <button
              type="button"
              className="primary"
              disabled={!validation.valid}
              onClick={handleSendToSimulator}
            >
              <MessageCircle size={15} aria-hidden="true" />
              {lang === "ta"
                ? "சரிபார்த்து சிமுலேட்டருக்கு அனுப்பு"
                : "Send reviewed log to simulator"}
            </button>
          </div>

          {lastSent && (
            <p className="adv-sent-confirm" role="status">
              <CheckCircle2 size={14} aria-hidden="true" />
              {lang === "ta"
                ? `“${lastSent}” வாட்ஸ்அப் சிமுலேட்டருக்கு அனுப்பப்பட்டது.`
                : `Passed “${lastSent}” to the WhatsApp simulator panel.`}
            </p>
          )}

          <p className="adv-footnote">
            {heatLogMode === "preview"
              ? lang === "ta"
                ? "டெமோ முன்னோட்டம் மட்டும்: இந்த உலாவி அமர்வின் வாட்ஸ்அப் சிமுலேட்டருக்கு மட்டுமே செல்லும்; பொது ஆலைப் பதிவேட்டில் சேமிக்கப்படாது, உண்மையான தொலைபேசிக்கு அனுப்பப்படாது."
                : "Demo preview only: opens this tab's WhatsApp simulator; nothing is written to the shared plant log or sent to a real phone."
              : lang === "ta"
                ? "சரிபார்க்கப்பட்ட கட்டளை வாட்ஸ்அப் சிமுலேட்டருக்கு அனுப்பப்படும்."
                : "Reviewed command is passed directly to the in-app WhatsApp simulator."}
          </p>
        </fieldset>
      </div>
    </section>
  );
}
