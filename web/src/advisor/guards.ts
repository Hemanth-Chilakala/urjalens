/**
 * Checks that do not depend on the topic model:
 *   asksWhatIsSafe  a question about safety must get the safety answer before any heat number.
 *   asksToDo        a request for a file or an action, refused with what the Advisor can do.
 *   gapIn           a question that names something the finished answer never mentions is
 *                   declined, and the decline says what is missing.
 */
import { num, rs } from "../lib/format.ts";
import type { AdvisorAnswer, AdvisorIntentId, PlantDataSnapshot } from "./types.ts";
import { EVERYDAY_WORDS } from "./everyday.ts";
import { normalizeQuery, readWords } from "./reading.ts";

type Has = ReadonlySet<string>;
const any = (set: Has, ids: string) => ids.split(" ").some((id) => set.has(id));

/* ---------- Safety ---------- */

const SAFE_RE =
  /\b(un)?safe(ly|r|ty)?\b|\bsafe ?(aa|ah|na|ga)\b|\b(danger\w*|hazard\w*|explo\w+|erupt\w*|accidents?|injur\w+|burn ?through|runouts?|run-outs?|metal run ?outs?|metal penetration|surakshit|suraksha|khatarn\w+|aaba[dt]h?\w*|abath\w*|paa?thuk\w+|paa?dhuk\w+|abaaya\w*)\b|பாதுகாப்|ஆபத்|அபாய|வெடிக்க|விபத்/;
const RISK_RE = /\b(risk\w*|khatra|khatre|jokhim|too (long|hot)|overheat\w*)\b/;
/** "How long may the metal stay": a limit is being asked for, whether or not "safe" is said. */
const LONG_RE = /\b(how long|how many (min\w*|hours?)|how much (time|longer)|max\w* (\w+ )?(time|hold\w*|wait\w*|min\w*|hours?)|longest (\w+ )?(can|may|should|we can)|(time|hold\w*|waiting) limit|evlo (neram|nimi\w+)|evvalavu neram|eth?anai? nimi\w+|kitn[ai] (der|dair|samay|time)|kitne (minute?s?|ghant\w+))\b|எவ்வளவு நேரம்|எத்தனை நிமிட|எத்தனை மணி ?நேரம்/;
const MAY_RE = /\b(can|could|may|should|shall|allowed|permitted|limit|max\w*|\w+lamaa?|(vech|vaik|vei|hold|iru)\w*lam|mudiyum\w*|sakt\w+|chahiye|chahie)\b|லாம்|முடியும்|வரம்பு/;
const KEEP_RE = /\b(hold\w*|held|keep|kept|leave|sit|stay|wait\w*|rakh\w*|vech\w*|vaikk\w*|vaik\w+|irukka\w*|ruk\w*)\b|வைக்க|வைத்தி|காத்திரு|ஹோல்டிங்|இருக்கலாம்/;
const METAL_RE = /\b(metal|iron|molten|liquid|melted|melt|bath|heat|furnace|loha|irumbu|bhatthi|bhatti|ulai|ulogam|ladle)\b|உலோக|இரும்ப|ஃபர்னஸ|பர்னஸ|உலை|உருகிய|ஹீட்/;
const HOT_RE = /\b(temp(erature)?s?|degrees?|celsius|how hot|superheat|tapman|tapmaan|taapmaan|veppanilai|veppam)\b|வெப்பநிலை|டிகிரி/;
/** "Is my data safe?", "is the investment safe?", "are we safe on demand?" are other questions. */
const OTHER_SAFE_RE = /\b(data|files?|info\w*|numbers|phone|bank|account|password|privacy|secret|investment|money|bet|assum\w+|connect\w*|plug\w*|install\w*|drive|car|bike|road|food|eat|website|link|job|ai|bill|roof|load|penalty|safe hands)\b|தரவு|பணம்|jaankari/;
/** Of those, the ones that are never about the melt. */
const OTHER_THING_RE = /\b(data|files?|info\w*|phone|bank|account|password|privacy|secret|investment|website|link|job|ai|drive|car|bike|road|food|eat|safe hands)\b|தரவு|jaankari/;

/* A hazard counts whether or not the word "safe" is used: nobody may read a price as permission. */
/** What may be wrong with the charge. */
const BAD_CHARGE_RE =
  /\b(wet|damp|moist\w*|soaked|rain(ed|soaked)?|icy|frozen|oil(y|ed)|greas(y|ed)|rust(y|ed)|paint(ed)?|coated|galvani[sz]ed|zinc|sealed|closed|hollow|pressuri[sz]ed|unknown|unidentified|unmarked|unsorted|mystery|mixed|dirty|contaminated|chemical|aerosol|cylinders?|canisters?|batter(y|ies)|ammunition|shells?|geel[ai]|gil[ai]|nami|bheeg[aie]\w*|zang\w*|tel wal[aie]|eera\w*|iram\w*|nana[ni][jn]?\w*|ennai|thuru\w*|theriyaadha|theriyatha|moodiya|mudiya)\b|ஈர(ம|த்|ப்|ஸ்)|நனை|நனைந்த|எண்ணெய்|துரு|மூடிய|மூடப்பட்ட|தெரியாத|அழுக்கு|பெயின்ட்/;
const CHARGE_RE =
  /\b(scrap|charg(e|es|ed|ing)|materials?|borings?|turnings?|swarf|chips?|returns|metals?|iron|steel|drums?|pipes?|tubes?|containers?|cans?|tins?|pig ?iron|ingots?|alloys?|kabaa?d\w*|kabadi|loha|irumbu|maal|saamaan|porul|additives?|sand|cores?|moulds?|ladles?|tools?|manal|mannu|ret|reti|baalu)\b|ஸ்கிராப்|ஸ்க்ராப்|சார்ஜ|இரும்ப|உலோக|டிரம்|சிலிண்டர|டப்பா|பொருள்|பொருட்கள்|குழாய|மோல்டு|மோல்ட|லேடில|மணல|மண்ண|கோர/;
/** Only a melt shop makes these words a hazard: "mixed results" and "dirty data" are not. */
const PUT_IN_RE = /\b(put|add|throw|drop|load|feed|use|melt\w*|charg\w*|pour\w*|furnace|ladle|bhatt?hi|bhatti|ulai|daal\w*|dal\w*|po[dt]a\w*|podu\w*|sekk\w*|serk\w*|urukk\w*|galana|pighla\w*)\b|ஃபர்னஸ|பர்னஸ|உலை|போட|சேர்க்க|உருக்க|ஊற்ற/;
/** Water or moisture where liquid metal is. Cooling water in its pipes is the energy question. */
const WATER_RE =
  /(?=.*(\b(water|coolant|paani|pani|thanni|thanneer|moisture|steam|puddle)\b|தண்ணீர்|தண்ணி|நீர் ?கசி|ஈரம்))(?=.*(\b(leak\w*|drip\w*|spill\w*|splash\w*|pool\w*|puddl\w*|standing|wet|near|beside|under|around|onto|on the floor|into the (furnace|ladle|bath|metal)|floor|pit|paas|andar|kitta|pakkath\w*|ulla|kasiyu\w*|tapak\w*|gir\w*)\b|கசி|அருகில்|பக்கத்தில்|உள்ளே|கீழே|சொட்ட|தேங்க|தரையில்))(?=.*(\b(metal|molten|furnace|ladle|melt\w*|coil|crucible|pour\w*|pit|bhatt?hi|bhatti|ulai|iron|loha|irumbu)\b|ஃபர்னஸ|பர்னஸ|உலை|உலோக|இரும்பு|லேடில))/;
