/**
 * Every topic the Advisor can answer. The trained classifier picks one of these (or "decline").
 * Each row: the report it opens, and one full question that is sure to reach it. That question
 * is also what the page says it is answering. A test asks every one of them.
 */
import type { AdvisorAsk, AdvisorIntentId, AdvisorLang } from "./types.ts";

type Two = Record<AdvisorLang, string>;
export interface Topic {
  intent: Exclude<AdvisorIntentId, "unsupported">;
  ask: AdvisorAsk | null;
  question: Two;
}

const topic = (
  intent: Topic["intent"], ask: AdvisorAsk | null, en: string, ta: string,
): Topic => ({ intent, ask, question: { en, ta } });

export const TOPICS = {
  bill_why: topic("bill_drivers", null, "Why is my bill so high?", "என் மின் கட்டணம் ஏன் இவ்வளவு அதிகம்?"),
  bill_amount: topic("bill_drivers", "bill_amount", "How much is our electricity bill?", "மாத மின் கட்டணம் எவ்வளவு?"),
  savings: topic("savings_mv", null, "How much did we save this month?", "இந்த மாதம் எவ்வளவு மின்சாரம் சேமித்தோம்?"),
  savings_proof: topic("savings_mv", "savings_proof", "How do you prove a saving?", "சேமிப்பை எப்படிக் கணக்கிடுகிறீர்கள்?"),
  improving: topic("savings_mv", "improving", "Are we using less power than before?", "முன்பை விட மின்சாரம் குறைவாகப் பயன்படுத்துகிறோமா?"),
  payback: topic("impact_annual", null, "How long is the payback?", "பேபேக் எத்தனை மாதம்?"),
  yearly: topic("impact_annual", "yearly_saving", "How much can we save in a year?", "ஆண்டுக்கு எவ்வளவு சேமிக்கலாம்?"),
  price: topic("price_capex", null, "What does UrjaLens cost?", "UrjaLens விலை என்ன?"),
  tariff: topic("tariff_plant", null, "What does one unit of electricity cost?", "ஒரு யூனிட் மின்சார விலை என்ன?"),
  peak_hours: topic("tariff_plant", "peak_hours", "When are the peak hours?", "பீக் நேரம் எப்போது?"),
  cheap_hours: topic("tariff_plant", "cheap_hours", "When is electricity cheapest?", "மின்சாரம் எப்போது மலிவு?"),
  melt_when: topic("tariff_plant", "melt_when", "When should we melt?", "எப்போது உருக்குவது நல்லது?"),
  melt_time: topic("melt_time", null, "What does it cost to melt in the peak hours?", "பீக் நேரத்தில் உருக்கினால் எவ்வளவு கூடுதல் செலவு?"),
  demand: topic("demand_charge", null, "How close are we to the contract demand?", "கான்ட்ராக்ட் டிமாண்டுக்கு எவ்வளவு அருகில் இருக்கிறோம்?"),
  pf: topic("machine_status", null, "How is our power factor?", "பவர் ஃபேக்டர் எவ்வளவு?"),
  machine_rank: topic("machine_ranking", null, "Which machine wastes most power?", "எந்த இயந்திரம் அதிக மின்சாரத்தை வீணடிக்கிறது?"),
  machine: topic("machine_status", null, "Is my compressor leaking?", "கம்பிரசரில் காற்று கசிவு உள்ளதா?"),
  leak_check: topic("leak_check", null, "How well does the leak check work?", "கசிவு எச்சரிக்கையை நம்பலாமா?"),
  today: topic("today_summary", null, "How did today go?", "இன்று உற்பத்தி எப்படி?"),
  worst_heat: topic("heat_lookup", "worst_heat", "Which was the worst heat today?", "இன்று மோசமான ஹீட் எது?"),
  best_heat: topic("heat_lookup", "best_heat", "Which was the best heat today?", "இன்று சிறந்த ஹீட் எது?"),
  hold: topic("lead_heat", null, "How much did furnace waiting waste today?", "இன்று ஹோல்டிங்கில் எவ்வளவு வீண்?"),
  late_moulds: topic("lab_what_if", null, "What if the moulds are late?", "மோல்டு தாமதமானால் என்ன செய்வது?"),
  fix: topic("actions_waste", null, "What should we fix first?", "முதலில் எதைச் சரிசெய்ய வேண்டும்?"),
  plan: topic("schedule_plan", null, "When does the first heat start in the next plan?", "அடுத்த திட்டத்தில் முதல் ஹீட் எப்போது?"),
  sec: topic("heats_sec", null, "How much energy does each grade use per tonne?", "ஒரு டன்னுக்கு எவ்வளவு மின்சாரம்?"),
  lining: topic("about", "lining", "Will waiting damage the furnace lining?", "காத்திருந்தால் ஃபர்னஸ் லைனிங் பாதிக்குமா?"),
  log: topic("voice_log_help", null, "How do I log a heat?", "ஹீட்டை எப்படிப் பதிவு செய்வது?"),
  carbon: topic("carbon_cbam", null, "What is our carbon per tonne of castings?", "எங்கள் கார்பன் அளவு என்ன?"),
  solar: topic("decarbonise_solar", null, "How much solar fits on our roof?", "எங்கள் கூரைக்கு எவ்வளவு சோலார் பொருந்தும்?"),
  real: topic("evidence_limits", null, "Is this real data or simulated?", "இது உண்மையான தரவா, மாதிரி தரவா?"),
  product: topic("product_overview", null, "What does UrjaLens do?", "UrjaLens என்ன செய்யும்?"),
  control: topic("approval_control", null, "Does it control the furnace?", "இது ஃபர்னஸைக் கட்டுப்படுத்துமா?"),
  customers: topic("about", "customers", "Is any factory using UrjaLens?", "எந்த ஆலை இதைப் பயன்படுத்துகிறது?"),
  privacy: topic("about", "privacy", "Who can see my data?", "என் தரவை யார் பார்ப்பார்கள்?"),
  schneider: topic("about", "schneider", "How is this different from a meter?", "சாதாரண மீட்டருக்கும் இதற்கும் என்ன வித்தியாசம்?"),
  uses_ai: topic("about", "uses_ai", "How are these answers made?", "இந்தப் பதில்கள் எப்படி உருவாகின்றன?"),
  made_by: topic("about", "made_by", "Who made this?", "இதை உருவாக்கியது யார்?"),
  no_app: topic("about", "no_app", "Does the supervisor need an app?", "மேற்பார்வையாளருக்கு ஆப் தேவையா?"),
  how_to_start: topic("about", "how_to_start", "How do we get started?", "எப்படித் தொடங்குவது?"),
  study: topic("about", "study", "What does the ₹25,000 study give me?", "₹25,000 ஆய்வில் என்ன கிடைக்கும்?"),
  safe_limit: topic("about", "safe_limit", "How long is it safe to hold molten metal?", "உருகிய உலோகத்தை எவ்வளவு நேரம் வைப்பது பாதுகாப்பானது?"),
  after_fee: topic("impact_annual", "after_fee", "Is the saving before or after the software fee?", "சேமிப்பு மென்பொருள் கட்டணத்திற்கு முன்பா பின்பா?"),
  guarantee: topic("impact_annual", "guarantee", "Is the saving guaranteed?", "சேமிப்புக்கு உத்தரவாதம் உண்டா?"),
  typed_text: topic("about", "typed_text", "Where does my question go?", "நான் கேட்கும் கேள்வி எங்கே போகிறது?"),
  phone_yes: topic("approval_control", "phone_yes", "Does a yes on the phone start the furnace?", "போனில் ஆம் என்றால் ஃபர்னஸ் தொடங்குமா?"),
  no_reply: topic("about", "no_reply", "What if the supervisor ignores the message?", "மேற்பார்வையாளர் பதிலளிக்காவிட்டால் என்ன ஆகும்?"),
  whatsapp_real: topic("about", "whatsapp_real", "Does it message real WhatsApp numbers?", "உண்மையான வாட்ஸ்அப் எண்ணுக்குச் செய்தி போகுமா?"),
  offline: topic("about", "offline", "What if the internet drops?", "இணையம் துண்டித்தால் என்ன ஆகும்?"),
  decision: topic("about", "decision", "What decision does this help with?", "இது எந்த முடிவை எடுக்க உதவுகிறது?"),
  plant_size: topic("about", "plant_size", "What plant is modelled here, and how big is it?", "இங்கே எந்த ஆலை மாதிரியாக உள்ளது, அது எவ்வளவு பெரியது?"),
  same_output: topic("schedule_plan", "same_output", "Does the cheaper plan make the same tonnage?", "மலிவான திட்டத்திலும் அதே டன் உற்பத்தி வருமா?"),
  overtime: topic("schedule_plan", "plan_hours", "Does the cheaper plan need overtime?", "மலிவான திட்டத்திற்கு ஓவர்டைம் தேவையா?"),
  all_night: topic("schedule_plan", "all_night", "Why not do all the melts at night?", "எல்லா ஹீட்களையும் இரவில் ஏன் உருக்கக்கூடாது?"),
  cost_tonne: topic("heats_sec", "cost_tonne", "What does the power for one tonne cost?", "ஒரு டன் உருக்க மின்சாரச் செலவு எவ்வளவு?"),
  costliest_heat: topic("heat_lookup", "costliest_heat", "Which heat cost most per tonne today?", "இன்று டன்னுக்கு அதிகச் செலவான ஹீட் எது?"),
  sec_target: topic("heats_sec", "sec_target", "What is a good kWh per tonne for this plant?", "இந்த ஆலைக்கு டன்னுக்கு எத்தனை kWh நல்லது?"),
  other_plants: topic("about", "other_plants", "Does it work outside the demo?", "டெமோவுக்கு வெளியே இது வேலை செய்யுமா?"),
  first_meters: topic("about", "first_meters", "Which Schneider meters come first?", "முதலில் எந்த Schneider மீட்டர்கள் தேவை?"),
  cloud: topic("about", "cloud", "Does pilot data go to the cloud?", "கள சோதனைத் தரவு கிளவுடுக்குப் போகுமா?"),
  carbon_scope: topic("carbon_cbam", "carbon_scope", "What does the carbon number cover?", "கார்பன் எண்ணில் என்னென்ன அடங்கும்?"),
  tariff_change: topic("about", "tariff_change", "Does it update by itself when the tariff changes?", "மின் கட்டணம் மாறினால் இது தானாக மாறுமா?"),
  missing_readings: topic("about", "missing_readings", "What if meter readings are missing?", "மீட்டர் அளவீடுகள் விடுபட்டால் என்ன ஆகும்?"),
  keep_plan: topic("approval_control", "keep_plan", "When does it say keep the plan?", "திட்டத்தை மாற்ற வேண்டாம் என்று எப்போது சொல்லும்?"),
  say_no: topic("approval_control", "say_no", "How does the supervisor say no?", "மேற்பார்வையாளர் எப்படி மறுப்பார்?"),
  check_saving: topic("savings_mv", "check_saving", "How do we check a saving next month?", "அடுத்த மாதம் சேமிப்பை எப்படிச் சரிபார்ப்பது?"),
  month_money: topic("savings_mv", "month_money", "How many rupees is the saving in a month?", "மாதம் எத்தனை ரூபாய் சேமிப்பு?"),
  today_saving: topic("savings_mv", "today_saving", "How much did we save today?", "இன்று எவ்வளவு சேமித்தோம்?"),
  timing_saving: topic("impact_annual", "timing_saving", "How much of the saving is from timing alone?", "நேர மாற்றத்தால் மட்டும் எவ்வளவு சேமிப்பு?"),
  cut_output: topic("about", "cut_output", "Does it cut production?", "இதனால் உற்பத்தி குறையுமா?"),
  stop_at_peak: topic("about", "stop_at_peak", "What about stopping the furnace at peak?", "பீக் நேரத்தில் ஃபர்னஸை நிறுத்தினால் என்ன?"),
} as const satisfies Record<string, Topic>;

export type TopicId = keyof typeof TOPICS;
export const TOPIC_IDS = Object.keys(TOPICS) as TopicId[];

/** Topics whose answers cover each other: doubt between two of these is not a doubt about the answer. */
const GROUPS: readonly (readonly TopicId[])[] = [
  ["tariff", "peak_hours", "cheap_hours", "melt_when", "melt_time"],
  ["bill_why", "bill_amount"],
  ["payback", "yearly"],
  ["savings", "month_money"],
  ["savings", "improving"],
  ["savings_proof", "check_saving"],
  ["worst_heat", "hold"],
  ["worst_heat", "costliest_heat"],
  ["machine_rank", "fix"],
  ["machine", "leak_check"],
  // "No plant uses it yet, and this foundry is simulated" is the answer to both.
  ["real", "customers"],
  ["control", "phone_yes"],
  ["sec", "sec_target"],
  ["sec", "cost_tonne"],
  ["carbon", "carbon_scope"],
  ["privacy", "cloud"],
  ["study", "how_to_start"],
];
export const related = (a: TopicId, b: TopicId): boolean => a === b || GROUPS.some((g) => g.includes(a) && g.includes(b));
