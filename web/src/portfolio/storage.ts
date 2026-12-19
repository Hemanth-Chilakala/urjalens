import { createDemoPortfolioState } from "./fixtures.ts";
import type {
  EquipmentReading,
  MonthlyRecord,
  PortfolioState,
  Site,
  TeamAction,
} from "./types.ts";

const STORAGE_KEY = "urjalens-portfolio-v1";

const VALID_METRICS = [
  "winding_temp_c",
  "vibration_mm_s",
  "specific_kwh_per_t",
  "thd_pct",
  "power_factor",
  "compressor_eff_pct",
];

const VALID_ACTION_STATUSES = [
  "logged",
  "submitted",
  "needs_evidence",
  "verified",
];

const VALID_ATTRIBUTION_STATUSES = [
  "not_claimed",
  "correlational_only",
  "mv_adjusted",
];

const MONTH_RE = /^\d{4}-(0[1-9]|1[012])$/;

export type PortfolioLoadStatus =
  | "empty_demo"
  | "loaded_local"
  | "invalid_data"
  | "storage_unavailable";

export interface LoadedPortfolioState {
  state: PortfolioState;
  status: PortfolioLoadStatus;
  storageWarning: string | null;
  /** Exact raw string from localStorage when status === "invalid_data". */
  invalidRawData: string | null;
}

export interface RecoveryResult {
  state: PortfolioState | null;
  recoveredCount: number;
  skippedCount: number;
  error: string | null;
  notes: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasStrings(row: Record<string, unknown>, keys: string): boolean {
  return keys.split(" ").every((k) => typeof row[k] === "string");
}

function hasNumbers(
  row: Record<string, unknown>,
  keys: string,
  nullable = false,
): boolean {
  return keys
    .split(" ")
    .every((k) => (nullable && row[k] === null) || Number.isFinite(row[k]));
}

function hasValidOrigin(row: Record<string, unknown>): boolean {
  return (
    (row.origin === "local_entry" || row.origin === "fictional_demo") &&
    (row.notes === undefined || typeof row.notes === "string")
  );
}

function isValidSite(raw: unknown): raw is Site {
  return (
    isRecord(raw) &&
    hasValidOrigin(raw) &&
    typeof raw.id === "string" &&
    Boolean(raw.id) &&
    hasStrings(raw, "name code city state furnaceType metalGrade") &&
    hasNumbers(raw, "nameplateKw solarCapacityKw gridEmissionFactorKgPerKwh")
  );
}

function isValidScopedRow(
  raw: unknown,
  siteIds: Set<string>,
): raw is Record<string, unknown> & {
  id: string;
  siteId: string;
  month: string;
} {
  return (
    isRecord(raw) &&
    hasValidOrigin(raw) &&
    typeof raw.id === "string" &&
    Boolean(raw.id) &&
    typeof raw.siteId === "string" &&
    siteIds.has(raw.siteId) &&
    typeof raw.month === "string" &&
    MONTH_RE.test(raw.month)
  );
}

function isValidMonthlyRecord(
  raw: unknown,
  siteIds: Set<string>,
): raw is MonthlyRecord {
  return (
    isValidScopedRow(raw, siteIds) &&
    hasNumbers(raw, "gridKwh solarSelfConsumedKwh dgKwh goodTonnes") &&
    hasNumbers(raw, "liquidTonnes powerFactor electricityBillRs", true) &&
    (raw.feedersMeteredCount == null ||
      Number.isFinite(raw.feedersMeteredCount)) &&
    isRecord(raw.feeders) &&
    hasNumbers(
      raw.feeders,
      "meltingKwh holdingKwh heatTreatKwh compressorsKwh auxiliariesKwh",
    )
  );
}

function isValidEquipmentReading(
  raw: unknown,
  siteIds: Set<string>,
): raw is EquipmentReading {
  return (
    isValidScopedRow(raw, siteIds) &&
    hasStrings(raw, "assetType metric") &&
    typeof raw.assetName === "string" &&
    Number.isFinite(raw.value) &&
    hasNumbers(raw, "warningThreshold criticalThreshold", true) &&
    VALID_METRICS.includes(String(raw.metric))
  );
}

function isValidTeamAction(
  raw: unknown,
  siteIds: Set<string>,
): raw is TeamAction {
  return (
    isValidScopedRow(raw, siteIds) &&
    typeof raw.title === "string" &&
    hasStrings(
      raw,
      "teamOrRole personName category status verificationEvidence verifierName observedNote attributionStatus mvReference",
    ) &&
    VALID_ACTION_STATUSES.includes(String(raw.status)) &&
    VALID_ATTRIBUTION_STATUSES.includes(String(raw.attributionStatus)) &&
    (raw.verifiedDate === null || typeof raw.verifiedDate === "string")
  );
}

export function validatePortfolioState(raw: unknown): PortfolioState | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  if (
    !Array.isArray(raw.sites) ||
    !Array.isArray(raw.monthlyRecords) ||
    !Array.isArray(raw.equipmentReadings) ||
    !Array.isArray(raw.teamActions)
  ) {
    return null;
  }

