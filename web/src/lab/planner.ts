/**
 * Re-plan of the remaining heats. Dynamic programme over (heat, furnace free
 * minute) on a 5-minute start grid. Lexicographic objective: complete as many
 * heats as the end limit allows, then minimise expected energy cost (melt at
 * its ToD price, holding, standby and reheating a cooled lining), monetised extra rejects from long holds and
 * auxiliary load kept on past 22:00. Mould readiness uses the P50 forecast.
 */
import {
  AUX,
  CHEM_HOLD,
  COMPRESSOR,
  FURNACE,
  OVERTIME_LIMIT,
  QUALITY,
  SHIFT_END,
  TEMP,
  hhmm,
  rejectPct,
  type Guardrail,
  type PlanResult,
  type PlannedHeat,
  type ThermalParams,
} from "./model.ts";
import { energyRs } from "./predict.ts";
import { MAX_EMPTY_MIN, THERMAL, cycleKwh, cycleRs, heatCycle, tailRs } from "./thermal.ts";

export interface PlanInput {
  from: number;
  freeAt: number;
  /** When the furnace was last emptied; freeAt when left out. */
  prevTapEnd?: number;
  thermal?: ThermalParams;
  /** False: the furnace is not confirmed safe to wait, so no heat starts later than it must. */
  mayWait?: boolean;
  unavailableUntil: number;
  firstHeat: number;
  heatCount: number;
  tonnes: number;
  mouldP50: number[];
  pricePre: Float64Array;
  endLimit: number;
}

const DROP_PENALTY = 1e7;
const MAX_LOOKAHEAD = 240;

/** Typical auxiliary load that stays on while a heat runs past 22:00. */
export const OVERTIME_AUX_KW =
  AUX.sandRunKw +
  AUX.fettlingKw +
  AUX.dustKw +
  AUX.lightingKw +
  AUX.coolingOnKw +
  COMPRESSOR.ratedKw * COMPRESSOR.demandLineRunning +
  COMPRESSOR.unloadedKw * (1 - COMPRESSOR.demandLineRunning);

/** Heat k started at `start`, with the furnace empty since `prevEnd`. Same heat cycle as the simulator. */
export function plannedHeat(input: PlanInput, k: number, start: number, prevEnd: number): PlannedHeat {
  const th = input.thermal ?? THERMAL.base;
  const kwh = input.tonnes * FURNACE.secMeltKwhPerT;
  const c = heatCycle(
    {
      prevEnd,
      start,
      delay: 0,
      kwh,
      chem: CHEM_HOLD.nominal,
      mouldReady: input.mouldP50[k] ?? 0,
      tempMeltEnd: TEMP.meltEnd,
    },
    th,
  );
  return {
    heatIndex: k,
    start,
    powerOn: c.powerOn,
    meltEnd: c.meltEnd,
    tap: c.tapStart,
    end: c.tapEnd,
    wait: c.wait,
    hold: c.tapStart - c.meltEnd,
    costRs: cycleRs(input.pricePre, c, prevEnd, th),
    kwh: cycleKwh(c, kwh, prevEnd, th),
  };
}

const rejectRs = (h: PlannedHeat, tonnes: number) =>
  ((rejectPct(h.hold) - QUALITY.baseRejectPct) / 100) *
  tonnes *
  1000 *
  QUALITY.castingYield *
  QUALITY.rejectRsPerKg;

const overtimeRs = (pre: Float64Array, prevEnd: number, end: number) =>
  energyRs(pre, OVERTIME_AUX_KW, Math.max(prevEnd, SHIFT_END), Math.max(end, SHIFT_END));

function summarise(heats: PlannedHeat[], dropped: number[]): PlanResult {
  return {
    heats,
    dropped,
    costRs: heats.reduce((s, h) => s + h.costRs, 0),
    kwh: heats.reduce((s, h) => s + h.kwh, 0),
    lastEnd: heats.length ? heats[heats.length - 1].end : 0,
  };
}

