import type {
  BalanceStatus,
  ComparabilityCaution,
  ComparabilityStatus,
  EnergyBalance,
  EquipmentReading,
  EquipmentTrendResult,
  FeederBreakdown,
  HealthMetricKey,
  HealthMetricMeta,
  HealthWarningStatus,
  MonthlyEvaluation,
  MonthlyRecord,
  PortfolioBenchmark,
  QaCheck,
  RecognitionEntry,
  SankeyData,
  SankeyLink,
  SankeyNode,
  Site,
  TeamAction,
} from "./types.ts";

/** Explicit, documented minimum months required before trend evaluation runs. */
export const HEALTH_MIN_MONTHS = 4;

/** Assumed DG diesel emission factor (kg CO2e per kWh generated) for Scope 1 estimate. */
export const DG_EMISSION_FACTOR_KG_PER_KWH = 0.85;

/** Default India CEA weighted-average grid factor assumption (kg CO2 per kWh). */
export const DEFAULT_GRID_EF_KG_PER_KWH = 0.716;

export const BALANCE_THRESHOLDS = {
  balancedResidualPct: 2.0,
  minorGapResidualPct: 5.0,
  overMeterFailPct: 1.0,
} as const;

export const HEALTH_METRIC_META: Record<HealthMetricKey, HealthMetricMeta> = {
  winding_temp_c: {
    key: "winding_temp_c",
    label: "Bearing / winding temperature",
    unit: "°C",
    direction: "higher_worse",
    watchDriftPctPerMonth: 2.0,
    warningDriftPctPerMonth: 3.5,
    minEffectAbs: 3.0,
    defaultWarningThreshold: 75,
    defaultCriticalThreshold: 85,
    basisNote: "Monthly average peak steady-state temperature at nominal load.",
  },
  vibration_mm_s: {
    key: "vibration_mm_s",
    label: "RMS vibration velocity",
    unit: "mm/s",
    direction: "higher_worse",
    watchDriftPctPerMonth: 4.0,
    warningDriftPctPerMonth: 7.0,
    minEffectAbs: 0.4,
    defaultWarningThreshold: 4.5,
    defaultCriticalThreshold: 7.1,
    basisNote: "Broadband RMS velocity reference (ISO 10816/20816 indicative bands).",
  },
  specific_kwh_per_t: {
    key: "specific_kwh_per_t",
    label: "Equipment specific energy",
    unit: "kWh/t",
    direction: "higher_worse",
    watchDriftPctPerMonth: 2.0,
    warningDriftPctPerMonth: 4.0,
    minEffectAbs: 15,
    defaultWarningThreshold: null,
    defaultCriticalThreshold: null,
    basisNote: "Asset-level energy per tonne processed; sensitive to grade mix and downtime.",
  },
  thd_pct: {
    key: "thd_pct",
    label: "Current THD",
    unit: "%",
    direction: "higher_worse",
    watchDriftPctPerMonth: 3.5,
    warningDriftPctPerMonth: 6.0,
    minEffectAbs: 0.6,
    defaultWarningThreshold: 8.0,
    defaultCriticalThreshold: 12.0,
    basisNote: "Monthly harmonic current distortion at main/furnace incomer.",
  },
  power_factor: {
    key: "power_factor",
    label: "Average power factor",
    unit: "PF",
    direction: "lower_worse",
    watchDriftPctPerMonth: 0.8,
    warningDriftPctPerMonth: 1.5,
    minEffectAbs: 0.02,
    defaultWarningThreshold: 0.92,
    defaultCriticalThreshold: 0.88,
    basisNote: "Lower PF increases kVA demand & utility penalty exposure.",
  },
  compressor_eff_pct: {
    key: "compressor_eff_pct",
    label: "Compressor efficiency index",
    unit: "%",
    direction: "lower_worse",
    watchDriftPctPerMonth: 1.5,
    warningDriftPctPerMonth: 3.0,
    minEffectAbs: 2.5,
    defaultWarningThreshold: 78,
    defaultCriticalThreshold: 70,
    basisNote: "Indexed vs commissioning FAD/kW benchmark (100% = commissioning spec).",
  },
};