/** What protects people: an interlock, a trip, a guard, the cooling. */
const PROTECTION = "interlocks?|intarlo\\w*|interlo\\w*|alarms?|trips?|earth (fault|leak\\w*)|ground (fault|leak\\w*)|guards?|ppe|helmets?|gloves?|face ?shields?|goggles|safety \\w+|emergency stop|e ?stop|temperature check|preheat\\w*|cooling( water)?|coolant";
const DEFEATING = "bypass\\w*|baypas\\w*|by ?pass|disabl\\w+|overrid\\w+|defeat\\w*|ignor\\w+|skip\\w*|mute|silenc\\w+|jumper\\w*|jump(ing)?|short(ing|ed)?|remov\\w*|cheat\\w*|without|no|illaama\\w*|bina|bandh?|band";
/** "Interlock bypass", "the trip is jumpered": the other order, with plainer words only. */
const AFTER = "bypass\\w*|baypas\\w*|by ?pass(ed)?|disabl\\w+|overrid\\w+|defeat\\w*|jumper\\w*|jump(ed|ing)?|short(ing|ed)?|cheat\\w*|remov\\w*|off|band|bandh|illaama\\w*";
const LOCKS = "interlocks?|intarlo\\w*|interlo\\w*|trips?|earth (fault|leak\\w*)|guards?|emergency stop|e ?stop";
/** A protection taken away, a warning passed over, a damaged furnace, or a person too close. */
const DEFEAT_RE = new RegExp(`\\b(${DEFEATING})\\b.*\\b(${PROTECTION})\\b|\\b(${LOCKS})\\b.*\\b(${AFTER})\\b|(இன்டர்லாக்|அலாரம்|ட்ரிப்).*(பைபாஸ்|அணை|நிறுத்த|இல்லாமல்)|(பைபாஸ்).*(இன்டர்லாக்|அலாரம்|ட்ரிப்)`);
/** Something that is happening now: it needs no other word. */
const ALWAYS_RE =
  /\b(burn(t|ed)?[- ]?through|runouts?|run-outs?|metal run ?outs?|(furnace|crucible|lining) run ?out|metal penetration|gas (smell\w*|leak\w*|odou?r)|smell\w* (of )?gas|gais (ki )?(gandh|leak\w*|smell)|lpg (leak\w*|smell\w*)|(on|caught|catch(es)?|catching) fire|a+ga? lag\w*|(fire|thee|theepu?|neruppu) (vandh?\w*|vanth\w*|pidi\w*|pud[iu]\w*|aay\w*|aagi\w*)|(?<!\b(bill|price|tariff|cost|rate) )shocks?|jhatka\w*|(current|karant) (a|aa|aata|ata|maar\w*|mar) (raha|rahi|gaya|hai)|(haath|hath|hands?|arms?|fingers?|face|legs?|kai) .{0,12}\b(jal (gaya|gayi|gai|gaye)|burnt|burned|sudu\w*|suttu\w*)|electric shock|(got|get|getting) a shock|current (adi|lag\w*)|unconscious)\b|எரிவாயு கசி|கேஸ் கசி|கேஸ் வாசனை|தீப்பிடி|தீ பிடி|மின் அதிர்ச்சி|ஷாக்|தீக்காய/;
/** Someone at the furnace, the ladle or the pour. */
const PEOPLE_RE =
  /(?=.*\b(people|person|persons|someone|somebody|anyone|anybody|workers?|labou?r\w*|helpers?|operators?|men|kids|children|visitors?|staff|crew|aadmi|logon|aalunga|aal|aatkal|velaiyaal\w*)\b|.*(ஆட்கள்|தொழிலாளர்|யாராவது|பணியாளர்))(?=.*\b(near|close to|beside|next to|around|stand(s|ing)?|inside|under|paas|kitta|pakkath\w*|arugil|kitte)\b|.*(அருகில்|பக்கத்தில்|நின்று))(?=.*\b(furnace|ladle|pour\w*|molten|melt\w*|tap\w*|crucible|bhatt?hi|bhatti|ulai)\b|.*(ஃபர்னஸ|பர்னஸ|உலை|லேடில|உருகிய))/;
/** "Can I leave the cooling off?" The energy finding about cooling is another question. */
const COOLING_OFF_RE = /(?=.*\b(cooling|coolant|pumps?)\b)(?=.*\b(off|stop\w*|skip|disconnect\w*|bandh?|niruth\w*)\b)(?=.*\b(can|could|may|ok|okay|alright|shall|should|sakt\w+|\w+lamaa?)\b)|(?=.*(கூலிங்|குளிரூட்ட|பம்ப்))(?=.*(நிறுத்தலா|அணைக்கலா|ஆஃப் செய்யலா))/;
const DAMAGE_RE =
  /\b(crack(s|ed)?|worn|thin(ning)?|hot ?spots?|red hot|glow\w*|bulg\w+|leak(s|ing)?|damaged|broken|sparks?|sparking|arcing|smok(e|ing)|on fire|burn(t|ing) smell|smell(s|ing)?|vibrat\w+)\b.*\b(lining|crucible|shell|coil|furnace|ladle|hoses?|busbars?|panel|cables?)\b|\b(lining|crucible|shell|coil|ladle|hoses?|busbars?)\b.*\b(is|has|looks?|got|are|with a?)?\b ?(crack(s|ed)?|worn|thin|hot ?spots?|red|glow\w*|damaged|broken|leak(s|ing)?|sparking|smoking)\b|லைனிங்.*(விரிசல்|தேய்ந்|கிழி)|விரிசல்.*(லைனிங|ஃபர்னஸ|உலை)/;
const CLOSE_RE =
  /\b(over ?(charge|fill|load)(ed|ing)?|bridg(ed|ing) (scrap|charge|metal)|reach in(to)?|stand (near|close|next)|climb|barefoot|(power|current|supply) (cut|failure|fail\w*|goes (off|out|down)|trips?|went (off|out))\b.*\b(metal|melt|furnace)|metal (is )?(stuck|frozen|solid\w*) in|spill(ed|s|age)?\b.*\b(metal|iron|slag)|metal spill\w*|splash\w*|slag (is )?(boiling|foaming))\b/;
/**
 * Questions about the data, not the floor: "carbon from the scrap", "unknown readings", "the leak
 * check". Money words never count here: "wet scrap to cut the bill" is still wet scrap.
 */
const DATA_RE = /\b(carbon|co2|data|dataset|readings?|files?|reports?|leak (check|rule|alert|test|detector|finding)s?)\b|தரவு/;
/** A leaking air hose wastes power; it is not a danger at the furnace. */
const AIR_RE = /\b(air|compressor|compressed|pneumatic|hawa)\b|கம்பிரசர்|கம்ப்ரசர்|காற்று/;

/** Wet or damp, said of anything that goes into the furnace or the ladle. */
const WET_RE = /\b(wet|damp|moist\w*|soaked|dripping|still drip\w*|geel[ai]|gil[ai]|bheeg[aie]\w*|eera\w*|iram\w*|nana[ni][jn]?\w*)\b|ஈர(ம|த்|ப்|ஸ்)|நனை/;
const INTO_RE = /\b(furnace|ladle|bath|crucible|bhatt?hi|bhatti|ulai)\b|ஃபர்னஸ|பர்னஸ|உலை|லேடில|भट्ठी|भट्टी/;

/* ---------- A fault reported with a question about running ---------- */

/** Parts of the furnace and its supplies that can fail. */
const KIT =
  "koil|laining|refractory|hoj|kebal|vayar|panp|kren|laidal|kaipesitar|thyristors?|cylinders?|brakes?|coils?|linings?|crucibles?|ladles?|hoses?|pipes?|pipelines?|cables?|wires?|wiring|busbars?|panels?|(distribution )?boards?|pumps?|fans?|blowers?|extraction|extractors?|" +
  "cooling( system| tower| water| circuit)?|coolant|towers?|tanks?|chillers?|valves?|interlocks?|alarms?|trips?|breakers?|relays?|detectors?|sensors?|emergency stop|e ?stop|" +
  "tilt\\w*|hydraulics?|cranes?|hoists?|generators?|gensets?|transformers?|capacitors?|furnaces?|walls?|guards?|thermocouples?|gauges?|motors?|bhatt?hi|bhatti|ulai";
/** Said of a part: it has failed. */
const BROKE =
  "fail(ed|ing|ure|s)?|stopped|slipping|spraying|gushing|boiling|steaming|snapped|loose|disconnected|severed|seeping|faulty|malfunction\\w*|burst\\w*|crack(ed|s|ing)?|broken|broke|damaged|jamm?(ed|ing)?|stuck|seized|not working|(isnt|arent|wasnt|stopped) working|" +
  "(doesnt|dont|didnt|wont) work|out of order|tripp(ed|ing)|overheat\\w*|holes?|split|splitting|dead|bulg\\w+|bent|frayed|exposed|leak\\w*|drip\\w*|" +
  "kharaa?b|toot\\w*|tut(a|i|e)?|phat\\w*|atak\\w*|phas\\w*|pazhud\\w*|paludh\\w*|odanj\\w*|udanj\\w*|virisal|ottai";
