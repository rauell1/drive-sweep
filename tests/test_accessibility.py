"""Accessibility basics that must not regress (WCAG 2.1 AA) for the React + Tailwind UI."""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UI = ROOT / "app" / "ui"
FRONTEND = ROOT / "frontend" / "src"
INDEX = (UI / "index.html").read_text(encoding="utf-8")
APP_TSX = (FRONTEND / "App.tsx").read_text(encoding="utf-8")
CSS = (FRONTEND / "index.css").read_text(encoding="utf-8")


def test_built_ui_bundle_exists_and_has_root():
    assert '<div id="root"></div>' in INDEX
    assert (UI / "app.js").is_file()
    assert (UI / "styles.css").is_file()
    assert (UI / "i18n.js").is_file()


def test_navigation_areas_have_distinct_names():
    names = re.findall(r'<nav[^>]*aria-label=(?:"([^"]+)"|\{L\("([^"]+)"\)\})', APP_TSX)
    names = [a or b for a, b in names]
    assert len(names) >= 2 and len(set(names)) == len(names), names


def test_dialogs_are_announced_and_labelled():
    drawer_files = [
        FRONTEND / "components" / "CleanupPreviewDrawer.tsx",
        FRONTEND / "components" / "AiAdvisorDrawer.tsx",
        FRONTEND / "components" / "BatchAiPlanDrawer.tsx",
        FRONTEND / "components" / "CommandPalette.tsx",
    ]
    for path in drawer_files:
        src = path.read_text(encoding="utf-8")
        assert 'role="dialog"' in src, f"{path.name} missing role=dialog"
        assert "aria-label" in src or "aria-labelledby" in src, f"{path.name} missing dialog label"


def test_theme_and_tabular_numbers_defined():
    assert "@custom-variant dark" in CSS
    assert "tabular-nums" in CSS