function finiteOrZero(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

function safeNonNegative(n: number | null | undefined): number {
  return Math.max(0, finiteOrZero(n));
}

export function sumFeeders(feeders: FeederBreakdown): number {
  return (
    safeNonNegative(feeders.meltingKwh) +
    safeNonNegative(feeders.holdingKwh) +
    safeNonNegative(feeders.heatTreatKwh) +
    safeNonNegative(feeders.compressorsKwh) +
    safeNonNegative(feeders.auxiliariesKwh)
  );
}

export function computeEnergyBalance(record: MonthlyRecord): EnergyBalance {
  const gridKwh = safeNonNegative(record.gridKwh);
  const solarSelfConsumedKwh = safeNonNegative(record.solarSelfConsumedKwh);
  const dgKwh = safeNonNegative(record.dgKwh);
  const totalSupplyKwh = gridKwh + solarSelfConsumedKwh + dgKwh;

  const feeders: FeederBreakdown = {
    meltingKwh: safeNonNegative(record.feeders.meltingKwh),
    holdingKwh: safeNonNegative(record.feeders.holdingKwh),
    heatTreatKwh: safeNonNegative(record.feeders.heatTreatKwh),
    compressorsKwh: safeNonNegative(record.feeders.compressorsKwh),
    auxiliariesKwh: safeNonNegative(record.feeders.auxiliariesKwh),
  };

  const subMeteredKwh = sumFeeders(feeders);
  const residualKwh = totalSupplyKwh - subMeteredKwh;

  const inferredMetered = [
    feeders.meltingKwh,
    feeders.holdingKwh,
    feeders.heatTreatKwh,
    feeders.compressorsKwh,
    feeders.auxiliariesKwh,
  ].filter((v) => v > 0).length;
  const meteredFeederCount =
    typeof record.feedersMeteredCount === "number" &&
    Number.isFinite(record.feedersMeteredCount)
      ? Math.max(0, Math.min(5, Math.round(record.feedersMeteredCount)))
      : inferredMetered;

  if (totalSupplyKwh <= 0) {
    return {
      gridKwh,
      solarSelfConsumedKwh,
      dgKwh,
      totalSupplyKwh,
      feeders,
      subMeteredKwh,
      residualKwh,
      absResidualPct: null,
      closurePct: null,
      meteredFeederCount,
      status: "missing_supply",
    };
  }

  const closurePct = (subMeteredKwh / totalSupplyKwh) * 100;
  const absResidualPct = (Math.abs(residualKwh) / totalSupplyKwh) * 100;
  const overMeteredPct = residualKwh < 0 ? (-residualKwh / totalSupplyKwh) * 100 : 0;

  let status: BalanceStatus;
  if (overMeteredPct > BALANCE_THRESHOLDS.overMeterFailPct) {
    status = "imbalanced";
  } else if (absResidualPct <= BALANCE_THRESHOLDS.balancedResidualPct) {
    status = "balanced";
  } else if (absResidualPct <= BALANCE_THRESHOLDS.minorGapResidualPct) {
    status = "minor_gap";
  } else {
    status = "imbalanced";
  }

  return {
    gridKwh,
    solarSelfConsumedKwh,
    dgKwh,
    totalSupplyKwh,
    feeders,
    subMeteredKwh,
    residualKwh,
    absResidualPct,
    closurePct,
    meteredFeederCount,
    status,
  };
}

export function evaluateMonthlyRecord(
  record: MonthlyRecord,
  site: Site,
): MonthlyEvaluation {
  const balance = computeEnergyBalance(record);
  const qaChecks: QaCheck[] = [];

  const hasInvalidNegative =
    record.gridKwh < 0 ||
    record.solarSelfConsumedKwh < 0 ||
    record.dgKwh < 0 ||
    record.feeders.meltingKwh < 0 ||
    record.feeders.holdingKwh < 0 ||
    record.feeders.heatTreatKwh < 0 ||
    record.feeders.compressorsKwh < 0 ||
    record.feeders.auxiliariesKwh < 0 ||
    record.goodTonnes < 0 ||
    (record.liquidTonnes !== null && record.liquidTonnes < 0);

  if (hasInvalidNegative) {
    qaChecks.push({
      code: "non_negative",
      label: "Non-negative values",
      severity: "fail",
      detail: "Negative meter or production entries were clamped to 0 for balance math. Fix source input.",
    });
  }

  // 1. Supply check
  if (balance.totalSupplyKwh <= 0) {
    qaChecks.push({
      code: "supply_present",
      label: "Total supply energy",
      severity: "fail",
      detail: "No positive grid, solar self-consumption, or DG kWh recorded.",
    });
  } else {
    qaChecks.push({
      code: "supply_present",
      label: "Total supply energy",
      severity: "pass",
      detail: `${Math.round(balance.totalSupplyKwh).toLocaleString("en-IN")} kWh total supply at plant boundary.`,
    });
  }

  // 2. Output check
  const goodTonnes = Number.isFinite(record.goodTonnes) ? record.goodTonnes : 0;
  const liquidTonnes =
    record.liquidTonnes !== null && Number.isFinite(record.liquidTonnes)
      ? record.liquidTonnes
      : null;

  if (goodTonnes <= 0) {
    qaChecks.push({
      code: "good_tonnes",
      label: "Good casting output",
      severity: "fail",
      detail: "Good tonnes must be > 0 to compute comparable kWh/good tonne.",
    });
  } else if (liquidTonnes !== null && goodTonnes > liquidTonnes) {
    qaChecks.push({
      code: "good_tonnes",
      label: "Output mass balance",
      severity: "fail",
      detail: `Good tonnes (${goodTonnes.toFixed(1)} t) exceed liquid tonnes (${liquidTonnes.toFixed(1)} t).`,
    });
  } else {
    qaChecks.push({
      code: "good_tonnes",
      label: "Good casting output",
      severity: "pass",
      detail: `${goodTonnes.toFixed(1)} good t${liquidTonnes !== null ? ` from ${liquidTonnes.toFixed(1)} liquid t` : ""}.`,
    });
  }

  // 3. Feeder balance closure check
  if (balance.status === "missing_supply") {
    qaChecks.push({
      code: "feeder_balance",
      label: "Feeder energy balance",
      severity: "fail",
      detail: "Cannot evaluate feeder closure without supply energy.",
    });
  } else if (balance.residualKwh < 0 && balance.absResidualPct !== null && balance.absResidualPct > BALANCE_THRESHOLDS.overMeterFailPct) {
    qaChecks.push({
      code: "feeder_balance",
      label: "Feeder energy balance",
      severity: "fail",
      detail: `Sub-meters exceed total supply by ${balance.absResidualPct.toFixed(1)}% (${Math.round(Math.abs(balance.residualKwh)).toLocaleString("en-IN")} kWh). Check CT ratio, solar metering, or double-counted feeders.`,
    });
  } else if (balance.status === "balanced") {
    qaChecks.push({
      code: "feeder_balance",
      label: "Feeder energy balance",
      severity: "pass",
      detail: `Closure ${balance.closurePct?.toFixed(1)}% (residual ${balance.absResidualPct?.toFixed(1)}% ≤ ${BALANCE_THRESHOLDS.balancedResidualPct}%).`,
    });
  } else if (balance.status === "minor_gap") {
    qaChecks.push({
      code: "feeder_balance",
      label: "Feeder energy balance",
      severity: "warn",
      detail: `Closure ${balance.closurePct?.toFixed(1)}% (${balance.absResidualPct?.toFixed(1)}% unmetered/loss gap). Acceptable for total-site SEC, investigate sub-meters.`,
    });
  } else {
    qaChecks.push({
      code: "feeder_balance",
      label: "Feeder energy balance",
      severity: "fail",
      detail: `Closure ${balance.closurePct?.toFixed(1)}% (${balance.absResidualPct?.toFixed(1)}% residual > ${BALANCE_THRESHOLDS.minorGapResidualPct}%). Excluded from comparable benchmark until reconciled.`,
    });
  }

  // 4. Sub-meter completeness
  if (balance.meteredFeederCount >= 4) {
    qaChecks.push({
      code: "feeder_coverage",
      label: "Sub-meter coverage",
      severity: "pass",
      detail: `${balance.meteredFeederCount} of 5 standard feeder groups reported.`,
    });
  } else if (balance.meteredFeederCount >= 2) {
    qaChecks.push({
      code: "feeder_coverage",
      label: "Sub-meter coverage",
      severity: "warn",
      detail: `Only ${balance.meteredFeederCount} of 5 feeder groups reported; feeder attribution is incomplete.`,
    });
  } else {
    qaChecks.push({
      code: "feeder_coverage",
      label: "Sub-meter coverage",
      severity: "warn",
      detail: `${balance.meteredFeederCount} of 5 feeder groups reported; add sub-meter logs for meaningful Sankey splits.`,
    });
  }

  // KPI calculations (always using totalSupplyKwh boundary for cross-site fairness)
  const kwhPerGoodTonne =
    balance.totalSupplyKwh > 0 && goodTonnes > 0
      ? balance.totalSupplyKwh / goodTonnes
      : null;
  const meltingKwhPerLiquidTonne =
    balance.feeders.meltingKwh > 0 && liquidTonnes !== null && liquidTonnes > 0
      ? balance.feeders.meltingKwh / liquidTonnes
      : null;
  const yieldPct =
    goodTonnes > 0 && liquidTonnes !== null && liquidTonnes > 0
      ? (goodTonnes / liquidTonnes) * 100
      : null;

  // 5. SEC plausibility range for induction iron/steel foundries
  if (kwhPerGoodTonne !== null) {
    if (kwhPerGoodTonne >= 450 && kwhPerGoodTonne <= 1400) {
      qaChecks.push({
        code: "sec_range",
        label: "SEC plausibility",
        severity: "pass",
        detail: `${Math.round(kwhPerGoodTonne).toLocaleString("en-IN")} kWh/good t falls inside typical foundry range (450–1,400).`,
      });
    } else if (kwhPerGoodTonne >= 300 && kwhPerGoodTonne <= 2000) {
      qaChecks.push({
        code: "sec_range",
        label: "SEC plausibility",
        severity: "warn",
        detail: `${Math.round(kwhPerGoodTonne).toLocaleString("en-IN")} kWh/good t is unusual (typical 450–1,400). Confirm alloy mix, scrap charge, or heat-treat scope.`,
      });
    } else {
      qaChecks.push({
        code: "sec_range",
        label: "SEC plausibility",
        severity: "fail",
        detail: `${Math.round(kwhPerGoodTonne).toLocaleString("en-IN")} kWh/good t is outside plausible range (300–2,000). Check kWh vs MWh or tonne units.`,
      });
    }
  }

  // 6. Yield plausibility
  if (yieldPct !== null) {
    if (yieldPct >= 50 && yieldPct <= 88) {
      qaChecks.push({
        code: "yield_range",
        label: "Good-to-liquid yield",
        severity: "pass",
        detail: `${yieldPct.toFixed(1)}% yield (typical ferrous sand-casting range 50–88%).`,
      });
    } else if (yieldPct > 88 && yieldPct <= 95) {
      qaChecks.push({
        code: "yield_range",
        label: "Good-to-liquid yield",
        severity: "warn",
        detail: `${yieldPct.toFixed(1)}% yield is unusually high; confirm runner/riser and reject deductions.`,
      });
    } else if (yieldPct >= 40 && yieldPct < 50) {
      qaChecks.push({
        code: "yield_range",
        label: "Good-to-liquid yield",
        severity: "warn",
        detail: `${yieldPct.toFixed(1)}% yield is low; inflates kWh/good tonne relative to melting kWh/liquid tonne.`,
      });
    } else if (yieldPct <= 100) {
      qaChecks.push({
        code: "yield_range",
        label: "Good-to-liquid yield",
        severity: "fail",
        detail: `${yieldPct.toFixed(1)}% yield is outside plausible range (40–95%). Verify liquid and good tonnage.`,
      });
    }
  }

  // 7. Power factor plausibility & penalty risk
  if (record.powerFactor !== null && Number.isFinite(record.powerFactor)) {
    const pf = record.powerFactor;
    if (pf <= 0 || pf > 1) {
      qaChecks.push({
        code: "power_factor",
        label: "Power factor",
        severity: "fail",
        detail: `Power factor ${pf.toFixed(2)} is invalid (must be between 0 and 1).`,
      });
    } else if (pf < 0.9) {
      qaChecks.push({
        code: "power_factor",
        label: "Power factor",
        severity: "warn",
        detail: `PF ${pf.toFixed(2)} is below 0.90 — typical Indian HT tariff penalty risk.`,
      });
    } else {
      qaChecks.push({
        code: "power_factor",
        label: "Power factor",
        severity: "pass",
        detail: `PF ${pf.toFixed(2)} meets 0.90+ target band.`,
      });
    }
  }

  const qaPassCount = qaChecks.filter((c) => c.severity === "pass").length;
  const qaWarnCount = qaChecks.filter((c) => c.severity === "warn").length;
  const qaFailCount = qaChecks.filter((c) => c.severity === "fail").length;

  const exclusionReasons = qaChecks
    .filter((c) => c.severity === "fail")
    .map((c) => `${c.label}: ${c.detail}`);

  let comparability: ComparabilityStatus;
  if (qaFailCount > 0 || kwhPerGoodTonne === null) {
    comparability = "not_comparable";
  } else if (qaWarnCount > 0) {
    comparability = "comparable_with_caveats";
  } else {
    comparability = "comparable";
  }

  const billRs =
    record.electricityBillRs !== null &&
    Number.isFinite(record.electricityBillRs) &&
    record.electricityBillRs >= 0
      ? record.electricityBillRs
      : null;
  const costPerGoodTonneRs =
    billRs !== null && goodTonnes > 0 ? billRs / goodTonnes : null;
  const costPerKwhRs =
    billRs !== null && balance.gridKwh > 0 ? billRs / balance.gridKwh : null;

  const gridEf =
    Number.isFinite(site.gridEmissionFactorKgPerKwh) &&
    site.gridEmissionFactorKgPerKwh >= 0
      ? site.gridEmissionFactorKgPerKwh
      : DEFAULT_GRID_EF_KG_PER_KWH;
  const estimatedCo2Tonnes =
    (balance.gridKwh * gridEf + balance.dgKwh * DG_EMISSION_FACTOR_KG_PER_KWH) /
    1000;
  const estimatedCo2KgPerGoodTonne =
    goodTonnes > 0 ? (estimatedCo2Tonnes * 1000) / goodTonnes : null;

  return {
    record,
    site,
    balance,
    kwhPerGoodTonne,
    meltingKwhPerLiquidTonne,
    yieldPct,
    costPerGoodTonneRs,
    costPerKwhRs,
    estimatedCo2Tonnes,
    estimatedCo2KgPerGoodTonne,
    qaChecks,
    qaPassCount,
    qaWarnCount,
    qaFailCount,
    comparability,
    exclusionReasons,
  };
}

export function median(values: number[]): number | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1
    ? clean[mid]
    : (clean[mid - 1] + clean[mid]) / 2;
}

