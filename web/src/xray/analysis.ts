import { MIN_DAYS_TO_ANNUALISE, provableKva } from "./csv.ts";
import {
  bandDisplayLabel,
  billableDemandKva,
  classifyBand,
  pfNextTierNote,
  pfPenaltyRs,
  pfPenaltyShare,
  unitRateAtHour,
} from "./tariff.ts";
import {
  fmtHourWindow,
  fmtMonthLabel,
  fmtNum,
  fmtPf,
  fmtRs,
  fmtTsShort,
} from "./format.ts";
import type {
  AuditFinding,
  BandName,
  BandSummary,
  BillInput,
  BillNumberField,
  CdCandidate,
  DataValidationReport,
  DemandBlockRef,
  DiurnalPoint,
  HeatAnalysisSummary,
  HeatDayPoint,
  HeatLogDay,
  LoadBlock,
  MeteringRecommendation,
  MonthlySummary,
  NightAnomaly,
  NightBaseLoadSummary,
  ParsedSurvey,
  PlantCalendar,
  ReconciliationLine,
  TariffConfig,
  XrayAnalysis,
  XrayAnalysisOptions,
} from "./types.ts";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function daysInCalendarMonth(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function isHourInShift(
  hour: number,
  shiftStart: number,
  shiftEnd: number,
): boolean {
  if (shiftStart === shiftEnd) return true;
  if (shiftStart < shiftEnd) return hour >= shiftStart && hour < shiftEnd;
  return hour >= shiftStart || hour < shiftEnd;
}

function computeOlsRegression(
  xs: number[],
  ys: number[],
): { intercept: number; slope: number; rSquared: number | null } | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    num += dx * (ys[i] - my);
    den += dx * dx;
  }
  if (den <= 1e-9) return null;
  const slope = num / den;
  const intercept = my - slope * mx;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i];
    ssTot += (ys[i] - my) ** 2;
    ssRes += (ys[i] - pred) ** 2;
  }
  const rSquared = ssTot > 1e-9 ? Math.max(0, 1 - ssRes / ssTot) : null;
  return { intercept, slope, rSquared };
}

/** Which bill field each reconciliation line reads. */
const LINE_FIELD: Record<string, BillNumberField> = {
  total_kwh: "billedKwh",
  peak_kwh: "peakKwh",
  night_kwh: "nightKwh",
  normal_kwh: "normalKwh",
  billed_kva: "billedKva",
  pf_comp: "pfCompensationRs",
  harmonics: "harmonicsCompensationRs",
  excess_demand: "excessDemandLevyRs",
  e_tax: "electricityTaxRs",
  total_rs: "totalBillRs",
};

function buildReconciliation(
  monthly: MonthlySummary[],
  totalKwh: number,
  bandTotals: BandSummary[],
  bill: BillInput,
  tariff: TariffConfig,
  hasReactive: boolean,
): { lines: ReconciliationLine[]; summary: string } {
  const selectedMonth =
    bill.month !== "all" ? monthly.find((m) => m.month === bill.month) : null;

  const fileKwh = selectedMonth ? selectedMonth.totalKwh : totalKwh;
  const filePeak = selectedMonth
    ? selectedMonth.peakKwh
    : (bandTotals.find((b) => b.band === "peak")?.kwh ?? 0);
  const fileNight = selectedMonth
    ? selectedMonth.nightKwh
    : (bandTotals.find((b) => b.band === "night")?.kwh ?? 0);
  const fileNormal = selectedMonth
    ? selectedMonth.normalKwh + selectedMonth.solarKwh
    : (bandTotals.find((b) => b.band === "normal")?.kwh ?? 0) +
      (bandTotals.find((b) => b.band === "solar")?.kwh ?? 0);
  const fileBillableKva = selectedMonth
    ? selectedMonth.billableKva
    : monthly.reduce<number | null>(
        (acc, m) =>
          m.billableKva == null
            ? acc
            : acc == null
              ? m.billableKva
              : Math.max(acc, m.billableKva),
        null,
      );
  const filePfComp = selectedMonth
    ? selectedMonth.pfPenaltyRs
    : monthly.reduce<number | null>(
        (acc, m) =>
          m.pfPenaltyRs == null
            ? acc
            : acc == null
              ? m.pfPenaltyRs
              : acc + m.pfPenaltyRs,
        null,
      );

  const makeLine = (
    key: string,
    label: string,
    fileValue: number | null,
    billValue: number | null,
    unit: string,
    defaultHint: string,
    mismatchHint: string,
  ): ReconciliationLine => {
    if (billValue == null || !Number.isFinite(billValue)) {
      return {
        key,
        label,
        fileValue,
        billValue: null,
        unit,
        diff: null,
        diffPct: null,
        status: "missing",
        hint: defaultHint,
      };
    }
    if (fileValue == null || !Number.isFinite(fileValue)) {
      return {
        key,
        label,
        fileValue: null,
        billValue,
        unit,
        diff: null,
        diffPct: null,
        status: "missing",
        hint: "File lacks reactive/kVA data for this comparison.",
      };
    }
    const diff = fileValue - billValue;
    const base = Math.abs(billValue);
    const diffPct = base > 1e-6 ? diff / base : Math.abs(diff) < 1 ? 0 : null;
    const absPct = diffPct != null ? Math.abs(diffPct) : Math.abs(diff) < 1 ? 0 : 1;
    const status: ReconciliationLine["status"] =
      base === 0 && Math.abs(diff) < 1
        ? "match"
        : absPct <= 0.01
          ? "match"
          : absPct <= 0.03
            ? "minor"
            : "mismatch";
    return {
      key,
      label,
      fileValue,
      billValue,
      unit,
      diff,
      diffPct,
      status,
      hint: status === "match" ? "Within ±1% tolerance." : mismatchHint,
    };
  };

  const raw: ReconciliationLine[] = [
    makeLine(
      "total_kwh",
      "Total consumption",
      fileKwh,
      bill.billedKwh,
      "kWh",
      "Enter billed kWh from the HT bill to reconcile total consumption.",
      "Check missing load-survey gaps, billing-cycle cutoff dates, or CT ratio mismatch.",
    ),
    makeLine(
      "peak_kwh",
      "Peak band energy",
      filePeak,
      bill.peakKwh,
      "kWh",
      "Enter peak kWh printed on the bill to check ToD alignment.",
      "Check start- vs end-labelled timestamps or meter clock drift vs utility ToD slots.",
    ),
    makeLine(
      "night_kwh",
      "Night band energy",
      fileNight,
      bill.nightKwh,
      "kWh",
      "Enter night kWh printed on the bill to verify rebate band alignment.",
      "Verify night window (22:00–05:00 in T.O. 7 of 2026) and midnight row labeling.",
    ),
    makeLine(
      "normal_kwh",
      "Normal (+ solar) energy",
      fileNormal,
      bill.normalKwh,
      "kWh",
      "Optional: enter normal kWh to complete the band split check.",
      "Verify band boundary hours or custom tariff definitions.",
    ),
    makeLine(
      "billed_kva",
      "Billable demand",
      hasReactive ? fileBillableKva : null,
      bill.billedKva,
      "kVA",
      "Enter billed kVA (max of recorded MD and 90% CD floor).",
      "Check 15-min vs 30-min interval averaging, missing peak blocks, or excess-demand rules.",
    ),
    makeLine(
      "pf_comp",
      "Low-PF compensation",
      hasReactive ? filePfComp : null,
      bill.pfCompensationRs,
      "₹",
      "Enter low-PF compensation line from the bill (₹0 if PF ≥ 0.90).",
      "Confirm which bill lines TNPDCL includes in 'current consumption charges' (§3.1.1.6).",
    ),
  ];

  const lines = raw;
  // Informational bill-only lines (not in load-survey file)
  if (bill.harmonicsCompensationRs != null) {
    lines.push({
      key: "harmonics",
      label: "Harmonics compensation (bill only)",
      fileValue: null,
      billValue: bill.harmonicsCompensationRs,
      unit: "₹",
      diff: null,
      diffPct: null,
      status: bill.harmonicsCompensationRs > 0 ? "mismatch" : "match",
      hint:
        bill.harmonicsCompensationRs > 0
          ? "Load-survey file has no THD. Measure harmonics at the main supply meter against IEEE 519."
          : "₹0 billed. Still verify THD at commissioning for induction furnaces.",
    });
  }
  if (bill.excessDemandLevyRs != null) {
    lines.push({
      key: "excess_demand",
      label: "Excess-demand levy (bill only)",
      fileValue: null,
      billValue: bill.excessDemandLevyRs,
      unit: "₹",
      diff: null,
      diffPct: null,
      status: bill.excessDemandLevyRs > 0 ? "mismatch" : "match",
      hint:
        bill.excessDemandLevyRs > 0
          ? "Excess-demand levy charged; confirm rate and check top peak kVA blocks."
          : "₹0 excess-demand levy billed.",
    });
  }
  if (bill.electricityTaxRs != null) {
    lines.push({
      key: "e_tax",
      label: "Electricity tax (excluded from tariff model)",
      fileValue: null,
      billValue: bill.electricityTaxRs,
      unit: "₹",
      diff: null,
      diffPct: null,
      status: "missing",
      hint: "GoTN electricity tax sits outside T.O. 7 of 2026 rates and is excluded from savings.",
    });
  }
  if (bill.totalBillRs != null && selectedMonth?.totalPreTaxRs != null) {
    const modelTotal =
      selectedMonth.totalPreTaxRs +
      (bill.electricityTaxRs ?? 0) +
      (bill.harmonicsCompensationRs ?? 0) +
      (bill.excessDemandLevyRs ?? 0);
    lines.push(
      makeLine(
        "total_rs",
        "Estimated total bill check",
        modelTotal,
        bill.totalBillRs,
        "₹",
        "Enter total bill ₹ to cross-check pre-tax model + bill-only lines.",
        `Difference may reflect unmodelled items (e.g. DG tax, meter rent, LT quarters, ${tariff.electricityTaxPct > 0 ? "E-Tax adjustment, " : ""}or tariff order updates).`,
      ),
    );
  }

  // A value copied from the file is the file compared with itself: never a match.
  const copied = new Set(bill.copied ?? []);
  let copiedCount = 0;
  for (const l of lines) {
    const field = LINE_FIELD[l.key];
    if (field && copied.has(field) && l.billValue != null) {
      l.status = "copied";
      l.hint = "Copied from the file. Type the bill figure.";
      copiedCount++;
    }
  }
  const compared = lines.filter(
    (l) => l.billValue != null && l.fileValue != null && l.status !== "copied",
  );
  const mismatches = compared.filter((l) => l.status === "mismatch").length;
  const minors = compared.filter((l) => l.status === "minor").length;
  const copiedNote =
    copiedCount > 0
      ? ` ${copiedCount} field(s) copied from the file are not counted.`
      : "";
  const summary =
    compared.length === 0
      ? copiedCount > 0
        ? "These bill fields were filled from the file's own totals to show the layout. They check nothing. Type the figures from your HT bill to compare."
        : "No bill figures entered yet. Add lines from your HT bill to verify the load-survey file against billed totals."
      : mismatches > 0
        ? `${mismatches} line(s) outside ±3% variance (${minors} minor, ${compared.length - mismatches - minors} matched). Flag unexplained differences with the utility.`
        : minors > 0
          ? `All entered lines within ±3% (${minors} minor variance, ${compared.length - minors} matched within ±1%).`
          : `All ${compared.length} compared bill line(s) match within ±1%.`;

  return { lines, summary: compared.length > 0 ? summary + copiedNote : summary };
}

