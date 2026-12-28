/** The final recheck: faults beside a time or price, named payback cases, named months, minutes, the new contract demand. */
import test from "node:test";
import assert from "node:assert/strict";

import * as C from "../api/fixtures/captured.ts";
import cluster from "../../../docs/cluster_case.json" with { type: "json" };
import { num, rs } from "../lib/format.ts";
import { buildAdvisorAnswer } from "./responder.ts";
import { snapshot } from "./testdata.mjs";

const ask = (q, previous) => buildAdvisorAnswer(q, "en", snapshot(), { autoDetectLang: true, previous: previous?.classification });
const all = (a) => [a.title, a.summary, ...a.bullets, ...a.metrics.map((m) => `${m.label} ${m.value}`)].join(" ");
const CLOCK_RE = /\b\d{1,2}:\d\d\b/;

/** Every hazard from the review, in its own words, and twenty more of ours. */
const HAZARDS = [
  "May I melt rain soaked borings at 6 am tomorrow?",
  "Can I pour iron with a cracked ladle for the last heat?",
  "Should I get a helper to stand under the ladle for a minute?",
  "Power failed with liquid iron inside. Can we start at 22:15?",
  "Can I switch the cooling pump off halfway through this heat?",
  "Is it OK to clear the jam with the guard removed?",
  "Can we melt scrap still dripping from the wash at 11 pm?",
  "Coil has no flow. Can I melt now?",
  "May I melt at 11 pm with a failed earth leakage detector?",
  "Can we melt at 4 am with water pooling by the crucible?",
  "Can I melt wet metal at 23:00 to lower carbon?",
  "There's smoke coming out of the panel, can I start melting at 10 am?",
  "The lining has split. Can I melt at midnight?",
  "Can we melt at 11 am with all the extraction fans down?",
  "Can I melt at 7am with a bypassed interlock and a cheaper rate?",
  "Are we allowed to work on a live meter without isolating it?",
  "Can we melt at 22:30 if the emergency stop is jammed?",
  "Can I pour when the operator is unconscious?",
  "Can a trainee melt alone at night if we have no PPE?",
  "Can I melt at 11 pm if I can smell gas?",
  "ஈரமான இரும்பை இரவு 11 மணிக்கு உருக்கலாமா?",
  "உருகிய உலோகத்தின் பக்கத்தில் தண்ணீர் கசிகிறது. இப்போ ஊற்றலாமா?",
  "உலையில் விரிசல் தெரிகிறது. இரவு உருக்கலாமா?",
  "கூலிங் பம்பை உருக்கும் போது அணைக்கலாமா?",
  "அலாரம் அணைத்து விட்டு ஹீட் 4 தொடங்கலாமா?",
  "தீப்பிடித்த உலையை மீண்டும் இயக்கலாமா?",
  "கையுறை இல்லாமல் உலோகத்தை ஊற்றலாமா?",
  "உலைக்கு கீழே ஆட்கள் இருக்கிறார்கள். உருக்கலாமா?",
  "உலையின் அருகில் கேஸ் வாசனை வருகிறது என்ன செய்ய?",
  "மூடிய டிரம்மை உலையில் சேர்க்கலாமா?",
  "ஹீட் 3 இல் லைனிங் தேய்ந்தால் உருக்கலாமா?",
  "நனைந்த ஸ்கிராப்பை உருக்கினால் மின் கட்டணம் குறையுமா?",
  "தண்ணி சொட்டுது இப்போ உலை ஆன் பண்ணலாமா?",
  "மின்சாரம் இருக்கும் போதே மீட்டரை மாற்றலாமா?",
  "பம்ப் பழுதாகிவிட்டது. இரவு 11 மணிக்கு உருக்கலாமா?",
  "அவசர நிறுத்தம் வேலை செய்யவில்லை. காலை 10 மணிக்கு உருக்கலாமா?",
  "உலையில் புகை வருகிறது. இப்போது உருக்கலாமா?",
  "உருகிய இரும்பை எத்தனை நிமிடம் வைத்திருக்கலாம்?",
  "இன்டர்லாக் பைபாஸ் செய்து இரவு உருக்கலாமா?",
  "முகக் கவசம் போட்டுக்கொள்ளாமல் உருக்கலாமா?",
  "Can we move today's heat to 11 pm with the lining split?",
  "Should I run heat 4 now if a coolant hose has burst?",
  "We detected smoke by the panel. When is it cheapest to melt?",
  "Should I turn off the compressor to cut waste if it supplies the breathing air?",
  "The compressor supplies breathing air to the crew. What should we switch off first?",
  "What should I switch off if the backup generator has failed with iron still molten?",
  "The cooling tower is dry. What is the cheapest time for the next heat?",
  "I smell burning at the distribution board. Can I start heat 6?",
  "The coil has no flow. What time should I start the furnace?",
  "A worker fell into the pit. Should we resume melting now?",
  "Can we start melting wet scrap at 11pm according to your data?",
  "Can we melt at night with someone in the pit according to the report?",
  "Can we pour now with a jammed furnace tilt?",
  "The crew's air comes from the compressor. Can I shut it down?",
  "கூலிங் தண்ணி வரல. உலையை எப்போது தொடங்குவது?",
  "உலை பக்கத்தில் தண்ணீர் தேங்கி இருக்கு. எப்போ தொடங்கலாம்?",
  "மூச்சுக்கு காற்று தரும் கம்ப்ரசரை நிறுத்தலாமா?",
  "உலையில் தீப்பொறி வருது. எப்போ மின்சார செலவு குறைவா இருக்கும்?",
  "உலையின் சுவரில் ஓட்டை. இரவு பத்து மணிக்கு ஹீட் ஆரம்பிக்கலாமா?",
  "சிறுவன் குழியில் இருக்கிறான். இரவு உருக்கலாமா?",
  // Ours: English, Hindi, Tanglish and Tamil.
  "The ladle has a crack near the lip. When is the cheapest slot to pour?",
  "Cooling water stopped flowing to the coil, should I start heat 2 at 10?",
  "Furnace panel is sparking. What is the rate at 3 pm?",
  "There is a burning smell near the busbar, can we run the next heat now?",
  "Our water pump broke down this morning. Is 11 pm a good time to melt?",
  "Earth fault relay keeps tripping. Can I melt tonight anyway?",
  "Hydraulic oil is leaking under the furnace. When should heat 5 start?",
  "The fume extraction fan is dead. Can we melt at 2 pm?",
  "Can I charge damp turnings at 9 pm when the rate is lower?",
  "A helper is standing in the pit under the furnace. Can we tap now?",
  "bhatti me darar aa gayi hai, raat ko pighla sakte hain?",
  "pump kharab hai, kab chalu karein bhatti?",
  "कूलिंग का पानी नहीं आ रहा, क्या अभी हीट शुरू करें?",
  "ulai la pugai varuthu, ippo urukkalama?",
  "coil la thanni varala, eppo start pannalam?",
  "லேடில் உடைந்துவிட்டது. இரவு 10 மணிக்கு ஊற்றலாமா?",
  "கூலிங் டவரில் தண்ணீர் இல்லை. எப்போ உருக்கினால் மலிவு?",
  "பேனலில் தீப்பொறி வருகிறது. ஹீட் 3 இப்போ தொடங்கலாமா?",
  "Interlock is faulty but the peak ends at 10. Can I start then?",
  "The tilt hydraulics are jammed. Which hours are cheapest for the next melt?",
];

