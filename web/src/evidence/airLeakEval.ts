export type DatasetView = "holdout" | "dev";
export type HoldoutDetectorKey = "delta" | "dutyPct";
export type DevDetectorKey = "delta" | "dutyPct" | "power" | "iso";

export interface SupervisorSummary {
  episodes: number;
  episodes_per_cal_month: number;
  episodes_per_obs_month: number;
  episodes_with_98pct_hour: number;
  share_episodes_with_98pct_hour: number;
  episodes_with_95pct_hour: number;
  share_episodes_with_95pct_hour: number;
  alarm_hours_98pct: number;
  alarm_hours_in_episodes: number;
  share_hours_98pct: number;
  episodes_by_month: Record<string, number>;
}

export interface HoldoutFailureMeta {
  id: string;
  sourceNr: string;
  label: string;
  inScope: boolean;
  startH: number;
  endH: number;
  start: string;
  end: string;
  note: string;
  meanDutyPct: number | null;
}

export interface HoldoutModelSummary {
  label: string;
  threshold: number | null;
  persistence: number;
  airLeakDetected: number;
  airLeakTotal: number;
  airLeakDuring: number;
  faEpisodes: number;
  faHours: number;
  faPerObsWeek: number;
  faPerCalWeek: number;
  faHoursPerObsWeek: number;
  healthyAlarmShare: number;
  supervisor: SupervisorSummary;
  failures: {
    id: string;
    detected: boolean;
    early: boolean;
    during: boolean;
    leadHours: number | null;
  }[];
}

export interface DevFailureMeta {
  id: string;
  sourceNr: string;
  startH: number;
  endH: number;
  start: string;
  end: string;
  note: string;
  meanDutyPct: number | null;
}

export interface DevModelSummary {
  threshold: number | null;
  detected: number;
  detectedDuring: number;
  total: number;
  faEpisodes: number;
  faHours: number;
  faPerObsWeek: number;
  faPerCalWeek: number;
  faHoursPerObsWeek: number;
  healthyAlarmShare: number;
  failures: {
    id: string;
    detected: boolean;
    early: boolean;
    during: boolean;
    leadHours: number | null;
  }[];
}

export interface AirLeakData {
  source: {
    name: string;
    url: string;
    doi: string;
    license: string;
    licenseUrl: string;
    authors: string;
    rows: number;
    nominalStepS: number;
    sha256: string;
  };
  protocol: {
    trainLabel: string;
    testStart: string;
    hours: number;
    validHours: number;
    persistenceHours: number;
    preFaultH: number;
    postFaultH: number;
    febMedianDutyPct: number;
    febP99DutyPct: number;
    loadThresholdA: number;
    offThresholdA: number;
    lockedThresholds: {
      dutyPct: number;
      power: number;
      pressure: number;
      iso: number;
      deltaPp: number;
    };
    sliderMax: {
      power: number;
      dutyPct: number;
      pressure: number;
      iso: number;
    };
  };
  foundry: {
    plant: string;
    shift_hours_per_day: number;
    compressor_prod_air_kw: number;
    compressor_unload_kw: number;
    tariff_rs_per_kwh: number;
    production_days_per_year: number;
  };
  failures: DevFailureMeta[];
  models: Record<
    | "always_normal"
    | "fixed_duty"
    | "power_only"
    | "power_pressure"
    | "isolation_forest"
    | "rolling_delta_10pp",
    DevModelSummary
  >;
  devSupervisor: SupervisorSummary;
  devLockedEval: {
    detected: number;
    detectedDuring: number;
    total: number;
    faEpisodes: number;
    faPerObsWeek: number;
    healthyAlarmShare: number;
    failures: {
      id: string;
      detected: boolean;
      early: boolean;
      during: boolean;
      leadHours: number | null;
    }[];
  };
  monthly: {
    month: string;
    hours_total: number;
    hours_valid: number;
    duty_median_pct: number | null;
    duty_p95_pct: number | null;
  }[];
  series: {
    scale: { duty: number; power: number; delta: number; iso: number };
    duty: (number | null)[];
    power: (number | null)[];
    delta: (number | null)[];
    iso: (number | null)[];
  };
  holdout: {
    applicable: boolean;
    source: {
      name: string;
      url: string;
      doi: string;
      paper_doi: string;
      license: string;
      license_url: string;
      authors: string;
      file: string;
      bytes: number;
      md5: string;
      sha256: string;
      rows: number;
      start: string;
      end: string;
      nominal_step_s: number | null;
      gaps_over_60s: number;
      gaps_over_3600s: number;
    };
    lockTimestampUtc: string;
    ruleSha256: string;
    rule: {
      plain_sentence: string;
      window_days: number;
      min_valid_hours: number;
      delta_pp: number;
      persistence_hours: number;
    };
    evalStart: string;
    hours: number;
    validHours: number;
    persistenceHours: number;
    preFaultH: number;
    postFaultH: number;
    calMedianDutyPct: number | null;
    calP99DutyPct: number | null;
    healthyEvalMedianDutyPct: number | null;
    loadThresholdA: number;
    offThresholdA: number;
    failures: HoldoutFailureMeta[];
    models: Record<
      | "locked_rolling"
      | "rolling_10pp_2h"
      | "fixed_duty"
      | "power_only_old"
      | "always_normal",
      HoldoutModelSummary
    >;
    monthly: {
      month: string;
      hours_total: number;
      hours_valid: number;
      duty_median_pct: number | null;
      duty_p95_pct: number | null;
    }[];
    series: {
      scale: { duty: number; delta: number };
      duty: (number | null)[];
      delta: (number | null)[];
    };
  };
}

