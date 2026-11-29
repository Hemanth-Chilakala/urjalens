from copy import deepcopy
from datetime import date
import re

import pytest

from bot import MENU, _finding, handle, parse_heat, render_alert, render_daily_brief, render_plan
from bot.i18n import INTENTS, LANGUAGES, TEMPLATES, short_date, tr
from bot.limits import validate_message
from bot import rupees
from fake_data import FakeBotData

PHONE = "919876543210"
ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
WORDS = {
    "menu": ("hi", "வணக்கம்", "नमस्ते", "ನಮಸ್ಕಾರ", "నమస్కారం"),
    "brief": ("brief", "அறிக்கை", "रिपोर्ट", "ವರದಿ", "రిపోర్ట్"),
    "actions": ("actions", "வேலை", "काम", "ಕೆಲಸ", "పనులు"),
    "log": ("log", "ஹீட் பதிவு", "हीट दर्ज करें", "ಹೀಟ್ ದಾಖಲಿಸಿ", "హీట్ నమోదు"),
    "plan": ("plan", "திட்டம்", "योजना", "ಯೋಜನೆ", "ప్లాన్"),
    "bill": ("current bill", "பில்", "बिल", "ಬಿಲ್", "బిల్"),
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


def default_plan_id(data):
    return FakeBotData.tomorrow_plan(data)["plan_id"]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("intent", WORDS)
def test_every_intent_in_every_language(data, lang, intent):
    word = WORDS[intent][LANGUAGES.index(lang)]
    replies = send(data, word, lang=lang)
    assert all(reply["lang"] == lang for reply in replies)
    if intent == "menu":
        assert "Sri Murugan Castings" in replies[0]["text"]
        assert [row["id"] for row in replies[1]["list"]["rows"]] == ["brief", "actions", "log", "plan", "bill", "status", "language"]
    elif intent == "brief":
        assert len(replies) == 4
        assert "1,367" in replies[0]["text"] and "1,510" in replies[0]["text"]
        assert "₹1,23,456" in replies[0]["text"]
        assert str(data.daily_calls[-1]) == "2026-11-02"
        assert short_date(date(2026, 11, 2), lang) in replies[0]["text"]
    elif intent == "actions":
        assert len(replies) == 3
        assert replies[0]["buttons"][0]["id"].startswith("done:off_shift_idle:")
        assert tr("done", lang) == replies[0]["buttons"][0]["title"]
    elif intent == "log":
        assert "H 7 SG 1450" in replies[0]["text"] and not data.heat_calls
    elif intent == "plan":
        assert "06:00 07:00" in replies[0]["text"] and "₹1,620" in replies[0]["text"]
        assert replies[0]["buttons"][0]["id"] == "approve:" + default_plan_id(data)
    elif intent == "bill":
        assert "41,230 kWh" in replies[0]["text"] and "₹13,48,905" in replies[0]["text"]
    elif intent == "status":
        assert "1,325" in replies[0]["text"] and "14,230" in replies[0]["text"]
        assert tr("state_melt", lang) in replies[0]["text"]
    elif intent == "language":
        assert {r["id"] for r in replies[0]["list"]["rows"]} == {f"lang:{l}" for l in LANGUAGES}
    else:
        assert "H 7 SG 1450" in replies[0]["text"]


@pytest.mark.parametrize("intent", INTENTS)
def test_all_keyword_aliases_are_routed(data, intent):
    for keyword in INTENTS[intent]:
        result = send(data, keyword, lang="en")
        expected = send(data, button=intent, lang="en")
        assert result == expected, keyword


@pytest.mark.parametrize("lang", LANGUAGES)
def test_typed_menu_labels_route_like_taps(data, lang):
    for intent in MENU:
        assert send(data, tr(intent, lang), lang=lang) == send(data, button=intent, lang=lang), (lang, intent)


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("word", ["vanakkam", "namaste", "namaskar", " HI! ", "hello", "menu"])
def test_transliterated_greetings(data, word, lang):
    assert len(send(data, word, lang=lang)) == 2


def test_hindi_greeting():
    assert TEMPLATES["welcome"]["hi"] == "नमस्ते! *{plant}* · UrjaLens. आइए, आज बिजली बचाएँ।"


# --- Dates (D9) ---------------------------------------------------------------

@pytest.mark.parametrize("lang, expected", [
    ("en", "Fri 27 Nov"), ("ta", "வெள்ளி 27 நவம்பர்"), ("hi", "शुक्र 27 नवंबर"),
    ("kn", "ಶುಕ್ರ 27 ನವೆಂಬರ್"), ("te", "శుక్ర 27 నవంబర్"),
])
def test_local_short_dates(lang, expected):
    assert short_date(date(2026, 11, 27), lang) == expected


@pytest.mark.parametrize("lang", LANGUAGES)
def test_no_iso_dates_in_replies(data, lang):
    data.saturday()
    for step in ("brief", "plan", "bill"):
        for reply in send(data, button=step, lang=lang):
            assert not ISO_DATE.search(reply["text"]), (step, reply["text"])
    plan = send(data, "plan")[0]
    assert not ISO_DATE.search(send(data, button=plan["buttons"][0]["id"])[0]["text"])


def test_saturday_brief_and_monday_brief(data):
    data.saturday()
    text = send(data, "brief", lang="en")[0]["text"]
    assert "Last production day · Fri 27 Nov" in text
    data.clock = data.clock.replace(day=30, hour=7)  # Monday
    assert "Last production day · Sat 28 Nov" in send(data, "brief")[0]["text"]


# --- Plan by id (D9) ----------------------------------------------------------

def test_plan_header_tomorrow(data):
    text = send(data, "plan", lang="en")[0]["text"]
    assert text.startswith("*Tomorrow · Wed 4 Nov*")
    assert "Heat starts (11): 06:00 07:00" in text


@pytest.mark.parametrize("lang", LANGUAGES)
def test_plan_header_next_production_day_after_sunday(data, lang):
    data.saturday()
    text = send(data, "plan", lang=lang)[0]["text"]
    assert text.startswith(f"*{tr('plan_next_day', lang)} · {short_date(date(2026, 11, 30), lang)}*")
    if lang == "en":
        assert text.startswith("*Next production day · Mon 30 Nov*")


def test_plan_header_uses_rolled_from_or_any_later_day(data):
    data.plan["rolled_from"] = "2026-11-04"
    assert send(data, "plan", lang="en")[0]["text"].startswith("*Next production day · Wed 4 Nov*")
    data.plan.update(rolled_from=None, day="2026-11-05")
    assert send(data, "plan")[0]["text"].startswith("*Next production day · Thu 5 Nov*")


@pytest.mark.parametrize("lang", LANGUAGES)
def test_plan_mould_line(data, lang):
    text = send(data, "plan", lang=lang)[0]["text"]
    assert tr("plan_moulds", lang, initial=4, first="06:00", minutes=80) in text
    if lang == "en":
        assert "Moulds: 4 heats ready by 06:00, then 1 every ~80 min" in text


@pytest.mark.parametrize("ready", [None, {}, {"initial_heats": 4}, {"initial_heats": 4, "per_hour": 0}, {"initial_heats": "x", "per_hour": 1}, {"initial_heats": 4, "per_hour": float("nan")}])
def test_plan_without_usable_mould_data_omits_the_line(data, ready):
    data.plan["mould_ready"] = ready
    text = send(data, "plan", lang="en")[0]["text"]
    assert "Moulds:" not in text and "06:00" in text


def test_plan_saving_null_when_reference_infeasible(data):
    data.plan["saving_rs_day"] = None
    text = send(data, "plan", lang="en")[0]["text"]
    assert tr("plan_saving_none", "en") in text and "₹" not in text


@pytest.mark.parametrize("lang", LANGUAGES)
def test_plan_button_shows_exactly_the_scheduler_plan(data, lang):
    """The 10-heat custom solve from the Scheduler, not the default plan (S13)."""
    custom_starts = [f"2026-11-04T{h:02}:30:00+05:30" for h in range(7, 17)]
    plan_id = data.optimise(n_heats=10, starts=custom_starts, saving_rs_day=2210.0)
    reply = send(data, button=f"plan:{plan_id}", lang=lang)[0]
    assert data.plan_calls[-1] == plan_id
    assert "07:30 08:30" in reply["text"] and "(10)" in reply["text"] and "₹2,210" in reply["text"]
    assert tr("plan_custom", lang) in reply["text"]
    assert reply["buttons"][0]["id"] == f"approve:{plan_id}"
    approved = send(data, button=f"approve:{plan_id}")[0]
    assert approved["text"] == tr("plan_approved", lang, day=short_date(date(2026, 11, 4), lang))
    assert data.store().get_meta("bot.plan_approved.2026-11-04")["plan_id"] == plan_id
    assert plan_id != default_plan_id(data)


@pytest.mark.parametrize("lang", LANGUAGES)
def test_plan_approval_and_change(data, lang):
    assert send(data, button="approve", lang=lang)[0]["text"] == tr("plan_stale", lang)
    plan = send(data, "plan")[0]
    approved = send(data, button=plan["buttons"][0]["id"])
    assert approved[0]["text"] == tr("plan_approved", lang, day=short_date(date(2026, 11, 4), lang))
    record = data.store().get_meta("bot.plan_approved.2026-11-04")
    assert record["phone"] == PHONE and record["plan_id"] == default_plan_id(data)
    changed = send(data, button="change")[0]["text"]
    assert changed == tr("change_body", lang) and "http" not in changed
    data.settings.public_url = "https://foundry.example/"
    assert send(data, button="change")[0]["text"].endswith("https://foundry.example/scheduler")
    data.settings.public_url = "{dashboard_url}"
    assert "dashboard_url" not in send(data, button="change")[0]["text"]


def test_typed_approve_uses_last_plan_shown(data):
    send(data, "plan", lang="en")
    assert send(data, "Approve")[0]["text"] == tr("plan_approved", "en", day="Wed 4 Nov")


def test_changed_plan_gets_a_new_id_and_the_old_id_stays_what_was_shown(data):
    old = send(data, "plan")[0]["buttons"][0]["id"]
    data.plan["starts"][0] = "2026-11-04T06:15:00+05:30"
    new = send(data, "plan")[0]["buttons"][0]["id"]
    assert old != new
    send(data, button=old)
    assert data.store().get_meta("bot.plan_approved.2026-11-04")["plan_id"] == old.partition(":")[2]


@pytest.mark.parametrize("lang", LANGUAGES)
def test_unknown_or_expired_plan_is_stale(data, lang):
    assert send(data, button="plan:pdeadbeef", lang=lang)[0]["text"] == tr("plan_stale", lang)
    button = send(data, "plan")[0]["buttons"][0]["id"]
    data.expire_plans()
    assert send(data, button=button)[0]["text"] == tr("plan_stale", lang)
    assert data.store().get_meta("bot.plan_approved.2026-11-04") is None


def test_approval_needs_a_plan_this_phone_was_shown(data):
    plan_id = data.optimise(n_heats=10)
    assert send(data, button=f"approve:{plan_id}")[0]["text"] == tr("plan_stale", "ta")
    send(data, button=f"plan:{plan_id}", phone="other")
    assert send(data, button=f"approve:{plan_id}")[0]["text"] == tr("plan_stale", "ta")
    assert data.store().get_meta("bot.plan_approved.2026-11-04") is None


@pytest.mark.parametrize("status", ["infeasible", "time_limit", "unknown", None])
def test_unavailable_plan_has_no_approve(data, status):
    data.plan["status"] = status
    result = send(data, "plan")[0]
    assert result["text"] == tr("plan_unavailable", "ta")
    assert result["buttons"] == [{"id": "menu", "title": tr("menu", "ta")}]


def test_legacy_day_approval_is_stale(data):
    send(data, "plan")
    for button in ("approve:2026-11-03", "approve:2026-11-04"):
        assert send(data, button=button)[0]["text"] == tr("plan_stale", "ta")
    assert data.store().get_meta("bot.plan_approved.2026-11-04") is None


def test_adapter_without_plan_ids_still_approves_unchanged_plan(data):
    """Bridge for an adapter that predates plan ids: a content hash stands in."""
    legacy = {k: v for k, v in data.plan.items()}
    data.tomorrow_plan = lambda: deepcopy(legacy)
    button = send(data, "plan", lang="en")[0]["buttons"][0]["id"]
    assert send(data, button=button)[0]["text"] == tr("plan_approved", "en", day="Wed 4 Nov")
    button = send(data, "plan")[0]["buttons"][0]["id"]
    legacy["starts"] = legacy["starts"][1:]
    assert send(data, button=button)[0]["text"] == tr("plan_stale", "en")


# --- Brief wording ------------------------------------------------------------

def test_brief_wording_and_alerts_header(data):
    replies = send(data, "brief", lang="en")
    assert replies[0]["text"].splitlines()[:2] == ["*Daily brief*", "Last production day · Mon 2 Nov"]
    assert replies[0]["text"].splitlines()[2:4] == ["Furnace: 612 kWh/t liquid (grade targets FG 600, SG 625)", "Plant: 1,367 kWh/t good · Baseline: 1,510 kWh/t"]
    assert "Round-1" not in replies[0]["text"]
    assert "Savings estimated on demo data (M&V), 26 usable days: ₹1,23,456" in replies[0]["text"]
    assert "Verified" not in replies[0]["text"]
    assert replies[1]["text"].startswith("*Alerts now*\n*1. ")
    assert not any(r["text"].startswith("*Alerts now*") for r in replies[2:])
    assert not send(data, "actions")[0]["text"].startswith("*Alerts now*")


@pytest.mark.parametrize("lang", LANGUAGES)
def test_alerts_header_in_every_language(data, lang):
    assert send(data, "brief", lang=lang)[1]["text"].startswith(tr("alerts_now", lang) + "\n")


# --- Heat log -----------------------------------------------------------------

@pytest.mark.parametrize("entry, expected", [
    ("H 7 SG 1.45", (7, "SG500-7", 1.45)),
    ("h7 fg 1.5", (7, "FG260", 1.5)),
    ("heat 7 SG500 1.45t", (7, "SG500-7", 1.45)),
    ("7 SG 1.45", (7, "SG500-7", 1.45)),
    ("H 7 SG500-7 1.45", (7, "SG500-7", 1.45)),
    ("H 1 FG260 .5T", (1, "FG260", .5)),
    ("heat 999 SG 3.0", (999, "SG500-7", 3.0)),
    ("H 7 SG 1450", (7, "SG500-7", 1.45)),
    ("H7 SG 1450kg", (7, "SG500-7", 1.45)),
    ("7 FG 1480 kg", (7, "FG260", 1.48)),
    ("H 7 SG 1,450", (7, "SG500-7", 1.45)),
    ("H 7 SG 500", (7, "SG500-7", .5)),
    ("H 7 SG 3000 KGS", (7, "SG500-7", 3.0)),
    ("H 7 SG 2 t", (7, "SG500-7", 2.0)),
    ("H7 1480 SG500", (7, "SG500-7", 1.48)),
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
def test_heat_flow_in_kg(data, lang):
    result = send(data, "H 7 SG 1450", lang=lang)
    assert data.heat_calls == [(7, "SG500-7", 1.45)]
    assert "1.45 t" in result[0]["text"]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("entry", [
    "H 7 SG 0.49", "h7 fg 3.1", "H 0 SG 1.45", "7 XX 1.45", "heat 7 FG500 1.45", "H 7 SG -1", "h7 sg nan", "7 SG 1e309", "7 SG", "7 SG 1.45 extra",
    "H 7 SG 14.5", "H 7 SG 100", "H 7 SG 499", "H 7 SG 3001", "H 7 SG 1.45kg", "H 7 SG 1450t", "7 SG 1,45", "H 7 SG 14,50",
])
def test_invalid_heats_do_not_write(data, entry, lang):
    assert parse_heat(entry) is None
    assert tr("log_invalid", lang) == send(data, entry, lang=lang)[0]["text"]
    assert not data.heat_calls


# --- Actions and risks --------------------------------------------------------

@pytest.mark.parametrize("lang", LANGUAGES)
def test_done_assign_later(data, lang):
    messages = send(data, "actions", lang=lang)
    one, two, three = [f["id"] for f in data.findings[:3]]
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


@pytest.mark.parametrize("lang", LANGUAGES)
def test_risk_actions_show_noted_and_assign(lang):
    data = FakeBotData(risk_first=True).opt_in(PHONE)
    first = send(data, "actions", lang=lang)[0]
    risk_id = data.findings[0]["id"]
    assert first["text"] == tr("risk_body", lang, n=1, finding=_finding(data.findings[0], lang), saving="₹67,000") + "\n" + tr("source_simulated", lang)
    assert [b["id"] for b in first["buttons"]] == [f"noted:{risk_id}", f"assign:{risk_id}"]
    assert [b["title"] for b in first["buttons"]] == [tr("noted", lang), tr("assign", lang)]
    if lang == "en":
        assert "Demand-charge risk if repeated: ₹67,000/month" in first["text"]
    noted = send(data, button=f"noted:{risk_id}")[0]
    assert noted["text"] == tr("noted_body", lang)
    assert not data.status_calls and data.findings[0]["status"] == "open"
    assert data.store().get_meta(f"bot.noted.{PHONE}.{risk_id}")["ts"] == data.now().isoformat()
    send(data, button=f"assign:{risk_id}")
    send(data, button=f"owner:electrical:{risk_id}")
    assert data.status_calls == [(risk_id, "assigned", "electrical")]


def test_risk_in_brief_and_opportunities_keep_done():
    data = FakeBotData(risk_first=True)
    replies = send(data, "brief", lang="en")
    assert [b["title"] for b in replies[1]["buttons"]] == ["Noted", "Assign"]
    assert [b["title"] for b in replies[2]["buttons"]] == ["Done", "Assign", "Later"]


@pytest.mark.parametrize("lang", LANGUAGES)
def test_risk_alert(lang):
    data = FakeBotData(risk_first=True)
    finding = data.findings[0]
    finding["params"]["hours"] = .25
    alert = render_alert(finding, lang, phone=PHONE, now=data.now())[0]
    expected = tr("risk_alert_body", lang, finding=_finding(finding, lang), saving="₹67,000")
    assert alert["text"] == expected + "\n" + tr("source_simulated", lang)
    assert tr("hourly", lang, saving=rupees(67000 / .25)) not in alert["text"]
    assert [b["id"] for b in alert["buttons"]] == [f"noted:{finding['id']}", f"assign:{finding['id']}"]


@pytest.mark.parametrize("owner", ["maintenance", "production", "electrical"])
def test_every_owner_and_colons_in_action_id(data, owner):
    action_id = data.findings[0]["id"]
    send(data, button=f"assign:{action_id}")
    send(data, button=f"owner:{owner}:{action_id}")
    assert data.status_calls == [(action_id, "assigned", owner)]


@pytest.mark.parametrize("button", ["done:gone", "assign:gone", "later:gone", "noted:gone", "owner:management:x", "owner:electrical:x", "owner:maintenance:"])
def test_stale_action_and_owner_buttons(data, button):
    assert send(data, button=button)[0]["text"] == tr("not_found", "ta")
    assert not data.status_calls


# --- Finding copy (D4) --------------------------------------------------------

FORBIDDEN_COOLING = {
    "en": ("switch off", "turn off", "isolate", "stop"),
    # 'After-run' is a loanword (ஆஃப்டர், ಆಫ್ಟರ್, ఆఫ్టర్), so match switch-off verbs.
    "ta": ("ஆஃப் செய்", "நிறுத்த", "அணை"),
    "hi": ("बंद", "रोक"),
    "kn": ("ಆಫ್ ಮಾಡಿ", "ನಿಲ್ಲಿಸ"),
    "te": ("ఆఫ్ చేయ", "ఆపండి", "ఆపవద్దు", "ఆపేయ"),
}


@pytest.mark.parametrize("lang", LANGUAGES)
def test_cooling_copy_is_an_interlock_check_never_a_switch_off(lang):
    text = TEMPLATES["finding.cooling_night"][lang]
    # The engine's cooling_after_run finding carries hours_after_last_heat.
    assert "{hours_after_last_heat}" in text
    assert not any(word in text.lower() for word in FORBIDDEN_COOLING[lang]), text
    if lang == "en":
        assert text == "Cooling ran {hours_after_last_heat} h after the last heat. Ask maintenance to check the after-run interlock against the furnace maker's coil-cooling requirement."


def test_cooling_finding_renders_engine_params(data):
    data.findings[0].update(key="finding.cooling_night", params={"kw": 18.0, "hours": 2.0, "hours_after_last_heat": 3.5})
    assert "*1. Cooling ran 3.5 h after the last heat." in send(data, "actions", lang="en")[0]["text"]


@pytest.mark.parametrize("lang", LANGUAGES)
def test_pf_copy_is_tn_information(data, lang):
    data.findings[0].update(key="finding.apfc_stage", params={"min_pf": .921})
    text = send(data, "actions", lang=lang)[0]["text"]
    assert "0.921" in text and "0.90" in text and "APFC" in text and "TN HT" in text
    assert "0.99" not in text


def test_compressor_leak_copy_is_in_shift(data):
    data.findings[0].update(key="finding.compressor_leaks", params={"leak_pct": 24.5, "kw": 6.2})
    assert "Air leaks: about 24.5% of compressor power (electrical proxy, no airflow measured), ~6.2 kW during shift hours." in send(data, "actions", lang="en")[0]["text"]


# --- Bill ---------------------------------------------------------------------

@pytest.mark.parametrize("lang", LANGUAGES)
def test_bill(data, lang):
    text = send(data, "bill", lang=lang)[0]["text"]
    for value in ("41,230 kWh", "₹3,09,225", "1,652 kVA", "1,710 kVA", "₹10,39,680", "0.95", "₹0", "₹13,48,905", "TN HT-I A (FY2025-26)"):
        assert value in text, value
    assert text.startswith(f"*{tr('bill', lang)} · ")
    assert tr("bill_floor_note", lang, floor="1,710") in text
    assert text.endswith(tr("source_simulated", lang))
    if lang == "en":
        assert text.startswith("*Bill so far · Nov 2026* (3 days)")


def test_bill_above_floor_has_no_floor_note(data):
    data.saturday()
    text = send(data, "bill", lang="en")[0]["text"]
    assert "billed on 1,821 kVA" in text and "billing floor" not in text


def test_bill_typed_question(data):
    assert send(data, "What is my bill?", lang="en") == send(data, button="bill")


@pytest.mark.parametrize("bill", [None, lambda month=None: {}, lambda month=None: {"total_rs": None}])
def test_bill_unavailable(data, bill):
    data.bill = bill
    assert send(data, "bill", lang="en")[0]["text"] == tr("bill_unavailable", "en")


# --- Live status (F33) --------------------------------------------------------

@pytest.mark.parametrize("state, key", [("melting", "state_melt"), ("holding", "state_hold"), ("off", "state_off"), ("idle", "state_idle"), ("MELTING", "state_melt")])
def test_furnace_states_render(data, state, key):
    original = data.live_status
    data.live_status = lambda: {**original(), "furnace_state": state, "furnace_kw": 182.0}
    for lang in LANGUAGES:
        text = send(data, "status", lang=lang)[0]["text"]
        assert f"{tr(key, lang)} · 182 kW" in text


# --- Translation fixes (F21–F23, 3b) -----------------------------------------

def test_tamil_assignment_has_no_doubled_word(data):
    send(data, button=f"assign:{data.findings[0]['id']}", lang="ta")
    text = send(data, button=f"owner:electrical:{data.findings[0]['id']}")[0]["text"]
    assert text.count("பிரிவு") == 1


@pytest.mark.parametrize("lang, genitive", [("hi", "लाइटों की"), ("kn", "ಲೈಟ್‌ಗಳ ವಿದ್ಯುತ್"), ("te", "లైట్ల కరెంట్"), ("ta", "விளக்குகளின் கரண்ட்")])
def test_genitive_channel_names(lang, genitive):
    assert TEMPLATES["finding.lighting_profile"][lang].startswith(genitive)


def test_reviewed_word_choices():
    assert TEMPLATES["assign"]["ta"] == "ஒப்படை"
    assert TEMPLATES["source_assumption"]["te"] == "ఊహ" and TEMPLATES["source_modelled"]["te"] != "ఊహ"
    assert TEMPLATES["source_assumption"]["hi"] == "धारणा"
    assert TEMPLATES["source_simulated"]["ta"] == "டெமோ · சிமுலேஷன் தரவு"
    assert TEMPLATES["source_modelled"]["ta"] == "மாடல் கணிப்பு"
    assert TEMPLATES["language_saved"]["kn"].startswith("ಕನ್ನಡ ಆಯ್ಕೆಯಾಗಿದೆ.")
    assert (TEMPLATES["assign"]["te"], TEMPLATES["change"]["te"]) == ("అప్పగించండి", "మార్చండి")
    assert "ஒரே நேரத்தில் ஸ்டார்ட் செய்யாதீர்கள்" in TEMPLATES["finding.coincident_starts"]["ta"]
    assert "ಫರ್ನೇಸನ್ನು" in TEMPLATES["finding.coincident_starts"]["kn"]


# --- General ------------------------------------------------------------------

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
    plan_id = data.optimise(n_heats=10)
    assert render_plan(data, PHONE, plan_id) == send(data, button=f"plan:{plan_id}")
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
    data.daily_brief = lambda day=None: {**original(day), "sec_kwh_per_t_good": None, "date": None}
    assert "—" in send(data, "brief")[0]["text"]
    data.live_status = lambda: {"furnace_state": "unexpected", "ts": None}
    assert tr("state_unknown", "ta") in send(data, "status")[0]["text"]
    data.month_bill.update(month=None, md_kva=None, pf=None)
    assert "—" in send(data, "bill")[0]["text"]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", ["finding.future_key", None, [], {}])
def test_unknown_and_missing_finding_keys(data, lang, key):
    data.findings[0]["key"] = key
    data.findings[0]["title"] = "New English finding"
    data.findings[1]["params"] = {}
    result = send(data, "actions", lang=lang)
    assert "New English finding" in result[0]["text"]
    assert "—" in result[1]["text"]


@pytest.mark.parametrize("value", ["", "this", "???", "zzzz", "🙂", "1", "x" * 10000, None, {}, [], 456, "lang:zz", "plan:", "approve:"])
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
