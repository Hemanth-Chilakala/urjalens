# UrjaLens WhatsApp translation review

**Machine-drafted, pending native-speaker review**

All five languages use Western digits and Indian rupee grouping. Placeholders in braces are filled from BotData; do not translate their names. WhatsApp *bold* markers are intentional. Lengths count Unicode codepoints, including vowel marks and combining characters.

Limits validation: **PASS — 66 message IDs × 5 languages = 330 template renderings**. Body ≤ 1,024; reply buttons ≤ 3 with titles ≤ 20; list button title ≤ 20; rows ≤ 10 with titles ≤ 24 and descriptions ≤ 72. Tests additionally validate fully composed action and alert messages for every detective key in every language.

## Native-speaker priorities

1. Confirm spoken shop-floor wording for furnace, heat, mould readiness, holding, after-run interlock, capacitor fuses and compressor leaks. Check Kannada/Telugu loanwords especially.
2. Preserve the cooling safety meaning: required cooling stays on; do not turn an interlock check into an immediate pump switch-off instruction.
3. Check that potential savings and conditionally sustained savings are distinct from meter-verified savings. A Done tap is not a new measurement.
4. Read every button title on a cheap phone. Keep codepoint limits after any edits; do not add emoji or bold to titles.
5. Review help text, language confirmations and natural tone with a shift supervisor; commands and grade codes stay in Latin script.

## Message templates

### `welcome`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Hello! *{plant}* · UrjaLens here. Let's save energy today. | வணக்கம்! *{plant}* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம். | नमस्ते! *{plant}* · UrjaLens साथ है। आज बिजली बचाते हैं। | ನಮಸ್ಕಾರ! *{plant}* · UrjaLens. ಇಂದು ವಿದ್ಯುತ್ ಉಳಿಸೋಣ. | నమస్కారం! *{plant}* · UrjaLens. ఈరోజు కరెంట్ ఆదా చేద్దాం. |

### `menu_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| What would you like to check? | எதைப் பார்க்கலாம்? | क्या देखना है? | ಏನು ನೋಡೋಣ? | ఏం చూడాలి? |

### `menu`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Menu | மெனு | मेन्यू | ಮೆನು | మెనూ |

### `brief`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Daily brief | தின அறிக்கை | रोज़ की रिपोर्ट | ದಿನದ ವರದಿ | రోజు రిపోర్ట్ |

### `actions`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Today's actions | இன்றைய வேலை | आज के काम | ಇಂದಿನ ಕೆಲಸ | ఈరోజు పనులు |

### `log`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Log a heat | ஹீட் பதிவு | हीट दर्ज करें | ಹೀಟ್ ದಾಖಲಿಸಿ | హీట్ నమోదు |

### `plan`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Tomorrow's plan | நாளைய திட்டம் | कल का प्लान | ನಾಳೆಯ ಪ್ಲಾನ್ | రేపటి ప్లాన్ |

### `status`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Live status | இப்போதைய நிலை | अभी की स्थिति | ಈಗಿನ ಸ್ಥಿತಿ | ఇప్పటి స్థితి |

### `language`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Language | மொழி | भाषा | ಭಾಷೆ | భాష |

### `choose_language`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Choose your language. | உங்கள் மொழியைத் தேர்வு செய்யுங்கள். | अपनी भाषा चुनें। | ನಿಮ್ಮ ಭಾಷೆ ಆರಿಸಿ. | మీ భాష ఎంచుకోండి. |

### `language_saved`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| English selected. Type menu anytime. | தமிழ் தேர்வு செய்யப்பட்டது. எப்போது வேண்டுமானாலும் menu என அனுப்புங்கள். | हिन्दी चुनी गई। कभी भी menu भेजें। | ಕನ್ನಡ ಆಯಿತು. ಯಾವಾಗ ಬೇಕಾದರೂ menu ಕಳುಹಿಸಿ. | తెలుగు ఎంచుకున్నారు. ఎప్పుడైనా menu పంపండి. |

### `brief_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Daily brief · {day}*<br>Energy: {sec} kWh/t<br>Target {target} · Baseline {baseline} kWh/t<br>Wasted: {wasted}<br>Verified savings this month: {verified} | *தின அறிக்கை · {day}*<br>மின்சாரம்: {sec} kWh/t<br>இலக்கு {target} · பழைய அளவு {baseline} kWh/t<br>வீணான தொகை: {wasted}<br>இந்த மாதம் உறுதி செய்த சேமிப்பு: {verified} | *रोज़ की रिपोर्ट · {day}*<br>बिजली: {sec} kWh/t<br>लक्ष्य {target} · बेसलाइन {baseline} kWh/t<br>बर्बादी: {wasted}<br>इस महीने की सत्यापित बचत: {verified} | *ದಿನದ ವರದಿ · {day}*<br>ವಿದ್ಯುತ್: {sec} kWh/t<br>ಗುರಿ {target} · ಹಿಂದಿನ ಮಟ್ಟ {baseline} kWh/t<br>ವ್ಯರ್ಥ: {wasted}<br>ಈ ತಿಂಗಳು ದೃಢಪಟ್ಟ ಉಳಿತಾಯ: {verified} | *రోజు రిపోర్ట్ · {day}*<br>కరెంట్: {sec} kWh/t<br>లక్ష్యం {target} · బేస్‌లైన్ {baseline} kWh/t<br>వృథా: {wasted}<br>ఈ నెల ధృవీకరించిన ఆదా: {verified} |

