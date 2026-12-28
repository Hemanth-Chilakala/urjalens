export type Provenance = "simulated" | "measured" | "modelled" | "assumption";
export type BandName = "peak" | "normal" | "night" | "solar";
export type BillingUnit = "kWh" | "kVAh";
export type TimestampLabel = "start" | "end";
export type TariffPresetId = "tn_ht_2025_26" | "tn_ht_proposed" | "custom";
export type FindingSeverity = "critical" | "warning" | "info";
export type FindingKind =
  | "opportunity"
  /** Money already paid (such as the whole peak surcharge); not a saving. */
  | "exposure"
  | "risk"
  | "owner_option"
  | "compliance"
  | "data_quality"
  | "info";
export type ImpactPeriod = "period" | "month" | "year";

export interface TodWindow {
  id: string;
  label: string;
  band: BandName;
  /** Start hour in [0, 24), e.g. 6 for 06:00, 18.5 for 18:30. */
  startHour: number;
  /** End hour in (0, 24], may be <= startHour to wrap midnight (e.g. 22 -> 5). */
  endHour: number;
  multiplier: number;
}

export interface PfTier {
  /** Applies when PF is in [minPf, maxPf). */
  minPf: number;
  maxPf: number;
  /** Compensation % of energy charge per 0.01 below threshold. */
  pctPerPoint: number;
}

export interface TariffConfig {
  id: TariffPresetId;
  name: string;
  sourceNote: string;
  billingUnit: BillingUnit;
  energyRateRsPerUnit: number;
  demandRateRsPerKvaMonth: number;
  demandFloorShare: number;
  mdIntervalMin: 15 | 30;
  gridEfTonPerMwh: number;
  pfPenaltyEnabled: boolean;
  pfPenaltyBelow: number;
  /** Ordered low-to-high or high-to-low PF tiers below pfPenaltyBelow. */
  pfTiers: PfTier[];
  /** Optional display-only E-Tax percentage (excluded from headline savings). */
  electricityTaxPct: number;
  todWindows: TodWindow[];
  provenance: Provenance;
  warning?: string;
}

export interface LoadBlock {
  /** Epoch ms of block START in IST-aligned local time. */
  tsMs: number;
  /** ISO-like local timestamp YYYY-MM-DDTHH:mm:00+05:30 (block start). */
  ts: string;
  /** YYYY-MM-DD in IST. */
  day: string;
  /** YYYY-MM in IST. */
  month: string;
  /** Day of week: 0 = Monday ... 6 = Sunday (matches Python config). */
  dayOfWeek: number;
  /** Hour of day [0, 24) at block start. */
  hour: number;
  kwh: number;
  /** Apparent energy in kVAh (null if neither kvah nor kvarh supplied). */
  kvah: number | null;
  kvarhLag: number | null;
  kvarhLead: number | null;
  /** Average active power in kW = kwh / (intervalMin / 60). */
  kw: number;
  /** Average apparent power in kVA = kvah / (intervalMin / 60). */
  kva: number | null;
  /** Block PF = kwh / kvah (null if kvah missing, zero, or invalid). */
  pf: number | null;
  /** True when the raw row reported impossible kVAh < kWh and apparent power was excluded (not repaired). */
  kvahInvalid?: boolean;
  /** Two rows gave this time different readings: highest kVA (or kW) among them. */
  conflictFloorKva?: number;
}

export interface GapWindow {
  startTs: string;
  endTs: string;
  missingBlocks: number;
  missingMinutes: number;
}

export interface CsvRowIssue {
  row: number;
  raw: string;
  reason: string;
}

