/**
 * Word list for the Energy Advisor. A word points to a concept; the router works on concepts,
 * never on whole sentences, so a new phrasing needs no new rule.
 *
 * Each entry: [concept, English, Tanglish, Latin-script Hindi, Tamil-script stems].
 * Tamil stems match as prefixes because Tamil joins its case endings to the word.
 */
type Entry = readonly [concept: string, en: string, tg: string, hi: string, ta: string];

/** Concepts that belong to a foundry on their own. Everything else needs a partner word. */
export const STRONG = new Set(
  ("furnace heat melt hold mould grade perton compressor leak cooling dust sand fettling lighting " +
    "pf demand tariff peak bill payback solar openaccess fuel carbon cbam urjalens savings " +
    "schedule shift heatno kit actions montecarlo schneider tonne simulated lining weightlog kwh").split(" "),
);

export const ENTRIES: readonly Entry[] = [
  // Power, tariff and bill
  ["energy", "electricity electric electrical power current energy units unit eb load", "minsaram minsaaram karant kuranttu", "bijli bijlee", "மின்சார மின் கரண்ட் மின்னாற்றல் யூனிட்"],
  ["kwh", "kwh kw", "", "", ""],
  ["bill", "bill billing invoice", "billu", "", "பில்"],
  ["tariff", "tariff tnerc tneb tnpdcl tod ht", "", "", "டாரிஃப்"],
  ["rate", "rate rates", "", "", "ரேட்"],
  ["charge", "charge charges", "kattanam", "shulk", "கட்டண"],
  ["peak", "peak", "", "", "பீக் உச்ச"],
  ["night", "night nights nighttime overnight midnight offpeak rebate", "iravu raathiri rathiri ratri", "raat", "இரவு சலுகை நள்ளிரவு"],
  ["cheap", "cheap cheaper cheapest low least", "kammi kuraivu kuranja malivu", "sasta sasti saste kam", "மலிவ குறைந்த குறைவ கம்மி"],
  ["costly", "expensive costly costlier costliest high higher pricey shoot shooting jumped rising increase increased increasing big huge", "too adhigam athigam jaasthi jasthi jaasti jasti yeruthu", "mehnga mehngi mehenga mehngai zyada jyada badh badha", "அதிக உயர்"],
  ["avoid", "avoid", "thavirkka", "bachna", "தவிர்"],
  ["hours", "hour hours time times timing timings slot slots", "neram neraththula mani manikku maniku manikki", "samay baje", "நேர மணி"],
  ["demand", "demand kva md", "", "", "டிமாண்ட் டிமாண்டு"],
  ["contract", "contract contracted sanctioned", "", "", "கான்ட்ராக்ட் ஒப்பந்த"],
  ["limit", "limit ceiling cap floor", "varambu", "seema", "வரம்ப"],
  ["exceed", "cross crossed crosses crossing exceed exceeded exceeds breach breached over above beyond overshoot hit spike spiked spikes", "thaandi thaandina thandina meeri", "paar", "தாண்ட மீற"],
  ["headroom", "headroom left remaining spare margin buffer", "meedhi micha", "", "மீத"],
  ["penalty", "penalty penalties surcharge", "abaradham", "jurmana", "அபராத"],
  ["risk", "risk risky danger", "aabathu abathu", "khatra", "ஆபத்த"],
  ["pf", "pf apfc capacitor capacitors kvar kvarh", "", "", ""],

  // Melting
  ["furnace", "furnace induction", "ulai", "bhatti", "ஃபர்னஸ் பர்னஸ் உலை"],
  ["heat", "heat heats", "", "", "ஹீட்"],
  ["melt", "melt melts melting melted remelt", "urukka urukku urukkalama", "pighla pighlana pighlao galana", "உருக்க உருக்கு மெல்ட்"],
  ["hold", "hold holds holding held wait waits waiting waited idle idling idled delay delays delayed", "kaathiruppu kathiruppu kaakka", "intezaar intezar rukna ruka", "ஹோல்டிங் ஹோல்டிங்கில் காத்திரு தாமத"],
  ["mould", "mould moulds mold molds moulding molding", "achu", "sancha saancha", "மோல்டு மோல்ட் அச்சு"],
  ["grade", "grade grades fg260 sg500 sg500-7 fg sg ductile grey", "", "", "கிரேடு"],
  ["tonne", "tonne tonnes ton tons", "", "", "டன்"],
  ["shift", "shift shifts", "", "paali", "ஷிஃப்ட்"],
  ["lining", "lining refractory crucible", "", "", "லைனிங்"],
  ["casting", "casting castings metal iron", "irumbu", "loha dhalai", "வார்ப்ப இரும்ப"],

  // Machines
  ["machine", "machine machines motor motors equipment equipments device devices", "iyandhiram iyanthiram", "yantra", "இயந்திர மெஷின் மோட்டார்"],
  ["compressor", "compressor compressors", "", "", "கம்பிரசர் கம்ப்ரசர் கம்ப்ரஸர்"],
  ["air", "air airline", "kaathu katru", "hawa", "காற்ற"],
  ["leak", "leak leaks leaking leakage leakages leaky", "kasivu kasiyuthu", "", "கசிவ கசிகிற கசிய லீக்"],
  ["cooling", "cooling chiller coolant pump pumps tower", "", "", "குளிரூட்ட கூலிங் பம்ப்"],
  ["dust", "dust baghouse", "thoosi", "dhool", "தூசி"],
  ["sand", "sand", "manal", "ret", "மணல்"],
  ["fettling", "fettling shotblast blasting blast", "", "", "ஃபெட்லிங்"],
  ["lighting", "lighting lights light lamps fans fan", "vilakku", "batti", "விளக்க"],
  ["office", "office", "aluvalagam", "daftar", "அலுவலக"],
  ["filter", "filter filters bag bags collector", "", "", ""],
  ["waste", "waste wastes wasted wasting wasteful wastage loss losses losing eat eats eating guzzler guzzling hog hungry consume consumes consuming consumption", "veen veenaana veenana veenadikkuthu", "barbad barbaad nuksan khaati khata", "வீண விரய"],

  // Work and plan
  ["actions", "action actions finding findings inbox alert alerts interlock interlocks", "nadavadikkai", "", "நடவடிக்கை எச்சரிக்கை"],
  ["work", "task tasks job jobs", "velai", "", "வேலை"],
  ["fix", "fix fixes fixing repair repairs repairing priority", "sari", "theek thik", "சரிசெய் பழுது"],
  ["first", "first firstly", "mudhalla mudhal", "pehle pehla", "முதல"],
  ["reduce", "reduce reducing cut lower bring", "kuraikka kuraikirathu kuraika", "ghatana ghatao ghataye", "குறைக்க"],
  ["schedule", "schedule scheduler scheduled plan plans planned planning optimised optimized", "thittam", "yojana", "திட்ட அட்டவணை"],
  ["production", "production produce produced output pour poured pouring tap tapped", "urpathi", "utpadan", "உற்பத்தி"],

  // Money
  ["savings", "save saves saved saving savings avoided", "semippu semipu semikka micham michcham", "bachat bachaya bachayega bachega bachegi bacha bachi", "சேமி மிச்ச"],
  ["cost", "cost costs costing price prices pricing priced spend expense", "vilai selavu selavaagum", "daam kimat keemat kharcha kharch", "விலை செலவ"],
  ["money", "money cash rupee rupees rs amount capital", "panam kaasu", "paisa paise rupaye", "பண காசு ரூபா"],
  ["fee", "fee fees subscription saas", "", "", ""],
  ["invest", "invest invested investing investment capex upfront budget", "mudhaleedu", "nivesh lagat", "முதலீ"],
  ["back", "back recover recovered recovering recoup return returns returned", "thirumba thirumbi", "wapas vapas waapas", "திரும்ப"],
  ["payback", "payback roi breakeven", "", "vasool vasul", "பேபேக்"],
  ["kit", "kit kits hardware meter meters sensor sensors", "", "", "கிட் மீட்டர்"],
  ["year", "year years yearly annual annually", "varusham varushathuku varudam varushathukku aandu", "saal salana", "ஆண்டு வருட"],
  ["period", "period", "", "", ""],
  ["month", "month months monthly", "maasam masam maadham maasathukku", "mahina mahine mahena", "மாத"],
  ["montecarlo", "p10 p50 p90", "", "", ""],
  ["worth", "worth worthwhile useful benefit benefits", "payan", "fayda faida", "பயன லாப"],
  ["half", "half", "paadhi", "aadha aadhi", "பாதி"],

  // Carbon and clean power
  ["carbon", "carbon co2 co2e footprint emission emissions", "karban", "", "கார்பன் உமிழ்"],
  ["cbam", "cbam eu europe european export exports 7307", "yetrumathi", "niryat", "சிபிஏஎம் ஏற்றுமதி"],
  ["solar", "solar kwp rooftop renewable renewables", "", "", "சோலார் சூரிய"],
  ["roof", "roof shed panel panels", "koorai", "chhat", "கூரை"],
  ["fuel", "lpg cupola ladle fuel", "", "", "எரிபொருள்"],
  ["water", "water", "thanni", "paani", "தண்ணீர்"],

  // Trust, product, control
  ["urjalens", "urjalens urjalense urja", "", "", "உர்ஜாலென்ஸ்"],
  ["product", "product app software tool system platform solution dashboard website advisor", "", "", "ஆப் மென்பொருள்"],
  ["you", "you your yours yourself ur u", "neenga unga ungaloda ungal ungalukku nee", "aap aapka aapki aapke tum", "நீங்கள் உங்கள் நீங்க"],
  ["simulated", "simulated simulation simulator twin dummy", "", "", "மாதிரி"],
  ["real", "real genuine fake demo actual measured true authentic", "unmai unmaiya nijam nijama", "asli nakli sach", "உண்மை நிஜ"],
  ["evidence", "evidence proof prove proves proven validation validated tested test limits limitations assumptions assumption provenance uci korean", "", "saboot", "சான்ற ஆதார அனுமான"],
  ["trust", "trust accurate accuracy reliable reliably reliability sure certain confident confidence believe correct precise detector uncertainty", "nambalama nambalaama namba nichayam", "bharosa bharose pakka", "நம்ப துல்லிய நிச்சயம நம்பக"],
  ["data", "data reading readings file files information info", "tharavu", "jaankari", "தரவ"],
  ["private", "privacy private secure security confidential safe shared sharing store stored upload uploaded leave", "", "surakshit gupt", "பாதுகாப்ப ரகசிய"],
  ["see", "see sees access view read reads look looks", "paarka paapa paappanga paarpanga", "dekh dekhega dekhta", "பார்ப்ப பார்க்க"],
  ["customer", "customer customers client clients installed deployed deployment pilot reference references testimonial testimonials", "", "graahak grahak lagaya lagwaya", "வாடிக்கையாளர் நிறுவியிருக்க நிறுவியுள்ள"],
  ["install", "install installing installation setup", "", "lagana lagwana", "நிறுவ"],
  ["use", "use using used uses user users adopted", "payanpaduthu", "istemal istemaal", "பயன்படுத்த உபயோகி"],
  ["control", "control controls controlled controlling plc operate operates operating", "", "chalata", "கட்டுப்படுத்த"],
  ["auto", "automatic automatically automated auto itself", "thaana thaanaga", "khud", "தானாக"],
  ["switchoff", "", "", "", "நிறுத்த நிறுத்து ஆஃப் அணைக்க"],
  ["approve", "approve approves approved approval decide decides permission", "anumathi anumadhi", "manzoori faisla", "அனுமதி"],
  ["who_owner", "owner owns responsible incharge", "poruppu", "zimmedar", "பொறுப்ப"],
  ["log", "log logs logging record recording voice mic microphone speak format", "padhivu pathivu", "", "பதிவு குரல் மைக்"],
  ["whatsapp", "whatsapp message sms notification reply", "", "", "வாட்ஸ்அப்"],
  ["weight", "weight weigh weighed weighing kg", "edai", "vajan", "எடை"],
  ["ai", "ai chatgpt gpt llm ml gemini claude copilot", "", "", ""],
  ["schneider", "schneider ecostruxure", "", "", "ஷ்னைடர்"],
  ["different", "different difference differ better compare compared instead alternative", "vidhyasam", "alag farak", "வித்தியாச"],
  ["phone", "phone smartphone mobile handset", "", "", ""],
  ["supervisor", "supervisor supervisors operator operators worker workers", "", "", "மேற்பார்வையாளர்"],

  // Which day
  ["today", "today todays tonight", "indru inniku innaiku inraiku indraiku", "aaj", "இன்ற இன்னிக்"],
  ["yesterday", "yesterday yesterdays", "nethu netru nethikku", "", "நேற்ற நேத்த நேத்து"],
  ["tomorrow", "tomorrow tomorrows tmrw tmr", "naalai naalaikku nalaiku naliku", "", "நாளை"],
  ["kal", "", "", "kal", ""],
  ["now", "now", "ippo ippothu", "abhi", "இப்போ"],

  // Extremes
  ["worst", "worst poorest longest most biggest largest top max maximum highest highly", "romba mosam mosamana mosamaana", "sabse kharab bura", "மோசம அதிகம மிகப்"],
  ["best", "best efficient lowest", "nalla sirantha", "accha achha", "சிறந்த நல்ல"],
];