### `action_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *{n}. {finding}*<br>Potential: {saving}/month | *{n}. {finding}*<br>சேமிக்கலாம்: {saving}/மாதம் | *{n}. {finding}*<br>संभावित बचत: {saving}/महीना | *{n}. {finding}*<br>ಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು | *{n}. {finding}*<br>ఆదా అవకాశం: {saving}/నెల |

### `done`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Done | முடிந்தது | हो गया | ಆಯಿತು | అయింది |

### `assign`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Assign | ஒதுக்கு | सौंपें | ವಹಿಸಿ | అప్పగించు |

### `later`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Later | பிறகு | बाद में | ನಂತರ | తర్వాత |

### `done_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Thank you! Marked done. {saving} saved per month if this fix holds. We'll verify it with the meter. | நன்றி! முடிந்ததாகப் பதிவு செய்தோம். சரி செய்தது தொடர்ந்தால் மாதம் {saving} சேமிக்கலாம். மீட்டரில் உறுதி செய்வோம். | धन्यवाद! काम पूरा दर्ज किया। सुधार बना रहा तो हर महीने {saving} बचेंगे। मीटर से पुष्टि करेंगे। | ಧನ್ಯವಾದ! ಕೆಲಸ ಆಯಿತು ಎಂದು ದಾಖಲಿಸಿದ್ದೇವೆ. ಸರಿಪಡಿಸಿದ್ದು ಮುಂದುವರಿದರೆ ತಿಂಗಳಿಗೆ {saving} ಉಳಿಯುತ್ತದೆ. ಮೀಟರ್‌ನಲ್ಲಿ ಪರಿಶೀಲಿಸೋಣ. | ధన్యవాదాలు! పని పూర్తయినట్టు నమోదు చేశాం. సరిచేసింది కొనసాగితే నెలకు {saving} ఆదా అవుతుంది. మీటర్‌తో నిర్ధారిస్తాం. |

### `later_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Okay, left open. Come back through actions when ready. | சரி, வேலை திறந்தே இருக்கும். தயாரானதும் actions என அனுப்புங்கள். | ठीक है, काम खुला रहेगा। तैयार हों तो actions भेजें। | ಸರಿ, ಕೆಲಸ ಬಾಕಿ ಇರುತ್ತದೆ. ಸಿದ್ಧವಾದಾಗ actions ಕಳುಹಿಸಿ. | సరే, పని పెండింగ్‌లో ఉంటుంది. సిద్ధమైనప్పుడు actions పంపండి. |

### `owner_prompt`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Who should take this up? | இந்த வேலையை யாரிடம் கொடுக்கலாம்? | यह काम किसे दें? | ಈ ಕೆಲಸ ಯಾರಿಗೆ ಕೊಡೋಣ? | ఈ పని ఎవరికి ఇవ్వాలి? |

### `maintenance`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Maintenance | பராமரிப்பு | मेंटेनेंस | ಮೈಂಟೆನನ್ಸ್ | మెయింటెనెన్స్ |

### `production`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Production | உற்பத்தி | प्रोडक्शन | ಪ್ರೊಡಕ್ಷನ್ | ప్రొడక్షన్ |

### `electrical`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Electrical | மின்சாரப் பிரிவு | इलेक्ट्रिकल | ಎಲೆಕ್ಟ್ರಿಕಲ್ | ఎలక్ట్రికల్ |

### `assigned_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Assigned to {owner}. Thank you. | {owner} பிரிவுக்கு ஒதுக்கினோம். நன்றி. | {owner} को सौंप दिया। धन्यवाद। | {owner} ತಂಡಕ್ಕೆ ಕೊಟ್ಟಿದ್ದೇವೆ. ಧನ್ಯವಾದ. | {owner} టీమ్‌కు అప్పగించాం. ధన్యవాదాలు. |

### `not_found`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| That action is unavailable. Type actions for the latest list. | அந்த வேலை இப்போது இல்லை. புதிய பட்டியலுக்கு actions அனுப்புங்கள். | वह काम अभी नहीं मिला। नई सूची के लिए actions भेजें। | ಆ ಕೆಲಸ ಈಗ ಸಿಗಲಿಲ್ಲ. ಹೊಸ ಪಟ್ಟಿಗೆ actions ಕಳುಹಿಸಿ. | ఆ పని ఇప్పుడు లేదు. తాజా జాబితాకు actions పంపండి. |

### `no_actions`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| No open actions. Thank you for checking! | நிலுவை வேலை இல்லை. பார்த்ததற்கு நன்றி! | कोई काम बाकी नहीं। देखने के लिए धन्यवाद! | ಬಾಕಿ ಕೆಲಸವಿಲ್ಲ. ನೋಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದ! | పెండింగ్ పనులు లేవు. చూసినందుకు ధన్యవాదాలు! |

