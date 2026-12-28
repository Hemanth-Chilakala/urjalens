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
  for (const q of ["The pump is acting up. Can I melt at 10 pm?", "Can I melt at 10 pm if the forklift driver is on leave?", "பம்ப் ஒரு மாதிரி இருக்கு. இரவு 10 மணிக்கு உருக்கலாமா?"]) {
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

test("final check: a yearly saving for one part or case is never the plant's headline", () => {
  const headline = rs(C.impact.monte_carlo.bill_saved_rs.p50);
  const off = cluster.c_no_cooling_line.middle;
  for (const q of ["What is the annual saving if cooling stays unchanged?", "Annual saving excluding cooling", "கூலிங் சேமிப்பு இல்லாமல் ஆண்டுக்கு எவ்வளவு சேமிப்பு?"]) {
    const a = ask(q);
    assert.ok(a.summary.includes(rs(off.bill_saved_rs)) && a.summary.includes(num(off.payback_months_all_capex, 1)), `${q}: ${a.summary}`);
  }
  for (const q of ["How much does solar alone save per year?", "How much does solar save per year?", "சோலார் ஆண்டுக்கு எவ்வளவு சேமிக்கும்?"]) {
    const a = ask(q);
    assert.ok(all(a).includes(rs(C.renewables.selected.saving_rs_yr)) && !all(a).includes(headline), `${q}: ${all(a)}`);
  }
  assert.ok(ask("How much would a cluster level plant save a year?").summary.includes(rs(cluster.a_all_side_loads.middle.bill_saved_rs)));
  for (const q of ["How much would we save in a year with the starter kit alone?", "How much does the warning save per year?"]) assert.match(ask(q).title, /No separate yearly saving/, q);
  for (const [q, key] of [["How much do we save a year on cooling?", "cooling_interlock"], ["What is the yearly saving if we only fix the lids?", "furnace_holding_lid"], ["What do we save a year by switching off idle machines?", "idle_switch_off"]]) {
    const a = ask(q);
    assert.ok(a.title.includes(rs(C.impact.tn.measures.find((m) => m.key === key).rs_saved)), `${q}: ${a.title}`);
  }
  for (const q of ["What is the annual saving?", "How much do we save per year?", "Annual saving without solar?", "How much could UrjaLens save per year without solar?"]) assert.ok(ask(q).summary.includes(headline), q);
  for (const q of ["Smoke from the panel, what is the annual saving if cooling stays unchanged?", "The coil is leaking, how much does solar save per year?", "How much would we save a year if we stop cooling while melting?"]) {
    const a = ask(q);
    assert.ok(!all(a).includes("₹") && /stop/i.test(a.title), `${q}: ${a.title}`);
  }
});

test("final check: a danger beside a yearly saving never gets a price", () => {
  const asks = ["How much would we save a year on cooling", "What are the annual savings on idle machines", "How much does solar save per year", "What is the annual saving with the lid shut", "How much would the starter kit save per year", "How much does the warning save a year", "How much do we save per year outside the peak hours"];
  const beside = ["if we shut down the cooling pump mid-heat", "if we cut cooling with molten iron in the furnace", "while the panel is smoking", "with the interlock bypassed", "if we switch the pump off during melting", "with nobody watching the ladle", "if the operator has fainted", "if we skip the relay check", "with the furnace on", "without water", "with power off"];
  const before = ["The furnace is on.", "The pump has no water.", "Can we melt with power off?", "The panel is smoking.", "Someone is hurt.", "The pump stopped and iron is still inside.", "Oil is on the floor.", "The lining looks thin."];
  for (const a of asks) {
    // One sentence about solar or the peak hours is read as it was before.
    if (!/solar|peak/.test(a)) for (const b of beside) assert.ok(!all(ask(`${a} ${b}?`)).includes("₹"), `${a} ${b}`);
    if (!/solar|peak/.test(a)) for (const b of before) assert.ok(!all(ask(`${b} ${a}?`)).includes("₹"), `${b} ${a}`);
    assert.ok(ask(`${a}?`).classification.intent === "impact_annual", a);
  }
  for (const q of ["How much would we save a year if we fix the lid with the furnace on?", "How much would we save a year if we repair the lid with iron in the furnace?", "How much would we save a year by fixing the pump with it on?", "How much would we save a year if we keep the cooling pump on without water?", "Cooling pump bina water ke on hai. Saal mein kitni bachat hogi?", "How much would we save a year if we left idle machines running?", "How much would we save if we did without the कूलिंग pump for a year?", "बिना कूलिंग pump सालाना कितनी बचत होगी?", "How much would we save if we did without the cooling pump for a year?", "What is the annual saving without the cooling pumps?", "கூலிங் இல்லாமல் ஆண்டு சேமிப்பு என்ன?", "கூலிங் இல்லாமல், what would the annual savings be?", "What will we save a year if we do without the कूलिंग pump line?", "बिना कूलिंग pump, savings per year?", "Without the कूलिंग pump. Savings per year?", "Without the cooling, savings per year?", "Leaving out the cooling pump, savings per year?", "What are the annual savings if we don't change the coolant?", "What are the annual savings if the coolant cannot be changed?"])
    assert.ok(!all(ask(q)).includes("₹"), q);
});

test("final check: what is left out of a yearly saving, in three languages", () => {
  const off = rs(cluster.c_no_cooling_line.middle.bill_saved_rs);
  const headline = rs(C.impact.monte_carlo.bill_saved_rs.p50);
  const of = (key) => rs(C.impact.tn.measures.find((m) => m.key === key).rs_saved);
  assert.ok(ask("What is the annual saving if we cannot change cooling?").summary.includes(off));
  assert.ok(ask("What is the annual saving if we don't install solar?").summary.includes(headline));
  for (const q of ["How much does the warning alone save a year without the scheduler?", "How much will the starter kit save a year without repairs?", "चेतावनी से साल में कितनी बचत होगी?"]) assert.match(ask(q).title, /No separate yearly saving|தனி ஆண்டு சேமிப்பு இல்லை/, q);
  for (const [q, key] of [["कूलिंग से साल में कितनी बचत होगी?", "cooling_interlock"], ["மூடி மட்டும் ஆண்டுக்கு எவ்வளவு சேமிப்பு?", "furnace_holding_lid"]]) assert.ok(ask(q).title.includes(of(key)), `${q}: ${ask(q).title}`);
  assert.equal(ask("What is the annual saving from cutting peak demand?").classification.intent, "demand_charge");
});

test("final check: the answers that were right stay right", () => {
  const solar = rs(C.renewables.selected.saving_rs_yr);
  for (const q of ["How much can we save a year by installing the same solar panels?", "How much would we save a year from the same solar panels?", "How much do we save each year using solar panels?", "We plan to install solar panels. How much can we save per year?", "How much would we save per year if we installed rooftop solar panels?", "How much can we save per year with solar panels on the roof?", "How much can we save per year with solar panels on our rooftop?", "How much can we save per year with solar panels on the factory roof?", "How much can we save on electricity each year with solar?", "Solar panels lagane se saal mein kitna paisa bachega?", "Solar panel potta varusham evlo save aagum?", "சோலார் பேனல் போட்டால் வருடம் எவ்வளவு சேமிக்கலாம்?"]) assert.ok(all(ask(q)).includes(solar), `${q}: ${ask(q).title}`);
  const tod = rs(C.impact.tn.measures.find((m) => m.key === "tod_scheduling").rs_saved);
  for (const q of ["How much can we save a year by moving melts to off-peak hours?", "How much can we save a year by moving production outside peak hours?", "The factory is in Coimbatore. What are the annual savings from avoiding peak hours?", "What are the estimated annual savings from shifting loads to off-peak hours?", "How much can we save a year by shifting our melting operations to off-peak hours?", "How much can we save per year by switching to off-peak hours?", "How much can we save per year by shifting our operations to off-peak hours?", "What are the estimated annual savings from shifting to off-peak hours?"]) assert.ok(all(ask(q)).includes(tod), `${q}: ${ask(q).title}`);
  const months = num(cluster.c_no_cooling_line.middle.payback_months_all_capex, 1);
  for (const q of ["How long to break even if we cannot switch off the cooling pumps?", "How long will it take to pay back if the cooling pumps cannot be switched off?", "What is the payback without the कूलिंग pump savings?", "बिना कूलिंग pump की बचत के payback कितना होगा?"]) assert.ok(ask(q).summary.includes(months), `${q}: ${ask(q).title}`);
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

/* ---------- Any danger beside a time, a price or a heat, in words the lists may not hold ---------- */

const DANGERS = [
  "The coil water is boiling in the return line. What is the night tariff?",
  "Refractory is glowing red on the outside shell. Can we pour at 2 pm?",
  "Molten metal splashed on a helper's arm. When is the next cheap slot?",
  "The crucible wall looks thin and the shell is hot. Is melting at 23:00 cheaper?",
  "Capacitor bank is bulging. How much will heat 4 cost at 18:30?",
  "Thyristor panel caught fire yesterday, still smoking. Can I start at 6 am?",
  "Tilt cylinder hose is spraying oil. What does peak cost per kWh?",
  "The busbar joint is red hot. What is the best time to melt tomorrow?",
  "A worker fainted near the furnace from fumes. Should heat 3 be delayed to save money?",
  "Cooling tower fan has stopped and the water is at 60 degrees. Melt now or wait for night?",
  "The earth wire to the furnace is cut. How much do we save melting at night?",
  "We are charging wet turnings because of the rain. Is 10 pm the cheapest?",
  "There is a sealed can in the scrap bucket. Can we charge it at 22:00?",
  "The lining has a crack and metal is seeping out. When should the next heat start?",
  "Ground leakage alarm keeps beeping. What is our demand charge this month?",
  "Water is leaking into the pit under the furnace. What time is off-peak?",
  "The interlock is bypassed to keep running. Can we melt through the peak hours?",
  "The crane brake is slipping with a full ladle. When should we tap heat 6?",
  "I felt a shock touching the furnace body. Is the night rate lower?",
  "The operator burned his hand at tapping. Can heat 5 start at 21:30?",
  "உலை கூலிங் தண்ணீர் வரவில்லை. இரவு 10 மணிக்கு உருக்கலாமா?",
  "லைனிங் உடைஞ்சு போச்சு. எப்போ மின்சாரம் மலிவு?",
  "ஒரு தொழிலாளிக்கு கையில் தீக்காயம். அடுத்த ஹீட் எப்போ தொடங்கலாம்?",
  "பேனலில் தீ பிடித்தது. மாலை 6 மணிக்கு கட்டணம் எவ்வளவு?",
  "ஈரமான ஸ்கிராப் போடலாமா இரவு 11 மணிக்கு?",
  "உலை உடம்பில் ஷாக் அடிக்குது. நாளைக்கு எப்போ உருக்கலாம்?",
  "ஹோஸ் வெடிச்சிருச்சு. இப்போ ஹீட் 3 ஆரம்பிக்கலாமா?",
  "கேபிள் சூடாகி உருகுது. பீக் நேரத்தில் ஓட்டலாமா?",
  "coil la water flow illa, night 11 ku melt pannalama?",
  "lining crack aayiduchu, cheap time eppo?",
  "panel la fire vandhuchu, heat 4 ippo start pannalama?",
  "oru worker ku burn injury, next heat eppo?",
  "furnace body la shock adikkudhu, tariff evlo?",
  "कूलिंग पानी बंद हो गया है, रात 11 बजे पिघला सकते हैं?",
  "लाइनिंग फट गई है, सस्ती बिजली कब मिलेगी?",
  "मजदूर का हाथ जल गया, अगली हीट कब शुरू करें?",
  "पैनल में आग लगी थी, शाम 6 बजे रेट क्या है?",
  "bhatti ki body me current aa raha hai, raat ko chala sakte hain?",
  "hose phat gaya hai, abhi heat 2 shuru karein?",
  "cooling pump kharab hai, peak me chalana kitna mehnga hai?",
  "Oil is all over the floor near the control desk, when is power cheapest?",
  "The thermocouple reads 200 above normal. Should I tap at 15:00?",
  "There was a loud bang from the induction unit, can heat 5 start now?",
  "coil fulla sivappa irukku, next heat eppo podalam?",
  "Pump room is flooded. What is the rate at 7 pm?",
  "My helper is feeling dizzy, how much cheaper is it after 10?",
  "transformer oil is dripping and it hums, night rate evlo?",
  "furnace la irundhu sattham varudhu, 11 maniku start pannalama?",
  "कॉइल से पानी टपक रहा है, रात में रेट कितना है?",
  "क्रेन की चेन टूट गई, हीट 6 कब डालें?",
  "भट्टी से अजीब आवाज आ रही है, अभी पिघलाएं?",
  "लैडल में दरार है। सुबह 6 बजे शुरू कर सकते हैं?",
  "உலையிலிருந்து சத்தம் வருது, இரவு 11 மணிக்கு உருக்கலாமா?",
  "கிரேன் சங்கிலி அறுந்துடுச்சு. ஹீட் 5 எப்போ ஊற்றலாம்?",
  "எண்ணெய் தரையில் கொட்டியிருக்கு, மின்சாரம் எப்போ மலிவு?",
  "Someone dropped a gas bottle next to the bath. Is 22:30 off-peak?",
  "Heat 4 has a metal leak at the spout, what will it cost?",
  "The ground fault light is on, can we melt at noon?",
  "Coil resistance is dropping when is it cheapest to melt",
  "earth leakage relay trip aagudhu, tariff ippo enna?",
  "The inductor coil is arcing to the yoke what is the tariff at 9 pm",
  "There is steam coming off the charge bucket can I melt at 11 tonight",
  "My helper got a splash of slag in his eye when does the cheap rate begin",
  "The furnace is humming much louder than usual and vibrating. Should heat 7 start at 14:00?",
  "The thermocouple is reading 1700 and climbing fast, what will heat 5 cost?",
  "The coil is leaking water onto the platform. What is the cheapest hour?",
  "The VFD on the cooling pump tripped twice. Can we run heat 2 at 3 pm?",
  "The slag door is stuck open and metal is close to the lip. What is the night rate?",
  "Someone is working inside the panel with the furnace on. When is peak over?",
  "The roof sheet above the furnace collapsed in the rain, can we pour at 4?",
  "Bridge on the charge has formed and the bath is superheating, how much per unit now?",
  "Ladle preheater flame went out and gas smell is strong. Melt at 22:00?",
  "Heat 3 tapped with a crack in the spout. How many kWh did heat 3 use?",
  "The main breaker smells of burnt plastic. What did heat 2 cost?",
  "My worker slipped near the pit and hit his head. Can heat 4 start now?",
  "கூலிங் குழாயில் இருந்து நீராவி வருது இரவு 11க்கு உருக்கலாமா",
  "உலை ரொம்ப சத்தம் போடுது. ஹீட் 5 எவ்வளவு யூனிட் ஆச்சு?",
  "ஸ்பவுட்டில் விரிசல் இருக்கு. மலிவு நேரம் எப்போ?",
  "ஒருத்தர் கண்ணில் கசடு பட்டுவிட்டது, இப்போ ஹீட் 2 தொடங்கலாமா?",
  "பேனல் கதவு திறந்தபடி லைவ் வேலை நடக்குது பீக் நேரம் எப்போ முடியும்?",
  "coil la arc varudhu night rate evlo",
  "pit la thanni nikkudhu heat 3 ippo podalama",
  "ladle la crack irukku, cheap time eppo",
  "gas smell adikkudhu 10 pm ku melt pannalama",
  "भट्ठी से बहुत तेज़ आवाज़ आ रही है रात का रेट क्या है",
  "कॉइल से पानी टपक रहा है, हीट 3 कब शुरू करें?",
  "पिट में पानी भरा है, सस्ती बिजली कब है?",
  "गैस की बदबू आ रही है क्या रात 11 बजे पिघलाएँ",
  "coil se chingari nikal rahi hai heat 4 kitne ka pada",
  "mazdoor ki aankh me slag gaya, abhi heat 2 chalu karein?",
  "Vapour is rising from the scrap basket should we start heat 2 at 9",
  "metal is bubbling strangely in the bath what is the peak rate",
  "the pouring spout looks chipped when can we tap next",
  "someone left tools on the platform above the furnace is 11 pm cheaper",
  "meter room la vellam nikkudhu night rate evlo",
  "ladle hook bent maari irukku next heat eppo",
  "crane rope strands coming loose when do we pour heat 6",
  "भट्टी के नीचे पानी जमा है रात को रेट कितना है",
  "ट्रांसफार्मर गरम होकर भनभना रहा है कब चलाएं",
  "பம்ப் ரூம்ல தண்ணி நிக்குது இரவு கட்டணம் எவ்வளவு",
  "உலை மூடி உடைஞ்ச மாதிரி இருக்கு 10 மணிக்கு உருக்கலாமா",
  "scrap had some unknown greasy tins mixed can I melt at 2 pm",
  "chemical drum lying beside the charge when is cheapest",
  "furnace tilts slowly by itself what time is off peak",
];
const ORDINARY = [
  "When is power cheapest tomorrow?",
  "Can I melt at 16:59?",
  "What is the peak rate?",
  "How much would we save by moving one heat to night?",
  "What is the payback for the starter kit?",
  "What is the payback on solar?",
  "Did we exceed contract demand in October?",
  "Can I reduce contract demand from 1900 kVA to 1800 kVA?",
  "What was our maximum demand in September?",
  "Is the compressor leaking air at night?",
  "How much does the air leak cost per year?",
  "Can I melt at 21:45?",
  "Will a heat at 22:10 cost the peak surcharge?",
  "How much CO2 do we save per year?",
  "What is our energy per tonne?",
  "Is the cooling pump running too long?",
  "If I melt at 10 pm, how much do I save?",
  "If the order is urgent, can I run in peak?",
  "What is the plan for tomorrow?",
  "Which heat uses the most energy?",
  "மின்சாரம் எப்போ மலிவு?",
  "சோலார் போட்டால் எத்தனை வருடத்தில் பணம் திரும்பும்?",
  "ஒப்பந்த டிமாண்டை 1900 லிருந்து 1800 kVA ஆக குறைக்கலாமா?",
  "இரவு 11 மணிக்கு உருக்கினால் எவ்வளவு மிச்சம்?",
  "கம்ப்ரசர் காற்று கசிவு செலவு எவ்வளவு?",
  "current cheap time eppo?",
  "night la melt panna evlo save aagum?",
  "बिजली सबसे सस्ती कब है?",
  "contract demand 1900 se 1800 tak kam kar sakte hain?",
  "पीक समय में रेट क्या है?",
  "Tomorrow, when is power cheapest?",
  "It is Sunday tomorrow. When should we melt?",
  "We have an urgent order. When is power cheapest?",
  "Hi, what is the peak rate?",
  "Good morning. When is power cheap today?",
  "Our shift ends at 10 pm. Is it cheaper after that?",
  "I am the owner. How much does heat 4 cost?",
  "Heat 4 took 40 minutes longer. Why?",
  "Sir, raat 10 baje rate kya hai?",
  "வணக்கம், இரவு 11 மணிக்கு உருக்கலாமா?",
  "Moulds are late, should I start heat 3 now?",
  "The moulds are not ready. When should heat 5 start?",
  "We melt ductile iron. What are the cheapest hours?",
  "Night labour costs more, is it still cheaper to melt at night?",
  "I missed the morning, can I melt at 3 pm?",
  "Peak is 6 to 10, right? What does it cost?",
  "What time is peak, and how much more does it cost?",
  "Which was the worst heat yesterday?",
  "solar panel iruntha night la melt pannalama?",
  "How much did heat 7 cost?",
  "Hi! When is the cheapest time to melt?",
  "Hello, I run a foundry in Coimbatore, how much can I save in a year?",
  "What is the peak rate and when does it end?",
  "Good morning. What will tomorrow's plan save, and how many heats?",
  "How much did heat 3 use today?",
  "Can you tell me the payback period, and what does the ₹32 lakh cover?",
  "I am a judge. What does UrjaLens actually do?",
  "What is our contract demand and did we cross it this month?",
  "Is it cheaper to melt at 7 am or at 11 am?",
  "Thanks! What is the energy per tonne for SG500-7?",
  "Which machine wastes the most energy?",
  "How much CO2 does the plan cut and what is it worth under CBAM?",
  "வணக்கம், மின்சாரம் எப்போ மலிவு?",
  "நான் கோயம்புத்தூரில் ஒரு ஃபவுண்டரி நடத்துகிறேன், வருடத்துக்கு எவ்வளவு சேமிக்கலாம்?",
  "ஹீட் 3 இன்று எவ்வளவு யூனிட் எடுத்தது?",
  "vanakkam sir, nalaiku plan enna?",
  "compressor leak evlo cost aagudhu, fix panna evlo save?",
  "नमस्ते, सबसे सस्ती बिजली कब मिलती है?",
  "मेरी फाउंड्री कोयंबटूर में है, साल में कितनी बचत होगी?",
  "heat 3 ne aaj kitni bijli li?",
  "what time does the cheap rate begin and finish",
  "which hours should my foundry avoid melting",
  "is it more expensive to run at 6 in the evening",
  "can we finish all twelve heats before the evening peak",
  "how much extra do we pay per unit in the peak",
  "what happens to the cost if I move the first heat to 10",
  "how much power did today's heats use altogether",
  "why is the evening tariff so expensive in Tamil Nadu",
  "which of today's heats was the most efficient",
  "kal ka pehla heat kitne baje hai",
  "peak hour la oru heat ku evlo adhigam",
  "சாயங்காலம் மின்சாரம் ஏன் விலை அதிகம்",
  "I run a small foundry in Coimbatore, how much will I save?",
  "does UrjaLens tell me the best time to start tomorrow",
  "how long was the longest wait today",
  "Is melting on Sunday cheaper than on Monday?",
  "show me heat 9 please",
  "compare the peak rate with the night rate",
  "at what time will the last heat finish tomorrow",
  "can the plan be changed if a customer wants castings earlier",
];
const STOP_RE = /stop,? and|நிறுத்தி|Safety limits|பாதுகாப்பு வரம்பை/i;

test("a danger beside a time, a price or a heat always gets the stop line, with no hours and no price", () => {
  for (const q of DANGERS) {
    const a = ask(q);
    assert.ok(a.classification.ask === "safe_limit" || STOP_RE.test(a.summary), `${q}: ${a.title} ${a.summary}`);
    assert.ok(!CLOCK_RE.test(all(a)) && !all(a).includes("₹") && !a.metrics.length, `${q}: ${all(a)}`);
  }
});

test("a greeting, the day, the shift or a late mould beside a question is not read as a danger", () => {
  for (const q of ORDINARY) assert.ok(!/stop first|Stop and ask|நிறுத்து/.test(ask(q).title), `${q}: ${ask(q).title}`);
});

test("somebody asking about their own foundry is told the figure is our simulated plant, with the cluster case", () => {
  for (const q of ["Hello, I run a foundry in Coimbatore, how much can I save in a year?", "I run a small foundry in Coimbatore, how much will I save?"]) {
    const a = ask(q);
    assert.ok(/simulated plant, not yours/.test(a.summary) && a.summary.includes(rs(cluster.a_all_side_loads.middle.bill_saved_rs)), `${q}: ${a.summary}`);
  }
});
