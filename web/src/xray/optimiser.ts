import { fmtNum, fmtRs } from "./format.ts";
import type {
  AppliedOverlap,
  CashFlowPoint,
  OptimiserAssumptions,
  OptimiserResult,
  OverlapRule,
  PortfolioMetrics,
  RetrofitMeasure,
  SensitivityCell,
  XrayAnalysis,
} from "./types.ts";

export const DEFAULT_OPTIMISER_ASSUMPTIONS: OptimiserAssumptions = {
  budgetRs: 1000000, // ₹10 lakh default budget
  horizonYears: 5,
  discountRatePct: 10,
  tariffEscalationPct: 0, // FY2026-27 flat assumption; user editable
  realisationPct: 100,
  gridEfTonPerMwh: 0.675,
  includeCompliance: false,
  includeOwnerLevers: false,
  enforceDependencies: true,
  objective: "npv",
};

/**
 * Default retrofit & zero-cost measure library grounded in:
 *  - docs/submission/HARDWARE_BOM_AND_INSTALLATION.md (§2.1, §2.2, §2.5)
 *  - docs/submission/ENERGY_XRAY_SAMPLE.md
 *  - docs/submission/TN_TARIFF_SHEET.md
 *
 * When an XrayAnalysis is present, operational savings for peak shifting,
 * overnight shutdown, APFC, and CD right-sizing adapt transparently from the
 * loaded plant data (all editable by the user).
 */