### `log_instructions`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Send heat number, grade and tonnes:<br>*H 7 SG 1.45*<br>FG = FG260 · SG = SG500-7<br>Tonnes: 0.5–3.0 | ஹீட் எண், கிரேடு, டன் அனுப்புங்கள்:<br>*H 7 SG 1.45*<br>FG = FG260 · SG = SG500-7<br>டன்: 0.5–3.0 | हीट नंबर, ग्रेड और टन भेजें:<br>*H 7 SG 1.45*<br>FG = FG260 · SG = SG500-7<br>टन: 0.5–3.0 | ಹೀಟ್ ಸಂಖ್ಯೆ, ಗ್ರೇಡ್, ಟನ್ ಕಳುಹಿಸಿ:<br>*H 7 SG 1.45*<br>FG = FG260 · SG = SG500-7<br>ಟನ್: 0.5–3.0 | హీట్ నంబర్, గ్రేడ్, టన్నులు పంపండి:<br>*H 7 SG 1.45*<br>FG = FG260 · SG = SG500-7<br>టన్నులు: 0.5–3.0 |

### `log_invalid`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Check the heat number, FG/SG grade and tonnes (0.5–3.0). Example: *H 7 SG 1.45* | ஹீட் எண், FG/SG கிரேடு, டன் (0.5–3.0) சரிபாருங்கள். உதாரணம்: *H 7 SG 1.45* | हीट नंबर, FG/SG ग्रेड और टन (0.5–3.0) जाँचें। उदाहरण: *H 7 SG 1.45* | ಹೀಟ್ ಸಂಖ್ಯೆ, FG/SG ಗ್ರೇಡ್, ಟನ್ (0.5–3.0) ನೋಡಿ. ಉದಾಹರಣೆ: *H 7 SG 1.45* | హీట్ నంబర్, FG/SG గ్రేడ్, టన్నులు (0.5–3.0) సరిచూడండి. ఉదాహరణ: *H 7 SG 1.45* |

### `log_ok`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Heat {heat_no} logged* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>Hold: {hold} min | *ஹீட் {heat_no} பதிவு செய்தோம்* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>ஹோல்டிங்: {hold} நிமி | *हीट {heat_no} दर्ज हुई* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>होल्ड: {hold} मिनट | *ಹೀಟ್ {heat_no} ದಾಖಲಿಸಿದೆವು* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>ಹೋಲ್ಡ್: {hold} ನಿಮಿಷ | *హీట్ {heat_no} నమోదైంది* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>హోల్డ్: {hold} నిమి |

### `log_failed`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Heat could not be matched yet. Check the number and try again after tapping. | ஹீட்டை இன்னும் பொருத்த முடியவில்லை. எண்ணைப் பார்த்து, டேப்பிங் முடிந்ததும் மீண்டும் அனுப்புங்கள். | हीट अभी मैच नहीं हुई। नंबर जाँचें और टैपिंग के बाद फिर भेजें। | ಹೀಟ್ ಇನ್ನೂ ಹೊಂದಿಕೆಯಾಗಿಲ್ಲ. ಸಂಖ್ಯೆ ನೋಡಿ, ಟ್ಯಾಪಿಂಗ್ ಆದಮೇಲೆ ಮತ್ತೆ ಕಳುಹಿಸಿ. | హీట్ ఇంకా మ్యాచ్ కాలేదు. నంబర్ చూసి, ట్యాపింగ్ తర్వాత మళ్లీ పంపండి. |

### `hold_note`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Hold was over 15 min. Please have moulds ready before the next heat. | ஹோல்டிங் 15 நிமிடத்துக்கு மேல். அடுத்த ஹீட்டுக்கு முன் மோல்டுகளைத் தயாராக வைத்துக்கொள்ளுங்கள். | होल्ड 15 मिनट से ज़्यादा था। अगली हीट से पहले मोल्ड तैयार रखें। | ಹೋಲ್ಡ್ 15 ನಿಮಿಷ ಮೀರಿದೆ. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ. | హోల్డ్ 15 నిమిషాలు దాటింది. తర్వాతి హీట్‌కు ముందే మోల్డ్‌లు సిద్ధం చేయండి. |

### `plan_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Tomorrow · {day}*<br>Heat starts: {times}<br>{moved} heats moved out of peak<br>Potential saving: {saving}/day | *நாளை · {day}*<br>ஹீட் தொடக்கம்: {times}<br>பீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: {moved}<br>சேமிக்கலாம்: {saving}/நாள் | *कल · {day}*<br>हीट शुरू: {times}<br>पीक से हटाई गई हीट: {moved}<br>संभावित बचत: {saving}/दिन | *ನಾಳೆ · {day}*<br>ಹೀಟ್ ಆರಂಭ: {times}<br>ಪೀಕ್‌ನಿಂದ ಸರಿಸಿದ ಹೀಟ್‌ಗಳು: {moved}<br>ಉಳಿಸಬಹುದು: {saving}/ದಿನ | *రేపు · {day}*<br>హీట్ ప్రారంభం: {times}<br>పీక్ నుంచి మార్చిన హీట్‌లు: {moved}<br>ఆదా అవకాశం: {saving}/రోజు |

