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
import { ackMessage, confirmOffer, validateReply, type ValidatedDecision } from "./supervisor.ts";

export const SPEEDS = [5, 15, 30, 60] as const;
export const DEFAULT_SEED = 2026;

/** Per-shift disruption ID counter; reset with the shift so repeated runs match. */
export function createIdCounter() {
  let n = 0;
  return {
    next(kind: DisruptionKind) {
      n += 1;
      return `${kind}-${n}`;
    },
    reset() {
      n = 0;
    },
    value: () => n,
  };
}

export interface ChatLine {
  id: string;
  at: number;
  from: "urjalens" | "supervisor" | "system";
  text: string;
  advisoryId?: string;
  /** Set when the reply came from a phone or a vote. */
  via?: string;
  /** A reply to tap that settles what the typed one left open. */
  offer?: { label: string; text: string };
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
  const counter = useRef<ReturnType<typeof createIdCounter> | null>(null);
  if (!counter.current) counter.current = createIdCounter();
  const exact = useRef(0);
  /** Goes up whenever a new shift starts, so phones can tell runs apart. */
  const [run, setRun] = useState(0);
  const glideTimer = useRef(0);
  const glideDone = useRef<((arrived: boolean) => void) | null>(null);
  /**
   * Set while an answer to the open warning is being settled with the phones. The timeline may
   * then not move back, jump or start again, so the answer always lands on the warning it was for.
   */
  const hold = useRef(false);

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

  const stopGlide = useCallback((arrived = false) => {
    window.clearInterval(glideTimer.current);
    glideDone.current?.(arrived);
    glideDone.current = null;
  }, []);
  useEffect(() => () => stopGlide(), [stopGlide]);

  /**
   * Move the clock to `to` for the staged story, passing over any advisory on
   * the way. Resolves false when something else took over the clock.
   */
  const glide = useCallback(
    (to: number, minPerSec: number) => {
      stopGlide();
      setPlaying(false);
      const from = exact.current;
      const started = performance.now();
      return new Promise<boolean>((resolve) => {
        glideDone.current = resolve;
        const step = () => {
          const at = Math.min(to, from + ((performance.now() - started) / 1000) * minPerSec);
          exact.current = at;
          setCursor(Math.floor(at));
          setLiveEdge((e) => Math.max(e, Math.floor(at)));
          if (at >= to) stopGlide(true);
        };
        glideTimer.current = window.setInterval(step, 60);
        step();
      });
    },
    [stopGlide],
  );

  const play = useCallback(() => {
    stopGlide();
    if (cursor >= HORIZON - 1) return;
    if (pending) return;
    exact.current = cursor;
    setPlaying(true);
  }, [cursor, pending, stopGlide]);

  const pause = useCallback(() => {
    stopGlide();
    resumeAfterReply.current = false;
    setPlaying(false);
  }, [stopGlide]);

  const reset = useCallback(() => {
    if (hold.current) return false;
    stopGlide();
    counter.current!.reset();
    setRun((r) => r + 1);
    setPlaying(false);
    resumeAfterReply.current = false;
    setDisruptions([]);
    setResponses([]);
    setChatExtra([]);
    setCursor(0);
    setLiveEdge(0);
    exact.current = 0;
    return true;
  }, [stopGlide]);

  const scrub = useCallback(
    (t: number) => {
      if (hold.current) return;
      stopGlide();
      setPlaying(false);
      resumeAfterReply.current = false;
      const clamped = Math.max(0, Math.min(liveEdge, Math.round(t)));
      exact.current = clamped;
      setCursor(clamped);
    },
    [liveEdge, stopGlide],
  );

  /** Advance to the next minute with something new, or by `step`. */
  const stepBy = useCallback(
    (step: number) => {
      stopGlide();
      setPlaying(false);
      const target = Math.max(0, Math.min(HORIZON - 1, cursor + step));
      if (step < 0) return scrub(target);
      const adv = nextUnanswered(cursor + 1);
      const t = adv && adv.at <= target ? adv.at : target;
      exact.current = t;
      setCursor(t);
      setLiveEdge((e) => Math.max(e, t));
    },
    [cursor, nextUnanswered, scrub, stopGlide],
  );

