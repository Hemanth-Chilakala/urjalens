"""Short, machine-drafted copy. Native-speaker review is tracked in TRANSLATIONS.md.

All user-facing copy lives here. Numeric placeholders use Western digits in every
language. Titles deliberately leave room under WhatsApp's Unicode-codepoint caps.
"""

from datetime import date

LANGUAGES = ("en", "ta", "hi", "kn", "te")
NAMES = dict(zip(LANGUAGES, ("English", "தமிழ்", "हिन्दी", "ಕನ್ನಡ", "తెలుగు")))
TEMPLATES: dict[str, dict[str, str]] = {}


def _add(key: str, *values: str) -> None:
    assert len(values) == len(LANGUAGES)
    TEMPLATES[key] = dict(zip(LANGUAGES, values))


# Local short dates: weekday + day + month, Western digits. Monday first, as in
# date.weekday(). Tamil uses full weekday names: dotted abbreviations are rare in
# chat. Indic months are full names, which are short and unambiguous.
WEEKDAYS = {
    "en": ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"),
    "ta": ("திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி", "ஞாயிறு"),
    "hi": ("सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि", "रवि"),
    "kn": ("ಸೋಮ", "ಮಂಗಳ", "ಬುಧ", "ಗುರು", "ಶುಕ್ರ", "ಶನಿ", "ಭಾನು"),
    "te": ("సోమ", "మంగళ", "బుధ", "గురు", "శుక్ర", "శని", "ఆది"),
}
MONTHS = {
    "en": ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"),
    "ta": ("ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"),
    "hi": ("जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"),
    "kn": ("ಜನವರಿ", "ಫೆಬ್ರವರಿ", "ಮಾರ್ಚ್", "ಏಪ್ರಿಲ್", "ಮೇ", "ಜೂನ್", "ಜುಲೈ", "ಆಗಸ್ಟ್", "ಸೆಪ್ಟೆಂಬರ್", "ಅಕ್ಟೋಬರ್", "ನವೆಂಬರ್", "ಡಿಸೆಂಬರ್"),
    "te": ("జనవరి", "ఫిబ్రవరి", "మార్చి", "ఏప్రిల్", "మే", "జూన్", "జులై", "ఆగస్టు", "సెప్టెంబర్", "అక్టోబర్", "నవంబర్", "డిసెంబర్"),
}


def short_date(day: date, lang: str) -> str:
    """'Fri 27 Nov', 'வெள்ளி 27 நவம்பர்', 'शुक्र 27 नवंबर'."""
    lang = lang if lang in LANGUAGES else "en"
    return f"{WEEKDAYS[lang][day.weekday()]} {day.day} {MONTHS[lang][day.month - 1]}"


def day_month(day: date, lang: str) -> str:
    """'26 Nov', '26 நவம்பர்', '26 नवंबर'."""
    lang = lang if lang in LANGUAGES else "en"
    return f"{day.day} {MONTHS[lang][day.month - 1]}"


def month_year(day: date, lang: str) -> str:
    lang = lang if lang in LANGUAGES else "en"
    return f"{MONTHS[lang][day.month - 1]} {day.year}"


_add("welcome", "Hello! *{plant}* · UrjaLens here. Let's save energy today.", "வணக்கம்! *{plant}* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம்.", "नमस्ते! *{plant}* · UrjaLens. आइए, आज बिजली बचाएँ।", "ನಮಸ್ಕಾರ! *{plant}* · UrjaLens. ಇಂದು ವಿದ್ಯುತ್ ಉಳಿಸೋಣ.", "నమస్కారం! *{plant}* · UrjaLens. ఈరోజు కరెంట్ ఆదా చేద్దాం.")
_add("menu_body", "What would you like to check?", "எதைப் பார்க்கலாம்?", "क्या देखना है?", "ಏನು ನೋಡೋಣ?", "ఏం చూడాలి?")
_add("menu", "Menu", "மெனு", "मेन्यू", "ಮೆನು", "మెనూ")
_add("brief", "Daily brief", "தின அறிக்கை", "रोज़ की रिपोर्ट", "ದಿನದ ವರದಿ", "రోజు రిపోర్ట్")
_add("actions", "Today's actions", "இன்றைய வேலை", "आज के काम", "ಇಂದಿನ ಕೆಲಸ", "ఈరోజు పనులు")
_add("log", "Log a heat", "ஹீட் பதிவு", "हीट दर्ज करें", "ಹೀಟ್ ದಾಖಲಿಸಿ", "హీట్ నమోదు")
_add("plan", "Next day plan", "அடுத்த நாள் திட்டம்", "अगले दिन का प्लान", "ಮುಂದಿನ ದಿನದ ಪ್ಲಾನ್", "తదుపరి రోజు ప్లాన్")
_add("bill", "Bill so far", "இதுவரை பில்", "अब तक का बिल", "ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್", "ఇప్పటి వరకు బిల్")
_add("status", "Live status", "இப்போதைய நிலை", "अभी की स्थिति", "ಈಗಿನ ಸ್ಥಿತಿ", "ఇప్పటి స్థితి")
_add("language", "Language", "மொழி", "भाषा", "ಭಾಷೆ", "భాష")
_add("choose_language", "Choose your language.", "உங்கள் மொழியைத் தேர்வு செய்யுங்கள்.", "अपनी भाषा चुनें।", "ನಿಮ್ಮ ಭಾಷೆ ಆರಿಸಿ.", "మీ భాష ఎంచుకోండి.")
_add("language_saved", "English selected. Type menu anytime.", "தமிழ் தேர்வு செய்யப்பட்டது. எப்போது வேண்டுமானாலும் menu என அனுப்புங்கள்.", "हिन्दी चुनी गई। कभी भी menu भेजें।", "ಕನ್ನಡ ಆಯ್ಕೆಯಾಗಿದೆ. ಯಾವಾಗ ಬೇಕಾದರೂ menu ಕಳುಹಿಸಿ.", "తెలుగు ఎంచుకున్నారు. ఎప్పుడైనా menu పంపండి.")
# Brief (R2K14): lead with what the supervisor controls, the furnace kWh per
# liquid tonne against the grade targets; the site figure is the owner's target.
_add("brief_head", "*Daily brief*\nLast production day · {day}", "*தின அறிக்கை*\nகடைசி உற்பத்தி நாள் · {day}", "*रोज़ की रिपोर्ट*\nपिछला प्रोडक्शन दिन · {day}", "*ದಿನದ ವರದಿ*\nಕೊನೆಯ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · {day}", "*రోజు రిపోర్ట్*\nచివరి ప్రొడక్షన్ రోజు · {day}")
_add("brief_furnace",
     "Furnace: {furnace} kWh/t liquid (grade targets {targets})",
     "ஃபர்னஸ்: {furnace} kWh/t உருகிய உலோகம் (கிரேடு இலக்குகள் {targets})",
     "फर्नेस: {furnace} kWh/t लिक्विड मेटल (ग्रेड लक्ष्य {targets})",
     "ಫರ್ನೇಸ್: {furnace} kWh/t ಕರಗಿದ ಲೋಹ (ಗ್ರೇಡ್ ಗುರಿ {targets})",
     "ఫర్నేస్: {furnace} kWh/t కరిగిన లోహం (గ్రేడ్ లక్ష్యాలు {targets})")
_add("brief_furnace_targets",
     "Furnace grade targets: {targets} kWh/t liquid",
     "ஃபர்னஸ் கிரேடு இலக்குகள்: {targets} kWh/t உருகிய உலோகம்",
     "फर्नेस ग्रेड लक्ष्य: {targets} kWh/t लिक्विड मेटल",
     "ಫರ್ನೇಸ್ ಗ್ರೇಡ್ ಗುರಿ: {targets} kWh/t ಕರಗಿದ ಲೋಹ",
     "ఫర్నేస్ గ్రేడ్ లక్ష్యాలు: {targets} kWh/t కరిగిన లోహం")
