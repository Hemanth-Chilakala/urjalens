"""Short, machine-drafted copy. Native-speaker review is tracked in TRANSLATIONS.md.

All user-facing copy lives here. Numeric placeholders use Western digits in every
language. Titles deliberately leave room under WhatsApp's Unicode-codepoint caps.
"""

LANGUAGES = ("en", "ta", "hi", "kn", "te")
NAMES = dict(zip(LANGUAGES, ("English", "தமிழ்", "हिन्दी", "ಕನ್ನಡ", "తెలుగు")))
TEMPLATES: dict[str, dict[str, str]] = {}


def _add(key: str, *values: str) -> None:
    assert len(values) == len(LANGUAGES)
    TEMPLATES[key] = dict(zip(LANGUAGES, values))


_add("welcome", "Hello! *{plant}* · UrjaLens here. Let's save energy today.", "வணக்கம்! *{plant}* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம்.", "नमस्ते! *{plant}* · UrjaLens साथ है। आज बिजली बचाते हैं।", "ನಮಸ್ಕಾರ! *{plant}* · UrjaLens. ಇಂದು ವಿದ್ಯುತ್ ಉಳಿಸೋಣ.", "నమస్కారం! *{plant}* · UrjaLens. ఈరోజు కరెంట్ ఆదా చేద్దాం.")
_add("menu_body", "What would you like to check?", "எதைப் பார்க்கலாம்?", "क्या देखना है?", "ಏನು ನೋಡೋಣ?", "ఏం చూడాలి?")
_add("menu", "Menu", "மெனு", "मेन्यू", "ಮೆನು", "మెనూ")
_add("brief", "Daily brief", "தின அறிக்கை", "रोज़ की रिपोर्ट", "ದಿನದ ವರದಿ", "రోజు రిపోర్ట్")
_add("actions", "Today's actions", "இன்றைய வேலை", "आज के काम", "ಇಂದಿನ ಕೆಲಸ", "ఈరోజు పనులు")
_add("log", "Log a heat", "ஹீட் பதிவு", "हीट दर्ज करें", "ಹೀಟ್ ದಾಖಲಿಸಿ", "హీట్ నమోదు")
_add("plan", "Tomorrow's plan", "நாளைய திட்டம்", "कल का प्लान", "ನಾಳೆಯ ಪ್ಲಾನ್", "రేపటి ప్లాన్")
_add("status", "Live status", "இப்போதைய நிலை", "अभी की स्थिति", "ಈಗಿನ ಸ್ಥಿತಿ", "ఇప్పటి స్థితి")
_add("language", "Language", "மொழி", "भाषा", "ಭಾಷೆ", "భాష")
_add("choose_language", "Choose your language.", "உங்கள் மொழியைத் தேர்வு செய்யுங்கள்.", "अपनी भाषा चुनें।", "ನಿಮ್ಮ ಭಾಷೆ ಆರಿಸಿ.", "మీ భాష ఎంచుకోండి.")
_add("language_saved", "English selected. Type menu anytime.", "தமிழ் தேர்வு செய்யப்பட்டது. எப்போது வேண்டுமானாலும் menu என அனுப்புங்கள்.", "हिन्दी चुनी गई। कभी भी menu भेजें।", "ಕನ್ನಡ ಆಯಿತು. ಯಾವಾಗ ಬೇಕಾದರೂ menu ಕಳುಹಿಸಿ.", "తెలుగు ఎంచుకున్నారు. ఎప్పుడైనా menu పంపండి.")
_add("brief_body", "*Daily brief · {day}*\nEnergy: {sec} kWh/t\nTarget {target} · Baseline {baseline} kWh/t\nWasted: {wasted}\nVerified savings, last 30 days: {verified}", "*தின அறிக்கை · {day}*\nமின்சாரம்: {sec} kWh/t\nஇலக்கு {target} · பழைய அளவு {baseline} kWh/t\nவீணான தொகை: {wasted}\nகடந்த 30 நாள் உறுதி செய்த சேமிப்பு: {verified}", "*रोज़ की रिपोर्ट · {day}*\nबिजली: {sec} kWh/t\nलक्ष्य {target} · बेसलाइन {baseline} kWh/t\nबर्बादी: {wasted}\nपिछले 30 दिन की सत्यापित बचत: {verified}", "*ದಿನದ ವರದಿ · {day}*\nವಿದ್ಯುತ್: {sec} kWh/t\nಗುರಿ {target} · ಹಿಂದಿನ ಮಟ್ಟ {baseline} kWh/t\nವ್ಯರ್ಥ: {wasted}\nಕಳೆದ 30 ದಿನಗಳ ದೃಢಪಟ್ಟ ಉಳಿತಾಯ: {verified}", "*రోజు రిపోర్ట్ · {day}*\nకరెంట్: {sec} kWh/t\nలక్ష్యం {target} · బేస్‌లైన్ {baseline} kWh/t\nవృథా: {wasted}\nగత 30 రోజుల ధృవీకరించిన ఆదా: {verified}")
_add("action_body", "*{n}. {finding}*\nPotential: {saving}/month", "*{n}. {finding}*\nசேமிக்கலாம்: {saving}/மாதம்", "*{n}. {finding}*\nसंभावित बचत: {saving}/महीना", "*{n}. {finding}*\nಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು", "*{n}. {finding}*\nఆదా అవకాశం: {saving}/నెల")
_add("done", "Done", "முடிந்தது", "हो गया", "ಆಯಿತು", "అయింది")
_add("assign", "Assign", "ஒதுக்கு", "सौंपें", "ವಹಿಸಿ", "అప్పగించు")
_add("later", "Later", "பிறகு", "बाद में", "ನಂತರ", "తర్వాత")
_add("done_body", "Thank you! Marked done. {saving} saved per month if this fix holds. We'll verify it with the meter.", "நன்றி! முடிந்ததாகப் பதிவு செய்தோம். சரி செய்தது தொடர்ந்தால் மாதம் {saving} சேமிக்கலாம். மீட்டரில் உறுதி செய்வோம்.", "धन्यवाद! काम पूरा दर्ज किया। सुधार बना रहा तो हर महीने {saving} बचेंगे। मीटर से पुष्टि करेंगे।", "ಧನ್ಯವಾದ! ಕೆಲಸ ಆಯಿತು ಎಂದು ದಾಖಲಿಸಿದ್ದೇವೆ. ಸರಿಪಡಿಸಿದ್ದು ಮುಂದುವರಿದರೆ ತಿಂಗಳಿಗೆ {saving} ಉಳಿಯುತ್ತದೆ. ಮೀಟರ್‌ನಲ್ಲಿ ಪರಿಶೀಲಿಸೋಣ.", "ధన్యవాదాలు! పని పూర్తయినట్టు నమోదు చేశాం. సరిచేసింది కొనసాగితే నెలకు {saving} ఆదా అవుతుంది. మీటర్‌తో నిర్ధారిస్తాం.")
_add("later_body", "Okay, left open. Come back through actions when ready.", "சரி, வேலை திறந்தே இருக்கும். தயாரானதும் actions என அனுப்புங்கள்.", "ठीक है, काम खुला रहेगा। तैयार हों तो actions भेजें।", "ಸರಿ, ಕೆಲಸ ಬಾಕಿ ಇರುತ್ತದೆ. ಸಿದ್ಧವಾದಾಗ actions ಕಳುಹಿಸಿ.", "సరే, పని పెండింగ్‌లో ఉంటుంది. సిద్ధమైనప్పుడు actions పంపండి.")
_add("owner_prompt", "Who should take this up?", "இந்த வேலையை யாரிடம் கொடுக்கலாம்?", "यह काम किसे दें?", "ಈ ಕೆಲಸ ಯಾರಿಗೆ ಕೊಡೋಣ?", "ఈ పని ఎవరికి ఇవ్వాలి?")
_add("maintenance", "Maintenance", "பராமரிப்பு", "मेंटेनेंस", "ಮೈಂಟೆನನ್ಸ್", "మెయింటెనెన్స్")
_add("production", "Production", "உற்பத்தி", "प्रोडक्शन", "ಪ್ರೊಡಕ್ಷನ್", "ప్రొడక్షన్")
_add("electrical", "Electrical", "மின்சாரப் பிரிவு", "इलेक्ट्रिकल", "ಎಲೆಕ್ಟ್ರಿಕಲ್", "ఎలక్ట్రికల్")
_add("assigned_body", "Assigned to {owner}. Thank you.", "{owner} பிரிவுக்கு ஒதுக்கினோம். நன்றி.", "{owner} को सौंप दिया। धन्यवाद।", "{owner} ತಂಡಕ್ಕೆ ಕೊಟ್ಟಿದ್ದೇವೆ. ಧನ್ಯವಾದ.", "{owner} టీమ్‌కు అప్పగించాం. ధన్యవాదాలు.")
_add("not_found", "That action is unavailable. Type actions for the latest list.", "அந்த வேலை இப்போது இல்லை. புதிய பட்டியலுக்கு actions அனுப்புங்கள்.", "वह काम अभी नहीं मिला। नई सूची के लिए actions भेजें।", "ಆ ಕೆಲಸ ಈಗ ಸಿಗಲಿಲ್ಲ. ಹೊಸ ಪಟ್ಟಿಗೆ actions ಕಳುಹಿಸಿ.", "ఆ పని ఇప్పుడు లేదు. తాజా జాబితాకు actions పంపండి.")
_add("no_actions", "No open actions. Thank you for checking!", "நிலுவை வேலை இல்லை. பார்த்ததற்கு நன்றி!", "कोई काम बाकी नहीं। देखने के लिए धन्यवाद!", "ಬಾಕಿ ಕೆಲಸವಿಲ್ಲ. ನೋಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದ!", "పెండింగ్ పనులు లేవు. చూసినందుకు ధన్యవాదాలు!")
_add("log_instructions", "Send heat number, grade and tonnes:\n*H 7 SG 1.45*\nFG = FG260 · SG = SG500-7\nTonnes: 0.5–3.0", "ஹீட் எண், கிரேடு, டன் அனுப்புங்கள்:\n*H 7 SG 1.45*\nFG = FG260 · SG = SG500-7\nடன்: 0.5–3.0", "हीट नंबर, ग्रेड और टन भेजें:\n*H 7 SG 1.45*\nFG = FG260 · SG = SG500-7\nटन: 0.5–3.0", "ಹೀಟ್ ಸಂಖ್ಯೆ, ಗ್ರೇಡ್, ಟನ್ ಕಳುಹಿಸಿ:\n*H 7 SG 1.45*\nFG = FG260 · SG = SG500-7\nಟನ್: 0.5–3.0", "హీట్ నంబర్, గ్రేడ్, టన్నులు పంపండి:\n*H 7 SG 1.45*\nFG = FG260 · SG = SG500-7\nటన్నులు: 0.5–3.0")
_add("log_invalid", "Check the heat number, FG/SG grade and tonnes (0.5–3.0). Example: *H 7 SG 1.45*", "ஹீட் எண், FG/SG கிரேடு, டன் (0.5–3.0) சரிபாருங்கள். உதாரணம்: *H 7 SG 1.45*", "हीट नंबर, FG/SG ग्रेड और टन (0.5–3.0) जाँचें। उदाहरण: *H 7 SG 1.45*", "ಹೀಟ್ ಸಂಖ್ಯೆ, FG/SG ಗ್ರೇಡ್, ಟನ್ (0.5–3.0) ನೋಡಿ. ಉದಾಹರಣೆ: *H 7 SG 1.45*", "హీట్ నంబర్, FG/SG గ్రేడ్, టన్నులు (0.5–3.0) సరిచూడండి. ఉదాహరణ: *H 7 SG 1.45*")
_add("log_ok", "*Heat {heat_no} logged* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nHold: {hold} min", "*ஹீட் {heat_no} பதிவு செய்தோம்* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nஹோல்டிங்: {hold} நிமி", "*हीट {heat_no} दर्ज हुई* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nहोल्ड: {hold} मिनट", "*ಹೀಟ್ {heat_no} ದಾಖಲಿಸಿದೆವು* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nಹೋಲ್ಡ್: {hold} ನಿಮಿಷ", "*హీట్ {heat_no} నమోదైంది* · {grade} · {tonnes} t\n{kwh} kWh · {sec} kWh/t\nహోల్డ్: {hold} నిమి")
_add("log_failed", "Heat could not be matched yet. Check the number and try again after tapping.", "ஹீட்டை இன்னும் பொருத்த முடியவில்லை. எண்ணைப் பார்த்து, டேப்பிங் முடிந்ததும் மீண்டும் அனுப்புங்கள்.", "हीट अभी मैच नहीं हुई। नंबर जाँचें और टैपिंग के बाद फिर भेजें।", "ಹೀಟ್ ಇನ್ನೂ ಹೊಂದಿಕೆಯಾಗಿಲ್ಲ. ಸಂಖ್ಯೆ ನೋಡಿ, ಟ್ಯಾಪಿಂಗ್ ಆದಮೇಲೆ ಮತ್ತೆ ಕಳುಹಿಸಿ.", "హీట్ ఇంకా మ్యాచ్ కాలేదు. నంబర్ చూసి, ట్యాపింగ్ తర్వాత మళ్లీ పంపండి.")
_add("hold_note", "Hold was over 15 min. Please have moulds ready before the next heat.", "ஹோல்டிங் 15 நிமிடத்துக்கு மேல். அடுத்த ஹீட்டுக்கு முன் மோல்டுகளைத் தயாராக வைத்துக்கொள்ளுங்கள்.", "होल्ड 15 मिनट से ज़्यादा था। अगली हीट से पहले मोल्ड तैयार रखें।", "ಹೋಲ್ಡ್ 15 ನಿಮಿಷ ಮೀರಿದೆ. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ.", "హోల్డ్ 15 నిమిషాలు దాటింది. తర్వాతి హీట్‌కు ముందే మోల్డ్‌లు సిద్ధం చేయండి.")
_add("plan_body", "*Tomorrow · {day}*\nHeat starts: {times}\n{moved} heats moved out of peak\nPotential saving: {saving}/day", "*நாளை · {day}*\nஹீட் தொடக்கம்: {times}\nபீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: {moved}\nசேமிக்கலாம்: {saving}/நாள்", "*कल · {day}*\nहीट शुरू: {times}\nपीक से हटाई गई हीट: {moved}\nसंभावित बचत: {saving}/दिन", "*ನಾಳೆ · {day}*\nಹೀಟ್ ಆರಂಭ: {times}\nಪೀಕ್‌ನಿಂದ ಸರಿಸಿದ ಹೀಟ್‌ಗಳು: {moved}\nಉಳಿಸಬಹುದು: {saving}/ದಿನ", "*రేపు · {day}*\nహీట్ ప్రారంభం: {times}\nపీక్ నుంచి మార్చిన హీట్‌లు: {moved}\nఆదా అవకాశం: {saving}/రోజు")
_add("approve", "Approve", "ஒப்புதல்", "मंज़ूर", "ಒಪ್ಪಿಗೆ", "ఆమోదం")
_add("change", "Change", "மாற்று", "बदलें", "ಬದಲಿಸಿ", "మార్చు")
_add("plan_approved", "Plan for {day} approved. Keep moulds ready for these starts.", "{day} திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள்.", "{day} का प्लान मंज़ूर हुआ। इन समयों के लिए मोल्ड तैयार रखें।", "{day} ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆಯಾಗಿದೆ. ಈ ಸಮಯಗಳಿಗೆ ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ.", "{day} ప్లాన్ ఆమోదించారు. ఈ సమయాలకు మోల్డ్‌లు సిద్ధంగా ఉంచండి.")
_add("plan_stale", "This plan has changed. Type plan to check and approve the latest one.", "திட்டம் மாறியுள்ளது. புதிய திட்டத்தைப் பார்த்து ஒப்புதல் தர plan அனுப்புங்கள்.", "प्लान बदल गया है। नया प्लान देखकर मंज़ूर करने के लिए plan भेजें।", "ಪ್ಲಾನ್ ಬದಲಾಗಿದೆ. ಹೊಸದನ್ನು ನೋಡಿ ಒಪ್ಪಲು plan ಕಳುಹಿಸಿ.", "ప్లాన్ మారింది. తాజా ప్లాన్ చూసి ఆమోదించేందుకు plan పంపండి.")
_add("plan_unavailable", "No feasible plan is ready yet. Open the Scheduler on the dashboard.", "இன்னும் செயல்படுத்தக்கூடிய திட்டம் இல்லை. டாஷ்போர்டில் Scheduler திறக்கவும்.", "अभी चलने लायक प्लान तैयार नहीं है। डैशबोर्ड पर Scheduler खोलें।", "ಇನ್ನೂ ಸಾಧ್ಯವಾದ ಪ್ಲಾನ್ ಸಿದ್ಧವಾಗಿಲ್ಲ. ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ.", "ఇంకా అమలు చేయగల ప్లాన్ సిద్ధం కాలేదు. డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి.")
_add("change_body", "Open the Scheduler on the dashboard to change the plan.", "திட்டத்தை மாற்ற டாஷ்போர்டில் Scheduler திறக்கவும்.", "प्लान बदलने के लिए डैशबोर्ड पर Scheduler खोलें।", "ಪ್ಲಾನ್ ಬದಲಿಸಲು ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ.", "ప్లాన్ మార్చడానికి డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి.")
_add("live_body", "*Live · {time}*\nFurnace: {state} · {furnace_kw} kW\nPlant now: {kw} kW\nToday: {kwh} kWh · {heats} heats", "*இப்போது · {time}*\nஃபர்னஸ்: {state} · {furnace_kw} kW\nஆலை இப்போது: {kw} kW\nஇன்று: {kwh} kWh · {heats} ஹீட்கள்", "*अभी · {time}*\nफर्नेस: {state} · {furnace_kw} kW\nप्लांट अभी: {kw} kW\nआज: {kwh} kWh · {heats} हीट", "*ಈಗ · {time}*\nಫರ್ನೇಸ್: {state} · {furnace_kw} kW\nಪ್ಲಾಂಟ್ ಈಗ: {kw} kW\nಇಂದು: {kwh} kWh · {heats} ಹೀಟ್", "*ఇప్పుడు · {time}*\nఫర్నేస్: {state} · {furnace_kw} kW\nప్లాంట్ ఇప్పుడు: {kw} kW\nఈరోజు: {kwh} kWh · {heats} హీట్‌లు")
_add("state_melt", "Melting", "உருகுகிறது", "मेल्टिंग", "ಕರಗುತ್ತಿದೆ", "కరుగుతోంది")
_add("state_hold", "Holding", "ஹோல்டிங்", "होल्डिंग", "ಹೋಲ್ಡಿಂಗ್", "హోల్డింగ్")
_add("state_off", "Off", "ஆஃப்", "बंद", "ಆಫ್", "ఆఫ్")
_add("state_unknown", "Not available", "தகவல் இல்லை", "जानकारी नहीं", "ಮಾಹಿತಿ ಇಲ್ಲ", "వివరాలు లేవు")
_add("help", "Type brief, actions, plan or status. To log a heat: *H 7 SG 1.45*. Type language to switch.", "brief, actions, plan அல்லது status அனுப்புங்கள். ஹீட் பதிவு: *H 7 SG 1.45*. மொழி மாற்ற language அனுப்புங்கள்.", "brief, actions, plan या status भेजें। हीट दर्ज करें: *H 7 SG 1.45*। भाषा बदलने के लिए language भेजें।", "brief, actions, plan ಅಥವಾ status ಕಳುಹಿಸಿ. ಹೀಟ್ ದಾಖಲೆ: *H 7 SG 1.45*. ಭಾಷೆ ಬದಲಿಸಲು language ಕಳುಹಿಸಿ.", "brief, actions, plan లేదా status పంపండి. హీట్ నమోదు: *H 7 SG 1.45*. భాష మార్చడానికి language పంపండి.")
_add("alert_body", "*Alert*\n{finding}\nPotential: {saving}/month", "*எச்சரிக்கை*\n{finding}\nசேமிக்கலாம்: {saving}/மாதம்", "*अलर्ट*\n{finding}\nसंभावित बचत: {saving}/महीना", "*ಎಚ್ಚರಿಕೆ*\n{finding}\nಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು", "*అలర్ట్*\n{finding}\nఆదా అవకాశం: {saving}/నెల")
_add("hourly", "Current waste: {saving}/hour", "இப்போது வீணாவது: {saving}/மணி", "अभी की बर्बादी: {saving}/घंटा", "ಈಗಿನ ವ್ಯರ್ಥ: {saving}/ಗಂಟೆ", "ఇప్పటి వృథా: {saving}/గంట")
_add("source_simulated", "Demo · simulated data", "டெமோ · உருவாக்கிய தரவு", "डेमो · सिमुलेटेड डेटा", "ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ", "డెమో · సిమ్యులేటెడ్ డేటా")
_add("source_measured", "Measured data", "மீட்டர் தரவு", "मीटर का डेटा", "ಮೀಟರ್ ಡೇಟಾ", "మీటర్ డేటా")
_add("source_modelled", "Model estimate", "மாதிரி கணிப்பு", "मॉडल का अनुमान", "ಮಾದರಿ ಅಂದಾಜು", "మోడల్ అంచనా")
_add("source_assumption", "Assumption", "அனுமானம்", "मान्यता", "ಊಹೆ", "అంచనా")

