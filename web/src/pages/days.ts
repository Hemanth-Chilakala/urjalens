import { useMV } from "../api/client";
import type { MV } from "../api/types";
import { num } from "../lib/format";
/** The counted days, always stated with their split, never as a bare number. */
export function daySplit(d?: MV) {
  const mix = d?.money?.sample_mix;
  const counted = d?.verified_window?.days ?? d?.money?.days;
  if (!mix || counted == null) return null;
  const window = mix.total_production_days + mix.total_idle_days;
  return {
    counted,
    window,
    production: mix.retained_production_days,
    idle: mix.retained_idle_days,
    /** "16 counted days in the last 29: 12 production days and 4 idle days, all after the fixes" */
    text: `${num(counted)} counted days in the last ${num(window)}: ${num(mix.retained_production_days)} production days and ${num(mix.retained_idle_days)} idle days, all after the fixes`,
    short: `${num(counted)} counted days in the last ${num(window)} (${num(mix.retained_production_days)} production, ${num(mix.retained_idle_days)} idle)`,
  };
}
export const useDaySplit = () => daySplit(useMV().data);