export function isLocalEvaluation(ev: MonthlyEvaluation): boolean {
  return (
    ev.site.origin === "local_entry" && ev.record.origin === "local_entry"
  );
}

/**
 * Flags cross-site comparability limitations when ranked comparable sites
 * differ in furnace configuration, metal grade, or heat-treatment scope.
 */
export function detectComparabilityCautions(
  evaluations: MonthlyEvaluation[],
): ComparabilityCaution[] {
  const cautions: ComparabilityCaution[] = [];
  if (evaluations.length < 2) return cautions;

  const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const uniqueFurnaces = new Map<string, string>();
  const uniqueGrades = new Map<string, string>();
  let withHeatTreat = 0;
  let withoutHeatTreat = 0;

  for (const ev of evaluations) {
    const ft = ev.site.furnaceType.trim();
    if (ft) uniqueFurnaces.set(normalize(ft), ft);
    const mg = ev.site.metalGrade.trim();
    if (mg) uniqueGrades.set(normalize(mg), mg);
    if (ev.balance.feeders.heatTreatKwh > 0) withHeatTreat += 1;
    else withoutHeatTreat += 1;
  }

  if (uniqueFurnaces.size > 1) {
    const values = [...uniqueFurnaces.values()];
    cautions.push({
      code: "furnace_mismatch",
      label: "Different furnace types",
      detail: `Comparable sites use ${values.length} different furnace configurations (${values.join(" vs ")}). Rankings are directional only — melt rate, coil losses, and holding profile differ.`,
      values,
    });
  }

  if (uniqueGrades.size > 1) {
    const values = [...uniqueGrades.values()];
    cautions.push({
      code: "grade_mismatch",
      label: "Different metal grades",
      detail: `Comparable sites cast ${values.length} different metal grades (${values.join(" vs ")}). Tapping temperature, alloy charge, and casting yield vary by grade, so kWh/good tonne is not strictly like-for-like.`,
      values,
    });
  }

  if (withHeatTreat > 0 && withoutHeatTreat > 0) {
    cautions.push({
      code: "heat_treat_scope",
      label: "Mixed heat-treatment scope",
      detail:
        "Some comparable sites include on-site heat treatment while others report 0 kWh (e.g. outsourced). Compare melting kWh/liquid tonne separately before drawing plant rankings.",
      values: [
        `${withHeatTreat} with heat treat`,
        `${withoutHeatTreat} without`,
      ],
    });
  }

  return cautions;
}

