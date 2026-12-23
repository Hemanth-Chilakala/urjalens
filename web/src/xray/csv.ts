import type {
  CsvRowIssue,
  DataValidationReport,
  GapWindow,
  HeatLogDay,
  LoadBlock,
  ParsedSurvey,
  TimestampLabel,
} from "./types.ts";

export const LOAD_SURVEY_TEMPLATE_CSV = [
  "timestamp,kwh,kvah,kvarh_lag,kvarh_lead",
  "2026-11-01T00:00:00+05:30,1.25,1.28,0.26,0",
  "2026-11-01T00:15:00+05:30,1.20,1.22,0.24,0",
  "2026-11-01T00:30:00+05:30,1.30,1.33,0.27,0",
  "2026-11-01T00:45:00+05:30,1.28,1.31,0.26,0",
  "2026-11-01T06:00:00+05:30,320.50,327.00,64.80,0",
  "2026-11-01T06:15:00+05:30,342.10,349.10,69.50,0",
].join("\n");

export const HEAT_LOG_TEMPLATE_CSV = [
  "date,heats,liquid_tonnes,note",
  "2026-11-02,12,18.0,Normal grey iron production",
  "2026-11-03,11,16.5,Minor mould wait",
  "2026-11-04,12,18.0,SG iron batch",
].join("\n");

/** With fewer days than one working week, a yearly figure is mostly guesswork. */
export const MIN_DAYS_TO_ANNUALISE = 7;

/** Split one RFC-4180 style CSV line cleanly. */
function splitCsvLine(line: string, delimiter = ","): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/** Meter software and European Excel often save "CSV" with semicolons or tabs. */
function detectDelimiter(header: string): string {
  let best = ",";
  let columns = splitCsvLine(header).length;
  for (const d of [";", "\t"]) {
    const n = splitCsvLine(header, d).length;
    if (n > columns) {
      best = d;
      columns = n;
    }
  }
  return best;
}

function normalizeHeader(h: string): string {
  return h
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function parseNumber(raw: string | undefined, decimalComma = false): number | null {
  if (raw == null) return null;
  const cleaned = (
    decimalComma && raw.includes(",")
      ? raw.replace(/\./g, "").replace(",", ".")
      : raw.replace(/,/g, "")
  ).trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

interface ParsedLocalTs {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** Epoch ms treating local IST wall clock as UTC for gap/interval arithmetic (no DST in IST). */
  wallMs: number;
}

/**
 * Parse timestamps into IST wall-clock components without timezone drift.
 * Supports:
 * - ISO-8601: 2026-11-01T06:15:00+05:30, 2026-11-01 06:15, 2026-11-01T06:15Z
 * - DD/MM/YYYY HH:mm(:ss) or DD-MM-YYYY HH:mm(:ss) (common TNPDCL/Indian export)
 */
export function parseLocalTimestamp(raw: string): ParsedLocalTs | null {
  const s = raw.trim();
  if (!s) return null;

  // ISO with explicit Z or offset
  const isoOffset = s.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i,
  );
  if (isoOffset) {
    const dt = new Date(s);
    if (!Number.isNaN(dt.getTime())) {
      // Convert instant to IST (UTC+05:30)
      const istMs = dt.getTime() + 5.5 * 3600 * 1000;
      const d = new Date(istMs);
      return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        wallMs: Date.UTC(
          d.getUTCFullYear(),
          d.getUTCMonth(),
          d.getUTCDate(),
          d.getUTCHours(),
          d.getUTCMinutes(),
        ),
      };
    }
  }

  // ISO without offset: YYYY-MM-DD HH:mm(:ss)
  const isoNaive = s.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (isoNaive) {
    const y = Number(isoNaive[1]);
    const mo = Number(isoNaive[2]);
    const d = Number(isoNaive[3]);
    const h = Number(isoNaive[4]);
    const mi = Number(isoNaive[5]);
    return makeWallTs(y, mo, d, h, mi);
  }

  // DD/MM/YYYY HH:mm(:ss) or DD-MM-YYYY HH:mm(:ss)
  const dmy = s.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (dmy) {
    const d = Number(dmy[1]);
    const mo = Number(dmy[2]);
    const y = Number(dmy[3]);
    const h = Number(dmy[4]);
    const mi = Number(dmy[5]);
    return makeWallTs(y, mo, d, h, mi);
  }

  return null;
}

