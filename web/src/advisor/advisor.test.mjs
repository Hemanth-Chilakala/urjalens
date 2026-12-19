/**
 * Zero-dependency unit & grounding tests for the UrjaLens on-device Advisor.
 * Run on Linux VM (Node 22+):
 *   cd urjalens/web && node --experimental-strip-types --test src/advisor/advisor.test.mjs
 * (On Node 22.18+/24+, `--experimental-strip-types` is optional.)
 */
import test from "node:test";
import assert from "node:assert/strict";

import * as C from "../api/fixtures/captured.ts";
import { num, rs } from "../lib/format.ts";
import { classifyQuestion, detectLanguage, SAMPLE_PROMPTS } from "./classifier.ts";
import { buildAdvisorAnswer } from "./responder.ts";
import {
  formatCanonicalHeatCommand,
  parseHeatLogInput,
  validateHeatLogDraft,
} from "./voiceHeatLog.ts";
import {
  buildExportPayload,
  clearObservations,
  formatElapsedSeconds,
  loadObservations,
  observationsToCsv,
  saveObservations,
  summarizeObservations,
  USABILITY_TASKS,
} from "./usability.ts";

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

test("classifier: classifies English plant questions across all grounded intents", () => {
  const cases = [
    ["What is today's lead holding waste and who owns it?", "lead_heat"],
    ["Show open waste actions and demand-charge risk", "actions_waste"],
    ["How much does tomorrow's optimised heat schedule save?", "schedule_plan"],
    ["What are the M&V estimated savings and 90% uncertainty range?", "savings_mv"],
    ["Compare FG260 and SG500-7 specific energy by shift", "heats_sec"],
    ["Explain our CBAM carbon passport intensity vs EU default", "carbon_cbam"],
    ["What rooftop solar kWp size and open access options are modelled?", "decarbonise_solar"],
    ["What is the TNERC HT tariff rate and contract demand floor?", "tariff_plant"],
    ["What is real measured UCI data vs simulated digital twin?", "evidence_limits"],
    ["What is the annual model saving and Monte Carlo payback?", "impact_annual"],
    ["How do I log a heat by voice or WhatsApp format?", "voice_log_help"],
  ];

  for (const [question, expected] of cases) {
    const res = classifyQuestion(question, "en");
    assert.equal(
      res.intent,
      expected,
      `Expected "${question}" -> ${expected}, got ${res.intent} (conf=${res.confidence}, reason=${res.guardReason})`,
    );
    assert.ok(res.confidence >= 0.36, `Expected confidence >= 0.36 for "${question}"`);
    assert.equal(res.guardReason, null);
  }
});

test("classifier: classifies Tamil script and Tanglish questions accurately", () => {
  const cases = [
    ["இன்றைய முக்கிய ஃபர்னஸ் ஹோல்டிங் வீண் என்ன?", "lead_heat", "ta"],
    ["திறந்த வேலைகள் மற்றும் டிமாண்ட் கட்டண ஆபத்து என்ன?", "actions_waste", "ta"],
    ["நாளைய உற்பத்தி திட்டம் எவ்வளவு சேமிக்கும்?", "schedule_plan", "ta"],
    ["கணிக்கப்பட்ட மின்சார சேமிப்பு மற்றும் நிச்சயமற்ற வரம்பு என்ன?", "savings_mv", "ta"],
    ["கார்பன் பாஸ்போர்ட் CBAM உமிழ்வு அளவு என்ன?", "carbon_cbam", "ta"],
    ["கூரை சோலார் அளவு எவ்வளவு?", "decarbonise_solar", "ta"],
    ["மின் கட்டணம் மற்றும் ஆலை விவரம் என்ன?", "tariff_plant", "ta"],
    ["உண்மையான தரவு எது, மாதிரி தரவு வரம்புகள் என்ன?", "evidence_limits", "ta"],
    ["குரல் மூலம் ஹீட் பதிவு எப்படி செய்வது?", "voice_log_help", "ta"],
    ["naalai thittam evlo semippu?", "schedule_plan", "ta"],
  ];

  for (const [question, expected, expectedLang] of cases) {
    const res = classifyQuestion(question, "en");
    assert.equal(
      res.intent,
      expected,
      `Expected Tamil/Tanglish "${question}" -> ${expected}, got ${res.intent} (reason=${res.guardReason})`,
    );
    assert.equal(res.detectedLang, expectedLang);
  }
});

