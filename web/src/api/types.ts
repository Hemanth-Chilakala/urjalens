/** API v1 (docs/API.md, round-2 contract). Numeric results are nullable
 * because JSON cannot carry NaN/Infinity. Engine-defined objects follow
 * engine/urjalens/{model,renewables,annual,realdata,mv,carbon}.py.
 * Every numeric block may carry `provenance`; it is declared where the UI
 * reads it. */
export type N = number | null;
export type Provenance = "simulated" | "measured" | "modelled" | "assumption";
export type Severity = "critical" | "warning" | "info";
export type ActionStatus = "open" | "assigned" | "done" | "dismissed";
export type Phase = "baseline" | "adoption" | "reporting";
export type Language = "ta" | "en" | "hi" | "kn" | "te";
export type Tagged = { provenance?: Provenance };

/* ---------- Platform: clock, revision, sessions ---------- */
export interface Clock {
  mode: "frozen" | "date" | "live";
  at: string;
  demo_at: string | null;
  demo_today: string | null;
}
export interface Health {
  status: "ok";
  version: string;
  data_start: string;
  data_end: string;
  now: string;
  readings_rows: number;
  dataset: "twin-v1";
  clock: Clock;
  data_revision: string;
  public_demo: boolean;
  heat_log_mode: "preview" | "commit";
  warm_start?: boolean;
  startup_ms?: N;
}
export interface DemoSession {
  token: string;
  session_id: string;
  header: "X-UrjaLens-Session";
  clock?: Clock;
  data_revision?: string;
  heat_log_mode?: "preview" | "commit";
}

/* ---------- Shared ---------- */
export interface Kpi {
  id: string;
  label: string;
  value: N;
  unit: string;
  display: string;
  delta_label: string;
  delta_good: boolean | null;
  context: string;
  provenance: Provenance;
}
export interface Evidence {
  start: string;
  end: string;
  channel: string;
  kwh: N;
  detail: string;
  /** Holding evidence: the heat it belongs to. */
  heat_id?: string | null;
  /** Holding evidence: the heat's own SEC vs its grade practice target. */
  meta?: EvidenceMeta;
}
export interface EvidenceMeta {
  heat_id?: string;
  grade?: string;
  hold_min?: N;
  practice_hold_min?: N;
  heat_kwh?: N;
  sec_kwh_per_t?: N;
  practice_target_kwh_per_t?: N;
  comparison?: string;
}
export type FindingKind = "opportunity" | "risk" | "question";
export interface Finding {
  id: string;
  detective: string;
  severity: Severity;
  title: string;
  body: string;
  key: string;
  params: Record<string, unknown>;
  root_cause: string;
  channel: string;
  rs_per_month: number;
  kwh_per_month: number;
  confidence: number;
  owner_role: string;
  evidence: Evidence[];
  status: ActionStatus;
  assignee: string | null;
  provenance: Provenance;
  /** A demand spike is a risk and a peak-hour heat is a question: never added to savings. */
  kind?: FindingKind;
  /** Questions only: that day's amount, counted nowhere until the plant confirms it. */
  to_confirm_rs?: N;
  /** Grouped by root cause: number of merged findings in the window. */
  occurrences?: number;
  first_seen?: string;
  last_seen?: string;
  /** Every finding id in the card; a POST on any of them updates all. */
  group_ids?: string[];
  occurrences_28d?: N;
  /** "latest occurrence's trailing 28-day estimate" */
  price_basis?: string;
}
export type BandName = "solar" | "peak" | "normal" | "night";
export interface SeriesPoint {
  ts: string;
  [column: string]: number | string | null;
}
export interface Band {
  start: string;
  end: string;
  band: BandName;
  multiplier: number;
  label?: string;
}
export interface TariffBand {
  band: BandName;
  start_hour: number;
  end_hour: number;
  multiplier: number;
  label?: string;
}

/* ---------- /plant ---------- */
export interface Plant {
  name: string;
  city: string;
  state: string;
  description: string;
  timezone: string;
  channels: { id: string; label: string; rated_kw: N }[];
  tariff: {
    name: string;
    billing_unit: "kWh" | "kVAh";
    energy_rs_per_unit: number;
    /** Alias of energy_rs_per_unit, kept for older clients. */
    energy_rs_per_kvah: number;
    demand_rs_per_kva_month: number;
    demand_floor_share: N;
    demand_floor_kva: N;
    pf_penalty_below: N;
    pf_penalty_tiers: { pf_at_or_above: number; rs_share_per_point: number }[];
    pf_rule: string | null;
    green_energy_premium_share: N;
    status: string;
    md_interval_min: number;
    source: string;
    note: string;
    bands: TariffBand[];
    provenance: Provenance;
  };
  contract_demand_kva: number;
  shift: { start_hour: number; end_hour: number };
  languages: Language[];
  furnace: {
    power_kw: number;
    power_supplies: number;
    tonnes_per_heat: number;
  };
  casting_yield: number;
  pf_assumption: {
    power_factor: number;
    contract_demand_kw: number;
    basis: string;
  };
}

