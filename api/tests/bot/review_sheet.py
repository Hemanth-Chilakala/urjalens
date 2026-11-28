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
    """Saturday 28 Nov evening: brief, a risk, a kg heat log, the Scheduler's
    plan by id (rolls over Sunday), approval and the bill."""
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
        "4. Check the new date names (table below), *Next production day* / *Last production day*, *Round-1 practice* (furnace operating practice, not rehearsal) and the bill terms (billing floor, demand charge, PF penalty).",
        "5. Read every button title on a cheap phone. Keep codepoint limits after any edits; do not add emoji or bold to titles.",
        "6. Review help text, language confirmations and natural tone with a shift supervisor; commands and grade codes stay in Latin script.", "",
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
        "- `render_alert(finding, lang, *, phone='', now=None)` also returns a list. Scheduled callers should pass `phone=phone, now=data.now()`. Without `now`, the final evidence timestamp is used (Unix epoch only if the finding has no date). Findings with `kind == 'risk'` get Noted / Assign and no hourly waste line.",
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
    target.write_text(review_sheet(), encoding="utf-8")
    print(f"Generated {target}: {validate_templates()}")