export function computePortfolioBenchmark(
  month: string,
  evaluations: MonthlyEvaluation[],
): PortfolioBenchmark {
  const localOnly = evaluations.filter(isLocalEvaluation);
  const localEntriesOnly = localOnly.length > 0;
  const benchmarkPool = localEntriesOnly ? localOnly : evaluations;
  const fictionalExcludedCount = localEntriesOnly
    ? evaluations.length - localOnly.length
    : 0;

  const comparable = benchmarkPool.filter(
    (e) => e.comparability !== "not_comparable" && e.kwhPerGoodTonne !== null,
  );
  const comparabilityCautions = detectComparabilityCautions(comparable);

  const totalGoodTonnesAll = benchmarkPool.reduce(
    (sum, e) => sum + safeNonNegative(e.record.goodTonnes),
    0,
  );
  const totalSupplyKwhAll = benchmarkPool.reduce(
    (sum, e) => sum + e.balance.totalSupplyKwh,
    0,
  );
  const totalGoodTonnesComparable = comparable.reduce(
    (sum, e) => sum + safeNonNegative(e.record.goodTonnes),
    0,
  );
  const totalSupplyKwhComparable = comparable.reduce(
    (sum, e) => sum + e.balance.totalSupplyKwh,
    0,
  );

  const weightedSecComparable =
    totalGoodTonnesComparable > 0
      ? totalSupplyKwhComparable / totalGoodTonnesComparable
      : null;

  const secValues = comparable
    .map((e) => e.kwhPerGoodTonne)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const simpleMeanSecComparable =
    secValues.length > 0
      ? secValues.reduce((a, b) => a + b, 0) / secValues.length
      : null;

  const medianSecComparable = median(secValues);

  const sorted = [...comparable].sort(
    (a, b) => (a.kwhPerGoodTonne ?? Infinity) - (b.kwhPerGoodTonne ?? Infinity),
  );
  const best = sorted[0];
  const worst = sorted.length > 0 ? sorted[sorted.length - 1] : undefined;

  const bills = benchmarkPool
    .map((e) => e.record.electricityBillRs)
    .filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0);

  const totalEstimatedCo2Tonnes = benchmarkPool.reduce(
    (sum, e) => sum + e.estimatedCo2Tonnes,
    0,
  );

  return {
    month,
    siteCountTotal: benchmarkPool.length,
    comparableCount: comparable.length,
    excludedCount: benchmarkPool.length - comparable.length,
    localEntriesOnly,
    fictionalExcludedCount,
    comparabilityCautions,
    totalGoodTonnesAll,
    totalSupplyKwhAll,
    totalGoodTonnesComparable,
    totalSupplyKwhComparable,
    weightedSecComparable,
    simpleMeanSecComparable,
    medianSecComparable,
    bestSecComparable:
      best && best.kwhPerGoodTonne !== null
        ? {
            siteId: best.site.id,
            siteName: best.site.name,
            sec: best.kwhPerGoodTonne,
          }
        : null,
    worstSecComparable:
      worst && worst.kwhPerGoodTonne !== null
        ? {
            siteId: worst.site.id,
            siteName: worst.site.name,
            sec: worst.kwhPerGoodTonne,
          }
        : null,
    totalBillRsReported: bills.reduce((a, b) => a + b, 0),
    sitesWithBillCount: bills.length,
    totalEstimatedCo2Tonnes,
  };
}

