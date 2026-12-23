"""All-Drives Bloat Hunter: finds leftover installers, temp/dump/log files, stale dev caches, and cross-drive duplicates."""

from __future__ import annotations

import ctypes
import json
import os
import re
import threading
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import psutil

from app.duplicates import _full_sha256, _partial_digest, drop_hard_links
from app.safety import (
    classify_path_risk,
    entry_is_link,
    format_bytes,
    is_os_protected_path,
    strip_long_prefix,
    to_os_path,
)
from app.storage import get_app_data_dir, get_exclusions, is_path_excluded, write_text_atomic

# Results are saved so the next start shows them at once instead of rescanning every drive.
BLOAT_CACHE_NAME = "bloat_cache.json"
# Opening Bloat & Large Files refreshes saved results in the background once they are this old.
BLOAT_STALE_SECONDS = 6 * 60 * 60
# Time allowed for the duplicate check: quick signatures, then reading whole files.
DUPLICATE_PREFILTER_SECONDS = 20.0
DUPLICATE_VERIFY_SECONDS = 90.0
_THREAD_MODE_BACKGROUND_BEGIN = 0x00010000
_THREAD_MODE_BACKGROUND_END = 0x00020000


def _cache_path() -> Path:
    return get_app_data_dir() / BLOAT_CACHE_NAME


def _set_background_priority(enabled: bool) -> bool:
    """Run the calling thread at Windows' background CPU and disk priority, so a scan the user
    did not start gives way to whatever they are doing. No effect outside Windows."""
    if os.name != "nt":
        return False
    try:
        k32 = ctypes.windll.kernel32
        mode = _THREAD_MODE_BACKGROUND_BEGIN if enabled else _THREAD_MODE_BACKGROUND_END
        return bool(k32.SetThreadPriority(k32.GetCurrentThread(), mode))
    except (AttributeError, OSError):
        return False


def load_bloat_cache() -> dict | None:
    """Saved results from the last finished scan, without items whose files are gone."""
    try:
        data = json.loads(_cache_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("items"), list) or not data.get("finished_at"):
        return None
    items = [it for it in data["items"] if isinstance(it, dict) and it.get("path") and os.path.lexists(to_os_path(it["path"]))]
    summary = data.get("summary") if isinstance(data.get("summary"), dict) else {}
    if len(items) != len(data["items"]):
        summary = {**summary, **_totals(items)}
    return {"items": items, "summary": summary, "finished_at": str(data["finished_at"])}


def _totals(items: list[dict]) -> dict:
    by_cat: dict[str, dict] = {}
    for it in items:
        entry = by_cat.setdefault(str(it.get("category", "")), {"count": 0, "bytes": 0})
        entry["count"] += 1
        entry["bytes"] += int(it.get("size_bytes", 0) or 0)
    total = sum(entry["bytes"] for entry in by_cat.values())
    return {
        "total_items": len(items),
        "total_bytes": total,
        "total_human": format_bytes(total),
        "categories": {k: {**v, "human": format_bytes(v["bytes"])} for k, v in by_cat.items()},
    }


def save_bloat_cache(items: list, summary: dict, finished_at: str) -> None:
    try:
        write_text_atomic(
            _cache_path(), json.dumps({"finished_at": finished_at, "items": items, "summary": summary})
        )
    except OSError:
        pass


_INSTALLER_EXTS = {".exe", ".msi", ".msix", ".msixbundle", ".msp", ".iso", ".cab"}
_TEMP_LOG_EXTS = {".tmp", ".temp", ".dmp", ".mdmp", ".hdmp", ".bak", ".old", ".crdownload", ".part", ".opdownload"}
# Backups (.bak, .old) and partial downloads can still be wanted, so only these start ticked.
_SURELY_TEMP_EXTS = {".tmp", ".temp", ".dmp", ".mdmp", ".hdmp"}
# desktop.ini is not junk: it holds the icon and the translated name of a folder.
_EXACT_JUNK_NAMES = {"thumbs.db", ".ds_store"}
_DEV_CACHE_DIRS = {
    "node_modules",
    ".venv",
    "venv",
    "target",
    "__pycache__",
    ".gradle",
    ".next",
    ".nuxt",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
}

