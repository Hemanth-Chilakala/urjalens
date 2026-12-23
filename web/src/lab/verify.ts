/** Same-condition comparison and per-action verification history. */
import {
  GRID_EF_KG_PER_KWH,
  HORIZON,
  QUALITY,
  SHIFT_END,
  TARIFF,
  TEMP,
  hhmm,
  type ActionRec,
  type Advisory,
  type BranchResult,
  type SimResult,
  type SupervisorResponse,
} from "./model.ts";
import { applyShift, compare } from "./outcome.ts";

export interface Totals {
  kwh: number;
  rs: number;
  co2: number;
  furnaceKwh: number;
  compressorKwh: number;
  holdMin: number;
  mouldWaitMin: number;
  heats: number;
  /** Liquid metal tapped. */
  tonnes: number;
  /** Castings before rejects (liquid x casting yield). */
  castingTonnes: number;
  /** Saleable castings after rejects. */
  goodTonnes: number;
  /** Taps whose dip reading fell outside the QA window. */
  qaFails: number;
  rejectKg: number;
  lastPour: number;
  overtimeMin: number;
  peak15Kw: number;
}

export function totals(b: BranchResult, upTo: number): Totals {
  const end = Math.max(0, Math.min(HORIZON, Math.floor(upTo)));
  let kwh = 0;
  let rs = 0;
  let co2 = 0;
  let furnaceKwh = 0;
  let compressorKwh = 0;
  let peak15Kw = 0;
  let win = 0;
  for (let m = 0; m < end; m++) {
    kwh += b.series.incomer[m] / 60;
    rs += b.series.cost[m];
    co2 += b.series.co2[m];
    furnaceKwh += b.series.furnace[m] / 60;
    compressorKwh += b.series.compressor[m] / 60;
    win += b.series.incomer[m];
    if (m >= 15) win -= b.series.incomer[m - 15];
    if (m >= 14) peak15Kw = Math.max(peak15Kw, win / 15);
  }
  const done = b.heats.filter((h) => h.tapEnd >= 0 && h.tapEnd <= end);
  const tonnes = done.reduce((s, h) => s + h.tonnes, 0);
  const castingTonnes = tonnes * QUALITY.castingYield;
  const rejectKg = done.reduce(
    (s, h) => s + h.tonnes * QUALITY.castingYield * 1000 * (h.rejectPct / 100),
    0,
  );
  const qaFails = done.filter((h) => !(h.dipReading >= TEMP.qaMin && h.dipReading <= TEMP.qaMax)).length;
  const lastPour = done.length ? done[done.length - 1].tapEnd : 0;
  return {
    kwh,
    rs,
    co2,
    furnaceKwh,
    compressorKwh,
    holdMin: done.reduce((s, h) => s + h.holdMin, 0),
    mouldWaitMin: done.reduce((s, h) => s + h.mouldWait, 0),
    heats: done.length,
    tonnes,
    castingTonnes,
    goodTonnes: castingTonnes - rejectKg / 1000,
    qaFails,
    rejectKg,
    lastPour,
    overtimeMin: Math.max(0, lastPour - SHIFT_END),
    peak15Kw,
  };
}

/** Billing demand stays at the contract floor while the recorded MD is below it. */
export const demandNote = (peakKw: number) => {
  const kva = peakKw / TARIFF.powerFactor;
  return kva < TARIFF.demandFloorKva
    ? `Peak 15-min demand ${Math.round(kva)} kVA stays below the ${TARIFF.demandFloorKva} kVA billing floor, so the demand charge is the same in both branches.`
    : `Peak 15-min demand ${Math.round(kva)} kVA exceeds the ${TARIFF.demandFloorKva} kVA floor: demand charges would differ (not included in ₹ above).`;
};

export type VStatus =
  | "awaiting"
  | "tracking"
  | "verified"
  | "estimated"
  | "unverifiable"
  | "declined"
  | "withheld"
  | "info";

