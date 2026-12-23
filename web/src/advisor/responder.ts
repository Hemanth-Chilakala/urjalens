import { directAnswer, leakCheckLine, MEANINGS } from "./answers.ts";
import { classifyQuestion } from "./classifier.ts";
import { declineSentence, followUpsFor } from "./followups.ts";
import {
  channelDisplayName,
  cleanProse,
  fmtHeatLabel,
  fmtShortDate,
  fmtShortDateTime,
  heatDayIso,
  leadHeatDayIso,
  shiftIsoDate,
} from "./text.ts";
import type {
  AdvisorAnswer,
  AdvisorFollowUp,
  AdvisorLang,
  AdvisorMetric,
  ClassificationResult,
  EvidenceLink,
  MachineChannel,
  PlantDataSnapshot,
} from "./types.ts";
import type { Heat, LeadHeat, Provenance } from "../api/types.ts";
import { dayLabel, humanise, num, pct, rs, time } from "../lib/format.ts";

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
        ? "ஆலைத் தரவு இணைப்பு கிடைக்கவில்லை"
        : "Plant status unavailable";
    }
    return lang === "ta"
      ? "ஆலைத் தரவு ஏற்றப்படுகிறது…"
      : "Loading plant data…";
  }
  const at = fmtShortDateTime(h.clock.at);
  const mode =
    h.clock.mode === "frozen"
      ? lang === "ta"
        ? "டெமோ நேரம்"
        : "Demo clock"
      : lang === "ta"
        ? "நேரடி நேரம்"
        : "Live clock";
  return lang === "ta"
    ? `${mode}: ${at} IST`
    : `${mode}: ${at} IST`;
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
  const friendlyNames = endpointNames
    .map((e) => e.replace(/^\/api\//, "").replace(/\//g, " "))
    .join(", ");
  return {
    id: nextId(),
    question,
    lang,
    classification,
    title:
      lang === "ta"
        ? isError
          ? "ஆலைத் தரவு இப்போது கிடைக்கவில்லை"
          : "ஆலைத் தரவு இன்னும் ஏற்றப்படுகிறது"
        : isError
          ? "Plant data is temporarily unavailable"
          : "Plant data is still loading",
    summary:
      lang === "ta"
        ? isError
          ? `${friendlyNames} தரவைப் பெற முடியவில்லை${errorDetail ? ` (${errorDetail})` : ""}. எண்களை ஊகித்துச் சொல்லாமல் நிறுத்துகிறேன்.`
          : `${friendlyNames} தரவு இன்னும் ஏற்றப்படுகிறது. சில விநாடிகளில் மீண்டும் கேளுங்கள்.`
        : isError
          ? `Could not load ${friendlyNames} data${errorDetail ? ` (${errorDetail})` : ""}. This assistant does not guess figures when plant data is unavailable.`
          : `${friendlyNames} data is still loading. Ask again in a moment.`,
    bullets: [],
    metrics: [],
    provenances: ["assumption"],
    uncertainty:
      lang === "ta"
        ? "கிடைக்கும் ஆலைத் தரவில் இல்லாத எந்த எண்ணையும் இந்த உதவியாளர் உருவாக்காது."
        : "No figures are invented when plant data is loading or unreachable.",
    dataStamp,
    evidenceLinks: fallbackLinks,
    suggestedFollowUps: followUpsFor(lang, "unsupported"),
    missingEndpoints: endpointNames,
  };
}

function buildSpecificHeatAnswer(
  question: string,
  lang: AdvisorLang,
  classification: ClassificationResult,
  heat: Heat,
  lead: LeadHeat | null,
  dataStamp: string,
  opts: {
    isDefaultToday?: boolean;
    otherDateHeats?: Heat[];
  } = {},
): AdvisorAnswer {
  const day = heatDayIso(heat);
  const shortDay = fmtShortDate(day);
  const heatName = fmtHeatLabel(heat.heat_no, heat.heat_id, lang);
  const isLead = lead != null && lead.heat_id === heat.heat_id;
  const isTodayDefault = Boolean(opts.isDefaultToday);
  const others = (opts.otherDateHeats ?? []).filter((h) => h.heat_id !== heat.heat_id);

  const links: EvidenceLink[] = [
    {
      label:
        lang === "ta"
          ? `${heatName} (${shortDay}) தடம்`
          : `Open ${heatName} (${shortDay}) trace`,
      to: `/heats?heat=${encodeURIComponent(heat.heat_id)}`,
    },
    {
      label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "All Heats",
      to: "/heats",
    },
  ];
  if (isLead && lead.action_id) {
    links.splice(1, 0, {
      label: lang === "ta" ? "செயல் விவரம்" : "Inspect action",
      to: `/actions?finding=${encodeURIComponent(lead.action_id)}`,
    });
  }

  const metrics: AdvisorMetric[] = [
    {
      label: lang === "ta" ? "ஹோல்டிங் நேரம்" : "Hold time",
      value: `${num(heat.hold_min)} min`,
      provenance: "simulated",
    },
    {
      label: lang === "ta" ? "டன்னுக்கு மின்சாரம் (SEC)" : "Energy per tonne",
      value: `${num(heat.sec_kwh_per_t)} kWh/t (${heat.grade ?? "—"} target ${num(heat.target_sec_kwh_per_t)})`,
      provenance: "simulated",
    },
    {
      label: lang === "ta" ? "மொத்த / ஹோல்டிங் மின்சாரம்" : "Total / hold energy",
      value: `${num(heat.kwh, 1)} kWh (${num(heat.kwh_hold, 1)} kWh hold)`,
      provenance: "simulated",
    },
    {
      label: lang === "ta" ? "ஷிஃப்ட் & நேரம்" : "Shift & tariff band",
      value: `Shift ${heat.shift} · ${heat.in_peak ? (lang === "ta" ? "பீக்" : "Peak") : lang === "ta" ? "சாதாரண" : "Off-peak"}`,
      provenance: "simulated",
    },
  ];

  const bullets: string[] = [
    lang === "ta"
      ? `${heatName} (${shortDay}, ஷிஃப்ட் ${heat.shift}, ${heat.grade ?? "—"}, ${num(heat.tonnes, 2)} t): ஹோல்டிங் ${num(heat.hold_min)} நிமிடம், மொத்தம் ${num(heat.kwh, 1)} kWh (ஹோல்டிங் ${num(heat.kwh_hold, 1)} kWh).`
      : `${heatName} (${shortDay}, Shift ${heat.shift}, ${heat.grade ?? "—"}, ${num(heat.tonnes, 2)} t): ${num(heat.hold_min)} min hold, ${num(heat.kwh, 1)} kWh total (${num(heat.kwh_hold, 1)} kWh in hold).`,
    lang === "ta"
      ? `SEC: ${num(heat.sec_kwh_per_t)} kWh/t (இலக்கு ${num(heat.target_sec_kwh_per_t)} kWh/t) · நிலை: ${heat.flag ? humanise(heat.flag) : "எச்சரிக்கை இல்லை"}.`
      : `Specific energy: ${num(heat.sec_kwh_per_t)} kWh/t vs target ${num(heat.target_sec_kwh_per_t)} kWh/t · Flag: ${heat.flag ? humanise(heat.flag) : "none"}.`,
  ];
  if (isLead) {
    bullets.push(
      lang === "ta"
        ? `இன்றைய முக்கிய ஹோல்டிங் வீண்: ${num(lead.practice_hold_min)} நிமிட இலக்கிற்கு மேல் ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) கூடுதல் செலவு.`
        : `Today's biggest holding waste: ${num(lead.excess_kwh, 1)} kWh (${rs(lead.excess_rs, false)}) above the ${num(lead.practice_hold_min)}-min practice hold.`,
    );
  }
  if (isTodayDefault && others.length > 0) {
    const otherDatesText = others.slice(0, 4).map((h) => fmtShortDate(heatDayIso(h))).join(", ");
    bullets.push(
      lang === "ta"
        ? `மற்ற தேதிகளிலும் ${heatName} உள்ளது (${otherDatesText}) — கீழே தேதியைத் தேர்ந்தெடுக்கலாம்.`
        : `${heatName} also ran on ${otherDatesText} — pick another date below if you meant an earlier day.`,
    );
  }

  const followUps: AdvisorFollowUp[] =
    isTodayDefault && others.length > 0
      ? [
          ...others.slice(0, 3).map((h) => {
            const dShort = fmtShortDate(heatDayIso(h));
            return {
              label: `${heatName} (${dShort})`,
              question:
                lang === "ta"
                  ? `${dShort} அன்று ${heatName} எப்படி இருந்தது?`
                  : `Show ${fmtHeatLabel(heat.heat_no, heat.heat_id, "en")} on ${dShort}`,
            };
          }),
        ]
      : followUpsFor(lang, "heat_lookup");

  const prefixEn = isTodayDefault ? `Today's ${heatName} (${shortDay})` : `${heatName} (${shortDay})`;
  const prefixTa = isTodayDefault ? `இன்றைய ${heatName} (${shortDay})` : `${heatName} (${shortDay})`;

  return {
    id: nextId(),
    question,
    lang,
    classification,
    title:
      lang === "ta"
        ? `${prefixTa}: ${num(heat.hold_min)} நிமிட ஹோல்டிங் · ${num(heat.sec_kwh_per_t)} kWh/t`
        : `${prefixEn}: ${num(heat.hold_min)} min hold · ${num(heat.sec_kwh_per_t)} kWh/t`,
    summary:
      lang === "ta"
        ? `${prefixTa} (${heat.grade ?? "—"}) ${num(heat.hold_min)} நிமிடம் ஹோல்டிங்கில் இருந்தது; SEC ${num(heat.sec_kwh_per_t)} kWh/t (இலக்கு ${num(heat.target_sec_kwh_per_t)} kWh/t)${isLead ? `, கூடுதல் ஹோல்டிங் செலவு ${rs(lead.excess_rs, false)}` : ""}.${isTodayDefault && others.length > 0 ? " மற்ற தேதிகளைக் கீழே பார்க்கலாம்." : ""}`
        : `${prefixEn} (${heat.grade ?? "—"}) held for ${num(heat.hold_min)} min and used ${num(heat.sec_kwh_per_t)} kWh/t (target ${num(heat.target_sec_kwh_per_t)} kWh/t)${isLead ? `, costing ${rs(lead.excess_rs, false)} in extra holding energy` : ""}.${isTodayDefault && others.length > 0 ? " Earlier dates are linked below." : ""}`,
    bullets,
    metrics,
    provenances: ["simulated"],
    uncertainty:
      lang === "ta"
        ? "மாதிரி கோயம்புத்தூர் ஆலைத் தரவு; தளத்தில் உண்மையான மீட்டர் மற்றும் ஹீட் பதிவுடன் உறுதிப்படுத்த வேண்டும்."
        : "From the simulated Coimbatore foundry model; confirm against site meter traces and heat sheets.",
    dataStamp,
    evidenceLinks: links,
    suggestedFollowUps: followUps.slice(0, 3),
    missingEndpoints: [],
  };
}

function buildDeclineAnswer(
  question: string,
  lang: AdvisorLang,
  classification: ClassificationResult,
  sentence: string,
  dataStamp: string,
  links?: EvidenceLink[],
  followUps: AdvisorFollowUp[] = [],
): AdvisorAnswer {
  const offered = [...followUps, ...followUpsFor(lang, "unsupported", classification)];
  return {
    id: nextId(),
    question,
    lang,
    classification,
    title: lang === "ta" ? "இதற்கு என்னால் பதிலளிக்க முடியாது" : "I can't answer that",
    summary: sentence,
    bullets: [],
    metrics: [],
    provenances: ["assumption"],
    uncertainty: "",
    dataStamp,
    evidenceLinks: links ?? [],
    suggestedFollowUps: offered.filter((f, i) => offered.findIndex((x) => x.question === f.question) === i).slice(0, 3),
    missingEndpoints: [],
  };
}

const ENDPOINTS: Partial<Record<keyof PlantDataSnapshot, string>> = {
  health: "/api/health",
  plant: "/api/plant",
  overview: "/api/overview",
  heats: "/api/heats",
  actions: "/api/actions",
  schedule: "/api/schedule/tomorrow",
  mv: "/api/mv",
  impact: "/api/impact",
};

export function buildAdvisorAnswer(
  question: string,
  preferredLang: AdvisorLang,
  snapshot: PlantDataSnapshot,
  options: { autoDetectLang?: boolean; previous?: ClassificationResult | null } = {},
): AdvisorAnswer {
  const classification = classifyQuestion(question, preferredLang, options.previous);
  const lang: AdvisorLang = (options.autoDetectLang ?? true) ? classification.detectedLang : preferredLang;
  const dataStamp = formatDataStamp(snapshot, lang);

  // "Why did heat 7 wait 36 minutes?" is checked against the heat log before any reason is given.
  const heatWhy = classification.intent === "heat_lookup" && classification.ask === "why_hold";
  const direct = heatWhy ? null : directAnswer(classification, lang, snapshot);
  if (direct && "missing" in direct) {
    const slices = direct.missing.map((k) => snapshot[k]);
    return missingDataAnswer(
      question,
      lang,
      classification,
      direct.missing.map((k) => ENDPOINTS[k] ?? k),
      slices.some((x) => x?.isError),
      slices.find((x) => x?.errorMessage)?.errorMessage,
      [{ label: lang === "ta" ? "மேலோட்டம்" : "Open Overview", to: "/" }],
      dataStamp,
    );
  }
  if (direct && "noHeats" in direct) {
    const day = fmtShortDate(direct.noHeats);
    return buildDeclineAnswer(
      question,
      lang,
      { ...classification, intent: "unsupported", confidence: 0.2, guardReason: "heat_mismatch" },
      lang === "ta" ? `${day} அன்று எந்த ஹீட்டும் பதிவாகவில்லை.` : `No heats are recorded for ${day}.`,
      dataStamp,
      [{ label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Open Heats", to: "/heats" }],
    );
  }
  if (direct?.metrics) {
    return {
      id: nextId(),
      question,
      lang,
      classification,
      title: direct.title,
      summary: direct.summary,
      bullets: direct.bullets ?? [],
      metrics: direct.metrics,
      provenances: direct.provenances ?? ["simulated"],
      uncertainty: direct.uncertainty ?? "",
      dataStamp,
      evidenceLinks: direct.evidenceLinks ?? [],
      suggestedFollowUps: followUpsFor(lang, classification.intent, classification),
      missingEndpoints: [],
    };
  }

  const topic = topicAnswer(question, lang, classification, snapshot, dataStamp);
  if (topic.classification.intent === "unsupported" || topic.missingEndpoints.length) return topic;
  const meaning = classification.ask === "define" ? MEANINGS[classification.intent] : undefined;
  if (meaning) return { ...topic, summary: `${meaning[lang]} ${topic.summary}` };
  let first = direct;
  if (heatWhy) {
    const lead = snapshot.overview?.data?.lead_heat;
    const shown = topic.evidenceLinks[0]?.to ?? "";
    if (lead && shown.endsWith(encodeURIComponent(lead.heat_id))) {
      const reason = directAnswer(classification, lang, snapshot);
      first = reason && "title" in reason ? reason : null;
    } else {
      const cold = classification.entities?.heatNo === 1;
      const why =
        lang === "ta"
          ? cold ? "நாளின் முதல் ஹீட் குளிர்ந்த ஃபர்னஸில் தொடங்குவதால் அதிக மின்சாரம் எடுக்கும்." : "இந்த ஹீட்டுக்குக் காரணம் எதுவும் பதிவாகவில்லை."
          : cold ? "The first heat of the day starts in a cold furnace, so it uses more energy." : "The log gives no cause for this heat.";
      return { ...topic, summary: `${why} ${topic.summary}` };
    }
  }
  if (!first) return topic;
  // The first sentence answers the question; the topic report supplies the evidence under it.
  return {
    ...topic,
    title: first.title,
    summary: first.summary,
    bullets: first.bullets ?? topic.bullets,
    provenances: first.provenances ?? topic.provenances,
    uncertainty: first.uncertainty ?? topic.uncertainty,
    evidenceLinks: first.evidenceLinks ?? topic.evidenceLinks,
  };
}

/** The full report for one topic. */
function topicAnswer(
  question: string,
  lang: AdvisorLang,
  classification: ClassificationResult,
  snapshot: PlantDataSnapshot,
  dataStamp: string,
): AdvisorAnswer {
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
            ? `தொடக்க நேர சோதனை${delayLabelTa} → Factory Lab`
            : `Test start-time delay${delayLabelEn} in Factory Lab`,
        summary:
          lang === "ta"
            ? `ஃபர்னஸ் தொடக்கத்தைத் தாமதப்படுத்தினால்${delayLabelTa} என்ன ஆகும் என்பதைப் பழைய ஹீட் செலவால் கணிக்க முடியாது. Factory Lab பக்கத்தில் உங்கள் நேரத்தை நேரடியாகச் சோதித்துப் பாருங்கள்.`
            : `Past holding costs cannot answer a start-time delay scenario${delayLabelEn}. Run the timing comparison directly in Factory Lab to weigh waiting before power-on against holding losses and tariff bands.`,
        bullets:
          lang === "ta"
            ? [
                "Factory Lab-இல் தொடக்கத் தாமதம், மோல்டு தயார்நிலை மற்றும் பீக்/சாதாரண கட்டண மாற்றங்களை ஒப்பிடலாம்.",
              ]
            : [
                "Factory Lab tests delaying furnace power-on when moulds are late against terminal holding energy.",
              ],
        metrics: [],
        provenances: ["modelled"],
        uncertainty:
          lang === "ta"
            ? "Factory Lab முடிவுகள் மாதிரி கணக்கீடுகள்; தளத்தின் மோல்டு வரிசை மற்றும் வெப்பநிலை வரம்புகளுடன் சரிபார்க்கவும்."
            : "Factory Lab runs a modelled check; confirm mould-line readiness and shop-floor constraints.",
        dataStamp,
        evidenceLinks: [
          {
            label: lang === "ta" ? "Factory Lab திற" : "Open Factory Lab",
            to: "/lab",
          },
          {
            label: lang === "ta" ? "நாளைய திட்டம்" : "Next-day Scheduler",
            to: "/scheduler",
          },
        ],
        suggestedFollowUps: followUpsFor(lang, "lab_what_if"),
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
          [{ label: lang === "ta" ? "ஹீட்கள்" : "Open Heats", to: "/heats" }],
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
        guardReason: reason,
      });

      const windowRange =
        availableDays.length > 0
          ? `${fmtShortDate(availableDays[0])} to ${fmtShortDate(availableDays[availableDays.length - 1])}`
          : "the loaded days";

      // 1. Explicit full heat ID (e.g. 20261128-02)
      if (entities?.heatId) {
        const exact = allHeats.find((h) => h.heat_id === entities.heatId);
        if (exact) {
          const exactLabel = fmtHeatLabel(exact.heat_no, exact.heat_id, lang);
          const exactDay = fmtShortDate(heatDayIso(exact));
          if (
            entities.claimedHoldMin != null &&
            (exact.hold_min == null || Math.abs(exact.hold_min - entities.claimedHoldMin) > 3)
          ) {
            const actualHold =
              lead && lead.hold_min != null && Math.abs(lead.hold_min - entities.claimedHoldMin) <= 3
                ? { heat_id: lead.heat_id, heat_no: lead.heat_no, hold_min: lead.hold_min, day: leadHeatDayIso(lead) }
                : (() => {
                    const found = allHeats.find(
                      (h) => h.hold_min != null && Math.abs(h.hold_min - entities.claimedHoldMin!) <= 3,
                    );
                    return found
                      ? { heat_id: found.heat_id, heat_no: found.heat_no, hold_min: found.hold_min, day: heatDayIso(found) }
                      : null;
                  })();
            const actualLabel = actualHold ? fmtHeatLabel(actualHold.heat_no, actualHold.heat_id, lang) : "";
            const actualDay = actualHold ? fmtShortDate(actualHold.day) : "";
            const links: EvidenceLink[] = [];
            if (actualHold && actualHold.heat_id !== exact.heat_id) {
              links.push({
                label:
                  lang === "ta"
                    ? `${actualLabel} (${actualDay}, ${num(actualHold.hold_min)} நிமிடம்)`
                    : `Open ${actualLabel} (${actualDay}, ${num(actualHold.hold_min)} min hold)`,
                to: `/heats?heat=${encodeURIComponent(actualHold.heat_id)}`,
              });
            }
            links.push({
              label: lang === "ta" ? `${exactLabel} (${exactDay}) தடம்` : `Open ${exactLabel} (${exactDay}) trace`,
              to: `/heats?heat=${encodeURIComponent(exact.heat_id)}`,
            });
            links.push({ label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Choose date in Heats", to: "/heats" });

            const sentence =
              lang === "ta"
                ? `${exactLabel} (${exactDay}) ${num(entities.claimedHoldMin)} நிமிடம் அல்ல, ${num(exact.hold_min)} நிமிடம் மட்டுமே ஹோல்டிங்கில் இருந்தது${actualHold ? ` — ${num(actualHold.hold_min)} நிமிட ஹோல்டிங் ${actualLabel} (${actualDay})-க்கு உரியது` : ""}.`
                : `${exactLabel} (${exactDay}) held for ${num(exact.hold_min)} minutes, not ${num(entities.claimedHoldMin)} minutes${actualHold ? ` — the ${num(actualHold.hold_min)}-minute hold was ${actualLabel} (${actualDay})` : ""}.`;

            return buildDeclineAnswer(
              question,
              lang,
              mismatchCls("heat_mismatch", 0.25),
              sentence,
              dataStamp,
              links,
            );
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
        const reqLabel = fmtHeatLabel(entities.heatNo, entities.heatId, lang);
        const reqDate = entities.isoDate ? fmtShortDate(entities.isoDate) : "";
        const sentence =
          lang === "ta"
            ? `${reqLabel}${reqDate ? ` (${reqDate})` : ""} இந்த ஆலைப் பதிவில் (${windowRange}) இல்லை, அதனால் வேறு ஹீட்டை மாற்றிச் சொல்லவில்லை.`
            : `${reqLabel}${reqDate ? ` on ${reqDate}` : ""} is not in this plant's records (${windowRange}), so I won't substitute another heat.`;
        return buildDeclineAnswer(
          question,
          lang,
          mismatchCls("heat_mismatch", 0.2),
          sentence,
          dataStamp,
          [
            ...(lead
              ? [
                  {
                    label:
                      lang === "ta"
                        ? `இன்றைய ${fmtHeatLabel(lead.heat_no, lead.heat_id, lang)}`
                        : `Open today's ${fmtHeatLabel(lead.heat_no, lead.heat_id, lang)}`,
                    to: `/heats?heat=${encodeURIComponent(lead.heat_id)}`,
                  },
                ]
              : []),
            { label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Browse all heats", to: "/heats" },
          ],
        );
      }

      // 2. Explicit heat number (e.g. "heat 2", "heat 7", "Why did heat 7 hold for 36 minutes?")
      if (entities?.heatNo != null) {
        const reqNo = entities.heatNo;
        const reqLabel = fmtHeatLabel(reqNo, null, lang);
        const allForNo = allHeats
          .filter((h) => h.heat_no === reqNo)
          .sort((a, b) => heatDayIso(b).localeCompare(heatDayIso(a)));
        const candidates = targetDate
          ? allForNo.filter((h) => heatDayIso(h) === targetDate)
          : allForNo;

        // 2a. Question asserts a specific hold duration (A14 guard: e.g. "Why did heat 7 hold for 36 minutes?")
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
              { isDefaultToday: !targetDate && heatDayIso(holdMatches[0]) === todayIso, otherDateHeats: allForNo },
            );
          }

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

          const actualLabel = actualHold ? fmtHeatLabel(actualHold.heat_no, actualHold.heat_id, lang) : "";
          const actualDay = actualHold ? fmtShortDate(actualHold.day) : "";
          const links: EvidenceLink[] = [];
          if (actualHold) {
            links.push({
              label:
                lang === "ta"
                  ? `${actualLabel} (${actualDay}) தடம்`
                  : `Open ${actualLabel} (${actualDay}) trace`,
              to: `/heats?heat=${encodeURIComponent(actualHold.heat_id)}`,
            });
          }
          if (candidates.length === 1) {
            links.push({
              label:
                lang === "ta"
                  ? `${reqLabel} (${fmtShortDate(heatDayIso(candidates[0]))}) தடம்`
                  : `Open ${reqLabel} (${fmtShortDate(heatDayIso(candidates[0]))}) trace`,
              to: `/heats?heat=${encodeURIComponent(candidates[0].heat_id)}`,
            });
          }
          links.push({
            label: lang === "ta" ? "தேதியைத் தேர்ந்தெடுக்க ஹீட்கள்" : "Choose a date in Heats",
            to: "/heats",
          });

          const sentence =
            lang === "ta"
              ? actualHold && actualHold.heat_no !== reqNo
                ? `${reqLabel} ${num(claimed)} நிமிடம் ஹோல்டிங்கில் இல்லை — ${num(actualHold.hold_min)} நிமிட ஹோல்டிங் ${actualLabel} (${actualDay})-க்கு உரியது, அல்லது ${reqLabel}-க்கு கீழே தேதியைத் தேர்ந்தெடுக்கவும்.`
                : `${reqLabel}${targetDate ? ` (${fmtShortDate(targetDate)})` : ""} ${num(claimed)} நிமிடம் ஹோல்டிங்கில் இருந்த பதிவு இல்லை; சரியான தேதியை ஹீட்கள் பக்கத்தில் பார்க்கவும்.`
              : actualHold && actualHold.heat_no !== reqNo
                ? `${reqLabel} did not hold for ${num(claimed)} minutes — the ${num(actualHold.hold_min)}-minute hold was ${actualLabel} (${actualDay}), or pick a date on the Heats page to check ${reqLabel}.`
                : `${reqLabel}${targetDate ? ` on ${fmtShortDate(targetDate)}` : ""} did not hold for ${num(claimed)} minutes, so pick a date on the Heats page to inspect it.`;

          const followUps: AdvisorFollowUp[] = [
            ...(actualHold
              ? [
                  {
                    label: `${actualLabel} (${actualDay})`,
                    question:
                      lang === "ta"
                        ? `${actualDay} அன்று ${actualLabel} எப்படி இருந்தது?`
                        : `Show ${fmtHeatLabel(actualHold.heat_no, actualHold.heat_id, "en")} on ${actualDay}`,
                  },
                ]
              : []),
            ...followUpsFor(lang, "unsupported").slice(0, 2),
          ];

          return buildDeclineAnswer(
            question,
            lang,
            mismatchCls("heat_mismatch", 0.25),
            sentence,
            dataStamp,
            links,
            followUps,
          );
        }

        // 2b. Zero matching heats for heatNo (+ optional date)
        if (candidates.length === 0) {
          const maxNo = allHeats.reduce((m, h) => Math.max(m, h.heat_no ?? 0), 0);
          const dateNote = targetDate ? ` (${fmtShortDate(targetDate)})` : "";
          const sentence =
            lang === "ta"
              ? `${reqLabel}${dateNote} இந்தப் பதிவில் (${windowRange}, ஹீட் 1–${num(maxNo)}) இல்லை, அதனால் வேறு ஹீட்டைக் காட்டவில்லை.`
              : `${reqLabel}${targetDate ? ` on ${fmtShortDate(targetDate)}` : ""} is not in this plant's records (${windowRange}, heats 1–${num(maxNo)}), so I won't substitute another heat.`;
          return buildDeclineAnswer(
            question,
            lang,
            mismatchCls("heat_mismatch", 0.2),
            sentence,
            dataStamp,
            [
              ...(lead
                ? [
                    {
                      label:
                        lang === "ta"
                          ? `இன்றைய ${fmtHeatLabel(lead.heat_no, lead.heat_id, lang)}`
                          : `Open today's ${fmtHeatLabel(lead.heat_no, lead.heat_id, lang)}`,
                      to: `/heats?heat=${encodeURIComponent(lead.heat_id)}`,
                    },
                  ]
                : []),
              { label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Browse all heats", to: "/heats" },
            ],
          );
        }

        // 2c. Explicit date or single candidate -> answer about that heat
        if (candidates.length === 1) {
          return buildSpecificHeatAnswer(
            question,
            lang,
            { ...classification, confidence: 0.92 },
            candidates[0],
            lead,
            dataStamp,
            { isDefaultToday: !targetDate && heatDayIso(candidates[0]) === todayIso, otherDateHeats: allForNo },
          );
        }

        // 2d. Bare heat number (no date): answer for TODAY's Heat N if today has it, say so, and offer other dates!
        const todayMatch = candidates.find((h) => heatDayIso(h) === todayIso);
        if (todayMatch) {
          return buildSpecificHeatAnswer(
            question,
            lang,
            { ...classification, confidence: 0.9 },
            todayMatch,
            lead,
            dataStamp,
            { isDefaultToday: true, otherDateHeats: candidates },
          );
        }

        // Today has no Heat N -> ask which date and offer available dates as buttons
        const datesShown = candidates.slice(0, 4).map((h) => fmtShortDate(heatDayIso(h))).join(", ");
        const latest = candidates[0];
        const sentence =
          lang === "ta"
            ? `இன்று (${fmtShortDate(todayIso)}) ${reqLabel} பதிவாகவில்லை; மற்ற தேதிகளில் உள்ளது (${datesShown}), எந்தத் தேதி வேண்டும் என்பதைத் தேர்ந்தெடுக்கவும்.`
            : `Today (${fmtShortDate(todayIso)}) has no ${reqLabel}, so pick one of the earlier dates below (${datesShown}).`;
        return buildDeclineAnswer(
          question,
          lang,
          mismatchCls("ambiguous", 0.3),
          sentence,
          dataStamp,
          [
            {
              label: `${reqLabel} (${fmtShortDate(heatDayIso(latest))})`,
              to: `/heats?heat=${encodeURIComponent(latest.heat_id)}`,
            },
            { label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Browse all heats", to: "/heats" },
          ],
          candidates.slice(0, 3).map((h) => {
            const dShort = fmtShortDate(heatDayIso(h));
            return {
              label: `${reqLabel} (${dShort})`,
              question:
                lang === "ta"
                  ? `${dShort} அன்று ${reqLabel} எப்படி இருந்தது?`
                  : `Show ${fmtHeatLabel(reqNo, null, "en")} on ${dShort}`,
            };
          }),
        );
      }

      // 3. Date-only query (e.g. "how did yesterday go", "Show heats on 2026-11-27", "27 Nov அன்று ஹீட்கள்")
      if (targetDate) {
        const shortDay = fmtShortDate(targetDate);
        const dayHeats = allHeats.filter((h) => heatDayIso(h) === targetDate);
        if (dayHeats.length === 0) {
          const sentence =
            lang === "ta"
              ? `${shortDay} அன்று இந்த ஆலைப் பதிவில் (${windowRange}) ஹீட் தரவு இல்லை.`
              : `No heats are recorded for ${shortDay} in this plant's records (${windowRange}).`;
          return buildDeclineAnswer(
            question,
            lang,
            mismatchCls("heat_mismatch", 0.2),
            sentence,
            dataStamp,
            [{ label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Open Heats", to: "/heats" }],
          );
        }
        const flagged = dayHeats.filter((h) => Boolean(h.flag));
        const longestHold = [...dayHeats].sort(
          (a, b) => (b.hold_min ?? -1) - (a.hold_min ?? -1),
        )[0];
        const longestLabel = fmtHeatLabel(longestHold.heat_no, longestHold.heat_id, lang);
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
              ? `${shortDay}: ${num(dayHeats.length)} ஹீட்கள் (${num(flagged.length)} எச்சரிக்கை)`
              : `${shortDay}: ${num(dayHeats.length)} heats (${num(flagged.length)} flagged)`,
          summary:
            lang === "ta"
              ? `${shortDay} அன்று ${num(dayHeats.length)} ஹீட்கள் ஓடின (${num(flagged.length)} எச்சரிக்கை), சராசரி SEC ${num(avgSec, 1)} kWh/t. மிக நீண்ட ஹோல்டிங் ${longestLabel} (${num(longestHold.hold_min)} நிமிடம்).`
              : `On ${shortDay}, the furnace ran ${num(dayHeats.length)} heats (${num(flagged.length)} flagged) at an average ${num(avgSec, 1)} kWh/t. The longest hold was ${longestLabel} at ${num(longestHold.hold_min)} min.`,
          bullets: dayHeats.slice(0, 5).map((h) => {
            const hl = fmtHeatLabel(h.heat_no, h.heat_id, lang);
            return lang === "ta"
              ? `${hl} (${h.grade ?? "—"}): ஹோல்டிங் ${num(h.hold_min)} நிமிடம், SEC ${num(h.sec_kwh_per_t)} kWh/t${h.flag ? ` · ${humanise(h.flag)}` : ""}.`
              : `${hl} (${h.grade ?? "—"}): ${num(h.hold_min)} min hold, ${num(h.sec_kwh_per_t)} kWh/t${h.flag ? ` · ${humanise(h.flag)}` : ""}.`;
          }),
          metrics: [
            {
              label: lang === "ta" ? "மொத்த ஹீட்கள்" : "Heats run",
              value: `${num(dayHeats.length)} (${num(flagged.length)} flagged)`,
              provenance: "simulated",
            },
            {
              label: lang === "ta" ? "சராசரி SEC" : "Average SEC",
              value: `${num(avgSec, 1)} kWh/t`,
              provenance: "simulated",
            },
            {
              label: lang === "ta" ? "மிக நீண்ட ஹோல்டிங்" : "Longest hold",
              value: `${longestLabel} (${num(longestHold.hold_min)} min)`,
              provenance: "simulated",
            },
          ],
          provenances: ["simulated"],
          uncertainty:
            lang === "ta"
              ? "மாதிரி கோயம்புத்தூர் ஆலைத் தரவு (simulated)."
              : "From the simulated Coimbatore foundry heat log for that day.",
          dataStamp,
          evidenceLinks: [
            {
              label:
                lang === "ta"
                  ? `${longestLabel} (${shortDay}) தடம்`
                  : `Inspect ${longestLabel} (${shortDay})`,
              to: `/heats?heat=${encodeURIComponent(longestHold.heat_id)}`,
            },
            { label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Open Heats", to: "/heats" },
          ],
          suggestedFollowUps: followUpsFor(lang, "heat_lookup"),
          missingEndpoints: [],
        };
      }

      return buildDeclineAnswer(
        question,
        lang,
        mismatchCls("ambiguous", 0.2),
        lang === "ta"
          ? "எந்த ஹீட் அல்லது தேதி வேண்டும் என்பதைக் குறிப்பிடுங்கள் (உதாரணம்: 27 Nov அன்று ஹீட் 7)."
          : "Tell me a heat number or date (for example, \"Heat 7 on 27 Nov\") and I'll look it up.",
        dataStamp,
        [{ label: lang === "ta" ? "அனைத்து ஹீட்கள்" : "Open Heats", to: "/heats" }],
      );
    }

    case "bill_drivers": {
      const act = snapshot.actions?.data;
      const ov = snapshot.overview?.data;
      const plant = snapshot.plant?.data;
      const list = act?.actions ?? ov?.actions ?? [];
      const totals = act?.totals ?? ov?.action_totals;
      if (!plant && !totals) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/actions", "/api/plant"],
          Boolean(snapshot.actions?.isError && snapshot.plant?.isError),
          snapshot.actions?.errorMessage ?? snapshot.plant?.errorMessage,
          [{ label: lang === "ta" ? "செயல்கள்" : "Open Actions", to: "/actions" }],
          dataStamp,
        );
      }

      const openOpps = list
        .filter(
          (f) =>
            (f.status === "open" || f.status === "assigned") &&
            f.kind !== "risk" &&
            f.kind !== "question" &&
            f.rs_per_month > 0,
        )
        .sort((a, b) => b.rs_per_month - a.rs_per_month);
      const riskFinding = list.find((f) => f.kind === "risk");
      const questionFindings = list.filter(
        (f) => (f.status === "open" || f.status === "assigned") && f.kind === "question",
      );
      const byMachine = new Map<string, number>();
      for (const f of openOpps) byMachine.set(f.channel, (byMachine.get(f.channel) ?? 0) + f.rs_per_month);
      const topMachines = [...byMachine].sort((a, b) => b[1] - a[1]).slice(0, 2);
      const peakKpi = ov?.kpis.find((k) => k.id === "peak_share");
      const t = plant?.tariff;

      const topCauseNamesEn = topMachines
        .map(([ch, sum]) => `the ${channelDisplayName(ch, snapshot.plant, snapshot.overview, "en").toLowerCase()} (${rs(sum, false)} a month)`)
        .join(" and ");
      const topCauseNamesTa = topMachines
        .map(([ch, sum]) => `${channelDisplayName(ch, snapshot.plant, snapshot.overview, "ta")} (மாதம் ${rs(sum, false)})`)
        .join(", ");

      const metrics: AdvisorMetric[] = [];
      if (totals) {
        metrics.push({
          label: lang === "ta" ? "கண்டறியப்பட்ட மாதாந்திர வீண்" : "Fixable waste found",
          value: `${rs(totals.open_rs_per_month, false)}/month`,
          provenance: act?.provenance ?? "simulated",
        });
      }
      if (riskFinding) {
        metrics.push({
          label: lang === "ta" ? "டிமாண்ட் உச்ச ஆபத்து (தனி)" : "Demand-charge risk (separate)",
          value: `${rs(riskFinding.rs_per_month, false)}/month`,
          provenance: riskFinding.provenance,
        });
      }
      if (peakKpi) {
        metrics.push({
          label: lang === "ta" ? "பீக் நேர மின்சாரப் பங்கு" : "Peak-hour energy share",
          value: `${peakKpi.display}${peakKpi.unit} (+25% rate)`,
          provenance: peakKpi.provenance,
        });
      }
      if (t) {
        metrics.push({
          label: lang === "ta" ? "அடிப்படை கட்டணம் & டிமாண்ட்" : "Tariff rate & demand",
          value: `${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit} · ${rs(t.demand_rs_per_kva_month, false)}/kVA`,
          provenance: t.provenance,
        });
      }

      const bullets: string[] = [];
      for (const f of openOpps.slice(0, 3)) {
        bullets.push(
          lang === "ta"
            ? `${channelDisplayName(f.channel, snapshot.plant, snapshot.overview, "ta")}: ${cleanProse(f.title, lang)} — சுமார் ${rs(f.rs_per_month, false)}/மாதம்.`
            : `${channelDisplayName(f.channel, snapshot.plant, snapshot.overview, "en")}: ${cleanProse(f.title, lang)} — about ${rs(f.rs_per_month, false)}/month.`,
        );
      }
      if (riskFinding) {
        bullets.push(
          lang === "ta"
            ? `டிமாண்ட் ஆபத்து (சேமிப்பில் சேர்க்கப்படாது): ${cleanProse(riskFinding.title, lang)} — மீண்டும் நடந்தால் ${rs(riskFinding.rs_per_month, false)}/மாதம்.`
            : `Demand-charge risk (kept separate from savings): ${cleanProse(riskFinding.title, lang)} — ${rs(riskFinding.rs_per_month, false)}/month if repeated.`,
        );
      }
      for (const qf of questionFindings.slice(0, 2)) {
        const qAmt = qf.to_confirm_rs && qf.to_confirm_rs > 0 ? qf.to_confirm_rs : null;
        bullets.push(
          lang === "ta"
            ? `உறுதிப்படுத்த வேண்டிய கேள்வி (எந்த மொத்தத்திலும் சேர்க்கப்படாது): ${cleanProse(qf.title, lang)}${qAmt ? ` — சுமார் ${rs(qAmt, false)} ஆலையில் உறுதிப்படுத்த வேண்டும்` : ""}.`
            : `Question to confirm (not added to any total): ${cleanProse(qf.title, lang)}${qAmt ? ` — about ${rs(qAmt, false)} to confirm with the plant` : ""}.`,
        );
      }
      if (t) {
        const peakBands = t.bands
          .filter((b) => b.band === "peak")
          .map((b) => `${String(b.start_hour).padStart(2, "0")}:00–${String(b.end_hour).padStart(2, "0")}:00`)
          .join(" & ");
        bullets.push(
          lang === "ta"
            ? `டாரிஃப் தாக்கம்: பீக் நேரங்களில் (${peakBands}) யூனிட்டுக்கு +25% கூடுதல் கட்டணம்${peakKpi ? ` (${peakKpi.display}% மின்சாரம் பீக் நேரத்தில்)` : ""}, டிமாண்ட் கட்டணம் ${rs(t.demand_rs_per_kva_month, false)}/kVA (90% தளம் ${num(t.demand_floor_kva)} kVA).`
            : `Tariff pressure: ${peakKpi ? `${peakKpi.display}% of power runs in ` : ""}peak hours (${peakBands}, +25% above ${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}), plus ${rs(t.demand_rs_per_kva_month, false)}/kVA demand charge with a ${num(t.demand_floor_kva)} kVA floor.`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `மின் கட்டணம் உயர முக்கிய காரணங்கள்: ${rs(totals?.open_rs_per_month, false)}/மாதம் வீண்${riskFinding ? ` + ${rs(riskFinding.rs_per_month, false)} டிமாண்ட் ஆபத்து` : ""}`
            : `Biggest bill drivers: ${rs(totals?.open_rs_per_month, false)}/month fixable waste${riskFinding ? ` + ${rs(riskFinding.rs_per_month, false)} demand risk` : ""}`,
        summary:
          lang === "ta"
            ? `உங்கள் மின் கட்டணத்தில் மாதம் சுமார் ${rs(totals?.open_rs_per_month, false)} தவிர்க்கக்கூடிய வீண்${topCauseNamesTa ? `; அதிகம் ${topCauseNamesTa}` : ""}. அதோடு ${peakKpi ? `${peakKpi.display}% மின்சாரம் +25% பீக் நேரத்தில் ஓடுவதும்` : "பீக் நேரக் கட்டணமும்"}${riskFinding ? `, ${rs(riskFinding.rs_per_month, false)}/மாதம் டிமாண்ட் ஆபத்தும் (தனி)` : ""} பில்லை உயர்த்துகின்றன.`
            : `About ${rs(totals?.open_rs_per_month, false)} a month of your bill is waste you can fix${topCauseNamesEn ? `, most of it in ${topCauseNamesEn}` : ""}. ${peakKpi ? `Also, ${peakKpi.display}% of your power is used in peak hours, when each unit costs ${pct((t?.bands.find((b) => b.band === "peak")?.multiplier ?? 1) - 1, 0)} more.` : "Power used in peak hours also costs more."}${riskFinding ? ` Separately, repeating today's demand peak would add ${rs(riskFinding.rs_per_month, false)} a month.` : ""}`,
        bullets,
        metrics,
        provenances: uniqueProvenances([act?.provenance, t?.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி ஆலைத் தரவு மற்றும் அமைக்கப்பட்ட TNERC கட்டண மதிப்பீடுகள்; உங்கள் உண்மையான மின் கட்டண ரசீதுடன் ஒப்பிட்டு உறுதிப்படுத்தவும்."
            : "Based on the simulated plant readings and configured TNERC tariff rates; confirm against your own monthly utility bill.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "வேலைப் பட்டியல் (Actions)" : "Open Actions", to: "/actions#action-inbox" },
          { label: lang === "ta" ? "மேலோட்ட சுமை & பீக் நேரங்கள்" : "Overview load & peak hours", to: "/#overview-load" },
          { label: lang === "ta" ? "நாளைய திட்டம்" : "Shift heats out of peak", to: "/scheduler#schedule-controls" },
        ],
        suggestedFollowUps: followUpsFor(lang, "bill_drivers"),
        missingEndpoints: [],
      };
    }

    case "demand_charge": {
      const act = snapshot.actions?.data;
      const ov = snapshot.overview?.data;
      const plant = snapshot.plant?.data;
      const list = act?.actions ?? ov?.actions ?? [];
      const risk = list.find((f) => f.kind === "risk");
      if (!plant && !risk) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/actions", "/api/plant"],
          Boolean(snapshot.actions?.isError && snapshot.plant?.isError),
          snapshot.actions?.errorMessage ?? snapshot.plant?.errorMessage,
          [{ label: lang === "ta" ? "செயல்கள்" : "Open Actions", to: "/actions" }],
          dataStamp,
        );
      }

      const t = plant?.tariff;
      const maxKva = typeof risk?.params?.max_kva === "number" ? risk.params.max_kva : null;
      const cdKva = plant?.contract_demand_kva ?? null;
      const floorKva = t?.demand_floor_kva ?? null;
      const crossedCd = maxKva != null && cdKva != null && maxKva > cdKva;

      const metrics: AdvisorMetric[] = [];
      if (risk) {
        metrics.push({
          label: lang === "ta" ? "டிமாண்ட் கட்டண ஆபத்து (தனி)" : "Demand-charge risk (separate)",
          value: `${rs(risk.rs_per_month, false)}/month if repeated`,
          provenance: risk.provenance,
        });
      }
      if (maxKva != null) {
        metrics.push({
          label: lang === "ta" ? "இன்றைய 15-நிமிட உச்சம்" : "Today's 15-min peak",
          value: `${num(maxKva, 0)} kVA`,
          provenance: "simulated",
        });
      }
      if (cdKva != null && floorKva != null) {
        metrics.push({
          label: lang === "ta" ? "கான்ட்ராக்ட் & 90% தளம்" : "Contract demand & 90% floor",
          value: `${num(cdKva)} kVA · floor ${num(floorKva)} kVA`,
          provenance: t?.provenance ?? "assumption",
        });
      }

      const bullets: string[] = [];
      if (risk) {
        bullets.push(
          lang === "ta"
            ? `காரணம்: ${cleanProse(risk.title, lang)} — ${cleanProse(risk.body, lang)}`
            : `What happened: ${cleanProse(risk.title, lang)} — ${cleanProse(risk.body, lang)}`,
        );
      }
      if (t) {
        bullets.push(
          lang === "ta"
            ? `டிமாண்ட் கட்டணம் ${rs(t.demand_rs_per_kva_month, false)}/kVA·மாதம்; பில்லிங் தளம் ${num(floorKva)} kVA (${pct(t.demand_floor_share, 0)}). இது சேமிப்பில் கூட்டப்படாமல் தனி ஆபத்தாகவே காட்டப்படும்.`
            : `Demand charge is ${rs(t.demand_rs_per_kva_month, false)}/kVA·month with a ${num(floorKva)} kVA billing floor (${pct(t.demand_floor_share, 0)} of ${num(cdKva)} kVA). Demand risk is kept separate and never added to savings.`,
        );
      }

      const links: EvidenceLink[] = [];
      if (risk) {
        links.push({
          label: lang === "ta" ? "டிமாண்ட் ஆபத்து விவரம்" : "Inspect demand risk",
          to: `/actions?finding=${encodeURIComponent(risk.id)}`,
        });
      }
      links.push({ label: lang === "ta" ? "மேலோட்ட சுமை" : "Overview load", to: "/#overview-load" });

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? risk
              ? `டிமாண்ட் கட்டண ஆபத்து: ${rs(risk.rs_per_month, false)}/மாதம் (${maxKva != null ? `${num(maxKva, 0)} kVA உச்சம்` : "தனி ஆபத்து"})`
              : `கான்ட்ராக்ட் டிமாண்ட்: ${num(cdKva)} kVA (தளம் ${num(floorKva)} kVA)`
            : risk
              ? `Demand-charge risk: ${rs(risk.rs_per_month, false)}/month (${maxKva != null ? `${num(maxKva, 0)} kVA peak` : "kept separate"})`
              : `Contract demand: ${num(cdKva)} kVA (floor ${num(floorKva)} kVA)`,
        summary:
          lang === "ta"
            ? risk && maxKva != null && cdKva != null
              ? `${crossedCd ? `ஆம், தாண்டிவிட்டது: இன்றைய உச்ச 15 நிமிடம் ${num(maxKva, 0)} kVA; கான்ட்ராக்ட் ${num(cdKva)} kVA.` : `இல்லை, தாண்டவில்லை: இன்றைய உச்ச 15 நிமிடம் ${num(maxKva, 0)} kVA; கான்ட்ராக்ட் ${num(cdKva)} kVA.`}${floorKva != null && maxKva > floorKva ? ` ஆனால் குறைந்தபட்சக் கட்டண அளவான ${num(floorKva)} kVA-ஐத் தாண்டியதால், இது மீண்டும் நடந்தால் மாதம் ${rs(risk.rs_per_month, false)} கூடும்.` : ""} மணல் ஆலையையும் ஃபர்னஸையும் சில நிமிட இடைவெளியில் தொடங்குங்கள்.`
              : `கான்ட்ராக்ட் டிமாண்ட் ${num(cdKva)} kVA, 90% பில்லிங் தளம் ${num(floorKva)} kVA (${rs(t?.demand_rs_per_kva_month, false)}/kVA·மாதம்).`
            : risk && maxKva != null && cdKva != null
              ? `${crossedCd ? `Yes, you crossed it: today's highest 15 minutes was ${num(maxKva, 0)} kVA against a contract of ${num(cdKva)} kVA.` : `No, you stayed within it: today's highest 15 minutes was ${num(maxKva, 0)} kVA, below the ${num(cdKva)} kVA contract.`}${floorKva != null && maxKva > floorKva ? ` It was above the ${num(floorKva)} kVA minimum you are billed for, so repeating it would add ${rs(risk.rs_per_month, false)} a month.` : ""} Start the sand plant and the furnace a few minutes apart.`
              : `Contract demand is ${num(cdKva)} kVA with a ${num(floorKva)} kVA billing floor at ${rs(t?.demand_rs_per_kva_month, false)}/kVA·month.`,
        bullets,
        metrics,
        provenances: uniqueProvenances([risk?.provenance, t?.provenance]),
        uncertainty:
          lang === "ta"
            ? "டிமாண்ட் உச்ச ஆபத்து என்பது ஒரு மாதத்தின் மிக உயர்ந்த 15-நிமிட பதிவைப் பொறுத்தது; இது உறுதியான சேமிப்பு அல்ல."
            : "Demand-charge risk depends on the single highest 15-minute block in the billing month and is never counted as savings.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: followUpsFor(lang, "demand_charge"),
        missingEndpoints: [],
      };
    }

    case "machine_ranking": {
      const act = snapshot.actions?.data;
      const ov = snapshot.overview?.data;
      const list = act?.actions ?? ov?.actions ?? [];
      const healthList = ov?.machine_health ?? [];
      if (list.length === 0 && healthList.length === 0) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/actions", "/api/overview"],
          Boolean(snapshot.actions?.isError && snapshot.overview?.isError),
          snapshot.actions?.errorMessage ?? snapshot.overview?.errorMessage,
          [{ label: lang === "ta" ? "செயல்கள்" : "Open Actions", to: "/actions" }],
          dataStamp,
        );
      }

      const byChannel = new Map<string, { channel: string; rsMonth: number; kwhMonth: number; titles: string[] }>();
      for (const f of list) {
        if (f.kind === "risk" || f.kind === "question" || f.rs_per_month <= 0) continue;
        const prev = byChannel.get(f.channel) ?? { channel: f.channel, rsMonth: 0, kwhMonth: 0, titles: [] };
        prev.rsMonth += f.rs_per_month;
        prev.kwhMonth += f.kwh_per_month ?? 0;
        prev.titles.push(cleanProse(f.title, lang));
        byChannel.set(f.channel, prev);
      }
      const ranked = [...byChannel.values()].sort((a, b) => b.rsMonth - a.rsMonth);
      const warnOnly = healthList.filter((m) => m.status !== "ok" && !byChannel.has(m.channel));
      const risk = list.find((f) => f.kind === "risk");
      const openQuestions = list.filter(
        (f) => (f.status === "open" || f.status === "assigned") && f.kind === "question",
      );

      const top = ranked[0];
      const second = ranked[1];
      const topName = top ? channelDisplayName(top.channel, snapshot.plant, snapshot.overview, lang) : "";
      const secondName = second ? channelDisplayName(second.channel, snapshot.plant, snapshot.overview, lang) : "";

      const metrics: AdvisorMetric[] = ranked.slice(0, 3).map((r, i) => ({
        label: `#${i + 1} ${channelDisplayName(r.channel, snapshot.plant, snapshot.overview, lang)}`,
        value: `${rs(r.rsMonth, false)}/month (${num(r.kwhMonth)} kWh)`,
        provenance: act?.provenance ?? "simulated",
      }));
      if (warnOnly[0] && metrics.length < 4) {
        metrics.push({
          label: channelDisplayName(warnOnly[0].channel, snapshot.plant, snapshot.overview, lang),
          value: lang === "ta" ? "எச்சரிக்கை (ஆய்வு தேவை)" : "Warning (check equipment)",
          provenance: "simulated",
        });
      }

      const bullets: string[] = ranked.map((r, idx) => {
        const name = channelDisplayName(r.channel, snapshot.plant, snapshot.overview, lang);
        return lang === "ta"
          ? `${idx + 1}. ${name}: ${rs(r.rsMonth, false)}/மாதம் (${num(r.kwhMonth)} kWh/மாதம்) — ${r.titles[0]}.`
          : `${idx + 1}. ${name}: ${rs(r.rsMonth, false)}/month (${num(r.kwhMonth)} kWh/month) — ${r.titles[0]}.`;
      });
      for (const w of warnOnly) {
        bullets.push(
          lang === "ta"
            ? `${channelDisplayName(w.channel, snapshot.plant, snapshot.overview, "ta")} (எச்சரிக்கை): ${cleanProse(w.note, lang)}.`
            : `${channelDisplayName(w.channel, snapshot.plant, snapshot.overview, "en")} (warning): ${cleanProse(w.note, lang)}.`,
        );
      }
      if (risk) {
        bullets.push(
          lang === "ta"
            ? `டிமாண்ட் உச்ச ஆபத்து (தனி): ${rs(risk.rs_per_month, false)}/மாதம் — மணல் ஆலை மற்றும் ஃபர்னஸ் ஒரே நேரத்தில் தொடங்குதல்.`
            : `Separate demand-charge risk: ${rs(risk.rs_per_month, false)}/month from sand plant and furnace starting together.`,
        );
      }
      for (const qf of openQuestions.slice(0, 2)) {
        const qAmt = qf.to_confirm_rs && qf.to_confirm_rs > 0 ? qf.to_confirm_rs : null;
        bullets.push(
          lang === "ta"
            ? `உறுதிப்படுத்த வேண்டிய கேள்வி (எந்த மொத்தத்திலும் சேர்க்கப்படாது): ${cleanProse(qf.title, lang)}${qAmt ? ` (${rs(qAmt, false)} உறுதிப்படுத்த)` : ""}.`
            : `Question to confirm (not added to any total): ${cleanProse(qf.title, lang)}${qAmt ? ` (${rs(qAmt, false)} to confirm)` : ""}.`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? top
              ? `அதிக மின்சாரம் வீணடிக்கும் இயந்திரம்: ${topName} (${rs(top.rsMonth, false)}/மாதம்)`
              : "இயந்திர வீண் தரவரிசை"
            : top
              ? `Biggest power waster: ${topName} (${rs(top.rsMonth, false)}/month)`
              : "Machine waste ranking",
        summary:
          lang === "ta"
            ? top
              ? `${topName} முதலிடத்தில் உள்ளது — மாதம் சுமார் ${rs(top.rsMonth, false)} (${num(top.kwhMonth)} kWh)${second ? `, அடுத்து ${secondName} (${rs(second.rsMonth, false)}/மாதம்)` : ""}.${warnOnly.length > 0 ? ` ${warnOnly.map((w) => channelDisplayName(w.channel, snapshot.plant, snapshot.overview, "ta")).join(", ")} ${warnOnly.length === 1 ? "இயந்திரத்திலும்" : "ஆகியவற்றிலும்"} எச்சரிக்கை உள்ளது.` : ""}`
              : "தற்போது அதிக வீண் எச்சரிக்கை எதுவும் திறந்த நிலையில் இல்லை."
            : top
              ? `${topName} wastes the most: about ${rs(top.rsMonth, false)} a month (${num(top.kwhMonth)} kWh)${second ? `, followed by ${secondName} at ${rs(second.rsMonth, false)}` : ""}.${warnOnly.length > 0 ? ` ${warnOnly.map((w) => channelDisplayName(w.channel, snapshot.plant, snapshot.overview, "en")).join(" and ")} also ${warnOnly.length === 1 ? "shows a warning" : "show warnings"}.` : ""}`
              : "No open machine waste findings are active right now.",
        bullets,
        metrics,
        provenances: uniqueProvenances([act?.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி ஆலைத் தரவின் கடந்த 28 நாட்கள் மதிப்பீடு; கம்பிரசர் கசிவுக்கு தள ஆய்வு அவசியம்."
            : "Ranked from trailing 28-day waste estimates on simulated plant data; air-leak estimates require on-site inspection.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "அனைத்து வேலைகள்" : "Open Actions", to: "/actions#action-inbox" },
          { label: lang === "ta" ? "இயந்திர நிலை (மேலோட்டம்)" : "Machine health on Overview", to: "/" },
        ],
        suggestedFollowUps: followUpsFor(lang, "machine_ranking"),
        missingEndpoints: [],
      };
    }

    case "machine_status": {
      const ch: MachineChannel = classification.entities?.machineChannel ?? "compressor";
      const ov = snapshot.overview?.data;
      const act = snapshot.actions?.data;
      if (!ov && !act) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/overview", "/api/actions"],
          Boolean(snapshot.overview?.isError && snapshot.actions?.isError),
          snapshot.overview?.errorMessage ?? snapshot.actions?.errorMessage,
          [{ label: lang === "ta" ? "மேலோட்டம்" : "Open Overview", to: "/" }],
          dataStamp,
        );
      }

      const list = act?.actions ?? ov?.actions ?? [];
      const healthRow = ov?.machine_health.find((m) => m.channel === ch);
      const chFindings = list.filter((f) => f.channel === ch || (ch === "incomer" && (classification.concepts?.includes("pf") ? f.channel === "incomer_kvar" : f.channel.startsWith("incomer"))));
      const name = channelDisplayName(ch, snapshot.plant, snapshot.overview, lang);

      // Special honesty rule for compressor leak checks (DO #2)
      if (ch === "compressor") {
        const leakFinding =
          chFindings.find((f) => f.detective === "compressor_leak" || f.root_cause === "compressor_leaks") ??
          chFindings[0];
        const otherCompFindings = chFindings.filter((f) => f.id !== leakFinding?.id);
        const leakPct = typeof leakFinding?.params?.leak_pct === "number" ? leakFinding.params.leak_pct : null;
        const leakKw = typeof leakFinding?.params?.leak_kw === "number" ? leakFinding.params.leak_kw : null;

        const metrics: AdvisorMetric[] = [];
        if (leakFinding) {
          metrics.push({
            label: lang === "ta" ? "சாத்தியமான காற்று கசிவு" : "Possible air leak",
            value: `${rs(leakFinding.rs_per_month, false)}/month (${num(leakFinding.kwh_per_month)} kWh)`,
            provenance: leakFinding.provenance,
          });
        }
        if (leakPct != null && leakKw != null) {
          metrics.push({
            label: lang === "ta" ? "மதிப்பிடப்பட்ட கசிவு அளவு" : "Estimated leak load",
            value: `~${num(leakPct, 0)}% (${num(leakKw, 1)} kW)`,
            provenance: "simulated",
          });
        }
        if (healthRow) {
          metrics.push({
            label: lang === "ta" ? "கம்பிரசர் நிலை" : "Compressor status",
            value: cleanProse(healthRow.note, lang),
            provenance: "simulated",
          });
        }

        const bullets: string[] = [];
        if (leakFinding) {
          bullets.push(
            lang === "ta"
              ? `கண்டறிதல்: ${cleanProse(leakFinding.title, lang)} — சுமார் ${rs(leakFinding.rs_per_month, false)}/மாதம் (${humanise(leakFinding.owner_role)}).`
              : `Finding: ${cleanProse(leakFinding.title, lang)} — about ${rs(leakFinding.rs_per_month, false)}/month (${humanise(leakFinding.owner_role)}).`,
          );
        }
        for (const f of otherCompFindings.slice(0, 2)) {
          bullets.push(
            lang === "ta"
              ? `கூடுதல் கம்பிரசர் எச்சரிக்கை: ${cleanProse(f.title, lang)} (${rs(f.rs_per_month, false)}/மாதம்).`
              : `Other compressor finding: ${cleanProse(f.title, lang)} (${rs(f.rs_per_month, false)}/month).`,
          );
        }
        bullets.push(
          lang === "ta"
            ? `${leakCheckLine(lang)}. எனவே கம்பிரசரை நேரில் ஆய்வு செய்யுங்கள்.`
            : `${leakCheckLine(lang)}. So have the compressor inspected before acting.`,
        );

        const links: EvidenceLink[] = [];
        if (leakFinding) {
          links.push({
            label: lang === "ta" ? "கம்பிரசர் செயல் விவரம்" : "Inspect compressor finding",
            to: `/actions?finding=${encodeURIComponent(leakFinding.id)}`,
          });
        }
        links.push({ label: lang === "ta" ? "அனைத்து வேலைகள்" : "Open Actions", to: "/actions#action-inbox" });

        return {
          id: nextId(),
          question,
          lang,
          classification,
          title:
            lang === "ta"
              ? leakFinding
                ? `கம்பிரசர்: சுமார் ${rs(leakFinding.rs_per_month, false)}/மாதம் கசிவு அறிகுறி (ஆய்வு தேவை)`
                : "கம்பிரசர் நிலை (தள ஆய்வு தேவை)"
              : leakFinding
                ? `Air compressor: possible leak (~${rs(leakFinding.rs_per_month, false)}/month) — inspect to confirm`
                : "Air compressor check — inspect to confirm",
          summary:
            lang === "ta"
              ? leakFinding
                ? `கம்பிரசர் மின்சார அளவு சுமார் ${leakPct != null ? `${num(leakPct, 0)}%` : "அதிக"} கசிவு அறிகுறியைக் காட்டுகிறது (சுமார் ${rs(leakFinding.rs_per_month, false)}/மாதம்), ஆனால் மின் அளவீட்டை மட்டும் வைத்து உறுதியாகச் சொல்ல முடியாது. ${leakCheckLine(lang)}. எனவே நேரடி ஆய்வு தேவை.`
                : "தற்போது கம்பிரசர் கசிவு எச்சரிக்கை இல்லை, ஆனால் மின்சார அளவால் மட்டும் கசிவு இல்லை என உறுதியாகச் சொல்ல முடியாது — தள ஆய்வில் சரிபார்க்கவும்."
              : leakFinding
                ? `The compressor's power draw points to a possible air leak of about ${leakPct != null ? `${num(leakPct, 0)}%` : "elevated no-demand load"} (~${rs(leakFinding.rs_per_month, false)}/month), but a power meter alone cannot confirm it. ${leakCheckLine(lang)}, so have it inspected on site.`
                : "No air-leak alert is active right now, though electrical meters alone cannot rule out leaks — confirm with an on-site inspection.",
          bullets,
          metrics,
          provenances: uniqueProvenances([leakFinding?.provenance]),
          uncertainty:
            lang === "ta"
              ? "காற்று ஓட்ட மீட்டர் இல்லாத மின்சார மதிப்பீடு; தள ஆய்வு மட்டுமே கசிவு உள்ளதா என்பதை உறுதி செய்யும்."
              : "Estimated from power readings, with no airflow meter. Only an inspection can confirm a leak.",
          dataStamp,
          evidenceLinks: links,
          suggestedFollowUps: followUpsFor(lang, "machine_status"),
          missingEndpoints: [],
        };
      }

      // Generic grounded handler for every other machine channel (furnace, cooling, dust_collector, sand_plant, fettling, lighting, office, incomer/APFC)
      const lead = ch === "furnace" ? (ov?.lead_heat ?? null) : null;
      const metrics: AdvisorMetric[] = [];
      if (healthRow) {
        metrics.push({
          label: lang === "ta" ? `${name} நிலை` : `${name} status`,
          value: healthRow.status === "ok" ? (lang === "ta" ? "சாதாரணம்" : "Normal") : lang === "ta" ? "எச்சரிக்கை" : "Warning",
          provenance: "simulated",
        });
        metrics.push({
          label: lang === "ta" ? "தற்போதைய அளவீடு" : "Latest reading",
          value: cleanProse(healthRow.note, lang),
          provenance: "simulated",
        });
      }
      if (ch === "furnace" && ov?.heats_today) {
        metrics.push({
          label: lang === "ta" ? "இன்றைய ஹீட்கள்" : "Today's heats",
          value: `${num(ov.heats_today.done)} / ${num(ov.heats_today.planned)} (${num(ov.heats_today.in_peak)} in peak)`,
          provenance: "simulated",
        });
      }
      for (const f of chFindings.slice(0, 2)) {
        if (f.kind === "question") {
          const qAmt = f.to_confirm_rs && f.to_confirm_rs > 0 ? f.to_confirm_rs : null;
          metrics.push({
            label: lang === "ta" ? "உறுதிப்படுத்த வேண்டிய கேள்வி (தனி)" : "Question to confirm (not in totals)",
            value: qAmt ? `${rs(qAmt, false)} to confirm` : lang === "ta" ? "ஆலையில் உறுதிப்படுத்தவும்" : "Confirm with plant",
            provenance: f.provenance,
          });
        } else {
          metrics.push({
            label: f.kind === "risk" ? (lang === "ta" ? "ஆபத்து (தனி)" : "Risk (separate)") : (lang === "ta" ? "திறந்த செயல்" : "Open finding"),
            value: `${rs(f.rs_per_month, false)}/month`,
            provenance: f.provenance,
          });
        }
      }

      const bullets: string[] = [];
      if (healthRow) {
        bullets.push(
          lang === "ta"
            ? `இயந்திர நிலை: ${cleanProse(healthRow.note, lang)}.`
            : `Equipment check: ${cleanProse(healthRow.note, lang)}.`,
        );
      }
      for (const f of chFindings.slice(0, 3)) {
        if (f.kind === "question") {
          const qAmt = f.to_confirm_rs && f.to_confirm_rs > 0 ? f.to_confirm_rs : null;
          const qText = cleanProse(f.body || f.title, lang);
          bullets.push(
            lang === "ta"
              ? `உறுதிப்படுத்த வேண்டிய கேள்வி (எந்த மொத்தத்திலும் சேர்க்கப்படாது): ${qText}${qAmt ? ` (${rs(qAmt, false)} உறுதிப்படுத்த)` : ""} — ${humanise(f.owner_role)}.`
              : `Question to confirm (not added to any total): ${qText}${qAmt ? ` (${rs(qAmt, false)} to confirm)` : ""} — ${humanise(f.owner_role)}.`,
          );
        } else {
          bullets.push(
            lang === "ta"
              ? `${cleanProse(f.title, lang)} — ${rs(f.rs_per_month, false)}/மாதம் (${humanise(f.owner_role)}).`
              : `${cleanProse(f.title, lang)} — ${rs(f.rs_per_month, false)}/month (${humanise(f.owner_role)}).`,
          );
        }
      }
      if (lead) {
        const lhName = fmtHeatLabel(lead.heat_no, lead.heat_id, lang);
        bullets.push(
          lang === "ta"
            ? `இன்றைய முக்கிய ஹோல்டிங்: ${lhName} (${num(lead.hold_min)} நிமிடம், ${rs(lead.excess_rs, false)} கூடுதல் செலவு).`
            : `Today's lead holding finding: ${lhName} held ${num(lead.hold_min)} min (${rs(lead.excess_rs, false)} extra on that heat).`,
        );
      }

      const links: EvidenceLink[] = [{ label: lang === "ta" ? "மேலோட்ட இயந்திர நிலை" : "Machine health on Overview", to: "/" }];
      if (chFindings[0]) {
        links.unshift({
          label: lang === "ta" ? `${name} செயல் விவரம்` : `Inspect ${name} finding`,
          to: `/actions?finding=${encodeURIComponent(chFindings[0].id)}`,
        });
      } else if (ch === "furnace") {
        links.unshift({ label: lang === "ta" ? "ஹீட் பட்டியல்" : "Open Heats", to: "/heats" });
      }

      const statusWordEn = healthRow?.status === "ok" ? "looks normal" : "has a warning";
      const statusWordTa = healthRow?.status === "ok" ? "சாதாரணமாக இயங்குகிறது" : "எச்சரிக்கை நிலையில் உள்ளது";
      const topF =
        chFindings.find((f) => f.kind !== "risk" && f.kind !== "question" && f.rs_per_month > 0) ??
        chFindings[0];
      const topSummaryEn = !topF
        ? " No open waste alerts are flagged on this machine."
        : topF.kind === "question"
          ? ` Open question to confirm (not counted in totals): ${cleanProse(topF.title, "en")}${topF.to_confirm_rs ? ` (${rs(topF.to_confirm_rs, false)} to confirm)` : ""}.`
          : ` Related finding: ${cleanProse(topF.title, "en")}${topF.rs_per_month > 0 ? ` (${rs(topF.rs_per_month, false)}/month)` : ", with no extra charge"}.`;
      const topSummaryTa = !topF
        ? " இந்த இயந்திரத்தில் திறந்த வீண் எச்சரிக்கை இல்லை."
        : topF.kind === "question"
          ? ` உறுதிப்படுத்த வேண்டிய கேள்வி (மொத்தத்தில் சேர்க்கப்படாது): ${cleanProse(topF.title, "ta")}${topF.to_confirm_rs ? ` (${rs(topF.to_confirm_rs, false)} உறுதிப்படுத்த)` : ""}.`
          : ` தொடர்புடைய செயல்: ${cleanProse(topF.title, "ta")}${topF.rs_per_month > 0 ? ` (${rs(topF.rs_per_month, false)}/மாதம்)` : "; கூடுதல் கட்டணம் இல்லை"}.`;

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `${name}: ${healthRow ? (healthRow.status === "ok" ? "சாதாரணம்" : "எச்சரிக்கை") : "நிலை"}`
            : `${name}: ${healthRow ? (healthRow.status === "ok" ? "Normal" : "Warning") : "Status"}`,
        summary:
          lang === "ta"
            ? `${name} ${healthRow ? `இப்போது ${statusWordTa} (${cleanProse(healthRow.note, lang)})` : "பற்றிய நேரடி அளவீடு இங்கே இல்லை"}.${topSummaryTa}`
            : `${name} ${healthRow ? `${statusWordEn} (${cleanProse(healthRow.note, lang)})` : "has no live reading here"}.${topSummaryEn}`,
        bullets,
        metrics,
        provenances: uniqueProvenances([topF?.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி கோயம்புத்தூர் ஆலைத் தரவு; தளத்தில் நேரடியாகச் சரிபார்க்கவும்."
            : "Simulated plant monitoring data; verify physically on the shop floor before maintenance work.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: followUpsFor(lang, "machine_status"),
        missingEndpoints: [],
      };
    }

    case "today_summary": {
      const ov = snapshot.overview?.data;
      if (!ov) {
        return missingDataAnswer(
          question,
          lang,
          classification,
          ["/api/overview"],
          Boolean(snapshot.overview?.isError),
          snapshot.overview?.errorMessage,
          [{ label: lang === "ta" ? "மேலோட்டம்" : "Open Overview", to: "/" }],
          dataStamp,
        );
      }

      const todayShort = fmtShortDate(ov.date);
      const warns = ov.machine_health.filter((m) => m.status !== "ok");
      const lead = ov.lead_heat;
      const totals = ov.action_totals;

      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? `இன்றைய ஹீட்கள் (${todayShort})` : `Today's heats (${todayShort})`,
          value: `${num(ov.heats_today.done)} of ${num(ov.heats_today.planned)} done (${num(ov.heats_today.in_peak)} in peak)`,
          provenance: "simulated",
        },
        {
          label: lang === "ta" ? "திறந்த சேமிப்பு வாய்ப்பு" : "Open waste fixes",
          value: `${rs(totals.open_rs_per_month, false)}/month`,
          provenance: "simulated",
        },
        {
          label: lang === "ta" ? "டிமாண்ட் ஆபத்து (தனி)" : "Demand risk (separate)",
          value: `${rs(totals.risk_rs_per_month, false)}/month`,
          provenance: "simulated",
        },
        {
          label: lang === "ta" ? "கவனம் தேவை இயந்திரங்கள்" : "Machines with warnings",
          value: `${num(warns.length)} (${warns.map((w) => channelDisplayName(w.channel, snapshot.plant, snapshot.overview, lang)).join(", ") || "none"})`,
          provenance: "simulated",
        },
      ];

      const bullets: string[] = [];
      if (lead) {
        const lhName = fmtHeatLabel(lead.heat_no, lead.heat_id, lang);
        bullets.push(
          lang === "ta"
            ? `முக்கிய ஹீட் எச்சரிக்கை: ${lhName} ${num(lead.hold_min)} நிமிடம் ஹோல்டிங்கில் இருந்தது (${rs(lead.excess_rs, false)} கூடுதல் செலவு).`
            : `Biggest heat hold today: ${lhName} held ${num(lead.hold_min)} min (${rs(lead.excess_rs, false)} extra).`,
        );
      }
      if (warns.length > 0) {
        bullets.push(
          lang === "ta"
            ? `எச்சரிக்கை உள்ள இயந்திரங்கள்: ${warns.map((w) => `${channelDisplayName(w.channel, snapshot.plant, snapshot.overview, "ta")} (${cleanProse(w.note, lang)})`).join("; ")}.`
            : `Equipment warnings: ${warns.map((w) => `${w.label} (${cleanProse(w.note, lang)})`).join("; ")}.`,
        );
      }
      if (totals.questions && totals.questions > 0) {
        bullets.push(
          lang === "ta"
            ? `உறுதிப்படுத்த வேண்டிய கேள்விகள் (எந்த மொத்தத்திலும் சேர்க்கப்படாது): ${num(totals.questions)} கேள்வி${totals.to_confirm_rs ? ` (${rs(totals.to_confirm_rs, false)} உறுதிப்படுத்த)` : ""}.`
            : `Questions to confirm (not added to any total): ${num(totals.questions)}${totals.to_confirm_rs ? ` (${rs(totals.to_confirm_rs, false)} to confirm with the plant)` : ""}.`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `இன்றைய நிலை (${todayShort}): ${num(ov.heats_today.done)}/${num(ov.heats_today.planned)} ஹீட்கள் · ${rs(totals.open_rs_per_month, false)}/மாதம் வாய்ப்பு`
            : `Today (${todayShort}): ${num(ov.heats_today.done)} of ${num(ov.heats_today.planned)} heats · ${rs(totals.open_rs_per_month, false)}/month open waste`,
        summary:
          lang === "ta"
            ? `இன்று (${todayShort}) ${num(ov.heats_today.planned)} திட்டமிட்ட ஹீட்களில் ${num(ov.heats_today.done)} முடிந்துள்ளன (${num(ov.heats_today.in_peak)} பீக் நேரத்தில்). ${rs(totals.open_rs_per_month, false)}/மாதம் தவிர்க்கக்கூடிய வீண் மற்றும் ${rs(totals.risk_rs_per_month, false)}/மாதம் தனி டிமாண்ட் ஆபத்து உள்ளது.`
            : `On ${todayShort}, ${num(ov.heats_today.done)} of ${num(ov.heats_today.planned)} planned heats are done (${num(ov.heats_today.in_peak)} in peak hours). There is ${rs(totals.open_rs_per_month, false)}/month in open waste fixes plus a separate ${rs(totals.risk_rs_per_month, false)}/month demand-charge risk.`,
        bullets,
        metrics,
        provenances: ["simulated"],
        uncertainty:
          lang === "ta"
            ? "இன்றைய நாள் இன்னும் முழுமையடையவில்லை; மாதிரி கோயம்புத்தூர் ஆலைத் தரவு."
            : "Today is still in progress on the simulated Coimbatore foundry clock.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "மேலோட்டம்" : "Open Overview", to: "/" },
          { label: lang === "ta" ? "அனைத்து வேலைகள்" : "Open Actions", to: "/actions#action-inbox" },
          { label: lang === "ta" ? "ஹீட்கள்" : "Open Heats", to: "/heats" },
        ],
        suggestedFollowUps: followUpsFor(lang, "today_summary"),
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
          [{ label: lang === "ta" ? "மேலோட்டம்" : "Open Overview", to: "/" }],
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
              ? "முக்கிய ஹோல்டிங் எச்சரிக்கை இல்லை"
              : "No lead holding finding right now",
          summary:
            lang === "ta"
              ? "தற்போதைய மேலோட்ட தரவில் நீண்ட ஹோல்டிங் எச்சரிக்கை ஹீட் எதுவும் இல்லை."
              : "There is no active long-holding heat alert in today's overview.",
          bullets: [],
          metrics: [],
          provenances: [ov.load.provenance],
          uncertainty:
            lang === "ta"
              ? "ஹோல்டிங் 17.5 நிமிடங்களுக்கு மேல் இருந்தால் மட்டுமே எச்சரிக்கை காட்டப்படும்."
              : "Holding alerts trigger when terminal holding exceeds the configured threshold.",
          dataStamp,
          evidenceLinks: [
            { label: lang === "ta" ? "ஹீட்கள்" : "Inspect Heats", to: "/heats" },
            { label: lang === "ta" ? "மேலோட்டம்" : "Overview", to: "/#overview-load" },
          ],
          suggestedFollowUps: followUpsFor(lang, "lead_heat"),
          missingEndpoints: [],
        };
      }
      const owner = humanise(lead.owner_role);
      const heatName = fmtHeatLabel(lead.heat_no, lead.heat_id, lang);
      const heatDay = fmtShortDate(leadHeatDayIso(lead));
      const links: EvidenceLink[] = [
        {
          label:
            lang === "ta"
              ? `${heatName} (${heatDay}) தடம்`
              : `Open ${heatName} (${heatDay}) trace`,
          to: `/heats?heat=${encodeURIComponent(lead.heat_id)}`,
        },
      ];
      if (lead.action_id) {
        links.push({
          label: lang === "ta" ? "செயல் விவரம்" : "Inspect action",
          to: `/actions?finding=${encodeURIComponent(lead.action_id)}`,
        });
      }
      links.push({
        label: lang === "ta" ? "மேலோட்ட சுமை" : "Overview load",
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
          label: lang === "ta" ? "இந்த ஹீட் வீண்" : "Extra holding cost",
          value: `${rs(lead.excess_rs, false)} (${num(lead.excess_kwh, 1)} kWh)`,
          provenance: lead.provenance,
        },
        {
          label: lang === "ta" ? "மாதாந்திர தாக்கம்" : "Monthly cause estimate",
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
            ? `முக்கிய ஹோல்டிங் வீண்: ${heatName} (${heatDay}) — ${num(lead.hold_min)} நிமிடம்`
            : `Lead holding waste: ${heatName} (${heatDay}) held ${num(lead.hold_min)} min`,
        summary:
          lang === "ta"
            ? `${heatName} (${heatDay}, ${lead.grade ?? "கிரேடு இல்லை"}) ${num(lead.practice_hold_min)} நிமிட இலக்கிற்குப் பதிலாக ${num(lead.hold_min)} நிமிடங்கள் ஹோல்டிங்கில் இருந்தது — ${rs(lead.excess_rs, false)} (${num(lead.excess_kwh, 1)} kWh) கூடுதல் செலவு. மீண்டும் நடந்தால் மாதம் சுமார் ${rs(lead.cause_rs_per_month, false)}; பொறுப்பாளர்: ${owner}.`
            : `${heatName} (${heatDay}, ${lead.grade ?? "ungraded"}) held for ${num(lead.hold_min)} min instead of ${num(lead.practice_hold_min)} min, adding ${rs(lead.excess_rs, false)} (${num(lead.excess_kwh, 1)} kWh). If repeated, this cause runs about ${rs(lead.cause_rs_per_month, false)}/month; owner: ${owner}.`,
        bullets:
          lang === "ta"
            ? [
                `மொத்த ஹீட் மின்சாரம்: ${num(lead.kwh)} kWh · எடை ${num(lead.tonnes, 2)} t · SEC ${num(lead.sec_kwh_per_t)} kWh/t (இலக்கு ${num(lead.target_sec_kwh_per_t)}).`,
                `ஹோல்டிங் நேரம்: ${time(lead.hold_start)} – ${time(lead.hold_end)} IST.`,
                `குறிப்பு: ${cleanProse(lead.scenario_note, lang)}`,
              ]
            : [
                `Heat energy: ${num(lead.kwh)} kWh across ${num(lead.tonnes, 2)} t (${num(lead.sec_kwh_per_t)} kWh/t vs ${lead.grade ?? "grade"} target ${num(lead.target_sec_kwh_per_t)}).`,
                `Hold window: ${time(lead.hold_start)} to ${time(lead.hold_end)} IST on ${heatDay}.`,
                `Note: ${cleanProse(lead.scenario_note, lang)}`,
              ],
        metrics,
        provenances: uniqueProvenances([lead.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி டிஜிட்டல் ட்வின் தரவு; தளத்தில் மேற்பார்வையாளர் நேரடியாகக் காரணத்தைச் சரிபார்க்க வேண்டும்."
            : "Simulated digital-twin data; on a real shop floor the supervisor confirms the cause before acting.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: followUpsFor(lang, "lead_heat"),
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
          [{ label: lang === "ta" ? "செயல்கள்" : "Open Actions", to: "/actions" }],
          dataStamp,
        );
      }

      const openList = list.filter((f) => f.status === "open" || f.status === "assigned");
      const opps = openList.filter(
        (f) => f.kind !== "risk" && f.kind !== "question" && f.rs_per_month > 0,
      );
      const risks = openList.filter((f) => f.kind === "risk");
      const questions = openList.filter((f) => f.kind === "question");
      const topOpp = opps[0];
      const topRisk = risks[0];
      const questionCount = totals.questions ?? questions.length;
      const toConfirmRs =
        totals.to_confirm_rs ??
        questions.reduce((acc, q) => acc + (q.to_confirm_rs ?? 0), 0);

      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "திறந்த சேமிப்பு வாய்ப்பு" : "Open waste fixes",
          value: `${rs(totals.open_rs_per_month, false)}/month (${totals.opportunity_root_causes} items)`,
          provenance: act?.provenance ?? "simulated",
        },
        {
          label: lang === "ta" ? "டிமாண்ட் கட்டண ஆபத்து (தனி)" : "Demand-charge risk (separate)",
          value: `${rs(totals.risk_rs_per_month, false)}/month (${totals.risk_root_causes} risk)`,
          provenance: act?.provenance ?? "simulated",
        },
        ...(questionCount > 0
          ? [
              {
                label:
                  lang === "ta"
                    ? "உறுதிப்படுத்த வேண்டிய கேள்வி (தனி)"
                    : "Questions to confirm (not in totals)",
                value:
                  toConfirmRs > 0
                    ? `${rs(toConfirmRs, false)} to confirm (${num(questionCount)})`
                    : `${num(questionCount)} to confirm`,
                provenance: act?.provenance ?? ("simulated" as const),
              },
            ]
          : []),
        {
          label: lang === "ta" ? "முடிக்கப்பட்ட சேமிப்பு" : "Done savings",
          value: `${rs(totals.done_rs_per_month, false)}/month`,
          provenance: act?.provenance ?? "simulated",
        },
      ];

      const displayed = [
        ...openList.filter((f) => f.kind !== "question").slice(0, questions.length > 0 ? 3 : 4),
        ...questions.slice(0, 2),
      ];
      const bullets = displayed.map((f) => {
        if (f.kind === "question") {
          const qAmt = f.to_confirm_rs && f.to_confirm_rs > 0 ? f.to_confirm_rs : null;
          const qTag =
            lang === "ta"
              ? "உறுதிப்படுத்த வேண்டிய கேள்வி (எந்த மொத்தத்திலும் சேர்க்கப்படாது)"
              : "Question to confirm (not added to any total)";
          const qVal = qAmt
            ? lang === "ta"
              ? `${rs(qAmt, false)} உறுதிப்படுத்த`
              : `${rs(qAmt, false)} to confirm`
            : lang === "ta"
              ? "ஆலையில் உறுதிப்படுத்தவும்"
              : "confirm with plant";
          return `${cleanProse(f.title, lang)} — ${qVal} · ${qTag} · ${humanise(f.owner_role)}`;
        }
        const tag =
          f.kind === "risk"
            ? lang === "ta"
              ? "ஆபத்து (சேமிப்பில் சேர்க்கப்படாது)"
              : "Risk (separate from savings)"
            : lang === "ta"
              ? "சேமிப்பு வாய்ப்பு"
              : "Saving fix";
        return `${cleanProse(f.title, lang)} — ${rs(f.rs_per_month, false)}/month · ${tag} · ${humanise(f.owner_role)}`;
      });

      const links: EvidenceLink[] = [
        {
          label: lang === "ta" ? "அனைத்து வேலைகள்" : "Open Action Inbox",
          to: "/actions#action-inbox",
        },
      ];
      if (topRisk) {
        links.push({
          label: lang === "ta" ? "டிமாண்ட் ஆபத்து விவரம்" : "Inspect demand risk",
          to: `/actions?finding=${encodeURIComponent(topRisk.id)}`,
        });
      }
      if (topOpp) {
        links.push({
          label: lang === "ta" ? "முதல் சேமிப்பு விவரம்" : "Inspect top saving fix",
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
            : `Open actions: ${rs(totals.open_rs_per_month, false)}/month in fixes; ${rs(totals.risk_rs_per_month, false)}/month demand risk kept separate`,
        summary:
          lang === "ta"
            ? `தற்போது ${totals.opportunity_root_causes} சேமிப்பு வேலைகள் உள்ளன — மொத்தம் ${rs(totals.open_rs_per_month, false)}/மாதம். அதோடு ${rs(totals.risk_rs_per_month, false)}/மாதம் டிமாண்ட் கட்டண ஆபத்து தனியாகக் காட்டப்படுகிறது; அது சேமிப்பில் கூட்டப்படுவதில்லை.${questionCount > 0 ? ` மேலும் ${num(questionCount)} உறுதிப்படுத்த வேண்டிய கேள்வி உள்ளது${toConfirmRs > 0 ? ` (${rs(toConfirmRs, false)} உறுதிப்படுத்த)` : ""}; இது எந்த மொத்தத்திலும் சேர்க்கப்படாது.` : ""}`
            : `There are ${totals.opportunity_root_causes} open waste fixes worth ${rs(totals.open_rs_per_month, false)}/month. A separate ${rs(totals.risk_rs_per_month, false)}/month demand-charge risk is listed on its own and never added to savings.${questionCount > 0 ? ` There is also ${num(questionCount)} question to confirm with the plant${toConfirmRs > 0 ? ` (${rs(toConfirmRs, false)} to confirm)` : ""}, which is never added to any total.` : ""}`,
        bullets,
        metrics,
        provenances: uniqueProvenances([act?.provenance, totals.provenance]),
        uncertainty:
          lang === "ta"
            ? "ஒவ்வொரு மதிப்பீடும் கடந்த 28 நாட்கள் மாதிரி தரவின் அடிப்படையிலானது; கம்பிரசர் கசிவை தள ஆய்வில் உறுதிப்படுத்த வேண்டும்."
            : "Monthly figures use trailing 28-day simulated data; air-leak estimates require on-site inspection to confirm.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: followUpsFor(lang, "actions_waste"),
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
          [{ label: lang === "ta" ? "திட்டமிடல்" : "Open Scheduler", to: "/scheduler" }],
          dataStamp,
        );
      }

      const dayText = sch ? sch.day_label : ovSch?.day ? dayLabel(ovSch.day) : "Next production day";
      const infeasible = Boolean(sch?.infeasible);
      const skipped = sch?.rolled_from ? dayLabel(sch.rolled_from) : null;
      const skippedEn = skipped ? ` Tomorrow, ${skipped}, is not a production day.` : "";
      const skippedTa = skipped ? ` நாளை (${skipped}) உற்பத்தி இல்லை.` : "";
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
            ? "காட்டப்படவில்லை (வரம்பு மீறல்)"
            : "Not shown (schedule hits a limit)"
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
          label: lang === "ta" ? "ஹீட் சுழற்சி" : "Heat cycle & slot",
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
        bullets.push(cleanProse(sch.infeasible.reason, lang));
      } else if (napkin) {
        bullets.push(cleanProse(napkin, lang));
      }
      if (sch) {
        bullets.push(
          lang === "ta"
            ? `ஆண்டு மாடல் மதிப்பீடு: ${sch.annual_saving_rs != null ? `${rs(sch.annual_saving_rs, false)}/ஆண்டு` : "காட்டப்படவில்லை"} · மோல்டு: ${cleanProse(sch.inputs.mould_basis, lang)}`
            : `Annualised figure: ${sch.annual_saving_rs != null ? `${rs(sch.annual_saving_rs, false)}/yr` : "Not shown"} · Mould supply: ${cleanProse(sch.inputs.mould_basis, lang)}`,
        );
      }

      const links: EvidenceLink[] = [
        {
          label: lang === "ta" ? "திட்டமிடல் பக்கம்" : "Open Scheduler",
          to: "/scheduler#schedule-controls",
        },
      ];
      if (planId && !infeasible) {
        links.push({
          label:
            lang === "ta"
              ? "வாட்ஸ்அப் சிமுலேட்டரில் பார்"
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
            : `Heat plan for ${dayText}: ${savingLabel}`,
        summary:
          infeasible || !refFeasible || savingDay == null
            ? lang === "ta"
              ? `${dayText} நாளின் ${num(nHeats)} ஹீட் திட்டத்திற்கு சேமிப்பு காட்டப்படவில்லை, ஏனெனில் ஒப்பீட்டுத் திட்டம் ஷிஃப்ட் அல்லது டிமாண்ட் வரம்பை மீறுகிறது.`
              : `No daily rupee saving is shown for ${dayText} (${num(nHeats)} heats) because the schedule hits a shift or demand limit.${skippedEn}`
            : lang === "ta"
              ? `அடுத்த உற்பத்தி நாளான ${dayText} திட்டம் அன்று சுமார் ${rs(savingDay, false)} சேமிக்கும் என மாடல் கணிக்கிறது (${num(nHeats)} ஹீட்கள், ${num(cycleMin)} நிமிட சுழற்சி).${skippedTa}`
              : `The plan for the next production day, ${dayText}, saves an estimated ${rs(savingDay, false)} that day by moving furnace work out of the peak hours (${num(nHeats)} heats).${skippedEn}`,
        bullets,
        metrics,
        provenances: ["modelled"],
        uncertainty:
          lang === "ta"
            ? "மாடல் கணிப்பு; பவர் ஃபேக்டர் 0.985 மற்றும் மோல்டு தயார்நிலை அனுமானங்களைச் சார்ந்தது. ஆலை மேற்பார்வையாளர் அனுமதித்த பிறகே நடைமுறைப்படுத்தப்படும்."
            : "Modelled using assumed PF 0.985 and configured mould readiness; rush orders or breakdowns can change actual starts.",
        dataStamp,
        evidenceLinks: links,
        suggestedFollowUps: followUpsFor(lang, "schedule_plan"),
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
          [{ label: lang === "ta" ? "சேமிப்பு பக்கம்" : "Open Savings", to: "/savings#mv-verified" }],
          dataStamp,
        );
      }

      const m = mv.money;
      const v = mv.verified;
      const fit = mv.model;
      const rangeStr = `${num(v.kwh_range_90.low)}–${num(v.kwh_range_90.high)} kWh`;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "சேமிக்கப்பட்ட மின்சாரம்" : "Avoided electricity",
          value: `${num(v.avoided_kwh)} kWh (${pct(v.avoided_pct)}) · ${v.days} days`,
          provenance: mv.provenance,
        },
        {
          label: lang === "ta" ? "90% நிச்சயமற்ற வரம்பு (kWh)" : "90% kWh range",
          value: rangeStr,
          provenance: mv.provenance,
        },
        {
          label: lang === "ta" ? "மதிப்பீட்டு சேமிப்பு" : "Estimated value",
          value: rs(m?.measured_rs ?? v.avoided_rs, false),
          provenance: mv.provenance,
        },
        {
          label: lang === "ta" ? "30-நாள் சமமான / பாதுகாப்பான மதிப்பு" : "30-day equivalent / conservative",
          value: `${rs(m?.run_rate_rs_30d, false)} / ${rs(m?.conservative_rs_month, false)}`,
          provenance: mv.provenance,
        },
      ];

      const bullets: string[] = [];
      if (fit) {
        bullets.push(
          lang === "ta"
            ? `அடிப்படை பொருத்தம்: R² = ${num(fit.r2, 3)}, CV(RMSE) = ${pct(fit.cv_rmse)}, NMBE = ${pct(fit.nmbe)}.`
            : `Baseline model fit: R² = ${num(fit.r2, 3)}, CV(RMSE) = ${pct(fit.cv_rmse)}, NMBE = ${pct(fit.nmbe)}.`,
        );
      }
      if (mv.exclusions) {
        bullets.push(
          lang === "ta"
            ? `நீக்கப்பட்ட நாட்கள்: ${mv.exclusions.total} (${cleanProse(mv.exclusions.text, lang)}).`
            : `Excluded days: ${mv.exclusions.total} (${cleanProse(mv.exclusions.text, lang)}).`,
        );
      }

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `மதிப்பிடப்பட்ட சேமிப்பு: ${rs(m?.measured_rs ?? v.avoided_rs, false)} (${num(v.avoided_kwh)} kWh)`
            : `Estimated savings: ${rs(m?.measured_rs ?? v.avoided_rs, false)} (${num(v.avoided_kwh)} kWh)`,
        summary:
          lang === "ta"
            ? `${v.days} பயன்படுத்தக்கூடிய நாட்களில் ${rs(m?.measured_rs ?? v.avoided_rs, false)} (${num(v.avoided_kwh)} kWh, ${pct(v.avoided_pct)}) சேமிக்கப்பட்டதாக மதிப்பிடப்பட்டுள்ளது (90% வரம்பு ${rangeStr}). 30-நாள் சமமான விகிதம் ${rs(m?.run_rate_rs_30d, false)} (பாதுகாப்பான மதிப்பு ${rs(m?.conservative_rs_month, false)}).`
            : `Over ${v.days} usable reporting days, we saved an estimated ${rs(m?.measured_rs ?? v.avoided_rs, false)} — ${num(v.avoided_kwh)} kWh (${pct(v.avoided_pct)}), with a 90% range of ${rangeStr}. That equals ${rs(m?.run_rate_rs_30d, false)} per 30 days (or ${rs(m?.conservative_rs_month, false)} on the conservative basis).`,
        bullets,
        metrics,
        provenances: uniqueProvenances([mv.provenance, mv.real_data?.provenance]),
        uncertainty:
          lang === "ta"
            ? "90% வரம்பு kWh-க்கு மட்டுமே (ரூபாய் வரம்பு வழங்கப்படவில்லை). இது மாதிரி ஆலைத் தரவு; உற்பத்தி டன்னேஜ் இல்லாத உண்மையான கொரிய UCI ஆலைத் தரவில் தினசரி வரம்பு எட்டப்படவில்லை."
            : "The 90% band covers kWh regression uncertainty only (no rupee uncertainty band is claimed). These figures are from the simulated foundry; on real Korean UCI steel-plant meter data without tonnage, the daily fit target was missed.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "சேமிப்பு விவரம்" : "Open Savings", to: "/savings#mv-verified" },
          { label: lang === "ta" ? "உண்மையான தரவு சான்று" : "Compare real UCI check", to: "/evidence#evidence-real" },
        ],
        suggestedFollowUps: followUpsFor(lang, "savings_mv"),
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
          [{ label: lang === "ta" ? "ஹீட்கள்" : "Open Heats", to: "/heats" }],
          dataStamp,
        );
      }

      const metrics: AdvisorMetric[] = heats.by_grade.map((g) => ({
        label: `${g.grade} (${g.heats} heats)`,
        value: `${num(g.mean_sec_kwh_per_t)} kWh/t (target ${num(g.target_sec_kwh_per_t)})`,
        provenance: heats.provenance,
      }));

      const bullets: string[] = [
        ...heats.by_shift.map((s) =>
          lang === "ta"
            ? `ஷிஃப்ட் ${s.shift}: ${num(s.heats)} ஹீட்கள் · சராசரி ${num(s.mean_sec_kwh_per_t)} kWh/t · சராசரி ஹோல்டிங் ${num(s.mean_hold_min, 1)} நிமி.`
            : `Shift ${s.shift}: ${num(s.heats)} heats · mean ${num(s.mean_sec_kwh_per_t)} kWh/t · mean hold ${num(s.mean_hold_min, 1)} min.`,
        ),
      ];

      const gradeLine = heats.by_grade
        .map((g) => `${g.grade}: ${num(g.mean_sec_kwh_per_t)} kWh a tonne (target ${num(g.target_sec_kwh_per_t)})`)
        .join("; ");

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `கிரேடு & ஷிஃப்ட் வாரியாக மின்சாரம் (${num(heats.heats.length)} ஹீட்கள்)`
            : `Energy per tonne by grade & shift (${num(heats.heats.length)} heats)`,
        summary:
          lang === "ta"
            ? `${num(heats.heats.length)} ஹீட்களில் சராசரி மின்சாரம்: ${gradeLine}.`
            : `${gradeLine}. That is the average per tonne of liquid metal over ${num(heats.heats.length)} heats.`,
        bullets,
        metrics,
        provenances: uniqueProvenances([heats.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாதிரி ஆலை ஹீட் தரவு; எடை பதிவு இல்லாத ஹீட்களுக்கு kWh/t கணக்கிட முடியாது."
            : "Simulated heats; heats without a logged tap weight cannot compute kWh/t.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "ஹீட் பட்டியல்" : "Open Heats table", to: "/heats" },
          { label: lang === "ta" ? "மேலோட்டம்" : "Overview", to: "/#overview-load" },
        ],
        suggestedFollowUps: followUpsFor(lang, "heats_sec"),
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
          [{ label: lang === "ta" ? "கார்பன் பணித்தாள்" : "Open Carbon worksheet", to: "/carbon#carbon-passport" }],
          dataStamp,
        );
      }

      const def = c.default_comparison;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "CBAM உட்பொதிந்த உமிழ்வு" : "CBAM embedded",
          value: `${num(c.cbam_embedded_t_co2_per_t, 3)} t CO₂/t good`,
          provenance: c.provenance,
        },
        {
          label: lang === "ta" ? "மறைமுக மின்சாரம் (தனி)" : "Electricity (separate)",
          value: `${num(c.indirect_t_co2_per_t, 3)} t CO₂/t`,
          provenance: c.provenance,
        },
        {
          label: lang === "ta" ? "மொத்த தடம் (Scope 3)" : "Total footprint (Scope 3)",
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

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `கார்பன் பணித்தாள் (${c.grade}): CBAM ${num(c.cbam_embedded_t_co2_per_t, 3)} · மொத்தம் ${num(c.total_t_co2_per_t, 3)} t CO₂/t`
            : `Carbon worksheet (${c.grade}): CBAM ${num(c.cbam_embedded_t_co2_per_t, 3)} · total ${num(c.total_t_co2_per_t, 3)} t CO₂/t`,
        summary:
          lang === "ta"
            ? `${c.product} தயாரிப்பிற்கான CBAM உட்பொதிந்த உமிழ்வு ${num(c.cbam_embedded_t_co2_per_t, 3)} t CO₂/t${def ? ` (EU இந்தியா இயல்புநிலை ${num(def.default_t_co2e_per_t, 3)})` : ""}, மின்சாரம் உட்பட மொத்த தடம் ${num(c.total_t_co2_per_t, 3)} t CO₂/t. இது சரிபார்க்கப்படாத மாதிரி பணித்தாள் மட்டுமே.`
            : `${num(c.cbam_embedded_t_co2_per_t, 3)} tonnes of CO₂ per tonne of good castings under the EU's CBAM rules${def ? `, against the EU default for India of ${num(def.default_t_co2e_per_t, 3)}` : ""}. The full footprint, with electricity, is ${num(c.total_t_co2_per_t, 3)} (${c.product}).`,
        bullets: [
          lang === "ta"
            ? `பகுப்பு: நேரடி ${num(c.direct_t_co2_per_t, 3)} + பிக் அயர்ன் ${num(c.precursor_t_co2_per_t, 3)} = CBAM ${num(c.cbam_embedded_t_co2_per_t, 3)}; மின்சாரம் ${num(c.indirect_t_co2_per_t, 3)} t CO₂/t.`
            : `Breakdown: direct ${num(c.direct_t_co2_per_t, 3)} + pig iron ${num(c.precursor_t_co2_per_t, 3)} = ${num(c.cbam_embedded_t_co2_per_t, 3)}; electricity ${num(c.indirect_t_co2_per_t, 3)} t CO₂/t.`,
          lang === "ta"
            ? `ஹீட் பொருத்தம்: ${c.coverage.heats_matched}/${c.coverage.heats_detected} ஹீட்கள் (${pct(c.coverage.share_furnace_kwh_matched)}).`
            : `Coverage: ${c.coverage.heats_matched}/${c.coverage.heats_detected} heats matched (${pct(c.coverage.share_furnace_kwh_matched)} of furnace kWh).`,
        ],
        metrics,
        provenances: uniqueProvenances([c.provenance, "assumption"]),
        uncertainty:
          lang === "ta"
            ? "சரிபார்க்கப்படாத மாதிரி பணித்தாள் (unverified) — அங்கீகரிக்கப்பட்ட CBAM சான்றிதழ் அல்ல. சார்ஜ் கலவை மற்றும் மகசூலை ஆலைப் பதிவேடுகளுடன் உறுதிப்படுத்தவும்."
            : "Simulated and unverified worksheet — not an accredited third-party CBAM report. Confirm charge mix, casting yield, and CN code with your customs broker.",
        dataStamp,
        evidenceLinks: [
          {
            label: lang === "ta" ? "கார்பன் பணித்தாள்" : "Open Carbon worksheet",
            to: `/carbon?product=${encodeURIComponent(c.product_key)}&period=${encodeURIComponent(c.period)}#carbon-passport`,
          },
          { label: lang === "ta" ? "அனுமானங்கள்" : "Assumptions register", to: "/evidence" },
        ],
        suggestedFollowUps: followUpsFor(lang, "carbon_cbam"),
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
          [{ label: lang === "ta" ? "சோலார் & கார்பன் குறைப்பு" : "Open Decarbonise", to: "/decarbonise#solar" }],
          dataStamp,
        );
      }

      const sel = r.selected;
      const oa = r.open_access;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "பரிந்துரைக்கப்பட்ட கூரை சோலார்" : "Rooftop solar size",
          value: `${num(sel.kwp)} kWp (roof limit ${num(r.solar.roof_limit_kwp)})`,
          provenance: r.solar.provenance,
        },
        {
          label: lang === "ta" ? "ஆண்டு சேமிப்பு" : "Annual saving",
          value: `${rs(sel.saving_rs_yr)}/yr (${pct(sel.self_share)} self-used)`,
          provenance: r.solar.provenance,
        },
        {
          label: lang === "ta" ? "பேபேக் & CO₂" : "Payback & CO₂",
          value: `${num(sel.payback_yr, 1)} yr · ${num(sel.t_co2_yr)} t CO₂/yr`,
          provenance: r.solar.provenance,
        },
        {
          label: lang === "ta" ? "ஓபன் ஆக்சஸ்" : "Open Access break-even",
          value: oa.eligible ? `${rs(oa.break_even_generator_rs_per_kwh, false, 2)}/kWh` : "Not eligible",
          provenance: oa.provenance,
        },
      ];

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `கூரை சோலார்: ${num(sel.kwp)} kWp (${rs(sel.saving_rs_yr)}/ஆண்டு)`
            : `Rooftop solar: ${num(sel.kwp)} kWp (${rs(sel.saving_rs_yr)}/yr)`,
        summary:
          lang === "ta"
            ? `உங்கள் கூரை வரம்பில் ${num(sel.kwp)} kWp சோலார் அமைத்தால் ஆண்டுக்கு சுமார் ${rs(sel.saving_rs_yr)} சேமிக்கலாம் (${num(sel.payback_yr, 1)} ஆண்டு பேபேக், ${pct(sel.self_share)} சுய-பயன்பாடு).`
            : `A ${num(sel.kwp)} kWp rooftop system (at the ${num(r.solar.roof_limit_kwp)} kWp roof limit) is modelled to save ${rs(sel.saving_rs_yr)}/yr with a ${num(sel.payback_yr, 1)}-year payback and ${pct(sel.self_share)} self-consumption.`,
        bullets: [
          lang === "ta"
            ? `ஆண்டு உற்பத்தி: ${num(sel.gen_kwh)} kWh · தவிர்க்கப்படும் CO₂: ${num(sel.t_co2_yr)} t/ஆண்டு.`
            : `Annual generation: ${num(sel.gen_kwh)} kWh/yr · ${num(sel.t_co2_yr)} t CO₂/yr avoided.`,
          lang === "ta"
            ? `ஓபன் ஆக்சஸ்: ${oa.eligible ? `தகுதியுள்ளது (${num(oa.covered_kwh_yr)} kWh/yr, பிரேக்-ஈவன் ${rs(oa.break_even_generator_rs_per_kwh, false, 2)}/kWh).` : "தகுதியில்லை."}`
            : `Open Access: ${oa.eligible ? `eligible (${num(oa.covered_kwh_yr)} kWh/yr covered; break-even generator tariff ${rs(oa.break_even_generator_rs_per_kwh, false, 2)}/kWh).` : "not eligible."}`,
        ],
        metrics,
        provenances: uniqueProvenances([r.provenance, r.solar.provenance]),
        uncertainty:
          lang === "ta"
            ? "மாடல் ஸ்கிரீனிங் மதிப்பீடுகள்; கூரை பரப்பு, நிழல் மற்றும் EPC மேற்கோள்களைத் தளத்தில் உறுதிப்படுத்த வேண்டும்."
            : "Modelled screening estimates; confirm roof strength, shading, EPC quotes, and DISCOM rules on site.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "சோலார் திட்டம்" : "Open Solar planner", to: "/decarbonise#solar" },
          { label: lang === "ta" ? "ஓபன் ஆக்சஸ்" : "Open Access", to: "/decarbonise#open-access" },
        ],
        suggestedFollowUps: followUpsFor(lang, "decarbonise_solar"),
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
          [{ label: lang === "ta" ? "மேலோட்டம்" : "Overview", to: "/" }],
          dataStamp,
        );
      }

      const t = p.tariff;
      const peakBands = t.bands
        .filter((b) => b.band === "peak")
        .map((b) => `${String(b.start_hour).padStart(2, "0")}:00–${String(b.end_hour).padStart(2, "0")}:00`)
        .join(" and ");
      const nightBands = t.bands
        .filter((b) => b.band === "night")
        .map((b) => `${String(b.start_hour).padStart(2, "0")}:00–${String(b.end_hour).padStart(2, "0")}:00`)
        .join(" and ");

      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "அடிப்படை மின் கட்டணம்" : "Energy rate",
          value: `${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}`,
          provenance: t.provenance,
        },
        {
          label: lang === "ta" ? "பீக் நேரங்கள் (+25%)" : "Peak hours (+25%)",
          value: peakBands || "—",
          provenance: t.provenance,
        },
        {
          label: lang === "ta" ? "இரவு சலுகை (−5%)" : "Night rebate (−5%)",
          value: nightBands || "—",
          provenance: t.provenance,
        },
        {
          label: lang === "ta" ? "டிமாண்ட் & 90% தளம்" : "Demand & 90% floor",
          value: `${rs(t.demand_rs_per_kva_month, false)}/kVA · floor ${num(t.demand_floor_kva)} kVA`,
          provenance: t.provenance,
        },
      ];

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? `${t.name} · ${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}`
            : `${t.name} · ${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}`,
        summary:
          lang === "ta"
            ? `அடிப்படை கட்டணம் ${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}. பீக் நேரங்கள் (+25%): ${peakBands}; இரவு சலுகை (−5%): ${nightBands}; டிமாண்ட் கட்டணம் ${rs(t.demand_rs_per_kva_month, false)}/kVA (90% தளம் ${num(t.demand_floor_kva)} kVA).`
            : `Base energy rate is ${rs(t.energy_rs_per_unit, false, 2)}/${t.billing_unit}. Peak hours (+25%) are ${peakBands}, night rebate (−5%) is ${nightBands}, and demand charge is ${rs(t.demand_rs_per_kva_month, false)}/kVA with a ${num(t.demand_floor_kva)} kVA floor (${pct(t.demand_floor_share, 0)} of ${num(p.contract_demand_kva)} kVA).`,
        bullets: [
          lang === "ta"
            ? `பவர் ஃபேக்டர் விதி: PF ${num(t.pf_penalty_below, 2)}-க்கு மேல் அபராதம் இல்லை; அதற்குக் கீழ் படிநிலை கட்டணம்.`
            : `Power factor: no penalty at or above ${num(t.pf_penalty_below, 2)}; tiered charge below.`,
          lang === "ta"
            ? `ஆலை விவரம்: ${p.name} (${p.city}), ${num(p.furnace.power_kw)} kW ஃபர்னஸ், ஷிஃப்ட் ${String(p.shift.start_hour).padStart(2, "0")}:00–${String(p.shift.end_hour).padStart(2, "0")}:00.`
            : `Plant setup: ${p.name} (${p.city}), ${num(p.furnace.power_kw)} kW furnace, shifts ${String(p.shift.start_hour).padStart(2, "0")}:00–${String(p.shift.end_hour).padStart(2, "0")}:00.`,
        ],
        metrics,
        provenances: ["assumption"],
        uncertainty:
          lang === "ta"
            ? "மின்சார வரி சேர்க்கப்படவில்லை; உங்கள் உண்மையான மின் கட்டண ரசீதில் கட்டணத்தை உறுதிப்படுத்தவும்."
            : "Electricity tax is excluded; verify billed rates and demand clauses on your own electricity bill.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "மேலோட்ட சுமை & டாரிஃப்" : "Overview load & tariff bands", to: "/#overview-load" },
          { label: lang === "ta" ? "அனுமானப் பதிவேடு" : "Assumptions register", to: "/evidence" },
        ],
        suggestedFollowUps: followUpsFor(lang, "tariff_plant"),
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
          [{ label: lang === "ta" ? "சான்று" : "Open Evidence", to: "/evidence#evidence-real" }],
          dataStamp,
        );
      }

      const rd = val.real_data;
      const metrics: AdvisorMetric[] = [
        {
          label: lang === "ta" ? "உண்மையான மீட்டர் தரவு (UCI)" : "Real measured data (UCI)",
          value: `${num(rd.dataset.rows)} rows (${rd.dataset.interval_min}-min)`,
          provenance: "measured",
        },
        {
          label: lang === "ta" ? "UCI பவர் ஃபேக்டர்" : "UCI billing PF",
          value: num(rd.power_factor.energy_weighted_pf, 3),
          provenance: "measured",
        },
        {
          label: lang === "ta" ? "UCI தினசரி பொருத்தம்" : "UCI daily fit",
          value: `CV ${pct(rd.mv.cv_rmse)} · ${rd.mv.ashrae.cv_rmse_ok ? "Met" : "Missed"}`,
          provenance: "measured",
        },
        {
          label: lang === "ta" ? "பதிவான அனுமானங்கள்" : "Assumptions listed",
          value: `${num(val.assumptions.length)} inputs`,
          provenance: "assumption",
        },
      ];

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? "உண்மையான தரவு vs மாதிரி ட்வின்"
            : "What is real vs simulated here",
        summary:
          lang === "ta"
            ? `கோயம்புத்தூர் ஆலையின் அனைத்து இயக்க எண்களும் மாதிரி டிஜிட்டல் ட்வின் தரவு (simulated) — எந்த இந்திய ஆலையிலும் இன்னும் கள சோதனை நடக்கவில்லை. உண்மையான அளவீடுகள் பொதுப் பதிவுகளிலிருந்து வருகின்றன: ஒரு கொரிய எஃகு ஆலையின் மீட்டர் (${num(rd.dataset.rows)} அளவீடுகள்), கசிவு சோதனைக்குப் பயன்படுத்திய ஒரு கம்பிரசர்.`
            : `All Coimbatore foundry numbers here are simulated — no Indian foundry has run UrjaLens yet. The real readings come from public records: a Korean steel plant's meter (${num(rd.dataset.rows)} readings) and a compressor used to test the leak check.`,
        bullets: [
          lang === "ta"
            ? `அளவிடப்பட்ட UCI தரவு: PF ${num(rd.power_factor.energy_weighted_pf, 3)}, இரவு அடிப்படை சுமை ${num(rd.idle_baseload.night_median_kw, 1)} kW; உற்பத்தி டன்னேஜ் இல்லாததால் தினசரி பொருத்தம் (CV ${pct(rd.mv.cv_rmse)}) 25% இலக்கை எட்டவில்லை.`
            : `Real Korean UCI steel-plant meters: PF ${num(rd.power_factor.energy_weighted_pf, 3)}, night idle ${num(rd.idle_baseload.night_median_kw, 1)} kW; without production tonnage, daily fit (CV ${pct(rd.mv.cv_rmse)}) missed the 25% target.`,
          `${leakCheckLine(lang)}.`,
          lang === "ta"
            ? `திட்டமிடல் சரிபார்ப்பு: ${num(val.scheduler.cases_checked)} சோதனைகளில் உகந்த தீர்வு உறுதி செய்யப்பட்டது.`
            : `Scheduler check: exact match verified across ${num(val.scheduler.cases_checked)} test cases.`,
        ],
        metrics,
        provenances: ["measured", "simulated", "modelled", "assumption"],
        uncertainty:
          lang === "ta"
            ? "கள சோதனைக்கு முன் உண்மையான மகசூல், மின் கட்டண ரசீது, தவறான எச்சரிக்கை விகிதம் மற்றும் உபகரண விலைகளை உறுதிப்படுத்த வேண்டும்."
            : "Still needing a real foundry pilot: actual casting yield, utility bill clauses, false-alarm rates, and supplier hardware quotes.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "உண்மையான தரவு சான்று" : "Open Evidence & real UCI check", to: "/evidence#evidence-real" },
          { label: lang === "ta" ? "சேமிப்பு & நிச்சயமற்ற வரம்பு" : "Inspect Savings uncertainty", to: "/savings#mv-verified" },
        ],
        suggestedFollowUps: followUpsFor(lang, "evidence_limits"),
        missingEndpoints: [],
      };
    }

    case "product_overview": {
      const p = snapshot.plant?.data;
      const ov = snapshot.overview?.data;
      const imp = snapshot.impact?.data;
      const channelCount = p ? p.channels.filter((c) => !c.id.startsWith("incomer")).length : 8;
      const openCount = ov?.action_totals.opportunity_root_causes ?? null;
      const annualRs = imp?.monte_carlo.bill_saved_rs.p50 ?? null;

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? "UrjaLens என்ன செய்கிறது?"
            : "What UrjaLens does for a foundry",
        summary:
          lang === "ta"
            ? `UrjaLens இரும்பு ஆலையின் ${num(channelCount)} மின் மீட்டர் பிரிவுகளைக் கண்காணித்து, நீண்ட ஃபர்னஸ் ஹோல்டிங், காற்று கசிவு, தேவையற்ற பம்ப் ஓட்டம் மற்றும் டிமாண்ட் உச்சங்களைக் கண்டறிகிறது. அதோடு பீக் நேரத்தைத் தவிர்க்கும் நாளைய ஹீட் திட்டம், சேமிப்புக் கணக்கு மற்றும் EU CBAM கார்பன் பணித்தாளையும் தருகிறது.`
            : `UrjaLens monitors ${num(channelCount)} foundry power channels to spot energy waste (long furnace holds, air leaks, idle pumps, and demand spikes), plans next-day heat starts around peak tariff hours, and tracks savings and export carbon worksheets. It is read-only and never controls the furnace.`,
        bullets: [
          lang === "ta"
            ? `தற்போதைய டெமோ ஆலையில்: ${openCount != null ? `${num(openCount)} திறந்த சேமிப்பு வேலைகள்` : "திறந்த வேலைகள்"}${annualRs != null ? ` · நடு மதிப்பீட்டில் ஆண்டுக்கு ${rs(annualRs)} சேமிப்பு (மாடல்)` : ""}.`
            : `In this demo plant: ${openCount != null ? `${num(openCount)} open waste fixes` : "active waste findings"}${annualRs != null ? ` and a middle estimate of ${rs(annualRs)} saved a year (modelled)` : ""}.`,
          lang === "ta"
            ? "ஹீட் எடை பதிவும் திட்ட அனுமதியும் மேற்பார்வையாளருக்கு எளிதான வாட்ஸ்அப்/குரல் வடிவத்தில் உள்ளன."
            : "Supervisors can review plans and log heat weights via the app or WhatsApp workflow.",
        ],
        metrics: [
          {
            label: lang === "ta" ? "கண்காணிக்கப்படும் பிரிவுகள்" : "Monitored circuits",
            value: `${num(channelCount)} channels`,
            provenance: "assumption",
          },
          {
            label: lang === "ta" ? "கட்டுப்பாட்டு முறை" : "Control mode",
            value: lang === "ta" ? "படிக்க மட்டுமே (Read-only)" : "Read-only (no machine control)",
            provenance: "assumption",
          },
        ],
        provenances: ["simulated", "modelled"],
        uncertainty:
          lang === "ta"
            ? "இந்த டெமோ மாதிரி கோயம்புத்தூர் ஆலையைக் காட்டுகிறது; இன்னும் எந்த இந்திய ஆலையிலும் நேரடி கள சோதனை நடக்கவில்லை."
            : "This demo shows a simulated Coimbatore foundry; no Indian foundry pilot has run yet.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "மேலோட்டம்" : "Open Overview", to: "/" },
          { label: lang === "ta" ? "சான்று & வரம்புகள்" : "What is real vs simulated", to: "/evidence#evidence-real" },
        ],
        suggestedFollowUps: followUpsFor(lang, "product_overview"),
        missingEndpoints: [],
      };
    }

    case "approval_control": {
      const act = snapshot.actions?.data;
      const ov = snapshot.overview?.data;
      const list = act?.actions ?? ov?.actions ?? [];
      const roles = [...new Set(list.map((f) => humanise(f.owner_role)))];

      return {
        id: nextId(),
        question,
        lang,
        classification,
        title:
          lang === "ta"
            ? "கட்டுப்பாடு இல்லை · மனித அனுமதி கட்டாயம்"
            : "No furnace control — humans approve every plan and action",
        summary:
          lang === "ta"
            ? `இல்லை: UrjaLens ஃபர்னஸையோ வேறு எந்த இயந்திரத்தையோ இயக்காது, நிறுத்தாது, மாற்றாது. அடுத்த ஹீட் திட்டத்தை ஆலை உரிமையாளர் அல்லது ஷிஃப்ட் மேற்பார்வையாளர் அனுமதித்த பிறகே தளத்தில் எதுவும் மாறும்.`
            : `No: UrjaLens never starts, stops or changes the furnace or any other machine. The plant owner or shift supervisor reviews and approves the next heat plan before anything changes on the floor.`,
        bullets: [
          lang === "ta"
            ? `திட்ட அனுமதி: Scheduler பக்கத்தில் ஹீட் தொடக்க நேரங்களை மேற்பார்வையாளர் அல்லது உரிமையாளர் சரிபார்த்து அனுமதிக்கிறார்.`
            : `Schedule approval: the owner or production supervisor reviews and approves the start times on the Scheduler page.`,
          lang === "ta"
            ? `வேலைப் பொறுப்பாளர்கள்: ஒவ்வொரு எச்சரிக்கையும் ${roles.length > 0 ? roles.join(", ") : "உற்பத்தி, பராமரிப்பு, மின்சாரம்"} குழுக்களுக்குப் பிரித்து வழங்கப்படும்.`
            : `Action ownership: open fixes are assigned by role (${roles.length > 0 ? roles.join(", ") : "Production, Maintenance, Electrical"}) and closed by staff after checking on site.`,
        ],
        metrics: [
          {
            label: lang === "ta" ? "ஃபர்னஸ் கட்டுப்பாடு" : "Furnace / PLC control",
            value: lang === "ta" ? "இல்லை (படிக்க மட்டுமே)" : "None (read-only)",
            provenance: "assumption",
          },
          {
            label: lang === "ta" ? "திட்ட அனுமதி" : "Who approves plans",
            value: lang === "ta" ? "உரிமையாளர் / மேற்பார்வையாளர்" : "Owner / Shift supervisor",
            provenance: "assumption",
          },
        ],
        provenances: ["assumption"],
        uncertainty:
          lang === "ta"
            ? "டெமோ பயன்முறையில் திட்ட அனுமதிகள் இந்த உலாவி அமர்வில் மட்டுமே சேமிக்கப்படும்."
            : "In this demo, plan approvals stay inside your browser session and never send commands to equipment.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "திட்டமிடல் & அனுமதி" : "Open Scheduler approval", to: "/scheduler#schedule-controls" },
          { label: lang === "ta" ? "வேலைப் பொறுப்புகள்" : "View action owners", to: "/actions#action-inbox" },
        ],
        suggestedFollowUps: followUpsFor(lang, "approval_control"),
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
            ? "ஹீட் பதிவு: குரல் அல்லது கைமுறை → வாட்ஸ்அப்"
            : "Heat logging: voice or manual → WhatsApp",
        summary:
          lang === "ta"
            ? "டேப்பிங் முடிந்ததும் `H 7 SG 1450` வடிவத்தில் ஹீட் எண், கிரேடு (SG அல்லது FG), மற்றும் எடையை (500–3,000 கிலோ) பதிவு செய்யலாம். இந்தப் பக்கத்தில் உள்ள குரல்/கைமுறை அட்டையில் சரிபார்த்து வாட்ஸ்அப் சிமுலேட்டருக்கு அனுப்பவும்."
            : "After tapping, log heat number, grade (SG or FG), and weight (500–3,000 kg) as `H 7 SG 1450`. Review it in the Voice & Manual Heat Logger card here before sending to the WhatsApp simulator.",
        bullets: [
          lang === "ta"
            ? "வடிவம்: `H <ஹீட் எண்> <SG|FG> <கிலோ>` — உதா: `H 7 SG 1450`."
            : "Format: `H <heat_no> <SG|FG> <weight_kg>` — e.g. `H 7 SG 1450` (SG = SG500-7, FG = FG260).",
          lang === "ta"
            ? mode === "preview"
              ? "தற்போது டெமோ முன்னோட்ட முறை — இந்த உலாவி அமர்வில் மட்டுமே தெரியும்."
              : "தற்போது நேரடி பதிவு முறை."
            : mode === "preview"
              ? "Currently in preview mode — logs stay in this browser session."
              : "Currently in commit mode.",
        ],
        metrics: [
          {
            label: lang === "ta" ? "வாட்ஸ்அப் வடிவம்" : "Log format",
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
            ? "சத்தமான ஃபர்னஸ் தளத்தில் குரல் அங்கீகாரம் எண்களைத் தவறாகப் புரிந்துகொள்ளலாம்; அனுப்பும் முன் சரிபார்க்கவும்."
            : "Speech recognition can mishear digits near a furnace; always check the heat number, grade, and weight before sending.",
        dataStamp,
        evidenceLinks: [
          { label: lang === "ta" ? "ஹீட் பட்டியல்" : "Open Heats", to: "/heats" },
          {
            label: lang === "ta" ? "வாட்ஸ்அப் சிமுலேட்டர்" : "Open WhatsApp simulator",
            to: "/advisor",
            kind: "whatsapp",
            whatsappIntent: { text: "help" },
          },
        ],
        suggestedFollowUps: followUpsFor(lang, "voice_log_help"),
        missingEndpoints: [],
      };
    }

    default:
      return buildDeclineAnswer(question, lang, classification, declineSentence(classification, lang), dataStamp);
  }
}