_SKIP_DIR_NAMES = {
    "$recycle.bin",
    "system volume information",
    "recovery",
    "perflogs",
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    ".git",
    "winsxs",
    "windowsapps",
}

_INSTALLED_PATH_MARKERS = (
    "\\program files\\",
    "\\program files (x86)\\",
    "\\appdata\\local\\programs\\",
    "\\appdata\\local\\microsoft\\windowsapps\\",
    "\\scoop\\apps\\",
    "\\chocolatey\\lib\\",
    "\\windows\\",
)

_MEDIA_DOC_EXTS = {
    ".mkv", ".mp4", ".avi", ".mov", ".wmv", ".webm", ".mp3", ".flac", ".wav", ".aac",
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".raw", ".cr2", ".nef",
    ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".psd", ".ai",
}


def classify_large_item_bloat(path: str, is_dir: bool = False) -> dict:
    """Classify a Large Files & Folders item as likely bloat, personal media/docs, or other."""
    # Split on both separators so Windows paths classify the same on every platform.
    name = re.split(r"[\\/]", str(path).rstrip("\\/"))[-1].lower()
    ext = os.path.splitext(name)[1]
    low = path.lower()

    if is_dir:
        if name in _DEV_CACHE_DIRS or name in {"cache", "caches", "gpucache", "code cache", "temp", "tmp"}:
            return {"bloat_tag": "bloat", "bloat_label": "Likely Bloat"}
        return {"bloat_tag": "other", "bloat_label": "Folder"}

    if ext in _TEMP_LOG_EXTS or name in _EXACT_JUNK_NAMES or name.startswith("~$"):
        return {"bloat_tag": "bloat", "bloat_label": "Likely Bloat"}
    if ext in _INSTALLER_EXTS and not any(m in low for m in _INSTALLED_PATH_MARKERS):
        return {"bloat_tag": "bloat", "bloat_label": "Likely Bloat"}
    if ext in _MEDIA_DOC_EXTS:
        return {"bloat_tag": "media", "bloat_label": "Personal / Media"}
    return {"bloat_tag": "other", "bloat_label": "Review"}


def _get_volume_serial(root_str: str) -> int | None:
    if os.name != "nt":
        return None
    try:
        serial = ctypes.c_ulong(0)
        ok = ctypes.windll.kernel32.GetVolumeInformationW(
            root_str, None, 0, ctypes.byref(serial), None, None, None, 0
        )
        return int(serial.value) if ok and serial.value else None
    except Exception:
        return None


def _get_fixed_drive_roots() -> list[Path]:
    roots: list[Path] = []
    seen: set[str] = set()
    seen_serials: set[int] = set()
    for part in psutil.disk_partitions(all=False):
        opts = (part.opts or "").lower()
        if "cdrom" in opts or "remote" in opts:  # never read a whole network share
            continue
        mp = part.mountpoint
        if not mp:
            continue
        norm = os.path.normcase(os.path.abspath(mp))
        if norm in seen:
            continue
        serial = _get_volume_serial(mp)
        if serial is not None:
            if serial in seen_serials:
                continue
            seen_serials.add(serial)
        seen.add(norm)
        roots.append(Path(mp))
    return roots


def _measure_dir(os_path: str, cancel_event: threading.Event | None = None) -> tuple[int, int]:
    total_bytes = 0
    file_count = 0
    stack = [os_path]
    while stack:
        if cancel_event is not None and cancel_event.is_set():
            break
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    try:
                        if entry_is_link(entry):
                            continue
                        st = entry.stat(follow_symlinks=False)
                        attrs = getattr(st, "st_file_attributes", 0)
                        if os.name == "nt" and (attrs & 0x400400):
                            continue
                        if entry.is_file(follow_symlinks=False):
                            total_bytes += st.st_size
                            file_count += 1
                        elif entry.is_dir(follow_symlinks=False):
                            stack.append(entry.path)
                    except OSError:
                        continue
        except OSError:
            continue
    return total_bytes, file_count


