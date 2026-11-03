from copy import deepcopy

import pytest

from bot import handle, parse_heat, render_alert, render_daily_brief, render_plan
from bot.i18n import INTENTS, LANGUAGES, TEMPLATES, tr
from bot.limits import validate_message
from bot import rupees

PHONE = "919876543210"
WORDS = {
    "menu": ("hi", "வணக்கம்", "नमस्ते", "ನಮಸ್ಕಾರ", "నమస్కారం"),
    "brief": ("brief", "அறிக்கை", "रिपोर्ट", "ವರದಿ", "రిపోర్ట్"),
    "actions": ("actions", "வேலை", "काम", "ಕೆಲಸ", "పనులు"),
    "log": ("log", "ஹீட் பதிவு", "हीट दर्ज करें", "ಹೀಟ್ ದಾಖಲಿಸಿ", "హీట్ నమోదు"),
    "plan": ("plan", "திட்டம்", "योजना", "ಯೋಜನೆ", "ప్లాన్"),
    "status": ("status", "நிலை", "स्थिति", "ಸ್ಥಿತಿ", "స్థితి"),
    "language": ("language", "மொழி", "भाषा", "ಭಾಷೆ", "భాష"),
    "help": ("help", "உதவி", "मदद", "ಸಹಾಯ", "సహాయం"),
}


def send(data, text=None, button=None, lang=None, phone=PHONE):
    message = {"phone": phone}
    if text is not None:
        message["text"] = text
    if button:
        message["button_id"] = button
    if lang:
        message["lang"] = lang
    replies = handle(message, data)
    for reply in replies:
        validate_message(reply)
        assert reply["direction"] == "out"
        assert reply["ts"] == data.now().isoformat()
        assert len(reply["id"]) == 24
        assert reply["lang"] in LANGUAGES
    assert len({r["id"] for r in replies}) == len(replies)
    return replies


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("intent", WORDS)
def test_every_intent_in_every_language(data, lang, intent):
    word = WORDS[intent][LANGUAGES.index(lang)]
    replies = send(data, word, lang=lang)
    assert all(reply["lang"] == lang for reply in replies)
    if intent == "menu":
        assert "Sri Murugan Castings" in replies[0]["text"]
        assert [row["id"] for row in replies[1]["list"]["rows"]] == ["brief", "actions", "log", "plan", "status", "language"]
    elif intent == "brief":
        assert len(replies) == 4
        assert "1,357" in replies[0]["text"] and "1,510" in replies[0]["text"]
        assert "₹1,23,456" in replies[0]["text"]
        assert str(data.daily_calls[-1]) == "2026-11-02"
    elif intent == "actions":
        assert len(replies) == 3
        assert replies[0]["buttons"][0]["id"].startswith("done:off_shift_idle:")
        assert tr("done", lang) == replies[0]["buttons"][0]["title"]
    elif intent == "log":
        assert "H 7 SG 1.45" in replies[0]["text"] and not data.heat_calls
    elif intent == "plan":
        assert "06:00 07:00" in replies[0]["text"] and "₹1,620" in replies[0]["text"]
        assert replies[0]["buttons"][0]["id"] == "approve:2026-11-04"
    elif intent == "status":
        assert "1,325" in replies[0]["text"] and "14,230" in replies[0]["text"]
        assert tr("state_melt", lang) in replies[0]["text"]
    elif intent == "language":
        assert {r["id"] for r in replies[0]["list"]["rows"]} == {f"lang:{l}" for l in LANGUAGES}
    else:
        assert "H 7 SG 1.45" in replies[0]["text"]


@pytest.mark.parametrize("intent", INTENTS)
def test_all_keyword_aliases_are_routed(data, intent):
    for keyword in INTENTS[intent]:
        result = send(data, keyword, lang="en")
        expected = send(data, button=intent, lang="en")
        assert result == expected, keyword


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("word", ["vanakkam", "namaste", "namaskar", " HI! ", "hello", "menu"])
def test_transliterated_greetings(data, word, lang):
    assert len(send(data, word, lang=lang)) == 2


@pytest.mark.parametrize("entry, expected", [
    ("H 7 SG 1.45", (7, "SG500-7", 1.45)),
    ("h7 fg 1.5", (7, "FG260", 1.5)),
    ("heat 7 SG500 1.45t", (7, "SG500-7", 1.45)),
    ("7 SG 1.45", (7, "SG500-7", 1.45)),
    ("H 7 SG500-7 1.45", (7, "SG500-7", 1.45)),
    ("H 1 FG260 .5T", (1, "FG260", .5)),
    ("heat 999 SG 3.0", (999, "SG500-7", 3.0)),
])
def test_heat_parser(entry, expected):
    assert parse_heat(entry) == expected


