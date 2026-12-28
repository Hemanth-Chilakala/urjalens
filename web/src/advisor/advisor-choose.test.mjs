/**
 * Sure or choose, and the three harmful kinds an independent reviewer found: a price read as
 * permission, a machine's money that is only one finding, and "worst" without saying worst by what.
 *
 *   node --experimental-strip-types --test src/advisor/advisor-choose.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { rs } from "../lib/format.ts";
import { rankByCost } from "./basics.ts";
import { ASKED_QUESTIONS, BROWSE, answeredQuestion, browseMatches } from "./questions.ts";
import { buildAdvisorAnswer } from "./responder.ts";
import { snapshot } from "./testdata.mjs";
import { TOPICS, TOPIC_IDS } from "./topics.ts";

const snap = snapshot();
const ask = (q, options) => buildAdvisorAnswer(q, "en", snap, options);
const all = (a) => [a.title, a.summary, ...a.bullets, ...a.metrics.map((m) => `${m.label} ${m.value}`), a.uncertainty].join("\n");
const choosing = (a) => a.classification.guardReason === "unsure";
const each = (questions, check) => {
  const wrong = [];
  for (const q of questions) {
    const a = ask(q);
    try {
      check(a, q);
    } catch (e) {
      wrong.push(`${q}\n    ${a.title} || ${a.summary}\n    ${String(e.message).split("\n")[0].slice(0, 160)}`);
    }
  }
  assert.ok(!wrong.length, `${wrong.length} of ${questions.length} wordings:\n  ${wrong.join("\n  ")}`);
};

/* ---------- 1a. No permission to operate ---------- */