/* ---------- /overview ---------- */
export interface LeadHeat {
  heat_id: string;
  heat_no: N;
  grade: string | null;
  start: string;
  hold_start: string;
  hold_end: string;
  hold_min: N;
  practice_hold_min: N;
  kwh: N;
  tonnes: N;
  sec_kwh_per_t: N;
  target_sec_kwh_per_t: N;
  excess_kwh: N;
  excess_rs: N;
  excess_windows: { start: string; end: string; kwh: N }[];
  cause_rs_per_month: N;
  action_id: string | null;
  owner_role: string;
  site_sec_kwh_per_t_good: N;
  baseline_site_sec_kwh_per_t_good: N;
  excess_basis: string;
  cause_basis: string;
  text: string;
  scenario_note: string;
  provenance: Provenance;
}
export interface ActionTotals {
  /** Distinct opportunity root causes with a positive estimate. */
  open_rs_per_month: N;
  /** Demand-charge risks, kept out of the open total. */
  risk_rs_per_month: N;
  done_rs_per_month: N;
  open_root_causes: number;
  opportunity_root_causes: number;
  risk_root_causes: number;
  information_items: number;
  questions?: number;
  /** Amounts the open questions ask about. In no other total. */
  to_confirm_rs?: N;
  open_cards: number;
  /** "4 opportunity root causes, 1 risk, 1 Rs 0 information item" */
  text: string;
  count_by_severity: Record<Severity, number>;
  basis: string;
  provenance?: Provenance;
}
/** A reporting day that cannot count yet, and what would fix it. */
export interface UncountedDay {
  date: string;
  short_date: string;
  phase?: string | null;
  reason: string;
  unresolved_minutes?: N;
  missing_weight_count: number;
  heats_detected?: number;
  heats_matched?: number;
  heats_logged?: N;
  can_count_with_weights: boolean;
  needs_reconciliation?: boolean;
  reconciliation_reasons?: string[];
  suspect_heats?: {
    heat_id: string;
    start_time: string;
    kwh: N;
    tonnes: N;
    sec_kwh_per_t: N;
    flag: string;
  }[];
  prompt: string;
}
export interface SecWindow {
  value: N;
  baseline_value: N;
  days: number;
  baseline_days: number;
}
export interface PaybackCase {
  key:
    | "full_adoption"
    | "half_gross_saving"
    | "without_furnace_sec_assumption"
    | (string & {});
  label: string;
  gross_saving_rs_yr: N;
  net_saving_after_saas_rs_yr: N;
  payback_months_all_in: N;
  payback_months_savings_bundle: N;
}
export interface PaybackScenarios {
  saas_rs_per_year: N;
  capex_cases: {
    all_in_rs: N;
    savings_bundle_rs: N;
    compliance_rs: N;
    exclusions: string;
  };
  inputs: {
    furnace_sec_baseline_kwh_per_t_liquid: N;
    furnace_sec_after_kwh_per_t_liquid: N;
    annual_good_t: N;
  };
  cases: PaybackCase[];
}
export interface Overview {
  uncounted_days?: UncountedDay[];
  sec_comparison?: { primary: SecWindow; last_7d?: SecWindow };
  now: string;
  date: string;
  kpis: Kpi[];
  lead_heat: LeadHeat | null;
  load: {
    resolution: "15min";
    points: SeriesPoint[];
    plan: SeriesPoint[];
    plan_source?: string;
    bands: Band[];
    contract_demand_kw: N;
    contract_demand_pf: N;
    contract_demand_basis: string;
    provenance: Provenance;
  };
  annotations: {
    ts: string;
    label: string;
    kind: "waste" | "risk" | "heat" | "info";
  }[];
  heats_today: { done: number; planned: number; in_peak: number };
  actions: Finding[];
  machine_health: {
    channel: string;
    label: string;
    status: "ok" | "warning" | "critical";
    note: string;
  }[];
  schedule: {
    plan_id: string | null;
    day: string;
    day_label?: string;
    is_today: boolean;
    baseline: string[];
    optimised: string[];
    reference_feasible: boolean;
    /** Null when the reference plan is infeasible. */
    saving_rs_day: N;
    heats_moved_out_of_peak: number;
    heat_minutes: number;
    slot_minutes: number;
    napkin: string | null;
  };
  passport: {
    actual_t_co2_per_t: N;
    cbam_embedded_t_co2_per_t: N;
    other_upstream_t_co2_per_t?: N;
    indirect_t_co2_per_t: N;
    product?: string;
    status_label: string;
    provenance: Provenance;
  };
  action_totals: ActionTotals;
}
export interface Timeseries {
  resolution: string;
  columns: string[];
  points: SeriesPoint[];
  provenance: Provenance;
}

/* ---------- /heats ---------- */
/** Flag values; unknown strings are rendered humanised. */
export type HeatFlag =
  | "long_hold"
  | "high_sec"
  | "possible_merged"
  | "missing_log"
  | "implausible_tonnage";
export interface Heat {
  heat_id: string;
  heat_no: N;
  start: string;
  melt_end: string;
  end: string;
  kwh: N;
  kwh_melt: N;
  kwh_hold: N;
  hold_min: N;
  peak_kw: N;
  grade: string | null;
  tonnes: N;
  sec_kwh_per_t: N;
  in_peak: boolean;
  shift: "A" | "B";
  flag: HeatFlag | (string & {}) | null;
  flags?: string[];
  target_sec_kwh_per_t: N;
  melt_benchmark_kwh_per_t: N;
}
export interface Heats {
  heats: Heat[];
  by_grade: {
    grade: string;
    heats: number;
    mean_sec_kwh_per_t: N;
    sec_kwh_per_t?: N;
    /** Practice target: FG260 600, SG500-7 625 kWh/t liquid. */
    target_sec_kwh_per_t: N;
    /** Melting energy only: 560 / 585. */
    melt_benchmark_kwh_per_t: N;
    target_basis?: string;
  }[];
  by_shift: {
    shift: string;
    heats: number;
    mean_sec_kwh_per_t: N;
    mean_hold_min: N;
  }[];
  trend: {
    date: string;
    mean_sec_kwh_per_t: N;
    mean_hold_min: N;
    heats: number;
  }[];
  flag_counts: Record<string, number | string>;
  flag_rules: {
    long_hold_min: number;
    high_sec_ratio: number;
    merged_sec_ratio: number;
  };
  detection: {
    precision: N;
    recall: N;
    median_abs_kwh_err_pct: N;
    provenance: "simulated";
  };
  provenance: Provenance;
}
export interface HeatDetail {
  heat: Heat;
  trace: SeriesPoint[];
  phases: {
    name: "ramp" | "melt" | "hold" | "tap";
    start: string;
    end: string;
  }[];
  benchmark_sec_kwh_per_t: N;
  melt_benchmark_kwh_per_t: N;
  waste_kwh: N;
  waste_rs: N;
  waste_basis: string;
  provenance: Provenance;
}