### `approve`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Approve | ஒப்புதல் | मंज़ूर | ಒಪ್ಪಿಗೆ | ఆమోదం |

### `change`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Change | மாற்று | बदलें | ಬದಲಿಸಿ | మార్చు |

### `plan_approved`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Plan for {day} approved. Keep moulds ready for these starts. | {day} திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள். | {day} का प्लान मंज़ूर हुआ। इन समयों के लिए मोल्ड तैयार रखें। | {day} ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆಯಾಗಿದೆ. ಈ ಸಮಯಗಳಿಗೆ ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ. | {day} ప్లాన్ ఆమోదించారు. ఈ సమయాలకు మోల్డ్‌లు సిద్ధంగా ఉంచండి. |

### `plan_stale`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| This plan has changed. Type plan to check and approve the latest one. | திட்டம் மாறியுள்ளது. புதிய திட்டத்தைப் பார்த்து ஒப்புதல் தர plan அனுப்புங்கள். | प्लान बदल गया है। नया प्लान देखकर मंज़ूर करने के लिए plan भेजें। | ಪ್ಲಾನ್ ಬದಲಾಗಿದೆ. ಹೊಸದನ್ನು ನೋಡಿ ಒಪ್ಪಲು plan ಕಳುಹಿಸಿ. | ప్లాన్ మారింది. తాజా ప్లాన్ చూసి ఆమోదించేందుకు plan పంపండి. |

### `plan_unavailable`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| No feasible plan is ready yet. Open the Scheduler on the dashboard. | இன்னும் செயல்படுத்தக்கூடிய திட்டம் இல்லை. டாஷ்போர்டில் Scheduler திறக்கவும். | अभी चलने लायक प्लान तैयार नहीं है। डैशबोर्ड पर Scheduler खोलें। | ಇನ್ನೂ ಸಾಧ್ಯವಾದ ಪ್ಲಾನ್ ಸಿದ್ಧವಾಗಿಲ್ಲ. ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ. | ఇంకా అమలు చేయగల ప్లాన్ సిద్ధం కాలేదు. డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి. |

### `change_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Open the Scheduler on the dashboard to change the plan. | திட்டத்தை மாற்ற டாஷ்போர்டில் Scheduler திறக்கவும். | प्लान बदलने के लिए डैशबोर्ड पर Scheduler खोलें। | ಪ್ಲಾನ್ ಬದಲಿಸಲು ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ. | ప్లాన్ మార్చడానికి డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి. |

### `live_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Live · {time}*<br>Furnace: {state} · {furnace_kw} kW<br>Plant now: {kw} kW<br>Today: {kwh} kWh · {heats} heats | *இப்போது · {time}*<br>ஃபர்னஸ்: {state} · {furnace_kw} kW<br>ஆலை இப்போது: {kw} kW<br>இன்று: {kwh} kWh · {heats} ஹீட்கள் | *अभी · {time}*<br>फर्नेस: {state} · {furnace_kw} kW<br>प्लांट अभी: {kw} kW<br>आज: {kwh} kWh · {heats} हीट | *ಈಗ · {time}*<br>ಫರ್ನೇಸ್: {state} · {furnace_kw} kW<br>ಪ್ಲಾಂಟ್ ಈಗ: {kw} kW<br>ಇಂದು: {kwh} kWh · {heats} ಹೀಟ್ | *ఇప్పుడు · {time}*<br>ఫర్నేస్: {state} · {furnace_kw} kW<br>ప్లాంట్ ఇప్పుడు: {kw} kW<br>ఈరోజు: {kwh} kWh · {heats} హీట్‌లు |

### `state_melt`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Melting | உருகுகிறது | मेल्टिंग | ಕರಗುತ್ತಿದೆ | కరుగుతోంది |

### `state_hold`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Holding | ஹோல்டிங் | होल्डिंग | ಹೋಲ್ಡಿಂಗ್ | హోల్డింగ్ |

### `state_off`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Off | ஆஃப் | बंद | ಆಫ್ | ఆఫ్ |

### `state_unknown`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Not available | தகவல் இல்லை | जानकारी नहीं | ಮಾಹಿತಿ ಇಲ್ಲ | వివరాలు లేవు |

### `help`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Type brief, actions, plan or status. To log a heat: *H 7 SG 1.45*. Type language to switch. | brief, actions, plan அல்லது status அனுப்புங்கள். ஹீட் பதிவு: *H 7 SG 1.45*. மொழி மாற்ற language அனுப்புங்கள். | brief, actions, plan या status भेजें। हीट दर्ज करें: *H 7 SG 1.45*। भाषा बदलने के लिए language भेजें। | brief, actions, plan ಅಥವಾ status ಕಳುಹಿಸಿ. ಹೀಟ್ ದಾಖಲೆ: *H 7 SG 1.45*. ಭಾಷೆ ಬದಲಿಸಲು language ಕಳುಹಿಸಿ. | brief, actions, plan లేదా status పంపండి. హీట్ నమోదు: *H 7 SG 1.45*. భాష మార్చడానికి language పంపండి. |

