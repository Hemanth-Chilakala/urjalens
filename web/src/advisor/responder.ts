import {
  classifyQuestion,
  SAMPLE_PROMPTS,
} from "./classifier.ts";
import type {
  AdvisorAnswer,
  AdvisorFollowUp,
  AdvisorLang,
  AdvisorMetric,
  ClassificationResult,
  EvidenceLink,
  PlantDataSnapshot,
} from "./types.ts";
import type { Heat, LeadHeat, Provenance } from "../api/types.ts";
import {
  dateTime,
  dayLabel,
  humanise,
  months,
  num,
  pct,
  rs,
  uiText,
} from "../lib/format.ts";

let answerCounter = 0;

function nextId(): string {
  answerCounter += 1;
  return `adv-${Date.now()}-${answerCounter}`;
}

function uniqueProvenances(list: readonly (Provenance | undefined)[]): Provenance[] {
  const seen = new Set<Provenance>();
  for (const p of list) {
    if (p) seen.add(p);
  }
  return seen.size ? [...seen] : ["simulated"];
}

function formatDataStamp(snapshot: PlantDataSnapshot, lang: AdvisorLang): string {
  const h = snapshot.health?.data;
  if (!h) {
    if (snapshot.health?.isError) {
      return lang === "ta"
        ? "ஆலை API நிலை இணைப்பு தோல்வி"
        : "Plant API health endpoint unavailable";
    }
    return lang === "ta"
      ? "ஆலை API தரவு ஏற்றப்படுகிறது…"
      : "Connecting to plant API…";
  }
  const at = dateTime(h.clock.at);
  const mode =
    h.clock.mode === "frozen"
      ? lang === "ta"
        ? "டெமோ கடிகாரம்"
        : "Demo clock"
      : lang === "ta"
        ? "நேரடி கடிகாரம்"
        : "Live clock";
  return lang === "ta"
    ? `${mode}: ${at} IST · பதிப்பு ${h.data_revision}`
    : `${mode}: ${at} IST · rev ${h.data_revision}`;
}

function missingDataAnswer(
  question: string,
  lang: AdvisorLang,
  classification: ClassificationResult,
  endpointNames: string[],
  isError: boolean,
  errorDetail: string | undefined,
  fallbackLinks: EvidenceLink[],
  dataStamp: string,
): AdvisorAnswer {
  const joined = endpointNames.join(", ");
  return {
    id: nextId(),
    question,
    lang,
    classification,
    title:
      lang === "ta"
        ? isError
          ? "தேவையான ஆலை API தரவு கிடைக்கவில்லை"
          : "ஆலை API தரவு இன்னும் ஏற்றப்படுகிறது"
        : isError
          ? "Required plant API data unavailable"
          : "Plant API data is still loading",
    summary:
      lang === "ta"
        ? isError
          ? `${joined} தரவைப் பெற முடியவில்லை${errorDetail ? ` (${errorDetail})` : ""}. எண்களை ஊகித்துச் சொல்லாமல் நிறுத்துகிறேன்.`
          : `${joined} தரவு இன்னும் ஏற்றப்படுகிறது. ஒரு சில விநாடிகளில் மீண்டும் கேளுங்கள்.`
        : isError
          ? `Could not load ${joined}${errorDetail ? ` (${errorDetail})` : ""}. This assistant does not guess figures when live API data is unavailable.`
          : `${joined} is still loading from the plant API. Ask again in a moment once the query settles.`,
    bullets: [],
    metrics: [],
    provenances: ["assumption"],
    uncertainty:
      lang === "ta"
        ? "உண்மையான API பதிலில் இல்லாத எந்த எண்ணையும் இந்த உதவியாளர் உருவாக்காது."
        : "No figures are fabricated when an endpoint is loading or unreachable.",
    dataStamp,
    evidenceLinks: fallbackLinks,
    suggestedFollowUps: [],
    missingEndpoints: endpointNames,
  };
}

function defaultFollowUps(
  lang: AdvisorLang,
  excludeIntent: ClassificationResult["intent"],
): AdvisorFollowUp[] {
  return SAMPLE_PROMPTS[lang]
    .filter((p) => p.intent !== excludeIntent && p.intent !== "unsupported")
    .slice(0, 3)
    .map((p) => ({ label: p.label, question: p.question }));
}

