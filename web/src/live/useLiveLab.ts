/** Connects the running lab to the phones: publishes what happens, applies replies. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HORIZON, hhmm, type Advisory } from "../lab/model.ts";
import { NO_REPLY, confirmOffer, quickReplies, unclearWords, validateReply } from "../lab/supervisor.ts";
import type { Lab } from "../lab/useLab.ts";
import type { StoryState } from "../lab/useStory.ts";
import { compare } from "../lab/outcome.ts";
import { HostLink, sameAnswer, type LinkState, type SettleMeta } from "./host.ts";
import { Referee } from "./referee.ts";
import { liveAdvisory, liveOutcome } from "./messages.ts";
import { fromRelay, keptKey, relayDecides, type Kept } from "./decision.ts";
import type { LivePhase } from "./protocol.ts";

/** The offline HTML file has no server, and fixture builds have no relay. */
export const phonesPossible = () => location.protocol.startsWith("http") && import.meta.env.VITE_USE_FIXTURES !== "1";

export function useLiveLab(lab: Lab, story: StoryState["now"], pending: Advisory | undefined) {
  const [enabled] = useState(phonesPossible);
  const [link, setLink] = useState<LinkState>({ status: enabled ? "opening" : "unavailable", view: null, at: 0 });
  const [session, setSession] = useState(0);
  const [vote, setVote] = useState(false);
  const [voteSeconds, setVoteSeconds] = useState(20);
  const host = useRef<HostLink | null>(null);
  const [runKey] = useState(() => Math.random().toString(36).slice(2, 8));

  useEffect(() => {
    if (!enabled) return;
    setLink({ status: "opening", view: null, at: 0 });
    const h = new HostLink(setLink);
    host.current = h;
    void h.start();
    return () => h.stop();
  }, [enabled, session]);

  const newCode = useCallback(() => {
    void host.current?.close();
    setSession((s) => s + 1);
  }, []);

  const open = link.status === "open";
  const code = link.view?.code;
  const idOf = useCallback((a: Advisory) => `${runKey}${lab.run}.${a.id}`, [runKey, lab.run]);

  const ended = lab.cursor >= HORIZON - 1;
  const phase: LivePhase = pending
    ? "alert"
    : story
      ? ({ fail: "running", warn: story.advised ? "alert" : "running", decide: "finishing", run: "finishing", result: "result" } as const)[story.step]
      : !lab.disruptions.length || lab.cursor === 0
        ? "waiting"
        : ended
          ? "result"
          : "running";

  // Everything a phone needs is sent again after a reconnect or a new code, and again while
  // the relay does not take it, as long as it is still what the lab shows. The relay keeps the
  // round, its answers and its clock for the same run and warning, so sending again is safe.
  const latest = useRef(lab);
  latest.current = lab;
  const pendingId = pending && idOf(pending);
  useEffect(() => {
    const h = host.current;
    if (!open || !code || !h) return;
    const l = latest.current;
    let current = true;
    void h.publish(
      {
        run: `${runKey}.${l.run}`,
        state: { phase, clock: hhmm(l.cursor) },
        advisory: pending && pendingId ? { ...liveAdvisory(pending, pendingId), mode: vote ? "vote" : "first", vote_s: voteSeconds } : undefined,
        outcome: phase === "result" ? liveOutcome(compare(l.sim, HORIZON)) : undefined,
      },
      () => current && host.current === h,
    );
    return () => {
      current = false;
    };
    // `pending` is covered by its id; its object identity changes on every simulation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, code, lab.run, phase, pendingId, vote, voteSeconds]);

  // One decision per room, run and warning, whichever screen gives it.
  const [, redraw] = useState(0);
  const ref = useRef<Referee | null>(null);
  if (!ref.current) ref.current = new Referee(() => redraw((n) => n + 1));
  const referee = ref.current;
  const pendingNow = useRef(pendingId);
  pendingNow.current = pendingId;
  referee.current = () => pendingNow.current;
  // Reset, a new shift or a new code: replies still on their way belong to something else.
  useEffect(() => referee.invalidate(), [referee, lab.run, session]);

  // Replies coming in: each reply is validated once, and the same decision drives
  // the relay, phone acknowledgement, engine, history and result screen.
  const reading = useRef(new Set<string>());
  /** What this screen validated, by round and typed attempt or by its own answer, so a decision the poll brings first keeps its words and reason. */
  const validated = useRef(new Map<string, Kept>());
  const { respond, respondValidated, lang } = lab;
  const round = link.view?.round;
  const holding = !!round && referee.holding(round.id);
  useEffect(() => referee.seen(round, open), [referee, round, open]);
  useEffect(() => {
    if (!pending || !round || round.id !== pendingId) return;
    if (referee.applied.has(round.id)) return;
    const d = round.decision;
    // The relay holds the decision; this screen shows that one, whoever gave it. Only an answer
    // of this screen still waiting for the relay is left to the referee.
    if (d && !(d.by === "lab" && referee.holding(round.id))) {
      const act = fromRelay(pending, round, lang, (k) => validated.current.get(k));
      if (!act) return;
      referee.applied.add(round.id);
      if (act.skip) lab.skip(pending);
      else respondValidated(pending, act.decision, act.text, lang, act.via);
      return;
    }
    if (d) return;
    for (const t of round.texts) {
      const key = `${round.id} ${t.label} ${t.rev}`;
      if (reading.current.has(key)) continue;
      reading.current.add(key);
      const token = referee.token();
      const res = validateReply(pending, t.text, lang);
      if (!res.ok) {
        respond(pending, t.text, lang, t.label);
        const note = res.parsed.reason ? unclearWords(pending, res.parsed) : undefined;
        const offer = confirmOffer(pending, res.parsed);
        void host.current?.readText(round.id, t.label, false, { note, offer, rev: t.rev }).then(() => reading.current.delete(key));
        continue;
      }
      const meta = {
        summary: res.decision.summary,
        decision_kind: res.decision.decision,
        minutes: res.decision.minutes,
        start_clock: res.decision.startAt != null ? hhmm(res.decision.startAt) : undefined,
        reason: res.decision.reason,
        rev: t.rev,
      };
      validated.current.set(keptKey.text(round.id, t.label, t.rev), { decision: res.decision, text: t.text });
      const advisory = pending;
      void host.current?.readText(round.id, t.label, true, meta).then((view) => {
        reading.current.delete(key);
        const chosen = view?.round?.decision;
        // The same room, shift and warning, still waiting: anything else must not take this answer.
        if (chosen?.by === "phone" && chosen.label === t.label && referee.valid(token, round.id, view?.round?.id)) {
          referee.applied.add(round.id);
          respondValidated(advisory, res.decision, t.text, lang, t.label);
        }
      });
    }
  }, [round, pending, pendingId, respond, respondValidated, lang, referee, lab.skip, holding]);

  /** A room is open, so a phone may answer this warning too, even before one is known: the relay decides. */
  const remote = relayDecides(enabled, link);
  const decideHere = useCallback(
    (a: Advisory, apply: () => void, option: string | null, meta: SettleMeta, kept?: Kept) => {
      const rid = idOf(a);
      const h = host.current;
      if (kept && remote && !referee.applied.has(rid) && !referee.holding(rid)) validated.current.set(keptKey.lab(rid), kept);
      referee.decide(
        rid,
        apply,
        () => h?.settleFirst(rid, option, meta) ?? Promise.resolve("unknown" as const),
        remote,
        open,
        (d) => sameAnswer(d, option, meta),
      );
    },
    [idOf, referee, remote, open],
  );

  /** Answer from this screen; phones then see the normalised decision only. */
  const answerHere = useCallback(
    (a: Advisory, text: string) => {
      const res = validateReply(a, text, lang);
      if (!res.ok) return respond(a, text, lang);
      const i = quickReplies(a, lang).findIndex((q) => q.text === text);
      decideHere(
        a,
        () => respondValidated(a, res.decision, text, lang),
        i >= 0 ? `r${i}` : null,
        {
          summary: res.decision.summary,
          decision_kind: res.decision.decision,
          minutes: res.decision.minutes,
          start_clock: res.decision.startAt != null ? hhmm(res.decision.startAt) : undefined,
          reason: res.decision.reason,
        },
        { decision: res.decision, text },
      );
      return true;
    },
    [respond, respondValidated, lang, decideHere],
  );
  /** Continue without a reply: the plan stays as it is, on every screen. */
  const skipHere = useCallback(
    (a: Advisory) => decideHere(a, () => lab.skip(a), null, { summary: NO_REPLY, decision_kind: "noreply" }),
    [lab, decideHere],
  );

  // While this screen's answer waits for the relay: after 8 s, offer to carry on without the phones.
  const waitingMs = referee.waiting();
  const [, tick] = useState(0);
  useEffect(() => {
    if (waitingMs === null) return;
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [waitingMs === null]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The relay normally answers in a blink; only a wait somebody can notice is explained on screen. */
  const slow = waitingMs !== null && waitingMs > 700;
  const held: "waiting" | "unreachable" | null = waitingMs === null ? null : waitingMs > 8000 ? "unreachable" : "waiting";
  // While this screen's answer is being settled the timeline may not move back or start again:
  // the answer belongs to the warning on screen now.
  lab.hold.current = held !== null;
  /** Retire this room for the run, then apply the answer here only. Phones see the room close. */
  const goSolo = useCallback(() => referee.goSolo(newCode), [referee, newCode]);

  return useMemo(
    () => ({ enabled, link, vote, setVote, voteSeconds, setVoteSeconds, newCode, answerHere, skipHere, held, slow, goSolo }),
    [enabled, link, vote, voteSeconds, newCode, answerHere, skipHere, held, slow, goSolo],
  );
}
export type LiveLab = ReturnType<typeof useLiveLab>;

/** Whole seconds left in a running vote, counted locally between updates. */
export function useVoteSeconds(live: LiveLab) {
  const left = live.link.view?.round?.seconds_left ?? null;
  const { at } = live.link;
  const [, tick] = useState(0);
  useEffect(() => {
    if (left === null) return;
    const t = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [left]);
  return left === null ? null : Math.max(0, Math.ceil(left - (performance.now() - at) / 1000));
}

