export type DataOrigin = "fictional_demo" | "local_entry";

export type QaSeverity = "pass" | "warn" | "fail";

export type BalanceStatus =
  | "balanced"
  | "minor_gap"
  | "imbalanced"
  | "missing_supply";

export type ComparabilityStatus =
  | "comparable"
  | "comparable_with_caveats"
  | "not_comparable";

export type HealthMetricKey =
  | "winding_temp_c"
  | "vibration_mm_s"
  | "specific_kwh_per_t"
  | "thd_pct"
  | "power_factor"
  | "compressor_eff_pct";

export type HealthDirection = "higher_worse" | "lower_worse";

export type HealthWarningStatus =
  | "insufficient_data"
  | "stable"
  | "watch"
  | "warning";

export type ActionStatus =
  | "logged"
  | "submitted"
  | "needs_evidence"
  | "verified";

export type AttributionStatus =
  | "not_claimed"
  | "correlational_only"
  | "mv_adjusted";

export interface Site {
  id: string;
  name: string;
  code: string;
  city: string;
  state: string;
  furnaceType: string;
  metalGrade: string;
  nameplateKw: number;
  solarCapacityKw: number;
  /** Assumed grid emission factor in kg CO2 per kWh (explicitly an assumption). */
  gridEmissionFactorKgPerKwh: number;
  origin: DataOrigin;
  notes?: string;
}

export interface FeederBreakdown {
  meltingKwh: number;
  holdingKwh: number;
  heatTreatKwh: number;
  compressorsKwh: number;
  auxiliariesKwh: number;
}

export interface MonthlyRecord {
  id: string;
  siteId: string;
  /** YYYY-MM */
  month: string;
  gridKwh: number;
  solarSelfConsumedKwh: number;
  dgKwh: number;
  feeders: FeederBreakdown;
  /** Optional count of feeders genuinely metered (null = infer from > 0). */
  feedersMeteredCount?: number | null;
  goodTonnes: number;
  liquidTonnes: number | null;
  powerFactor: number | null;
  electricityBillRs: number | null;
  origin: DataOrigin;
  notes?: string;
}

export interface EquipmentReading {
  id: string;
  siteId: string;
  assetName: string;
  assetType: string;
  metric: HealthMetricKey;
  /** YYYY-MM */
  month: string;
  value: number;
  warningThreshold: number | null;
  criticalThreshold: number | null;
  origin: DataOrigin;
  notes?: string;
}

export interface TeamAction {
  id: string;
  siteId: string;
  /** YYYY-MM */
  month: string;
  title: string;
  teamOrRole: string;
  personName: string;
  category: "scheduling" | "melting" | "compressed_air" | "power_quality" | "metering" | "maintenance";
  status: ActionStatus;
  /** Evidence reference required to move to verified (e.g. work order, meter log, photo ref). */
  verificationEvidence: string;
  verifierName: string;
  verifiedDate: string | null;
  /** Optional note describing observed change; NEVER shown as causal savings without M&V. */
  observedNote: string;
  attributionStatus: AttributionStatus;
  /** Optional M&V basis reference; required when attributionStatus is mv_adjusted. */
  mvReference: string;
  origin: DataOrigin;
}

export interface PortfolioState {
  version: 1;
  updatedAt: string;
  sites: Site[];
  monthlyRecords: MonthlyRecord[];
  equipmentReadings: EquipmentReading[];
  teamActions: TeamAction[];
}

export interface QaCheck {
  code: string;
  label: string;
  severity: QaSeverity;
  detail: string;
}

export interface EnergyBalance {
  gridKwh: number;
  solarSelfConsumedKwh: number;
  dgKwh: number;
  totalSupplyKwh: number;
  feeders: FeederBreakdown;
  subMeteredKwh: number;
  /** Positive = unmetered / distribution loss; negative = sub-meters exceed supply. */
  residualKwh: number;
  absResidualPct: number | null;
  closurePct: number | null;
  meteredFeederCount: number;
  status: BalanceStatus;
}

