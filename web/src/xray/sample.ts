import { formatWallMsToBlock, parseLoadSurveyCsv, serializeBlocksToCsv } from "./csv.ts";
import type {
  BillInput,
  HeatLogDay,
  LoadBlock,
  ParsedSurvey,
  PlantCalendar,
  ReportMetadata,
} from "./types.ts";

/** Deterministic mulberry32 PRNG so the simulated sample is 100% reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SIMULATED_CALENDAR: PlantCalendar = {
  contractDemandKva: 1900,
  shiftStartHour: 6,
  shiftEndHour: 22,
  weeklyOffDays: [6], // Sunday
  holidays: [],
  castingYield: 0.65,
  nightAnomalyMinDeltaKw: 15,
  nightAnomalyFactor: 2.0,
};

export const SIMULATED_METADATA: ReportMetadata = {
  plantName: "Sri Murugan Castings (SIMULATED)",
  city: "Coimbatore",
  state: "Tamil Nadu",
  contactName: "Plant Owner (Demo)",
  preparedBy: "UrjaLens 2.0 Energy X-Ray (Browser-Local)",
  reportRef: "SIM-ENERGY-XRAY-2026-11",
  reportDate: "2026-11-28",
  notes:
    "SIMULATED SAMPLE. NOT A REAL CUSTOMER. Synthetic 15-minute load-survey dataset shaped to illustrate the findings described in docs/submission/ENERGY_XRAY_SAMPLE.md.",
};

/**
 * Empty bill template for the simulated plant (ENERGY_XRAY_SAMPLE.md §5 note:
 * there is no real TNPDCL bill for the simulated plant). Users can enter values
 * manually or click "Fill sample bill" to test reconciliation.
 */
export const EMPTY_BILL: BillInput = {
  month: "all",
  billedKwh: null,
  peakKwh: null,
  nightKwh: null,
  normalKwh: null,
  billedKva: null,
  pfCompensationRs: null,
  harmonicsCompensationRs: null,
  excessDemandLevyRs: null,
  electricityTaxRs: null,
  totalBillRs: null,
  tariffOrderRef: "TNERC T.O. 7 of 2026 (verify on plant bill)",
};

export interface SimulatedBundle {
  survey: ParsedSurvey;
  heatLog: HeatLogDay[];
  calendar: PlantCalendar;
  metadata: ReportMetadata;
  sampleCsv28d: string;
}

/**
 * Generate a deterministic 4-month (Aug–Nov 2026, ending 28 Nov) simulated
 * 15-minute load-survey dataset shaped to illustrate ENERGY_XRAY_SAMPLE.md:
 *  - Nov 1–28 total ~3,77,546 kWh, peak share ~45.7%, night ~1,876 kWh
 *  - Max MD Aug ~1,670 kVA, Sep ~1,687 kVA, Oct ~1,619 kVA, Nov 28 06:30 = 1,824.5 kVA
 *  - Normal night median ~5 kW (e.g. 27 Nov 00:00–05:00)
 *  - 28 Nov 00:00–06:00 anomaly ~50 kW (~270 kWh extra, ~₹1,900)
 *  - Monthly billing PF ~0.98 (with one brief 28 Nov afternoon dip to ~0.92)
 *  - 2.5-hour gap on 14 Nov (99.6% coverage for last 30 days)
 *  - 23 production days heat log for Nov 2–27 (~1,430 kWh/t good)
 */
