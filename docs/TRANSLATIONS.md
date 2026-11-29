# UrjaLens WhatsApp translation review

**Machine-drafted, awaiting native-speaker review.** No locale has had a native-speaker review yet.

All five languages use Western digits and Indian rupee grouping. Placeholders in braces are filled from BotData; do not translate their names. WhatsApp *bold* markers are intentional. Lengths count Unicode codepoints, including vowel marks and combining characters.

Limits validation: **PASS — 95 message IDs × 5 languages = 475 template renderings**. Body ≤ 1,024; reply buttons ≤ 3 with titles ≤ 20; list button title ≤ 20; rows ≤ 10 with titles ≤ 24 and descriptions ≤ 72. Tests also validate fully composed brief, action, risk, alert, 13-heat plan and bill messages for every detective key in every language.

Business-initiated messages (scheduled brief, plan, alerts) need approved Meta templates outside the 24-hour service window. Drafts: [WHATSAPP_TEMPLATES.md](WHATSAPP_TEMPLATES.md).

## Changelog

### 29 Nov 2026 (round 2, WP-B3)

- Brief (R2K14): *Round-1* removed from every language. `brief_body` is split into `brief_head`, the furnace line `brief_furnace` (*Furnace: 612 kWh/t liquid (grade targets FG 600, SG 625)*, from `furnace_kwh_per_t_liquid` and `furnace_targets_kwh_per_t`), `brief_furnace_targets` (targets only, when the day's furnace figure is missing) and `brief_body` (*Plant: … kWh/t good · Baseline: … kWh/t*). The twin-derived site target is no longer in the supervisor brief. Without targets the furnace line is omitted. The M&V line names its basis: *Savings estimated on demo data (M&V), 26 usable days* (was *last 30 days*; the value is the sum over the usable reporting days, `verified_days`).
- Opt-in (R2K15): new `optin_confirm` and `optout_confirm`, both naming UrjaLens. A phone's own first message, or START, records consent with a timestamp; the first reply carries the one-time confirmation (START replies with it and the menu). STOP withdraws consent; only START turns it back on. `start` is no longer a menu alias.
- Bill (R2K23): `bill_body` is split into `bill_head`, `bill_peak` (*Peak kWh (+25%)*), `bill_night` (*Night kWh (-5%)*), `bill_body`, `bill_tax_excluded` (*Electricity tax: not included*) and `bill_tariff`. All numbers, kWh included, now use Indian grouping (3,77,683).
- Translations (R2K24): KN `source_modelled` *ಮಾಡೆಲ್ ಅಂದಾಜು* (ಮಾದರಿ also means sample). `finding.compressor_night` keeps the condition: TA *பாதுகாப்பாக இருந்தால் ஆஃப் செய்யுங்கள்*, KN *ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಆಫ್ ಮಾಡಿ*, TE *సురక్షితమైతే ఆఫ్ చేయండి*; HI *सुरक्षित हो तो बंद करें* was already conditional. Typed *Log heat H 7 SG 1450*, *Tomorrow’s plan* and *Next production day* are accepted.
- Wording (R2-D18, R2A12, R2SOL22): `log_instructions` and `log_failed` say heats are detected from furnace power. `finding.furnace_holding` and `hold_note` ask the supervisor to check the cause (e.g. moulds not ready) instead of implying it. `finding.compressor_leaks` gives the share of compressor *power* as an electrical proxy with no airflow measured, not a share of *output*.
- Heat-log preview (P3 contract): `log_preview` when the receipt has `saved_to_plant_log: false` (or `preview: true`): *Demo preview only: not written to the shared plant log.*
- Live status: new `state_melt_tail` (*Melting (final stage)*), `state_tap` (*Tapping*) and `state_idle` (*Idle*, previously shown as Off). Unknown states show *Not available*, never Holding.

### 28 Nov 2026

- Plans by id (D9): the Scheduler sends `plan:<plan_id>`; Approve sends `approve:<plan_id>` and approves exactly the plan that phone was shown. Expired or unseen ids get `plan_stale`.
- Day wording (D9, A12): local short dates replace ISO dates everywhere (`Fri 27 Nov`, `வெள்ளி 27 நவம்பர்`, `शुक्र 27 नवंबर`, `ಶುಕ್ರ 27 ನವೆಂಬರ್`, `శుక్ర 27 నవంబర్`). The plan header reads *Next production day* when the plan rolls over a closed day, otherwise *Tomorrow*. The brief reads *Last production day*. New `plan_tomorrow`, `plan_next_day`; menu row `plan` renamed *Next day plan*.
- Plan adds a mould-readiness line (`plan_moulds`, F20f), a null-saving line (`plan_saving_none`) and a custom-plan line (`plan_custom`). `plan_body` gains `{heading}` and `{n_heats}`; the saving moved to `plan_saving`.
- Risks (D3, F20e): `risk_body`, `risk_alert_body`, button `noted` and `noted_body`. A demand spike shows *Demand-charge risk if repeated* with Noted / Assign, no Done or Later.
- Finding copy (D4, D1): `finding.cooling_night` is an after-run interlock check against the furnace maker's coil-cooling requirement, with no switch-off instruction. `finding.compressor_leaks` is an in-shift estimate. `finding.apfc_stage` is TN HT information: no PF charge until PF < 0.90.
- Heat log in kg (F20c): `H 7 SG 1450`, `H7 SG 1450kg`, `7 FG 1480 kg` and the Round-1 order `H7 1480 SG500` are accepted; a value above 100 is kg. `log_instructions`, `log_invalid` and `help` show kg examples.
- New `bill` intent and menu row (F20d): `bill_body`, `bill_floor_note`, `bill_unavailable`.
- Brief wording: *Target (Round-1 practice)*, *Savings estimated on demo data (M&V), last 30 days* (replaces *Verified savings*), and an `alerts_now` header before the action bubbles (A12, S22).
- F21: TA `assigned_body` is now *வேலை ஒப்படைக்கப்பட்டது: {owner}*, so the owner label is never doubled (was *மின்சாரப் பிரிவு பிரிவுக்கு*).
- F22: genitive channel names `channel_gen.*` feed the profile findings: HI *लाइटों की*, KN *ಲೈಟ್‌ಗಳ*, TE *లైట్ల*, TA *விளக்குகளின்*. The unused nominative `channel.*` keys were removed.
- F23: TA `assign` ஒப்படை; TE `source_assumption` ఊహ; TA `source_simulated` சிமுலேஷன் தரவு, `source_modelled` மாடல் கணிப்பு; HI `source_assumption` धारणा; KN `language_saved` ಕನ್ನಡ ಆಯ್ಕೆಯಾಗಿದೆ.
- kiro.md 3b: HI greeting *आइए, आज बिजली बचाएँ।*; TE polite buttons అప్పగించండి / మార్చండి; TA demand action as a plain negative instruction; KN *ಫರ್ನೇಸನ್ನು*; TA profile finding uses கரண்ட்.

## Native-speaker priorities

1. Confirm spoken shop-floor wording for furnace, heat, mould readiness, holding, after-run interlock, coil cooling, capacitor fuses and compressor leaks. Check Kannada/Telugu loanwords especially.
2. Preserve the cooling safety meaning: the message asks maintenance for an interlock check against the furnace maker's requirement. It must never read as an instruction to switch cooling off.
3. Keep three kinds of money apart: a potential saving, a demand-charge *risk* (a past spike that may recur) and a saving *estimated on demo data*. None of them is a meter-verified saving, and a Done tap is not a measurement.
4. Check the new date names (table below), *Next production day* / *Last production day* and the bill terms (billing floor, demand charge, PF penalty, peak and night kWh, electricity tax).
5. Read every button title on a cheap phone. Keep codepoint limits after any edits; do not add emoji or bold to titles.
6. Review help text, language confirmations and natural tone with a shift supervisor; commands and grade codes stay in Latin script.
7. Round-2 strings needing a native check first: the opt-in and STOP replies (`optin_confirm`, `optout_confirm`: must read as consent to messages from UrjaLens), *kWh/t liquid* and *kWh/t good* in the brief (TA உருகிய உலோகம் / நல்ல காஸ்டிங், HI लिक्विड मेटल / अच्छी कास्टिंग, KN ಕರಗಿದ ಲೋಹ / ಉತ್ತಮ ಕಾಸ್ಟಿಂಗ್, TE కరిగిన లోహం / మంచి కాస్టింగ్), the *electrical proxy, no airflow measured* phrase, the loanwords *Idle* (ஐடில், आइडल, ಐಡಲ್, ఐడిల్) and *Tapping*, the preview receipt, and the vernacular STOP/START keywords (நிறுத்து, बंद करो, ನಿಲ್ಲಿಸಿ, ఆపండి / தொடங்கு, शुरू करो, ಆರಂಭಿಸಿ, ప్రారంభించండి).

## Dates

Format: weekday, day number, month (`short_date`). The bill uses month and year.

| | EN | TA | HI | KN | TE |
| --- | --- | --- | --- | --- | --- |
| Mon | Mon | திங்கள் | सोम | ಸೋಮ | సోమ |
| Tue | Tue | செவ்வாய் | मंगल | ಮಂಗಳ | మంగళ |
| Wed | Wed | புதன் | बुध | ಬುಧ | బుధ |
| Thu | Thu | வியாழன் | गुरु | ಗುರು | గురు |
| Fri | Fri | வெள்ளி | शुक्र | ಶುಕ್ರ | శుక్ర |
| Sat | Sat | சனி | शनि | ಶನಿ | శని |
| Sun | Sun | ஞாயிறு | रवि | ಭಾನು | ఆది |
| Jan | Jan | ஜனவரி | जनवरी | ಜನವರಿ | జనవరి |
| Feb | Feb | பிப்ரவரி | फ़रवरी | ಫೆಬ್ರವರಿ | ఫిబ్రవరి |
| Mar | Mar | மார்ச் | मार्च | ಮಾರ್ಚ್ | మార్చి |
| Apr | Apr | ஏப்ரல் | अप्रैल | ಏಪ್ರಿಲ್ | ఏప్రిల్ |
| May | May | மே | मई | ಮೇ | మే |
| Jun | Jun | ஜூன் | जून | ಜೂನ್ | జూన్ |
| Jul | Jul | ஜூலை | जुलाई | ಜುಲೈ | జులై |
| Aug | Aug | ஆகஸ்ட் | अगस्त | ಆಗಸ್ಟ್ | ఆగస్టు |
| Sep | Sep | செப்டம்பர் | सितंबर | ಸೆಪ್ಟೆಂಬರ್ | సెప్టెంబర్ |
| Oct | Oct | அக்டோபர் | अक्टूबर | ಅಕ್ಟೋಬರ್ | అక్టోబర్ |
| Nov | Nov | நவம்பர் | नवंबर | ನವೆಂಬರ್ | నవంబర్ |
| Dec | Dec | டிசம்பர் | दिसंबर | ಡಿಸೆಂಬರ್ | డిసెంబర్ |

## Message templates

### `welcome`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Hello! *{plant}* · UrjaLens here. Let's save energy today. | வணக்கம்! *{plant}* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம். | नमस्ते! *{plant}* · UrjaLens. आइए, आज बिजली बचाएँ। | ನಮಸ್ಕಾರ! *{plant}* · UrjaLens. ಇಂದು ವಿದ್ಯುತ್ ಉಳಿಸೋಣ. | నమస్కారం! *{plant}* · UrjaLens. ఈరోజు కరెంట్ ఆదా చేద్దాం. |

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
| Next day plan | அடுத்த நாள் திட்டம் | अगले दिन का प्लान | ಮುಂದಿನ ದಿನದ ಪ್ಲಾನ್ | తదుపరి రోజు ప్లాన్ |

### `bill`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Bill so far | இதுவரை பில் | अब तक का बिल | ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ | ఇప్పటి వరకు బిల్ |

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
| English selected. Type menu anytime. | தமிழ் தேர்வு செய்யப்பட்டது. எப்போது வேண்டுமானாலும் menu என அனுப்புங்கள். | हिन्दी चुनी गई। कभी भी menu भेजें। | ಕನ್ನಡ ಆಯ್ಕೆಯಾಗಿದೆ. ಯಾವಾಗ ಬೇಕಾದರೂ menu ಕಳುಹಿಸಿ. | తెలుగు ఎంచుకున్నారు. ఎప్పుడైనా menu పంపండి. |

### `brief_head`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Daily brief*<br>Last production day · {day} | *தின அறிக்கை*<br>கடைசி உற்பத்தி நாள் · {day} | *रोज़ की रिपोर्ट*<br>पिछला प्रोडक्शन दिन · {day} | *ದಿನದ ವರದಿ*<br>ಕೊನೆಯ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · {day} | *రోజు రిపోర్ట్*<br>చివరి ప్రొడక్షన్ రోజు · {day} |

### `brief_furnace`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Furnace: {furnace} kWh/t liquid (grade targets {targets}) | ஃபர்னஸ்: {furnace} kWh/t உருகிய உலோகம் (கிரேடு இலக்குகள் {targets}) | फर्नेस: {furnace} kWh/t लिक्विड मेटल (ग्रेड लक्ष्य {targets}) | ಫರ್ನೇಸ್: {furnace} kWh/t ಕರಗಿದ ಲೋಹ (ಗ್ರೇಡ್ ಗುರಿ {targets}) | ఫర్నేస్: {furnace} kWh/t కరిగిన లోహం (గ్రేడ్ లక్ష్యాలు {targets}) |

### `brief_furnace_targets`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Furnace grade targets: {targets} kWh/t liquid | ஃபர்னஸ் கிரேடு இலக்குகள்: {targets} kWh/t உருகிய உலோகம் | फर्नेस ग्रेड लक्ष्य: {targets} kWh/t लिक्विड मेटल | ಫರ್ನೇಸ್ ಗ್ರೇಡ್ ಗುರಿ: {targets} kWh/t ಕರಗಿದ ಲೋಹ | ఫర్నేస్ గ్రేడ్ లక్ష్యాలు: {targets} kWh/t కరిగిన లోహం |

### `brief_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Plant: {sec} kWh/t good · Baseline: {baseline} kWh/t<br>Wasted: {wasted}<br>Savings estimated on demo data (M&V), {days} usable days: {verified} | ஆலை: {sec} kWh/t நல்ல காஸ்டிங் · பழைய அளவு: {baseline} kWh/t<br>வீணான தொகை: {wasted}<br>டெமோ தரவில் கணித்த சேமிப்பு (M&V), பயன்படுத்தக்கூடிய {days} நாள்: {verified} | प्लांट: {sec} kWh/t अच्छी कास्टिंग · बेसलाइन: {baseline} kWh/t<br>बर्बादी: {wasted}<br>डेमो डेटा पर अनुमानित बचत (M&V), {days} उपयोगी दिन: {verified} | ಪ್ಲಾಂಟ್: {sec} kWh/t ಉತ್ತಮ ಕಾಸ್ಟಿಂಗ್ · ಹಿಂದಿನ ಮಟ್ಟ: {baseline} kWh/t<br>ವ್ಯರ್ಥ: {wasted}<br>ಡೆಮೊ ಡೇಟಾದಲ್ಲಿ ಅಂದಾಜಿಸಿದ ಉಳಿತಾಯ (M&V), ಬಳಸಬಹುದಾದ {days} ದಿನ: {verified} | ప్లాంట్: {sec} kWh/t మంచి కాస్టింగ్ · బేస్‌లైన్: {baseline} kWh/t<br>వృథా: {wasted}<br>డెమో డేటాపై అంచనా వేసిన ఆదా (M&V), ఉపయోగపడే {days} రోజులు: {verified} |

### `alerts_now`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Alerts now* | *இப்போதைய எச்சரிக்கைகள்* | *अभी के अलर्ट* | *ಈಗಿನ ಎಚ್ಚರಿಕೆಗಳು* | *ఇప్పటి అలర్ట్‌లు* |

### `action_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *{n}. {finding}*<br>Potential: {saving}/month | *{n}. {finding}*<br>சேமிக்கலாம்: {saving}/மாதம் | *{n}. {finding}*<br>संभावित बचत: {saving}/महीना | *{n}. {finding}*<br>ಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು | *{n}. {finding}*<br>ఆదా అవకాశం: {saving}/నెల |

### `risk_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *{n}. {finding}*<br>Demand-charge risk if repeated: {saving}/month | *{n}. {finding}*<br>மீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்: {saving}/மாதம் | *{n}. {finding}*<br>दोबारा हुआ तो डिमांड चार्ज का जोखिम: {saving}/महीना | *{n}. {finding}*<br>ಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ: {saving}/ತಿಂಗಳು | *{n}. {finding}*<br>మళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం: {saving}/నెల |

### `done`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Done | முடிந்தது | हो गया | ಆಯಿತು | అయింది |

### `assign`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Assign | ஒப்படை | सौंपें | ವಹಿಸಿ | అప్పగించండి |

### `later`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Later | பிறகு | बाद में | ನಂತರ | తర్వాత |

### `noted`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Noted | கவனித்தேன் | नोट किया | ಗಮನಿಸಿದೆ | గమనించాను |

### `done_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Thank you! Marked done. {saving} saved per month if this fix holds. We'll verify it with the meter. | நன்றி! முடிந்ததாகப் பதிவு செய்தோம். சரி செய்தது தொடர்ந்தால் மாதம் {saving} சேமிக்கலாம். மீட்டரில் உறுதி செய்வோம். | धन्यवाद! काम पूरा दर्ज किया। सुधार बना रहा तो हर महीने {saving} बचेंगे। मीटर से पुष्टि करेंगे। | ಧನ್ಯವಾದ! ಕೆಲಸ ಆಯಿತು ಎಂದು ದಾಖಲಿಸಿದ್ದೇವೆ. ಸರಿಪಡಿಸಿದ್ದು ಮುಂದುವರಿದರೆ ತಿಂಗಳಿಗೆ {saving} ಉಳಿಯುತ್ತದೆ. ಮೀಟರ್‌ನಲ್ಲಿ ಪರಿಶೀಲಿಸೋಣ. | ధన్యవాదాలు! పని పూర్తయినట్టు నమోదు చేశాం. సరిచేసింది కొనసాగితే నెలకు {saving} ఆదా అవుతుంది. మీటర్‌తో నిర్ధారిస్తాం. |

### `later_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Okay, left open. Come back through actions when ready. | சரி, வேலை திறந்தே இருக்கும். தயாரானதும் actions என அனுப்புங்கள். | ठीक है, काम खुला रहेगा। तैयार हों तो actions भेजें। | ಸರಿ, ಕೆಲಸ ಬಾಕಿ ಇರುತ್ತದೆ. ಸಿದ್ಧವಾದಾಗ actions ಕಳುಹಿಸಿ. | సరే, పని పెండింగ్‌లో ఉంటుంది. సిద్ధమైనప్పుడు actions పంపండి. |

### `noted_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Noted, thank you. Avoid starting the furnace and sand plant together. | சரி, கவனித்தோம். நன்றி. ஃபர்னஸையும் சாண்ட் பிளான்ட்டையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள். | ठीक है, नोट किया। धन्यवाद। फर्नेस और सैंड प्लांट एक साथ शुरू न करें। | ಸರಿ, ಗಮನಿಸಿದ್ದೇವೆ. ಧನ್ಯವಾದ. ಫರ್ನೇಸ್ ಮತ್ತು ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್ ಒಟ್ಟಿಗೆ ಆರಂಭಿಸಬೇಡಿ. | సరే, గమనించాం. ధన్యవాదాలు. ఫర్నేస్, శాండ్ ప్లాంట్ ఒకేసారి మొదలుపెట్టకండి. |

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
| Assigned to {owner}. Thank you. | வேலை ஒப்படைக்கப்பட்டது: {owner}. நன்றி. | {owner} को सौंप दिया। धन्यवाद। | {owner} ತಂಡಕ್ಕೆ ಕೊಟ್ಟಿದ್ದೇವೆ. ಧನ್ಯವಾದ. | {owner} టీమ్‌కు అప్పగించాం. ధన్యవాదాలు. |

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
| Heats are detected from furnace power. After tapping, send heat number, grade and weight:<br>*H 7 SG 1450* (kg)<br>*H 7 SG 1.45* (tonnes)<br>FG = FG260 · SG = SG500-7<br>Weight: 500–3,000 kg | ஹீட்களை ஃபர்னஸ் மின்சாரத்திலிருந்து கண்டறிகிறோம். டேப்பிங் முடிந்ததும் ஹீட் எண், கிரேடு, எடை அனுப்புங்கள்:<br>*H 7 SG 1450* (கிலோ)<br>*H 7 SG 1.45* (டன்)<br>FG = FG260 · SG = SG500-7<br>எடை: 500–3,000 கிலோ | हीट फर्नेस की बिजली से पहचानी जाती हैं। टैपिंग के बाद हीट नंबर, ग्रेड और वज़न भेजें:<br>*H 7 SG 1450* (किलो)<br>*H 7 SG 1.45* (टन)<br>FG = FG260 · SG = SG500-7<br>वज़न: 500–3,000 किलो | ಹೀಟ್‌ಗಳನ್ನು ಫರ್ನೇಸ್ ವಿದ್ಯುತ್‌ನಿಂದ ಗುರುತಿಸುತ್ತೇವೆ. ಟ್ಯಾಪಿಂಗ್ ಆದಮೇಲೆ ಹೀಟ್ ಸಂಖ್ಯೆ, ಗ್ರೇಡ್, ತೂಕ ಕಳುಹಿಸಿ:<br>*H 7 SG 1450* (ಕೆಜಿ)<br>*H 7 SG 1.45* (ಟನ್)<br>FG = FG260 · SG = SG500-7<br>ತೂಕ: 500–3,000 ಕೆಜಿ | హీట్‌లను ఫర్నేస్ కరెంట్ నుంచి గుర్తిస్తాం. ట్యాపింగ్ తర్వాత హీట్ నంబర్, గ్రేడ్, బరువు పంపండి:<br>*H 7 SG 1450* (కిలో)<br>*H 7 SG 1.45* (టన్నులు)<br>FG = FG260 · SG = SG500-7<br>బరువు: 500–3,000 కిలో |

### `log_invalid`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Check the heat number, FG/SG grade and weight (500–3,000 kg or 0.5–3.0 t). Example: *H 7 SG 1450* | ஹீட் எண், FG/SG கிரேடு, எடை (500–3,000 கிலோ அல்லது 0.5–3.0 டன்) சரிபாருங்கள். உதாரணம்: *H 7 SG 1450* | हीट नंबर, FG/SG ग्रेड और वज़न (500–3,000 किलो या 0.5–3.0 टन) जाँचें। उदाहरण: *H 7 SG 1450* | ಹೀಟ್ ಸಂಖ್ಯೆ, FG/SG ಗ್ರೇಡ್, ತೂಕ (500–3,000 ಕೆಜಿ ಅಥವಾ 0.5–3.0 ಟನ್) ನೋಡಿ. ಉದಾಹರಣೆ: *H 7 SG 1450* | హీట్ నంబర్, FG/SG గ్రేడ్, బరువు (500–3,000 కిలో లేదా 0.5–3.0 టన్నులు) సరిచూడండి. ఉదాహరణ: *H 7 SG 1450* |

### `log_ok`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Heat {heat_no} logged* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>Hold: {hold} min | *ஹீட் {heat_no} பதிவு செய்தோம்* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>ஹோல்டிங்: {hold} நிமி | *हीट {heat_no} दर्ज हुई* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>होल्ड: {hold} मिनट | *ಹೀಟ್ {heat_no} ದಾಖಲಿಸಿದೆವು* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>ಹೋಲ್ಡ್: {hold} ನಿಮಿಷ | *హీట్ {heat_no} నమోదైంది* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>హోల్డ్: {hold} నిమి |

### `log_preview`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Heat {heat_no} matched (preview)* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>Hold: {hold} min<br>Demo preview only: not written to the shared plant log. | *ஹீட் {heat_no} பொருத்தப்பட்டது (முன்னோட்டம்)* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>ஹோல்டிங்: {hold} நிமி<br>டெமோ முன்னோட்டம் மட்டும்: பொது ஆலைப் பதிவேட்டில் சேமிக்கவில்லை. | *हीट {heat_no} मैच हुई (प्रीव्यू)* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>होल्ड: {hold} मिनट<br>सिर्फ़ डेमो प्रीव्यू: साझा प्लांट लॉग में दर्ज नहीं किया गया। | *ಹೀಟ್ {heat_no} ಹೊಂದಿಕೆಯಾಯಿತು (ಮುನ್ನೋಟ)* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>ಹೋಲ್ಡ್: {hold} ನಿಮಿಷ<br>ಡೆಮೊ ಮುನ್ನೋಟ ಮಾತ್ರ: ಹಂಚಿದ ಪ್ಲಾಂಟ್ ಲಾಗ್‌ನಲ್ಲಿ ದಾಖಲಿಸಿಲ್ಲ. | *హీట్ {heat_no} మ్యాచ్ అయింది (ప్రివ్యూ)* · {grade} · {tonnes} t<br>{kwh} kWh · {sec} kWh/t<br>హోల్డ్: {hold} నిమి<br>డెమో ప్రివ్యూ మాత్రమే: షేర్డ్ ప్లాంట్ లాగ్‌లో నమోదు చేయలేదు. |

### `log_failed`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| No detected heat to match yet. Heats are detected from furnace power: check the number and send it again after tapping. | பொருத்த ஹீட் இன்னும் கண்டறியப்படவில்லை. ஹீட்களை ஃபர்னஸ் மின்சாரத்திலிருந்து கண்டறிகிறோம்: எண்ணைப் பார்த்து, டேப்பிங் முடிந்ததும் மீண்டும் அனுப்புங்கள். | मैच करने के लिए अभी कोई हीट नहीं मिली। हीट फर्नेस की बिजली से पहचानी जाती है: नंबर जाँचें और टैपिंग के बाद फिर भेजें। | ಹೊಂದಿಸಲು ಇನ್ನೂ ಹೀಟ್ ಪತ್ತೆಯಾಗಿಲ್ಲ. ಹೀಟ್‌ಗಳನ್ನು ಫರ್ನೇಸ್ ವಿದ್ಯುತ್‌ನಿಂದ ಗುರುತಿಸುತ್ತೇವೆ: ಸಂಖ್ಯೆ ನೋಡಿ, ಟ್ಯಾಪಿಂಗ್ ಆದಮೇಲೆ ಮತ್ತೆ ಕಳುಹಿಸಿ. | మ్యాచ్ చేయడానికి ఇంకా హీట్ గుర్తించలేదు. హీట్‌లను ఫర్నేస్ కరెంట్ నుంచి గుర్తిస్తాం: నంబర్ చూసి, ట్యాపింగ్ తర్వాత మళ్లీ పంపండి. |

### `hold_note`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Hold was over 15 min. Please check the cause (e.g. moulds not ready) before the next heat. | ஹோல்டிங் 15 நிமிடத்துக்கு மேல். அடுத்த ஹீட்டுக்கு முன் காரணத்தைப் பாருங்கள் (உதா: மோல்டுகள் தயாராக இல்லை). | होल्ड 15 मिनट से ज़्यादा था। अगली हीट से पहले कारण जाँचें (जैसे मोल्ड तैयार नहीं थे)। | ಹೋಲ್ಡ್ 15 ನಿಮಿಷ ಮೀರಿದೆ. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಕಾರಣ ಪರಿಶೀಲಿಸಿ (ಉದಾ: ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿಲ್ಲ). | హోల్డ్ 15 నిమిషాలు దాటింది. తర్వాతి హీట్‌కు ముందే కారణం చూడండి (ఉదా: మోల్డ్‌లు సిద్ధంగా లేవు). |

### `plan_tomorrow`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Tomorrow | நாளை | कल | ನಾಳೆ | రేపు |

### `plan_next_day`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Next production day | அடுத்த உற்பத்தி நாள் | अगला प्रोडक्शन दिन | ಮುಂದಿನ ಪ್ರೊಡಕ್ಷನ್ ದಿನ | తదుపరి ప్రొడక్షన్ రోజు |

### `plan_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *{heading} · {day}*<br>Heat starts ({n_heats}): {times}<br>Heats moved out of peak: {moved} | *{heading} · {day}*<br>ஹீட் தொடக்கம் ({n_heats}): {times}<br>பீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: {moved} | *{heading} · {day}*<br>हीट शुरू ({n_heats}): {times}<br>पीक से हटाई गई हीट: {moved} | *{heading} · {day}*<br>ಹೀಟ್ ಆರಂಭ ({n_heats}): {times}<br>ಪೀಕ್‌ನಿಂದ ಸರಿಸಿದ ಹೀಟ್‌ಗಳು: {moved} | *{heading} · {day}*<br>హీట్ ప్రారంభం ({n_heats}): {times}<br>పీక్ నుంచి మార్చిన హీట్‌లు: {moved} |

### `plan_moulds`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Moulds: {initial} heats ready by {first}, then 1 every ~{minutes} min | மோல்டுகள்: {first}-க்குள் {initial} ஹீட்டுக்கு தயார், பிறகு ~{minutes} நிமிடத்துக்கு 1 | मोल्ड: {first} तक {initial} हीट के लिए तैयार, फिर हर ~{minutes} मिनट में 1 | ಮೋಲ್ಡ್: {first}ರೊಳಗೆ {initial} ಹೀಟ್‌ಗೆ ಸಿದ್ಧ, ನಂತರ ಪ್ರತಿ ~{minutes} ನಿಮಿಷಕ್ಕೆ 1 | మోల్డ్‌లు: {first} లోపు {initial} హీట్‌లకు సిద్ధం, తర్వాత ప్రతి ~{minutes} నిమిషాలకు 1 |

### `plan_saving`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Potential saving: {saving}/day | சேமிக்கலாம்: {saving}/நாள் | संभावित बचत: {saving}/दिन | ಉಳಿಸಬಹುದು: {saving}/ದಿನ | ఆదా అవకాశం: {saving}/రోజు |

### `plan_saving_none`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Saving not estimated: the usual start times are not feasible. | சேமிப்பு கணக்கிடவில்லை: வழக்கமான தொடக்க நேரங்கள் சாத்தியமில்லை. | बचत का अनुमान नहीं: सामान्य शुरुआती समय संभव नहीं हैं। | ಉಳಿತಾಯ ಅಂದಾಜಿಸಿಲ್ಲ: ಸಾಮಾನ್ಯ ಆರಂಭ ಸಮಯಗಳು ಸಾಧ್ಯವಿಲ್ಲ. | ఆదా అంచనా వేయలేదు: మామూలు ప్రారంభ సమయాలు సాధ్యం కావు. |

### `plan_custom`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Custom plan sent from the Scheduler | Scheduler-இலிருந்து அனுப்பிய தனி திட்டம் | Scheduler से भेजा गया अलग प्लान | Schedulerನಿಂದ ಕಳುಹಿಸಿದ ಪ್ರತ್ಯೇಕ ಪ್ಲಾನ್ | Scheduler నుంచి పంపిన ప్రత్యేక ప్లాన్ |

### `approve`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Approve | ஒப்புதல் | मंज़ूर | ಒಪ್ಪಿಗೆ | ఆమోదం |

### `change`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Change | மாற்று | बदलें | ಬದಲಿಸಿ | మార్చండి |

### `plan_approved`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Plan for {day} approved. Keep moulds ready for these starts. | {day} திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள். | {day} का प्लान मंज़ूर हुआ। इन समयों के लिए मोल्ड तैयार रखें। | {day} ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆಯಾಗಿದೆ. ಈ ಸಮಯಗಳಿಗೆ ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ. | {day} ప్లాన్ ఆమోదించారు. ఈ సమయాలకు మోల్డ్‌లు సిద్ధంగా ఉంచండి. |

### `plan_stale`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| This plan has expired or changed. Type plan to see and approve the latest one. | இந்தத் திட்டம் காலாவதியானது அல்லது மாறியுள்ளது. புதிய திட்டத்தைப் பார்த்து ஒப்புதல் தர plan அனுப்புங்கள். | यह प्लान पुराना हो गया या बदल गया है। नया प्लान देखकर मंज़ूर करने के लिए plan भेजें। | ಈ ಪ್ಲಾನ್ ಹಳೆಯದಾಗಿದೆ ಅಥವಾ ಬದಲಾಗಿದೆ. ಹೊಸದನ್ನು ನೋಡಿ ಒಪ್ಪಲು plan ಕಳುಹಿಸಿ. | ఈ ప్లాన్ గడువు ముగిసింది లేదా మారింది. తాజా ప్లాన్ చూసి ఆమోదించేందుకు plan పంపండి. |

### `plan_unavailable`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| No feasible plan is ready yet. Open the Scheduler on the dashboard. | இன்னும் செயல்படுத்தக்கூடிய திட்டம் இல்லை. டாஷ்போர்டில் Scheduler திறக்கவும். | अभी चलने लायक प्लान तैयार नहीं है। डैशबोर्ड पर Scheduler खोलें। | ಇನ್ನೂ ಸಾಧ್ಯವಾದ ಪ್ಲಾನ್ ಸಿದ್ಧವಾಗಿಲ್ಲ. ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ. | ఇంకా అమలు చేయగల ప్లాన్ సిద్ధం కాలేదు. డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి. |

### `change_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Open the Scheduler on the dashboard to change the plan. | திட்டத்தை மாற்ற டாஷ்போர்டில் Scheduler திறக்கவும். | प्लान बदलने के लिए डैशबोर्ड पर Scheduler खोलें। | ಪ್ಲಾನ್ ಬದಲಿಸಲು ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲಿ Scheduler ತೆರೆಯಿರಿ. | ప్లాన్ మార్చడానికి డ్యాష్‌బోర్డ్‌లో Scheduler తెరవండి. |

### `bill_head`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Bill so far · {month}* ({days} days)<br>Energy: {kwh} kWh · {energy} | *இதுவரை பில் · {month}* ({days} நாள்)<br>மின்சாரம்: {kwh} kWh · {energy} | *अब तक का बिल · {month}* ({days} दिन)<br>बिजली: {kwh} kWh · {energy} | *ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ · {month}* ({days} ದಿನ)<br>ವಿದ್ಯುತ್: {kwh} kWh · {energy} | *ఇప్పటి వరకు బిల్ · {month}* ({days} రోజులు)<br>కరెంట్: {kwh} kWh · {energy} |

### `bill_peak`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Peak kWh ({peak_pct}): {peak_kwh} | பீக் kWh ({peak_pct}): {peak_kwh} | पीक kWh ({peak_pct}): {peak_kwh} | ಪೀಕ್ kWh ({peak_pct}): {peak_kwh} | పీక్ kWh ({peak_pct}): {peak_kwh} |

### `bill_night`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Night kWh ({night_pct}): {night_kwh} | இரவு kWh ({night_pct}): {night_kwh} | रात kWh ({night_pct}): {night_kwh} | ರಾತ್ರಿ kWh ({night_pct}): {night_kwh} | రాత్రి kWh ({night_pct}): {night_kwh} |

### `bill_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Max demand: {md} kVA · billed on {billable} kVA (floor {floor} kVA)<br>Demand charge: {demand}<br>PF: {pf} · PF penalty: {pf_penalty}<br>*Total: {total}* | அதிகபட்ச டிமாண்ட்: {md} kVA · பில் {billable} kVA-க்கு (குறைந்தபட்சம் {floor} kVA)<br>டிமாண்ட் கட்டணம்: {demand}<br>PF: {pf} · PF அபராதம்: {pf_penalty}<br>*மொத்தம்: {total}* | मैक्स डिमांड: {md} kVA · बिल {billable} kVA पर (न्यूनतम {floor} kVA)<br>डिमांड चार्ज: {demand}<br>PF: {pf} · PF पेनल्टी: {pf_penalty}<br>*कुल: {total}* | ಗರಿಷ್ಠ ಡಿಮಾಂಡ್: {md} kVA · ಬಿಲ್ {billable} kVAಗೆ (ಕನಿಷ್ಠ {floor} kVA)<br>ಡಿಮಾಂಡ್ ಶುಲ್ಕ: {demand}<br>PF: {pf} · PF ದಂಡ: {pf_penalty}<br>*ಒಟ್ಟು: {total}* | గరిష్ఠ డిమాండ్: {md} kVA · బిల్ {billable} kVAకు (కనీసం {floor} kVA)<br>డిమాండ్ చార్జ్: {demand}<br>PF: {pf} · PF జరిమానా: {pf_penalty}<br>*మొత్తం: {total}* |

### `bill_tax_excluded`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Electricity tax: not included | மின்சார வரி: சேர்க்கப்படவில்லை | बिजली टैक्स: शामिल नहीं | ವಿದ್ಯುತ್ ತೆರಿಗೆ: ಸೇರಿಸಿಲ್ಲ | విద్యుత్ పన్ను: చేర్చలేదు |

### `bill_tariff`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Tariff: {tariff} | கட்டண விகிதம்: {tariff} | टैरिफ: {tariff} | ಟ್ಯಾರಿಫ್: {tariff} | టారిఫ్: {tariff} |

### `bill_floor_note`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| MD is below the {floor} kVA billing floor, so lowering demand saves nothing this month. | MD குறைந்தபட்ச {floor} kVA-க்குக் கீழே உள்ளது; இந்த மாதம் டிமாண்டைக் குறைத்தால் பணம் மிச்சமாகாது. | MD न्यूनतम {floor} kVA से नीचे है, इसलिए इस महीने डिमांड घटाने से बचत नहीं होगी। | MD ಕನಿಷ್ಠ {floor} kVAಗಿಂತ ಕಡಿಮೆ ಇದೆ; ಈ ತಿಂಗಳು ಡಿಮಾಂಡ್ ಇಳಿಸಿದರೆ ಉಳಿತಾಯ ಇಲ್ಲ. | MD కనీస {floor} kVA కంటే తక్కువ ఉంది; ఈ నెల డిమాండ్ తగ్గించినా ఆదా ఉండదు. |

### `bill_unavailable`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| The bill summary is not available yet. | பில் விவரம் இன்னும் தயாராகவில்லை. | बिल का सारांश अभी उपलब्ध नहीं है। | ಬಿಲ್ ವಿವರ ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ. | బిల్ వివరాలు ఇంకా అందుబాటులో లేవు. |

### `live_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Live · {time}*<br>Furnace: {state} · {furnace_kw} kW<br>Plant now: {kw} kW<br>Today: {kwh} kWh · {heats} heats | *இப்போது · {time}*<br>ஃபர்னஸ்: {state} · {furnace_kw} kW<br>ஆலை இப்போது: {kw} kW<br>இன்று: {kwh} kWh · {heats} ஹீட்கள் | *अभी · {time}*<br>फर्नेस: {state} · {furnace_kw} kW<br>प्लांट अभी: {kw} kW<br>आज: {kwh} kWh · {heats} हीट | *ಈಗ · {time}*<br>ಫರ್ನೇಸ್: {state} · {furnace_kw} kW<br>ಪ್ಲಾಂಟ್ ಈಗ: {kw} kW<br>ಇಂದು: {kwh} kWh · {heats} ಹೀಟ್ | *ఇప్పుడు · {time}*<br>ఫర్నేస్: {state} · {furnace_kw} kW<br>ప్లాంట్ ఇప్పుడు: {kw} kW<br>ఈరోజు: {kwh} kWh · {heats} హీట్‌లు |

### `state_melt`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Melting | உருகுகிறது | मेल्टिंग | ಕರಗುತ್ತಿದೆ | కరుగుతోంది |

### `state_melt_tail`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Melting (final stage) | உருகுகிறது (கடைசி கட்டம்) | मेल्टिंग (आखिरी चरण) | ಕರಗುತ್ತಿದೆ (ಕೊನೆಯ ಹಂತ) | కరుగుతోంది (చివరి దశ) |

### `state_hold`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Holding | ஹோல்டிங் | होल्डिंग | ಹೋಲ್ಡಿಂಗ್ | హోల్డింగ్ |

### `state_tap`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Tapping | டேப்பிங் | टैपिंग | ಟ್ಯಾಪಿಂಗ್ | ట్యాపింగ్ |

### `state_idle`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Idle | ஐடில் | आइडल | ಐಡಲ್ | ఐడిల్ |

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
| Type brief, actions, plan, bill or status. To log a heat: *H 7 SG 1450* (kg). Type language to switch. | brief, actions, plan, bill அல்லது status அனுப்புங்கள். ஹீட் பதிவு: *H 7 SG 1450* (கிலோ). மொழி மாற்ற language அனுப்புங்கள். | brief, actions, plan, bill या status भेजें। हीट दर्ज करें: *H 7 SG 1450* (किलो)। भाषा बदलने के लिए language भेजें। | brief, actions, plan, bill ಅಥವಾ status ಕಳುಹಿಸಿ. ಹೀಟ್ ದಾಖಲೆ: *H 7 SG 1450* (ಕೆಜಿ). ಭಾಷೆ ಬದಲಿಸಲು language ಕಳುಹಿಸಿ. | brief, actions, plan, bill లేదా status పంపండి. హీట్ నమోదు: *H 7 SG 1450* (కిలో). భాష మార్చడానికి language పంపండి. |

### `optin_confirm`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| UrjaLens messages for {plant} are now on for this number: daily brief, alerts and plan approvals. Reply STOP anytime to stop them. | இந்த எண்ணுக்கு {plant} ஆலையின் UrjaLens செய்திகள் இனி வரும்: தின அறிக்கை, எச்சரிக்கைகள், திட்ட ஒப்புதல். நிறுத்த எப்போது வேண்டுமானாலும் STOP அனுப்புங்கள். | इस नंबर पर अब {plant} के UrjaLens मैसेज आएँगे: रोज़ की रिपोर्ट, अलर्ट और प्लान मंज़ूरी। बंद करने के लिए कभी भी STOP भेजें। | ಈ ನಂಬರ್‌ಗೆ ಇನ್ನು {plant} ನ UrjaLens ಸಂದೇಶಗಳು ಬರುತ್ತವೆ: ದಿನದ ವರದಿ, ಎಚ್ಚರಿಕೆಗಳು, ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆ. ನಿಲ್ಲಿಸಲು ಯಾವಾಗ ಬೇಕಾದರೂ STOP ಕಳುಹಿಸಿ. | ఈ నంబర్‌కు ఇకపై {plant} UrjaLens మెసేజ్‌లు వస్తాయి: రోజు రిపోర్ట్, అలర్ట్‌లు, ప్లాన్ ఆమోదం. ఆపడానికి ఎప్పుడైనా STOP పంపండి. |

### `optout_confirm`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Done. UrjaLens will not send you scheduled messages (daily brief, alerts, plans) any more. You can still message us anytime. Send START to turn them back on. | சரி. UrjaLens இனி உங்களுக்குத் தானாகச் செய்திகள் (தின அறிக்கை, எச்சரிக்கைகள், திட்டம்) அனுப்பாது. நீங்கள் எப்போது வேண்டுமானாலும் செய்தி அனுப்பலாம். மீண்டும் தொடங்க START அனுப்புங்கள். | ठीक है। UrjaLens अब आपको अपने-आप मैसेज (रोज़ की रिपोर्ट, अलर्ट, प्लान) नहीं भेजेगा। आप कभी भी मैसेज कर सकते हैं। फिर से चालू करने के लिए START भेजें। | ಸರಿ. UrjaLens ಇನ್ನು ನಿಮಗೆ ತಾನಾಗಿ ಸಂದೇಶಗಳನ್ನು (ದಿನದ ವರದಿ, ಎಚ್ಚರಿಕೆಗಳು, ಪ್ಲಾನ್) ಕಳುಹಿಸುವುದಿಲ್ಲ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಸಂದೇಶ ಕಳುಹಿಸಬಹುದು. ಮತ್ತೆ ಆರಂಭಿಸಲು START ಕಳುಹಿಸಿ. | సరే. UrjaLens ఇకపై మీకు ఆటోమేటిక్‌గా మెసేజ్‌లు (రోజు రిపోర్ట్, అలర్ట్‌లు, ప్లాన్) పంపదు. మీరు ఎప్పుడైనా మెసేజ్ చేయవచ్చు. మళ్లీ మొదలుపెట్టడానికి START పంపండి. |

### `alert_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Alert*<br>{finding}<br>Potential: {saving}/month | *எச்சரிக்கை*<br>{finding}<br>சேமிக்கலாம்: {saving}/மாதம் | *अलर्ट*<br>{finding}<br>संभावित बचत: {saving}/महीना | *ಎಚ್ಚರಿಕೆ*<br>{finding}<br>ಉಳಿಸಬಹುದು: {saving}/ತಿಂಗಳು | *అలర్ట్*<br>{finding}<br>ఆదా అవకాశం: {saving}/నెల |

### `risk_alert_body`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| *Alert*<br>{finding}<br>Demand-charge risk if repeated: {saving}/month | *எச்சரிக்கை*<br>{finding}<br>மீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்: {saving}/மாதம் | *अलर्ट*<br>{finding}<br>दोबारा हुआ तो डिमांड चार्ज का जोखिम: {saving}/महीना | *ಎಚ್ಚರಿಕೆ*<br>{finding}<br>ಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ: {saving}/ತಿಂಗಳು | *అలర్ట్*<br>{finding}<br>మళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం: {saving}/నెల |

### `hourly`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Current waste: {saving}/hour | இப்போது வீணாவது: {saving}/மணி | अभी की बर्बादी: {saving}/घंटा | ಈಗಿನ ವ್ಯರ್ಥ: {saving}/ಗಂಟೆ | ఇప్పటి వృథా: {saving}/గంట |

### `source_simulated`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Demo · simulated data | டெமோ · சிமுலேஷன் தரவு | डेमो · सिमुलेटेड डेटा | ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ | డెమో · సిమ్యులేటెడ్ డేటా |

### `source_measured`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Measured data | மீட்டர் தரவு | मीटर का डेटा | ಮೀಟರ್ ಡೇಟಾ | మీటర్ డేటా |

### `source_modelled`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Model estimate | மாடல் கணிப்பு | मॉडल का अनुमान | ಮಾಡೆಲ್ ಅಂದಾಜು | మోడల్ అంచనా |

### `source_assumption`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Assumption | அனுமானம் | धारणा | ಊಹೆ | ఊహ |

### `finding.compressor_night`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Compressor on without production: {kw} kW for {hours} h. Switch off when safe. | உற்பத்தி இல்லாமல் கம்ப்ரசர் ஓடுகிறது: {kw} kW, {hours} மணி. பாதுகாப்பாக இருந்தால் ஆஃப் செய்யுங்கள். | प्रोडक्शन बंद, कंप्रेसर चालू: {kw} kW, {hours} घंटे। सुरक्षित हो तो बंद करें। | ಪ್ರೊಡಕ್ಷನ್ ಇಲ್ಲದೆ ಕಂಪ್ರೆಸರ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಆಫ್ ಮಾಡಿ. | ప్రొడక్షన్ లేకుండా కంప్రెసర్ ఆన్: {kw} kW, {hours} గంటలు. సురక్షితమైతే ఆఫ్ చేయండి. |

### `finding.cooling_night`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Cooling ran {hours_after_last_heat} h after the last heat. Ask maintenance to check the after-run interlock against the furnace maker's coil-cooling requirement. | கடைசி ஹீட்டுக்குப் பிறகு கூலிங் {hours_after_last_heat} மணி ஓடியது. ஆஃப்டர்-ரன் இன்டர்லாக்கை ஃபர்னஸ் தயாரிப்பாளரின் காயில் கூலிங் தேவையுடன் ஒப்பிட்டுப் பார்க்கப் பராமரிப்புக் குழுவிடம் சொல்லுங்கள். | आखिरी हीट के बाद कूलिंग {hours_after_last_heat} घंटे चली। मेंटेनेंस से कहें कि आफ्टर-रन इंटरलॉक को फर्नेस निर्माता की कॉइल-कूलिंग ज़रूरत से मिलाकर जाँचें। | ಕೊನೆಯ ಹೀಟ್ ನಂತರ ಕೂಲಿಂಗ್ {hours_after_last_heat} ಗಂಟೆ ಓಡಿದೆ. ಆಫ್ಟರ್-ರನ್ ಇಂಟರ್‌ಲಾಕ್ ಅನ್ನು ಫರ್ನೇಸ್ ತಯಾರಕರ ಕಾಯಿಲ್ ಕೂಲಿಂಗ್ ಅಗತ್ಯದೊಂದಿಗೆ ಹೋಲಿಸಿ ನೋಡಲು ಮೈಂಟೆನನ್ಸ್‌ಗೆ ಹೇಳಿ. | చివరి హీట్ తర్వాత కూలింగ్ {hours_after_last_heat} గంటలు నడిచింది. ఆఫ్టర్-రన్ ఇంటర్‌లాక్‌ను ఫర్నేస్ తయారీదారు కాయిల్ కూలింగ్ అవసరంతో సరిపోల్చి చూడమని మెయింటెనెన్స్‌కు చెప్పండి. |

### `finding.lighting_night`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Lights on outside shift: {kw} kW for {hours} h. Switch off unused lights; keep safety lights on. | ஷிஃப்ட் முடிந்தும் விளக்குகள் எரிகின்றன: {kw} kW, {hours} மணி. தேவையற்றதை அணையுங்கள்; பாதுகாப்பு விளக்குகள் இருக்கட்டும். | शिफ्ट के बाद भी लाइटें चालू: {kw} kW, {hours} घंटे। बेकार लाइटें बंद करें; सुरक्षा लाइटें चालू रखें। | ಶಿಫ್ಟ್ ನಂತರವೂ ಲೈಟ್ ಆನ್: {kw} kW, {hours} ಗಂಟೆ. ಬಳಸದ ಲೈಟ್ ಆಫ್ ಮಾಡಿ; ಸುರಕ್ಷತಾ ಲೈಟ್ ಇರಲಿ. | షిఫ్ట్ తర్వాత లైట్లు ఆన్: {kw} kW, {hours} గంటలు. వాడని లైట్లు ఆపండి; సేఫ్టీ లైట్లు ఉంచండి. |

### `finding.compressor_leaks`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Air leaks: about {leak_pct}% of compressor power (electrical proxy, no airflow measured), ~{kw} kW during shift hours. Fix leaks and close unused air lines. | காற்றுக் கசிவு: கம்ப்ரசர் மின்சாரத்தில் சுமார் {leak_pct}% (மின் அளவிலிருந்து மதிப்பீடு, காற்றோட்டம் அளக்கவில்லை), ஷிஃப்ட் நேரத்தில் ~{kw} kW. கசிவுகளைச் சரிசெய்து, பயன்படுத்தாத ஏர் லைன்களை மூடுங்கள். | हवा का लीकेज: कंप्रेसर की बिजली का करीब {leak_pct}% (बिजली से अनुमान, हवा का फ्लो नहीं मापा), शिफ्ट में ~{kw} kW। लीक ठीक करें और बेकार एयर लाइनें बंद करें। | ಗಾಳಿ ಲೀಕ್: ಕಂಪ್ರೆಸರ್ ವಿದ್ಯುತ್‌ನ ಸುಮಾರು {leak_pct}% (ವಿದ್ಯುತ್ ಆಧಾರಿತ ಅಂದಾಜು, ಗಾಳಿಯ ಹರಿವು ಅಳೆದಿಲ್ಲ), ಶಿಫ್ಟ್ ವೇಳೆ ~{kw} kW. ಲೀಕ್ ಸರಿಪಡಿಸಿ, ಬಳಸದ ಏರ್ ಲೈನ್ ಮುಚ್ಚಿ. | గాలి లీక్: కంప్రెసర్ కరెంట్‌లో సుమారు {leak_pct}% (కరెంట్ ఆధారిత అంచనా, గాలి ప్రవాహం కొలవలేదు), షిఫ్ట్‌లో ~{kw} kW. లీకులు సరిచేసి, వాడని ఎయిర్ లైన్లు మూసేయండి. |

### `finding.furnace_holding`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Hold reached {max_hold_min} min; target {target_hold_min}. Please check the cause (e.g. moulds not ready) before the next heat. | ஹோல்டிங் {max_hold_min} நிமி; இலக்கு {target_hold_min}. அடுத்த ஹீட்டுக்கு முன் காரணத்தைப் பாருங்கள் (உதா: மோல்டுகள் தயாராக இல்லை). | होल्ड {max_hold_min} मिनट; लक्ष्य {target_hold_min}। अगली हीट से पहले कारण जाँचें (जैसे मोल्ड तैयार नहीं थे)। | ಹೋಲ್ಡ್ {max_hold_min} ನಿಮಿಷ; ಗುರಿ {target_hold_min}. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಕಾರಣ ಪರಿಶೀಲಿಸಿ (ಉದಾ: ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿಲ್ಲ). | హోల్డ్ {max_hold_min} నిమి; లక్ష్యం {target_hold_min}. తర్వాతి హీట్‌కు ముందే కారణం చూడండి (ఉదా: మోల్డ్‌లు సిద్ధంగా లేవు). |

### `finding.peak_melting`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Move {heats_to_move} heats to {move_to}. Follow the mould-ready plan. | {heats_to_move} ஹீட்களை {move_to} நேரத்துக்கு மாற்றுங்கள். மோல்டுகள் தயாராகும் திட்டத்தைப் பின்பற்றுங்கள். | {heats_to_move} हीट {move_to} पर ले जाएँ। मोल्ड तैयार होने के प्लान के अनुसार चलें। | {heats_to_move} ಹೀಟ್‌ಗಳನ್ನು {move_to}ಕ್ಕೆ ಸರಿಸಿ. ಮೋಲ್ಡ್ ಸಿದ್ಧತೆಯ ಪ್ಲಾನ್ ಪಾಲಿಸಿ. | {heats_to_move} హీట్‌లను {move_to}కి మార్చండి. మోల్డ్‌లు సిద్ధమయ్యే ప్లాన్ పాటించండి. |

### `finding.apfc_stage`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| PF fell to {min_pf}. No PF charge on a TN HT bill until it is below 0.90, but it raises kVA and losses. Check the APFC stages. | PF {min_pf} ஆகக் குறைந்தது. TN HT பில்லில் 0.90-க்குக் கீழே போகும் வரை PF கட்டணம் இல்லை; ஆனால் kVA-வும் இழப்பும் கூடும். APFC ஸ்டேஜ்களைப் பாருங்கள். | PF {min_pf} तक गिरा। TN HT बिल में 0.90 से नीचे जाने तक PF चार्ज नहीं, पर kVA और लॉस बढ़ते हैं। APFC स्टेज जाँचें। | PF {min_pf}ಕ್ಕೆ ಇಳಿದಿದೆ. TN HT ಬಿಲ್‌ನಲ್ಲಿ 0.90ಕ್ಕಿಂತ ಕೆಳಗೆ ಹೋಗುವವರೆಗೆ PF ಶುಲ್ಕ ಇಲ್ಲ, ಆದರೆ kVA ಮತ್ತು ನಷ್ಟ ಹೆಚ್ಚುತ್ತದೆ. APFC ಸ್ಟೇಜ್ ನೋಡಿ. | PF {min_pf}కి తగ్గింది. TN HT బిల్‌లో 0.90 కంటే తగ్గే వరకు PF చార్జ్ లేదు, కానీ kVA, నష్టాలు పెరుగుతాయి. APFC స్టేజ్‌లు చూడండి. |

### `finding.coincident_starts`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| 15-min demand: {max_kva} kVA. Stagger sand-plant and furnace starts. | 15 நிமிட டிமாண்ட்: {max_kva} kVA. சாண்ட் பிளான்ட்டையும் ஃபர்னஸையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள். | 15 मिनट की डिमांड: {max_kva} kVA। सैंड प्लांट और फर्नेस अलग-अलग समय पर शुरू करें। | 15 ನಿಮಿಷದ ಡಿಮಾಂಡ್: {max_kva} kVA. ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್, ಫರ್ನೇಸನ್ನು ಅಂತರವಿಟ್ಟು ಆರಂಭಿಸಿ. | 15 నిమిషాల డిమాండ్: {max_kva} kVA. శాండ్ ప్లాంట్, ఫర్నేస్‌ను కొంత గ్యాప్‌తో మొదలుపెట్టండి. |

### `finding.profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| {channel} above usual power: {kw} kW extra for {hours} h. Check the load and meter. | {channel} கரண்ட் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | {channel} की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | {channel} ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | {channel} కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `channel_gen.sand_plant`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Sand plant | சாண்ட் பிளான்ட்டின் | सैंड प्लांट | ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್‌ನ | శాండ్ ప్లాంట్ |

### `channel_gen.fettling`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Fettling | ஃபெட்லிங்கின் | फेटलिंग | ಫೆಟ್ಲಿಂಗ್‌ನ | ఫెట్లింగ్ |

### `channel_gen.lighting`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Lighting | விளக்குகளின் | लाइटों | ಲೈಟ್‌ಗಳ | లైట్ల |

### `channel_gen.office`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Office | அலுவலகத்தின் | ऑफिस | ಆಫೀಸ್‌ನ | ఆఫీస్ |

### `finding.sand_plant_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Sand plant above usual power: {kw} kW extra for {hours} h. Check the load and meter. | சாண்ட் பிளான்ட்டின் கரண்ட் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | सैंड प्लांट की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್‌ನ ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | శాండ్ ప్లాంట్ కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `finding.fettling_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Fettling above usual power: {kw} kW extra for {hours} h. Check the load and meter. | ஃபெட்லிங்கின் கரண்ட் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | फेटलिंग की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಫೆಟ್ಲಿಂಗ್‌ನ ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | ఫెట్లింగ్ కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `finding.lighting_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Lighting above usual power: {kw} kW extra for {hours} h. Check the load and meter. | விளக்குகளின் கரண்ட் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | लाइटों की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಲೈಟ್‌ಗಳ ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | లైట్ల కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

### `finding.office_profile`

| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |
| --- | --- | --- | --- | --- |
| Office above usual power: {kw} kW extra for {hours} h. Check the load and meter. | அலுவலகத்தின் கரண்ட் வழக்கத்தைவிட அதிகம்: கூடுதலாக {kw} kW, {hours} மணி. லோடு, மீட்டர் பாருங்கள். | ऑफिस की बिजली सामान्य से ज़्यादा: {kw} kW अतिरिक्त, {hours} घंटे। लोड और मीटर जाँचें। | ಆಫೀಸ್‌ನ ವಿದ್ಯುತ್ ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚು: ಹೆಚ್ಚುವರಿ {kw} kW, {hours} ಗಂಟೆ. ಲೋಡ್, ಮೀಟರ್ ನೋಡಿ. | ఆఫీస్ కరెంట్ మామూలు కంటే ఎక్కువ: అదనంగా {kw} kW, {hours} గంటలు. లోడ్, మీటర్ చూడండి. |

## Rendered sample conversations

Fixture data is simulated and labelled in the messages. Plan savings are modelled. The clock is Saturday 28 Nov 2026, 17:49, so the Scheduler's 10-heat plan is for Monday 30 Nov (Sunday closed). Button IDs appear in the supervisor inputs to make each flow reproducible.

### English

```text
Supervisor: hi

UrjaLens:
Hello! *Sri Murugan Castings* · UrjaLens here. Let's save energy today.

UrjaLens messages for Sri Murugan Castings are now on for this number: daily brief, alerts and plan approvals. Reply STOP anytime to stop them.

UrjaLens:
What would you like to check?
[Menu] → Daily brief | Today's actions | Log a heat | Next day plan | Bill so far | Live status | Language

Supervisor: [brief]

UrjaLens:
*Daily brief*
Last production day · Fri 27 Nov
Furnace: 612 kWh/t liquid (grade targets FG 600, SG 625)
Plant: 1,367 kWh/t good · Baseline: 1,510 kWh/t
Wasted: ₹4,270
Savings estimated on demo data (M&V), 26 usable days: ₹1,23,456
Demo · simulated data

UrjaLens:
*Alerts now*
*1. 15-min demand: 1,821.3 kVA. Stagger sand-plant and furnace starts.*
Demand-charge risk if repeated: ₹67,000/month
[Noted] [Assign]

UrjaLens:
*2. Compressor on without production: 40 kW for 8 h. Switch off when safe.*
Potential: ₹12,345/month
[Done] [Assign] [Later]

UrjaLens:
*3. Hold reached 32 min; target 7. Please check the cause (e.g. moulds not ready) before the next heat.*
Potential: ₹7,000/month
[Done] [Assign] [Later]

Supervisor: [noted:max_demand:coincident_starts:2026-11-02]

UrjaLens:
Noted, thank you. Avoid starting the furnace and sand plant together.
[Menu]

Supervisor: H 7 SG 1450

UrjaLens:
*Heat 7 logged* · SG500-7 · 1.45 t
906 kWh · 625 kWh/t
Hold: 18 min
Hold was over 15 min. Please check the cause (e.g. moulds not ready) before the next heat.
Demo · simulated data
[Log a heat] [Menu]

Supervisor: [plan:p23417ed0231d5d7]

UrjaLens:
*Next production day · Mon 30 Nov*
Heat starts (10): 07:30 08:30 09:30 10:30 11:30 12:30 13:30 14:30 15:30 16:30
Heats moved out of peak: 3
Moulds: 4 heats ready by 07:30, then 1 every ~80 min
Potential saving: ₹5,180/day
Custom plan sent from the Scheduler
Model estimate
[Approve] [Change]

Supervisor: [approve:p23417ed0231d5d7]

UrjaLens:
Plan for Mon 30 Nov approved. Keep moulds ready for these starts.
[Menu]

Supervisor: [bill]

UrjaLens:
*Bill so far · Nov 2026* (28 days)
Energy: 3,98,400 kWh · ₹29,88,000
Peak kWh (+25%): 88,000
Night kWh (-5%): 90,000
Max demand: 1,821 kVA · billed on 1,821 kVA (floor 1,710 kVA)
Demand charge: ₹11,07,350
PF: 0.95 · PF penalty: ₹0
*Total: ₹40,95,350*
Electricity tax: not included
Tariff: TN HT-I A (FY2025-26)
Demo · simulated data
[Menu]

Supervisor: STOP

UrjaLens:
Done. UrjaLens will not send you scheduled messages (daily brief, alerts, plans) any more. You can still message us anytime. Send START to turn them back on.
```

### Tamil

```text
Supervisor: வணக்கம்

UrjaLens:
வணக்கம்! *Sri Murugan Castings* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம்.

இந்த எண்ணுக்கு Sri Murugan Castings ஆலையின் UrjaLens செய்திகள் இனி வரும்: தின அறிக்கை, எச்சரிக்கைகள், திட்ட ஒப்புதல். நிறுத்த எப்போது வேண்டுமானாலும் STOP அனுப்புங்கள்.

UrjaLens:
எதைப் பார்க்கலாம்?
[மெனு] → தின அறிக்கை | இன்றைய வேலை | ஹீட் பதிவு | அடுத்த நாள் திட்டம் | இதுவரை பில் | இப்போதைய நிலை | மொழி

Supervisor: [brief]

UrjaLens:
*தின அறிக்கை*
கடைசி உற்பத்தி நாள் · வெள்ளி 27 நவம்பர்
ஃபர்னஸ்: 612 kWh/t உருகிய உலோகம் (கிரேடு இலக்குகள் FG 600, SG 625)
ஆலை: 1,367 kWh/t நல்ல காஸ்டிங் · பழைய அளவு: 1,510 kWh/t
வீணான தொகை: ₹4,270
டெமோ தரவில் கணித்த சேமிப்பு (M&V), பயன்படுத்தக்கூடிய 26 நாள்: ₹1,23,456
டெமோ · சிமுலேஷன் தரவு

UrjaLens:
*இப்போதைய எச்சரிக்கைகள்*
*1. 15 நிமிட டிமாண்ட்: 1,821.3 kVA. சாண்ட் பிளான்ட்டையும் ஃபர்னஸையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள்.*
மீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்: ₹67,000/மாதம்
[கவனித்தேன்] [ஒப்படை]

UrjaLens:
*2. உற்பத்தி இல்லாமல் கம்ப்ரசர் ஓடுகிறது: 40 kW, 8 மணி. பாதுகாப்பாக இருந்தால் ஆஃப் செய்யுங்கள்.*
சேமிக்கலாம்: ₹12,345/மாதம்
[முடிந்தது] [ஒப்படை] [பிறகு]

UrjaLens:
*3. ஹோல்டிங் 32 நிமி; இலக்கு 7. அடுத்த ஹீட்டுக்கு முன் காரணத்தைப் பாருங்கள் (உதா: மோல்டுகள் தயாராக இல்லை).*
சேமிக்கலாம்: ₹7,000/மாதம்
[முடிந்தது] [ஒப்படை] [பிறகு]

Supervisor: [noted:max_demand:coincident_starts:2026-11-02]

UrjaLens:
சரி, கவனித்தோம். நன்றி. ஃபர்னஸையும் சாண்ட் பிளான்ட்டையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள்.
[மெனு]

Supervisor: H 7 SG 1450

UrjaLens:
*ஹீட் 7 பதிவு செய்தோம்* · SG500-7 · 1.45 t
906 kWh · 625 kWh/t
ஹோல்டிங்: 18 நிமி
ஹோல்டிங் 15 நிமிடத்துக்கு மேல். அடுத்த ஹீட்டுக்கு முன் காரணத்தைப் பாருங்கள் (உதா: மோல்டுகள் தயாராக இல்லை).
டெமோ · சிமுலேஷன் தரவு
[ஹீட் பதிவு] [மெனு]

Supervisor: [plan:p23417ed0231d5d7]

UrjaLens:
*அடுத்த உற்பத்தி நாள் · திங்கள் 30 நவம்பர்*
ஹீட் தொடக்கம் (10): 07:30 08:30 09:30 10:30 11:30 12:30 13:30 14:30 15:30 16:30
பீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: 3
மோல்டுகள்: 07:30-க்குள் 4 ஹீட்டுக்கு தயார், பிறகு ~80 நிமிடத்துக்கு 1
சேமிக்கலாம்: ₹5,180/நாள்
Scheduler-இலிருந்து அனுப்பிய தனி திட்டம்
மாடல் கணிப்பு
[ஒப்புதல்] [மாற்று]

Supervisor: [approve:p23417ed0231d5d7]

UrjaLens:
திங்கள் 30 நவம்பர் திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள்.
[மெனு]

Supervisor: [bill]

UrjaLens:
*இதுவரை பில் · நவம்பர் 2026* (28 நாள்)
மின்சாரம்: 3,98,400 kWh · ₹29,88,000
பீக் kWh (+25%): 88,000
இரவு kWh (-5%): 90,000
அதிகபட்ச டிமாண்ட்: 1,821 kVA · பில் 1,821 kVA-க்கு (குறைந்தபட்சம் 1,710 kVA)
டிமாண்ட் கட்டணம்: ₹11,07,350
PF: 0.95 · PF அபராதம்: ₹0
*மொத்தம்: ₹40,95,350*
மின்சார வரி: சேர்க்கப்படவில்லை
கட்டண விகிதம்: TN HT-I A (FY2025-26)
டெமோ · சிமுலேஷன் தரவு
[மெனு]

Supervisor: STOP

UrjaLens:
சரி. UrjaLens இனி உங்களுக்குத் தானாகச் செய்திகள் (தின அறிக்கை, எச்சரிக்கைகள், திட்டம்) அனுப்பாது. நீங்கள் எப்போது வேண்டுமானாலும் செய்தி அனுப்பலாம். மீண்டும் தொடங்க START அனுப்புங்கள்.
```

### Hindi

```text
Supervisor: नमस्ते

UrjaLens:
नमस्ते! *Sri Murugan Castings* · UrjaLens. आइए, आज बिजली बचाएँ।

इस नंबर पर अब Sri Murugan Castings के UrjaLens मैसेज आएँगे: रोज़ की रिपोर्ट, अलर्ट और प्लान मंज़ूरी। बंद करने के लिए कभी भी STOP भेजें।

UrjaLens:
क्या देखना है?
[मेन्यू] → रोज़ की रिपोर्ट | आज के काम | हीट दर्ज करें | अगले दिन का प्लान | अब तक का बिल | अभी की स्थिति | भाषा

Supervisor: [brief]

UrjaLens:
*रोज़ की रिपोर्ट*
पिछला प्रोडक्शन दिन · शुक्र 27 नवंबर
फर्नेस: 612 kWh/t लिक्विड मेटल (ग्रेड लक्ष्य FG 600, SG 625)
प्लांट: 1,367 kWh/t अच्छी कास्टिंग · बेसलाइन: 1,510 kWh/t
बर्बादी: ₹4,270
डेमो डेटा पर अनुमानित बचत (M&V), 26 उपयोगी दिन: ₹1,23,456
डेमो · सिमुलेटेड डेटा

UrjaLens:
*अभी के अलर्ट*
*1. 15 मिनट की डिमांड: 1,821.3 kVA। सैंड प्लांट और फर्नेस अलग-अलग समय पर शुरू करें।*
दोबारा हुआ तो डिमांड चार्ज का जोखिम: ₹67,000/महीना
[नोट किया] [सौंपें]

UrjaLens:
*2. प्रोडक्शन बंद, कंप्रेसर चालू: 40 kW, 8 घंटे। सुरक्षित हो तो बंद करें।*
संभावित बचत: ₹12,345/महीना
[हो गया] [सौंपें] [बाद में]

UrjaLens:
*3. होल्ड 32 मिनट; लक्ष्य 7। अगली हीट से पहले कारण जाँचें (जैसे मोल्ड तैयार नहीं थे)।*
संभावित बचत: ₹7,000/महीना
[हो गया] [सौंपें] [बाद में]

Supervisor: [noted:max_demand:coincident_starts:2026-11-02]

UrjaLens:
ठीक है, नोट किया। धन्यवाद। फर्नेस और सैंड प्लांट एक साथ शुरू न करें।
[मेन्यू]

Supervisor: H 7 SG 1450

UrjaLens:
*हीट 7 दर्ज हुई* · SG500-7 · 1.45 t
906 kWh · 625 kWh/t
होल्ड: 18 मिनट
होल्ड 15 मिनट से ज़्यादा था। अगली हीट से पहले कारण जाँचें (जैसे मोल्ड तैयार नहीं थे)।
डेमो · सिमुलेटेड डेटा
[हीट दर्ज करें] [मेन्यू]

Supervisor: [plan:p23417ed0231d5d7]

UrjaLens:
*अगला प्रोडक्शन दिन · सोम 30 नवंबर*
हीट शुरू (10): 07:30 08:30 09:30 10:30 11:30 12:30 13:30 14:30 15:30 16:30
पीक से हटाई गई हीट: 3
मोल्ड: 07:30 तक 4 हीट के लिए तैयार, फिर हर ~80 मिनट में 1
संभावित बचत: ₹5,180/दिन
Scheduler से भेजा गया अलग प्लान
मॉडल का अनुमान
[मंज़ूर] [बदलें]

Supervisor: [approve:p23417ed0231d5d7]

UrjaLens:
सोम 30 नवंबर का प्लान मंज़ूर हुआ। इन समयों के लिए मोल्ड तैयार रखें।
[मेन्यू]

Supervisor: [bill]

UrjaLens:
*अब तक का बिल · नवंबर 2026* (28 दिन)
बिजली: 3,98,400 kWh · ₹29,88,000
पीक kWh (+25%): 88,000
रात kWh (-5%): 90,000
मैक्स डिमांड: 1,821 kVA · बिल 1,821 kVA पर (न्यूनतम 1,710 kVA)
डिमांड चार्ज: ₹11,07,350
PF: 0.95 · PF पेनल्टी: ₹0
*कुल: ₹40,95,350*
बिजली टैक्स: शामिल नहीं
टैरिफ: TN HT-I A (FY2025-26)
डेमो · सिमुलेटेड डेटा
[मेन्यू]

Supervisor: STOP

UrjaLens:
ठीक है। UrjaLens अब आपको अपने-आप मैसेज (रोज़ की रिपोर्ट, अलर्ट, प्लान) नहीं भेजेगा। आप कभी भी मैसेज कर सकते हैं। फिर से चालू करने के लिए START भेजें।
```

### Kannada

```text
Supervisor: ನಮಸ್ಕಾರ

UrjaLens:
ನಮಸ್ಕಾರ! *Sri Murugan Castings* · UrjaLens. ಇಂದು ವಿದ್ಯುತ್ ಉಳಿಸೋಣ.

ಈ ನಂಬರ್‌ಗೆ ಇನ್ನು Sri Murugan Castings ನ UrjaLens ಸಂದೇಶಗಳು ಬರುತ್ತವೆ: ದಿನದ ವರದಿ, ಎಚ್ಚರಿಕೆಗಳು, ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆ. ನಿಲ್ಲಿಸಲು ಯಾವಾಗ ಬೇಕಾದರೂ STOP ಕಳುಹಿಸಿ.

UrjaLens:
ಏನು ನೋಡೋಣ?
[ಮೆನು] → ದಿನದ ವರದಿ | ಇಂದಿನ ಕೆಲಸ | ಹೀಟ್ ದಾಖಲಿಸಿ | ಮುಂದಿನ ದಿನದ ಪ್ಲಾನ್ | ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ | ಈಗಿನ ಸ್ಥಿತಿ | ಭಾಷೆ

Supervisor: [brief]

UrjaLens:
*ದಿನದ ವರದಿ*
ಕೊನೆಯ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · ಶುಕ್ರ 27 ನವೆಂಬರ್
ಫರ್ನೇಸ್: 612 kWh/t ಕರಗಿದ ಲೋಹ (ಗ್ರೇಡ್ ಗುರಿ FG 600, SG 625)
ಪ್ಲಾಂಟ್: 1,367 kWh/t ಉತ್ತಮ ಕಾಸ್ಟಿಂಗ್ · ಹಿಂದಿನ ಮಟ್ಟ: 1,510 kWh/t
ವ್ಯರ್ಥ: ₹4,270
ಡೆಮೊ ಡೇಟಾದಲ್ಲಿ ಅಂದಾಜಿಸಿದ ಉಳಿತಾಯ (M&V), ಬಳಸಬಹುದಾದ 26 ದಿನ: ₹1,23,456
ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ

UrjaLens:
*ಈಗಿನ ಎಚ್ಚರಿಕೆಗಳು*
*1. 15 ನಿಮಿಷದ ಡಿಮಾಂಡ್: 1,821.3 kVA. ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್, ಫರ್ನೇಸನ್ನು ಅಂತರವಿಟ್ಟು ಆರಂಭಿಸಿ.*
ಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ: ₹67,000/ತಿಂಗಳು
[ಗಮನಿಸಿದೆ] [ವಹಿಸಿ]

UrjaLens:
*2. ಪ್ರೊಡಕ್ಷನ್ ಇಲ್ಲದೆ ಕಂಪ್ರೆಸರ್ ಆನ್: 40 kW, 8 ಗಂಟೆ. ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಆಫ್ ಮಾಡಿ.*
ಉಳಿಸಬಹುದು: ₹12,345/ತಿಂಗಳು
[ಆಯಿತು] [ವಹಿಸಿ] [ನಂತರ]

UrjaLens:
*3. ಹೋಲ್ಡ್ 32 ನಿಮಿಷ; ಗುರಿ 7. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಕಾರಣ ಪರಿಶೀಲಿಸಿ (ಉದಾ: ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿಲ್ಲ).*
ಉಳಿಸಬಹುದು: ₹7,000/ತಿಂಗಳು
[ಆಯಿತು] [ವಹಿಸಿ] [ನಂತರ]

Supervisor: [noted:max_demand:coincident_starts:2026-11-02]

UrjaLens:
ಸರಿ, ಗಮನಿಸಿದ್ದೇವೆ. ಧನ್ಯವಾದ. ಫರ್ನೇಸ್ ಮತ್ತು ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್ ಒಟ್ಟಿಗೆ ಆರಂಭಿಸಬೇಡಿ.
[ಮೆನು]

Supervisor: H 7 SG 1450

UrjaLens:
*ಹೀಟ್ 7 ದಾಖಲಿಸಿದೆವು* · SG500-7 · 1.45 t
906 kWh · 625 kWh/t
ಹೋಲ್ಡ್: 18 ನಿಮಿಷ
ಹೋಲ್ಡ್ 15 ನಿಮಿಷ ಮೀರಿದೆ. ಮುಂದಿನ ಹೀಟ್‌ಗೆ ಮೊದಲು ಕಾರಣ ಪರಿಶೀಲಿಸಿ (ಉದಾ: ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿಲ್ಲ).
ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ
[ಹೀಟ್ ದಾಖಲಿಸಿ] [ಮೆನು]

Supervisor: [plan:p23417ed0231d5d7]

UrjaLens:
*ಮುಂದಿನ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · ಸೋಮ 30 ನವೆಂಬರ್*
ಹೀಟ್ ಆರಂಭ (10): 07:30 08:30 09:30 10:30 11:30 12:30 13:30 14:30 15:30 16:30
ಪೀಕ್‌ನಿಂದ ಸರಿಸಿದ ಹೀಟ್‌ಗಳು: 3
ಮೋಲ್ಡ್: 07:30ರೊಳಗೆ 4 ಹೀಟ್‌ಗೆ ಸಿದ್ಧ, ನಂತರ ಪ್ರತಿ ~80 ನಿಮಿಷಕ್ಕೆ 1
ಉಳಿಸಬಹುದು: ₹5,180/ದಿನ
Schedulerನಿಂದ ಕಳುಹಿಸಿದ ಪ್ರತ್ಯೇಕ ಪ್ಲಾನ್
ಮಾಡೆಲ್ ಅಂದಾಜು
[ಒಪ್ಪಿಗೆ] [ಬದಲಿಸಿ]

Supervisor: [approve:p23417ed0231d5d7]

UrjaLens:
ಸೋಮ 30 ನವೆಂಬರ್ ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆಯಾಗಿದೆ. ಈ ಸಮಯಗಳಿಗೆ ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ.
[ಮೆನು]

Supervisor: [bill]

UrjaLens:
*ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ · ನವೆಂಬರ್ 2026* (28 ದಿನ)
ವಿದ್ಯುತ್: 3,98,400 kWh · ₹29,88,000
ಪೀಕ್ kWh (+25%): 88,000
ರಾತ್ರಿ kWh (-5%): 90,000
ಗರಿಷ್ಠ ಡಿಮಾಂಡ್: 1,821 kVA · ಬಿಲ್ 1,821 kVAಗೆ (ಕನಿಷ್ಠ 1,710 kVA)
ಡಿಮಾಂಡ್ ಶುಲ್ಕ: ₹11,07,350
PF: 0.95 · PF ದಂಡ: ₹0
*ಒಟ್ಟು: ₹40,95,350*
ವಿದ್ಯುತ್ ತೆರಿಗೆ: ಸೇರಿಸಿಲ್ಲ
ಟ್ಯಾರಿಫ್: TN HT-I A (FY2025-26)
ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ
[ಮೆನು]

Supervisor: STOP

UrjaLens:
ಸರಿ. UrjaLens ಇನ್ನು ನಿಮಗೆ ತಾನಾಗಿ ಸಂದೇಶಗಳನ್ನು (ದಿನದ ವರದಿ, ಎಚ್ಚರಿಕೆಗಳು, ಪ್ಲಾನ್) ಕಳುಹಿಸುವುದಿಲ್ಲ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಸಂದೇಶ ಕಳುಹಿಸಬಹುದು. ಮತ್ತೆ ಆರಂಭಿಸಲು START ಕಳುಹಿಸಿ.
```

### Telugu

```text
Supervisor: నమస్కారం

UrjaLens:
నమస్కారం! *Sri Murugan Castings* · UrjaLens. ఈరోజు కరెంట్ ఆదా చేద్దాం.

ఈ నంబర్‌కు ఇకపై Sri Murugan Castings UrjaLens మెసేజ్‌లు వస్తాయి: రోజు రిపోర్ట్, అలర్ట్‌లు, ప్లాన్ ఆమోదం. ఆపడానికి ఎప్పుడైనా STOP పంపండి.

UrjaLens:
ఏం చూడాలి?
[మెనూ] → రోజు రిపోర్ట్ | ఈరోజు పనులు | హీట్ నమోదు | తదుపరి రోజు ప్లాన్ | ఇప్పటి వరకు బిల్ | ఇప్పటి స్థితి | భాష

Supervisor: [brief]

UrjaLens:
*రోజు రిపోర్ట్*
చివరి ప్రొడక్షన్ రోజు · శుక్ర 27 నవంబర్
ఫర్నేస్: 612 kWh/t కరిగిన లోహం (గ్రేడ్ లక్ష్యాలు FG 600, SG 625)
ప్లాంట్: 1,367 kWh/t మంచి కాస్టింగ్ · బేస్‌లైన్: 1,510 kWh/t
వృథా: ₹4,270
డెమో డేటాపై అంచనా వేసిన ఆదా (M&V), ఉపయోగపడే 26 రోజులు: ₹1,23,456
డెమో · సిమ్యులేటెడ్ డేటా

UrjaLens:
*ఇప్పటి అలర్ట్‌లు*
*1. 15 నిమిషాల డిమాండ్: 1,821.3 kVA. శాండ్ ప్లాంట్, ఫర్నేస్‌ను కొంత గ్యాప్‌తో మొదలుపెట్టండి.*
మళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం: ₹67,000/నెల
[గమనించాను] [అప్పగించండి]

UrjaLens:
*2. ప్రొడక్షన్ లేకుండా కంప్రెసర్ ఆన్: 40 kW, 8 గంటలు. సురక్షితమైతే ఆఫ్ చేయండి.*
ఆదా అవకాశం: ₹12,345/నెల
[అయింది] [అప్పగించండి] [తర్వాత]

UrjaLens:
*3. హోల్డ్ 32 నిమి; లక్ష్యం 7. తర్వాతి హీట్‌కు ముందే కారణం చూడండి (ఉదా: మోల్డ్‌లు సిద్ధంగా లేవు).*
ఆదా అవకాశం: ₹7,000/నెల
[అయింది] [అప్పగించండి] [తర్వాత]

Supervisor: [noted:max_demand:coincident_starts:2026-11-02]

UrjaLens:
సరే, గమనించాం. ధన్యవాదాలు. ఫర్నేస్, శాండ్ ప్లాంట్ ఒకేసారి మొదలుపెట్టకండి.
[మెనూ]

Supervisor: H 7 SG 1450

UrjaLens:
*హీట్ 7 నమోదైంది* · SG500-7 · 1.45 t
906 kWh · 625 kWh/t
హోల్డ్: 18 నిమి
హోల్డ్ 15 నిమిషాలు దాటింది. తర్వాతి హీట్‌కు ముందే కారణం చూడండి (ఉదా: మోల్డ్‌లు సిద్ధంగా లేవు).
డెమో · సిమ్యులేటెడ్ డేటా
[హీట్ నమోదు] [మెనూ]

Supervisor: [plan:p23417ed0231d5d7]

UrjaLens:
*తదుపరి ప్రొడక్షన్ రోజు · సోమ 30 నవంబర్*
హీట్ ప్రారంభం (10): 07:30 08:30 09:30 10:30 11:30 12:30 13:30 14:30 15:30 16:30
పీక్ నుంచి మార్చిన హీట్‌లు: 3
మోల్డ్‌లు: 07:30 లోపు 4 హీట్‌లకు సిద్ధం, తర్వాత ప్రతి ~80 నిమిషాలకు 1
ఆదా అవకాశం: ₹5,180/రోజు
Scheduler నుంచి పంపిన ప్రత్యేక ప్లాన్
మోడల్ అంచనా
[ఆమోదం] [మార్చండి]

Supervisor: [approve:p23417ed0231d5d7]

UrjaLens:
సోమ 30 నవంబర్ ప్లాన్ ఆమోదించారు. ఈ సమయాలకు మోల్డ్‌లు సిద్ధంగా ఉంచండి.
[మెనూ]

Supervisor: [bill]

UrjaLens:
*ఇప్పటి వరకు బిల్ · నవంబర్ 2026* (28 రోజులు)
కరెంట్: 3,98,400 kWh · ₹29,88,000
పీక్ kWh (+25%): 88,000
రాత్రి kWh (-5%): 90,000
గరిష్ఠ డిమాండ్: 1,821 kVA · బిల్ 1,821 kVAకు (కనీసం 1,710 kVA)
డిమాండ్ చార్జ్: ₹11,07,350
PF: 0.95 · PF జరిమానా: ₹0
*మొత్తం: ₹40,95,350*
విద్యుత్ పన్ను: చేర్చలేదు
టారిఫ్: TN HT-I A (FY2025-26)
డెమో · సిమ్యులేటెడ్ డేటా
[మెనూ]

Supervisor: STOP

UrjaLens:
సరే. UrjaLens ఇకపై మీకు ఆటోమేటిక్‌గా మెసేజ్‌లు (రోజు రిపోర్ట్, అలర్ట్‌లు, ప్లాన్) పంపదు. మీరు ఎప్పుడైనా మెసేజ్ చేయవచ్చు. మళ్లీ మొదలుపెట్టడానికి START పంపండి.
```

## Integration and limits

- `handle(inbound, data)`, `render_daily_brief(data, phone)` and `render_plan(data, phone, plan_id=None)` return BotMessage lists. Each reply has a deterministic content-aware ID, `data.now()` timestamp and the phone's language. The brief requests yesterday; the adapter steps back to the last complete production day.
- Opt-in: `opted_in(data, phone)` decides whether business-initiated messages may go to a phone. `render_daily_brief` and `render_plan` return `[]` for a phone that has not opted in; so does `render_alert(..., data=data)`. Replies from `handle` never depend on opt-in. The bot keeps `bot.optin.<phone>` = opted_in, ts, source (`first_message`, `start`, `stop`) and calls `data.record_opt_in(phone, ts)` / `data.record_opt_out(phone, ts)` when they exist; without a bot record it defers to `data.opted_in(phone)`.
- `render_alert(finding, lang, *, phone='', now=None, data=None)` also returns a list. Scheduled callers should pass `phone=phone, now=data.now(), data=data`. Without `now`, the final evidence timestamp is used (Unix epoch only if the finding has no date). Findings with `kind == 'risk'` get Noted / Assign and no hourly waste line.
- Brief: `furnace_targets_kwh_per_t` (dict grade → kWh/t) and `furnace_kwh_per_t_liquid` (the day's furnace kWh per liquid tonne) feed the furnace line; both are optional.
- Bill: optional `kwh_by_band` {peak, normal, night} adds the peak and night lines, with percentages from `plant().tariff.bands` (TN HT-I A +25% / -5% if absent); `electricity_tax_included: false` adds the tax line.
- Heat log: a receipt with `saved_to_plant_log: false` or `preview: true` renders `log_preview`.
- Plans: the text intent `plan` calls `data.tomorrow_plan()`; button `plan:<plan_id>` calls `data.tomorrow_plan(plan_id)`. Both record the id under `bot.plans_seen.<phone>` (last 20) and `bot.plan.<phone>`. `approve:<plan_id>` (or a typed Approve, meaning the last plan shown) re-fetches the plan by id and stores `bot.plan_approved.<day>` = phone, timestamp, plan_id. `{status: 'unknown_plan'}` or an id the phone was not shown gives `plan_stale`. For an adapter whose `tomorrow_plan` takes no argument, a content hash stands in for the id.
- Bill: `data.bill()` month-to-date. A missing method or a block without `total_rs` gives `bill_unavailable`. The floor note appears when MD is below the billable floor.
- Heat log: a weight above 100, or one marked kg, is kg ÷ 1,000. `log_heat` always receives tonnes; 0.5–3.0 t after conversion, otherwise `log_invalid`.
- `noted:<id>` acknowledges a risk and stores `bot.noted.<phone>.<id>`; it does not change the action status.
- Scheduler links read `data.settings.public_url`, `data.state.settings.public_url` or `data.public_url`; empty/invalid/placeholder URLs are omitted.
- Assignment uses `owner:<maintenance|production|electrical>:<finding-id>`; finding IDs retain their colons.
- Inbound language override is saved under `bot.lang.<phone>`. Assignment selection and displayed plans are per-phone metadata; action status remains plant-wide. Native language names and menu labels are accepted as typed text as well as list selections.
- Meta delivery is synchronous, ordered and best-effort with a 10 s httpx timeout. Failures are logged without credentials or message bodies. No network request is made without both token and phone ID.
- Routes, signature enforcement, webhook deduplication, durable delivery retries, timed jobs and template registration are outside the bot package. Template drafts are in WHATSAPP_TEMPLATES.md; none are registered.
- Tests use an isolated fake and mocked httpx transport; no real phone/Meta account was exercised. All copy requires native review before the demo.