/** Phrases that mean something their single words do not. Replaced by the concept first. */
export const PHRASES: readonly (readonly [RegExp, string])[] = [
  [/\bcarbon passports?\b/g, "carbon"],
  [/\bschneider electric\b/g, "schneider"],
  [/\b(share|sell|give) (my|our|the|this|your)? ?(data|file|bill)\b/g, "private data"],
  [/\b(h\s*\d{1,2}\s*(sg|fg)\s*\d{3,4})\b/g, "weightlog"],
  [/\b(power ?factor|reactive power)\b|பவர் ?ஃபேக்டர்/g, "pf"],
  [/\b(contract(ed)? (load|demand|demnd)|sanctioned (load|demand)|load limit|demand limit)\b/g, "demand contract"],
  [/\b(max(imum)? demand)\b/g, "demand"],
  [/\b(kwh ?\/ ?t(onne)?|(kwh|units?|power|electricity|energy) (per|for (each|every|one)) (good )?(tonn?e?s?)|specific energy|sec)\b|டன்னுக்கு (எவ்வளவு )?(மின்|யூனிட்)\S*|\boru ton(nu)?kku\b/g, "perton"],
  [/\b((money|paisa|paise|panam|kaasu|investment|cash|capital) (\S+ )?(back|wapas|vapas|vasool|vasul|thirumba|thirumbi|return\w*|recover\w*))\b|\b((recover|recoup|earn|get)\w* (\S+ ){0,3}(money|investment|cost|capital|back))\b|\bbreak ?even\b|(பண|முதலீ)\S*( \S+)? திரும்ப\S*|திரும்ப\S* (பண|முதலீ)\S*/g, "payback"],
  [/\b(by|on) (itself|its own|it self|their own|it own)\b|\b(apne aap|khud se|khud ba khud)\b/g, "auto"],
  [/\b((switch|turn|shut)(es|s|ing)? (\S+ ){0,3}?(off|down)|(off|band|bandh) (pannu\w*|panna\w*|pannidum|kar\w*)|trip)\b/g, "switchoff"],
  [/\bnight rebate\b/g, "night"],
  [/\boff ?peak\b/g, "night"],
  [/\b(sand (plant|mixer)|mou?lding line)\b/g, "sand"],
  [/\bshot ?blast\w*\b/g, "fettling"],
  [/\bdust (collector|colector|filter)\b/g, "dust"],
  [/\bcooling (tower|water|pump)s?\b/g, "cooling"],
  [/\bcompressed air\b/g, "compressor"],
  [/\bair (leak|leek|leakage|leaks|leeks)\b/g, "compressor leak"],
  [/\bopen access\b|ஓபன் ஆக்சஸ்/g, "openaccess"],
  [/\bgreen (tariff|power|energy)\b/g, "openaccess"],
  [/\bfuel switch\w*\b/g, "fuel"],
  [/\bmonte ?carlo\b|மான்டே கார்லோ/g, "montecarlo"],
  [/\bm ?& ?v\b|\b(ipmvp|ashrae|nmbe|cv ?rmse|baseline regression)\b/g, "savings evidence"],
  [/\broot cause\b/g, "actions"],
  [/\bdigital twin\b/g, "simulated"],
  [/\bpig iron|charge mix|cn code|scope 3\b/g, "carbon"],
  [/\b(power monitoring expert|eco ?struxure)\b/g, "schneider"],
  [/\bsmart meters?\b/g, "different kit"],
  [/\b(mould|mold)s? (delay|late)\w*\b/g, "mould hold"],
  [/\bpaisa vasool\b/g, "payback"],
  [/\bper month\b/g, "month"],
  [/\bper (year|annum)\b/g, "year"],
  [/\bper unit\b/g, "rate energy"],
  [/\bwhat ?s ?app\b/g, "whatsapp"],
];