_add("finding.compressor_night", "Compressor on without production: {kw} kW for {hours} h. Switch off when safe.", "உற்பத்தி இல்லாமல் கம்ப்ரசர் ஓடுகிறது: {kw} kW, {hours} மணி. பாதுகாப்பாக ஆஃப் செய்யுங்கள்.", "प्रोडक्शन बंद, कंप्रेसर चालू: {kw} kW, {hours} घंटे। सुरक्षित हो तो बंद करें।", "ಪ್ರೊಡಕ್ಷನ್ ಇಲ್ಲದೆ ಕಂಪ್ರೆಸರ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಸುರಕ್ಷಿತವಾಗಿ ಆಫ್ ಮಾಡಿ.", "ప్రొడక్షన్ లేకుండా కంప్రెసర్ ఆన్: {kw} kW, {hours} గంటలు. సురక్షితంగా ఆఫ్ చేయండి.")
_add("finding.cooling_night", "Cooling ran too long after the heat: {kw} kW for {hours} h. Check the after-run interlock; keep required cooling on.", "ஹீட்டுக்குப் பிறகு கூலிங் நீண்ட நேரம் ஓடியது: {kw} kW, {hours} மணி. ஆஃப்டர்-ரன் இன்டர்லாக் பாருங்கள்; தேவையான கூலிங்கை நிறுத்தாதீர்கள்.", "हीट के बाद कूलिंग ज़्यादा चली: {kw} kW, {hours} घंटे। आफ्टर-रन इंटरलॉक जाँचें; ज़रूरी कूलिंग चालू रखें।", "ಹೀಟ್ ನಂತರ ಕೂಲಿಂಗ್ ಹೆಚ್ಚು ಓಡಿದೆ: {kw} kW, {hours} ಗಂಟೆ. ಆಫ್ಟರ್-ರನ್ ಇಂಟರ್‌ಲಾಕ್ ನೋಡಿ; ಬೇಕಾದ ಕೂಲಿಂಗ್ ಇರಲಿ.", "హీట్ తర్వాత కూలింగ్ ఎక్కువసేపు నడిచింది: {kw} kW, {hours} గంటలు. ఆఫ్టర్-రన్ ఇంటర్‌లాక్ చూడండి; అవసరమైన కూలింగ్ ఆపవద్దు.")
_add("finding.lighting_night", "Lights on outside shift: {kw} kW for {hours} h. Switch off unused lights; keep safety lights on.", "ஷிஃப்ட் முடிந்தும் விளக்குகள் எரிகின்றன: {kw} kW, {hours} மணி. தேவையற்றதை அணையுங்கள்; பாதுகாப்பு விளக்குகள் இருக்கட்டும்.", "शिफ्ट के बाद भी लाइटें चालू: {kw} kW, {hours} घंटे। बेकार लाइटें बंद करें; सुरक्षा लाइटें चालू रखें।", "ಶಿಫ್ಟ್ ನಂತರವೂ ಲೈಟ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಬಳಸದ ಲೈಟ್ ಆಫ್ ಮಾಡಿ; ಸುರಕ್ಷತಾ ಲೈಟ್ ಇರಲಿ.", "షిఫ్ట్ తర్వాత లైట్లు ఆన్: {kw} kW, {hours} గంటలు. వాడని లైట్లు ఆపండి; సేఫ్టీ లైట్లు ఉంచండి.")
_add("finding.compressor_leaks", "Air leaks about {leak_pct}%. Check leaks and isolate unused air lines.", "காற்றுக் கசிவு சுமார் {leak_pct}%. கசிவைப் பாருங்கள்; பயன்படுத்தாத ஏர் லைன்களை மூடுங்கள்.", "हवा का लीकेज करीब {leak_pct}%। लीक जाँचें और बेकार एयर लाइनें बंद करें।", "ಗಾಳಿಯ ಲೀಕ್ ಸುಮಾರು {leak_pct}%. ಲೀಕ್ ನೋಡಿ, ಬಳಸದ ಏರ್ ಲೈನ್ ಮುಚ್ಚಿ.", "గాలి లీక్ సుమారు {leak_pct}%. లీకులు చూసి, వాడని ఎయిర్ లైన్లు మూసేయండి.")
_add("finding.furnace_holding", "Hold reached {max_hold_min} min; target {target_hold_min}. Have moulds ready before the heat.", "ஹோல்டிங் {max_hold_min} நிமி; இலக்கு {target_hold_min}. ஹீட்டுக்கு முன் மோல்டுகள் தயாராக இருக்கட்டும்.", "होल्ड {max_hold_min} मिनट; लक्ष्य {target_hold_min}। हीट से पहले मोल्ड तैयार रखें।", "ಹೋಲ್ಡ್ {max_hold_min} ನಿಮಿಷ; ಗುರಿ {target_hold_min}. ಹೀಟ್‌ಗೆ ಮೊದಲು ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ.", "హోల్డ్ {max_hold_min} నిమి; లక్ష్యం {target_hold_min}. హీట్‌కు ముందే మోల్డ్‌లు సిద్ధం చేయండి.")
_add("finding.peak_melting", "Move {heats_to_move} heats to {move_to}. Follow the mould-ready plan.", "{heats_to_move} ஹீட்களை {move_to} நேரத்துக்கு மாற்றுங்கள். மோல்டுகள் தயாராகும் திட்டத்தைப் பின்பற்றுங்கள்.", "{heats_to_move} हीट {move_to} पर ले जाएँ। मोल्ड तैयार होने के प्लान के अनुसार चलें।", "{heats_to_move} ಹೀಟ್‌ಗಳನ್ನು {move_to}ಕ್ಕೆ ಸರಿಸಿ. ಮೋಲ್ಡ್ ಸಿದ್ಧತೆಯ ಪ್ಲಾನ್ ಪಾಲಿಸಿ.", "{heats_to_move} హీట్‌లను {move_to}కి మార్చండి. మోల్డ్‌లు సిద్ధమయ్యే ప్లాన్ పాటించండి.")
_add("finding.apfc_stage", "PF fell to {min_pf}; target {pf_target}. Electrical team: check APFC stages and capacitor fuses.", "PF {min_pf} ஆகக் குறைந்தது; இலக்கு {pf_target}. மின்சாரப் பிரிவு: APFC ஸ்டேஜ், கெப்பாசிட்டர் ஃபியூஸ் பாருங்கள்.", "PF {min_pf} तक गिरा; लक्ष्य {pf_target}। इलेक्ट्रिकल टीम: APFC स्टेज और कैपेसिटर फ्यूज़ जाँचें।", "PF {min_pf}ಕ್ಕೆ ಇಳಿದಿದೆ; ಗುರಿ {pf_target}. ಎಲೆಕ್ಟ್ರಿಕಲ್ ತಂಡ: APFC ಸ್ಟೇಜ್, ಕೆಪಾಸಿಟರ್ ಫ್ಯೂಸ್ ನೋಡಿ.", "PF {min_pf}కి తగ్గింది; లక్ష్యం {pf_target}. ఎలక్ట్రికల్ టీమ్: APFC స్టేజ్‌లు, కెపాసిటర్ ఫ్యూజ్‌లు చూడండి.")
_add("finding.coincident_starts", "15-min demand: {max_kva} kVA. Stagger sand-plant and furnace starts.", "15 நிமிட டிமாண்ட்: {max_kva} kVA. சாண்ட் பிளான்ட், ஃபர்னஸ் தொடக்கங்களை இடைவெளி விட்டு செய்யுங்கள்.", "15 मिनट की डिमांड: {max_kva} kVA। सैंड प्लांट और फर्नेस अलग-अलग समय पर शुरू करें।", "15 ನಿಮಿಷದ ಡಿಮಾಂಡ್: {max_kva} kVA. ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್, ಫರ್ನೇಸ್ ಅನ್ನು ಅಂತರವಿಟ್ಟು ಆರಂಭಿಸಿ.", "15 నిమిషాల డిమాండ్: {max_kva} kVA. శాండ్ ప్లాంట్, ఫర్నేస్‌ను కొంత గ్యాప్‌తో మొదలుపెట్టండి.")
_add("finding.profile", "{channel} above usual power: {kw} kW extra for {hours} h. Check the load and meter.", "{channel} வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள்.", "{channel} की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें।", "{channel} ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ.", "{channel} కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి.")
_add("channel.sand_plant", "Sand plant", "சாண்ட் பிளான்ட்", "सैंड प्लांट", "ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್", "శాండ్ ప్లాంట్")
_add("channel.fettling", "Fettling", "ஃபெட்லிங்", "फेटलिंग", "ಫೆಟ್ಲಿಂಗ್", "ఫెట్లింగ్")
_add("channel.lighting", "Lighting", "விளக்குகள்", "लाइटें", "ಲೈಟ್‌ಗಳು", "లైట్లు")
_add("channel.office", "Office", "அலுவலகம்", "ऑफिस", "ಆಫೀಸ್", "ఆఫీస్")