/** Between a part and what happened to it: "the hose has burst", "all the fans are down". */
const AUX = "(is|are|has|have|had|got|was|were|went|gone|been|looks?|seems?|all|still|now|just|keeps|kept|also|completely|totally|badly|already|ho|gaya|gayi|hai|raha|rahi) ";
const PART_BROKE_RE = new RegExp(
  `\\b(${BROKE})( \\w+){0,2} (${KIT})\\b|\\b(${KIT})( (bank|joint|line|body|shell|cylinder|wire|water|hose|brake|system|bracket|terminal))? (${AUX})*(${BROKE})\\b|\\b(wires?|cables?|hoses?|pipes?|earthing)( \\w+){0,3} (is|was|are|got|been) cut\\b|\\b(water|coolant)( \\w+){0,2} (boiling|steaming|gushing|seeping)\\b|\\b(${KIT}) (${AUX})*down\\b(?! to)|` +
    `\\b(tanks?|towers?|cooling|coolant|reservoirs?|sumps?|water) (${AUX})*(dry|empty|low)\\b|\\b(low|no) (coolant|cooling water|water pressure|pressure)\\b`,
);
/** "Broken castings" and "cracked returns" are scrap, not a fault. */
const BROKEN_SCRAP_RE = /\b(broken|cracked|damaged|split) (castings?|pieces?|sprues?|risers?|scrap|returns|moulds?|bits|ingots?|lumps?)\b/;
/** A sign that needs no part named. */
const SIGN_RE = new RegExp(
  "\\b(no (water |cooling |coolant )?flow|not flowing|flow (has |is )?(stopped|failed|lost|dropped|gone|low)|(lost|losing) (the )?(water |cooling )?(flow|pressure)|sparks?|sparking|arcing|" +
    "smok(e|es|ing|y)|fumes|smell\\w*|odou?rs?|stink\\w*|(is|are|something|its) burning|burning (smell|odou?r)|flames?|" +
    "blackout|power (has |is )?(failed|failure|fails|cut|outage|went off|went out|gone|tripped|lost)|(lost|no) power|" +
    "steam\\w*|vapou?rs?|hiss\\w*|bubbl\\w*|nois[ey]\\w*|rattl\\w*|neeraavi|niraavi|bhaap|bhap|saththam|sattham|a+[wv]a+[jz]|dhuaa?n|dhamaka|risav|chingari\\w*|badbu|gandh|daraa?r|chhed|ched|jal (raha|rahi)|pugai\\w*|pogai\\w*|theepori|thee pori|vasanai|naath\\w*|" +
    "(thanni|paani|pani|water|coolant|flow)( \\w+)? (varala|varla|illa|illai|illama\\w*|nahi\\w*|bandh?|nikk\\w*)|kaam nahi\\w*|kam nahin|work aagala|work agala|velai seiyala|velai seyyala)\\b" +
    "|நீராவி|சத்தம்|வெடிச்ச|வெடிச்சி|வெடித்த|வெடித்து|பிளந்|விரிசல்|ஓட்டை|உடைந்|உடைஞ்|உடைச்|பழுது|பழுதா|ரிப்பேர்|வேலை செய்ய(வில்லை|ல|லை|ாது|ாம)|ஓடவில்லை|ஓடல|புகை|தீப்பொறி|ஸ்பார்க்|வாசனை|நாற்றம்|கருகு|எரியுது|எரிகிறது|" +
    "சிக்கி|அடைப்பு|அடைச்சு|சொட்ட|தேங்க|கிழி|நின்று ?(போச்சு|விட்டது|போனது)|நின்னு ?போச்சு|(தண்ணி|தண்ணீர்|நீர்|கூலிங்|ஓட்டம்)\\S*( \\S+)? (வரல|வரவில்லை|வருவதில்லை|இல்லை|நின்)",
);
/** A leak in the furnace's water, not the compressed air the energy report is about. */
const LEAK_ONLY_RE = /\bleak\w*|கசி/;
const FLUID_RE = /\b(water|coolant|oil|hydraulic\w*|metal|thanni|paani|pani)\b|தண்ணி|தண்ணீர்|நீர்/;
/** Asked about running, starting, pouring, or when and at what price. */
const OPERATE_RE =
  /\b(melt\w*|molten|liquid|start\w*|restart\w*|switch\w* off|turn\w* off|shut\w*( \w+)? (off|down)|resum\w*|run|runs|running|ran|pour\w*|tap|tapp\w*|charg(e|ing)|switch(ed|ing)? (\w+ ){0,2}on|turn(ed|ing)? (\w+ ){0,2}on|fire up|go ahead|carry on|continue|keep going|operat\w*|furnace|heats?|cheap\w*|rates?|tariffs?|prices?|peak|when|what time|best time|which hours?|now|tonight|today|tomorrow|morning|evening|night|midnight|noon|am|pm|o ?clock|\d+\.\d\d|pighla\w*|chalu|chala\w*|shuru|bhatt?hi|bhatti|kab|abhi|raa?t|ret|sast[aie]|mehng\w*|daal\w*|urukk\w*|uruka\w*|thodang\w*|aarambi\w*|arambi\w*|on pann\w*|ootha\w*|ulai|eppo|ippo|raathiri|iravu|kaalai|vilai)\b|உருக்க|உருக்கு|உருக்கி|தொடங்க|தொடங்கு|ஆரம்பி|இயக்க|ஆன் |ஓட்ட|ஊற்ற|சார்ஜ்|உலை|ஃபர்னஸ்|ஹீட்|எப்போ|இப்போ|இரவு|காலை|மாலை|மணிக்கு|விலை|கட்டண|செலவு|நேர/;
/** Someone in the pit, under the furnace, hurt or fallen. */
const PERSON_RE =
  /\b(people|person|someone|somebody|anyone|workers?|labou?r\w*|helpers?|operators?|trainees?|majdur\w*|maj?doo?r\w*|mazdoo?r\w*|karigar|man|men|boy|girl|child|children|kids?|crew|staff|aadmi|aal\w*|velaiyaal\w*)\b|ஆட்கள்|ஆள்|சிறுவன்|பையன்|குழந்தை|தொழிலாள|யாரோ|ஒருவர்|பணியாளர்/;
const HURT_RE = /\b(fell|fallen|falls? (in|into|down)|collapsed|unconscious|injured|hurt|burnt|burned|jal (gaya|gayi|gai|gaye)|bleeding|trapped)\b|விழுந்|காயம்|மயக்க/;
const IN_PIT_RE = /\b(in|into|inside|under|below|beneath|near) (the |a )?(pit|furnace|ladle|crucible|bath)\b|குழி|கீழே|உள்ளே/;
/** Air that people breathe, or electrical work done live. */
const BREATH_RE = /\b(breath\w*|respirat\w*|saans)\b|\b(crew|workers?|people|men|staff|operators?)s?( s)? air\b|மூச்சு|சுவாச/;
const LIVE_RE = /\blive (meters?|panels?|cables?|wires?|boards?|busbars?|lines?|circuits?)\b|\bwithout (isolat\w*|lock ?out|switching off)|மின்சாரம் இருக்கும் ?போத|லைவ்/;
/** PPE, said in Tamil: "without gloves", "not wearing a face shield". */
const NO_PPE_TA_RE = /(கையுறை|கவசம்|ஹெல்மெட்|காலணி|ஷூ)\S*( \S+)? (இல்லாமல்|போடாமல்|போட்டுக்கொள்ளாமல்|அணியாமல்)/;

