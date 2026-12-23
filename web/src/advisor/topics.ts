/**
 * Every topic the Advisor can answer. The trained classifier picks one of these (or "decline").
 * Each row: the report it opens, how the reading is named back to the visitor, and one
 * question that is sure to reach it. A test asks every one of those questions.
 */
import type { AdvisorAsk, AdvisorIntentId, AdvisorLang } from "./types.ts";

type Two = Record<AdvisorLang, string>;
export interface Topic {
  intent: Exclude<AdvisorIntentId, "unsupported">;
  ask: AdvisorAsk | null;
  reading: Two;
  question: Two;
}

const topic = (
  intent: Topic["intent"], ask: AdvisorAsk | null, en: string, ta: string, qEn: string, qTa: string,
): Topic => ({ intent, ask, reading: { en, ta }, question: { en: qEn, ta: qTa } });

export const TOPICS = {
  bill_why: topic("bill_drivers", null, "why is the electricity bill high", "மின் கட்டணம் ஏன் அதிகம்", "Why is my bill so high?", "என் மின் கட்டணம் ஏன் இவ்வளவு அதிகம்?"),
  bill_amount: topic("bill_drivers", "bill_amount", "how much is the electricity bill", "மின் கட்டணம் எவ்வளவு", "How much is our electricity bill?", "மாத மின் கட்டணம் எவ்வளவு?"),
  savings: topic("savings_mv", null, "how much was saved this month", "இந்த மாதம் எவ்வளவு சேமிப்பு", "How much did we save this month?", "இந்த மாதம் எவ்வளவு மின்சாரம் சேமித்தோம்?"),
  savings_proof: topic("savings_mv", "savings_proof", "how a saving is worked out", "சேமிப்பு எப்படிக் கணக்கிடப்படுகிறது", "How do you prove a saving?", "சேமிப்பை எப்படிக் கணக்கிடுகிறீர்கள்?"),
  improving: topic("savings_mv", "improving", "is the plant doing better than before", "ஆலை முன்பை விட மேம்பட்டதா", "Are we using less power than before?", "முன்பை விட மின்சாரம் குறைவாகப் பயன்படுத்துகிறோமா?"),
  payback: topic("impact_annual", null, "when does it pay back", "முதலீடு எப்போது திரும்பும்", "How long is the payback?", "பேபேக் எத்தனை மாதம்?"),
  yearly: topic("impact_annual", "yearly_saving", "how much can be saved in a year", "ஆண்டுக்கு எவ்வளவு சேமிக்கலாம்", "How much can we save in a year?", "ஆண்டுக்கு எவ்வளவு சேமிக்கலாம்?"),
  price: topic("price_capex", null, "what UrjaLens costs", "UrjaLens விலை", "What does UrjaLens cost?", "UrjaLens விலை என்ன?"),
  tariff: topic("tariff_plant", null, "what a unit of electricity costs", "ஒரு யூனிட் மின்சார விலை", "What does one unit of electricity cost?", "ஒரு யூனிட் மின்சார விலை என்ன?"),
  peak_hours: topic("tariff_plant", "peak_hours", "when is power most expensive", "மின்சாரம் எப்போது விலை அதிகம்", "When are the peak hours?", "பீக் நேரம் எப்போது?"),
  cheap_hours: topic("tariff_plant", "cheap_hours", "when is power cheapest", "மின்சாரம் எப்போது மலிவு", "When is electricity cheapest?", "மின்சாரம் எப்போது மலிவு?"),
  melt_when: topic("tariff_plant", "melt_when", "what is the best time to melt", "உருக்க எது நல்ல நேரம்", "When should we melt?", "எப்போது உருக்குவது நல்லது?"),
  melt_time: topic("melt_time", null, "melting at a certain hour", "குறிப்பிட்ட நேரத்தில் உருக்குதல்", "Can I melt at 7 pm?", "இரவு 7 மணிக்கு உருக்கலாமா?"),
  demand: topic("demand_charge", null, "how close is the plant to its contract demand", "கான்ட்ராக்ட் டிமாண்ட் வரம்பு", "How close are we to the contract demand?", "கான்ட்ராக்ட் டிமாண்டைத் தாண்டினால் என்ன ஆகும்?"),
  pf: topic("machine_status", null, "how is the power factor", "பவர் ஃபேக்டர் நிலை", "How is our power factor?", "பவர் ஃபேக்டர் எவ்வளவு?"),
  machine_rank: topic("machine_ranking", null, "which machine wastes the most", "எந்த இயந்திரம் அதிகம் வீணாக்குகிறது", "Which machine wastes most power?", "எந்த இயந்திரம் அதிக மின்சாரத்தை வீணடிக்கிறது?"),
  machine: topic("machine_status", null, "how is that machine running", "அந்த இயந்திரத்தின் நிலை", "Is my compressor leaking?", "கம்பிரசரில் காற்று கசிவு உள்ளதா?"),
  leak_check: topic("leak_check", null, "how good is the leak check", "கசிவு சோதனை எவ்வளவு நம்பகம்", "How well does the leak check work?", "கசிவு எச்சரிக்கையை நம்பலாமா?"),
  today: topic("today_summary", null, "how did the day go", "அன்றைய உற்பத்தி நிலை", "How did today go?", "இன்று உற்பத்தி எப்படி?"),
  worst_heat: topic("heat_lookup", "worst_heat", "which heat was the worst", "எந்த ஹீட் மோசம்", "Which was the worst heat today?", "இன்று மோசமான ஹீட் எது?"),
  best_heat: topic("heat_lookup", "best_heat", "which heat was the best", "எந்த ஹீட் சிறந்தது", "Which was the best heat today?", "இன்று சிறந்த ஹீட் எது?"),
  hold: topic("lead_heat", null, "how much energy did furnace waiting waste", "ஃபர்னஸ் காத்திருப்பில் எவ்வளவு வீண்", "How much did furnace waiting waste today?", "இன்று ஹோல்டிங்கில் எவ்வளவு வீண்?"),
  late_moulds: topic("lab_what_if", null, "what if the moulds are late", "மோல்டுகள் தாமதமானால் என்ன", "What if the moulds are late?", "மோல்டு தாமதமானால் என்ன செய்வது?"),
  fix: topic("actions_waste", null, "what should be fixed", "எதைச் சரிசெய்ய வேண்டும்", "What should we fix first?", "முதலில் எதைச் சரிசெய்ய வேண்டும்?"),
  plan: topic("schedule_plan", null, "what is the next heat plan", "அடுத்த ஹீட் திட்டம்", "When does the first heat start in the next plan?", "அடுத்த திட்டத்தில் முதல் ஹீட் எப்போது?"),
  sec: topic("heats_sec", null, "how much power does a tonne take", "ஒரு டன்னுக்கு எவ்வளவு மின்சாரம்", "How much energy does each grade use per tonne?", "ஒரு டன்னுக்கு எவ்வளவு மின்சாரம்?"),
  lining: topic("about", "lining", "does waiting harm the furnace lining", "காத்திருப்பு லைனிங்கைப் பாதிக்குமா", "Will waiting damage the furnace lining?", "காத்திருந்தால் ஃபர்னஸ் லைனிங் பாதிக்குமா?"),
  log: topic("voice_log_help", null, "how to log a heat", "ஹீட்டை எப்படிப் பதிவு செய்வது", "How do I log a heat?", "ஹீட்டை எப்படிப் பதிவு செய்வது?"),
  carbon: topic("carbon_cbam", null, "what is the carbon figure", "கார்பன் அளவு", "What is our carbon per tonne of castings?", "எங்கள் கார்பன் அளவு என்ன?"),
  solar: topic("decarbonise_solar", null, "is solar worth it here", "இங்கே சோலார் பயனுள்ளதா", "How much solar fits on our roof?", "எங்கள் கூரைக்கு எவ்வளவு சோலார் பொருந்தும்?"),
  real: topic("evidence_limits", null, "is this data real", "இந்தத் தரவு உண்மையா", "Is this real data or simulated?", "இது உண்மையான தரவா, மாதிரி தரவா?"),
  product: topic("product_overview", null, "what UrjaLens does", "UrjaLens என்ன செய்கிறது", "What does UrjaLens do?", "UrjaLens என்ன செய்யும்?"),
  control: topic("approval_control", null, "who decides, and does it control machines", "யார் முடிவு செய்கிறார், இது இயந்திரங்களை இயக்குமா", "Does it control the furnace?", "இது ஃபர்னஸைக் கட்டுப்படுத்துமா?"),
  customers: topic("about", "customers", "is any plant using UrjaLens", "எந்த ஆலை UrjaLens பயன்படுத்துகிறது", "Is any factory using UrjaLens?", "எந்த ஆலை இதைப் பயன்படுத்துகிறது?"),
  privacy: topic("about", "privacy", "who sees your data", "உங்கள் தரவை யார் பார்ப்பார்கள்", "Who can see my data?", "என் தரவை யார் பார்ப்பார்கள்?"),
  schneider: topic("about", "schneider", "what it adds to a meter or to Schneider Electric tools", "மீட்டருக்கு மேல் இது தருவது", "How is this different from a meter?", "சாதாரண மீட்டருக்கும் இதற்கும் என்ன வித்தியாசம்?"),
  uses_ai: topic("about", "uses_ai", "was AI used here", "இதில் AI உள்ளதா", "Did AI build this?", "இதில் AI பயன்படுத்தப்பட்டதா?"),
  made_by: topic("about", "made_by", "who made UrjaLens", "UrjaLens-ஐ உருவாக்கியது யார்", "Who made this?", "இதை உருவாக்கியது யார்?"),
  no_app: topic("about", "no_app", "what the supervisor sees on the phone", "மேற்பார்வையாளருக்கு என்ன செய்தி வரும்", "Does the supervisor need an app?", "மேற்பார்வையாளருக்கு ஆப் தேவையா?"),
  how_to_start: topic("about", "how_to_start", "how to get started", "எப்படித் தொடங்குவது", "How do we get started?", "எப்படித் தொடங்குவது?"),
  safe_limit: topic("about", "safe_limit", "what is safe at the furnace", "ஃபர்னஸில் எது பாதுகாப்பானது", "How long is it safe to hold molten metal?", "உருகிய உலோகத்தை எவ்வளவு நேரம் வைப்பது பாதுகாப்பானது?"),
  after_fee: topic("impact_annual", "after_fee", "is the saving before or after the software fee", "சேமிப்பு மென்பொருள் கட்டணத்திற்கு முன்பா பின்பா", "Is the saving before or after the software fee?", "சேமிப்பு மென்பொருள் கட்டணத்திற்கு முன்பா பின்பா?"),
  guarantee: topic("impact_annual", "guarantee", "is the saving guaranteed", "சேமிப்புக்கு உத்தரவாதம் உண்டா", "Is the saving guaranteed?", "சேமிப்புக்கு உத்தரவாதம் உண்டா?"),
  typed_text: topic("about", "typed_text", "where your typed question goes", "நீங்கள் எழுதும் கேள்வி எங்கே போகிறது", "Where does my question go?", "நான் கேட்கும் கேள்வி எங்கே போகிறது?"),
  phone_yes: topic("approval_control", "phone_yes", "what a yes on the phone does", "போனில் ஆம் என்றால் என்ன நடக்கும்", "Does a yes on the phone start the furnace?", "போனில் ஆம் என்றால் ஃபர்னஸ் தொடங்குமா?"),
  no_reply: topic("about", "no_reply", "what happens if nobody replies", "யாரும் பதிலளிக்காவிட்டால் என்ன", "What if the supervisor ignores the message?", "மேற்பார்வையாளர் பதிலளிக்காவிட்டால் என்ன ஆகும்?"),
  whatsapp_real: topic("about", "whatsapp_real", "does it message real WhatsApp numbers", "உண்மையான வாட்ஸ்அப் எண்ணுக்குச் செய்தி போகுமா", "Does it message real WhatsApp numbers?", "உண்மையான வாட்ஸ்அப் எண்ணுக்குச் செய்தி போகுமா?"),
  offline: topic("about", "offline", "what if the internet drops", "இணையம் துண்டித்தால் என்ன", "What if the internet drops?", "இணையம் துண்டித்தால் என்ன ஆகும்?"),
} as const satisfies Record<string, Topic>;