export interface DataValidationReport {
  fileName: string;
  intervalMin: 15 | 30;
  timestampLabel: TimestampLabel;
  startTs: string;
  endTs: string;
  daysSpanned: number;
  totalRowsRead: number;
  validBlocks: number;
  expectedBlocks: number;
  missingBlocks: number;
  coveragePct: number;
  duplicateCount: number;
  /** Times that appear more than once with different readings. */
  conflictCount: number;
  outOfOrderCount: number;
  skippedCount: number;
  kvahAnomalyCount: number;
  zeroBlocksCount: number;
  exceedCdCount: number;
  hasReactiveData: boolean;
  reactiveSource: "kvah_direct" | "kvarh_net" | "none";
  /** Blocks with valid apparent power/energy (kvah != null). */
  validReactiveBlocks: number;
  /** Blocks lacking valid apparent power/energy (missing or excluded impossible kVAh < kWh). */
  missingReactiveBlocks: number;
  /** Blocks whose start timestamp is not aligned to the billing interval grid (:00/:15/:30/:45 or :00/:30). */
  unalignedBlockCount: number;
  gaps: GapWindow[];
  issues: CsvRowIssue[];
  warnings: string[];
  status: "good" | "partial" | "poor";
}

export interface ParsedSurvey {
  blocks: LoadBlock[];
  validation: DataValidationReport;
  provenance: "measured" | "simulated";
  label: string;
}

export interface PlantCalendar {
  contractDemandKva: number;
  shiftStartHour: number;
  shiftEndHour: number;
  /** 0 = Mon ... 6 = Sun. */
  weeklyOffDays: number[];
  /** ISO YYYY-MM-DD holiday dates. */
  holidays: string[];
  /** Good castings / liquid metal yield fraction (0..1]. */
  castingYield: number;
  /** Threshold for flagging night anomalies vs baseline night median. */
  nightAnomalyMinDeltaKw: number;
  nightAnomalyFactor: number;
}

export interface HeatLogDay {
  day: string;
  heats: number;
  liquidTonnes: number;
  note?: string;
}

export interface BillInput {
  /** YYYY-MM or "all" for the single-period summary. */
  month: string;
  billedKwh: number | null;
  peakKwh: number | null;
  nightKwh: number | null;
  normalKwh: number | null;
  billedKva: number | null;
  pfCompensationRs: number | null;
  harmonicsCompensationRs: number | null;
  excessDemandLevyRs: number | null;
  electricityTaxRs: number | null;
  totalBillRs: number | null;
  tariffOrderRef: string;
  /** Fields filled from the file's own totals. They show the layout and check
   * nothing; a field the user types over leaves this list. */
  copied?: BillNumberField[];
}

export type BillNumberField =
  | "billedKwh"
  | "peakKwh"
  | "nightKwh"
  | "normalKwh"
  | "billedKva"
  | "pfCompensationRs"
  | "harmonicsCompensationRs"
  | "excessDemandLevyRs"
  | "electricityTaxRs"
  | "totalBillRs";

export interface BandSummary {
  band: BandName;
  label: string;
  multiplier: number;
  rateRsPerUnit: number;
  kwh: number;
  kvah: number;
  billedUnits: number;
  kwhShare: number;
  costRs: number;
  /** Positive for surcharge above 1.0x, negative for rebate below 1.0x. */
  deltaVsNormalRs: number;
  blockCount: number;
}