test("classifier: unsupported question guard blocks out-of-domain, control, empty, and gibberish queries", () => {
  const blocked = [
    ["", "empty"],
    ["   ", "empty"],
    ["What is tomorrow's weather forecast in Coimbatore?", "out_of_domain"],
    ["நாளை கோயம்புத்தூரில் வானிலை மற்றும் மழை எப்படி?", "out_of_domain"],
    ["Tell me a cricket score and a joke", "out_of_domain"],
    ["Shut down the furnace and override breaker now", "unsupported_action"],
    ["ஃபர்னஸை நிறுத்து மற்றும் பிஎல்சி கட்டுப்படுத்து", "unsupported_action"],
    ["Give me an accredited CBAM certificate and live customer testimonials", "unsupported_action"],
    ["zxqv blorp fnord 12345", "low_confidence"],
  ];

  for (const [question, expectedReason] of blocked) {
    const res = classifyQuestion(question, "en");
    assert.equal(res.intent, "unsupported", `Expected "${question}" to be guarded`);
    assert.equal(res.guardReason, expectedReason, `Wrong guardReason for "${question}"`);
  }
});

test("classifier: every English and Tamil SAMPLE_PROMPTS entry classifies to its declared intent", () => {
  for (const lang of ["en", "ta"]) {
    for (const item of SAMPLE_PROMPTS[lang]) {
      const res = classifyQuestion(item.question, lang);
      assert.equal(
        res.intent,
        item.intent,
        `SAMPLE_PROMPTS[${lang}] "${item.label}" classified as ${res.intent} instead of ${item.intent}`,
      );
    }
  }
});

test("detectLanguage: respects fallback for ASCII English and detects Tamil script", () => {
  assert.equal(detectLanguage("Show open actions", "en"), "en");
  assert.equal(detectLanguage("Show open actions", "ta"), "ta");
  assert.equal(detectLanguage("நாளைய திட்டம்", "en"), "ta");
});

test("responder: grounds every answer in live API snapshot data with real evidence links and uncertainty", () => {
  const snap = fullSnapshot();

  // 1. Lead heat — checks exact heat_id deep link and live values
  const leadAns = buildAdvisorAnswer(
    "What is today's lead holding waste?",
    "en",
    snap,
  );
  assert.equal(leadAns.classification.intent, "lead_heat");
  assert.ok(leadAns.title.includes(C.overview.lead_heat.heat_id));
  assert.ok(leadAns.summary.includes(String(C.overview.lead_heat.hold_min)));
  assert.ok(
    leadAns.evidenceLinks.some(
      (l) => l.to === `/heats?heat=${encodeURIComponent(C.overview.lead_heat.heat_id)}`,
    ),
    "Must link directly to the lead heat trace",
  );
  assert.ok(leadAns.uncertainty.length > 20);
  assert.ok(leadAns.provenances.includes("simulated"));

  // 2. Actions vs demand risk — ensures risk is NOT added to opportunity total
  const actAns = buildAdvisorAnswer(
    "Show open waste actions and demand-charge risk",
    "en",
    snap,
  );
  assert.equal(actAns.classification.intent, "actions_waste");
  const expectedOpp = rs(C.actions24h.totals.open_rs_per_month, false);
  const expectedRisk = rs(C.actions24h.totals.risk_rs_per_month, false);
  const forbiddenSum = rs(
    (C.actions24h.totals.open_rs_per_month ?? 0) +
      (C.actions24h.totals.risk_rs_per_month ?? 0),
    false,
  );
  assert.ok(actAns.summary.includes(expectedOpp));
  assert.ok(actAns.summary.includes(expectedRisk));
  assert.ok(!actAns.summary.includes(forbiddenSum), "Risk must never be added to savings");
  assert.ok(actAns.evidenceLinks.some((l) => l.to.startsWith("/actions?finding=")));

  // 3. Schedule plan — includes modelled provenance and WhatsApp simulator handoff
  const schAns = buildAdvisorAnswer(
    "How much does tomorrow's optimised heat schedule save?",
    "en",
    snap,
  );
  assert.equal(schAns.classification.intent, "schedule_plan");
  assert.ok(schAns.provenances.includes("modelled"));
  assert.ok(schAns.evidenceLinks.some((l) => l.to === "/scheduler#schedule-controls"));
  assert.ok(schAns.evidenceLinks.some((l) => l.kind === "whatsapp"));

  // 4. M&V savings — includes 90% kWh band and notes no rupee band
  const mvAns = buildAdvisorAnswer(
    "What are the M&V estimated savings and uncertainty?",
    "en",
    snap,
  );
  assert.equal(mvAns.classification.intent, "savings_mv");
  assert.ok(mvAns.summary.includes(num(C.mv.verified.avoided_kwh)));
  assert.ok(mvAns.uncertainty.toLowerCase().includes("rupee"));
  assert.ok(mvAns.evidenceLinks.some((l) => l.to === "/savings#mv-verified"));

  // 5. Carbon CBAM — explicitly states unverified worksheet
  const carbAns = buildAdvisorAnswer(
    "Explain our CBAM carbon intensity vs EU default",
    "en",
    snap,
  );
  assert.equal(carbAns.classification.intent, "carbon_cbam");
  assert.ok(carbAns.summary.includes(num(C.carbonSg.cbam_embedded_t_co2_per_t, 3)));
  assert.ok(carbAns.uncertainty.toLowerCase().includes("unverified"));
  assert.ok(carbAns.evidenceLinks.some((l) => l.to.startsWith("/carbon?product=")));

  // 6. Tamil end-to-end grounded response
  const taAns = buildAdvisorAnswer(
    "இதில் உண்மையான தரவு எது, மாதிரி தரவு எது?",
    "en",
    snap,
  );
  assert.equal(taAns.lang, "ta");
  assert.equal(taAns.classification.intent, "evidence_limits");
  assert.ok(taAns.provenances.includes("measured"));
  assert.ok(taAns.provenances.includes("simulated"));
  assert.ok(taAns.evidenceLinks.some((l) => l.to === "/evidence#evidence-real"));
});

