"""Regenerate the sole bot-owned docs file: python api/tests/bot/review_sheet.py."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "api/urjalens_api"))
sys.path.insert(0, str(Path(__file__).parent))

from bot import handle
from bot.i18n import LANGUAGES, MONTHS, TEMPLATES, WEEKDAYS
from bot.limits import validate_templates
from fake_data import FakeBotData

PHONE = "919876543210"
GREETING = dict(en="hi", ta="வணக்கம்", hi="नमस्ते", kn="ನಮಸ್ಕಾರ", te="నమస్కారం")
NAMES = dict(en="English", ta="Tamil", hi="Hindi", kn="Kannada", te="Telugu")

CHANGELOG = [
    ("29 Nov 2026 (round 2, WP-B3)", [
        "Brief (R2K14): *Round-1* removed from every language. `brief_body` is split into `brief_head`, the furnace line `brief_furnace` (*Furnace: 612 kWh/t liquid (grade targets FG 600, SG 625)*, from `furnace_kwh_per_t_liquid` and `furnace_targets_kwh_per_t`), `brief_furnace_targets` (targets only, when the day's furnace figure is missing) and `brief_body` (*Plant: … kWh/t good · Baseline: … kWh/t*). The twin-derived site target is no longer in the supervisor brief. Without targets the furnace line is omitted. The M&V line names its basis: *Savings estimated on demo data (M&V), 26 usable days* (was *last 30 days*; the value is the sum over the usable reporting days, `verified_days`).",
        "Opt-in (R2K15): new `optin_confirm` and `optout_confirm`, both naming UrjaLens. A phone's own first message, or START, records consent with a timestamp; the first reply carries the one-time confirmation (START replies with it and the menu). STOP withdraws consent; only START turns it back on. `start` is no longer a menu alias.",
        "Bill (R2K23): `bill_body` is split into `bill_head`, `bill_peak` (*Peak kWh (+25%)*), `bill_night` (*Night kWh (-5%)*), `bill_body`, `bill_tax_excluded` (*Electricity tax: not included*) and `bill_tariff`. All numbers, kWh included, now use Indian grouping (3,77,683).",
        "Translations (R2K24): KN `source_modelled` *ಮಾಡೆಲ್ ಅಂದಾಜು* (ಮಾದರಿ also means sample). `finding.compressor_night` keeps the condition: TA *பாதுகாப்பாக இருந்தால் ஆஃப் செய்யுங்கள்*, KN *ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಆಫ್ ಮಾಡಿ*, TE *సురక్షితమైతే ఆఫ్ చేయండి*; HI *सुरक्षित हो तो बंद करें* was already conditional. Typed *Log heat H 7 SG 1450*, *Tomorrow’s plan* and *Next production day* are accepted.",
        "Wording (R2-D18, R2A12, R2SOL22): `log_instructions` and `log_failed` say heats are detected from furnace power. `finding.furnace_holding` and `hold_note` ask the supervisor to check the cause (e.g. moulds not ready) instead of implying it. `finding.compressor_leaks` gives the share of compressor *power* as an electrical proxy with no airflow measured, not a share of *output*.",
        "Heat-log preview (P3 contract): `log_preview` when the receipt has `saved_to_plant_log: false` (or `preview: true`): *Demo preview only: not written to the shared plant log.*",
        "Live status: new `state_melt_tail` (*Melting (final stage)*), `state_tap` (*Tapping*) and `state_idle` (*Idle*, previously shown as Off). Unknown states show *Not available*, never Holding.",
    ]),
    ("28 Nov 2026", [
        "Plans by id (D9): the Scheduler sends `plan:<plan_id>`; Approve sends `approve:<plan_id>` and approves exactly the plan that phone was shown. Expired or unseen ids get `plan_stale`.",
        "Day wording (D9, A12): local short dates replace ISO dates everywhere (`Fri 27 Nov`, `வெள்ளி 27 நவம்பர்`, `शुक्र 27 नवंबर`, `ಶುಕ್ರ 27 ನವೆಂಬರ್`, `శుక్ర 27 నవంబర్`). The plan header reads *Next production day* when the plan rolls over a closed day, otherwise *Tomorrow*. The brief reads *Last production day*. New `plan_tomorrow`, `plan_next_day`; menu row `plan` renamed *Next day plan*.",
        "Plan adds a mould-readiness line (`plan_moulds`, F20f), a null-saving line (`plan_saving_none`) and a custom-plan line (`plan_custom`). `plan_body` gains `{heading}` and `{n_heats}`; the saving moved to `plan_saving`.",
        "Risks (D3, F20e): `risk_body`, `risk_alert_body`, button `noted` and `noted_body`. A demand spike shows *Demand-charge risk if repeated* with Noted / Assign, no Done or Later.",
        "Finding copy (D4, D1): `finding.cooling_night` is an after-run interlock check against the furnace maker's coil-cooling requirement, with no switch-off instruction. `finding.compressor_leaks` is an in-shift estimate. `finding.apfc_stage` is TN HT information: no PF charge until PF < 0.90.",
        "Heat log in kg (F20c): `H 7 SG 1450`, `H7 SG 1450kg`, `7 FG 1480 kg` and the Round-1 order `H7 1480 SG500` are accepted; a value above 100 is kg. `log_instructions`, `log_invalid` and `help` show kg examples.",
        "New `bill` intent and menu row (F20d): `bill_body`, `bill_floor_note`, `bill_unavailable`.",
        "Brief wording: *Target (Round-1 practice)*, *Savings estimated on demo data (M&V), last 30 days* (replaces *Verified savings*), and an `alerts_now` header before the action bubbles (A12, S22).",
        "F21: TA `assigned_body` is now *வேலை ஒப்படைக்கப்பட்டது: {owner}*, so the owner label is never doubled (was *மின்சாரப் பிரிவு பிரிவுக்கு*).",
        "F22: genitive channel names `channel_gen.*` feed the profile findings: HI *लाइटों की*, KN *ಲೈಟ್‌ಗಳ*, TE *లైట్ల*, TA *விளக்குகளின்*. The unused nominative `channel.*` keys were removed.",
        "F23: TA `assign` ஒப்படை; TE `source_assumption` ఊహ; TA `source_simulated` சிமுலேஷன் தரவு, `source_modelled` மாடல் கணிப்பு; HI `source_assumption` धारणा; KN `language_saved` ಕನ್ನಡ ಆಯ್ಕೆಯಾಗಿದೆ.",
        "kiro.md 3b: HI greeting *आइए, आज बिजली बचाएँ।*; TE polite buttons అప్పగించండి / మార్చండి; TA demand action as a plain negative instruction; KN *ಫರ್ನೇಸನ್ನು*; TA profile finding uses கரண்ட்.",
    ]),
]


def render(message):
    lines = ["UrjaLens:", message["text"]]
    if "buttons" in message:
        lines.append(" ".join("[" + b["title"] + "]" for b in message["buttons"]))
    if "list" in message:
        lines.append("[" + message["list"]["title"] + "] → " + " | ".join(r["title"] for r in message["list"]["rows"]))
    return lines + [""]


def transcript(lang):
    """Saturday 28 Nov evening: first message (opt-in confirmation), brief, a
    risk, a kg heat log, the Scheduler's plan by id (rolls over Sunday),
    approval, the bill and STOP."""
    data = FakeBotData(risk_first=True).saturday()
    plan_id = data.optimise(n_heats=10, starts=[f"2026-11-30T{h:02}:30:00+05:30" for h in range(7, 17)], saving_rs_day=5180.0, heats_moved_out_of_peak=3)
    risk_id = data.findings[0]["id"]
    steps = [
        {"text": GREETING[lang], "lang": lang},
        {"button_id": "brief"},
        {"button_id": "noted:" + risk_id},
        {"text": "H 7 SG 1450"},
        {"button_id": "plan:" + plan_id},
        {"button_id": "approve:" + plan_id},
        {"button_id": "bill"},
        {"text": "STOP"},
    ]
    lines = []
    for step in steps:
        lines += ["Supervisor: " + (step.get("text") or "[" + step["button_id"] + "]"), ""]
        for message in handle({"phone": PHONE, **step}, data):
            lines += render(message)
    return "\n".join(lines).rstrip()


def review_sheet():
    result = validate_templates()
    lines = [
        "# UrjaLens WhatsApp translation review", "",
        "**Machine-drafted, awaiting native-speaker review.** No locale has had a native-speaker review yet.", "",
        "All five languages use Western digits and Indian rupee grouping. Placeholders in braces are filled from BotData; do not translate their names. WhatsApp *bold* markers are intentional. Lengths count Unicode codepoints, including vowel marks and combining characters.", "",
        f"Limits validation: **PASS — {result['templates']} message IDs × {result['languages']} languages = {result['renderings']} template renderings**. Body ≤ 1,024; reply buttons ≤ 3 with titles ≤ 20; list button title ≤ 20; rows ≤ 10 with titles ≤ 24 and descriptions ≤ 72. Tests also validate fully composed brief, action, risk, alert, 13-heat plan and bill messages for every detective key in every language.", "",
        "Business-initiated messages (scheduled brief, plan, alerts) need approved Meta templates outside the 24-hour service window. Drafts: [WHATSAPP_TEMPLATES.md](WHATSAPP_TEMPLATES.md).", "",
        "## Changelog", "",
    ]
    for day, items in CHANGELOG:
        lines += [f"### {day}", ""] + [f"- {item}" for item in items] + [""]
    lines += [
        "## Native-speaker priorities", "",
        "1. Confirm spoken shop-floor wording for furnace, heat, mould readiness, holding, after-run interlock, coil cooling, capacitor fuses and compressor leaks. Check Kannada/Telugu loanwords especially.",
        "2. Preserve the cooling safety meaning: the message asks maintenance for an interlock check against the furnace maker's requirement. It must never read as an instruction to switch cooling off.",
        "3. Keep three kinds of money apart: a potential saving, a demand-charge *risk* (a past spike that may recur) and a saving *estimated on demo data*. None of them is a meter-verified saving, and a Done tap is not a measurement.",
        "4. Check the new date names (table below), *Next production day* / *Last production day* and the bill terms (billing floor, demand charge, PF penalty, peak and night kWh, electricity tax).",
        "5. Read every button title on a cheap phone. Keep codepoint limits after any edits; do not add emoji or bold to titles.",
        "6. Review help text, language confirmations and natural tone with a shift supervisor; commands and grade codes stay in Latin script.",
        "7. Round-2 strings needing a native check first: the opt-in and STOP replies (`optin_confirm`, `optout_confirm`: must read as consent to messages from UrjaLens), *kWh/t liquid* and *kWh/t good* in the brief (TA உருகிய உலோகம் / நல்ல காஸ்டிங், HI लिक्विड मेटल / अच्छी कास्टिंग, KN ಕರಗಿದ ಲೋಹ / ಉತ್ತಮ ಕಾಸ್ಟಿಂಗ್, TE కరిగిన లోహం / మంచి కాస్టింగ్), the *electrical proxy, no airflow measured* phrase, the loanwords *Idle* (ஐடில், आइडल, ಐಡಲ್, ఐడిల్) and *Tapping*, the preview receipt, and the vernacular STOP/START keywords (நிறுத்து, बंद करो, ನಿಲ್ಲಿಸಿ, ఆపండి / தொடங்கு, शुरू करो, ಆರಂಭಿಸಿ, ప్రారంభించండి).", "",
        "## Dates", "",
        "Format: weekday, day number, month (`short_date`). The bill uses month and year.", "",
        "| | " + " | ".join(lang.upper() for lang in LANGUAGES) + " |",
        "| --- | " + " | ".join("---" for _ in LANGUAGES) + " |",
    ]
    for i, name in enumerate(("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")):
        lines.append(f"| {name} | " + " | ".join(WEEKDAYS[lang][i] for lang in LANGUAGES) + " |")
    for i, name in enumerate(("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")):
        lines.append(f"| {name} | " + " | ".join(MONTHS[lang][i] for lang in LANGUAGES) + " |")
    lines += ["", "## Message templates", ""]

    def cell(value):
        return value.replace("|", "&#124;").replace("\n", "<br>")
    for key, translations in TEMPLATES.items():
        lines += ["### `" + key + "`", "", "| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |", "| --- | --- | --- | --- | --- |", "| " + " | ".join(cell(translations[lang]) for lang in LANGUAGES) + " |", ""]
    lines += ["## Rendered sample conversations", "", "Fixture data is simulated and labelled in the messages. Plan savings are modelled. The clock is Saturday 28 Nov 2026, 17:49, so the Scheduler's 10-heat plan is for Monday 30 Nov (Sunday closed). Button IDs appear in the supervisor inputs to make each flow reproducible.", ""]
    for lang in LANGUAGES:
        lines += ["### " + NAMES[lang], "", "```text", transcript(lang), "```", ""]
    lines += [
        "## Integration and limits", "",
        "- `handle(inbound, data)`, `render_daily_brief(data, phone)` and `render_plan(data, phone, plan_id=None)` return BotMessage lists. Each reply has a deterministic content-aware ID, `data.now()` timestamp and the phone's language. The brief requests yesterday; the adapter steps back to the last complete production day.",
        "- Opt-in: `opted_in(data, phone)` decides whether business-initiated messages may go to a phone. `render_daily_brief` and `render_plan` return `[]` for a phone that has not opted in; so does `render_alert(..., data=data)`. Replies from `handle` never depend on opt-in. The bot keeps `bot.optin.<phone>` = opted_in, ts, source (`first_message`, `start`, `stop`) and calls `data.record_opt_in(phone, ts)` / `data.record_opt_out(phone, ts)` when they exist; without a bot record it defers to `data.opted_in(phone)`.",
        "- `render_alert(finding, lang, *, phone='', now=None, data=None)` also returns a list. Scheduled callers should pass `phone=phone, now=data.now(), data=data`. Without `now`, the final evidence timestamp is used (Unix epoch only if the finding has no date). Findings with `kind == 'risk'` get Noted / Assign and no hourly waste line.",
        "- Brief: `furnace_targets_kwh_per_t` (dict grade → kWh/t) and `furnace_kwh_per_t_liquid` (the day's furnace kWh per liquid tonne) feed the furnace line; both are optional.",
        "- Bill: optional `kwh_by_band` {peak, normal, night} adds the peak and night lines, with percentages from `plant().tariff.bands` (TN HT-I A +25% / -5% if absent); `electricity_tax_included: false` adds the tax line.",
        "- Heat log: a receipt with `saved_to_plant_log: false` or `preview: true` renders `log_preview`.",
        "- Plans: the text intent `plan` calls `data.tomorrow_plan()`; button `plan:<plan_id>` calls `data.tomorrow_plan(plan_id)`. Both record the id under `bot.plans_seen.<phone>` (last 20) and `bot.plan.<phone>`. `approve:<plan_id>` (or a typed Approve, meaning the last plan shown) re-fetches the plan by id and stores `bot.plan_approved.<day>` = phone, timestamp, plan_id. `{status: 'unknown_plan'}` or an id the phone was not shown gives `plan_stale`. For an adapter whose `tomorrow_plan` takes no argument, a content hash stands in for the id.",
        "- Bill: `data.bill()` month-to-date. A missing method or a block without `total_rs` gives `bill_unavailable`. The floor note appears when MD is below the billable floor.",
        "- Heat log: a weight above 100, or one marked kg, is kg ÷ 1,000. `log_heat` always receives tonnes; 0.5–3.0 t after conversion, otherwise `log_invalid`.",
        "- `noted:<id>` acknowledges a risk and stores `bot.noted.<phone>.<id>`; it does not change the action status.",
        "- Scheduler links read `data.settings.public_url`, `data.state.settings.public_url` or `data.public_url`; empty/invalid/placeholder URLs are omitted.",
        "- Assignment uses `owner:<maintenance|production|electrical>:<finding-id>`; finding IDs retain their colons.",
        "- Inbound language override is saved under `bot.lang.<phone>`. Assignment selection and displayed plans are per-phone metadata; action status remains plant-wide. Native language names and menu labels are accepted as typed text as well as list selections.",
        "- Meta delivery is synchronous, ordered and best-effort with a 10 s httpx timeout. Failures are logged without credentials or message bodies. No network request is made without both token and phone ID.",
        "- Routes, signature enforcement, webhook deduplication, durable delivery retries, timed jobs and template registration are outside the bot package. Template drafts are in WHATSAPP_TEMPLATES.md; none are registered.",
        "- Tests use an isolated fake and mocked httpx transport; no real phone/Meta account was exercised. All copy requires native review before the demo.", "",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    target = ROOT / "docs/TRANSLATIONS.md"
    with open(target, "w", encoding="utf-8", newline="\n") as handle_out:
        handle_out.write(review_sheet())
    print(f"Generated {target}: {validate_templates()}")
