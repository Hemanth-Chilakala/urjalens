/* Carbon-aware solar scheduling experiment: wire types and pure helpers.
 * No React or Vite imports, so `node --experimental-strip-types --test`
 * can run model.test.mjs against this file directly (type imports only). */
import type { Band } from "../api/types";

export interface GridWindow {
  start_hour: number;
  end_hour: number;
  t_co2_per_mwh: number;
}
export interface RateWindow {
  start_hour: number;
  end_hour: number;
  rs_per_unit: number;
}
export interface UserTariff {
  name: string;
  billing_unit: "kWh" | "kVAh";
  windows: RateWindow[];
}
export interface DispatchRequest {
  solar_kwp: number;
  grid_name: string;
  grid_basis: string;
  grid_factors: GridWindow[];
  state_tariff?: UserTariff | null;
  frontier_points: number;
}
export interface GridPreset {
  key: string;
  name: string;
  basis: string;
  kind: string;
  windows: GridWindow[];
}
export interface DispatchLimits {
  max_windows: number;
  max_ef_t_per_mwh: number;
  max_rate_rs_per_unit: number;
  max_frontier_points: number;
}
export interface DispatchPresets {
  grid: GridPreset[];
  configured_tariff: {
    name: string;
    billing_unit: "kWh" | "kVAh";
    status: string;
    windows: (RateWindow & { band: string })[];
  };
  limits: DispatchLimits;
  assumptions: string[];
  constraints: string[];
}
export interface DispatchPlan {
  key: "tariff" | "carbon" | "state_tariff" | "default";
  label: string;
  objective: string;
  status: string;
  feasible: boolean;
  solver_runs: number;
  heats?: number;
  starts?: string[];
  power_supply?: number[] | null;
  furnace_kwh?: number;
  base_kwh?: number;
  pv_kwh?: number;
  pv_self_use_kwh?: number;
  pv_spilled_kwh?: number;
  pv_self_use_share?: number | null;
  furnace_on_pv_kwh?: number;
  grid_import_kwh?: number;
  energy_rs?: number;
  state_energy_rs?: number | null;
  carbon_kg?: number;
  import_ef_t_per_mwh?: number | null;
  peak_import_kw?: number;
  violations?: string[];
}
export interface FrontierPoint {
  share: number;
  cap_kg: number | null;
  status: string;
  energy_rs: number | null;
  carbon_kg: number | null;
  starts: string[];
  source: "tariff" | "frontier" | "carbon";
}
export interface DispatchResult {
  day: string;
  day_label?: string;
  n_heats: number;
  slot_minutes: number;
  heat_slots: number;
  kwh_per_heat: number;
  solar_kwp: number;
  default_plan_solar_kwp: number;
  tariff_name: string;
  grid: { name: string; basis: string; windows: GridWindow[] };
  state_tariff: (UserTariff & { user_supplied: boolean }) | null;
  plans: DispatchPlan[];
  frontier: FrontierPoint[];
  comparison: {
    carbon_saved_kg: number;
    extra_energy_rs: number;
    grid_import_change_kwh: number;
    furnace_on_pv_change_kwh: number;
    rs_per_t_co2: number | null;
    same_throughput: boolean;
    text: string;
  } | null;
  series: Record<string, number | string>[];
  bands?: Band[];
  assumptions: string[];
  constraints: string[];
  solve_ms: number;
  note: string;
  stored: boolean;
}

type Span = { start_hour: number; end_hour: number };

/** First problem with a window list, or null: contiguous, increasing,
 * 0–24 h, each value finite within [0, max]. Mirrors the server check. */
export function windowProblem<W extends Span>(
  windows: W[],
  value: (w: W) => number,
  max: number,
  maxWindows = 24,
): string | null {
  if (!windows.length || windows.length > maxWindows)
    return `Use 1 to ${maxWindows} windows.`;
  let edge = 0;
  for (const [i, w] of windows.entries()) {
    const v = value(w);
    if (![w.start_hour, w.end_hour, v].every(Number.isFinite))
      return `Row ${i + 1}: enter numbers.`;
    if (Math.abs(w.start_hour - edge) > 1e-9)
      return `Row ${i + 1} must start at ${hourLabel(edge)} (windows are contiguous).`;
    if (w.end_hour <= w.start_hour)
      return `Row ${i + 1} must end after it starts.`;
    if (v < 0 || v > max) return `Row ${i + 1}: value must be 0 to ${max}.`;
    edge = w.end_hour;
  }
  if (Math.abs(edge - 24) > 1e-9) return "The last window must end at 24:00.";
  return null;
}