_add("brief_body",
     "Plant: {sec} kWh/t good · Baseline: {baseline} kWh/t\nWasted: {wasted}\nSavings estimated on demo data (M&V), {days} usable days: {verified}",
     "ஆலை: {sec} kWh/t நல்ல காஸ்டிங் · பழைய அளவு: {baseline} kWh/t\nவீணான தொகை: {wasted}\nடெமோ தரவில் கணித்த சேமிப்பு (M&V), பயன்படுத்தக்கூடிய {days} நாள்: {verified}",
     "प्लांट: {sec} kWh/t अच्छी कास्टिंग · बेसलाइन: {baseline} kWh/t\nबर्बादी: {wasted}\nडेमो डेटा पर अनुमानित बचत (M&V), {days} उपयोगी दिन: {verified}",
     "ಪ್ಲಾಂಟ್: {sec} kWh/t ಉತ್ತಮ ಕಾಸ್ಟಿಂಗ್ · ಹಿಂದಿನ ಮಟ್ಟ: {baseline} kWh/t\nವ್ಯರ್ಥ: {wasted}\nಡೆಮೊ ಡೇಟಾದಲ್ಲಿ ಅಂದಾಜಿಸಿದ ಉಳಿತಾಯ (M&V), ಬಳಸಬಹುದಾದ {days} ದಿನ: {verified}",
     "ప్లాంట్: {sec} kWh/t మంచి కాస్టింగ్ · బేస్‌లైన్: {baseline} kWh/t\nవృథా: {wasted}\nడెమో డేటాపై అంచనా వేసిన ఆదా (M&V), ఉపయోగపడే {days} రోజులు: {verified}")
_add("brief_missing_weight_one",
     "{count} heat on {date} has no weight. Please enter its real weight in the {date} log.",
     "{date} அன்று {count} ஹீட்டுக்கு எடை இல்லை. {date} பதிவில் உண்மையான எடையை சேருங்கள்.",
     "{date} की {count} हीट का वज़न नहीं है। {date} के लॉग में असली वज़न दर्ज करें।",
     "{date} ರಂದು {count} ಹೀಟ್ ತೂಕ ಇಲ್ಲ. {date} ಲಾಗ್‌ನಲ್ಲಿ ನಿಜವಾದ ತೂಕ ದಾಖಲಿಸಿ.",
     "{date} న {count} హీట్‌కు బరువు లేదు. {date} లాగ్‌లో అసలు బరువు నమోదు చేయండి.")
_add("brief_missing_weights",
     "{count} heats on {date} have no weight. Please enter their real weights in the {date} log.",
     "{date} அன்று {count} ஹீட்களுக்கு எடை இல்லை. {date} பதிவில் உண்மையான எடைகளை சேருங்கள்.",
     "{date} की {count} हीट का वज़न नहीं है। {date} के लॉग में असली वज़न दर्ज करें।",
     "{date} ರಂದು {count} ಹೀಟ್‌ಗಳಿಗೆ ತೂಕ ಇಲ್ಲ. {date} ಲಾಗ್‌ನಲ್ಲಿ ನಿಜವಾದ ತೂಕ ದಾಖಲಿಸಿ.",
     "{date} న {count} హీట్‌లకు బరువు లేదు. {date} లాగ్‌లో అసలు బరువు నమోదు చేయండి.")
_add("alerts_now", "*Alerts now*", "*இப்போதைய எச்சரிக்கைகள்*", "*अभी के अलर्ट*", "*ಈಗಿನ ಎಚ್ಚರಿಕೆಗಳು*", "*ఇప్పటి అలర్ట్‌లు*")
_add("action_body", "*{n}. {finding}*\nPotential: {saving}/month", "*{n}. {finding}*\nசேமிக்கலாம்: {saving}/மாதம்", "*{n}. {finding}*\nसंभावित बचत: {saving}/महीना", "*{n}. {finding}*\nಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು", "*{n}. {finding}*\nఆదా అవకాశం: {saving}/నెల")
# A question carries its own amount for that day; no monthly figure, no "potential".
_add("question_body", "*{n}. To confirm*\n{finding}", "*{n}. உறுதி செய்ய*\n{finding}", "*{n}. पुष्टि करें*\n{finding}", "*{n}. ಖಚಿತಪಡಿಸಿ*\n{finding}", "*{n}. నిర్ధారించండి*\n{finding}")
_add("risk_body", "*{n}. {finding}*\nDemand-charge risk if repeated: {saving}/month", "*{n}. {finding}*\nமீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்: {saving}/மாதம்", "*{n}. {finding}*\nदोबारा हुआ तो डिमांड चार्ज का जोखिम: {saving}/महीना", "*{n}. {finding}*\nಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ: {saving}/ತಿಂಗಳು", "*{n}. {finding}*\nమళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం: {saving}/నెల")
_add("done", "Done", "முடிந்தது", "हो गया", "ಆಯಿತು", "అయింది")
_add("assign", "Assign", "ஒப்படை", "सौंपें", "ವಹಿಸಿ", "అప్పగించండి")
_add("later", "Later", "பிறகு", "बाद में", "ನಂತರ", "తర్వాత")
_add("noted", "Noted", "கவனித்தேன்", "नोट किया", "ಗಮನಿಸಿದೆ", "గమనించాను")
_add("done_body", "Thank you! Marked done. {saving} saved per month if this fix holds. We'll verify it with the meter.", "நன்றி! முடிந்ததாகப் பதிவு செய்தோம். சரி செய்தது தொடர்ந்தால் மாதம் {saving} சேமிக்கலாம். மீட்டரில் உறுதி செய்வோம்.", "धन्यवाद! काम पूरा दर्ज किया। सुधार बना रहा तो हर महीने {saving} बचेंगे। मीटर से पुष्टि करेंगे।", "ಧನ್ಯವಾದ! ಕೆಲಸ ಆಯಿತು ಎಂದು ದಾಖಲಿಸಿದ್ದೇವೆ. ಸರಿಪಡಿಸಿದ್ದು ಮುಂದುವರಿದರೆ ತಿಂಗಳಿಗೆ {saving} ಉಳಿಯುತ್ತದೆ. ಮೀಟರ್‌ನಲ್ಲಿ ಪರಿಶೀಲಿಸೋಣ.", "ధన్యవాదాలు! పని పూర్తయినట్టు నమోదు చేశాం. సరిచేసింది కొనసాగితే నెలకు {saving} ఆదా అవుతుంది. మీటర్‌తో నిర్ధారిస్తాం.")
_add("later_body", "Okay, left open. Come back through actions when ready.", "சரி, வேலை திறந்தே இருக்கும். தயாரானதும் actions என அனுப்புங்கள்.", "ठीक है, काम खुला रहेगा। तैयार हों तो actions भेजें।", "ಸರಿ, ಕೆಲಸ ಬಾಕಿ ಇರುತ್ತದೆ. ಸಿದ್ಧವಾದಾಗ actions ಕಳುಹಿಸಿ.", "సరే, పని పెండింగ్‌లో ఉంటుంది. సిద్ధమైనప్పుడు actions పంపండి.")
_add("noted_body", "Noted, thank you. Avoid starting the furnace and sand plant together.", "சரி, கவனித்தோம். நன்றி. ஃபர்னஸையும் சாண்ட் பிளான்ட்டையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள்.", "ठीक है, नोट किया। धन्यवाद। फर्नेस और सैंड प्लांट एक साथ शुरू न करें।", "ಸರಿ, ಗಮನಿಸಿದ್ದೇವೆ. ಧನ್ಯವಾದ. ಫರ್ನೇಸ್ ಮತ್ತು ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್ ಒಟ್ಟಿಗೆ ಆರಂಭಿಸಬೇಡಿ.", "సరే, గమనించాం. ధన్యవాదాలు. ఫర్నేస్, శాండ్ ప్లాంట్ ఒకేసారి మొదలుపెట్టకండి.")
_add("owner_prompt", "Who should take this up?", "இந்த வேலையை யாரிடம் கொடுக்கலாம்?", "यह काम किसे दें?", "ಈ ಕೆಲಸ ಯಾರಿಗೆ ಕೊಡೋಣ?", "ఈ పని ఎవరికి ఇవ్వాలి?")
_add("maintenance", "Maintenance", "பராமரிப்பு", "मेंटेनेंस", "ಮೈಂಟೆನನ್ಸ್", "మెయింటెనెన్స్")
_add("production", "Production", "உற்பத்தி", "प्रोडक्शन", "ಪ್ರೊಡಕ್ಷನ್", "ప్రొడక్షన్")
_add("electrical", "Electrical", "மின்சாரப் பிரிவு", "इलेक्ट्रिकल", "ಎಲೆಕ್ಟ್ರಿಕಲ್", "ఎలక్ట్రికల్")
# TA: 'Handed over: <team>' avoids a case ending on the owner, so no owner label
# is doubled or mis-inflected (F21).
_add("assigned_body", "Assigned to {owner}. Thank you.", "வேலை ஒப்படைக்கப்பட்டது: {owner}. நன்றி.", "{owner} को सौंप दिया। धन्यवाद।", "{owner} ತಂಡಕ್ಕೆ ಕೊಟ್ಟಿದ್ದೇವೆ. ಧನ್ಯವಾದ.", "{owner} టీమ్‌కు అప్పగించాం. ధన్యవాదాలు.")
_add("not_found", "That action is unavailable. Type actions for the latest list.", "அந்த வேலை இப்போது இல்லை. புதிய பட்டியலுக்கு actions அனுப்புங்கள்.", "वह काम अभी नहीं मिला। नई सूची के लिए actions भेजें।", "ಆ ಕೆಲಸ ಈಗ ಸಿಗಲಿಲ್ಲ. ಹೊಸ ಪಟ್ಟಿಗೆ actions ಕಳುಹಿಸಿ.", "ఆ పని ఇప్పుడు లేదు. తాజా జాబితాకు actions పంపండి.")
_add("no_actions", "No open actions. Thank you for checking!", "நிலுவை வேலை இல்லை. பார்த்ததற்கு நன்றி!", "कोई काम बाकी नहीं। देखने के लिए धन्यवाद!", "ಬಾಕಿ ಕೆಲಸವಿಲ್ಲ. ನೋಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದ!", "పెండింగ్ పనులు లేవు. చూసినందుకు ధన్యవాదాలు!")
# R2-D18: heats are detected from furnace power; the log adds grade and weight.
_add("log_instructions",
     "Heats are detected from furnace power. After tapping, send heat number, grade and weight:\n*H 7 SG 1450* (kg)\n*H 7 SG 1.45* (tonnes)\nFG = FG260 · SG = SG500-7\nWeight: 500–3,000 kg",
     "ஹீட்களை ஃபர்னஸ் மின்சாரத்திலிருந்து கண்டறிகிறோம். டேப்பிங் முடிந்ததும் ஹீட் எண், கிரேடு, எடை அனுப்புங்கள்:\n*H 7 SG 1450* (கிலோ)\n*H 7 SG 1.45* (டன்)\nFG = FG260 · SG = SG500-7\nஎடை: 500–3,000 கிலோ",
     "हीट फर्नेस की बिजली से पहचानी जाती हैं। टैपिंग के बाद हीट नंबर, ग्रेड और वज़न भेजें:\n*H 7 SG 1450* (किलो)\n*H 7 SG 1.45* (टन)\nFG = FG260 · SG = SG500-7\nवज़न: 500–3,000 किलो",
     "ಹೀಟ್‌ಗಳನ್ನು ಫರ್ನೇಸ್ ವಿದ್ಯುತ್‌ನಿಂದ ಗುರುತಿಸುತ್ತೇವೆ. ಟ್ಯಾಪಿಂಗ್ ಆದಮೇಲೆ ಹೀಟ್ ಸಂಖ್ಯೆ, ಗ್ರೇಡ್, ತೂಕ ಕಳುಹಿಸಿ:\n*H 7 SG 1450* (ಕೆಜಿ)\n*H 7 SG 1.45* (ಟನ್)\nFG = FG260 · SG = SG500-7\nತೂಕ: 500–3,000 ಕೆಜಿ",
     "హీట్‌లను ఫర్నేస్ కరెంట్ నుంచి గుర్తిస్తాం. ట్యాపింగ్ తర్వాత హీట్ నంబర్, గ్రేడ్, బరువు పంపండి:\n*H 7 SG 1450* (కిలో)\n*H 7 SG 1.45* (టన్నులు)\nFG = FG260 · SG = SG500-7\nబరువు: 500–3,000 కిలో")