export interface VRow {
  id: string;
  advisory: Advisory;
  response?: SupervisorResponse;
  action?: ActionRec;
  status: VStatus;
  kwh?: number;
  rs?: number;
  co2?: number;
  evidence: string;
}

const sumDiff = (a: Float64Array, b: Float64Array, from: number, to: number, perMin = 1) => {
  let s = 0;
  for (let m = Math.max(0, from); m < Math.min(HORIZON, to); m++) s += (a[m] - b[m]) / perMin;
  return s;
};

/** Fraction of [from, to) covered by a meter, and the uncovered minutes. */
function coverage(ok: Uint8Array, from: number, to: number) {
  const gaps: number[] = [];
  for (let m = Math.max(0, from); m < Math.min(HORIZON, to); m++) if (!ok[m]) gaps.push(m);
  const n = Math.max(1, to - from);
  return { share: 1 - gaps.length / n, gaps };
}

const inManual = (actions: ActionRec[], m: number) =>
  actions.some(
    (a) =>
      a.kind === "meter_loss" &&
      a.manualWindow &&
      m >= a.manualWindow[0] &&
      m < a.manualWindow[1],
  );

export function verificationRows(
  sim: SimResult,
  responses: SupervisorResponse[],
  cursor: number,
): VRow[] {
  const { act, none, shared } = sim;
  const actions = act.actions.filter((a) => a.respondedAt <= cursor);
  const rows: VRow[] = [];
  for (const adv of act.advisories) {
    if (adv.at > cursor) continue;
    const response = responses.find((r) => r.advisoryId === adv.id && r.at <= cursor);
    const action = actions.find((a) => a.advisoryId === adv.id);
    const row: VRow = { id: adv.id, advisory: adv, response, action, status: "awaiting", evidence: "" };
    rows.push(row);
    if (!response) {
      row.evidence = "Awaiting the supervisor's reply.";
      continue;
    }
    if (response.decision === "reject" || response.decision === "noreply") {
      row.status = "declined";
      row.evidence =
        response.reason === "cannot_wait"
          ? "Supervisor: the furnace can't wait. It started as planned, so no saving is credited."
          : response.decision === "noreply"
          ? "No reply before the deadline: the plan was followed. Nothing to verify."
          : "Supervisor declined: no action taken, nothing to verify.";
      continue;
    }
    if (!action) {
      row.evidence = "Reply logged; the action takes effect shortly.";
      continue;
    }
    if (action.kind === "prestart_hold") {
      const k = action.heatIndex ?? 0;
      const a = act.heats[k];
      const n = none.heats[k];
      // A delay also moves the heats after it, so the action owns every heat up to
      // the next accepted delay. Adjacent rows then never count a minute twice.
      const next = actions.find((x) => x.kind === "prestart_hold" && (x.heatIndex ?? 0) > k);
      let to = (next?.heatIndex ?? Math.max(act.heats.length, act.targetHeats)) - 1;
      const tapped = (i: number) =>
        [act.heats[i], none.heats[i]].every((h) => h && h.tapEnd >= 0 && h.tapEnd <= cursor);
      if (cursor >= HORIZON - 1) while (to > k && !tapped(to)) to--;
      if (!a || !n || !tapped(to)) {
        row.status = "tracking";
        row.evidence = `The delay also moves later heats. Result once heat ${to + 1} is tapped in both branches.`;
        continue;
      }
      const span = (b: BranchResult) => [k ? b.heats[k - 1].tapEnd : 0, b.heats[to].tapEnd];
      const used = (b: BranchResult, price?: Float64Array) => {
        const [from, end] = span(b);
        let s = 0;
        for (let m = from; m < end; m++) s += (b.series.furnace[m] / 60) * (price ? price[m] : 1);
        return s;
      };
      row.kwh = used(none) - used(act);
      row.rs = used(none, shared.price) - used(act, shared.price);
      row.co2 = row.kwh * GRID_EF_KG_PER_KWH;
      const qaOk = a.dipReading >= TEMP.qaMin && a.dipReading <= TEMP.qaMax;
      const base =
        `Furnace energy for heat${to > k ? `s ${k + 1}-${to + 1}` : ` ${k + 1}`}, lining reheat included. ` +
        `Heat ${k + 1}: metal waited ${Math.round(a.mouldWait)} min for moulds vs ${Math.round(n.mouldWait)} min in the twin; ` +
        `hold ${Math.round(a.holdMin)} vs ${Math.round(n.holdMin)} min; tap dip ${a.dipReading} °C (${qaOk ? "inside" : "outside"} QA window); tapped ${hhmm(a.tapStart)} vs ${hhmm(n.tapStart)}.`;
      const end = act.heats[to].tapEnd;
      const cov = coverage(shared.furnaceMeterOk, a.decisionAt, end);
      if (!qaOk || a.rejectPct > n.rejectPct + 1e-9) {
        row.status = "withheld";
        row.evidence = `${base} Not credited: quality is worse than the twin (${
          !qaOk ? "dip outside window" : `reject ${a.rejectPct.toFixed(1)}% vs ${n.rejectPct.toFixed(1)}%`
        }).`;
      } else if (cov.share >= 1) {
        row.status = "verified";
        row.evidence = `${base} Furnace meter covered every minute.`;
      } else if (cov.gaps.every((m) => inManual(actions, m))) {
        row.status = "estimated";
        row.evidence = `${base} Furnace meter gap ${hhmm(cov.gaps[0])}-${hhmm(cov.gaps[cov.gaps.length - 1] + 1)} bridged by manual panel readings.`;
      } else if (coverage(shared.incomerMeterOk, a.decisionAt, end).share >= 1) {
        row.status = "estimated";
        row.evidence = `${base} Furnace meter gap ${hhmm(cov.gaps[0])}-${hhmm(cov.gaps[cov.gaps.length - 1] + 1)}: estimated as incomer minus sub-meters (about ±8%).`;
      } else {
        row.status = "unverifiable";
        row.evidence = `${base} Furnace and incomer meters both had gaps: the saving cannot be checked against meter data.`;
      }
      continue;
    }
    if (action.channel === "compressor") {
      const from = action.effectFrom;
      if (cursor < from + 15) {
        row.status = "tracking";
        row.evidence = `Effect starts ${hhmm(from)}; evidence after 15 min of compressor data.`;
        continue;
      }
      row.kwh = sumDiff(none.series.compressor, act.series.compressor, from, cursor, 60);
      row.rs = 0;
      for (let m = from; m < Math.min(cursor, HORIZON); m++)
        row.rs += ((none.series.compressor[m] - act.series.compressor[m]) / 60) * shared.price[m];
      row.co2 = row.kwh * GRID_EF_KG_PER_KWH;
      const mins = Math.min(cursor, HORIZON) - from;
      const avg = (s: Float64Array) => {
        let v = 0;
        for (let m = from; m < Math.min(cursor, HORIZON); m++) v += s[m];
        return v / Math.max(1, mins);
      };
      row.status = "verified";
      row.evidence = `Compressor sub-meter, ${mins} min since ${hhmm(from)}: ${avg(act.series.compressor).toFixed(1)} kW vs ${avg(none.series.compressor).toFixed(1)} kW in the twin. Running total; grows while the twin's waste continues.`;
      continue;
    }
    if (action.channel === "incomer") {
      const from = action.effectFrom;
      const lastA = act.heats.reduce((m, h) => Math.max(m, h.tapEnd), 0);
      const lastN = none.heats.reduce((m, h) => Math.max(m, h.tapEnd), 0);
      const doneAll =
        act.heats.length >= act.targetHeats &&
        act.heats.every((h) => h.tapEnd >= 0) &&
        Math.max(lastA, lastN) <= cursor;
      const to = Math.min(cursor, HORIZON);
      row.kwh = sumDiff(none.series.incomer, act.series.incomer, from, to, 60);
      row.rs = sumDiff(none.series.cost, act.series.cost, from, to);
      row.co2 = row.kwh * GRID_EF_KG_PER_KWH;
      const dn = none.heats.filter((h) => h.tapEnd >= 0 && h.tapEnd <= to).length;
      const da = act.heats.filter((h) => h.tapEnd >= 0 && h.tapEnd <= to).length;
      const base = `Incomer since ${hhmm(from)}: ${da} heats poured vs ${dn} in the twin. Includes any other action in this window.`;
      if (!doneAll) {
        row.status = "tracking";
        row.evidence = `${base} Final once the re-planned heats are poured.`;
        continue;
      }
      const gate = creditGate(totals(none, to), totals(act, to));
      if (!gate.credited) {
        row.status = "withheld";
        row.evidence = `${base} Not credited: ${gate.checks
          .filter((c) => !c.ok)
          .map((c) => c.detail)
          .join(" ")}`;
        continue;
      }
      const cov = coverage(shared.incomerMeterOk, from, to);
      row.status = cov.share >= 1 ? "verified" : "estimated";
      row.evidence = `${base} Last pour ${hhmm(lastA)} vs ${hhmm(lastN)}.${cov.share >= 1 ? "" : " Incomer gap bridged by summing sub-meters."}`;
      continue;
    }
    if (action.kind === "meter_loss" && action.manualWindow) {
      const [a, b] = action.manualWindow;
      const n = cursor < a ? 0 : Math.floor((Math.min(cursor, b) - a) / 15) + 1;
      row.status = "info";
      row.evidence = `${n} manual panel reading${n === 1 ? "" : "s"} logged (${hhmm(a)}-${hhmm(b)}). Used to bridge the gap when verifying furnace actions.`;
      continue;
    }
    row.status = "info";
    row.evidence = "Acknowledged. Solar is identical in both branches, so it does not change the comparison.";
  }
  const shift = compare(sim, cursor);
  for (const row of rows) applyShift(row, shift, cursor >= HORIZON - 1);
  return rows.sort((x, y) => y.advisory.at - x.advisory.at);
}