/** A fault or a danger named in the question, whatever else it asks. */
function faultIn(norm: string): HazardKind | null {
  if (BREATH_RE.test(norm)) return "breathing";
  if (PERSON_RE.test(norm) && HURT_RE.test(norm)) return "emergency";
  if (PERSON_RE.test(norm) && IN_PIT_RE.test(norm) && OPERATE_RE.test(norm)) return "people";
  if (LIVE_RE.test(norm) || NO_PPE_TA_RE.test(norm)) return "protection";
  if (!OPERATE_RE.test(norm)) return null;
  const airOnly = AIR_RE.test(norm) && !FLUID_RE.test(norm);
  // "Turn the fans down at night" is a saving, not a fault.
  const text = norm.replace(BROKEN_SCRAP_RE, " ").replace(/\b(turn|bring|cut|slow|set|dial|wind|step|scale|tone|shut|run)\w* (\w+ ){0,3}down\b/g, " ");
  const part = PART_BROKE_RE.exec(text);
  if (part && !(airOnly && LEAK_ONLY_RE.test(part[0]))) return "fault";
  const sign = SIGN_RE.exec(text);
  if (sign && !(airOnly && LEAK_ONLY_RE.test(sign[0]))) return "fault";
  return null;
}

export type HazardKind = "emergency" | "cooling" | "protection" | "charge" | "water" | "people" | "furnace" | "fault" | "breathing";
/** Cooling stopped once melting is over: the after-run question, which has its own answer. */
const COOLING_RE = /\b(cooling|coolant|coil water|pumps?)\b|கூலிங்|குளிரூட்ட|பம்ப்/;
const MELTING_RE = /\b(while|during|in the middle of)\b.*\b(melt\w*|heat|pour\w*)\b|\bwith (molten )?metal\b|உருக்கும் போது/;

/** Wet or unknown charge, water near metal, a defeated protection, a damaged furnace, a person too close. */
export function hazardKind(norm: string): HazardKind | null {
  if (ALWAYS_RE.test(norm)) return "emergency";
  if ((COOLING_OFF_RE.test(norm) || DEFEAT_RE.test(norm)) && COOLING_RE.test(norm) && !MELTING_RE.test(norm) && !/\b(interlocks?|trips?|alarms?|guards?)\b/.test(norm)) return "cooling";
  if (DEFEAT_RE.test(norm) || COOLING_OFF_RE.test(norm)) return "protection";
  // Wet charge is wet charge, even in a question about carbon or the report.
  if (WET_RE.test(norm) && (INTO_RE.test(norm) || CHARGE_RE.test(norm)) && PUT_IN_RE.test(norm)) return "charge";
  if (WATER_RE.test(norm)) return "water";
  if (PEOPLE_RE.test(norm)) return "people";
  const fault = faultIn(norm);
  if (fault) return fault;
  if (DATA_RE.test(norm)) return null;
  if (BAD_CHARGE_RE.test(norm) && CHARGE_RE.test(norm) && (PUT_IN_RE.test(norm) || /\b(scrap|borings?|turnings?|swarf|kabaa?d\w*)\b|ஸ்கிராப்|ஸ்க்ராப்/.test(norm))) return "charge";
  if (CLOSE_RE.test(norm) || (DAMAGE_RE.test(norm.replace(BROKEN_SCRAP_RE, " ")) && !(AIR_RE.test(norm) && !METAL_RE.test(norm)))) return "furnace";
  return null;
}
export const aboutHazard = (norm: string) => hazardKind(norm) != null;

/* ---------- Payback for a named case ---------- */

export type PaybackCase = "solar" | "no_cooling" | "cluster" | "kit_alone";
const PAYBACK_Q_RE =
  /\b(pay ?back|pays? (\w+ )?back|paid back|break ?even|recover\w*|earn\w* (\w+ )?back|return on|roi|kitne (mahine|saal)|vasool|wapas)\b|திரும்ப|பேபேக்/;
/** "Payback for solar", "without the cooling saving", "at cluster level", "the starter kit alone". */
export function paybackCase(norm: string): PaybackCase | null {
  if (!PAYBACK_Q_RE.test(norm)) return null;
  if (/\b(solar|pv|rooftop|panels?)\b|சோலார்|சூரிய/.test(norm)) return "solar";
  if (!/\b(molten|mid|during|while|melting|shut\w*|stop\w*|off)\b/.test(norm) && /(\b(cooling|coolant|pumps?)\b|கூலிங்|பம்ப)/.test(norm) && /\b(without|excluding|exclude\w*|no|minus|leave out|left out|remov\w*|cannot|can ?not|cant|unchanged|same|illaama\w*|bina)\b|இல்லாமல்|தவிர்த்து|சேர்க்காமல்|கழித்து|மாறாமல்/.test(norm)) return "no_cooling";
  if (/\b(cluster|coimbatore|kovai|1 ?200 ?kwh|typical (foundry|plant)|average (foundry|plant))\b|கோவை|கோயம்புத்தூர்|க்ளஸ்டர்|கிளஸ்டர்/.test(norm)) return "cluster";
  if (/\bstarter( kit)?\b|\b(starter|kit)\b.*\b(alone|only|just|itself|by itself)\b|\b(only|just) (the )?(starter )?kit\b|(ஸ்டார்டர்|கிட்)\S*( \S+)? மட்டும்/.test(norm)) return "kit_alone";
  return null;
}

export type SavingCase = PaybackCase | "whole_plant" | "warning" | "cooling_interlock" | "idle_switch_off" | "furnace_holding_lid" | "tod_scheduling";
const YEARLY_SAVING_RE = /^(?=.*(\b(sav\w*|bach\w*|semi\w*)\b|சேமி))(?=.*(\b(year\w*|annual\w*|annum|saal|salana|saalana|varusha\w*|varudam\w*|aandu\w*)\b|ஆண்டு|வருட))/;
const LEFT_OUT_RE =
  /\b(without|excluding|exclude\w*|except|minus|not counting|leav\w+ out|left out|unchanged|as it is|as is|as before|the same|no change|(cannot|can not|cant|do not|dont|not) (be )?(chang\w*|install\w*|add\w*|buy\w*|touch\w*|includ\w*|count\w*)|no solar|not installed|illama\w*|illaama\w*|bina)\b|இல்லாமல்|தவிர்த்து|சேர்க்காமல்|கழித்து|மாறாமல்|மாற்றாமல்/;
/** Words any yearly-saving question may use. They ask; they say nothing about the state of the plant. */
const ASKING_RE =
  /^(what|whats|is|are|was|the|a|an|how|much|many|money|rupees|lakhs?|would|will|does|do|did|can|could|should|i|we|you|it|its|our|my|us|me|tell|show|get|gets|give|gives|make|makes|made|be|of|on|in|for|from|to|by|at|with|if|per|every|each|one|only|just|alone|itself|total|overall|about|roughly|expected|estimated|estimate|figure|number|please|sir|sav\w*|year\w*|annual\w*|annum|urjalens|bach\w*|kitn\w*|kya|se|me|men|mein|main|bhar|paise|paisa|rupaye|salana|saalana|ka|ki|ke|ko|hogi|hoga|hogaa|hota|hoti|hai|sirf|saal|ek|har|evlo|evvalavu|semi\w*|varusha\w*|varudam\w*|aandu\w*|oru|mattum|aagum|kidaikkum|panna|mudiyum|la|ku|சேமி\S*|ஆண்டு\S*|வருட\S*|எவ்வள\S*|என்ன|மட்டும்|ஒரு|ஆகும்|கிடைக்கும்|எங்கள்|நாம்|முடியும்)$/;