_add("log_invalid",
     "Check the heat number, FG/SG grade and weight (500–3,000 kg or 0.5–3.0 t). Example: *H 7 SG 1450*",
     "ஹீட் எண், FG/SG கிரேடு, எடை (500–3,000 கிலோ அல்லது 0.5–3.0 டன்) சரிபாருங்கள். உதாரணம்: *H 7 SG 1450*",
     "हीट नंबर, FG/SG ग्रेड और वज़न (500–3,000 किलो या 0.5–3.0 टन) जाँचें। उदाहरण: *H 7 SG 1450*",
     "ಹೀಟ್ ಸಂಖ್ಯೆ, FG/SG ಗ್ರೇಡ್, ತೂಕ (500–3,000 ಕೆಜಿ ಅಥವಾ 0.5–3.0 ಟನ್) ನೋಡಿ. ಉದಾಹರಣೆ: *H 7 SG 1450*",
     "హీట్ నంబర్, FG/SG గ్రేడ్, బరువు (500–3,000 కిలో లేదా 0.5–3.0 టన్నులు) సరిచూడండి. ఉదాహరణ: *H 7 SG 1450*")
_add("log_ok", "*Heat {heat_no} logged* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nHold: {hold} min", "*ஹீட் {heat_no} பதிவு செய்தோம்* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nஹோல்டிங்: {hold} நிமி", "*हीट {heat_no} दर्ज हुई* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nहोल्ड: {hold} मिनट", "*ಹೀಟ್ {heat_no} ದಾಖಲಿಸಿದೆವು* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nಹೋಲ್ಡ್: {hold} ನಿಮಿಷ", "*హీట్ {heat_no} నమోదైంది* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nహోల్డ్: {hold} నిమి")
# P3 contract: saved_to_plant_log False means a session-local demo preview.
_add("log_preview",
     "*Heat {heat_no} matched (preview)* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nHold: {hold} min\nDemo preview only: not written to the shared plant log.",
     "*ஹீட் {heat_no} பொருத்தப்பட்டது (முன்னோட்டம்)* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nஹோல்டிங்: {hold} நிமி\nடெமோ முன்னோட்டம் மட்டும்: பொது ஆலைப் பதிவேட்டில் சேமிக்கவில்லை.",
     "*हीट {heat_no} मैच हुई (प्रीव्यू)* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nहोल्ड: {hold} मिनट\nसिर्फ़ डेमो प्रीव्यू: साझा प्लांट लॉग में दर्ज नहीं किया गया।",
     "*ಹೀಟ್ {heat_no} ಹೊಂದಿಕೆಯಾಯಿತು (ಮುನ್ನೋಟ)* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nಹೋಲ್ಡ್: {hold} ನಿಮಿಷ\nಡೆಮೊ ಮುನ್ನೋಟ ಮಾತ್ರ: ಹಂಚಿದ ಪ್ಲಾಂಟ್ ಲಾಗ್‌ನಲ್ಲಿ ದಾಖಲಿಸಿಲ್ಲ.",
     "*హీట్ {heat_no} మ్యాచ్ అయింది (ప్రివ్యూ)* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nహోల్డ్: {hold} నిమి\nడెమో ప్రివ్యూ మాత్రమే: షేర్డ్ ప్లాంట్ లాగ్‌లో నమోదు చేయలేదు.")
_add("log_failed",
     "No detected heat to match yet. Heats are detected from furnace power: check the number and send it again after tapping.",
     "பொருத்த ஹீட் இன்னும் கண்டறியப்படவில்லை. ஹீட்களை ஃபர்னஸ் மின்சாரத்திலிருந்து கண்டறிகிறோம்: எண்ணைப் பார்த்து, டேப்பிங் முடிந்ததும் மீண்டும் அனுப்புங்கள்.",
     "मैच करने के लिए अभी कोई हीट नहीं मिली। हीट फर्नेस की बिजली से पहचानी जाती है: नंबर जाँचें और टैपिंग के बाद फिर भेजें।",
     "ಹೊಂದಿಸಲು ಇನ್ನೂ ಹೀಟ್ ಪತ್ತೆಯಾಗಿಲ್ಲ. ಹೀಟ್‌ಗಳನ್ನು ಫರ್ನೇಸ್ ವಿದ್ಯುತ್‌ನಿಂದ ಗುರುತಿಸುತ್ತೇವೆ: ಸಂಖ್ಯೆ ನೋಡಿ, ಟ್ಯಾಪಿಂಗ್ ಆದಮೇಲೆ ಮತ್ತೆ ಕಳುಹಿಸಿ.",
     "మ్యాచ్ చేయడానికి ఇంకా హీట్ గుర్తించలేదు. హీట్‌లను ఫర్నేస్ కరెంట్ నుంచి గుర్తిస్తాం: నంబర్ చూసి, ట్యాపింగ్ తర్వాత మళ్లీ పంపండి.")
# R2-D18, R2SOL22: the power trace shows a long hold, not its cause. The
# supervisor checks the cause; moulds not ready is one example, not a finding.
_add("hold_note",
     "Hold was over 15 min. Please check the cause (e.g. moulds not ready) before the next heat.",
     "ஹோல்டிங் 15 நிமிடத்துக்கு மேல். அடுத்த ஹீட்டுக்கு முன் காரணத்தைப் பாருங்கள் (உதா: மோல்டுகள் தயாராக இல்லை).",
     "होल्ड 15 मिनट से ज़्यादा था। अगली हीट से पहले कारण जाँचें (जैसे मोल्ड तैयार नहीं थे)।",
     "ಹೋಲ್ಡ್ 15 ನಿಮಿಷ ಮೀರಿದೆ. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಕಾರಣ ಪರಿಶೀಲಿಸಿ (ಉದಾ: ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿಲ್ಲ).",
     "హోల్డ్ 15 నిమిషాలు దాటింది. తర్వాతి హీట్‌కు ముందే కారణం చూడండి (ఉదా: మోల్డ్‌లు సిద్ధంగా లేవు).")
