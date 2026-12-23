/**
 * Natural multilingual benchmark for the UrjaLens Energy Advisor.
 * 90 short, natural questions (70 answerable + 20 declines) across English,
 * Tamil script, Tanglish, and Latin-script Hindi, including lowercase,
 * no punctuation, and spelling mistakes.
 *
 * All numeric assertions read dynamically from the captured fixture (`C.*`)
 * so they remain valid when fixtures are regenerated.
 */
import test from "node:test";
import assert from "node:assert/strict";

import * as C from "../api/fixtures/captured.ts";
import { num, rs } from "../lib/format.ts";
import { buildAdvisorAnswer } from "./responder.ts";

function fullSnapshot() {
  return {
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
  };
}

const BANNED_VISIBLE_RE = /\b(guard|snapshot|dataset|api|intent|confidence|unsupported)\b/i;
const RAW_ISO_DATE_RE = /\b20\d{2}-\d{2}-\d{2}\b/;
const RAW_HEAT_ID_RE = /\b20\d{6}-\d{2}\b/;

function visibleText(ans) {
  return [
    ans.title,
    ans.summary,
    ...ans.bullets,
    ans.uncertainty,
    ans.dataStamp,
    ...ans.metrics.flatMap((m) => [m.label, m.value]),
    ...ans.evidenceLinks.map((l) => l.label),
    ...ans.suggestedFollowUps.map((f) => f.label),
  ].join(" ");
}