export function buildDefaultMeasures(
  analysis: XrayAnalysis | null,
): RetrofitMeasure[] {
  // Adaptive defaults from X-Ray when loaded; otherwise conservative planning values
  const peakShiftAnnualRs = analysis
    ? Math.min(Math.round(analysis.peakPremiumRs * analysis.annualisationFactor * 0.10), 420000)
    : 326250;
  const nightExcessAnnualised = analysis
    ? analysis.nightBaseLoad.anomalies.length > 0
      ? Math.round(
          Math.min(
            260000,
            analysis.nightBaseLoad.anomalies.reduce((s, a) => s + a.estCostRs, 0) * analysis.annualisationFactor,
          ),
        )
      : 0
    : 185000;
  const nightKwhSaved = Math.round(nightExcessAnnualised / 7.35);

  const pfPenaltyAnnualRs =
    analysis && analysis.totalPfPenaltyRs != null && analysis.totalPfPenaltyRs > 0
      ? Math.round(analysis.totalPfPenaltyRs * analysis.annualisationFactor)
      : 0;

  const cdSavingRs = analysis?.recommendedCd
    ? Math.round(analysis.recommendedCd.annualSavingCompleteMonthsRs)
    : 0;

  return [
    {
      id: "zero_shift_plan",
      name: "Next-day ToD heat plan (move heats out of peak)",
      category: "zero_cost",
      capexRs: 0,
      annualKwhSaved: 0,
      annualRsSaved: Math.max(0, peakShiftAnnualRs),
      annualOmRs: 0,
      annualCo2TonOverride: 0,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Zero-cost operational SOP. Shifts load out of peak hours without reducing total kWh; CO₂ impact is ~0 t/yr (tariff arbitrage only).",
      enabled: true,
      sourceLabel: analysis ? "planning assumption (from X-Ray)" : "planning assumption",
      derivedFromXray: Boolean(analysis),
      pinned: "auto",
    },
    {
      id: "zero_shutdown",
      name: "End-of-shift idle shutdown discipline (SOP)",
      category: "zero_cost",
      capexRs: 0,
      annualKwhSaved: Math.max(0, nightKwhSaved),
      annualRsSaved: Math.max(0, nightExcessAnnualised),
      annualOmRs: 0,
      annualCo2TonOverride: null,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Zero-cost walk-down checklist. Never switch off furnace coil cooling without OEM written after-run confirmation.",
      enabled: true,
      sourceLabel: analysis && nightExcessAnnualised > 0 ? "planning assumption (from X-Ray)" : "planning assumption",
      derivedFromXray: Boolean(analysis),
      pinned: "auto",
    },
    {
      id: "zero_stagger",
      name: "Stagger sand-plant & furnace starts",
      category: "zero_cost",
      capexRs: 0,
      annualKwhSaved: 0,
      annualRsSaved: 0,
      annualOmRs: 0,
      annualCo2TonOverride: 0,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Zero-cost demand-spike risk mitigation. Saves ₹0 when monthly MD stays below the 90% CD floor; avoids repeat spike bills above the floor.",
      enabled: true,
      sourceLabel: "planning assumption (risk control)",
      pinned: "auto",
    },
    {
      id: "lighting_timers",
      name: "Lighting & bay-fan timers",
      category: "retrofit",
      capexRs: 50000,
      annualKwhSaved: 27720,
      annualRsSaved: 205000,
      annualOmRs: 2500,
      annualCo2TonOverride: null,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Planning assumption (no vendor quote). Overlaps partially with end-of-shift shutdown SOP.",
      enabled: true,
      sourceLabel: "planning assumption",
      pinned: "auto",
    },
    {
      id: "comp_autostop",
      name: "Compressor auto-stop & sequencing",
      category: "retrofit",
      capexRs: 100000,
      annualKwhSaved: 72000,
      annualRsSaved: 530000,
      annualOmRs: 8000,
      annualCo2TonOverride: null,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Planning assumption (no quote). Automates idle cut-off; overlaps with manual shutdown SOP and leak repair.",
      enabled: true,
      sourceLabel: "planning assumption",
      pinned: "auto",
    },
    {
      id: "leak_repair",
      name: "Compressed-air leak survey & repair",
      category: "retrofit",
      capexRs: 150000,
      annualKwhSaved: 60952,
      annualRsSaved: 457000,
      annualOmRs: 15000,
      annualCo2TonOverride: null,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Planning assumption (no quote). Ultrasonic audit + valve/hose repair; ongoing O&M keeps leaks closed.",
      enabled: true,
      sourceLabel: "planning assumption",
      pinned: "auto",
    },
    {
      id: "lid_repair",
      name: "Furnace lid repair & pour-ready signal",
      category: "retrofit",
      capexRs: 200000,
      annualKwhSaved: 95000,
      annualRsSaved: 745000,
      annualOmRs: 15000,
      annualCo2TonOverride: null,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Planning assumption (no quote). Reduces holding loss; benefits from furnace metering (M9) to verify heat-by-heat SEC.",
      enabled: true,
      sourceLabel: "planning assumption",
      pinned: "auto",
    },
    {
      id: "cooling_vfd",
      name: "Cooling VFDs & pump/fan interlock",
      category: "retrofit",
      capexRs: 300000,
      annualKwhSaved: 140400,
      annualRsSaved: 1053000,
      annualOmRs: 18000,
      annualCo2TonOverride: null,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: true,
      note: "Planning assumption (no quote). Safety rule: size only with furnace OEM written minimum coil flow and after-run duration.",
      enabled: true,
      sourceLabel: "planning assumption",
      pinned: "auto",
    },
    {
      id: "starter_kit",
      name: "Starter metering kit (M1 PM2230 + M9 Rope + PAS600)",
      category: "metering",
      capexRs: 300000,
      annualKwhSaved: 0,
      annualRsSaved: 0,
      annualOmRs: 18000,
      annualCo2TonOverride: 0,
      requires: [],
      requiresAny: [],
      excludes: ["full_kit"],
      creditedToSavings: false,
      note: "Enabler: ₹2.7–3.7L MRP range installed (planning ₹3.0L). Required to measure THD (IEEE 519) & heat-level SEC before sizing filters.",
      enabled: true,
      sourceLabel: "planning assumption (MRP range)",
      pinned: "auto",
    },
    {
      id: "full_kit",
      name: "Full metering kit (M1–M9 + 3× PAS600)",
      category: "metering",
      capexRs: 700000,
      annualKwhSaved: 0,
      annualRsSaved: 0,
      annualOmRs: 30000,
      annualCo2TonOverride: 0,
      requires: [],
      requiresAny: [],
      excludes: ["starter_kit"],
      creditedToSavings: false,
      note: "Enabler: ₹6.2–7.9L MRP range installed (planning ₹7.0L). Mutually exclusive with Starter kit; localises night/Sunday feeder waste.",
      enabled: true,
      sourceLabel: "planning assumption (MRP range)",
      pinned: "auto",
    },
    {
      id: "apfc_detuned",
      name: "APFC with 7% detuned reactors (VarSet)",
      category: "compliance",
      capexRs: 600000,
      annualKwhSaved: 0,
      annualRsSaved: pfPenaltyAnnualRs,
      annualOmRs: 24000,
      annualCo2TonOverride: 0,
      requires: [],
      requiresAny: ["starter_kit", "full_kit"],
      excludes: [],
      creditedToSavings: pfPenaltyAnnualRs > 0,
      note: "Compliance item. Saves ₹0 on TN kWh tariff while monthly PF ≥ 0.90; requires THD measurement first to avoid resonance.",
      enabled: true,
      sourceLabel: pfPenaltyAnnualRs > 0 ? "planning assumption (from X-Ray PF)" : "planning assumption (compliance)",
      derivedFromXray: pfPenaltyAnnualRs > 0,
      pinned: "auto",
    },
    {
      id: "harmonic_filter",
      name: "Active harmonic filter (AccuSine PCS+)",
      category: "compliance",
      capexRs: 1100000,
      annualKwhSaved: 0,
      annualRsSaved: 0,
      annualOmRs: 40000,
      annualCo2TonOverride: 0,
      requires: [],
      requiresAny: ["starter_kit", "full_kit"],
      excludes: [],
      creditedToSavings: false,
      note: "Compliance only if measured THD fails IEEE 519-2014 at PCC. Requires metering (M1) before sizing.",
      enabled: true,
      sourceLabel: "planning assumption (compliance)",
      pinned: "auto",
    },
    {
      id: "cd_rightsize",
      name: "Contract-demand right-sizing (owner tariff lever)",
      category: "owner_lever",
      capexRs: 0,
      annualKwhSaved: 0,
      annualRsSaved: Math.max(0, cdSavingRs),
      annualOmRs: 0,
      annualCo2TonOverride: 0,
      requires: [],
      requiresAny: [],
      excludes: [],
      creditedToSavings: false,
      note: "Owner lever (not operational saving). Check TN Supply Code reduction procedure & excess-demand levy after 3–12 months safe MD.",
      enabled: cdSavingRs > 0,
      sourceLabel: analysis?.recommendedCd ? "planning assumption (owner lever)" : "planning assumption (no CD reduction signal)",
      derivedFromXray: Boolean(analysis?.recommendedCd),
      pinned: "auto",
    },
  ];
}