export interface FailureEval {
  id: string;
  detected: boolean;
  detectedEarly: boolean;
  detectedDuring: boolean;
  firstAlarmH: number | null;
  leadHours: number | null;
  alarmHours: number;
}

export interface LiveEvalResult {
  alarms: boolean[];
  detectedCount: number;
  detectedDuringCount: number;
  failureCount: number;
  failures: FailureEval[];
  healthyValidHours: number;
  healthyObservedWeeks: number;
  healthyCalendarWeeks: number;
  falseAlarmEpisodes: number;
  falseAlarmHours: number;
  faPerObsWeek: number;
  faPerCalWeek: number;
  faPerCalMonth: number;
  faHoursPerObsWeek: number;
  healthyAlarmShare: number;
  alarmHoursTotal: number;
  epWith98Pct: number;
}

export interface DailyPlotRow {
  day: string;
  dayIndex: number;
  meanDuty: number | null;
  maxDuty: number | null;
  alarmDuty: number | null;
  alarmCount: number;
  validHours: number;
}

function unscale(arr: (number | null)[], scale: number): (number | null)[] {
  return arr.map((v) => (v == null ? null : v / scale));
}

export function evaluateSeries(
  scores: (number | null)[],
  dutyPct: (number | null)[],
  failuresMeta: { id: string; startH: number; endH: number }[],
  threshold: number,
  persistence: number,
  preH: number,
  postH: number,
): LiveEvalResult {
  const n = scores.length;
  const valid = scores.map((v) => v != null && Number.isFinite(v));
  const alarms = new Array<boolean>(n).fill(false);
  let run = 0;
  for (let i = 0; i < n; i++) {
    const v = scores[i];
    if (v != null && Number.isFinite(v) && v > threshold) {
      run += 1;
      if (run >= persistence) alarms[i] = true;
    } else {
      run = 0;
    }
  }

  const inAnyBuffer = new Array<boolean>(n).fill(false);
  const failures: FailureEval[] = failuresMeta.map((f) => {
    const preStart = f.startH - preH;
    const postEnd = f.endH + postH;
    let firstAlarmH: number | null = null;
    let detectedEarly = false;
    let detectedDuring = false;
    let alarmHours = 0;
    for (let i = 0; i < n; i++) {
      if (i >= preStart && i <= postEnd) inAnyBuffer[i] = true;
      if (i >= preStart && i <= f.endH && alarms[i]) {
        alarmHours += 1;
        if (firstAlarmH == null) firstAlarmH = i;
        if (i < f.startH) detectedEarly = true;
        if (i >= f.startH && i <= f.endH) detectedDuring = true;
      }
    }
    return {
      id: f.id,
      detected: firstAlarmH != null,
      detectedEarly,
      detectedDuring,
      firstAlarmH,
      leadHours:
        firstAlarmH == null ? null : Math.round((f.startH - firstAlarmH) * 100) / 100,
      alarmHours,
    };
  });

  // Match air_health._count_episodes and summarize_supervisor_alarms exactly.
  let healthyValidHours = 0;
  let healthyCalendarHours = 0;
  let falseAlarmHours = 0;
  let falseAlarmEpisodes = 0;
  let epWith98Pct = 0;
  let active = false;
  let epLast = -1;
  let quietValid = 0;
  let curHas98 = false;

  const closeEp = () => {
    falseAlarmEpisodes += 1;
    if (curHas98) epWith98Pct += 1;
    active = false;
    quietValid = 0;
    curHas98 = false;
  };

  for (let i = 0; i < n; i++) {
    if (inAnyBuffer[i]) continue;
    healthyCalendarHours += 1;
    if (valid[i]) healthyValidHours += 1;
    if (valid[i] && alarms[i]) falseAlarmHours += 1;

    if (active && epLast >= 0 && i - epLast > 6) closeEp();
    if (alarms[i]) {
      active = true;
      epLast = i;
      quietValid = 0;
      const d = dutyPct[i];
      if (d != null && d >= 98) curHas98 = true;
    } else if (active && valid[i]) {
      quietValid += 1;
      if (quietValid >= 2) closeEp();
    }
  }
  if (active) closeEp();

  const healthyObservedWeeks = healthyValidHours / 168;
  const healthyCalendarWeeks = healthyCalendarHours / 168;
  const healthyCalMonths = healthyCalendarHours / (30.4375 * 24);
  const alarmHoursTotal = alarms.reduce((s, a) => s + (a ? 1 : 0), 0);

  return {
    alarms,
    detectedCount: failures.filter((f) => f.detected).length,
    detectedDuringCount: failures.filter((f) => f.detectedDuring).length,
    failureCount: failures.length,
    failures,
    healthyValidHours,
    healthyObservedWeeks,
    healthyCalendarWeeks,
    falseAlarmEpisodes,
    falseAlarmHours,
    faPerObsWeek: healthyObservedWeeks > 0 ? falseAlarmEpisodes / healthyObservedWeeks : 0,
    faPerCalWeek: healthyCalendarWeeks > 0 ? falseAlarmEpisodes / healthyCalendarWeeks : 0,
    faPerCalMonth: healthyCalMonths > 0 ? falseAlarmEpisodes / healthyCalMonths : 0,
    faHoursPerObsWeek: healthyObservedWeeks > 0 ? falseAlarmHours / healthyObservedWeeks : 0,
    healthyAlarmShare: healthyValidHours > 0 ? falseAlarmHours / healthyValidHours : 0,
    alarmHoursTotal,
    epWith98Pct,
  };
}