function heatDayIso(h: Heat): string {
  if (h.start && /^\d{4}-\d{2}-\d{2}/.test(h.start)) {
    return h.start.slice(0, 10);
  }
  const m = h.heat_id.match(/^(\d{4})(\d{2})(\d{2})-/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

function leadHeatDayIso(lead: LeadHeat): string {
  const m = lead.heat_id.match(/^(\d{4})(\d{2})(\d{2})-/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

function buildSpecificHeatAnswer(
  question: string,
  lang: AdvisorLang,
  classification: ClassificationResult,
  heat: Heat,
  lead: LeadHeat | null,
  dataStamp: string,
): AdvisorAnswer {
  const day = heatDayIso(heat);
  const isLead = lead != null && lead.heat_id === heat.heat_id;
  const links: EvidenceLink[] = [
    {
      label:
        lang === "ta"
          ? `ஹீட் ${heat.heat_id} தடம் (/heats)`
          : `Open Heat ${heat.heat_id} trace`,
      to: `/heats?heat=${encodeURIComponent(heat.heat_id)}`,
    },
    {
      label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "All Heats",
      to: "/heats",
    },
  ];
  if (isLead && lead.action_id) {
    links.splice(1, 0, {
      label: lang === "ta" ? "செயல் சான்று (/actions)" : "Inspect action evidence",
      to: `/actions?finding=${encodeURIComponent(lead.action_id)}`,
    });
  }

  const metrics: AdvisorMetric[] = [
    {
      label: lang === "ta" ? "ஹோல்டிங் நேரம்" : "Hold duration",
      value: `${num(heat.hold_min)} min`,
      provenance: "simulated",
    },
    {
      label: lang === "ta" ? "ஹீட் SEC" : "Heat SEC",
      value: `${num(heat.sec_kwh_per_t)} kWh/t (${heat.grade ?? "—"} target ${num(heat.target_sec_kwh_per_t)})`,
      provenance: "simulated",
    },
    {
      label: lang === "ta" ? "மொத்த / ஹோல்டிங் மின்சாரம்" : "Total / hold energy",
      value: `${num(heat.kwh, 1)} kWh (${num(heat.kwh_hold, 1)} kWh hold)`,
      provenance: "simulated",
    },
    {
      label: lang === "ta" ? "ஷிஃப்ட் & பீக்" : "Shift & tariff band",
      value: `Shift ${heat.shift} · ${heat.in_peak ? (lang === "ta" ? "பீக்" : "Peak") : lang === "ta" ? "சாதாரண" : "Off-peak"}`,
      provenance: "simulated",
    },
  ];

  const bullets: string[] = [
    lang === "ta"
      ? `ஹீட் ${heat.heat_id} (${day}, ஷிஃப்ட் ${heat.shift}, ${heat.grade ?? "—"}, ${num(heat.tonnes, 2)} t): ஹோல்டிங் ${num(heat.hold_min)} நிமிடம், மொத்த மின்சாரம் ${num(heat.kwh, 1)} kWh (ஹோல்டிங் ${num(heat.kwh_hold, 1)} kWh).`
      : `Heat ${heat.heat_id} (${day}, Shift ${heat.shift}, ${heat.grade ?? "—"}, ${num(heat.tonnes, 2)} t): ${num(heat.hold_min)} min hold, ${num(heat.kwh, 1)} kWh total (${num(heat.kwh_hold, 1)} kWh in hold).`,
    lang === "ta"
      ? `SEC: ${num(heat.sec_kwh_per_t)} kWh/t (இலக்கு ${num(heat.target_sec_kwh_per_t)} kWh/t) · நிலை: ${heat.flag ? humanise(heat.flag) : "எச்சரிக்கை இல்லை"}.`
      : `SEC: ${num(heat.sec_kwh_per_t)} kWh/t vs target ${num(heat.target_sec_kwh_per_t)} kWh/t · Flag: ${heat.flag ? humanise(heat.flag) : "none"}.`,
  ];
  if (isLead) {
    bullets.push(
      lang === "ta"
        ? `இது இன்றைய முக்கிய ஹோல்டிங் கண்டறிதல்: இலக்கு ${num(lead.practice_hold_min)} நிமிடத்திற்கு மேல் ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) கூடுதல் வீண்.`
        : `This is also today's lead holding finding: ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) above the ${num(lead.practice_hold_min)}-min practice hold.`,
    );
  }

  return {
    id: nextId(),
    question,
    lang,
    classification,
    title:
      lang === "ta"
        ? `ஹீட் ${heat.heat_id} (${day}): ${num(heat.hold_min)} நிமிட ஹோல்டிங் · ${num(heat.sec_kwh_per_t)} kWh/t`
        : `Heat ${heat.heat_id} (${day}): ${num(heat.hold_min)} min hold · ${num(heat.sec_kwh_per_t)} kWh/t`,
    summary:
      lang === "ta"
        ? `${day} அன்று ஹீட் ${num(heat.heat_no)} (${heat.heat_id}, ${heat.grade ?? "—"}) ${num(heat.hold_min)} நிமிடம் ஹோல்டிங்கில் இருந்தது; SEC ${num(heat.sec_kwh_per_t)} kWh/t (இலக்கு ${num(heat.target_sec_kwh_per_t)} kWh/t)${isLead ? `, கூடுதல் ஹோல்டிங் செலவு ${rs(lead.excess_rs, false)}` : ""}.`
        : `On ${day}, Heat ${num(heat.heat_no)} (${heat.heat_id}, ${heat.grade ?? "—"}) held for ${num(heat.hold_min)} min with SEC ${num(heat.sec_kwh_per_t)} kWh/t (target ${num(heat.target_sec_kwh_per_t)} kWh/t)${isLead ? ` and ${rs(lead.excess_rs, false)} holding excess` : ""}.`,
    bullets,
    metrics,
    provenances: ["simulated"],
    uncertainty:
      lang === "ta"
        ? "கோயம்புத்தூர் மாதிரி டிஜிட்டல் ட்வின் தரவு (simulated); தளத்தில் உண்மையான மீட்டர் மற்றும் ஹீட் பதிவுடன் உறுதிப்படுத்த வேண்டும்."
        : "Grounded in the simulated Coimbatore foundry digital-twin heat log; verify against real meter traces on site.",
    dataStamp,
    evidenceLinks: links,
    suggestedFollowUps: defaultFollowUps(lang, "heat_lookup"),
    missingEndpoints: [],
  };
}

export function buildAdvisorAnswer(
  question: string,
  preferredLang: AdvisorLang,
  snapshot: PlantDataSnapshot,
  options: { autoDetectLang?: boolean } = {},
): AdvisorAnswer {
  const autoDetect = options.autoDetectLang ?? true;
  const classification = classifyQuestion(question, preferredLang);
  const lang: AdvisorLang = autoDetect
    ? classification.detectedLang
    : preferredLang;
  const dataStamp = formatDataStamp(snapshot, lang);

  switch (classification.intent) {
    case "lab_what_if": {
      const delayMin = classification.entities?.delayMin ?? null;
      const delayLabelEn = delayMin != null ? ` (${num(delayMin)} min)` : "";
      const delayLabelTa = delayMin != null ? ` (${num(delayMin)} நிமிடம்)` : "";
      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `கருதுகோள் தொடக்க நேர சோதனை${delayLabelTa} → Factory Lab`
            : `What-if start-time question${delayLabelEn} → open Factory Lab`,
        summary:
          lang === "ta"
            ? `ஃபர்னஸ் தொடக்கத்தைத் தாமதப்படுத்தினால்${delayLabelTa} மின் கட்டணம் மற்றும் ஹோல்டிங் இழப்பு எப்படி மாறும் என்பதை இந்த ஆலோசகர் பழைய ஹீட் செலவை வைத்து ஊகிக்காது. உங்கள் நேரத்தை நேரடியாகச் சோதிக்க Factory Lab (/lab) பக்கத்தைப் பயன்படுத்துங்கள்.`
            : `This advisor does not use past holding-waste figures to answer hypothetical start-time delay questions${delayLabelEn}. Run the scenario interactively in Factory Lab (/lab) to compare waiting before power-on against holding losses and ToD tariff bands.`,
        bullets:
          lang === "ta"
            ? [
                "Factory Lab (/lab) பக்கத்தில் தொடக்கத் தாமதம், மோல்டு தயாராகும் நேரம், மற்றும் பீக்/சாதாரண டாரிஃப் மாற்றங்களைச் சோதிக்கலாம்.",
                "பழைய ஹீட்டின் செலவு புதிய கருதுகோள் சூழலுக்குப் பொருந்தாது என்பதால் இங்கு வரலாற்று அளவுகள் காட்டப்படவில்லை.",
              ]
            : [
                "Use Factory Lab (/lab) to test delaying furnace power-on when moulds are late and compare against terminal holding energy.",
                "No historical heat cost metrics are shown here because past heat outcomes do not answer a hypothetical start-time change.",
              ],
        metrics: [],
        provenances: ["modelled"],
        uncertainty:
          lang === "ta"
            ? "Factory Lab முடிவுகள் மாதிரி கணக்கீடுகள்; தளத்தின் மோல்டு வரிசை மற்றும் உலோக வெப்பநிலை வரம்புகளுடன் சரிபார்க்க வேண்டும்."
            : "Factory Lab runs a modelled comparison; confirm mould-line readiness and refractory constraints on the shop floor.",
        dataStamp,
        evidenceLinks: [
          {
            label: lang === "ta" ? "Factory Lab திற (/lab)" : "Open Factory Lab (/lab)",
            to: "/lab",
          },
          {
            label: lang === "ta" ? "நாளைய திட்டம் (/scheduler)" : "Next-day Scheduler",
            to: "/scheduler",
          },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "lab_what_if"),
        missingEndpoints: [],
      };
    }

    case "heat_lookup": {
      const entities = classification.entities;
      const heatsData = snapshot.heats?.data;
      const lead = snapshot.overview?.data?.lead_heat ?? null;
      if (!heatsData && !lead) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/heats", "/api/overview"],
          Boolean(snapshot.heats?.isError || snapshot.overview?.isError),
          snapshot.heats?.errorMessage ?? snapshot.overview?.errorMessage,
          [{ label: lang === "ta" ? "ஹீட்கள் (/heats)" : "Open Heats", to: "/heats" }],
          dataStamp,
        );
      }

      const allHeats = heatsData?.heats ?? [];
      const availableDays = [...new Set(allHeats.map(heatDayIso).filter(Boolean))].sort();
      const todayIso =
        snapshot.health?.data?.clock?.at?.slice(0, 10) ??
        availableDays[availableDays.length - 1] ??
        (lead ? leadHeatDayIso(lead) : "");

      let targetDate: string | null = entities?.isoDate ?? null;
      if (!targetDate && entities?.monthDay) {
        const matchedDay = availableDays.find((d) => d.endsWith(`-${entities.monthDay}`));
        targetDate = matchedDay ?? (todayIso ? `${todayIso.slice(0, 4)}-${entities.monthDay}` : null);
      } else if (!targetDate && entities?.relativeDay === "yesterday" && todayIso) {
        targetDate = shiftIsoDate(todayIso, -1);
      } else if (!targetDate && entities?.relativeDay === "today" && todayIso) {
        targetDate = todayIso;
      }

      const mismatchCls = (reason: "heat_mismatch" | "ambiguous", conf: number): ClassificationResult => ({
        ...classification,
        intent: "unsupported",
        confidence: conf,
        margin: 0,
        guardReason: reason,
      });

      // 1. Explicit full heat ID (e.g. 20261128-02)
      if (entities?.heatId) {
        const exact = allHeats.find((h) => h.heat_id === entities.heatId);
        if (exact) {
          if (
            entities.claimedHoldMin != null &&
            (exact.hold_min == null || Math.abs(exact.hold_min - entities.claimedHoldMin) > 3)
          ) {
            const actualHold =
              lead && lead.hold_min != null && Math.abs(lead.hold_min - entities.claimedHoldMin) <= 3
                ? { heat_id: lead.heat_id, heat_no: lead.heat_no, hold_min: lead.hold_min }
                : allHeats.find(
                    (h) => h.hold_min != null && Math.abs(h.hold_min - entities.claimedHoldMin!) <= 3,
                  ) ?? null;
            const links: EvidenceLink[] = [
              {
                label: lang === "ta" ? `ஹீட் ${exact.heat_id} தடம் (/heats)` : `Open Heat ${exact.heat_id} trace`,
                to: `/heats?heat=${encodeURIComponent(exact.heat_id)}`,
              },
            ];
            if (actualHold && actualHold.heat_id !== exact.heat_id) {
              links.unshift({
                label:
                  lang === "ta"
                    ? `ஹீட் ${actualHold.heat_id} தடம் (${num(actualHold.hold_min)} நிமிடம்)`
                    : `Open Heat ${actualHold.heat_id} (${num(actualHold.hold_min)} min hold)`,
                to: `/heats?heat=${encodeURIComponent(actualHold.heat_id)}`,
              });
            }
            links.push({ label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "Browse all heats", to: "/heats" });
            return {
              id: nextId(),
              question,
              lang,
              classification: mismatchCls("heat_mismatch", 0.25),
              title:
                lang === "ta"
                  ? `ஹீட் ${exact.heat_id} — ஹோல்டிங் நேரம் பொருந்தவில்லை`
                  : `Heat ${exact.heat_id} does not match a ${num(entities.claimedHoldMin)}-minute hold`,
              summary:
                lang === "ta"
                  ? `ஹீட் ${exact.heat_id} ${num(entities.claimedHoldMin)} நிமிடம் அல்ல, ${num(exact.hold_min)} நிமிடம் மட்டுமே ஹோல்டிங்கில் இருந்தது.${actualHold ? ` ${num(actualHold.hold_min)} நிமிட ஹோல்டிங் ஹீட் ${num(actualHold.heat_no)} (${actualHold.heat_id})-க்கு உரியது.` : ""}`
                  : `Heat ${exact.heat_id} held for ${num(exact.hold_min)} minutes, not ${num(entities.claimedHoldMin)} minutes.${actualHold ? ` The ${num(actualHold.hold_min)}-minute hold belongs to Heat ${num(actualHold.heat_no)} (${actualHold.heat_id}).` : ""}`,
              bullets: [],
              metrics: [],
              provenances: ["simulated"],
              uncertainty:
                lang === "ta"
                  ? "கேட்கப்பட்ட ஹீட்டும் தரவும் பொருந்தாததால் உயர் நம்பிக்கையில் பதில் வழங்கப்படவில்லை."
                  : "Confidence was lowered because the requested heat does not match the hold duration in the plant snapshot.",
              dataStamp,
              evidenceLinks: links,
              suggestedFollowUps: defaultFollowUps(lang, "unsupported"),
              missingEndpoints: [],
            };
          }
          return buildSpecificHeatAnswer(
            question,
            lang,
            { ...classification, confidence: 0.94 },
            exact,
            lead,
            dataStamp,
          );
        }
        return {
          id: nextId(),
          question,
          lang,
          classification: mismatchCls("heat_mismatch", 0.2),
          title:
            lang === "ta"
              ? `ஹீட் ${entities.heatId} தற்போதைய தரவில் இல்லை`
              : `Heat ${entities.heatId} not found in the loaded snapshot`,
          summary:
            lang === "ta"
              ? `தற்போதைய ஆலை தரவில் (${availableDays[0] ?? "—"} முதல் ${availableDays[availableDays.length - 1] ?? "—"} வரை) ஹீட் ${entities.heatId} இல்லை. வேறு ஹீட்டின் தரவை மாற்றிச் சொல்ல மாட்டேன்.`
              : `Heat ${entities.heatId} is not present in the loaded plant window (${availableDays[0] ?? "—"} to ${availableDays[availableDays.length - 1] ?? "—"}). I will not substitute a different heat.`,
          bullets: [],
          metrics: [],
          provenances: ["simulated"],
          uncertainty:
            lang === "ta"
              ? "தரவில் இல்லாத ஹீட்டுக்குப் பதிலாக வேறு ஹீட் காட்டப்படாது."
              : "No substitute heat is returned when the requested heat ID is absent.",
          dataStamp,
          evidenceLinks: [
            ...(lead
              ? [
                  {
                    label:
                      lang === "ta"
                        ? `முக்கிய ஹீட் ${lead.heat_id} (/heats)`
                        : `Inspect lead Heat ${lead.heat_id}`,
                    to: `/heats?heat=${encodeURIComponent(lead.heat_id)}`,
                  },
                ]
              : []),
            { label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "Browse all heats", to: "/heats" },
          ],
          suggestedFollowUps: defaultFollowUps(lang, "unsupported"),
          missingEndpoints: [],
        };
      }

      // 2. Explicit heat number (e.g. heat 7, ஹீட் 7, ஏழாவது ஹீட், heat ezhu)
      if (entities?.heatNo != null) {
        const reqNo = entities.heatNo;
        const candidates = targetDate
          ? allHeats.filter((h) => h.heat_no === reqNo && heatDayIso(h) === targetDate)
          : allHeats.filter((h) => h.heat_no === reqNo);

        // 2a. Question asserts a specific hold duration (e.g. "Why did heat 7 hold for 36 minutes?")
        if (entities.claimedHoldMin != null) {
          const claimed = entities.claimedHoldMin;
          const holdMatches = candidates.filter(
            (h) => h.hold_min != null && Math.abs(h.hold_min - claimed) <= 3,
          );
          if (holdMatches.length === 1) {
            return buildSpecificHeatAnswer(
              question,
              lang,
              { ...classification, confidence: 0.92 },
              holdMatches[0],
              lead,
              dataStamp,
            );
          }

          // Mismatch: requested heat did not hold for claimed minutes
          const actualHold =
            lead && lead.hold_min != null && Math.abs(lead.hold_min - claimed) <= 3
              ? { heat_id: lead.heat_id, heat_no: lead.heat_no, hold_min: lead.hold_min, day: leadHeatDayIso(lead) }
              : (() => {
                  const found = allHeats.find(
                    (h) => h.hold_min != null && Math.abs(h.hold_min - claimed) <= 3,
                  );
                  return found
                    ? { heat_id: found.heat_id, heat_no: found.heat_no, hold_min: found.hold_min, day: heatDayIso(found) }
                    : null;
                })();

          const dateList = candidates.map(heatDayIso).slice(-4).join(", ");
          const links: EvidenceLink[] = [];
          if (actualHold) {
            links.push({
              label:
                lang === "ta"
                  ? `ஹீட் ${num(actualHold.heat_no)} (${actualHold.heat_id}) தடம்`
                  : `Open Heat ${num(actualHold.heat_no)} (${actualHold.heat_id}) trace`,
              to: `/heats?heat=${encodeURIComponent(actualHold.heat_id)}`,
            });
          }
          if (candidates.length === 1) {
            links.push({
              label:
                lang === "ta"
                  ? `ஹீட் ${num(reqNo)} (${candidates[0].heat_id}) தடம்`
                  : `Open Heat ${num(reqNo)} (${candidates[0].heat_id}) trace`,
              to: `/heats?heat=${encodeURIComponent(candidates[0].heat_id)}`,
            });
          }
          links.push({
            label: lang === "ta" ? "அனைத்து ஹீட்கள் & தேதிகள் (/heats)" : "Choose date in Heats (/heats)",
            to: "/heats",
          });

          const summaryEn = (() => {
            const parts: string[] = [];
            if (candidates.length === 0) {
              parts.push(
                `No Heat ${num(reqNo)}${targetDate ? ` on ${targetDate}` : ""} with a ${num(claimed)}-minute hold exists in the loaded snapshot.`,
              );
            } else if (candidates.length === 1) {
              parts.push(
                `Heat ${num(reqNo)} on ${heatDayIso(candidates[0])} (${candidates[0].heat_id}) held for ${num(candidates[0].hold_min)} minutes, not ${num(claimed)} minutes.`,
              );
            } else {
              parts.push(
                `None of the loaded Heat ${num(reqNo)} runs held for ${num(claimed)} minutes (Heat ${num(reqNo)} appears on ${candidates.length} dates: ${dateList}; specify a date to inspect one).`,
              );
            }
            if (actualHold && actualHold.heat_no !== reqNo) {
              parts.push(
                `The ${num(actualHold.hold_min)}-minute hold belongs to Heat ${num(actualHold.heat_no)} (${actualHold.heat_id} on ${actualHold.day}), not Heat ${num(reqNo)}.`,
              );
            }
            return parts.join(" ");
          })();

          const summaryTa = (() => {
            const parts: string[] = [];
            if (candidates.length === 0) {
              parts.push(
                `தற்போதைய தரவில்${targetDate ? ` ${targetDate} அன்று` : ""} ஹீட் ${num(reqNo)}-க்கு ${num(claimed)} நிமிட ஹோல்டிங் பதிவு இல்லை.`,
              );
            } else if (candidates.length === 1) {
              parts.push(
                `${heatDayIso(candidates[0])} அன்று ஹீட் ${num(reqNo)} (${candidates[0].heat_id}) ${num(claimed)} நிமிடம் அல்ல, ${num(candidates[0].hold_min)} நிமிடம் மட்டுமே ஹோல்டிங்கில் இருந்தது.`,
              );
            } else {
              parts.push(
                `ஹீட் ${num(reqNo)} எந்தத் தேதியிலும் ${num(claimed)} நிமிடம் ஹோல்டிங்கில் இல்லை (தேதிகள்: ${dateList}; குறிப்பிட்ட தேதியைக் குறிப்பிடுங்கள்).`,
              );
            }
            if (actualHold && actualHold.heat_no !== reqNo) {
              parts.push(
                `${num(actualHold.hold_min)} நிமிட ஹோல்டிங் ஹீட் ${num(reqNo)}-க்கு அல்ல, ஹீட் ${num(actualHold.heat_no)} (${actualHold.heat_id}, ${actualHold.day})-க்கு உரியது.`,
              );
            }
            return parts.join(" ");
          })();

          return {
            id: nextId(),
            question,
            lang,
            classification: mismatchCls("heat_mismatch", 0.25),
            title:
              lang === "ta"
                ? `ஹீட் பொருந்தவில்லை: ஹீட் ${num(reqNo)} vs ${num(claimed)} நிமிட ஹோல்டிங்`
                : `Heat mismatch: Heat ${num(reqNo)} did not hold for ${num(claimed)} minutes`,
            summary: lang === "ta" ? summaryTa : summaryEn,
            bullets:
              candidates.length > 0
                ? [
                    lang === "ta"
                      ? `கிடைக்கும் ஹீட் ${num(reqNo)} பதிவுகள்: ${candidates
                          .slice(-4)
                          .map((h) => `${heatDayIso(h)} (${num(h.hold_min)} நிமிடம்)`)
                          .join(", ")}.`
                      : `Recorded Heat ${num(reqNo)} holds in window: ${candidates
                          .slice(-4)
                          .map((h) => `${heatDayIso(h)} (${num(h.hold_min)} min)`)
                          .join(", ")}.`,
                  ]
                : [],
            metrics: [],
            provenances: ["simulated"],
            uncertainty:
              lang === "ta"
                ? "வேறு ஹீட்டின் தரவை உயர் நம்பிக்கையில் பதிலாக வழங்காமல் நிறுத்துகிறேன்; சரியான ஹீட் அல்லது தேதியை கீழே தேர்ந்தெடுக்கவும்."
                : "Refusing to answer about a different heat with high confidence; open the matching heat trace or pick a date below.",
            dataStamp,
            evidenceLinks: links,
            suggestedFollowUps: [
              ...(actualHold
                ? [
                    {
                      label:
                        lang === "ta"
                          ? `ஹீட் ${actualHold.heat_id} விவரம்`
                          : `Inspect Heat ${actualHold.heat_id}`,
                      question:
                        lang === "ta"
                          ? `ஹீட் ${actualHold.heat_id} ஏன் ${num(actualHold.hold_min)} நிமிடம் ஹோல்டிங்கில் இருந்தது?`
                          : `Tell me about heat ${actualHold.heat_id}`,
                    },
                  ]
                : []),
              ...defaultFollowUps(lang, "unsupported").slice(0, 2),
            ],
            missingEndpoints: [],
          };
        }

        // 2b. Zero matching heats for heatNo (+ optional date)
        if (candidates.length === 0) {
          const maxNo = allHeats.reduce((m, h) => Math.max(m, h.heat_no ?? 0), 0);
          return {
            id: nextId(),
            question,
            lang,
            classification: mismatchCls("heat_mismatch", 0.2),
            title:
              lang === "ta"
                ? `ஹீட் ${num(reqNo)}${targetDate ? ` (${targetDate})` : ""} தரவில் இல்லை`
                : `Heat ${num(reqNo)}${targetDate ? ` on ${targetDate}` : ""} is not in the loaded data`,
            summary:
              lang === "ta"
                ? `தற்போதைய ஆலை தரவில் (${availableDays[0] ?? "—"} – ${availableDays[availableDays.length - 1] ?? "—"}, ஹீட் எண் 1–${num(maxNo)}) ஹீட் ${num(reqNo)}${targetDate ? ` (${targetDate})` : ""} இல்லை. வேறு ஹீட்டை பதிலாகக் கொடுக்க மாட்டேன்.`
                : `Heat ${num(reqNo)}${targetDate ? ` on ${targetDate}` : ""} is not in the loaded snapshot (dates ${availableDays[0] ?? "—"} to ${availableDays[availableDays.length - 1] ?? "—"}, heat numbers 1–${num(maxNo)}). I will not substitute another heat.`,
            bullets: [],
            metrics: [],
            provenances: ["simulated"],
            uncertainty:
              lang === "ta"
                ? "தரவில் இல்லாத ஹீட் அல்லது தேதிக்கு ஊகமான பதில் வழங்கப்படாது."
                : "No substitute heat is returned when the requested heat or date is outside the snapshot.",
            dataStamp,
            evidenceLinks: [
              ...(lead
                ? [
                    {
                      label:
                        lang === "ta"
                          ? `முக்கிய ஹீட் ${lead.heat_id}`
                          : `Open lead Heat ${lead.heat_id}`,
                      to: `/heats?heat=${encodeURIComponent(lead.heat_id)}`,
                    },
                  ]
                : []),
              { label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "Browse all heats", to: "/heats" },
            ],
            suggestedFollowUps: defaultFollowUps(lang, "unsupported"),
            missingEndpoints: [],
          };
        }

        // 2c. Exactly one matching heat -> answer accurately about THAT heat
        if (candidates.length === 1) {
          return buildSpecificHeatAnswer(
            question,
            lang,
            { ...classification, confidence: 0.92 },
            candidates[0],
            lead,
            dataStamp,
          );
        }

        // 2d. Multiple dates have this heat number and user did not give a date -> clarify date
        const sorted = [...candidates].sort((a, b) => heatDayIso(b).localeCompare(heatDayIso(a)));
        const datesShown = sorted.slice(0, 6).map(heatDayIso).join(", ");
        const latest = sorted[0];
        return {
          id: nextId(),
          question,
          lang,
          classification: mismatchCls("ambiguous", 0.3),
          title:
            lang === "ta"
              ? `ஹீட் ${num(reqNo)} பல தேதிகளில் உள்ளது — தேதியைக் குறிப்பிடுங்கள்`
              : `Heat ${num(reqNo)} appears on ${num(sorted.length)} dates — which date?`,
          summary:
            lang === "ta"
              ? `ஹீட் ${num(reqNo)} தற்போதைய தரவில் ${num(sorted.length)} தேதிகளில் உள்ளது (${datesShown}). தவறான நாளை ஊகிக்காமல் இருக்க, நீங்கள் பார்க்க விரும்பும் தேதியைக் குறிப்பிடுங்கள்.`
              : `Heat ${num(reqNo)} appears on ${num(sorted.length)} dates in the loaded window (${datesShown}). Specify a date (for example, "Heat ${num(reqNo)} on ${heatDayIso(latest)}") so I show the exact heat instead of guessing.`,
          bullets: sorted.slice(0, 4).map((h) =>
            lang === "ta"
              ? `${heatDayIso(h)} (${h.heat_id}): ${h.grade ?? "—"}, ஹோல்டிங் ${num(h.hold_min)} நிமிடம், SEC ${num(h.sec_kwh_per_t)} kWh/t.`
              : `${heatDayIso(h)} (${h.heat_id}): ${h.grade ?? "—"}, ${num(h.hold_min)} min hold, SEC ${num(h.sec_kwh_per_t)} kWh/t.`,
          ),
          metrics: [],
          provenances: ["simulated"],
          uncertainty:
            lang === "ta"
              ? "தேதி குறிப்பிடப்படாததால் ஒரு குறிப்பிட்ட ஹீட்டைத் தேர்ந்தெடுக்கவில்லை."
              : "Date not specified; refusing to guess which day's Heat you meant.",
          dataStamp,
          evidenceLinks: [
            {
              label:
                lang === "ta"
                  ? `சமீபத்திய ஹீட் ${latest.heat_id} (${heatDayIso(latest)})`
                  : `Latest: Heat ${latest.heat_id} (${heatDayIso(latest)})`,
              to: `/heats?heat=${encodeURIComponent(latest.heat_id)}`,
            },
            { label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "Browse all heats (/heats)", to: "/heats" },
          ],
          suggestedFollowUps: sorted.slice(0, 3).map((h) => ({
            label: `Heat ${num(reqNo)} (${heatDayIso(h)})`,
            question:
              lang === "ta"
                ? `${heatDayIso(h)} அன்று ஹீட் ${num(reqNo)} எப்படி இருந்தது?`
                : `Show heat ${num(reqNo)} on ${heatDayIso(h)}`,
          })),
          missingEndpoints: [],
        };
      }

      // 3. Date-only query (e.g. "Show heats on 2026-11-27", "27 Nov அன்று ஹீட்கள் எப்படி இருந்தன?")
      if (targetDate) {
        const dayHeats = allHeats.filter((h) => heatDayIso(h) === targetDate);
        if (dayHeats.length === 0) {
          return {
            id: nextId(),
            question,
            lang,
            classification: mismatchCls("heat_mismatch", 0.2),
            title:
              lang === "ta"
                ? `${targetDate} அன்று ஹீட் தரவு இல்லை`
                : `No heats found on ${targetDate}`,
            summary:
              lang === "ta"
                ? `தற்போதைய ஆலை தரவில் (${availableDays[0] ?? "—"} – ${availableDays[availableDays.length - 1] ?? "—"}) ${targetDate} தேதிக்கு ஹீட் பதிவுகள் இல்லை.`
                : `No heats were recorded on ${targetDate} in the loaded plant window (${availableDays[0] ?? "—"} to ${availableDays[availableDays.length - 1] ?? "—"}).`,
            bullets: [],
            metrics: [],
            provenances: ["simulated"],
            uncertainty:
              lang === "ta"
                ? "தரவில் இல்லாத தேதிக்கு வேறு நாளின் எண்கள் காட்டப்படாது."
                : "No substitute day is shown when the requested date is outside the snapshot.",
            dataStamp,
            evidenceLinks: [{ label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "Open Heats", to: "/heats" }],
            suggestedFollowUps: defaultFollowUps(lang, "unsupported"),
            missingEndpoints: [],
          };
        }
        const flagged = dayHeats.filter((h) => Boolean(h.flag));
        const longestHold = [...dayHeats].sort(
          (a, b) => (b.hold_min ?? -1) - (a.hold_min ?? -1),
        )[0];
        const secValues = dayHeats
          .map((h) => h.sec_kwh_per_t)
          .filter((v): v is number => v != null && Number.isFinite(v));
        const avgSec =
          secValues.length > 0
            ? secValues.reduce((s, v) => s + v, 0) / secValues.length
            : null;
        return {
          id: nextId(),
          question,
          lang,
          classification: { ...classification, confidence: 0.9 },
          title:
            lang === "ta"
              ? `${targetDate} ஹீட்கள்: ${num(dayHeats.length)} ஹீட்கள் (${num(flagged.length)} எச்சரிக்கை)`
              : `Heats on ${targetDate}: ${num(dayHeats.length)} heats (${num(flagged.length)} flagged)`,
          summary:
            lang === "ta"
              ? `${targetDate} அன்று மொத்தம் ${num(dayHeats.length)} ஹீட்கள் பதிவாகின (${num(flagged.length)} எச்சரிக்கை), சராசரி SEC ${num(avgSec, 1)} kWh/t. மிக நீண்ட ஹோல்டிங்: ஹீட் ${longestHold.heat_id} (${num(longestHold.hold_min)} நிமிடம்).`
              : `On ${targetDate}, ${num(dayHeats.length)} heats ran (${num(flagged.length)} flagged) at an average SEC of ${num(avgSec, 1)} kWh/t. Longest hold was Heat ${longestHold.heat_id} (${num(longestHold.hold_min)} min).`,
          bullets: dayHeats.slice(0, 5).map((h) =>
            lang === "ta"
              ? `ஹீட் ${num(h.heat_no)} (${h.heat_id}, ${h.grade ?? "—"}): ஹோல்டிங் ${num(h.hold_min)} நிமிடம், SEC ${num(h.sec_kwh_per_t)} kWh/t${h.flag ? ` · ${humanise(h.flag)}` : ""}.`
              : `Heat ${num(h.heat_no)} (${h.heat_id}, ${h.grade ?? "—"}): ${num(h.hold_min)} min hold, SEC ${num(h.sec_kwh_per_t)} kWh/t${h.flag ? ` · ${humanise(h.flag)}` : ""}.`,
          ),
          metrics: [
            {
              label: lang === "ta" ? "மொத்த ஹீட்கள்" : "Heats on date",
              value: `${num(dayHeats.length)} (${num(flagged.length)} flagged)`,
              provenance: "simulated",
            },
            {
              label: lang === "ta" ? "சராசரி SEC" : "Mean SEC",
              value: `${num(avgSec, 1)} kWh/t`,
              provenance: "simulated",
            },
            {
              label: lang === "ta" ? "மிக நீண்ட ஹோல்டிங்" : "Longest hold",
              value: `${longestHold.heat_id} (${num(longestHold.hold_min)} min)`,
              provenance: "simulated",
            },
          ],
          provenances: ["simulated"],
          uncertainty:
            lang === "ta"
              ? "கோயம்புத்தூர் மாதிரி டிஜிட்டல் ட்வின் ஹீட் தரவு (simulated)."
              : "Grounded in the simulated digital-twin heat log for the requested date.",
          dataStamp,
          evidenceLinks: [
            {
              label:
                lang === "ta"
                  ? `ஹீட் ${longestHold.heat_id} தடம்`
                  : `Inspect Heat ${longestHold.heat_id} trace`,
              to: `/heats?heat=${encodeURIComponent(longestHold.heat_id)}`,
            },
            { label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "Open Heats", to: "/heats" },
          ],
          suggestedFollowUps: defaultFollowUps(lang, "heat_lookup"),
          missingEndpoints: [],
        };
      }

      return {
        id: nextId(),
        question,
        lang,
        classification: mismatchCls("ambiguous", 0.2),
        title:
          lang === "ta"
            ? "குறிப்பிட்ட ஹீட் அல்லது தேதியை அடையாளம் காண முடியவில்லை"
            : "Could not identify the specific heat or date",
        summary:
          lang === "ta"
            ? "தயவுசெய்து ஹீட் எண் மற்றும் தேதியை (உதாரணம்: 2026-11-27 அன்று ஹீட் 7) குறிப்பிடுங்கள்."
            : "Specify both a heat number and date (for example, \"Heat 7 on 2026-11-27\") to inspect an individual heat.",
        bullets: [],
        metrics: [],
        provenances: ["simulated"],
        uncertainty:
          lang === "ta"
            ? "தெளிவான ஹீட் அல்லது தேதி இல்லாமல் வேறு ஹீட் காட்டப்படாது."
            : "Refusing to substitute a different heat without a clear heat/date match.",
        dataStamp,
        evidenceLinks: [{ label: lang === "ta" ? "அனைத்து ஹீட்கள் (/heats)" : "Open Heats", to: "/heats" }],
        suggestedFollowUps: defaultFollowUps(lang, "unsupported"),
        missingEndpoints: [],
      };
    }

    case "lead_heat": {
      const ov = snapshot.overview?.data;
      if (!ov) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/overview"],
          Boolean(snapshot.overview?.isError),
          snapshot.overview?.errorMessage,
          [{ label: lang === "ta" ? "மேலோட்டம் (/)" : "Open Overview", to: "/" }],
          dataStamp,
        );
      }
      const lead = ov.lead_heat;
      if (!lead) {
        return {
          id: nextId(),
          question,
          lang,
          classification,
          title:
            lang === "ta"
              ? "முக்கிய ஹோல்டிங் கண்டறிதல் இல்லை"
              : "No lead holding finding in the current window",
          summary:
            lang === "ta"
              ? "தற்போதைய மேலோட்ட தரவில் ஹோல்டிங் எச்சரிக்கை ஹீட் எதுவும் குறிப்பிடப்படவில்லை."
              : "The current /api/overview snapshot reports no active lead holding-waste heat.",
          bullets: [],
          metrics: [],
          provenances: [ov.load.provenance],
          uncertainty:
            lang === "ta"
              ? "டெமோ தரவில் ஹோல்டிங் வரம்பு 17.5 நிமிடங்களுக்கு மேல் இருந்தால் மட்டுமே எச்சரிக்கை வரும்."
              : "Holding findings trigger only when terminal holding exceeds the configured threshold.",
          dataStamp,
          evidenceLinks: [
            { label: lang === "ta" ? "ஹீட்கள் (/heats)" : "Inspect Heats", to: "/heats" },
            { label: lang === "ta" ? "மேலோட்டம் (/)" : "Overview", to: "/#overview-load" },
          ],
          suggestedFollowUps: defaultFollowUps(lang, "lead_heat"),
          missingEndpoints: [],
        };
      }
      const owner = humanise(lead.owner_role);
      const links: EvidenceLink[] = [
        {
          label:
            lang === "ta"
              ? `ஹீட் ${lead.heat_id} தடம் (/heats)`
              : `Open Heat ${lead.heat_id} trace`,
          to: `/heats?heat=${encodeURIComponent(lead.heat_id)}`,
        },
      ];
      if (lead.action_id) {
        links.push({
          label:
            lang === "ta"
              ? "செயல் சான்று (/actions)"
              : "Inspect action evidence",
          to: `/actions?finding=${encodeURIComponent(lead.action_id)}`,
        });
      }
      links.push({
        label: lang === "ta" ? "மேலோட்ட சுமை (/)" : "Overview load view",
        to: "/#overview-load",
      });

      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "ஹோல்டிங் நேரம்" : "Hold duration",
          value: `${num(lead.hold_min)} min (target ${num(lead.practice_hold_min)})`,
          provenance: lead.provenance,
        },
        {
          label: lang === "ta" ? "ஹீட் SEC" : "Heat SEC",
          value: `${num(lead.sec_kwh_per_t)} kWh/t (${lead.grade ?? "—"} target ${num(lead.target_sec_kwh_per_t)})`,
          provenance: lead.provenance,
        },
        {
          label: lang === "ta" ? "இந்த ஹீட் வீண்" : "Holding excess on heat",
          value: `${rs(lead.excess_rs, false)} (${num(lead.excess_kwh, 1)} kWh)`,
          provenance: lead.provenance,
        },
        {
          label: lang === "ta" ? "மாதாந்திர தாக்கம்" : "Cause estimate / month",
          value: `${rs(lead.cause_rs_per_month, false)}/month · ${owner}`,
          provenance: lead.provenance,
        },
      ];

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `முக்கிய கண்டறிதல்: ஹீட் ${lead.heat_id} (${num(lead.hold_min)} நிமிடம் ஹோல்டிங்)`
            : `Lead finding: Heat ${lead.heat_id} held ${num(lead.hold_min)} min`,
        summary:
          lang === "ta"
            ? `ஹீட் ${lead.heat_id} (${lead.grade ?? "கிரேடு இல்லை"}) ${num(lead.practice_hold_min)} நிமிட நடைமுறை இலக்கிற்குப் பதிலாக ${num(lead.hold_min)} நிமிடங்கள் ஹோல்டிங்கில் இருந்தது. இது ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) கூடுதல் மின்சாரத்தைப் பயன்படுத்தியது; மீண்டும் நடந்தால் மாதம் சுமார் ${rs(lead.cause_rs_per_month, false)}. பொறுப்பாளர்: ${owner}.`
            : `Heat ${lead.heat_id} (${lead.grade ?? "ungraded"}) held for ${num(lead.hold_min)} min against a ${num(lead.practice_hold_min)}-min practice hold, burning ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) of excess holding energy. Recurring cause estimate: ${rs(lead.cause_rs_per_month, false)}/month. Owner role: ${owner}.`,
        bullets:
          lang === "ta"
            ? [
                `மொத்த ஹீட் மின்சாரம்: ${num(lead.kwh)} kWh · எடை ${num(lead.tonnes, 2)} t · SEC ${num(lead.sec_kwh_per_t)} kWh/t (இலக்கு ${num(lead.target_sec_kwh_per_t)}).`,
                `ஹோல்டிங் நேரம்: ${dateTime(lead.hold_start)} – ${dateTime(lead.hold_end)} IST.`,
                `காரணக் குறிப்பு: ${uiText(lead.scenario_note)}`,
              ]
            : [
                `Heat energy: ${num(lead.kwh)} kWh across ${num(lead.tonnes, 2)} t (${num(lead.sec_kwh_per_t)} kWh/t vs ${lead.grade ?? "grade"} practice target ${num(lead.target_sec_kwh_per_t)}).`,
                `Hold window: ${dateTime(lead.hold_start)} to ${dateTime(lead.hold_end)} IST.`,
                `Cause basis: ${uiText(lead.excess_basis)}. ${uiText(lead.scenario_note)}`,
              ],
        metrics,
        provenances: uniqueProvenances([lead.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி டிஜிட்டல் ட்வின் தரவு (simulated). இந்த காட்சியில் மோல்டு தாமதம் ஊட்டப்பட்டது; உண்மையான ஆலையில் மேற்பார்வையாளர் நேரடியாகக் காரணத்தைச் சரிபார்க்க வேண்டும்."
            : "Simulated digital-twin data. The twin injected a mould delay here; on a real shop floor the supervisor must verify the root cause before acting.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: defaultFollowUps(lang, "lead_heat"),
        missingEndpoints: [],
      };
    }

    case "actions_waste": {
      const act = snapshot.actions?.data;
      const ov = snapshot.overview?.data;
      const totals = act?.totals ?? ov?.action_totals;
      const list = act?.actions ?? ov?.actions;
      if (!totals || !list) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/actions", "/api/overview"],
          Boolean(snapshot.actions?.isError && snapshot.overview?.isError),
          snapshot.actions?.errorMessage ?? snapshot.overview?.errorMessage,
          [{ label: lang === "ta" ? "செயல்கள் (/actions)" : "Open Actions", to: "/actions" }],
          dataStamp,
        );
      }

      const openList = list.filter((f) => f.status === "open" || f.status === "assigned");
      const opps = openList.filter((f) => f.kind !== "risk" && f.rs_per_month > 0);
      const risks = openList.filter((f) => f.kind === "risk");
      const topOpp = opps[0];
      const topRisk = risks[0];

      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "திறந்த சேமிப்பு வாய்ப்பு" : "Open opportunity total",
          value: `${rs(totals.open_rs_per_month, false)}/month (${totals.opportunity_root_causes} causes)`,
          provenance: act?.provenance ?? "simulated",
        },
        {
          label: lang === "ta" ? "டிமாண்ட் கட்டண ஆபத்து (தனி)" : "Demand-charge risk (separate)",
          value: `${rs(totals.risk_rs_per_month, false)}/month (${totals.risk_root_causes} risk)`,
          provenance: act?.provenance ?? "simulated",
        },
        {
          label: lang === "ta" ? "முடிக்கப்பட்ட சேமிப்பு" : "Done savings",
          value: `${rs(totals.done_rs_per_month, false)}/month`,
          provenance: act?.provenance ?? "simulated",
        },
      ];

      const bullets = openList.slice(0, 4).map((f) => {
        const tag =
          f.kind === "risk"
            ? lang === "ta"
              ? "ஆபத்து (சேமிப்பில் சேர்க்கப்படாது)"
              : "Risk (excluded from savings)"
            : lang === "ta"
              ? "வாய்ப்பு"
              : "Opportunity";
        return `${uiText(f.title)} — ${rs(f.rs_per_month, false)}/month · ${tag} · ${humanise(f.owner_role)} (${f.status})`;
      });

      const links: EvidenceLink[] = [
        {
          label: lang === "ta" ? "அனைத்து செயல்கள் (/actions)" : "Open Action Inbox",
          to: "/actions#action-inbox",
        },
      ];
      if (topRisk) {
        links.push({
          label: lang === "ta" ? "டிமாண்ட் ஆபத்து சான்று" : "Inspect demand risk evidence",
          to: `/actions?finding=${encodeURIComponent(topRisk.id)}`,
        });
      }
      if (topOpp) {
        links.push({
          label: lang === "ta" ? "முதல் சேமிப்பு வாய்ப்பு சான்று" : "Inspect top opportunity evidence",
          to: `/actions?finding=${encodeURIComponent(topOpp.id)}`,
        });
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `திறந்த வேலைகள்: ${rs(totals.open_rs_per_month, false)}/மாதம் வாய்ப்பு · ${rs(totals.risk_rs_per_month, false)}/மாதம் ஆபத்து (தனி)`
            : `Open actions: ${rs(totals.open_rs_per_month, false)}/month opportunity; ${rs(totals.risk_rs_per_month, false)}/month risk kept separate`,
        summary:
          lang === "ta"
            ? `தற்போதைய சாளரத்தில் ${totals.opportunity_root_causes} சேமிப்பு வாய்ப்புக் காரணங்கள் (${rs(totals.open_rs_per_month, false)}/மாதம்), ${totals.risk_root_causes} டிமாண்ட் கட்டண ஆபத்து (${rs(totals.risk_rs_per_month, false)}/மாதம்), மற்றும் ${totals.information_items} தகவல் உருப்படிகள் உள்ளன. டிமாண்ட் ஆபத்து ஒருபோதும் சேமிப்புத் தொகையில் கூட்டப்படுவதில்லை.`
            : `There are ${totals.opportunity_root_causes} open opportunity root causes totalling ${rs(totals.open_rs_per_month, false)}/month, plus ${totals.risk_root_causes} demand-charge risk (${rs(totals.risk_rs_per_month, false)}/month) and ${totals.information_items} ₹0 information item(s). Demand-charge risk is reported separately and never added to savings.`,
        bullets,
        metrics,
        provenances: uniqueProvenances([act?.provenance, totals.provenance]),
        uncertainty:
          lang === "ta"
            ? "ஒவ்வொரு கார்டின் ₹/மாதம் தொகையும் கடந்த 28 நாட்கள் நிகழ்வுகளின் அடிப்படையில் கணிக்கப்பட்டது (மாதிரி தரவு). சுத்தமான ஷிஃப்ட்டுகளில் தவறான எச்சரிக்கை விகிதம் இன்னும் அளவிடப்படவில்லை; காற்று கசிவு மின்சார மதிப்பீடு மட்டுமே (காற்று ஓட்ட மீட்டர் இல்லை)."
            : "Each card prices the latest occurrence's trailing 28-day estimate on simulated data. Clean-shift false-alarm rates are not yet scored, and air leaks use an electrical proxy without airflow metering.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: defaultFollowUps(lang, "actions_waste"),
        missingEndpoints: [],
      };
    }

    case "schedule_plan": {
      const sch = snapshot.schedule?.data;
      const ovSch = snapshot.overview?.data?.schedule;
      if (!sch && !ovSch) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/schedule/tomorrow"],
          Boolean(snapshot.schedule?.isError),
          snapshot.schedule?.errorMessage,
          [{ label: lang === "ta" ? "திட்டமிடல் (/scheduler)" : "Open Scheduler", to: "/scheduler" }],
          dataStamp,
        );
      }

      const dayText = sch ? sch.day_label : ovSch?.day ? dayLabel(ovSch.day) : "Next production day";
      const infeasible = Boolean(sch?.infeasible);
      const refFeasible = sch ? sch.reference.feasible : Boolean(ovSch?.reference_feasible);
      const savingDay = sch ? sch.result.saving_rs : (ovSch?.saving_rs_day ?? null);
      const nHeats = sch ? sch.inputs.n_heats : (ovSch?.optimised.length ?? 0);
      const moved = sch
        ? (sch.result.heats_moved_out_of_peak ?? 0)
        : (ovSch?.heats_moved_out_of_peak ?? 0);
      const cycleMin = sch ? sch.heat_cycle.minutes : (ovSch?.heat_minutes ?? 75);
      const slotMin = sch ? sch.inputs.slot_minutes : (ovSch?.slot_minutes ?? 5);
      const napkin = sch?.explanation?.napkin ?? ovSch?.napkin ?? null;
      const planId = sch?.plan_id ?? ovSch?.plan_id ?? null;

      const savingLabel =
        infeasible || !refFeasible || savingDay == null
          ? lang === "ta"
            ? "காட்டப்படவில்லை (குறிப்புத் திட்டம் வரம்பை மீறுகிறது)"
            : "Not shown (reference breaks a constraint or infeasible)"
          : `${rs(savingDay, false)}/day`;

      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "திட்ட நாள் & ஹீட்கள்" : "Plan day & heats",
          value: `${dayText} · ${num(nHeats)} heats`,
          provenance: "modelled",
        },
        {
          label: lang === "ta" ? "தினசரி சேமிப்பு" : "Estimated saving / day",
          value: savingLabel,
          provenance: "modelled",
        },
        {
          label: lang === "ta" ? "ஹீட் சுழற்சி & ஸ்லாட்" : "Heat cycle & slot",
          value: `${num(cycleMin)} min on ${num(slotMin)}-min slots`,
          provenance: "modelled",
        },
        {
          label: lang === "ta" ? "பீக்கிற்கு வெளியே மாற்றம்" : "Starts moved out of peak",
          value: `${num(moved)} starts`,
          provenance: "modelled",
        },
      ];

      const bullets: string[] = [];
      if (infeasible && sch?.infeasible) {
        bullets.push(uiText(sch.infeasible.reason));
      } else if (napkin) {
        bullets.push(uiText(napkin));
      }
      if (sch) {
        bullets.push(
          lang === "ta"
            ? `ஆண்டு மாடல் மதிப்பீடு: ${sch.annual_saving_rs != null ? `${rs(sch.annual_saving_rs, false)}/ஆண்டு` : "காட்டப்படவில்லை"} · மோல்டு அடிப்படை: ${uiText(sch.inputs.mould_basis)}`
            : `Annualised model figure: ${sch.annual_saving_rs != null ? `${rs(sch.annual_saving_rs, false)}/yr` : "Not shown"} · Mould supply: ${uiText(sch.inputs.mould_basis)}`,
        );
        if (sch.result.binding_constraints.length > 0) {
          bullets.push(
            lang === "ta"
              ? `முக்கிய வரம்புகள்: ${sch.result.binding_constraints.join(", ")}`
              : `Binding constraints: ${sch.result.binding_constraints.join(", ")}`,
          );
        }
      }

      const links: EvidenceLink[] = [
        {
          label: lang === "ta" ? "திட்டமிடல் பக்கம் (/scheduler)" : "Open Scheduler controls",
          to: "/scheduler#schedule-controls",
        },
      ];
      if (planId && !infeasible) {
        links.push({
          label:
            lang === "ta"
              ? "வாட்ஸ்அப் சிமுலேட்டரில் திட்டத்தைப் பார்"
              : "Preview plan in WhatsApp simulator",
          to: "/scheduler",
          kind: "whatsapp",
          whatsappIntent: { button_id: `plan:${planId}` },
        });
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `உற்பத்தி திட்டம் (${dayText}): ${savingLabel}`
            : `Production plan (${dayText}): ${savingLabel}`,
        summary:
          infeasible || !refFeasible || savingDay == null
            ? lang === "ta"
              ? `${dayText} நாளின் ${num(nHeats)} ஹீட் திட்டத்திற்கு சேமிப்புத் தொகை காட்டப்படவில்லை, ஏனெனில் ஒப்பீட்டுத் திட்டம் அல்லது உள்ளீடு ஷிஃப்ட்/டிமாண்ட் வரம்பை மீறுகிறது.`
              : `No daily rupee saving is claimed for ${dayText} (${num(nHeats)} heats) because the reference or requested schedule violates a shift or demand constraint.`
            : lang === "ta"
              ? `${dayText} நாளின் ${num(nHeats)} ஹீட் MILP திட்டம், டாரிஃப்-குருட்டு ஒப்பீட்டுத் திட்டத்தை விட நாளுக்கு ${rs(savingDay, false)} சேமிக்கும் என மாடல் கணிக்கிறது (${num(cycleMin)} நிமிட சுழற்சி).`
              : `The MILP plan for ${dayText} (${num(nHeats)} heats, ${num(cycleMin)}-min cycle) models ${rs(savingDay, false)}/day energy-cost saving versus a feasible tariff-blind reference schedule.`,
        bullets,
        metrics,
        provenances: ["modelled"],
        uncertainty:
          lang === "ta"
            ? "மாடல் கணிப்பு (modelled). பவர் ஃபேக்டர் 0.985, p75 ஹீட் சுழற்சி நேரம், மற்றும் மோல்டு தயார்நிலை அனுமானங்களைச் சார்ந்தது; ஆலையில் அவசர ஆர்டர் மாற்றங்கள் இதை மாற்றலாம்."
            : "Modelled output using the p75 planning heat cycle, assumed PF 0.985, and configured mould readiness. Shop-floor breakdowns or rush alloy swaps can alter actual dispatch.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: defaultFollowUps(lang, "schedule_plan"),
        missingEndpoints: [],
      };
    }

    case "savings_mv": {
      const mv = snapshot.mv?.data;
      if (!mv) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/mv"],
          Boolean(snapshot.mv?.isError),
          snapshot.mv?.errorMessage,
          [{ label: lang === "ta" ? "சேமிப்பு (/savings)" : "Open Savings (M&V)", to: "/savings#mv-verified" }],
          dataStamp,
        );
      }

      const m = mv.money;
      const v = mv.verified;
      const fit = mv.model;
      const rangeStr = `${num(v.kwh_range_90.low)}–${num(v.kwh_range_90.high)} kWh`;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "தவிர்க்கப்பட்ட மின்சாரம்" : "Avoided electricity",
          value: `${num(v.avoided_kwh)} kWh (${pct(v.avoided_pct)}) · ${v.days} days`,
          provenance: mv.provenance,
        },
        {
          label: lang === "ta" ? "90% நிச்சயமற்ற வரம்பு (kWh)" : "90% regression kWh range",
          value: rangeStr,
          provenance: mv.provenance,
        },
        {
          label: lang === "ta" ? "மதிப்பீட்டு தொகை (பயன்பட்ட நாட்கள்)" : "Estimated value (usable days)",
          value: rs(m?.measured_rs ?? v.avoided_rs, false),
          provenance: mv.provenance,
        },
        {
          label: lang === "ta" ? "30-நாள் சமமான விகிதம்" : "30-day equivalent / conservative",
          value: `${rs(m?.run_rate_rs_30d, false)} / ${rs(m?.conservative_rs_month, false)}`,
          provenance: mv.provenance,
        },
      ];

      const bullets: string[] = [];
      if (fit) {
        bullets.push(
          lang === "ta"
            ? `அடிப்படை ரெக்ரெஷன் பொருத்தம்: R² = ${num(fit.r2, 3)}, CV(RMSE) = ${pct(fit.cv_rmse)}, NMBE = ${pct(fit.nmbe)} (நடைமுறை வரம்புகள்: CV ≤ ${pct(fit.ashrae.limits.cv_rmse, 0)}, NMBE ±${pct(fit.ashrae.limits.nmbe, 0)}).`
            : `Baseline regression fit: R² = ${num(fit.r2, 3)}, CV(RMSE) = ${pct(fit.cv_rmse)}, NMBE = ${pct(fit.nmbe)} (prototype criteria: CV ≤ ${pct(fit.ashrae.limits.cv_rmse, 0)}, NMBE ±${pct(fit.ashrae.limits.nmbe, 0)}).`,
        );
      }
      if (mv.holdout) {
        bullets.push(
          lang === "ta"
            ? `காலவரிசை சோதனை (Holdout): out-of-sample CV ${pct(mv.holdout.out_of_sample_cv)}, bias ${pct(mv.holdout.out_of_sample_bias)} (${mv.holdout.train_days} பயிற்சி / ${mv.holdout.test_days} சோதனை நாட்கள்).`
            : `Chronological holdout: out-of-sample CV ${pct(mv.holdout.out_of_sample_cv)}, bias ${pct(mv.holdout.out_of_sample_bias)} (${mv.holdout.train_days} train / ${mv.holdout.test_days} test days).`,
        );
      }
      if (mv.exclusions) {
        bullets.push(
          lang === "ta"
            ? `நீக்கப்பட்ட நாட்கள்: ${mv.exclusions.total} (${uiText(mv.exclusions.text)}).`
            : `Excluded days: ${mv.exclusions.total} (${uiText(mv.exclusions.text)}).`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `M&V கணிக்கப்பட்ட சேமிப்பு: ${num(v.avoided_kwh)} kWh (${rs(m?.measured_rs ?? v.avoided_rs, false)})`
            : `M&V twin savings: ${num(v.avoided_kwh)} kWh (${rs(m?.measured_rs ?? v.avoided_rs, false)})`,
        summary:
          lang === "ta"
            ? `${v.days} பயன்படுத்தக்கூடிய அறிக்கை நாட்களில், உற்பத்தி-சரிசெய்யப்பட்ட அடிப்படைக்கு எதிராக ${num(v.avoided_kwh)} kWh (${pct(v.avoided_pct)}) தவிர்க்கப்பட்டதாக ட்வின் மதிப்பிடுகிறது (90% ரெக்ரெஷன் வரம்பு ${rangeStr}). மதிப்பு ${rs(m?.measured_rs ?? v.avoided_rs, false)}; 30-நாள் சமமான விகிதம் ${rs(m?.run_rate_rs_30d, false)} (பாதுகாப்பான மதிப்பீடு ${rs(m?.conservative_rs_month, false)}).`
            : `Over ${v.days} usable reporting days on the twin, production-adjusted M&V estimates ${num(v.avoided_kwh)} kWh (${pct(v.avoided_pct)}) avoided with a 90% regression-only range of ${rangeStr}. Valued at ${rs(m?.measured_rs ?? v.avoided_rs, false)} (${rs(m?.run_rate_rs_30d, false)} per 30 days; conservative ${rs(m?.conservative_rs_month, false)} if excluded days earn zero).`,
        bullets,
        metrics,
        provenances: uniqueProvenances([mv.provenance, mv.real_data?.provenance]),
        uncertainty:
          lang === "ta"
            ? `90% வரம்பு kWh ரெக்ரெஷன் நிச்சயமற்ற தன்மையை மட்டுமே காட்டுகிறது (ரூபாய் வரம்பு வழங்கப்படவில்லை). டிஜிட்டல் ட்வின் உண்மையான ஆலையை விட குறைவான சத்தத்தைக் கொண்டது; உண்மையான UCI கொரிய தரவில் உற்பத்தித் தரவு இல்லாமல் தினசரி M&V வரம்பு எட்டப்படவில்லை.`
            : `The 90% band covers regression uncertainty in kWh only (no rupee uncertainty band is claimed). The twin is cleaner than a live foundry; on the real UCI steel-plant dataset without production tonnage, the daily CV(RMSE) criterion was missed.`,
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "சேமிப்பு & M&V (/savings)" : "Inspect M&V Savings", to: "/savings#mv-verified" },
          { label: lang === "ta" ? "உண்மையான தரவு சான்று (/evidence)" : "Compare real UCI fit", to: "/evidence#evidence-real" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "savings_mv"),
        missingEndpoints: [],
      };
    }

    case "heats_sec": {
      const heats = snapshot.heats?.data;
      if (!heats) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/heats"],
          Boolean(snapshot.heats?.isError),
          snapshot.heats?.errorMessage,
          [{ label: lang === "ta" ? "ஹீட்கள் (/heats)" : "Open Heats", to: "/heats" }],
          dataStamp,
        );
      }

      const metrics: AdvisorMetric[] = heats.by_grade.map((g) => ({
        label: `${g.grade} SEC (${g.heats} heats)`,
        value: `${num(g.mean_sec_kwh_per_t)} kWh/t (target ${num(g.target_sec_kwh_per_t)})`,
        provenance: heats.provenance,
      }));

      if (heats.detection) {
        metrics.push({
          label: lang === "ta" ? "ட்வின் ஹீட் கண்டறிதல்" : "Twin heat detection",
          value: `P ${pct(heats.detection.precision)} · R ${pct(heats.detection.recall)}`,
          provenance: heats.detection.provenance,
        });
      }

      const bullets: string[] = [
        ...heats.by_shift.map((s) =>
          lang === "ta"
            ? `ஷிஃப்ட் ${s.shift}: ${num(s.heats)} ஹீட்கள் · சராசரி SEC ${num(s.mean_sec_kwh_per_t)} kWh/t · சராசரி ஹோல்டிங் ${num(s.mean_hold_min, 1)} நிமி.`
            : `Shift ${s.shift}: ${num(s.heats)} heats · mean SEC ${num(s.mean_sec_kwh_per_t)} kWh/t · mean hold ${num(s.mean_hold_min, 1)} min.`,
        ),
        lang === "ta"
          ? `குறிப்பு விதிகள்: நீண்ட ஹோல்டிங் > ${heats.flag_rules.long_hold_min} நிமிடம் · அதிக SEC விகிதம் > ${heats.flag_rules.high_sec_ratio}x.`
          : `Flag rules: long hold > ${heats.flag_rules.long_hold_min} min; high SEC ratio > ${heats.flag_rules.high_sec_ratio}x target.`,
      ];

      const flaggedSummary = Object.entries(heats.flag_counts)
        .filter(([, count]) => Number(count) > 0)
        .map(([k, v]) => `${humanise(k)}: ${v}`)
        .join(" · ");
      if (flaggedSummary) {
        bullets.push(
          lang === "ta"
            ? `கொடியிடப்பட்ட ஹீட்கள்: ${flaggedSummary}`
            : `Flagged heats: ${flaggedSummary}`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `ஹீட் SEC & கிரேடு இலக்குகள் (${num(heats.heats.length)} ஹீட்கள்)`
            : `Heat SEC & grade targets (${num(heats.heats.length)} heats)`,
        summary:
          lang === "ta"
            ? `ஃபர்னஸ் மின்சாரத்திலிருந்து ஹீட்கள் கண்டறியப்பட்டு, ஆபரேட்டர் எடை பதிவோடு பொருத்தப்படுகின்றன. ஒவ்வொரு கிரேடின் உருகிய உலோக SEC (kWh/t) அதன் நடைமுறை இலக்குடன் (FG260: 600, SG500-7: 625) ஒப்பிடப்படுகிறது.`
            : `Heats are detected from furnace power and matched to operator tonnage logs, comparing liquid-metal SEC against grade practice targets (FG260 600 kWh/t, SG500-7 625 kWh/t).`,
        bullets,
        metrics,
        provenances: uniqueProvenances([heats.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி டிஜிட்டல் ட்வின் தரவு. எடை பதிவு இல்லாத ஹீட்களுக்கு SEC கணக்கிட முடியாது; கண்டறிதல் துல்லியம் ட்வின் தரவில் மட்டுமே சோதிக்கப்பட்டது."
            : "Simulated twin heats. Heats without a matched weight log cannot compute SEC, and detection precision/recall is measured against twin ground truth rather than an unseen plant.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "ஹீட் பட்டியல் (/heats)" : "Open Heats table", to: "/heats" },
          { label: lang === "ta" ? "மேலோட்டம் (/)" : "Overview KPIs", to: "/#overview-load" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "heats_sec"),
        missingEndpoints: [],
      };
    }

    case "carbon_cbam": {
      const c = snapshot.carbon?.data;
      if (!c) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/carbon/passport"],
          Boolean(snapshot.carbon?.isError),
          snapshot.carbon?.errorMessage,
          [{ label: lang === "ta" ? "கார்பன் (/carbon)" : "Open Carbon worksheet", to: "/carbon#carbon-passport" }],
          dataStamp,
        );
      }

      const def = c.default_comparison;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "CBAM உட்பொதிந்த உமிழ்வு" : "CBAM embedded (direct + precursor)",
          value: `${num(c.cbam_embedded_t_co2_per_t, 3)} t CO₂/t good`,
          provenance: c.provenance,
        },
        {
          label: lang === "ta" ? "மறைமுக மின்சாரம் (தனி)" : "Indirect electricity (separate)",
          value: `${num(c.indirect_t_co2_per_t, 3)} t CO₂/t`,
          provenance: c.provenance,
        },
        {
          label: lang === "ta" ? "மொத்த தடம் (Scope 3)" : "Total footprint (Buyer Scope 3)",
          value: `${num(c.total_t_co2_per_t, 3)} t CO₂/t`,
          provenance: c.provenance,
        },
      ];
      if (def) {
        metrics.push({
          label: lang === "ta" ? "EU இந்தியா இயல்புநிலை (2026)" : "EU India default (w/ 2026 mark-up)",
          value: `${num(def.default_t_co2e_per_t, 3)} (${num(def.default_with_markup_t_co2e_per_t, 3)})`,
          provenance: "assumption",
        });
      }

      const bullets: string[] = [
        lang === "ta"
          ? `தயாரிப்பு: ${c.product} · CN ${c.cn_code} (${c.period_label}).`
          : `Product: ${c.product} · CN ${c.cn_code} (${c.period_label}).`,
        lang === "ta"
          ? `பகுப்பு: நேரடி ${num(c.direct_t_co2_per_t, 3)} + முன்னோடி (பிக் அயர்ன்) ${num(c.precursor_t_co2_per_t, 3)} = CBAM ${num(c.cbam_embedded_t_co2_per_t, 3)}; பிற முன்பகுதி (FeSi/FeSiMg) ${num(c.other_upstream_t_co2_per_t, 3)}; மின்சாரம் ${num(c.indirect_t_co2_per_t, 3)} t CO₂/t.`
          : `Breakdown: direct ${num(c.direct_t_co2_per_t, 3)} + CBAM precursor (pig iron) ${num(c.precursor_t_co2_per_t, 3)} = ${num(c.cbam_embedded_t_co2_per_t, 3)}; other upstream (FeSi/FeSiMg) ${num(c.other_upstream_t_co2_per_t, 3)}; electricity ${num(c.indirect_t_co2_per_t, 3)} t CO₂/t.`,
        lang === "ta"
          ? `ஹீட் பொருத்தம்: ${c.coverage.heats_matched}/${c.coverage.heats_detected} ஹீட்கள் (${pct(c.coverage.share_furnace_kwh_matched)} ஃபர்னஸ் kWh). கிரிட் EF: ${num(c.grid_ef_t_per_mwh, 3)} t/MWh.`
          : `Coverage: ${c.coverage.heats_matched}/${c.coverage.heats_detected} heats matched (${pct(c.coverage.share_furnace_kwh_matched)} of furnace kWh). Grid EF: ${num(c.grid_ef_t_per_mwh, 3)} t/MWh (${c.grid_ef_source}).`,
      ];

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `உமிழ்வு பணித்தாள் (${c.grade}): CBAM ${num(c.cbam_embedded_t_co2_per_t, 3)} · மொத்தம் ${num(c.total_t_co2_per_t, 3)} t CO₂/t`
            : `Emissions worksheet (${c.grade}): CBAM ${num(c.cbam_embedded_t_co2_per_t, 3)} · total ${num(c.total_t_co2_per_t, 3)} t CO₂/t`,
        summary:
          lang === "ta"
            ? `${c.product} தயாரிப்பிற்கான மாதிரி பணித்தாளில் CBAM உட்பொதிந்த உமிழ்வு ${num(c.cbam_embedded_t_co2_per_t, 3)} t CO₂/t good ஆகும்${def ? ` (இந்தியாவிற்கான EU இயல்புநிலை ${num(def.default_t_co2e_per_t, 3)}, 2026 கூடுதலுடன் ${num(def.default_with_markup_t_co2e_per_t, 3)})` : ""}. இது சரிபார்க்கப்படாத மாதிரி பணித்தாள் மட்டுமே.`
            : `For ${c.product}, the illustrative worksheet calculates ${num(c.cbam_embedded_t_co2_per_t, 3)} t CO₂/t good CBAM embedded emissions${def ? ` against the EU India default of ${num(def.default_t_co2e_per_t, 3)} (${num(def.default_with_markup_t_co2e_per_t, 3)} with the 2026 mark-up)` : ""}. Total Scope 3 including electricity and ferroalloys is ${num(c.total_t_co2_per_t, 3)} t CO₂/t.`,
        bullets,
        metrics,
        provenances: uniqueProvenances([c.provenance, "assumption"]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி · சரிபார்க்கப்படாத பணித்தாள் (Simulated · unverified). இது மூன்றாம் தரப்பு அங்கீகரிக்கப்பட்ட CBAM அறிக்கை அல்ல; சார்ஜ் கலவை, 65% காஸ்டிங் மகசூல் மற்றும் CN குறியீடு அனைத்தும் ஆலை பதிவுகள் மற்றும் சுங்க முகவரால் உறுதிப்படுத்தப்பட வேண்டும்."
            : "Simulated and unverified worksheet — NOT an accredited third-party CBAM verification report. Charge mix, pig-iron EF, 65% casting yield, and CN classification are assumptions to verify with logged charge sheets and a customs broker.",
        dataStamp,
        evidenceLinks: [
          {
            label: lang === "ta" ? "கார்பன் பணித்தாள் (/carbon)" : "Open Carbon worksheet",
            to: `/carbon?product=${encodeURIComponent(c.product_key)}&period=${encodeURIComponent(c.period)}#carbon-passport`,
          },
          { label: lang === "ta" ? "அனுமானப் பதிவேடு (/evidence)" : "Assumptions register", to: "/evidence" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "carbon_cbam"),
        missingEndpoints: [],
      };
    }

    case "decarbonise_solar": {
      const r = snapshot.renewables?.data;
      if (!r) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/renewables"],
          Boolean(snapshot.renewables?.isError),
          snapshot.renewables?.errorMessage,
          [{ label: lang === "ta" ? "சோலார் & கார்பன் குறைப்பு (/decarbonise)" : "Open Decarbonise", to: "/decarbonise#solar" }],
          dataStamp,
        );
      }

      const sel = r.selected;
      const oa = r.open_access;
      const melting = r.fuel_switch.cupola_vs_induction ?? r.fuel_switch.melting;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "பரிந்துரைக்கப்பட்ட கூரை சோலார்" : "Modelled rooftop solar",
          value: `${num(sel.kwp)} kWp (roof limit ${num(r.solar.roof_limit_kwp)})`,
          provenance: r.solar.provenance,
        },
        {
          label: lang === "ta" ? "சுய பயன்பாடு & சேமிப்பு" : "Self-consumption & saving",
          value: `${pct(sel.self_share)} · ${rs(sel.saving_rs_yr)}/yr`,
          provenance: r.solar.provenance,
        },
        {
          label: lang === "ta" ? "சோலார் பேபேக்" : "Solar payback & CO₂",
          value: `${num(sel.payback_yr, 1)} yr · ${num(sel.t_co2_yr)} t CO₂/yr`,
          provenance: r.solar.provenance,
        },
        {
          label: lang === "ta" ? "ஓபன் ஆக்சஸ் தகுதி" : "Open Access break-even",
          value: oa.eligible
            ? `${rs(oa.break_even_generator_rs_per_kwh, false, 2)}/kWh`
            : lang === "ta"
              ? "தகுதியில்லை"
              : "Not eligible",
          provenance: oa.provenance,
        },
      ];

      const bullets: string[] = [
        lang === "ta"
          ? `கூரை சோலார் (${num(sel.kwp)} kWp): ஆண்டு உற்பத்தி ${num(sel.gen_kwh)} kWh · NPV ${rs(sel.npv_rs)}.`
          : `Rooftop solar (${num(sel.kwp)} kWp): ${num(sel.gen_kwh)} kWh/yr generation · NPV ${rs(sel.npv_rs)}.`,
        lang === "ta"
          ? `ஓபன் ஆக்சஸ்: ${oa.eligible ? `தகுதியுள்ளது (${num(oa.covered_kwh_yr)} kWh/yr, பிரேக்-ஈவன் ஜெனரேட்டர் கட்டணம் ${rs(oa.break_even_generator_rs_per_kwh, false, 2)}/kWh).` : "தகுதியில்லை."}`
          : `Open Access: ${oa.eligible ? `eligible (${num(oa.covered_kwh_yr)} kWh/yr covered; break-even generator tariff ${rs(oa.break_even_generator_rs_per_kwh, false, 2)}/kWh before AS).` : "not eligible at current demand proxy."}`,
        lang === "ta"
          ? `குளிரூட்டும் நீர் சேமிப்பு: ${num(r.water.water_m3_yr)} m³/ஆண்டு (${num(r.water.cooling_kwh_saved_yr)} kWh/ஆண்டு).`
          : `Cooling-interlock water co-benefit: ${num(r.water.water_m3_yr)} m³/yr saved (${num(r.water.cooling_kwh_saved_yr)} kWh/yr).`,
      ];
      if (melting?.verdict) {
        bullets.push(
          lang === "ta"
            ? `எரிபொருள் மாற்ற முடிவு: ${uiText(melting.verdict)}`
            : `Fuel-switch verdict: ${uiText(melting.verdict)}`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `கார்பன் குறைப்பு: ${num(sel.kwp)} kWp சோலார் (${rs(sel.saving_rs_yr)}/ஆண்டு)`
            : `Decarbonisation: ${num(sel.kwp)} kWp rooftop solar (${rs(sel.saving_rs_yr)}/yr)`,
        summary:
          lang === "ta"
            ? `மாதிரி கணக்கீட்டில் ${num(sel.kwp)} kWp கூரை சோலார் (கூரை வரம்பு ${num(r.solar.roof_limit_kwp)} kWp) ${pct(sel.self_share)} சுய-பயன்பாட்டுடன் ஆண்டுக்கு ${rs(sel.saving_rs_yr)} சேமிக்கிறது (${num(sel.payback_yr, 1)} ஆண்டு பேபேக், ${num(sel.t_co2_yr)} t CO₂/ஆண்டு).`
            : `At the ${num(r.solar.roof_limit_kwp)} kWp roof limit, ${num(sel.kwp)} kWp rooftop solar models ${pct(sel.self_share)} self-consumption, ${rs(sel.saving_rs_yr)}/yr bill saving, ${num(sel.payback_yr, 1)}-year payback, and ${num(sel.t_co2_yr)} t CO₂/yr avoided.`,
        bullets,
        metrics,
        provenances: uniqueProvenances([r.provenance, r.solar.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாடல் ஸ்கிரீனிங் மதிப்பீடுகள் (modelled). கூரை பரப்பு, நிழல், EPC மேற்கோள், DISCOM நெட்-மீட்டரிங் மற்றும் ஓபன் ஆக்சஸ் கட்டணங்களை தளத்தில் உறுதிப்படுத்த வேண்டும்; கிரிட் மின்சாரம் தானாக கார்பனைக் குறைக்காது என எரிபொருள் மாற்ற மாடல் எச்சரிக்கிறது."
            : "Modelled screening estimates only. Roof area, shading, EPC quotes, DISCOM export rules, and Open Access surcharges require site quotes; fuel-switching notes explicitly when grid electricity does not reduce carbon.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "சோலார் திட்டம் (/decarbonise#solar)" : "Solar planner", to: "/decarbonise#solar" },
          { label: lang === "ta" ? "ஓபன் ஆக்சஸ் (#open-access)" : "Open Access", to: "/decarbonise#open-access" },
          { label: lang === "ta" ? "எரிபொருள் மாற்றம் (#fuel-switch)" : "Fuel switching", to: "/decarbonise#fuel-switch" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "decarbonise_solar"),
        missingEndpoints: [],
      };
    }

    case "tariff_plant": {
      const p = snapshot.plant?.data;
      if (!p) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/plant"],
          Boolean(snapshot.plant?.isError),
          snapshot.plant?.errorMessage,
          [{ label: lang === "ta" ? "மேலோட்டம் (/)" : "Overview", to: "/" }],
          dataStamp,
        );
      }

      const t = p.tariff;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "மின் கட்டணம்" : "Energy rate",
          value: `${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}`,
          provenance: t.provenance,
        },
        {
          label: lang === "ta" ? "டிமாண்ட் கட்டணம் & 90% தளம்" : "Demand charge & floor",
          value: `${rs(t.demand_rs_per_kva_month, false)}/kVA · floor ${num(t.demand_floor_kva)} kVA`,
          provenance: t.provenance,
        },
        {
          label: lang === "ta" ? "கான்ட்ராக்ட் டிமாண்ட்" : "Contract demand",
          value: `${num(p.contract_demand_kva)} kVA (PF ${num(p.pf_assumption.power_factor, 3)})`,
          provenance: t.provenance,
        },
        {
          label: lang === "ta" ? "ஃபர்னஸ் & மகசூல்" : "Furnace & yield",
          value: `${num(p.furnace.power_kw)} kW · ${num(p.furnace.tonnes_per_heat, 1)} t · ${pct(p.casting_yield, 0)} yield`,
          provenance: t.provenance,
        },
      ];

      const peakBands = t.bands
        .filter((b) => b.band === "peak")
        .map((b) => `${String(b.start_hour).padStart(2, "0")}:00–${String(b.end_hour).padStart(2, "0")}:00 (×${b.multiplier})`)
        .join(", ");
      const nightBands = t.bands
        .filter((b) => b.band === "night")
        .map((b) => `${String(b.start_hour).padStart(2, "0")}:00–${String(b.end_hour).padStart(2, "0")}:00 (×${b.multiplier})`)
        .join(", ");

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `${p.name} · ${t.name}`
            : `${p.name} · ${t.name}`,
        summary:
          lang === "ta"
            ? `${p.name} (${p.city}, ${p.state}) என்பது மாதிரி ஆலை: ${num(p.furnace.power_kw)} kW ஃபர்னஸ், 2 ஷிஃப்ட்கள் (${String(p.shift.start_hour).padStart(2, "0")}:00–${String(p.shift.end_hour).padStart(2, "0")}:00). ${t.name}: ${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}, டிமாண்ட் ${rs(t.demand_rs_per_kva_month, false)}/kVA (90% தளம் ${num(t.demand_floor_kva)} kVA).`
            : `${p.name} (${p.city}, ${p.state}) is configured on ${t.name}: ${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}, demand ${rs(t.demand_rs_per_kva_month, false)}/kVA·month with a ${num(t.demand_floor_kva)} kVA billing floor (${pct(t.demand_floor_share, 0)} of ${num(p.contract_demand_kva)} kVA contract demand).`,
        bullets: [
          lang === "ta"
            ? `பீக் நேரங்கள் (+25%): ${peakBands || "—"} · இரவு சலுகை (−5%): ${nightBands || "—"}.`
            : `ToD peak bands: ${peakBands || "—"} · Night rebate bands: ${nightBands || "—"}.`,
          lang === "ta"
            ? `பவர் ஃபேக்டர் விதி: PF ${num(t.pf_penalty_below, 2)}-க்கு மேல் கூடுதல் கட்டணம் இல்லை; அதற்கு கீழ் படிநிலை அபராதம் (${uiText(t.pf_rule)}).`
            : `Power-factor rule: no charge at or above PF ${num(t.pf_penalty_below, 2)}; tiered compensation below (${uiText(t.pf_rule)}).`,
          lang === "ta"
            ? `ஷிஃப்ட் நேரம்: ${String(p.shift.start_hour).padStart(2, "0")}:00–${String(p.shift.end_hour).padStart(2, "0")}:00 · காஸ்டிங் மகசூல் அனுமானம் ${pct(p.casting_yield, 0)}.`
            : `Configured shifts: ${String(p.shift.start_hour).padStart(2, "0")}:00–${String(p.shift.end_hour).padStart(2, "0")}:00 · Assumed casting yield ${pct(p.casting_yield, 0)}.`,
        ],
        metrics,
        provenances: ["assumption"],
        uncertainty:
          lang === "ta"
            ? "அனைத்து டாரிஃப் மற்றும் ஆலை உள்ளீடுகளும் கட்டமைக்கப்பட்ட அனுமானங்கள் (assumption). மின்சார வரி சேர்க்கப்படவில்லை; உண்மையான ஆலையின் மின் கட்டண ரசீதில் கட்டணத்தை உறுதிப்படுத்த வேண்டும்."
            : "All tariff and plant specs are configured assumptions. Electricity tax is excluded; always verify billed rates and demand clauses against the plant's own utility bill.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "மேலோட்ட சுமை & டாரிஃப் (/)" : "Overview load & ToD bands", to: "/#overview-load" },
          { label: lang === "ta" ? "அனுமானப் பதிவேடு (/evidence)" : "Assumptions register", to: "/evidence" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "tariff_plant"),
        missingEndpoints: [],
      };
    }

    case "evidence_limits": {
      const val = snapshot.validation?.data;
      if (!val) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/validation"],
          Boolean(snapshot.validation?.isError),
          snapshot.validation?.errorMessage,
          [{ label: lang === "ta" ? "சான்று (/evidence)" : "Open Evidence", to: "/evidence#evidence-real" }],
          dataStamp,
        );
      }

      const rd = val.real_data;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "உண்மையான அளவிடப்பட்ட தரவு" : "Real measured dataset (UCI)",
          value: `${num(rd.dataset.rows)} rows (${rd.dataset.interval_min}-min)`,
          provenance: "measured",
        },
        {
          label: lang === "ta" ? "UCI பவர் ஃபேக்டர்" : "UCI billing PF",
          value: num(rd.power_factor.energy_weighted_pf, 3),
          provenance: "measured",
        },
        {
          label: lang === "ta" ? "UCI தினசரி M&V பொருத்தம்" : "UCI daily M&V fit",
          value: `CV ${pct(rd.mv.cv_rmse)} · ${rd.mv.ashrae.cv_rmse_ok ? "Met" : "Missed"}`,
          provenance: "measured",
        },
        {
          label: lang === "ta" ? "அனுமானப் பதிவேடு" : "Assumptions tracked",
          value: `${num(val.assumptions.length)} inputs`,
          provenance: "assumption",
        },
      ];

      const bullets: string[] = [
        lang === "ta"
          ? `மாதிரி தரவு (Simulated): கோயம்புத்தூர் ஆலை (Sri Murugan Castings) முழுவதும் டிஜிட்டல் ட்வின் தரவு; இதுவரை எந்த இந்திய ஆலையிலும் UrjaLens இயக்கப்படவில்லை.`
          : `Simulated: all Coimbatore foundry operating data comes from the digital twin. No Indian plant has run UrjaLens yet.`,
        lang === "ta"
          ? `அளவிடப்பட்ட தரவு (Measured): கொரிய UCI எஃகு ஆலை தரவு (${num(rd.dataset.rows)} பதிவுகள், PF ${num(rd.power_factor.energy_weighted_pf, 3)}, இரவு அடிப்படை சுமை ${num(rd.idle_baseload.night_median_kw, 1)} kW). இதில் உற்பத்தி டன்னேஜ் இல்லாததால் தினசரி M&V பொருத்தம் (CV ${pct(rd.mv.cv_rmse)}, holdout ${pct(rd.mv.holdout?.out_of_sample_cv)}) 25% வரம்பை எட்டவில்லை.`
          : `Measured: the only real meter data is the public Korean UCI steel-plant dataset (${num(rd.dataset.rows)} readings, PF ${num(rd.power_factor.energy_weighted_pf, 3)}, night idle ${num(rd.idle_baseload.night_median_kw, 1)} kW). Without production tonnage, its daily M&V fit (training CV ${pct(rd.mv.cv_rmse)}, holdout ${pct(rd.mv.holdout?.out_of_sample_cv)}) missed the 25% prototype criterion.`,
        lang === "ta"
          ? `திட்டமிடல் சரிபார்ப்பு: MILP = DP ${val.scheduler.milp_equals_dp ? "உறுதி" : "இல்லை"} (${num(val.scheduler.cases_checked)} சோதனைகள்).`
          : `Scheduler check: MILP matches exact DP across ${num(val.scheduler.cases_checked)} test cases (${val.scheduler.milp_equals_dp ? "verified" : "mismatch"}).`,
      ];
      if (val.tests) {
        bullets.push(
          lang === "ta"
            ? `பதிவான உள் சோதனைகள்: ${num(val.tests.passed)}/${num(val.tests.total)} தேர்ச்சி.`
            : `Recorded internal test run: ${num(val.tests.passed)}/${num(val.tests.total)} passed.`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? "சான்று & வரம்புகள்: அளவிடப்பட்ட தரவு vs மாதிரி ட்வின்"
            : "Evidence & limits: measured UCI meter data vs simulated twin",
        summary:
          lang === "ta"
            ? `UrjaLens நான்கு மூல முத்திரைகளைப் பயன்படுத்துகிறது: Measured (கொரிய UCI தரவு), Simulated (கோயம்புத்தூர் டிஜிட்டல் ட்வின்), Modelled (திட்டமிடல் & ஆண்டு மாடல்), மற்றும் Assumption (டாரிஃப், மகசூல், விலைகள்). ஆலை கள சோதனை இன்னும் நடைபெறவில்லை.`
            : `UrjaLens separates every figure into four provenances: Measured (public Korean UCI steel-plant meters), Simulated (Coimbatore digital twin), Modelled (MILP scheduler & annual model), and Assumption (tariff, 65% yield, hardware pricing). No real foundry pilot has run yet.`,
        bullets,
        metrics,
        provenances: ["measured", "simulated", "modelled", "assumption"],
        uncertainty:
          lang === "ta"
            ? "தள சோதனைக்கு முன் உறுதிப்படுத்த வேண்டியவை: உண்மையான காஸ்டிங் மகசூல், மின் கட்டண ரசீது, தவறான எச்சரிக்கை விகிதம், மற்றும் Schneider அல்லாத உபகரண மேற்கோள்கள்."
            : "Still requiring real-site validation: actual casting yield, plant electricity bill clauses, clean-shift detective false alarms, non-Schneider capex quotes, and native shop-floor review of Tamil messages.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "உண்மையான தரவு சான்று (/evidence)" : "Inspect real UCI data & tests", to: "/evidence#evidence-real" },
          { label: lang === "ta" ? "M&V சேமிப்பு (/savings)" : "Inspect M&V uncertainty", to: "/savings#mv-verified" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "evidence_limits"),
        missingEndpoints: [],
      };
    }

    case "impact_annual": {
      const imp = snapshot.impact?.data;
      if (!imp) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/impact"],
          Boolean(snapshot.impact?.isError),
          snapshot.impact?.errorMessage,
          [{ label: lang === "ta" ? "ஆண்டு தாக்கம் (/impact)" : "Open Impact", to: "/impact" }],
          dataStamp,
        );
      }

      const tn = imp.tn.summary;
      const mc = imp.monte_carlo;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "TN HT ஆண்டு மாடல் சேமிப்பு" : "TN HT annual model",
          value: `${rs(tn.bill_saved_rs)}/yr (${pct(tn.bill_saved_pct)})`,
          provenance: "modelled",
        },
        {
          label: lang === "ta" ? "பேபேக் (முழு / சேமிப்பு தொகுப்பு)" : "Payback (all-in / bundle)",
          value: `${months(imp.paybacks.all_in_months)} / ${months(imp.paybacks.savings_bundle_months)}`,
          provenance: "modelled",
        },
        {
          label: lang === "ta" ? "மான்டே கார்லோ p10–p90" : "Monte Carlo p10–p90",
          value: `${rs(mc.bill_saved_rs.p10)} – ${rs(mc.bill_saved_rs.p90)}/yr`,
          provenance: "modelled",
        },
        {
          label: lang === "ta" ? "CO₂ & kWh சேமிப்பு" : "Modelled energy & CO₂",
          value: `${num(tn.kwh_saved)} kWh · ${num(tn.t_co2_saved)} t CO₂`,
          provenance: "modelled",
        },
      ];

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `ஆண்டு மாடல் தாக்கம்: ${rs(tn.bill_saved_rs)}/ஆண்டு (பேபேக் ${months(imp.paybacks.all_in_months)})`
            : `Annual model impact: ${rs(tn.bill_saved_rs)}/yr (payback ${months(imp.paybacks.all_in_months)} all-in)`,
        summary:
          lang === "ta"
            ? `TNERC HT டாரிஃப் ஆண்டு மாடல் ${rs(tn.bill_saved_rs)}/ஆண்டு (${pct(tn.bill_saved_pct)} மின் கட்டணம், ${num(tn.kwh_saved)} kWh, ${num(tn.t_co2_saved)} t CO₂) சேமிப்பைக் கணிக்கிறது. மான்டே கார்லோ (${num(mc.draws)} சோதனைகள்) p50: ${rs(mc.bill_saved_rs.p50)}/ஆண்டு.`
            : `On TNERC HT Tariff I, the annual engineering model estimates ${rs(tn.bill_saved_rs)}/yr (${pct(tn.bill_saved_pct)} of bill, ${num(tn.kwh_saved)} kWh, ${num(tn.t_co2_saved)} t CO₂). Monte Carlo (${num(mc.draws)} draws) spans ${rs(mc.bill_saved_rs.p10)} (p10) to ${rs(mc.bill_saved_rs.p90)} (p90), median ${rs(mc.bill_saved_rs.p50)}/yr.`,
        bullets: [
          lang === "ta"
            ? `பேபேக்: முழு கேபெக்ஸ் ${months(imp.paybacks.all_in_months)} · சேமிப்பு தொகுப்பு + முழு கிட் ${months(imp.paybacks.savings_bundle_months)} · 12 மாதங்களுக்குள் பேபேக் வாய்ப்பு ${pct(mc.prob_payback_under_12_months)}.`
            : `Payback: ${months(imp.paybacks.all_in_months)} all-in · ${months(imp.paybacks.savings_bundle_months)} on Full kit + savings bundle · P(payback < 12 mo) = ${pct(mc.prob_payback_under_12_months)}.`,
          lang === "ta"
            ? `தொகுப்பு அளவு கணிப்பு (${num(imp.scale.plants)} ஆலைகள்): ${uiText(imp.scale.presentation.text)}`
            : `Cluster scaling (${num(imp.scale.plants)} plants, modelled): ${uiText(imp.scale.presentation.text)}`,
        ],
        metrics,
        provenances: ["modelled"],
        uncertainty:
          lang === "ta"
            ? "ஆண்டு மாடல் மற்றும் மான்டே கார்லோ எண்கள் அனைத்தும் மாடல் கணிப்புகள் (modelled). நிதி, டாரிஃப் மற்றும் கேபெக்ஸ் மேற்கோள்கள் கள ஆய்வு மூலம் உறுதிப்படுத்தப்பட வேண்டும்."
            : "Annual model, Monte Carlo, and cluster-scale figures are modelled estimates, not audited returns. Non-Schneider capex items have no supplier quotes yet.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "ஆண்டு தாக்கம் (/impact)" : "Open Impact & Monte Carlo", to: "/impact" },
          { label: lang === "ta" ? "M&V சேமிப்பு (/savings)" : "Compare with M&V savings", to: "/savings#mv-verified" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "impact_annual"),
        missingEndpoints: [],
      };
    }

    case "voice_log_help": {
      const mode = snapshot.health?.data?.heat_log_mode ?? "preview";
      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? "ஹீட் பதிவு: குரல் அல்லது கைமுறை சரிபார்ப்பு → வாட்ஸ்அப் சிமுலேட்டர்"
            : "Heat logging: voice or manual review → WhatsApp simulator",
        summary:
          lang === "ta"
            ? "டேப்பிங் முடிந்ததும் ஹீட் எண், கிரேடு (SG அல்லது FG), மற்றும் எடையை (500–3,000 கிலோ) `H 7 SG 1450` வடிவத்தில் பதிவு செய்யலாம். இந்தப் பக்கத்தின் குரல்/கைமுறை அட்டையில் முதலில் சரிபார்த்து, பின்னர் வாட்ஸ்அப் சிமுலேட்டருக்கு அனுப்பவும்."
            : "After tapping, log heat number, grade (SG or FG), and tapped weight (500–3,000 kg) in the canonical format `H 7 SG 1450`. Use the Voice & Manual Heat Logger card on this page to review and edit before passing it to the WhatsApp simulator.",
        bullets:
          lang === "ta"
            ? [
                "வடிவம்: `H <ஹீட் எண்> <SG|FG> <கிலோ>` — உதாரணம்: `H 7 SG 1450` (SG = SG500-7, FG = FG260).",
                "குரல் பதிவு விருப்பத்திற்குரியது: மைக்ரோஃபோன் அனுமதிக்கு முன் தனியுரிமை அறிவிப்பு காட்டப்படும்; மைக் இல்லாவிட்டால் கைமுறை படிவம் உள்ளது.",
                mode === "preview"
                  ? "தற்போதைய முறை: டெமோ முன்னோட்டம் (preview) — இந்த உலாவி அமர்வில் மட்டுமே தெரியும்; பொது ஆலைப் பதிவேட்டில் சேமிக்காது."
                  : "தற்போதைய முறை: ஆலைப் பதிவில் சேமிப்பு (commit).",
              ]
            : [
                "Canonical format: `H <heat_no> <SG|FG> <weight_kg>` — e.g. `H 7 SG 1450` (SG = SG500-7, FG = FG260, weight 500–3,000 kg or 0.5–3.0 t).",
                "Voice capture is strictly optional and user-initiated after a privacy notice; manual fallback works without a microphone.",
                mode === "preview"
                  ? "Current server mode: preview only — simulator logs stay in this browser session and do not alter the shared plant log."
                  : "Current server mode: commit mode.",
              ],
        metrics: [
          {
            label: lang === "ta" ? "வாட்ஸ்அப் வடிவம்" : "Simulator format",
            value: "H 7 SG 1450",
            provenance: "assumption",
          },
          {
            label: lang === "ta" ? "எடை வரம்பு" : "Accepted weight",
            value: "500–3,000 kg (0.5–3.0 t)",
            provenance: "assumption",
          },
        ],
        provenances: ["assumption"],
        uncertainty:
          lang === "ta"
            ? "உலாவி குரல் அங்கீகாரம் சத்தமான ஃபர்னஸ் தளத்தில் எண்களைத் தவறாகப் புரிந்துகொள்ளலாம்; எனவே அனுப்பும் முன் மனித சரிபார்ப்பு கட்டாயம்."
            : "Browser speech recognition can mishear digits or grade codes near a furnace; always review the parsed heat number, grade, and weight before sending.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "ஹீட் பட்டியல் (/heats)" : "Inspect Heats", to: "/heats" },
          {
            label: lang === "ta" ? "வாட்ஸ்அப் சிமுலேட்டரைத் திற" : "Open WhatsApp simulator",
            to: "/advisor",
            kind: "whatsapp",
            whatsappIntent: { text: "help" },
          },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "voice_log_help"),
        missingEndpoints: [],
      };
    }

    case "unsupported":
    default: {
      const reason = classification.guardReason ?? "low_confidence";
      const reasonText =
        lang === "ta"
          ? reason === "unsupported_action"
            ? "இந்த உதவியாளர் படிக்க மட்டுமே (read-only). ஃபர்னஸ்/PLC கட்டுப்பாடு, உண்மையான வாட்ஸ்அப் அனுப்புதல், மீட்டர் தரவு திருத்தம், அல்லது மூன்றாம் தரப்பு CBAM சான்றிதழ் வழங்கல் போன்ற செயல்களைச் செய்ய முடியாது."
            : reason === "out_of_domain"
              ? "இந்தக் கேள்வி UrjaLens ஆலை ஆற்றல் தரவின் வரம்பிற்கு அப்பாற்பட்டது. வெளிப்புற LLM எதுவும் இணைக்கப்படவில்லை."
              : reason === "ambiguous"
                ? "உங்கள் கேள்வி இரண்டு தலைப்புகளுக்கு இடையில் தெளிவாகப் பொருந்தவில்லை; ஊகித்துப் பதில் சொல்வதற்குப் பதிலாக தெளிவான தலைப்பைத் தேர்ந்தெடுக்கக் கேட்கிறேன்."
                : "தற்போதைய ஆலை API தரவில் இந்தக் கேள்விக்கு நேரடியான நம்பகமான பொருத்தம் கிடைக்கவில்லை. ஊகித்து எண்களை உருவாக்க மாட்டேன்."
          : reason === "unsupported_action"
            ? "This assistant is strictly read-only and grounded in the demo plant API. It cannot control furnaces/PLCs, modify meter logs, send real WhatsApp messages, or issue accredited CBAM verification or live customer claims."
            : reason === "out_of_domain"
              ? "This question is outside UrjaLens plant energy data. The advisor runs locally on-device with no external LLM and will not answer unrelated general-knowledge queries."
              : reason === "ambiguous"
                ? "Your question matched multiple plant topics closely without a clear winner. Rather than guessing, pick one of the grounded topics below."
                : "I could not match this question with enough confidence to any live UrjaLens API dataset, so I am refusing to guess or invent figures.";

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? "ஆதரிக்கப்படாத அல்லது தெளிவற்ற கேள்வி (பாதுகாப்பு நிறுத்தம்)"
            : "Unsupported or unclear question (guard triggered)",
        summary: reasonText,
        bullets:
          lang === "ta"
            ? [
                "நான் பதிலளிக்கக்கூடியவை: முக்கிய ஹோல்டிங் வீண், திறந்த வேலைகள் & டிமாண்ட் ஆபத்து, நாளைய உற்பத்தி திட்டம், M&V சேமிப்பு & நிச்சயமற்ற வரம்பு, ஹீட் SEC, கார்பன்/CBAM பணித்தாள், சோலார்/ஓபன் ஆக்சஸ், TNERC டாரிஃப், சான்று வரம்புகள், மற்றும் ஹீட் பதிவு வடிவம்.",
                "செயல்படும் முறை: சாதனத்திலேயே இயங்கும் இலகுவான உள்ளூர் வகைப்படுத்தி (external LLM இல்லை).",
              ]
            : [
                "Supported grounded topics: lead holding waste, open waste actions vs demand risk, next-day heat schedule, M&V savings & 90% uncertainty, heat SEC by grade/shift, CBAM emissions worksheet, solar/open-access/fuel switching, TNERC tariff, real vs simulated evidence limits, annual impact, and heat-log format.",
                "Execution model: deterministic on-device local classifier reading only current API hooks — zero external LLM calls.",
              ],
        metrics: [],
        provenances: ["assumption"],
        uncertainty:
          lang === "ta"
            ? `உள்ளூர் வகைப்படுத்தி பாதுகாப்புக் காரணம்: ${reason} (நம்பிக்கை ${num(classification.confidence, 2)}).`
            : `Local classifier guard reason: ${reason} (confidence ${num(classification.confidence, 2)}).`,
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "சான்று & வரம்புகள் (/evidence)" : "Inspect Evidence & limits", to: "/evidence#evidence-real" },
          { label: lang === "ta" ? "மேலோட்டம் (/)" : "Overview", to: "/" },
        ],
        suggestedFollowUps: defaultFollowUps(lang, "unsupported"),
        missingEndpoints: [],
      };
    }
  }
}