  const sites = new Set<string>();
  const unique = new Set<string>();
  const claimId = (group: string, id: string): boolean => {
    const key = `${group}:${id}`;
    if (unique.has(key)) return false;
    unique.add(key);
    return true;
  };

  for (const s of raw.sites) {
    if (!isValidSite(s) || sites.has(s.id)) {
      return null;
    }
    sites.add(s.id);
  }
  const monthly = new Set<string>();
  for (const r of raw.monthlyRecords) {
    if (!isValidMonthlyRecord(r, sites) || !claimId("month", r.id)) {
      return null;
    }
    const pairKey = JSON.stringify([r.siteId, r.month]);
    if (monthly.has(pairKey)) {
      return null;
    }
    monthly.add(pairKey);
  }
  for (const e of raw.equipmentReadings) {
    if (!isValidEquipmentReading(e, sites) || !claimId("equipment", e.id)) {
      return null;
    }
  }
  for (const a of raw.teamActions) {
    if (!isValidTeamAction(a, sites) || !claimId("action", a.id)) {
      return null;
    }
  }

  return raw as unknown as PortfolioState;
}

/**
 * Best-effort recovery from an invalid persisted payload without weakening
 * strict schema validation. Only records passing full item-level validation
 * with valid site references and unique keys are kept.
 */