export function buildSimulatedBundle(): SimulatedBundle {
  const rng = mulberry32(20261128);
  const lines: string[] = ["timestamp,kwh,kvah,kvarh_lag,kvarh_lead"];
  const heatLog: HeatLogDay[] = [];

  const startMs = Date.UTC(2026, 7, 1, 0, 0); // 1 Aug 2026 00:00
  const endMs = Date.UTC(2026, 10, 28, 23, 45); // 28 Nov 2026 23:45
  const stepMs = 15 * 60000;

  // Monthly MD targets for deterministic peaks (kVA)
  const mdPeaks = new Map<string, number>([
    ["2026-08-18T08:15:00+05:30", 1670.0],
    ["2026-09-16T09:00:00+05:30", 1687.0],
    ["2026-10-21T18:45:00+05:30", 1619.0],
    ["2026-11-28T06:30:00+05:30", 1824.5],
  ]);

  // Brief APFC dip on 28 Nov 14:15–15:00 (PF ~0.92)
  const pfDipSet = new Set<string>([
    "2026-11-28T14:15:00+05:30",
    "2026-11-28T14:30:00+05:30",
    "2026-11-28T14:45:00+05:30",
  ]);

  // Small realistic 10-block gap on 14 Nov 02:00–04:15 (~99.6% Nov coverage)
  const gapStartMs = Date.UTC(2026, 10, 14, 2, 0);
  const gapEndMs = Date.UTC(2026, 10, 14, 4, 15);

  const dayKwhTotals = new Map<string, number>();

  // Track heat days in Nov 2–27 (skip Sundays)
  const novProductionDays: Array<{ day: string; heats: number; factor: number }> = [];

  for (let ms = startMs; ms <= endMs; ms += stepMs) {
    if (ms >= gapStartMs && ms <= gapEndMs) continue;
    const meta = formatWallMsToBlock(ms);
    const isSunday = meta.dayOfWeek === 6;
    const h = meta.hour;

    // Determine daily heat load variation for realistic kWh/t spread (1,359–1,674)
    const dayNoise = (rng() - 0.5) * 0.08;
    let kw: number;

    if (isSunday) {
      // Quiet Sunday maintenance/standby base load (~5 kW, occasional light check)
      kw = h >= 9 && h < 12 ? 9 + rng() * 4 : 4.5 + rng() * 1.4;
    } else if (meta.day === "2026-11-28" && h >= 0 && h < 6) {
      // Scripted night anomaly (~50 kW median across 00:00–06:00)
      kw = 48.0 + rng() * 4.5;
    } else if (h < 5 || h >= 22) {
      // Normal night standby (~5 kW median)
      kw = 4.4 + rng() * 1.4;
    } else if (h >= 5 && h < 6) {
      // Pre-shift warm-up
      kw = 38 + rng() * 12;
    } else if (h >= 6 && h < 10) {
      // Morning peak (active melting + sand plant + aux)
      kw = 1220 + (rng() - 0.45) * 210 + dayNoise * 400;
    } else if (h >= 10 && h < 13) {
      // Midday melting
      kw = 995 + (rng() - 0.48) * 180 + dayNoise * 300;
    } else if (h >= 13 && h < 15) {
      // Lunch / mould turn-around lull
      kw = 410 + (rng() - 0.45) * 90;
    } else if (h >= 15 && h < 18) {
      // Afternoon melting
      kw = 860 + (rng() - 0.48) * 160 + dayNoise * 250;
    } else {
      // Evening peak (18–22)
      kw = 1130 + (rng() - 0.48) * 210 + dayNoise * 380;
    }

    // Check deterministic MD peak injection
    let pf = 0.978 + (rng() - 0.5) * 0.012;
    if (pfDipSet.has(meta.ts)) {
      pf = 0.92;
    }
    const mdTarget = mdPeaks.get(meta.ts);
    if (mdTarget != null) {
      kw = mdTarget * pf;
    }

    kw = Math.max(2.5, kw);
    const kwh = kw * 0.25;
    const kvah = kwh / pf;
    const kvarhLag = Math.sqrt(Math.max(0, kvah * kvah - kwh * kwh));

    lines.push(
      `${meta.ts},${kwh.toFixed(2)},${kvah.toFixed(2)},${kvarhLag.toFixed(2)},0`,
    );
    dayKwhTotals.set(meta.day, (dayKwhTotals.get(meta.day) ?? 0) + kwh);

    if (
      meta.day >= "2026-11-02" &&
      meta.day <= "2026-11-27" &&
      !isSunday &&
      h === 0
    ) {
      const heats = rng() < 0.2 ? 11 : 12;
      const factor = 0.93 + rng() * 0.16;
      novProductionDays.push({ day: meta.day, heats, factor });
    }
  }

  // Create heat log calibrated near ~1,430 kWh/t good (65% yield) with realistic daily variation
  for (let i = 0; i < novProductionDays.length; i++) {
    const d = novProductionDays[i];
    const kwh = dayKwhTotals.get(d.day) ?? 15500;
    // Target around 930 kWh/t liquid (~1,430 kWh/t good at 65% yield)
    const rawTonnes = kwh / (930 * d.factor);
    // Keep realistic foundry tonnes close to heats * 1.4..1.65 t
    const clampedTonnes = Math.max(
      d.heats * 1.25,
      Math.min(d.heats * 1.75, rawTonnes),
    );
    heatLog.push({
      day: d.day,
      heats: d.heats,
      liquidTonnes: Number(clampedTonnes.toFixed(2)),
      note:
        i === 4
          ? "Extra holding delay (simulated)"
          : i === 12
            ? "SG iron batch (simulated)"
            : "Simulated production day",
    });
  }

  const fullCsv = lines.join("\n");
  const survey = parseLoadSurveyCsv(fullCsv, {
    fileName: "simulated_coimbatore_foundry_aug_nov_2026.csv",
    label: "Sri Murugan Castings (SIMULATED Aug–Nov 2026)",
    provenance: "simulated",
    timestampLabel: "start",
    contractDemandKva: SIMULATED_CALENDAR.contractDemandKva,
  });

  // Also prepare a clean 28-day Nov CSV for quick inspection/download
  const novBlocks: LoadBlock[] = survey.blocks.filter(
    (b) => b.month === "2026-11",
  );
  const sampleCsv28d = serializeBlocksToCsv(novBlocks).split("\n")
    .map((row, index) => row + (index === 0 ? ",urjalens_simulation" : ",1")).join("\n");

  return {
    survey,
    heatLog,
    calendar: { ...SIMULATED_CALENDAR },
    metadata: { ...SIMULATED_METADATA },
    sampleCsv28d,
  };
}
