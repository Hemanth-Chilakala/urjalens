"""Deterministic, five-language supervisor bot, independent of FastAPI.

Integration: supply the BotData protocol below. For Scheduler links the adapter
may expose ``data.settings.public_url`` (or ``data.public_url``). Optional
opt-in hooks, used when present: ``record_opt_in(phone, ts)``,
``record_opt_out(phone, ts)`` and ``opted_in(phone) -> bool``. No global state
or network access is involved in handling a conversation.
"""

from __future__ import annotations

from datetime import date, timedelta
import hashlib
import inspect
import json
import math
import re
import unicodedata
from typing import Protocol, Any
from urllib.parse import urlsplit, urlunsplit

import pandas as pd

from .i18n import CONSENT_WORDS, INTENTS, LANGUAGES, NAMES, TEMPLATES, day_month, month_year, short_date, tr
from .limits import validate_message, validate_templates

__all__ = ["BotData", "handle", "opted_in", "parse_heat", "render_daily_brief", "render_alert", "render_plan", "validate_message", "validate_templates"]

TIMEZONE = "Asia/Kolkata"
MENU = ("brief", "actions", "log", "plan", "bill", "status", "language")
OWNERS = ("maintenance", "production", "electrical")
SEEN_PLANS = 20
# Short grade labels for the brief's furnace targets ('FG 600, SG 625').
GRADE_SHORT = {"FG260": "FG", "SG500-7": "SG"}
# TN HT-I A ToD multipliers, used when the adapter exposes no tariff bands.
DEFAULT_BAND_PCT = {"peak": "+25%", "night": "-5%"}
# Furnace states from live_status, normalised (lower case, '_' for spaces and
# hyphens). Anything else renders as 'Not available', never as Holding.
FURNACE_STATES = {
    "melting": "melt", "melt": "melt",
    "melt_tail": "melt_tail", "melting_tail": "melt_tail", "melt_end": "melt_tail", "melting_final": "melt_tail", "finishing": "melt_tail",
    "holding": "hold", "hold": "hold",
    "tapping": "tap", "tap": "tap", "pouring": "tap",
    "idle": "idle", "off": "off",
}


class BotData(Protocol):
    def now(self) -> pd.Timestamp: ...
    def plant(self) -> dict: ...
    def daily_brief(self, day: date | None = None) -> dict: ...
    def actions(self, k: int = 3) -> list[dict]: ...
    def set_action_status(self, action_id: str, status: str, assignee: str | None = None) -> dict | None: ...
    def tomorrow_plan(self, plan_id: str | None = None) -> dict: ...
    def bill(self, month: str | None = None) -> dict: ...
    def log_heat(self, heat_no: int, grade: str, tonnes: float) -> dict: ...
    def live_status(self) -> dict: ...
    def store(self) -> Any: ...


def _group(digits: str) -> str:
    """Indian digit grouping of a whole-number string: '377683' -> '3,77,683'."""
    head, tail, groups = digits[:-3], digits[-3:], []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join(groups + [tail])


def _num(value: object, places: int = 0) -> str:
    """Western digits with Indian grouping, like rupees (R2K23): 3,77,683 kWh."""
    try:
        number = float(value)
        if not math.isfinite(number):
            return "—"
        whole, _, fraction = f"{abs(number):.{places}f}".partition(".")
    except (TypeError, ValueError, OverflowError):
        return "—"
    fraction = fraction.rstrip("0")
    text = _group(whole) + ("." + fraction if fraction else "")
    return ("-" if number < 0 and text.strip("0.,") else "") + text


def rupees(value: object) -> str:
    try:
        number = float(value)
        if not math.isfinite(number):
            return "—"
        digits = str(int(round(abs(number))))
    except (TypeError, ValueError, OverflowError):
        return "—"
    return ("−" if number < 0 else "") + "₹" + _group(digits)