_add("plan_tomorrow", "Tomorrow", "நாளை", "कल", "ನಾಳೆ", "రేపు")
_add("plan_next_day", "Next production day", "அடுத்த உற்பத்தி நாள்", "अगला प्रोडक्शन दिन", "ಮುಂದಿನ ಪ್ರೊಡಕ್ಷನ್ ದಿನ", "తదుపరి ప్రొడక్షన్ రోజు")
_add("plan_body", "*{heading} · {day}*\nHeat starts ({n_heats}): {times}\nHeats moved out of peak: {moved}", "*{heading} · {day}*\nஹீட் தொடக்கம் ({n_heats}): {times}\nபீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: {moved}", "*{heading} · {day}*\nहीट शुरू ({n_heats}): {times}\nपीक से हटाई गई हीट: {moved}", "*{heading} · {day}*\nಹೀಟ್ ಆರಂಭ ({n_heats}): {times}\nಪೀಕ್‌ನಿಂದ ಸರಿಸಿದ ಹೀಟ್‌ಗಳು: {moved}", "*{heading} · {day}*\nహీట్ ప్రారంభం ({n_heats}): {times}\nపీక్ నుంచి మార్చిన హీట్‌లు: {moved}")
_add("plan_moulds", "Moulds: {initial} heats ready by {first}, then 1 every ~{minutes} min", "மோல்டுகள்: {first}-க்குள் {initial} ஹீட்டுக்கு தயார், பிறகு ~{minutes} நிமிடத்துக்கு 1", "मोल्ड: {first} तक {initial} हीट के लिए तैयार, फिर हर ~{minutes} मिनट में 1", "ಮೋಲ್ಡ್: {first}ರೊಳಗೆ {initial} ಹೀಟ್‌ಗೆ ಸಿದ್ಧ, ನಂತರ ಪ್ರತಿ ~{minutes} ನಿಮಿಷಕ್ಕೆ 1", "మోల్డ్‌లు: {first} లోపు {initial} హీట్‌లకు సిద్ధం, తర్వాత ప్రతి ~{minutes} నిమిషాలకు 1")
_add("plan_saving", "Potential saving: {saving}/day", "சேமிக்கலாம்: {saving}/நாள்", "संभावित बचत: {saving}/दिन", "ಉಳಿಸಬಹುದು: {saving}/ದಿನ", "ఆదా అవకాశం: {saving}/రోజు")
_add("plan_saving_none", "Saving not estimated: the usual start times are not feasible.", "சேமிப்பு கணக்கிடவில்லை: வழக்கமான தொடக்க நேரங்கள் சாத்தியமில்லை.", "बचत का अनुमान नहीं: सामान्य शुरुआती समय संभव नहीं हैं।", "ಉಳಿತಾಯ ಅಂದಾಜಿಸಿಲ್ಲ: ಸಾಮಾನ್ಯ ಆರಂಭ ಸಮಯಗಳು ಸಾಧ್ಯವಿಲ್ಲ.", "ఆదా అంచనా వేయలేదు: మామూలు ప్రారంభ సమయాలు సాధ్యం కావు.")
_add("plan_custom", "Custom plan sent from the Scheduler", "Scheduler-இலிருந்து அனுப்பிய தனி திட்டம்", "Scheduler से भेजा गया अलग प्लान", "Schedulerನಿಂದ ಕಳುಹಿಸಿದ ಪ್ರತ್ಯೇಕ ಪ್ಲಾನ್", "Scheduler నుంచి పంపిన ప్రత్యేక ప్లాన్")
_add("approve", "Approve", "ஒப்புதல்", "मंज़ूर", "ಒಪ್ಪಿಗೆ", "ఆమోదం")
_add("change", "Change", "மாற்று", "बदलें", "ಬದಲಿಸಿ", "మార్చండి")
_add("plan_approved", "Plan for {day} approved. Keep moulds ready for these starts.", "{day} திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள்.", "{day} का प्लान मंज़ूर हुआ। इन समयों के लिए मोल्ड तैयार रखें।", "{day} ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆಯಾಗಿದೆ. ಈ ಸಮಯಗಳಿಗೆ ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ.", "{day} ప్లాన్ ఆమోదించారు. ఈ సమయాలకు మోల్డ్‌లు సిద్ధంగా ఉంచండి.")
_add("plan_stale", "This plan has expired or changed. Type plan to see and approve the latest one.", "இந்தத் திட்டம் காலாவதியானது அல்லது மாறியுள்ளது. புதிய திட்டத்தைப் பார்த்து ஒப்புதல் தர plan அனுப்புங்கள்.", "यह प्लान पुराना हो गया या बदल गया है। नया प्लान देखकर मंज़ूर करने के लिए plan भेजें।", "ಈ ಪ್ಲಾನ್ ಹಳೆಯದಾಗಿದೆ ಅಥವಾ ಬದಲಾಗಿದೆ. ಹೊಸದನ್ನು ನೋಡಿ ಒಪ್ಪಲು plan ಕಳುಹಿಸಿ.", "ఈ ప్లాన్ గడువు ముగిసింది లేదా మారింది. తాజా ప్లాన్ చూసి ఆమోదించేందుకు plan పంపండి.")
_add("plan_unavailable", "No feasible plan is ready yet. Open the Scheduler on the dashboard.", "இன்னும் செயல்படுத்தக்கூடிய திட்டம் இல்லை. டாஷ்போர்டில் Scheduler திறக்கவும்.", "अभी चलने लायक प्लान तैयार नहीं है। डैशबोर्ड पर Scheduler खोलें।", "ಇನ್ನೂ ಸಾಧ್ಯವಾದ ಪ್ಲಾನ್ ಸಿದ್ಧವಾಗಿಲ್ಲ. ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ.", "ఇంకా అమలు చేయగల ప్లాన్ సిద్ధం కాలేదు. డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి.")
_add("change_body", "Open the Scheduler on the dashboard to change the plan.", "திட்டத்தை மாற்ற டாஷ்போர்டில் Scheduler திறக்கவும்.", "प्लान बदलने के लिए डैशबोर्ड पर Scheduler खोलें।", "ಪ್ಲಾನ್ ಬದಲಿಸಲು ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ.", "ప్లాన్ మార్చడానికి డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి.")
# Bill (R2K23): head, optional ToD lines, demand block, optional tax line, tariff.
_add("bill_head",
     "*Bill so far · {month}* ({days} days)\nEnergy: {kwh} kWh · {energy}",
     "*இதுவரை பில் · {month}* ({days} நாள்)\nமின்சாரம்: {kwh} kWh · {energy}",
     "*अब तक का बिल · {month}* ({days} दिन)\nबिजली: {kwh} kWh · {energy}",
     "*ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ · {month}* ({days} ದಿನ)\nವಿದ್ಯುತ್: {kwh} kWh · {energy}",
     "*ఇప్పటి వరకు బిల్ · {month}* ({days} రోజులు)\nకరెంట్: {kwh} kWh · {energy}")
_add("bill_peak", "Peak kWh ({peak_pct}): {peak_kwh}", "பீக் kWh ({peak_pct}): {peak_kwh}", "पीक kWh ({peak_pct}): {peak_kwh}", "ಪೀಕ್ kWh ({peak_pct}): {peak_kwh}", "పీక్ kWh ({peak_pct}): {peak_kwh}")
_add("bill_night", "Night kWh ({night_pct}): {night_kwh}", "இரவு kWh ({night_pct}): {night_kwh}", "रात kWh ({night_pct}): {night_kwh}", "ರಾತ್ರಿ kWh ({night_pct}): {night_kwh}", "రాత్రి kWh ({night_pct}): {night_kwh}")
_add("bill_body",
     "Max demand: {md} kVA · billed on {billable} kVA (floor {floor} kVA)\nDemand charge: {demand}\nPF: {pf} · PF penalty: {pf_penalty}\n*Total: {total}*",
     "அதிகபட்ச டிமாண்ட்: {md} kVA · பில் {billable} kVA-க்கு (குறைந்தபட்சம் {floor} kVA)\nடிமாண்ட் கட்டணம்: {demand}\nPF: {pf} · PF அபராதம்: {pf_penalty}\n*மொத்தம்: {total}*",
     "मैक्स डिमांड: {md} kVA · बिल {billable} kVA पर (न्यूनतम {floor} kVA)\nडिमांड चार्ज: {demand}\nPF: {pf} · PF पेनल्टी: {pf_penalty}\n*कुल: {total}*",
     "ಗರಿಷ್ಠ ಡಿಮಾಂಡ್: {md} kVA · ಬಿಲ್ {billable} kVAಗೆ (ಕನಿಷ್ಠ {floor} kVA)\nಡಿಮಾಂಡ್ ಶುಲ್ಕ: {demand}\nPF: {pf} · PF ದಂಡ: {pf_penalty}\n*ಒಟ್ಟು: {total}*",
     "గరిష్ఠ డిమాండ్: {md} kVA · బిల్ {billable} kVAకు (కనీసం {floor} kVA)\nడిమాండ్ చార్జ్: {demand}\nPF: {pf} · PF జరిమానా: {pf_penalty}\n*మొత్తం: {total}*")
