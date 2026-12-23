"""Round-2 bot copy and behaviour (WP-B3): R2K14, R2K15, R2K23, R2K24, R2-D18,
R2A12, R2SOL22 and the live furnace state."""
import re

import pytest

from bot import _num, handle, opted_in, parse_heat, render_alert, render_daily_brief, render_plan
from bot.i18n import INTENTS, LANGUAGES, TEMPLATES, tr
from bot.limits import validate_message
from fake_data import FakeBotData

PHONE = "919876543210"
FRESH = "919800000001"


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
    return replies


# --- 1. Brief (R2K14) ---------------------------------------------------------

def test_no_round1_in_any_bot_copy():
    for key, translations in TEMPLATES.items():
        for lang, text in translations.items():
            assert "Round-1" not in text and "Round 1" not in text, (key, lang)


@pytest.mark.parametrize("lang", LANGUAGES)
def test_brief_leads_with_furnace_against_grade_targets(data, lang):
    text = send(data, "brief", lang=lang)[0]["text"]
    lines = text.splitlines()
    assert lines[2] == tr("brief_furnace", lang, furnace="612", targets="FG 600, SG 625")
    assert "Round-1" not in text
    assert "1,367" in text and "1,510" in text
    # The site target is a twin-derived figure, so it stays out of the supervisor brief.
    assert "1,357" not in text
    if lang == "en":
        assert "Furnace: 612 kWh/t liquid (grade targets FG 600, SG 625)" in text
        assert "Plant: 1,367 kWh/t good · Baseline: 1,510 kWh/t" in text


@pytest.mark.parametrize("lang", LANGUAGES)
def test_brief_targets_only_without_day_furnace_figure(data, lang):
    original = data.daily_brief
    data.daily_brief = lambda day=None: {**original(day), "furnace_kwh_per_t_liquid": None}
    text = send(data, "brief", lang=lang)[0]["text"]
    assert tr("brief_furnace_targets", lang, targets="FG 600, SG 625") in text
    assert tr("brief_furnace", lang, furnace="—", targets="FG 600, SG 625") not in text


@pytest.mark.parametrize("targets", [None, {}, "600", {"FG260": None}])
def test_brief_falls_back_without_targets(data, targets):
    original = data.daily_brief
    data.daily_brief = lambda day=None: {k: v for k, v in {**original(day), "furnace_targets_kwh_per_t": targets}.items() if targets is not None or k != "furnace_targets_kwh_per_t"}
    text = send(data, "brief", lang="en")[0]["text"]
    assert "Furnace" not in text
    assert text.splitlines()[:3] == ["*Daily brief*", "Last production day · Mon 2 Nov", "Plant: 1,367 kWh/t good · Baseline: 1,510 kWh/t"]


def test_brief_unknown_grade_keeps_its_name(data):
    original = data.daily_brief
    data.daily_brief = lambda day=None: {**original(day), "furnace_targets_kwh_per_t": {"FG260": 600.0, "SG400": 640.0}}
    assert "(grade targets FG 600, SG400 640)" in send(data, "brief", lang="en")[0]["text"]


# --- 2. Opt-in (R2K15) --------------------------------------------------------

@pytest.mark.parametrize("lang", LANGUAGES)
def test_consent_copy_names_urjalens_and_the_commands(lang):
    assert "UrjaLens" in TEMPLATES["optin_confirm"][lang] and "STOP" in TEMPLATES["optin_confirm"][lang]
    assert "UrjaLens" in TEMPLATES["optout_confirm"][lang] and "START" in TEMPLATES["optout_confirm"][lang]