/* ---------- /actions ---------- */
export interface Actions {
  actions: Finding[];
  totals: ActionTotals;
  window: string;
  provenance: Provenance;
}
export interface ActionUpdate {
  status: ActionStatus;
  assignee?: string | null;
  note?: string;
}

/* ---------- /schedule ---------- */
export interface ScheduleInputs {
  n_heats: number;
  heat_minutes: number;
  slot_minutes: number;
  buffer_max: number;
  mould_stock0: number;
  mould_rate_per_hour: number;
  mould_sets_per_hour: number;
  mould_supply: "fixed" | "matched_to_heat_count";
  mould_basis: string;
  contract_demand_kva: number;
  /** The one PF assumption (0.985). */
  power_factor: number;
  contract_demand_kw: number;
  pf_basis: string;
  solar_kwp: number;
  power_supplies: number;
  tariff?: string;
  multipliers?: Record<string, number>;
}
export type OptimiseRequest = Partial<
  Pick<
    ScheduleInputs,
    | "n_heats"
    | "buffer_max"
    | "mould_stock0"
    | "contract_demand_kva"
    | "solar_kwp"
    | "power_supplies"
  >
> & {
  peak_multiplier?: number;
  night_multiplier?: number;
  solar_multiplier?: number;
};
export interface ExplanationTerm {
  band: string;
  kwh_moved_out: number;
  multiplier: number;
  rs: number;
  text: string;
}
export interface ScheduleExplanation {
  heats_moved_out_of_peak: number;
  peak_starts: { reference: number; optimised: number };
  furnace_kwh_by_band: {
    reference: Record<string, number>;
    optimised: Record<string, number>;
  };
  peak_kwh_moved: N;
  heat_equivalents_moved: N;
  kwh_per_heat: N;
  rs_per_kwh: N;
  terms: ExplanationTerm[];
  band_terms_rs: N;
  other_rs: N;
  saving_rs: N;
  napkin: string;
  text: string;
  provenance?: Provenance;
}
export interface ScheduleInfeasible {
  status: string;
  n_heats: number;
  heat_minutes: number;
  shift_minutes: number;
  reason: string;
  mould_basis: string;
  provenance?: Provenance;
}
export interface ScheduleResult {
  status: string;
  slot_minutes: number;
  starts: string[];
  power_supply: number[];
  cost_rs: N;
  baseline_starts: string[];
  baseline_cost_rs: N;
  saving_rs: N;
  heats_moved_out_of_peak: number | null;
  binding_constraints: string[];
  solve_ms: N;
  reference_feasible?: boolean;
  provenance: Provenance;
}
export interface HeatCycle {
  minutes: number;
  slots: number;
  melt_kw: N;
  hold_kw: N;
  profile_kw: number[];
  quantile: N;
  quantile_minutes: N;
  kwh_per_heat: N;
  melt_slots: number;
  hold_slots: number;
  tap_slots: number;
  rounding: "up" | (string & {});
  /** "p75 71.0 min rounded up to 15 x 5 min = 75 min" */
  rounding_policy: string;
  basis: string;
}
export interface ScheduleReference {
  method: string;
  feasible: boolean;
  status?: string;
  violations: string[];
  configured_starts?: string[];
  configured_violations: string[];
}
export interface Schedule {
  plan_id: string | null;
  data_revision: string;
  expires_at: string | null;
  input_key: string;
  day: string;
  day_label: string;
  next_production_day: string;
  /** Requested day when it was a non-production day and the plan rolled forward. */
  rolled_from: string | null;
  custom: boolean;
  inputs: ScheduleInputs;
  heat_cycle: HeatCycle;
  explanation: ScheduleExplanation | null;
  infeasible: ScheduleInfeasible | null;
  reference: ScheduleReference;
  result: ScheduleResult;
  baseline_slots: {
    start: string;
    end: string;
    band: string;
    overlaps_peak?: boolean;
  }[];
  optimised_slots: {
    start: string;
    end: string;
    band: string;
    overlaps_peak?: boolean;
    ps: number;
  }[];
  load: SeriesPoint[];
  bands: Band[];
  /** Null when the reference plan is infeasible. */
  annual_saving_rs: N;
  provenance: "modelled";
}
export interface SensitivityRow {
  group:
    | "default"
    | "cycle"
    | "heats"
    | "heats_matched"
    | "mould_stock"
    | "proposed_bands";
  label: string;
  value: N;
  status: string;
  feasible: boolean;
  reference_feasible: boolean;
  saving_rs_day: N;
  heats_moved_out_of_peak: N;
  peak_kwh_moved: N;
  cycle_min: N;
  n_heats: N;
  mould_stock0: N;
  mould_sets_per_hour: N;
  solve_ms: N;
  note: string;
}
export interface Sensitivity {
  status: "ok" | "pending";
  day: string;
  slot_minutes?: number;
  reference?: string;
  basis?: string;
  base_load?: string;
  rows?: SensitivityRow[];
  cache_key?: string;
  computed_ms?: N;
  cache?: "computed" | "stored";
  data_revision?: string;
  note?: string;
  provenance: "modelled";
}
/** GET /schedule/approval: read-only approval state of one plan in this session. */
export interface ApprovalState {
  plan_id: string;
  approved: boolean;
  status: "approved" | "not_approved" | "unknown_plan";
  day?: string;
  approved_at?: string | null;
  approved_by?: string | null;
  other_plan_approved?: string | null;
  reason?: "unknown" | "stale" | "expired" | "superseded" | null;
  message?: string;
  expires_at?: string;
  data_revision?: string;
  provenance: "modelled";
}
export interface PlanApproval {
  status: "approved" | "already_approved" | "unknown_plan";
  approved: boolean;
  plan_id: string;
  day?: string;
  approved_at?: string;
  approved_by?: string | null;
  replaces?: string | null;
  reason?: "unknown" | "stale" | "expired" | "superseded";
  superseded_by?: string | null;
  detail?: string;
  message?: string;
  data_revision?: string;
  expires_at?: string;
}