function buildHeatAnalysis(
  blocks: LoadBlock[],
  heatLog: HeatLogDay[] | null,
  calendar: PlantCalendar,
): HeatAnalysisSummary | null {
  if (!heatLog || heatLog.length === 0) return null;
  const yieldFrac =
    calendar.castingYield > 0 && calendar.castingYield <= 1
      ? calendar.castingYield
      : 0.65;

  const dailyKwh = new Map<string, number>();
  for (const b of blocks) {
    dailyKwh.set(b.day, (dailyKwh.get(b.day) ?? 0) + b.kwh);
  }

  const rawPoints: HeatDayPoint[] = [];
  for (const h of heatLog) {
    const kwh = dailyKwh.get(h.day);
    if (kwh == null || kwh <= 0 || h.heats <= 0 || h.liquidTonnes <= 0) continue;
    const goodTonnes = h.liquidTonnes * yieldFrac;
    rawPoints.push({
      day: h.day,
      kwh,
      heats: h.heats,
      liquidTonnes: h.liquidTonnes,
      goodTonnes,
      kwhPerHeat: kwh / h.heats,
      kwhPerTLiquid: kwh / h.liquidTonnes,
      kwhPerTGood: kwh / goodTonnes,
      predictedKwh: null,
      residualPct: null,
      isOutlier: false,
      note: h.note,
    });
  }

  if (rawPoints.length === 0) return null;

  const reg = computeOlsRegression(
    rawPoints.map((p) => p.liquidTonnes),
    rawPoints.map((p) => p.kwh),
  );

  const secValues = rawPoints.map((p) => p.kwhPerTGood);
  const avgSec = mean(secValues) ?? 0;
  const stdSec = Math.sqrt(
    secValues.reduce((s, v) => s + (v - avgSec) ** 2, 0) / secValues.length,
  );
  const cvPct = avgSec > 0 ? (stdSec / avgSec) * 100 : null;

  let totalKwh = 0;
  let totalHeats = 0;
  let totalLiquid = 0;
  let totalGood = 0;
  let outlierDays = 0;

  const points = rawPoints
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((p) => {
      totalKwh += p.kwh;
      totalHeats += p.heats;
      totalLiquid += p.liquidTonnes;
      totalGood += p.goodTonnes;
      const predictedKwh = reg
        ? reg.intercept + reg.slope * p.liquidTonnes
        : null;
      const residualPct =
        predictedKwh != null && predictedKwh > 1
          ? ((p.kwh - predictedKwh) / predictedKwh) * 100
          : null;
      const isOutlier =
        residualPct != null
          ? Math.abs(residualPct) >= 8
          : stdSec > 0 && Math.abs(p.kwhPerTGood - avgSec) > 1.8 * stdSec;
      if (isOutlier) outlierDays++;
      return {
        ...p,
        predictedKwh,
        residualPct,
        isOutlier,
      };
    });

  const meanDailyKwh = totalKwh / points.length;
  const nonScalingSharePct =
    reg && meanDailyKwh > 0 && reg.intercept > 0
      ? Math.min(100, (reg.intercept / meanDailyKwh) * 100)
      : null;

  return {
    matchedDays: points.length,
    totalHeats,
    totalLiquidTonnes: totalLiquid,
    totalGoodTonnes: totalGood,
    siteKwhPerHeat: totalHeats > 0 ? totalKwh / totalHeats : null,
    siteKwhPerTLiquid: totalLiquid > 0 ? totalKwh / totalLiquid : null,
    siteKwhPerTGood: totalGood > 0 ? totalKwh / totalGood : null,
    minKwhPerTGood: Math.min(...secValues),
    maxKwhPerTGood: Math.max(...secValues),
    cvPct,
    interceptKwhPerDay: reg?.intercept ?? null,
    slopeKwhPerTLiquid: reg?.slope ?? null,
    rSquared: reg?.rSquared ?? null,
    nonScalingSharePct,
    yieldPct: yieldFrac * 100,
    outlierDays,
    points,
  };
}

function buildNightBaseLoad(
  blocks: LoadBlock[],
  calendar: PlantCalendar,
  tariff: TariffConfig,
  intervalMin: 15 | 30,
): NightBaseLoadSummary {
  const holidaySet = new Set(calendar.holidays);
  const offDaySet = new Set(calendar.weeklyOffDays);
  const blockHours = intervalMin / 60;

  // Overnight window: 00:00 to 05:00 (and off-shift blocks outside calendar shift)
  const nightKws: number[] = [];
  const offShiftKws: number[] = [];
  const sundayKws: number[] = [];
  const nightByDay = new Map<string, LoadBlock[]>();
  const offShiftNightRates: number[] = [];

  for (const b of blocks) {
    const isOffDay = offDaySet.has(b.dayOfWeek) || holidaySet.has(b.day);
    const inShift = isHourInShift(
      b.hour,
      calendar.shiftStartHour,
      calendar.shiftEndHour,
    );
    if (isOffDay) {
      sundayKws.push(b.kw);
    }
    if (!inShift) {
      offShiftKws.push(b.kw);
      offShiftNightRates.push(unitRateAtHour(b.hour, tariff));
    }
    // Core overnight diagnostic window [00:00, 05:00) or non-shift before shiftStart
    const isOvernight = b.hour < Math.min(calendar.shiftStartHour, 6) && !inShift;
    if (isOvernight) {
      nightKws.push(b.kw);
      const arr = nightByDay.get(b.day) ?? [];
      arr.push(b);
      nightByDay.set(b.day, arr);
    }
  }

  const baselineNightMedianKw = median(nightKws);
  const baselineNightMeanKw = mean(nightKws);
  const offShiftMedianKw = median(offShiftKws);
  const sundayMedianKw = median(sundayKws);

  // Detect anomalous nights (median kW well above the plant's normal night median)
  const anomalies: NightAnomaly[] = [];
  if (baselineNightMedianKw != null) {
    for (const [day, dBlocks] of nightByDay.entries()) {
      const med = median(dBlocks.map((b) => b.kw));
      if (med == null) continue;
      const deltaKw = med - baselineNightMedianKw;
      const factor =
        baselineNightMedianKw > 0.5 ? med / baselineNightMedianKw : Infinity;
      if (
        deltaKw >= calendar.nightAnomalyMinDeltaKw &&
        factor >= calendar.nightAnomalyFactor
      ) {
        // Excess energy and estimated cost priced at actual block ToD rates
        let excessKwh = 0;
        let estCostRs = 0;
        for (const b of dBlocks) {
          const exKw = Math.max(0, b.kw - baselineNightMedianKw);
          const exKwh = exKw * blockHours;
          excessKwh += exKwh;
          estCostRs += exKwh * unitRateAtHour(b.hour, tariff);
        }
        const startH = dBlocks[0].hour;
        const endH = Math.min(24, dBlocks[dBlocks.length - 1].hour + blockHours);
        anomalies.push({
          day,
          medianKw: med,
          baselineMedianKw: baselineNightMedianKw,
          excessKw: deltaKw,
          excessKwh,
          estCostRs,
          blocks: dBlocks.length,
          windowLabel: fmtHourWindow(startH, endH),
        });
      }
    }
  }
  anomalies.sort((a, b) => b.excessKwh - a.excessKwh);

  // Annualised non-production base load (heuristic!)
  const offShiftHoursPerDay = Math.max(
    0,
    24 -
      (calendar.shiftEndHour >= calendar.shiftStartHour
        ? calendar.shiftEndHour - calendar.shiftStartHour
        : 24 - calendar.shiftStartHour + calendar.shiftEndHour),
  );
  const offDaysPerYear = Math.round(
    (calendar.weeklyOffDays.length / 7) * 365 + calendar.holidays.length,
  );
  const workDaysPerYear = Math.max(0, 365 - offDaysPerYear);
  const annualisedHoursPerYear =
    workDaysPerYear * offShiftHoursPerDay + offDaysPerYear * 24;

  const avgOffRate = mean(offShiftNightRates) ?? tariff.energyRateRsPerUnit;
  const typicalBaseKw = offShiftMedianKw ?? baselineNightMedianKw;
  const estimatedAnnualBaseloadKwh =
    typicalBaseKw != null ? typicalBaseKw * annualisedHoursPerYear : null;
  const estimatedAnnualBaseloadRs =
    estimatedAnnualBaseloadKwh != null
      ? estimatedAnnualBaseloadKwh * avgOffRate
      : null;

  // Hourly diurnal profile (24 bins) comparing typical weekday, Sunday, and worst anomaly day
  const anomalyDay = anomalies[0]?.day ?? null;
  const diurnal: DiurnalPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const wd: number[] = [];
    const su: number[] = [];
    const an: number[] = [];
    for (const b of blocks) {
      if (Math.floor(b.hour) !== h) continue;
      if (anomalyDay && b.day === anomalyDay) an.push(b.kw);
      if (offDaySet.has(b.dayOfWeek) || holidaySet.has(b.day)) su.push(b.kw);
      else wd.push(b.kw);
    }
    diurnal.push({
      slotLabel: `${String(h).padStart(2, "0")}:00`,
      hour: h,
      weekdayKw: median(wd),
      sundayKw: median(su),
      anomalyKw: an.length > 0 ? mean(an) : null,
      band: classifyBand(h + 0.25, tariff).band,
    });
  }

  return {
    baselineNightMedianKw,
    baselineNightMeanKw,
    offShiftMedianKw,
    sundayMedianKw,
    estimatedAnnualBaseloadKwh,
    estimatedAnnualBaseloadRs,
    annualisedHoursPerYear,
    nightBlocksAnalyzed: nightKws.length,
    sundayBlocksAnalyzed: sundayKws.length,
    anomalies,
    diurnal,
    methodNote:
      "Median kW during non-production blocks from the plant calendar. Heuristic only: the incomer file cannot identify which machine draws the base load.",
  };
}