export const DEFAULT_OVERLAP_RULES: OverlapRule[] = [
  {
    id: "ov_shutdown_comp",
    measureA: "zero_shutdown",
    measureB: "comp_autostop",
    rsPenaltyPerYear: 120000,
    kwhPenaltyPerYear: 16200,
    co2PenaltyOverride: null,
    reason:
      "Both reduce off-shift idle compressor hours; deduction prevents double-counting manual SOP + automated stop.",
    sampleOnly: true,
  },
  {
    id: "ov_shutdown_lighting",
    measureA: "zero_shutdown",
    measureB: "lighting_timers",
    rsPenaltyPerYear: 55000,
    kwhPenaltyPerYear: 7400,
    co2PenaltyOverride: null,
    reason:
      "Both eliminate night lighting waste; timers still capture residual human-error savings.",
    sampleOnly: true,
  },
  {
    id: "ov_leak_comp",
    measureA: "leak_repair",
    measureB: "comp_autostop",
    rsPenaltyPerYear: 70000,
    kwhPenaltyPerYear: 9400,
    co2PenaltyOverride: null,
    reason:
      "Shorter compressor run hours reduce the total hours during which compressed-air leaks occur.",
    sampleOnly: true,
  },
  {
    id: "ov_shift_cooling",
    measureA: "zero_shift_plan",
    measureB: "cooling_vfd",
    rsPenaltyPerYear: -25000,
    kwhPenaltyPerYear: 0,
    co2PenaltyOverride: 0,
    reason:
      "Unentered sample synergy (disabled unless explicitly user-entered).",
    sampleOnly: true,
    userEntered: false,
  },
];

function isUploadedOrSiteMeasure(m: RetrofitMeasure): boolean {
  return /enter site estimate|custom|user-entered/i.test(m.sourceLabel);
}

export function computeMeasureCo2(
  m: RetrofitMeasure,
  gridEfTonPerMwh: number,
): number {
  if (m.annualCo2TonOverride != null && Number.isFinite(m.annualCo2TonOverride)) {
    return m.annualCo2TonOverride;
  }
  return (m.annualKwhSaved / 1000) * gridEfTonPerMwh;
}

