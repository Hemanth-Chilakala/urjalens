/**
 * Factory Lab: stated assumptions and shared types.
 *
 * Everything in the lab is a client-side simulation. Plant figures mirror the
 * documented demo-plant configuration (one 1.5 t crucible on a 1,200 kW
 * medium-frequency supply, two shifts 06:00-22:00, TNERC HT Tariff I with
 * time-of-day multipliers, CEA grid factor 0.675 t CO2/MWh). Behavioural
 * parameters (mould line cadence, repair spread, reject sensitivity, cost of
 * lost furnace time) are illustrative assumptions for a site to calibrate.
 *
 * Time is integer minutes from 06:00 on a single simulated day.
 */

export const DAY_START_HOUR = 6;
/** 22:00, end of the second shift. */
export const SHIFT_END = 960;
/** 23:00, latest pour end the planner may propose with approved overtime. */
export const OVERTIME_LIMIT = 1020;
/** 24:00, end of the simulated horizon. */
export const HORIZON = 1080;

export const PLAN = {
  heats: 12,
  cadenceMin: 78,
} as const;

export const FURNACE = {
  ratedKw: 1200,
  meltKw: 1160,
  /** Lid-open holding of 1.5 t (about 80 kW) plus standby. Was 170; see thermal.ts and docs/WORKBENCH.md. */
  holdKw: 100,
  standbyKw: 20,
  pauseKw: 25,
  chargeMin: 4,
  tapMin: 6,
  /** Two charging/sampling pauses of 3 min each during the melt. */
  pauseMin: 6,
  secMeltKwhPerT: 585,
  tonnesNominal: 1.45,
  crucibleT: 1.5,
} as const;

export const CHEM_HOLD = { min: 5, max: 9, nominal: 7 } as const;

export const TEMP = {
  meltEnd: 1505,
  driftPerMin: 0.35,
  reheatBelow: 1485,
  reheatTo: 1500,
  kwhPerDeg: 0.5,
  qaMin: 1480,
  qaMax: 1530,
} as const;

export const MOULD = {
  /** Set k (k >= 1) is finished at offset + cycle * k minutes when the line never stops. */
  cycleMin: 75,
  offsetMin: 35,
  jitterSdMin: 2.5,
  /** Repair duration spread around the supervisor's estimate D: triangular(0.75D, D, 1.6D). */
  repairLow: 0.75,
  repairHigh: 1.6,
} as const;

export const AUX = {
  sandRunKw: 55,
  sandStopKw: 8,
  fettlingKw: 40,
  dustKw: 30,
  lightingKw: 18,
  nightLightingKw: 4,
  coolingOnKw: 22,
  coolingIdleKw: 8,
} as const;

export const COMPRESSOR = {
  ratedKw: 37,
  unloadedKw: 11,
  fadM3PerMin: 6.2,
  demandLineRunning: 0.62,
  demandLineStopped: 0.18,
  /** Share of a leak left after the header branch is isolated. */
  leakAfterIsolation: 0.2,
} as const;

export const SOLAR = { kwp: 200, peakAcShare: 0.8, riseHour: 6.5, setHour: 18 } as const;

export const TARIFF = {
  name: "TNERC HT Tariff I (T.O. 7 of 2026)",
  energyRsPerKwh: 7.5,
  peak: 1.25,
  normal: 1.0,
  night: 0.95,
  demandRsPerKvaMonth: 608,
  demandFloorKva: 1710,
  powerFactor: 0.985,
} as const;

export const GRID_EF_KG_PER_KWH = 0.675;

export const QUALITY = {
  baseRejectPct: 2.0,
  rejectPctPerHoldMin: 0.04,
  rejectFreeHoldMin: 20,
  maxRejectPct: 6.0,
  /** Lost processing value of a rejected casting, Rs/kg (moulding, fettling, remelt). */
  rejectRsPerKg: 25,
  /**
   * Casting yield before rejects (castings / liquid metal; the rest is runners,
   * risers and spill returned to the charge). 0.65 / 0.98 so that at the 2%
   * base reject the good-casting yield equals the reference plant's assumed 65%.
   */
  castingYield: 0.65 / 0.98,
  referenceGoodYield: 0.65,
} as const;

export const ECON = {
  /** Crew idle cost of one furnace minute while slack remains. */
  idleRsPerMin: 3,
  /** Lost contribution per furnace minute once the day has no slack (Rs 18/kg x 1,450 kg / 56 min). */
  lostProductionRsPerMin: 466,
  minCycleMin: 67,
} as const;