# Expand dynamic detective roots explicitly so coverage tests and reviewers see
# the exact keys emitted by the engine, rather than a wildcard fallback.
for _channel in ("sand_plant", "fettling", "lighting", "office"):
    TEMPLATES[f"finding.{_channel}_profile"] = {
        lang: TEMPLATES["finding.profile"][lang].replace("{channel}", TEMPLATES[f"channel.{_channel}"][lang])
        for lang in LANGUAGES
    }


def tr(key: str, lang: str, **params: object) -> str:
    return TEMPLATES[key][lang if lang in LANGUAGES else "en"].format_map(params)


# Keywords are whole messages (no substring matching: 'this' must not match 'hi').
INTENTS = {
    "menu": ("hi", "hello", "menu", "start", "vanakkam", "namaste", "namaskar", "வணக்கம்", "மெனு", "नमस्ते", "नमस्कार", "मेन्यू", "ನಮಸ್ಕಾರ", "ಮೆನು", "నమస్కారం", "మెనూ"),
    "brief": ("brief", "report", "daily brief", "அறிக்கை", "தின அறிக்கை", "रिपोर्ट", "रोज़ की रिपोर्ट", "ವರದಿ", "ದಿನದ ವರದಿ", "రిపోర్ట్", "రోజు రిపోర్ట్"),
    "actions": ("actions", "action", "kaam", "வேலை", "இன்றைய வேலை", "काम", "आज के काम", "ಕೆಲಸ", "ಇಂದಿನ ಕೆಲಸ", "పనులు", "పని", "ఈరోజు పనులు"),
    "log": ("log", "heat", "log a heat", "ஹீட்", "ஹீட் பதிவு", "பதிவு", "हीट", "हीट दर्ज करें", "ಹೀಟ್", "ಹೀಟ್ ದಾಖಲಿಸಿ", "హీట్", "హీట్ నమోదు"),
    "plan": ("plan", "tomorrow", "திட்டம்", "நாளைய திட்டம்", "योजना", "प्लान", "कल का प्लान", "ಯೋಜನೆ", "ನಾಳೆಯ ಪ್ಲಾನ್", "ప్లాన్", "రేపటి ప్లాన్"),
    "status": ("status", "live", "நிலை", "இப்போதைய நிலை", "स्थिति", "अभी की स्थिति", "ಸ್ಥಿತಿ", "ಈಗಿನ ಸ್ಥಿತಿ", "స్థితి", "ఇప్పటి స్థితి"),
    "language": ("language", "lang", "மொழி", "भाषा", "ಭಾಷೆ", "భాష"),
    "help": ("help", "உதவி", "मदद", "ಸಹಾಯ", "సహాయం"),
}
