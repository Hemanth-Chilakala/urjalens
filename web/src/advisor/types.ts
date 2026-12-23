import type {
  Actions,
  CarbonPassport,
  Health,
  Heats,
  Impact,
  MV,
  Overview,
  Plant,
  Provenance,
  Renewables,
  Schedule,
  Validation,
} from "../api/types.ts";

export type AdvisorLang = "en" | "ta";

export type AdvisorIntentId =
  | "lead_heat"
  | "heat_lookup"
  | "lab_what_if"
  | "actions_waste"
  | "schedule_plan"
  | "savings_mv"
  | "heats_sec"
  | "carbon_cbam"
  | "decarbonise_solar"
  | "tariff_plant"
  | "evidence_limits"
  | "impact_annual"
  | "voice_log_help"
  | "unsupported";

export type GuardReason =
  | "empty"
  | "out_of_domain"
  | "unsupported_action"
  | "heat_mismatch"
  | "low_confidence"
  | "ambiguous";

export interface QueryEntities {
  /** Full heat ID if supplied (e.g. "20261128-02"). */
  heatId: string | null;
  /** Explicit heat number (1..99), e.g. 7 from "heat 7" / "ஹீட் 7" / "ஏழாவது ஹீட்" / "heat ezhu". */
  heatNo: number | null;
  /** Explicit ISO date YYYY-MM-DD if year was supplied. */
  isoDate: string | null;
  /** Month-day MM-DD when user gave a day+month without year (e.g. "28 Nov" -> "11-28"). */
  monthDay: string | null;
  /** Relative day reference ("today" | "yesterday"). */
  relativeDay: "today" | "yesterday" | null;
  /** Claimed hold duration in minutes if the question asserts one (e.g. 36). */
  claimedHoldMin: number | null;
  /** True when the question is a hypothetical/what-if query. */
  isHypothetical: boolean;
  /** Hypothetical delay/wait duration in minutes if mentioned. */
  delayMin: number | null;
  /** True when the hypothetical asks about delaying/waiting furnace/melt start. */
  isStartTimeWhatIf: boolean;
}

export interface IntentScore {
  intent: Exclude<AdvisorIntentId, "unsupported">;
  score: number;
  matchedTerms: string[];
}

export interface ClassificationResult {
  intent: AdvisorIntentId;
  confidence: number;
  margin: number;
  detectedLang: AdvisorLang;
  matchedTerms: string[];
  runnerUp: IntentScore | null;
  guardReason: GuardReason | null;
  scores: IntentScore[];
  entities?: QueryEntities;
}

export interface EvidenceLink {
  label: string;
  to: string;
  kind?: "route" | "whatsapp";
  whatsappIntent?: {
    text?: string;
    button_id?: string;
  };
}

export interface AdvisorMetric {
  label: string;
  value: string;
  provenance: Provenance;
}

export interface AdvisorFollowUp {
  label: string;
  question: string;
}

export interface AdvisorAnswer {
  id: string;
  question: string;
  lang: AdvisorLang;
  classification: ClassificationResult;
  title: string;
  summary: string;
  bullets: string[];
  metrics: AdvisorMetric[];
  provenances: Provenance[];
  uncertainty: string;
  dataStamp: string;
  evidenceLinks: EvidenceLink[];
  suggestedFollowUps: AdvisorFollowUp[];
  missingEndpoints: string[];
}

export interface QuerySlice<T> {
  data?: T;
  isPending?: boolean;
  isError?: boolean;
  errorMessage?: string;
}

export interface PlantDataSnapshot {
  health?: QuerySlice<Health>;
  plant?: QuerySlice<Plant>;
  overview?: QuerySlice<Overview>;
  heats?: QuerySlice<Heats>;
  actions?: QuerySlice<Actions>;
  schedule?: QuerySlice<Schedule>;
  mv?: QuerySlice<MV>;
  carbon?: QuerySlice<CarbonPassport>;
  renewables?: QuerySlice<Renewables>;
  impact?: QuerySlice<Impact>;
  validation?: QuerySlice<Validation>;
}

export type HeatGradeCode = "SG" | "FG";

export interface HeatLogDraft {
  heatNo: number | null;
  grade: HeatGradeCode | null;
  weightKg: number | null;
}

export interface ParsedHeatLog {
  rawText: string;
  heatNo: number | null;
  grade: HeatGradeCode | null;
  gradeFull: "SG500-7" | "FG260" | null;
  weightKg: number | null;
  tonnes: number | null;
  canonicalCommand: string | null;
  valid: boolean;
  confidence: number;
  errors: string[];
  warnings: string[];
}

export type UsabilityTaskId = "T1" | "T2" | "T3" | "T4" | "T5";

export type UsabilityOutcome = "completed" | "assisted" | "failed" | "skipped";

export type UsabilityInputMode = "typed" | "voice" | "manual_fallback" | "mixed";

export type UsabilityRole =
  | "foundry_owner"
  | "furnace_supervisor"
  | "maintenance"
  | "energy_auditor"
  | "other";

export interface UsabilityTaskDef {
  id: UsabilityTaskId;
  title: Record<AdvisorLang, string>;
  prompt: Record<AdvisorLang, string>;
  expectedCheck: Record<AdvisorLang, string>;
}

export interface UsabilityObservation {
  id: string;
  recordedAt: string;
  participantCode: string;
  role: UsabilityRole;
  taskId: UsabilityTaskId;
  language: AdvisorLang | "mixed";
  inputMode: UsabilityInputMode;
  elapsedSeconds: number;
  outcome: UsabilityOutcome;
  frictionCount: number;
  advisorQueriesDuringTask: number;
  evidenceLinksClickedDuringTask: number;
  whatsappHandoffsDuringTask: number;
  notes: string;
}

export interface UsabilitySummary {
  totalObservations: number;
  uniqueParticipants: number;
  completedCount: number;
  assistedCount: number;
  failedCount: number;
  skippedCount: number;
  medianElapsedSeconds: number | null;
  meanElapsedSeconds: number | null;
  byTask: Record<
    UsabilityTaskId,
    { count: number; completed: number; medianSeconds: number | null }
  >;
}

export interface UsabilityExportPayload {
  schemaVersion: "urjalens-user-trial-v1";
  exportedAt: string;
  plantDataRevision: string | null;
  demoClock: string | null;
  notice: string;
  summary: UsabilitySummary;
  observations: UsabilityObservation[];
}