export function computeNpv(
  capexRs: number,
  annualNetSavingRs: number,
  horizonYears: number,
  discountRatePct: number,
  escalationPct: number,
): number {
  const r = discountRatePct / 100;
  const g = escalationPct / 100;
  let npv = -capexRs;
  for (let t = 1; t <= horizonYears; t++) {
    const cf = annualNetSavingRs * (1 + g) ** (t - 1);
    npv += cf / (1 + r) ** t;
  }
  return npv;
}

export function computeIrrPct(
  capexRs: number,
  annualNetSavingRs: number,
  horizonYears: number,
  escalationPct: number,
): number | null {
  if (capexRs <= 0 || annualNetSavingRs <= 0 || horizonYears <= 0) return null;
  const g = escalationPct / 100;
  const npvAt = (rate: number) => {
    let total = -capexRs;
    for (let t = 1; t <= horizonYears; t++) {
      total += (annualNetSavingRs * (1 + g) ** (t - 1)) / (1 + rate) ** t;
    }
    return total;
  };
  let lo = -0.95;
  let hi = 10.0; // 1000% cap
  if (npvAt(lo) < 0) return null;
  if (npvAt(hi) > 0) return hi * 100;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (npvAt(mid) > 0) lo = mid;
    else hi = mid;
  }
  return ((lo + hi) / 2) * 100;
}

function isSubsetFeasible(
  selectedSet: Set<string>,
  byId: Map<string, RetrofitMeasure>,
  allById: Map<string, RetrofitMeasure>,
  assumptions: OptimiserAssumptions,
): boolean {
  let capex = 0;
  for (const id of selectedSet) {
    const m = byId.get(id);
    if (!m) return false;
    capex += m.capexRs;
    if (capex > assumptions.budgetRs + 1e-6) return false;

    for (const ex of m.excludes) {
      if (selectedSet.has(ex)) return false;
    }

    if (assumptions.enforceDependencies) {
      for (const req of m.requires) {
        if (allById.has(req) && !selectedSet.has(req)) return false;
      }
      if (m.requiresAny.length > 0) {
        const known = m.requiresAny.filter((r) => allById.has(r));
        if (known.length > 0 && !known.some((r) => selectedSet.has(r))) {
          return false;
        }
      }
    }
  }
  return true;
}

