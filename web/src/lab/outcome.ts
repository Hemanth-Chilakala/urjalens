/** Whether a shift's saving may be credited: one rule for the whole lab. */
import type { OutcomeReason } from "../live/protocol.ts";
import { TARIFF, type HeatRec, type QuietReason, type SimResult } from "./model.ts";
import { creditGate, totals, type CreditCheck, type Totals, type VRow } from "./verify.ts";

export interface Outcome {
  none: Totals;
  act: Totals;
  checks: CreditCheck[];
  credited: boolean;
  /** Whether UrjaLens sent any advice in the window. */
  advised: boolean;
  /** Why no saving is credited; null when it is. */
  reason: OutcomeReason | null;
  /** Why no warning was sent, when none was. */
  quiet: QuietReason | null;
}

/**
 * The single rule for crediting a saving, used by the verdict, the phone's
 * result screen and every row of the action history.
 */
export function compare(sim: SimResult, upTo: number): Outcome {
  const none = totals(sim.none, upTo);
  const act = totals(sim.act, upTo);
  const gate = creditGate(none, act);
  const reason: OutcomeReason | null =
    act.heats < sim.act.targetHeats || none.heats < sim.none.targetHeats
      ? "incomplete"
      : act.overtimeMin > 0
        ? "late"
        : act.qaFails
          ? "quality"
          : !gate.credited
            ? "checks"
            : sim.shared.incomerMeterOk.subarray(0, upTo).includes(0)
              ? "meter_gap"
              : none.rs - act.rs <= 0.005
                ? "no_saving"
                : null;
  const advised = sim.act.advisories.some((a) => a.at <= upTo);
  return {
    none,
    act,
    checks: gate.checks,
    credited: reason === null,
    advised,
    reason,
    quiet: advised ? null : (silence(sim, upTo)?.quiet ?? null),
  };
}

const SHIFT_FAILED: Record<Exclude<OutcomeReason, "incomplete" | "meter_gap">, string> = {
  late: "the shift ran late",
  quality: "a pour on this shift missed the quality limits",
  checks: "the shift failed its production or quality check",
  no_saving: "the shift's energy charge did not go down",
};

/** A row may only read as credited when the whole shift is eligible. */
export function applyShift(row: VRow, shift: Outcome, over: boolean) {
  if (row.status !== "verified" && row.status !== "estimated") return;
  const what = row.action?.kind === "prestart_hold" ? "This delay" : "This action";
  const { reason } = shift;
  if (!reason) return;
  if (reason === "incomplete" && !over) {
    row.status = "tracking";
    row.evidence += " Credit is decided when the shift is complete.";
  } else if (reason === "meter_gap") {
    row.status = "estimated";
    row.evidence += " The site meter had a gap, so the shift saving is not credited.";
  } else {
    row.status = "withheld";
    const why = reason === "incomplete" ? "the order was not finished" : SHIFT_FAILED[reason];
    row.evidence = `${what} used ${(row.kwh ?? 0) >= 0 ? "less" : "more"}, but ${why}, so no saving is credited. ${row.evidence}`;
  }
}

export interface Sources {
  /** kWh less (positive) or more (negative) than without the decision. */
  holding: number;
  reheat: number;
  standby: number;
  other: number;
  /** Rupees from using less energy, at the normal price, and from using it in cheaper hours. */
  energyRs: number;
  timingRs: number;
}

/** Splits the difference between two finished shifts. The parts add up to the totals. */
export function sources(sim: SimResult, o: Outcome, upTo: number): Sources {
  const kwh = o.none.kwh - o.act.kwh;
  const part = (f: (h: HeatRec) => number) =>
    sim.act.heats.reduce((sum, a, k) => {
      const n = sim.none.heats[k];
      const both = n && a.tapEnd >= 0 && n.tapEnd >= 0 && Math.max(a.tapEnd, n.tapEnd) <= upTo;
      return both ? sum + f(n) - f(a) : sum;
    }, 0);
  const holding = part((h) => h.kwhHold + h.reheatKwh);
  const reheat = part((h) => h.kwhRestart);
  // Everything else the furnace drew is standby power, inside a delay or between heats.
  const furnace = o.none.furnaceKwh - o.act.furnaceKwh;
  const standby = furnace - part((h) => h.kwh - h.kwhStandby);
  const energyRs = kwh * TARIFF.energyRsPerKwh;
  return { holding, reheat, standby, other: kwh - holding - reheat - standby, energyRs, timingRs: o.none.rs - o.act.rs - energyRs };
}

/** Why no timing advice was given: a label for the risk card and the rest of "No message sent: ...". */
export const QUIET: Record<QuietReason, { label: string; why: string }> = {
  low_risk: { label: "No action needed", why: "a long wait for moulds is unlikely." },
  furnace_unknown: { label: "No advice: furnace state unknown", why: "nobody has confirmed that the furnace is hot, empty and cleared to wait." },
  furnace_not_ready: { label: "No advice: furnace not cleared to wait", why: "the furnace is not cleared to wait." },
  no_slack: { label: "No advice: no spare time", why: "the shift has no spare time, so a later start would only delay delivery." },
  idle_limit: { label: "No advice: empty for too long", why: "the furnace would stand empty for too long." },
  no_net_saving: { label: "No advice: nothing to gain", why: "waiting would cost more than it saves, counting the power to reheat the lining." },
};

/** The latest heat UrjaLens looked at and chose not to message about. */
export function silence(sim: SimResult, cursor: number) {
  const seen = sim.act.heats.filter((h) => h.prediction && h.decisionAt <= cursor);
  const last = seen[seen.length - 1];
  // A long wait that gets no advice says more than a heat that was never at risk.
  const risky = seen.filter((h) => h.prediction!.quiet && h.prediction!.quiet !== "low_risk");
  const h = risky[risky.length - 1] ?? last;
  const quiet = h?.prediction?.quiet;
  return quiet ? { heat: h.index, at: h.decisionAt, risk: h.prediction!.pOver10, quiet, why: QUIET[quiet].why } : null;
}
