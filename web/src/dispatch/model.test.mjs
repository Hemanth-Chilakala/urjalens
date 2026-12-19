// Pure-logic tests for the carbon experiment, no extra dependencies:
//   node --experimental-strip-types --test src/dispatch/model.test.mjs
// (Node >= 22.6; the flag is the default from Node 23.6.)
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  abatementCost,
  buildRequest,
  frontierRows,
  gridWindow,
  hourLabel,
  removeWindow,
  requestKey,
  setEnd,
  splitWindow,
  windowProblem,
} from "./model.ts";

const ef = (w) => w.t_co2_per_mwh;
const shaped = [
  { start_hour: 0, end_hour: 10, t_co2_per_mwh: 0.7 },
  { start_hour: 10, end_hour: 16, t_co2_per_mwh: 0.58 },
  { start_hour: 16, end_hour: 24, t_co2_per_mwh: 0.78 },
];

test("valid contiguous windows pass", () => {
  assert.equal(windowProblem(shaped, ef, 2), null);
  assert.equal(windowProblem([{ start_hour: 0, end_hour: 24, t_co2_per_mwh: 0 }], ef, 2), null);
});

test("gaps, short coverage, bad values and counts are reported", () => {
  assert.match(windowProblem([], ef, 2), /1 to 24/);
  assert.match(windowProblem([{ ...shaped[0], end_hour: 12 }], ef, 2), /end at 24/);
  assert.match(windowProblem([shaped[0], { ...shaped[1], start_hour: 11 }, shaped[2]], ef, 2), /contiguous/);
  assert.match(windowProblem([{ start_hour: 0, end_hour: 24, t_co2_per_mwh: 3 }], ef, 2), /0 to 2/);
  assert.match(windowProblem([{ start_hour: 0, end_hour: 24, t_co2_per_mwh: -1 }], ef, 2), /0 to 2/);
  assert.match(windowProblem([{ start_hour: 0, end_hour: 24, t_co2_per_mwh: NaN }], ef, 2), /numbers/);
  assert.match(windowProblem([{ start_hour: 0, end_hour: 0, t_co2_per_mwh: 1 }, shaped[2]], ef, 2), /after it starts/);
  const many = Array.from({ length: 25 }, (_, i) => ({ start_hour: i, end_hour: i + 1, t_co2_per_mwh: 1 }));
  assert.match(windowProblem(many, ef, 2), /1 to 24/);
});

test("editing keeps windows contiguous", () => {
  const moved = setEnd(shaped, 0, 9);
  assert.equal(moved[0].end_hour, 9);
  assert.equal(moved[1].start_hour, 9);
  assert.equal(shaped[0].end_hour, 10, "input not mutated");
  const split = splitWindow(shaped, 1);
  assert.deepEqual(split.map((w) => [w.start_hour, w.end_hour]), [[0, 10], [10, 13], [13, 16], [16, 24]]);
  assert.equal(windowProblem(split, ef, 2), null);
  for (const i of [0, 1, 2]) assert.equal(windowProblem(removeWindow(shaped, i), ef, 2), null);
  assert.equal(removeWindow([shaped[0]], 0).length, 1);
  assert.equal(splitWindow([{ start_hour: 0, end_hour: 1, t_co2_per_mwh: 1 }], 0)[0].end_hour, 0.5);
});

test("hour labels", () => {
  assert.equal(hourLabel(0), "00:00");
  assert.equal(hourLabel(6.5), "06:30");
  assert.equal(hourLabel(24), "24:00");
});

test("request body sends only wire fields and the tariff only when enabled", () => {
  const preset = { name: "Flat", basis: "CEA" };
  const tagged = shaped.map((w) => ({ ...w, provenance: "modelled" }));
  const plain = buildRequest({ solarKwp: -5, preset, edited: false, grid: tagged, frontierPoints: 2, tariff: null });
  assert.equal(plain.solar_kwp, 0);
  assert.equal(plain.grid_name, "Flat");
  assert.equal("state_tariff" in plain, false);
  assert.deepEqual(plain.grid_factors, shaped);
  assert.deepEqual(gridWindow(tagged[0]), shaped[0]);
  const tariff = {
    name: "  ",
    billing_unit: "kWh",
    windows: [{ start_hour: 0, end_hour: 24, rs_per_unit: 7, band: "normal", provenance: "modelled" }],
  };
  const withTariff = buildRequest({ solarKwp: 200, preset, edited: true, grid: shaped, frontierPoints: 0, tariff });
  assert.equal(withTariff.grid_name, "Flat (edited)");
  assert.match(withTariff.grid_basis, /User-edited/);
  assert.deepEqual(withTariff.state_tariff, {
    name: "User tariff",
    billing_unit: "kWh",
    windows: [{ start_hour: 0, end_hour: 24, rs_per_unit: 7 }],
  });
  assert.notEqual(requestKey(plain), requestKey(withTariff));
});

test("abatement cost and frontier rows", () => {
  assert.equal(abatementCost({ energy_rs: 100, carbon_kg: 1000 }, { energy_rs: 150, carbon_kg: 900 }), 500);
  assert.equal(abatementCost({ energy_rs: 100, carbon_kg: 1000 }, { energy_rs: 90, carbon_kg: 1000 }), null);
  assert.equal(abatementCost({ energy_rs: 100, carbon_kg: 1000 }, { energy_rs: null, carbon_kg: 900 }), null);
  const rows = frontierRows([
    { share: 0, energy_rs: 1, carbon_kg: 2, source: "tariff" },
    { share: 0.5, energy_rs: null, carbon_kg: null, source: "frontier" },
    { share: 1, energy_rs: 2, carbon_kg: 1, source: "carbon" },
  ]);
  assert.deepEqual(rows.map((r) => r.source), ["tariff", "carbon"]);
});
