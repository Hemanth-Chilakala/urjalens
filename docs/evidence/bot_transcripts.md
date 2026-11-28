# WhatsApp bot transcripts

Live API at the demo clock 2026-11-28T20:05:00+05:30. Sent through `POST /api/whatsapp/simulate`, the same `bot.handle` path as the Meta webhook.

## English (`en`)

**Supervisor:** `menu`

> Hello! *Sri Murugan Castings* · UrjaLens here. Let's save energy today.

> What would you like to check?
>  
> List: Daily brief (`brief`) · Today's actions (`actions`) · Log a heat (`log`) · Next day plan (`plan`) · Bill so far (`bill`) · Live status (`status`) · Language (`language`)

**Supervisor:** `brief`

> *Daily brief*  
Last production day · Fri 27 Nov  
Energy: 1,363 kWh/t  
Target (Round-1 practice): 1,387 · Baseline: 1,544 kWh/t  
Wasted: ₹3,006  
Savings estimated on demo data (M&V), last 30 days: ₹2,89,346  
Demo · simulated data

> *Alerts now*  
*1. 15-min demand: 1,824.5 kVA. Stagger sand-plant and furnace starts.*  
Demand-charge risk if repeated: ₹69,611/month
>  
> Buttons: [Noted](`noted:max_demand:coincident_starts:2026-11-28`) · [Assign](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. Air leaks: about 29.1% of compressor output, ~16.4 kW during shift hours. Fix leaks and close unused air lines.*  
Potential: ₹14,663/month
>  
> Buttons: [Done](`done:compressor_leak:compressor_leaks:2026-11-28`) · [Assign](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [Later](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. Hold reached 36 min; target 7. Have moulds ready before the heat.*  
Potential: ₹8,044/month
>  
> Buttons: [Done](`done:furnace_holding:furnace_holding:2026-11-28`) · [Assign](`assign:furnace_holding:furnace_holding:2026-11-28`) · [Later](`later:furnace_holding:furnace_holding:2026-11-28`)

**Supervisor:** `assign:max_demand:coincident_starts:2026-11-28`

> Who should take this up?
>  
> List: Maintenance (`owner:maintenance:max_demand:coincident_starts:2026-11-28`) · Production (`owner:production:max_demand:coincident_starts:2026-11-28`) · Electrical (`owner:electrical:max_demand:coincident_starts:2026-11-28`)

**Supervisor:** `owner:maintenance:max_demand:coincident_starts:2026-11-28`

> Assigned to Maintenance. Thank you.
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `plan`

> *Next production day · Mon 30 Nov*  
Heat starts (12): 06:00 07:10 08:20 10:00 11:10 12:20 13:30 14:40 15:50 17:00 18:20 19:30  
Heats moved out of peak: 1  
Moulds: 4 heats ready by 06:00, then 1 every ~80 min  
Potential saving: ₹1,730/day  
Model estimate
>  
> Buttons: [Approve](`approve:a1fa80b7a852f562`) · [Change](`change`)

**Supervisor:** `approve:a1fa80b7a852f562`

> Plan for Mon 30 Nov approved. Keep moulds ready for these starts.
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `status`

> *Live · 20:04*  
Furnace: Melting · 1,147 kW  
Plant now: 1,436 kW  
Today: 15,145 kWh · 11 heats  
Demo · simulated data
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `H 7 SG 1.45`

> *Heat 7 logged* · SG500-7 · 1.45 t  
835 kWh · 576 kWh/t  
Hold: 2 min  
Demo · simulated data
>  
> Buttons: [Log a heat](`log`) · [Menu](`menu`)

**Supervisor:** `H 7 SG 14.5`

> Check the heat number, FG/SG grade and weight (500–3,000 kg or 0.5–3.0 t). Example: *H 7 SG 1450*
>  
> Buttons: [Menu](`menu`)

**Supervisor:** `what is my bill`

> *Bill so far · Nov 2026* (28 days)  
Energy: 377,683 kWh · ₹31,44,796  
Max demand: 1,824 kVA · billed on 1,824 kVA (floor 1,710 kVA)  
Demand charge: ₹11,09,291  
PF: 0.98 · PF penalty: ₹0  
*Total: ₹42,54,087*  
Tariff: TN HT-I A (FY2025-26)  
Demo · simulated data
>  
> Buttons: [Menu](`menu`)

## Tamil (`ta`)

**Supervisor:** `menu`

> வணக்கம்! *Sri Murugan Castings* · UrjaLens. இன்று மின்சாரத்தை மிச்சப்படுத்தலாம்.

> எதைப் பார்க்கலாம்?
>  
> List: தின அறிக்கை (`brief`) · இன்றைய வேலை (`actions`) · ஹீட் பதிவு (`log`) · அடுத்த நாள் திட்டம் (`plan`) · இதுவரை பில் (`bill`) · இப்போதைய நிலை (`status`) · மொழி (`language`)

**Supervisor:** `brief`

> *தின அறிக்கை*  
கடைசி உற்பத்தி நாள் · வெள்ளி 27 நவம்பர்  
மின்சாரம்: 1,363 kWh/t  
இலக்கு (Round-1 நடைமுறை): 1,387 · பழைய அளவு: 1,544 kWh/t  
வீணான தொகை: ₹3,006  
டெமோ தரவில் கணித்த சேமிப்பு (M&V), கடந்த 30 நாள்: ₹2,89,346  
டெமோ · சிமுலேஷன் தரவு

> *இப்போதைய எச்சரிக்கைகள்*  
*1. 15 நிமிட டிமாண்ட்: 1,824.5 kVA. சாண்ட் பிளான்ட்டையும் ஃபர்னஸையும் ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள்.*  
மீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்: ₹69,611/மாதம்
>  
> Buttons: [கவனித்தேன்](`noted:max_demand:coincident_starts:2026-11-28`) · [ஒப்படை](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. காற்றுக் கசிவு: கம்ப்ரசர் காற்றில் சுமார் 29.1%, ஷிஃப்ட் நேரத்தில் ~16.4 kW. கசிவுகளைச் சரிசெய்து, பயன்படுத்தாத ஏர் லைன்களை மூடுங்கள்.*  
சேமிக்கலாம்: ₹14,663/மாதம்
>  
> Buttons: [முடிந்தது](`done:compressor_leak:compressor_leaks:2026-11-28`) · [ஒப்படை](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [பிறகு](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. ஹோல்டிங் 36 நிமி; இலக்கு 7. ஹீட்டுக்கு முன் மோல்டுகள் தயாராக இருக்கட்டும்.*  
சேமிக்கலாம்: ₹8,044/மாதம்
>  
> Buttons: [முடிந்தது](`done:furnace_holding:furnace_holding:2026-11-28`) · [ஒப்படை](`assign:furnace_holding:furnace_holding:2026-11-28`) · [பிறகு](`later:furnace_holding:furnace_holding:2026-11-28`)

**Supervisor:** `assign:max_demand:coincident_starts:2026-11-28`

> இந்த வேலையை யாரிடம் கொடுக்கலாம்?
>  
> List: பராமரிப்பு (`owner:maintenance:max_demand:coincident_starts:2026-11-28`) · உற்பத்தி (`owner:production:max_demand:coincident_starts:2026-11-28`) · மின்சாரப் பிரிவு (`owner:electrical:max_demand:coincident_starts:2026-11-28`)

**Supervisor:** `owner:maintenance:max_demand:coincident_starts:2026-11-28`

> வேலை ஒப்படைக்கப்பட்டது: பராமரிப்பு. நன்றி.
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `plan`

> *அடுத்த உற்பத்தி நாள் · திங்கள் 30 நவம்பர்*  
ஹீட் தொடக்கம் (12): 06:00 07:10 08:20 10:00 11:10 12:20 13:30 14:40 15:50 17:00 18:20 19:30  
பீக் நேரத்திலிருந்து மாற்றிய ஹீட்கள்: 1  
மோல்டுகள்: 06:00-க்குள் 4 ஹீட்டுக்கு தயார், பிறகு ~80 நிமிடத்துக்கு 1  
சேமிக்கலாம்: ₹1,730/நாள்  
மாடல் கணிப்பு
>  
> Buttons: [ஒப்புதல்](`approve:a1fa80b7a852f562`) · [மாற்று](`change`)

**Supervisor:** `approve:a1fa80b7a852f562`

> திங்கள் 30 நவம்பர் திட்டத்துக்கு ஒப்புதல் பதிவானது. இந்த நேரங்களுக்கு மோல்டுகளைத் தயாராக வையுங்கள்.
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `status`

> *இப்போது · 20:04*  
ஃபர்னஸ்: உருகுகிறது · 1,147 kW  
ஆலை இப்போது: 1,436 kW  
இன்று: 15,145 kWh · 11 ஹீட்கள்  
டெமோ · சிமுலேஷன் தரவு
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `H 7 SG 1.45`

> *ஹீட் 7 பதிவு செய்தோம்* · SG500-7 · 1.45 t  
835 kWh · 576 kWh/t  
ஹோல்டிங்: 2 நிமி  
டெமோ · சிமுலேஷன் தரவு
>  
> Buttons: [ஹீட் பதிவு](`log`) · [மெனு](`menu`)

**Supervisor:** `H 7 SG 14.5`

> ஹீட் எண், FG/SG கிரேடு, எடை (500–3,000 கிலோ அல்லது 0.5–3.0 டன்) சரிபாருங்கள். உதாரணம்: *H 7 SG 1450*
>  
> Buttons: [மெனு](`menu`)

**Supervisor:** `what is my bill`

> *இதுவரை பில் · நவம்பர் 2026* (28 நாள்)  
மின்சாரம்: 377,683 kWh · ₹31,44,796  
அதிகபட்ச டிமாண்ட்: 1,824 kVA · பில் 1,824 kVA-க்கு (குறைந்தபட்சம் 1,710 kVA)  
டிமாண்ட் கட்டணம்: ₹11,09,291  
PF: 0.98 · PF அபராதம்: ₹0  
*மொத்தம்: ₹42,54,087*  
கட்டண விகிதம்: TN HT-I A (FY2025-26)  
டெமோ · சிமுலேஷன் தரவு
>  
> Buttons: [மெனு](`menu`)

## Hindi (`hi`)

**Supervisor:** `menu`

> नमस्ते! *Sri Murugan Castings* · UrjaLens. आइए, आज बिजली बचाएँ।

> क्या देखना है?
>  
> List: रोज़ की रिपोर्ट (`brief`) · आज के काम (`actions`) · हीट दर्ज करें (`log`) · अगले दिन का प्लान (`plan`) · अब तक का बिल (`bill`) · अभी की स्थिति (`status`) · भाषा (`language`)

**Supervisor:** `brief`

> *रोज़ की रिपोर्ट*  
पिछला प्रोडक्शन दिन · शुक्र 27 नवंबर  
बिजली: 1,363 kWh/t  
लक्ष्य (Round-1 कार्यपद्धति): 1,387 · बेसलाइन: 1,544 kWh/t  
बर्बादी: ₹3,006  
डेमो डेटा पर अनुमानित बचत (M&V), पिछले 30 दिन: ₹2,89,346  
डेमो · सिमुलेटेड डेटा

> *अभी के अलर्ट*  
*1. 15 मिनट की डिमांड: 1,824.5 kVA। सैंड प्लांट और फर्नेस अलग-अलग समय पर शुरू करें।*  
दोबारा हुआ तो डिमांड चार्ज का जोखिम: ₹69,611/महीना
>  
> Buttons: [नोट किया](`noted:max_demand:coincident_starts:2026-11-28`) · [सौंपें](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. हवा का लीकेज: कंप्रेसर की हवा का करीब 29.1%, शिफ्ट में ~16.4 kW। लीक ठीक करें और बेकार एयर लाइनें बंद करें।*  
संभावित बचत: ₹14,663/महीना
>  
> Buttons: [हो गया](`done:compressor_leak:compressor_leaks:2026-11-28`) · [सौंपें](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [बाद में](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. होल्ड 36 मिनट; लक्ष्य 7। हीट से पहले मोल्ड तैयार रखें।*  
संभावित बचत: ₹8,044/महीना
>  
> Buttons: [हो गया](`done:furnace_holding:furnace_holding:2026-11-28`) · [सौंपें](`assign:furnace_holding:furnace_holding:2026-11-28`) · [बाद में](`later:furnace_holding:furnace_holding:2026-11-28`)

**Supervisor:** `plan`

> *अगला प्रोडक्शन दिन · सोम 30 नवंबर*  
हीट शुरू (12): 06:00 07:10 08:20 10:00 11:10 12:20 13:30 14:40 15:50 17:00 18:20 19:30  
पीक से हटाई गई हीट: 1  
मोल्ड: 06:00 तक 4 हीट के लिए तैयार, फिर हर ~80 मिनट में 1  
संभावित बचत: ₹1,730/दिन  
मॉडल का अनुमान
>  
> Buttons: [मंज़ूर](`approve:a1fa80b7a852f562`) · [बदलें](`change`)

**Supervisor:** `help`

> brief, actions, plan, bill या status भेजें। हीट दर्ज करें: *H 7 SG 1450* (किलो)। भाषा बदलने के लिए language भेजें।
>  
> Buttons: [मेन्यू](`menu`)

## Kannada (`kn`)

**Supervisor:** `menu`

> ನಮಸ್ಕಾರ! *Sri Murugan Castings* · UrjaLens. ಇಂದು ವಿದ್ಯುತ್ ಉಳಿಸೋಣ.

> ಏನು ನೋಡೋಣ?
>  
> List: ದಿನದ ವರದಿ (`brief`) · ಇಂದಿನ ಕೆಲಸ (`actions`) · ಹೀಟ್ ದಾಖಲಿಸಿ (`log`) · ಮುಂದಿನ ದಿನದ ಪ್ಲಾನ್ (`plan`) · ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ (`bill`) · ಈಗಿನ ಸ್ಥಿತಿ (`status`) · ಭಾಷೆ (`language`)

**Supervisor:** `brief`

> *ದಿನದ ವರದಿ*  
ಕೊನೆಯ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · ಶುಕ್ರ 27 ನವೆಂಬರ್  
ವಿದ್ಯುತ್: 1,363 kWh/t  
ಗುರಿ (Round-1 ಕಾರ್ಯವಿಧಾನ): 1,387 · ಹಿಂದಿನ ಮಟ್ಟ: 1,544 kWh/t  
ವ್ಯರ್ಥ: ₹3,006  
ಡೆಮೊ ಡೇಟಾದಲ್ಲಿ ಅಂದಾಜಿಸಿದ ಉಳಿತಾಯ (M&V), ಕಳೆದ 30 ದಿನ: ₹2,89,346  
ಡೆಮೊ · ಸಿಮ್ಯುಲೇಟೆಡ್ ಡೇಟಾ

> *ಈಗಿನ ಎಚ್ಚರಿಕೆಗಳು*  
*1. 15 ನಿಮಿಷದ ಡಿಮಾಂಡ್: 1,824.5 kVA. ಸ್ಯಾಂಡ್ ಪ್ಲಾಂಟ್, ಫರ್ನೇಸನ್ನು ಅಂತರವಿಟ್ಟು ಆರಂಭಿಸಿ.*  
ಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ: ₹69,611/ತಿಂಗಳು
>  
> Buttons: [ಗಮನಿಸಿದೆ](`noted:max_demand:coincident_starts:2026-11-28`) · [ವಹಿಸಿ](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. ಗಾಳಿ ಲೀಕ್: ಕಂಪ್ರೆಸರ್ ಗಾಳಿಯ ಸುಮಾರು 29.1%, ಶಿಫ್ಟ್ ವೇಳೆ ~16.4 kW. ಲೀಕ್ ಸರಿಪಡಿಸಿ, ಬಳಸದ ಏರ್ ಲೈನ್ ಮುಚ್ಚಿ.*  
ಉಳಿಸಬಹುದು: ₹14,663/ತಿಂಗಳು
>  
> Buttons: [ಆಯಿತು](`done:compressor_leak:compressor_leaks:2026-11-28`) · [ವಹಿಸಿ](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [ನಂತರ](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. ಹೋಲ್ಡ್ 36 ನಿಮಿಷ; ಗುರಿ 7. ಹೀಟ್‌ಗೆ ಮೊದಲು ಮೋಲ್ಡ್ ಸಿದ್ಧವಿರಲಿ.*  
ಉಳಿಸಬಹುದು: ₹8,044/ತಿಂಗಳು
>  
> Buttons: [ಆಯಿತು](`done:furnace_holding:furnace_holding:2026-11-28`) · [ವಹಿಸಿ](`assign:furnace_holding:furnace_holding:2026-11-28`) · [ನಂತರ](`later:furnace_holding:furnace_holding:2026-11-28`)

**Supervisor:** `plan`

> *ಮುಂದಿನ ಪ್ರೊಡಕ್ಷನ್ ದಿನ · ಸೋಮ 30 ನವೆಂಬರ್*  
ಹೀಟ್ ಆರಂಭ (12): 06:00 07:10 08:20 10:00 11:10 12:20 13:30 14:40 15:50 17:00 18:20 19:30  
ಪೀಕ್‌ನಿಂದ ಸರಿಸಿದ ಹೀಟ್‌ಗಳು: 1  
ಮೋಲ್ಡ್: 06:00ರೊಳಗೆ 4 ಹೀಟ್‌ಗೆ ಸಿದ್ಧ, ನಂತರ ಪ್ರತಿ ~80 ನಿಮಿಷಕ್ಕೆ 1  
ಉಳಿಸಬಹುದು: ₹1,730/ದಿನ  
ಮಾದರಿ ಅಂದಾಜು
>  
> Buttons: [ಒಪ್ಪಿಗೆ](`approve:a1fa80b7a852f562`) · [ಬದಲಿಸಿ](`change`)

**Supervisor:** `help`

> brief, actions, plan, bill ಅಥವಾ status ಕಳುಹಿಸಿ. ಹೀಟ್ ದಾಖಲೆ: *H 7 SG 1450* (ಕೆಜಿ). ಭಾಷೆ ಬದಲಿಸಲು language ಕಳುಹಿಸಿ.
>  
> Buttons: [ಮೆನು](`menu`)

## Telugu (`te`)

**Supervisor:** `menu`

> నమస్కారం! *Sri Murugan Castings* · UrjaLens. ఈరోజు కరెంట్ ఆదా చేద్దాం.

> ఏం చూడాలి?
>  
> List: రోజు రిపోర్ట్ (`brief`) · ఈరోజు పనులు (`actions`) · హీట్ నమోదు (`log`) · తదుపరి రోజు ప్లాన్ (`plan`) · ఇప్పటి వరకు బిల్ (`bill`) · ఇప్పటి స్థితి (`status`) · భాష (`language`)

**Supervisor:** `brief`

> *రోజు రిపోర్ట్*  
చివరి ప్రొడక్షన్ రోజు · శుక్ర 27 నవంబర్  
కరెంట్: 1,363 kWh/t  
లక్ష్యం (Round-1 పద్ధతి): 1,387 · బేస్‌లైన్: 1,544 kWh/t  
వృథా: ₹3,006  
డెమో డేటాపై అంచనా వేసిన ఆదా (M&V), గత 30 రోజులు: ₹2,89,346  
డెమో · సిమ్యులేటెడ్ డేటా

> *ఇప్పటి అలర్ట్‌లు*  
*1. 15 నిమిషాల డిమాండ్: 1,824.5 kVA. శాండ్ ప్లాంట్, ఫర్నేస్‌ను కొంత గ్యాప్‌తో మొదలుపెట్టండి.*  
మళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం: ₹69,611/నెల
>  
> Buttons: [గమనించాను](`noted:max_demand:coincident_starts:2026-11-28`) · [అప్పగించండి](`assign:max_demand:coincident_starts:2026-11-28`)

> *2. గాలి లీక్: కంప్రెసర్ గాలిలో సుమారు 29.1%, షిఫ్ట్‌లో ~16.4 kW. లీకులు సరిచేసి, వాడని ఎయిర్ లైన్లు మూసేయండి.*  
ఆదా అవకాశం: ₹14,663/నెల
>  
> Buttons: [అయింది](`done:compressor_leak:compressor_leaks:2026-11-28`) · [అప్పగించండి](`assign:compressor_leak:compressor_leaks:2026-11-28`) · [తర్వాత](`later:compressor_leak:compressor_leaks:2026-11-28`)

> *3. హోల్డ్ 36 నిమి; లక్ష్యం 7. హీట్‌కు ముందే మోల్డ్‌లు సిద్ధం చేయండి.*  
ఆదా అవకాశం: ₹8,044/నెల
>  
> Buttons: [అయింది](`done:furnace_holding:furnace_holding:2026-11-28`) · [అప్పగించండి](`assign:furnace_holding:furnace_holding:2026-11-28`) · [తర్వాత](`later:furnace_holding:furnace_holding:2026-11-28`)

**Supervisor:** `plan`

> *తదుపరి ప్రొడక్షన్ రోజు · సోమ 30 నవంబర్*  
హీట్ ప్రారంభం (12): 06:00 07:10 08:20 10:00 11:10 12:20 13:30 14:40 15:50 17:00 18:20 19:30  
పీక్ నుంచి మార్చిన హీట్‌లు: 1  
మోల్డ్‌లు: 06:00 లోపు 4 హీట్‌లకు సిద్ధం, తర్వాత ప్రతి ~80 నిమిషాలకు 1  
ఆదా అవకాశం: ₹1,730/రోజు  
మోడల్ అంచనా
>  
> Buttons: [ఆమోదం](`approve:a1fa80b7a852f562`) · [మార్చండి](`change`)

**Supervisor:** `help`

> brief, actions, plan, bill లేదా status పంపండి. హీట్ నమోదు: *H 7 SG 1450* (కిలో). భాష మార్చడానికి language పంపండి.
>  
> Buttons: [మెనూ](`menu`)
