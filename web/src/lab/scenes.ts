/** The three staged stories. All are ordinary lab scenarios; every figure on screen comes from the simulation. */
import type { Disruption } from "./model.ts";

export type SceneId = "signature" | "hard" | "lost";

const mouldStop = (durationMin: number): Disruption[] => [{ id: "mould-test", kind: "mould_delay", at: 85, durationMin }];

export const SCENES: Record<SceneId, { seed: number; disruptions: Disruption[] }> = {
  signature: { seed: 7, disruptions: mouldStop(60) },
  // The repair uses up all spare time, so no advice is sent and both shifts run late.
  hard: { seed: 42, disruptions: mouldStop(90) },
  // The first row of `wide.losses` in docs/paired_holds.json: a real warning that cost money.
  // The id decides how long the repair really takes, so it must stay the one the study used.
  lost: { seed: 2026, disruptions: [{ id: "mould_delay-1", kind: "mould_delay", at: 735, durationMin: 60 }] },
};