export interface MonthlyEvaluation {
  record: MonthlyRecord;
  site: Site;
  balance: EnergyBalance;
  kwhPerGoodTonne: number | null;
  meltingKwhPerLiquidTonne: number | null;
  yieldPct: number | null;
  costPerGoodTonneRs: number | null;
  costPerKwhRs: number | null;
  /** Estimated Scope 2 location-based tCO2e from grid + DG assumption factors. */
  estimatedCo2Tonnes: number;
  estimatedCo2KgPerGoodTonne: number | null;
  qaChecks: QaCheck[];
  qaPassCount: number;
  qaWarnCount: number;
  qaFailCount: number;
  comparability: ComparabilityStatus;
  exclusionReasons: string[];
}

export interface ComparabilityCaution {
  code: "furnace_mismatch" | "grade_mismatch" | "heat_treat_scope";
  label: string;
  detail: string;
  values: string[];
}

export interface PortfolioBenchmark {
  month: string;
  siteCountTotal: number;
  comparableCount: number;
  excludedCount: number;
  /** True when local entries exist and fictional demo sites were excluded from rankings/benchmarks. */
  localEntriesOnly: boolean;
  /** Number of fictional demo evaluations excluded from rankings/benchmarks because local entries exist. */
  fictionalExcludedCount: number;
  /** Explicit comparability cautions when comparable sites differ in furnace, grade, or heat-treat scope. */
  comparabilityCautions: ComparabilityCaution[];
  totalGoodTonnesAll: number;
  totalSupplyKwhAll: number;
  totalGoodTonnesComparable: number;
  totalSupplyKwhComparable: number;
  weightedSecComparable: number | null;
  simpleMeanSecComparable: number | null;
  medianSecComparable: number | null;
  bestSecComparable: { siteId: string; siteName: string; sec: number } | null;
  worstSecComparable: { siteId: string; siteName: string; sec: number } | null;
  totalBillRsReported: number;
  sitesWithBillCount: number;
  totalEstimatedCo2Tonnes: number;
}

export interface SankeyNode {
  id: string;
  label: string;
  column: 0 | 1 | 2 | 3;
  valueKwh: number;
  color: string;
  role: "supply" | "gap_in" | "bus" | "feeder" | "loss" | "output";
  shareOfBus: number;
}

export interface SankeyLink {
  id: string;
  source: string;
  target: string;
  valueKwh: number;
  color: string;
  shareOfBus: number;
  isFlagged?: boolean;
}

export interface SankeyData {
  nodes: SankeyNode[];
  links: SankeyLink[];
  busTotalKwh: number;
  supplyTotalKwh: number;
  subMeteredTotalKwh: number;
  residualKwh: number;
  status: BalanceStatus;
  conserved: boolean;
}

export interface HealthMetricMeta {
  key: HealthMetricKey;
  label: string;
  unit: string;
  direction: HealthDirection;
  watchDriftPctPerMonth: number;
  warningDriftPctPerMonth: number;
  minEffectAbs: number;
  defaultWarningThreshold: number | null;
  defaultCriticalThreshold: number | null;
  basisNote: string;
}

export interface EquipmentTrendResult {
  key: string;
  siteId: string;
  siteName: string;
  assetName: string;
  assetType: string;
  metric: HealthMetricKey;
  metricLabel: string;
  unit: string;
  direction: HealthDirection;
  points: { month: string; value: number; origin: DataOrigin }[];
  sampleCount: number;
  minRequired: number;
  gateMet: boolean;
  status: HealthWarningStatus;
  baselineMean: number | null;
  latestValue: number | null;
  latestMonth: string | null;
  deltaFromBaselineAbs: number | null;
  deltaFromBaselinePct: number | null;
  slopePerMonth: number | null;
  slopePctPerMonth: number | null;
  rSquared: number | null;
  warningThreshold: number | null;
  criticalThreshold: number | null;
  reasons: string[];
  noisyTrend: boolean;
  limitationNote: string;
}

export interface RecognitionEntry {
  siteId: string;
  siteName: string;
  teamOrRole: string;
  verifiedCount: number;
  pendingCount: number;
  needsEvidenceCount: number;
  correlationalOnlyCount: number;
  mvAdjustedCount: number;
  verifiedActions: TeamAction[];
}
