import type {
  BandName,
  TariffConfig,
  TariffPresetId,
  TodWindow,
} from "./types.ts";

/**
 * TNERC HT Tariff I (industries and factories), T.O. No. 7 of 2026, in force from 1 Jul 2026
 * with the same rates as T.O. No. 6 of 2025.
 * Grounded in docs/submission/TN_TARIFF_SHEET.md.
 * Provenance is "assumption" because rates must be confirmed on the plant's own HT bill.
 */
export const TN_HT_2025_26: TariffConfig = {
  id: "tn_ht_2025_26",
  name: "TNERC HT Tariff I (T.O. 7 of 2026)",
  sourceNote:
    "FY2026-27 rates, unchanged from T.O. 6 of 2025: ₹7.50/kWh (§3.1.2), ₹608/kVA/month with 90% CD floor (§3.1.1.7, §3.1.2), 15-min MD (§3.1.1.8), peak +25% 06–10 & 18–22 (§3.1.1.9), night −5% 22–05 (§3.1.1.10), PF tiers below 0.90 (§3.1.1.6), grid EF 0.675 t CO₂/MWh (CEA v22.0 Table S). Electricity tax excluded. Confirm the billed rate on your HT bill.",
  billingUnit: "kWh",
  energyRateRsPerUnit: 7.5,
  demandRateRsPerKvaMonth: 608,
  demandFloorShare: 0.9,
  mdIntervalMin: 15,
  gridEfTonPerMwh: 0.675,
  pfPenaltyEnabled: true,
  pfPenaltyBelow: 0.9,
  pfTiers: [
    { minPf: 0.85, maxPf: 0.9, pctPerPoint: 1.0 },
    { minPf: 0.75, maxPf: 0.85, pctPerPoint: 1.5 },
    { minPf: 0.0, maxPf: 0.75, pctPerPoint: 2.0 },
  ],
  electricityTaxPct: 0,
  todWindows: [
    {
      id: "peak_am",
      label: "Morning peak",
      band: "peak",
      startHour: 6,
      endHour: 10,
      multiplier: 1.25,
    },
    {
      id: "peak_pm",
      label: "Evening peak",
      band: "peak",
      startHour: 18,
      endHour: 22,
      multiplier: 1.25,
    },
    {
      id: "night",
      label: "Night rebate",
      band: "night",
      startHour: 22,
      endHour: 5,
      multiplier: 0.95,
    },
  ],
  provenance: "assumption",
};

/**
 * Scenario only: reported proposed peak hours (The Hindu, 28 Nov 2026).
 * NOT ordered; 22:00–24:00 moves out of the night rebate into peak.
 */
export const TN_HT_PROPOSED: TariffConfig = {
  ...TN_HT_2025_26,
  id: "tn_ht_proposed",
  name: "TN HT Tariff I — Proposed Peak Hours (Scenario Only)",
  sourceNote:
    "Scenario only, NOT ordered: peak hours 06:00–08:00 and 17:00–24:00 (+25%), night rebate 00:00–05:00 (−5%). Same FY2025-26 base rates. Source: The Hindu, 28 Nov 2026 (see TN_TARIFF_SHEET.md row 25).",
  warning:
    "Proposed peak-hour scenario only — not a current TNERC tariff order.",
  todWindows: [
    {
      id: "peak_am",
      label: "Proposed morning peak",
      band: "peak",
      startHour: 6,
      endHour: 8,
      multiplier: 1.25,
    },
    {
      id: "peak_pm",
      label: "Proposed evening peak",
      band: "peak",
      startHour: 17,
      endHour: 24,
      multiplier: 1.25,
    },
    {
      id: "night",
      label: "Night rebate",
      band: "night",
      startHour: 0,
      endHour: 5,
      multiplier: 0.95,
    },
  ],
};