/**
 * Builds a strictly energy-conserving Sankey flow graph:
 *   Column 0: Supply sources (Grid, Solar self-consumed, DG, plus over-meter reconciliation gap if needed)
 *   Column 1: Plant main bus (single balancing hub)
 *   Column 2: Feeders (Melting, Holding, Heat treat, Compressors, Auxiliaries) + Unmetered/loss
 *   Column 3: Output grouping (Core process energy, Support utilities, Unmetered/loss)
 *
 * Every internal node satisfies sum(inflow) === sum(outflow) to floating-point precision.
 */
export function buildEnergySankey(balance: EnergyBalance): SankeyData {
  const overMeteredKwh = balance.residualKwh < 0 ? -balance.residualKwh : 0;
  const unmeteredLossKwh = balance.residualKwh > 0 ? balance.residualKwh : 0;
  const busTotalKwh = Math.max(balance.totalSupplyKwh, balance.subMeteredKwh);

  if (busTotalKwh <= 0) {
    return {
      nodes: [],
      links: [],
      busTotalKwh: 0,
      supplyTotalKwh: 0,
      subMeteredTotalKwh: 0,
      residualKwh: 0,
      status: balance.status,
      conserved: true,
    };
  }

  const share = (v: number) => (busTotalKwh > 0 ? v / busTotalKwh : 0);

  const nodes: SankeyNode[] = [];
  const links: SankeyLink[] = [];

  // Column 0: Sources
  const supplyDefs: {
    id: string;
    label: string;
    value: number;
    color: string;
    role: "supply" | "gap_in";
    flagged?: boolean;
  }[] = [
    {
      id: "src_grid",
      label: "Grid import",
      value: balance.gridKwh,
      color: "#0b3d2e",
      role: "supply",
    },
    {
      id: "src_solar",
      label: "Solar self-consumed",
      value: balance.solarSelfConsumedKwh,
      color: "#3dcd58",
      role: "supply",
    },
    {
      id: "src_dg",
      label: "DG backup",
      value: balance.dgKwh,
      color: "#b67c05",
      role: "supply",
    },
    {
      id: "src_overmeter_gap",
      label: "Over-metered gap (QA)",
      value: overMeteredKwh,
      color: "#b52b2b",
      role: "gap_in",
      flagged: true,
    },
  ];

  for (const s of supplyDefs) {
    if (s.value > 0) {
      nodes.push({
        id: s.id,
        label: s.label,
        column: 0,
        valueKwh: s.value,
        color: s.color,
        role: s.role,
        shareOfBus: share(s.value),
      });
      links.push({
        id: `${s.id}->bus`,
        source: s.id,
        target: "bus_main",
        valueKwh: s.value,
        color: s.color,
        shareOfBus: share(s.value),
        isFlagged: s.flagged,
      });
    }
  }

  // Column 1: Main bus
  nodes.push({
    id: "bus_main",
    label: "Main LT/HT bus",
    column: 1,
    valueKwh: busTotalKwh,
    color: "#184c39",
    role: "bus",
    shareOfBus: 1,
  });

  // Column 2: Feeders + Unmetered / loss
  const feederDefs: {
    id: string;
    label: string;
    value: number;
    color: string;
    target: string;
    role: "feeder" | "loss";
    flagged?: boolean;
  }[] = [
    {
      id: "fdr_melting",
      label: "Induction melting",
      value: balance.feeders.meltingKwh,
      color: "#0b5e0b",
      target: "out_core_process",
      role: "feeder",
    },
    {
      id: "fdr_holding",
      label: "Holding / pouring",
      value: balance.feeders.holdingKwh,
      color: "#2b7a4b",
      target: "out_core_process",
      role: "feeder",
    },
    {
      id: "fdr_heattreat",
      label: "Heat treatment",
      value: balance.feeders.heatTreatKwh,
      color: "#528c63",
      target: "out_core_process",
      role: "feeder",
    },
    {
      id: "fdr_compressors",
      label: "Compressed air",
      value: balance.feeders.compressorsKwh,
      color: "#4a6fa5",
      target: "out_support",
      role: "feeder",
    },
    {
      id: "fdr_aux",
      label: "Auxiliaries / lighting",
      value: balance.feeders.auxiliariesKwh,
      color: "#7a8b99",
      target: "out_support",
      role: "feeder",
    },
    {
      id: "fdr_unmetered",
      label: "Unmetered / dist. loss",
      value: unmeteredLossKwh,
      color: balance.status === "imbalanced" ? "#b52b2b" : "#c19740",
      target: "out_loss",
      role: "loss",
      flagged: balance.status === "imbalanced",
    },
  ];

  const outputTotals: Record<string, number> = {
    out_core_process: 0,
    out_support: 0,
    out_loss: 0,
  };

  for (const f of feederDefs) {
    if (f.value > 0) {
      nodes.push({
        id: f.id,
        label: f.label,
        column: 2,
        valueKwh: f.value,
        color: f.color,
        role: f.role,
        shareOfBus: share(f.value),
      });
      links.push({
        id: `bus->${f.id}`,
        source: "bus_main",
        target: f.id,
        valueKwh: f.value,
        color: f.color,
        shareOfBus: share(f.value),
        isFlagged: f.flagged,
      });
      links.push({
        id: `${f.id}->${f.target}`,
        source: f.id,
        target: f.target,
        valueKwh: f.value,
        color: f.color,
        shareOfBus: share(f.value),
        isFlagged: f.flagged,
      });
      outputTotals[f.target] += f.value;
    }
  }

  // Column 3: Output categories
  const outDefs: {
    id: string;
    label: string;
    color: string;
    role: "output" | "loss";
  }[] = [
    {
      id: "out_core_process",
      label: "Core thermal process",
      color: "#0b5e0b",
      role: "output",
    },
    {
      id: "out_support",
      label: "Plant utilities",
      color: "#4a6fa5",
      role: "output",
    },
    {
      id: "out_loss",
      label: "Unaccounted / loss",
      color: balance.status === "imbalanced" ? "#b52b2b" : "#c19740",
      role: "loss",
    },
  ];

  for (const o of outDefs) {
    const val = outputTotals[o.id] ?? 0;
    if (val > 0) {
      nodes.push({
        id: o.id,
        label: o.label,
        column: 3,
        valueKwh: val,
        color: o.color,
        role: o.role,
        shareOfBus: share(val),
      });
    }
  }

  // Verify strict conservation across every internal node.
  const EPS = 1e-6;
  let conserved = true;
  for (const node of nodes) {
    const inSum = links
      .filter((l) => l.target === node.id)
      .reduce((a, l) => a + l.valueKwh, 0);
    const outSum = links
      .filter((l) => l.source === node.id)
      .reduce((a, l) => a + l.valueKwh, 0);
    if (node.column === 0) {
      if (Math.abs(outSum - node.valueKwh) > EPS) conserved = false;
    } else if (node.column === 3) {
      if (Math.abs(inSum - node.valueKwh) > EPS) conserved = false;
    } else {
      if (
        Math.abs(inSum - node.valueKwh) > EPS ||
        Math.abs(outSum - node.valueKwh) > EPS ||
        Math.abs(inSum - outSum) > EPS
      ) {
        conserved = false;
      }
    }
  }

  return {
    nodes,
    links,
    busTotalKwh,
    supplyTotalKwh: balance.totalSupplyKwh,
    subMeteredTotalKwh: balance.subMeteredKwh,
    residualKwh: balance.residualKwh,
    status: balance.status,
    conserved,
  };
}

