"""WhatsApp limits, shared by renderers, transport and template tests."""

from string import Formatter

from .i18n import LANGUAGES, NAMES, TEMPLATES, tr

BUTTON_TITLES = {"menu", "done", "assign", "later", "approve", "change"}
ROW_TITLES = {"brief", "actions", "log", "plan", "status", "language", "maintenance", "production", "electrical"}
SAMPLE_PARAMS = {
    "plant": "Sri Murugan Castings", "day": "2026-11-04", "sec": "1,357",
    "target": "1,350", "baseline": "1,510", "wasted": "₹12,345",
    "verified": "₹1,23,456", "n": "1", "finding": "Compressor · 40 kW · 8 h",
    "saving": "₹12,345", "owner": "Maintenance", "heat_no": "7", "grade": "SG500-7",
    "tonnes": "1.45", "kwh": "906", "hold": "18", "times": "06:00 07:15 08:30 09:45 11:00 12:15 13:30 14:45 16:00 17:15",
    "moved": "3", "time": "14:30", "state": "Melting", "furnace_kw": "1,150",
    "kw": "40", "hours": "8", "heats": "7", "leak_pct": "24.5", "max_hold_min": "45",
    "target_hold_min": "7", "heats_to_move": "3", "move_to": "09:00–16:00",
    "min_pf": "0.92", "pf_target": "0.99", "max_kva": "1,420", "channel": "Sand plant",
}


def validate_message(message: dict) -> None:
    """Raise ValueError on invalid text/interactive shapes; len counts codepoints."""
    def require(condition: bool, reason: str) -> None:
        if not condition:
            raise ValueError(reason)

    body = message.get("text")
    require(isinstance(body, str) and 0 < len(body) <= 1024, "body must be 1–1024 characters")
    buttons, listing = message.get("buttons"), message.get("list")
    require(not (buttons is not None and listing is not None), "choose buttons or list")
    if buttons is not None:
        require(isinstance(buttons, list) and 1 <= len(buttons) <= 3, "1–3 reply buttons required")
        for button in buttons:
            require(isinstance(button.get("title"), str) and 0 < len(button["title"]) <= 20, "button title exceeds 20 characters")
            require(isinstance(button.get("id"), str) and 0 < len(button["id"]) <= 256, "invalid button id")
        require(len({b["id"] for b in buttons}) == len(buttons), "duplicate button id")
    if listing is not None:
        require(isinstance(listing.get("title"), str) and 0 < len(listing["title"]) <= 20, "list button title exceeds 20 characters")
        rows = listing.get("rows")
        require(isinstance(rows, list) and 1 <= len(rows) <= 10, "1–10 list rows required")
        for row in rows:
            require(isinstance(row.get("title"), str) and 0 < len(row["title"]) <= 24, "row title exceeds 24 characters")
            require(isinstance(row.get("description", ""), str) and len(row.get("description", "")) <= 72, "row description exceeds 72 characters")
            require(isinstance(row.get("id"), str) and 0 < len(row["id"]) <= 200, "invalid list row id")
        require(len({r["id"] for r in rows}) == len(rows), "duplicate list row id")


def validate_templates() -> dict:
    """Render every template × language; also validate each interactive label."""
    for key, translations in TEMPLATES.items():
        if set(translations) != set(LANGUAGES):
            raise ValueError(f"Missing translations: {key}")
        fields = {name for _, name, _, _ in Formatter().parse(translations["en"]) if name}
        for lang in LANGUAGES:
            actual = {name for _, name, _, _ in Formatter().parse(translations[lang]) if name}
            if fields != actual:
                raise ValueError(f"Placeholder mismatch: {key}/{lang}")
            body = tr(key, lang, **SAMPLE_PARAMS)
            message = {"text": body}
            if key in BUTTON_TITLES:
                message["buttons"] = [{"id": key, "title": body}]
            if key in ROW_TITLES:
                message["list"] = {"title": tr("menu", lang), "rows": [{"id": key, "title": body, "description": body}]}
            validate_message(message)
    for name in NAMES.values():
        validate_message({"text": name, "list": {"title": "Menu", "rows": [{"id": name, "title": name}]}})
    return {"templates": len(TEMPLATES), "languages": len(LANGUAGES), "renderings": len(TEMPLATES) * len(LANGUAGES)}