/* ---------- /mv ---------- */
export interface AshraeChecks {
  cv_rmse_ok: boolean;
  nmbe_ok: boolean;
  limits: { cv_rmse: number; nmbe: number };
  resolution: string;
  label?: string;
}
export interface FitStats {
  r2: N;
  cv_rmse: N;
  nmbe: N;
  ashrae: AshraeChecks;
}
export interface Holdout {
  status: string;
  train_days: number;
  test_days: number;
  features: string[];
  training_cv_rmse: N;
  out_of_sample_cv: N;
  out_of_sample_bias: N;
  train_period: { start: string; end: string };
  test_period: { start: string; end: string };
}
export interface KwhRange {
  low: N;
  high: N;
}
export interface Money {
  days: number;
  measured_rs: N;
  measured_kwh: N;
  measured_label: string;
  kwh_band_90: { absolute_kwh: N; relative: N };
  kwh_range_90: KwhRange;
  kwh_range_label: string;
  run_rate_rs_30d: N;
  run_rate_kwh_30d: N;
  run_rate_label: string;
  run_rate_formula: string;
  annual_rs_yr: N;
  annual_kwh_yr: N;
  annualisation: string;
  unweighted_annual_rs_yr?: N;
  unweighted_annual_kwh_yr?: N;
  calendar_weighted_rs_30d?: N;
  sample_mix?: {
    retained_production_days: number;
    total_production_days: number;
    retained_idle_days: number;
    total_idle_days: number;
    retained_idle_share: N;
    reporting_idle_share: N;
    idle_share_of_avoided_kwh: N;
    summary: string;
  } | null;
  production_only?: {
    days: number;
    baseline_kwh: N;
    actual_kwh: N;
    avoided_kwh: N;
    avoided_pct: N;
    avoided_rs: N;
  } | null;
  idle_only?: {
    days: number;
    baseline_kwh: N;
    actual_kwh: N;
    avoided_kwh: N;
    avoided_pct: N;
    avoided_rs: N;
  } | null;
  calendar_mix?: {
    production_days_per_year: number;
    idle_days_per_year: number;
    idle_share: N;
    method: string;
    label: string;
    annual_rs_yr: N;
    annual_kwh_yr: N;
    rs_per_30d: N;
  } | null;
  conservative_rs_month: N;
  conservative_rs_yr: N;
  conservative_change: N;
  conservative_label: string;
  rupee_band: null;
  band_note: string;
  invoice_rule: string;
  basis: string;
  scope: string;
}
export interface ProCase {
  saving_rs_month: N;
  saas_rs_month: N;
  net_rs_month: N;
  payback_months_all_in: N;
  payback_months_savings_bundle: N;
  cash_36m: {
    months: number;
    net_saving_rs: N;
    net_after_all_in_rs: N;
    net_after_savings_bundle_rs: N;
  };
}
export interface ZeroCase {
  saving_rs_month: N;
  share: number;
  invoice_rs_month: N;
  plant_keeps_rs_month: N;
  financed_capex_rs: N;
  recovery_months: N;
  cash_36m: {
    months: number;
    plant_saving_rs: N;
    financier_receipts_rs: N;
    financier_net_rs: N;
    plant_keeps_rs: N;
  };
}
export interface LenderCase {
  shortfall: number;
  receipts_rs_month: N;
  receipts_rs_total: N;
  recovery_months: N;
  surplus_rs: N;
  recovers_principal: boolean;
}
export interface LenderDownside {
  principal_rs: N;
  funds: string[];
  share_of_savings: number;
  months: number;
  saving_rs_month: N;
  base: LenderCase;
  downside: LenderCase;
  break_even_shortfall: N;
  basis: string;
}
export interface Commercials {
  status: "ok" | "insufficient_data";
  basis_label: string;
  run_rate_rs_month: N;
  conservative_rs_month: N;
  capex: {
    all_in_rs: N;
    savings_bundle_plus_full_kit_rs: N;
    zero_financed_rs: N;
    kit_installed_rs: N;
    savings_bundle_rs: N;
    compliance_rs: N;
    label: string;
  };
  pro: {
    run_rate: ProCase;
    conservative: ProCase;
    headline: string;
    basis: string;
  };
  zero: {
    run_rate: ZeroCase;
    conservative: ZeroCase;
    principal_rs: N;
    funds: string[];
    basis: string;
  };
  lender_downside: {
    run_rate: LenderDownside;
    conservative: LenderDownside;
    shortfall: number;
  };
  invoice_rule: string;
  scope: string;
  provenance?: Provenance;
}
export interface PhaseStats {
  days: number;
  production_days: number;
  heats: number;
  heats_per_day: N;
  liquid_t_per_day: N;
  good_t_per_day: N;
  starts_before_shift: number;
  ends_after_shift: number;
  mean_hold_min: N;
  heats_over_nominal_cycle: number;
}
export interface PhaseStatistics {
  phases: Partial<Record<Phase, PhaseStats>>;
  nominal_cycle_min: number;
  casting_yield: number;
  yield_label: string;
  shift: string;
  over_cycle_rule: string;
  wording: string;
  provenance?: Provenance;
}
export interface Reconciliation {
  scenario: string;
  period: string;
  days: number;
  modelled_kwh_30d: N;
  modelled_operational_kwh_30d: N;
  modelled_scheduling_cooling_kwh_30d: N;
  verified_kwh_30d: N;
  /** Twin kWh as a fraction of modelled kWh, 0-1. */
  verified_share: N;
  verified_share_of_operational: N;
  energy_measures_rs_30d_modelled: N;
  verified_rs_30d: N;
  scheduling_cooling_interaction_kwh_yr: { round1?: N; tn_ht?: N };
  scheduling_cooling_interaction_rs_yr: N;
  tariff_measures: {
    measure: string;
    rs_30d_modelled: N;
    verified_by: string;
  }[];
  note: string;
  provenance: Provenance;
}
export interface MV {
  status: "ok" | "insufficient_data";
  insufficient_reason: string | null;
  uncounted_days?: UncountedDay[];
  excluded_days: {
    date: string;
    reason: string;
    code?: string;
    check?: string;
    phase?: string;
  }[];
  exclusions: {
    total: number;
    by_phase: Partial<Record<Phase, number>>;
    by_reason: Record<string, number>;
    text: string;
  } | null;
  model:
    | (FitStats & {
        features: string[];
        coef: Record<string, N>;
        intercept: N;
        n: number;
        adj_r2: N;
        rho: N;
        n_effective: N;
        vif?: Record<string, N>;
        lag1_pairs?: number;
        rho_method?: string;
      })
    | null;
  fit_label: string;
  labels: {
    result: string;
    fit: string;
    rs_tile: string;
    kwh_band: string;
    method: string;
    rs_basis: string;
    kwh_range: string;
    exclusions: string;
    twin: string;
  };
  baseline_period: { start: string; end: string; days?: number };
  reporting_period: { start: string; end: string; days?: number };
  verified: {
    avoided_kwh: N;
    avoided_pct: N;
    avoided_rs: N;
    fractional_uncertainty_90: N;
    absolute_uncertainty_kwh_90: N;
    meets_50pct_rule: boolean;
    kwh_range_90: KwhRange;
    days: number;
  };
  holdout: Holdout | null;
  money: Money | null;
  commercials: Commercials;
  series: {
    date: string;
    phase: Phase;
    baseline: N;
    actual: N;
    saving: N;
    cum_saving: N;
    cum_lo: N;
    cum_hi: N;
  }[];
  scatter: { date: string; liquid_t: N; kwh: N; phase: Phase }[];
  by_measure: {
    measure: string;
    kwh_month: N;
    kwh_30d: N;
    rs_month: N;
    method: string;
    normalisation: string;
    days_before?: number;
    days_after?: number;
    note: string;
  }[];
  phase_statistics: PhaseStatistics;
  verified_saving_rs_month: N;
  verified_window: {
    start: string | null;
    end: string | null;
    days: number;
    avoided_kwh: N;
    kwh_30d_equivalent: N;
    rs_30d_equivalent: N;
    uncertainty_pct_90: N;
  };
  reconciliation: Reconciliation | null;
  real_data: FitStats & {
    dataset: string;
    holdout: Holdout | null;
    wording: string;
    cv_rmse_label: string;
    provenance: "measured";
  };
  note?: string;
  provenance: "simulated";
}