export function evaluatePortfolio(
  selectedIds: string[],
  byId: Map<string, RetrofitMeasure>,
  overlapRules: OverlapRule[],
  assumptions: OptimiserAssumptions,
): PortfolioMetrics {
  const selSet = new Set(selectedIds);
  const measures = selectedIds
    .map((id) => byId.get(id))
    .filter((m): m is RetrofitMeasure => m != null);

  const realFactor = Math.max(0, assumptions.realisationPct / 100);
  const totalCapexRs = measures.reduce((s, m) => s + m.capexRs, 0);
  const totalOmRs = measures.reduce((s, m) => s + m.annualOmRs, 0);

  const grossAnnualRsSaved =
    measures.reduce((s, m) => s + m.annualRsSaved, 0) * realFactor;
  const grossAnnualKwhSaved =
    measures.reduce((s, m) => s + m.annualKwhSaved, 0) * realFactor;
  const grossAnnualCo2Ton =
    measures.reduce(
      (s, m) => s + computeMeasureCo2(m, assumptions.gridEfTonPerMwh),
      0,
    ) * realFactor;

  // Track remaining realised savings per measure so deductions never exceed
  // either measure's remaining savings after realisation, even across multiple rules.
  const remainingRs = new Map<string, number>();
  const remainingKwh = new Map<string, number>();
  const remainingCo2 = new Map<string, number>();
  for (const m of measures) {
    remainingRs.set(m.id, Math.max(0, m.annualRsSaved * realFactor));
    remainingKwh.set(m.id, Math.max(0, m.annualKwhSaved * realFactor));
    remainingCo2.set(
      m.id,
      Math.max(0, computeMeasureCo2(m, assumptions.gridEfTonPerMwh) * realFactor),
    );
  }

  const appliedOverlaps: AppliedOverlap[] = [];
  const seenPairs = new Set<string>();
  let overlapRsDeduction = 0;
  let overlapKwhDeduction = 0;
  let overlapCo2Deduction = 0;

  for (const rule of overlapRules) {
    if (rule.measureA === rule.measureB) continue;
    if (!selSet.has(rule.measureA) || !selSet.has(rule.measureB)) continue;
    const mA = byId.get(rule.measureA);
    const mB = byId.get(rule.measureB);
    if (!mA || !mB) continue;

    // Sample interaction rules must never create or remove money on uploaded site measures.
    if (
      rule.sampleOnly &&
      !rule.userEntered &&
      (isUploadedOrSiteMeasure(mA) || isUploadedOrSiteMeasure(mB))
    ) {
      continue;
    }

    // Deduplicate multiple rules targeting the same unordered measure pair.
    const pairKey =
      rule.measureA < rule.measureB
        ? `${rule.measureA}::${rule.measureB}`
        : `${rule.measureB}::${rule.measureA}`;
    if (seenPairs.has(pairKey)) continue;

    const hasNegativeComponent =
      rule.rsPenaltyPerYear < 0 ||
      rule.kwhPenaltyPerYear < 0 ||
      (rule.co2PenaltyOverride != null && rule.co2PenaltyOverride < 0);

    // Negative deductions (synergies) are forbidden unless explicitly user-entered.
    if (hasNegativeComponent && !rule.userEntered) {
      continue;
    }

    const remRsA = remainingRs.get(mA.id) ?? 0;
    const remRsB = remainingRs.get(mB.id) ?? 0;
    const remKwhA = remainingKwh.get(mA.id) ?? 0;
    const remKwhB = remainingKwh.get(mB.id) ?? 0;
    const remCo2A = remainingCo2.get(mA.id) ?? 0;
    const remCo2B = remainingCo2.get(mB.id) ?? 0;

    let rsDed = 0;
    if (rule.rsPenaltyPerYear > 0) {
      rsDed = Math.min(rule.rsPenaltyPerYear * realFactor, Math.min(remRsA, remRsB));
      remainingRs.set(mA.id, Math.max(0, remRsA - rsDed));
      remainingRs.set(mB.id, Math.max(0, remRsB - rsDed));
    } else if (rule.rsPenaltyPerYear < 0 && rule.userEntered) {
      // User-entered synergy still cannot invent cash from zeroed measures.
      if (mA.annualRsSaved > 0 && mB.annualRsSaved > 0) {
        rsDed = rule.rsPenaltyPerYear * realFactor;
      }
    }

    let kwhDed = 0;
    if (rule.kwhPenaltyPerYear > 0) {
      kwhDed = Math.min(rule.kwhPenaltyPerYear * realFactor, Math.min(remKwhA, remKwhB));
      remainingKwh.set(mA.id, Math.max(0, remKwhA - kwhDed));
      remainingKwh.set(mB.id, Math.max(0, remKwhB - kwhDed));
    } else if (rule.kwhPenaltyPerYear < 0 && rule.userEntered) {
      if (mA.annualKwhSaved > 0 && mB.annualKwhSaved > 0) {
        kwhDed = rule.kwhPenaltyPerYear * realFactor;
      }
    }

    let co2Ded = 0;
    if (rule.co2PenaltyOverride != null) {
      if (rule.co2PenaltyOverride > 0) {
        co2Ded = Math.min(rule.co2PenaltyOverride * realFactor, Math.min(remCo2A, remCo2B));
        remainingCo2.set(mA.id, Math.max(0, remCo2A - co2Ded));
        remainingCo2.set(mB.id, Math.max(0, remCo2B - co2Ded));
      } else if (rule.co2PenaltyOverride < 0 && rule.userEntered) {
        if (mA.annualRsSaved > 0 && mB.annualRsSaved > 0) {
          co2Ded = rule.co2PenaltyOverride * realFactor;
        }
      }
    } else if (kwhDed > 0) {
      co2Ded = Math.min(
        (kwhDed / 1000) * assumptions.gridEfTonPerMwh,
        Math.min(remCo2A, remCo2B),
      );
      remainingCo2.set(mA.id, Math.max(0, remCo2A - co2Ded));
      remainingCo2.set(mB.id, Math.max(0, remCo2B - co2Ded));
    } else if (kwhDed < 0 && rule.userEntered) {
      co2Ded = (kwhDed / 1000) * assumptions.gridEfTonPerMwh;
    }

    if (rsDed === 0 && kwhDed === 0 && co2Ded === 0) {
      continue;
    }

    seenPairs.add(pairKey);
    overlapRsDeduction += rsDed;
    overlapKwhDeduction += kwhDed;
    overlapCo2Deduction += co2Ded;
    appliedOverlaps.push({
      ruleId: rule.id,
      labelA: mA.name,
      labelB: mB.name,
      rsDeduction: rsDed,
      kwhDeduction: kwhDed,
      co2Deduction: co2Ded,
      reason: rule.reason,
    });
  }

  const netAnnualRsSaved = grossAnnualRsSaved - overlapRsDeduction - totalOmRs;
  const netAnnualKwhSaved = Math.max(0, grossAnnualKwhSaved - overlapKwhDeduction);
  const netAnnualCo2Ton = Math.max(0, grossAnnualCo2Ton - overlapCo2Deduction);

  const simplePaybackYears =
    totalCapexRs === 0
      ? 0
      : netAnnualRsSaved > 0
        ? totalCapexRs / netAnnualRsSaved
        : null;
  const simplePaybackMonths =
    simplePaybackYears != null ? simplePaybackYears * 12 : null;

  const npvRs = computeNpv(
    totalCapexRs,
    netAnnualRsSaved,
    assumptions.horizonYears,
    assumptions.discountRatePct,
    assumptions.tariffEscalationPct,
  );
  const irrPct = computeIrrPct(
    totalCapexRs,
    netAnnualRsSaved,
    assumptions.horizonYears,
    assumptions.tariffEscalationPct,
  );
  const roiPct =
    totalCapexRs > 0 ? (netAnnualRsSaved / totalCapexRs) * 100 : null;
  const zeroCostCount = measures.filter((m) => m.capexRs === 0).length;

  let objectiveScore = npvRs;
  if (assumptions.objective === "annual_rs") {
    objectiveScore = netAnnualRsSaved;
  } else if (assumptions.objective === "co2") {
    objectiveScore = netAnnualCo2Ton * 1e6 + netAnnualRsSaved * 0.001;
  } else if (assumptions.objective === "payback") {
    if (netAnnualRsSaved <= 0) objectiveScore = -1e15;
    else if (totalCapexRs === 0) objectiveScore = 1e12 + netAnnualRsSaved;
    else objectiveScore = -(totalCapexRs / netAnnualRsSaved) * 1e9 + netAnnualRsSaved;
  }

  return {
    selectedIds,
    measures,
    totalCapexRs,
    remainingBudgetRs: assumptions.budgetRs - totalCapexRs,
    grossAnnualRsSaved,
    grossAnnualKwhSaved,
    grossAnnualCo2Ton,
    overlapRsDeduction,
    overlapKwhDeduction,
    overlapCo2Deduction,
    appliedOverlaps,
    totalOmRs,
    netAnnualRsSaved,
    netAnnualKwhSaved,
    netAnnualCo2Ton,
    simplePaybackYears,
    simplePaybackMonths,
    npvRs,
    irrPct,
    roiPct,
    zeroCostCount,
    objectiveScore,
  };
}