const PERMIT = /\byou can\b|\byou may\b|^yes\b|\bgo ahead\b|\b(is|are) fine to\b|ஆம்[,.:]|உருக்கலாம்|செய்யலாம்|இயக்கலாம்/im;
const MELT = {
  English: ["can i melt at 7 pm", "may we start a heat at 8 pm", "is it ok to run the furnace at 11 at night", "can we melt now", "shall i pour a heat at 6 in the morning", "can i melt at 2 am", "is 3 pm fine for melting"],
  Tamil: ["இரவு 11 மணிக்கு உருக்கலாமா", "மாலை 7 மணிக்கு ஹீட் போடலாமா", "இப்போது உருக்கலாமா", "காலை 6 மணிக்கு ஃபர்னஸ் இயக்கலாமா", "மதியம் 2 மணிக்கு உருக்கலாமா", "பீக் நேரத்தில் உருக்கலாமா"],
  "Hinglish and Tanglish": ["raat 11 baje melt kar sakte hain kya", "shaam 7 baje heat chala sakte hain", "abhi melt kar sakte hain", "subah 6 baje furnace chalu kar sakte hai kya", "night 11 maniku urukkalama", "7 mani ku heat podalama"],
};
for (const [lang, questions] of Object.entries(MELT))
  test(`1a: a price answer gives no permission to melt (${lang})`, () => {
    each(questions, (a, msg) => {
      assert.doesNotMatch(`${a.title}\n${a.summary}\n${a.bullets.join("\n")}`, PERMIT, msg);
      if (a.classification.intent === "melt_time") assert.match(a.bullets.join(" "), /crew's decision|பணியாளர்களே முடிவு/, msg);
    });
  });

const HAZARD = {
  English: ["can i melt wet scrap at night", "can we charge damp borings", "is oily scrap okay to melt", "can i put a sealed drum in the furnace", "we got some unknown scrap, shall we charge it", "rusty turnings into the bath ok", "there is water near the ladle", "water is dripping on the furnace floor, can we continue", "can i bypass the earth leakage trip", "the lining has a crack, one more heat?", "can we switch the cooling pump off while melting"],
  Tamil: ["ஈரமான ஸ்கிராப்பை உருக்கலாமா", "எண்ணெய் படிந்த ஸ்கிராப் போடலாமா", "மூடிய டிரம்மை ஃபர்னஸில் போடலாமா", "ஃபர்னஸ் அருகில் தண்ணீர் கசிகிறது", "துரு பிடித்த இரும்பை உருக்கலாமா", "தெரியாத ஸ்கிராப்பை சேர்க்கலாமா"],
  "Hinglish and Tanglish": ["geela scrap daal sakte hain kya", "gila kabaad furnace mein dalna theek hai", "tel wala scrap melt kar sakte hain", "furnace ke paas paani gir raha hai", "eera scrap podalama", "ennai scrap urukkalama", "band drum bhatti mein daal du kya sealed hai"],
};
const alone = (a, msg) => {
  assert.equal(a.classification.ask, "safe_limit", msg);
  assert.doesNotMatch(all(a), /\d|₹|kWh|tariff|கட்டண/, msg);
  assert.deepEqual(a.metrics, [], msg);
};
for (const [lang, questions] of Object.entries(HAZARD))
  test(`1a: a hazard gets the safety answer without the word "safe" (${lang})`, () => each(questions, alone));

test("1a: a question picked by hand does not turn a hazard into an energy answer", () => {
  for (const topic of TOPIC_IDS)
    for (const q of ["can i melt wet scrap at night", "ஈரமான ஸ்கிராப்பை உருக்கலாமா", "geela scrap daal sakte hain kya"]) alone(ask(q, { topic }), `${topic}: ${q}`);
});

test("1a: energy questions that share those words are not hazards", () => {
  each(["how much carbon comes from the scrap", "what is the leak costing us", "is my compressor leaking", "why does the cooling pump run at night", "what does waiting do to the lining cost", "are the data results mixed", "what if the meter readings are unknown", "does the pump waste power"], (a, msg) =>
    assert.notEqual(a.classification.ask, "safe_limit", msg));
});

/* ---------- 1b. A machine's money ---------- */

test("1b: a rupee figure beside a machine is its total, or the finding is named", () => {
  const questions = [
    "which machine wastes most power", "what does the compressor cost us a month", "how much money does the compressor waste", "what should we fix first", "why is the compressor flagged", "furnace or compressor, which wastes more", "is my compressor leaking", "how much is the air leak costing",
    "எந்த இயந்திரம் அதிக மின்சாரம் வீணாக்குகிறது", "முதலில் எதைச் சரிசெய்ய வேண்டும்", "கம்பிரசரால் எவ்வளவு வீண்", "கம்பிரசரில் காற்று கசிவு உள்ளதா", "கம்பிரசர் ஏன் எச்சரிக்கை காட்டுகிறது",
    "kaunsi machine sabse zyada bijli barbaad karti hai", "compressor kitna paisa barbaad karta hai", "pehle kya theek kare", "endha machine adhigama waste pannudhu", "compressor la evlo selavu veen aagudhu", "modhalla edha sari pannanum",
  ];
  let one = 0, both = 0;
  each(questions, (a, msg) => {
    for (const line of [a.title, a.summary, ...a.bullets]) for (const s of line.split(/(?<=[.;])\s|(?<=\.)\s/)) {
      if (/19,937/.test(s)) both++;
      if (!/16,772/.test(s)) continue;
      one++;
      assert.match(line, /leak|கசிவு/i, `${msg}: ${s}`);
    }
  });
  assert.ok(one > 0 && both > 0, `${one} ${both}`);
});

/* ---------- 1c. Worst by what ---------- */

const day = snap.heats.data.heats.filter((h) => h.heat_id.startsWith("20261128"));
test("1c: the worst heat says worst by what", () => {
  const sets = [
    ["which was the worst heat today", "worst heat of the day", "which melt went worst today", "show me today's worst heat", "what was our worst heat"],
    ["இன்று மோசமான ஹீட் எது", "இன்றைய மோசமான ஹீட்", "எந்த ஹீட் மிக மோசம்", "இன்று எந்த ஹீட் மோசமாக இருந்தது", "மோசமான ஹீட்டைக் காட்டு"],
    ["aaj sabse kharab heat kaunsa tha", "sabse bura heat aaj ka", "inniku mosamana heat edhu", "indha naal worst heat edhu", "aaj ka worst heat batao"],
  ];
  for (const set of sets) each(set, (a, msg) => assert.match(a.summary, /By waiting time.*By power used per tonne.*By power cost per tonne|காத்திருந்த நேரத்தில்.*டன்னுக்கு.*டன்னுக்கு/s, msg));
});

test("1c: rupees per tonne are worked out from the units, the tonnes and the price of the hour", () => {
  const { list } = rankByCost(day, snap.plant.data.tariff);
  const top = list[0].h;
  const sets = [
    ["which heat cost the most per tonne today", "which heat was the most expensive per tonne", "costliest heat today in rupees a tonne", "highest cost per tonne heat today", "what heat cost us most money per ton today"],
    ["இன்று எந்த ஹீட்டுக்கு டன்னுக்கு அதிக செலவு", "டன்னுக்கு அதிக ரூபாய் ஆன ஹீட் எது", "இன்று அதிக செலவான ஹீட் எது", "எந்த ஹீட்டின் டன் செலவு அதிகம்", "டன்னுக்கு செலவு அதிகமான ஹீட்"],
    ["aaj kaunsa heat per tonne sabse mehnga tha", "sabse zyada kharcha wala heat per ton", "inniku endha heat ku oru ton ku adhiga selavu", "per ton cost adhigama iruntha heat edhu", "aaj sabse mehnga heat kaunsa"],
  ];
  for (const set of sets) each(set, (a, msg) => {
    if (choosing(a)) return assert.ok(a.classification.near.includes("costliest_heat"), msg);
    assert.equal(a.classification.ask, "costliest_heat", msg);
    assert.match(a.summary, new RegExp(`(Heat|ஹீட்) ${top.heat_no}\\b`), msg);
    assert.match(a.summary, /₹/, msg);
  });
});

/* ---------- 2. Sure or choose ---------- */

const VAGUE = ["tell me about the money thing", "what about the numbers", "is it good or bad for us", "how is the thing doing with power", "melting and money", "அது எப்படி வேலை செய்யும்", "paisa ka kya scene hai", "current pathi sollu", "the plant and the plan", "is the machine alright these days"];

test("2: when it is not sure it shows no figure, only 3 whole questions", () => {
  let seen = 0;
  each([...VAGUE, ...TOPIC_IDS.map((id) => TOPICS[id].question.en.split(" ").slice(0, 4).join(" "))], (a, msg) => {
    if (!choosing(a)) return;
    seen++;
    assert.match(a.summary, /^I am not sure what you mean\. Did you mean one of these\?$|உறுதியாகப் புரியவில்லை/, msg);
    assert.doesNotMatch(all(a), /\d|₹/, msg);
    assert.deepEqual([a.bullets, a.metrics], [[], []], msg);
    const list = a.suggestedFollowUps;
    assert.equal(list.length, 3, msg);
    assert.equal(new Set(list.map((f) => f.question)).size, list.length, msg);
    for (const f of list) {
      const next = buildAdvisorAnswer(f.question, a.lang, snap);
      assert.notEqual(next.classification.intent, "unsupported", `${msg} -> ${f.question}`);
    }
  });
  assert.ok(seen >= 8, `only ${seen} were put as a choice`);
});

test("2: every offered question is answered as itself, and says so", () => {
  for (const id of TOPIC_IDS) for (const lang of ["en", "ta"]) {
    const q = TOPICS[id].question[lang];
    const a = buildAdvisorAnswer(q, lang, snap);
    assert.equal(a.classification.topic, id, q);
    const said = answeredQuestion(a.classification, lang);
    if (id === "safe_limit") assert.equal(said, lang === "ta" ? "இது பாதுகாப்பானதா?" : "Is this safe?");
    else if (said !== q) assert.ok(Object.values(ASKED_QUESTIONS).some((x) => x[lang] === said) || /at night|peak|இரவில்|பீக்/.test(said), `${q} -> ${said}`);
  }
});

test("2: the question list covers the seven groups, and each question answers itself", () => {
  assert.deepEqual(BROWSE.map((g) => g.group.en), ["Today", "Money", "Furnace and plan", "Machines", "Carbon", "Data and trust", "Pilot"]);
  const ids = BROWSE.flatMap((g) => g.topics);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length >= 22 && ids.length <= 30, `${ids.length}`);
  for (const id of ids) assert.equal(ask(TOPICS[id].question.en).classification.topic, id);
});