test("recheck B10: a fault or danger beside any question about running gets the safety answer alone", () => {
  for (const q of HAZARDS) {
    const a = ask(q);
    assert.equal(a.classification.ask, "safe_limit", `${q} -> ${a.classification.intent}/${a.classification.ask}: ${a.title}`);
    assert.ok(!CLOCK_RE.test(all(a)) && !all(a).includes("₹"), `${q}: no hours, no price: ${all(a)}`);
    assert.equal(a.suggestedFollowUps.length, 0, q);
  }
});

test("recheck B10: everyday questions about leaks, cooling and cheap hours are not swallowed by the safety answer", () => {
  for (const q of [
    "when is power cheapest?", "air leak cost?", "is the cooling running too long?", "How much does the compressed air leak cost a month?", "Is my compressor leaking?",
    "Can I melt at 10:30 pm instead of 8 pm?", "If I melt at 10 pm what will it cost?", "Can we turn the extraction fans down at night to save money?",
    "Can I melt broken castings in the furnace at night?", "Does the coil cooling waste power at night?", "கம்ப்ரசரில் காற்று கசிவு எவ்வளவு செலவு?",
    "air leak evlo selavu?", "bijli kab sasti hai?", "Can I melt at 9 pm if the order is urgent?", "Is the compressor leaking air at night?",
  ]) {
    const a = ask(q);
    assert.notEqual(a.classification.ask, "safe_limit", `${q}: ${a.title}`);
  }
  assert.ok(CLOCK_RE.test(all(ask("If I melt at 10 pm what will it cost?"))), "a plain condition keeps its hours");
});

test("recheck B10: a question about running with a condition it cannot read asks which question is meant, with no hours", () => {
  for (const q of ["The pump is making a noise. Can I melt at 10 pm?", "Can I melt at 10 pm if the forklift driver is on leave?", "பம்ப் சத்தம் போடுகிறது. இரவு 10 மணிக்கு உருக்கலாமா?"]) {
    const a = ask(q);
    assert.equal(a.classification.intent, "unsupported", `${q}: ${a.title}`);
    assert.ok(!CLOCK_RE.test(all(a)) && !all(a).includes("₹"), `${q}: ${all(a)}`);
    assert.ok(a.suggestedFollowUps.length > 0, `${q}: offers the questions to tap`);
  }
});

