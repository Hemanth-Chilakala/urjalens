// Paired single-incident scenarios. Recalculate without reading hidden repair
// durations when selecting a reply. This tests the simulator, not a real plant.
import { simulate } from "../src/lab/engine.ts";
import { HORIZON, LATENCY, SHIFT_END, TEMP } from "../src/lab/model.ts";
import { totals } from "../src/lab/verify.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
const cases=[];
const median=a=>{const b=[...a].sort((x,y)=>x-y);return b.length?(b[(b.length-1)>>1]+b[b.length>>1])/2:null};
for (const durationMin of [0,30,60,90]) {
  for(let seed=101; seed<=130; seed++){
    const disruptions=durationMin ? [{id:"mould-test",kind:"mould_delay",at:85,durationMin}] : [];
    const before=simulate({seed,disruptions,responses:[]});
    const adv=before.act.advisories.find(a=>a.kind==="prestart_hold" && a.at>=85);
    const responses=adv ? [{advisoryId:adv.id,decision:"accept",at:adv.at+LATENCY.replyMin,text:"Accept",lang:"en"}] : [];
    const result=simulate({seed,disruptions,responses});
    const a=totals(result.none,HORIZON), b=totals(result.act,HORIZON);
    assert.deepEqual(a,totals(before.none,HORIZON));
    if(!adv) assert.deepEqual(a,b);
    const pass=b.heats===a.heats && b.heats===result.act.targetHeats &&
      b.lastPour<=SHIFT_END && b.goodTonnes>=a.goodTonnes-1e-8 &&
      b.rejectKg<=a.rejectKg+1e-6 &&
      result.act.heats.every(h=>h.dipReading>=TEMP.qaMin && h.dipReading<=TEMP.qaMax);
    cases.push({seed,durationMin,advised:!!adv,pass,delta:a.kwh-b.kwh,rs:a.rs-b.rs});
  }
}
const summary= [0,30,60,90].map(durationMin=>{
  const rows=cases.filter(a=>a.durationMin===durationMin), ok=rows.filter(r=>r.pass);
  return {durationMin,n:rows.length,advised:rows.filter(a=>a.advised).length,pass:ok.length,
    lowerKwh:ok.filter(a=>a.delta>1e-6).length, higherKwh:ok.filter(a=>a.delta< -1e-6).length,
    medianKwh:median(ok.map(a=>a.delta)),medianRs:median(ok.map(a=>a.rs))};
});
console.table(summary);
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({summary,cases},null,2)+"\n");