function makeWallTs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): ParsedLocalTs | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour === 24 && minute === 0) {
    const next = new Date(Date.UTC(year, month - 1, day + 1, 0, 0));
    return {
      year: next.getUTCFullYear(),
      month: next.getUTCMonth() + 1,
      day: next.getUTCDate(),
      hour: 0,
      minute: 0,
      wallMs: next.getTime(),
    };
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const dt = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    hour,
    minute,
    wallMs: dt.getTime(),
  };
}

export function formatWallMsToBlock(wallMs: number): {
  ts: string;
  day: string;
  month: string;
  dayOfWeek: number;
  hour: number;
} {
  const d = new Date(wallMs);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  // JS getUTCDay: 0=Sun..6=Sat -> convert to 0=Mon..6=Sun
  const dayOfWeek = (d.getUTCDay() + 6) % 7;
  return {
    ts: `${y}-${mo}-${da}T${hh}:${mi}:00+05:30`,
    day: `${y}-${mo}-${da}`,
    month: `${y}-${mo}`,
    dayOfWeek,
    hour: d.getUTCHours() + d.getUTCMinutes() / 60,
  };
}

interface RawParsedRow {
  row: number;
  wallMs: number;
  kwh: number | null;
  kw: number | null;
  kvah: number | null;
  kva: number | null;
  kvarhLag: number | null;
  kvarhLead: number | null;
  pf: number | null;
}

const READINGS = ["kwh", "kw", "kvah", "kva", "kvarhLag", "kvarhLead", "pf"] as const;

/** Copies of one meter row agree when every reading both of them give is the same. */
function sameReading(a: RawParsedRow, b: RawParsedRow): boolean {
  return READINGS.every(
    (k) => a[k] == null || b[k] == null || Math.abs(a[k] - b[k]) < 1e-6,
  );
}

/** The least demand this interval proves. Active kW stands in when kVA is unknown. */
export function provableKva(b: LoadBlock): number {
  return Math.max(b.kva ?? b.kw, b.conflictFloorKva ?? 0);
}

function findColumn(headers: string[], candidates: string[]): number {
  for (const c of candidates) {
    const idx = headers.indexOf(c);
    if (idx !== -1) return idx;
  }
  return -1;
}

