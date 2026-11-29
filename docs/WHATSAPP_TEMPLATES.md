# WhatsApp message templates (drafts)

**Status: drafts. None of these templates is registered with Meta, and no code sends them yet.** The copy is machine-drafted and awaits the same native-speaker review as [TRANSLATIONS.md](TRANSLATIONS.md).

**Sample values:** every number in the variable tables and sample blocks below comes from the frozen evidence capture (`docs/evidence/bot_transcripts.md` and `docs/evidence/api/*.json`, demo clock 28 Nov 2026 20:05 IST, data revision `rc5ebbfe8bff09a4`). They describe the **simulated** demo plant, not a real one.

## Why templates are needed

A WhatsApp business can send free-form messages (text, buttons, lists) only inside the **24-hour customer service window**, which opens or resets each time the user messages the business. Everything UrjaLens sends on its own schedule falls outside that window on a normal morning: the daily brief, the evening plan, real-time waste alerts and the weekly owner summary. Outside the window Meta delivers only pre-approved **template messages** ([Meta, template fundamentals](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview)).

Each template below is a one-message entry point. When the user taps a quick-reply button, WhatsApp sends a `button` message with the payload, the service window opens, and the existing bot (`bot.handle`) answers with its normal interactive messages. The webhook adapter already maps template quick replies (`type: "button"`, `button.payload`) to `button_id`.

## Cost and lead time

