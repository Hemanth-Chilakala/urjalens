"""Deterministic, five-language supervisor bot, independent of FastAPI.

Integration: supply the BotData protocol below. For Scheduler links the adapter
may expose ``data.settings.public_url`` (or ``data.public_url``). No global state
or network access is involved in handling a conversation.
"""

from __future__ import annotations

from datetime import date
import hashlib
import json
import math
import re
import unicodedata
from typing import Protocol, Any
from urllib.parse import urlsplit, urlunsplit

import pandas as pd

from .i18n import INTENTS, LANGUAGES, NAMES, TEMPLATES, tr
from .limits import validate_message, validate_templates

__all__ = ["BotData", "handle", "parse_heat", "render_daily_brief", "render_alert", "render_plan", "validate_message", "validate_templates"]


class BotData(Protocol):
    def now(self) -> pd.Timestamp: ...
    def plant(self) -> dict: ...
    def daily_brief(self, day: date | None = None) -> dict: ...
    def actions(self, k: int = 3) -> list[dict]: ...
    def set_action_status(self, action_id: str, status: str, assignee: str | None = None) -> dict | None: ...
    def tomorrow_plan(self) -> dict: ...
    def log_heat(self, heat_no: int, grade: str, tonnes: float) -> dict: ...
    def live_status(self) -> dict: ...
    def store(self) -> Any: ...


def _num(value: object, places: int = 0) -> str:
    try:
        number = float(value)
        if not math.isfinite(number):
            return "—"
        return f"{number:,.{places}f}".rstrip("0").rstrip(".") if places else f"{number:,.0f}"
    except (TypeError, ValueError, OverflowError):
        return "—"


def rupees(value: object) -> str:
    try:
        number = float(value)
        if not math.isfinite(number):
            return "—"
        digits = str(int(round(abs(number))))
    except (TypeError, ValueError, OverflowError):
        return "—"
    head, tail, groups = digits[:-3], digits[-3:], []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ("−" if number < 0 else "") + "₹" + ",".join(groups + [tail])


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
    return _msg(tr("menu_body", lang), listing={"title": tr("menu", lang), "rows": [{"id": intent, "title": tr(intent, lang)} for intent in ("brief", "actions", "log", "plan", "status", "language")]})


def _home_message(key: str, lang: str, **params: object) -> dict:
    return _msg(tr(key, lang, **params), buttons=_buttons(lang, ("menu", "menu")))


def _finding(finding: dict, lang: str) -> str:
    key = finding.get("key")
    if not isinstance(key, str) or key not in TEMPLATES or not key.startswith("finding."):
        return str(finding.get("title") or finding.get("body") or "—")[:450]
    # Tolerate missing/new params, None and non-finite numeric values. Do not
    # translate the engine's English 'action' or 'basis' fields verbatim.
    values = {}
    params = finding.get("params")
    for name, value in (params if isinstance(params, dict) else {}).items():
        if isinstance(value, (float, int)):
            values[name] = _num(value, 3 if name in ("min_pf", "pf_target") else 1)
        elif isinstance(value, str):
            values[name] = value[:120]
    class Missing(dict):
        def __missing__(self, key):
            return "—"
    return TEMPLATES[key][lang].format_map(Missing(values))


def _remember(data: BotData, phone: str, finding: dict) -> None:
    data.store().set_meta(f"bot.action.{phone}.{finding['id']}", finding)


def _actions(data: BotData, phone: str, lang: str, findings: list[dict] | None = None, labelled: bool = True) -> list[dict]:
    """Action bubbles. The provenance line appears once per reply, not per bubble:
    on the first bubble, or not at all when the caller's own message carries it."""
    findings = data.actions(k=3) if findings is None else findings[:3]
    messages = []
    for n, finding in enumerate(findings, 1):
        _remember(data, phone, finding)
        action_id = str(finding["id"])
        text = tr("action_body", lang, n=n, finding=_finding(finding, lang), saving=rupees(finding.get("rs_per_month")))
        if labelled and n == 1:
            text = _source(text, finding, lang)
        messages.append(_msg(text, buttons=_buttons(lang, ("done", f"done:{action_id}"), ("assign", f"assign:{action_id}"), ("later", f"later:{action_id}"))))
    return messages or [_home_message("no_actions", lang)]


def _brief(data: BotData, phone: str, lang: str) -> list[dict]:
    yesterday = (pd.Timestamp(data.now()).normalize() - pd.Timedelta(days=1)).date()
    block = data.daily_brief(day=yesterday)
    text = tr("brief_body", lang, day=block.get("date", "—"), sec=_num(block.get("sec_kwh_per_t_good")), target=_num(block.get("target_sec")), baseline=_num(block.get("baseline_sec")), wasted=rupees(block.get("wasted_rs")), verified=rupees(block.get("verified_saving_rs_month")))
    return [_msg(_source(text, block, lang))] + _actions(data, phone, lang, block.get("top_actions") or [], labelled=False)


