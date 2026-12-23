/** What a decline says, and which questions are offered after any answer. */
import type { AdvisorFollowUp, AdvisorIntentId, AdvisorLang, ClassificationResult } from "./types.ts";

type Key =
  | "bill" | "machine" | "leak" | "saved" | "plan" | "worst" | "real" | "peak" | "payback"
  | "price" | "headroom" | "fix" | "solar" | "carbon" | "melt" | "today" | "grade";

/** Every question here is checked by a test: it must get a real answer. */
export const QUESTIONS: Record<Key, Record<AdvisorLang, string>> = {
  bill: { en: "Why is my bill so high?", ta: "என் மின் கட்டணம் ஏன் இவ்வளவு அதிகம்?" },
  machine: { en: "Which machine wastes most power?", ta: "எந்த இயந்திரம் அதிக மின்சாரத்தை வீணடிக்கிறது?" },
  leak: { en: "Is my compressor leaking?", ta: "கம்பிரசரில் காற்று கசிவு உள்ளதா?" },
  saved: { en: "How much did we save this month?", ta: "இந்த மாதம் எவ்வளவு மின்சாரம் சேமித்தோம்?" },
  plan: { en: "When does the first heat start in the next plan?", ta: "அடுத்த திட்டத்தில் முதல் ஹீட் எப்போது?" },
  worst: { en: "Which was the worst heat today?", ta: "இன்று மோசமான ஹீட் எது?" },
  real: { en: "Is this real data or simulated?", ta: "இது உண்மையான தரவா, மாதிரி தரவா?" },
  peak: { en: "When are the peak hours?", ta: "பீக் நேரம் எப்போது?" },
  payback: { en: "How long is the payback?", ta: "பேபேக் எத்தனை மாதம்?" },
  price: { en: "What does UrjaLens cost?", ta: "UrjaLens விலை என்ன?" },
  headroom: { en: "How close are we to the contract demand?", ta: "கான்ட்ராக்ட் டிமாண்டைத் தாண்டினால் என்ன ஆகும்?" },
  fix: { en: "What should we fix first?", ta: "முதலில் எதைச் சரிசெய்ய வேண்டும்?" },
  solar: { en: "How much solar fits on our roof?", ta: "எங்கள் கூரைக்கு எவ்வளவு சோலார் பொருந்தும்?" },
  carbon: { en: "What is our carbon per tonne of castings?", ta: "எங்கள் கார்பன் அளவு என்ன?" },
  melt: { en: "Can I melt at 7 pm?", ta: "இரவு 7 மணிக்கு உருக்கலாமா?" },
  today: { en: "How did today go?", ta: "இன்று உற்பத்தி எப்படி?" },
  grade: { en: "How much energy does each grade use per tonne?", ta: "ஒரு டன்னுக்கு எவ்வளவு மின்சாரம்?" },
};

const START: readonly Key[] = ["bill", "machine", "payback"];

const NEXT: Partial<Record<AdvisorIntentId, readonly Key[]>> = {
  bill_drivers: ["machine", "fix", "peak"],
  demand_charge: ["fix", "peak", "bill"],
  machine_ranking: ["fix", "leak", "bill"],
  machine_status: ["machine", "fix", "today"],
  today_summary: ["worst", "fix", "plan"],
  lead_heat: ["worst", "fix", "plan"],
  heat_lookup: ["grade", "today", "plan"],
  lab_what_if: ["plan", "worst", "melt"],
  actions_waste: ["machine", "leak", "payback"],
  schedule_plan: ["peak", "melt", "worst"],
  savings_mv: ["payback", "fix", "real"],
  heats_sec: ["worst", "saved", "carbon"],
  carbon_cbam: ["solar", "grade", "real"],
  decarbonise_solar: ["carbon", "bill", "payback"],
  tariff_plant: ["melt", "plan", "headroom"],
  melt_time: ["peak", "plan", "headroom"],
  impact_annual: ["price", "saved", "fix"],
  price_capex: ["payback", "saved", "real"],
  evidence_limits: ["saved", "leak", "payback"],
  leak_check: ["leak", "real", "fix"],
  about: ["price", "payback", "real"],
  product_overview: ["machine", "bill", "payback"],
  approval_control: ["plan", "fix", "price"],
  voice_log_help: ["worst", "today", "plan"],
};