test("responder: reflects dynamic snapshot changes (proves no hardcoded figures)", () => {
  const customSnap = fullSnapshot();
  customSnap.overview = {
    data: {
      ...C.overview,
      lead_heat: {
        ...C.overview.lead_heat,
        heat_id: "20261201-09",
        hold_min: 44,
        excess_rs: 1234,
      },
    },
  };
  const ans = buildAdvisorAnswer("What is today's lead holding finding?", "en", customSnap);
  assert.ok(ans.title.includes("20261201-09"));
  assert.ok(ans.summary.includes("44"));
  assert.ok(ans.summary.includes("1,234"));
  assert.ok(ans.evidenceLinks.some((l) => l.to === "/heats?heat=20261201-09"));
});

test("responder: degrades honestly when API endpoints are missing or errored", () => {
  const emptySnap = {
    overview: { isError: true, errorMessage: "503 Service Unavailable" },
  };
  const ans = buildAdvisorAnswer("What is today's lead holding finding?", "en", emptySnap);
  assert.deepEqual(ans.missingEndpoints, ["/api/overview"]);
  assert.equal(ans.metrics.length, 0);
  assert.ok(ans.summary.includes("503 Service Unavailable"));
  assert.ok(ans.summary.includes("does not guess"));
});

test("voiceHeatLog: parses English, Tamil script, and Tanglish utterances into canonical WhatsApp format", () => {
  const whatsappFixtureRegex = /^(?:log heat\s+)?h\s*(\d+)\s+(sg|fg)\s*(\d{3,4})$/i;

  const validInputs = [
    ["H 7 SG 1450", 7, "SG", 1450, "H 7 SG 1450"],
    ["Heat 7 SG 1450 kg", 7, "SG", 1450, "H 7 SG 1450"],
    ["Heat seven SG500-7 1.45 tonnes", 7, "SG", 1450, "H 7 SG 1450"],
    ["heat 4 grey iron 1.42 ton", 4, "FG", 1420, "H 4 FG 1420"],
    ["ஹீட் 7 எஸ்ஜி 1450 கிலோ", 7, "SG", 1450, "H 7 SG 1450"],
    ["ஹீட் ஏழு எஸ் ஜி 1450 கிலோ", 7, "SG", 1450, "H 7 SG 1450"],
    ["ஹீட் 5 எஃப்ஜி 1.45 டன்", 5, "FG", 1450, "H 5 FG 1450"],
    ["ஹீட் 3 கிரே அயர்ன் 1500 கிலோ", 3, "FG", 1500, "H 3 FG 1500"],
    ["ஹீட் 8 டக்டைல் 1420", 8, "SG", 1420, "H 8 SG 1420"],
  ];

  for (const [utterance, expNo, expGrade, expKg, expCmd] of validInputs) {
    const parsed = parseHeatLogInput(utterance, "en");
    assert.equal(parsed.valid, true, `Expected valid parse for "${utterance}", errors: ${parsed.errors.join("; ")}`);
    assert.equal(parsed.heatNo, expNo);
    assert.equal(parsed.grade, expGrade);
    assert.equal(parsed.weightKg, expKg);
    assert.equal(parsed.canonicalCommand, expCmd);
    assert.match(
      parsed.canonicalCommand,
      whatsappFixtureRegex,
      `Canonical command "${parsed.canonicalCommand}" must match WhatsApp simulator parser`,
    );
  }
});