@pytest.mark.parametrize("lang", LANGUAGES)
def test_first_message_records_opt_in_once(lang):
    data = FakeBotData()
    assert not opted_in(data, FRESH) and render_daily_brief(data, FRESH) == []
    replies = send(data, "hi", lang=lang, phone=FRESH)
    # One-time confirmation rides on the first reply; the reply count is unchanged.
    assert len(replies) == 2
    assert replies[0]["text"] == tr("welcome", lang, plant="Sri Murugan Castings") + "\n\n" + tr("optin_confirm", lang, plant="Sri Murugan Castings")
    record = data.store().get_meta(f"bot.optin.{FRESH}")
    assert record == {"opted_in": True, "ts": data.now().isoformat(), "source": "first_message"}
    assert data.consent_calls == [("in", FRESH, data.now().isoformat())]
    assert opted_in(data, FRESH)
    assert send(data, "hi", phone=FRESH)[0]["text"] == tr("welcome", lang, plant="Sri Murugan Castings")
    assert render_daily_brief(data, FRESH) == send(data, "brief", phone=FRESH)


def test_confirmation_attaches_or_falls_back_to_a_bubble():
    from bot import _with_confirmation
    short = [{"text": "Menu", "buttons": [{"id": "menu", "title": "Menu"}]}, {"text": "two"}]
    assert _with_confirmation(short, "OK") == [{"text": "Menu\n\nOK", "buttons": [{"id": "menu", "title": "Menu"}]}, {"text": "two"}]
    assert _with_confirmation([{"text": "x" * 1020}], "OK") == [{"text": "x" * 1020 + "\n\nOK"}]
    assert _with_confirmation([{"text": "x" * 1021}], "OK") == [{"text": "x" * 1021}, {"text": "OK"}]
    assert _with_confirmation([], "OK") == [{"text": "OK"}]


def test_simulator_flow_unchanged_after_first_message():
    data = FakeBotData()
    first = send(data, "brief", lang="en", phone="demo-abcdef123456")
    assert len(first) == 4 and first[0]["text"].endswith("\n\nUrjaLens messages for Sri Murugan Castings are now on for this number: daily brief, alerts and plan approvals. Reply STOP anytime to stop them.")
    again = send(data, "brief", phone="demo-abcdef123456")
    assert len(again) == 4 and "STOP" not in again[0]["text"]


@pytest.mark.parametrize("lang", LANGUAGES)
def test_stop_withdraws_and_replies_still_work(lang):
    data = FakeBotData()
    send(data, "hi", lang=lang, phone=FRESH)
    stopped = send(data, "STOP", phone=FRESH)
    assert [r["text"] for r in stopped] == [tr("optout_confirm", lang)]
    assert data.store().get_meta(f"bot.optin.{FRESH}")["opted_in"] is False
    assert data.consent_calls[-1] == ("out", FRESH, data.now().isoformat())
    assert not opted_in(data, FRESH)
    assert render_daily_brief(data, FRESH) == [] and render_plan(data, FRESH) == []
    assert render_alert(data.findings[0], lang, phone=FRESH, now=data.now(), data=data) == []
    # Replies to the supervisor's own messages are unaffected, and do not re-subscribe.
    status = send(data, "status", phone=FRESH)
    assert len(status) == 1 and "1,325" in status[0]["text"]
    assert not opted_in(data, FRESH)


@pytest.mark.parametrize("word", ["START", "start", "Subscribe", "தொடங்கு", "शुरू करो", "ಆರಂಭಿಸಿ", "ప్రారంభించండి"])
def test_start_re_subscribes(word):
    data = FakeBotData()
    send(data, "stop", lang="en", phone=FRESH)
    replies = send(data, word, phone=FRESH)
    assert replies[0]["text"] == tr("optin_confirm", "en", plant="Sri Murugan Castings")
    assert replies[1]["list"]["rows"][0]["id"] == "brief"
    assert data.store().get_meta(f"bot.optin.{FRESH}")["source"] == "start"
    assert opted_in(data, FRESH) and render_daily_brief(data, FRESH)


@pytest.mark.parametrize("word", ["stop", "STOP!", "Unsubscribe", "நிறுத்து", "बंद करो", "ನಿಲ್ಲಿಸಿ", "ఆపండి"])
def test_stop_words(word):
    data = FakeBotData().opt_in(FRESH)
    assert send(data, word, lang="en", phone=FRESH)[0]["text"] == tr("optout_confirm", "en")
    assert not opted_in(data, FRESH)


