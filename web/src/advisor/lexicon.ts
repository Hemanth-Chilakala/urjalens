/**
 * Word list for the Energy Advisor. A word points to a concept. The topic model (predict.ts) uses
 * the concepts with the words themselves; the answers use them for the exact thing asked.
 *
 * Each entry: [concept, English, Tanglish, Latin-script Hindi, Tamil-script stems].
 * Tamil stems match as prefixes because Tamil joins its case endings to the word.
 */
type Entry = readonly [concept: string, en: string, tg: string, hi: string, ta: string];

export const ENTRIES: readonly Entry[] = [
  // Power, tariff and bill
  ["energy", "electricity electric electrical power current energy unit eb load mains supply", "minsaram minsaaram karant kuranttu", "bijli bijlee", "மின்சார மின் கரண்ட் மின்னாற்றல் யூனிட்"],
  ["kwh", "kwh kw", "", "", ""],
  ["bill", "bill invoice statement", "billu", "", "பில் பில்லு"],
  ["tariff", "tariff tnerc tneb tnpdcl tod ht", "", "", "டாரிஃப்"],
  ["rate", "rate", "", "", "ரேட்"],
  ["charge", "charge", "kattanam", "shulk", "கட்டண"],
  ["peak", "peak", "", "", "பீக் உச்ச"],
  ["night", "night nighttime overnight midnight offpeak rebate", "iravu raathiri rathiri ratri", "raat", "இரவு சலுகை நள்ளிரவு राத்திரி ராத்திரி"],
  ["cheap", "cheap cheapest low least", "kammi kuraivu kuranja malivu", "sasta sasti saste kam", "மலிவ குறைந்த குறைவ கம்மி"],
  ["costly", "expensive costly costlier costliest high pricey shoot jumped rising increase big huge", "too adhigam athigam jaasthi jasthi jaasti jasti yeruthu", "mehnga mehngi mehenga mehngai zyada jyada badh badha", "அதிக உயர்"],
  ["avoid", "avoid", "thavirkka", "bachna", "தவிர்"],
  ["hours", "hour time timings slot", "neram neraththula mani manikku maniku manikki", "samay baje", "நேர மணி"],
  ["demand", "demand kva md", "", "", "டிமாண்ட் டிமாண்டு"],
  ["contract", "contract sanction allotted", "", "", "கான்ட்ராக்ட் ஒப்பந்த"],
  ["limit", "limit ceiling cap floor allowance threshold", "varambu", "seema", "வரம்ப"],
  ["exceed", "cross exceed breach over above beyond overshoot hit spike crossover surpass overshot", "thaandi thaandina thandina meeri", "paar", "தாண்ட மீற"],
  ["headroom", "headroom left remaining spare margin buffer", "meedhi micha", "", "மீத"],
  ["penalty", "penalty penalties surcharge", "abaradham", "jurmana", "அபராத"],
  ["risk", "risk risky danger", "aabathu abathu", "khatra", "ஆபத்த"],
  ["pf", "pf apfc capacitor kvar kvarh", "", "", ""],

  // Melting
  ["furnace", "furnace induction", "ulai", "bhatti", "ஃபர்னஸ் பர்னஸ் உலை"],
  ["heat", "heat batch", "", "", "ஹீட்"],
  ["melt", "melt remelt", "urukka urukku urukkalama", "pighla pighlana pighlao galana", "உருக்க உருக்கு மெல்ட்"],
  ["hold", "hold held wait idle delay", "kaathiruppu kathiruppu kaakka kaathirundhu", "intezaar intezar rukna ruka", "ஹோல்டிங் ஹோல்டிங்கில் காத்திரு தாமத"],
  ["mould", "mould mold", "achu", "sancha saancha", "மோல்டு மோல்ட் அச்சு மோல்ட"],
  ["grade", "grade fg260 sg500 sg500-7 fg sg ductile grey", "", "", "கிரேடு"],
  ["tonne", "tonne ton", "", "", "டன்"],
  ["shift", "shift", "", "paali", "ஷிஃப்ட் ஷிப்ட்"],
  ["lining", "lining refractory crucible", "", "", "லைனிங்"],
  ["casting", "casting castings metal iron", "irumbu", "loha dhalai", "வார்ப்ப இரும்ப"],

  // Machines
  ["machine", "machine motor equipment device", "iyandhiram iyanthiram", "yantra", "இயந்திர மெஷின் மோட்டார்"],
  ["compressor", "compressor", "compresser", "", "கம்பிரசர் கம்ப்ரசர் கம்ப்ரஸர் கம்பரசர்"],
  ["air", "air airline", "kaathu katru", "hawa", "காற்ற"],
  ["leak", "leak leakage leaky hiss hissing hole puncture", "kasivu kasiyuthu", "", "கசிவ கசிகிற கசிய லீக்"],
  ["cooling", "cooling chiller coolant pump tower", "", "", "குளிரூட்ட கூலிங் பம்ப்"],
  ["dust", "dust baghouse", "thoosi", "dhool", "தூசி"],
  ["sand", "sand", "manal", "ret", "மணல்"],
  ["fettling", "fettling shotblast blast", "", "", "ஃபெட்லிங்"],
  ["lighting", "light lamps fan", "vilakku", "batti", "விளக்க"],
  ["office", "office", "aluvalagam", "daftar", "அலுவலக"],
  ["filter", "filter filters bag collector", "", "", ""],
  ["waste", "waste wasteful wastage loss losing eat guzzler guzzling hog hungry consume consumption", "veen veenaana veenana veenadikkuthu", "barbad barbaad nuksan khaati khata", "வீண விரய"],

  // Work and plan
  ["actions", "action finding findings inbox alert interlock", "nadavadikkai", "", "நடவடிக்கை எச்சரிக்கை"],
  ["work", "task job", "velai", "", "வேலை"],
  ["fix", "fix repair priority mend servicing", "sari", "theek thik", "சரிசெய் பழுது"],
  ["first", "first", "mudhalla mudhal", "pehle pehla", "முதல"],
  ["reduce", "reduce cut lower bring", "kuraikka kuraikirathu kuraika", "ghatana ghatao ghataye", "குறைக்க"],
  ["schedule", "schedule plan planned planning optimised optimized timetable lineup roster agenda sequence", "thittam", "yojana", "திட்ட அட்டவணை"],
  ["production", "production produce output pour tap tapped", "urpathi", "utpadan", "உற்பத்தி"],

  // Money
  ["savings", "save savings avoided", "semippu semipu semikka micham michcham", "bachat bachaya bachayega bachega bachegi bacha bachi bachenge bachte bachta bachti", "சேமி மிச்ச"],
  ["cost", "cost price spend expense expenditure", "vilai selavu selavaagum", "daam kimat keemat kharcha kharch", "விலை செலவ"],
  ["money", "money cash rupee rs amount capital", "panam kaasu", "paisa paise rupaye", "பண காசு ரூபா ரூவா"],
  ["fee", "fee subscription saas", "", "", ""],
  ["invest", "invest investment capex upfront budget", "mudhaleedu", "nivesh lagat", "முதலீ"],
  ["back", "back recover recoup return", "thirumba thirumbi", "wapas vapas waapas", "திரும்ப"],
  ["payback", "payback roi breakeven amortise amortize", "", "vasool vasul", "பேபேக்"],
  ["kit", "kit hardware meter meters sensor", "", "", "கிட் மீட்டர்"],
  ["year", "year annual", "varusham varushathuku varudam varushathukku aandu", "saal salana", "ஆண்டு வருட"],
  ["period", "period", "", "", ""],
  ["month", "month", "maasam masam maadham maasathukku", "mahina mahine mahena", "மாத"],
  ["montecarlo", "p10 p50 p90", "", "", ""],
  ["worth", "worth worthwhile useful benefit", "payan", "fayda faida", "பயன லாப"],
  ["half", "half", "paadhi", "aadha aadhi", "பாதி"],

  // Carbon and clean power
  ["carbon", "carbon co2 co2e footprint emission", "karban", "", "கார்பன் உமிழ்"],
  ["cbam", "cbam eu europe european export 7307", "yetrumathi", "niryat", "சிபிஏஎம் ஏற்றுமதி"],
  ["solar", "solar kwp rooftop renewable pv photovoltaic", "", "", "சோலார் சூரிய சோலர்"],
  ["roof", "roof shed panel terrace", "koorai", "chhat", "கூரை"],
  ["fuel", "lpg cupola ladle fuel", "", "", "எரிபொருள்"],
  ["water", "water", "thanni", "paani", "தண்ணீர்"],

  // Trust, product, control
  ["urjalens", "urjalens urjalense urja", "", "", "உர்ஜாலென்ஸ்"],
  ["product", "product app software tool system platform solution dashboard website advisor", "", "", "ஆப் மென்பொருள்"],
  ["you", "you your yourself ur u", "neenga unga ungaloda ungal ungalukku nee", "aap aapka aapki aapke tum", "நீங்கள் உங்கள் நீங்க"],
  ["simulated", "simulation simulator twin dummy simulate", "", "", "மாதிரி"],
  ["real", "real genuine fake demo actual measured true authentic", "unmai unmaiya nijam nijama", "asli nakli sach", "உண்மை நிஜ"],
  ["evidence", "evidence proof prove proven validation validated test limits limitations assumption provenance uci korean", "", "saboot", "சான்ற ஆதார அனுமான"],
  ["trust", "trust accurate accuracy reliable reliably reliability sure certain confident confidence believe correct precise detector uncertainty", "nambalama nambalaama namba nichayam", "bharosa bharose pakka", "நம்ப துல்லிய நிச்சயம நம்பக"],
  ["data", "data reading readings file information info", "tharavu", "jaankari", "தரவ"],
  ["private", "privacy private secure security confidential safe shared sharing store upload leave", "", "surakshit gupt", "பாதுகாப்ப ரகசிய"],
  ["see", "see access view read look", "paarka paapa paappanga paarpanga", "dekh dekhega dekhta", "பார்ப்ப பார்க்க"],
  ["customer", "customer customers client installed deployed deployment pilot reference testimonial adopter adopters", "", "graahak grahak lagaya lagwaya", "வாடிக்கையாளர் நிறுவியிருக்க நிறுவியுள்ள"],
  ["install", "install installation setup", "", "lagana lagwana", "நிறுவ"],
  ["use", "use using user users adopted usage utilise", "payanpaduthu", "istemal istemaal", "பயன்படுத்த உபயோகி"],
  ["control", "control controlled controlling plc operate", "", "chalata", "கட்டுப்படுத்த"],
  ["auto", "automatic automatically automated auto itself", "thaana thaanaga", "khud", "தானாக"],
  ["switchoff", "", "", "", "நிறுத்த நிறுத்து ஆஃப் அணைக்க"],
  ["approve", "approve approval decide permission", "anumathi anumadhi", "manzoori faisla", "அனுமதி"],
  ["who_owner", "owner owns responsible incharge", "poruppu", "zimmedar", "பொறுப்ப"],
  ["log", "log logging record voice mic microphone speak format", "padhivu pathivu", "", "பதிவு குரல் மைக்"],
  ["whatsapp", "whatsapp message sms notification reply", "", "", "வாட்ஸ்அப்"],
  ["weight", "weight weigh kg", "edai", "vajan", "எடை"],
  ["ai", "ai chatgpt gpt llm ml gemini claude copilot", "", "", ""],
  ["schneider", "schneider ecostruxure", "", "", "ஷ்னைடர்"],
  ["different", "different difference differ better compare instead alternative", "vidhyasam", "alag farak", "வித்தியாச"],
  ["phone", "phone smartphone mobile handset", "", "", ""],
  ["supervisor", "supervisor operator worker workers", "", "", "மேற்பார்வையாளர்"],

  // Which day
  ["today", "today tonight", "indru inniku innaiku inraiku indraiku innaiki innikki innaikki inaiku", "aaj", "இன்ற இன்னிக் இன்னைக்கு இன்னை"],
  ["yesterday", "yesterday yday", "nethu netru nethikku nethiki neththu netthu nethikki", "", "நேற்ற நேத்த நேத்து"],
  ["tomorrow", "tomorrow tmrw tmr tomorow tommorow tomoro", "naalai naalaikku nalaiku naliku naalaiki naalaikki", "", "நாளை"],
  ["kal", "", "", "kal", ""],
  ["now", "now", "ippo ippothu", "abhi", "இப்போ"],

  // Extremes
  ["worst", "worst poorest longest most biggest largest top max maximum highest highly", "romba mosam mosamana mosamaana", "sabse kharab bura", "மோசம அதிகம மிகப்"],
  ["best", "best efficient lowest", "nalla sirantha", "accha achha", "சிறந்த நல்ல"],
];

