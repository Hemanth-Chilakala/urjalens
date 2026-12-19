import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { simulate } from "./engine.ts";
import {
  HORIZON,
  LATENCY,
  type Advisory,
  type Disruption,
  type DisruptionKind,
  type Lang,
  type SupervisorResponse,
} from "./model.ts";
import { ackMessage, parseReply, unclearMessage } from "./supervisor.ts";

export const SPEEDS = [5, 15, 30, 60] as const;
export const DEFAULT_SEED = 2026;

export interface ChatLine {
  id: string;
  at: number;
  from: "urjalens" | "supervisor" | "system";
  text: string;
  advisoryId?: string;
}

/** A scripted incident day the judge can load; events fire at their own times. */
export const GUIDED_SCRIPT: Omit<Disruption, "id">[] = [
  { kind: "mould_delay", at: 140, durationMin: 60 },
  { kind: "compressor_idle", at: 250 },
  { kind: "meter_loss", at: 330, durationMin: 40, meter: "furnace" },
  { kind: "tariff", at: 420, startHour: 17, magnitude: 1.5 },
  { kind: "air_leak", at: 480, magnitude: 1.5 },
  { kind: "urgent_order", at: 560, magnitude: 1 },
];

export function useLab() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [disruptions, setDisruptions] = useState<Disruption[]>([]);
  const [responses, setResponses] = useState<SupervisorResponse[]>([]);
  const [cursor, setCursor] = useState(0);
  const [liveEdge, setLiveEdge] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(15);
  const [lang, setLang] = useState<Lang>("en");
  const [chatExtra, setChatExtra] = useState<ChatLine[]>([]);
  const resumeAfterReply = useRef(false);
  const counter = useRef(0);
  const exact = useRef(0);

  const sim = useMemo(
    () => simulate({ seed, disruptions, responses }),
    [seed, disruptions, responses],
  );

  const answered = useMemo(() => new Set(responses.map((r) => r.advisoryId)), [responses]);
  const pending = useMemo(
    () => sim.act.advisories.find((a) => a.at <= cursor && !answered.has(a.id)),
    [sim, cursor, answered],
  );
  const nextUnanswered = useCallback(
    (from: number) =>
      sim.act.advisories
        .filter((a) => !answered.has(a.id) && a.at >= from)
        .sort((a, b) => a.at - b.at)[0],
    [sim, answered],
  );

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const from = exact.current;
      let next = Math.min(HORIZON - 1, from + speed / 10);
      const adv = nextUnanswered(Math.floor(from));
      let stop = next >= HORIZON - 1;
      if (adv && adv.at <= next) {
        next = adv.at;
        stop = true;
        resumeAfterReply.current = true;
      }
      exact.current = next;
      const m = Math.floor(next);
      setCursor(m);
      setLiveEdge((e) => Math.max(e, m));
      if (stop) setPlaying(false);
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, speed, nextUnanswered]);

  const play = useCallback(() => {
    if (cursor >= HORIZON - 1) return;
    if (pending) return;
    exact.current = cursor;
    setPlaying(true);
  }, [cursor, pending]);

  const pause = useCallback(() => {
    resumeAfterReply.current = false;
    setPlaying(false);
  }, []);

  const reset = useCallback(() => {
    setPlaying(false);
    resumeAfterReply.current = false;
    setDisruptions([]);
    setResponses([]);
    setChatExtra([]);
    setCursor(0);
    setLiveEdge(0);
    exact.current = 0;
  }, []);

  const scrub = useCallback(
    (t: number) => {
      setPlaying(false);
      resumeAfterReply.current = false;
      const clamped = Math.max(0, Math.min(liveEdge, Math.round(t)));
      exact.current = clamped;
      setCursor(clamped);
    },
    [liveEdge],
  );

  /** Advance to the next minute with something new, or by `step`. */
  const stepBy = useCallback(
    (step: number) => {
      setPlaying(false);
      const target = Math.max(0, Math.min(HORIZON - 1, cursor + step));
      if (step < 0) return scrub(target);
      const adv = nextUnanswered(cursor + 1);
      const t = adv && adv.at <= target ? adv.at : target;
      exact.current = t;
      setCursor(t);
      setLiveEdge((e) => Math.max(e, t));
    },
    [cursor, nextUnanswered, scrub],
  );

  const atLiveEdge = cursor === liveEdge;

  const inject = useCallback(
    (kind: DisruptionKind, params: Partial<Disruption>) => {
      if (!atLiveEdge || pending) return;
      counter.current += 1;
      setDisruptions((d) => [
        ...d,
        { ...params, kind, at: cursor, id: `${kind}-${counter.current}` },
      ]);
    },
    [atLiveEdge, pending, cursor],
  );

  const loadScript = useCallback(() => {
    reset();
    setDisruptions(
      GUIDED_SCRIPT.map((e, i) => ({ ...e, id: `script-${e.kind}-${i + 1}` })),
    );
  }, [reset]);

  const replayDelay = useCallback(() => {
    reset();
    const scenario = {
      seed: 7, responses: [],
      disruptions: [{ id:"mould-test", kind:"mould_delay" as const, at:85, durationMin:60 }],
    };
    const event = simulate(scenario).act.advisories.find(a=>a.kind==="prestart_hold");
    setSeed(scenario.seed);
    setDisruptions(scenario.disruptions);
    exact.current = event?.at ?? 85;
    setCursor(exact.current);
    setLiveEdge(exact.current);
  },[reset]);

  const respond = useCallback(
    (adv: Advisory, text: string, replyLang: Lang = lang) => {
      const parsed = parseReply(text, adv.kind, !!adv.replan?.overtime);
      const at = adv.at + LATENCY.replyMin;
      if (parsed.decision === "unclear") {
        setChatExtra((c) => [
          ...c,
          { id: `u-${c.length}`, at: adv.at, from: "supervisor", text, advisoryId: adv.id },
          { id: `q-${c.length}`, at: adv.at, from: "urjalens", text: unclearMessage(adv, replyLang), advisoryId: adv.id },
        ]);
        return false;
      }
      setResponses((r) => [
        ...r.filter((x) => x.advisoryId !== adv.id),
        {
          advisoryId: adv.id,
          at,
          decision: parsed.decision,
          minutes: "minutes" in parsed ? parsed.minutes : undefined,
          text,
          lang: replyLang,
        },
      ]);
      if (resumeAfterReply.current) {
        resumeAfterReply.current = false;
        exact.current = cursor;
        setPlaying(true);
      }
      return true;
    },
    [lang, cursor],
  );

  const skip = useCallback(
    (adv: Advisory) => {
      setResponses((r) => [
        ...r,
        { advisoryId: adv.id, at: adv.deadline, decision: "noreply", text: "(no reply)", lang },
      ]);
    },
    [lang],
  );

  /** Chat transcript up to the cursor: advisory, reply, acknowledgement. */
  const chat = useMemo(() => {
    const lines: ChatLine[] = [];
    for (const a of sim.act.advisories) {
      if (a.at > cursor) continue;
      lines.push({ id: `a-${a.id}`, at: a.at, from: "urjalens", text: a.id, advisoryId: a.id });
      for (const x of chatExtra) if (x.advisoryId === a.id) lines.push(x);
      const r = responses.find((x) => x.advisoryId === a.id);
      if (r) {
        if (r.decision !== "noreply")
          lines.push({ id: `r-${a.id}`, at: r.at, from: "supervisor", text: r.text, advisoryId: a.id });
        lines.push({
          id: `k-${a.id}`,
          at: r.at,
          from: r.decision === "noreply" ? "system" : "urjalens",
          text: ackMessage(a, r.decision, r.lang, r.at, r.minutes),
          advisoryId: a.id,
        });
      }
    }
    return lines;
  }, [sim, cursor, responses, chatExtra]);

  return {
    seed,
    setSeed: (s: number) => {
      reset();
      setSeed(s);
    },
    disruptions,
    responses,
    sim,
    cursor,
    liveEdge,
    atLiveEdge,
    playing,
    speed,
    setSpeed,
    lang,
    setLang,
    pending,
    chat,
    play,
    pause,
    reset,
    scrub,
    stepBy,
    inject,
    loadScript,
    replayDelay,
    respond,
    skip,
  };
}

export type Lab = ReturnType<typeof useLab>;