export const PREDICTION = { samples: 400, maxDelayMin: 60, adviseMinDelay: 10, adviseMinPOver10: 0.25 } as const;

export const LATENCY = { replyMin: 2, compressorWalkMin: 3, leakIsolationMin: 20 } as const;

export type Lang = "en" | "ta" | "hi";

export type DisruptionKind =
  | "mould_delay"
  | "compressor_idle"
  | "air_leak"
  | "tariff"
  | "solar_dip"
  | "urgent_order"
  | "charge_delay"
  | "meter_loss";

export interface Disruption {
  id: string;
  kind: DisruptionKind;
  at: number;
  /** mould_delay: expected repair; solar_dip, charge_delay, meter_loss: length. */
  durationMin?: number;
  /** air_leak: m3/min; tariff: multiplier; solar_dip: share lost; urgent_order: extra heats. */
  magnitude?: number;
  /** tariff: hour the raised evening window starts. */
  startHour?: number;
  meter?: "furnace" | "incomer";
}

export type Decision = "accept" | "modify" | "reject" | "overtime" | "noreply";

export interface SupervisorResponse {
  advisoryId: string;
  at: number;
  decision: Decision;
  minutes?: number;
  /** Effective power-on minute (from 06:00) for prestart_hold advisories. */
  startAt?: number;
  /** Normalised short summary safe to share with other phones. */
  summary?: Record<Lang, string>;
  text: string;
  lang: Lang;
  /** "cannot_wait": the furnace is not cleared to idle, so the start stays as planned. */
  reason?: "cannot_wait";
  /** Who answered when it was not this screen, e.g. "Phone 2". */
  via?: string;
}

/** Site values for heat lost by a hot furnace, all at the electricity meter. */
export interface ThermalParams {
  /** kW an empty hot furnace loses at first. */
  emptyKw: number;
  /** kWh the next melt needs extra when the lining is fully cold. */
  coldKwh: number;
  /** kW drawn while a full bath waits. */
  holdKw: number;
}

/** What must be confirmed before a furnace start may wait. Null or missing means unknown. */
export interface FurnaceState {
  hot: boolean | null;
  tapped: boolean | null;
  liningCleared: boolean | null;
  coolingOn: boolean | null;
}

export interface Scenario {
  seed: number;
  disruptions: Disruption[];
  responses: SupervisorResponse[];
  /** Left out: the simulated furnace reports all four conditions as met. */
  furnace?: Partial<FurnaceState>;
  /** Left out: the base values in thermal.ts. */
  thermal?: ThermalParams;
  /** What the forecast believes, when it differs from `thermal`. Used to test wrong site values. */
  forecastThermal?: ThermalParams;
}

/** Why no timing advice is given for a heat. */
export type QuietReason =
  | "low_risk"
  | "furnace_unknown"
  | "furnace_not_ready"
  | "no_slack"
  | "idle_limit"
  | "no_net_saving";

export type Phase =
  | "idle"
  | "charging"
  | "waiting"
  | "melting"
  | "holding"
  | "reheat"
  | "tapping";

export const PHASES: Phase[] = [
  "idle",
  "charging",
  "waiting",
  "melting",
  "holding",
  "reheat",
  "tapping",
];

export interface HoldPrediction {
  heatIndex: number;
  decisionAt: number;
  powerOnAt: number;
  p10: number;
  p50: number;
  p90: number;
  pOver10: number;
  expectedWait: number;
  /** Counts in bins 0-5, 5-10, ... 35-40, 40+ min of mould wait. */
  histogram: number[];
  mouldReady: { p10: number; p50: number; p90: number };
  options: { delay: number; expectedRs: number; expectedWait: number; expectedTapDelay: number }[];
  recommendedDelay: number;
  capMin: number;
  slackMin: number;
  savingKwh: number;
  savingRs: number;
  savingCo2: number;
  pTapDelay: number;
  p90TapDelay: number;
  meltSigma: number;
  advise: boolean;
  /** Null when advice is given. */
  quiet: QuietReason | null;
  /** Expected extra kWh to reheat the lining because of the delay; already taken off savingKwh. */
  restartKwh: number;
  /** Further restart kWh that would wipe out the energy saving. */
  breakEvenKwh: number;
  /** Further restart kWh, at the price of the later start, that would wipe out the rupee saving. */
  breakEvenRsKwh: number;
  savingKwhP10: number;
  savingKwhP90: number;
  /** Minutes the furnace would stand empty with the advised delay. */
  emptyMin: number;
  /** Share of forecast runs in which the advised delay makes the last pour of the shift later. */
  pLastPourLater: number;
}