/**
 * Words that carry no topic. A word that is in neither list is "unexplained", and an
 * unexplained word is a reason to decline rather than guess.
 */
export const NEUTRAL =
  // English
  "a an the is are was were be been being am do does did done doing i im ive we our ours us my mine me it its this that these those there here " +
  "of on in at to for from with without by as into out up down and or but if so then than not no yes please pls plz kindly " +
  "other others another open opened warning warnings alarm buy buying purchase defer deferred postpone postponed suppose tell show give explain describe check find get gets got have has had having let lets make makes made take takes took put keep kept " +
  "how hows wat what whats wht when whn wen where wher who whos whose why whys y which wich whether will would wud can cant could should shall may might must " +
  "right currently about any anything anywhere anyone anybody some something all much many more less really very just quite also still ever yet actually already again " +
  "go goes going gone went come comes coming run runs running ran work works working happen happens happened happening start starts started starting stop stops stopped begin " +
  "status state summary overview report details detail number numbers figure figures value values total average level normal ok okay fine well bad problem problems issue issues wrong trouble " +
  "situation performance perform performing performed doing latest last past next previous same per each every day days week weeks daily weekly " +
  "need needs want wants know knows like mean means say says think thing things plant plants factory factories foundry foundries site company companies business shop area " +
  "ours new full only even both between during after before since until extra morning evening afternoon noon oclock clock am pm hrs hr min mins minute minutes " +
  "off possible able help helps important main key major reason reasons cause causes caused causing drive drives driving driven because due behind long short far soon often quick quickly " +
  "ready late early expect expected would point points model modelled estimate estimated measure measures option options size sizing list versus vs against finish finished complete completed " +
  "kind type types part parts share side small one two three single whole them they their he she his her someone hi hello hey thanks thank bro sir madam " +
  "seriously exactly roughly approx approximately around nearly almost overall lakh lakhs crore crores conservative range target targets bands band default intensity worksheet audit modelled lead wise " +
  "dont doesnt didnt isnt arent wont cant couldnt shouldnt havent hasnt wasnt build built create created develop developed below under meet meets holiday sunday ask asks pay pays paid named mentioned given turn turned move moved moving shifting deal enough " +
  // Tanglish
  "enna ennada ennoda enakku enaku en enga engal engaloda engalukku enga namma nammaloda nammalku naan naanga idhu ithu indha intha adhu athu andha antha ivlo avlo evlo evvalavu evvlo ethana ethanai yethana " +
  "eppo eppothu eppadi epdi yeppo yepdi yen yenna edhu ethu entha endha yaar yaaru yaaroda iruku irukku irukka irukkum irukkaa irukkuma irunthuchu irundhuchu irunthathu iruntha irukinga illa illai illaya aama " +
  "aagum aaguma aagumaa aachu aana aanaa aaguthu aagudhu varum varuma varuthu varudhu vandhuchu pogum pogudhu pochu pannu panna pannum pannuma pannumaa pannuthu pannudhu pannalama pannalaama pannanum pannunga pannina panninga pannirukku pannirukinga " +
  "seiya seiyanum seiyum seyya mudiyuma mudiyum mudinjidhu mudinjuthu mudinjuchu mudinjathu venum vendum vendaam sollu sollunga solunga kaatu kaattu kaatunga theriyuma theriyala theriyum kudukka kudukkum kedaikkum kidaikkum " +
  "idha idhai yarellam yaarellam yaru yarukku va vaa la le ku kku ukku oda da di pa ma nu um ah aa nimisham nimidam nimishathuku thalli potta nadakkum nadakkuma nadanthuchu nadandhuchu oru onnu rendu moonu naalu anju aaru ezhu ettu ombathu onbathu pathu paththu kaalai kaalaila maalai saayangaalam madhiyam oduthu odudhu oodudhu ooduthu odum odutha ooduthaa edukkum aarambikka aarambichu sariya thaan than dhaan innum yethavathu ethavathu edhavadhu konjam kitta kitte pathi patri paththi vera mattum ellam ellaam eduthuttu mela kela pothum appo apram eppavum maattuma " +
  // Latin-script Hindi
  "kya kyaa hai hain he ho hoga hogi honge hota hoti hote hua hui hue huye tha thi the raha rahi rahe rha rhi kar karu karun kare karen karo karna karne karta karti karte kiya ki ka ke ko se mein me mai main par pe aur ya " +
  "mera meri mere hamara hamari hamare humara humari humare humko hume hum apna apni apne ye yeh wo woh is us in un iska iski uska uski kitna kitni kitne kaise kaisa kaisi kaun kon kis kisi kisne kab kahan kyun kyu kyon " +
  "jab tab agar to toh bhi hi na nahi nahin mat sab kuch koi batao bataye bataiye bata dikhao dikha chahiye lagega lagegi lagta lagti lagenge laga aata aati aa jata jati jaata ja jayega jaega jaye gaya gayi gaye sakenge milega milegi mila milta deta deti dega dena lena sakta sakti sakte chal chalta chalu chalana chalaye chalao si sa wala wali wale subah shaam sham dopahar din itna itni zara " +
  "shuru sahi bahut ne jo jaise jaisa kahin kabhi aisa aise waise zaroor zaruri pata samjhao samajh thoda poore saare tak liye baare saath kaam kaafi pura poora ek do teen";

/** Tamil-script stems that carry no topic. */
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
