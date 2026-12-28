/** Connects the running lab to the phones: publishes what happens, applies replies. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HORIZON, hhmm, type Advisory } from "../lab/model.ts";
import { NO_REPLY, confirmOffer, quickReplies, unclearWords, validateReply, type ValidatedDecision } from "../lab/supervisor.ts";
import type { Lab } from "../lab/useLab.ts";
import type { StoryState } from "../lab/useStory.ts";
import { compare } from "../lab/outcome.ts";
import { HostLink, type LinkState } from "./host.ts";
import { liveAdvisory, liveOutcome, optionText } from "./messages.ts";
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

  // Everything a phone needs is sent again after a reconnect or a new code;
  // the relay keeps answers already given to the same warning.
  const announced = useRef("");
  const latest = useRef(lab);
  latest.current = lab;
  const pendingId = pending && idOf(pending);
  useEffect(() => {
    if (!open || !code) return;
    const l = latest.current;
    const run = `${code} ${l.run}`;
    void host.current?.publish({
      clear: announced.current !== run,
      state: { phase, clock: hhmm(l.cursor) },
      advisory: pending && pendingId ? { ...liveAdvisory(pending, pendingId), mode: vote ? "vote" : "first", vote_s: voteSeconds } : undefined,
      outcome: phase === "result" ? liveOutcome(compare(l.sim, HORIZON)) : undefined,
    });
    announced.current = run;
    // `pending` is covered by its id; its object identity changes on every simulation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, code, lab.run, phase, pendingId, vote, voteSeconds]);

  // Replies coming in: each reply is validated once, and the same decision drives
  // the relay, phone acknowledgement, engine, history and result screen.
  const reading = useRef(new Set<string>());
  const applied = useRef(new Set<string>());
  const { respond, respondValidated, lang } = lab;
  const round = link.view?.round;
  useEffect(() => {
    if (!pending || !round || round.id !== pendingId) return;
    if (applied.current.has(round.id)) return;
    const d = round.decision;
    if (d && d.by !== "lab") {
      const via = d.by === "vote" ? `Room vote (${round.tally[d.option ?? ""] ?? 0} of ${round.votes}${d.tie ? ", tie" : ""})` : (d.label ?? "Phone");
      if (d.option) {
        const text = optionText(pending, d.option, lang);
        if (text) {
          const res = validateReply(pending, text, lang);
          if (res.ok) {
            applied.current.add(round.id);
            respondValidated(pending, res.decision, text, lang, via);
          }
        }
      } else if (d.kind && d.kind !== "noreply" && d.summary) {
        const startAt =
          pending.kind === "prestart_hold" && pending.prediction
            ? pending.prediction.powerOnAt + (d.minutes ?? (d.kind === "accept" ? pending.prediction.recommendedDelay : 0))
            : undefined;
        const validated: ValidatedDecision = {
          decision: d.kind,
          minutes: d.minutes ?? undefined,
          startAt,
          summary: d.summary,
        };
        applied.current.add(round.id);
        respondValidated(pending, validated, d.summary[lang], lang, via);
      }
      return;
    }
    for (const t of round.texts) {
      const key = `${round.id} ${t.label}`;
      if (d || reading.current.has(key)) continue;
      reading.current.add(key);
      const res = validateReply(pending, t.text, lang);
      if (!res.ok) {
        respond(pending, t.text, lang, t.label);
        const note = res.parsed.reason ? unclearWords(pending, res.parsed) : undefined;
        const offer = confirmOffer(pending, res.parsed);
        void host.current?.readText(round.id, t.label, false, note || offer ? { note, offer } : undefined).then(() => reading.current.delete(key));
        continue;
      }
      const meta = {
        summary: res.decision.summary,
        decision_kind: res.decision.decision,
        minutes: res.decision.minutes,
        start_clock: res.decision.startAt != null ? hhmm(res.decision.startAt) : undefined,
      };
      void host.current?.readText(round.id, t.label, true, meta).then((view) => {
        reading.current.delete(key);
        const chosen = view?.round?.decision;
        if (chosen?.by === "phone" && chosen.label === t.label && !applied.current.has(round.id)) {
          applied.current.add(round.id);
          respondValidated(pending, res.decision, t.text, lang, t.label);
        }
      });
    }
  }, [round, pending, pendingId, respond, respondValidated, lang]);

  // What this screen decides goes through the relay first, so a phone that answered a moment
  // earlier wins, and the room, the run and the warning get exactly one decision.
  const settling = useRef(new Set<string>());
  const pendingNow = useRef(pendingId);
  pendingNow.current = pendingId;
  const decideHere = useCallback(
    async (a: Advisory, apply: () => void, option: string | null, meta?: Parameters<HostLink["settle"]>[2]) => {
      const rid = idOf(a);
      if (applied.current.has(rid) || settling.current.has(rid)) return;
      if (!open) {
        applied.current.add(rid);
        return apply();
      }
      settling.current.add(rid);
      const ours = (await host.current?.settleFirst(rid, option, meta)) ?? true;
      settling.current.delete(rid);
      // A phone's answer was applied while this one travelled, or the shift moved on.
      if (applied.current.has(rid) || pendingNow.current !== rid) return;
      // Somebody else got there first; the reply effect above applies theirs.
      if (!ours) return;
      applied.current.add(rid);
      apply();
    },
    [open, idOf],
  );

  /** Answer from this screen; phones then see the normalised decision only. */
  const answerHere = useCallback(
    (a: Advisory, text: string) => {
      const res = validateReply(a, text, lang);
      if (!res.ok) return respond(a, text, lang);
      const i = quickReplies(a, lang).findIndex((q) => q.text === text);
      void decideHere(a, () => respondValidated(a, res.decision, text, lang), i >= 0 ? `r${i}` : null, {
        summary: res.decision.summary,
        decision_kind: res.decision.decision,
        minutes: res.decision.minutes,
        start_clock: res.decision.startAt != null ? hhmm(res.decision.startAt) : undefined,
      });
      return true;
    },
    [respond, respondValidated, lang, decideHere],
  );
  /** Continue without a reply: the plan stays as it is, on every screen. */
  const skipHere = useCallback(
    (a: Advisory) => void decideHere(a, () => lab.skip(a), null, { summary: NO_REPLY, decision_kind: "noreply" }),
    [lab, decideHere],
  );

  return useMemo(
    () => ({ enabled, link, vote, setVote, voteSeconds, setVoteSeconds, newCode, answerHere, skipHere }),
    [enabled, link, vote, voteSeconds, newCode, answerHere, skipHere],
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