export interface MonthlySummary {
  month: string;
  daysPresent: number;
  expectedDays: number;
  isComplete: boolean;
  /** True only when every billing-aligned interval of the calendar month is present and has valid apparent power. */
  isKvaComplete: boolean;
  blocks: number;
  expectedBlocks: number;
  coveragePct: number;
  validKvaBlocks: number;
  missingKvaBlocks: number;
  invalidKvahBlocks: number;
  unalignedBlocks: number;
  totalKwh: number;
  totalKvah: number | null;
  peakKwh: number;
  nightKwh: number;
  normalKwh: number;
  solarKwh: number;
  energyCostRs: number;
  peakPremiumRs: number;
  nightRebateRs: number;
  maxKw: number;
  maxKwTs: string;
  maxKva: number | null;
  maxKvaTs: string | null;
  /** Provable lower bound on monthly maximum demand: max(measured kVA, active kW) across all intervals. */
  minDemandKva: number;
  floorKva: number;
  billableKva: number | null;
  billedOnFloor: boolean | null;
  headroomKva: number | null;
  demandCostRs: number | null;
  excessAboveFloorRs: number | null;
  exceedCdBlocks: number;
  billingPf: number | null;
  avgIntervalPf: number | null;
  minBlockPf: number | null;
  lowPfBlocks: number;
  /** Number of intervals with both valid kWh and valid kVAh used for PF and PF compensation. */
  pfCoveredBlocks: number;
  /** Share of expected calendar-month intervals covered by valid kWh and kVAh (0..100). */
  pfCoveragePct: number;
  /** Share of present intervals in the month covered by valid kWh and kVAh (0..100). */
  pfObservedCoveragePct: number;
  pfCoveredKwh: number;
  pfCoveredKvah: number;
  pfCoveredEnergyCostRs: number;
  pfPenaltyPct: number | null;
  pfPenaltyRs: number | null;
  pfNextTierGap: string | null;
  totalPreTaxRs: number | null;
  co2Tonnes: number;
}

export interface DemandBlockRef {
  ts: string;
  day: string;
  kw: number;
  kva: number | null;
  pf: number | null;
  band: BandName;
  pctOfCd: number | null;
  /** True when kVA is missing/invalid and active kW is used as a lower bound. */
  isLowerBound?: boolean;
}

export interface CdCandidate {
  candidateCdKva: number;
  candidateFloorKva: number;
  annualSavingRs: number;
  annualSavingCompleteMonthsRs: number;
  peakMdAllKva: number;
  peakMdCompleteKva: number;
  exceedBlocksAll: number;
  exceedBlocksComplete: number;
  exceedDaysAll: number;
  note: string;
  isRecommended: boolean;
}

export interface NightAnomaly {
  day: string;
  medianKw: number;
  baselineMedianKw: number;
  excessKw: number;
  excessKwh: number;
  estCostRs: number;
  blocks: number;
  windowLabel: string;
}

export interface DiurnalPoint {
  slotLabel: string;
  hour: number;
  weekdayKw: number | null;
  sundayKw: number | null;
  anomalyKw: number | null;
  band: BandName;
}

export interface NightBaseLoadSummary {
  baselineNightMedianKw: number | null;
  baselineNightMeanKw: number | null;
  offShiftMedianKw: number | null;
  sundayMedianKw: number | null;
  estimatedAnnualBaseloadKwh: number | null;
  estimatedAnnualBaseloadRs: number | null;
  annualisedHoursPerYear: number;
  nightBlocksAnalyzed: number;
  sundayBlocksAnalyzed: number;
  anomalies: NightAnomaly[];
  diurnal: DiurnalPoint[];
  methodNote: string;
}

export interface ReconciliationLine {
  key: string;
  label: string;
  fileValue: number | null;
  billValue: number | null;
  unit: string;
  diff: number | null;
  diffPct: number | null;
  /** "copied": the bill value came from the file itself, so it is not a check. */
  status: "match" | "minor" | "mismatch" | "missing" | "copied";
  hint: string;
}

export interface HeatDayPoint {
  day: string;
  kwh: number;
  heats: number;
  liquidTonnes: number;
  goodTonnes: number;
  kwhPerHeat: number;
  kwhPerTLiquid: number;
  kwhPerTGood: number;
  predictedKwh: number | null;
  residualPct: number | null;
  isOutlier: boolean;
  note?: string;
}

export interface HeatAnalysisSummary {
  matchedDays: number;
  totalHeats: number;
  totalLiquidTonnes: number;
  totalGoodTonnes: number;
  siteKwhPerHeat: number | null;
  siteKwhPerTLiquid: number | null;
  siteKwhPerTGood: number | null;
  minKwhPerTGood: number | null;
  maxKwhPerTGood: number | null;
  cvPct: number | null;
  interceptKwhPerDay: number | null;
  slopeKwhPerTLiquid: number | null;
  rSquared: number | null;
  nonScalingSharePct: number | null;
  yieldPct: number;
  outlierDays: number;
  points: HeatDayPoint[];
}