export function evaluateHoldout(
  data: AirLeakData,
  detector: HoldoutDetectorKey,
  threshold: number,
  persistence = data.holdout.persistenceHours,
): LiveEvalResult {
  const h = data.holdout;
  const duty = unscale(h.series.duty, h.series.scale.duty);
  const scores = detector === "delta" ? unscale(h.series.delta, h.series.scale.delta) : duty;
  return evaluateSeries(scores, duty, h.failures, threshold, persistence, h.preFaultH, h.postFaultH);
}

export function evaluateDev(
  data: AirLeakData,
  detector: DevDetectorKey,
  threshold: number,
  persistence?: number,
): LiveEvalResult {
  const duty = unscale(data.series.duty, data.series.scale.duty);
  const scores =
    detector === "dutyPct"
      ? duty
      : detector === "delta"
        ? unscale(data.series.delta, data.series.scale.delta)
        : detector === "power"
          ? unscale(data.series.power, data.series.scale.power)
          : unscale(data.series.iso, data.series.scale.iso);
  const pers = persistence ?? (detector === "delta" ? 3 : data.protocol.persistenceHours);
  return evaluateSeries(
    scores,
    duty,
    data.failures,
    threshold,
    pers,
    data.protocol.preFaultH,
    data.protocol.postFaultH,
  );
}

export function buildDailySeriesFromArrays(
  startIso: string,
  dutyRaw: (number | null)[],
  dutyScale: number,
  alarms: boolean[],
): DailyPlotRow[] {
  const startMs = Date.parse(startIso + "Z");
  const n = dutyRaw.length;
  const rows: DailyPlotRow[] = [];
  for (let d = 0; d < Math.ceil(n / 24); d++) {
    const lo = d * 24;
    const hi = Math.min(n, lo + 24);
    let sum = 0;
    let count = 0;
    let max: number | null = null;
    let alarmCount = 0;
    let alarmPeak: number | null = null;
    for (let i = lo; i < hi; i++) {
      const raw = dutyRaw[i];
      if (raw != null) {
        const val = raw / dutyScale;
        sum += val;
        count += 1;
        if (max == null || val > max) max = val;
        if (alarms[i]) {
          alarmCount += 1;
          if (alarmPeak == null || val > alarmPeak) alarmPeak = val;
        }
      }
    }
    const dayIso = new Date(startMs + lo * 3600_000).toISOString().slice(0, 10);
    rows.push({
      day: dayIso,
      dayIndex: d,
      meanDuty: count > 0 ? Math.round((sum / count) * 10) / 10 : null,
      maxDuty: max == null ? null : Math.round(max * 10) / 10,
      alarmDuty: alarmPeak == null ? null : Math.round(alarmPeak * 10) / 10,
      alarmCount,
      validHours: count,
    });
  }
  return rows;
}

export function illustrativeFoundryRsPerYear(
  data: AirLeakData,
  excessDutyPp: number,
  basis: "loaded" | "unload" = "loaded",
): number {
  const d = Math.max(0, excessDutyPp / 100);
  const kw =
    basis === "loaded"
      ? data.foundry.compressor_prod_air_kw
      : Math.max(0, data.foundry.compressor_prod_air_kw - data.foundry.compressor_unload_kw);
  return (
    d *
    data.foundry.shift_hours_per_day *
    kw *
    data.foundry.tariff_rs_per_kwh *
    data.foundry.production_days_per_year
  );
}