const MIN_COMPLETE_MONTHS_FOR_CD = 3;
export const MIN_CD_HEADROOM_FACTOR = 1.1;

function fmtProvableKva(val: number): string {
  return Math.abs(val - Math.round(val)) < 0.05
    ? fmtNum(Math.round(val), 0)
    : fmtNum(val, 1);
}

function buildCdCandidates(
  monthly: MonthlySummary[],
  blocks: LoadBlock[],
  validation: DataValidationReport,
  highestProvableKva: number,
  calendar: PlantCalendar,
  tariff: TariffConfig,
  assumptionsConfirmed: boolean,
): {
  candidates: CdCandidate[];
  recommended: CdCandidate | null;
  blockedReason: string | null;
} {
  const provableStr = fmtProvableKva(highestProvableKva);

  if (validation.intervalMin !== tariff.mdIntervalMin) {
    return {
      candidates: [],
      recommended: null,
      blockedReason: `Contract-demand reduction is withheld because ${validation.intervalMin}-minute meter blocks cannot verify ${tariff.mdIntervalMin}-minute billing demand (§3.1.1.8), and at least one interval needs ${provableStr} kVA or more.`,
    };
  }

  if (!validation.hasReactiveData) {
    return {
      candidates: [],
      recommended: null,
      blockedReason: `Contract-demand reduction is withheld because apparent power (kVAh or kvarh) is missing across the file, and at least one interval needs ${provableStr} kVA or more.`,
    };
  }

  const withMd = monthly.filter((m) => m.maxKva != null);
  const kvaCompleteMonths = monthly.filter((m) => m.isKvaComplete);

  if (withMd.length === 0) {
    const detail =
      validation.kvahAnomalyCount > 0
        ? `${validation.missingReactiveBlocks} interval(s) lack valid apparent power (${validation.kvahAnomalyCount} with impossible kVAh < kWh)`
        : `${validation.missingReactiveBlocks} interval(s) lack apparent power (kVAh/kvarh)`;
    return {
      candidates: [],
      recommended: null,
      blockedReason: `Contract-demand reduction is withheld because ${detail} across every observed month, and at least one interval needs ${provableStr} kVA or more.`,
    };
  }

  const currentCd = calendar.contractDemandKva;
  const currentFloor = currentCd * tariff.demandFloorShare;
  // Active kW is a physical lower bound on kVA whenever apparent power is missing/invalid.
  const peakMdAll = highestProvableKva;
  const peakMdComplete =
    kvaCompleteMonths.length > 0
      ? Math.max(...kvaCompleteMonths.map((m) => m.maxKva ?? m.minDemandKva))
      : peakMdAll;
  const minSafeCdKva = peakMdAll * MIN_CD_HEADROOM_FACTOR;

  // Generate sensible candidate CD steps (50 kVA grid) below current CD
  const step = currentCd >= 500 ? 50 : 25;
  const roundedBase = Math.floor(currentCd / step) * step;
  const seen = new Set<number>();
  const levels: number[] = [];
  for (let cd = roundedBase; cd >= Math.max(step, currentCd * 0.65); cd -= step) {
    if (cd < currentCd - 1 && !seen.has(cd)) {
      seen.add(cd);
      levels.push(cd);
    }
    if (levels.length >= 6) break;
  }

  const completeMonthSet = new Set(kvaCompleteMonths.map((m) => m.month));

  const candidates: CdCandidate[] = levels.map((candCd) => {
    const candFloor = candCd * tariff.demandFloorShare;
    const billableAll = Math.max(peakMdAll, candFloor);
    const billableComplete = Math.max(peakMdComplete, candFloor);
    const annualSavingRs = Math.max(
      0,
      (currentFloor - billableAll) * tariff.demandRateRsPerKvaMonth * 12,
    );
    const annualSavingCompleteMonthsRs = Math.max(
      0,
      (currentFloor - billableComplete) * tariff.demandRateRsPerKvaMonth * 12,
    );

    const exceedAllBlocks = blocks.filter((b) => provableKva(b) > candCd);
    const exceedCompleteBlocks = exceedAllBlocks.filter((b) =>
      completeMonthSet.has(b.month),
    );
    const exceedDaysAll = new Set(exceedAllBlocks.map((b) => b.day)).size;
    const hasHeadroom = peakMdAll > 0 && candCd >= minSafeCdKva - 1e-9;
    const headroomPct =
      peakMdAll > 0 ? ((candCd - peakMdAll) / peakMdAll) * 100 : null;

    let note = "";
    if (exceedAllBlocks.length > 0) {
      if (exceedCompleteBlocks.length === 0) {
        note = `${exceedAllBlocks.length} block(s) in incomplete month(s) would exceed ${fmtNum(candCd)} kVA.`;
      } else {
        note = `${exceedAllBlocks.length} block(s) across ${exceedDaysAll} day(s) would exceed ${fmtNum(candCd)} kVA (excess-demand levy risk).`;
      }
    } else if (!hasHeadroom) {
      note = `Only ${fmtNum(headroomPct, 1)}% headroom above highest provable load (${fmtNum(peakMdAll, 1)} kVA); requires ≥10% headroom.`;
    } else if (kvaCompleteMonths.length < MIN_COMPLETE_MONTHS_FOR_CD) {
      note = `${fmtNum(headroomPct, 1)}% headroom above peak, but only ${kvaCompleteMonths.length} complete month(s) have full aligned apparent power (need ≥${MIN_COMPLETE_MONTHS_FOR_CD}).`;
    } else if (!assumptionsConfirmed) {
      note = `${fmtNum(headroomPct, 1)}% headroom above peak; confirm site contract demand before recommending reduction.`;
    } else {
      note = `No observed block exceeded this candidate CD (${fmtNum(headroomPct, 1)}% headroom above ${fmtNum(peakMdAll, 1)} kVA peak across ${kvaCompleteMonths.length} complete months).`;
    }

    return {
      candidateCdKva: candCd,
      candidateFloorKva: candFloor,
      annualSavingRs,
      annualSavingCompleteMonthsRs,
      peakMdAllKva: peakMdAll,
      peakMdCompleteKva: peakMdComplete,
      exceedBlocksAll: exceedAllBlocks.length,
      exceedBlocksComplete: exceedCompleteBlocks.length,
      exceedDaysAll,
      note,
      isRecommended: false,
    };
  });

  let blockedReason: string | null = null;
  if (!assumptionsConfirmed) {
    blockedReason = `Contract-demand reduction is withheld until site contract demand, shifts, and tariff assumptions are explicitly confirmed (at least one interval needs ${provableStr} kVA or more).`;
  } else if (kvaCompleteMonths.length < MIN_COMPLETE_MONTHS_FOR_CD) {
    if (validation.unalignedBlockCount > 0) {
      blockedReason = `Contract-demand reduction is withheld because ${validation.unalignedBlockCount} timestamp(s) are not aligned to the ${tariff.mdIntervalMin}-minute billing interval, leaving ${kvaCompleteMonths.length} of ${MIN_COMPLETE_MONTHS_FOR_CD} required complete months, and at least one interval needs ${provableStr} kVA or more.`;
    } else if (validation.conflictCount > 0) {
      blockedReason = `Contract-demand reduction is withheld because ${validation.conflictCount} ${validation.conflictCount === 1 ? "time has" : "times have"} two different meter readings, leaving ${kvaCompleteMonths.length} of ${MIN_COMPLETE_MONTHS_FOR_CD} required complete months, and at least one interval needs ${provableStr} kVA or more.`;
    } else if (validation.missingReactiveBlocks > 0) {
      const anomalyText =
        validation.kvahAnomalyCount > 0
          ? ` (${validation.kvahAnomalyCount} with impossible kVAh < kWh)`
          : "";
      blockedReason = `Contract-demand reduction is withheld because ${validation.missingReactiveBlocks} interval(s) lack valid apparent power${anomalyText}, leaving ${kvaCompleteMonths.length} of ${MIN_COMPLETE_MONTHS_FOR_CD} required complete months, and at least one interval needs ${provableStr} kVA or more.`;
    } else {
      blockedReason = `Contract-demand reduction is withheld because only ${kvaCompleteMonths.length} of ${MIN_COMPLETE_MONTHS_FOR_CD} required complete ${tariff.mdIntervalMin}-minute months have every billing interval with valid apparent power, and at least one interval needs ${provableStr} kVA or more.`;
    }
  }

  // Require explicit confirmation, >=3 fully aligned months with valid apparent power
  // on every billing interval, zero observed exceedances (using kW as lower bound),
  // and at least 10% headroom above the highest provable load.
  const viable =
    assumptionsConfirmed &&
    kvaCompleteMonths.length >= MIN_COMPLETE_MONTHS_FOR_CD &&
    peakMdAll > 0
      ? candidates.filter(
          (c) =>
            c.exceedBlocksAll === 0 &&
            c.candidateCdKva >= minSafeCdKva - 1e-9 &&
            c.annualSavingCompleteMonthsRs > 0,
        )
      : [];

  let recommended: CdCandidate | null = null;
  if (viable.length > 0) {
    recommended = [...viable].sort((a, b) => {
      const diff =
        b.annualSavingCompleteMonthsRs - a.annualSavingCompleteMonthsRs;
      if (Math.abs(diff) > 10000) return diff;
      return (
        a.exceedBlocksAll - b.exceedBlocksAll ||
        b.candidateCdKva - a.candidateCdKva
      );
    })[0];
    recommended.isRecommended = true;
  } else if (!blockedReason) {
    blockedReason =
      peakMdAll > 0
        ? `Contract-demand reduction is withheld because no candidate below ${fmtNum(currentCd)} kVA retains at least 10% headroom above the highest provable load (at least one interval needs ${provableStr} kVA or more; minimum safe CD ${fmtNum(minSafeCdKva, 0)} kVA).`
        : "Contract-demand reduction is withheld because no positive load was recorded to evaluate demand.";
  }

  return { candidates, recommended, blockedReason };
}

