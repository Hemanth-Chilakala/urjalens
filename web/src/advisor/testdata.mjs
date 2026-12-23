/** The captured plant data, in the shape the Advisor page passes to the responder. */
import * as C from "../api/fixtures/captured.ts";

export const snapshot = () => ({
  health: { data: C.health },
  plant: { data: C.plant },
  overview: { data: C.overview },
  heats: { data: C.heats },
  actions: { data: C.actions24h },
  schedule: { data: C.schedule },
  mv: { data: C.mv },
  carbon: { data: C.carbonSg },
  renewables: { data: C.renewables },
  impact: { data: C.impact },
  validation: { data: C.validation },
});