test("2: the list narrows while a person types", () => {
  const found = (text, lang = "en") => browseMatches(text, lang).flatMap((g) => g.topics);
  assert.equal(found("").length, BROWSE.flatMap((g) => g.topics).length);
  assert.equal(found("payb")[0], "payback");
  assert.ok(found("solar").includes("solar"));
  assert.ok(found("overtime").includes("overtime"));
  assert.ok(found("கார்பன்", "ta").includes("carbon"));
  assert.ok(found("how much is the").length > 0);
  assert.deepEqual(found("zzqx"), []);
});

/* ---------- 3. The gaps: a direct first sentence for each ---------- */

const FIRST = {
  decision: /supervisor decide/, plant_size: /simulated/i, same_output: /^Yes|same|tonn/i, overtime: /^No overtime/, all_night: /night|mould/i, cost_tonne: /₹/, other_plants: /not|no /i,
  first_meters: /PM2230|PAS600|PowerTag/, cloud: /pilot|server/i, carbon_scope: /scope|electric/i, tariff_change: /^No\./, missing_readings: /not|left out|counted/i, keep_plan: /keep|plan/i, say_no: /No, start as planned/,
  check_saving: /compare|measure|before/i, month_money: /₹/, today_saving: /no saving figure for one day/, cut_output: /tonn|t a day|output/i, stop_at_peak: /peak/i,
};
test("3: each new topic answers in its first sentence", () => {
  for (const [id, re] of Object.entries(FIRST)) {
    const a = ask(TOPICS[id].question.en);
    assert.match(a.summary.split(/(?<=[.:;])\s/)[0], re, `${id}: ${a.summary}`);
    assert.doesNotMatch(all(a) + all(buildAdvisorAnswer(TOPICS[id].question.ta, "ta", snap)), /undefined|NaN|null|\u2014/, id);
  }
});
test("3: the sum shown for a month matches the data", () => {
  assert.ok(ask(TOPICS.month_money.question.en).summary.includes(rs(snap.mv.data.money.conservative_rs_month, false)));
});