function buildMeteringDecision(
  nightBaseLoad: NightBaseLoadSummary,
  heatAnalysis: HeatAnalysisSummary | null,
  monthly: MonthlySummary[],
  peakShare: number,
  bill: BillInput,
): MeteringRecommendation {
  const triggers: string[] = [];
  const hasNightAnomaly = nightBaseLoad.anomalies.length > 0;
  const highNightBase =
    (nightBaseLoad.baselineNightMedianKw ?? 0) >= 20 ||
    (nightBaseLoad.sundayMedianKw ?? 0) >= 35;
  const wideSecSpread =
    heatAnalysis != null &&
    ((heatAnalysis.cvPct ?? 0) >= 5 ||
      (heatAnalysis.maxKwhPerTGood != null &&
        heatAnalysis.minKwhPerTGood != null &&
        heatAnalysis.minKwhPerTGood > 0 &&
        heatAnalysis.maxKwhPerTGood / heatAnalysis.minKwhPerTGood >= 1.12));
  const pfNearBoundary = monthly.some(
    (m) => m.billingPf != null && m.billingPf < 0.93,
  );
  const harmonicsBilled = (bill.harmonicsCompensationRs ?? 0) > 0;
  const highPeak = peakShare >= 0.35;

  if (hasNightAnomaly) {
    triggers.push(
      `Unexplained night anomaly (${nightBaseLoad.anomalies.length} night(s), max ${fmtNum(nightBaseLoad.anomalies[0].medianKw, 0)} kW vs ${fmtNum(nightBaseLoad.anomalies[0].baselineMedianKw, 0)} kW baseline)`,
    );
  } else if (highNightBase) {
    triggers.push(
      `High off-shift/Sunday base load (${fmtNum(nightBaseLoad.offShiftMedianKw ?? nightBaseLoad.sundayMedianKw, 0)} kW median)`,
    );
  }
  if (wideSecSpread && heatAnalysis) {
    triggers.push(
      `Wide daily energy-per-tonne spread (${fmtNum(heatAnalysis.minKwhPerTGood, 0)}–${fmtNum(heatAnalysis.maxKwhPerTGood, 0)} kWh/t good)`,
    );
  }
  if (pfNearBoundary) {
    triggers.push("Monthly PF below 0.93 (near compensation tier boundary)");
  }
  if (harmonicsBilled) {
    triggers.push("Harmonics compensation line present on HT bill");
  }
  if (highPeak) {
    triggers.push(
      `High peak-hour share (${fmtNum(peakShare * 100, 1)}% of total kWh)`,
    );
  }

  let firstStep = "Stop here: keep the report and the data";
  let decision: MeteringRecommendation["decision"] = "stop";
  let label = "Stop — no immediate sub-metering justified";
  let costRangeLabel = "₹0 additional hardware";
  const rationale: string[] = [];

  if (hasNightAnomaly || highNightBase) {
    decision = "full_kit";
    firstStep = hasNightAnomaly && !highNightBase
      ? "Investigate first: walk the plant at night"
      : "Investigate first: list what runs off-shift";
    label = "Full kit: meters on the main supply, the furnace and each feeder";
    costRangeLabel = "About ₹6.2–7.9 lakh installed at MRP (planning figure ₹7.0 lakh)";
    rationale.push(
      "Look for compressors, cooling pumps, lights or heaters left on. Buy metering only if the load repeats and the walk does not explain it: the HT tariff meter cannot trace it to a machine, and sensors on the compressor, cooling, sand plant and other feeders, with the furnace and main supply meters, can.",
    );
  } else if (wideSecSpread || pfNearBoundary || harmonicsBilled || highPeak) {
    decision = "starter_kit";
    firstStep = "Starter kit on the furnace and the incomer";
    label = "Starter kit: meters on the main supply and the furnace";
    costRangeLabel = "About ₹2.7–3.7 lakh installed at MRP (planning figure ₹3.0 lakh)";
    rationale.push(
      "Measures each heat's energy and holding time on the furnace, and power factor and harmonics on the main supply, before sizing capacitor banks, filters or feeder repairs.",
    );
  } else {
    rationale.push(
      "No major unexplained night load, PF boundary risk, or wide daily SEC spread appeared in the uploaded window. Keep the report and re-check with 12 months of bills or a longer heat log.",
    );
  }

  const limitations = [
    "Cannot identify which machine (compressor, cooling pump, lighting, heater) draws the overnight/Sunday base load.",
    "Cannot measure furnace holding duration or heat-level SEC — 15/30-min blocks average holds with auxiliary loads.",
    "Cannot verify coil-cooling after-run duration (never stop coil cooling without OEM written confirmation).",
    "Cannot attribute a 15-min demand spike to an individual feeder.",
    "Cannot measure harmonic distortion (THD) required to size detuned APFC or active harmonic filters under IEEE 519.",
  ];

  return { decision, firstStep, label, costRangeLabel, rationale, triggers, limitations };
}

