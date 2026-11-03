"""Regenerate the sole bot-owned docs file: python api/tests/bot/review_sheet.py."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "api/urjalens_api"))

from bot import handle
from bot.i18n import LANGUAGES, TEMPLATES
from bot.limits import validate_templates
from fake_data import FakeBotData


def transcript(lang):
    data = FakeBotData()
    steps = [
        {"text": "வணக்கம்" if lang == "ta" else "नमस्ते", "lang": lang},
        {"button_id": "brief"},
        {"button_id": "done:" + data.findings[0]["id"]},
        {"text": "H 7 SG 1.45"},
        {"button_id": "plan"},
        {"button_id": "approve:2026-11-04"},
    ]
    lines = []
    for step in steps:
        lines += ["Supervisor: " + (step.get("text") or "[" + step["button_id"] + "]"), ""]
        for message in handle({"phone": "919876543210", **step}, data):
            lines += ["UrjaLens:", message["text"]]
            if "buttons" in message:
                lines.append(" ".join("[" + b["title"] + "]" for b in message["buttons"]))
            if "list" in message:
                lines.append("[" + message["list"]["title"] + "] → " + " | ".join(r["title"] for r in message["list"]["rows"]))
            lines.append("")
    return "\n".join(lines).rstrip()


def review_sheet():
    result = validate_templates()
    lines = [
        "# UrjaLens WhatsApp translation review", "",
        "**Machine-drafted, pending native-speaker review**", "",
        "All five languages use Western digits and Indian rupee grouping. Placeholders in braces are filled from BotData; do not translate their names. WhatsApp *bold* markers are intentional. Lengths count Unicode codepoints, including vowel marks and combining characters.", "",
        f"Limits validation: **PASS — {result['templates']} message IDs × {result['languages']} languages = {result['renderings']} template renderings**. Body ≤ 1,024; reply buttons ≤ 3 with titles ≤ 20; list button title ≤ 20; rows ≤ 10 with titles ≤ 24 and descriptions ≤ 72. Tests additionally validate fully composed action and alert messages for every detective key in every language.", "",
        "## Native-speaker priorities", "",
        "1. Confirm spoken shop-floor wording for furnace, heat, mould readiness, holding, after-run interlock, capacitor fuses and compressor leaks. Check Kannada/Telugu loanwords especially.",
        "2. Preserve the cooling safety meaning: required cooling stays on; do not turn an interlock check into an immediate pump switch-off instruction.",
        "3. Check that potential savings and conditionally sustained savings are distinct from meter-verified savings. A Done tap is not a new measurement.",
        "4. Read every button title on a cheap phone. Keep codepoint limits after any edits; do not add emoji or bold to titles.",
        "5. Review help text, language confirmations and natural tone with a shift supervisor; commands and grade codes stay in Latin script.", "",
        "## Message templates", "",
    ]
    def cell(value):
        return value.replace("|", "&#124;").replace("\n", "<br>")
    for key, translations in TEMPLATES.items():
        lines += ["### `" + key + "`", "", "| EN | TA · தமிழ் | HI · हिन्दी | KN · ಕನ್ನಡ | TE · తెలుగు |", "| --- | --- | --- | --- | --- |", "| " + " | ".join(cell(translations[lang]) for lang in LANGUAGES) + " |", ""]
    lines += ["## Rendered sample conversations", "", "Fixture data is simulated and labelled in the messages. Plan savings are modelled. Button IDs appear in the supervisor inputs to make each flow reproducible.", ""]
    for lang, name in (("ta", "Tamil"), ("hi", "Hindi")):
        lines += ["### " + name, "", "```text", transcript(lang), "```", ""]
    lines += [
        "## Integration and limits", "",
        "- `handle(inbound, data)`, `render_daily_brief(data, phone)` and `render_plan(data, phone)` return BotMessage lists. Each reply has a deterministic content-aware ID, `data.now()` timestamp and the phone's language. The brief requests yesterday explicitly.",
        "- `render_alert(finding, lang, *, phone='', now=None)` also returns a list. Scheduled callers should pass `phone=phone, now=data.now()`. Without `now`, the final evidence timestamp is used (Unix epoch only if the finding has no date).",
        "- Scheduler links read `data.settings.public_url`, `data.state.settings.public_url` or `data.public_url`; empty/invalid/placeholder URLs are omitted. The API owner must expose the configured setting on one of these adapters.",
        "- Assignment uses `owner:<maintenance|production|electrical>:<finding-id>`; finding IDs retain their colons. Approve uses `approve:<date>` and checks the last plan shown to that phone against the current plan fingerprint. `bot.plan_approved.<date>` stores phone, timestamp and fingerprint.",
        "- Inbound language override is saved under `bot.lang.<phone>`. Assignment selection and displayed plans are per-phone metadata; action status remains plant-wide. Native language names are accepted as text as well as list selections.",
        "- Meta delivery is synchronous, ordered and best-effort with a 10 s httpx timeout. Failures are logged without credentials or message bodies. No network request is made without both token and phone ID. Version defaults to the requested `v21.0`.",
        "- Routes, signature enforcement, webhook deduplication, conversation history, durable delivery retries, timed jobs, voice notes and approved outbound Meta templates are outside this work package. Unknown media returns text help. Proactive functions render messages; they do not schedule delivery.",
        "- Signature verification rejects missing/invalid signatures and empty app secrets. The route owner must verify the exact raw body before parsing.",
        "- Tests use an isolated fake and mocked httpx transport; no real phone/Meta account was exercised. All copy requires native review before the demo.", "",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    target = ROOT / "docs/TRANSLATIONS.md"
    target.write_text(review_sheet(), encoding="utf-8")
    print(f"Generated {target}: {validate_templates()}")
