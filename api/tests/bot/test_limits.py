import ast
from pathlib import Path

import pytest

from bot import handle, render_alert
from bot.i18n import LANGUAGES, NAMES, TEMPLATES, tr
from bot.limits import BUTTON_TITLES, ROW_TITLES, SAMPLE_PARAMS, validate_message, validate_templates

ROOT = Path(__file__).resolve().parents[3]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", TEMPLATES)
def test_every_template_in_every_language(key, lang):
    text = tr(key, lang, **SAMPLE_PARAMS)
    message = {"text": text}
    if key in BUTTON_TITLES:
        message["buttons"] = [{"id": key, "title": text}]
    if key in ROW_TITLES:
        message["list"] = {"title": tr("menu", lang), "rows": [{"id": key, "title": text, "description": text}]}
    validate_message(message)


def detective_keys():
    """Read engine source, without importing it or invoking the other API agent.

    Resolve literal emit roots and the channel loops used for dynamic roots.
    Fail loudly if a future emitter changes to an unrecognised key expression.
    """
    source = ast.parse((ROOT / "engine/urjalens/detectives.py").read_text(encoding="utf-8"))
    config = ast.parse((ROOT / "engine/urjalens/config.py").read_text(encoding="utf-8"))
    channels = next(ast.literal_eval(n.value) for n in config.body if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "CHANNELS" for t in n.targets))
    parents = {child: parent for parent in ast.walk(source) for child in ast.iter_child_nodes(parent)}
    keys = set()
    for node in ast.walk(source):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name) or node.func.id != "emit":
            continue
        root = node.args[1]
        if isinstance(root, ast.Constant):
            roots = [root.value]
        else:
            assert isinstance(root, ast.JoinedStr), ast.dump(root)
            assert isinstance(root.values[0], ast.FormattedValue) and isinstance(root.values[0].value, ast.Name) and root.values[0].value.id == "channel"
            assert len(root.values) == 2 and isinstance(root.values[1], ast.Constant)
            suffix = root.values[1].value
            ancestor = parents[node]
            while not (isinstance(ancestor, ast.For) and isinstance(ancestor.target, ast.Name) and ancestor.target.id == "channel"):
                ancestor = parents[ancestor]
            if isinstance(ancestor.iter, ast.Tuple):
                used_channels = ast.literal_eval(ancestor.iter)
            else:
                assert isinstance(ancestor.iter, ast.Name) and ancestor.iter.id == "CHANNELS"
                excluded = set()
                for item in ancestor.body:
                    if isinstance(item, ast.If) and any(isinstance(child, ast.Continue) for child in item.body):
                        assert isinstance(item.test, ast.Compare) and isinstance(item.test.ops[0], ast.In)
                        excluded.update(ast.literal_eval(item.test.comparators[0]))
                used_channels = [channel for channel in channels if channel not in excluded]
            roots = [channel + suffix for channel in used_channels]
        keys.update("finding." + root for root in roots)
    assert keys
    return keys


def test_every_detective_key_has_all_translations():
    """Every key the engine can emit today has copy in all five languages.

    No exact count: the engine may add or rename keys (D3/D4). A new key without
    a translation fails here; the bot itself falls back to the English title."""
    keys = detective_keys()
    assert len(keys) >= 10, sorted(keys)
    for key in keys:
        assert key in TEMPLATES, key
        assert set(TEMPLATES[key]) == set(LANGUAGES), key
    assert validate_templates() == {"templates": len(TEMPLATES), "languages": 5, "renderings": len(TEMPLATES) * 5}


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("kind", ["opportunity", "risk"])
def test_composed_findings_and_alerts_fit(data, lang, kind):
    for key in detective_keys():
        data.findings[0].update(key=key, kind=kind, severity="critical", params=SAMPLE_PARAMS)
        brief = handle({"phone": "123", "text": "brief", "lang": lang}, data)
        message = handle({"phone": "123", "text": "actions", "lang": lang}, data)[0]
        for item in brief + [message]:
            validate_message(item)
        validate_message(render_alert(data.findings[0], lang)[0])
    assert all(len(name) <= 24 for name in NAMES.values())


@pytest.mark.parametrize("lang", LANGUAGES)
def test_longest_plan_and_bill_fit(data, lang):
    data.saturday()
    data.plan.update(n_heats=13, starts=[f"2026-11-30T{6 + i:02}:10:00+05:30" for i in range(13)], custom=True)
    for inbound in ({"text": "plan"}, {"text": "bill"}, {"text": "menu"}):
        for message in handle({"phone": "123", "lang": lang, **inbound}, data):
            validate_message(message)


@pytest.mark.parametrize("message", [
    {"text": "x" * 1025}, {"text": ""},
    {"text": "ok", "buttons": [{"id": str(i), "title": "Done"} for i in range(4)]},
    {"text": "ok", "buttons": [{"id": "x", "title": "அ" * 21}]},
    {"text": "ok", "buttons": [{"id": "x", "title": "a"}], "list": {"title": "Menu", "rows": [{"id": "x", "title": "a"}]}},
    {"text": "ok", "list": {"title": "x" * 21, "rows": [{"id": "x", "title": "a"}]}},
    {"text": "ok", "list": {"title": "Menu", "rows": [{"id": "x", "title": "a" * 25}]}},
    {"text": "ok", "list": {"title": "Menu", "rows": [{"id": "x", "title": "a", "description": "b" * 73}]}},
    {"text": "ok", "list": {"title": "Menu", "rows": []}},
    {"text": "ok", "buttons": [{"id": "x", "title": "a"}, {"id": "x", "title": "b"}]},
])
def test_validator_rejects_out_of_bounds(message):
    with pytest.raises(ValueError):
        validate_message(message)


def test_dynamic_external_title_is_capped(data):
    data.findings[0]["key"] = "future"
    data.findings[0]["title"] = "x" * 5000
    for message in handle({"phone": "123", "text": "actions"}, data):
        validate_message(message)