/** Ordinary least-squares linear regression for y = intercept + slope * x. */
export function linearRegression(
  xs: number[],
  ys: number[],
): { slope: number; intercept: number; rSquared: number } | null {
  const n = xs.length;
  if (n < 2 || n !== ys.length) return null;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  if (syy === 0) {
    return { slope: 0, intercept: meanY, rSquared: 1 };
  }

  let sse = 0;
  for (let i = 0; i < n; i++) {
    const err = ys[i] - (intercept + slope * xs[i]);
    sse += err * err;
  }
  const rSquared = Math.max(0, Math.min(1, 1 - sse / syy));
  return { slope, intercept, rSquared };
}

/**
 * Converts a YYYY-MM string to an integer month index (year * 12 + monthIndex)
 * so gaps between logged months are preserved honestly in OLS regression.
 */
export function monthToIndex(month: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec(month.trim());
  if (!match) return NaN;
  const year = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) return NaN;
  return year * 12 + (m - 1);
}

/**
 * Evaluates equipment health trends using a transparent, rule-based statistical
 * method with an explicit insufficient-data gate (minimum 4 valid months).
 * Does NOT claim ML failure prediction or remaining useful life.
 */
export function evaluateEquipmentTrends(
  readings: EquipmentReading[],
  sites: Site[],
): EquipmentTrendResult[] {
  const siteMap = new Map(sites.map((s) => [s.id, s]));
  const groups = new Map<string, EquipmentReading[]>();

  for (const r of readings) {
    if (!Number.isFinite(r.value) || Number.isNaN(monthToIndex(r.month))) {
      continue;
    }
    const key = `${r.siteId}::${r.assetName.trim()}::${r.metric}`;
    const existing = groups.get(key) ?? [];
    existing.push(r);
    groups.set(key, existing);
  }

  const results: EquipmentTrendResult[] = [];

  for (const [key, rawList] of groups.entries()) {
    // Deduplicate by month (keep latest entry in array order if duplicated)
    const byMonth = new Map<string, EquipmentReading>();
    for (const item of rawList) {
      byMonth.set(item.month, item);
    }
    const sorted = [...byMonth.values()].sort((a, b) =>
      a.month.localeCompare(b.month),
    );
    const sample = sorted[0];
    const latest = sorted[sorted.length - 1];
    const meta = HEALTH_METRIC_META[sample.metric];
    const siteName = siteMap.get(sample.siteId)?.name ?? sample.siteId;

    const warningThreshold =
      latest.warningThreshold !== null
        ? latest.warningThreshold
        : meta.defaultWarningThreshold;
    const criticalThreshold =
      latest.criticalThreshold !== null
        ? latest.criticalThreshold
        : meta.defaultCriticalThreshold;

    const points = sorted.map((s) => ({
      month: s.month,
      value: s.value,
      origin: s.origin,
    }));

    const limitationNote =
      "Rule-based monthly trend screen only. Cannot identify root cause, bearing fault frequency, or predict failure date.";

    if (sorted.length < HEALTH_MIN_MONTHS) {
      results.push({
        key,
        siteId: sample.siteId,
        siteName,
        assetName: sample.assetName,
        assetType: sample.assetType,
        metric: sample.metric,
        metricLabel: meta.label,
        unit: meta.unit,
        direction: meta.direction,
        points,
        sampleCount: sorted.length,
        minRequired: HEALTH_MIN_MONTHS,
        gateMet: false,
        status: "insufficient_data",
        baselineMean: null,
        latestValue: latest.value,
        latestMonth: latest.month,
        deltaFromBaselineAbs: null,
        deltaFromBaselinePct: null,
        slopePerMonth: null,
        slopePctPerMonth: null,
        rSquared: null,
        warningThreshold,
        criticalThreshold,
        reasons: [
          `Only ${sorted.length} of ${HEALTH_MIN_MONTHS} required monthly readings recorded — trend & warning gate not met.`,
        ],
        noisyTrend: false,
        limitationNote,
      });
      continue;
    }

    // Baseline = mean of the earlier half (at least 2 months).
    const baseCount = Math.max(2, Math.floor(sorted.length / 2));
    const baseValues = sorted.slice(0, baseCount).map((r) => r.value);
    const baselineMean =
      baseValues.reduce((a, b) => a + b, 0) / baseValues.length;

    const deltaFromBaselineAbs = latest.value - baselineMean;
    const deltaFromBaselinePct =
      baselineMean !== 0 ? (deltaFromBaselineAbs / Math.abs(baselineMean)) * 100 : null;

    const t0 = monthToIndex(sorted[0].month);
    const xs = sorted.map((r) => monthToIndex(r.month) - t0);
    const ys = sorted.map((r) => r.value);
    const reg = linearRegression(xs, ys);

    const slopePerMonth = reg ? reg.slope : 0;
    const rSquared = reg ? reg.rSquared : 0;
    const slopePctPerMonth =
      baselineMean !== 0 ? (slopePerMonth / Math.abs(baselineMean)) * 100 : null;

    // Direction-adjusted adverse quantities (positive = worsening).
    const sign = meta.direction === "higher_worse" ? 1 : -1;
    const adverseSlopePct = (slopePctPerMonth ?? 0) * sign;
    const adverseDeltaAbs = deltaFromBaselineAbs * sign;

    const breachCritical =
      criticalThreshold !== null &&
      (meta.direction === "higher_worse"
        ? latest.value >= criticalThreshold
        : latest.value <= criticalThreshold);

    const breachWarning =
      warningThreshold !== null &&
      (meta.direction === "higher_worse"
        ? latest.value >= warningThreshold
        : latest.value <= warningThreshold);

    const reasons: string[] = [];
    let status: HealthWarningStatus = "stable";
    let noisyTrend = false;

    if (breachCritical && criticalThreshold !== null) {
      status = "warning";
      reasons.push(
        `Latest reading (${latest.value.toFixed(2)} ${meta.unit}) crossed critical threshold (${criticalThreshold} ${meta.unit}).`,
      );
    } else if (
      adverseSlopePct >= meta.warningDriftPctPerMonth &&
      rSquared >= 0.55 &&
      adverseDeltaAbs >= meta.minEffectAbs
    ) {
      status = "warning";
      reasons.push(
        `Sustained adverse slope of ${slopePerMonth >= 0 ? "+" : ""}${slopePerMonth.toFixed(2)} ${meta.unit}/mo (${Math.abs(adverseSlopePct).toFixed(1)}%/mo, R² = ${rSquared.toFixed(2)}) with shift ≥ ${meta.minEffectAbs} ${meta.unit} vs baseline.`,
      );
    } else if (breachWarning && warningThreshold !== null) {
      status = "watch";
      reasons.push(
        `Latest reading (${latest.value.toFixed(2)} ${meta.unit}) crossed watch threshold (${warningThreshold} ${meta.unit}).`,
      );
    } else if (
      adverseSlopePct >= meta.watchDriftPctPerMonth &&
      rSquared >= 0.45 &&
      adverseDeltaAbs >= meta.minEffectAbs * 0.5
    ) {
      status = "watch";
      reasons.push(
        `Moderate adverse slope of ${slopePerMonth >= 0 ? "+" : ""}${slopePerMonth.toFixed(2)} ${meta.unit}/mo (${Math.abs(adverseSlopePct).toFixed(1)}%/mo, R² = ${rSquared.toFixed(2)}).`,
      );
    } else if (adverseSlopePct >= meta.watchDriftPctPerMonth && rSquared < 0.45) {
      noisyTrend = true;
      reasons.push(
        `Nominal drift observed, but R² = ${rSquared.toFixed(2)} (< 0.45) indicates high month-to-month noise rather than a monotonic trend.`,
      );
    } else {
      reasons.push(
        `Within normal band across ${sorted.length} months (slope ${slopePerMonth >= 0 ? "+" : ""}${slopePerMonth.toFixed(2)} ${meta.unit}/mo, R² = ${rSquared.toFixed(2)}).`,
      );
    }

    results.push({
      key,
      siteId: sample.siteId,
      siteName,
      assetName: sample.assetName,
      assetType: sample.assetType,
      metric: sample.metric,
      metricLabel: meta.label,
      unit: meta.unit,
      direction: meta.direction,
      points,
      sampleCount: sorted.length,
      minRequired: HEALTH_MIN_MONTHS,
      gateMet: true,
      status,
      baselineMean,
      latestValue: latest.value,
      latestMonth: latest.month,
      deltaFromBaselineAbs,
      deltaFromBaselinePct,
      slopePerMonth,
      slopePctPerMonth,
      rSquared,
      warningThreshold,
      criticalThreshold,
      reasons,
      noisyTrend,
      limitationNote,
    });
  }

  const rank: Record<HealthWarningStatus, number> = {
    warning: 0,
    watch: 1,
    insufficient_data: 2,
    stable: 3,
  };

  return results.sort((a, b) => {
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    return a.siteName.localeCompare(b.siteName) || a.assetName.localeCompare(b.assetName);
  });
}

