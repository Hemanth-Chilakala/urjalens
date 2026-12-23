# WhatsApp bot transcripts

Live API, frozen demo clock 2026-11-28T20:05:00+05:30, data revision `r67381f0d9ade5cd`. Sent through `POST /api/whatsapp/simulate`, the same `bot.handle` code path as the Meta webhook. Each language runs in its own demo session; heat logs from the simulator are previews and are not written to the plant log.

## English (`en`)

**Supervisor:** `Hi`

> Hello! *Sri Murugan Castings* · UrjaLens here. Let's save energy today.  
>   
> UrjaLens messages for Sri Murugan Castings are now on for this number: daily brief, alerts and plan approvals. Reply STOP anytime to stop them.

> What would you like to check?
>  
> List: Daily brief (`brief`) · Today's actions (`actions`) · Log a heat (`log`) · Next day plan (`plan`) · Bill so far (`bill`) · Live status (`status`) · Language (`language`)

**Supervisor:** `brief`

> *Daily brief*  
> Last production day · Fri 27 Nov  
> Furnace: 598 kWh/t liquid (grade targets FG 600, SG 625)  
> Plant: 1,378 kWh/t good · Baseline: 1,469 kWh/t  
> Wasted: ₹2,086  
> Savings estimated on demo data (M&V), 16 usable days: ₹1,44,361  
> 1 heat on 24 Nov has no weight. Please enter its real weight in the 24 Nov log.  
> Demo · simulated data