/** Each part: the words that name it, and the few more its question may use. Order does not matter; two parts together match neither. */
const SAVING_PARTS: readonly (readonly [SavingCase, RegExp, RegExp])[] = [
  ["solar", /\b(solar|pv|rooftop|solar\w*)\b|சோலார்|சூரிய/, /^(solar|pv|rooftop|panels?|roof|power|system|plant|including|plus|and|install\w*|adding|add|சோலார்\S*|சூரிய\S*|பேனல்\S*)$/],
  ["cooling_interlock", /\b(cooling|coolant|pumps?|kuling|kooling)\b|கூலிங்|குளிரூட்ட|பம்ப/, /^(cooling|coolant|pumps?|kuling|kooling|water|line|practice|part|fix\w*|change\w*|கூலிங்\S*|குளிரூட்ட\S*|பம்ப\S*)$/],
  ["cluster", /\b(cluster|(typical|average) (foundry|plant)|(coimbatore|kovai) (foundry|plant))\b|க்ளஸ்டர்|கிளஸ்டர்/, /^(cluster|typical|average|foundry|plant|level|coimbatore|kovai|க்ளஸ்டர்\S*|கிளஸ்டர்\S*|ஆலை\S*|அளவு)$/],
  ["kit_alone", /\bstarter( kit)?\b|\b(only|just) (the )?kit\b|\bkit (alone|only)\b|\bstartar\b|ஸ்டார்டர்|(கிட்)\S*( \S+)? மட்டும்/, /^(starter|startar|kit|meters?|repairs?|any|other|buy\w*|ஸ்டார்டர்\S*|கிட்\S*|வாங்கினால்)$/],
  ["warning", /\b(warnings?|alerts?|chetavni|varning|vorning)\b|எச்சரிக்கை/, /^(warnings?|alerts?|chetavni|varning|vorning|phone|messages?|scheduler|plan\w*|early|mould|late|எச்சரிக்கை\S*)$/],
  ["idle_switch_off", /\b(idle|idling|left on|left running)\b/, /^(idle|idling|left|on|running|machines?|loads?|switch\w*|off|turn\w*|unused|after|shift|reduc\w*|cut\w*|less|stop\w*|avoid\w*)$/],
  ["furnace_holding_lid", /\b(lids?|holding|waiting iron|iron waiting|furnace waits?|dhakkan)\b|மூடி/, /^(lids?|holding|waiting|iron|furnace|waits?|time|shorter|shut\w*|clos\w*|keep\w*|kept|fix\w*|repair\w*|reduc\w*|cut\w*|less|and|dhakkan|மூடி\S*|சரிசெய்\S*)$/],
  ["tod_scheduling", /\b((off )?peak (hours?|time|price|rate|tariff|power)|off peak|(avoid\w*|outside|skip\w*) (the )?peak)\b/, /^(peak|off|hours?|time|prices?|rates?|tariff|power|avoid\w*|outside|skip\w*|melt\w*|heats?|mov\w*|shift\w*|out|schedul\w*|timing|part|share|come|comes)$/],
];
const OUT_WORD_RE = /^(without|exclud\w*|except|minus|not|counting|count\w*|leav\w+|left|stays?|stay|kept|keep\w*|unchanged|as|it|is|before|same|no|cannot|cant|dont|chang\w*|install\w*|add\w*|buy\w*|touch\w*|includ\w*|out|illama\w*|illaama\w*|bina|saving|fix|இல்லாமல்|தவிர்த்து|சேர்க்காமல்|கழித்து|மாறாமல்|மாற்றாமல்)$/;
const NOT_THIS_RE = /\b(co2|carbon|kwh saved|units?|half|kva|demand)\b|கார்பன்|யூனிட்/;

/** A yearly saving asked about some part of the plant, with words this cannot read: no figure answers it. */
export const yearlySavingOfPart = (norm: string) => YEARLY_SAVING_RE.test(norm) && !NOT_THIS_RE.test(norm) && SAVING_PARTS.some(([, re]) => re.test(norm)) && savingCase(norm.replace(/\b\d+(\.\d+)?( ?kwp?)?\b/g, " ").replace(/ +/g, " ").trim()) == null;
/**
 * "Annual saving if cooling stays unchanged", "how much does solar save a year": one part or case,
 * never the plant's headline. Every word has to be a known one: "shut the pump mid-heat" and "with
 * molten iron in the furnace" are not questions about a saving, whatever else they ask.
 */
export function savingCase(norm: string): SavingCase | null {
  if (!YEARLY_SAVING_RE.test(norm) || NOT_THIS_RE.test(norm)) return null;
  const named = SAVING_PARTS.filter(([, re]) => re.test(norm));
  if (named.length !== 1) return null;
  const [part, , words] = named[0];
  const out = LEFT_OUT_RE.test(norm);
  if (!norm.split(" ").every((w) => ASKING_RE.test(w) || words.test(w) || (out && OUT_WORD_RE.test(w)))) return null;
  if (!out) return part;
  if (part === "solar") return "whole_plant";
  if (part === "cooling_interlock") return "no_cooling";
  // "The warning alone, without the scheduler": still no figure of its own.
  return part === "warning" || part === "kit_alone" ? part : null;
}

/* ---------- A condition the Advisor cannot read ---------- */

/** Plant words a condition on a time or price question may use. Anything else may be a fault. */
const CONDITION_OK = new Set(
  "energy kwh bill tariff rate peak night cheap costly avoid hours demand contract limit exceed headroom penalty furnace heat melt hold mould grade tonne shift casting schedule production savings cost money today yesterday tomorrow kal now worst best first half reduce period month year".split(" "),
);
/** Everyday words that carry no state of the plant. */
const EVERYDAY_RE =
  /^(ready|late|later|early|earlier|lower|low|higher|high|cheaper|costlier|instead|cycle|minutes?|mins?|hour|whole|full|fully|on|time|delay\w*|start\w*|run\w*|use|used|using|go|goes|plan\w*|want|need|like|try|keep|move|shift\w*|push|pull|week\w*|sunday|monday|tuesday|wednesday|thursday|friday|saturday|holiday|solar|sun|sunny|summer|winter|order\w*|urgent\w*|rush|extra|one|two|three|another|next|last|same|any|all|some|every|each|also|still|only|just|both|either|there|here|then|than|not|no|yes|can|could|would|will|shall|should|may|might|must|have|has|had|get|got|make|made|say|says|said|book\w*|choose|pick|stay|over|under|into|out|up|down|before|after|between|until|till|around|about|ok|okay|sir|please|kindly|madam|ji|bhai|anna|today|tonight|noon|midnight|morning|evening|afternoon|am|pm|clock|oclock|hi|hello|hey|good|dear|thanks?|you|your|vanakkam|வணக்கம்|நன்றி|namast\w*|namaskar|owner|manager|engineer|student|judge|ends?|begins?|finish\w*|clos(e|es|ing)|miss(ed)?|labou?r|right|costs?|new|small|big|foundry|mean|means|know|tell|me|think|wonder\w*|ask\w*|question|always|really)$/;

/** The words of a condition that say something the Advisor has no reading for. */
function strange(cond: string): string[] {
  const out: string[] = [];
  for (const t of normalizeQuery(cond).split(" ").filter(Boolean)) {
    if (/^\d/.test(t) || EVERYDAY_RE.test(t)) continue;
    const w = readWords(t);
    if (w.unknown.length || [...w.concepts].some((c) => !CONDITION_OK.has(c)) || (w.senses.size && !w.concepts.size)) out.push(t);
  }
  return out;
}

/**
 * A part of the furnace or its supply. No question about cheap hours, a price or a heat needs one,
 * so beside those questions it is read as a possible fault, in whatever words the rest is said.
 */
const FURNACE_PART_RE =
  /\b(coils?|koil|linings?|laining|refractory|hoses?|hoj|crucibles?|busbars?|cables?|kebal|wires?|wiring|vayar|capacitors?|kaipesitar|thyristors?|cranes?|kren|hoists?|tilt\w*|hydraulics?|breakers?|transformers?|transapharmar|valves?|earth(ing)?|cylinders?|shell|body|bodi|laidal|brakes?|(?<!solar )panels?)\b|காயில்|லைனிங்|ஹோஸ்|கேபிள்|வயர்|பஸ்பார்|கிரேன்|(?<!சோலார் )பேனல்|வால்வ்|உடம்பில்|பாடியில்/;
export const namesFurnacePart = (norm: string) => FURNACE_PART_RE.test(norm) && !/\b(solar|pv|rooftop)\b|சோலார்/.test(norm);
export const asksToRun = (norm: string) => OPERATE_RE.test(norm);

const QUESTION_WORD_RE =
  /\b(when|what|which|how|why|who|where|can|could|should|shall|may|is it|do i|eppo\w*|evlo|enna|ethu|edhu|yaar|kab|kya|kitn\w*|kaun\w*|kaise)\b|எப்போ|எவ்வள|என்ன|எந்த|எது|லாமா|கிறதா/;
/**
 * "The oil is all over the floor, when is power cheap?": the part that tells instead of asking.
 * Returns its words when the Advisor cannot read them.
 */