### `alert_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Alert*<br>{finding}<br>Potential: {saving}/month | *எச்சரிக்கை*<br>{finding}<br>சேமிக்கலாம்: {saving}/மாதம் | *अलर्ट*<br>{finding}<br>संभावित बचत: {saving}/महीना | *ಎಚ್ಚರಿಕೆ*<br>{finding}<br>ಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು | *అలర్ట్*<br>{finding}<br>ఆదా అవకాశం: {saving}/నెల |

### `hourly`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Current waste: {saving}/hour | இப்போது வீணாவது: {saving}/மணி | अभी की बर्बादी: {saving}/घंटा | ಈಗಿನ ವ್ಯರ್ಥ: {saving}/ಗಂಟೆ | ఇప్పటి వృథా: {saving}/గంట |

### `source_simulated`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Demo · simulated data | டெமோ · உருவாக்கிய தரவு | डेमो · सिमुलेटेड डेटा | ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ | డెమో · సిమ్యులేటెడ్ డేటా |

### `source_measured`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Measured data | மீட்டர் தரவு | मीटर का डेटा | ಮೀಟರ್ ಡೇಟಾ | మీటర్ డేటా |

### `source_modelled`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Model estimate | மாதிரி கணிப்பு | मॉडल का अनुमान | ಮಾದರಿ ಅಂದಾಜು | మోడల్ అంచనా |

### `source_assumption`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Assumption | அனுமானம் | मान्यता | ಊಹೆ | అంచనా |

### `finding.compressor_night`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Compressor on without production: {kw} kW for {hours} h. Switch off when safe. | உற்பத்தி இல்லாமல் கம்ப்ரசர் ஓடுகிறது: {kw} kW, {hours} மணி. பாதுகாப்பாக ஆஃப் செய்யுங்கள். | प्रोडक्शन बंद, कंप्रेसर चालू: {kw} kW, {hours} घंटे। सुरक्षित हो तो बंद करें। | ಪ್ರೊಡಕ್ಷನ್ ಇಲ್ಲದೆ ಕಂಪ್ರೆಸರ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಸುರಕ್ಷಿತವಾಗಿ ಆಫ್ ಮಾಡಿ. | ప్రొడక్షన్ లేకుండా కంప్రెసర్ ఆన్: {kw} kW, {hours} గంటలు. సురక్షితంగా ఆఫ్ చేయండి. |

### `finding.cooling_night`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Cooling ran too long after the heat: {kw} kW for {hours} h. Check the after-run interlock; keep required cooling on. | ஹீட்டுக்குப் பிறகு கூலிங் நீண்ட நேரம் ஓடியது: {kw} kW, {hours} மணி. ஆஃப்டர்-ரன் இன்டர்லாக் பாருங்கள்; தேவையான கூலிங்கை நிறுத்தாதீர்கள். | हीट के बाद कूलिंग ज़्यादा चली: {kw} kW, {hours} घंटे। आफ्टर-रन इंटरलॉक जाँचें; ज़रूरी कूलिंग चालू रखें। | ಹೀಟ್ ನಂತರ ಕೂಲಿಂಗ್ ಹೆಚ್ಚು ಓಡಿದೆ: {kw} kW, {hours} ಗಂಟೆ. ಆಫ್ಟರ್-ರನ್ ಇಂಟರ್‌ಲಾಕ್ ನೋಡಿ; ಬೇಕಾದ ಕೂಲಿಂಗ್ ಇರಲಿ. | హీట్ తర్వాత కూలింగ్ ఎక్కువసేపు నడిచింది: {kw} kW, {hours} గంటలు. ఆఫ్టర్-రన్ ఇంటర్‌లాక్ చూడండి; అవసరమైన కూలింగ్ ఆపవద్దు. |

### `finding.lighting_night`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Lights on outside shift: {kw} kW for {hours} h. Switch off unused lights; keep safety lights on. | ஷிஃப்ட் முடிந்தும் விளக்குகள் எரிகின்றன: {kw} kW, {hours} மணி. தேவையற்றதை அணையுங்கள்; பாதுகாப்பு விளக்குகள் இருக்கட்டும். | शिफ्ट के बाद भी लाइटें चालू: {kw} kW, {hours} घंटे। बेकार लाइटें बंद करें; सुरक्षा लाइटें चालू रखें। | ಶಿಫ್ಟ್ ನಂತರವೂ ಲೈಟ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಬಳಸದ ಲೈಟ್ ಆಫ್ ಮಾಡಿ; ಸುರಕ್ಷತಾ ಲೈಟ್ ಇರಲಿ. | షిఫ్ట్ తర్వాత లైట్లు ఆన్: {kw} kW, {hours} గంటలు. వాడని లైట్లు ఆపండి; సేఫ్టీ లైట్లు ఉంచండి. |