export function createCustomTariff(base: TariffConfig = TN_HT_2025_26): TariffConfig {
  return {
    ...base,
    id: "custom",
    name: "Custom HT Tariff",
    sourceNote:
      "User-entered custom tariff parameters. Verify every rate, band, PF tier, and demand floor against your utility bill.",
    warning: undefined,
    pfTiers: base.pfTiers.map((t) => ({ ...t })),
    todWindows: base.todWindows.map((w) => ({ ...w })),
    provenance: "assumption",
  };
}

export function getTariffPreset(id: TariffPresetId): TariffConfig {
  if (id === "tn_ht_proposed") {
    return {
      ...TN_HT_PROPOSED,
      pfTiers: TN_HT_PROPOSED.pfTiers.map((t) => ({ ...t })),
      todWindows: TN_HT_PROPOSED.todWindows.map((w) => ({ ...w })),
    };
  }
  if (id === "custom") return createCustomTariff(TN_HT_2025_26);
  return {
    ...TN_HT_2025_26,
    pfTiers: TN_HT_2025_26.pfTiers.map((t) => ({ ...t })),
    todWindows: TN_HT_2025_26.todWindows.map((w) => ({ ...w })),
  };
}

/** Check if an hour in [0, 24) falls inside a half-open ToD window [start, end). */
export function hourInWindow(hour: number, w: TodWindow): boolean {
  const h = ((hour % 24) + 24) % 24;
  const s = ((w.startHour % 24) + 24) % 24;
  const e = w.endHour === 24 ? 24 : ((w.endHour % 24) + 24) % 24;
  if (w.startHour === w.endHour) return false;
  if (s < e) return h >= s && h < e;
  // Midnight wrap, e.g. 22:00 -> 05:00
  return h >= s || h < e;
}

export function classifyBand(
  hour: number,
  tariff: TariffConfig,
): { band: BandName; multiplier: number; label: string } {
  for (const w of tariff.todWindows) {
    if (hourInWindow(hour, w)) {
      return { band: w.band, multiplier: w.multiplier, label: w.label };
    }
  }
  return { band: "normal", multiplier: 1.0, label: "Normal hours" };
}

export function bandMultiplier(band: BandName, tariff: TariffConfig): number {
  const match = tariff.todWindows.find((w) => w.band === band);
  if (match) return match.multiplier;
  return 1.0;
}

export function bandDisplayLabel(band: BandName): string {
  switch (band) {
    case "peak":
      return "Peak hours";
    case "night":
      return "Night rebate";
    case "solar":
      return "Solar hours";
    case "normal":
      return "Normal hours";
  }
}

export function unitRateAtHour(hour: number, tariff: TariffConfig): number {
  return tariff.energyRateRsPerUnit * classifyBand(hour, tariff).multiplier;
}

export function billableDemandKva(
  recordedMdKva: number,
  contractDemandKva: number,
  tariff: TariffConfig,
): { billableKva: number; floorKva: number; billedOnFloor: boolean } {
  const floorKva = Math.max(0, contractDemandKva) * Math.max(0, Math.min(1, tariff.demandFloorShare));
  const billedOnFloor = recordedMdKva < floorKva;
  return {
    billableKva: Math.max(recordedMdKva, floorKva),
    floorKva,
    billedOnFloor,
  };
}

export function demandChargeRs(
  recordedMdKva: number,
  contractDemandKva: number,
  tariff: TariffConfig,
): number {
  return (
    billableDemandKva(recordedMdKva, contractDemandKva, tariff).billableKva *
    tariff.demandRateRsPerKvaMonth
  );
}

/**
 * Low-PF compensation share (fraction, e.g. 0.09 for 9%).
 * Per T.O. 7 of 2026 §3.1.1.6: applies on the WHOLE deficit from pfPenaltyBelow (0.90),
 * per 0.01 step, at the band rate corresponding to the monthly average PF:
 *   0.85 <= PF < 0.90 -> 1.0% / 0.01 (0.88 -> 2%, 0.85 -> 5%)
 *   0.75 <= PF < 0.85 -> 1.5% / 0.01 (0.84 -> 9%, 0.80 -> 15%)
 *   PF < 0.75         -> 2.0% / 0.01 (0.74 -> 32%)
 */