_add("bill_tax_excluded", "Electricity tax: not included", "மின்சார வரி: சேர்க்கப்படவில்லை", "बिजली टैक्स: शामिल नहीं", "ವಿದ್ಯುತ್ ತೆರಿಗೆ: ಸೇರಿಸಿಲ್ಲ", "విద్యుత్ పన్ను: చేర్చలేదు")
_add("bill_tariff", "Tariff: {tariff}", "கட்டண விகிதம்: {tariff}", "टैरिफ: {tariff}", "ಟ್ಯಾರಿಫ್: {tariff}", "టారిఫ్: {tariff}")
_add("bill_floor_note", "MD is below the {floor} kVA billing floor, so lowering demand saves nothing this month.", "MD குறைந்தபட்ச {floor} kVA-க்குக் கீழே உள்ளது; இந்த மாதம் டிமாண்டைக் குறைத்தால் பணம் மிச்சமாகாது.", "MD न्यूनतम {floor} kVA से नीचे है, इसलिए इस महीने डिमांड घटाने से बचत नहीं होगी।", "MD ಕನಿಷ್ಠ {floor} kVAಗಿಂತ ಕಡಿಮೆ ಇದೆ; ಈ ತಿಂಗಳು ಡಿಮಾಂಡ್ ಇಳಿಸಿದರೆ ಉಳಿತಾಯ ಇಲ್ಲ.", "MD కనీస {floor} kVA కంటే తక్కువ ఉంది; ఈ నెల డిమాండ్ తగ్గించినా ఆదా ఉండదు.")
_add("bill_unavailable", "The bill summary is not available yet.", "பில் விவரம் இன்னும் தயாராகவில்லை.", "बिल का सारांश अभी उपलब्ध नहीं है।", "ಬಿಲ್ ವಿವರ ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ.", "బిల్ వివరాలు ఇంకా అందుబాటులో లేవు.")
_add("live_body", "*Live · {time}*\nFurnace: {state} · {furnace_kw} kW\nPlant now: {kw} kW\nToday: {kwh} kWh · {heats} heats", "*இப்போது · {time}*\nஃபர்னஸ்: {state} · {furnace_kw} kW\nஆலை இப்போது: {kw} kW\nஇன்று: {kwh} kWh · {heats} ஹீட்கள்", "*अभी · {time}*\nफर्नेस: {state} · {furnace_kw} kW\nप्लांट अभी: {kw} kW\nआज: {kwh} kWh · {heats} हीट", "*ಈಗ · {time}*\nಫರ್ನೇಸ್: {state} · {furnace_kw} kW\nಪ್ಲಾಂಟ್ ಈಗ: {kw} kW\nಇಂದು: {kwh} kWh · {heats} ಹೀಟ್", "*ఇప్పుడు · {time}*\nఫర్నేస్: {state} · {furnace_kw} kW\nప్లాంట్ ఇప్పుడు: {kw} kW\nఈరోజు: {kwh} kWh · {heats} హీట్‌లు")
_add("state_melt", "Melting", "உருகுகிறது", "मेल्टिंग", "ಕರಗುತ್ತಿದೆ", "కరుగుతోంది")
_add("state_melt_tail", "Melting (final stage)", "உருகுகிறது (கடைசி கட்டம்)", "मेल्टिंग (आखिरी चरण)", "ಕರಗುತ್ತಿದೆ (ಕೊನೆಯ ಹಂತ)", "కరుగుతోంది (చివరి దశ)")
_add("state_hold", "Holding", "ஹோல்டிங்", "होल्डिंग", "ಹೋಲ್ಡಿಂಗ್", "హోల్డింగ్")
_add("state_tap", "Tapping", "டேப்பிங்", "टैपिंग", "ಟ್ಯಾಪಿಂಗ್", "ట్యాపింగ్")
_add("state_idle", "Idle", "ஐடில்", "आइडल", "ಐಡಲ್", "ఐడిల్")
_add("state_off", "Off", "ஆஃப்", "बंद", "ಆಫ್", "ఆఫ్")
_add("state_unknown", "Not available", "தகவல் இல்லை", "जानकारी नहीं", "ಮಾಹಿತಿ ಇಲ್ಲ", "వివరాలు లేవు")
_add("help", "Type brief, actions, plan, bill or status. To log a heat: *H 7 SG 1450* (kg). Type language to switch.", "brief, actions, plan, bill அல்லது status அனுப்புங்கள். ஹீட் பதிவு: *H 7 SG 1450* (கிலோ). மொழி மாற்ற language அனுப்புங்கள்.", "brief, actions, plan, bill या status भेजें। हीट दर्ज करें: *H 7 SG 1450* (किलो)। भाषा बदलने के लिए language भेजें।", "brief, actions, plan, bill ಅಥವಾ status ಕಳುಹಿಸಿ. ಹೀಟ್ ದಾಖಲೆ: *H 7 SG 1450* (ಕೆಜಿ). ಭಾಷೆ ಬದಲಿಸಲು language ಕಳುಹಿಸಿ.", "brief, actions, plan, bill లేదా status పంపండి. హీట్ నమోదు: *H 7 SG 1450* (కిలో). భాష మార్చడానికి language పంపండి.")
# Opt-in (R2K15, Meta 'getting opt-in'): say what the person opts in to, name
# the business (UrjaLens) and how to opt out. Commands stay in Latin script.
_add("optin_confirm",
     "UrjaLens messages for {plant} are now on for this number: daily brief, alerts and plan approvals. Reply STOP anytime to stop them.",
     "இந்த எண்ணுக்கு {plant} ஆலையின் UrjaLens செய்திகள் இனி வரும்: தின அறிக்கை, எச்சரிக்கைகள், திட்ட ஒப்புதல். நிறுத்த எப்போது வேண்டுமானாலும் STOP அனுப்புங்கள்.",
     "इस नंबर पर अब {plant} के UrjaLens मैसेज आएँगे: रोज़ की रिपोर्ट, अलर्ट और प्लान मंज़ूरी। बंद करने के लिए कभी भी STOP भेजें।",
     "ಈ ನಂಬರ್‌ಗೆ ಇನ್ನು {plant} ನ UrjaLens ಸಂದೇಶಗಳು ಬರುತ್ತವೆ: ದಿನದ ವರದಿ, ಎಚ್ಚರಿಕೆಗಳು, ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆ. ನಿಲ್ಲಿಸಲು ಯಾವಾಗ ಬೇಕಾದರೂ STOP ಕಳುಹಿಸಿ.",
     "ఈ నంబర్‌కు ఇకపై {plant} UrjaLens మెసేజ్‌లు వస్తాయి: రోజు రిపోర్ట్, అలర్ట్‌లు, ప్లాన్ ఆమోదం. ఆపడానికి ఎప్పుడైనా STOP పంపండి.")
_add("optout_confirm",
     "Done. UrjaLens will not send you scheduled messages (daily brief, alerts, plans) any more. You can still message us anytime. Send START to turn them back on.",
     "சரி. UrjaLens இனி உங்களுக்குத் தானாகச் செய்திகள் (தின அறிக்கை, எச்சரிக்கைகள், திட்டம்) அனுப்பாது. நீங்கள் எப்போது வேண்டுமானாலும் செய்தி அனுப்பலாம். மீண்டும் தொடங்க START அனுப்புங்கள்.",
     "ठीक है। UrjaLens अब आपको अपने-आप मैसेज (रोज़ की रिपोर्ट, अलर्ट, प्लान) नहीं भेजेगा। आप कभी भी मैसेज कर सकते हैं। फिर से चालू करने के लिए START भेजें।",
     "ಸರಿ. UrjaLens ಇನ್ನು ನಿಮಗೆ ತಾನಾಗಿ ಸಂದೇಶಗಳನ್ನು (ದಿನದ ವರದಿ, ಎಚ್ಚರಿಕೆಗಳು, ಪ್ಲಾನ್) ಕಳುಹಿಸುವುದಿಲ್ಲ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಸಂದೇಶ ಕಳುಹಿಸಬಹುದು. ಮತ್ತೆ ಆರಂಭಿಸಲು START ಕಳುಹಿಸಿ.",
     "సరే. UrjaLens ఇకపై మీకు ఆటోమేటిక్‌గా మెసేజ్‌లు (రోజు రిపోర్ట్, అలర్ట్‌లు, ప్లాన్) పంపదు. మీరు ఎప్పుడైనా మెసేజ్ చేయవచ్చు. మళ్లీ మొదలుపెట్టడానికి START పంపండి.")