/** Phrases that mean something their single words do not. Replaced by the concept first. */
export const PHRASES: readonly (readonly [RegExp, string])[] = [
  [/\b(h\s*\d{1,2}\s*(sg|fg)\s*\d{3,4})\b/g, "weightlog"],
  [/\b(power ?factor|reactive power)\b|பவர் ?ஃபேக்டர்/g, "pf"],
  [/\b(contract(ed)? (load|demand|demnd)|sanctioned (load|demand)|load limit|demand limit)\b/g, "demand contract"],
  [/\b(max(imum)? demand|apparent (power|load))\b/g, "demand"],
  [/\b(kwh ?\/ ?t(onne)?|(kwh|units?|power|electricity|energy) (per|for (each|every|one)) (good )?(tonn?e?s?)|specific energy|sec)\b|டன்னுக்கு (எவ்வளவு )?(மின்|யூனிட்)\S*|\boru ton(nu)?kku\b/g, "perton"],
  [/\b((money|paisa|paise|panam|kaasu|investment|cash|capital) (\S+ )?(back|wapas|vapas|vasool|vasul|thirumba|thirumbi|return\w*|recover\w*))\b|\b((recover|recoup|earn|get)\w* (\S+ ){0,3}(money|investment|cost|capital|back))\b|\bbreak ?even\b|(பண|முதலீ)\S*( \S+)? திரும்ப\S*|திரும்ப\S* (பண|முதலீ)\S*/g, "payback"],
  [/\b(by|on) (itself|its own|it self|their own|it own)\b|\b(apne aap|khud se|khud ba khud)\b/g, "auto"],
  [/\b((switch|turn|shut|power)(es|s|ing)? (\S+ ){0,3}?(off|down)|(off|band|bandh) (pannu\w*|panna\w*|pannidum|kar\w*)|trip)\b/g, "switchoff"],
  [/\bnight rebate\b/g, "night"],
  [/\boff ?peak\b/g, "night"],
  [/\b(sand (plant|mixer)|mou?lding line)\b/g, "sand"],
  [/\bshot ?blast\w*\b/g, "fettling"],
  [/\bdust (collector|colector|filter)\b/g, "dust"],
  [/\bcooling (tower|water|pump)s?\b/g, "cooling"],
  [/\bcompressed air\b/g, "compressor"],
  [/\bair (leak|leek|leakage|leaks|leeks)\b/g, "compressor leak"],
  [/\bm ?& ?v\b|\b(ipmvp|ashrae|nmbe|cv ?rmse)\b/g, "savings evidence"],
  [/\bopen access\b|ஓபன் ஆக்சஸ்/g, "openaccess"],
];