- **Price.** Meta charges per delivered template by category and recipient country. For Indian numbers a **utility** template costs about **₹0.115** per message plus 18% GST, against about ₹0.86 for marketing ([ChatMaxima, India rates](https://chatmaxima.com/whatsapp-api-pricing/india/); [Manifest, 2026 pricing](https://blog.getmanifest.ai/whatsapp-business-api-pricing-2026/); source S14 in `reviews/kiro.md`). Content was rephrased for compliance with licensing restrictions.
- **Change on 1 Oct 2026.** Meta's pricing page now says utility templates sent inside an open service window are charged at the regular rate (they were free from July 2025). Free-form service messages, which include every bot reply, are free only for the first 1,000 per business phone number per month, and Meta charges from the 1,001st; the free tier resets monthly and does not roll over ([Meta, pricing](https://developers.facebook.com/docs/whatsapp/pricing), updated 18 Nov 2026). A click-to-chat QR or `wa.me` link is not a Click-to-WhatsApp ad, so it does not open Meta's free entry point window. Re-check the rate card before quoting a figure.
- **Per plant.** About 1 brief + 1 plan + 2 alerts per production day, plus 1 weekly summary, is roughly 110 templates per recipient per month: about ₹13 + GST. With an owner and a supervisor, about ₹30 a month per plant. One plant's bot replies fit inside the 1,000 free service messages per month.
- **At cluster scale.** The free tier is per business phone number, not per plant. One UrjaLens number serving many plants shares one free tier, so bot replies beyond 1,000 a month across all those plants are charged at the service rate. The business model must price these replies, or use one number per plant or per small group of plants.
- **Approval.** Meta states a review decision can take up to 24 hours ([Blueticks, summarising Meta's review page](https://blueticks.co/blog/whatsapp-template-approval-time-bottlenecks)). Each language is a separate submission under the same template name, so 4 templates × 5 languages = 20 reviews. Allow 2–3 working days before a demo for rejections and resubmission. Meta can also re-categorise a utility template as marketing if the wording reads as promotional, so keep the copy factual.

Content was rephrased for compliance with licensing restrictions.

## Opt-in

Meta requires opt-in **from the recipient** before a business messages them. The opt-in must say that the person is opting in to messages, name the business they will come from, and comply with local law; opt-out requests must be honoured ([Meta, getting opt-in](https://developers.facebook.com/docs/whatsapp/overview/getting-opt-in), updated 16 Jun 2026). An owner adding a supervisor's number on that supervisor's behalf does not meet this. Content was rephrased for compliance with licensing restrictions.

How UrjaLens collects it, per supervisor and owner:

1. **Click-to-chat QR on the panel** (preferred). A sticker on the furnace or LT panel reads, in the supervisor's language, *"Get UrjaLens energy messages for <plant> on WhatsApp: daily brief, alerts and plan approvals. Scan and send Hi. Send STOP anytime to stop."* The QR is a `wa.me/<number>?text=Hi` link. The supervisor's own first message is the opt-in, and it also opens the 24-hour service window.
2. **Signed onboarding line** (fallback, e.g. no smartphone camera at hand). The onboarding sheet carries one line per person: *"I agree to receive WhatsApp messages from UrjaLens about <plant>'s energy use (daily brief, alerts, plan approvals) on <number>. I can send STOP at any time."* with name, number, signature and date. The plant enters it through the data layer (`record_opt_in(phone, ts)`).

What the bot does (`api/urjalens_api/bot`):

- The phone's **own first message** (any text, e.g. the QR's *Hi*) or an explicit **START** records consent with a timestamp: store meta `bot.optin.<phone>` = `{opted_in, ts, source}` with source `first_message` or `start`, plus `data.record_opt_in(phone, ts)` when the adapter provides it. The bot adds a one-time confirmation that names UrjaLens and the plant and explains STOP (`optin_confirm`) to its first reply, or as a separate message after START.
- **STOP** withdraws consent (`source: stop`, plus `data.record_opt_out(phone, ts)` when provided) and the bot confirms (`optout_confirm`). After STOP only START turns messages back on; other messages are still answered and do not re-subscribe.
- **Business-initiated messages** (the 07:30 brief, the evening plan, alerts, the weekly summary) go only to phones where `bot.opted_in(data, phone)` is true. `render_daily_brief` and `render_plan` return nothing otherwise; the template sender must check the same function before every send.
- **Replies** to a person's own messages are unaffected by opt-in.
- The demo simulator follows the same rule: the judge's first message counts as the opt-in and shows the confirmation.
- STOP/START keywords are whole messages: *stop, unsubscribe, நிறுத்து, बंद करो, रोको, ನಿಲ್ಲಿಸಿ, ఆపండి, ఆపు* / *start, subscribe, தொடங்கு, शुरू करो, चालू करो, ಆರಂಭಿಸಿ, ప్రారంభించండి*.
- Keep the opt-in timestamp per phone for the pilot's DPDP consent record, and name each supervisor's opt-in in the LOI.

## Rules applied to every draft

- Category **Utility**: each message is an update about the plant's own energy account, not a promotion.
- Body ≤ 1,024 characters. Quick-reply button text ≤ 25 characters. No header; footer `UrjaLens` (≤ 60).
- The body starts and ends with fixed text, variables are never adjacent, and each variable is a single line (Meta rejects newlines and tabs inside variables).
- Positional variables `{{1}}` … in Meta syntax. Every submission needs sample values; the samples below come from the frozen evidence capture (simulated plant).
- Send only to phones that have opted in (see [Opt-in](#opt-in)).
- Numbers use Western digits with Indian grouping, for kWh as for rupees (`3,77,546 kWh`, `₹2,89,476`). Dates use the bot's local short date (`short_date`), e.g. `Mon 30 Nov`, `திங்கள் 30 நவம்பர்`.
- Quick-reply **payloads are set at send time** (`components: [{type: "button", sub_type: "quick_reply", index: "0", parameters: [{type: "payload", payload: "approve:<plan_id>"}]}]`), so one registered button can carry a plan id or finding id.
- Language codes: `en`, `ta`, `hi`, `kn`, `te`.

---

## 1. `daily_brief`

**Category:** Utility · **Sent:** 07:30 on production days · **Recipient:** owner and supervisor

The brief leads with the figure the supervisor controls (R2K14): furnace kWh per liquid tonne against the grade targets. The plant-level kWh per good tonne and its baseline stay in the in-session brief behind *Full brief*. The site target is an owner figure and appears only in the owner's weekly summary.

| Variable | Meaning | Source | Sample (sample from the frozen evidence capture) |
| --- | --- | --- | --- |
| `{{1}}` | Plant name | `plant().name` | Sri Murugan Castings |
| `{{2}}` | Last production day, local short date | `daily_brief().date` | Fri 27 Nov |
| `{{3}}` | Furnace kWh per liquid tonne on that day | `furnace_kwh_per_t_liquid` | 611 |
| `{{4}}` | Grade targets, kWh per liquid tonne | `furnace_targets_kwh_per_t` | FG 600, SG 625 |
| `{{5}}` | Wasted on that day | `wasted_rs` | ₹3,006 |
| `{{6}}` | Top current alert, one line in the recipient's language | first of `top_actions`, rendered by `_finding` | 15-min demand 1,824.5 kVA: demand-charge risk if repeated ₹69,611/month |
| `{{7}}` | Data label | `provenance` → `source_*` | Demo · simulated data |

**Buttons (quick reply):** Full brief → `brief` · Today's actions → `actions`

| Lang | Body | Buttons |
| --- | --- | --- |
| en | \*Daily brief\* · {{1}}<br>Last production day: {{2}}<br>Furnace: {{3}} kWh/t liquid (grade targets {{4}})<br>Wasted: {{5}}<br>Top alert: {{6}}<br>Data: {{7}}. Tap a button for details. | Full brief · Today's actions |
| ta | \*தின அறிக்கை\* · {{1}}<br>கடைசி உற்பத்தி நாள்: {{2}}<br>ஃபர்னஸ்: {{3}} kWh/t உருகிய உலோகம் (கிரேடு இலக்குகள் {{4}})<br>வீணான தொகை: {{5}}<br>முக்கிய எச்சரிக்கை: {{6}}<br>தரவு: {{7}}. விவரங்களுக்கு கீழே உள்ள பட்டனை அழுத்துங்கள். | முழு அறிக்கை · இன்றைய வேலை |
| hi | \*रोज़ की रिपोर्ट\* · {{1}}<br>पिछला प्रोडक्शन दिन: {{2}}<br>फर्नेस: {{3}} kWh/t लिक्विड मेटल (ग्रेड लक्ष्य {{4}})<br>बर्बादी: {{5}}<br>मुख्य अलर्ट: {{6}}<br>डेटा: {{7}}। पूरी जानकारी के लिए नीचे बटन दबाएँ। | पूरी रिपोर्ट · आज के काम |
| kn | \*ದಿನದ ವರದಿ\* · {{1}}<br>ಕೊನೆಯ ಪ್ರೊಡಕ್ಷನ್ ದಿನ: {{2}}<br>ಫರ್ನೇಸ್: {{3}} kWh/t ಕರಗಿದ ಲೋಹ (ಗ್ರೇಡ್ ಗುರಿ {{4}})<br>ವ್ಯರ್ಥ: {{5}}<br>ಮುಖ್ಯ ಎಚ್ಚರಿಕೆ: {{6}}<br>ಡೇಟಾ: {{7}}. ವಿವರಗಳಿಗೆ ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ. | ಪೂರ್ಣ ವರದಿ · ಇಂದಿನ ಕೆಲಸ |
| te | \*రోజు రిపోర్ట్\* · {{1}}<br>చివరి ప్రొడక్షన్ రోజు: {{2}}<br>ఫర్నేస్: {{3}} kWh/t కరిగిన లోహం (గ్రేడ్ లక్ష్యాలు {{4}})<br>వృథా: {{5}}<br>ముఖ్య అలర్ట్: {{6}}<br>డేటా: {{7}}. వివరాలకు కింది బటన్ నొక్కండి. | పూర్తి రిపోర్ట్ · ఈరోజు పనులు |

**Sample (en), from the frozen evidence capture (simulated):**

```text
*Daily brief* · Sri Murugan Castings
Last production day: Fri 27 Nov
Furnace: 611 kWh/t liquid (grade targets FG 600, SG 625)
Wasted: ₹3,006
Top alert: 15-min demand 1,824.5 kVA: demand-charge risk if repeated ₹69,611/month
Data: Demo · simulated data. Tap a button for details.
UrjaLens
[Full brief] [Today's actions]
```

## 2. `tomorrow_plan`

**Category:** Utility · **Sent:** 20:00 before each production day, or when the Scheduler's "Send to supervisor" is used outside the service window · **Recipient:** supervisor (approval), owner (copy)

| Variable | Meaning | Source | Sample (sample from the frozen evidence capture) |
| --- | --- | --- | --- |
| `{{1}}` | Plan day, local short date | `tomorrow_plan(plan_id).day` | Mon 30 Nov |
| `{{2}}` | Number of heats | `n_heats` | 12 |
| `{{3}}` | Start times | `starts` (HH:MM, space-separated) | 06:00 07:15 08:30 09:50 11:05 12:20 13:35 14:50 16:05 17:20 18:35 19:50 |
| `{{4}}` | Mould readiness | `mould_ready` (as in the bot's `plan_moulds` line) | 4 heats ready by 06:00, then 1 every ~80 min |
| `{{5}}` | Saving per day, or "not estimated" | `saving_rs_day` | ₹1,088 |
| `{{6}}` | Data label | `provenance` | model estimate |

**Buttons (quick reply):** Approve → `approve:<plan_id>` · View plan → `plan:<plan_id>`

The plan day may be after a closed Sunday, so the title says "Production plan" and the date, never "Tomorrow". **Integration requirement:** the sender must record the plan id as shown to that phone (for example by calling `render_plan(data, phone, plan_id)` and discarding the free-form output), because the bot approves only a plan id the phone was shown. `render_plan` returns nothing, and records nothing, for a phone that has not opted in; do not send the template to that phone.

| Lang | Body | Buttons |
| --- | --- | --- |
| en | \*Production plan · {{1}}\*<br>{{2}} heats. Starts: {{3}}<br>Moulds: {{4}}<br>Estimated saving: {{5}} per day ({{6}}).<br>Please approve or change it before the shift. | Approve · View plan |
| ta | \*உற்பத்தி திட்டம் · {{1}}\*<br>{{2}} ஹீட்கள். தொடக்கம்: {{3}}<br>மோல்டுகள்: {{4}}<br>கணித்த சேமிப்பு: நாளுக்கு {{5}} ({{6}}).<br>ஷிஃப்ட்டுக்கு முன் ஒப்புதல் தாருங்கள் அல்லது மாற்றுங்கள். | ஒப்புதல் · திட்டத்தைப் பார் |
| hi | \*प्रोडक्शन प्लान · {{1}}\*<br>{{2}} हीट। शुरुआत: {{3}}<br>मोल्ड: {{4}}<br>अनुमानित बचत: {{5}} प्रति दिन ({{6}})।<br>शिफ्ट से पहले मंज़ूर करें या बदलें। | मंज़ूर · प्लान देखें |
| kn | \*ಪ್ರೊಡಕ್ಷನ್ ಪ್ಲಾನ್ · {{1}}\*<br>{{2}} ಹೀಟ್‌ಗಳು. ಆರಂಭ: {{3}}<br>ಮೋಲ್ಡ್: {{4}}<br>ಅಂದಾಜು ಉಳಿತಾಯ: ದಿನಕ್ಕೆ {{5}} ({{6}}).<br>ಶಿಫ್ಟ್‌ಗೆ ಮೊದಲು ಒಪ್ಪಿಗೆ ನೀಡಿ ಅಥವಾ ಬದಲಿಸಿ. | ಒಪ್ಪಿಗೆ · ಪ್ಲಾನ್ ನೋಡಿ |
| te | \*ప్రొడక్షన్ ప్లాన్ · {{1}}\*<br>{{2}} హీట్‌లు. ప్రారంభం: {{3}}<br>మోల్డ్‌లు: {{4}}<br>అంచనా ఆదా: రోజుకు {{5}} ({{6}}).<br>షిఫ్ట్‌కు ముందే ఆమోదించండి లేదా మార్చండి. | ఆమోదం · ప్లాన్ చూడండి |

**Sample (ta), from the frozen evidence capture (simulated; plan `3e6c01e2eaf23165`):**

```text
*உற்பத்தி திட்டம் · திங்கள் 30 நவம்பர்*
12 ஹீட்கள். தொடக்கம்: 06:00 07:15 08:30 09:50 11:05 12:20 13:35 14:50 16:05 17:20 18:35 19:50
மோல்டுகள்: 06:00-க்குள் 4 ஹீட்டுக்கு தயார், பிறகு ~80 நிமிடத்துக்கு 1
கணித்த சேமிப்பு: நாளுக்கு ₹1,088 (மாடல் கணிப்பு).
ஷிஃப்ட்டுக்கு முன் ஒப்புதல் தாருங்கள் அல்லது மாற்றுங்கள்.
UrjaLens
[ஒப்புதல்] [திட்டத்தைப் பார்]
```

## 3. `waste_alert`

**Category:** Utility · **Sent:** when a detective fires above the alert threshold · **Recipient:** supervisor

| Variable | Meaning | Source | Sample (sample from the frozen evidence capture) |
| --- | --- | --- | --- |
| `{{1}}` | When, local short date and time | evidence end | Sat 28 Nov, 08:48 |
| `{{2}}` | Finding, one line in the recipient's language | `_finding(finding, lang)` | Hold reached 36 min; target 7. Please check the cause (e.g. moulds not ready) before the next heat. |
| `{{3}}` | Money label: potential saving (`kind == "opportunity"`) or demand-charge risk if repeated (`kind == "risk"`) | `action_body` / `risk_body` wording | Potential saving |
| `{{4}}` | ₹ per month | `rs_per_month` | ₹8,031 |
| `{{5}}` | Data label | `provenance` | Demo · simulated data |

**Buttons (quick reply):** Show actions → `actions` · Assign → `assign:<finding id>`

The template has no Done button: a Done tap needs the action card, which the bot sends in-session after "Show actions". Risks then get Noted / Assign there.

| Lang | Body | Buttons |
| --- | --- | --- |
| en | \*Energy alert\* · {{1}}<br>{{2}}<br>{{3}}: {{4}}/month<br>Data: {{5}}. Tap a button to act. | Show actions · Assign |
| ta | \*மின்சார எச்சரிக்கை\* · {{1}}<br>{{2}}<br>{{3}}: மாதம் {{4}}<br>தரவு: {{5}}. நடவடிக்கைக்குப் பட்டனை அழுத்துங்கள். | வேலைகளைப் பார் · ஒப்படை |
| hi | \*बिजली अलर्ट\* · {{1}}<br>{{2}}<br>{{3}}: {{4}}/महीना<br>डेटा: {{5}}। कार्रवाई के लिए बटन दबाएँ। | काम देखें · सौंपें |
| kn | \*ವಿದ್ಯುತ್ ಎಚ್ಚರಿಕೆ\* · {{1}}<br>{{2}}<br>{{3}}: {{4}}/ತಿಂಗಳು<br>ಡೇಟಾ: {{5}}. ಕ್ರಮಕ್ಕೆ ಬಟನ್ ಒತ್ತಿ. | ಕೆಲಸ ನೋಡಿ · ವಹಿಸಿ |
| te | \*కరెంట్ అలర్ట్\* · {{1}}<br>{{2}}<br>{{3}}: {{4}}/నెల<br>డేటా: {{5}}. చర్య కోసం బటన్ నొక్కండి. | పనులు చూడండి · అప్పగించండి |

Labels for `{{3}}`: en *Potential saving* / *Demand-charge risk if repeated*; ta *சேமிக்கலாம்* / *மீண்டும் நடந்தால் டிமாண்ட் கட்டண அபாயம்*; hi *संभावित बचत* / *दोबारा हुआ तो डिमांड चार्ज का जोखिम*; kn *ಉಳಿಸಬಹುದು* / *ಮತ್ತೆ ಆದರೆ ಡಿಮಾಂಡ್ ಶುಲ್ಕದ ಅಪಾಯ*; te *ఆదా అవకాశం* / *మళ్లీ జరిగితే డిమాండ్ చార్జ్ ప్రమాదం*. If Meta rejects the label as a variable, register `waste_alert` and `demand_risk_alert` separately with the label as fixed text.

**Sample (en), from the frozen evidence capture (simulated; heat 20261128-02):**

```text
*Energy alert* · Sat 28 Nov, 08:48
Hold reached 36 min; target 7. Please check the cause (e.g. moulds not ready) before the next heat.
Potential saving: ₹8,031/month
Data: Demo · simulated data. Tap a button to act.
UrjaLens
[Show actions] [Assign]
```

## 4. `weekly_owner_summary`

**Category:** Utility · **Sent:** Monday 08:00 · **Recipient:** owner

| Variable | Meaning | Source | Sample (sample from the frozen evidence capture) |
| --- | --- | --- | --- |
| `{{1}}` | Plant name | `plant().name` | Sri Murugan Castings |
| `{{2}}` | Week, local short dates | Monday–Saturday of the past week | Mon 23 Nov – Sat 28 Nov |
| `{{3}}` | Electricity used | sum of daily kWh | 94,213 |
| `{{4}}` | Estimated bill for the week | energy + pro-rata demand | ₹10,24,851 |
| `{{5}}` | kWh per good tonne | ratio of sums over production days | 1,405 |
| `{{6}}` | Plant target (set by owner) | `target_sec` | 1,400 |
| `{{7}}` | Highest 15-min demand | max MD | 1,824.5 |
| `{{8}}` | Billable demand so far this month | `bill().billable_kva` | 1,824 |
| `{{9}}` | Open actions | count of open opportunities | 4 |
| `{{10}}` | Savings estimated by M&V over the usable reporting days (the day count is `verified_days`) | `verified_saving_rs_month` | ₹2,89,476 |
| `{{11}}` | Data label | `provenance` | Demo · simulated data |

**Buttons (quick reply):** Bill so far → `bill` · Daily brief → `brief`

| Lang | Body | Buttons |
| --- | --- | --- |
| en | \*Weekly energy summary\* · {{1}}<br>Week: {{2}}<br>Electricity: {{3}} kWh · {{4}}<br>Energy per tonne: {{5}} kWh/t (plant target {{6}})<br>Max demand: {{7}} kVA (billed on {{8}} kVA)<br>Open actions: {{9}} · Estimated savings (M&V): {{10}}<br>Data: {{11}}. Tap a button for details. | Bill so far · Daily brief |
| ta | \*வார மின்சார சுருக்கம்\* · {{1}}<br>வாரம்: {{2}}<br>மின்சாரம்: {{3}} kWh · {{4}}<br>டன்னுக்கு மின்சாரம்: {{5}} kWh/t (ஆலை இலக்கு {{6}})<br>அதிகபட்ச டிமாண்ட்: {{7}} kVA (பில் {{8}} kVA-க்கு)<br>நிலுவை வேலைகள்: {{9}} · கணித்த சேமிப்பு (M&V): {{10}}<br>தரவு: {{11}}. விவரங்களுக்கு பட்டனை அழுத்துங்கள். | இதுவரை பில் · தின அறிக்கை |
| hi | \*हफ़्ते का बिजली सारांश\* · {{1}}<br>हफ़्ता: {{2}}<br>बिजली: {{3}} kWh · {{4}}<br>प्रति टन बिजली: {{5}} kWh/t (प्लांट लक्ष्य {{6}})<br>मैक्स डिमांड: {{7}} kVA (बिल {{8}} kVA पर)<br>बाकी काम: {{9}} · अनुमानित बचत (M&V): {{10}}<br>डेटा: {{11}}। पूरी जानकारी के लिए बटन दबाएँ। | अब तक का बिल · रोज़ की रिपोर्ट |
| kn | \*ವಾರದ ವಿದ್ಯುತ್ ಸಾರಾಂಶ\* · {{1}}<br>ವಾರ: {{2}}<br>ವಿದ್ಯುತ್: {{3}} kWh · {{4}}<br>ಟನ್‌ಗೆ ವಿದ್ಯುತ್: {{5}} kWh/t (ಪ್ಲಾಂಟ್ ಗುರಿ {{6}})<br>ಗರಿಷ್ಠ ಡಿಮಾಂಡ್: {{7}} kVA (ಬಿಲ್ {{8}} kVAಗೆ)<br>ಬಾಕಿ ಕೆಲಸ: {{9}} · ಅಂದಾಜು ಉಳಿತಾಯ (M&V): {{10}}<br>ಡೇಟಾ: {{11}}. ವಿವರಗಳಿಗೆ ಬಟನ್ ಒತ್ತಿ. | ಇಲ್ಲಿಯವರೆಗಿನ ಬಿಲ್ · ದಿನದ ವರದಿ |
| te | \*వారపు కరెంట్ సారాంశం\* · {{1}}<br>వారం: {{2}}<br>కరెంట్: {{3}} kWh · {{4}}<br>టన్నుకు కరెంట్: {{5}} kWh/t (ప్లాంట్ లక్ష్యం {{6}})<br>గరిష్ఠ డిమాండ్: {{7}} kVA (బిల్ {{8}} kVAకు)<br>పెండింగ్ పనులు: {{9}} · అంచనా ఆదా (M&V): {{10}}<br>డేటా: {{11}}. వివరాలకు బటన్ నొక్కండి. | ఇప్పటి వరకు బిల్ · రోజు రిపోర్ట్ |

**Sample (en), from the frozen evidence capture (simulated):**

```text
*Weekly energy summary* · Sri Murugan Castings
Week: Mon 23 Nov – Sat 28 Nov
Electricity: 94,213 kWh · ₹10,24,851
Energy per tonne: 1,405 kWh/t (plant target 1,400)
Max demand: 1,824.5 kVA (billed on 1,824 kVA)
Open actions: 4 · Estimated savings (M&V): ₹2,89,476
Data: Demo · simulated data. Tap a button for details.
UrjaLens
[Bill so far] [Daily brief]
```

How the weekly sample was put together: 79,345 kWh on 23–27 Nov (`api/mv.json` → `scatter`) plus 14,868 kWh on 28 Nov to the demo clock (bot `status` reply); the bill is that kWh at November's average energy rate (₹31,54,382 ÷ 3,77,546 kWh) plus 6/28 of November's ₹11,09,291 demand charge; kWh per good tonne is 23–27 Nov at the assumed 65% yield; the plant target 1,400 is an illustrative owner entry; MD and billable kVA are from the bill reply; open actions and M&V savings from `api/actions_24h.json` and the brief.

Eleven variables is a high ratio for Meta's review. If it is rejected for "too many variables", drop `{{9}}` and `{{10}}` into the in-session reply behind the Daily brief button.

## Before registering

1. Native-speaker review of every body and button (Tamil first).
2. Confirm the category stays Utility after Meta's review, and that the rate card still shows the utility price above.
3. Build the sender: render variables from BotData in the recipient's language, set quick-reply payloads at send time, record the plan id as shown, and fall back to free-form messages when the service window is open.
4. Collect recipient opt-in per phone (click-to-chat QR or a signed onboarding line naming UrjaLens, see [Opt-in](#opt-in)), keep the timestamp, and check `bot.opted_in(data, phone)` before every template send. Honour STOP.
5. Re-check every sample value above against the evidence capture current at registration time.