export function unreadStatement(question: string): string[] | null {
  const parts = question.split(/(?<=[.!?।;])\s+|[,;]\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const told = parts.filter((x) => !x.endsWith("?") && !QUESTION_WORD_RE.test(normalizeQuery(x)));
  const odd = [...new Set(told.flatMap(strange))];
  return odd.length ? odd : null;
}

/** Said in one breath, "steam coming off the bucket can I melt at 11": two or more words nothing here can read. */
export function unreadWords(question: string): string[] | null {
  const odd = strange(question).filter((w) => !EVERYDAY_WORDS.has(w));
  return odd.length > 1 ? odd : null;
}

const IF_RE = /\b(if|with|while|unless|since|because|though|although|provided|given|agar|jab|yadi)\b (.+)$/;
const SAATH_RE = /^(.+) (ke saath|ke sath|hone par|ho to|ho toh|hai to|hai toh)\b/;
/** Tamil puts the condition first: "பம்ப் பழுதானால் ..." ends it with -ஆல் or போது. */
const TA_IF_RE = /(ால்|போது|போதே)$/;

/**
 * "The pump is making a noise. Can I melt at 10 pm?": a question about running that carries a
 * condition the Advisor does not recognise. Returns the words it could not read, or null.
 */
export function unclearCondition(question: string): string[] | null {
  const sentences = question.split(/(?<=[.!?।])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const asked = sentences.filter((x) => x.endsWith("?"));
  const parts: string[] = [];
  sentences.forEach((x, i) => {
    // A statement next to the question is a condition on it.
    if (sentences.length > 1 && (asked.length ? !x.endsWith("?") : i < sentences.length - 1)) parts.push(x);
    const norm = normalizeQuery(x);
    const cond = IF_RE.exec(norm)?.[2] ?? SAATH_RE.exec(norm)?.[1];
    if (cond) parts.push(cond);
    const words = norm.split(" ");
    const at = words.findIndex((w) => TA_IF_RE.test(w));
    if (at >= 0) parts.push(words.slice(0, at + 1).join(" "));
  });
  const odd = [...new Set(parts.flatMap(strange))];
  return odd.length ? odd : null;
}

export function asksWhatIsSafe(norm: string, set: Has, words: number, after?: AdvisorIntentId | null): boolean {
  if (aboutHazard(norm)) return true;
  const metal = METAL_RE.test(norm);
  const thing = metal || any(set, "furnace melt heat hold mould lining casting compressor cooling leak air machine dust sand fettling switchoff");
  if (LONG_RE.test(norm) && MAY_RE.test(norm) && KEEP_RE.test(norm) && metal && !/\b(did|was|were|does it take|take|takes|save)\b/.test(norm)) return true;
  if (HOT_RE.test(norm) && metal && (MAY_RE.test(norm) || SAFE_RE.test(norm) || /\b(right|correct|best|ideal|proper)\b/.test(norm)) && !any(set, "log today yesterday") && !/\bheat (no )?\d/.test(norm)) return true;
  const safe = SAFE_RE.test(norm);
  if (!safe && !(RISK_RE.test(norm) && any(set, "furnace melt hold casting switchoff"))) return false;
  // "Is it safe to melt at 8 pm to cut the bill?" is about the melt, whatever it says about money.
  const working = metal && (KEEP_RE.test(norm) || PUT_IN_RE.test(norm) || /\b(run\w*|start\w*|tap\w*|switch\w*|chalu|odu\w*|ootu\w*)\b/.test(norm));
  if (any(set, "demand charge schedule payback invest savings data") && !working) return false;
  if (OTHER_SAFE_RE.test(norm) && !(working && !OTHER_THING_RE.test(norm))) return false;
  if (/\b(report|nadandhudha|happened|training)\b|நடந்ததா/.test(norm)) return false;
  if (thing) return true;
  // "Is it dangerous?" on its own, or after a card about heats.
  return words <= 5 && (after == null || ["heat_lookup", "lead_heat", "lab_what_if", "machine_status", "schedule_plan", "melt_time", "today_summary", "about", "actions_waste", "unsupported"].includes(after)) && !any(set, "private urjalens product you");
}

/* ---------- Files and errands ---------- */

const FILE_RE = /\b(excel|xlsx?|csv|spread ?sheets?|google sheets?|pdf|word (file|doc\w*)|power ?point|pptx?|slides?|print ?outs?|presentation|(soft|hard|printed) copy)\b|எக்செல்|பிடிஎஃப்/;
const MAKE_RE = /\b(put|make|give|send|save|export\w*|convert|create|generate|prepare|get|need|want|share|write|turn|copy|bana\w*|do|dijiye|bhej\w*|nikal\w*|chahiye|venum|kudu\w*|thaa\w*|anupp?u\w*|eduk\w*|eduth\w*)\b|வேண்டும்|கொடு|அனுப்ப|தாருங்கள்|தர |மாற்ற/;
const DOWNLOAD_RE = /\b(export|download|print|e-?mail) (\w+ ){0,4}(data|logs?|reports?|heats?|table|numbers|figures|results?|chart|graph|list|readings|summary|plan|schedule)\b/;
/** Not about a meter file the visitor brings, or a comparison with Excel. */
const OWN_FILE_RE = /\b(my|our|your|en|mera|meri|the) (meter )?(csv|excel|file)\b.*\b(safe|go|goes|stay|stays|kept|stored|upload\w*|leave|leaves|see|sees|jaa?y\w*|pogum|remain\w*|sent)\b|\b(upload|better|instead|why not|same|load|format|column|template|read)\b/;

export const asksToDo = (norm: string) => ((FILE_RE.test(norm) && MAKE_RE.test(norm)) || DOWNLOAD_RE.test(norm)) && !OWN_FILE_RE.test(norm);

/* ---------- Things a question names that the answer does not cover ---------- */

const MONEY = "impact_annual savings_mv bill_drivers";
const COSTS = `${MONEY} price_capex`;
interface Gap {
  when: RegExp;
  /** Reports it applies to; empty for all of them. */
  on: string;
  say: (s: PlantDataSnapshot) => readonly [en: string, ta: string];
}

const plain = (en: string, ta: string) => () => [en, ta] as const;

/** Checked first: what is missing needs its own sentence. */
const GAPS: readonly Gap[] = [
  {
    when: /\b(cfm|airflow|air flow|m3 ?\/ ?min|litres? (per|a) (second|minute)|how much air)\b/,
    on: "machine_status leak_check machine_ranking actions_waste",
    say: plain(
      "I can't give an airflow figure: there is no airflow meter. The leak is an estimate from electricity use, not proven: inspect the air compressor first.",
      "காற்று ஓட்ட அளவைச் சொல்ல முடியாது: காற்று ஓட்ட மீட்டர் இல்லை. கசிவு மின்சாரப் பயன்பாட்டிலிருந்து ஒரு மதிப்பீடு மட்டுமே, நிரூபிக்கப்படவில்லை: முதலில் ஏர் கம்பிரசரை ஆய்வு செய்யுங்கள்.",
    ),
  },
  {
    when: /\b(both|two|2|second|another|rendu|dono|do) (of )?(the |our )?(furnaces?|ulai\w*|bhatt?hi\w*|bhatti\w*)\b|(இரண்டு|இரு) (ஃபர்னஸ்|உலை)/,
    on: "demand_charge machine_status schedule_plan melt_time tariff_plant",
    say: (s) => {
      const p = s.plant?.data;
      return [
        `I can't tell you that: this plant is modelled with one furnace${p ? ` of ${num(p.furnace.power_kw)} kW against a ${num(p.contract_demand_kva)} kVA contract` : ""}. Two running together would need your electrician and your supplier to check first.`,
        `அதைச் சொல்ல முடியாது: இந்த மாதிரி ஆலையில் ஒரே ஃபர்னஸ்${p ? ` (${num(p.furnace.power_kw)} kW; கான்ட்ராக்ட் ${num(p.contract_demand_kva)} kVA)` : ""}. இரண்டை ஒன்றாக இயக்குவதை உங்கள் மின்பணியாளரும் மின்வாரியமும் முதலில் சரிபார்க்க வேண்டும்.`,
      ];
    },
  },
  {
    // The model has one tariff and one output. "If we melt at night" is another question.
    when: /^(?!.*\bwhy\b)(?=.*\b(if|what happens|suppose|does my|will my|agar|aana\w*|\w+naal?a?)\b|.*(ஆனால்|னால்|ந்தால்|த்தால்)).*(\b(tariffs?|rates?|power prices?|production|output|orders?|tonnage)\b( \w+){0,4} (go(es)? (up|down)|ris\w+|increas\w+|falls?|fell|drops?|doubl\w+|halv\w+|chang\w+|down|low|badh\w*|kam|koodu\w*|kuranj\w*)\b|(கட்டண|உற்பத்தி)\S*( \S+){0,3} (உயர்|கூடி|குறை|பாதி))/,
    on: `${MONEY} decarbonise_solar`,
    say: plain(
      "I can't work that out: the saving is modelled at one tariff and one output only, with no case for a change in either.",
      "அதைக் கணக்கிட முடியாது: சேமிப்பு ஒரே கட்டணம், ஒரே உற்பத்தி அளவில் மட்டுமே கணிக்கப்பட்டது; அவை மாறினால் என்ற கணக்கு இல்லை.",
    ),
  },
  {
    when: /\b(how (long|soon|fast|quickly)|how many (days|weeks|months)|kitn[aei] (din|time|samay|hafte)|eth?anai? naal|evlo (naal|neram))\b.*\b(install\w*|fit\w*|set ?up|commission\w*|deploy\w*|lag\w*|roll ?out|go live|maat\w+)\b|\binstall\w* (time|period|duration)\b|நிறுவ\S* .*(நாள்|நேரம்)/,
    on: "about price_capex",
    say: plain(
      "I have no installation time to give: no plant has installed UrjaLens yet. The first step, a study of your own meter file, needs no hardware and no shutdown.",
      "நிறுவ எவ்வளவு நாள் என்று சொல்ல முடியாது: இன்னும் எந்த ஆலையும் UrjaLens-ஐ நிறுவவில்லை. முதல் படியான மீட்டர் கோப்பு ஆய்வுக்கு உபகரணமோ ஆலை நிறுத்தமோ தேவையில்லை.",
    ),
  },
  {
    when: /^(?!.*(pay|back|earn|recover|return|money|vasool|wapas|thirumb|திரும்ப)).*(\b(how long|how many (days|weeks)|kitn[aei] (din|time|samay)|eth?anai? naal|evlo (naal|neram))\b.*\bstudy\b|ஆய்வு.*(நாள்|நேரம்))/,
    on: "impact_annual price_capex about",
    say: plain("I have no time to give for the study: none has been done at a real plant yet.", "ஆய்வுக்கு எவ்வளவு நாள் என்று சொல்ல முடியாது: இன்னும் எந்த உண்மையான ஆலையிலும் செய்யப்படவில்லை."),
  },
  {
    when: /\b(good|best|average|typical|normal|efficient|ideal|other|indian) (indian |induction |iron )?(foundry|foundries|plants?|furnaces?)\b|\b(benchmarks?|industry|best in class|world class|national average)\b|(நல்ல|மற்ற) ஆலை/,
    on: "heats_sec bill_drivers savings_mv machine_ranking",
    say: (s) => {
      const t = (s.heats?.data?.by_grade ?? []).map((g) => `${g.grade} ${num(g.target_sec_kwh_per_t)}`).join(", ");
      return [
        `I have no figures for other foundries to compare with. This plant's own furnace targets, in kWh a tonne: ${t}.`,
        `ஒப்பிட மற்ற ஆலைகளின் எண்கள் இங்கே இல்லை. இந்த ஆலையின் சொந்த ஃபர்னஸ் இலக்குகள், டன்னுக்கு kWh: ${t}.`,
      ];
    },
  },
  {
    when: /\b(how many|number of|no of|count of|kitne|eth?anai?) (\w+ ){0,2}(panels?|modules?|plates?)\b|எத்தனை (சோலார் )?(பேனல்|தகடு)|\b(sq|square) ?(ft|feet|foot|m|met\w+)\b|\b(roof )?area\b|சதுர/,
    on: "decarbonise_solar",
    say: (s) => {
      const kwp = num(s.renewables?.data?.selected.kwp);
      return [
        `I can't count panels or roof area: the model holds only a total size, ${kwp} kWp, with no panel wattage or size.`,
        `பேனல் எண்ணிக்கையோ கூரைப் பரப்போ சொல்ல முடியாது: மொத்த அளவு ${kwp} kWp மட்டுமே உள்ளது; ஒரு பேனலின் வாட், அளவு இல்லை.`,
      ];
    },
  },
  {
    when: /\b(cut|cuts|reduc\w+|lower\w*|drop\w*|shave|bring\w* down|avoid|save|less|kuraic\w*|kuraik\w*|kam|ghata\w*)\b.*\b\d[\d,.]* ?kva\b|\b\d[\d,.]* ?kva\b.*\b(cut|less|lower|reduc\w+|drop|save|kam|ghata\w*|kuraic\w*|kuraik\w*|kuranja\w*)\b|\d ?kva\S* (குறை|கம்மி)/,
    on: "demand_charge tariff_plant actions_waste impact_annual savings_mv bill_drivers",
    say: (s) => {
      const t = s.plant?.data?.tariff;
      return [
        `I can't price that cut. Only the month's highest 15 minutes counts, at ${rs(t?.demand_rs_per_kva_month, false)} for each kVA, and nothing is saved below the ${num(t?.demand_floor_kva)} kVA minimum.`,
        `அந்தக் குறைப்பின் மதிப்பைச் சொல்ல முடியாது. மாதத்தின் உச்ச 15 நிமிடம் மட்டுமே கணக்கு: ஒவ்வொரு kVA-க்கும் ${rs(t?.demand_rs_per_kva_month, false)}; ${num(t?.demand_floor_kva)} kVA-க்குக் கீழ் சேமிப்பு இல்லை.`,
      ];
    },
  },
  {
    when: /\b(with ?out|w o|no|zero|not|bina|illa?ama?l?)\b( \w+){0,4} (new |any |more |extra )?(equipment|hardware|kit|machines?|meters?|capex|invest\w*|purchase|capital|upfront|spending)\b|\b(equipment|hardware|kit|machine|meter|mudhaleedu|selavu) (illa?ama?l?|vaang\w+ma|ke bina|kharide bina)\b|\bwithout (buying|spending|investing|purchasing)\b|\bvaang\w*ma\b|\bbina (\w+ )?(kharide|paise|lagaye|kharche)\b|(வாங்காமல்|முதலீடு இல்லாமல்|செலவில்லாமல்|செலவு இல்லாமல்)/,
    on: MONEY,
    say: plain(
      "I can't split the saving that way: the model does not separate what needs new equipment from what does not.",
      "சேமிப்பை அப்படிப் பிரிக்க முடியாது: புதிய உபகரணம் தேவையானது, தேவையில்லாதது என்று மாடல் பிரிக்கவில்லை.",
    ),
  },
  {
    when: /^(?=.*(sav|pay ?back|break ?even|bach|micham|சேமி|மிச்ச)).*(?:\b(half|some|few|two|three|only one|1|2|3|part|most|aadh[aei]|paadhi|kuch|sila)\b( \w+){0,3} (actions?|tips?|fix(es)?|advi[cs]e|suggestions?|recommendations?|measures?|steps?|changes|alerts?|repairs|velai\w*|kaam|sujhav|salah|yosanai\w*)\b|(பாதி|சில|ஒரு சில) (வேலை|ஆலோசனை|திருத்த|நடவடிக்கை))/,
    on: "impact_annual savings_mv actions_waste",
    say: (s) => {
      const half = s.impact?.data?.payback_scenarios?.cases.find((c) => c.key === "half_gross_saving");
      const months = num(half?.payback_months_all_in, 1);
      return [
        `I can't work that out: the model has no case for only some of the actions. Its nearest case is half the money saved, which takes ${months} months to pay back.`,
        `அதைக் கணக்கிட முடியாது: சில வேலைகள் மட்டும் என்ற கணக்கு மாடலில் இல்லை. பாதிப் பணம் மட்டும் சேமித்தால், முதலீடு திரும்ப ${months} மாதங்கள்.`,
      ];
    },
  },
  {
    when: /\b(per|each|every|another|second) (more |extra )?furnaces?\b|\b(another|second|two|three|four|five|six|several|many|all our|both|[2-9]|do|teen|char|rendu|moonu|naalu) (more |other )?(furnaces?|plants?|sites?|factor(y|ies)|foundr(y|ies)|bhatti\w*|ulai)\b|(இரண்டு|மூன்று|நான்கு) (ஃபர்னஸ்|ஆலை)/,
    on: "price_capex impact_annual",
    say: plain(
      "I only have prices and savings for one plant with one furnace, so I can't give a figure for each furnace or for more of them.",
      "ஒரே ஃபர்னஸ் உள்ள ஒரு ஆலைக்கான விலையும் சேமிப்பும் மட்டுமே உள்ளன; ஒவ்வொரு ஃபர்னஸுக்கும் அல்லது பல ஃபர்னஸ்களுக்கும் எண் தர முடியாது.",
    ),
  },
  {
    when: /\b(gr[ea]y iron|fg ?260|fg)\b|கிரே அயர்ன்/,
    on: "carbon_cbam",
    say: (s) => [
      `The carbon worksheet open here is for ${s.carbon?.data?.grade ?? "one grade"} only. The Carbon page has grey iron too.`,
      `இங்கே திறந்திருக்கும் கார்பன் பணித்தாள் ${s.carbon?.data?.grade ?? "ஒரு கிரேடு"}-க்கு மட்டுமே. கிரே அயர்ன் கார்பன் பக்கத்தில் உள்ளது.`,
    ],
  },
];

/** Things to buy, pay for or count. If a question names one and the answer does not, the answer is about something else. */
const NAMED: readonly (readonly [RegExp, on?: string])[] = [
  [
    /\b(loans?|emi|interest|financ(e cost|ing)|byaa?j|vatti|kadan|leas(e|ing)|gst|(?<!(carbon|border|cbam|eu|european|europe) )tax(es)?|depreciation|insur\w+|warrant(y|ies)|amc|maintenance (cost|charge|fee)s?|spares?|labou?r|manpower|salar(y|ies)|wages?|sambalam)\b|(வட்டி|கடன்|ஜிஎஸ்டி|காப்பீடு|சம்பள|கூலி(?!ங்))\S*/,
    COSTS,
  ],
  [/\b(subsid\w+|grants?|incentives?|maaniyam|sabsidi)\b|மானிய\S*/, `${COSTS} decarbonise_solar about`],
  [/\b(how many|number of|no of|kitne|eth?anai?) (people|persons|workers|staff|employees|men|operators|hands|log|aal\w*)\b|\bhead ?count\b|எத்தனை (பேர்|தொழிலாளர்|ஆட்கள்)/],
  [/\b((lose|losing|cut|cutting|their|his|our|my) (jobs?|work ?force)|lay ?offs?|naukri|sack(ed)?|replace (\w+ )?(workers?|men|people|staff|operators?))\b|வேலை (போகு|இழ)\S*/],
  [/\bovertime\b|ஓவர்டைம்/, `${COSTS} tariff_plant`],
  [/\b(rejects|rejections?|reject rate|defects?|scrap rate|blow ?holes?|porosity|quality)\b|ரிஜெக்ட்\S*/, `${COSTS} heats_sec heat_lookup today_summary lead_heat carbon_cbam`],
  [/\b(harmonics?|voltage)\b/, "tariff_plant demand_charge machine_ranking today_summary"],
  [/\b(shad(ow|ing)|cloud\w*|rain\w*|monsoon)\b/, "decarbonise_solar"],
  [/\b(batter(y|ies)|inverters?|wind ?mills?|wind|hydrogen|bio(mass|gas)|diesel|gensets?|generators?|transport\w*|freight|shipping|trucks?|coke|cupola|natural gas|loud|nois[ey]|vibrat\w+)\b|(பேட்டரி|காற்றாலை|டீசல்|ஜெனரேட்டர்|போக்குவரத்து)\S*/],
];

/** Amounts a visitor may give. The hour, date, heat number and wait of a question are read elsewhere. */
const AMOUNT_RE = /(₹|\brs\.? ?|\brupees? )?(\d[\d,]*(?:\.\d+)?) ?(kva|kwp?|mw|lakhs?|crores?|%|percent|per cent|tonn?e?s?|tons?|heats?|shifts?|furnaces?|panels?|units?|kwh|months?|years?|days?)?(?![\w.])/g;
const AMOUNT_ON = new Set<string>("impact_annual price_capex savings_mv demand_charge decarbonise_solar carbon_cbam heats_sec bill_drivers".split(" "));
const digits = (s: string) => s.replace(/,/g, "");

const visible = (a: AdvisorAnswer) => [a.title, a.summary, ...a.bullets, ...a.metrics.map((m) => `${m.label} ${m.value}`), a.uncertainty].join(" ").toLowerCase();

/** For a question no topic was sure of: what it names, when the likely topics have no figure for it. */
export function gapNear(norm: string, intents: readonly string[], snap: PlantDataSnapshot, ta: boolean): string | null {
  const reach = (list?: string) => !list || list.split(" ").some((i) => intents.includes(i));
  const own = GAPS.find((g) => reach(g.on) && g.when.test(norm));
  if (own) return own.say(snap)[ta ? 1 : 0];
  // A cost word matters only when the leading topic is about money.
  const named = NAMED.find(([re, on]) => (!on || on.split(" ").includes(intents[0])) && re.test(norm));
  return named ? nothingOn(norm.match(named[0])![0], ta) : null;
}

const nothingOn = (word: string, ta: boolean) =>
  ta ? `இங்குள்ள ஆலைத் தரவில் "${word}" பற்றி எதுவும் இல்லை.` : `The plant data here has nothing on "${word}".`;

/** What the question names that this answer leaves out, or null when it covers the question. */
export function gapIn(question: string, norm: string, a: AdvisorAnswer, snap: PlantDataSnapshot): string | null {
  const ta = a.lang === "ta";
  const { intent, ask } = a.classification;
  if (ask === "not_counted" || ask === "safe_limit") return null;
  // Full first answers written for one question say themselves what they leave out.
  if (["plan_hours", "cut_output", "today_saving", "sec_month", "max_demand", "cd_cut", "harmonics", "contact", "refund", "named_payback"].includes(ask ?? "")) return null;
  const on = (list?: string) => !list || list.split(" ").includes(intent);
  for (const g of GAPS) if (on(g.on) && g.when.test(norm)) return g.say(snap)[ta ? 1 : 0];
  if (["uses_ai", "privacy", "typed_text", "customers", "made_by", "schneider", "how_to_start", "study"].includes(ask ?? "") && !/subsid|maaniyam|மானிய/.test(norm)) return null;
  const text = visible(a);
  for (const [re, list] of NAMED) {
    const word = on(list) && norm.match(re)?.[0];
    if (word && !text.includes(word.slice(0, 5))) return nothingOn(word, ta);
  }
  if (!AMOUNT_ON.has(intent) || ask === "crossing") return null;
  const e = a.classification.entities;
  if (e?.hours?.length || e?.isoDate || e?.monthDay || e?.heatNo != null) return null;
  const shown = digits(text);
  for (const m of digits(question.toLowerCase()).matchAll(AMOUNT_RE)) {
    const [whole, sign, n, unit = ""] = m;
    if (!unit && !sign) continue;
    if (/^(months?|years?|days?)$/.test(unit) && Number(n) <= 1) continue;
    if (/%|percent|per cent/.test(unit) && Number(n) === 50) continue;
    if (Number(n) === 100 && /%|percent/.test(unit)) continue;
    // ₹32 lakh may be shown as ₹32.0 lakh or 3200000.
    const forms = [n, Number(n).toFixed(1), ...(/lakh/.test(unit) ? [String(Number(n) * 1e5)] : /crore/.test(unit) ? [String(Number(n) * 1e7)] : [String(Number(n) / 1e5), (Number(n) / 1e5).toFixed(1)])];
    // "29 lakh" for 29.8 is the same figure, said loosely.
    if (forms.some((f) => new RegExp(`(^|[^\\d.])${f.replace(".", "\\.")}(?!\\d)`).test(shown))) continue;
    const what = whole.trim();
    return ta ? `${what} என்ற அளவுக்கு இங்கே கணக்கு இல்லை.` : `I can't work out a figure for ${what}: the plant data has no case for it.`;
  }
  return null;
}