export type TopicId = keyof typeof TOPICS;
export const TOPIC_IDS = Object.keys(TOPICS) as TopicId[];

/** Topics whose answers cover each other: doubt between two of these is not a reason to decline. */
const GROUPS: readonly (readonly TopicId[])[] = [
  ["tariff", "peak_hours", "cheap_hours", "melt_when", "melt_time"],
  ["tariff", "demand"],
  ["bill_why", "bill_amount"],
  ["payback", "yearly"],
  ["savings", "savings_proof", "improving"],
  ["worst_heat", "hold"],
  ["machine_rank", "fix"],
  ["machine", "machine_rank"],
  ["machine", "leak_check"],
  ["plan", "melt_when"],
  // "No plant uses it yet, and this foundry is simulated" is the answer to both.
  ["real", "customers"],
  ["product", "schneider"],
  // The bill answer names the machines that waste most.
  ["bill_why", "machine_rank"],
  ["yearly", "after_fee", "guarantee"],
  ["payback", "after_fee", "guarantee"],
  ["price", "after_fee"],
  ["privacy", "typed_text"],
  ["control", "phone_yes"],
  ["no_app", "no_reply"],
  ["no_app", "whatsapp_real"],
];
export const related = (a: TopicId, b: TopicId): boolean => a === b || GROUPS.some((g) => g.includes(a) && g.includes(b));