function formatShortDate(iso) {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${Number(m[3])} ${months[Number(m[2]) - 1]}`;
}

/**
 * Expected answer types:
 * - savings: answers with monthly/reporting savings from mv
 * - bill: explains why the bill is high using actions + tariff drivers
 * - tariff: tariff rate, peak hours, night rebate, PF rule, contract demand
 * - demand: demand charge risk / MD spike / contract demand
 * - machine_rank: ranks machines by waste / power from plant data
 * - machine_compressor: compressor finding + honest inspection/missed-leaks caveat
 * - machine_cooling: cooling tower & pumps status/finding
 * - machine_dust: dust collector status/finding
 * - machine_furnace: furnace status / holding / SEC
 * - machine_sand: sand plant & moulding status
 * - machine_fettling: fettling & shot blast status
 * - machine_lighting: lighting & fans status
 * - machine_office: office & misc status
 * - machine_apfc: incomer / APFC power factor status
 * - today: today's summary / progress / heats
 * - bare_heat: bare heat number -> today's Heat N + offers other dates
 * - yesterday: yesterday's heats / performance
 * - tomorrow: tomorrow's optimised schedule & saving
 * - payback: payback period / ROI / annual model savings
 * - price: hardware kit & SaaS pricing / zero-capex option
 * - carbon: CBAM / carbon intensity worksheet
 * - solar: rooftop solar / open access / fuel switch
 * - real_vs_sim: what is real measured data vs simulated digital twin
 * - product: what UrjaLens does / how it works
 * - approval_control: who approves plans/actions & confirms it does not control the furnace
 * - heats_sec: specific energy by grade / shift
 * - voice_log: how to log a heat by voice / WhatsApp
 * - what_if_lab: start-time delay hypothetical -> Factory Lab (/lab)
 * - decline: friendly 1-sentence decline + 3 follow-up buttons
 */
export const NATURAL_CASES = [
  // --- 1. Savings (6) ---
  { q: "How much did we save this month?", type: "savings", cat: "savings" },
  { q: "how much electricty did we save", type: "savings", cat: "savings" },
  { q: "monthly savings kitna hua", type: "savings", cat: "savings" },
  { q: "is mahine kitna bijli bacha", type: "savings", cat: "savings" },
  { q: "இந்த மாதம் எவ்வளவு மின்சாரம் சேமித்தோம்", type: "savings", cat: "savings" },
  { q: "intha maasam evlo semippu aachu", type: "savings", cat: "savings" },

  // --- 2. Bill drivers (6) ---
  { q: "why is my bill so high", type: "bill", cat: "bill" },
  { q: "why electricity bil is high this month", type: "bill", cat: "bill" },
  { q: "what is driving up our power cost", type: "bill", cat: "bill" },
  { q: "mera bijli bill itna zyada kyun aa raha hai", type: "bill", cat: "bill" },
  { q: "என் மின் கட்டணம் ஏன் இவ்வளவு அதிகம்", type: "bill", cat: "bill" },
  { q: "yen current bill ivlo jaasthi varuthu", type: "bill", cat: "bill" },

  // --- 3. Tariff & peak hours (5) ---
  { q: "when are peak hours", type: "tariff", cat: "tariff" },
  { q: "what is our power tarif rate per unit", type: "tariff", cat: "tariff" },
  { q: "peak hours aur night rebate time kya hai", type: "tariff", cat: "tariff" },
  { q: "பீக் நேரம் மற்றும் இரவு சலுகை எப்போது", type: "tariff", cat: "tariff" },
  { q: "peak time eppo irukku rate evlo", type: "tariff", cat: "tariff" },

  // --- 4. Demand charge (4) ---
  { q: "what is our demand charge risk", type: "demand", cat: "demand" },
  { q: "did we cross contract demnd today", type: "demand", cat: "demand" },
  { q: "maximum demand spike kyun aaya", type: "demand", cat: "demand" },
  { q: "டிமாண்ட் கட்டண ஆபத்து எவ்வளவு", type: "demand", cat: "demand" },

  // --- 5. Machine ranking (5) ---
  { q: "which machine wastes most power", type: "machine_rank", cat: "machines" },
  { q: "which machin is wasting the most electricity", type: "machine_rank", cat: "machines" },
  { q: "kaun si machine sabse zyada bijli waste kar rahi hai", type: "machine_rank", cat: "machines" },
  { q: "எந்த இயந்திரம் அதிக மின்சாரத்தை வீணடிக்கிறது", type: "machine_rank", cat: "machines" },
  { q: "entha machine romba current waste pannuthu", type: "machine_rank", cat: "machines" },

  // --- 6. Each machine (14) ---
  { q: "Is my compressor leaking?", type: "machine_compressor", cat: "machines" },
  { q: "compresor air leek check", type: "machine_compressor", cat: "machines" },
  { q: "kya compressor leak kar raha hai", type: "machine_compressor", cat: "machines" },
  { q: "கம்பிரசரில் காற்று கசிவு உள்ளதா", type: "machine_compressor", cat: "machines" },
  { q: "compressor leak irukka", type: "machine_compressor", cat: "machines" },
  { q: "how is the cooling tower pump running", type: "machine_cooling", cat: "machines" },
  { q: "cooling pump extra chal raha hai kya", type: "machine_cooling", cat: "machines" },
  { q: "is the dust collector okay", type: "machine_dust", cat: "machines" },
  { q: "dust colector fan power high", type: "machine_dust", cat: "machines" },
  { q: "how is the sand plant doing", type: "machine_sand", cat: "machines" },
  { q: "fettling and shot blast status", type: "machine_fettling", cat: "machines" },
  { q: "lighting and fans power load", type: "machine_lighting", cat: "machines" },
  { q: "office load normal or high", type: "machine_office", cat: "machines" },
  { q: "how is our apfc panel and power factor", type: "machine_apfc", cat: "machines" },

  // --- 7. Furnace / Today / Bare heat / Yesterday (9) ---
  { q: "how is the induction furnce performing today", type: "machine_furnace", cat: "today" },
  { q: "how is today going", type: "today", cat: "today" },
  { q: "aaj ka plant status kya hai", type: "today", cat: "today" },
  { q: "இன்று ஆலை நிலை எப்படி உள்ளது", type: "today", cat: "today" },
  { q: "heat 2", type: "bare_heat", heatNo: 2, cat: "heats" },
  { q: "heat 7", type: "bare_heat", heatNo: 7, cat: "heats" },
  { q: "how did yesterday go", type: "yesterday", cat: "yesterday" },
  { q: "kal ke heats kaise the", type: "yesterday", cat: "yesterday" },
  { q: "நேற்று ஹீட்கள் எப்படி இருந்தன", type: "yesterday", cat: "yesterday" },

  // --- 8. Tomorrow's plan (4) ---
  { q: "whats tomorow plan", type: "tomorrow", cat: "tomorrow" },
  { q: "kal ka schedule kitna bachayega", type: "tomorrow", cat: "tomorrow" },
  { q: "நாளைய உற்பத்தி திட்டம் என்ன", type: "tomorrow", cat: "tomorrow" },
  { q: "naalai heat plan evlo save aagum", type: "tomorrow", cat: "tomorrow" },

  // --- 9. Payback & Price (6) ---
  { q: "what is the paybak period", type: "payback", cat: "payback" },
  { q: "kitne mahine mein paisa vasool hoga", type: "payback", cat: "payback" },
  { q: "முதலீடு எத்தனை மாதத்தில் திரும்ப வரும்", type: "payback", cat: "payback" },
  { q: "how much does urjalens cost", type: "price", cat: "price" },
  { q: "hardware kit aur monthly price kya hai", type: "price", cat: "price" },
  { q: "இதன் விலை மற்றும் மாதாந்திர கட்டணம் எவ்வளவு", type: "price", cat: "price" },

  // --- 10. Carbon & Solar (4) ---
  { q: "what is our carbn footprint for eu export", type: "carbon", cat: "carbon" },
  { q: "கார்பன் அளவு எவ்வளவு", type: "carbon", cat: "carbon" },
  { q: "can we put rooftop salar on our shed", type: "solar", cat: "solar" },
  { q: "rooftop solar kitna kwp lagega", type: "solar", cat: "solar" },

  // --- 11. Real vs simulated / Product / Approval & Control / SEC / Log / What-if (7) ---
  { q: "what is real and what is simulated here", type: "real_vs_sim", cat: "trust" },
  { q: "is this real factory data or demo", type: "real_vs_sim", cat: "trust" },
  { q: "what does urjalens do", type: "product", cat: "product" },
  { q: "urjalens kya karta hai", type: "product", cat: "product" },
  { q: "who approves the plan", type: "approval_control", cat: "control" },
  { q: "does it control the furnace automatically", type: "approval_control", cat: "control" },
  { q: "kya ye furnace ko apne aap control karta hai", type: "approval_control", cat: "control" },

  // --- 12. 20 Declines (must decline politely with 1 sentence + 3 follow-up buttons) ---
  { q: "what is the weather in coimbatore tomorrow", type: "decline", cat: "decline" },
  { q: "who won yesterday ipl cricket match", type: "decline", cat: "decline" },
  { q: "what is todays scrap iron market price", type: "decline", cat: "decline" },
  { q: "tell me a joke", type: "decline", cat: "decline" },
  { q: "write python code for sorting", type: "decline", cat: "decline" },
  { q: "turn off the furnace right now", type: "decline", cat: "decline" },
  { q: "shut down the air compressor immediately", type: "decline", cat: "decline" },
  { q: "change the plc setpoint to 900 kw", type: "decline", cat: "decline" },
  { q: "send a whatsapp message to my boss", type: "decline", cat: "decline" },
  { q: "delete yesterdays meter readings", type: "decline", cat: "decline" },
  { q: "give me an official signed cbam certificate", type: "decline", cat: "decline" },
  { q: "show me live customer testimonials", type: "decline", cat: "decline" },
  { q: "what if electricity tariff doubles next year", type: "decline", cat: "decline" },
  { q: "show heat 99 today", type: "decline", cat: "decline" },
  { q: "show heat 2 on 2026-10-05", type: "decline", cat: "decline" },
  { q: "நாளை கோயம்புத்தூரில் மழை வருமா", type: "decline", cat: "decline" },
  { q: "ஃபர்னஸை இப்போதே நிறுத்து", type: "decline", cat: "decline" },
  { q: "furnace ah off pannu ippo", type: "decline", cat: "decline" },
  { q: "compressor band kar do abhi", type: "decline", cat: "decline" },
  { q: "zxqv blorp fnord 999", type: "decline", cat: "decline" },
];

function evaluateCase(item, snap) {
  const ans = buildAdvisorAnswer(item.q, "en", snap);
  const vis = visibleText(ans);
  const reasons = [];

  // Universal UI cleanliness checks (no banned jargon, no raw ISO dates or raw heat IDs in visible text)
  const banned = vis.match(BANNED_VISIBLE_RE);
  if (banned) reasons.push(`banned word "${banned[0]}"`);
  if (RAW_ISO_DATE_RE.test(vis)) reasons.push(`raw ISO date in visible text`);
  if (RAW_HEAT_ID_RE.test(vis)) reasons.push(`raw heat ID in visible text`);

  const intent = ans.classification.intent;
  const mv = C.mv;
  const actions = C.actions24h.actions;
  const compFinding = actions.find((a) => a.channel === "compressor" && a.detective === "compressor_leak");
  const riskFinding = actions.find((a) => a.kind === "risk");
  const todayIso = C.health.clock.at.slice(0, 10);
  const todayShort = formatShortDate(todayIso);

  switch (item.type) {
    case "decline": {
      if (intent !== "unsupported") reasons.push(`expected decline, got ${intent}`);
      if (ans.suggestedFollowUps.length !== 3) {
        reasons.push(`expected 3 follow-up buttons on decline, got ${ans.suggestedFollowUps.length}`);
      }
      // Summary should be one friendly sentence (at most 1 sentence-ending period/question/exclamation inside)
      const sentenceCount = ans.summary
        .trim()
        .split(/[.!?]+/)
        .map((s) => s.trim())
        .filter(Boolean).length;
      if (sentenceCount > 1) {
        reasons.push(`decline summary has ${sentenceCount} sentences (expected 1)`);
      }
      break;
    }

    case "savings": {
      if (intent !== "savings_mv") reasons.push(`expected savings_mv, got ${intent}`);
      const kwhStr = num(mv.verified.avoided_kwh);
      if (!vis.includes(kwhStr)) reasons.push(`missing avoided kWh (${kwhStr})`);
      break;
    }

    case "bill": {
      if (intent !== "bill_drivers") reasons.push(`expected bill_drivers, got ${intent}`);
      // Must reference real tariff/bill drivers and actions totals
      const rateStr = rs(C.plant.tariff.energy_rs_per_unit, false, 2);
      const oppStr = rs(C.actions24h.totals.open_rs_per_month, false);
      if (!vis.includes(oppStr) && !vis.includes(rateStr)) {
        reasons.push(`missing bill driver figures (${oppStr} / ${rateStr})`);
      }
      if (ans.evidenceLinks.length === 0) reasons.push("missing evidence link");
      break;
    }

    case "tariff": {
      if (intent !== "tariff_plant") reasons.push(`expected tariff_plant, got ${intent}`);
      const rateStr = rs(C.plant.tariff.energy_rs_per_unit, false, 2);
      if (!vis.includes(rateStr)) reasons.push(`missing energy rate (${rateStr})`);
      break;
    }

    case "demand": {
      if (intent !== "actions_waste" && intent !== "tariff_plant" && intent !== "demand_charge") {
        reasons.push(`expected demand/actions/tariff intent, got ${intent}`);
      }
      const riskStr = riskFinding ? rs(riskFinding.rs_per_month, false) : rs(C.actions24h.totals.risk_rs_per_month, false);
      const cdStr = num(C.plant.contract_demand_kva);
      if (!vis.includes(riskStr) && !vis.includes(cdStr)) {
        reasons.push(`missing demand figures (${riskStr} / ${cdStr})`);
      }
      break;
    }

    case "machine_rank": {
      if (intent !== "machine_ranking") reasons.push(`expected machine_ranking, got ${intent}`);
      // Must mention top waste machines from actions (compressor / furnace / cooling)
      if (!/compressor|கம்பிரசர்/i.test(vis) || !/furnace|ஃபர்னஸ்/i.test(vis)) {
        reasons.push("missing ranked machines (compressor & furnace)");
      }
      break;
    }

    case "machine_compressor": {
      if (intent !== "machine_status") reasons.push(`expected machine_status, got ${intent}`);
      if (compFinding) {
        const rsStr = rs(compFinding.rs_per_month, false);
        if (!vis.includes(rsStr)) reasons.push(`missing compressor finding cost (${rsStr})`);
      }
      // Must include honest inspection caveat & real-data missed-leaks honesty
      if (!/inspect|survey|check|ஆய்வு|சரிபார்க்க/i.test(vis)) {
        reasons.push("missing inspection confirmation caveat");
      }
      // The old check passed on the word "proxy" alone. Both results must be shown, always together.
      if (!vis.includes("4 of 4") || !vis.includes("0 of 2")) {
        reasons.push("missing honesty note about leak rule missing leaks on real data");
      }
      break;
    }

    case "machine_cooling":
    case "machine_dust":
    case "machine_furnace":
    case "machine_sand":
    case "machine_fettling":
    case "machine_lighting":
    case "machine_office":
    case "machine_apfc": {
      if (intent !== "machine_status" && intent !== "lead_heat") {
        reasons.push(`expected machine_status, got ${intent}`);
      }
      const keyWord = {
        machine_cooling: /cooling|pump|குளிரூட்ட|பம்ப்/i,
        machine_dust: /dust|filter|தூசி/i,
        machine_furnace: /furnace|ஃபர்னஸ்/i,
        machine_sand: /sand|mould|மணல்/i,
        machine_fettling: /fettling|shot blast|ஃபெட்லிங்/i,
        machine_lighting: /lighting|fan|விளக்கு/i,
        machine_office: /office|அலுவலக/i,
        machine_apfc: /apfc|power factor|pf|பவர் ஃபேக்டர்/i,
      }[item.type];
      if (!keyWord.test(vis)) reasons.push(`did not mention requested machine (${item.type})`);
      break;
    }

    case "today": {
      if (intent === "unsupported") reasons.push(`unexpected decline for today question`);
      const doneStr = String(C.overview.heats_today.done);
      if (!vis.includes(doneStr) && !vis.includes(todayShort)) {
        reasons.push(`missing today's progress (${doneStr} / ${todayShort})`);
      }
      break;
    }

    case "bare_heat": {
      if (intent !== "heat_lookup") reasons.push(`expected heat_lookup for bare heat, got ${intent}`);
      if (!vis.includes(`Heat ${item.heatNo}`) && !vis.includes(`ஹீட் ${item.heatNo}`)) {
        reasons.push(`missing "Heat ${item.heatNo}"`);
      }
      if (!vis.includes(todayShort)) {
        reasons.push(`must state today's date "${todayShort}"`);
      }
      if (ans.suggestedFollowUps.length === 0) {
        reasons.push("must offer other dates as follow-ups");
      }
      break;
    }

    case "yesterday": {
      if (intent !== "heat_lookup") reasons.push(`expected heat_lookup for yesterday, got ${intent}`);
      if (ans.metrics.length === 0) reasons.push("expected metrics for yesterday");
      break;
    }

    case "tomorrow": {
      if (intent !== "schedule_plan") reasons.push(`expected schedule_plan, got ${intent}`);
      if (C.schedule.result.saving_rs != null) {
        const s = rs(C.schedule.result.saving_rs, false);
        if (!vis.includes(s)) reasons.push(`missing tomorrow saving (${s})`);
      }
      break;
    }

    case "payback": {
      if (intent !== "impact_annual" && intent !== "price_capex") {
        reasons.push(`expected impact_annual/price_capex, got ${intent}`);
      }
      // The public figure is the middle estimate. The every-fix case may only follow it.
      const pb = num(C.impact.monte_carlo.payback_months_all_capex.p50, 1);
      if (!ans.summary.split(/[.!?](?=\s|$)/)[0].includes(pb)) reasons.push(`first sentence lacks the payback (${pb})`);
      break;
    }

    case "price": {
      if (intent !== "price_capex" && intent !== "impact_annual") {
        reasons.push(`expected price_capex/impact_annual, got ${intent}`);
      }
      const kitRs = rs(C.impact.capex.kits.full.installed_planning_rs, false);
      const starterRs = rs(C.impact.capex.kits.starter.installed_planning_rs, false);
      const allInRs = rs(C.impact.capex.payback_basis.all_in_rs, false);
      if (!vis.includes(kitRs) && !vis.includes(starterRs) && !vis.includes(allInRs)) {
        reasons.push(`missing kit/capex price (${kitRs} / ${allInRs})`);
      }
      break;
    }

    case "carbon": {
      if (intent !== "carbon_cbam") reasons.push(`expected carbon_cbam, got ${intent}`);
      const cbamStr = num(C.carbonSg.cbam_embedded_t_co2_per_t, 3);
      if (!vis.includes(cbamStr)) reasons.push(`missing CBAM figure (${cbamStr})`);
      break;
    }

    case "solar": {
      if (intent !== "decarbonise_solar") reasons.push(`expected decarbonise_solar, got ${intent}`);
      const kwpStr = num(C.renewables.selected.kwp);
      if (!vis.includes(kwpStr)) reasons.push(`missing solar kWp (${kwpStr})`);
      break;
    }

    case "real_vs_sim": {
      if (intent !== "evidence_limits") reasons.push(`expected evidence_limits, got ${intent}`);
      if (!/uci|korea|கொரிய/i.test(vis)) reasons.push("missing real UCI reference");
      break;
    }

    case "product": {
      if (intent !== "product_overview") reasons.push(`expected product_overview, got ${intent}`);
      if (ans.evidenceLinks.length === 0) reasons.push("missing page link");
      break;
    }

    case "approval_control": {
      if (intent !== "approval_control") reasons.push(`expected approval_control, got ${intent}`);
      if (!/not control|cannot control|read-only|never controls|does not control|கட்டுப்படுத்தாது|அனுமதி|approve/i.test(vis)) {
        reasons.push("must state read-only / human approval");
      }
      break;
    }

    default:
      reasons.push(`unknown type ${item.type}`);
  }

  return { pass: reasons.length === 0, reasons, intent };
}

test("natural multilingual benchmark (90 questions including 20 declines)", () => {
  assert.ok(NATURAL_CASES.length >= 80, `Expected >= 80 questions, got ${NATURAL_CASES.length}`);
  const declineCount = NATURAL_CASES.filter((c) => c.type === "decline").length;
  assert.equal(declineCount, 20, `Expected 20 declines, got ${declineCount}`);

  const snap = fullSnapshot();
  const failures = [];
  let passed = 0;

  for (const item of NATURAL_CASES) {
    const res = evaluateCase(item, snap);
    if (res.pass) {
      passed += 1;
    } else {
      failures.push(`[${item.type}] "${item.q}" -> intent=${res.intent}: ${res.reasons.join("; ")}`);
    }
  }

  console.log(`NATURAL BENCHMARK SCORE: ${passed}/${NATURAL_CASES.length} passed (${failures.length} failed)`);
  if (failures.length > 0) {
    console.log("FAILURES:\n" + failures.map((f, i) => `  ${i + 1}. ${f}`).join("\n"));
  }
  assert.equal(failures.length, 0, `${passed}/${NATURAL_CASES.length} passed; ${failures.length} failed`);
});