def test_first_message_stop_never_subscribes():
    data = FakeBotData()
    send(data, "stop", phone=FRESH)
    send(data, "hi", phone=FRESH)
    assert not opted_in(data, FRESH)


def test_existing_opt_in_needs_no_confirmation(data):
    replies = send(data, "hi", lang="en")
    assert len(replies) == 2 and not data.consent_calls
    assert data.store().get_meta(f"bot.optin.{PHONE}") is None and opted_in(data, PHONE)


def test_adapter_without_opt_in_hooks_uses_bot_record():
    data = FakeBotData()
    for name in ("record_opt_in", "record_opt_out", "opted_in"):
        setattr(data, name, None)
    assert not opted_in(data, FRESH)
    send(data, "hi", phone=FRESH)
    assert opted_in(data, FRESH) and render_plan(data, FRESH)
    send(data, "stop", phone=FRESH)
    assert not opted_in(data, FRESH) and render_plan(data, FRESH) == []


def test_alert_gate_only_with_data(data):
    finding = data.findings[0]
    assert render_alert(finding, "en", phone=PHONE, now=data.now(), data=data) == render_alert(finding, "en", phone=PHONE, now=data.now())
    assert render_alert(finding, "en", phone=FRESH, now=data.now(), data=data) == []


def test_start_is_not_a_menu_alias():
    assert "start" not in INTENTS["menu"]


# --- 3. Bill (R2K23) ----------------------------------------------------------

@pytest.mark.parametrize("lang", LANGUAGES)
def test_bill_peak_night_and_tax_lines(data, lang):
    text = send(data, "bill", lang=lang)[0]["text"]
    lines = text.splitlines()
    assert lines[2] == tr("bill_peak", lang, peak_pct="+25%", peak_kwh="9,100")
    assert lines[3] == tr("bill_night", lang, night_pct="-5%", night_kwh="9,500")
    assert tr("bill_tax_excluded", lang) in lines
    assert lines.index(tr("bill_tax_excluded", lang)) == lines.index(next(l for l in lines if "₹13,48,905" in l)) + 1
    if lang == "en":
        assert "Peak kWh (+25%): 9,100" in text and "Night kWh (-5%): 9,500" in text
        assert "Electricity tax: not included" in text


def test_bill_kwh_uses_indian_grouping(data):
    data.saturday()
    data.month_bill.update(kwh=377683.0)
    text = send(data, "bill", lang="en")[0]["text"]
    assert "Energy: 3,77,683 kWh" in text and "377,683" not in text
    assert "Peak kWh (+25%): 88,000" in text and "Night kWh (-5%): 90,000" in text


def test_bill_band_percentages_follow_plant_tariff(data):
    plant = data.plant()
    data.plant = lambda: {**plant, "tariff": {"bands": [{"band": "night", "multiplier": .9}, {"band": "peak", "multiplier": 1.2}]}}
    text = send(data, "bill", lang="en")[0]["text"]
    assert "Peak kWh (+20%)" in text and "Night kWh (-10%)" in text


def test_bill_without_new_fields_keeps_old_shape(data):
    for key in ("kwh_by_band", "electricity_tax_included"):
        data.month_bill.pop(key)
    text = send(data, "bill", lang="en")[0]["text"]
    assert "Peak kWh" not in text and "Night kWh" not in text and "Electricity tax" not in text
    assert text.splitlines()[:3] == ["*Bill so far · Nov 2026* (3 days)", "Energy: 41,230 kWh · ₹3,09,225", "Max demand: 1,652 kVA · billed on 1,710 kVA (floor 1,710 kVA)"]