export interface AuditFindingEvidence {
  window: string;
  metric: string;
  value: string;
  detail: string;
}

export interface AuditFinding {
  id: string;
  number: string;
  title: string;
  severity: FindingSeverity;
  kind: FindingKind;
  summary: string;
  recommendation: string;
  rsImpact: number | null;
  rsPeriod: ImpactPeriod | null;
  rsBasis: string;
  kwhImpact: number | null;
  confidence: "high" | "medium" | "low";
  provenance: Provenance;
  evidence: AuditFindingEvidence[];
  cannotSeeNote?: string;
}

export interface MeteringRecommendation {
  decision: "full_kit" | "starter_kit" | "stop";
  /** What to do first. Equipment comes after a cheaper check where one exists. */
  firstStep: string;
  label: string;
  costRangeLabel: string;
  rationale: string[];
  triggers: string[];
  limitations: string[];
}

export interface XrayAnalysisOptions {
  /** Whether contract demand, shifts, and tariff assumptions are explicitly confirmed. */
  assumptionsConfirmed?: boolean;
}

export interface XrayAnalysis {
  periodLabel: string;
  totalKwh: number;
  totalKvah: number | null;
  totalEnergyCostRs: number;
  totalDemandCostRs: number | null;
  totalPfPenaltyRs: number | null;
  totalPreTaxRs: number | null;
  peakPremiumRs: number;
  nightRebateRs: number;
  peakShare: number;
  nightShare: number;
  totalCo2Tonnes: number;
  overallBillingPf: number | null;
  /** Highest provable apparent demand across all observed intervals: max(kVA ?? kW). */
  highestProvableKva: number;
  /** Count of observed intervals with both valid kWh and valid kVAh used in PF math. */
  overallPfCoveredBlocks: number;
  /** Share of expected period intervals with both valid kWh and valid kVAh (0..100). */
  overallPfCoveragePct: number;
  /** Share of total active energy (kWh) in intervals that also have valid kVAh (0..100). */
  overallPfCoveredKwhSharePct: number;
  bandTotals: BandSummary[];
  monthly: MonthlySummary[];
  topDemandBlocks: DemandBlockRef[];
  blocksAbove90PctCd: number;
  blocksAbove95PctCd: number;
  blocksAbove100PctCd: number;
  demandCaution30Min: boolean;
  assumptionsConfirmed: boolean;
  cdRecommendationBlockedReason: string | null;
  cdCandidates: CdCandidate[];
  recommendedCd: CdCandidate | null;
  nightBaseLoad: NightBaseLoadSummary;
  reconciliation: ReconciliationLine[];
  reconciliationSummary: string;
  heatAnalysis: HeatAnalysisSummary | null;
  findings: AuditFinding[];
  metering: MeteringRecommendation;
  annualisationFactor: number;
  observedDays: number;
}

/* ---------- Budget-Constrained Retrofit Optimiser ---------- */

export type MeasureCategory =
  | "zero_cost"
  | "retrofit"
  | "metering"
  | "compliance"
  | "owner_lever"
  | "renewables";