export interface PlannedHeat {
  heatIndex: number;
  start: number;
  powerOn: number;
  meltEnd: number;
  tap: number;
  end: number;
  wait: number;
  hold: number;
  costRs: number;
  kwh: number;
}

export interface PlanResult {
  heats: PlannedHeat[];
  dropped: number[];
  costRs: number;
  kwh: number;
  lastEnd: number;
}

export type GuardStatus = "pass" | "warn" | "fail";

export interface Guardrail {
  id: "production" | "completion" | "reject" | "qa";
  label: string;
  status: GuardStatus;
  detail: string;
}

export interface ReplanProposal {
  reason: DisruptionKind;
  current: PlanResult;
  proposed: PlanResult;
  overtime?: PlanResult;
  guardrails: Guardrail[];
  overtimeGuardrails?: Guardrail[];
  targetHeats: number;
  completedHeats: number;
}

export type AdvisoryKind =
  | "prestart_hold"
  | "compressor_idle"
  | "air_leak"
  | "replan"
  | "meter_loss"
  | "solar_dip";

export interface Advisory {
  id: string;
  kind: AdvisoryKind;
  at: number;
  deadline: number;
  triggerId?: string;
  heatIndex?: number;
  prediction?: HoldPrediction;
  replan?: ReplanProposal;
  facts: Record<string, number>;
}

export interface HeatRec {
  index: number;
  plannedStart: number;
  decisionAt: number;
  powerOn: number;
  delay: number;
  meltMin: number;
  meltEnd: number;
  chemMin: number;
  mouldReady: number;
  tapStart: number;
  tapEnd: number;
  holdMin: number;
  mouldWait: number;
  /** Mould wait the heat would have had with no delay (same draws). */
  waitIfNoDelay: number;
  tonnes: number;
  tempMeltEnd: number;
  tapTemp: number;
  dipReading: number;
  reheatKwh: number;
  /** Minutes empty before power-on, and the part of kwhMelt that reheats the lining. */
  emptyMin: number;
  kwhRestart: number;
  kwhMelt: number;
  kwhHold: number;
  kwhStandby: number;
  kwh: number;
  costRs: number;
  rejectPct: number;
  prediction?: HoldPrediction;
}

export type Channel = "furnace" | "compressor" | "incomer";

export interface ActionRec {
  id: string;
  advisoryId: string;
  kind: AdvisoryKind;
  decision: Decision;
  respondedAt: number;
  effectFrom: number;
  heatIndex?: number;
  channel: Channel | null;
  summary: string;
  manualWindow?: [number, number];
}

export interface Series {
  furnace: Float64Array;
  compressor: Float64Array;
  aux: Float64Array;
  solar: Float64Array;
  incomer: Float64Array;
  cost: Float64Array;
  co2: Float64Array;
  temp: Float64Array;
  phase: Uint8Array;
  c2On: Uint8Array;
  leak: Float64Array;
}

export interface BranchResult {
  mode: "none" | "act";
  heats: HeatRec[];
  series: Series;
  advisories: Advisory[];
  actions: ActionRec[];
  plan: number[];
  targetHeats: number;
}

export interface Shared {
  price: Float64Array;
  mult: Float64Array;
  mouldReady: number[];
  lineStops: [number, number][];
  repairMin: Record<string, number>;
  furnaceMeterOk: Uint8Array;
  incomerMeterOk: Uint8Array;
  solar: Float64Array;
}

export interface SimResult {
  shared: Shared;
  none: BranchResult;
  act: BranchResult;
}

export const hhmm = (m: number) => {
  const total = Math.round(m) + DAY_START_HOUR * 60;
  const h = Math.floor(total / 60) % 24;
  const mm = ((total % 60) + 60) % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

export const rejectPct = (holdMin: number) =>
  Math.min(
    QUALITY.maxRejectPct,
    QUALITY.baseRejectPct +
      QUALITY.rejectPctPerHoldMin * Math.max(0, holdMin - QUALITY.rejectFreeHoldMin),
  );

/** Power-on minutes (including the two pauses) to melt a charge. */
export const nominalMeltMin = (tonnes: number) =>
  Math.round(((tonnes * FURNACE.secMeltKwhPerT) / FURNACE.meltKw) * 60) + FURNACE.pauseMin;