@pytest.mark.parametrize("value, places, expected", [
    (377683, 0, "3,77,683"), (12345678, 0, "1,23,45,678"), (999, 0, "999"), (1000, 0, "1,000"), (0, 0, "0"),
    (1824.5, 1, "1,824.5"), (0.95, 3, "0.95"), (1.0, 3, "1"), (-123456, 0, "-1,23,456"), (-0.2, 0, "0"),
    (None, 0, "—"), (float("nan"), 0, "—"), ("x", 0, "—"),
])
def test_indian_grouping_for_numbers(value, places, expected):
    assert _num(value, places) == expected


# --- 4. Translations (R2K24) --------------------------------------------------

def test_kannada_model_estimate_is_not_sample():
    assert TEMPLATES["source_modelled"]["kn"] == "ಮಾಡೆಲ್ ಅಂದಾಜು"
    assert not any("ಮಾದರಿ" in t["kn"] for t in TEMPLATES.values())


@pytest.mark.parametrize("lang, conditional", [
    ("en", "Switch off when safe."), ("ta", "பாதுகாப்பாக இருந்தால் ஆஃப் செய்யுங்கள்"), ("hi", "सुरक्षित हो तो बंद करें"),
    ("kn", "ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಆಫ್ ಮಾಡಿ"), ("te", "సురక్షితమైతే ఆఫ్ చేయండి"),
])
def test_switch_off_keeps_the_condition(lang, conditional):
    assert conditional in TEMPLATES["finding.compressor_night"][lang]


@pytest.mark.parametrize("entry", ["Log heat H 7 SG 1450", "log heat 7 SG 1450", "LOG H7 SG 1450 kg", "log a heat H 7 SG 1.45"])
def test_quick_reply_label_parses_as_kg_heat(data, entry):
    assert parse_heat(entry) == (7, "SG500-7", 1.45)
    send(data, entry, lang="en")
    assert data.heat_calls == [(7, "SG500-7", 1.45)]


def test_prefixed_typo_is_invalid_not_help(data):
    assert send(data, "Log heat H 7 SG 14.5", lang="en")[0]["text"] == tr("log_invalid", "en")


@pytest.mark.parametrize("label", ["Next day plan", "Tomorrow’s plan", "Tomorrow's plan", "next production day"])
def test_plan_button_labels_route_to_plan(data, label):
    assert send(data, label, lang="en") == send(data, button="plan", lang="en")


def test_plan_menu_label_is_next_day_plan():
    assert TEMPLATES["plan"]["en"] == "Next day plan"
    assert not any("Tomorrow's plan" in t["en"] or "Tomorrow’s plan" in t["en"] for t in TEMPLATES.values())


# --- 5. Wording (R2-D18, R2A12, R2SOL22) --------------------------------------

def test_no_every_heat_or_every_kwh_claims():
    for key, translations in TEMPLATES.items():
        assert not re.search(r"every (heat|kwh)", translations["en"], re.I), key


@pytest.mark.parametrize("lang", LANGUAGES)
def test_heat_detection_from_furnace_power_is_stated(data, lang):
    assert TEMPLATES["log_instructions"]["en"].startswith("Heats are detected from furnace power.")
    assert "detected from furnace power" in TEMPLATES["log_failed"]["en"]
    assert send(data, "log", lang=lang)[0]["text"] == tr("log_instructions", lang)


def test_holding_cause_is_for_the_supervisor_to_check():
    for key in ("finding.furnace_holding", "hold_note"):
        text = TEMPLATES[key]["en"]
        assert "check the cause" in text and "e.g. moulds not ready" in text, key
        assert not text.rstrip(".").endswith("Have moulds ready before the heat"), key


@pytest.mark.parametrize("lang", LANGUAGES)
def test_compressor_leak_share_is_an_electrical_proxy(lang):
    text = TEMPLATES["finding.compressor_leaks"][lang]
    assert "{leak_pct}%" in text
    if lang == "en":
        assert "electrical proxy, no airflow measured" in text and "output" not in text
    else:
        # Not a share of air ('காற்றில்', 'हवा का करीब', 'ಗಾಳಿಯ ಸುಮಾರು', 'గాలిలో సుమారు').
        assert not any(old in text for old in ("கம்ப்ரசர் காற்றில்", "कंप्रेसर की हवा", "ಕಂಪ್ರೆಸರ್ ಗಾಳಿಯ", "కంప్రెసర్ గాలిలో"))