export function parseLoadSurveyCsv(
  text: string,
  options: {
    fileName?: string;
    label?: string;
    provenance?: "measured" | "simulated";
    timestampLabel?: TimestampLabel;
    contractDemandKva?: number;
  } = {},
): ParsedSurvey {
  const fileName = options.fileName ?? "uploaded.csv";
  const provenance = /urjalens_simulation/i.test(text.split(/\r?\n/,1)[0]) ||
    /simulated/i.test(fileName) ? "simulated" : options.provenance ?? "measured";
  const timestampLabel: TimestampLabel = options.timestampLabel ?? "start";
  const contractDemandKva = options.contractDemandKva ?? 0;

  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 3) {
    throw new Error(
      "CSV needs a header row and at least 2 timestamped 15/30-minute energy rows.",
    );
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map(normalizeHeader);
  const tsIdx = findColumn(headers, [
    "timestamp",
    "ts",
    "date_time",
    "datetime",
    "date",
    "time",
    "block_start",
    "block_end",
    "interval",
  ]);
  const kwhIdx = findColumn(headers, [
    "kwh",
    "usage_kwh",
    "active_kwh",
    "energy_kwh",
    "import_kwh",
    "kwh_imp",
  ]);
  const kwIdx = findColumn(headers, [
    "kw",
    "active_kw",
    "power_kw",
    "incomer_kw",
    "avg_kw",
  ]);
  const kvahIdx = findColumn(headers, [
    "kvah",
    "apparent_kvah",
    "import_kvah",
    "kvah_imp",
  ]);
  const kvaIdx = findColumn(headers, [
    "kva",
    "apparent_kva",
    "demand_kva",
  ]);
  const hasIgnoredMdKva = headers.includes("md_kva") && kvaIdx === -1;
  const lagIdx = findColumn(headers, [
    "kvarh_lag",
    "kvarh",
    "lagging_kvarh",
    "reactive_kvarh",
    "lagging_current_reactive_power_kvarh",
    "kvarh_lagging",
    "kvarh_imp",
  ]);
  const leadIdx = findColumn(headers, [
    "kvarh_lead",
    "leading_kvarh",
    "leading_current_reactive_power_kvarh",
    "kvarh_leading",
  ]);
  const pfIdx = findColumn(headers, ["pf", "power_factor", "avg_pf"]);

  if (tsIdx === -1) {
    throw new Error(
      "Missing timestamp column. Expected one of: timestamp, ts, date, datetime.",
    );
  }
  if (kwhIdx === -1 && kwIdx === -1) {
    throw new Error(
      "Missing energy column. Expected kwh (preferred) or kw in the CSV header.",
    );
  }

  const issues: CsvRowIssue[] = [];
  const rawRows: RawParsedRow[] = [];
  let prevRawMs: number | null = null;
  let outOfOrderCount = 0;
  let monthFirstRows = 0;
  let dayFirstRows = 0;

  // "200,5" beside semicolons or tabs means 200.5. Read as a thousands
  // separator it would give 2005, so look for a comma that cannot group digits.
  const decimalComma =
    delimiter !== "," &&
    lines.slice(1).some((l) =>
      splitCsvLine(l, delimiter).some(
        (c) => /^-?[\d.]+,(\d{1,2}|\d{4,})$/.test(c) || /^-?0,\d+$/.test(c),
      ),
    );

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const cols = splitCsvLine(line, delimiter);
    const tsRaw = cols[tsIdx];
    const parsedTs = parseLocalTimestamp(tsRaw ?? "");
    const slashed = tsRaw?.match(/^(\d{1,2})[/-](\d{1,2})[/-]\d{4}\b/);
    if (slashed && Number(slashed[2]) > 12) monthFirstRows++;
    if (slashed && Number(slashed[1]) > 12) dayFirstRows++;
    if (!parsedTs) {
      issues.push({
        row: i + 1,
        raw: line.slice(0, 80),
        reason: `Unrecognised timestamp "${tsRaw ?? ""}"`,
      });
      continue;
    }
    const kwh = kwhIdx !== -1 ? parseNumber(cols[kwhIdx], decimalComma) : null;
    const kw = kwIdx !== -1 ? parseNumber(cols[kwIdx], decimalComma) : null;
    const kvah = kvahIdx !== -1 ? parseNumber(cols[kvahIdx], decimalComma) : null;
    const kva = kvaIdx !== -1 ? parseNumber(cols[kvaIdx], decimalComma) : null;
    const kvarhLag = lagIdx !== -1 ? parseNumber(cols[lagIdx], decimalComma) : null;
    const kvarhLead = leadIdx !== -1 ? parseNumber(cols[leadIdx], decimalComma) : null;
    const pfRaw = pfIdx !== -1 ? parseNumber(cols[pfIdx], decimalComma) : null;
    const pf =
      pfRaw == null
        ? null
        : pfRaw > 1.05 && pfRaw <= 100
          ? pfRaw / 100
          : pfRaw;

    if (kwh == null && kw == null) {
      issues.push({
        row: i + 1,
        raw: line.slice(0, 80),
        reason: "Missing numeric kWh/kW value",
      });
      continue;
    }
    if ((kwh != null && kwh < 0) || (kw != null && kw < 0)) {
      issues.push({
        row: i + 1,
        raw: line.slice(0, 80),
        reason: "Negative kWh/kW is not allowed",
      });
      continue;
    }
    if (
      (kvah != null && kvah < 0) ||
      (kvarhLag != null && kvarhLag < 0) ||
      (kvarhLead != null && kvarhLead < 0)
    ) {
      issues.push({
        row: i + 1,
        raw: line.slice(0, 80),
        reason: "Negative kVAh/kvarh is not allowed",
      });
      continue;
    }

    if (prevRawMs != null && parsedTs.wallMs < prevRawMs) {
      outOfOrderCount++;
    }
    prevRawMs = parsedTs.wallMs;

    rawRows.push({
      row: i + 1,
      wallMs: parsedTs.wallMs,
      kwh,
      kw,
      kvah,
      kva,
      kvarhLag,
      kvarhLead,
      pf,
    });
  }

  // Reading 10/01 as 10 January would load the wrong days without a word.
  if (dayFirstRows === 0 && monthFirstRows > lines.length * 0.05) {
    throw new Error(
      "The dates look like month/day/year. Use day/month/year (13/10/2026 06:15) or 2026-10-13 06:15.",
    );
  }

  if (rawRows.length < 2) {
    throw new Error(
      "Fewer than 2 valid rows remained after validation. Check timestamp and numeric columns.",
    );
  }

  // Sort chronologically
  rawRows.sort((a, b) => a.wallMs - b.wallMs);

  // One row per time. Copies that agree are merged. Copies that disagree keep the first
  // reading for energy, but the interval stays unresolved and remembers every copy, so a
  // second, higher reading can never be dropped from the peak.
  const uniqueRows: RawParsedRow[] = [];
  const conflicts = new Map<RawParsedRow, RawParsedRow[]>();
  let duplicateCount = 0;
  for (const r of rawRows) {
    if (
      uniqueRows.length > 0 &&
      uniqueRows[uniqueRows.length - 1].wallMs === r.wallMs
    ) {
      const kept = uniqueRows[uniqueRows.length - 1];
      const copies = conflicts.get(kept);
      const agrees = !copies && sameReading(kept, r);
      duplicateCount++;
      if (agrees) for (const k of READINGS) kept[k] ??= r[k];
      else if (copies) copies.push(r);
      else conflicts.set(kept, [{ ...kept }, r]);
      issues.push({
        row: r.row,
        raw: formatWallMsToBlock(r.wallMs).ts,
        reason: agrees
          ? "Duplicate timestamp skipped (same reading as the first)"
          : "Same time as an earlier row but a different reading",
      });
      continue;
    }
    uniqueRows.push(r);
  }

  if (uniqueRows.length < 2) {
    throw new Error("At least 2 unique timestamps are required.");
  }

  // Detect interval (15 or 30 min) from minimum positive delta / mode
  const deltaCounts = new Map<number, number>();
  for (let i = 1; i < uniqueRows.length; i++) {
    const mins = Math.round(
      (uniqueRows[i].wallMs - uniqueRows[i - 1].wallMs) / 60000,
    );
    if (mins > 0) deltaCounts.set(mins, (deltaCounts.get(mins) ?? 0) + 1);
  }
  const sortedDeltas = [...deltaCounts.entries()].sort((a, b) => b[1] - a[1]);
  const modalDelta = sortedDeltas[0]?.[0] ?? 15;
  const warnings: string[] = [];
  let intervalMin: 15 | 30 = 15;
  if (modalDelta === 30) {
    intervalMin = 30;
    warnings.push(
      "30-minute block interval detected. TNERC MD is integrated over 15 minutes (§3.1.1.8), so 30-minute blocks may understate true peak kVA.",
    );
  } else if (modalDelta === 15) {
    intervalMin = 15;
  } else {
    throw new Error(
      `Unsupported block interval (${modalDelta} minutes). Energy X-Ray requires 15-minute or 30-minute meter blocks.`,
    );
  }

  const blockHours = intervalMin / 60;
  const stepMs = intervalMin * 60000;
  const shiftMs = timestampLabel === "end" ? stepMs : 0;

  let kvahAnomalyCount = 0;
  let validReactiveBlocks = 0;
  let unalignedBlockCount = 0;
  let zeroBlocksCount = 0;
  let exceedCdCount = 0;
  let hasKvahDirect = false;
  let hasKvarhNet = false;

  const powerOf = (r: RawParsedRow) => {
    const kwh = r.kwh != null ? r.kwh : (r.kw ?? 0) * blockHours;
    const kw = r.kw != null && r.kwh == null ? r.kw : kwh / blockHours;
    let kvah: number | null = null;
    let rowSource: "kvah_direct" | "kvarh_net" | null = null;
    if (r.kvah != null) {
      kvah = r.kvah;
      rowSource = "kvah_direct";
    } else if (r.kva != null) {
      kvah = r.kva * blockHours;
      rowSource = "kvah_direct";
    } else if (r.kvarhLag != null || r.kvarhLead != null) {
      const lag = r.kvarhLag ?? 0;
      const lead = r.kvarhLead ?? 0;
      kvah = Math.hypot(kwh, lag - lead);
      rowSource = "kvarh_net";
    } else if (r.pf != null && r.pf > 0.05 && r.pf <= 1.0) {
      kvah = kwh / r.pf;
      rowSource = "kvah_direct";
    }
    return { kwh, kw, kvah, rowSource };
  };

  const blocks: LoadBlock[] = uniqueRows.map((r) => {
    const startMs = r.wallMs - shiftMs;
    if (startMs % stepMs !== 0) {
      unalignedBlockCount++;
    }
    const meta = formatWallMsToBlock(startMs);
    const { kwh, kw, rowSource, ...power } = powerOf(r);
    let kvah = power.kvah;

    const copies = conflicts.get(r);
    let conflictFloorKva: number | undefined;
    if (copies) {
      conflictFloorKva = Math.max(
        ...copies.map((c) => {
          const p = powerOf(c);
          return Math.max(p.kw, p.kvah != null ? p.kvah / blockHours : 0);
        }),
      );
      kvah = null;
    }

    // Impossible apparent energy (kVAh < kWh) is excluded rather than silently repaired.
    let kvahInvalid = false;
    if (kvah != null && kvah + 0.05 < kwh) {
      kvahAnomalyCount++;
      kvahInvalid = true;
      kvah = null;
    }

    if (kvah != null) {
      validReactiveBlocks++;
      if (rowSource === "kvah_direct") hasKvahDirect = true;
      else if (rowSource === "kvarh_net") hasKvarhNet = true;
    }

    const kva = kvah != null ? kvah / blockHours : null;
    const pf =
      kvah != null && kvah > 0 ? Math.min(1, Math.max(0, kwh / kvah)) : null;

    if (kwh === 0) zeroBlocksCount++;
    // Active kW is a physical lower bound on apparent kVA when kVA is missing/invalid.
    const demandLowerBoundKva = Math.max(kva ?? kw, conflictFloorKva ?? 0);
    if (contractDemandKva > 0 && demandLowerBoundKva > contractDemandKva) {
      exceedCdCount++;
    }

    return {
      tsMs: startMs,
      ts: meta.ts,
      day: meta.day,
      month: meta.month,
      dayOfWeek: meta.dayOfWeek,
      hour: meta.hour,
      kwh,
      kvah,
      kvarhLag: r.kvarhLag,
      kvarhLead: r.kvarhLead,
      kw,
      kva,
      pf,
      ...(kvahInvalid ? { kvahInvalid: true } : {}),
      ...(conflictFloorKva != null ? { conflictFloorKva } : {}),
    };
  });

  // Gap detection (never fill missing blocks!)
  const gaps: GapWindow[] = [];
  let nonAlignedCount = 0;
  for (let i = 1; i < blocks.length; i++) {
    const diffMs = blocks[i].tsMs - blocks[i - 1].tsMs;
    if (diffMs % stepMs !== 0) {
      nonAlignedCount++;
    }
    if (diffMs > stepMs) {
      const missingBlocks = Math.max(1, Math.round(diffMs / stepMs) - 1);
      gaps.push({
        startTs: formatWallMsToBlock(blocks[i - 1].tsMs + stepMs).ts,
        endTs: formatWallMsToBlock(blocks[i].tsMs - stepMs).ts,
        missingBlocks,
        missingMinutes: missingBlocks * intervalMin,
      });
    }
  }

  const startMs = blocks[0].tsMs;
  const endMs = blocks[blocks.length - 1].tsMs;
  const expectedBlocks = Math.floor((endMs - startMs) / stepMs) + 1;
  const missingBlocks = Math.max(0, expectedBlocks - blocks.length);
  const coveragePct =
    expectedBlocks > 0 ? Math.min(100, (blocks.length / expectedBlocks) * 100) : 0;
  const uniqueDays = new Set(blocks.map((b) => b.day)).size;
  const missingReactiveBlocks = Math.max(0, blocks.length - validReactiveBlocks);

  const hasReactiveData = validReactiveBlocks > 0;
  const reactiveSource: DataValidationReport["reactiveSource"] = !hasReactiveData
    ? "none"
    : hasKvahDirect
      ? "kvah_direct"
      : hasKvarhNet
        ? "kvarh_net"
        : "none";

  const skippedCount = Math.max(0, issues.length - duplicateCount);
  const count = (n: number) => n.toLocaleString("en-IN");
  if (skippedCount > 0) {
    warnings.push(
      `${count(skippedCount)} of ${count(lines.length - 1)} rows skipped because a value was missing, negative or unreadable. The first few are listed below.`,
    );
  }
  if (decimalComma) {
    warnings.push("Commas in the numbers were read as decimal points (200,5 is 200.5).");
  }
  if (uniqueDays < MIN_DAYS_TO_ANNUALISE) {
    warnings.push(
      `Only ${uniqueDays} day(s) of data. Yearly figures stretch these days over a full year, so do not rely on them. Load at least a week, or better a month.`,
    );
  }
  // Block times are IST wall clock held as UTC, so compare with "now" in IST.
  if (provenance === "measured" && endMs > Date.now() + 5.5 * 3600000 + 86400000) {
    warnings.push(
      `The last reading is dated ${blocks[blocks.length - 1].day}, which is in the future. Check the meter clock or the date column.`,
    );
  }
  const maxKw = blocks.reduce((m, b) => Math.max(m, b.kw), 0);
  if (contractDemandKva > 0 && maxKw > contractDemandKva * 10) {
    warnings.push(
      `Load reaches ${count(Math.round(maxKw))} kW, more than ten times the contract demand of ${count(contractDemandKva)} kVA. Check the units (Wh or kWh) and the contract demand.`,
    );
  }

  if (hasIgnoredMdKva) {
    warnings.push(
      "Column 'md_kva' was ignored for apparent-energy/PF calculation because maximum-demand registers do not equal interval average kVA; supply kvah, kvarh_lag, or pf instead.",
    );
  }
  if (!hasReactiveData) {
    warnings.push(
      "No valid kVAh or kvarh data found. Active energy, ToD bands, and night base load are ready, but MD (kVA) and PF findings are unavailable.",
    );
  }
  if (outOfOrderCount > 0) {
    warnings.push(
      `${outOfOrderCount} out-of-order row(s) detected and sorted chronologically.`,
    );
  }
  const conflictCount = conflicts.size;
  if (conflictCount > 0) {
    warnings.push(
      `${count(conflictCount)} ${conflictCount === 1 ? "time appears" : "times appear"} more than once with different readings. The first is used for energy, the highest for the lowest possible peak, and demand advice for ${conflictCount === 1 ? "that month" : "those months"} is withheld. Remove the wrong rows and load the file again.`,
    );
  }
  const repeated = duplicateCount - [...conflicts.values()].reduce((n, c) => n + c.length - 1, 0);
  if (repeated > 0) {
    warnings.push(
      `${repeated} duplicate timestamp(s) skipped (kept first valid reading).`,
    );
  }
  if (unalignedBlockCount > 0) {
    warnings.push(
      `${unalignedBlockCount} timestamp(s) were not aligned to the ${intervalMin}-minute billing grid (${intervalMin === 15 ? ":00/:15/:30/:45" : ":00/:30"}).`,
    );
  } else if (nonAlignedCount > 0) {
    warnings.push(
      `${nonAlignedCount} timestamp transition(s) were not aligned to the ${intervalMin}-minute grid.`,
    );
  }
  if (kvahAnomalyCount > 0) {
    warnings.push(
      `${kvahAnomalyCount} interval(s) had impossible kVAh < kWh and were excluded from apparent-power and PF math (not repaired); active kW is retained as a demand lower bound.`,
    );
  }
  const blankReactiveBlocks = Math.max(0, missingReactiveBlocks - kvahAnomalyCount - conflictCount);
  if (hasReactiveData && blankReactiveBlocks > 0) {
    warnings.push(
      `${blankReactiveBlocks} interval(s) are missing apparent power (kVAh/kvarh); active kW is used as a lower bound for demand and contract-demand reduction is withheld for affected months.`,
    );
  }
  if (missingBlocks > 0) {
    warnings.push(
      `${missingBlocks} missing block(s) across ${gaps.length} gap window(s). Missing blocks are NOT interpolated or filled.`,
    );
  }

  const hasApparentOrGridIssue =
    kvahAnomalyCount > 0 ||
    unalignedBlockCount > 0 ||
    (hasReactiveData && missingReactiveBlocks > 0);

  const status: DataValidationReport["status"] =
    coveragePct >= 95 && issues.length === 0 && !hasApparentOrGridIssue
      ? "good"
      : coveragePct >= 85
        ? "partial"
        : "poor";

  const largestGaps = [...gaps]
    .sort((a, b) => b.missingBlocks - a.missingBlocks)
    .slice(0, 12);

  return {
    blocks,
    provenance,
    label: options.label ?? fileName,
    validation: {
      fileName,
      intervalMin,
      timestampLabel,
      startTs: blocks[0].ts,
      endTs: blocks[blocks.length - 1].ts,
      daysSpanned: uniqueDays,
      totalRowsRead: lines.length - 1,
      validBlocks: blocks.length,
      expectedBlocks,
      missingBlocks,
      coveragePct,
      duplicateCount,
      conflictCount,
      outOfOrderCount,
      skippedCount,
      kvahAnomalyCount,
      zeroBlocksCount,
      exceedCdCount,
      hasReactiveData,
      reactiveSource,
      validReactiveBlocks,
      missingReactiveBlocks,
      unalignedBlockCount,
      gaps: largestGaps,
      issues: issues.slice(0, 20),
      warnings,
      status,
    },
  };
}