export function planRemaining(input: PlanInput): PlanResult {
  const n = input.heatCount - input.firstHeat;
  if (n <= 0) return summarise([], []);
  const emptied = (j: number, f: number) => (j ? f : (input.prevTapEnd ?? f));
  const memo = new Map<number, { v: number; s: number; end: number }>();
  const V = (j: number, f: number): number => {
    if (j === n) return f < SHIFT_END ? tailRs(input.pricePre, f) : 0;
    const key = j * 8192 + f;
    const hit = memo.get(key);
    if (hit) return hit.v;
    const k = input.firstHeat + j;
    const s0 = Math.max(f, input.from, input.unavailableUntil);
    // A chosen wait may not leave the furnace empty past the permissible time.
    const lastStart =
      input.mayWait === false
        ? s0
        : Math.min(s0 + MAX_LOOKAHEAD, Math.max(s0, emptied(j, f) + MAX_EMPTY_MIN - FURNACE.chargeMin));
    let best = DROP_PENALTY * (n - j);
    let bestS = -1;
    let bestEnd = f;
    let c = Math.ceil(s0 / 5) * 5;
    if (c === s0) c += 5;
    for (let s = s0; s <= lastStart; s = s === s0 ? c : s + 5) {
      const h = plannedHeat(input, k, s, emptied(j, f));
      if (h.end > input.endLimit) break;
      const v =
        h.costRs +
        rejectRs(h, input.tonnes) +
        overtimeRs(input.pricePre, f, h.end) +
        0.01 * (s - s0) +
        V(j + 1, h.end);
      if (v < best) {
        best = v;
        bestS = s;
        bestEnd = h.end;
      }
    }
    memo.set(key, { v: best, s: bestS, end: bestEnd });
    return best;
  };
  V(0, input.freeAt);
  const heats: PlannedHeat[] = [];
  const dropped: number[] = [];
  let f = input.freeAt;
  for (let j = 0; j < n; j++) {
    const m = memo.get(j * 8192 + f);
    if (!m || m.s < 0) {
      for (let r = j; r < n; r++) dropped.push(input.firstHeat + r);
      break;
    }
    const h = plannedHeat(input, input.firstHeat + j, m.s, emptied(j, f));
    heats.push(h);
    f = h.end;
  }
  return summarise(heats, dropped);
}

/** The same model applied to an existing plan (starts are earliest decision times). */
export function evaluatePlan(input: PlanInput, starts: number[]): PlanResult {
  const heats: PlannedHeat[] = [];
  const dropped: number[] = [];
  let f = input.freeAt;
  let emptiedAt = input.prevTapEnd ?? f;
  for (let k = input.firstHeat; k < input.heatCount; k++) {
    const p = starts[k];
    if (p == null || !Number.isFinite(p)) {
      dropped.push(k);
      continue;
    }
    const s = Math.max(p, f, input.from, input.unavailableUntil);
    const h = plannedHeat(input, k, s, emptiedAt);
    heats.push(h);
    f = h.end;
    emptiedAt = f;
  }
  return summarise(heats, dropped);
}

export interface GuardContext {
  targetHeats: number;
  completedHeats: number;
  inProgress: boolean;
  inProgressEnd: number;
  tonnes: number;
  dips: { ok: number; total: number };
}

export function guardrails(plan: PlanResult, g: GuardContext): Guardrail[] {
  const planned = g.completedHeats + (g.inProgress ? 1 : 0) + plan.heats.length;
  const short = Math.max(0, g.targetHeats - planned);
  const lastEnd = Math.max(plan.lastEnd, g.inProgress ? g.inProgressEnd : 0);
  const maxHold = plan.heats.reduce((m, h) => Math.max(m, h.hold), 0);
  const worst = plan.heats.find((h) => h.hold === maxHold);
  const rej = rejectPct(maxHold);
  const bath = TEMP.meltEnd - TEMP.driftPerMin * maxHold;
  const out: Guardrail[] = [
    {
      id: "production",
      label: "Production",
      status: short === 0 ? "pass" : "fail",
      detail:
        short === 0
          ? `${planned} of ${g.targetHeats} heats planned: ${(planned * g.tonnes).toFixed(1)} t liquid, about ${(planned * g.tonnes * QUALITY.castingYield * (1 - rejectPct(maxHold) / 100)).toFixed(1)} t good castings.`
          : `Short by ${short} heat${short > 1 ? "s" : ""} (${(short * g.tonnes).toFixed(2)} t). Needs supervisor sign-off.`,
    },
    {
      id: "completion",
      label: "Completion",
      status:
        short > 0 || lastEnd > OVERTIME_LIMIT
          ? "fail"
          : lastEnd <= SHIFT_END
            ? "pass"
            : "warn",
      detail:
        lastEnd <= SHIFT_END
          ? `Last pour ends ${hhmm(lastEnd)}, inside the 22:00 shift end.`
          : `Last pour ends ${hhmm(lastEnd)}: ${Math.round(lastEnd - SHIFT_END)} min past 22:00 (overtime crew and auxiliaries).`,
    },
    {
      id: "reject",
      label: "Reject risk",
      status: rej <= QUALITY.baseRejectPct ? "pass" : rej <= 2.6 ? "warn" : "fail",
      detail: worst
        ? `Longest planned hold ${Math.round(maxHold)} min (heat ${worst.heatIndex + 1}): expected reject ${rej.toFixed(1)}% vs ${QUALITY.baseRejectPct.toFixed(1)}% base.`
        : "No heats left to plan.",
    },
    {
      id: "qa",
      label: "QA temperature",
      status:
        g.dips.ok < g.dips.total ? "fail" : bath >= TEMP.reheatBelow ? "pass" : "warn",
      detail:
        `Dip readings inside ${TEMP.qaMin}-${TEMP.qaMax} °C on ${g.dips.ok} of ${g.dips.total} taps so far. ` +
        (bath >= TEMP.reheatBelow
          ? `Planned holds keep the bath above ${TEMP.reheatBelow} °C before the tap dip.`
          : `Heat ${(worst?.heatIndex ?? 0) + 1} would fall to about ${Math.round(bath)} °C: reheat and a second dip before pouring.`),
    },
  ];
  return out;
}