/* ---------- /carbon ---------- */
export interface PassportWeek {
  week_start: string;
  phase: Phase;
  t_co2_per_t_good: N;
  cbam_embedded_t_co2_per_t: N;
  other_upstream_t_co2_per_t?: N;
  kwh_per_t: N;
  heats: number;
  partial?: boolean;
  provenance?: Provenance;
}
export type CarbonProductKey = "sg_fitting" | "grey_fitting" | (string & {});
export interface CarbonProduct {
  key: CarbonProductKey;
  product: string;
  cn_code: string;
  grade: string;
  cbam_covered: boolean;
  cn_note?: string;
}
export interface CarbonShare {
  pdf_url: string;
  json_url: string;
  at: string;
  data_revision: string;
  period: string;
  product: string;
  note: string;
}
export interface DefaultComparison {
  cn_code: string;
  year: number;
  markup: N;
  markup_note: string;
  free_allocation_adjustment: N;
  free_allocation_note: string;
  importer_threshold_t_per_year: N;
  certificate_sales_from: string;
  first_declaration_by: string;
  caveat: string;
  worksheet_cbam_embedded_t_co2_per_t: N;
  default_t_co2e_per_t: N;
  default_with_markup_t_co2e_per_t: N;
  source: string;
  jurisdiction: string;
  ratio_default_to_worksheet: N;
  difference_t_co2e_per_t: N;
}
export interface CarbonPassport {
  product: string;
  cn_code: string;
  cbam_covered: boolean;
  installation: string;
  period_start: string;
  period_end: string;
  good_t: N;
  electricity_kwh_per_t: N;
  direct_t_co2_per_t: N;
  precursor_t_co2_per_t: N;
  cbam_embedded_t_co2_per_t: N;
  indirect_t_co2_per_t: N;
  total_t_co2_per_t: N;
  grid_ef_t_per_mwh: N;
  method: string;
  notes: string[];
  provenance: Provenance;
  heats: { heat_id: string; grade: string; t_co2_per_t_good: N }[];
  monthly: { month: string; t_co2_per_t_good: N; kwh_per_t: N }[];
  trend?: PassportWeek[];
  cbam: { covered: boolean; cn_code: string; note: string };
  buyer_scope3_t_co2_per_t: N;
  /** FeSi/FeSiMg: in the total footprint, not in CBAM embedded. */
  other_upstream_t_co2_per_t: N;
  product_key: CarbonProductKey;
  grade: string;
  title: string;
  coverage: {
    heats_matched: number;
    heats_detected: number;
    /** All furnace kWh with no product figure, the unreconciled heats included. */
    furnace_kwh_unmatched: N;
    share_furnace_kwh_matched: N;
    heats_unreconciled?: number;
    furnace_kwh_unreconciled?: N;
    tonnes_unreconciled?: N;
    aux_kwh_unreconciled?: N;
    lpg_t_co2_unreconciled?: N;
    /** Heats of any grade left out because the meter and the pour log disagree. */
    excluded_heats?: {
      heat_id: string;
      start: string;
      start_time: string;
      grade: string;
      flag: string;
      kwh: N;
      tonnes: N;
      kwh_per_t: N;
      unweighed_neighbours: { heat_id: string; start_time: string; kwh: N }[];
      reason: string;
    }[];
    aux_kwh_unallocated?: N;
    unallocated_months?: string[];
    lpg_t_co2_unallocated?: N;
    unallocated_note?: string;
  };
  grid_ef_source: string;
  cn_note: string;
  charge_mix: {
    grade: string;
    label: string;
    shares: Record<string, number>;
    ef_t_co2_per_t: Record<string, number>;
    pig_iron_ef_note: string;
  };
  pig_iron_lever: {
    points: number;
    pig_iron_ef_t_per_t: N;
    t_co2_per_t_good: N;
    formula: string;
    text: string;
  };
  default_comparison: DefaultComparison | null;
  direct_inventory: {
    source: string;
    included: boolean;
    t_co2: N;
    t_co2_per_t_good?: N;
    scope?: string;
    basis: string;
  }[];
  data_revision: string;
  passport_id: string;
  period: string;
  period_label: string;
  share: CarbonShare;
  at: string;
}