# --- Heat-log preview (P3 contract) -------------------------------------------

@pytest.mark.parametrize("lang", LANGUAGES)
def test_preview_receipt_says_not_written(data, lang):
    data.heat_saved = False
    text = send(data, "H 7 SG 1450", lang=lang)[0]["text"]
    assert text.startswith(tr("log_preview", lang, heat_no=7, grade="SG500-7", tonnes="1.45", kwh="906", sec="625", hold="18").splitlines()[0])
    assert tr("log_preview", lang, heat_no=7, grade="SG500-7", tonnes="1.45", kwh="906", sec="625", hold="18") in text
    assert tr("log_ok", lang, heat_no=7, grade="SG500-7", tonnes="1.45", kwh="906", sec="625", hold="18") not in text
    if lang == "en":
        assert "Demo preview only: not written to the shared plant log." in text and "logged" not in text


@pytest.mark.parametrize("receipt, preview", [({}, False), ({"saved_to_plant_log": True, "preview": False}, False), ({"saved_to_plant_log": False}, True), ({"preview": True}, True)])
def test_preview_flag_variants(data, receipt, preview):
    original = data.log_heat
    data.log_heat = lambda *a: {k: v for k, v in original(*a).items() if k not in ("saved_to_plant_log", "preview")} | receipt
    text = send(data, "H 7 SG 1450", lang="en")[0]["text"]
    assert ("(preview)" in text) is preview and ("*Heat 7 logged*" in text) is not preview


# --- 6. Live furnace state ----------------------------------------------------

@pytest.mark.parametrize("state, key", [
    ("Melting", "state_melt"), ("melting", "state_melt"), ("Holding", "state_hold"), ("Tapping", "state_tap"),
    ("tapping", "state_tap"), ("pouring", "state_tap"), ("Idle", "state_idle"), ("off", "state_off"),
    ("melt_tail", "state_melt_tail"), ("Melt tail", "state_melt_tail"), ("melt-tail", "state_melt_tail"),
    ("ramping", "state_unknown"), (None, "state_unknown"), ("", "state_unknown"), (7, "state_unknown"),
])
def test_every_furnace_state_renders_in_every_language(data, state, key):
    original = data.live_status
    data.live_status = lambda: {**original(), "furnace_state": state, "furnace_kw": 359.0}
    for lang in LANGUAGES:
        text = send(data, "status", lang=lang)[0]["text"]
        assert f"{tr(key, lang)} · 359 kW" in text, (state, lang)
        if key != "state_hold":
            assert f"{tr('state_hold', lang)} · " not in text, (state, lang)


def test_state_labels_are_distinct_per_language():
    keys = ("state_melt", "state_melt_tail", "state_hold", "state_tap", "state_idle", "state_off", "state_unknown")
    for lang in LANGUAGES:
        labels = [TEMPLATES[k][lang] for k in keys]
        assert len(set(labels)) == len(labels), lang


# --- Server-side plan approval (P3 contract: data.approve_plan) ------------------

@pytest.mark.parametrize("approved", [True, False])
def test_approval_uses_the_server_when_available(data, approved):
    custom_starts = [f"2026-11-04T{h:02}:30:00+05:30" for h in range(7, 17)]
    plan_id = data.optimise(n_heats=10, starts=custom_starts, saving_rs_day=2210.0)
    calls = []

    def approve_plan(requested, approved_by=None):
        calls.append((requested, approved_by))
        return {"approved": approved, "status": "approved" if approved else "unknown_plan", "reason": None if approved else "expired"}

    data.approve_plan = approve_plan
    send(data, button=f"plan:{plan_id}", lang="en")
    reply = send(data, button=f"approve:{plan_id}", lang="en")[0]
    assert calls == [(plan_id, PHONE)]
    if approved:
        assert reply["text"].startswith(tr("plan_approved", "en", day="Wed 4 Nov").split("\n")[0][:12])
        assert data.store().get_meta("bot.plan_approved.2026-11-04")["plan_id"] == plan_id
    else:
        assert tr("plan_stale", "en").split("\n")[0] in reply["text"]
        assert data.store().get_meta("bot.plan_approved.2026-11-04") is None