/**
 * Validates whether an action can be marked verified.
 * Strict rule: requires non-empty evidence ref AND verifier name.
 * Also guards against marking mv_adjusted without an M&V reference.
 */
export function validateActionVerification(action: {
  status: TeamAction["status"];
  verificationEvidence: string;
  verifierName: string;
  attributionStatus: TeamAction["attributionStatus"];
  mvReference: string;
}): string[] {
  const errors: string[] = [];
  if (action.status === "verified") {
    if (!action.verificationEvidence.trim()) {
      errors.push("Verified status requires an evidence reference (work order, meter log, or photo ref).");
    }
    if (!action.verifierName.trim()) {
      errors.push("Verified status requires a second-person verifier name.");
    }
  }
  if (action.attributionStatus === "mv_adjusted" && !action.mvReference.trim()) {
    errors.push("M&V-adjusted attribution requires a documented baseline/M&V reference.");
  }
  return errors;
}

/**
 * Filters team actions so fictional demo entries are excluded from rankings
 * whenever real local-site actions are present.
 */
export function filterActionsForRecognition(
  actions: TeamAction[],
  sites: Site[],
): { pool: TeamAction[]; fictionalExcludedCount: number; localOnly: boolean } {
  const siteMap = new Map(sites.map((s) => [s.id, s]));
  const localActions = actions.filter((a) => {
    const site = siteMap.get(a.siteId);
    return (
      a.origin === "local_entry" && (!site || site.origin === "local_entry")
    );
  });
  if (localActions.length > 0) {
    return {
      pool: localActions,
      fictionalExcludedCount: actions.length - localActions.length,
      localOnly: true,
    };
  }
  return { pool: actions, fictionalExcludedCount: 0, localOnly: false };
}