export function analyseEnergyXray(
  survey: ParsedSurvey,
  tariff: TariffConfig,
  calendar: PlantCalendar,
  bill: BillInput,
  heatLog: HeatLogDay[] | null,
  options: XrayAnalysisOptions = {},
): XrayAnalysis {
  const { blocks, validation, provenance } = survey;
  const intervalMin = validation.intervalMin;
  const blockHours = intervalMin / 60;
  const stepMs = intervalMin * 60000;
  const expectedPerDay = 1440 / intervalMin;

  // Overall band accumulators
  const bandMap = new Map<BandName, BandSummary>();
  const ensureBand = (band: BandName, mult: number): BandSummary => {
    let entry = bandMap.get(band);
    if (!entry) {
      entry = {
        band,
        label: bandDisplayLabel(band),
        multiplier: mult,
        rateRsPerUnit: tariff.energyRateRsPerUnit * mult,
        kwh: 0,
        kvah: 0,
        billedUnits: 0,
        kwhShare: 0,
        costRs: 0,
        deltaVsNormalRs: 0,
        blockCount: 0,
      };
      bandMap.set(band, entry);
    }
    return entry;
  };

  // Monthly accumulators
  interface MonthAcc {
    blocks: LoadBlock[];
    kwh: number;
    kvah: number;
    hasKvah: boolean;
    validKvaBlocks: number;
    missingKvaBlocks: number;
    invalidKvahBlocks: number;
    unalignedBlocks: number;
    pfCoveredBlocks: number;
    pfCoveredKwh: number;
    pfCoveredKvah: number;
    pfCoveredEnergyCostRs: number;
    peakKwh: number;
    nightKwh: number;
    normalKwh: number;
    solarKwh: number;
    energyCostRs: number;
    peakPremiumRs: number;
    nightRebateRs: number;
    maxKw: number;
    maxKwTs: string;
    maxMeasuredKva: number | null;
    maxMeasuredKvaTs: string | null;
    minDemandKva: number;
    exceedCdBlocks: number;
    pfWeightedSum: number;
    pfWeightedKwh: number;
    minBlockPf: number | null;
    lowPfBlocks: number;
  }
  const monthAccMap = new Map<string, MonthAcc>();

  let totalKwh = 0;
  let totalKvahSum = 0;
  let totalPfCoveredKwh = 0;
  let totalPfCoveredKvah = 0;
  let totalPfCoveredBlocks = 0;
  let hasAnyKvah = false;
  let totalEnergyCostRs = 0;
  let peakPremiumRs = 0;
  let nightRebateRs = 0;
  let highestProvableKva = 0;
  let blocksAbove90PctCd = 0;
  let blocksAbove95PctCd = 0;
  let blocksAbove100PctCd = 0;

  const cd = calendar.contractDemandKva;

  for (const b of blocks) {
    const cls = classifyBand(b.hour, tariff);
    const rate = tariff.energyRateRsPerUnit * cls.multiplier;
    const billed =
      tariff.billingUnit === "kVAh" && b.kvah != null ? b.kvah : b.kwh;
    const cost = billed * rate;
    const normalCost = billed * tariff.energyRateRsPerUnit;
    const delta = cost - normalCost;
    const leastKva = provableKva(b);
    const isBlockAligned = b.tsMs % stepMs === 0;

    if (leastKva > highestProvableKva) {
      highestProvableKva = leastKva;
    }

    const bandEntry = ensureBand(cls.band, cls.multiplier);
    bandEntry.kwh += b.kwh;
    if (b.kvah != null) {
      bandEntry.kvah += b.kvah;
    }
    bandEntry.billedUnits += billed;
    bandEntry.costRs += cost;
    bandEntry.deltaVsNormalRs += delta;
    bandEntry.blockCount += 1;

    totalKwh += b.kwh;
    if (b.kvah != null) {
      totalKvahSum += b.kvah;
      totalPfCoveredKwh += b.kwh;
      totalPfCoveredKvah += b.kvah;
      totalPfCoveredBlocks += 1;
      hasAnyKvah = true;
    }
    totalEnergyCostRs += cost;
    if (cls.band === "peak" && delta > 0) peakPremiumRs += delta;
    if (cls.band === "night" && delta < 0) nightRebateRs += -delta;

    // Active kW is a physical lower bound on apparent kVA when kVA is missing/invalid.
    if (cd > 0) {
      const ratio = leastKva / cd;
      if (ratio >= 0.9) blocksAbove90PctCd++;
      if (ratio >= 0.95) blocksAbove95PctCd++;
      if (ratio > 1.0) blocksAbove100PctCd++;
    }

    let acc = monthAccMap.get(b.month);
    if (!acc) {
      acc = {
        blocks: [],
        kwh: 0,
        kvah: 0,
        hasKvah: false,
        validKvaBlocks: 0,
        missingKvaBlocks: 0,
        invalidKvahBlocks: 0,
        unalignedBlocks: 0,
        pfCoveredBlocks: 0,
        pfCoveredKwh: 0,
        pfCoveredKvah: 0,
        pfCoveredEnergyCostRs: 0,
        peakKwh: 0,
        nightKwh: 0,
        normalKwh: 0,
        solarKwh: 0,
        energyCostRs: 0,
        peakPremiumRs: 0,
        nightRebateRs: 0,
        maxKw: -1,
        maxKwTs: b.ts,
        maxMeasuredKva: null,
        maxMeasuredKvaTs: null,
        minDemandKva: 0,
        exceedCdBlocks: 0,
        pfWeightedSum: 0,
        pfWeightedKwh: 0,
        minBlockPf: null,
        lowPfBlocks: 0,
      };
      monthAccMap.set(b.month, acc);
    }
    acc.blocks.push(b);
    acc.kwh += b.kwh;
    if (!isBlockAligned) acc.unalignedBlocks++;
    if (b.kvahInvalid) acc.invalidKvahBlocks++;
    if (b.kvah != null && b.kva != null) {
      acc.kvah += b.kvah;
      acc.hasKvah = true;
      acc.validKvaBlocks++;
      acc.pfCoveredBlocks++;
      acc.pfCoveredKwh += b.kwh;
      acc.pfCoveredKvah += b.kvah;
      acc.pfCoveredEnergyCostRs += cost;
    } else {
      acc.missingKvaBlocks++;
    }
    if (cls.band === "peak") acc.peakKwh += b.kwh;
    else if (cls.band === "night") acc.nightKwh += b.kwh;
    else if (cls.band === "solar") acc.solarKwh += b.kwh;
    else acc.normalKwh += b.kwh;

    acc.energyCostRs += cost;
    if (cls.band === "peak" && delta > 0) acc.peakPremiumRs += delta;
    if (cls.band === "night" && delta < 0) acc.nightRebateRs += -delta;

    if (b.kw > acc.maxKw) {
      acc.maxKw = b.kw;
      acc.maxKwTs = b.ts;
    }
    if (leastKva > acc.minDemandKva) {
      acc.minDemandKva = leastKva;
    }
    if (b.kva != null && (acc.maxMeasuredKva == null || b.kva > acc.maxMeasuredKva)) {
      acc.maxMeasuredKva = b.kva;
      acc.maxMeasuredKvaTs = b.ts;
    }
    if (cd > 0 && leastKva > cd) acc.exceedCdBlocks++;

    if (b.pf != null && b.kvah != null && b.kwh > 0) {
      acc.pfWeightedSum += b.pf * b.kwh;
      acc.pfWeightedKwh += b.kwh;
      if (acc.minBlockPf == null || b.pf < acc.minBlockPf) acc.minBlockPf = b.pf;
      if (b.pf < tariff.pfPenaltyBelow) acc.lowPfBlocks++;
    }
  }

  const bandOrder: BandName[] = ["peak", "normal", "night", "solar"];
  const bandTotals = bandOrder
    .map((b) => bandMap.get(b))
    .filter((b): b is BandSummary => b != null && b.blockCount > 0)
    .map((b) => ({
      ...b,
      kwhShare: totalKwh > 0 ? b.kwh / totalKwh : 0,
    }));

  const monthly: MonthlySummary[] = [...monthAccMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, acc]) => {
      const daysPresent = new Set(acc.blocks.map((b) => b.day)).size;
      const expectedDays = daysInCalendarMonth(month);
      const expectedBlocks = expectedDays * expectedPerDay;
      const coveragePct =
        expectedBlocks > 0 ? (acc.blocks.length / expectedBlocks) * 100 : 0;
      const isAligned = acc.unalignedBlocks === 0;
      // A calendar month is complete only when every expected interval is present and grid-aligned.
      const isComplete =
        daysPresent === expectedDays &&
        acc.blocks.length === expectedBlocks &&
        isAligned;
      const isKvaComplete =
        isComplete &&
        intervalMin === tariff.mdIntervalMin &&
        acc.validKvaBlocks === expectedBlocks &&
        acc.missingKvaBlocks === 0;

      // Never report a partial measured kVA maximum when any interval lacks valid apparent power;
      // active kW remains available in minDemandKva as a provable lower bound.
      const maxKva =
        acc.missingKvaBlocks === 0 ? acc.maxMeasuredKva : null;
      const maxKvaTs =
        acc.missingKvaBlocks === 0 ? acc.maxMeasuredKvaTs : null;

      // PF and PF compensation use only intervals that have both valid kWh and valid kVAh.
      const billingPf =
        acc.pfCoveredKvah > 0
          ? Math.min(1, acc.pfCoveredKwh / acc.pfCoveredKvah)
          : null;
      const avgIntervalPf =
        acc.pfWeightedKwh > 0 ? acc.pfWeightedSum / acc.pfWeightedKwh : null;
      const pfShare = pfPenaltyShare(billingPf, tariff);
      const pfCompRs =
        billingPf != null
          ? pfPenaltyRs(acc.pfCoveredEnergyCostRs, billingPf, tariff)
          : null;
      const pfCoveragePct =
        expectedBlocks > 0 ? (acc.pfCoveredBlocks / expectedBlocks) * 100 : 0;
      const pfObservedCoveragePct =
        acc.blocks.length > 0
          ? (acc.pfCoveredBlocks / acc.blocks.length) * 100
          : 0;

      const floorKva = cd * tariff.demandFloorShare;
      const dem =
        maxKva != null ? billableDemandKva(maxKva, cd, tariff) : null;
      const demandCostRs =
        dem != null ? dem.billableKva * tariff.demandRateRsPerKvaMonth : null;
      const excessAboveFloorRs =
        maxKva != null
          ? Math.max(0, maxKva - floorKva) * tariff.demandRateRsPerKvaMonth
          : null;
      const totalPreTaxRs =
        demandCostRs != null
          ? acc.energyCostRs + demandCostRs + (pfCompRs ?? 0)
          : null;

      return {
        month,
        daysPresent,
        expectedDays,
        isComplete,
        isKvaComplete,
        blocks: acc.blocks.length,
        expectedBlocks,
        coveragePct,
        validKvaBlocks: acc.validKvaBlocks,
        missingKvaBlocks: acc.missingKvaBlocks,
        invalidKvahBlocks: acc.invalidKvahBlocks,
        unalignedBlocks: acc.unalignedBlocks,
        totalKwh: acc.kwh,
        totalKvah: acc.hasKvah ? acc.kvah : null,
        peakKwh: acc.peakKwh,
        nightKwh: acc.nightKwh,
        normalKwh: acc.normalKwh,
        solarKwh: acc.solarKwh,
        energyCostRs: acc.energyCostRs,
        peakPremiumRs: acc.peakPremiumRs,
        nightRebateRs: acc.nightRebateRs,
        maxKw: acc.maxKw,
        maxKwTs: acc.maxKwTs,
        maxKva,
        maxKvaTs,
        minDemandKva: acc.minDemandKva,
        floorKva,
        billableKva: dem?.billableKva ?? null,
        billedOnFloor: dem?.billedOnFloor ?? null,
        headroomKva:
          maxKva != null ? Math.max(0, floorKva - maxKva) : null,
        demandCostRs,
        excessAboveFloorRs,
        exceedCdBlocks: acc.exceedCdBlocks,
        billingPf,
        avgIntervalPf,
        minBlockPf: acc.minBlockPf,
        lowPfBlocks: acc.lowPfBlocks,
        pfCoveredBlocks: acc.pfCoveredBlocks,
        pfCoveragePct,
        pfObservedCoveragePct,
        pfCoveredKwh: acc.pfCoveredKwh,
        pfCoveredKvah: acc.pfCoveredKvah,
        pfCoveredEnergyCostRs: acc.pfCoveredEnergyCostRs,
        pfPenaltyPct: billingPf != null ? pfShare : null,
        pfPenaltyRs: pfCompRs,
        pfNextTierGap: pfNextTierNote(billingPf, tariff),
        totalPreTaxRs,
        co2Tonnes: (acc.kwh / 1000) * tariff.gridEfTonPerMwh,
      };
    });

  // Top 10 demand blocks (by kVA when available, else kW lower bound)
  const topDemandBlocks: DemandBlockRef[] = [...blocks]
    .sort((a, b) => provableKva(b) - provableKva(a))
    .slice(0, 10)
    .map((b) => ({
      ts: b.ts,
      day: b.day,
      kw: b.kw,
      kva: b.kva ?? b.conflictFloorKva ?? null,
      pf: b.pf,
      band: classifyBand(b.hour, tariff).band,
      pctOfCd: cd > 0 ? (provableKva(b) / cd) * 100 : null,
      ...(b.kva == null ? { isLowerBound: true } : {}),
    }));

  const assumptionsConfirmed = options.assumptionsConfirmed ?? true;
  const {
    candidates: cdCandidates,
    recommended: recommendedCd,
    blockedReason: cdRecommendationBlockedReason,
  } = buildCdCandidates(
    monthly,
    blocks,
    validation,
    highestProvableKva,
    calendar,
    tariff,
    assumptionsConfirmed,
  );
  const nightBaseLoad = buildNightBaseLoad(blocks, calendar, tariff, intervalMin);
  const { lines: reconciliation, summary: reconciliationSummary } =
    buildReconciliation(
      monthly,
      totalKwh,
      bandTotals,
      bill,
      tariff,
      hasAnyKvah,
    );
  const heatAnalysis = buildHeatAnalysis(blocks, heatLog, calendar);

  const totalDemandCostRs = monthly.every((m) => m.demandCostRs != null)
    ? monthly.reduce((s, m) => s + (m.demandCostRs ?? 0), 0)
    : null;
  const totalPfPenaltyRs = monthly.every((m) => m.pfPenaltyRs != null)
    ? monthly.reduce((s, m) => s + (m.pfPenaltyRs ?? 0), 0)
    : null;
  const totalPreTaxRs =
    totalDemandCostRs != null
      ? totalEnergyCostRs + totalDemandCostRs + (totalPfPenaltyRs ?? 0)
      : null;

  const peakKwh = bandTotals.find((b) => b.band === "peak")?.kwh ?? 0;
  const nightKwh = bandTotals.find((b) => b.band === "night")?.kwh ?? 0;
  const peakShare = totalKwh > 0 ? peakKwh / totalKwh : 0;
  const nightShare = totalKwh > 0 ? nightKwh / totalKwh : 0;
  const overallBillingPf =
    totalPfCoveredKvah > 0
      ? Math.min(1, totalPfCoveredKwh / totalPfCoveredKvah)
      : null;
  const overallPfCoveragePct =
    validation.expectedBlocks > 0
      ? Math.min(100, (totalPfCoveredBlocks / validation.expectedBlocks) * 100)
      : 0;
  const overallPfCoveredKwhSharePct =
    totalKwh > 0 ? Math.min(100, (totalPfCoveredKwh / totalKwh) * 100) : 0;
  const totalCo2Tonnes = (totalKwh / 1000) * tariff.gridEfTonPerMwh;
  const observedDays = Math.max(
    1,
    (blocks.length * blockHours) / 24,
  );
  const annualisationFactor = 365 / observedDays;

  const periodLabel = `${fmtMonthLabel(monthly[0].month)}${
    monthly.length > 1 ? ` – ${fmtMonthLabel(monthly[monthly.length - 1].month)}` : ""
  } (${validation.daysSpanned} days)`;

  const metering = buildMeteringDecision(
    nightBaseLoad,
    heatAnalysis,
    monthly,
    peakShare,
    bill,
  );

  // Synthesise prioritised Energy Audit Findings with evidence
  const findings: AuditFinding[] = [];
  const dataProv = provenance === "simulated" ? "simulated" : "measured";

  // Finding 1: Peak tariff exposure
  findings.push({
    id: "peak_exposure",
    number: "1",
    title: "Peak-hour tariff exposure",
    severity: peakShare >= 0.4 ? "critical" : peakShare >= 0.25 ? "warning" : "info",
    kind: "exposure",
    summary: `${fmtNum(peakKwh)} of ${fmtNum(totalKwh)} kWh (${fmtNum(peakShare * 100, 1)}%) fell in peak hours, adding ${fmtRs(peakPremiumRs, false)} in peak surcharge over the loaded period. This is exposure, not a saving: a plant that works both peaks can only move part of it.`,
    recommendation:
      "Trial shifting movable melting/batch loads out of peak windows (06–10 and 18–22 on T.O. 7 of 2026) into normal hours where mould capacity allows.",
    rsImpact: peakPremiumRs,
    rsPeriod: "period",
    rsBasis: `${fmtNum(peakKwh)} kWh × ₹${fmtNum(tariff.energyRateRsPerUnit, 2)} × peak premium multiplier (total peak surcharge in loaded window)`,
    kwhImpact: peakKwh,
    confidence: "high",
    provenance: "modelled",
    evidence: [
      {
        window: periodLabel,
        metric: "Peak share",
        value: `${fmtNum(peakShare * 100, 1)}%`,
        detail: `${fmtNum(peakKwh)} kWh peak vs ${fmtNum(totalKwh)} kWh total`,
      },
      {
        window: periodLabel,
        metric: "Peak surcharge paid",
        value: fmtRs(peakPremiumRs, false),
        detail: `Night rebate earned: ${fmtRs(nightRebateRs, false)} (${fmtNum(nightKwh)} kWh)`,
      },
    ],
    cannotSeeNote:
      "Load-survey blocks cannot tell which heats are movable; a supervisor heat log + furnace schedule tests actual shiftability.",
  });

  // Finding 2: Maximum demand vs 90% floor
  const floorMonths = monthly.filter((m) => m.billedOnFloor === true).length;
  const withMdMonths = monthly.filter((m) => m.maxKva != null);
  const highestMonth = withMdMonths.reduce<MonthlySummary | null>(
    (best, m) =>
      best == null || (m.maxKva ?? 0) > (best.maxKva ?? 0) ? m : best,
    null,
  );
  if (highestMonth && highestMonth.maxKva != null) {
    const spikeRisk = Math.max(0, highestMonth.excessAboveFloorRs ?? 0);
    findings.push({
      id: "md_floor",
      number: "2",
      title: "Maximum demand vs billable floor",
      severity:
        highestMonth.exceedCdBlocks > 0
          ? "critical"
          : spikeRisk > 0
            ? "warning"
            : "info",
      kind: spikeRisk > 0 ? "risk" : "opportunity",
      summary: `Peak recorded MD was ${fmtNum(highestMonth.maxKva, 1)} kVA on ${fmtTsShort(highestMonth.maxKvaTs ?? "")}. Billed on the ${fmtNum(tariff.demandFloorShare * 100, 0)}% floor (${fmtNum(highestMonth.floorKva)} kVA) in ${floorMonths} of ${withMdMonths.length} month(s).`,
      recommendation:
        spikeRisk > 0
          ? "Stagger major starts (sand plant, furnace, shot blast) to avoid repeating the peak block. This is a repeat-spike risk, not guaranteed monthly saving below the floor."
          : "All observed months sit below the 90% floor; lowering MD further does not reduce demand charges unless contract demand is reduced.",
      rsImpact: spikeRisk > 0 ? spikeRisk : 0,
      rsPeriod: "month",
      rsBasis:
        spikeRisk > 0
          ? `(${fmtNum(highestMonth.maxKva, 1)} − ${fmtNum(highestMonth.floorKva)}) kVA × ₹${fmtNum(tariff.demandRateRsPerKvaMonth)}/kVA/mo if spike repeats`
          : "MD remained under the 90% CD floor",
      kwhImpact: null,
      confidence: validation.intervalMin === 30 ? "medium" : "high",
      provenance: dataProv,
      evidence: monthly
        .filter((m) => m.maxKva != null)
        .map((m) => ({
          window: fmtMonthLabel(m.month) + (m.isComplete ? "" : " (partial)"),
          metric: m.billedOnFloor ? "Billed on floor" : "Billed on MD",
          value: `${fmtNum(m.maxKva, 1)} kVA`,
          detail: `Peak at ${fmtTsShort(m.maxKvaTs ?? "")}; floor ${fmtNum(m.floorKva)} kVA`,
        })),
      cannotSeeNote:
        "Cannot identify which feeder caused the spike without sensors on each feeder.",
    });
  } else if (highestProvableKva > 0) {
    findings.push({
      id: "md_floor",
      number: "2",
      title: "Maximum demand (lower bound only)",
      severity: "warning",
      kind: "data_quality",
      summary: `Apparent power (kVA) is missing or invalid on ${validation.missingReactiveBlocks} interval(s), so true monthly MD cannot be verified; active power proves demand reached at least ${fmtProvableKva(highestProvableKva)} kVA.`,
      recommendation:
        "Re-export complete 15-minute kVAh or kvarh channels for every billing interval before estimating billable demand or contract-demand reductions.",
      rsImpact: null,
      rsPeriod: null,
      rsBasis: "Active kW used as physical lower bound (kVA ≥ kW)",
      kwhImpact: null,
      confidence: "low",
      provenance: dataProv,
      evidence: monthly.map((m) => ({
        window: fmtMonthLabel(m.month),
        metric: "Demand lower bound",
        value: `≥ ${fmtProvableKva(m.minDemandKva)} kVA`,
        detail: `${m.missingKvaBlocks} interval(s) lacking valid kVA (peak active ${fmtNum(m.maxKw, 1)} kW)`,
      })),
      cannotSeeNote:
        "Missing or invalid apparent-power rows hide reactive demand; true peak kVA may be higher than active kW.",
    });
  }

  // Finding 3: Contract-demand right-sizing
  if (recommendedCd) {
    findings.push({
      id: "cd_rightsizing",
      number: "3",
      title: "Contract-demand right-sizing check",
      severity: recommendedCd.exceedBlocksAll > 0 ? "warning" : "info",
      kind: "owner_option",
      summary: `Candidate CD of ${fmtNum(recommendedCd.candidateCdKva)} kVA (floor ${fmtNum(recommendedCd.candidateFloorKva)} kVA) indicates ~${fmtRs(recommendedCd.annualSavingCompleteMonthsRs)}/yr saving on complete months. ${recommendedCd.note}`,
      recommendation:
        "Owner decision only (not counted in operational savings): wait for at least 3–12 complete months with MD safely below the new floor, and confirm the TN Supply Code reduction procedure and excess-demand levy rate.",
      rsImpact: recommendedCd.annualSavingCompleteMonthsRs,
      rsPeriod: "year",
      rsBasis: `Annualised from complete months: (current floor − max(MD, new floor)) × ₹${fmtNum(tariff.demandRateRsPerKvaMonth)} × 12`,
      kwhImpact: null,
      confidence: withMdMonths.length >= 6 ? "high" : "medium",
      provenance: "modelled",
      evidence: [
        {
          window: `${withMdMonths.length} month(s)`,
          metric: "Candidate CD",
          value: `${fmtNum(recommendedCd.candidateCdKva)} kVA`,
          detail: `Current CD ${fmtNum(cd)} kVA · Floor drops to ${fmtNum(recommendedCd.candidateFloorKva)} kVA`,
        },
        {
          window: "All observed blocks",
          metric: "Exceedance blocks",
          value: `${recommendedCd.exceedBlocksAll} block(s)`,
          detail: `${recommendedCd.exceedBlocksComplete} in complete months`,
        },
      ],
    });
  }

  // Finding 4: Power factor & compensation tier
  if (overallBillingPf != null) {
    const anyPenalty = (totalPfPenaltyRs ?? 0) > 0;
    const minMonth = monthly.reduce<MonthlySummary | null>(
      (best, m) =>
        m.billingPf != null &&
        (best == null || (best.billingPf ?? 1) > m.billingPf)
          ? m
          : best,
      null,
    );
    const worstDip = monthly.reduce<number | null>(
      (min, m) =>
        m.minBlockPf != null && (min == null || m.minBlockPf < min)
          ? m.minBlockPf
          : min,
      null,
    );
    const pfCoverageNote = `Covers ${fmtNum(overallPfCoveragePct, 1)}% of period intervals (${fmtNum(overallPfCoveredKwhSharePct, 1)}% of kWh) with both valid kWh and kVAh.`;
    findings.push({
      id: "power_factor",
      number: "4",
      title: "Power factor & compensation tier",
      severity: anyPenalty ? "critical" : (minMonth?.billingPf ?? 1) < 0.93 ? "warning" : "info",
      kind: anyPenalty ? "opportunity" : "compliance",
      summary: anyPenalty
        ? `Average billing PF ${fmtPf(overallBillingPf)} triggered low-PF compensation of ${fmtRs(totalPfPenaltyRs, false)} across covered energy. ${pfCoverageNote}`
        : `Average billing PF ${fmtPf(overallBillingPf)} stayed above ${tariff.pfPenaltyBelow.toFixed(2)}: ₹0 compensation on covered intervals${worstDip != null && worstDip < 0.95 ? ` (lowest single block dipped to ${fmtPf(worstDip)} — monitor APFC stages)` : ""}. ${pfCoverageNote}`,
      recommendation: anyPenalty
        ? "Size detuned APFC banks only after measuring kvar and harmonic THD at the main supply meter."
        : "No PF bill action needed on TN kWh tariff while monthly PF ≥ 0.90. Maintain APFC stages and verify THD for IEEE 519 compliance.",
      rsImpact: totalPfPenaltyRs ?? 0,
      rsPeriod: "period",
      rsBasis: `T.O. 7 of 2026 §3.1.1.6 tiers below ${tariff.pfPenaltyBelow.toFixed(2)} on intervals with valid kWh and kVAh (${fmtNum(overallPfCoveragePct, 1)}% of period intervals)`,
      kwhImpact: null,
      confidence: overallPfCoveragePct >= 99 ? "high" : "medium",
      provenance: dataProv,
      evidence: monthly
        .filter((m) => m.billingPf != null)
        .map((m) => ({
          window: fmtMonthLabel(m.month),
          metric: "Monthly PF",
          value: fmtPf(m.billingPf),
          detail: `${m.pfPenaltyRs && m.pfPenaltyRs > 0 ? `Penalty ${fmtRs(m.pfPenaltyRs, false)}` : "₹0 compensation"} · ${fmtNum(m.pfCoveragePct, 1)}% intervals covered · ${m.pfNextTierGap ?? ""}`,
        })),
      cannotSeeNote:
        "No THD data in the tariff meter file; plain capacitors can resonate with induction-furnace harmonics.",
    });
  }

  // Finding 5: Overnight & Sunday base load
  if (nightBaseLoad.baselineNightMedianKw != null) {
    const hasAnom = nightBaseLoad.anomalies.length > 0;
    const worst = nightBaseLoad.anomalies[0];
    findings.push({
      id: "night_baseload",
      number: "5",
      title: "Night, off-shift & Sunday base load",
      severity: hasAnom ? "critical" : "info",
      kind: hasAnom ? "opportunity" : "info",
      summary: hasAnom
        ? `Normal night draws ~${fmtNum(nightBaseLoad.baselineNightMedianKw, 1)} kW median, but ${nightBaseLoad.anomalies.length} anomalous night(s) jumped sharply — worst on ${worst.day} (${fmtNum(worst.medianKw, 1)} kW median, +${fmtNum(worst.excessKwh, 0)} kWh, ~${fmtRs(worst.estCostRs, false)}).`
        : `No anomalous night spikes detected above threshold. Normal night draws ~${fmtNum(nightBaseLoad.baselineNightMedianKw, 1)} kW median; Sunday/off-day median ~${fmtNum(nightBaseLoad.sundayMedianKw, 1)} kW. Off-shift baseline (~${fmtRs(nightBaseLoad.estimatedAnnualBaseloadRs)}/yr heuristic) is informational only and not credited as avoidable savings.`,
      recommendation: hasAnom
        ? "Walk the plant at night first and look for compressors, cooling pumps, lights or heaters left on. If it repeats and the walk does not find it, feeder metering (Full kit) can trace the circuit."
        : "Confirm all non-essential loads follow end-of-shift shutdown SOPs; verify coil-cooling after-run requirements with the furnace OEM.",
      rsImpact: hasAnom
        ? nightBaseLoad.anomalies.reduce((s, a) => s + a.estCostRs, 0)
        : null,
      rsPeriod: hasAnom ? "period" : null,
      rsBasis: hasAnom
        ? "Sum of detected anomaly-night excess kWh priced at block ToD rates (observed nights in loaded period)"
        : "No anomaly detected; off-shift base load is informational only (not credited as savings opportunity)",
      kwhImpact: hasAnom
        ? nightBaseLoad.anomalies.reduce((s, a) => s + a.excessKwh, 0)
        : null,
      confidence: hasAnom ? "high" : "low",
      provenance: "modelled",
      evidence: hasAnom
        ? nightBaseLoad.anomalies.slice(0, 4).map((a) => ({
            window: `${a.day} ${a.windowLabel}`,
            metric: "Night jump",
            value: `${fmtNum(a.medianKw, 1)} kW`,
            detail: `Baseline ${fmtNum(a.baselineMedianKw, 1)} kW · +${fmtNum(a.excessKwh)} kWh (~${fmtRs(a.estCostRs, false)})`,
          }))
        : [
            {
              window: `${nightBaseLoad.nightBlocksAnalyzed} night blocks`,
              metric: "Night median",
              value: `${fmtNum(nightBaseLoad.baselineNightMedianKw, 1)} kW`,
              detail: `Sunday median ${fmtNum(nightBaseLoad.sundayMedianKw, 1)} kW`,
            },
          ],
      cannotSeeNote:
        "Cannot tell the compressor, cooling pumps or lighting apart from the main meter alone.",
    });
  }

  // Finding 6: Bill reconciliation
  const recMismatches = reconciliation.filter((r) => r.status === "mismatch");
  // Only figures typed from a bill are an independent check.
  const recCompared = reconciliation.filter(
    (r) => r.fileValue != null && r.billValue != null && r.status !== "copied",
  );
  findings.push({
    id: "bill_reconciliation",
    number: "6",
    title: "Bill reconciliation",
    severity: recMismatches.length > 0 ? "warning" : "info",
    kind: "data_quality",
    summary: reconciliationSummary,
    recommendation:
      recMismatches.length > 0
        ? "Cross-check meter timestamp convention (start vs end labelled), missing gaps, billing dates, and raise unexplained variances with TNPDCL."
        : "Keep the signed HT bill PDF archived alongside the raw load-survey export for each audit month.",
    rsImpact: null,
    rsPeriod: null,
    rsBasis: "Reconciliation tolerance: ±1% match, ±3% minor, >3% check",
    kwhImpact: null,
    confidence: recCompared.length > 0 ? "high" : "low",
    provenance: recCompared.length > 0 ? dataProv : "assumption",
    evidence: reconciliation
      .filter((r) => r.billValue != null)
      .slice(0, 4)
      .map((r) => ({
        window: bill.month === "all" ? periodLabel : fmtMonthLabel(bill.month),
        metric: r.label,
        value:
          r.diffPct != null
            ? `${r.diffPct >= 0 ? "+" : "−"}${fmtNum(Math.abs(r.diffPct) * 100, 1)}%`
            : r.unit === "₹"
              ? fmtRs(r.billValue, false)
              : fmtNum(r.billValue),
        detail: r.hint,
      })),
  });

  // Finding 7: Energy per tonne / heat log
  if (heatAnalysis) {
    const spreadRatio =
      heatAnalysis.minKwhPerTGood && heatAnalysis.maxKwhPerTGood
        ? heatAnalysis.maxKwhPerTGood / heatAnalysis.minKwhPerTGood
        : 1;
    findings.push({
      id: "sec_heats",
      number: "7",
      title: "Site energy per tonne (heat log)",
      severity:
        spreadRatio >= 1.15 || heatAnalysis.outlierDays >= 3
          ? "warning"
          : "info",
      kind: "opportunity",
      summary: `Site ${fmtNum(heatAnalysis.siteKwhPerTGood)} kWh/t good (${fmtNum(heatAnalysis.yieldPct, 0)}% assumed yield) across ${heatAnalysis.matchedDays} production day(s); daily range ${fmtNum(heatAnalysis.minKwhPerTGood)}–${fmtNum(heatAnalysis.maxKwhPerTGood)} kWh/t good.`,
      recommendation:
        spreadRatio >= 1.12
          ? "Daily SEC spread is wide — add furnace metering (Starter kit) to separate melting energy from holding time and auxiliary loads."
          : "Continue tracking daily heat logs; review outlier days for grade changes, delays, or cold starts.",
      rsImpact: null,
      rsPeriod: null,
      rsBasis: "Site-level kWh includes auxiliaries and assumes stated casting yield",
      kwhImpact: null,
      confidence: heatAnalysis.matchedDays >= 14 ? "medium" : "low",
      provenance: dataProv,
      evidence: [
        {
          window: `${heatAnalysis.matchedDays} days`,
          metric: "Mean kWh / heat",
          value: `${fmtNum(heatAnalysis.siteKwhPerHeat)} kWh`,
          detail: `${fmtNum(heatAnalysis.totalHeats)} heats · ${fmtNum(heatAnalysis.totalLiquidTonnes, 1)} t liquid`,
        },
        ...(heatAnalysis.nonScalingSharePct != null
          ? [
              {
                window: `R² = ${fmtNum(heatAnalysis.rSquared, 2)}`,
                metric: "Non-scaling base share",
                value: `${fmtNum(heatAnalysis.nonScalingSharePct, 1)}%`,
                detail: `Intercept ${fmtNum(heatAnalysis.interceptKwhPerDay)} kWh/day · Slope ${fmtNum(heatAnalysis.slopeKwhPerTLiquid)} kWh/t liquid`,
              },
            ]
          : []),
      ],
      cannotSeeNote:
        "No furnace-only channel: cannot separate ladle wait/holding minutes from auxiliary plant load.",
    });
  }

  // Data Quality finding for 30-min interval, gaps, unaligned timestamps, or missing/impossible kVAh
  const hasPartialReactiveGap =
    validation.hasReactiveData && validation.missingReactiveBlocks > 0;
  if (
    validation.intervalMin === 30 ||
    validation.coveragePct < 95 ||
    validation.kvahAnomalyCount > 0 ||
    validation.unalignedBlockCount > 0 ||
    hasPartialReactiveGap
  ) {
    const dqParts: string[] = [
      `${validation.intervalMin}-minute blocks, ${fmtNum(validation.coveragePct, 1)}% coverage (${validation.missingBlocks} missing block(s))`,
    ];
    if (validation.kvahAnomalyCount > 0) {
      dqParts.push(
        `${validation.kvahAnomalyCount} interval(s) had impossible kVAh < kWh and were excluded without repair`,
      );
    }
    const blankReactive = Math.max(
      0,
      validation.missingReactiveBlocks - validation.kvahAnomalyCount,
    );
    if (validation.hasReactiveData && blankReactive > 0) {
      dqParts.push(`${blankReactive} interval(s) lack apparent power (kVAh/kvarh)`);
    }
    if (validation.unalignedBlockCount > 0) {
      dqParts.push(
        `${validation.unalignedBlockCount} timestamp(s) are not aligned to the ${validation.intervalMin}-minute billing grid`,
      );
    }
    const dqEvidence = [
      ...validation.gaps.slice(0, 3).map((g) => ({
        window: `${fmtTsShort(g.startTs)} → ${fmtTsShort(g.endTs)}`,
        metric: "Missing gap",
        value: `${g.missingBlocks} blocks`,
        detail: `${g.missingMinutes} minutes omitted (not filled)`,
      })),
      ...(validation.kvahAnomalyCount > 0
        ? [
            {
              window: periodLabel,
              metric: "Impossible kVAh < kWh",
              value: `${validation.kvahAnomalyCount} interval(s)`,
              detail:
                "Excluded from apparent-power and PF math (active kW kept as demand lower bound)",
            },
          ]
        : []),
      ...(validation.unalignedBlockCount > 0
        ? [
            {
              window: periodLabel,
              metric: "Unaligned timestamps",
              value: `${validation.unalignedBlockCount} interval(s)`,
              detail: `Not aligned to ${validation.intervalMin}-minute billing boundaries`,
            },
          ]
        : []),
    ];
    findings.push({
      id: "data_quality",
      number: "DQ",
      title: "Data quality & interval caution",
      severity:
        validation.coveragePct < 85 || validation.kvahAnomalyCount > 0
          ? "critical"
          : "warning",
      kind: "data_quality",
      summary: `${dqParts.join("; ")}. Missing or invalid intervals are never interpolated or silently repaired.`,
      recommendation:
        validation.intervalMin === 30
          ? "Request 15-minute load-survey data from the utility where available, because 30-min averaging can hide true 15-min MD peaks (§3.1.1.8)."
          : "Inspect and re-export the raw meter file so every 15-minute billing interval has valid aligned kWh and kVAh before committing to contract-demand or retrofit capex decisions.",
      rsImpact: null,
      rsPeriod: null,
      rsBasis: "Data completeness & physical validity check",
      kwhImpact: null,
      confidence: "high",
      provenance: dataProv,
      evidence: dqEvidence,
    });
  }

  return {
    periodLabel,
    totalKwh,
    totalKvah: hasAnyKvah ? totalKvahSum : null,
    totalEnergyCostRs,
    totalDemandCostRs,
    totalPfPenaltyRs,
    totalPreTaxRs,
    peakPremiumRs,
    nightRebateRs,
    peakShare,
    nightShare,
    totalCo2Tonnes,
    overallBillingPf,
    highestProvableKva,
    overallPfCoveredBlocks: totalPfCoveredBlocks,
    overallPfCoveragePct,
    overallPfCoveredKwhSharePct,
    bandTotals,
    monthly,
    topDemandBlocks,
    blocksAbove90PctCd,
    blocksAbove95PctCd,
    blocksAbove100PctCd,
    demandCaution30Min: validation.intervalMin === 30,
    assumptionsConfirmed,
    cdRecommendationBlockedReason,
    cdCandidates,
    recommendedCd,
    nightBaseLoad,
    reconciliation,
    reconciliationSummary,
    heatAnalysis,
    // A few days cannot support a yearly figure, whatever the meter quality.
    // Shown numbers run 1, 2, 3 without gaps; ids stay fixed.
    findings: findings.map((f, i) => ({
      ...f,
      number: String(i + 1),
      ...(validation.daysSpanned < MIN_DAYS_TO_ANNUALISE ? { confidence: "low" as const } : {}),
    })),
    metering,
    annualisationFactor,
    observedDays,
  };
}
