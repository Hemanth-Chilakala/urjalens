/** The staged story: moulds fail, warning, decision, both shifts finish, result. */
import { useCallback, useEffect, useRef, useState } from "react";
import { simulate } from "./engine.ts";
import { HORIZON } from "./model.ts";
import { SCENES, type SceneId } from "./scenes.ts";
import type { Lab } from "./useLab.ts";

export type Step = "fail" | "warn" | "decide" | "run" | "result";
export type { SceneId };

/** The story opens this long before the breakdown, whatever the time of day. */
const LEAD_MIN = 15;
const END = HORIZON - 1;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useStory(lab: Lab) {
  const [now, setNow] = useState<{ scene: SceneId; step: Step; advised: boolean } | null>(null);
  const turn = useRef(0);
  const { begin, glide } = lab;

  const finish = useCallback(
    async (mine: number) => {
      setNow((n) => n && { ...n, step: "run" });
      const arrived = await glide(END, lessMotion() ? 1e6 : 175);
      if (arrived && turn.current === mine) setNow((n) => n && { ...n, step: "result" });
    },
    [glide],
  );

  const play = useCallback(
    async (scene: SceneId, atWarning = false) => {
      const mine = ++turn.current;
      const { seed, disruptions } = SCENES[scene];
      const at = simulate({ seed, disruptions, responses: [] }).act.advisories.find((a) => a.kind === "prestart_hold")?.at;
      const advised = at !== undefined;
      if (advised && (atWarning || lessMotion())) {
        begin(seed, disruptions, at);
        setNow({ scene, step: "warn", advised });
        return;
      }
      setNow({ scene, step: "fail", advised });
      begin(seed, disruptions, disruptions[0].at - LEAD_MIN);
      if (!(await glide(disruptions[0].at, 14))) return;
      await wait(1500);
      if (turn.current !== mine) return;
      if (!(await glide(at ?? 250, advised ? 26 : 55)) || turn.current !== mine) return;
      setNow({ scene, step: "warn", advised });
      if (advised) return;
      await wait(3200);
      if (turn.current === mine) void finish(mine);
    },
    [begin, glide, finish],
  );

  // The first answer, from any device, moves the story on. The pause lets
  // people see the reply land before the clock runs.
  const answered = lab.responses.length > 0;
  useEffect(() => {
    if (now?.step !== "warn" || !now.advised || !answered) return;
    const mine = ++turn.current;
    setNow({ ...now, step: "decide" });
    void wait(lessMotion() ? 600 : 2200).then(() => {
      if (turn.current === mine) void finish(mine);
    });
  }, [now, answered, finish]);

  /** Hand the clock back to the person using the controls. */
  const leave = useCallback(() => {
    turn.current++;
    setNow(null);
  }, []);

  return { now, play, leave };
}
export type StoryState = ReturnType<typeof useStory>;