_add("alert_body", "*Alert*\n{finding}\nPotential: {saving}/month", "*எச்சரிக்கை*\n{finding}\nசேமிக்கலாம்: {saving}/மாதம்", "*अलर्ट*\n{finding}\nसंभावित बचत: {saving}/महीना", "*ಎಚ್ಚರಿಕೆ*\n{finding}\nಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು", "*అలర్ట్*\n{finding}\nఆదా అవకాశం: {saving}/నెల")
_add("risk_alert_body", "*Alert*\n{finding}\nDemand-charge risk if repeated: {saving}/month", "*எச்சரிக்கை*\n{finding}\nமீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்: {saving}/மாதம்", "*अलर्ट*\n{finding}\nदोबारा हुआ तो डिमांड चार्ज का जोखिम: {saving}/महीना", "*ಎಚ್ಚರಿಕೆ*\n{finding}\nಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ: {saving}/ತಿಂಗಳು", "*అలర్ట్*\n{finding}\nమళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం: {saving}/నెల")
_add("hourly", "Current waste: {saving}/hour", "இப்போது வீணாவது: {saving}/மணி", "अभी की बर्बादी: {saving}/घंटा", "ಈಗಿನ ವ್ಯರ್ಥ: {saving}/ಗಂಟೆ", "ఇప్పటి వృథా: {saving}/గంట")
_add("source_simulated", "Demo · simulated data", "டெமோ · சிமுலேஷன் தரவு", "डेमो · सिमुलेटेड डेटा", "ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ", "డెమో · సిమ్యులేటెడ్ డేటా")
_add("source_measured", "Measured data", "மீட்டர் தரவு", "मीटर का डेटा", "ಮೀಟರ್ ಡೇಟಾ", "మీటర్ డేటా")
# KN (R2K24): ಮಾದರಿ also means 'sample'; use the loanword, as Tamil does.
_add("source_modelled", "Model estimate", "மாடல் கணிப்பு", "मॉडल का अनुमान", "ಮಾಡೆಲ್ ಅಂದಾಜು", "మోడల్ అంచనా")
_add("source_assumption", "Assumption", "அனுமானம்", "धारणा", "ಊಹೆ", "ఊహ")

# R2K24: keep the condition ('if it is safe'), not the manner ('safely').
_add("finding.compressor_night", "Compressor on without production: {kw} kW for {hours} h. Switch off when safe.", "உற்பத்தி இல்லாமல் கம்ப்ரசர் ஓடுகிறது: {kw} kW, {hours} மணி. பாதுகாப்பாக இருந்தால் ஆஃப் செய்யுங்கள்.", "प्रोडक्शन बंद, कंप्रेसर चालू: {kw} kW, {hours} घंटे। सुरक्षित हो तो बंद करें।", "ಪ್ರೊಡಕ್ಷನ್ ಇಲ್ಲದೆ ಕಂಪ್ರೆಸರ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಆಫ್ ಮಾಡಿ.", "ప్రొడక్షన్ లేకుండా కంప్రెసర్ ఆన్: {kw} kW, {hours} గంటలు. సురక్షితమైతే ఆఫ్ చేయండి.")
# Safety (D4): ask for an interlock check against the furnace maker's coil-cooling
# requirement. Never tell anyone to switch cooling off or isolate it.
_add("finding.cooling_night",
     "Cooling ran {hours_after_last_heat} h after the last heat. Ask maintenance to check the after-run interlock against the furnace maker's coil-cooling requirement.",
     "கடைசி ஹீட்டுக்குப் பிறகு கூலிங் {hours_after_last_heat} மணி ஓடியது. ஆஃப்டர்-ரன் இன்டர்லாக்கை ஃபர்னஸ் தயாரிப்பாளரின் காயில் கூலிங் தேவையுடன் ஒப்பிட்டுப் பார்க்கப் பராமரிப்புக் குழுவிடம் சொல்லுங்கள்.",
     "आखिरी हीट के बाद कूलिंग {hours_after_last_heat} घंटे चली। मेंटेनेंस से कहें कि आफ्टर-रन इंटरलॉक को फर्नेस निर्माता की कॉइल-कूलिंग ज़रूरत से मिलाकर जाँचें।",
     "ಕೊನೆಯ ಹೀಟ್ ನಂತರ ಕೂಲಿಂಗ್ {hours_after_last_heat} ಗಂಟೆ ಓಡಿದೆ. ಆಫ್ಟರ್-ರನ್ ಇಂಟರ್‌ಲಾಕ್ ಅನ್ನು ಫರ್ನೇಸ್ ತಯಾರಕರ ಕಾಯಿಲ್ ಕೂಲಿಂಗ್ ಅಗತ್ಯದೊಂದಿಗೆ ಹೋಲಿಸಿ ನೋಡಲು ಮೈಂಟೆನನ್ಸ್‌ಗೆ ಹೇಳಿ.",
     "చివరి హీట్ తర్వాత కూలింగ్ {hours_after_last_heat} గంటలు నడిచింది. ఆఫ్టర్-రన్ ఇంటర్‌లాక్‌ను ఫర్నేస్ తయారీదారు కాయిల్ కూలింగ్ అవసరంతో సరిపోల్చి చూడమని మెయింటెనెన్స్‌కు చెప్పండి.")
_add("finding.lighting_night", "Lights on outside shift: {kw} kW for {hours} h. Switch off unused lights; keep safety lights on.", "ஷிஃப்ட் முடிந்தும் விளக்குகள் எரிகின்றன: {kw} kW, {hours} மணி. தேவையற்றதை அணையுங்கள்; பாதுகாப்பு விளக்குகள் இருக்கட்டும்.", "शिफ्ट के बाद भी लाइटें चालू: {kw} kW, {hours} घंटे। बेकार लाइटें बंद करें; सुरक्षा लाइटें चालू रखें।", "ಶಿಫ್ಟ್ ನಂತರವೂ ಲೈಟ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಬಳಸದ ಲೈಟ್ ಆಫ್ ಮಾಡಿ; ಸುರಕ್ಷತಾ ಲೈಟ್ ಇರಲಿ.", "షిఫ్ట్ తర్వాత లైట్లు ఆన్: {kw} kW, {hours} గంటలు. వాడని లైట్లు ఆపండి; సేఫ్టీ లైట్లు ఉంచండి.")
# In-shift estimate (D4): night idle is already priced by compressor_night.
# R2A12: the share comes from electrical load and an assumed unloaded draw. No
# airflow is measured, so it is an electrical proxy, not a share of air output.
_add("finding.compressor_leaks",
     "Air leaks: about {leak_pct}% of compressor power (electrical proxy, no airflow measured), ~{kw} kW during shift hours. Fix leaks and close unused air lines.",
     "காற்றுக் கசிவு: கம்ப்ரசர் மின்சாரத்தில் சுமார் {leak_pct}% (மின் அளவிலிருந்து மதிப்பீடு, காற்றோட்டம் அளக்கவில்லை), ஷிஃப்ட் நேரத்தில் ~{kw} kW. கசிவுகளைச் சரிசெய்து, பயன்படுத்தாத ஏர் லைன்களை மூடுங்கள்.",
     "हवा का लीकेज: कंप्रेसर की बिजली का करीब {leak_pct}% (बिजली से अनुमान, हवा का फ्लो नहीं मापा), शिफ्ट में ~{kw} kW। लीक ठीक करें और बेकार एयर लाइनें बंद करें।",
     "ಗಾಳಿ ಲೀಕ್: ಕಂಪ್ರೆಸರ್ ವಿದ್ಯುತ್‌ನ ಸುಮಾರು {leak_pct}% (ವಿದ್ಯುತ್ ಆಧಾರಿತ ಅಂದಾಜು, ಗಾಳಿಯ ಹರಿವು ಅಳೆದಿಲ್ಲ), ಶಿಫ್ಟ್ ವೇಳೆ ~{kw} kW. ಲೀಕ್ ಸರಿಪಡಿಸಿ, ಬಳಸದ ಏರ್ ಲೈನ್ ಮುಚ್ಚಿ.",
     "గాలి లీక్: కంప్రెసర్ కరెంట్‌లో సుమారు {leak_pct}% (కరెంట్ ఆధారిత అంచనా, గాలి ప్రవాహం కొలవలేదు), షిఫ్ట్‌లో ~{kw} kW. లీకులు సరిచేసి, వాడని ఎయిర్ లైన్లు మూసేయండి.")