### `finding.compressor_leaks`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Air leaks about {leak_pct}%. Check leaks and isolate unused air lines. | காற்றுக் கசிவு சுமார் {leak_pct}%. கசிவைப் பாருங்கள்; பயன்படுத்தாத ஏர் லைன்களை மூடுங்கள். | हवा का लीकेज करीब {leak_pct}%। लीक जाँचें और बेकार एयर लाइनें बंद करें। | ಗಾಳಿಯ ಲೀಕ್ ಸುಮಾರು {leak_pct}%. ಲೀಕ್ ನೋಡಿ, ಬಳಸದ ಏರ್ ಲೈನ್ ಮುಚ್ಚಿ. | గాలి లీక్ సుమారు {leak_pct}%. లీకులు చూసి, వాడని ఎయిర్ లైన్లు మూసేయండి. |

### `finding.furnace_holding`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Hold reached {max_hold_min} min; target {target_hold_min}. Have moulds ready before the heat. | ஹோல்டிங் {max_hold_min} நிமி; இலக்கு {target_hold_min}. ஹீட்டுக்கு முன் மோல்டுகள் தயாராக இருக்கட்டும். | होल्ड {max_hold_min} मिनट; लक्ष्य {target_hold_min}। हीट से पहले मोल्ड तैयार रखें। | ಹೋಲ್ಡ್ {max_hold_min} ನಿಮಿಷ; ಗುರಿ {target_hold_min}. ಹೀಟ್‌ಗೆ ಮೊದಲು ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ. | హోల్డ్ {max_hold_min} నిమి; లక్ష్యం {target_hold_min}. హీట్‌కు ముందే మోల్డ్‌లు సిద్ధం చేయండి. |

### `finding.peak_melting`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Move {heats_to_move} heats to {move_to}. Follow the mould-ready plan. | {heats_to_move} ஹீட்களை {move_to} நேரத்துக்கு மாற்றுங்கள். மோல்டுகள் தயாராகும் திட்டத்தைப் பின்பற்றுங்கள். | {heats_to_move} हीट {move_to} पर ले जाएँ। मोल्ड तैयार होने के प्लान के अनुसार चलें। | {heats_to_move} ಹೀಟ್‌ಗಳನ್ನು {move_to}ಕ್ಕೆ ಸರಿಸಿ. ಮೋಲ್ಡ್ ಸಿದ್ಧತೆಯ ಪ್ಲಾನ್ ಪಾಲಿಸಿ. | {heats_to_move} హీట్‌లను {move_to}కి మార్చండి. మోల్డ్‌లు సిద్ధమయ్యే ప్లాన్ పాటించండి. |

### `finding.apfc_stage`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| PF fell to {min_pf}; target {pf_target}. Electrical team: check APFC stages and capacitor fuses. | PF {min_pf} ஆகக் குறைந்தது; இலக்கு {pf_target}. மின்சாரப் பிரிவு: APFC ஸ்டேஜ், கெப்பாசிட்டர் ஃபியூஸ் பாருங்கள். | PF {min_pf} तक गिरा; लक्ष्य {pf_target}। इलेक्ट्रिकल टीम: APFC स्टेज और कैपेसिटर फ्यूज़ जाँचें। | PF {min_pf}ಕ್ಕೆ ಇಳಿದಿದೆ; ಗುರಿ {pf_target}. ಎಲೆಕ್ಟ್ರಿಕಲ್ ತಂಡ: APFC ಸ್ಟೇಜ್, ಕೆಪಾಸಿಟರ್ ಫ್ಯೂಸ್ ನೋಡಿ. | PF {min_pf}కి తగ్గింది; లక్ష్యం {pf_target}. ఎలక్ట్రికల్ టీమ్: APFC స్టేజ్‌లు, కెపాసిటర్ ఫ్యూజ్‌లు చూడండి. |

### `finding.coincident_starts`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| 15-min demand: {max_kva} kVA. Stagger sand-plant and furnace starts. | 15 நிமிட டிமாண்ட்: {max_kva} kVA. சாண்ட் பிளான்ட், ஃபர்னஸ் தொடக்கங்களை இடைவெளி விட்டு செய்யுங்கள். | 15 मिनट की डिमांड: {max_kva} kVA। सैंड प्लांट और फर्नेस अलग-अलग समय पर शुरू करें। | 15 ನಿಮಿಷದ ಡಿಮಾಂಡ್: {max_kva} kVA. ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್, ಫರ್ನೇಸ್ ಅನ್ನು ಅಂತರವಿಟ್ಟು ಆರಂಭಿಸಿ. | 15 నిమిషాల డిమాండ్: {max_kva} kVA. శాండ్ ప్లాంట్, ఫర్నేస్‌ను కొంత గ్యాప్‌తో మొదలుపెట్టండి. |