def render_daily_brief(data: BotData, phone: str) -> list[dict]:
    lang = _lang(data, phone)
    return _finish(_brief(data, phone, lang), phone, lang, data.now())


def _plan_fingerprint(plan: dict) -> str:
    return hashlib.sha256(json.dumps(plan, sort_keys=True, default=str).encode()).hexdigest()


def _valid_plan(plan: dict) -> bool:
    return bool(plan.get("starts")) and plan.get("status") == "optimal"


def _plan(data: BotData, phone: str, lang: str) -> list[dict]:
    plan = data.tomorrow_plan()
    if not _valid_plan(plan):
        data.store().set_meta(f"bot.plan.{phone}", None)
        return [_home_message("plan_unavailable", lang)]
    day = str(plan["day"])
    data.store().set_meta(f"bot.plan.{phone}", {"day": day, "fingerprint": _plan_fingerprint(plan)})
    times = " ".join(_time(start) for start in plan["starts"])
    text = tr("plan_body", lang, day=day, times=times, moved=_num(plan.get("heats_moved_out_of_peak")), saving=rupees(plan.get("saving_rs_day")))
    return [_msg(_source(text, plan, lang), buttons=_buttons(lang, ("approve", f"approve:{day}"), ("change", "change")))]


def render_plan(data: BotData, phone: str) -> list[dict]:
    lang = _lang(data, phone)
    return _finish(_plan(data, phone, lang), phone, lang, data.now())


def render_alert(finding: dict, lang: str, *, phone: str = "", now: object = None) -> list[dict]:
    """Render an alert without needing BotData.

    Scheduled callers should pass ``phone=phone, now=data.now()``. Otherwise the
    event's last evidence timestamp is used, with the Unix epoch for undated
    findings. This keeps repeated renders deterministic without a wall clock.
    """
    lang = lang if lang in LANGUAGES else "en"
    text = tr("alert_body", lang, finding=_finding(finding, lang), saving=rupees(finding.get("rs_per_month")))
    params = finding.get("params") or {}
    hourly = params.get("rs_per_hour")
    if hourly is None:
        try:
            hourly = float(params["rs_per_occurrence"]) / float(params["hours"])
        except (KeyError, TypeError, ValueError, ZeroDivisionError):
            hourly = None
    if hourly is not None:
        text += "\n" + tr("hourly", lang, saving=rupees(hourly))
    if finding.get("severity") == "critical":
        text = "⚠️ " + text
    action_id = str(finding.get("id", ""))
    buttons = _buttons(lang, ("done", f"done:{action_id}"), ("assign", f"assign:{action_id}")) if action_id else _buttons(lang, ("menu", "menu"))
    evidence = finding.get("evidence") or [{}]
    timestamp = now if now is not None else finding.get("ts") or evidence[-1].get("end") or "1970-01-01T00:00:00+00:00"
    return _finish([_msg(_source(text, finding, lang), buttons=buttons)], phone, lang, timestamp)


HEAT_PATTERN = re.compile(r"^(?:(?:h|heat)\s*)?([0-9]+)\s+(FG(?:260)?|SG(?:500(?:-7)?)?)\s+([0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*t?$", re.I)


def parse_heat(text: str) -> tuple[int, str, float] | None:
    """Strict Latin heat entry; reject unsupported grades/tonnes before logging."""
    match = HEAT_PATTERN.fullmatch(text.strip())
    if not match:
        return None
    try:
        number, grade, tonnes = int(match[1]), match[2].upper(), float(match[3])
    except (ValueError, OverflowError):
        return None
    if number < 1 or not 0.5 <= tonnes <= 3.0:
        return None
    return number, "FG260" if grade.startswith("FG") else "SG500-7", tonnes


def _time(value: object) -> str:
    try:
        timestamp = pd.Timestamp(value)
        if pd.isna(timestamp):
            return "—"
        if timestamp.tzinfo is not None:
            timestamp = timestamp.tz_convert("Asia/Kolkata")
        return timestamp.strftime("%H:%M")
    except (TypeError, ValueError):
        return "—"


def _heat(data: BotData, parsed: tuple, lang: str) -> list[dict]:
    heat_no, grade, tonnes = parsed
    result = data.log_heat(heat_no, grade, tonnes)
    if not result.get("ok"):
        return [_home_message("log_failed", lang)]
    text = tr("log_ok", lang, heat_no=heat_no, grade=grade, tonnes=_num(tonnes, 2), kwh=_num(result.get("kwh")), sec=_num(result.get("sec_kwh_per_t")), hold=_num(result.get("hold_min")))
    try:
        long_hold = float(result.get("hold_min", 0)) > 15
    except (TypeError, ValueError):
        long_hold = False
    if long_hold:
        text += "\n" + tr("hold_note", lang)
    return [_msg(_source(text, result, lang), buttons=_buttons(lang, ("log", "log"), ("menu", "menu")))]