/** Change one window's end hour and move the next window's start with it,
 * so the list stays contiguous. */
export function setEnd<W extends Span>(windows: W[], i: number, end: number): W[] {
  const out = windows.map((w) => ({ ...w }));
  out[i].end_hour = end;
  if (i + 1 < out.length) out[i + 1].start_hour = end;
  return out;
}

/** Split window i at its midpoint (whole hours where possible). */
export function splitWindow<W extends Span>(windows: W[], i: number): W[] {
  const w = windows[i];
  const mid = Math.round((w.start_hour + w.end_hour) / 2);
  const at = mid > w.start_hour && mid < w.end_hour ? mid : (w.start_hour + w.end_hour) / 2;
  return [
    ...windows.slice(0, i),
    { ...w, end_hour: at },
    { ...w, start_hour: at },
    ...windows.slice(i + 1),
  ];
}

/** Merge window i into the previous one (the first merges into the next). */
export function removeWindow<W extends Span>(windows: W[], i: number): W[] {
  if (windows.length <= 1) return windows;
  const out = windows.map((w) => ({ ...w }));
  if (i === 0) out[1].start_hour = 0;
  else out[i - 1].end_hour = out[i].end_hour;
  out.splice(i, 1);
  return out;
}

export const hourLabel = (h: number) => {
  const whole = Math.floor(h);
  const minutes = Math.round((h - whole) * 60);
  return `${String(whole).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

/** Only the wire fields of a grid window (API objects also carry `provenance`). */
export const gridWindow = (w: GridWindow): GridWindow => ({
  start_hour: w.start_hour,
  end_hour: w.end_hour,
  t_co2_per_mwh: w.t_co2_per_mwh,
});

/** The request body; the user tariff is sent only when enabled. */
export function buildRequest(p: {
  solarKwp: number;
  preset: Pick<GridPreset, "name" | "basis">;
  edited: boolean;
  grid: GridWindow[];
  frontierPoints: number;
  tariff: UserTariff | null;
}): DispatchRequest {
  return {
    solar_kwp: Math.max(0, p.solarKwp),
    grid_name: p.edited ? `${p.preset.name} (edited)` : p.preset.name,
    grid_basis: p.edited
      ? `User-edited scenario factors, starting from: ${p.preset.basis}`.slice(0, 400)
      : p.preset.basis.slice(0, 400),
    // Explicit fields: the server forbids extras such as a `provenance` tag.
    grid_factors: p.grid.map(gridWindow),
    frontier_points: p.frontierPoints,
    ...(p.tariff
      ? {
          state_tariff: {
            name: p.tariff.name.trim() || "User tariff",
            billing_unit: p.tariff.billing_unit,
            windows: p.tariff.windows.map((w) => ({
              start_hour: w.start_hour,
              end_hour: w.end_hour,
              rs_per_unit: w.rs_per_unit,
            })),
          },
        }
      : {}),
  };
}

/** Stable key of a request, to tell whether the shown result is stale. */
export const requestKey = (r: DispatchRequest) => JSON.stringify(r);

/** Rs per t CO2 of moving from the tariff plan to another plan; null when
 * that plan saves (almost) no CO2. */
export function abatementCost(
  tariff: Pick<DispatchPlan, "energy_rs" | "carbon_kg">,
  other: Pick<DispatchPlan, "energy_rs" | "carbon_kg">,
): number | null {
  if (
    tariff.energy_rs == null ||
    tariff.carbon_kg == null ||
    other.energy_rs == null ||
    other.carbon_kg == null
  )
    return null;
  const saved = tariff.carbon_kg - other.carbon_kg;
  if (saved <= 0.5) return null;
  return (other.energy_rs - tariff.energy_rs) / (saved / 1000);
}

/** Frontier points with numbers, ordered from the tariff plan to the carbon plan. */
export const frontierRows = (f: FrontierPoint[]) =>
  f.filter(
    (p): p is FrontierPoint & { energy_rs: number; carbon_kg: number } =>
      p.energy_rs != null && p.carbon_kg != null,
  );