/* ---------- /renewables ---------- */
export interface SolarRow {
  kwp: number;
  gen_kwh: N;
  self_kwh?: N;
  export_kwh?: N;
  self_share: N;
  saving_rs_yr: N;
  capex_rs?: N;
  payback_yr: N;
  npv_rs: N;
  t_co2_yr: N;
}
export interface SelectedSolar extends SolarRow {
  zero_export?: { saving_rs_yr: N; payback_yr: N };
  at_roof_limit?: boolean;
  label?: string;
}
export interface FuelCase {
  cost_rs_yr: N;
  t_co2_yr: N;
  saving_rs_yr: N;
  t_co2_saved_yr: N;
  label?: string;
}
export interface MeltingCase {
  cupola_t_co2_per_t: N;
  induction_grid_t_co2_per_t: N;
  induction_solar_mix_t_co2_per_t: N;
  induction_green_t_co2_per_t: N;
  solar_share: N;
  break_even_grid_ef: N;
  break_even_grid_ef_unit: string;
  verdict: string;
  annual_t_co2_saved_grid: N;
  cupola_cost_rs_per_t: N;
  induction_grid_cost_rs_per_t: N;
  induction_solar_mix_cost_rs_per_t: N;
  induction_green_cost_rs_per_t: N;
  break_even_coke_ratio?: N;
  break_even_coke_ratio_unit?: string;
  break_even_coke_note?: string;
}
export interface OaCo2 {
  attributes_retired_t_yr: N;
  attributes_not_retired_t_yr: N;
  note: string;
}
export interface GreenTariff {
  premium_share: N;
  extra_rs_per_kwh: N;
  rs_per_t_co2: N;
  grid_ef_t_per_mwh?: N;
  in_headline: boolean;
  scope: string;
  source: string;
  annual_kwh: N;
  annual_extra_rs: N;
  annual_t_co2_market_based: N;
  basis_kwh?: string;
}
export interface Renewables {
  solar: {
    rows: SolarRow[];
    recommended_kwp: number;
    roof_limit_kwp: number;
    assumptions: string[];
    provenance: Provenance;
  };
  selected: SelectedSolar;
  day_profile: SeriesPoint[];
  schedule_with_solar: {
    saving_rs_day_extra: N;
    optimised: string[];
    plan_id?: string | null;
    status?: "ok" | "unavailable";
    note?: string;
  };
  open_access: {
    eligible: boolean;
    contract_demand_kw_proxy: N;
    threshold_kw: N;
    supply_hours: number[];
    coverage_share: N;
    dispatch: string;
    rooftop_kwp: N;
    residual_note: string;
    covered_kwh_yr: N;
    grid_rs_per_kwh: N;
    avoided_rate_basis: string;
    wheeling_rs_per_kwh: N;
    css_rs_per_kwh: N;
    additional_surcharge_rs_per_kwh: N;
    break_even_generator_rs_per_kwh: N;
    break_even_generator_with_as_rs_per_kwh: N;
    break_even_note: string;
    co2: OaCo2;
    landed_rs_per_kwh_note: string;
    charges: { name: string; rs_per_kwh: N; source: string }[];
    t_co2_avoided_yr: N;
    green_attributes_note: string;
    assumptions: string[];
    provenance: Provenance;
  };
  open_access_after_rooftop: {
    rooftop_kwp: N;
    covered_kwh_yr: N;
    grid_rs_per_kwh: N;
    break_even_generator_rs_per_kwh: N;
    break_even_generator_with_as_rs_per_kwh: N;
    co2: OaCo2;
    residual_note: string;
    coverage_share: N;
    dispatch: string;
  } | null;
  green_tariff: GreenTariff | null;
  full_green_supply_note: string;
  fuel_switch: {
    ladle_preheat: {
      lpg_cost_rs_yr: N;
      lpg_t_co2_yr: N;
      electric_kwh_yr: N;
      grid: FuelCase;
      solar_mix: FuelCase & { solar_share: N; solar_lcoe_rs_per_kwh: N };
      green_open_access: FuelCase;
    };
    cupola_vs_induction?: MeltingCase;
    melting?: Partial<MeltingCase>;
    provenance: Provenance;
    assumptions: string[];
  };
  water: {
    water_m3_yr: N;
    drift_blowdown_m3_yr: N;
    evaporation_saved_m3_yr: N;
    cooling_kwh_saved_yr: N;
    cooling_hours_saved_per_day: N;
    production_days: number;
    provenance: Provenance;
    assumptions: string[];
  };
  provenance: "modelled";
}

