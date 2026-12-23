/** The two staged stories. Both are ordinary lab scenarios; every figure on screen comes from the simulation. */
import type { Disruption } from "./model.ts";

export type SceneId = "signature" | "hard";

const mouldStop = (durationMin: number): Disruption[] => [{ id: "mould-test", kind: "mould_delay", at: 85, durationMin }];

export const SCENES: Record<SceneId, { seed: number; disruptions: Disruption[] }> = {
  signature: { seed: 7, disruptions: mouldStop(60) },
  // The repair uses up all spare time, so no advice is sent and both shifts run late.
  hard: { seed: 42, disruptions: mouldStop(90) },
};