/** A plant word: how to name it back, and the questions closest to it. */
const TOPICS: Record<string, [en: string, ta: string, keys: readonly Key[]]> = {
  furnace: ["the furnace", "ஃபர்னஸ்", ["worst", "melt", "plan"]],
  heat: ["heats", "ஹீட்", ["worst", "today", "grade"]],
  melt: ["melting", "உருக்குதல்", ["melt", "peak", "plan"]],
  hold: ["holding", "ஹோல்டிங்", ["worst", "fix", "today"]],
  mould: ["moulds", "மோல்டு", ["worst", "plan", "today"]],
  grade: ["iron grades", "கிரேடு", ["grade", "worst", "carbon"]],
  perton: ["energy per tonne", "டன்னுக்கு மின்சாரம்", ["grade", "worst", "carbon"]],
  tonne: ["tonnes", "டன்", ["grade", "today", "carbon"]],
  kwh: ["energy units", "யூனிட்", ["machine", "bill", "grade"]],
  compressor: ["the compressor", "கம்பிரசர்", ["leak", "machine", "fix"]],
  leak: ["air leaks", "காற்று கசிவு", ["leak", "machine", "fix"]],
  cooling: ["the cooling tower", "குளிரூட்டும் டவர்", ["machine", "fix", "bill"]],
  dust: ["the dust collector", "தூசி சேகரிப்பான்", ["machine", "fix", "bill"]],
  sand: ["the sand plant", "மணல் ஆலை", ["machine", "headroom", "fix"]],
  fettling: ["fettling", "ஃபெட்லிங்", ["machine", "fix", "bill"]],
  lighting: ["lighting", "விளக்குகள்", ["machine", "fix", "bill"]],
  pf: ["power factor", "பவர் ஃபேக்டர்", ["bill", "headroom", "peak"]],
  demand: ["contract demand", "கான்ட்ராக்ட் டிமாண்ட்", ["headroom", "bill", "peak"]],
  tariff: ["the tariff", "மின் கட்டணம்", ["peak", "bill", "melt"]],
  peak: ["peak hours", "பீக் நேரம்", ["peak", "melt", "plan"]],
  bill: ["the bill", "மின் ரசீது", ["bill", "peak", "fix"]],
  payback: ["payback", "பேபேக்", ["payback", "price", "saved"]],
  savings: ["savings", "சேமிப்பு", ["saved", "payback", "fix"]],
  montecarlo: ["the savings range", "சேமிப்பு வரம்பு", ["payback", "saved", "real"]],
  solar: ["solar", "சோலார்", ["solar", "carbon", "bill"]],
  openaccess: ["open access", "ஓபன் ஆக்சஸ்", ["solar", "bill", "carbon"]],
  fuel: ["clean power", "எரிபொருள்", ["solar", "carbon", "bill"]],
  carbon: ["carbon", "கார்பன்", ["carbon", "solar", "grade"]],
  cbam: ["CBAM", "CBAM", ["carbon", "solar", "grade"]],
  schedule: ["the heat plan", "ஹீட் திட்டம்", ["plan", "peak", "melt"]],
  shift: ["shifts", "ஷிஃப்ட்", ["grade", "today", "plan"]],
  actions: ["open fixes", "வேலைகள்", ["fix", "machine", "saved"]],
  kit: ["the meter kit", "மீட்டர் கிட்", ["price", "payback", "real"]],
  urjalens: ["UrjaLens", "UrjaLens", ["price", "payback", "real"]],
  schneider: ["Schneider Electric", "Schneider Electric", ["price", "real", "payback"]],
  simulated: ["the simulated plant", "மாதிரி ஆலை", ["real", "saved", "payback"]],
  weightlog: ["heat logging", "ஹீட் பதிவு", ["today", "worst", "grade"]],
};

const asButton = (lang: AdvisorLang) => (key: Key): AdvisorFollowUp => ({ label: QUESTIONS[key][lang], question: QUESTIONS[key][lang] });

/** Three questions near the one just asked. */
export function followUpsFor(
  lang: AdvisorLang,
  intent: AdvisorIntentId,
  cls?: ClassificationResult,
): AdvisorFollowUp[] {
  const near = cls?.heard ? TOPICS[cls.heard]?.[2] : undefined;
  const keys = (intent === "unsupported" ? near : NEXT[intent]) ?? START;
  return keys.slice(0, 3).map(asButton(lang));
}

export function declineSentence(cls: ClassificationResult, lang: AdvisorLang): string {
  const ta = lang === "ta";
  const heard = cls.heard ?? "";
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
    case "out_of_domain":
      return ta ? "இந்த ஆலையின் மின்சாரம், இயந்திரங்கள், ஹீட்கள் பற்றி மட்டுமே என்னால் பதிலளிக்க முடியும்." : "I can only answer questions about this foundry's electricity, machines, heats and costs.";
    case "not_kept":
      return ta ? "அந்த விவரம் இங்குள்ள ஆலைத் தரவில் இல்லை, அதனால் ஊகிக்க மாட்டேன்." : "The plant data here doesn't hold that detail, so I won't guess.";
    case "no_context":
      return ta ? "எதைப் பற்றிக் கேட்கிறீர்கள் என்று தெரியவில்லை; இயந்திரம், ஹீட் அல்லது செலவைக் குறிப்பிட்டு முழுக் கேள்வியாகக் கேளுங்கள்." : "I can't tell what that refers to, so please name the machine, heat or cost you mean.";
    case "spelling":
      return ta ? `“${heard}” என்று கேட்டீர்களா? ஊகிக்காமல் கேட்கிறேன்.` : `Did you mean "${heard}"? I would rather ask than guess.`;
    case "partial": {
      const name = TOPICS[heard];
      if (name) return ta ? `${name[1]} பற்றிய கேள்வி என்று புரிகிறது, ஆனால் கேட்டது இந்த ஆலைத் தரவில் இல்லை.` : `I can see this is about ${name[0]}, but I don't have an answer to that in this plant's data.`;
    }
  }
  return ta ? "இந்த ஆலைத் தரவில் அதற்கான பதில் எனக்குக் கிடைக்கவில்லை, அதனால் ஊகிக்க மாட்டேன்." : "I couldn't match that to anything in this plant's data, so I won't guess.";
}