/* ---------- /impact ---------- */
export interface AnnualSummary {
  kwh_saved: N;
  kwh_saved_pct: N;
  bill_saved_rs: N;
  bill_saved_pct: N;
  t_co2_saved: N;
  net_saving_after_saas_rs?: N;
  payback_months_all_capex: N;
  payback_months_savings_bundle?: N;
}
export interface AnnualPlant {
  annual_kwh: N;
  total_cost_rs: N;
  max_demand_kva: N;
  peak_window_kwh_share: N;
  sec_site_kwh_per_t_good: N;
  co2_t_per_t_good: N;
  good_castings_t: N;
}
export interface Quantiles {
  p10: N;
  p50: N;
  p90: N;
}
export interface Measure {
  key?: string;
  label?: string;
  measure: string;
  kwh_saved: N;
  rs_saved: N;
  t_co2_saved: N;
}
export interface KitComponent {
  key: string;
  qty: number;
  ref: string;
  item: string;
  mrp_rs: N;
  line_mrp_rs: N;
}
export interface Kit {
  label: string;
  mrp_rs: N;
  installed_planning_rs: N;
  installed_range_rs: number[];
  installed_label: string;
  components: KitComponent[];
}
export interface Capex {
  price_list: string;
  kits: { starter: Kit; full: Kit };
  savings_bundle: { item: string; rs: N; measure: string | null; label: string }[];
  savings_bundle_rs: N;
  compliance_items: {
    item: string;
    rs: N;
    measure: string | null;
    note: string;
    label: string;
    credited_to_tn_savings: boolean;
  }[];
  compliance_rs: N;
  payback_basis: { savings_bundle_plus_full_kit_rs: N; all_in_rs: N };
  zero_financed_rs: N;
}
export interface ContractDemandOption {
  current_cd_kva: number;
  current_floor_kva: number;
  months: number;
  rows: {
    contract_demand_kva: number;
    floor_kva: number;
    saving_rs_yr: N;
    months_md_above_cd: number;
    max_md_kva: N;
    headroom_kva: N;
    levy_risk: boolean;
    verdict: string;
  }[];
  basis: string;
  months_used: string[];
}
export interface ImpactScenario {
  key: "tn_ht" | "round1" | (string & {});
  label: string;
  bill_rs: N;
  bill_saved_rs: N;
  bill_saved_pct: N;
  kwh_saved: N;
  kwh_saved_pct?: N;
  t_co2_saved: N;
  payback_months: N;
  conservative_bill_saved_rs?: N;
  payback_months_all_in?: N;
  payback_months_savings_bundle?: N;
  provenance: Provenance;
}
export interface LadderRung {
  key: "round1_modelled" | "tn_modelled" | "monte_carlo" | "twin_estimated" | (string & {});
  label: string;
  value_rs_yr: N;
  low_rs_yr: N;
  high_rs_yr: N;
  basis: string;
  sensitivity_rs_yr?: N;
  sensitivity_label?: string;
  kwh_range_90?: KwhRange;
  provenance: Provenance;
}
export interface ScalePresentation {
  gwh_saved: N;
  kt_co2_saved: N;
  rs_crore_saved: N;
  per_site_mwh_saved: N;
  per_10_sites_gwh_saved: N;
  text: string;
}
export interface Impact {
  payback_scenarios?: PaybackScenarios;
  scenarios: ImpactScenario[];
  ladder: LadderRung[];
  tn: {
    summary: AnnualSummary;
    conservative: AnnualSummary;
    measures: Measure[];
    baseline: AnnualPlant;
    urjalens: AnnualPlant;
    notes: string[];
    tariff: string;
    grid_ef_t_per_mwh: N;
  };
  capex: Capex;
  paybacks: {
    all_in_months: N;
    savings_bundle_months: N;
    conservative_all_in_months: N;
    headline: string;
  };
  commercials: Commercials;
  bridge: {
    daily_saving_rs: N;
    production_days: number;
    daily_x_days_rs: N;
    annual_tod_measure_rs: N;
    annual_tod_measure_kwh: N;
    items: { item: string; rs_yr: N; basis: string }[];
    reconciles: boolean;
  } | null;
  cooling_after_run: {
    after_run_h: number;
    cooling_measure_rs: N;
    cooling_measure_kwh: N;
    tod_measure_rs: N;
    bill_saved_rs: N;
    kwh_saved: N;
  }[];
  proposed_bands: {
    tariff: string;
    status: string;
    bill_saved_rs: N;
    tod_measure_rs: N;
    label: string;
  } | null;
  owner_options: {
    in_headline: boolean;
    contract_demand: ContractDemandOption & {
      monthly_md: { month: string; md_kva: N; md_at: string; complete: boolean }[];
      including_current_month: ContractDemandOption;
      current_month_note: string;
    };
    green_tariff: GreenTariff;
  } | null;
  round1: {
    summary: AnnualSummary;
    conservative: AnnualSummary;
    baseline: AnnualPlant;
    urjalens: AnnualPlant;
  };
  measures: Measure[];
  scenarios_measures: Record<string, Measure[]>;
  monte_carlo: {
    draws: number;
    label: string;
    basis: string;
    tariff: string;
    bill_saved_rs: Quantiles;
    bill_saved_pct: Quantiles;
    kwh_saved: Quantiles;
    t_co2_saved: Quantiles;
    payback_months_all_capex: Quantiles;
    histogram: { bin_edges: number[]; counts: number[] };
    prob_payback_under_12_months: N;
    peak_multiplier_note: string;
  };
  tornado: {
    param: string;
    label: string;
    low_value: N;
    high_value: N;
    saving_low_rs: N;
    saving_high_rs: N;
    swing_rs: N;
  }[];
  scale: {
    plants: number;
    avg_plant_gwh: N;
    gwh_yr: N;
    t_co2_yr: N;
    rs_crore_yr: N;
    presentation: ScalePresentation;
    label: string;
    method: string;
    conservative: { presentation: ScalePresentation };
    provenance: Provenance;
  };
  provenance: "modelled";
}