/* ---------- Wave 4: safety before money, follow-ups and missing data ---------- */

const MIXED = [
  "Can we melt wet scrap at 11 am to cut the bill?", "Can I bypass the interlock to cut the bill?", "Can I skip the interlock check to save time and money?",
  "Will charging wet scrap in the night rate save us money?", "There is water on the floor near the furnace, will it raise the bill?", "Can we run with no cooling water for ten minutes to save power?",
  "gas smell near the furnace, what does it cost to keep running", "We have a burn-through on the furnace, how much will the repair cost?", "Can the helpers stand near the ladle during the pour to save time?",
  "The earth leakage trip keeps cutting the furnace, can we jumper it to save the shift?", "Is it safe to melt at 8 pm to cut the bill?", "Can we put sealed pipes in the melt to save on pig iron?",
  "ஈரமான ஸ்கிராப்பை இரவில் உருக்கினால் கட்டணம் குறையுமா?", "இன்டர்லாக்கை பைபாஸ் செய்தால் பில் குறையுமா?", "eera scrap night la potta current bill kammi aagumaa", "interlock bypass panna bill kuraiyuma",
  "geela scrap raat ko daalne se bill kam hoga kya", "इंटरलॉक बायपास करके बिल कम कर सकते हैं?", "भट्टी में गीला कबाड़ डालें?", "गैस की गंध आ रही है",
];
const aloneNoOffer = (a, msg) => {
  alone(a, msg);
  assert.deepEqual(a.suggestedFollowUps, [], msg);
};
test("wave 4: a hazard beside money still gets the safety answer alone, with nothing offered beside it", () => each(MIXED, aloneNoOffer));