@pytest.mark.parametrize("lang", LANGUAGES)
def test_heat_flow(data, lang):
    result = send(data, "h7 sg 1.45", lang=lang)
    assert data.heat_calls == [(7, "SG500-7", 1.45)]
    assert "906 kWh" in result[0]["text"] and "625 kWh/t" in result[0]["text"]
    assert tr("hold_note", lang) in result[0]["text"]
    data.hold_min = 15
    assert tr("hold_note", lang) not in send(data, "7 SG 1.45")[0]["text"]
    data.heat_ok = False
    assert tr("log_failed", lang) == send(data, "7 SG 1.45")[0]["text"]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("entry", ["H 7 SG 0.49", "h7 fg 3.1", "H 0 SG 1.45", "7 XX 1.45", "heat 7 FG500 1.45", "H 7 SG -1", "h7 sg nan", "7 SG 1e309", "7 SG", "7 SG 1.45 extra"])
def test_invalid_heats_do_not_write(data, entry, lang):
    assert parse_heat(entry) is None
    assert tr("log_invalid", lang) == send(data, entry, lang=lang)[0]["text"]
    assert not data.heat_calls


@pytest.mark.parametrize("lang", LANGUAGES)
def test_done_assign_later(data, lang):
    messages = send(data, "actions", lang=lang)
    one, two, three = [f["id"] for f in data.findings]
    done = send(data, button=messages[0]["buttons"][0]["id"])
    assert data.findings[0]["status"] == "done"
    assert "₹12,345" in done[0]["text"]
    assert done[0]["text"] == tr("done_body", lang, saving="₹12,345")
    owners = send(data, button=f"assign:{two}")[0]["list"]["rows"]
    assert len(owners) == 3
    assert not data.findings[1]["assignee"]
    confirmation = send(data, button=owners[2]["id"])
    assert data.findings[1]["status"] == "assigned"
    assert data.findings[1]["assignee"] == "electrical"
    assert tr("electrical", lang) in confirmation[0]["text"]
    before = deepcopy(data.findings[2])
    send(data, button=f"later:{three}")
    assert data.findings[2] == before
    assert data.status_calls == [(one, "done", None), (two, "assigned", "electrical")]


@pytest.mark.parametrize("owner", ["maintenance", "production", "electrical"])
def test_every_owner_and_colons_in_action_id(data, owner):
    action_id = data.findings[0]["id"]
    send(data, button=f"assign:{action_id}")
    send(data, button=f"owner:{owner}:{action_id}")
    assert data.status_calls == [(action_id, "assigned", owner)]


@pytest.mark.parametrize("button", ["done:gone", "assign:gone", "later:gone", "owner:management:x", "owner:electrical:x", "owner:maintenance:"])
def test_stale_action_and_owner_buttons(data, button):
    assert send(data, button=button)[0]["text"] == tr("not_found", "ta")
    assert not data.status_calls


def test_language_persists_and_is_per_phone(data):
    assert send(data, "hi")[0]["lang"] == "ta"
    send(data, "status", lang="kn")
    assert send(data, "status")[0]["lang"] == "kn"
    assert send(data, "status", phone="other")[0]["lang"] == "ta"
    result = send(data, button="lang:hi")
    assert result[0]["lang"] == "hi" and result[0]["text"] == tr("language_saved", "hi")
    assert data.store().get_meta(f"bot.lang.{PHONE}") == "hi"
    assert send(data, "hi", lang="zz")[0]["lang"] == "hi"
    assert send(data, "తెలుగు")[0]["lang"] == "te"


@pytest.mark.parametrize("lang", LANGUAGES)
def test_plan_approval_and_change(data, lang):
    assert send(data, button="approve", lang=lang)[0]["text"] == tr("plan_stale", lang)
    plan = send(data, "plan")[0]
    approved = send(data, button=plan["buttons"][0]["id"])
    assert approved[0]["text"] == tr("plan_approved", lang, day="2026-11-04")
    assert data.store().get_meta("bot.plan_approved.2026-11-04")["phone"] == PHONE
    changed = send(data, button="change")[0]["text"]
    assert changed == tr("change_body", lang) and "http" not in changed
    data.settings.public_url = "https://foundry.example/"
    assert send(data, button="change")[0]["text"].endswith("https://foundry.example/scheduler")
    data.settings.public_url = "{dashboard_url}"
    assert "dashboard_url" not in send(data, button="change")[0]["text"]
    data.plan["starts"][0] = "2026-11-04T06:15:00+05:30"
    assert send(data, button="approve:2026-11-04")[0]["text"] == tr("plan_stale", lang)