# R2-D18, R2SOL22: a hold is measured; its cause is for the supervisor to check.
_add("finding.furnace_holding",
     "Hold reached {max_hold_min} min; target {target_hold_min}. Please check the cause (e.g. moulds not ready) before the next heat.",
     "ஹோல்டிங் {max_hold_min} நிமி; இலக்கு {target_hold_min}. அடுத்த ஹீட்டுக்கு முன் காரணத்தைப் பாருங்கள் (உதா: மோல்டுகள் தயாராக இல்லை).",
     "होल्ड {max_hold_min} मिनट; लक्ष्य {target_hold_min}। अगली हीट से पहले कारण जाँचें (जैसे मोल्ड तैयार नहीं थे)।",
     "ಹೋಲ್ಡ್ {max_hold_min} ನಿಮಿಷ; ಗುರಿ {target_hold_min}. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಕಾರಣ ಪರಿಶೀಲಿಸಿ (ಉದಾ: ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿಲ್ಲ).",
     "హోల్డ్ {max_hold_min} నిమి; లక్ష్యం {target_hold_min}. తర్వాతి హీట్‌కు ముందే కారణం చూడండి (ఉదా: మోల్డ్‌లు సిద్ధంగా లేవు).")
_add("finding.peak_melting",
     "Ran in peak hours: heat {heat_list}. Could the sequence move out of peak hours? A simplified whole-day plan costs about {to_confirm_text} less. Check moulds and furnace availability.",
     "பீக் நேரத்தில் ஓடியது: ஹீட் {heat_list}. வரிசையைப் பீக் நேரத்திலிருந்து மாற்ற முடிந்திருக்குமா? எளிமையாக்கிய முழு நாள் திட்டம் சுமார் {to_confirm_text} குறைவாகும். மோல்டு மற்றும் ஃபர்னஸ் இருப்பைச் சரிபாருங்கள்.",
     "पीक समय में चली: हीट {heat_list}. क्या क्रम पीक समय से बाहर खिसकाया जा सकता था? पूरे दिन की एक सरल योजना में लगभग {to_confirm_text} कम लगते। मोल्ड और फर्नेस की उपलब्धता जाँचें।",
     "ಪೀಕ್ ಸಮಯದಲ್ಲಿ ನಡೆದದ್ದು: ಹೀಟ್ {heat_list}. ಕ್ರಮವನ್ನು ಪೀಕ್ ಸಮಯದಿಂದ ಹೊರಗೆ ನಡೆಸಬಹುದಿತ್ತೇ? ಸರಳೀಕೃತ ಪೂರ್ಣ ದಿನದ ಯೋಜನೆಯು ಸುಮಾರು {to_confirm_text} ಕಡಿಮೆಯಾಗುತ್ತದೆ. ಮೋಲ್ಡ್ ಮತ್ತು ಫರ್ನೇಸ್ ಲಭ್ಯತೆ ಪರಿಶೀಲಿಸಿ.",
     "పీక్ సమయంలో నడిచింది: హీట్ {heat_list}. క్రమాన్ని పీక్ సమయం నుంచి బయటకు మార్చగలిగేవారా? సరళీకృత పూర్తి రోజు ప్రణాళిక సుమారు {to_confirm_text} తక్కువ అవుతుంది. మోల్డ్, ఫర్నేస్ లభ్యతను పరిశీలించండి.")
_add("finding.peak_melting.earlier",
     "Ran in peak hours: heat {heat_list}. Could the sequence move earlier? A simplified whole-day plan costs about {to_confirm_text} less. Check moulds and furnace availability.",
     "பீக் நேரத்தில் ஓடியது: ஹீட் {heat_list}. வரிசையை முன்னதாக மாற்ற முடிந்திருக்குமா? எளிமையாக்கிய முழு நாள் திட்டம் சுமார் {to_confirm_text} குறைவாகும். மோல்டு மற்றும் ஃபர்னஸ் இருப்பைச் சரிபாருங்கள்.",
     "पीक समय में चली: हीट {heat_list}. क्या क्रम पहले खिसकाया जा सकता था? पूरे दिन की एक सरल योजना में लगभग {to_confirm_text} कम लगते। मोल्ड और फर्नेस की उपलब्धता जाँचें।",
     "ಪೀಕ್ ಸಮಯದಲ್ಲಿ ನಡೆದದ್ದು: ಹೀಟ್ {heat_list}. ಕ್ರಮವನ್ನು ಮುಂಚಿತವಾಗಿ ನಡೆಸಬಹುದಿತ್ತೇ? ಸರಳೀಕೃತ ಪೂರ್ಣ ದಿನದ ಯೋಜನೆಯು ಸುಮಾರು {to_confirm_text} ಕಡಿಮೆಯಾಗುತ್ತದೆ. ಮೋಲ್ಡ್ ಮತ್ತು ಫರ್ನೇಸ್ ಲಭ್ಯತೆ ಪರಿಶೀಲಿಸಿ.",
     "పీక్ సమయంలో నడిచింది: హీట్ {heat_list}. క్రమాన్ని ముందుగా మార్చగలిగేవారా? సరళీకృత పూర్తి రోజు ప్రణాళిక సుమారు {to_confirm_text} తక్కువ అవుతుంది. మోల్డ్, ఫర్నేస్ లభ్యతను పరిశీలించండి.")
_add("finding.peak_melting.later",
     "Ran in peak hours: heat {heat_list}. Could the sequence move later? A simplified whole-day plan costs about {to_confirm_text} less. Check moulds and furnace availability.",
     "பீக் நேரத்தில் ஓடியது: ஹீட் {heat_list}. வரிசையைத் தள்ளி மாற்ற முடிந்திருக்குமா? எளிமையாக்கிய முழு நாள் திட்டம் சுமார் {to_confirm_text} குறைவாகும். மோல்டு மற்றும் ஃபர்னஸ் இருப்பைச் சரிபாருங்கள்.",
     "पीक समय में चली: हीट {heat_list}. क्या क्रम बाद में खिसकाया जा सकता था? पूरे दिन की एक सरल योजना में लगभग {to_confirm_text} कम लगते। मोल्ड और फर्नेस की उपलब्धता जाँचें।",
     "ಪೀಕ್ ಸಮಯದಲ್ಲಿ ನಡೆದದ್ದು: ಹೀಟ್ {heat_list}. ಕ್ರಮವನ್ನು ನಂತರಕ್ಕೆ ನಡೆಸಬಹುದಿತ್ತೇ? ಸರಳೀಕೃತ ಪೂರ್ಣ ದಿನದ ಯೋಜನೆಯು ಸುಮಾರು {to_confirm_text} ಕಡಿಮೆಯಾಗುತ್ತದೆ. ಮೋಲ್ಡ್ ಮತ್ತು ಫರ್ನೇಸ್ ಲಭ್ಯತೆ ಪರಿಶೀಲಿಸಿ.",
     "పీక్ సమయంలో నడిచింది: హీట్ {heat_list}. క్రమాన్ని తర్వాతకు మార్చగలిగేవారా? సరళీకృత పూర్తి రోజు ప్రణాళిక సుమారు {to_confirm_text} తక్కువ అవుతుంది. మోల్డ్, ఫర్నేస్ లభ్యతను పరిశీలించండి.")
