"""List the fixed English messages the Python side shows to users, for translation.

DriveSweep's interface translates these on screen (see phrase() in app/ui/i18n.js). A message
with a variable part, such as f"Folder does not exist: {target_path}", becomes the template
"Folder does not exist: {target_path}"; the interface matches it and keeps the variable as is.

Collected:
- string values of the keys error, message, reason, risk_reason, note, action, title and advice
  in dict literals
- note= and reason= keyword arguments (cleanup item notes, why the bloat scan listed an item)
- assignments to a variable or key with one of those names: error = "...", result["error"] = "..."
- every string returned by safety.explain_path_human, safety._friendly_delete_error and
  DriveSweepAPI._undo_target and _undo_block_reason
- Cleanup Log action names: "action" values, action_label and *_ACTION constants
- errors raised by ai_advisor.py
- texts translated in Python: phrase("...") and t("...") calls, and *_PHRASES constants

Run directly to print the list as JSON.
"""

from __future__ import annotations

import ast
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = [
    "ai_advisor.py", "api.py", "auto_clean.py", "bloat_scanner.py", "memory_tools.py", "recycle_restore.py",
    "reports.py", "safety.py", "scanner.py", "scheduler.py", "system_tools.py", "updater.py",
    "presets.py",
]
# Files outside app/ that also show translated text (the scheduled cleanup notification).
EXTRA_SOURCES = ["main.py"]
# Python code that translates with app.phrases: phrase("...") and the local helper t("...").
PHRASE_FUNCTIONS = {"phrase", "t"}
# "action" names the entries in the Cleanup Log ("Cleanup", "Empty Recycle Bin", ...).
# "title" and "advice" are the plain-language memory verdict (memory_tools._memory_verdict).
MESSAGE_KEYS = {"error", "message", "reason", "risk_reason", "note", "action", "title", "advice", "base_reason"}
# The AI advisor reports problems by raising them; the text is shown in its panel.
RAISING_SOURCES = {"ai_advisor.py"}
EXPLAIN_FUNCTIONS = {"explain_path_human", "_friendly_delete_error", "_undo_target", "_undo_block_reason"}


def _placeholder(node: ast.expr) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return node.attr
    return "value"


def _text(node: ast.AST | None) -> list[str]:
    """English text of a string or f-string node, with {name} for variable parts."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return [node.value]
    if isinstance(node, ast.JoinedStr):
        parts = []
        for value in node.values:
            if isinstance(value, ast.Constant):
                parts.append(str(value.value))
            elif isinstance(value, ast.FormattedValue):
                parts.append("{" + _placeholder(value.value) + "}")
        return ["".join(parts)]
    if isinstance(node, ast.IfExp):
        return _text(node.body) + _text(node.orelse)
    if isinstance(node, ast.Tuple):  # return None, "reason"
        out_t: list[str] = []
        for value in node.elts:
            out_t += _text(value)
        return out_t
    if isinstance(node, ast.BoolOp):
        out: list[str] = []
        for value in node.values:
            out += _text(value)
        return out
    return []


def _keep(text: str) -> bool:
    stripped = text.strip()
    words = re.sub(r"\{\w+\}", "", stripped).strip()
    if not words or not any(c.isalpha() for c in words):
        return False  # empty values and bare placeholders
    # Real sentences only: start with a capital letter, or with a placeholder followed by words
    # ("{name} is not running."). Lowercase identifiers are skipped.
    return stripped[0].isupper() or (stripped.startswith("{") and " " in words)


def _is_message_target(target: ast.expr) -> bool:
    """error = "..." or result["error"] = "..." (a message assigned before it is returned)."""
    if isinstance(target, ast.Name):
        return target.id in MESSAGE_KEYS
    if isinstance(target, ast.Subscript):
        key = target.slice
        return isinstance(key, ast.Constant) and key.value in MESSAGE_KEYS
    return False


def collect() -> list[str]:
    found: set[str] = set()
    paths = [ROOT / "app" / n for n in SOURCES] + [ROOT / n for n in EXTRA_SOURCES]
    for path in paths:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Dict):
                for key, value in zip(node.keys, node.values):
                    if isinstance(key, ast.Constant) and key.value in MESSAGE_KEYS:
                        found.update(_text(value))
            elif isinstance(node, ast.Assign) and any(_is_message_target(t) for t in node.targets):
                found.update(_text(node.value))
            elif isinstance(node, ast.Assign) and any(
                isinstance(t, ast.Name) and (t.id == "action_label" or t.id.endswith("_ACTION")) for t in node.targets
            ):
                found.update(_text(node.value))
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in PHRASE_FUNCTIONS:
                if node.args:
                    found.update(_text(node.args[0]))
            elif isinstance(node, ast.Assign) and any(
                isinstance(t, ast.Name) and t.id.endswith("_PHRASES") for t in node.targets
            ):
                found.update(_text(node.value))
            elif path.name in RAISING_SOURCES and isinstance(node, ast.Raise) and isinstance(node.exc, ast.Call):
                found.update(_text(node.exc.args[0]) if node.exc.args else [])
            elif isinstance(node, ast.keyword) and node.arg in ("note", "reason"):
                found.update(_text(node.value))
            elif isinstance(node, ast.FunctionDef) and node.name in EXPLAIN_FUNCTIONS:
                for inner in ast.walk(node):
                    if isinstance(inner, ast.Return):
                        found.update(_text(inner.value))
                    elif isinstance(inner, ast.Assign) and any(
                        isinstance(t, ast.Name) and t.id.endswith("_note") for t in inner.targets
                    ):
                        found.update(_text(inner.value))
    return sorted(t for t in found if _keep(t))


if __name__ == "__main__":
    json.dump(collect(), sys.stdout, ensure_ascii=False, indent=1)
    print()