@pytest.mark.parametrize("lang, count, expected", [
    ("en", 1, "1 heat on 26 Nov has no weight. Please enter its real weight in the 26 Nov log."),
    ("en", 2, "2 heats on 26 Nov have no weight. Please enter their real weights in the 26 Nov log."),
    ("ta", 1, "26 நவம்பர் அன்று 1 ஹீட்டுக்கு எடை இல்லை. 26 நவம்பர் பதிவில் உண்மையான எடையை சேருங்கள்."),
    ("ta", 2, "26 நவம்பர் அன்று 2 ஹீட்களுக்கு எடை இல்லை. 26 நவம்பர் பதிவில் உண்மையான எடைகளை சேருங்கள்."),
])
def test_brief_missing_weights_line_only_when_missing(data, lang, count, expected):
    original = data.daily_brief
    # Default brief without missing_weights must not mention missing weights.
    base_text = send(data, "brief", lang=lang)[0]["text"]
    assert "26 Nov" not in base_text and "26 நவம்பர்" not in base_text
    # With missing_weights present, append the one short line without fake weights or demo promises.
    data.daily_brief = lambda day=None: {
        **original(day),
        "missing_weights": {"date": "2026-11-26", "short_date": "26 Nov", "count": count},
    }
    text = send(data, "brief", lang=lang)[0]["text"]
    assert expected in text
    assert "1450" not in text and "and the day counts" not in text


@pytest.mark.parametrize("lang", ["en", "ta", "hi", "kn", "te"])
@pytest.mark.parametrize("direction, expected_word", [
    ("earlier", {"en": "earlier", "ta": "முன்னதாக", "hi": "पहले", "kn": "ಮುಂಚಿತವಾಗಿ", "te": "ముందుగా"}),
    ("later", {"en": "later", "ta": "தள்ளி", "hi": "बाद में", "kn": "ನಂತರಕ್ಕೆ", "te": "తర్వాతకు"}),
    ("both", {"en": "out of peak", "ta": "பீக் நேரத்திலிருந்து", "hi": "पीक समय से बाहर", "kn": "ಪೀಕ್ ಸಮಯದಿಂದ ಹೊರಗೆ", "te": "పీక్ సమయం నుంచి బయటకు"}),
])
def test_peak_question_shows_no_monthly_saving_no_times_and_matches_direction(data, lang, direction, expected_word):
    import re
    question = {"id": "peak_melting:peak_melting:2026-11-24", "key": "finding.peak_melting", "kind": "question", "severity": "info",
                "title": "Heat 10 ran in peak hours", "rs_per_month": 0.0, "to_confirm_rs": 576.1, "provenance": "simulated",
                "params": {"heat_list": "10", "direction": direction, "to_confirm_text": "\u20b9576", "rs_per_occurrence": 0.0, "hours": 1.0},
                "evidence": [{"start": "2026-11-24T18:05:00+05:30", "end": "2026-11-24T19:05:00+05:30"}]}
    data.actions = lambda k=3: [question]
    reply = send(data, "actions", lang=lang)[0]
    assert "\u20b9576" in reply["text"] and "?" in reply["text"]
    assert expected_word[lang] in reply["text"]
    assert not re.search(r"\b\d{2}:\d{2}\b", reply["text"])
    assert "\u20b90" not in reply["text"]
    assert [b["id"].split(":")[0] for b in reply["buttons"]] == ["assign", "later"]