_add("finding.peak_melting.both",
     "Ran in peak hours: heat {heat_list}. Could the sequence move out of peak hours? A simplified whole-day plan costs about {to_confirm_text} less. Check moulds and furnace availability.",
     "பீக் நேரத்தில் ஓடியது: ஹீட் {heat_list}. வரிசையைப் பீக் நேரத்திலிருந்து மாற்ற முடிந்திருக்குமா? எளிமையாக்கிய முழு நாள் திட்டம் சுமார் {to_confirm_text} குறைவாகும். மோல்டு மற்றும் ஃபர்னஸ் இருப்பைச் சரிபாருங்கள்.",
     "पीक समय में चली: हीट {heat_list}. क्या क्रम पीक समय से बाहर खिसकाया जा सकता था? पूरे दिन की एक सरल योजना में लगभग {to_confirm_text} कम लगते। मोल्ड और फर्नेस की उपलब्धता जाँचें।",
     "ಪೀಕ್ ಸಮಯದಲ್ಲಿ ನಡೆದದ್ದು: ಹೀಟ್ {heat_list}. ಕ್ರಮವನ್ನು ಪೀಕ್ ಸಮಯದಿಂದ ಹೊರಗೆ ನಡೆಸಬಹುದಿತ್ತೇ? ಸರಳೀಕೃತ ಪೂರ್ಣ ದಿನದ ಯೋಜನೆಯು ಸುಮಾರು {to_confirm_text} ಕಡಿಮೆಯಾಗುತ್ತದೆ. ಮೋಲ್ಡ್ ಮತ್ತು ಫರ್ನೇಸ್ ಲಭ್ಯತೆ ಪರಿಶೀಲಿಸಿ.",
     "పీక్ సమయంలో నడిచింది: హీట్ {heat_list}. క్రమాన్ని పీక్ సమయం నుంచి బయటకు మార్చగలిగేవారా? సరళీకృత పూర్తి రోజు ప్రణాళిక సుమారు {to_confirm_text} తక్కువ అవుతుంది. మోల్డ్, ఫర్నేస్ లభ్యతను పరిశీలించండి.")
# TN HT (D1/D4): information only while PF stays at or above 0.90.
_add("finding.apfc_stage",
     "PF fell to {min_pf}. No PF charge on a TN HT bill until it is below 0.90, but it raises kVA and losses. Check the APFC stages.",
     "PF {min_pf} ஆகக் குறைந்தது. TN HT பில்லில் 0.90-க்குக் கீழே போகும் வரை PF கட்டணம் இல்லை; ஆனால் kVA-வும் இழப்பும் கூடும். APFC ஸ்டேஜ்களைப் பாருங்கள்.",
     "PF {min_pf} तक गिरा। TN HT बिल में 0.90 से नीचे जाने तक PF चार्ज नहीं, पर kVA और लॉस बढ़ते हैं। APFC स्टेज जाँचें।",
     "PF {min_pf}ಕ್ಕೆ ಇಳಿದಿದೆ. TN HT ಬಿಲ್‌ನಲ್ಲಿ 0.90ಕ್ಕಿಂತ ಕೆಳಗೆ ಹೋಗುವವರೆಗೆ PF ಶುಲ್ಕ ಇಲ್ಲ, ಆದರೆ kVA ಮತ್ತು ನಷ್ಟ ಹೆಚ್ಚುತ್ತದೆ. APFC ಸ್ಟೇಜ್ ನೋಡಿ.",
     "PF {min_pf}కి తగ్గింది. TN HT బిల్‌లో 0.90 కంటే తగ్గే వరకు PF చార్జ్ లేదు, కానీ kVA, నష్టాలు పెరుగుతాయి. APFC స్టేజ్‌లు చూడండి.")
_add("finding.coincident_starts", "15-min demand: {max_kva} kVA. Stagger sand-plant and furnace starts.", "15 நிமிட டிமாண்ட்: {max_kva} kVA. சாண்ட் பிளான்ட்டையும் ஃபர்னஸையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள்.", "15 मिनट की डिमांड: {max_kva} kVA। सैंड प्लांट और फर्नेस अलग-अलग समय पर शुरू करें।", "15 ನಿಮಿಷದ ಡಿಮಾಂಡ್: {max_kva} kVA. ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್, ಫರ್ನೇಸನ್ನು ಅಂತರವಿಟ್ಟು ಆರಂಭಿಸಿ.", "15 నిమిషాల డిమాండ్: {max_kva} kVA. శాండ్ ప్లాంట్, ఫర్నేస్‌ను కొంత గ్యాప్‌తో మొదలుపెట్టండి.")
# {channel} takes the genitive channel name below (F22): HI 'लाइटों की', KN 'ಲೈಟ್‌ಗಳ', TE 'లైట్ల', TA 'விளக்குகளின்'.
_add("finding.profile", "{channel} above usual power: {kw} kW extra for {hours} h. Check the load and meter.", "{channel} கரண்ட் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள்.", "{channel} की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें।", "{channel} ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ.", "{channel} కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి.")
_add("channel_gen.sand_plant", "Sand plant", "சாண்ட் பிளான்ட்டின்", "सैंड प्लांट", "ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್‌ನ", "శాండ్ ప్లాంట్")
_add("channel_gen.fettling", "Fettling", "ஃபெட்லிங்கின்", "फेटलिंग", "ಫೆಟ್ಲಿಂಗ್‌ನ", "ఫెట్లింగ్")
_add("channel_gen.lighting", "Lighting", "விளக்குகளின்", "लाइटों", "ಲೈಟ್‌ಗಳ", "లైట్ల")
_add("channel_gen.office", "Office", "அலுவலகத்தின்", "ऑफिस", "ಆಫೀಸ್‌ನ", "ఆఫీస్")

# Expand dynamic detective roots explicitly so coverage tests and reviewers see
# the exact keys emitted by the engine, rather than a wildcard fallback.
for _channel in ("sand_plant", "fettling", "lighting", "office"):
    TEMPLATES[f"finding.{_channel}_profile"] = {
        lang: TEMPLATES["finding.profile"][lang].replace("{channel}", TEMPLATES[f"channel_gen.{_channel}"][lang])
        for lang in LANGUAGES
    }


def tr(key: str, lang: str, **params: object) -> str:
    return TEMPLATES[key][lang if lang in LANGUAGES else "en"].format_map(params)


# Keywords are whole messages (no substring matching: 'this' must not match 'hi').
# Consent commands (R2K15), whole messages only. 'start' is no longer a menu
# alias: it records opt-in. Latin STOP/START are what the copy teaches.
CONSENT_WORDS = {
    "start": ("start", "subscribe", "தொடங்கு", "शुरू करो", "चालू करो", "ಆರಂಭಿಸಿ", "ప్రారంభించండి"),
    "stop": ("stop", "unsubscribe", "stop messages", "நிறுத்து", "बंद करो", "रोको", "ನಿಲ್ಲಿಸಿ", "ఆపండి", "ఆపు"),
}

INTENTS = {
    "menu": ("hi", "hello", "menu", "vanakkam", "namaste", "namaskar", "வணக்கம்", "மெனு", "नमस्ते", "नमस्कार", "मेन्यू", "ನಮಸ್ಕಾರ", "ಮೆನು", "నమస్కారం", "మెనూ"),
    "brief": ("brief", "report", "daily brief", "அறிக்கை", "தின அறிக்கை", "रिपोर्ट", "रोज़ की रिपोर्ट", "ವರದಿ", "ದಿನದ ವರದಿ", "రిపోర్ట్", "రోజు రిపోర్ట్"),
    "actions": ("actions", "action", "kaam", "today's actions", "வேலை", "இன்றைய வேலை", "काम", "आज के काम", "ಕೆಲಸ", "ಇಂದಿನ ಕೆಲಸ", "పనులు", "పని", "ఈరోజు పనులు"),
    "log": ("log", "heat", "log a heat", "log heat", "ஹீட்", "ஹீட் பதிவு", "பதிவு", "हीट", "हीट दर्ज करें", "ಹೀಟ್", "ಹೀಟ್ ದಾಖಲಿಸಿ", "హీట్", "హీట్ నమోదు"),
    "plan": ("plan", "tomorrow", "next day plan", "tomorrow's plan", "tomorrow’s plan", "next production day", "திட்டம்", "நாளைய திட்டம்", "அடுத்த நாள் திட்டம்", "योजना", "प्लान", "कल का प्लान", "अगले दिन का प्लान", "ಯೋಜನೆ", "ನಾಳೆಯ ಪ್ಲಾನ್", "ಮುಂದಿನ ದಿನದ ಪ್ಲಾನ್", "ప్లాన్", "రేపటి ప్లాన్", "తదుపరి రోజు ప్లాన్"),
    "bill": ("bill", "current bill", "my bill", "what is my bill", "bill so far", "பில்", "கரண்ட் பில்", "இதுவரை பில்", "बिल", "बिजली बिल", "अब तक का बिल", "ಬಿಲ್", "ಕರೆಂಟ್ ಬಿಲ್", "ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್", "బిల్", "బిల్లు", "కరెంట్ బిల్లు", "ఇప్పటి వరకు బిల్"),
    "status": ("status", "live", "live status", "நிலை", "இப்போதைய நிலை", "स्थिति", "अभी की स्थिति", "ಸ್ಥಿತಿ", "ಈಗಿನ ಸ್ಥಿತಿ", "స్థితి", "ఇప్పటి స్థితి"),
    "language": ("language", "lang", "மொழி", "भाषा", "ಭಾಷೆ", "భాష"),
    "help": ("help", "உதவி", "मदद", "ಸಹಾಯ", "సహాయం"),
}