test("voiceHeatLog: rejects invalid weights, missing grades, and out-of-range heat numbers", () => {
  const tooLight = parseHeatLogInput("Heat 7 SG 200 kg", "en");
  assert.equal(tooLight.valid, false);
  assert.equal(tooLight.canonicalCommand, null);

  const tooHeavy = parseHeatLogInput("Heat 7 SG 4500 kg", "en");
  assert.equal(tooHeavy.valid, false);

  const noGrade = parseHeatLogInput("Heat 7 1450 kg", "en");
  assert.equal(noGrade.valid, false);

  const badDraft = validateHeatLogDraft({ heatNo: 0, grade: "SG", weightKg: 1450 }, "ta");
  assert.equal(badDraft.valid, false);
  assert.ok(badDraft.errors.length >= 1);

  assert.equal(
    formatCanonicalHeatCommand({ heatNo: 12, grade: "FG", weightKg: 1510 }),
    "H 12 FG 1510",
  );
});

test("usability: starts empty with zero fabricated users, summarizes accurately, and escapes CSV safely", () => {
  const mem = new Map();
  const fakeStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };

  assert.equal(USABILITY_TASKS.length, 5);
  assert.deepEqual(loadObservations(fakeStorage), []);
  assert.equal(formatElapsedSeconds(65), "01:05");

  const emptySummary = summarizeObservations([]);
  assert.equal(emptySummary.totalObservations, 0);
  assert.equal(emptySummary.uniqueParticipants, 0);
  assert.equal(emptySummary.medianElapsedSeconds, null);

  const sampleObs = [
    {
      id: "obs-1",
      recordedAt: "2026-12-19T10:00:00.000Z",
      participantCode: "P01",
      role: "furnace_supervisor",
      taskId: "T1",
      language: "ta",
      inputMode: "typed",
      elapsedSeconds: 32.5,
      outcome: "completed",
      frictionCount: 0,
      advisorQueriesDuringTask: 1,
      evidenceLinksClickedDuringTask: 1,
      whatsappHandoffsDuringTask: 0,
      notes: '=SUM(A1:A2), checked "heat trace"',
    },
    {
      id: "obs-2",
      recordedAt: "2026-12-19T10:05:00.000Z",
      participantCode: "P01",
      role: "furnace_supervisor",
      taskId: "T5",
      language: "ta",
      inputMode: "manual_fallback",
      elapsedSeconds: 47.5,
      outcome: "assisted",
      frictionCount: 1,
      advisorQueriesDuringTask: 0,
      evidenceLinksClickedDuringTask: 0,
      whatsappHandoffsDuringTask: 1,
      notes: "Used manual fallback in noisy bay",
    },
  ];

  assert.equal(saveObservations(sampleObs, fakeStorage), true);
  assert.equal(loadObservations(fakeStorage).length, 2);

  const payload = buildExportPayload(sampleObs, {
    dataRevision: C.health.data_revision,
    demoClock: C.health.clock.at,
  });
  assert.equal(payload.schemaVersion, "urjalens-user-trial-v1");
  assert.equal(payload.summary.totalObservations, 2);
  assert.equal(payload.summary.uniqueParticipants, 1);
  assert.equal(payload.summary.medianElapsedSeconds, 40);
  assert.equal(payload.summary.byTask.T1.completed, 1);

  const csv = observationsToCsv(sampleObs);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, 3);
  assert.ok(lines[1].includes(`"'=SUM(A1:A2), checked ""heat trace"""`), "CSV must neutralize leading '=' and escape quotes");

  clearObservations(fakeStorage);
  assert.deepEqual(loadObservations(fakeStorage), []);
});
