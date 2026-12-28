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

import type { TopicId } from "./topics.ts";

export type AdvisorLang = "en" | "ta";

export type MachineChannel =
  | "furnace"
  | "compressor"
  | "cooling"
  | "dust_collector"
  | "sand_plant"
  | "fettling"
  | "lighting"
  | "office"
  | "incomer";

export type AdvisorIntentId =
  | "lead_heat"
  | "heat_lookup"
  | "lab_what_if"
  | "actions_waste"
  | "bill_drivers"
  | "demand_charge"
  | "machine_ranking"
  | "machine_status"
  | "today_summary"
  | "schedule_plan"
  | "savings_mv"
  | "heats_sec"
  | "carbon_cbam"
  | "decarbonise_solar"
  | "tariff_plant"
  | "evidence_limits"
  | "impact_annual"
  | "price_capex"
  | "product_overview"
  | "approval_control"
  | "voice_log_help"
  | "melt_time"
  | "leak_check"
  | "about"
  | "unsupported";

/** What kind of answer the question wants. */
export type QuestionType =
  | "when"
  | "how_long"
  | "how_many"
  | "how_much"
  | "who"
  | "can"
  | "what_if"
  | "which"
  | "why"
  | "how"
  | "what";

/** The precise thing asked inside a topic. It decides the first sentence of the answer. */
export type AdvisorAsk =
  | "named_payback"
  | "peak_hours"
  | "cheap_hours"
  | "melt_when"
  | "rate_at"
  | "pf_rule"
  | "bill_amount"
  | "headroom"
  | "crossing"
  | "yearly_saving"
  | "half_case"
  | "co2_saved"
  | "kit_price"
  | "used_today"
  | "tonnes_today"
  | "worst_heat"
  | "best_heat"
  | "first_heat"
  | "by_day"
  | "why_hold"
  | "why_payback"
  | "why_missed"
  | "fix_first"
  | "plan_starts"
  | "plan_hours"
  | "not_counted"
  | "kit_parts"
  | "day_off"
  | "improving"
  | "why_saving"
  | "why_machine"
  | "machine_money"
  | "off_hours"
  | "peak_share"
  | "contract"
  | "demand_risk"
  | "define"
  | "made_by"
  | "savings_proof"
  | "who_approves"
  | "customers"
  | "privacy"
  | "schneider"
  | "uses_ai"
  | "lining"
  | "no_app"
  | "how_to_start"
  | "study"
  | "sec_month"
  | "max_demand"
  | "cd_cut"
  | "harmonics"
  | "contact"
  | "refund"
  | "safe_limit"
  | "after_fee"
  | "guarantee"
  | "typed_text"
  | "phone_yes"
  | "no_reply"
  | "whatsapp_real"
  | "offline"
  | "carbon_split"
  | "energy_split"
  | "with_study"
  | "decision"
  | "plant_size"
  | "same_output"
  | "all_night"
  | "cost_tonne"
  | "costliest_heat"
  | "sec_target"
  | "other_plants"
  | "first_meters"
  | "cloud"
  | "carbon_scope"
  | "tariff_change"
  | "missing_readings"
  | "keep_plan"
  | "say_no"
  | "check_saving"
  | "month_money"
  | "today_saving"
  | "timing_saving"
  | "cut_output"
  | "stop_at_peak"
  | "target_today";

export type GuardReason =
  | "empty"
  | "out_of_domain"
  | "unsupported_action"
  | "secret"
  | "someone_else"
  | "not_kept"
  /** The question names something the answer would leave out; `gap` says what. */
  | "not_covered"
  /** A file or an errand was asked for. */
  | "no_files"
  | "no_context"
  | "heat_mismatch"
  /** Several topics fit: the visitor chooses. */
  | "unsure"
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
  /** Specific plant machine/channel mentioned in the question, if any. */
  machineChannel?: MachineChannel | null;
  /** Hours of the day named in the question ("7 pm" -> [19]; a bare "7" -> [7, 19]). */
  hours?: number[];
  /** The question says "now". */
  isNow?: boolean;
  /** A named day of the week, 0 = Sunday. */
  /** 0 is Sunday; 7 stands for the day before yesterday. */
  weekday?: number | null;
  /** The question covers more than one day ("this week"). */
  manyDays?: boolean;
}

export interface ClassificationResult {
  intent: AdvisorIntentId;
  /** 0.9 for a routed question; lowered when the plant data contradicts it. */
  confidence: number;
  detectedLang: AdvisorLang;
  guardReason: GuardReason | null;
  ask?: AdvisorAsk | null;
  type?: QuestionType | null;
  /** Concepts found in the question. A follow-up such as "and yesterday?" adds to these. */
  concepts?: readonly string[];
  /** The topic the answer is about, and how it was chosen. */
  topic?: TopicId | null;
  /** Other topics the question may have meant, nearest first. */
  near?: readonly TopicId[];
  /** False when the wording left real doubt: the page then says how it read the question. */
  sure?: boolean;
  entities?: QueryEntities;
  /** What is missing, in the visitor's language, when guardReason is "not_covered". */
  gap?: string;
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
