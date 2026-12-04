"""All-Drives Bloat Hunter: finds leftover installers, temp/dump/log files, stale dev caches, and cross-drive duplicates."""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import re
import threading
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import psutil

from app.duplicates import _full_sha256, _partial_digest
from app.safety import classify_path_risk, format_bytes, is_os_protected_path, to_os_path
from app.storage import get_app_data_dir, get_exclusions, is_path_excluded

# Results are saved so the next start shows them at once instead of rescanning every drive.
BLOAT_CACHE_NAME = "bloat_cache.json"
# Opening Bloat & Large Files refreshes saved results in the background once they are this old.
BLOAT_STALE_SECONDS = 6 * 60 * 60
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
        total = sum(int(it.get("size_bytes", 0) or 0) for it in items)
        summary = {**summary, "total_bytes": total, "total_human": format_bytes(total), "count": len(items)}
    return {"items": items, "summary": summary, "finished_at": str(data["finished_at"])}


def save_bloat_cache(items: list, summary: dict, finished_at: str) -> None:
    try:
        _cache_path().write_text(
            json.dumps({"finished_at": finished_at, "items": items, "summary": summary}),
            encoding="utf-8",
        )
    except OSError:
        pass

_INSTALLER_EXTS = {".exe", ".msi", ".msix", ".msixbundle", ".msp", ".iso", ".cab"}
_TEMP_LOG_EXTS = {".tmp", ".temp", ".dmp", ".mdmp", ".hdmp", ".bak", ".old", ".crdownload", ".part", ".opdownload"}
_EXACT_JUNK_NAMES = {"thumbs.db", ".ds_store", "desktop.ini"}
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


