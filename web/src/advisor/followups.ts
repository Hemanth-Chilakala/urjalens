/** What a decline says, and which questions are offered after any answer. */
import { TOPICS, TOPIC_IDS, type TopicId } from "./topics.ts";
import type { AdvisorFollowUp, AdvisorIntentId, AdvisorLang, ClassificationResult } from "./types.ts";

/** Every question here is checked by a test: it must get a real answer. */
export const QUESTIONS = Object.fromEntries(TOPIC_IDS.map((id) => [id, TOPICS[id].question])) as Record<TopicId, Record<AdvisorLang, string>>;

const START: readonly TopicId[] = ["bill_why", "machine_rank", "payback"];

const NEXT: Partial<Record<AdvisorIntentId, readonly TopicId[]>> = {
  bill_drivers: ["machine_rank", "fix", "peak_hours"],
  demand_charge: ["fix", "peak_hours", "bill_why"],
  machine_ranking: ["fix", "machine", "bill_why"],
  machine_status: ["machine_rank", "fix", "today"],
  today_summary: ["worst_heat", "fix", "plan"],
  lead_heat: ["worst_heat", "fix", "plan"],
  heat_lookup: ["sec", "today", "plan"],
  lab_what_if: ["plan", "worst_heat", "melt_time"],
  actions_waste: ["machine_rank", "machine", "payback"],
  schedule_plan: ["peak_hours", "melt_time", "worst_heat"],
  savings_mv: ["payback", "fix", "real"],
  heats_sec: ["worst_heat", "savings", "carbon"],
  carbon_cbam: ["solar", "sec", "real"],
  decarbonise_solar: ["carbon", "bill_why", "payback"],
  tariff_plant: ["melt_time", "plan", "demand"],
  melt_time: ["peak_hours", "plan", "demand"],
  impact_annual: ["price", "savings", "fix"],
  price_capex: ["payback", "savings", "real"],
  evidence_limits: ["savings", "machine", "payback"],
  leak_check: ["machine", "real", "fix"],
  about: ["price", "payback", "real"],
  product_overview: ["machine_rank", "bill_why", "payback"],
  approval_control: ["plan", "fix", "price"],
  voice_log_help: ["worst_heat", "today", "plan"],
};

/** Three questions near the one just asked. */
export function followUpsFor(lang: AdvisorLang, intent: AdvisorIntentId, cls?: ClassificationResult): AdvisorFollowUp[] {
  const ids = intent === "unsupported" ? [...new Set([...(cls?.near ?? []), ...START])] : (NEXT[intent] ?? START);
  return ids.slice(0, 3).map((id) => ({ label: QUESTIONS[id][lang], question: QUESTIONS[id][lang] }));
}

export function declineSentence(cls: ClassificationResult, lang: AdvisorLang): string {
  const ta = lang === "ta";
  if (cls.gap) return cls.gap;
  switch (cls.guardReason) {
    case "empty":
      return ta ? "ஆலையின் மின்சாரம், இயந்திரங்கள் அல்லது ஹீட்கள் பற்றி ஒரு கேள்வியைத் தட்டச்சு செய்யுங்கள்." : "Type a question about this plant's power, machines or heats.";
    case "secret":
      return ta ? "கடவுச்சொற்கள், சாவிகள், தனிப்பட்ட விவரங்கள் என்னிடம் இல்லை; இந்த ஆலையின் மின்சாரத் தரவை மட்டுமே நான் படிக்கிறேன்." : "I don't hold passwords, keys or private details; I only read this plant's energy data.";
    case "someone_else":
      return ta ? "இந்த மாதிரி ஆலையின் தரவு மட்டுமே என்னிடம் உள்ளது; வேறு நிறுவனத்தின் தரவு இல்லை." : "I only have data for this simulated foundry, not for any other company or person.";
    case "unsupported_action":
      if (cls.entities?.isHypothetical)
        return ta ? "அந்த மாற்றத்தின் விளைவை இங்குள்ள ஆலைத் தரவிலிருந்து கணக்கிட முடியாது." : "I can't work out the effect of that change from the plant data here.";
      return ta ? "ஆலைத் தரவைப் படித்து விளக்க மட்டுமே என்னால் முடியும்; இயந்திரங்களை இயக்கவோ, அமைப்புகளை மாற்றவோ, செய்தி அனுப்பவோ, சான்றிதழ் வழங்கவோ முடியாது." : "I only read and explain plant data, so I can't run machines, change settings, send messages or issue certificates.";
    case "no_files":
      return ta
        ? "என்னால் கோப்புகளை உருவாக்கவோ அனுப்பவோ முடியாது; ஆலைத் தரவைப் படித்து இங்கே விளக்க மட்டுமே முடியும். கார்பன் பக்கத்தில் PDF பணித்தாளும், Energy X-Ray பக்கத்தில் உங்கள் மீட்டர் கோப்பின் முடிவுகளும் பதிவிறக்கலாம்."
        : "I can't make or send files; I only read and explain the plant data here. You can download a PDF worksheet on the Carbon page, and your own meter file's results on the Energy X-Ray page.";
    case "out_of_domain":
      return ta ? "இந்த ஆலையின் மின்சாரம், இயந்திரங்கள், ஹீட்கள் பற்றி மட்டுமே என்னால் பதிலளிக்க முடியும்." : "I can only answer questions about this foundry's electricity, machines, heats and costs.";
    case "not_kept":
      return ta ? "அந்த விவரம் இங்குள்ள ஆலைத் தரவில் இல்லை, அதனால் ஊகிக்க மாட்டேன்." : "The plant data here doesn't hold that detail, so I won't guess.";
    case "no_context":
      return ta ? "எதைப் பற்றிக் கேட்கிறீர்கள் என்று தெரியவில்லை; இயந்திரம், ஹீட் அல்லது செலவைக் குறிப்பிட்டு முழுக் கேள்வியாகக் கேளுங்கள்." : "I can't tell what that refers to, so please name the machine, heat or cost you mean.";
  }
  return cls.near?.length
    ? ta ? "நீங்கள் கேட்டது எனக்கு உறுதியாகப் புரியவில்லை, அதனால் ஊகிக்க மாட்டேன்; அருகிலுள்ள கேள்விகள் கீழே." : "I'm not sure what you mean, so I won't guess; the closest questions I can answer are below."
    : ta ? "இந்த ஆலைத் தரவில் அதற்கான பதில் எனக்குக் கிடைக்கவில்லை, அதனால் ஊகிக்க மாட்டேன்." : "I couldn't match that to anything in this plant's data, so I won't guess.";
}
