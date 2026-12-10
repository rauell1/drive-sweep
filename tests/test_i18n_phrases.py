"""Every phrase the interface passes to L() is translated in every language, and no visible
English is left outside L()."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
I18N_JS = FRONTEND / "public" / "i18n.js"
BUILT_I18N_JS = ROOT / "app" / "ui" / "i18n.js"
INDEX_HTML = ROOT / "app" / "ui" / "index.html"
DASHES = ("\u2013", "\u2014")


def _phrase_tables() -> dict:
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js not available")
    script = (
        "global.window = {}; global.document = { querySelectorAll: () => [] };"
        f"require({json.dumps(str(I18N_JS))});"
        "console.log(JSON.stringify(window.DriveSweepI18n.PHRASES));"
    )
    out = subprocess.run([node, "-e", script], capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(out.stdout)


def _ui_text() -> dict:
    """Runs frontend/scripts/ui-text.mjs, which reads the React source with the TypeScript compiler."""
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js not available")
    if not (FRONTEND / "node_modules" / "typescript").is_dir():
        pytest.skip("frontend dependencies not installed (run npm ci in frontend)")
    out = subprocess.run(
        [node, str(FRONTEND / "scripts" / "ui-text.mjs")],
        capture_output=True, text=True, encoding="utf-8", check=True, cwd=FRONTEND,
    )
    return json.loads(out.stdout)


def test_built_translation_file_matches_source():
    assert BUILT_I18N_JS.read_bytes() == I18N_JS.read_bytes(), "run npm run build in frontend"


def test_index_html_loads_translations_before_the_app():
    html = INDEX_HTML.read_text(encoding="utf-8")
    assert '<html lang="en"' in html
    assert '<div id="root"></div>' in html
    assert html.index('src="./i18n.js"') < html.index("app.js")


def test_every_phrase_in_the_interface_is_translated():
    phrases = _ui_text()["phrases"]
    assert len(phrases) > 300, "phrase extraction found too few phrases"
    for lang, table in _phrase_tables().items():
        missing = sorted(p for p in phrases if p not in table)
        assert not missing, f"{lang} is missing translations for: {missing[:10]}"


def test_no_visible_english_outside_L():
    offenders = [f"{u['file']}:{u['line']}: {u['text']}" for u in _ui_text()["untranslated"]]
    assert not offenders, "Wrap these in L() and add translations:\n" + "\n".join(offenders)


def test_translations_keep_placeholders_and_avoid_dashes():
    tables = _phrase_tables()
    assert set(tables) == {"es", "fr", "de", "pt"}
    for lang, table in tables.items():
        for english, translated in table.items():
            assert translated.strip(), f"{lang}: empty translation for {english!r}"
            assert sorted(re.findall(r"\{\w+\}", english)) == sorted(re.findall(r"\{\w+\}", translated)), (
                f"{lang}: placeholders differ for {english!r}"
            )
            assert not any(d in translated for d in DASHES), f"{lang}: dash in translation of {english!r}"


def test_cleanup_engine_messages_are_translated():
    """The fixed skip messages from app/safety.py are translated in i18n.js."""
    safety_src = (ROOT / "app" / "safety.py").read_text(encoding="utf-8")
    tables = _phrase_tables()
    func = re.search(r"def _friendly_delete_error\(.*?\n(?=def )", safety_src, re.S)
    assert func, "_friendly_delete_error not found"
    returned = set(re.findall(r'return "([^"]+)"', func.group(0)))
    returned |= set(re.findall(r'return \w+ or "([^"]+)"', func.group(0)))
    assert returned, "no fixed messages found in _friendly_delete_error"
    for lang, table in tables.items():
        missing = sorted(p for p in returned if p not in table)
        assert not missing, f"{lang} is missing translations for: {missing}"


def _server_messages() -> list[str]:
    import importlib.util

    spec = importlib.util.spec_from_file_location("server_messages", ROOT / "scripts" / "server_messages.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.collect()


def test_every_backend_message_is_translated():
    """Errors, statuses and explanations from app/*.py are translated in every language.

    When this fails after adding a message in Python, add its translation to frontend/public/i18n.js.
    """
    messages = _server_messages()
    assert len(messages) > 150, "message extraction found too few messages"
    for lang, table in _phrase_tables().items():
        missing = sorted(m for m in messages if m not in table)
        assert not missing, f"{lang} is missing translations for backend messages: {missing[:10]}"


def test_server_templates_match_backend_messages():
    """SERVER_TEMPLATES in i18n.js lists exactly the backend messages with a variable part."""
    src = I18N_JS.read_text(encoding="utf-8")
    block = re.search(r"const SERVER_TEMPLATES = \[(.*?)\];", src, re.S)
    assert block, "SERVER_TEMPLATES not found in i18n.js"
    listed = {json.loads(m) for m in re.findall(r'"(?:[^"\\]|\\.)*"', block.group(1))}
    expected = {m for m in _server_messages() if re.search(r"\{\w+\}", m)}
    assert listed == expected, f"regenerate SERVER_TEMPLATES: missing {sorted(expected - listed)[:5]}, extra {sorted(listed - expected)[:5]}"


def test_phrase_translates_messages_with_variable_parts():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js not available")
    script = (
        "global.window = {}; global.document = { querySelectorAll: () => [] };"
        f"require({json.dumps(str(I18N_JS))});"
        "const I = window.DriveSweepI18n; I.setLanguage('de');"
        "console.log(JSON.stringify(["
        "I.phrase('Folder does not exist: C:\\\\Fotos (2024)'),"
        "I.phrase('JavaScript packages for a project. Inactive for 45 days. Safe to delete if inactive; restore anytime with npm or pnpm install.'),"
        "I.phrase('holiday photo.jpg')]));"
    )
    out = subprocess.run([node, "-e", script], capture_output=True, text=True, encoding="utf-8", check=True)
    folder, js_note, filename = json.loads(out.stdout)
    assert folder == "Der Ordner existiert nicht: C:\\Fotos (2024)"
    assert "Seit 45 Tagen inaktiv." in js_note and js_note.startswith("JavaScript-Pakete")
    assert filename == "holiday photo.jpg"
