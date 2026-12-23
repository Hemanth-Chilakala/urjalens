/** One decision, kept beside its forecast, the result and the credit rule. */
import { hhmm, type Disruption, type SimResult, type SupervisorResponse } from "./model.ts";
import { silence, type Outcome } from "./outcome.ts";
import { advisoryTitle } from "./supervisor.ts";

const inr = (v: number) => `₹${new Intl.NumberFormat("en-IN").format(Math.abs(Math.round(v)))}`;

export interface Reply {
  id: string;
  /** What the warning was about. */
  about: string;
  at: number;
  /** The reply as UrjaLens understood it. Never the words somebody typed. */
  what: string;
  who: string;
}

export interface DecisionRecord {
  replies: Reply[];
  unanswered: number;
  /** Set when no warning was sent: why not. */
  silent: string | null;
  /** Less energy and money is positive. */
  forecast: { kwh: number; rs: number } | null;
  actual: { kwh: number; rs: number };
  /** How the result compares with the forecast, or why the two cannot be compared. */
  gap: string;
  /** What really happened, read from the run. */
  why: string[];
  credit: string;
}

function understood(r: SupervisorResponse) {
  if (r.decision === "noreply") return "No reply, so the plan was kept";
  const words = r.summary?.en;
  if (words) return words.replace(/ \((.*)\)$/, ", $1");
  return { accept: "Yes", modify: `Delay ${r.minutes ?? 0} min`, reject: "No", overtime: "Overtime approved" }[r.decision];
}

function creditReason(o: Outcome, rs: number) {
  switch (o.reason) {
    case null: return "Every check passed and the energy charge went down.";
    case "no_saving":
      return rs < -0.5 ? "The energy charge went up, so nothing counts." : "The energy charge did not change, so there is nothing to count.";
    case "late": return "The last pour came after 22:00.";
    case "incomplete": return "The order was not finished.";
    case "quality": return "A pour was outside the quality limits.";
    case "checks": return "A production, finish time or quality check failed.";
    case "meter_gap": return "The site meter had a gap, so the saving cannot be checked.";
  }
}

/** For a finished shift: `o` must be the comparison over the whole of it. */
export function decisionRecord(sim: SimResult, responses: SupervisorResponse[], disruptions: Disruption[], o: Outcome): DecisionRecord {
  const { act, none, shared } = sim;
  const actual = { kwh: o.none.kwh - o.act.kwh, rs: o.none.rs - o.act.rs };
  const answered = act.advisories.flatMap((a) => {
    const r = responses.find((x) => x.advisoryId === a.id);
    return r ? [{ a, r }] : [];
  });
  const delay = (k = -1) => act.heats[k]?.delay ?? 0;
  const holds = answered.filter(({ a }) => a.kind === "prestart_hold" && a.prediction);
  const followed = holds.filter(({ a }) => Math.abs(delay(a.heatIndex) - a.prediction!.recommendedDelay) < 1);
  const shown = followed.length ? followed : holds.slice(0, 1);
  const forecast = shown.length
    ? { kwh: shown.reduce((s, { a }) => s + a.prediction!.savingKwh, 0), rs: shown.reduce((s, { a }) => s + a.prediction!.savingRs, 0) }
    : null;

  const others = act.actions.length > followed.length;
  const first = shown[0]?.a;
  const advised = first?.prediction?.recommendedDelay;
  const off = forecast ? Math.round(actual.rs) - Math.round(forecast.rs) : 0;
  const gap = !answered.length
    ? ""
    : !forecast
      ? "This kind of warning comes without a rupee forecast."
      : !followed.length
        ? delay(first?.heatIndex) > 0
          ? `The forecast is for the advised ${advised} min. The reply was ${delay(first?.heatIndex)} min.`
          : `The forecast is for the advised ${advised} min delay, which was not used.`
        : others
          ? "The forecast covers only the delays that were followed. The result covers every reply."
          : forecast.rs > 0.5 && actual.rs < -0.5
            ? `The forecast was wrong. It expected ${inr(forecast.rs)} less, but the shift cost ${inr(actual.rs)} more.`
            : Math.abs(off) <= 1
              ? "The result matched the forecast."
              : `The saving was ${inr(off)} ${off < 0 ? "smaller" : "larger"} than forecast.`;

  const why: string[] = [];
  const stops = disruptions.filter((d) => d.kind === "mould_delay" && d.id in shared.repairMin);
  if (stops.length === 1 && holds.length <= 1) {
    const took = shared.repairMin[stops[0].id];
    const estimate = stops[0].durationMin ?? 60;
    why.push(took === estimate ? `The repair took ${took} min, as estimated.` : `The repair took ${took} min, not the estimated ${estimate}.`);
    const k = first?.heatIndex ?? -1;
    const real = none.heats[k];
    if (first && real) {
      const p = first.prediction!;
      const early = Math.round(p.mouldReady.p50) - Math.round(real.mouldReady);
      why.push(`Moulds for heat ${k + 1} were ready at ${hhmm(real.mouldReady)}, ${early ? `${Math.abs(early)} min ${early > 0 ? "before" : "after"} the forecast` : "as forecast"}.`);
      if (delay(k) > 0)
        why.push(
          real.mouldWait < 1
            ? "Metal would not have waited even with no delay. The furnace only stood empty and cooled for longer."
            : `With no delay, metal would have waited ${Math.round(real.mouldWait)} min. The forecast was ${Math.round(p.p50)} min.`,
        );
    }
  }

  return {
    replies: answered.map(({ a, r }) => ({
      id: a.id,
      about: a.kind === "prestart_hold" ? `Heat ${(a.heatIndex ?? 0) + 1}` : advisoryTitle(a),
      at: a.at,
      what: understood(r),
      who: r.decision === "noreply" ? "Nobody" : (r.via ?? "This screen"),
    })),
    unanswered: act.advisories.length - answered.length,
    silent: act.advisories.length ? null : (silence(sim, Infinity)?.why ?? "no action was worth taking."),
    forecast,
    actual,
    gap,
    why,
    credit: creditReason(o, actual.rs),
  };
}