def _holds_user_files(raw_path: str) -> bool:
    """Folders that must never be deleted themselves but whose contents are worth looking through:
    the user's home folder, AppData and the folder that holds the user profiles."""
    home = os.path.normcase(os.path.abspath(str(Path.home())))
    norm = os.path.normcase(os.path.abspath(raw_path))
    return home == norm or home.startswith(norm.rstrip("\\/") + os.sep) or norm in {
        os.path.join(home, *(os.path.normcase(part) for part in parts))
        for parts in (("AppData",), ("AppData", "Local"), ("AppData", "LocalLow"), ("AppData", "Roaming"))
    }


def _is_dev_cache(os_path: str, low_name: str) -> bool:
    """"target" and "venv" are ordinary words, so look for what the build tool leaves behind."""
    if low_name in ("venv", ".venv"):
        return os.path.isfile(os.path.join(os_path, "pyvenv.cfg"))
    if low_name == "target":
        parent = os.path.dirname(os_path)
        return (
            os.path.isfile(os.path.join(os_path, "CACHEDIR.TAG"))
            or os.path.isfile(os.path.join(os_path, ".rustc_info.json"))
            or any(os.path.isfile(os.path.join(parent, f)) for f in ("Cargo.toml", "pom.xml", "build.sbt"))
        )
    return True