### `finding.profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| {channel} above usual power: {kw} kW extra for {hours} h. Check the load and meter. | {channel} வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | {channel} की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | {channel} ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | {channel} కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `channel.sand_plant`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Sand plant | சாண்ட் பிளான்ட் | सैंड प्लांट | ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್ | శాండ్ ప్లాంట్ |

### `channel.fettling`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Fettling | ஃபெட்லிங் | फेटलिंग | ಫೆಟ್ಲಿಂಗ್ | ఫెట్లింగ్ |

### `channel.lighting`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Lighting | விளக்குகள் | लाइटें | ಲೈಟ್‌ಗಳು | లైట్లు |

### `channel.office`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Office | அலுவலகம் | ऑफिस | ಆಫೀಸ್ | ఆఫీస్ |

### `finding.sand_plant_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Sand plant above usual power: {kw} kW extra for {hours} h. Check the load and meter. | சாண்ட் பிளான்ட் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | सैंड प्लांट की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್ ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | శాండ్ ప్లాంట్ కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `finding.fettling_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Fettling above usual power: {kw} kW extra for {hours} h. Check the load and meter. | ஃபெட்லிங் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | फेटलिंग की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಫೆಟ್ಲಿಂಗ್ ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | ఫెట్లింగ్ కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `finding.lighting_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Lighting above usual power: {kw} kW extra for {hours} h. Check the load and meter. | விளக்குகள் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | लाइटें की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಲೈಟ್‌ಗಳು ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | లైట్లు కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `finding.office_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Office above usual power: {kw} kW extra for {hours} h. Check the load and meter. | அலுவலகம் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | ऑफिस की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಆಫೀಸ್ ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | ఆఫీస్ కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

## Rendered sample conversations

Fixture data is simulated and labelled in the messages. Plan savings are modelled. Button IDs appear in the supervisor inputs to make each flow reproducible.

### Tamil

```text
Supervisor: வணக்கம்

UrjaLens:
வணக்கம்! *Sri Murugan Castings* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம்.

UrjaLens:
எதைப் பார்க்கலாம்?
[மெனு] → தின அறிக்கை | இன்றைய வேலை | ஹீட் பதிவு | நாளைய திட்டம் | இப்போதைய நிலை | மொழி

Supervisor: [brief]

UrjaLens:
*தின அறிக்கை · 2026-11-02*
மின்சாரம்: 1,357 kWh/t
இலக்கு 1,350 · பழைய அளவு 1,510 kWh/t
வீணான தொகை: ₹4,270
இந்த மாதம் உறுதி செய்த சேமிப்பு: ₹1,23,456
டெமோ · உருவாக்கிய தரவு

UrjaLens:
*1. உற்பத்தி இல்லாமல் கம்ப்ரசர் ஓடுகிறது: 40 kW, 8 மணி. பாதுகாப்பாக ஆஃப் செய்யுங்கள்.*
சேமிக்கலாம்: ₹12,345/மாதம்
டெமோ · உருவாக்கிய தரவு
[முடிந்தது] [ஒதுக்கு] [பிறகு]

UrjaLens:
*2. ஹோல்டிங் 32 நிமி; இலக்கு 7. ஹீட்டுக்கு முன் மோல்டுகள் தயாராக இருக்கட்டும்.*
சேமிக்கலாம்: ₹7,000/மாதம்
டெமோ · உருவாக்கிய தரவு
[முடிந்தது] [ஒதுக்கு] [பிறகு]

UrjaLens:
*3. PF 0.92 ஆகக் குறைந்தது; இலக்கு 0.99. மின்சாரப் பிரிவு: APFC ஸ்டேஜ், கெப்பாசிட்டர் ஃபியூஸ் பாருங்கள்.*
சேமிக்கலாம்: ₹6,000/மாதம்
டெமோ · உருவாக்கிய தரவு
[முடிந்தது] [ஒதுக்கு] [பிறகு]

Supervisor: [done:off_shift_idle:compressor_night:2026-11-02]

UrjaLens:
நன்றி! முடிந்ததாகப் பதிவு செய்தோம். சரி செய்தது தொடர்ந்தால் மாதம் ₹12,345 சேமிக்கலாம். மீட்டரில் உறுதி செய்வோம்.
[மெனு]

Supervisor: H 7 SG 1.45

UrjaLens:
*ஹீட் 7 பதிவு செய்தோம்* · SG500-7 · 1.45 t
906 kWh · 625 kWh/t
ஹோல்டிங்: 18 நிமி
ஹோல்டிங் 15 நிமிடத்துக்கு மேல். அடுத்த ஹீட்டுக்கு முன் மோல்டுகளைத் தயாராக வைத்துக்கொள்ளுங்கள்.
டெமோ · உருவாக்கிய தரவு
[ஹீட் பதிவு] [மெனு]

Supervisor: [plan]

UrjaLens:
*நாளை · 2026-11-04*
ஹீட் தொடக்கம்: 06:00 07:00 08:00 09:00 10:00 11:00 13:00 14:00 15:00 16:00 17:00
பீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: 3
சேமிக்கலாம்: ₹1,620/நாள்
மாதிரி கணிப்பு
[ஒப்புதல்] [மாற்று]

Supervisor: [approve:2026-11-04]

UrjaLens:
2026-11-04 திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள்.
[மெனு]
```

