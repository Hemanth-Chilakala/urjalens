import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLoadSurveyCsv } from "../src/xray/csv.ts";
import { analyseEnergyXray } from "../src/xray/analysis.ts";
import { buildSimulatedBundle, EMPTY_BILL, SIMULATED_CALENDAR } from "../src/xray/sample.ts";
import { TN_HT_2025_26 } from "../src/xray/tariff.ts";
import { validatePortfolioState } from "../src/portfolio/storage.ts";
import { createDemoPortfolioState } from "../src/portfolio/fixtures.ts";
import source from "../src/industrial.json" with {type:"json"};

test("importing a renamed sample preserves its simulation label",()=>{
  assert.equal(parseLoadSurveyCsv(buildSimulatedBundle().sampleCsv28d,{fileName:"user.csv"}).provenance,"simulated");
});
test("30 minute maxima cannot support reducing a 15 minute demand contract",()=>{
  const data=parseLoadSurveyCsv("timestamp,kwh,kvah\n2025-06-01 00:00,200,250\n2025-06-01 00:30,200,250\n2025-06-01 01:00,200,250");
  const result=analyseEnergyXray(data,TN_HT_2025_26,SIMULATED_CALENDAR,EMPTY_BILL,null);
  assert.equal(result.recommendedCd,null);
  assert.equal(result.demandCaution30Min,true);
});
test("portfolio export can round-trip, while corrupt or duplicate records fail",()=>{
  const data=createDemoPortfolioState();
  assert.ok(validatePortfolioState(JSON.parse(JSON.stringify(data))));
  const first=data.monthlyRecords[0];
  assert.equal(validatePortfolioState({...data,monthlyRecords:[first,{...first,id:"copy"}]}),null);
  assert.equal(validatePortfolioState({...data,monthlyRecords:[{...first,feeders:{}}]}),null);
  assert.equal(validatePortfolioState({...data,monthlyRecords:[{...first,gridKwh:NaN}]}),null);
});
for (const [name,s] of Object.entries(source.assets)) {
  test(name+" matches independently calculated July 2025 kWh",()=>{
    assert.equal(s.sampleMonth,7);
    assert.equal(s.valid,s.months.reduce((sum,m)=>sum+m.valid,0));
    assert.ok(s.observed<35040 && s.valid<=s.observed);
    const csv=["timestamp,kwh",...s.sample.map((v,i)=>new Date(Date.UTC(2025,6,1,0,i*15)).toISOString().slice(0,19)+","+v)].join("\n");
    const {blocks,validation}=parseLoadSurveyCsv(csv);
    assert.equal(blocks.length,2976);
    assert.equal(validation.missingBlocks,0);
    assert.ok(Math.abs(blocks.reduce((sum,b)=>sum+b.kwh,0)-s.months[6].kwh)<.001);
  });
}