/* ---------- /validation ---------- */
export interface RealData {
  provenance: "measured";
  dataset: {
    rows: number;
    start: string;
    end: string;
    interval_min: number;
  };
  power_factor: {
    energy_weighted_pf: N;
    share_below_0_90: N;
    pf_penalty_rs_yr: N;
    pf_penalty_basis: string;
    pf_penalty_share_at_billing_pf: N;
    pf_penalty_rule_text: string;
    reference_pf: N;
  };
  tod: { peak_kwh_share: N };
  demand: { load_factor: N };
  idle_baseload: { night_median_kw: N };
  series: {
    daily_profiles: { hour: number; weekday_kw: N; weekend_kw: N }[];
    monthly_kwh: { month: string; kwh: N }[];
  };
  assumptions: string[];
  mv: FitStats & {
    holdout: Holdout | null;
    wording: string;
    cv_rmse_label: string;
    note?: string;
  };
}
export interface TestSuite {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  seconds: N;
  command: string;
}
export interface Validation {
  real_data: RealData;
  heat_detection: {
    precision: N;
    recall: N;
    f1: N;
    median_abs_kwh_err_pct: N;
    median_abs_hold_err_min: N;
    n_true: number;
  };
  detectives: {
    by_type: Record<string, { total: number; detected: number; rate: N }>;
    overall: N;
  };
  scheduler: {
    milp_equals_dp: boolean;
    cases_checked: number;
    production_solve_ms: N;
    heat_cycle_minutes?: number;
    slot_minutes?: number;
  };
  twin_phase_statistics: PhaseStatistics | null;
  demo_heat: LeadHeat | null;
  sensitivity: Sensitivity | null;
  round1_reproduced: boolean;
  tests: {
    passed: number;
    total: number;
    failed: number;
    run_at: string;
    python?: string;
    base_commit?: string;
    branch?: string;
    dirty?: boolean;
    label: string;
    suites: Record<string, TestSuite>;
  } | null;
  assumptions: {
    group: string;
    name: string;
    value: unknown;
    unit: string | null;
    provenance: Provenance;
    source: string;
  }[];
}

/* ---------- WhatsApp simulator ---------- */
export interface BotMessage {
  id: string;
  direction: "in" | "out";
  ts: string;
  lang: string;
  text: string;
  buttons?: { id: string; title: string }[];
  list?: {
    title: string;
    rows: { id: string; title: string; description?: string }[];
  };
  voice_note?: { url: string; duration_s: number } | null;
}
export interface Messages {
  messages: BotMessage[];
}
export interface SimulateRequest {
  phone: string;
  text?: string;
  button_id?: string;
  lang?: string;
}
export interface SimulateResponse {
  replies: BotMessage[];
  lang: string;
}
export interface IngestRequest {
  gateway_id: string;
  readings: SeriesPoint[];
}
export interface IngestResponse {
  accepted: number;
  rejected: number;
  latest_ts: string | null;
}
export interface DemoResetResponse {
  status: string;
  session?: string;
}