> *Alerts now*  
> *1. 15-min demand: 1,826.6 kVA. Stagger sand-plant and furnace starts.*  
> Demand-charge risk if repeated: ₹70,917/month
>  
> Buttons: [Noted](`noted:max_demand:coincident_starts:2026-11-28`) · [Assign](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. Air leaks: about 28.8% of compressor power (electrical proxy, no airflow measured), ~16.2 kW during shift hours. Fix leaks and close unused air lines.*  
> Potential: ₹16,772/month
>  
> Buttons: [Done](`done:compressor_leak:compressor_leaks:2026-11-28`) · [Assign](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [Later](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. Compressor on without production: 24.4 kW for 6 h. Switch off when safe.*  
> Potential: ₹3,165/month
>  
> Buttons: [Done](`done:off_shift_idle:compressor_night:2026-11-28`) · [Assign](`assign:off_shift_idle:compressor_night:2026-11-28`) · [Later](`later:off_shift_idle:compressor_night:2026-11-28`)

**Supervisor:** `assign:max_demand:coincident_starts:2026-11-28`

> Who should take this up?
>  
> List: Maintenance (`owner:maintenance:max_demand:coincident_starts:2026-11-28`) · Production (`owner:production:max_demand:coincident_starts:2026-11-28`) · Electrical (`owner:electrical:max_demand:coincident_starts:2026-11-28`)

**Supervisor:** `owner:production:max_demand:coincident_starts:2026-11-28`

> Assigned to Production. Thank you.
>  
> Buttons: [Menu](`menu`)

*Scheduler: custom solve (10 heats, 200 kWp) sent to the phone as plan `e1030600036bbb91`.*

**Supervisor:** `plan:e1030600036bbb91`

> *Next production day · Mon 30 Nov*  
> Heat starts (10): 06:00 07:15 08:30 09:50 11:05 12:20 13:35 14:50 16:05 17:20  
> Heats moved out of peak: 1  
> Moulds: 4 heats ready by 06:00, then 1 every ~95 min  
> Potential saving: ₹3,513/day  
> Custom plan sent from the Scheduler  
> Model estimate
>  
> Buttons: [Approve](`approve:e1030600036bbb91`) · [Change](`change`)

**Supervisor:** `approve:e1030600036bbb91`

> Plan for Mon 30 Nov approved. Keep moulds ready for these starts.
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `status`

> *Live · 20:04*  
> Furnace: Melting · 1,117 kW  
> Plant now: 1,401 kW  
> Today: 15,571 kWh · 12 heats  
> Demo · simulated data
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `H 7 SG 1450`

> *Heat 7 matched (preview)* · SG500-7 · 1.45 t  
> 898 kWh · 619 kWh/t  
> Hold: 3 min  
> Demo preview only: not written to the shared plant log.  
> Demo · simulated data
>  
> Buttons: [Log a heat](`log`) · [Menu](`menu`)

**Supervisor:** `H 7 SG 14.5`

> Check the heat number, FG/SG grade and weight (500–3,000 kg or 0.5–3.0 t). Example: *H 7 SG 1450*
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `what is my bill`

> *Bill so far · Nov 2026* (28 days)  
> Energy: 3,69,911 kWh · ₹30,84,829  
> Peak kWh (+25%): 1,65,979  
> Night kWh (-5%): 1,904  
> Max demand: 1,827 kVA · billed on 1,827 kVA (floor 1,710 kVA)  
> Demand charge: ₹11,10,597  
> PF: 0.979 · PF penalty: ₹0  
> *Total: ₹41,95,426*  
> Electricity tax: not included  
> Tariff: TNERC HT Tariff I (T.O. 7 of 2026)  
> Demo · simulated data
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `STOP`

> Done. UrjaLens will not send you scheduled messages (daily brief, alerts, plans) any more. You can still message us anytime. Send START to turn them back on.

**Supervisor:** `START`

> UrjaLens messages for Sri Murugan Castings are now on for this number: daily brief, alerts and plan approvals. Reply STOP anytime to stop them.

> What would you like to check?
>  
> List: Daily brief (`brief`) · Today's actions (`actions`) · Log a heat (`log`) · Next day plan (`plan`) · Bill so far (`bill`) · Live status (`status`) · Language (`language`)

## Tamil (`ta`)

**Supervisor:** `Hi`

> வணக்கம்! *Sri Murugan Castings* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம்.  
>   
> இந்த எண்ணுக்கு Sri Murugan Castings ஆலையின் UrjaLens செய்திகள் இனி வரும்: தின அறிக்கை, எச்சரிக்கைகள், திட்ட ஒப்புதல். நிறுத்த எப்போது வேண்டுமானாலும் STOP அனுப்புங்கள்.

> எதைப் பார்க்கலாம்?
>  
> List: தின அறிக்கை (`brief`) · இன்றைய வேலை (`actions`) · ஹீட் பதிவு (`log`) · அடுத்த நாள் திட்டம் (`plan`) · இதுவரை பில் (`bill`) · இப்போதைய நிலை (`status`) · மொழி (`language`)

**Supervisor:** `brief`

> *தின அறிக்கை*  
> கடைசி உற்பத்தி நாள் · வெள்ளி 27 நவம்பர்  
> ஃபர்னஸ்: 598 kWh/t உருகிய உலோகம் (கிரேடு இலக்குகள் FG 600, SG 625)  
> ஆலை: 1,378 kWh/t நல்ல காஸ்டிங் · பழைய அளவு: 1,469 kWh/t  
> வீணான தொகை: ₹2,086  
> டெமோ தரவில் கணித்த சேமிப்பு (M&V), பயன்படுத்தக்கூடிய 16 நாள்: ₹1,44,361  
> 24 நவம்பர் அன்று 1 ஹீட்டுக்கு எடை இல்லை. 24 நவம்பர் பதிவில் உண்மையான எடையை சேருங்கள்.  
> டெமோ · சிமுலேஷன் தரவு

> *இப்போதைய எச்சரிக்கைகள்*  
> *1. 15 நிமிட டிமாண்ட்: 1,826.6 kVA. சாண்ட் பிளான்ட்டையும் ஃபர்னஸையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள்.*  
> மீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்: ₹70,917/மாதம்
>  
> Buttons: [கவனித்தேன்](`noted:max_demand:coincident_starts:2026-11-28`) · [ஒப்படை](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. காற்றுக் கசிவு: கம்ப்ரசர் மின்சாரத்தில் சுமார் 28.8% (மின் அளவிலிருந்து மதிப்பீடு, காற்றோட்டம் அளக்கவில்லை), ஷிஃப்ட் நேரத்தில் ~16.2 kW. கசிவுகளைச் சரிசெய்து, பயன்படுத்தாத ஏர் லைன்களை மூடுங்கள்.*  
> சேமிக்கலாம்: ₹16,772/மாதம்
>  
> Buttons: [முடிந்தது](`done:compressor_leak:compressor_leaks:2026-11-28`) · [ஒப்படை](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [பிறகு](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. உற்பத்தி இல்லாமல் கம்ப்ரசர் ஓடுகிறது: 24.4 kW, 6 மணி. பாதுகாப்பாக இருந்தால் ஆஃப் செய்யுங்கள்.*  
> சேமிக்கலாம்: ₹3,165/மாதம்
>  
> Buttons: [முடிந்தது](`done:off_shift_idle:compressor_night:2026-11-28`) · [ஒப்படை](`assign:off_shift_idle:compressor_night:2026-11-28`) · [பிறகு](`later:off_shift_idle:compressor_night:2026-11-28`)

**Supervisor:** `assign:max_demand:coincident_starts:2026-11-28`

> இந்த வேலையை யாரிடம் கொடுக்கலாம்?
>  
> List: பராமரிப்பு (`owner:maintenance:max_demand:coincident_starts:2026-11-28`) · உற்பத்தி (`owner:production:max_demand:coincident_starts:2026-11-28`) · மின்சாரப் பிரிவு (`owner:electrical:max_demand:coincident_starts:2026-11-28`)

**Supervisor:** `owner:production:max_demand:coincident_starts:2026-11-28`

> வேலை ஒப்படைக்கப்பட்டது: உற்பத்தி. நன்றி.
>  
> Buttons: [மெனு](`menu`)

*Scheduler: custom solve (10 heats, 200 kWp) sent to the phone as plan `e1030600036bbb91`.*

**Supervisor:** `plan:e1030600036bbb91`

> *அடுத்த உற்பத்தி நாள் · திங்கள் 30 நவம்பர்*  
> ஹீட் தொடக்கம் (10): 06:00 07:15 08:30 09:50 11:05 12:20 13:35 14:50 16:05 17:20  
> பீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: 1  
> மோல்டுகள்: 06:00-க்குள் 4 ஹீட்டுக்கு தயார், பிறகு ~95 நிமிடத்துக்கு 1  
> சேமிக்கலாம்: ₹3,513/நாள்  
> Scheduler-இலிருந்து அனுப்பிய தனி திட்டம்  
> மாடல் கணிப்பு
>  
> Buttons: [ஒப்புதல்](`approve:e1030600036bbb91`) · [மாற்று](`change`)

**Supervisor:** `approve:e1030600036bbb91`

> திங்கள் 30 நவம்பர் திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள்.
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `status`

> *இப்போது · 20:04*  
> ஃபர்னஸ்: உருகுகிறது · 1,117 kW  
> ஆலை இப்போது: 1,401 kW  
> இன்று: 15,571 kWh · 12 ஹீட்கள்  
> டெமோ · சிமுலேஷன் தரவு
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `H 7 SG 1450`

> *ஹீட் 7 பொருத்தப்பட்டது (முன்னோட்டம்)* · SG500-7 · 1.45 t  
> 898 kWh · 619 kWh/t  
> ஹோல்டிங்: 3 நிமி  
> டெமோ முன்னோட்டம் மட்டும்: பொது ஆலைப் பதிவேட்டில் சேமிக்கவில்லை.  
> டெமோ · சிமுலேஷன் தரவு
>  
> Buttons: [ஹீட் பதிவு](`log`) · [மெனு](`menu`)

**Supervisor:** `H 7 SG 14.5`

> ஹீட் எண், FG/SG கிரேடு, எடை (500–3,000 கிலோ அல்லது 0.5–3.0 டன்) சரிபாருங்கள். உதாரணம்: *H 7 SG 1450*
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `what is my bill`

> *இதுவரை பில் · நவம்பர் 2026* (28 நாள்)  
> மின்சாரம்: 3,69,911 kWh · ₹30,84,829  
> பீக் kWh (+25%): 1,65,979  
> இரவு kWh (-5%): 1,904  
> அதிகபட்ச டிமாண்ட்: 1,827 kVA · பில் 1,827 kVA-க்கு (குறைந்தபட்சம் 1,710 kVA)  
> டிமாண்ட் கட்டணம்: ₹11,10,597  
> PF: 0.979 · PF அபராதம்: ₹0  
> *மொத்தம்: ₹41,95,426*  
> மின்சார வரி: சேர்க்கப்படவில்லை  
> கட்டண விகிதம்: TNERC HT Tariff I (T.O. 7 of 2026)  
> டெமோ · சிமுலேஷன் தரவு
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `STOP`

> சரி. UrjaLens இனி உங்களுக்குத் தானாகச் செய்திகள் (தின அறிக்கை, எச்சரிக்கைகள், திட்டம்) அனுப்பாது. நீங்கள் எப்போது வேண்டுமானாலும் செய்தி அனுப்பலாம். மீண்டும் தொடங்க START அனுப்புங்கள்.

**Supervisor:** `START`

> இந்த எண்ணுக்கு Sri Murugan Castings ஆலையின் UrjaLens செய்திகள் இனி வரும்: தின அறிக்கை, எச்சரிக்கைகள், திட்ட ஒப்புதல். நிறுத்த எப்போது வேண்டுமானாலும் STOP அனுப்புங்கள்.

> எதைப் பார்க்கலாம்?
>  
> List: தின அறிக்கை (`brief`) · இன்றைய வேலை (`actions`) · ஹீட் பதிவு (`log`) · அடுத்த நாள் திட்டம் (`plan`) · இதுவரை பில் (`bill`) · இப்போதைய நிலை (`status`) · மொழி (`language`)

## Hindi (`hi`)

**Supervisor:** `Hi`

> नमस्ते! *Sri Murugan Castings* · UrjaLens. आइए, आज बिजली बचाएँ।  
>   
> इस नंबर पर अब Sri Murugan Castings के UrjaLens मैसेज आएँगे: रोज़ की रिपोर्ट, अलर्ट और प्लान मंज़ूरी। बंद करने के लिए कभी भी STOP भेजें।

> क्या देखना है?
>  
> List: रोज़ की रिपोर्ट (`brief`) · आज के काम (`actions`) · हीट दर्ज करें (`log`) · अगले दिन का प्लान (`plan`) · अब तक का बिल (`bill`) · अभी की स्थिति (`status`) · भाषा (`language`)

**Supervisor:** `brief`

> *रोज़ की रिपोर्ट*  
> पिछला प्रोडक्शन दिन · शुक्र 27 नवंबर  
> फर्नेस: 598 kWh/t लिक्विड मेटल (ग्रेड लक्ष्य FG 600, SG 625)  
> प्लांट: 1,378 kWh/t अच्छी कास्टिंग · बेसलाइन: 1,469 kWh/t  
> बर्बादी: ₹2,086  
> डेमो डेटा पर अनुमानित बचत (M&V), 16 उपयोगी दिन: ₹1,44,361  
> 24 नवंबर की 1 हीट का वज़न नहीं है। 24 नवंबर के लॉग में असली वज़न दर्ज करें।  
> डेमो · सिमुलेटेड डेटा

> *अभी के अलर्ट*  
> *1. 15 मिनट की डिमांड: 1,826.6 kVA। सैंड प्लांट और फर्नेस अलग-अलग समय पर शुरू करें।*  
> दोबारा हुआ तो डिमांड चार्ज का जोखिम: ₹70,917/महीना
>  
> Buttons: [नोट किया](`noted:max_demand:coincident_starts:2026-11-28`) · [सौंपें](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. हवा का लीकेज: कंप्रेसर की बिजली का करीब 28.8% (बिजली से अनुमान, हवा का फ्लो नहीं मापा), शिफ्ट में ~16.2 kW। लीक ठीक करें और बेकार एयर लाइनें बंद करें।*  
> संभावित बचत: ₹16,772/महीना
>  
> Buttons: [हो गया](`done:compressor_leak:compressor_leaks:2026-11-28`) · [सौंपें](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [बाद में](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. प्रोडक्शन बंद, कंप्रेसर चालू: 24.4 kW, 6 घंटे। सुरक्षित हो तो बंद करें।*  
> संभावित बचत: ₹3,165/महीना
>  
> Buttons: [हो गया](`done:off_shift_idle:compressor_night:2026-11-28`) · [सौंपें](`assign:off_shift_idle:compressor_night:2026-11-28`) · [बाद में](`later:off_shift_idle:compressor_night:2026-11-28`)

**Supervisor:** `plan`

> *अगला प्रोडक्शन दिन · सोम 30 नवंबर*  
> हीट शुरू (12): 06:00 07:15 08:35 09:50 11:05 12:20 13:35 14:50 16:05 17:20 18:35 19:50  
> पीक से हटाई गई हीट: 0  
> मोल्ड: 06:00 तक 4 हीट के लिए तैयार, फिर हर ~80 मिनट में 1  
> संभावित बचत: ₹1,088/दिन  
> मॉडल का अनुमान
>  
> Buttons: [मंज़ूर](`approve:9ac8852fedfc13f2`) · [बदलें](`change`)

**Supervisor:** `help`

> brief, actions, plan, bill या status भेजें। हीट दर्ज करें: *H 7 SG 1450* (किलो)। भाषा बदलने के लिए language भेजें।
>  
> Buttons: [मेन्यू](`menu`)

## Kannada (`kn`)

**Supervisor:** `Hi`

> ನಮಸ್ಕಾರ! *Sri Murugan Castings* · UrjaLens. ಇಂದು ವಿದ್ಯುತ್ ಉಳಿಸೋಣ.  
>   
> ಈ ನಂಬರ್‌ಗೆ ಇನ್ನು Sri Murugan Castings ನ UrjaLens ಸಂದೇಶಗಳು ಬರುತ್ತವೆ: ದಿನದ ವರದಿ, ಎಚ್ಚರಿಕೆಗಳು, ಪ್ಲಾನ್ ಒಪ್ಪಿಗೆ. ನಿಲ್ಲಿಸಲು ಯಾವಾಗ ಬೇಕಾದರೂ STOP ಕಳುಹಿಸಿ.

> ಏನು ನೋಡೋಣ?
>  
> List: ದಿನದ ವರದಿ (`brief`) · ಇಂದಿನ ಕೆಲಸ (`actions`) · ಹೀಟ್ ದಾಖಲಿಸಿ (`log`) · ಮುಂದಿನ ದಿನದ ಪ್ಲಾನ್ (`plan`) · ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ (`bill`) · ಈಗಿನ ಸ್ಥಿತಿ (`status`) · ಭಾಷೆ (`language`)

**Supervisor:** `brief`

> *ದಿನದ ವರದಿ*  
> ಕೊನೆಯ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · ಶುಕ್ರ 27 ನವೆಂಬರ್  
> ಫರ್ನೇಸ್: 598 kWh/t ಕರಗಿದ ಲೋಹ (ಗ್ರೇಡ್ ಗುರಿ FG 600, SG 625)  
> ಪ್ಲಾಂಟ್: 1,378 kWh/t ಉತ್ತಮ ಕಾಸ್ಟಿಂಗ್ · ಹಿಂದಿನ ಮಟ್ಟ: 1,469 kWh/t  
> ವ್ಯರ್ಥ: ₹2,086  
> ಡೆಮೊ ಡೇಟಾದಲ್ಲಿ ಅಂದಾಜಿಸಿದ ಉಳಿತಾಯ (M&V), ಬಳಸಬಹುದಾದ 16 ದಿನ: ₹1,44,361  
> 24 ನವೆಂಬರ್ ರಂದು 1 ಹೀಟ್ ತೂಕ ಇಲ್ಲ. 24 ನವೆಂಬರ್ ಲಾಗ್‌ನಲ್ಲಿ ನಿಜವಾದ ತೂಕ ದಾಖಲಿಸಿ.  
> ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ

> *ಈಗಿನ ಎಚ್ಚರಿಕೆಗಳು*  
> *1. 15 ನಿಮಿಷದ ಡಿಮಾಂಡ್: 1,826.6 kVA. ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್, ಫರ್ನೇಸನ್ನು ಅಂತರವಿಟ್ಟು ಆರಂಭಿಸಿ.*  
> ಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ: ₹70,917/ತಿಂಗಳು
>  
> Buttons: [ಗಮನಿಸಿದೆ](`noted:max_demand:coincident_starts:2026-11-28`) · [ವಹಿಸಿ](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. ಗಾಳಿ ಲೀಕ್: ಕಂಪ್ರೆಸರ್ ವಿದ್ಯುತ್‌ನ ಸುಮಾರು 28.8% (ವಿದ್ಯುತ್ ಆಧಾರಿತ ಅಂದಾಜು, ಗಾಳಿಯ ಹರಿವು ಅಳೆದಿಲ್ಲ), ಶಿಫ್ಟ್ ವೇಳೆ ~16.2 kW. ಲೀಕ್ ಸರಿಪಡಿಸಿ, ಬಳಸದ ಏರ್ ಲೈನ್ ಮುಚ್ಚಿ.*  
> ಉಳಿಸಬಹುದು: ₹16,772/ತಿಂಗಳು
>  
> Buttons: [ಆಯಿತು](`done:compressor_leak:compressor_leaks:2026-11-28`) · [ವಹಿಸಿ](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [ನಂತರ](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. ಪ್ರೊಡಕ್ಷನ್ ಇಲ್ಲದೆ ಕಂಪ್ರೆಸರ್ ಆನ್: 24.4 kW, 6 ಗಂಟೆ. ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಆಫ್ ಮಾಡಿ.*  
> ಉಳಿಸಬಹುದು: ₹3,165/ತಿಂಗಳು
>  
> Buttons: [ಆಯಿತು](`done:off_shift_idle:compressor_night:2026-11-28`) · [ವಹಿಸಿ](`assign:off_shift_idle:compressor_night:2026-11-28`) · [ನಂತರ](`later:off_shift_idle:compressor_night:2026-11-28`)

**Supervisor:** `plan`

> *ಮುಂದಿನ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · ಸೋಮ 30 ನವೆಂಬರ್*  
> ಹೀಟ್ ಆರಂಭ (12): 06:00 07:15 08:35 09:50 11:05 12:20 13:35 14:50 16:05 17:20 18:35 19:50  
> ಪೀಕ್‌ನಿಂದ ಸರಿಸಿದ ಹೀಟ್‌ಗಳು: 0  
> ಮೋಲ್ಡ್: 06:00ರೊಳಗೆ 4 ಹೀಟ್‌ಗೆ ಸಿದ್ಧ, ನಂತರ ಪ್ರತಿ ~80 ನಿಮಿಷಕ್ಕೆ 1  
> ಉಳಿಸಬಹುದು: ₹1,088/ದಿನ  
> ಮಾಡೆಲ್ ಅಂದಾಜು
>  
> Buttons: [ಒಪ್ಪಿಗೆ](`approve:9ac8852fedfc13f2`) · [ಬದಲಿಸಿ](`change`)

**Supervisor:** `help`

> brief, actions, plan, bill ಅಥವಾ status ಕಳುಹಿಸಿ. ಹೀಟ್ ದಾಖಲೆ: *H 7 SG 1450* (ಕೆಜಿ). ಭಾಷೆ ಬದಲಿಸಲು language ಕಳುಹಿಸಿ.
>  
> Buttons: [ಮೆನು](`menu`)

## Telugu (`te`)

**Supervisor:** `Hi`

> నమస్కారం! *Sri Murugan Castings* · UrjaLens. ఈరోజు కరెంట్ ఆదా చేద్దాం.  
>   
> ఈ నంబర్‌కు ఇకపై Sri Murugan Castings UrjaLens మెసేజ్‌లు వస్తాయి: రోజు రిపోర్ట్, అలర్ట్‌లు, ప్లాన్ ఆమోదం. ఆపడానికి ఎప్పుడైనా STOP పంపండి.

> ఏం చూడాలి?
>  
> List: రోజు రిపోర్ట్ (`brief`) · ఈరోజు పనులు (`actions`) · హీట్ నమోదు (`log`) · తదుపరి రోజు ప్లాన్ (`plan`) · ఇప్పటి వరకు బిల్ (`bill`) · ఇప్పటి స్థితి (`status`) · భాష (`language`)

**Supervisor:** `brief`

> *రోజు రిపోర్ట్*  
> చివరి ప్రొడక్షన్ రోజు · శుక్ర 27 నవంబర్  
> ఫర్నేస్: 598 kWh/t కరిగిన లోహం (గ్రేడ్ లక్ష్యాలు FG 600, SG 625)  
> ప్లాంట్: 1,378 kWh/t మంచి కాస్టింగ్ · బేస్‌లైన్: 1,469 kWh/t  
> వృథా: ₹2,086  
> డెమో డేటాపై అంచనా వేసిన ఆదా (M&V), ఉపయోగపడే 16 రోజులు: ₹1,44,361  
> 24 నవంబర్ న 1 హీట్‌కు బరువు లేదు. 24 నవంబర్ లాగ్‌లో అసలు బరువు నమోదు చేయండి.  
> డెమో · సిమ్యులేటెడ్ డేటా

> *ఇప్పటి అలర్ట్‌లు*  
> *1. 15 నిమిషాల డిమాండ్: 1,826.6 kVA. శాండ్ ప్లాంట్, ఫర్నేస్‌ను కొంత గ్యాప్‌తో మొదలుపెట్టండి.*  
> మళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం: ₹70,917/నెల
>  
> Buttons: [గమనించాను](`noted:max_demand:coincident_starts:2026-11-28`) · [అప్పగించండి](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. గాలి లీక్: కంప్రెసర్ కరెంట్‌లో సుమారు 28.8% (కరెంట్ ఆధారిత అంచనా, గాలి ప్రవాహం కొలవలేదు), షిఫ్ట్‌లో ~16.2 kW. లీకులు సరిచేసి, వాడని ఎయిర్ లైన్లు మూసేయండి.*  
> ఆదా అవకాశం: ₹16,772/నెల
>  
> Buttons: [అయింది](`done:compressor_leak:compressor_leaks:2026-11-28`) · [అప్పగించండి](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [తర్వాత](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. ప్రొడక్షన్ లేకుండా కంప్రెసర్ ఆన్: 24.4 kW, 6 గంటలు. సురక్షితమైతే ఆఫ్ చేయండి.*  
> ఆదా అవకాశం: ₹3,165/నెల
>  
> Buttons: [అయింది](`done:off_shift_idle:compressor_night:2026-11-28`) · [అప్పగించండి](`assign:off_shift_idle:compressor_night:2026-11-28`) · [తర్వాత](`later:off_shift_idle:compressor_night:2026-11-28`)

**Supervisor:** `plan`

> *తదుపరి ప్రొడక్షన్ రోజు · సోమ 30 నవంబర్*  
> హీట్ ప్రారంభం (12): 06:00 07:15 08:35 09:50 11:05 12:20 13:35 14:50 16:05 17:20 18:35 19:50  
> పీక్ నుంచి మార్చిన హీట్‌లు: 0  
> మోల్డ్‌లు: 06:00 లోపు 4 హీట్‌లకు సిద్ధం, తర్వాత ప్రతి ~80 నిమిషాలకు 1  
> ఆదా అవకాశం: ₹1,088/రోజు  
> మోడల్ అంచనా
>  
> Buttons: [ఆమోదం](`approve:9ac8852fedfc13f2`) · [మార్చండి](`change`)

**Supervisor:** `help`

> brief, actions, plan, bill లేదా status పంపండి. హీట్ నమోదు: *H 7 SG 1450* (కిలో). భాష మార్చడానికి language పంపండి.
>  
> Buttons: [మెనూ](`menu`)


## English, default plan handoff (`en_default`)

Captured afterwards from the live public demo (Cloud Run) at the same frozen clock 2026-11-28T20:05:00+05:30 and the same data revision `r67381f0d9ade5cd` as the rest of this pack. The Scheduler's default plan for the next production day is handed to the phone with its plan id and approved there.

*Scheduler: default plan `9ac8852fedfc13f2` for Mon 30 Nov, 12 heats, sent to the phone.*

**Supervisor:** `Hi`

> Hello! *Sri Murugan Castings* · UrjaLens here. Let's save energy today.  
>   
> UrjaLens messages for Sri Murugan Castings are now on for this number: daily brief, alerts and plan approvals. Reply STOP anytime to stop them.

> What would you like to check?
>  
> List: Daily brief (`brief`) · Today's actions (`actions`) · Log a heat (`log`) · Next day plan (`plan`) · Bill so far (`bill`) · Live status (`status`) · Language (`language`)

**Supervisor:** `plan:9ac8852fedfc13f2`

> *Next production day · Mon 30 Nov*  
> Heat starts (12): 06:00 07:15 08:35 09:50 11:05 12:20 13:35 14:50 16:05 17:20 18:35 19:50  
> Heats moved out of peak: 0  
> Moulds: 4 heats ready by 06:00, then 1 every ~80 min  
> Potential saving: ₹1,088/day  
> Model estimate
>  
> Buttons: [Approve](`approve:9ac8852fedfc13f2`) · [Change](`change`)

**Supervisor:** `approve:9ac8852fedfc13f2`

> Plan for Mon 30 Nov approved. Keep moulds ready for these starts.
>  
> Buttons: [Menu](`menu`)

*Scheduler, read back: approved = True, approved at 2026-11-28T20:05:00+05:30.*

## Tamil, default plan handoff (`ta_default`)

Captured afterwards from the live public demo (Cloud Run) at the same frozen clock 2026-11-28T20:05:00+05:30 and the same data revision `r67381f0d9ade5cd` as the rest of this pack. The Scheduler's default plan for the next production day is handed to the phone with its plan id and approved there.

*Scheduler: default plan `9ac8852fedfc13f2` for Mon 30 Nov, 12 heats, sent to the phone.*

**Supervisor:** `Hi`

> வணக்கம்! *Sri Murugan Castings* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம்.  
>   
> இந்த எண்ணுக்கு Sri Murugan Castings ஆலையின் UrjaLens செய்திகள் இனி வரும்: தின அறிக்கை, எச்சரிக்கைகள், திட்ட ஒப்புதல். நிறுத்த எப்போது வேண்டுமானாலும் STOP அனுப்புங்கள்.

> எதைப் பார்க்கலாம்?
>  
> List: தின அறிக்கை (`brief`) · இன்றைய வேலை (`actions`) · ஹீட் பதிவு (`log`) · அடுத்த நாள் திட்டம் (`plan`) · இதுவரை பில் (`bill`) · இப்போதைய நிலை (`status`) · மொழி (`language`)

**Supervisor:** `plan:9ac8852fedfc13f2`

> *அடுத்த உற்பத்தி நாள் · திங்கள் 30 நவம்பர்*  
> ஹீட் தொடக்கம் (12): 06:00 07:15 08:35 09:50 11:05 12:20 13:35 14:50 16:05 17:20 18:35 19:50  
> பீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: 0  
> மோல்டுகள்: 06:00-க்குள் 4 ஹீட்டுக்கு தயார், பிறகு ~80 நிமிடத்துக்கு 1  
> சேமிக்கலாம்: ₹1,088/நாள்  
> மாடல் கணிப்பு
>  
> Buttons: [ஒப்புதல்](`approve:9ac8852fedfc13f2`) · [மாற்று](`change`)

**Supervisor:** `approve:9ac8852fedfc13f2`

> திங்கள் 30 நவம்பர் திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள்.
>  
> Buttons: [மெனு](`menu`)

*Scheduler, read back: approved = True, approved at 2026-11-28T20:05:00+05:30.*