def _resolve(data: BotData, phone: str, action_id: str) -> dict | None:
    return next((f for f in data.actions(k=10000) if f.get("id") == action_id), None) or data.store().get_meta(f"bot.action.{phone}.{action_id}", None)


def _action_reply(command: str, data: BotData, phone: str, lang: str) -> list[dict]:
    operation, _, action_id = command.partition(":")
    if operation == "owner":
        owner, _, action_id = action_id.partition(":")
        pending = data.store().get_meta(f"bot.assign.{phone}", None)
        if owner not in ("maintenance", "production", "electrical") or action_id != pending:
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
    data.store().set_meta(f"bot.assign.{phone}", action_id)
    return [_msg(tr("owner_prompt", lang), listing={"title": tr("assign", lang), "rows": [{"id": f"owner:{owner}:{action_id}", "title": tr(owner, lang)} for owner in ("maintenance", "production", "electrical")]})]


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


def _dispatch(command: str, text: str, data: BotData, phone: str, lang: str) -> list[dict]:
    # Also accept the human-visible labels when a supervisor types a reply.
    for name, label in NAMES.items():
        if command == label.casefold():
            command = f"lang:{name}"
            break
    for intent in ("approve", "change"):
        if command in (value.casefold() for value in TEMPLATES[intent].values()):
            command = intent
            break
    if command.startswith(("done:", "assign:", "later:", "owner:")):
        return _action_reply(command, data, phone, lang)
    if command.startswith("lang:"):
        selected = command.partition(":")[2]
        if selected in LANGUAGES:
            _lang(data, phone, selected)
            return [_home_message("language_saved", selected)]
    if command == "approve" or command.startswith("approve:"):
        plan = data.tomorrow_plan()
        seen = data.store().get_meta(f"bot.plan.{phone}", None)
        requested_day = command.partition(":")[2] or (seen or {}).get("day")
        if not _valid_plan(plan) or not seen or requested_day != str(plan.get("day")) or seen.get("fingerprint") != _plan_fingerprint(plan):
            return [_home_message("plan_stale", lang)]
        day = str(plan["day"])
        data.store().set_meta(f"bot.plan_approved.{day}", {"phone": phone, "ts": data.now().isoformat(), "fingerprint": seen["fingerprint"]})
        return [_home_message("plan_approved", lang, day=day)]
    if command == "change":
        url = _scheduler_url(data)
        return [_msg(tr("change_body", lang) + ("\n" + url if url else ""), buttons=_buttons(lang, ("menu", "menu")))]
    intent = next((key for key, words in INTENTS.items() if command in words), None)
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
    if intent == "status":
        live = data.live_status()
        state = str(live.get("furnace_state", "unknown")).lower()
        state = {"melting": "melt", "holding": "hold", "idle": "off"}.get(state, state)
        state_key = f"state_{state}" if f"state_{state}" in TEMPLATES else "state_unknown"
        body = tr("live_body", lang, time=_time(live.get("ts")), state=tr(state_key, lang), furnace_kw=_num(live.get("furnace_kw")), kw=_num(live.get("incomer_kw")), kwh=_num(live.get("today_kwh")), heats=_num(live.get("heats_today")))
        return [_msg(_source(body, live, lang), buttons=_buttons(lang, ("menu", "menu")))]
    if intent == "language":
        return [_msg(tr("choose_language", lang), listing={"title": tr("language", lang), "rows": [{"id": f"lang:{code}", "title": NAMES[code]} for code in ("ta", "en", "hi", "kn", "te")]})]
    if parsed := parse_heat(text):
        return _heat(data, parsed, lang)
    if re.match(r"^(?:(?:h|heat)\s*)?[0-9]", text, re.I):
        return [_home_message("log_invalid", lang)]
    return [_home_message("help", lang)]


def handle(inbound: dict, data: BotData) -> list[dict]:
    phone = str(inbound.get("phone") or inbound.get("from") or "")
    lang = _lang(data, phone, inbound.get("lang"))
    text = str(inbound.get("text") or "").strip()[:4096]
    # IDs are case sensitive and may contain ':' inside an engine finding ID.
    button_id = inbound.get("button_id")
    command = str(button_id).strip() if button_id else unicodedata.normalize("NFC", text).casefold().strip(" .!?।\n\t")
    messages = _dispatch(command, text, data, phone, lang)
    lang = _lang(data, phone)
    return _finish(messages, phone, lang, data.now())