def _format_age(mtime: float, now: float) -> tuple[int, str]:
    age_days = max(0, int((now - mtime) // 86400))
    try:
        modified_date = datetime.fromtimestamp(mtime).strftime("%Y-%m-%d")
    except Exception:
        modified_date = ""
    return age_days, modified_date


class AllDrivesBloatScanner:
    """Background scanner that discovers bloat and cross-drive duplicates across all local drives."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._status: dict = {
            "state": "idle",
            "stage": "",
            "progress_pct": 0,
            "items": [],
            "summary": {},
            "error": None,
        }
        self._loaded = False

    def _load_saved_results(self) -> None:
        """Read the saved results on first use, so they do not slow down opening the window."""
        with self._lock:
            if self._loaded:
                return
            self._loaded = True
            cached = load_bloat_cache()
            if cached:
                self._status = {
                    "state": "done",
                    "stage": "Complete",
                    "progress_pct": 100,
                    "items": cached["items"],
                    "summary": cached["summary"],
                    "error": None,
                    "finished_at": cached["finished_at"],
                    "cached": True,
                }

    def get_status(self) -> dict:
        self._load_saved_results()
        with self._lock:
            status = dict(self._status)
        finished = status.get("finished_at")
        if finished:
            try:
                age = (datetime.now(timezone.utc) - datetime.fromisoformat(finished)).total_seconds()
                status["age_seconds"] = max(0, int(age))
                status["stale"] = age >= BLOAT_STALE_SECONDS
            except ValueError:
                status["stale"] = True
        return status

    def cancel_scan(self) -> dict:
        self._cancel_event.set()
        with self._lock:
            if self._status.get("state") == "scanning":
                self._status["stage"] = "Cancelling..."
            return dict(self._status)

    def start_scan(
        self,
        *,
        include_duplicates: bool = True,
        min_installer_mb: float = 1.0,
        min_dev_mb: float = 1.0,
        min_dup_mb: float = 1.0,
        drive_roots: list[Path] | None = None,
        exclusions: list[str] | None = None,
        background: bool = False,
    ) -> dict:
        self._load_saved_results()
        with self._lock:
            if self._status.get("state") == "scanning":
                return dict(self._status)
            self._cancel_event.clear()
            # The earlier results stay on screen until new ones replace them.
            self._status = {
                **self._status,
                "state": "scanning",
                "stage": "Starting all-drives bloat scan...",
                "progress_pct": 5,
                "error": None,
            }

        def _worker() -> None:
            lowered = _set_background_priority(True) if background else False
            try:
                res = scan_all_drives_bloat(
                    include_duplicates=include_duplicates,
                    min_installer_bytes=int(max(0.1, float(min_installer_mb)) * 1024 * 1024),
                    min_dev_bytes=int(max(0.1, float(min_dev_mb)) * 1024 * 1024),
                    min_dup_bytes=int(max(0.1, float(min_dup_mb)) * 1024 * 1024),
                    drive_roots=drive_roots,
                    exclusions=exclusions,
                    cancel_event=self._cancel_event,
                    progress_cb=self._update_progress,
                )
                with self._lock:
                    if res.get("cancelled"):
                        self._status = {
                            **self._status,
                            "state": "cancelled",
                            "stage": "Scan cancelled.",
                            "progress_pct": 0,
                            "error": None,
                        }
                    else:
                        finished_at = datetime.now(timezone.utc).isoformat()
                        self._status = {
                            "state": "done",
                            "stage": "Complete",
                            "progress_pct": 100,
                            "items": res["items"],
                            "summary": res["summary"],
                            "error": None,
                            "finished_at": finished_at,
                            "cached": False,
                        }
                if not res.get("cancelled"):
                    save_bloat_cache(res["items"], res["summary"], finished_at)
            except Exception as exc:
                with self._lock:
                    self._status = {
                        **self._status,
                        "state": "error",
                        "stage": "Error",
                        "progress_pct": 0,
                        "error": str(exc),
                    }
            finally:
                if lowered:
                    _set_background_priority(False)

        self._thread = threading.Thread(target=_worker, daemon=True)
        self._thread.start()
        return self.get_status()

    def _update_progress(self, stage: str, pct: int) -> None:
        with self._lock:
            if self._status.get("state") == "scanning":
                self._status["stage"] = stage
                self._status["progress_pct"] = max(0, min(99, int(pct)))


def scan_all_drives_bloat(
    *,
    include_duplicates: bool = True,
    min_installer_bytes: int = 1024 * 1024,
    min_dev_bytes: int = 1024 * 1024,
    min_dup_bytes: int = 1024 * 1024,
    drive_roots: list[Path] | None = None,
    exclusions: list[str] | None = None,
    cancel_event: threading.Event | None = None,
    progress_cb=None,
    max_items: int = 400,
) -> dict:
    """Scan all fixed drives for leftover bloat files, stale dev caches, and cross-drive duplicates."""
    ex_list = exclusions if exclusions is not None else get_exclusions()
    roots = list(drive_roots) if drive_roots is not None else _get_fixed_drive_roots()
    now = time.time()

    items: list[dict] = []
    dup_candidates: dict[int, list[tuple[str, str, float]]] = defaultdict(list)
    scanned_files = 0
    total_roots = max(1, len(roots))

    def add(
        path: str,
        name: str,
        drive: str,
        category: str,
        label: str,
        size: int,
        mtime: float,
        reason: str,
        *,
        is_dir: bool = False,
        file_count: int = 1,
        tick_after_days: int | None = None,
        **extra: str,
    ) -> None:
        age_days, modified = _format_age(mtime, now)
        risk = classify_path_risk(
            path,
            is_dir=is_dir,
            age_days=age_days,
            is_dev_bloat=category == "dev_caches",
            known_disposable=tick_after_days is not None,
        )
        items.append(
            {
                "path": path,
                "name": name,
                "drive": drive,
                "category": category,
                "category_label": label,
                "is_dir": is_dir,
                "file_count": file_count,
                "size_bytes": size,
                "size_human": format_bytes(size),
                "age_days": age_days,
                "modified_date": modified,
                "risk_level": risk["risk_level"],
                "risk_reason": risk["risk_reason"],
                "reason": reason,
                "excluded": False,
                "default_checked": (
                    tick_after_days is not None and risk["risk_level"] == "safe" and age_days >= tick_after_days
                ),
                **extra,
            }
        )

    for r_idx, root in enumerate(roots):
        if cancel_event is not None and cancel_event.is_set():
            return {"cancelled": True, "items": [], "summary": {}}
        root_str = str(root)
        drive_label = f"Drive {root_str.rstrip(chr(92) + '/')}" if len(root_str) <= 4 else os.path.basename(root_str) or root_str
        if progress_cb:
            base_pct = int((r_idx / total_roots) * 65) + 5
            progress_cb(f"Scanning {drive_label} for bloat...", base_pct)

        stack = [(to_os_path(root_str), 0)]
        while stack:
            if cancel_event is not None and cancel_event.is_set():
                return {"cancelled": True, "items": [], "summary": {}}
            cur, depth = stack.pop()
            if depth > 14:
                continue
            try:
                with os.scandir(cur) as it:
                    for entry in it:
                        try:
                            if entry_is_link(entry):
                                continue
                            name = entry.name
                            low_name = name.lower()
                            raw_path = strip_long_prefix(entry.path)
                            if entry.is_dir(follow_symlinks=False):
                                if low_name in _SKIP_DIR_NAMES:
                                    continue
                                if is_os_protected_path(raw_path) and not _holds_user_files(raw_path):
                                    continue
                                if is_path_excluded(raw_path, ex_list):
                                    continue
                                if low_name in _DEV_CACHE_DIRS and _is_dev_cache(entry.path, low_name):
                                    d_bytes, d_files = _measure_dir(entry.path, cancel_event=cancel_event)
                                    if d_bytes >= min_dev_bytes:
                                        add(
                                            raw_path, name, drive_label, "dev_caches", "Dev & Build Cache",
                                            d_bytes, entry.stat(follow_symlinks=False).st_mtime,
                                            reason=f"Stale build/package cache ({d_files:,} files)",
                                            is_dir=True, file_count=d_files, tick_after_days=30,
                                        )
                                    continue
                                stack.append((entry.path, depth + 1))
                                continue

                            if not entry.is_file(follow_symlinks=False):
                                continue
                            st = entry.stat(follow_symlinks=False)
                            if os.name == "nt" and (getattr(st, "st_file_attributes", 0) & 0x400400):
                                continue
                            fsize = int(st.st_size)
                            scanned_files += 1
                            ext = os.path.splitext(low_name)[1]
                            is_temp = fsize > 0 and (
                                ext in _TEMP_LOG_EXTS or low_name in _EXACT_JUNK_NAMES or low_name.startswith("~$")
                            )
                            is_installer = (
                                not is_temp
                                and ext in _INSTALLER_EXTS
                                and fsize >= min_installer_bytes
                                and not any(marker in raw_path.lower() for marker in _INSTALLED_PATH_MARKERS)
                            )
                            is_dup_candidate = include_duplicates and fsize >= min_dup_bytes
                            if not (is_temp or is_installer or is_dup_candidate):
                                continue
                            # The slower checks only run for files that are about to be listed.
                            if is_os_protected_path(raw_path) or is_path_excluded(raw_path, ex_list):
                                continue
                            if is_dup_candidate:
                                dup_candidates[fsize].append((raw_path, name, st.st_mtime))
                            if is_temp:
                                add(
                                    raw_path, name, drive_label, "temp_logs", "Temp & Leftovers", fsize,
                                    st.st_mtime, reason="Temporary, dump, or partial download file",
                                    tick_after_days=7 if ext in _SURELY_TEMP_EXTS else None,
                                )
                            elif is_installer:
                                add(
                                    raw_path, name, drive_label, "installers", "Installers & ISOs", fsize,
                                    st.st_mtime, reason="Standalone installer or disk image",
                                )
                        except OSError:
                            continue
            except OSError:
                continue

    # 3. Cross-drive exact duplicates (largest groups first, time-bounded so cloud/huge drives never hang)
    if include_duplicates:
        if progress_cb:
            progress_cb("Checking cross-drive duplicates...", 75)
        dup_deadline = time.monotonic() + DUPLICATE_PREFILTER_SECONDS
        size_groups = sorted(
            ((sz, flist) for sz, flist in dup_candidates.items() if len(flist) >= 2),
            key=lambda kv: kv[0],
            reverse=True,
        )[:300]

        partial_buckets: dict[tuple[int, str], list[tuple[str, str, float]]] = defaultdict(list)
        total_groups = max(1, len(size_groups))
        for idx, (sz, flist) in enumerate(size_groups):
            if cancel_event is not None and cancel_event.is_set():
                return {"cancelled": True, "items": [], "summary": {}}
            if time.monotonic() > dup_deadline:
                break
            if progress_cb and (idx == 0 or idx % 15 == 0):
                pct = 75 + int((idx / total_groups) * 12)
                progress_cb("Checking cross-drive duplicates...", pct)
            for raw_file, name, fmtime in flist:
                p_hash = _partial_digest(to_os_path(raw_file), sz)
                if p_hash:
                    partial_buckets[(sz, p_hash)].append((raw_file, name, fmtime))

        if progress_cb:
            progress_cb("Verifying duplicate hashes...", 88)
        verify_candidates = [(sz, flist) for (sz, _), flist in partial_buckets.items() if len(flist) >= 2]
        verify_total = max(1, len(verify_candidates))
        full_buckets: dict[tuple[int, str], list[tuple[str, str, float]]] = defaultdict(list)
        # Every byte is compared. A pair that could not be read in time is left out rather than
        # listed as an exact copy on the strength of a sample.
        verify_deadline = time.monotonic() + DUPLICATE_VERIFY_SECONDS
        for idx, (sz, flist) in enumerate(verify_candidates):
            if cancel_event is not None and cancel_event.is_set():
                return {"cancelled": True, "items": [], "summary": {}}
            if time.monotonic() > verify_deadline:
                break
            if progress_cb and (idx == 0 or idx % 10 == 0):
                pct = 88 + int((idx / verify_total) * 11)
                progress_cb("Verifying duplicate hashes...", pct)
            for raw_file, name, fmtime in drop_hard_links(flist):
                if cancel_event is not None and cancel_event.is_set():
                    return {"cancelled": True, "items": [], "summary": {}}
                f_hash = _full_sha256(to_os_path(raw_file), cancel_event=cancel_event, deadline=verify_deadline)
                if f_hash:
                    full_buckets[(sz, f_hash)].append((raw_file, name, fmtime))

        seen_bloat_paths = {os.path.normcase(x["path"]) for x in items}
        for (sz, _), flist in full_buckets.items():
            if len(flist) < 2:
                continue
            # Keep the newest or shortest-path copy protected; flag the rest as duplicate bloat
            ordered = sorted(flist, key=lambda x: (-x[2], len(x[0])))
            keep_path = ordered[0][0]
            for dup_path, dup_name, dup_mtime in ordered[1:]:
                if os.path.normcase(dup_path) in seen_bloat_paths:
                    continue
                seen_bloat_paths.add(os.path.normcase(dup_path))
                drive_lbl = f"Drive {dup_path[:2]}" if len(dup_path) >= 2 and dup_path[1] == ":" else "Local"
                add(
                    dup_path, dup_name, drive_lbl, "duplicates", "Cross-Drive Duplicate", sz, dup_mtime,
                    reason=f"Exact duplicate of {keep_path}", keep_path=keep_path,
                )

    items.sort(key=lambda x: x["size_bytes"], reverse=True)
    items = items[:max_items]

    summary = {**_totals(items), "drives_scanned": len(roots), "files_inspected": scanned_files}
    return {"cancelled": False, "items": items, "summary": summary}