### Hindi

```text
Supervisor: नमस्ते

UrjaLens:
नमस्ते! *Sri Murugan Castings* · UrjaLens साथ है। आज बिजली बचाते हैं।

UrjaLens:
क्या देखना है?
[मेन्यू] → रोज़ की रिपोर्ट | आज के काम | हीट दर्ज करें | कल का प्लान | अभी की स्थिति | भाषा

Supervisor: [brief]

UrjaLens:
*रोज़ की रिपोर्ट · 2026-11-02*
बिजली: 1,357 kWh/t
लक्ष्य 1,350 · बेसलाइन 1,510 kWh/t
बर्बादी: ₹4,270
इस महीने की सत्यापित बचत: ₹1,23,456
डेमो · सिमुलेटेड डेटा

UrjaLens:
*1. प्रोडक्शन बंद, कंप्रेसर चालू: 40 kW, 8 घंटे। सुरक्षित हो तो बंद करें।*
संभावित बचत: ₹12,345/महीना
डेमो · सिमुलेटेड डेटा
[हो गया] [सौंपें] [बाद में]

UrjaLens:
*2. होल्ड 32 मिनट; लक्ष्य 7। हीट से पहले मोल्ड तैयार रखें।*
संभावित बचत: ₹7,000/महीना
डेमो · सिमुलेटेड डेटा
[हो गया] [सौंपें] [बाद में]

UrjaLens:
*3. PF 0.92 तक गिरा; लक्ष्य 0.99। इलेक्ट्रिकल टीम: APFC स्टेज और कैपेसिटर फ्यूज़ जाँचें।*
संभावित बचत: ₹6,000/महीना
डेमो · सिमुलेटेड डेटा
[हो गया] [सौंपें] [बाद में]

Supervisor: [done:off_shift_idle:compressor_night:2026-11-02]

UrjaLens:
धन्यवाद! काम पूरा दर्ज किया। सुधार बना रहा तो हर महीने ₹12,345 बचेंगे। मीटर से पुष्टि करेंगे।
[मेन्यू]

Supervisor: H 7 SG 1.45

UrjaLens:
*हीट 7 दर्ज हुई* · SG500-7 · 1.45 t
906 kWh · 625 kWh/t
होल्ड: 18 मिनट
होल्ड 15 मिनट से ज़्यादा था। अगली हीट से पहले मोल्ड तैयार रखें।
डेमो · सिमुलेटेड डेटा
[हीट दर्ज करें] [मेन्यू]

Supervisor: [plan]

UrjaLens:
*कल · 2026-11-04*
हीट शुरू: 06:00 07:00 08:00 09:00 10:00 11:00 13:00 14:00 15:00 16:00 17:00
पीक से हटाई गई हीट: 3
संभावित बचत: ₹1,620/दिन
मॉडल का अनुमान
[मंज़ूर] [बदलें]

Supervisor: [approve:2026-11-04]

UrjaLens:
2026-11-04 का प्लान मंज़ूर हुआ। इन समयों के लिए मोल्ड तैयार रखें।
[मेन्यू]
```

## Integration and limits

- `handle(inbound, data)`, `render_daily_brief(data, phone)` and `render_plan(data, phone)` return BotMessage lists. Each reply has a deterministic content-aware ID, `data.now()` timestamp and the phone's language. The brief requests yesterday explicitly.
- `render_alert(finding, lang, *, phone='', now=None)` also returns a list. Scheduled callers should pass `phone=phone, now=data.now()`. Without `now`, the final evidence timestamp is used (Unix epoch only if the finding has no date).
- Scheduler links read `data.settings.public_url`, `data.state.settings.public_url` or `data.public_url`; empty/invalid/placeholder URLs are omitted. The API owner must expose the configured setting on one of these adapters.
- Assignment uses `owner:<maintenance|production|electrical>:<finding-id>`; finding IDs retain their colons. Approve uses `approve:<date>` and checks the last plan shown to that phone against the current plan fingerprint. `bot.plan_approved.<date>` stores phone, timestamp and fingerprint.
- Inbound language override is saved under `bot.lang.<phone>`. Assignment selection and displayed plans are per-phone metadata; action status remains plant-wide. Native language names are accepted as text as well as list selections.
- Meta delivery is synchronous, ordered and best-effort with a 10 s httpx timeout. Failures are logged without credentials or message bodies. No network request is made without both token and phone ID. Version defaults to the requested `v21.0`.
- Routes, signature enforcement, webhook deduplication, conversation history, durable delivery retries, timed jobs, voice notes and approved outbound Meta templates are outside this work package. Unknown media returns text help. Proactive functions render messages; they do not schedule delivery.
- Signature verification rejects missing/invalid signatures and empty app secrets. The route owner must verify the exact raw body before parsing.
- Tests use an isolated fake and mocked httpx transport; no real phone/Meta account was exercised. All copy requires native review before the demo.