export function parseHeatLogCsv(text: string): HeatLogDay[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) {
    throw new Error("Heat log CSV needs a header row and at least 1 daily row.");
  }
  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map(normalizeHeader);
  const dayIdx = findColumn(headers, ["date", "day", "iso_date"]);
  const heatsIdx = findColumn(headers, ["heats", "heat_count", "num_heats"]);
  const tonnesIdx = findColumn(headers, [
    "liquid_tonnes",
    "tonnes",
    "liquid_t",
    "charge_tonnes",
    "tapped_tonnes",
  ]);
  const noteIdx = findColumn(headers, ["note", "notes", "grade", "comment"]);

  if (dayIdx === -1 || heatsIdx === -1 || tonnesIdx === -1) {
    throw new Error(
      "Heat log CSV must include columns: date, heats, liquid_tonnes.",
    );
  }

  const out: HeatLogDay[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const rawDay = cols[dayIdx] ?? "";
    let isoDay = rawDay.slice(0, 10);
    const dmy = rawDay.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
      isoDay = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) continue;
    const heats = parseNumber(cols[heatsIdx]);
    const liquidTonnes = parseNumber(cols[tonnesIdx]);
    if (heats == null || liquidTonnes == null || heats <= 0 || liquidTonnes <= 0) {
      continue;
    }
    out.push({
      day: isoDay,
      heats,
      liquidTonnes,
      note: noteIdx !== -1 ? cols[noteIdx] : undefined,
    });
  }
  if (out.length === 0) {
    throw new Error("No valid heat-log rows found.");
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

export function serializeBlocksToCsv(blocks: LoadBlock[]): string {
  const header = "timestamp,kwh,kvah,kvarh_lag,kvarh_lead";
  const rows = blocks.map((b) => {
    const kvah = b.kvah != null ? b.kvah.toFixed(2) : "";
    const lag = b.kvarhLag != null ? b.kvarhLag.toFixed(2) : "";
    const lead = b.kvarhLead != null ? b.kvarhLead.toFixed(2) : "0";
    return `${b.ts},${b.kwh.toFixed(2)},${kvah},${lag},${lead}`;
  });
  return [header, ...rows].join("\n");
}
