export type DetectorKey = "power" | "dutyPct" | "pressure" | "iso";

export interface AirLeakFailureMeta {
  id: string;
  sourceNr: string;
  startH: number;
  endH: number;
  start: string;
  end: string;
  note: string;
  meanDutyPct: number | null;
}

export interface AirLeakModelSummary {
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
    lockedThresholds: Record<DetectorKey | "deltaPp", number>;
    sliderMax: Record<DetectorKey, number>;
  };
  foundry: {
    plant: string;
    shift_hours_per_day: number;
    compressor_prod_air_kw: number;
    compressor_unload_kw: number;
    tariff_rs_per_kwh: number;
    production_days_per_year: number;
  };
  failures: AirLeakFailureMeta[];
  models: Record<
    | "always_normal"
    | "fixed_duty"
    | "power_only"
    | "power_pressure"
    | "isolation_forest"
    | "rolling_delta_10pp",
    AirLeakModelSummary
  >;
  monthly: {
    month: string;
    hours_total: number;
    hours_valid: number;
    duty_median_pct: number | null;
    duty_p95_pct: number | null;
  }[];
  series: {
    scale: { duty: number; power: number; pressure: number; iso: number };
    duty: (number | null)[];
    power: (number | null)[];
    pressure: (number | null)[];
    iso: (number | null)[];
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
  detector: DetectorKey;
  threshold: number;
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
  faHoursPerObsWeek: number;
  healthyAlarmShare: number;
  alarmHoursTotal: number;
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

export function getScaledScores(data: AirLeakData, detector: DetectorKey): (number | null)[] {
  const scaleKey = detector === "dutyPct" ? "duty" : detector;
  const scale = data.series.scale[scaleKey];
  const raw =
    detector === "dutyPct"
      ? data.series.duty
      : detector === "power"
        ? data.series.power
        : detector === "pressure"
          ? data.series.pressure
          : data.series.iso;
  return raw.map((v) => (v == null ? null : v / scale));
}

export function evaluateAtThreshold(
  data: AirLeakData,
  detector: DetectorKey,
  threshold: number,
): LiveEvalResult {
  const scores = getScaledScores(data, detector);
  const n = scores.length;
  const persistence = data.protocol.persistenceHours;
  const preH = data.protocol.preFaultH;
  const postH = data.protocol.postFaultH;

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
  const failures: FailureEval[] = data.failures.map((f) => {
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

  // Count healthy episodes exactly matching air_health._count_episodes.
  let healthyValidHours = 0;
  let healthyCalendarHours = 0;
  let falseAlarmHours = 0;
  let falseAlarmEpisodes = 0;
  let active = false;
  let epLast = -1;
  let quietValid = 0;

  for (let i = 0; i < n; i++) {
    if (inAnyBuffer[i]) continue;
    healthyCalendarHours += 1;
    if (valid[i]) healthyValidHours += 1;
    if (valid[i] && alarms[i]) falseAlarmHours += 1;

    if (active && epLast >= 0 && i - epLast > 6) {
      falseAlarmEpisodes += 1;
      active = false;
      quietValid = 0;
    }
    if (alarms[i]) {
      active = true;
      epLast = i;
      quietValid = 0;
    } else if (active && valid[i]) {
      quietValid += 1;
      if (quietValid >= 2) {
        falseAlarmEpisodes += 1;
        active = false;
        quietValid = 0;
      }
    }
  }
  if (active) falseAlarmEpisodes += 1;

  const healthyObservedWeeks = healthyValidHours / 168;
  const healthyCalendarWeeks = healthyCalendarHours / 168;
  const alarmHoursTotal = alarms.reduce((s, a) => s + (a ? 1 : 0), 0);

  return {
    detector,
    threshold,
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
    faHoursPerObsWeek: healthyObservedWeeks > 0 ? falseAlarmHours / healthyObservedWeeks : 0,
    healthyAlarmShare: healthyValidHours > 0 ? falseAlarmHours / healthyValidHours : 0,
    alarmHoursTotal,
  };
}

export function buildDailySeries(data: AirLeakData, alarms: boolean[]): DailyPlotRow[] {
  const startMs = Date.parse(data.protocol.testStart + "Z");
  const dutyScale = data.series.scale.duty;
  const n = data.series.duty.length;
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
      const raw = data.series.duty[i];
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
  return d * data.foundry.shift_hours_per_day * kw * data.foundry.tariff_rs_per_kwh * data.foundry.production_days_per_year;
}
