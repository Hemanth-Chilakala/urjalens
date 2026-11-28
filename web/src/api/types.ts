/** API v1. Numeric results are nullable because JSON cannot carry NaN/Infinity.
 * Engine-defined objects follow engine/urjalens/{model,renewables,annual,realdata}.py.
 * Underspecified extension choices are documented in README.md. */
export type N = number | null;
export type Provenance = "simulated" | "measured" | "modelled" | "assumption";
export type Severity = "critical" | "warning" | "info";
export type ActionStatus = "open" | "assigned" | "done" | "dismissed";
export type Phase = "baseline" | "adoption" | "reporting";
export type Language = "ta" | "en" | "hi" | "kn" | "te";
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
  evidence: {
    start: string;
    end: string;
    channel: string;
    kwh: N;
    detail: string;
  }[];
  status: ActionStatus;
  assignee: string | null;
  provenance: Provenance;
  /** D3: a demand spike is a risk, not an opportunity. Absent means opportunity. */
  kind?: FindingKind;
  /** D4: grouped by root cause. Number of merged findings. */
  occurrences?: number;
  /** ISO dates of the first and last merged finding. */
  first_seen?: string;
  last_seen?: string;
  /** Every finding id merged into this card; POST on any member updates the group. */
  group_ids?: string[];
}
export type FindingKind = "opportunity" | "risk";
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
}
export interface TariffBand {
  band: BandName;
  start_hour: number;
  end_hour: number;
  multiplier: number;
}
export interface Health {
  status: "ok";
  version: string;
  data_start: string;
  data_end: string;
  now: string;
  readings_rows: number;
  dataset: "twin-v1";
}
export interface Plant {
  name: string;
  city: string;
  state: string;
  description: string;
  timezone: string;
  channels: { id: string; label: string; rated_kw: N }[];
  tariff: {
    /** Alias of energy_rs_per_unit, kept for older clients. */
    energy_rs_per_kvah: number;
    bands: TariffBand[];
    demand_rs_per_kva_month: number;
    /** D1 contract fields; optional until the API ships them. */
    name?: string;
    billing_unit?: "kWh" | "kVAh";
    energy_rs_per_unit?: number;
    demand_floor_share?: N;
    demand_floor_kva?: N;
    pf_penalty_below?: N;
    md_interval_min?: number;
    source?: string;
    note?: string;
    provenance?: Provenance;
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
}
export interface Overview {
  now: string;
  date: string;
  kpis: Kpi[];
  load: {
    resolution: "15min";
    points: SeriesPoint[];
    plan: SeriesPoint[];
    bands: Band[];
    contract_demand_kw: N;
    provenance: Provenance;
  };
  annotations: { ts: string; label: string; kind: "waste" | "heat" | "info" }[];
  heats_today: { done: number; planned: number; in_peak: number };
  actions: Finding[];
  machine_health: {
    channel: string;
    label: string;
    status: "ok" | "warning" | "critical";
    note: string;
  }[];
  schedule: {
    baseline: string[];
    optimised: string[];
    /** Null when the reference plan is infeasible (D2). */
    saving_rs_day: N;
    heats_moved_out_of_peak: number;
    /** Heat cycle in minutes (D2: ~70 incl. tap). */
    heat_minutes: number;
    slot_minutes?: number;
    /** Plan date, YYYY-MM-DD. Optional until the backend adds it. */
    day?: string;
    /** False when today is a non-production day and the plan is for a later day. */
    is_today?: boolean;
    /** D9: immutable id of this plan, sent to the bot as `plan:<plan_id>`. */
    plan_id?: string;
    reference_feasible?: boolean;
  };
  passport: {
    actual_t_co2_per_t: N;
    cbam_embedded_t_co2_per_t: N;
    indirect_t_co2_per_t: N;
    status_label: string;
    provenance: Provenance;
  };
}
export interface Timeseries {
  resolution: string;
  columns: string[];
  points: SeriesPoint[];
  provenance: Provenance;
}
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
}
/** D11 flag values; unknown strings are rendered humanised. */
export type HeatFlag =
  | "long_hold"
  | "high_sec"
  | "possible_merged"
  | "missing_log"
  | "implausible_tonnage";