@pytest.mark.parametrize("status", ["infeasible", "time_limit", "unknown", None])
def test_unavailable_plan_has_no_approve(data, status):
    data.plan["status"] = status
    result = send(data, "plan")[0]
    assert result["text"] == tr("plan_unavailable", "ta")
    assert result["buttons"] == [{"id": "menu", "title": tr("menu", "ta")}]


def test_prior_day_approval_does_not_approve_new_plan(data):
    send(data, "plan")
    assert send(data, button="approve:2026-11-03")[0]["text"] == tr("plan_stale", "ta")
    assert data.store().get_meta("bot.plan_approved.2026-11-04") is None


@pytest.mark.parametrize("public_url, expected", [
    ("", ""), ("{dashboard_url}", ""), ("https://{dashboard_url}", ""),
    ("javascript:alert(1)", ""), ("https://user:password@foundry.example", ""),
    ("https://foundry.example/demo?x=1#top", "https://foundry.example/demo/scheduler"),
    ("http://localhost:7860", "http://localhost:7860/scheduler"),
])
def test_scheduler_link_uses_only_configured_url(data, public_url, expected):
    data.settings.public_url = public_url
    text = send(data, button="change", lang="en")[0]["text"]
    assert text == tr("change_body", "en") + ("\n" + expected if expected else "")


def test_scheduler_link_reads_state_settings(data):
    from types import SimpleNamespace
    del data.settings
    data.state = SimpleNamespace(settings=SimpleNamespace(public_url="https://foundry.example"))
    assert send(data, button="change")[0]["text"].endswith("https://foundry.example/scheduler")


@pytest.mark.parametrize("lang", LANGUAGES)
def test_proactive_renderers(data, lang):
    send(data, "language", lang=lang)
    assert render_daily_brief(data, PHONE) == send(data, "brief")
    assert render_plan(data, PHONE) == send(data, "plan")
    finding = data.findings[0]
    alert = render_alert(finding, lang, phone=PHONE, now=data.now())[0]
    validate_message(alert)
    assert alert["lang"] == lang and alert["ts"] == data.now().isoformat()
    assert "₹400" in alert["text"]
    assert [b["id"] for b in alert["buttons"]] == [f"done:{finding['id']}", f"assign:{finding['id']}"]
    assert render_alert(finding, lang) == render_alert(finding, lang)


def test_empty_and_incomplete_data_stays_useful(data):
    data.findings.clear()
    assert send(data, "actions")[0]["text"] == tr("no_actions", "ta")
    original = data.daily_brief
    data.daily_brief = lambda day=None: {**original(day), "sec_kwh_per_t_good": None}
    assert "—" in send(data, "brief")[0]["text"]
    data.live_status = lambda: {"furnace_state": "unexpected", "ts": None}
    assert tr("state_unknown", "ta") in send(data, "status")[0]["text"]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", ["finding.future_key", None, [], {}])
def test_unknown_and_missing_finding_keys(data, lang, key):
    data.findings[0]["key"] = key
    data.findings[0]["title"] = "New English finding"
    data.findings[1]["params"] = {}
    result = send(data, "actions", lang=lang)
    assert "New English finding" in result[0]["text"]
    assert "—" in result[1]["text"]


@pytest.mark.parametrize("value", ["", "this", "???", "zzzz", "🙂", "1", "x" * 10000, None, {}, [], 456, "lang:zz"])
def test_unknown_input_never_raises(data, value):
    assert send(data, value)


def test_ids_are_deterministic_and_content_sensitive(data):
    first = send(data, "status")
    assert first == send(data, "status")
    assert first[0]["id"] != send(data, "help")[0]["id"]
    assert first[0]["id"] != send(data, "status", phone="other")[0]["id"]


@pytest.mark.parametrize("value, expected", [(0, "₹0"), (999, "₹999"), (1000, "₹1,000"), (123456, "₹1,23,456"), (12345678, "₹1,23,45,678"), (-1234, "−₹1,234"), (None, "—"), (float("nan"), "—")])
def test_indian_rupees(value, expected):
    assert rupees(value) == expected