/** Filler words. A short question made only of these and a day or an hour follows on from the one before. */
export const NEUTRAL =
  "a an the is are was were be do does did it its that this then there so and or but if only just at in on of for to by with from about what " +
  "when where which who why how much many same please pls ok much we our i my me again else more less am pm oclock clock " +
  "enna eppo epdi yen evlo sollu appo illa ah ku la kya kab kaise kyun kitna kitne aur ka ki ke ko mein se hai tha";
export const NEUTRAL_TA =
  "என்ன எப்படி எப்போ எவ்வளவு எத்தனை எது எந்த எங்க என் எங்கள் நம் நான் நாம் இது இந்த இதில் இதன் இதை அது அந்த இவ்வளவு ஏன் யார் யாரு உள்ள இருக் இருந்த இரு இல்லை ஆக ஆன ஆகு ஆகும் வரு வந்த போ செய் செல் முடி வேண்டு சொல் காட்டு காண விவர நிலை ஆலை தொழிற்சாலை நிறுவன மற்றும் அல்லது ஒரு ஒன்று நாள் நாளு வார கடந்த இப்ப சரி நன்றாக ஓடு ஓடின இயங்கு காலை மாலை மதிய தொடங்க தொடக்க ஆரம்பி எடுக் ஆம் ஆவது வது முக்கிய காரண மொத்த சராசரி பட்டியல் இலக்கு ஒப்பீடு அளவ திறந்த அன்று கிடை கொடு நடக்க நிமிட அடுத்த கூட மட்டும் எல்லா எதை எதற்கு எங்கே தேவை தற்போ உடன் பற்றி மீது மேல் கீழ் விட சார் வீத";