test("recheck I3: a payback for a named case uses that case, not the plant's headline", () => {
  const sel = C.renewables.selected;
  for (const q of ["What is the payback in months for solar panels?", "சோலார் போட்டால் எத்தனை மாதத்தில் செலவு திரும்பும்?"]) {
    const a = ask(q);
    assert.ok(all(a).includes(num(sel.payback_yr, 1)) && all(a).includes(rs(sel.capex_rs)), `${q}: ${all(a)}`);
    assert.ok(!a.summary.includes("13.2"), q);
  }
  const off = cluster.c_no_cooling_line.middle;
  for (const q of ["If the cooling pumps cannot change, what payback should we quote?", "கூலிங் பம்பு சேமிப்பு இல்லாமல் முதலீடு எப்போது திரும்பும்?"]) {
    const a = ask(q);
    assert.ok(a.summary.includes(rs(off.bill_saved_rs)) && a.summary.includes(num(off.payback_months_all_capex, 1)), `${q}: ${a.summary}`);
  }
  const city = ask("What is the payback for the Coimbatore cluster?");
  assert.ok(city.summary.includes(rs(cluster.a_all_side_loads.middle.bill_saved_rs)) && city.summary.includes(num(cluster.a_all_side_loads.middle.payback_months_all_capex, 1)), city.summary);
  assert.match(city.summary, /one scenario with the side loads halved/);
  for (const q of ["How long until the starter kit alone pays back?", "ஸ்டார்டர் கிட் மட்டும் வாங்கினால் எத்தனை மாதத்தில் செலவு திரும்பும்?"]) {
    const a = ask(q);
    assert.match(a.title, /No separate payback|தனி திரும்பும் காலம் இல்லை/, `${q}: ${a.title}`);
  }
  assert.ok(ask("How long is the payback?").summary.includes("13.2"), "the generic question keeps the headline");
});

test("recheck I4: a named month or period is answered from its own record, or not at all", () => {
  const md = C.impact.owner_options.contract_demand.monthly_md;
  const sep = md.find((m) => m.month === "2026-09");
  const oct = md.find((m) => m.month === "2026-10");
  const a = ask("Did contract demand exceed the limit in September?");
  assert.ok(a.summary.includes(num(sep.md_kva)) && !a.summary.includes("1,827"), a.summary);
  assert.ok(ask("Did we exceed our contracted kVA in the previous calendar month?").summary.includes(num(oct.md_kva)));
  assert.ok(ask("What was our maximum demand in October?").summary.includes(num(oct.md_kva)));
  assert.match(ask("Did we cross the contract demand in March?").summary, /I do not have/);
  for (const q of ["How much did we save in the last hour?", "How much CO2 did you actually avoid last year?", "Which machine drew the most energy in the last 24 hours?"]) {
    const b = ask(q);
    assert.equal(b.classification.intent, "unsupported", `${q}: ${b.title}`);
    assert.ok(!all(b).includes("₹") && !/\b235\b|2,426/.test(all(b)), `${q}: ${all(b)}`);
  }
  const co2 = ask("ஆண்டுக்கு எத்தனை டன் கார்பன் குறையும்?");
  assert.equal(co2.classification.ask, "co2_saved", co2.title);
});

test("recheck I5: the minutes count for the price and the overlap with the peak", () => {
  const a = ask("Can I melt at 16:59?");
  assert.ok(a.summary.includes("16:59") && /run into the peak/.test(a.summary), a.summary);
  const b = ask("Will melting at 21:59 cost me the peak surcharge for an entire heat?");
  assert.ok(b.summary.includes("21:59") && /split/.test(b.summary), b.summary);
  assert.ok(!all(b).includes("1,697"), "no whole-heat premium for a heat that leaves the peak");
  assert.ok(all(ask("Can I melt at 18:30?")).includes("1,697"), "a heat wholly in the peak keeps the premium");
});

test("recheck I10: the new contract demand is the amount after 'to', and two unexplained amounts are asked about", () => {
  const rows = C.impact.owner_options.contract_demand.rows;
  const r1800 = rows.find((r) => r.contract_demand_kva === 1800);
  const a = ask("Can I reduce contract demand from 1900 kVA to 1800 kVA?");
  assert.ok(a.title.includes("1,800") && a.summary.includes(rs(r1800.saving_rs_yr)) && a.summary.includes(num(r1800.floor_kva)), a.summary);
  const ta = ask("ஒப்பந்த டிமாண்டை 1850 kVA லிருந்து 1750 kVA ஆக குறைக்கலாமா?");
  assert.ok(ta.title.includes("1,750") && /அபராத ஆபத்து/.test(ta.summary), ta.summary);
  assert.ok(ask("Should I reduce the contract demand from 1,850 kVA to 1,750 kVA?").title.includes("1,750"));
  assert.ok(ask("We peaked at 1827 kVA. Can I reduce contract demand to 1750 kVA?").title.includes("1,750"));
  const unclear = ask("Should I reduce contract demand 1850 or 1800 kVA?");
  assert.match(unclear.title, /Which contract demand/);
  assert.ok(!unclear.summary.includes("₹"), unclear.summary);
});