export function pfPenaltyShare(pf: number | null, tariff: TariffConfig): number {
  if (
    !tariff.pfPenaltyEnabled ||
    pf == null ||
    !Number.isFinite(pf) ||
    pf >= tariff.pfPenaltyBelow
  ) {
    return 0;
  }
  const clampedPf = Math.max(0, Math.min(1, pf));
  // Guard against floating-point noise like (0.90 - 0.85) = 0.050000000000000044
  const pointsBelow = Math.round(((tariff.pfPenaltyBelow - clampedPf) / 0.01) * 1e6) / 1e6;
  if (pointsBelow <= 0) return 0;

  const sorted = [...tariff.pfTiers].sort((a, b) => b.maxPf - a.maxPf);
  const tier =
    sorted.find((t) => clampedPf >= t.minPf - 1e-9 && clampedPf < t.maxPf + 1e-12) ??
    sorted[sorted.length - 1];
  const pctPerPoint = tier ? tier.pctPerPoint : 0;
  return (pointsBelow * pctPerPoint) / 100;
}

export function pfPenaltyRs(
  energyChargesRs: number,
  pf: number | null,
  tariff: TariffConfig,
): number {
  return Math.max(0, energyChargesRs) * pfPenaltyShare(pf, tariff);
}

export function pfNextTierNote(pf: number | null, tariff: TariffConfig): string | null {
  if (!tariff.pfPenaltyEnabled || pf == null || !Number.isFinite(pf)) return null;
  if (pf >= tariff.pfPenaltyBelow) {
    const buffer = pf - tariff.pfPenaltyBelow;
    if (buffer < 0.03) {
      return `Only ${(buffer * 100).toFixed(1)} points above ${tariff.pfPenaltyBelow.toFixed(2)} penalty threshold`;
    }
    return `Safe margin (+${(buffer * 100).toFixed(1)} points above ${tariff.pfPenaltyBelow.toFixed(2)})`;
  }
  const boundaries = [...new Set(tariff.pfTiers.map((t) => t.minPf))]
    .filter((b) => b > 0 && b < pf)
    .sort((a, b) => b - a);
  if (boundaries.length > 0) {
    const nextDrop = boundaries[0];
    const diffPts = (pf - nextDrop) * 100;
    return `${diffPts.toFixed(1)} points above tier jump at ${nextDrop.toFixed(2)}`;
  }
  return `In lowest PF compensation tier (< ${tariff.pfPenaltyBelow.toFixed(2)})`;
}

export function validateTariff(tariff: TariffConfig): string[] {
  const errors: string[] = [];
  if (!Number.isFinite(tariff.energyRateRsPerUnit) || tariff.energyRateRsPerUnit < 0) {
    errors.push("Energy rate must be a non-negative number.");
  }
  if (!Number.isFinite(tariff.demandRateRsPerKvaMonth) || tariff.demandRateRsPerKvaMonth < 0) {
    errors.push("Demand rate must be a non-negative number.");
  }
  if (
    !Number.isFinite(tariff.demandFloorShare) ||
    tariff.demandFloorShare < 0 ||
    tariff.demandFloorShare > 1
  ) {
    errors.push("Demand floor share must be between 0% and 100%.");
  }
  if (!Number.isFinite(tariff.gridEfTonPerMwh) || tariff.gridEfTonPerMwh < 0) {
    errors.push("Grid emission factor must be non-negative.");
  }
  if (tariff.pfPenaltyEnabled) {
    if (tariff.pfPenaltyBelow <= 0 || tariff.pfPenaltyBelow > 1) {
      errors.push("PF penalty threshold must be between 0 and 1.");
    }
  }
  for (const w of tariff.todWindows) {
    if (w.multiplier < 0 || !Number.isFinite(w.multiplier)) {
      errors.push(`ToD band "${w.label}" multiplier must be non-negative.`);
    }
    if (w.startHour < 0 || w.startHour >= 24 || w.endHour <= 0 || w.endHour > 24) {
      errors.push(`ToD band "${w.label}" hours must be within 0–24.`);
    }
  }
  return errors;
}
