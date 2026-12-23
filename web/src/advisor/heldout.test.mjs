/**
 * Runs the held-out questions in heldout.questions.mjs: right topic, and the fact asked for in
 * the FIRST sentence. Half A was used while building. Half B was scored once, after the last change.
 */
import test from "node:test";
import assert from "node:assert/strict";

import * as C from "../api/fixtures/captured.ts";
import { num, rs } from "../lib/format.ts";
import { HALF_A, HALF_B } from "./heldout.questions.mjs";
import { buildAdvisorAnswer } from "./responder.ts";
import { snapshot } from "./testdata.mjs";

const TOPIC = {
  peak_hours: ["tariff_plant"],
  cheap_hours: ["tariff_plant"],
  melt_at: ["melt_time"],
  demand_if: ["demand_charge"],
  demand_headroom: ["demand_charge"],
  payback: ["impact_annual"],
  yearly_saving: ["impact_annual"],
  price: ["price_capex"],
  customers: ["about"],
  control: ["approval_control"],
  privacy: ["about"],
  worst_heat: ["heat_lookup", "lead_heat"],
  today: ["today_summary"],
  leak_check: ["leak_check", "machine_status"],
  machine_rank: ["machine_ranking"],
  fix_first: ["actions_waste"],
  actions: ["actions_waste"],
  compressor: ["machine_status"],
  carbon: ["carbon_cbam"],
  solar: ["decarbonise_solar"],
  energy_per_tonne: ["heats_sec"],
  simulated: ["evidence_limits"],
  decline: ["unsupported"],
};

const clock = (h) => `${String(h % 24).padStart(2, "0")}:00`;
const tariff = C.plant.tariff;
const lead = C.overview.lead_heat;
const mc = C.impact.monte_carlo;
const peakKva = C.actions24h.actions.find((a) => a.kind === "risk").params.max_kva;
const night = tariff.bands.filter((b) => b.band === "night");
const FACTS = {
  peakHours: tariff.bands.filter((b) => b.band === "peak").flatMap((b) => [clock(b.start_hour), clock(b.end_hour)]),
  nightHours: new RegExp(`${clock(Math.max(...night.map((b) => b.start_hour)))}.*${clock(Math.min(...night.map((b) => b.end_hour)))}`),
  contractKva: num(C.plant.contract_demand_kva),
  demandRate: rs(tariff.demand_rs_per_kva_month, false),
  headroomKva: num(C.plant.contract_demand_kva - peakKva),
  paybackMid: num(mc.payback_months_all_capex.p50, 1),
  yearMid: rs(mc.bill_saved_rs.p50),
  monthlyFee: rs(C.impact.payback_scenarios.saas_rs_per_year / 12, false),
  studyFee: `₹${C.impact.payback_scenarios.capex_cases.exclusions.match(/Rs ([\d,]+)/)[1]}`,
  worstHeat: new RegExp(`(Heat|ஹீட்) ${Number(lead.heat_id.slice(-2))}\\b`),
  heatsDone: num(C.overview.heats_today.done),
  worstMachine: /compressor|கம்பிரசர்/i,
  openWaste: rs(C.actions24h.totals.open_rs_per_month, false),
  cbam: num(C.carbonSg.cbam_embedded_t_co2_per_t, 3),
  solarKwp: num(C.renewables.selected.kwp),
  fgSec: num(C.heats.by_grade.find((g) => g.grade.startsWith("FG")).mean_sec_kwh_per_t),
};

const firstSentence = (text) => text.split(/[.!?](?=\s|$)/)[0];

/** null when right, otherwise what was wrong. */
function check(item) {
  const ans = buildAdvisorAnswer(item.q, "en", snapshot());
  const got = ans.classification.intent;
  if (!TOPIC[item.type].includes(got)) return `${item.q} -> ${got}, expected ${item.type}`;
  if (item.type === "decline") return ans.suggestedFollowUps.length >= 2 ? null : `${item.q} -> no questions offered`;
  const first = firstSentence(ans.summary);
  const absent = item.first(FACTS).all.filter((n) => (n instanceof RegExp ? !n.test(first) : !first.includes(n)));
  return absent.length ? `${item.q} -> first sentence lacks ${absent.join(", ")}: "${first}"` : null;
}

test("held-out questions, half A (used while building): every one is right", () => {
  assert.equal(HALF_A.length, 30);
  assert.deepEqual(HALF_A.map(check).filter(Boolean), []);
});

/** Wrong when half B was scored on 23 Dec 2026, and left wrong: fixing it would be tuning on the test. */
const KNOWN_MISSES = ["any factory running urjalens"];

test("held-out questions, half B (scored once): 29 of 30 right, the known miss is below", () => {
  assert.equal(HALF_B.length, 30);
  const rest = HALF_B.filter((x) => !KNOWN_MISSES.includes(x.q));
  assert.equal(rest.length, 29);
  assert.deepEqual(rest.map(check).filter(Boolean), []);
});

for (const item of HALF_B.filter((x) => KNOWN_MISSES.includes(x.q))) {
  test(`half B known miss: "${item.q}"`, { todo: "gives the product summary instead of saying no plant has it" }, () => {
    assert.equal(check(item), null);
  });
}
