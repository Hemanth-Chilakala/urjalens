/** Connects the running lab to the phones: publishes what happens, applies replies. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HORIZON, hhmm, type Advisory } from "../lab/model.ts";
import { parseReply, quickReplies } from "../lab/supervisor.ts";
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

  // Replies coming in.
  const reading = useRef(new Set<string>());
  const { respond, lang } = lab;
  const round = link.view?.round;
  useEffect(() => {
    if (!pending || !round || round.id !== pendingId) return;
    const d = round.decision;
    if (d && d.by !== "lab") {
      const text = d.option ? optionText(pending, d.option, lang) : d.text;
      const via = d.by === "vote" ? `Room vote (${round.tally[d.option ?? ""] ?? 0} of ${round.votes}${d.tie ? ", tie" : ""})` : (d.label ?? "Phone");
      if (text) respond(pending, text, lang, via);
      return;
    }
    for (const t of round.texts) {
      const key = `${round.id} ${t.label}`;
      if (d || reading.current.has(key)) continue;
      reading.current.add(key);
      const understood = parseReply(t.text, pending.kind, !!pending.replan?.overtime).decision !== "unclear";
      if (!understood) respond(pending, t.text, lang, t.label);
      void host.current?.readText(round.id, t.label, understood).then(() => reading.current.delete(key));
    }
  }, [round, pending, pendingId, respond, lang]);

  /** Answer from this screen; phones then see that the lab decided. */
  const answerHere = useCallback(
    (a: Advisory, text: string) => {
      const ok = respond(a, text);
      if (ok && open) {
        const i = quickReplies(a, lang).findIndex((q) => q.text === text);
        void host.current?.settle(idOf(a), i >= 0 ? `r${i}` : null);
      }
      return ok;
    },
    [respond, open, lang, idOf],
  );
  const skipHere = useCallback(
    (a: Advisory) => {
      lab.skip(a);
      if (open) void host.current?.settle(idOf(a), null);
    },
    [lab, open, idOf],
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