export function recoverPortfolioState(raw: string): RecoveryResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      state: null,
      recoveredCount: 0,
      skippedCount: 0,
      error:
        "Saved data is not valid JSON and cannot be recovered automatically. Export the raw backup to inspect or repair it manually.",
      notes: [],
    };
  }

  if (!isRecord(parsed)) {
    return {
      state: null,
      recoveredCount: 0,
      skippedCount: 0,
      error:
        "Saved data is not a JSON object and cannot be recovered automatically. Export the raw backup to inspect it manually.",
      notes: [],
    };
  }

  const notes: string[] = [];
  if (parsed.version !== 1) {
    notes.push(
      `Unexpected schema version (${String(parsed.version ?? "missing")}); attempted v1 item recovery.`,
    );
  }

  let skippedCount = 0;

  const siteIds = new Set<string>();
  const sites: Site[] = [];
  if (Array.isArray(parsed.sites)) {
    for (const s of parsed.sites) {
      if (isValidSite(s) && !siteIds.has(s.id)) {
        siteIds.add(s.id);
        sites.push(s);
      } else {
        skippedCount += 1;
      }
    }
  } else if (parsed.sites !== undefined) {
    notes.push("The sites collection was not an array and was skipped.");
  }

  const unique = new Set<string>();
  const claimId = (group: string, id: string): boolean => {
    const key = `${group}:${id}`;
    if (unique.has(key)) return false;
    unique.add(key);
    return true;
  };

  const monthlyRecords: MonthlyRecord[] = [];
  const monthlyPairs = new Set<string>();
  if (Array.isArray(parsed.monthlyRecords)) {
    for (const r of parsed.monthlyRecords) {
      if (isValidMonthlyRecord(r, siteIds)) {
        const pairKey = JSON.stringify([r.siteId, r.month]);
        if (!monthlyPairs.has(pairKey) && claimId("month", r.id)) {
          monthlyPairs.add(pairKey);
          monthlyRecords.push(r);
          continue;
        }
      }
      skippedCount += 1;
    }
  } else if (parsed.monthlyRecords !== undefined) {
    notes.push(
      "The monthlyRecords collection was not an array and was skipped.",
    );
  }

  const equipmentReadings: EquipmentReading[] = [];
  if (Array.isArray(parsed.equipmentReadings)) {
    for (const e of parsed.equipmentReadings) {
      if (isValidEquipmentReading(e, siteIds) && claimId("equipment", e.id)) {
        equipmentReadings.push(e);
      } else {
        skippedCount += 1;
      }
    }
  } else if (parsed.equipmentReadings !== undefined) {
    notes.push(
      "The equipmentReadings collection was not an array and was skipped.",
    );
  }

  const teamActions: TeamAction[] = [];
  if (Array.isArray(parsed.teamActions)) {
    for (const a of parsed.teamActions) {
      if (isValidTeamAction(a, siteIds) && claimId("action", a.id)) {
        teamActions.push(a);
      } else {
        skippedCount += 1;
      }
    }
  } else if (parsed.teamActions !== undefined) {
    notes.push("The teamActions collection was not an array and was skipped.");
  }

  const recoveredCount =
    sites.length +
    monthlyRecords.length +
    equipmentReadings.length +
    teamActions.length;

  const candidate: PortfolioState = {
    version: 1,
    updatedAt:
      typeof parsed.updatedAt === "string"
        ? parsed.updatedAt
        : new Date().toISOString(),
    sites,
    monthlyRecords,
    equipmentReadings,
    teamActions,
  };

  const validated = validatePortfolioState(candidate);
  if (!validated || recoveredCount === 0) {
    return {
      state: null,
      recoveredCount: 0,
      skippedCount,
      error:
        "No valid portfolio records could be recovered from the saved payload. Export the raw backup to repair it manually.",
      notes,
    };
  }

  if (skippedCount > 0) {
    notes.push(
      `Skipped ${skippedCount} invalid, duplicate, or orphaned ${skippedCount === 1 ? "entry" : "entries"}.`,
    );
  }

  return {
    state: validated,
    recoveredCount,
    skippedCount,
    error: null,
    notes,
  };
}

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadPortfolioState(
  storage?: Pick<Storage, "getItem"> | null,
): LoadedPortfolioState {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) {
    return {
      state: createDemoPortfolioState(),
      status: "storage_unavailable",
      storageWarning:
        "Browser local storage is unavailable; changes apply to this session only.",
      invalidRawData: null,
    };
  }

  let raw: string | null;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return {
      state: createDemoPortfolioState(),
      status: "storage_unavailable",
      storageWarning:
        "Browser local storage is unavailable; changes apply to this session only.",
      invalidRawData: null,
    };
  }

  if (raw === null) {
    return {
      state: createDemoPortfolioState(),
      status: "empty_demo",
      storageWarning: null,
      invalidRawData: null,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      state: createDemoPortfolioState(),
      status: "invalid_data",
      storageWarning:
        "Saved local portfolio data contains invalid JSON. Your saved record has NOT been overwritten — export a raw backup or attempt recovery before replacing it.",
      invalidRawData: raw,
    };
  }

  const valid = validatePortfolioState(parsed);
  if (!valid) {
    return {
      state: createDemoPortfolioState(),
      status: "invalid_data",
      storageWarning:
        "Saved local portfolio data failed schema validation. Your saved record has NOT been overwritten — export a raw backup or attempt recovery before replacing it.",
      invalidRawData: raw,
    };
  }

  return {
    state: valid,
    status: "loaded_local",
    storageWarning: null,
    invalidRawData: null,
  };
}

export function savePortfolioState(
  state: PortfolioState,
  storage?: Pick<Storage, "setItem"> | null,
): string | null {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) {
    return "Could not persist to local storage (unavailable or blocked). Use Export JSON to keep a backup.";
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(state));
    return null;
  } catch {
    return "Could not persist to local storage (quota exceeded or blocked). Use Export JSON to keep a backup.";
  }
}

export function buildInvalidBackupFilename(date = new Date()): string {
  return `urjalens-portfolio-invalid-backup-${date.toISOString().slice(0, 10)}.json`;
}

export function exportPortfolioJson(state: PortfolioState): string {
  return JSON.stringify(state, null, 2);
}

export function parsePortfolioImport(text: string): {
  state: PortfolioState | null;
  error: string | null;
} {
  try {
    const parsed: unknown = JSON.parse(text);
    const valid = validatePortfolioState(parsed);
    if (!valid) {
      return {
        state: null,
        error:
          "JSON does not match UrjaLens portfolio schema v1 (expected sites, monthlyRecords, equipmentReadings, teamActions).",
      };
    }
    return { state: valid, error: null };
  } catch {
    return { state: null, error: "Invalid JSON syntax." };
  }
}

export function makeLocalId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}
