import type {
  UsabilityExportPayload,
  UsabilityObservation,
  UsabilitySummary,
  UsabilityTaskDef,
  UsabilityTaskId,
} from "./types.ts";

export const USABILITY_STORAGE_KEY = "urjalens-advisor-trial-observations-v1";

export const USABILITY_TASKS: readonly UsabilityTaskDef[] = [
  {
    id: "T1",
    title: {
      en: "T1 · Inspect lead holding waste",
      ta: "T1 · முக்கிய ஹோல்டிங் வீணை ஆராய்க",
    },
    prompt: {
      en: "Ask the advisor for today's lead holding finding, note the owner role, and open its heat trace link.",
      ta: "இன்றைய முக்கிய ஹோல்டிங் கண்டறிதலைக் கேட்டு, பொறுப்பாளரைக் குறித்து, ஹீட் விவர இணைப்பைத் திறக்கவும்.",
    },
    expectedCheck: {
      en: "Participant locates the heat ID, holding minutes, and opens /heats?heat=…",
      ta: "பங்கேற்பாளர் ஹீட் எண், ஹோல்டிங் நிமிடங்கள் மற்றும் /heats இணைப்பைத் திறக்கிறார்.",
    },
  },
  {
    id: "T2",
    title: {
      en: "T2 · Separate opportunity savings from demand risk",
      ta: "T2 · சேமிப்பு வாய்ப்பையும் டிமாண்ட் ஆபத்தையும் பிரித்தல்",
    },
    prompt: {
      en: "Ask about open waste actions and state why the demand-charge risk is not added to monthly savings.",
      ta: "திறந்த வேலைகளைக் கேட்டு, டிமாண்ட் கட்டண ஆபத்து ஏன் மாதாந்திர சேமிப்பில் சேர்க்கப்படவில்லை என்பதைக் கூறவும்.",
    },
    expectedCheck: {
      en: "Participant distinguishes open opportunity ₹/month from demand-charge risk ₹/month.",
      ta: "பங்கேற்பாளர் சேமிப்பு வாய்ப்பு தொகையையும் ஆபத்து தொகையையும் தெளிவாக வேறுபடுத்துகிறார்.",
    },
  },
  {
    id: "T3",
    title: {
      en: "T3 · Check next-day plan & caveats",
      ta: "T3 · நாளைய திட்டம் & வரம்புகளைச் சரிபார்த்தல்",
    },
    prompt: {
      en: "Ask how much tomorrow's schedule saves and verify which assumptions or provenance labels apply.",
      ta: "நாளைய திட்டம் எவ்வளவு சேமிக்கும் எனக் கேட்டு, அதன் மாடல் அனுமானங்களைப் பார்க்கவும்.",
    },
    expectedCheck: {
      en: "Participant identifies modelled saving/day and its constraint basis on /scheduler.",
      ta: "பங்கேற்பாளர் மாடல் சேமிப்பு மற்றும் /scheduler இணைப்பைச் சரிபார்க்கிறார்.",
    },
  },
  {
    id: "T4",
    title: {
      en: "T4 · Tamil query & unsupported-question check",
      ta: "T4 · தமிழ் கேள்வி & ஆதரிக்கப்படாத கேள்வி சோதனை",
    },
    prompt: {
      en: "Ask one plant question in Tamil and one out-of-scope question, confirming clear refusal and uncertainty.",
      ta: "தமிழில் ஒரு ஆலை கேள்வியையும், ஒரு ஆலைக்கு அப்பாற்பட்ட கேள்வியையும் கேட்டு பாதுகாப்பான பதிலைச் சரிபார்க்கவும்.",
    },
    expectedCheck: {
      en: "Participant verifies grounded Tamil answer and transparent unsupported-question refusal.",
      ta: "பங்கேற்பாளர் தமிழ் பதிலையும், ஆதரிக்கப்படாத கேள்விக்கான நேர்மையான மறுப்பையும் உறுதிசெய்கிறார்.",
    },
  },
  {
    id: "T5",
    title: {
      en: "T5 · Voice or manual heat log review & simulator handoff",
      ta: "T5 · குரல்/கைமுறை ஹீட் பதிவு சரிபார்ப்பு & வாட்ஸ்அப் அனுப்புதல்",
    },
    prompt: {
      en: "Log Heat 7, grade SG, 1,450 kg via voice (with consent) or manual fallback, review the command, and send to the WhatsApp simulator.",
      ta: "ஹீட் 7, SG கிரேடு, 1,450 கிலோவை குரல் (அனுமதியுடன்) அல்லது கைமுறையாகப் பதிவு செய்து, சரிபார்த்து வாட்ஸ்அப் சிமுலேட்டருக்கு அனுப்பவும்.",
    },
    expectedCheck: {
      en: "Participant reviews canonical `H 7 SG 1450` and confirms demo-preview notice before sending.",
      ta: "பங்கேற்பாளர் `H 7 SG 1450` கட்டளையைச் சரிபார்த்து டெமோ முன்னோட்ட அறிவிப்பைப் புரிந்துகொள்கிறார்.",
    },
  },
];