  const atLiveEdge = cursor === liveEdge;

  const inject = useCallback(
    (kind: DisruptionKind, params: Partial<Disruption>) => {
      if (!atLiveEdge || pending) return;
      // A staged story brings its own ids, and two stops must never share a repair time.
      let id = counter.current!.next(kind);
      while (disruptions.some((d) => d.id === id)) id = counter.current!.next(kind);
      setDisruptions((d) => [
        ...d,
        { ...params, kind, at: cursor, id },
      ]);
    },
    [atLiveEdge, pending, cursor, disruptions],
  );

  const loadScript = useCallback(() => {
    if (!reset()) return;
    setDisruptions(
      GUIDED_SCRIPT.map((e, i) => ({ ...e, id: `script-${e.kind}-${i + 1}` })),
    );
  }, [reset]);

  /** Start a prepared shift with the clock already at `from`. */
  const begin = useCallback(
    (nextSeed: number, events: Disruption[], from: number) => {
      if (!reset()) return;
      setSeed(nextSeed);
      setDisruptions(events);
      exact.current = from;
      setCursor(from);
      setLiveEdge(from);
    },
    [reset],
  );

  const respondValidated = useCallback(
    (adv: Advisory, validated: ValidatedDecision, text: string, replyLang: Lang = lang, via?: string) => {
      const at = adv.at + LATENCY.replyMin;
      setResponses((r) => [
        ...r.filter((x) => x.advisoryId !== adv.id),
        {
          advisoryId: adv.id,
          at,
          decision: validated.decision,
          minutes: validated.minutes,
          startAt: validated.startAt,
          summary: validated.summary,
          text,
          lang: replyLang,
          reason: validated.reason,
          via,
        },
      ]);
      if (resumeAfterReply.current) {
        resumeAfterReply.current = false;
        exact.current = cursor;
        setPlaying(true);
      }
    },
    [lang, cursor],
  );

  const respond = useCallback(
    (adv: Advisory, text: string, replyLang: Lang = lang, via?: string) => {
      const result = validateReply(adv, text, replyLang);
      if (!result.ok) {
        const o = confirmOffer(adv, result.parsed);
        const offer = o && !via ? { label: o.label[replyLang], text: o.text[replyLang] } : undefined;
        setChatExtra((c) => [
          ...c,
          { id: `u-${c.length}`, at: adv.at, from: "supervisor", text, advisoryId: adv.id, via },
          { id: `q-${c.length}`, at: adv.at, from: "urjalens", text: result.message, advisoryId: adv.id, offer },
        ]);
        return false;
      }
      respondValidated(adv, result.decision, text, replyLang, via);
      return true;
    },
    [lang, respondValidated],
  );

  /**
   * Carry on without a reply: "no reply" is logged at the deadline and nothing changes. Before a
   * furnace start that means it starts as planned; for any other request nothing is done.
   */
  const skip = useCallback(
    (adv: Advisory) => {
      setResponses((r) => [
        ...r.filter((x) => x.advisoryId !== adv.id),
        { advisoryId: adv.id, at: adv.deadline, decision: "noreply", text: "(no reply)", lang },
      ]);
      if (resumeAfterReply.current) {
        resumeAfterReply.current = false;
        exact.current = cursor;
        setPlaying(true);
      }
    },
    [lang, cursor],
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
          lines.push({ id: `r-${a.id}`, at: r.at, from: "supervisor", text: r.text, advisoryId: a.id, via: r.via });
        lines.push({
          id: `k-${a.id}`,
          at: r.at,
          from: r.decision === "noreply" ? "system" : "urjalens",
          text: ackMessage(a, r.decision, r.lang, r.at, r.minutes, r.reason),
          advisoryId: a.id,
        });
      }
    }
    return lines;
  }, [sim, cursor, responses, chatExtra]);

  return {
    seed,
    setSeed: (s: number) => {
      if (reset()) setSeed(s);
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
    begin,
    glide,
    run,
    hold,
    respond,
    respondValidated,
    skip,
  };
}

export type Lab = ReturnType<typeof useLab>;