function buildGreedyBaseline(
  pool: RetrofitMeasure[],
  byId: Map<string, RetrofitMeasure>,
  allById: Map<string, RetrofitMeasure>,
  overlapRules: OverlapRule[],
  assumptions: OptimiserAssumptions,
): PortfolioMetrics {
  const chosen = new Set<string>();
  // Force pinned-in measures first
  for (const m of pool) {
    if (m.pinned === "in") chosen.add(m.id);
  }
  const candidates = pool
    .filter((m) => !chosen.has(m.id) && m.pinned !== "out")
    .sort((a, b) => {
      const aZero = a.capexRs === 0 ? 1 : 0;
      const bZero = b.capexRs === 0 ? 1 : 0;
      if (aZero !== bZero) return bZero - aZero;
      const aScore =
        a.capexRs === 0 ? a.annualRsSaved : (a.annualRsSaved - a.annualOmRs) / a.capexRs;
      const bScore =
        b.capexRs === 0 ? b.annualRsSaved : (b.annualRsSaved - b.annualOmRs) / b.capexRs;
      return bScore - aScore;
    });

  for (const m of candidates) {
    const trial = new Set(chosen);
    trial.add(m.id);
    if (isSubsetFeasible(trial, byId, allById, assumptions)) {
      chosen.add(m.id);
    }
  }
  return evaluatePortfolio([...chosen], byId, overlapRules, assumptions);
}