/**
 * Common English words that sit one or two letters from a word above but mean something else
 * (password/passport, heart/heat, belt/melt). Spelling tolerance never touches these.
 * Built by running the 10,000 most common English words through the matcher and keeping every wrong hit.
 */
export const REAL_WORDS =
  "adapted advisors advisory airlines albert alternate apply auction auctions beach beaches beast belt boating bold boring breath butter capacity cape " +
  "capitol caps casinos change changes charles chat cheat choosing clause closing coating cold collect collected collection compiled composed computed " +
  "conference connector consoles construct constructed consulting contact contacted contacts continent contractor contrary contrast cooking costa " +
  "costumes crops crucial custom customs decade decades deck director doll efficiency electro electron electronic evident excessive excluded expert " +
  "experts extended extensive feed feeds feeling films fires fist fitting flood flour formal funding gold grace grad grande grave hats heads hearts heath " +
  "holes hungary indication infected infection informational informative injection inserted invited korea lamp laptop lease leasing lighter lightning " +
  "limitation linking living locks lodging loops lover loving marriage martin massage meal medal mental meta metres meyer mobile mods monkey monte " +
  "mounting mouth nightlife officer officers optimize owned passport password passwords peek placing plains plane planes planner playback playing plays " +
  "plot poker powder prediction pride prime prince prize prizes probe productive projection protection races raising ratings rats regarding relate " +
  "reliance rely renewal requiring retained retired ricky riding roads salary sales sandal sandwich scared score scored seed seeds send senior seniors " +
  "shade shaft shake shape shaped shark sharp shaved sheet shirt shirts shopping shore shot shots situated sold space sparc speed spent spice spies spine " +
  "spoke sporting spots stone stores storm story superior supervision sweater swift talks tapes thick ties tiles tires todd told toll tone toner tones " +
  "united unity valuation variation vice walter washing watts wishing worthy wright writing";