export function formatElapsedSeconds(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function loadObservations(storage?: Pick<Storage, "getItem">): UsabilityObservation[] {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(USABILITY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is UsabilityObservation =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as UsabilityObservation).id === "string" &&
        typeof (item as UsabilityObservation).taskId === "string",
    );
  } catch {
    return [];
  }
}

export function saveObservations(
  observations: readonly UsabilityObservation[],
  storage?: Pick<Storage, "setItem">,
): boolean {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  if (!store) return false;
  try {
    store.setItem(USABILITY_STORAGE_KEY, JSON.stringify(observations));
    return true;
  } catch {
    return false;
  }
}

export function clearObservations(storage?: Pick<Storage, "removeItem">): void {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  try {
    store?.removeItem(USABILITY_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const result =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Number(result.toFixed(1));
}

export function summarizeObservations(
  observations: readonly UsabilityObservation[],
): UsabilitySummary {
  const participants = new Set(
    observations
      .map((o) => o.participantCode.trim())
      .filter(Boolean),
  );
  const timings = observations
    .filter((o) => o.outcome !== "skipped" && Number.isFinite(o.elapsedSeconds))
    .map((o) => o.elapsedSeconds);

  const byTask: UsabilitySummary["byTask"] = {
    T1: { count: 0, completed: 0, medianSeconds: null },
    T2: { count: 0, completed: 0, medianSeconds: null },
    T3: { count: 0, completed: 0, medianSeconds: null },
    T4: { count: 0, completed: 0, medianSeconds: null },
    T5: { count: 0, completed: 0, medianSeconds: null },
  };

  for (const taskId of Object.keys(byTask) as UsabilityTaskId[]) {
    const rows = observations.filter((o) => o.taskId === taskId);
    byTask[taskId] = {
      count: rows.length,
      completed: rows.filter((r) => r.outcome === "completed").length,
      medianSeconds: median(
        rows.filter((r) => r.outcome !== "skipped").map((r) => r.elapsedSeconds),
      ),
    };
  }

  return {
    totalObservations: observations.length,
    uniqueParticipants: participants.size,
    completedCount: observations.filter((o) => o.outcome === "completed").length,
    assistedCount: observations.filter((o) => o.outcome === "assisted").length,
    failedCount: observations.filter((o) => o.outcome === "failed").length,
    skippedCount: observations.filter((o) => o.outcome === "skipped").length,
    medianElapsedSeconds: median(timings),
    meanElapsedSeconds: timings.length
      ? Number((timings.reduce((a, b) => a + b, 0) / timings.length).toFixed(1))
      : null,
    byTask,
  };
}

export function buildExportPayload(
  observations: readonly UsabilityObservation[],
  meta: { dataRevision?: string | null; demoClock?: string | null; exportedAt?: string } = {},
): UsabilityExportPayload {
  return {
    schemaVersion: "urjalens-user-trial-v1",
    exportedAt: meta.exportedAt ?? new Date().toISOString(),
    plantDataRevision: meta.dataRevision ?? null,
    demoClock: meta.demoClock ?? null,
    notice:
      "Locally recorded usability observations only. Contains no fabricated participants and is never transmitted to an external server.",
    summary: summarizeObservations(observations),
    observations: [...observations],
  };
}

function escapeCsvCell(value: string | number): string {
  let str = String(value);
  // Neutralize spreadsheet formula prefixes in exported CSV cells.
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function observationsToCsv(observations: readonly UsabilityObservation[]): string {
  const headers = [
    "id",
    "recorded_at",
    "participant_code",
    "role",
    "task_id",
    "language",
    "input_mode",
    "elapsed_seconds",
    "outcome",
    "friction_count",
    "advisor_queries",
    "evidence_links_clicked",
    "whatsapp_handoffs",
    "notes",
  ];
  const lines = [headers.join(",")];
  for (const o of observations) {
    lines.push(
      [
        o.id,
        o.recordedAt,
        o.participantCode,
        o.role,
        o.taskId,
        o.language,
        o.inputMode,
        o.elapsedSeconds,
        o.outcome,
        o.frictionCount,
        o.advisorQueriesDuringTask,
        o.evidenceLinksClickedDuringTask,
        o.whatsappHandoffsDuringTask,
        o.notes,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}