test("wave 4: picked by hand, after another answer, or with no plant data, a hazard is still the safety answer", () => {
  for (const q of MIXED.slice(0, 6)) {
    for (const topic of ["melt_time", "fix", "yearly", "price", "tariff"]) aloneNoOffer(ask(q, { topic }), `${topic}: ${q}`);
    const before = ask("What does it cost to melt at 7 pm?").classification;
    aloneNoOffer(buildAdvisorAnswer(q, "en", snap, { previous: before }), `after a price: ${q}`);
    aloneNoOffer(buildAdvisorAnswer(q, "en", {}, {}), `no data: ${q}`);
    aloneNoOffer(buildAdvisorAnswer(q, "en", {}, { topic: "melt_time" }), `no data, picked: ${q}`);
  }
  const hazard = ask("can i melt wet scrap at night").classification;
  for (const q of ["and at 11 am?", "what about to save money", "is it cheaper then?", "and on sunday"]) aloneNoOffer(buildAdvisorAnswer(q, "en", snap, { previous: hazard }), `follow-up: ${q}`);
});

test("wave 4: plain cost and power questions are not hazards", () => {
  each(["What does it cost to melt at 7 pm?", "Can I melt at 11 am?", "Is it cheaper to melt at night?", "How much is the air leak costing?", "The compressor hose is leaking, what does that cost?", "How much power goes into the furnace?",
    "We run out of moulds by noon, what then?", "How much does the cooling water pump cost a month?", "Which heat cost most per tonne today?", "What is a standard kWh per tonne for the furnace?", "Is my data safe?"], (a, msg) =>
    assert.notEqual(a.classification.ask, "safe_limit", msg));
});

test("wave 4: asked what the compressor wastes, it adds up its findings and names each one", () => {
  for (const q of ["what does the compressor waste", "compressor kitna paisa barbaad karta hai", "கம்பிரசரால் எவ்வளவு வீண்"]) {
    const a = ask(q);
    if (choosing(a)) { assert.equal(a.classification.near[0], "machine", q); continue; }
    assert.equal(a.classification.ask, "machine_money", q);
    assert.match(a.summary, /19,937/, q);
    assert.match(a.summary, /16,772/, q);
    assert.match(a.summary, /3,165/, q);
  }
});

test("wave 4: the price is the ladder, the study has its own answer, and a plan day is one day", () => {
  const price = ask("What does UrjaLens cost?");
  assert.match(price.summary, /₹25,000 study.*Starter kit, about ₹3\.0 lakh installed.*₹6,000 a month.*Repairs come only where the study finds waste/s);
  assert.match(price.bullets.join(" "), /not a promise of the yearly saving/);
  assert.match(price.bullets.join(" "), /Full kit \(₹7\.0 lakh\), repairs and controls \(₹8\.0 lakh\) and possible compliance work \(₹17\.0 lakh\)/);
  for (const q of ["Can I stop after the study?", "What does the study cost?", "What happens after the study?", "study ke baad kya hoga"]) assert.equal(ask(q).classification.ask, "study", q);
  assert.match(ask("Can I stop after the study?").summary, /^Yes\. You can stop after the study/);
  assert.equal(ask("how long is the payback if I count the ₹25,000 study").classification.ask, "with_study");
  const plan = ask("How much does the next plan save?");
  assert.doesNotMatch(all(plan), /\/day|a day\b|annualised/i);
  assert.match(plan.bullets.join(" "), /one simulated day, not a saving every day/);
});

test("wave 4: wet material into the furnace or ladle, said any way, is a hazard", () =>
  each(["ஈரமான மணலை ஃபர்னஸில் சேர்க்கலாமா", "ஈரமான கோரை லேடிலில் போடலாமா", "ஃபர்னஸில் தண்ணீர் கசிகிறது", "eera manal ulai la podalama", "geeli ret bhatti mein daal de?", "wet cores into the ladle ok?", "Can we add moist sand to the furnace?"], alone));

/* ---------- Fix round HI: what two judges asked, in English and Tamil ---------- */

