"""Accessibility basics that must not regress (WCAG 2.1 AA).

The full check is an axe-core scan of every view and dialog in both themes, plus a keyboard-only
walkthrough (see CONTRIBUTING.md). These tests guard the fixes that scan led to.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UI = ROOT / "app" / "ui"
INDEX = (UI / "index.html").read_text(encoding="utf-8")
APP_JS = (UI / "app.js").read_text(encoding="utf-8")
CSS = (UI / "styles.css").read_text(encoding="utf-8")


class _Fields(HTMLParser):
    def __init__(self):
        super().__init__()
        self.labels_for: set[str] = set()
        self.fields: list[dict] = []
        self.navs: list[dict] = []
        self.label_depth = 0
        self.dialog = None

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == "label":
            self.label_depth += 1
            if d.get("for"):
                self.labels_for.add(d["for"])
        if tag in ("select", "textarea") or (tag == "input" and d.get("type") not in ("hidden",)):
            self.fields.append({**d, "_tag": tag, "_in_label": self.label_depth > 0})
        if tag == "nav":
            self.navs.append(d)
        if "modal" in (d.get("class") or "").split():
            self.dialog = d

    def handle_endtag(self, tag):
        if tag == "label" and self.label_depth:
            self.label_depth -= 1


def _parsed() -> _Fields:
    parser = _Fields()
    parser.feed(INDEX)
    return parser


def test_every_static_field_has_a_name():
    parser = _parsed()
    unnamed = [
        f.get("id") or f["_tag"]
        for f in parser.fields
        if not (f.get("aria-label") or f.get("id") in parser.labels_for or f["_in_label"] or f.get("aria-labelledby"))
        and not f.get("placeholder")
    ]
    assert not unnamed, f"give these a label or aria-label: {unnamed}"


def test_navigation_areas_have_distinct_names():
    names = [n.get("aria-label") for n in _parsed().navs]
    assert all(names) and len(set(names)) == len(names), names


def test_dialog_is_announced_and_labelled():
    dialog = _parsed().dialog
    assert dialog and dialog.get("role") == "dialog" and dialog.get("aria-modal") == "true"
    assert dialog.get("aria-labelledby") == "modal-title"
    assert re.search(r'<h2 id="modal-title"', INDEX)
    assert 'id="modal-body" class="modal-body" tabindex="0"' in INDEX
    # Focus goes into the dialog, the app behind it is inert, Tab wraps inside, focus returns.
    assert 'setAttribute("inert", "")' in APP_JS and "state.modalReturnFocus" in APP_JS
    assert 'if (e.key !== "Tab") return;' in APP_JS


def test_mouse_only_items_are_keyboard_operable():
    block = re.search(r"const KEYBOARD_CLICK_SELECTORS = \[(.*?)\]\.join", APP_JS, re.S)
    assert block, "KEYBOARD_CLICK_SELECTORS missing"
    selectors = re.findall(r'"([^"]+)"', block.group(1))
    # Every element type that gets a click handler without being a button is listed.
    for needed in (".group-header", ".breakdown-seg[data-cat]", ".donut-list-row.is-clickable",
                   ".bar-row.is-clickable", "tr.clickable-row", "#app-version"):
        assert needed in selectors, needed
    assert 'header.setAttribute("aria-expanded"' in APP_JS
    assert "[data-kbd-click]:focus-visible" in CSS


def test_toggles_have_names_and_visible_focus():
    toggles = re.findall(r'<label class="toggle-switch"[^>]*>\s*<input([^>]*)>', APP_JS)
    assert toggles, "no toggle templates found"
    for attrs in toggles:
        assert "aria-label=" in attrs, attrs
    assert ".toggle-switch input:focus-visible + .toggle-slider" in CSS


def test_text_on_tinted_backgrounds_uses_readable_colours():
    # Badges and accent text use the *-text colours chosen for at least 4.5:1 contrast.
    for cls in ("badge-good", "badge-warn", "badge-danger", "badge-info"):
        rule = re.search(rf"\.{cls} \{{[^}}]*\}}", CSS).group(0)
        assert "-text)" in rule, rule
    assert not re.search(r"(?<![-\w])color: var\(--(accent|danger|warn|good)\)", CSS)
    for name in ("--good-text", "--warn-text", "--danger-text", "--accent-text", "--accent-fill", "--danger-fill"):
        assert CSS.count(name + ":") == 2, f"{name} must be set for both themes"