def _timestamp(value: object) -> pd.Timestamp | None:
    try:
        timestamp = pd.Timestamp(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if pd.isna(timestamp):
        return None
    return timestamp.tz_convert(TIMEZONE) if timestamp.tzinfo is not None else timestamp


def _day(value: object, lang: str) -> str:
    """Local short date in the reader's language, e.g. 'Fri 27 Nov'."""
    timestamp = _timestamp(value)
    return short_date(timestamp.date(), lang) if timestamp is not None else "—"


def _lang(data: BotData, phone: str, override: object = None) -> str:
    store = data.store()
    if override in LANGUAGES:
        store.set_meta(f"bot.lang.{phone}", override)
        return str(override)
    saved = store.get_meta(f"bot.lang.{phone}", None)
    if saved in LANGUAGES:
        return saved
    languages = data.plant().get("languages") or ["ta"]
    return languages[0] if languages[0] in LANGUAGES else "ta"


def _msg(text: str, *, buttons: list | None = None, listing: dict | None = None) -> dict:
    # Bound externally supplied names/unknown titles, not just fixed templates.
    message = {"text": text[:1023] + "…" if len(text) > 1024 else text}
    if buttons:
        message["buttons"] = buttons
    if listing:
        message["list"] = listing
    validate_message(message)
    return message


def _buttons(lang: str, *pairs: tuple[str, str]) -> list[dict]:
    return [{"id": value, "title": tr(label, lang)} for label, value in pairs]


def _finish(messages: list[dict], phone: str, lang: str, now: object) -> list[dict]:
    timestamp = pd.Timestamp(now).isoformat()
    result = []
    for i, message in enumerate(messages):
        identity = json.dumps([phone, timestamp, i, lang, message], ensure_ascii=False, sort_keys=True)
        result.append({"id": hashlib.sha256(identity.encode()).hexdigest()[:24], "direction": "out", "ts": timestamp, "lang": lang, **message})
    return result


def _source(text: str, block: dict, lang: str) -> str:
    provenance = block.get("provenance")
    if f"source_{provenance}" in TEMPLATES:
        return text + "\n" + tr(f"source_{provenance}", lang)
    return text


def _menu(lang: str) -> dict:
    return _msg(tr("menu_body", lang), listing={"title": tr("menu", lang), "rows": [{"id": intent, "title": tr(intent, lang)} for intent in MENU]})


def _home_message(key: str, lang: str, **params: object) -> dict:
    return _msg(tr(key, lang, **params), buttons=_buttons(lang, ("menu", "menu")))


def _finding(finding: dict, lang: str) -> str:
    key = finding.get("key")
    params = finding.get("params") if isinstance(finding.get("params"), dict) else {}
    if key == "finding.peak_melting":
        direction = params.get("direction")
        if direction in ("earlier", "later", "both"):
            key = f"finding.peak_melting.{direction}"
    if not isinstance(key, str) or key not in TEMPLATES or not key.startswith("finding."):
        return str(finding.get("title") or finding.get("body") or "—")[:450]
    # Tolerate missing/new params, None and non-finite numeric values. Do not
    # translate the engine's English 'action' or 'basis' fields verbatim.
    values = {}
    for name, value in params.items():
        if isinstance(value, (float, int)):
            values[name] = _num(value, 3 if name in ("min_pf", "pf_target") else 1)
        elif isinstance(value, str):
            values[name] = value[:120]
    class Missing(dict):
        def __missing__(self, key):
            return "—"
    return TEMPLATES[key][lang].format_map(Missing(values))


def _is_risk(finding: dict) -> bool:
    return finding.get("kind") == "risk"


def _is_question(finding: dict) -> bool:
    """A question to confirm: its rupees are inside the question, never a saving."""
    return finding.get("kind") == "question"


def _remember(data: BotData, phone: str, finding: dict) -> None:
    data.store().set_meta(f"bot.action.{phone}.{finding['id']}", finding)


def _actions(data: BotData, phone: str, lang: str, findings: list[dict] | None = None, labelled: bool = True, header: str = "") -> list[dict]:
    """Action bubbles. The provenance line appears once per reply, not per bubble:
    on the first bubble, or not at all when the caller's own message carries it.
    Risks (a past demand spike) cannot be 'done', so they get Noted/Assign."""
    findings = data.actions(k=3) if findings is None else findings[:3]
    messages = []
    for n, finding in enumerate(findings, 1):
        _remember(data, phone, finding)
        action_id = str(finding["id"])
        risk = _is_risk(finding)
        question = _is_question(finding)
        text = tr("question_body" if question else "risk_body" if risk else "action_body", lang, n=n, finding=_finding(finding, lang), saving=rupees(finding.get("rs_per_month")))
        if n == 1 and header:
            text = header + "\n" + text
        if labelled and n == 1:
            text = _source(text, finding, lang)
        if question:
            buttons = _buttons(lang, ("assign", f"assign:{action_id}"), ("later", f"later:{action_id}"))
        elif risk:
            buttons = _buttons(lang, ("noted", f"noted:{action_id}"), ("assign", f"assign:{action_id}"))
        else:
            buttons = _buttons(lang, ("done", f"done:{action_id}"), ("assign", f"assign:{action_id}"), ("later", f"later:{action_id}"))
        messages.append(_msg(text, buttons=buttons))
    return messages or [_home_message("no_actions", lang)]


def _now(data: BotData) -> pd.Timestamp:
    now = pd.Timestamp(data.now())
    return now.tz_convert(TIMEZONE) if now.tzinfo is not None else now


def _furnace_targets(block: dict) -> str | None:
    """'FG 600, SG 625' from furnace_targets_kwh_per_t (P3 contract), or None."""
    targets = block.get("furnace_targets_kwh_per_t")
    if not isinstance(targets, dict):
        return None
    parts = [f"{GRADE_SHORT.get(grade, str(grade)[:12])} {_num(value)}" for grade, value in targets.items() if _num(value) != "—"]
    return ", ".join(parts[:4]) or None


def _furnace_line(block: dict, lang: str) -> str | None:
    """R2K14: the furnace kWh per liquid tonne the supervisor controls, beside
    the grade targets. Targets only if the day's furnace figure is missing;
    nothing (the pre-contract brief) if the targets are missing."""
    targets = _furnace_targets(block)
    if targets is None:
        return None
    furnace = _num(block.get("furnace_kwh_per_t_liquid"))
    if furnace == "—":
        return tr("brief_furnace_targets", lang, targets=targets)
    return tr("brief_furnace", lang, furnace=furnace, targets=targets)


def _missing_weights_line(block: dict, lang: str) -> str | None:
    """One short line asking for real missing heat weights only when a recent day lacks them."""
    info = block.get("missing_weights")
    if not isinstance(info, dict):
        return None
    try:
        count = int(info.get("count") or 0)
    except (TypeError, ValueError):
        return None
    if count <= 0:
        return None
    ts = _timestamp(info.get("date"))
    when = day_month(ts.date(), lang) if ts is not None else str(info.get("short_date") or "—")
    key = "brief_missing_weight_one" if count == 1 else "brief_missing_weights"
    return tr(key, lang, count=count, date=when)


def _brief(data: BotData, phone: str, lang: str) -> list[dict]:
    # The adapter steps back from yesterday to the last complete production day.
    yesterday = (_now(data).normalize() - pd.Timedelta(days=1)).date()
    block = data.daily_brief(day=yesterday)
    lines = [tr("brief_head", lang, day=_day(block.get("date"), lang))]
    if furnace := _furnace_line(block, lang):
        lines.append(furnace)
    # The M&V value is the sum over the usable reporting days, so the brief names the day count.
    lines.append(tr("brief_body", lang, sec=_num(block.get("sec_kwh_per_t_good")), baseline=_num(block.get("baseline_sec")), wasted=rupees(block.get("wasted_rs")), verified=rupees(block.get("verified_saving_rs_month")), days=_num(block.get("verified_days"))))
    if missing_line := _missing_weights_line(block, lang):
        lines.append(missing_line)
    # Label current alerts so they are not read as the past day's metrics.
    return [_msg(_source("\n".join(lines), block, lang))] + _actions(data, phone, lang, block.get("top_actions") or [], labelled=False, header=tr("alerts_now", lang))


# --- Opt-in (R2K15) -------------------------------------------------------------
# The bot keeps its own record per phone under store meta 'bot.optin.<phone>'
# = {opted_in, ts, source}, and also reports to the data layer when it offers
# record_opt_in(phone, ts) / record_opt_out(phone, ts). A phone with no bot
# record defers to data.opted_in(phone) (e.g. a signed onboarding line).

def _consent_record(data: BotData, phone: str) -> dict | None:
    record = data.store().get_meta(f"bot.optin.{phone}", None)
    return record if isinstance(record, dict) and "opted_in" in record else None


def opted_in(data: BotData, phone: str) -> bool:
    """May business-initiated messages (scheduled brief, plan, alerts) go to
    this phone? Replies to the phone's own messages never need this."""
    record = _consent_record(data, phone)
    if record is not None:
        return bool(record["opted_in"])
    check = getattr(data, "opted_in", None)
    return bool(check(phone)) if callable(check) else False


def _set_consent(data: BotData, phone: str, value: bool, source: str) -> None:
    ts = pd.Timestamp(data.now()).isoformat()
    data.store().set_meta(f"bot.optin.{phone}", {"opted_in": value, "ts": ts, "source": source})
    method = getattr(data, "record_opt_in" if value else "record_opt_out", None)
    if callable(method):
        method(phone, ts)


def _optin_message(data: BotData, lang: str) -> dict:
    return _msg(tr("optin_confirm", lang, plant=str(data.plant().get("name", "UrjaLens"))[:150]))


def _with_confirmation(messages: list[dict], confirmation: str) -> list[dict]:
    """Attach the one-time opt-in confirmation to the first reply, so a first
    message still gets one reply per answer; a separate bubble only if the
    combined text would exceed WhatsApp's body limit."""
    if messages and len(messages[0]["text"]) + 2 + len(confirmation) <= 1024:
        first = {**messages[0], "text": messages[0]["text"] + "\n\n" + confirmation}
        validate_message(first)
        return [first] + messages[1:]
    return messages + [_msg(confirmation)]


def render_daily_brief(data: BotData, phone: str) -> list[dict]:
    """Scheduled brief: nothing for a phone that has not opted in."""
    if not opted_in(data, phone):
        return []
    lang = _lang(data, phone)
    return _finish(_brief(data, phone, lang), phone, lang, data.now())


def _plan_id(plan: dict) -> str:
    """The plan's fingerprint is its server-side plan_id. A content hash stands in
    only for an adapter that predates plan ids."""
    plan_id = plan.get("plan_id")
    if isinstance(plan_id, str) and plan_id:
        return plan_id
    return "h" + hashlib.sha256(json.dumps(plan, sort_keys=True, default=str).encode()).hexdigest()[:32]


def _accepts_plan_id(data: BotData) -> bool:
    try:
        return len(inspect.signature(data.tomorrow_plan).parameters) > 0
    except (TypeError, ValueError):
        return True


def _fetch_plan(data: BotData, plan_id: str | None = None) -> dict:
    if not plan_id:
        plan = data.tomorrow_plan()
    elif _accepts_plan_id(data):
        plan = data.tomorrow_plan(plan_id)
    else:
        plan = data.tomorrow_plan()
        if isinstance(plan, dict) and _plan_id(plan) != plan_id:
            plan = {"status": "unknown_plan"}
    return plan if isinstance(plan, dict) else {}


def _valid_plan(plan: dict) -> bool:
    return bool(plan.get("starts")) and plan.get("status") == "optimal" and plan.get("day") is not None


def _plan_heading(plan: dict, data: BotData) -> str:
    day = _timestamp(plan.get("day"))
    tomorrow = (_now(data).normalize() + pd.Timedelta(days=1)).date()
    if plan.get("rolled_from") or day is None or day.date() != tomorrow:
        return "plan_next_day"
    return "plan_tomorrow"


def _mould_line(plan: dict, lang: str) -> str | None:
    ready = plan.get("mould_ready")
    if not isinstance(ready, dict):
        return None
    try:
        initial = int(ready["initial_heats"])
        per_hour = float(ready["per_hour"])
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    if initial < 0 or not math.isfinite(per_hour) or per_hour <= 0:
        return None
    # Round the interval to 5 min: it is a pacing guide, not a schedule.
    minutes = max(5, int(round(60 / per_hour / 5)) * 5)
    return tr("plan_moulds", lang, initial=initial, first=_time(plan["starts"][0]), minutes=minutes)


def _show_plan(data: BotData, phone: str, lang: str, plan: dict) -> list[dict]:
    plan_id = _plan_id(plan)
    store = data.store()
    store.set_meta(f"bot.plan.{phone}", {"plan_id": plan_id, "day": str(plan["day"])})
    seen = [p for p in (store.get_meta(f"bot.plans_seen.{phone}", None) or []) if p != plan_id]
    store.set_meta(f"bot.plans_seen.{phone}", (seen + [plan_id])[-SEEN_PLANS:])
    starts = plan["starts"]
    lines = [tr("plan_body", lang, heading=tr(_plan_heading(plan, data), lang), day=_day(plan["day"], lang), n_heats=_num(plan.get("n_heats") or len(starts)), times=" ".join(_time(start) for start in starts), moved=_num(plan.get("heats_moved_out_of_peak")))]
    if moulds := _mould_line(plan, lang):
        lines.append(moulds)
    saving = plan.get("saving_rs_day")
    lines.append(tr("plan_saving", lang, saving=rupees(saving)) if saving is not None else tr("plan_saving_none", lang))
    if plan.get("custom"):
        lines.append(tr("plan_custom", lang))
    return [_msg(_source("\n".join(lines), plan, lang), buttons=_buttons(lang, ("approve", f"approve:{plan_id}"), ("change", "change")))]


def _plan(data: BotData, phone: str, lang: str, plan_id: str | None = None) -> list[dict]:
    """Default plan for the text intent; `plan:<plan_id>` shows exactly the
    Scheduler's plan (D9)."""
    plan = _fetch_plan(data, plan_id)
    if plan.get("status") == "unknown_plan":
        return [_home_message("plan_stale", lang)]
    if not _valid_plan(plan):
        if not plan_id:
            data.store().set_meta(f"bot.plan.{phone}", None)
        return [_home_message("plan_unavailable", lang)]
    return _show_plan(data, phone, lang, plan)


def render_plan(data: BotData, phone: str, plan_id: str | None = None) -> list[dict]:
    """Business-initiated plan: nothing for a phone that has not opted in."""
    if not opted_in(data, phone):
        return []
    lang = _lang(data, phone)
    return _finish(_plan(data, phone, lang, plan_id), phone, lang, data.now())


def _approve(data: BotData, phone: str, lang: str, requested: str) -> list[dict]:
    store = data.store()
    requested = requested or (store.get_meta(f"bot.plan.{phone}", None) or {}).get("plan_id") or ""
    # Only a plan this phone was shown can be approved, and only as shown.
    if not requested or requested not in (store.get_meta(f"bot.plans_seen.{phone}", None) or []):
        return [_home_message("plan_stale", lang)]
    plan = _fetch_plan(data, requested)
    if plan.get("status") == "unknown_plan" or not _valid_plan(plan) or _plan_id(plan) != requested:
        return [_home_message("plan_stale", lang)]
    # Server-side approval when the adapter offers it: idempotent, and it refuses
    # a plan that has expired, gone stale or been superseded since it was shown.
    server_approve = getattr(data, "approve_plan", None)
    if callable(server_approve):
        result = server_approve(requested, phone) or {}
        if not result.get("approved"):
            return [_home_message("plan_stale", lang)]
    day = str(plan["day"])
    store.set_meta(f"bot.plan_approved.{day}", {"phone": phone, "ts": pd.Timestamp(data.now()).isoformat(), "plan_id": requested})
    return [_home_message("plan_approved", lang, day=_day(day, lang))]


def render_alert(finding: dict, lang: str, *, phone: str = "", now: object = None, data: BotData | None = None) -> list[dict]:
    """Render an alert without needing BotData.

    Scheduled callers should pass ``phone=phone, now=data.now(), data=data``:
    with ``data`` the alert is empty for a phone that has not opted in. Without
    ``now`` the event's last evidence timestamp is used, with the Unix epoch for
    undated findings, so repeated renders stay deterministic.
    """
    if data is not None and not opted_in(data, phone):
        return []
    lang = lang if lang in LANGUAGES else "en"
    risk = _is_risk(finding)
    question = _is_question(finding)
    text = (_finding(finding, lang) if question else
            tr("risk_alert_body" if risk else "alert_body", lang, finding=_finding(finding, lang), saving=rupees(finding.get("rs_per_month"))))
    params = finding.get("params") or {}
    hourly = params.get("rs_per_hour")
    if hourly is None:
        try:
            hourly = float(params["rs_per_occurrence"]) / float(params["hours"])
        except (KeyError, TypeError, ValueError, ZeroDivisionError):
            hourly = None
    # A demand spike is a monthly charge risk, not an hourly waste rate.
    if hourly is not None and not risk and not question:
        text += "\n" + tr("hourly", lang, saving=rupees(hourly))
    if finding.get("severity") == "critical":
        text = "⚠️ " + text
    action_id = str(finding.get("id", ""))
    if not action_id:
        buttons = _buttons(lang, ("menu", "menu"))
    elif question:
        buttons = _buttons(lang, ("assign", f"assign:{action_id}"), ("later", f"later:{action_id}"))
    elif risk:
        buttons = _buttons(lang, ("noted", f"noted:{action_id}"), ("assign", f"assign:{action_id}"))
    else:
        buttons = _buttons(lang, ("done", f"done:{action_id}"), ("assign", f"assign:{action_id}"))
    evidence = finding.get("evidence") or [{}]
    timestamp = now if now is not None else finding.get("ts") or evidence[-1].get("end") or "1970-01-01T00:00:00+00:00"
    return _finish([_msg(_source(text, finding, lang), buttons=buttons)], phone, lang, timestamp)


_GRADE = r"(?P<grade>FG(?:260)?|SG(?:500(?:-7)?)?)"
_WEIGHT = r"(?P<weight>[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*(?P<unit>kgs?|t)?"
# An optional 'log heat' prefix, so the simulator label 'Log heat H 7 SG 1450'
# also works when typed.
_NUMBER = r"(?:log(?:\s+a)?(?:\s+heat)?\s+)?(?:(?:h|heat)\s*)?(?P<number>[0-9]+)"
# Grade then weight ('H 7 SG 1450'), or the older order ('H7 1480 SG500').
HEAT_PATTERNS = (re.compile(rf"{_NUMBER}\s+{_GRADE}\s+{_WEIGHT}", re.I), re.compile(rf"{_NUMBER}\s+{_WEIGHT}\s+{_GRADE}", re.I))
HEAT_LIKE = re.compile(r"^(?:log(?:\s+a)?(?:\s+heat)?\s+)?(?:(?:h|heat)\s*)?[0-9]", re.I)
KG_THRESHOLD = 100


def parse_heat(text: str) -> tuple[int, str, float] | None:
    """Strict Latin heat entry; reject unsupported grades/weights before logging.

    Melters log kilograms: a value above 100, or one marked kg, is kg ÷ 1,000.
    Tonnes still work. Anything outside 0.5–3.0 t after conversion is a typo.
    """
    entry = text.strip()
    match = next((m for pattern in HEAT_PATTERNS if (m := pattern.fullmatch(entry))), None)
    if not match:
        return None
    try:
        number, grade, value = int(match["number"]), match["grade"].upper(), float(match["weight"].replace(",", ""))
    except (ValueError, OverflowError):
        return None
    unit = (match["unit"] or "").lower()
    tonnes = value / 1000 if unit.startswith("kg") or (not unit and value > KG_THRESHOLD) else value
    tonnes = round(tonnes, 4)
    if number < 1 or not 0.5 <= tonnes <= 3.0:
        return None
    return number, "FG260" if grade.startswith("FG") else "SG500-7", tonnes


def _time(value: object) -> str:
    timestamp = _timestamp(value)
    return timestamp.strftime("%H:%M") if timestamp is not None else "—"


def _heat(data: BotData, parsed: tuple, lang: str) -> list[dict]:
    heat_no, grade, tonnes = parsed
    result = data.log_heat(heat_no, grade, tonnes)
    if not result.get("ok"):
        return [_home_message("log_failed", lang)]
    # P3 contract: a receipt not saved to the shared plant log is a preview.
    preview = result.get("saved_to_plant_log") is False or result.get("preview") is True
    text = tr("log_preview" if preview else "log_ok", lang, heat_no=heat_no, grade=grade, tonnes=_num(tonnes, 3), kwh=_num(result.get("kwh")), sec=_num(result.get("sec_kwh_per_t")), hold=_num(result.get("hold_min")))
    try:
        long_hold = float(result.get("hold_min", 0)) > 15
    except (TypeError, ValueError):
        long_hold = False
    if long_hold:
        text += "\n" + tr("hold_note", lang)
    return [_msg(_source(text, result, lang), buttons=_buttons(lang, ("log", "log"), ("menu", "menu")))]


def _bill(data: BotData, lang: str) -> list[dict]:
    method = getattr(data, "bill", None)
    block = method() if callable(method) else None
    if not isinstance(block, dict) or block.get("total_rs") is None:
        return [_home_message("bill_unavailable", lang)]
    month = _timestamp(f"{block.get('month')}-01") or _now(data)
    floor = block.get("floor_kva")
    lines = [tr("bill_head", lang, month=month_year(month.date(), lang), days=_num(block.get("days")), kwh=_num(block.get("kwh")), energy=rupees(block.get("energy_rs")))]
    # P3 contract: kwh_by_band {peak, normal, night}. TN HT bills show the ToD split.
    bands = block.get("kwh_by_band")
    if isinstance(bands, dict):
        for band in ("peak", "night"):
            if _num(bands.get(band)) != "—":
                lines.append(tr(f"bill_{band}", lang, **{f"{band}_kwh": _num(bands.get(band)), f"{band}_pct": _band_pct(data, band)}))
    lines.append(tr("bill_body", lang, md=_num(block.get("md_kva")), billable=_num(block.get("billable_kva")), floor=_num(floor), demand=rupees(block.get("demand_rs")), pf=_num(block.get("pf"), 3), pf_penalty=rupees(block.get("pf_penalty_rs")), total=rupees(block.get("total_rs"))))
    if block.get("electricity_tax_included") is False:
        lines.append(tr("bill_tax_excluded", lang))
    lines.append(tr("bill_tariff", lang, tariff=str(block.get("tariff_name") or "—")[:80]))
    try:
        below_floor = float(block["md_kva"]) < float(floor)
    except (KeyError, TypeError, ValueError):
        below_floor = False
    if below_floor:
        lines.append(tr("bill_floor_note", lang, floor=_num(floor)))
    return [_msg(_source("\n".join(lines), block, lang), buttons=_buttons(lang, ("menu", "menu")))]


def _band_pct(data: BotData, band: str) -> str:
    """'+25%' / '-5%' from the plant's tariff bands when the adapter exposes
    them (services.plant does), else the TN HT-I A defaults."""
    try:
        bands = data.plant().get("tariff", {}).get("bands") or []
        multiplier = next(float(b["multiplier"]) for b in bands if isinstance(b, dict) and b.get("band") == band)
        if not math.isfinite(multiplier):
            raise ValueError
    except (AttributeError, StopIteration, KeyError, TypeError, ValueError):
        return DEFAULT_BAND_PCT[band]
    pct = round((multiplier - 1) * 100)
    return f"{'+' if pct >= 0 else '-'}{abs(pct)}%"


def _resolve(data: BotData, phone: str, action_id: str) -> dict | None:
    return next((f for f in data.actions(k=10000) if f.get("id") == action_id), None) or data.store().get_meta(f"bot.action.{phone}.{action_id}", None)


def _action_reply(command: str, data: BotData, phone: str, lang: str) -> list[dict]:
    operation, _, action_id = command.partition(":")
    if operation == "owner":
        owner, _, action_id = action_id.partition(":")
        pending = data.store().get_meta(f"bot.assign.{phone}", None)
        if owner not in OWNERS or action_id != pending:
            return [_home_message("not_found", lang)]
        updated = data.set_action_status(action_id, "assigned", owner)
        if not updated:
            return [_home_message("not_found", lang)]
        data.store().set_meta(f"bot.assign.{phone}", None)
        _remember(data, phone, updated)
        return [_home_message("assigned_body", lang, owner=tr(owner, lang))]
    finding = _resolve(data, phone, action_id)
    if not finding:
        return [_home_message("not_found", lang)]
    if operation == "done":
        updated = data.set_action_status(action_id, "done")
        if not updated:
            return [_home_message("not_found", lang)]
        _remember(data, phone, updated)
        return [_home_message("done_body", lang, saving=rupees(updated.get("rs_per_month")))]
    if operation == "later":
        return [_home_message("later_body", lang)]
    if operation == "noted":
        # An acknowledgement only: a risk stays open until the spike stops recurring.
        data.store().set_meta(f"bot.noted.{phone}.{action_id}", {"ts": pd.Timestamp(data.now()).isoformat()})
        return [_home_message("noted_body", lang)]
    data.store().set_meta(f"bot.assign.{phone}", action_id)
    return [_msg(tr("owner_prompt", lang), listing={"title": tr("assign", lang), "rows": [{"id": f"owner:{owner}:{action_id}", "title": tr(owner, lang)} for owner in OWNERS]})]


def _scheduler_url(data: BotData) -> str:
    settings = getattr(data, "settings", None) or getattr(getattr(data, "state", None), "settings", None)
    value = getattr(settings, "public_url", "") if settings is not None else getattr(data, "public_url", "")
    if not isinstance(value, str) or re.search(r"[\s{}<>]", value):
        return ""
    try:
        parsed = urlsplit(value)
        if parsed.scheme in ("http", "https") and parsed.hostname and not parsed.username and not parsed.password:
            return urlunsplit((parsed.scheme, parsed.netloc, parsed.path.rstrip("/") + "/scheduler", "", ""))
    except ValueError:
        pass
    return ""


def _fold(value: str) -> str:
    return unicodedata.normalize("NFC", value).casefold()


# Typed text is NFC-normalised, so compare against NFC keywords: precomposed
# nukta letters such as U+095B 'ज़' decompose under NFC.
_INTENT_WORDS = {intent: frozenset(_fold(word) for word in words) for intent, words in INTENTS.items()}
_LABELS = {intent: frozenset(_fold(value) for value in TEMPLATES[intent].values()) for intent in ("approve", "change")}


def _dispatch(command: str, text: str, data: BotData, phone: str, lang: str) -> list[dict]:
    # Also accept the human-visible labels when a supervisor types a reply.
    for name, label in NAMES.items():
        if command == _fold(label):
            command = f"lang:{name}"
            break
    for intent, labels in _LABELS.items():
        if command in labels:
            command = intent
            break
    if command.startswith(("done:", "assign:", "later:", "noted:", "owner:")):
        return _action_reply(command, data, phone, lang)
    if command.startswith("lang:"):
        selected = command.partition(":")[2]
        if selected in LANGUAGES:
            _lang(data, phone, selected)
            return [_home_message("language_saved", selected)]
    if command.startswith("plan:") and command.partition(":")[2]:
        return _plan(data, phone, lang, command.partition(":")[2])
    if command == "approve" or command.startswith("approve:"):
        return _approve(data, phone, lang, command.partition(":")[2])
    if command == "change":
        url = _scheduler_url(data)
        return [_msg(tr("change_body", lang) + ("\n" + url if url else ""), buttons=_buttons(lang, ("menu", "menu")))]
    intent = next((key for key, words in _INTENT_WORDS.items() if command in words), None)
    if intent == "menu":
        return [_msg(tr("welcome", lang, plant=str(data.plant().get("name", "UrjaLens"))[:150])), _menu(lang)]
    if intent == "brief":
        return _brief(data, phone, lang)
    if intent == "actions":
        return _actions(data, phone, lang)
    if intent == "log":
        return [_home_message("log_instructions", lang)]
    if intent == "plan":
        return _plan(data, phone, lang)
    if intent == "bill":
        return _bill(data, lang)
    if intent == "status":
        live = data.live_status()
        body = tr("live_body", lang, time=_time(live.get("ts")), state=tr(_state_key(live.get("furnace_state")), lang), furnace_kw=_num(live.get("furnace_kw")), kw=_num(live.get("incomer_kw")), kwh=_num(live.get("today_kwh")), heats=_num(live.get("heats_today")))
        return [_msg(_source(body, live, lang), buttons=_buttons(lang, ("menu", "menu")))]
    if intent == "language":
        return [_msg(tr("choose_language", lang), listing={"title": tr("language", lang), "rows": [{"id": f"lang:{code}", "title": NAMES[code]} for code in ("ta", "en", "hi", "kn", "te")]})]
    if parsed := parse_heat(text):
        return _heat(data, parsed, lang)
    if HEAT_LIKE.match(text):
        return [_home_message("log_invalid", lang)]
    return [_home_message("help", lang)]


def _state_key(value: object) -> str:
    state = FURNACE_STATES.get(re.sub(r"[\s\-]+", "_", str(value or "").strip().lower()))
    return f"state_{state}" if state else "state_unknown"


_CONSENT = {_fold(word): action for action, words in CONSENT_WORDS.items() for word in words}


def handle(inbound: dict, data: BotData) -> list[dict]:
    """Reply to one inbound message. Replies never depend on opt-in.

    Opt-in (R2K15): the phone's own first message (e.g. 'Hi' from the panel's
    click-to-chat QR) or START records consent with a timestamp and gets a
    one-time confirmation naming UrjaLens. STOP withdraws it; only START turns
    it back on.
    """
    phone = str(inbound.get("phone") or inbound.get("from") or "")
    lang = _lang(data, phone, inbound.get("lang"))
    text = str(inbound.get("text") or "").strip()[:4096]
    # IDs are case sensitive and may contain ':' inside an engine finding ID.
    button_id = inbound.get("button_id")
    command = str(button_id).strip() if button_id else _fold(text).strip(" .!?।\n\t")
    consent = _CONSENT.get(_fold(command))
    if consent == "stop":
        _set_consent(data, phone, False, "stop")
        messages = [_msg(tr("optout_confirm", lang))]
    elif consent == "start":
        _set_consent(data, phone, True, "start")
        messages = [_optin_message(data, lang), _menu(lang)]
    else:
        messages = _dispatch(command, text, data, phone, lang)
        lang = _lang(data, phone)
        if _consent_record(data, phone) is None and not opted_in(data, phone):
            _set_consent(data, phone, True, "first_message")
            messages = _with_confirmation(messages, _optin_message(data, lang)["text"])
    lang = _lang(data, phone)
    return _finish(messages, phone, lang, data.now())