/**
 * Aggregates team recognition strictly from verified operational actions.
 * Never ranks teams by unverified kWh or ₹ claims, and excludes fictional
 * demo actions whenever local entries are present.
 */
export function buildRecognitionSummary(
  actions: TeamAction[],
  sites: Site[],
): RecognitionEntry[] {
  const siteMap = new Map(sites.map((s) => [s.id, s]));
  const { pool } = filterActionsForRecognition(actions, sites);
  const grouped = new Map<string, RecognitionEntry>();

  for (const a of pool) {
    const key = `${a.siteId}::${a.teamOrRole.trim()}`;
    const existing = grouped.get(key) ?? {
      siteId: a.siteId,
      siteName: siteMap.get(a.siteId)?.name ?? a.siteId,
      teamOrRole: a.teamOrRole.trim() || "Unspecified team",
      verifiedCount: 0,
      pendingCount: 0,
      needsEvidenceCount: 0,
      correlationalOnlyCount: 0,
      mvAdjustedCount: 0,
      verifiedActions: [],
    };

    const isStrictlyVerified =
      a.status === "verified" &&
      a.verificationEvidence.trim().length > 0 &&
      a.verifierName.trim().length > 0;

    if (isStrictlyVerified) {
      existing.verifiedCount += 1;
      existing.verifiedActions.push(a);
      if (a.attributionStatus === "correlational_only") {
        existing.correlationalOnlyCount += 1;
      } else if (
        a.attributionStatus === "mv_adjusted" &&
        a.mvReference.trim().length > 0
      ) {
        existing.mvAdjustedCount += 1;
      }
    } else if (a.status === "needs_evidence") {
      existing.needsEvidenceCount += 1;
    } else {
      existing.pendingCount += 1;
    }

    grouped.set(key, existing);
  }

  return [...grouped.values()].sort(
    (a, b) =>
      b.verifiedCount - a.verifiedCount ||
      a.siteName.localeCompare(b.siteName) ||
      a.teamOrRole.localeCompare(b.teamOrRole),
  );
}

/** Collects sorted unique YYYY-MM months present in monthly records. */
export function getAvailableMonths(records: MonthlyRecord[]): string[] {
  const set = new Set<string>();
  for (const r of records) {
    if (/^\d{4}-\d{2}$/.test(r.month)) set.add(r.month);
  }
  return [...set].sort();
}

/** Formats "2026-11" as "Nov 2026" without timezone drift. */
export function formatMonthShort(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const names = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const idx = Number(match[2]) - 1;
  if (idx < 0 || idx > 11) return month;
  return `${names[idx]} ${match[1]}`;
}