def _fast_sampled_hash(os_path: str, file_size: int) -> str | None:
    """Fast 3-point BLAKE2b fingerprint (head + middle + tail, 64 KB each) for large files."""
    chunk_size = 65536
    hasher = hashlib.blake2b(digest_size=20)
    hasher.update(str(file_size).encode("ascii"))
    try:
        with open(os_path, "rb") as fh:
            hasher.update(fh.read(chunk_size))
            if file_size > chunk_size * 2:
                mid = max(0, (file_size // 2) - (chunk_size // 2))
                fh.seek(mid)
                hasher.update(fh.read(chunk_size))
            if file_size > chunk_size:
                fh.seek(max(0, file_size - chunk_size))
                hasher.update(fh.read(chunk_size))
        return hasher.hexdigest()
    except OSError:
        return None


def _get_fixed_drive_roots() -> list[Path]:
    roots: list[Path] = []
    seen: set[str] = set()
    seen_serials: set[int] = set()
    for part in psutil.disk_partitions(all=False):
        opts = (part.opts or "").lower()
        if "cdrom" in opts:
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
                        if entry.is_symlink():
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
        with self._lock:
            if self._status.get("state") == "scanning":
                return dict(self._status)
            self._cancel_event.clear()
            self._status = {
                "state": "scanning",
                "stage": "Starting all-drives bloat scan...",
                "progress_pct": 5,
                "items": [],
                "summary": {},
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
                            "state": "cancelled",
                            "stage": "Scan cancelled.",
                            "progress_pct": 0,
                            "items": [],
                            "summary": {},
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
                        "state": "error",
                        "stage": "Error",
                        "progress_pct": 0,
                        "items": [],
                        "summary": {},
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
                            if entry.is_symlink():
                                continue
                            name = entry.name
                            low_name = name.lower()
                            if entry.is_dir(follow_symlinks=False):
                                if low_name in _SKIP_DIR_NAMES or (depth <= 1 and low_name == "appdata"):
                                    if low_name != "appdata":
                                        continue
                                raw_dir = entry.path[4:] if entry.path.startswith("\\\\?\\") else entry.path
                                if is_os_protected_path(raw_dir) or is_path_excluded(raw_dir, ex_list):
                                    continue
                                if low_name in _DEV_CACHE_DIRS:
                                    d_bytes, d_files = _measure_dir(entry.path, cancel_event=cancel_event)
                                    if d_bytes >= min_dev_bytes:
                                        st = entry.stat(follow_symlinks=False)
                                        age_days, mod_date = _format_age(st.st_mtime, now)
                                        risk_level, risk_reason = classify_path_risk(raw_dir)
                                        items.append(
                                            {
                                                "path": raw_dir,
                                                "name": name,
                                                "drive": drive_label,
                                                "category": "dev_caches",
                                                "category_label": "Dev & Build Cache",
                                                "is_dir": True,
                                                "file_count": d_files,
                                                "size_bytes": d_bytes,
                                                "size_human": format_bytes(d_bytes),
                                                "age_days": age_days,
                                                "modified_date": mod_date,
                                                "risk_level": risk_level,
                                                "risk_reason": risk_reason,
                                                "reason": f"Stale build/package cache ({d_files:,} files)",
                                                "excluded": False,
                                                "default_checked": risk_level == "safe" and age_days >= 14,
                                            }
                                        )
                                    continue
                                stack.append((entry.path, depth + 1))
                                continue

                            if not entry.is_file(follow_symlinks=False):
                                continue
                            st = entry.stat(follow_symlinks=False)
                            attrs = getattr(st, "st_file_attributes", 0)
                            if os.name == "nt" and (attrs & 0x400400):
                                continue
                            fsize = int(st.st_size)
                            scanned_files += 1
                            raw_file = entry.path[4:] if entry.path.startswith("\\\\?\\") else entry.path
                            if is_os_protected_path(raw_file) or is_path_excluded(raw_file, ex_list):
                                continue

                            ext = os.path.splitext(low_name)[1]
                            low_path = raw_file.lower()
                            age_days, mod_date = _format_age(st.st_mtime, now)

                            if include_duplicates and fsize >= min_dup_bytes:
                                dup_candidates[fsize].append((raw_file, name, st.st_mtime))

                            # 1. Temp, dumps, partial downloads, lock files
                            if ext in _TEMP_LOG_EXTS or low_name in _EXACT_JUNK_NAMES or low_name.startswith("~$"):
                                if fsize > 0:
                                    risk_level, risk_reason = classify_path_risk(raw_file)
                                    items.append(
                                        {
                                            "path": raw_file,
                                            "name": name,
                                            "drive": drive_label,
                                            "category": "temp_logs",
                                            "category_label": "Temp & Leftovers",
                                            "is_dir": False,
                                            "file_count": 1,
                                            "size_bytes": fsize,
                                            "size_human": format_bytes(fsize),
                                            "age_days": age_days,
                                            "modified_date": mod_date,
                                            "risk_level": risk_level,
                                            "risk_reason": risk_reason,
                                            "reason": "Temporary, dump, or partial download file",
                                            "excluded": False,
                                            "default_checked": risk_level == "safe",
                                        }
                                    )
                                continue

                            # 2. Leftover installers / disk images outside installed app folders
                            if ext in _INSTALLER_EXTS and fsize >= min_installer_bytes:
                                if not any(marker in low_path for marker in _INSTALLED_PATH_MARKERS):
                                    risk_level, risk_reason = classify_path_risk(raw_file)
                                    items.append(
                                        {
                                            "path": raw_file,
                                            "name": name,
                                            "drive": drive_label,
                                            "category": "installers",
                                            "category_label": "Installers & ISOs",
                                            "is_dir": False,
                                            "file_count": 1,
                                            "size_bytes": fsize,
                                            "size_human": format_bytes(fsize),
                                            "age_days": age_days,
                                            "modified_date": mod_date,
                                            "risk_level": risk_level,
                                            "risk_reason": risk_reason,
                                            "reason": "Standalone installer or disk image",
                                            "excluded": False,
                                            "default_checked": False,
                                        }
                                    )
                        except OSError:
                            continue
            except OSError:
                continue

    # 3. Cross-drive exact duplicates (largest groups first, time-bounded so cloud/huge drives never hang)
    if include_duplicates:
        if progress_cb:
            progress_cb("Checking cross-drive duplicates...", 75)
        dup_deadline = time.monotonic() + 12.0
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
        full_hash_limit = 32 * 1024 * 1024  # 32 MB: full SHA-256 below, fast 3-point BLAKE2b above
        for idx, (sz, flist) in enumerate(verify_candidates):
            if cancel_event is not None and cancel_event.is_set():
                return {"cancelled": True, "items": [], "summary": {}}
            if time.monotonic() > dup_deadline:
                break
            if progress_cb and (idx == 0 or idx % 10 == 0):
                pct = 88 + int((idx / verify_total) * 11)
                progress_cb("Verifying duplicate hashes...", pct)
            for raw_file, name, fmtime in flist:
                if cancel_event is not None and cancel_event.is_set():
                    return {"cancelled": True, "items": [], "summary": {}}
                os_p = to_os_path(raw_file)
                f_hash = _full_sha256(os_p, cancel_event=cancel_event) if sz <= full_hash_limit else _fast_sampled_hash(os_p, sz)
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
                age_days, mod_date = _format_age(dup_mtime, now)
                risk_level, risk_reason = classify_path_risk(dup_path)
                drive_lbl = f"Drive {dup_path[:2]}" if len(dup_path) >= 2 and dup_path[1] == ":" else "Local"
                items.append(
                    {
                        "path": dup_path,
                        "name": dup_name,
                        "drive": drive_lbl,
                        "category": "duplicates",
                        "category_label": "Cross-Drive Duplicate",
                        "is_dir": False,
                        "file_count": 1,
                        "size_bytes": sz,
                        "size_human": format_bytes(sz),
                        "age_days": age_days,
                        "modified_date": mod_date,
                        "risk_level": risk_level,
                        "risk_reason": risk_reason,
                        "reason": f"Exact duplicate of {keep_path}",
                        "keep_path": keep_path,
                        "excluded": False,
                        "default_checked": False,
                    }
                )

    items.sort(key=lambda x: x["size_bytes"], reverse=True)
    items = items[:max_items]

    by_cat: dict[str, dict] = defaultdict(lambda: {"count": 0, "bytes": 0})
    total_bytes = 0
    for it in items:
        cat = it["category"]
        by_cat[cat]["count"] += 1
        by_cat[cat]["bytes"] += it["size_bytes"]
        total_bytes += it["size_bytes"]

    summary = {
        "total_items": len(items),
        "total_bytes": total_bytes,
        "total_human": format_bytes(total_bytes),
        "drives_scanned": len(roots),
        "files_inspected": scanned_files,
        "categories": {
            k: {"count": v["count"], "bytes": v["bytes"], "human": format_bytes(v["bytes"])}
            for k, v in by_cat.items()
        },
    }
    return {"cancelled": False, "items": items, "summary": summary}