export interface RetrofitMeasure {
  id: string;
  name: string;
  category: MeasureCategory;
  capexRs: number;
  annualKwhSaved: number;
  annualRsSaved: number;
  /** Optional annual O&M cost in Rs/yr (subtracted from gross saving). */
  annualOmRs: number;
  /** Optional CO2 override (t/yr). If null, computed from annualKwhSaved * gridEf. */
  annualCo2TonOverride: number | null;
  /** Measure IDs that must ALL be selected if this measure is selected. */
  requires: string[];
  /** At least one of these measure IDs must be selected (e.g. starter OR full kit). */
  requiresAny: string[];
  /** Mutually exclusive measure IDs. */
  excludes: string[];
  /** Credited to operational energy savings? (Compliance items can be false.) */
  creditedToSavings: boolean;
  /** Safety or engineering caveat. */
  note: string;
  /** Enabled in the candidate pool? */
  enabled: boolean;
  /** Origin note ("assumption", "modelled", "derived from X-Ray"). */
  sourceLabel: string;
  /** True if derived dynamically from the loaded X-Ray analysis. */
  derivedFromXray?: boolean;
  /** Optional default pin state. */
  pinned?: "in" | "out" | "auto";
}

export interface OverlapRule {
  id: string;
  measureA: string;
  measureB: string;
  /** Deduction in Rs/yr when BOTH measureA and measureB are selected. */
  rsPenaltyPerYear: number;
  /** Deduction in kWh/yr when BOTH are selected. */
  kwhPenaltyPerYear: number;
  /** Deduction in t CO2/yr (if null, computed from kwhPenalty * gridEf). */
  co2PenaltyOverride: number | null;
  reason: string;
  /** Must be true for negative deductions (synergies) to be applied. */
  userEntered?: boolean;
  /** Marks built-in sample library rules that must not run on uploaded customer measure sets. */
  sampleOnly?: boolean;
}

export type OptimiserObjective = "npv" | "annual_rs" | "co2" | "payback";

export interface OptimiserAssumptions {
  budgetRs: number;
  horizonYears: number;
  discountRatePct: number;
  tariffEscalationPct: number;
  realisationPct: number;
  gridEfTonPerMwh: number;
  includeCompliance: boolean;
  includeOwnerLevers: boolean;
  enforceDependencies: boolean;
  objective: OptimiserObjective;
}

export interface AppliedOverlap {
  ruleId: string;
  labelA: string;
  labelB: string;
  rsDeduction: number;
  kwhDeduction: number;
  co2Deduction: number;
  reason: string;
}

export interface PortfolioMetrics {
  selectedIds: string[];
  measures: RetrofitMeasure[];
  totalCapexRs: number;
  remainingBudgetRs: number;
  grossAnnualRsSaved: number;
  grossAnnualKwhSaved: number;
  grossAnnualCo2Ton: number;
  overlapRsDeduction: number;
  overlapKwhDeduction: number;
  overlapCo2Deduction: number;
  appliedOverlaps: AppliedOverlap[];
  totalOmRs: number;
  netAnnualRsSaved: number;
  netAnnualKwhSaved: number;
  netAnnualCo2Ton: number;
  simplePaybackYears: number | null;
  simplePaybackMonths: number | null;
  npvRs: number;
  irrPct: number | null;
  roiPct: number | null;
  zeroCostCount: number;
  objectiveScore: number;
}

export interface CashFlowPoint {
  year: number;
  label: string;
  annualBaseRs: number;
  cumBaseRs: number;
  cumLowRs: number;
  cumHighRs: number;
}

export interface SensitivityCell {
  capexFactor: number;
  savingFactor: number;
  paybackMonths: number | null;
  npvRs: number;
}

export interface OptimiserResult {
  solver: "exact" | "heuristic";
  evaluatedSubsets: number;
  feasibleSubsets: number;
  best: PortfolioMetrics;
  greedyBaseline: PortfolioMetrics;
  zeroCostOnly: PortfolioMetrics;
  alternatives: PortfolioMetrics[];
  cashFlow: CashFlowPoint[];
  sensitivity: {
    capexFactors: number[];
    savingFactors: number[];
    cells: SensitivityCell[];
  };
  warnings: string[];
}

export interface ReportMetadata {
  plantName: string;
  city: string;
  state: string;
  contactName: string;
  preparedBy: string;
  reportRef: string;
  reportDate: string;
  notes: string;
}