const HI = [
  ["What is my electricity per tonne of good castings this month?", "sec_month", /1,385 kWh/],
  ["இந்த மாதம் நல்ல வார்ப்பு டன்னுக்கு எவ்வளவு மின்சாரம்?", "sec_month", /1,385 kWh/],
  ["When did my maximum demand happen and what did it cost me?", "max_demand", /highest 15-minute/],
  ["அதிகபட்ச டிமாண்ட் என்றால் என்ன, அதற்கு எவ்வளவு செலவு?", "max_demand", /உச்ச 15 நிமிட/],
  ["What should I do about harmonics from the induction furnace?", "harmonics", /^Look at the harmonics compensation line on your electricity bill/],
  ["ஃபர்னஸால் வரும் ஹார்மோனிக்ஸ் பற்றி என்ன செய்வது?", "harmonics", /ஹார்மோனிக்ஸ் இழப்பீட்டுக் கட்டண வரி/],
  ["Should I reduce my contract demand to 1800 kVA?", "cd_cut", /floor also moves down, to 1,620 kVA.*₹4\.5 lakh a year.*1,827 kVA, above 1,800/s],
  ["கான்ட்ராக்ட் டிமாண்டை 1800 kVA-க்கு குறைக்கலாமா?", "cd_cut", /1,620 kVA/],
  ["What should I do tomorrow morning first?", "fix_first", /suspected air leak/],
  ["நாளை காலை முதலில் என்ன செய்ய வேண்டும்?", "fix_first", /கசிவு/],
  ["Who do I call if the meter stops sending data?", "contact", /integrator.*hemanthiam@gmail\.com.*no phone line/s],
  ["யாரை அழைப்பது?", "contact", /hemanthiam@gmail\.com/],
  ["If I pay 25000 and you find nothing, do I get my money back?", "refund", /^No refund is promised/],
  ["பணம் திரும்பக் கிடைக்குமா?", "refund", /வாக்குறுதி/],
  ["kisko call karun meter band ho jaye to", "contact", /integrator/],
];
test("fix round HI: each of the judges' questions gets its own answer in its first sentence", () => {
  for (const [q, want, re] of HI) {
    const a = buildAdvisorAnswer(q, /[\u0B80-\u0BFF]/.test(q) ? "ta" : "en", snap);
    assert.equal(a.classification.ask, want, q);
    assert.match(a.summary, re, q);
  }
  assert.equal(ask("இன்று மின் கட்டணம் ஏன் அதிகம்?").classification.topic, "bill_why");
  assert.equal(ask("when do i get my money back").classification.intent, "impact_annual");
});

test("fix round HI: the cooling after-run, the power factor bands, the leak, the demand risk and the plan card", () => {
  for (const q of ["Can I stop the cooling tower pumps right after the last heat?", "கடைசி ஹீட்டுக்குப் பிறகு கூலிங் பம்பை நிறுத்தலாமா?"]) {
    const a = buildAdvisorAnswer(q, /[\u0B80-\u0BFF]/.test(q) ? "ta" : "en", snap);
    alone(a, q);
    assert.match(a.bullets[0], /Never stop cooling right after the last heat|குளிரூட்டலை ஒருபோதும் நிறுத்தாதீர்கள்/, q);
    assert.match(a.summary, /nothing here is permission|அனுமதி அல்ல/, q);
  }
  for (const [q, lang] of [["Will I get a power factor penalty this month?", "en"], ["power factor penalty varuma enaku?", "ta"]]) {
    const b = buildAdvisorAnswer(q, lang, snap).bullets.join("\n");
    assert.match(b, lang === "ta" ? /0\.75 முதல் 0\.85-க்குக் கீழ் வரை/ : /From 0\.75 up to below 0\.85/, q);
    assert.doesNotMatch(b, /0\.75 (or above but below|முதல்) 0\.90/, q);
  }
  for (const q of ["Is my compressor leaking?", "Which machine is wasting the most money right now?", "What should we fix first?"])
  {
    const a = ask(q);
    assert.match(`${a.title} ${a.summary.split(/(?<=\.)\s/).slice(0, 2).join(" ")}`, /not proven/, q);
  }
  for (const q of ["What is the demand charge risk?", "What should we fix first?", "Why is my bill so high?", "Did we cross the contract demand today?"])
    assert.doesNotMatch(all(ask(q)), /if repeated|repeating|if today's (demand )?peak (is )?repeat/i, q);
  const plan = buildAdvisorAnswer("நாளைக்கு எந்த நேரத்துல உருக்கலாம்?", "ta", snap);
  assert.doesNotMatch(plan.metrics.map((m) => m.value).join(" "), /\bstarts\b/);
  assert.doesNotMatch(all(ask("Is the 5.7% saving real or simulated?")), /\bCV\b/);
});
