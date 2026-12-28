/** What a decline says, and which questions are offered after any answer. */
import { answeredQuestion } from "./questions.ts";
import { TOPICS, TOPIC_IDS, type TopicId } from "./topics.ts";
import type { AdvisorAsk, AdvisorFollowUp, AdvisorIntentId, AdvisorLang, ClassificationResult } from "./types.ts";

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

/** After the questions people ask first, the natural next one. */
const AFTER: Partial<Record<AdvisorAsk, readonly TopicId[]>> = {
  decision: ["late_moulds", "keep_plan", "cut_output"],
  plant_size: ["real", "today", "bill_amount"],
  same_output: ["overtime", "all_night", "plan"],
  plan_hours: ["same_output", "all_night", "plan"],
  all_night: ["same_output", "stop_at_peak", "peak_hours"],
  cost_tonne: ["costliest_heat", "sec_target", "sec"],
  costliest_heat: ["cost_tonne", "worst_heat", "peak_hours"],
  worst_heat: ["costliest_heat", "hold", "plan"],
  sec_target: ["sec", "cost_tonne", "costliest_heat"],
  other_plants: ["leak_check", "real", "first_meters"],
  first_meters: ["price", "cloud", "how_to_start"],
  study: ["price", "first_meters", "check_saving"],
  how_to_start: ["study", "price", "first_meters"],
  cloud: ["privacy", "typed_text", "first_meters"],
  carbon_scope: ["carbon", "solar", "real"],
  tariff_change: ["tariff", "peak_hours", "plan"],
  missing_readings: ["check_saving", "savings", "real"],
  keep_plan: ["say_no", "cut_output", "no_reply"],
  say_no: ["no_reply", "keep_plan", "control"],
  check_saving: ["missing_readings", "savings", "savings_proof"],
  month_money: ["yearly", "check_saving", "payback"],
  today_saving: ["month_money", "hold", "plan"],
  timing_saving: ["yearly", "plan", "fix"],
  cut_output: ["same_output", "keep_plan", "late_moulds"],
  stop_at_peak: ["peak_hours", "all_night", "plan"],
};

/** Three questions near the one just asked. */
export function followUpsFor(lang: AdvisorLang, intent: AdvisorIntentId, cls?: ClassificationResult): AdvisorFollowUp[] {
  // A safety answer stands alone: no price or fix offered beside it.
  if (cls?.ask === "safe_limit") return [];
  if (intent === "unsupported") {
    // Best first, three of them.
    const ids = [...new Set([...(cls?.near ?? []), ...START])].slice(0, 3);
    return ids.map((id) => ({ label: QUESTIONS[id][lang], question: QUESTIONS[id][lang] }));
  }
  const now = cls && answeredQuestion(cls, lang);
  const ids = ((cls?.ask && AFTER[cls.ask]) || NEXT[intent] || START).filter((id) => id !== cls?.topic && QUESTIONS[id][lang] !== now);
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
  if (cls.guardReason === "unsure")
    return ta ? "நீங்கள் கேட்டது எனக்கு உறுதியாகப் புரியவில்லை. இவற்றில் ஒன்றைக் கேட்டீர்களா?" : "I am not sure what you mean. Did you mean one of these?";
  return ta ? "இந்த ஆலைத் தரவில் அதற்கான பதில் எனக்குக் கிடைக்கவில்லை, அதனால் ஊகிக்க மாட்டேன்." : "I couldn't match that to anything in this plant's data, so I won't guess.";
}