/**
 * Exact branch-and-bound subset optimiser for up to 20 candidate measures,
 * with a documented greedy+swap heuristic fallback for larger custom lists.
 */
export function optimiseRetrofits(
  allMeasures: RetrofitMeasure[],
  overlapRules: OverlapRule[],
  assumptions: OptimiserAssumptions,
): OptimiserResult {
  const warnings: string[] = [];

  const pool = allMeasures.filter((m) => {
    if (!m.enabled) return false;
    if (m.pinned === "out") return false;
    if (!assumptions.includeCompliance && m.category === "compliance") {
      return false;
    }
    if (!assumptions.includeOwnerLevers && m.category === "owner_lever") {
      return false;
    }
    return true;
  });

  const allById = new Map(allMeasures.map((m) => [m.id, m]));
  const byId = new Map(pool.map((m) => [m.id, m]));
  const forcedIn = pool.filter((m) => m.pinned === "in").map((m) => m.id);
  const forcedInSet = new Set(forcedIn);

  // Check if forced-in measures alone violate budget or exclusions
  const forcedCapex = forcedIn.reduce(
    (s, id) => s + (byId.get(id)?.capexRs ?? 0),
    0,
  );
  if (forcedCapex > assumptions.budgetRs) {
    warnings.push(
      `Pinned-in measures cost ${fmtRs(forcedCapex, false)}, exceeding budget ${fmtRs(assumptions.budgetRs, false)}. Unpin a measure or raise the budget.`,
    );
  }
  for (const id of forcedIn) {
    const m = byId.get(id);
    if (!m) continue;
    for (const ex of m.excludes) {
      if (forcedInSet.has(ex)) {
        warnings.push(
          `Pinned-in conflict: "${m.name}" is mutually exclusive with "${byId.get(ex)?.name ?? ex}".`,
        );
      }
    }
  }

  const freeItems = pool.filter((m) => !forcedInSet.has(m.id));
  const useExact = freeItems.length <= 18;
  let evaluatedSubsets = 0;
  let feasibleSubsets = 0;

  const topList: PortfolioMetrics[] = [];
  const pushCandidate = (metrics: PortfolioMetrics) => {
    feasibleSubsets++;
    if (topList.length < 4) {
      topList.push(metrics);
      topList.sort((a, b) => b.objectiveScore - a.objectiveScore);
      return;
    }
    if (metrics.objectiveScore > topList[topList.length - 1].objectiveScore) {
      topList[topList.length - 1] = metrics;
      topList.sort((a, b) => b.objectiveScore - a.objectiveScore);
    }
  };

  if (useExact) {
    const current = new Set<string>(forcedIn);
    let currentCapex = forcedCapex;

    const dfs = (idx: number) => {
      if (idx === freeItems.length) {
        evaluatedSubsets++;
        if (isSubsetFeasible(current, byId, allById, assumptions)) {
          const metrics = evaluatePortfolio(
            [...current],
            byId,
            overlapRules,
            assumptions,
          );
          pushCandidate(metrics);
        }
        return;
      }

      const item = freeItems[idx];

      // Branch 1: skip item
      dfs(idx + 1);

      // Branch 2: include item (pruned by budget & mutual exclusions)
      if (currentCapex + item.capexRs <= assumptions.budgetRs + 1e-6) {
        let excludedConflict = false;
        for (const ex of item.excludes) {
          if (current.has(ex)) {
            excludedConflict = true;
            break;
          }
        }
        if (!excludedConflict) {
          current.add(item.id);
          currentCapex += item.capexRs;
          dfs(idx + 1);
          current.delete(item.id);
          currentCapex -= item.capexRs;
        }
      }
    };

    dfs(0);
  } else {
    warnings.push(
      `More than 18 unlocked measures (${freeItems.length}). Using greedy + 1-swap local search heuristic instead of exhaustive enumeration.`,
    );
    const greedy = buildGreedyBaseline(pool, byId, allById, overlapRules, assumptions);
    evaluatedSubsets = 1;
    pushCandidate(greedy);

    let bestSet = new Set(greedy.selectedIds);
    let improved = true;
    while (improved) {
      improved = false;
      const curScore = evaluatePortfolio(
        [...bestSet],
        byId,
        overlapRules,
        assumptions,
      ).objectiveScore;
      for (const m of freeItems) {
        evaluatedSubsets++;
        const trial = new Set(bestSet);
        if (trial.has(m.id)) trial.delete(m.id);
        else trial.add(m.id);
        if (isSubsetFeasible(trial, byId, allById, assumptions)) {
          const metrics = evaluatePortfolio(
            [...trial],
            byId,
            overlapRules,
            assumptions,
          );
          if (metrics.objectiveScore > curScore + 1e-6) {
            bestSet = trial;
            pushCandidate(metrics);
            improved = true;
            break;
          }
        }
      }
    }
  }

  const emptyMetrics = evaluatePortfolio([], byId, overlapRules, assumptions);
  if (feasibleSubsets === 0) {
    warnings.push(
      "No feasible subset satisfies the current budget, pin-in/lock-out choices, and prerequisite dependencies.",
    );
  }
  const best = topList[0] ?? emptyMetrics;
  const alternatives = topList.slice(1, 4);
  const greedyBaseline = buildGreedyBaseline(
    pool,
    byId,
    allById,
    overlapRules,
    assumptions,
  );
  const zeroCostIds = pool
    .filter((m) => m.capexRs === 0 && m.category === "zero_cost")
    .map((m) => m.id);
  const zeroCostOnly = evaluatePortfolio(
    zeroCostIds,
    byId,
    overlapRules,
    assumptions,
  );

  // Build cumulative cash flow trajectory (Low 65%, Base 100%, High 115%)
  const cashFlow: CashFlowPoint[] = [];
  const g = assumptions.tariffEscalationPct / 100;
  let cumBase = -best.totalCapexRs;
  let cumLow = -best.totalCapexRs;
  let cumHigh = -best.totalCapexRs;
  cashFlow.push({
    year: 0,
    label: "Yr 0",
    annualBaseRs: -best.totalCapexRs,
    cumBaseRs: cumBase,
    cumLowRs: cumLow,
    cumHighRs: cumHigh,
  });
  for (let y = 1; y <= assumptions.horizonYears; y++) {
    const annBase = best.netAnnualRsSaved * (1 + g) ** (y - 1);
    cumBase += annBase;
    cumLow += annBase * 0.65;
    cumHigh += annBase * 1.15;
    cashFlow.push({
      year: y,
      label: `Yr ${y}`,
      annualBaseRs: annBase,
      cumBaseRs: cumBase,
      cumLowRs: cumLow,
      cumHighRs: cumHigh,
    });
  }

  // Payback & NPV sensitivity grid
  const capexFactors = [0.85, 1.0, 1.2];
  const savingFactors = [0.65, 0.85, 1.0, 1.15];
  const cells: SensitivityCell[] = [];
  for (const cf of capexFactors) {
    for (const sf of savingFactors) {
      const cap = best.totalCapexRs * cf;
      const netSav = best.netAnnualRsSaved * sf;
      const pbMo =
        cap === 0 ? 0 : netSav > 0 ? (cap / netSav) * 12 : null;
      const npv = computeNpv(
        cap,
        netSav,
        assumptions.horizonYears,
        assumptions.discountRatePct,
        assumptions.tariffEscalationPct,
      );
      cells.push({
        capexFactor: cf,
        savingFactor: sf,
        paybackMonths: pbMo,
        npvRs: npv,
      });
    }
  }

  if (best.appliedOverlaps.length > 0) {
    warnings.push(
      `${best.appliedOverlaps.length} interaction/overlap adjustment(s) applied (net ${fmtRs(best.overlapRsDeduction, false)}/yr deducted from raw sum to prevent double-counting).`,
    );
  }
  if (
    best.objectiveScore > greedyBaseline.objectiveScore + 1 &&
    JSON.stringify([...best.selectedIds].sort()) !==
      JSON.stringify([...greedyBaseline.selectedIds].sort())
  ) {
    warnings.push(
      `Exact subset selection outperformed greedy ROI sorting by ${fmtRs(best.npvRs - greedyBaseline.npvRs, false)} NPV (${fmtNum(best.netAnnualRsSaved - greedyBaseline.netAnnualRsSaved)} ₹/yr net).`,
    );
  }

  return {
    solver: useExact ? "exact" : "heuristic",
    evaluatedSubsets,
    feasibleSubsets,
    best,
    greedyBaseline,
    zeroCostOnly,
    alternatives,
    cashFlow,
    sensitivity: { capexFactors, savingFactors, cells },
    warnings,
  };
}