export interface Heats {
  heats: Heat[];
  by_grade: {
    grade: string;
    heats: number;
    mean_sec_kwh_per_t: N;
    /** D11: practice target (FG260 600, SG500-7 625 kWh/t liquid). */
    target_sec_kwh_per_t: N;
    /** D11: melt-only physics benchmark (560 / 585). */
    melt_benchmark_kwh_per_t?: N;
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
  waste_kwh: N;
  waste_rs: N;
  provenance: Provenance;
}
export interface Actions {
  actions: Finding[];
  totals: {
    /** D4: distinct opportunity root causes only. */
    open_rs_per_month: N;
    done_rs_per_month: N;
    count_by_severity: Record<Severity, number>;
    /** D3: demand-charge risks, kept out of the open total. */
    risk_rs_per_month?: N;
  };
  provenance: Provenance;
}
export interface ActionUpdate {
  status: ActionStatus;
  assignee?: string | null;
  note?: string;
}
export interface ScheduleInputs {
  n_heats: number;
  heat_minutes: number;
  slot_minutes: number;
  buffer_max: number;
  mould_stock0: number;
  contract_demand_kva: number;
  solar_kwp: number;
  power_supplies: number;
}
export type OptimiseRequest = Partial<
  Omit<ScheduleInputs, "heat_minutes" | "slot_minutes">
> & { peak_multiplier?: number; solar_multiplier?: number };
export interface ScheduleResult {
  status: string;
  slot_minutes: number;
  starts: string[];
  power_supply: number[];
  cost_rs: N;
  baseline_starts: string[];
  baseline_cost_rs: N;
  saving_rs: N;
  heats_moved_out_of_peak: number;
  binding_constraints: string[];
  solve_ms: N;
  provenance: Provenance;
}
export interface Schedule {
  day: string;
  inputs: ScheduleInputs;
  result: ScheduleResult;
  baseline_slots: { start: string; end: string; band: string }[];
  optimised_slots: { start: string; end: string; band: string; ps: number }[];
  load: SeriesPoint[];
  bands: Band[];
  /** Null when the reference plan is infeasible (D2). */
  annual_saving_rs: N;
  /** Requested day (YYYY-MM-DD) when it was a non-production day and the plan rolled forward. */
  rolled_from?: string | null;
  /** D9: immutable id for exactly this solve. */
  plan_id?: string;
  /** D2: cycle derived from the twin's furnace physics. */
  heat_cycle?: HeatCycle;
  /** D2: the tariff-blind feasible plan the saving is measured against. */
  reference?: ScheduleReference;
  provenance: "modelled";
}
export interface HeatCycle {
  minutes: number;
  slots: number;
  melt_kw: N;
  hold_kw: N;
  profile_kw: number[];
}
export interface ScheduleReference {
  method: string;
  feasible: boolean;
  violations: string[];
  configured_violations: string[];
}
export interface AshraeChecks {
  cv_rmse_ok: boolean;
  nmbe_ok: boolean;
  limits: { cv_rmse: number; nmbe: number };
  resolution: string;
}
export interface FitStats {
  r2: N;
  cv_rmse: N;
  nmbe: N;
  ashrae: AshraeChecks;
}
export interface MV {
  model: FitStats & {
    features: string[];
    coef: Record<string, N>;
    intercept: N;
    n: number;
    adj_r2: N;
    rho: N;
    n_effective: N;
  };
  baseline_period: { start: string; end: string };
  reporting_period: { start: string; end: string };
  verified: {
    avoided_kwh: N;
    avoided_pct: N;
    avoided_rs: N;
    fractional_uncertainty_90: N;
    absolute_uncertainty_kwh_90: N;
    meets_50pct_rule: boolean;
  };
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
    rs_month: N;
    /** D5: "Sub-meter engineering estimate". Older APIs send "Option B sub-meter". */
    method: string;
    note?: string;
  }[];
  /** D5 coverage gate. Absent means "ok". */
  status?: "ok" | "insufficient_data";
  excluded_days?: { date: string; reason: string }[];
  zero_capex: { share: number; invoice_rs_month: N; plant_keeps_rs_month: N };
  real_data: FitStats & { dataset: string; provenance: "measured" };
  /** Rolling window behind the monthly verified figure. */
  verified_window?: { start: string | null; end: string | null; days: number };
  verified_saving_rs_month?: N;
  reconciliation?: Reconciliation;
  provenance: "simulated";
}
export interface Reconciliation {
  modelled_kwh_month: N;
  verified_kwh_month: N;
  /** Verified kWh as a fraction of modelled kWh, 0-1. */
  verified_share: N;
  verified_rs_month: N;
  energy_measures_rs_month_modelled: N;
  tariff_measures: {
    measure: string;
    rs_month_modelled: N;
    verified_by: string;
  }[];
  note: string;
  provenance: Provenance;
}
export interface PassportWeek {
  week_start: string;
  phase: Phase;
  t_co2_per_t_good: N;
  cbam_embedded_t_co2_per_t: N;
  other_upstream_t_co2_per_t?: N;
  kwh_per_t: N;
  heats: number;
  provenance?: Provenance;
}
export type CarbonProductKey = "sg_fitting" | "grey_fitting" | (string & {});
export interface CarbonProduct {
  key: CarbonProductKey;
  product: string;
  cn_code: string;
  grade: string;
  cbam_covered: boolean;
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
  data_quality: Record<string, unknown>;
  notes: string[];
  provenance: Provenance;
  heats: { heat_id: string; grade: string; t_co2_per_t_good: N }[];
  monthly: { month: string; t_co2_per_t_good: N; kwh_per_t: N }[];
  /** Weekly intensity across the whole dataset. Optional until the backend adds it. */
  trend?: PassportWeek[];
  cbam: { covered: boolean; cn_code: string; note: string };
  buyer_scope3_t_co2_per_t: N;
  /** D6: FeSi/FeSiMg; in the total footprint, not in CBAM embedded. */
  other_upstream_t_co2_per_t?: N;
  product_key?: CarbonProductKey;
  grade?: string;
  title?: string;
  coverage?: {
    heats_matched: number;
    heats_detected: number;
    furnace_kwh_unmatched: N;
    share_furnace_kwh_matched: N;
  };
  grid_ef_source?: string;
}
export interface SelectedSolar extends SolarRow {
  /** D7: zero-export sensitivity for the selected size. */
  zero_export?: { saving_rs_yr: N; payback_yr: N };
  /** D7: "best tested size at the assumed roof limit" when at the roof limit. */
  label?: string;
}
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
export interface FuelCase {
  cost_rs_yr: N;
  t_co2_yr: N;
  saving_rs_yr: N;
  t_co2_saved_yr: N;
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
    note?: string;
  };
  open_access: {
    eligible: boolean;
    contract_demand_kw_proxy: N;
    eligible_using_kw_proxy: boolean;
    threshold_kw: N;
    grid_rs_per_kwh: N;
    landed_rs_per_kwh: N;
    annual_saving_rs: N;
    annual_delta_rs: N;
    potential_saving_rs: N;
    t_co2_avoided_yr: N;
    provenance: Provenance;
    assumptions: string[];
    /** D7: daytime share of load that solar OA can cover, 0-1. */
    coverage_share?: N;
    charges?: { name: string; rs_per_kwh: N; source: string }[];
    landed_rs_per_kwh_note?: string;
    green_attributes_note?: string;
  };
  fuel_switch: {
    ladle_preheat: {
      lpg_cost_rs_yr: N;
      lpg_t_co2_yr: N;
      electric_kwh_yr: N;
      grid: FuelCase;
      solar_mix: FuelCase & { solar_share: N; solar_lcoe_rs_per_kwh: N };
      green_open_access: FuelCase;
    };
    /** Older key for the melting comparison; merged with `melting` when both exist. */
    cupola_vs_induction?: MeltingCase;
    /** D7 contract key; carries `break_even_coke_ratio`. */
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
  /** Cupola coke ratio (t coke per t liquid metal) above which induction on the grid is lower-carbon. */
  break_even_coke_ratio?: N;
  break_even_coke_ratio_unit?: string;
}
export interface AnnualSummary {
  kwh_saved: N;
  kwh_saved_pct: N;
  bill_saved_rs: N;
  bill_saved_pct: N;
  t_co2_saved: N;
  net_saving_after_saas_rs: N;
  payback_months_all_capex: N;
  payback_months_kit_only: N;
}
export interface AnnualPlant {
  annual_kwh: N;
  annual_kvah: N;
  energy_cost_rs: N;
  demand_cost_rs: N;
  total_cost_rs: N;
  max_demand_kva: N;
  peak_window_kwh_share: N;
  sec_site_kwh_per_t_good: N;
  scope1_t: N;
  scope2_t: N;
  co2_t_per_t_good: N;
  good_castings_t: N;
  kwh_by_load: Record<string, N>;
}
export interface Quantiles {
  p10: N;
  p50: N;
  p90: N;
}
export interface Impact {
  round1: {
    summary: AnnualSummary;
    conservative: AnnualSummary;
    measures: { measure: string; kwh_saved: N; rs_saved: N; t_co2_saved: N }[];
    tod_sensitivity: {
      solar_mult: number;
      peak_mult: number;
      saving_rs: N;
      saving_pct: N;
    }[];
    baseline: AnnualPlant;
    urjalens: AnnualPlant;
  };
  monte_carlo: {
    draws: number;
    bill_saved_rs: Quantiles;
    bill_saved_pct: Quantiles;
    kwh_saved: Quantiles;
    t_co2_saved: Quantiles;
    payback_months_all_capex: Quantiles;
    histogram: { bin_edges: number[]; counts: number[] };
    prob_payback_under_12_months: N;
    inputs: Record<string, unknown>;
    /** D8: "5,000 of 5,000 assumed draws". */
    label?: string;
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
    gwh_yr: N;
    t_co2_yr: N;
    rs_crore_yr: N;
    conservative: { gwh_yr: N; t_co2_yr: N; rs_crore_yr: N };
    /** D8: Round-1 method, assumption shown. */
    avg_plant_gwh?: N;
    method?: string;
    provenance?: Provenance;
  };
  /** D8: TN HT (primary) then Round-1 (legacy). */
  scenarios?: ImpactScenario[];
  ladder?: LadderRung[];
  scenarios_measures?: Record<string, Impact["round1"]["measures"]>;
  provenance: "modelled";
}
export interface ImpactScenario {
  key: "tn_ht" | "round1" | (string & {});
  label: string;
  bill_rs: N;
  bill_saved_rs: N;
  bill_saved_pct: N;
  kwh_saved: N;
  t_co2_saved: N;
  payback_months: N;
  provenance: Provenance;
}
export interface LadderRung {
  key: string;
  label: string;
  value_rs_yr: N;
  low_rs_yr: N;
  high_rs_yr: N;
  basis: string;
  provenance: Provenance;
}
export interface RealData {
  provenance: "measured";
  dataset: {
    rows: number;
    start: string;
    end: string;
    interval_min: number;
    total_mwh: N;
    completeness: N;
    missing_blocks: number;
    annualisation_factor: N;
  };
  power_factor: {
    energy_weighted_pf: N;
    kwh_weighted_interval_pf: N;
    share_below_0_90: N;
    share_below_0_95: N;
    kvah: N;
    kvah_penalty_rs_yr: N;
    /** TN PF rule on each month's PF, annualised (absent on older APIs). */
    pf_penalty_rs_yr?: N;
    reference_pf: N;
  };
  tod: {
    peak_kwh_share: N;
    shift_10pct_saving_rs_yr: N;
    shift_25pct_saving_rs_yr: N;
  };
  demand: {
    monthly_max_kw: Record<string, N>;
    monthly_max_kva: Record<string, N>;
    load_factor: N;
    demand_charge_rs: N;
  };
  idle_baseload: {
    night_median_kw: N;
    weekend_median_kw: N;
    weekday_shift_median_kw: N;
    floor_p10_kw: N;
    always_on_kwh_yr: N;
    always_on_share: N;
  };
  load_type_mix: Record<string, { intervals: number; minutes: N; share: N }>;
  series: {
    daily_profiles: { hour: number; weekday_kw: N; weekend_kw: N }[];
    monthly_kwh: { month: string; kwh: N }[];
  };
  assumptions: string[];
  mv: FitStats;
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
  };
  round1_reproduced: boolean;
  tests: { passed: number; total: number; run_at: string } | null;
  assumptions: {
    group: string;
    name: string;
    value: unknown;
    unit: string;
    provenance: Provenance;
    source: string;
  }[];
}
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
}
