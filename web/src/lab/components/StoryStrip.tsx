import { useEffect, useRef, useState } from "react";
import { Check, Smartphone } from "lucide-react";
import { useVoteSeconds, type LiveLab } from "../../live/useLiveLab.ts";
import { verdict } from "../../live/verdict.ts";
import { liveOutcome } from "../../live/messages.ts";
import { HORIZON, hhmm } from "../model.ts";
import type { Lab } from "../useLab.ts";
import type { Step, StoryState } from "../useStory.ts";
import { compare, silence } from "../outcome.ts";

const STEPS: [Step, string][] = [
  ["fail", "Moulds fail"],
  ["warn", "Warning"],
  ["decide", "Decision"],
  ["run", "Same shift, twice"],
  ["result", "Result"],
];

/** One sentence for the current moment, read out by screen readers too. */
function narration(lab: Lab, story: StoryState["now"]) {
  const adv = lab.sim.act.advisories[0];
  const event = lab.disruptions[0];
  if (!story) return "";
  switch (story.step) {
    case "fail": {
      const poured = lab.sim.act.heats.filter((h) => h.tapEnd >= 0 && h.tapEnd <= lab.cursor).length;
      return lab.cursor < event.at
        ? poured ? `The shift has run normally so far. ${poured} heats are poured.` : "The shift starts normally. Heat 1 is melting."
        : `${hhmm(event.at)}: the moulding line breaks down. Repair estimate ${event.durationMin} minutes.`;
    }
    case "warn": {
      const p = adv?.prediction;
      return story.advised && adv && p
        ? `${hhmm(adv.at)}: UrjaLens warns before heat ${(adv.heatIndex ?? 0) + 1}. Start at ${hhmm(p.powerOnAt)} as planned, or at ${hhmm(p.powerOnAt + p.recommendedDelay)}?`
        : `No message sent: ${silence(lab.sim, lab.cursor)?.why ?? "no action is worth taking."}`;
    }
    case "decide": {
      const r = lab.responses[0];
      const heat = lab.sim.act.heats[adv?.heatIndex ?? 0];
      if (r?.decision === "noreply") return `No reply. Plan unchanged.${heat ? ` Heat ${heat.index + 1} starts as planned.` : ""}`;
      const who = r?.via ? `${r.via} decided` : "Decision made";
      if (!r || !heat) return "Decision made.";
      return heat.delay > 0
        ? `${who}. Heat ${heat.index + 1} power-on moves from ${hhmm(heat.powerOn - heat.delay)} to ${hhmm(heat.powerOn)}.`
        : `${who}. Heat ${heat.index + 1} starts as planned.`;
    }
    case "run":
      return `Finishing the shift twice: once with ${story.advised ? "this decision" : "UrjaLens"}, once without. Everything else is identical.`;
    case "result":
      return verdict(liveOutcome(compare(lab.sim, HORIZON))).en;
  }
}

export function StoryStrip({ lab, story, live }: { lab: Lab; story: StoryState; live: LiveLab }) {
  const at = STEPS.findIndex(([s]) => s === story.now?.step);
  const text = narration(lab, story.now);
  // Announce each sentence once, not on every clock tick.
  const [spoken, setSpoken] = useState("");
  useEffect(() => setSpoken(story.now ? text : ""), [text, story.now]);
  const seconds = useVoteSeconds(live);
  const { view } = live.link;
  // While a warning waits for its reply, the demo clock stands still. Say so here, where it is always in view.
  const waiting = lab.pending && (!story.now || story.now.step === "warn") ? lab.pending : undefined;
  const nudge = useIdle(waiting?.id, 90_000);
  return (
    <section className={`lab-strip${story.now ? " on" : ""}`} aria-label="Story progress">
      <ol>
        {STEPS.map(([id, label], i) => (
          <li key={id} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
            <i aria-hidden="true">{i < at ? <Check size={13} /> : i + 1}</i>
            <span>{label}</span>
          </li>
        ))}
      </ol>
      {story.now && (
        <div className="lab-strip-line">
          <p>
            {text}
            {(story.now.step === "fail" || story.now.step === "warn") && (
              <small className="lab-strip-note">
                The mould report is simulated. In a plant the moulding lead reports the stop, the repair estimate and the restart.
              </small>
            )}
          </p>
          {seconds !== null && <strong className="lab-strip-vote">Vote: {seconds} s · {view?.round?.votes ?? 0} in</strong>}
          {!!view?.present && live.link.status === "open" && (
            <span className="lab-strip-phones"><Smartphone size={14} aria-hidden="true" /> {view.present} phone{view.present === 1 ? "" : "s"}</span>
          )}
        </div>
      )}
      {waiting && (
        <div className="lab-strip-wait">
          <p>
            Demo clock paused at {hhmm(waiting.at)} for the supervisor's reply.{" "}
            {waiting.kind === "prestart_hold"
              ? `In a real shift, no reply by ${hhmm(waiting.deadline)} means start as planned.`
              : "Continuing without a reply records no reply and changes nothing."}
          </p>
          <button className={`lab-strip-skip${nudge ? " nudge" : ""}`} onClick={() => live.skipHere(waiting)} disabled={!!live.held}>
            Continue without a reply
          </button>
        </div>
      )}
      <p className="sr-only" aria-live="polite">{spoken}</p>
    </section>
  );
}

/** True once nobody has touched the page for `ms` while `key` is set. It never acts on its own. */
function useIdle(key: string | undefined, ms: number) {
  const [idle, setIdle] = useState(false);
  const last = useRef(0);
  useEffect(() => {
    setIdle(false);
    if (!key) return;
    last.current = performance.now();
    const touch = () => {
      last.current = performance.now();
      setIdle(false);
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    const t = window.setInterval(() => setIdle(performance.now() - last.current > ms), 1000);
    return () => {
      window.clearInterval(t);
      for (const e of events) window.removeEventListener(e, touch);
    };
  }, [key, ms]);
  return idle;
}
