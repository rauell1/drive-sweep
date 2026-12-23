"""Persistent user settings (theme, Always Keep exclusions) and cleanup audit history."""

from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterator

from app.safety import format_bytes


def get_app_data_dir() -> Path:
    """Return platform-appropriate per-user data directory for DriveSweep."""
    # The override exists for tests and development only. Packaged builds ignore it so an
    # environment variable can never point the elevated app at attacker controlled settings.
    override = None if getattr(sys, "frozen", False) else os.environ.get("DRIVESWEEP_DATA_DIR")
    if override:
        base = Path(override)
    elif os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))
        base = Path(local_app) / "DriveSweep"
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / "DriveSweep"
    else:
        xdg = os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))
        base = Path(xdg) / "drivesweep"

    base.mkdir(parents=True, exist_ok=True)
    return base


def _settings_path() -> Path:
    return get_app_data_dir() / "settings.json"


def _history_path() -> Path:
    return get_app_data_dir() / "history.jsonl"


# The window calls Python on several threads at once. Every read, change, write sequence holds
# this lock so two settings changed at the same moment cannot undo each other.
_LOCK = threading.RLock()


def write_text_atomic(path: Path, text: str) -> None:
    """Replace a file in one step, so a crash or a full disk never leaves half a file behind."""
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def stable_id(prefix: str, value: str) -> str:
    """Return the same short id for the same text on every run (unlike the built in hash())."""
    return f"{prefix}{hashlib.sha256(value.encode('utf-8', 'surrogatepass')).hexdigest()[:12]}"


def _norm_path(raw_path: str) -> str:
    return os.path.normcase(os.path.abspath(os.path.normpath(raw_path)))


SUPPORTED_LANGUAGES = ("en", "es", "fr", "de", "pt")
SUPPORTED_REMINDER_FREQS = ("daily", "weekly", "monthly")


def _clean_custom_presets(raw_list: object) -> list[dict]:
    if not isinstance(raw_list, list):
        return []
    cleaned: list[dict] = []
    seen: set[str] = set()
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        raw_path = str(item.get("path", "")).strip()
        if not raw_path:
            continue
        abs_path = os.path.abspath(os.path.normpath(raw_path))
        norm = _norm_path(abs_path)
        if norm in seen:
            continue
        seen.add(norm)
        name = str(item.get("name", "")).strip() or os.path.basename(abs_path) or abs_path
        preset_id = str(item.get("id", "")).strip() or stable_id("custom_", norm)
        cleaned.append(
            {
                "id": preset_id,
                "name": name[:80],
                "path": abs_path,
                "contents_only": bool(item.get("contents_only", True)),
            }
        )
    return cleaned


# The AI key is encrypted with Windows DPAPI, so it can only be read by the same Windows user on the
# same PC. Older settings files hold it as plain text; it is read as is and encrypted on the next save.
_DPAPI_PREFIX = "dpapi:"