export interface CreditCheck {
  id: "production" | "delivery" | "qa";
  label: string;
  ok: boolean;
  detail: string;
}

/**
 * Savings are credited only when the intervention branch made at least as
 * many heats and good castings, finished no later past the shift end, and had
 * no worse quality than the no-intervention twin over the same window.
 */
export function creditGate(none: Totals, act: Totals) {
  const checks: CreditCheck[] = [
    {
      id: "production",
      label: "Same or more good castings",
      ok: act.heats >= none.heats && act.goodTonnes >= none.goodTonnes - 1e-6,
      detail: `${act.heats} vs ${none.heats} heats; ${act.goodTonnes.toFixed(2)} vs ${none.goodTonnes.toFixed(2)} t good castings.`,
    },
    {
      id: "delivery",
      label: act.overtimeMin > 0 || none.overtimeMin > 0 ? "No extra overtime past 22:00" : "Finished by 22:00",
      ok: act.overtimeMin <= none.overtimeMin,
      detail:
        act.overtimeMin > 0 || none.overtimeMin > 0
          ? `Overtime past 22:00: ${Math.round(act.overtimeMin)} vs ${Math.round(none.overtimeMin)} min.`
          : `Both branches pour inside the shift (${hhmm(act.lastPour)} vs ${hhmm(none.lastPour)}).`,
    },
    {
      id: "qa",
      label: "QA no worse",
      ok: act.qaFails <= none.qaFails && act.rejectKg <= none.rejectKg + 0.5,
      detail: `Dips outside window ${act.qaFails} vs ${none.qaFails}; expected rejects ${Math.round(act.rejectKg)} vs ${Math.round(none.rejectKg)} kg.`,
    },
  ];
  return { credited: checks.every((c) => c.ok), checks };
}
