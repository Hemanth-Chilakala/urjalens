/**
 * Turning the relay's decision into what the lab applies. Plain functions, so they can be
 * tested without React or a network.
 */
import type { Advisory, Lang } from "../lab/model.ts";
import { validateReply, type ValidatedDecision } from "../lab/supervisor.ts";
import type { LinkState } from "./host.ts";
import { optionText } from "./messages.ts";
import type { Decision, HostView } from "./protocol.ts";

type Round = NonNullable<HostView["round"]>;
export interface Kept {
  decision: ValidatedDecision;
  text: string;
}

/**
 * A room is open, so a phone may join and answer at any moment, even when none is known yet:
 * the relay decides who was first. With no room the lab applies its own answer at once.
 */
export const relayDecides = (enabled: boolean, link: LinkState) =>
  enabled && !!link.view && (link.status === "open" || link.status === "reconnecting");

/** Where the lab keeps what it validated itself: its own answer, or one typed attempt from a phone. */
export const keptKey = {
  lab: (rid: string) => `${rid} lab`,
  text: (rid: string, label: string | null, rev: number | null | undefined) => `${rid} ${label ?? ""} ${rev ?? ""}`,
};

/** The relay's decision says the same as one this screen validated. */
const same = (d: Decision, v: ValidatedDecision) => d.kind === v.decision && (d.minutes ?? undefined) === v.minutes;

export type Apply = { skip: true } | { skip: false; decision: ValidatedDecision; text: string; via?: string };

/**
 * What the lab applies for the relay's decision on `round`, whoever gave it. The words and the
 * reason this screen validated are kept, so a decision brought by a poll before the lab's own
 * read returned keeps them. Anything else is rebuilt from the relay's own content.
 */
export function fromRelay(pending: Advisory, round: Round, lang: Lang, kept: (key: string) => Kept | undefined): Apply | null {
  const d = round.decision;
  if (!d) return null;
  // A phone or this screen chose to carry on without answering.
  if (d.kind === "noreply") return { skip: true };
  const via =
    d.by === "lab" ? undefined : d.by === "vote" ? `Room vote (${round.tally[d.option ?? ""] ?? 0} of ${round.votes}${d.tie ? ", tie" : ""})` : (d.label ?? "Phone");
  const mine = kept(d.by === "lab" ? keptKey.lab(round.id) : keptKey.text(round.id, d.label, d.rev));
  if (mine && (d.by !== "lab" || same(d, mine.decision))) return { skip: false, ...mine, via };
  if (d.option) {
    const text = optionText(pending, d.option, lang);
    const res = text ? validateReply(pending, text, lang) : null;
    return res?.ok ? { skip: false, decision: res.decision, text: text!, via } : null;
  }
  if (!d.kind || !d.summary) return null;
  const startAt =
    pending.kind === "prestart_hold" && pending.prediction
      ? pending.prediction.powerOnAt + (d.minutes ?? (d.kind === "accept" ? pending.prediction.recommendedDelay : 0))
      : undefined;
  return {
    skip: false,
    decision: { decision: d.kind, minutes: d.minutes ?? undefined, startAt, summary: d.summary, reason: d.reason ?? undefined },
    text: d.summary[lang],
    via,
  };
}