def _dpapi(data: bytes, protect: bool) -> bytes | None:
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class _Blob(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        buf = ctypes.create_string_buffer(data, len(data))
        src = _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
        out = _Blob()
        fn = crypt32.CryptProtectData if protect else crypt32.CryptUnprotectData
        # CRYPTPROTECT_UI_FORBIDDEN (0x1): never show a prompt.
        if not fn(ctypes.byref(src), None, None, None, None, 0x1, ctypes.byref(out)):
            return None
        try:
            return ctypes.string_at(out.pbData, out.cbData)
        finally:
            kernel32.LocalFree(out.pbData)
    except Exception:
        return None


# A key Windows could not seal is never written to disk. It works until DriveSweep closes.
_SESSION_SECRETS: dict[str, str] = {}


def _protect_secret(value: str) -> str:
    """Return the sealed form to store, or '' when there is no key or it cannot be sealed."""
    if not value:
        return ""
    sealed = _dpapi(value.encode("utf-8"), protect=True)
    if sealed is None:
        return ""
    import base64

    return _DPAPI_PREFIX + base64.b64encode(sealed).decode("ascii")


def _unprotect_secret(stored: str) -> str:
    if not stored.startswith(_DPAPI_PREFIX):
        return stored
    import base64

    try:
        opened = _dpapi(base64.b64decode(stored[len(_DPAPI_PREFIX):]), protect=False)
    except Exception:
        opened = None
    # A key sealed for another user or PC cannot be opened; treat it as not set.
    return opened.decode("utf-8", "replace") if opened is not None else ""


DEFAULT_AI_MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"
DEFAULT_OLLAMA_URL = "http://localhost:11434"
DEFAULT_OLLAMA_MODEL = "llama3.2"


def _choice(value: object, allowed: tuple[str, ...], fallback: str) -> str:
    text = str(value or "").strip().lower()
    return text if text in allowed else fallback


def _text(value: object, limit: int, fallback: str = "") -> str:
    return (str(value or "").strip() or fallback)[:limit]


def clamp_int(value: object, low: int, high: int, fallback: int) -> int:
    try:
        return max(low, min(high, int(value)))  # type: ignore[call-overload]
    except (TypeError, ValueError, OverflowError):
        return fallback


def _clean_settings(data: dict) -> dict:
    """Return a complete settings dict with every value checked. Used for reading and writing."""
    exclusions = data.get("exclusions")
    if not isinstance(exclusions, list):
        exclusions = []
    model = _text(data.get("ai_model"), 80, DEFAULT_AI_MODEL)
    if model.startswith("gemini"):
        model = DEFAULT_AI_MODEL
    return {
        "exclusions": list(dict.fromkeys(str(x) for x in exclusions if x)),
        "default_delete_mode": _choice(data.get("default_delete_mode"), ("recycle", "permanent"), "recycle"),
        "theme": _choice(data.get("theme"), ("dark", "light"), "dark"),
        "auto_check_updates": bool(data.get("auto_check_updates", False)),
        "disclaimer_accepted_version": _text(data.get("disclaimer_accepted_version"), 32),
        "custom_presets": _clean_custom_presets(data.get("custom_presets")),
        "language": _choice(data.get("language"), SUPPORTED_LANGUAGES, "en"),
        "reminder_enabled": bool(data.get("reminder_enabled", False)),
        "reminder_frequency": _choice(data.get("reminder_frequency"), SUPPORTED_REMINDER_FREQS, "weekly"),
        "reminder_threshold_pct": clamp_int(data.get("reminder_threshold_pct", 15), 5, 50, 15),
        "auto_clean_safe": bool(data.get("auto_clean_safe", False)),
        "ai_advisor_enabled": bool(data.get("ai_advisor_enabled", False)),
        "ai_provider": _choice(data.get("ai_provider"), ("nvidia", "ollama"), "nvidia"),
        "ai_api_key": _text(data.get("ai_api_key"), 256),
        "ai_model": model,
        "ai_ollama_url": _text(data.get("ai_ollama_url"), 160, DEFAULT_OLLAMA_URL),
        "ai_ollama_model": _text(data.get("ai_ollama_model"), 80, DEFAULT_OLLAMA_MODEL),
    }


def _read_settings_file(path: Path) -> dict | None:
    """Return the stored settings, or None when the file is missing or damaged."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _backup_path(path: Path) -> Path:
    return path.with_name(path.name + ".bak")


def load_settings() -> dict:
    with _LOCK:
        path = _settings_path()
        data = _read_settings_file(path)
        if data is None:
            # A damaged file must not silently drop the Always Keep list, so fall back to the
            # copy made before the last change.
            data = _read_settings_file(_backup_path(path)) or {}
        data = dict(data)
        stored_key = _unprotect_secret(str(data.get("ai_api_key", "") or "")[:4096])
        data["ai_api_key"] = stored_key or _SESSION_SECRETS.get(str(path), "")
        return _clean_settings(data)


def save_settings(settings: dict) -> dict:
    with _LOCK:
        path = _settings_path()
        cleaned = _clean_settings(settings)
        sealed = _protect_secret(cleaned["ai_api_key"])
        if cleaned["ai_api_key"] and not sealed:
            _SESSION_SECRETS[str(path)] = cleaned["ai_api_key"]
        else:
            _SESSION_SECRETS.pop(str(path), None)
        text = json.dumps(dict(cleaned, ai_api_key=sealed), indent=2)
        write_text_atomic(path, text)
        try:
            write_text_atomic(_backup_path(path), text)
        except OSError:
            pass
        return cleaned


def _update_settings(change: Callable[[dict], None]) -> dict:
    """Read, change and write the settings as one step."""
    with _LOCK:
        settings = load_settings()
        change(settings)
        return save_settings(settings)


def update_settings(**values: object) -> dict:
    """Change some settings and leave the rest alone."""
    return _update_settings(lambda settings: settings.update(values))


def set_ai_settings(
    enabled: bool,
    provider: str = "nvidia",
    api_key: str = "",
    model: str = DEFAULT_AI_MODEL,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    ollama_model: str = DEFAULT_OLLAMA_MODEL,
) -> dict:
    return _update_settings(
        lambda settings: settings.update(
            ai_advisor_enabled=bool(enabled),
            ai_provider=provider,
            ai_api_key=api_key,
            ai_model=model,
            ai_ollama_url=ollama_url,
            ai_ollama_model=ollama_model,
        )
    )


def get_theme() -> str:
    return load_settings()["theme"]


def set_theme(theme: str) -> dict:
    return _update_settings(lambda s: s.update(theme=theme) if theme in ("dark", "light") else None)


def get_exclusions() -> list[str]:
    return load_settings()["exclusions"]


def add_exclusion(raw_path: str) -> list[str]:
    if not str(raw_path or "").strip():
        return get_exclusions()
    target_norm = _norm_path(raw_path)

    def change(settings: dict) -> None:
        if not any(_norm_path(p) == target_norm for p in settings["exclusions"]):
            settings["exclusions"].append(os.path.abspath(os.path.normpath(raw_path)))

    return _update_settings(change)["exclusions"]


def remove_exclusion(raw_path: str) -> list[str]:
    target_norm = _norm_path(raw_path)

    def change(settings: dict) -> None:
        settings["exclusions"] = [p for p in settings["exclusions"] if _norm_path(p) != target_norm]

    return _update_settings(change)["exclusions"]


def is_path_excluded(raw_path: str, exclusions: list[str] | None = None) -> bool:
    ex_list = exclusions if exclusions is not None else get_exclusions()
    if not ex_list:
        return False
    p_norm = _norm_path(raw_path)
    for ex in ex_list:
        ex_norm = _norm_path(ex)
        if p_norm == ex_norm or p_norm.startswith(ex_norm.rstrip("\\/") + os.sep):
            return True
    return False


def set_default_delete_mode(mode: str) -> dict:
    return _update_settings(
        lambda s: s.update(default_delete_mode=mode) if mode in ("recycle", "permanent") else None
    )


# Bump when the first run notice text changes in a way users must see again.
DISCLAIMER_VERSION = "1"


def accept_disclaimer(auto_check_updates: bool) -> dict:
    return _update_settings(
        lambda s: s.update(
            disclaimer_accepted_version=DISCLAIMER_VERSION, auto_check_updates=bool(auto_check_updates)
        )
    )


def set_auto_check_updates(enabled: bool) -> dict:
    return _update_settings(lambda s: s.update(auto_check_updates=bool(enabled)))


def get_custom_presets() -> list[dict]:
    return load_settings()["custom_presets"]


def add_custom_preset(raw_path: str, name: str = "", contents_only: bool = True) -> list[dict]:
    abs_path = os.path.abspath(os.path.normpath(raw_path))
    target_norm = _norm_path(abs_path)

    def change(settings: dict) -> None:
        items = [p for p in settings["custom_presets"] if _norm_path(p.get("path", "")) != target_norm]
        items.append(
            {
                "id": stable_id("custom_", target_norm),
                "name": str(name or "").strip() or os.path.basename(abs_path) or abs_path,
                "path": abs_path,
                "contents_only": bool(contents_only),
            }
        )
        settings["custom_presets"] = items

    return _update_settings(change)["custom_presets"]


def remove_custom_preset(raw_path_or_id: str) -> list[dict]:
    needle = str(raw_path_or_id or "").strip()
    norm_needle = _norm_path(needle) if needle else ""

    def change(settings: dict) -> None:
        settings["custom_presets"] = [
            p
            for p in settings["custom_presets"]
            if p.get("id") != needle and _norm_path(p.get("path", "")) != norm_needle
        ]

    return _update_settings(change)["custom_presets"]


def get_language() -> str:
    return load_settings()["language"]


def set_language(language: str) -> dict:
    lang = str(language or "en").strip().lower()
    return _update_settings(lambda s: s.update(language=lang) if lang in SUPPORTED_LANGUAGES else None)


def set_reminder_settings(
    enabled: bool,
    frequency: str = "weekly",
    threshold_pct: int = 15,
) -> dict:
    def change(settings: dict) -> None:
        settings["reminder_enabled"] = bool(enabled)
        settings["reminder_frequency"] = _choice(
            frequency, SUPPORTED_REMINDER_FREQS, settings["reminder_frequency"]
        )
        settings["reminder_threshold_pct"] = clamp_int(threshold_pct, 5, 50, settings["reminder_threshold_pct"])

    return _update_settings(change)


def append_history(entry: dict) -> dict:
    record = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "action": str(entry.get("action") or "Cleanup"),
        "mode": entry.get("mode", "recycle"),
        "freed_bytes": int(entry.get("freed_bytes", 0)),
        "freed_human": str(entry.get("freed_human", "0 B")),
        "deleted_count": int(entry.get("deleted_count", 0)),
        "failed_count": int(entry.get("failed_count", 0)),
        "cancelled": bool(entry.get("cancelled", False)),
        "items": list(entry.get("items", []))[:50],
        "failed": list(entry.get("failed", []))[:20],
    }
    # Optional fields: cleanup start time and the paths it cleaned (for Undo last cleanup), and
    # for an undo, which cleanup it reversed and how much it put back.
    if entry.get("started_at"):
        record["started_at"] = str(entry["started_at"])
    if entry.get("roots"):
        record["roots"] = [str(p) for p in list(entry["roots"])[:2000]]
    for key in ("undo_of", "restored_bytes", "restored_count"):
        if entry.get(key) is not None:
            record[key] = entry[key]
    with _LOCK, _history_path().open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record) + "\n")
        fh.flush()
    return record


def _iter_history() -> Iterator[dict]:
    """Yield Cleanup Log records oldest first, skipping lines a crash left damaged."""
    with _LOCK:
        try:
            lines = _history_path().read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
    for line in lines:
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if isinstance(record, dict):
            yield record


def get_history(limit: int = 50) -> list[dict]:
    entries = list(_iter_history())
    entries.reverse()
    return entries[: max(0, limit)]


# Emptying the Recycle Bin is logged but not added to the lifetime total: files DriveSweep moved
# there were already counted by the cleanup that moved them, so counting the empty again would
# count the same space twice.
NOT_COUNTED_ACTIONS = frozenset({"Empty Recycle Bin", "Undo Cleanup"})


def counts_toward_total(record: dict) -> bool:
    """True when a Cleanup Log record adds to the lifetime space freed total."""
    return str(record.get("action") or "Cleanup") not in NOT_COUNTED_ACTIONS


def get_lifetime_stats() -> dict:
    """Compute total cleanup runs and cumulative freed bytes from local history."""
    total_runs = 0
    total_freed = 0
    for rec in _iter_history():
        try:
            restored = max(0, int(rec.get("restored_bytes", 0) or 0))
            freed = max(0, int(rec.get("freed_bytes", 0) or 0))
        except (TypeError, ValueError):
            continue
        # An undo puts files back, so what it restored no longer counts as freed.
        total_freed -= restored
        if counts_toward_total(rec):
            total_runs += 1
            total_freed += freed
    total_freed = max(0, total_freed)
    return {
        "total_runs": total_runs,
        "lifetime_freed_bytes": total_freed,
        "lifetime_freed_human": format_bytes(total_freed),
    }


def clear_history() -> None:
    with _LOCK:
        _history_path().unlink(missing_ok=True)
