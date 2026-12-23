"""Fast, memory-lean, cancellable drive & directory scanner with age filtering."""

from __future__ import annotations

import csv
import heapq
import json
import os
import re
import stat
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

import psutil

from app.logger import get_logger
from app.ntfs_mft import try_ntfs_mft_scan
from app.safety import (
    DISPOSABLE_EXTENSIONS,
    ScanGuard,
    classify_path_risk,
    format_bytes,
    is_os_protected_path,
    is_personal_guarded_path,
    to_os_path,
)

FILE_CATEGORIES = (
    ("Archives & Images", {".zip", ".7z", ".rar", ".tar", ".gz", ".bz2", ".xz", ".iso", ".img", ".vhdx", ".vmdk", ".vhd", ".msi", ".exe"}, "#8b5cf6"),
    ("Media & Video", {".mp4", ".mkv", ".mov", ".avi", ".webm", ".mp3", ".wav", ".flac", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".psd"}, "#ec4899"),
    ("Code & Packages", {".js", ".ts", ".tsx", ".py", ".pyc", ".whl", ".jar", ".dll", ".so", ".lib", ".pdb", ".map", ".node", ".rs", ".go"}, "#3b82f6"),
    ("Documents & Data", {".pdf", ".docx", ".xlsx", ".pptx", ".csv", ".json", ".parquet", ".db", ".sqlite", ".sqlite3", ".sql"}, "#06b6d4"),
    ("Logs, Cache & Temp", {".log", ".tmp", ".temp", ".cache", ".bak", ".dmp", ".old", ".etl"}, "#10b981"),
)

DEV_BLOAT_NAMES = {
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".angular",
    ".turbo",
    ".parcel-cache",
    ".gradle",
    ".tox",
    ".nox",
    ".terraform",
    ".dart_tool",
    "zig-cache",
    "zig-out",
    "cmakefiles",
    "target",
}


# These names are ordinary words too, so a folder only counts as rebuildable when the files a
# build tool leaves in or next to it are there. Compared in lower case.
_PROOF_INSIDE = {
    "target": {"cachedir.tag", ".rustc_info.json", "maven-status", "classes"},
    "venv": {"pyvenv.cfg"},
    ".venv": {"pyvenv.cfg"},
}
_PROOF_BESIDE = {"target": {"cargo.toml", "pom.xml", "build.sbt"}}

# The finished scans kept for switching back to a drive hold one entry per file, so they are
# limited by total size as well as by number.
_MAX_CACHED_SCANS = 6
_MAX_CACHED_FILES = 1_500_000


def _category_extensions_map() -> tuple[dict[str, set[str]], set[str]]:
    cat_map: dict[str, set[str]] = {}
    all_known: set[str] = set()
    for name, exts, _color in FILE_CATEGORIES:
        cat_map[name] = exts
        all_known |= exts
    return cat_map, all_known

_STORAGE_CATEGORY_NAMES = {
    "Code & Packages": "dev",
    "Logs, Cache & Temp": "cache",
    "Media & Video": "media",
    "Archives & Images": "archive",
    "Documents & Data": "documents",
}


def _ext_to_storage_category() -> dict[str, str]:
    cat_exts, _ = _category_extensions_map()
    out: dict[str, str] = {}
    for display_cat, exts in cat_exts.items():
        for ext in exts:
            out[ext] = _STORAGE_CATEGORY_NAMES.get(display_cat, "other")
    return out


def _storage_safety(risk_level: str, is_protected: bool) -> str:
    if is_protected or risk_level == "critical":
        return "protected"
    return "safe" if risk_level == "safe" else "review"



def _format_mtime(ts: float) -> tuple[str, int]:
    if not ts or ts <= 0:
        return "", 0
    try:
        date_str = datetime.fromtimestamp(ts).strftime("%Y-%m-%d")
        age_days = max(0, int((time.time() - ts) // 86400))
        return date_str, age_days
    except (OSError, OverflowError, ValueError):
        return "", 0


def list_drives() -> list[dict]:
    """Return available local/fixed/removable drives with capacity details."""
    drives: list[dict] = []
    seen: set[str] = set()

    for part in psutil.disk_partitions(all=False):
        if "cdrom" in (part.opts or "").lower():
            continue
        mount = part.mountpoint
        norm = os.path.normcase(os.path.normpath(mount))
        if norm in seen:
            continue
        try:
            usage = psutil.disk_usage(mount)
        except OSError:
            continue
        seen.add(norm)
        total = usage.total
        used = usage.used
        free = usage.free
        pct = round((used / total) * 100, 1) if total > 0 else 0.0
        drives.append({
            "path": mount,
            "name": mount.rstrip("\\") or mount,
            "fstype": part.fstype or "",
            "opts": part.opts or "",
            "total_bytes": total,
            "used_bytes": used,
            "free_bytes": free,
            "total_human": format_bytes(total),
            "used_human": format_bytes(used),
            "free_human": format_bytes(free),
            "used_percent": pct,
        })
    return drives


@dataclass
class DirNode:
    path: str
    name: str
    parent_path: str | None
    own_size: int = 0
    total_size: int = 0
    own_file_count: int = 0
    total_file_count: int = 0
    latest_mtime: float = 0.0
    child_dirs: list[str] = field(default_factory=list)
    # Compact file tuples stored once: (name, size, mtime, ext)
    files: list[tuple[str, int, float, str]] = field(default_factory=list)
    is_protected: bool = False
    is_personal: bool = False
    is_dev_bloat: bool = False



_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\uff1d", "\uff0b", "\uff0d", "\uff20")


def csv_safe_cell(value):
    """Neutralize spreadsheet formula injection (a file named =HYPERLINK(...) etc.).

    Text cells that start with a formula trigger get a leading apostrophe so Excel,
    LibreOffice and Google Sheets show them as plain text. Numbers are left alone.
    """
    if isinstance(value, str) and value.startswith(_CSV_FORMULA_PREFIXES):
        return "'" + value
    return value


class _SafeCsvWriter:
    def __init__(self, writer) -> None:
        self._writer = writer

    def writerow(self, row) -> None:
        self._writer.writerow([csv_safe_cell(v) for v in row])


class DriveScanner:
    """Indexes a drive or folder into a single-copy tree with age & size queries."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._cancel_event = threading.Event()
        self._thread: threading.Thread | None = None

        self.status: str = "idle"
        self.error_message: str = ""
        self.root_path: str = ""
        self.files_scanned: int = 0
        self.dirs_scanned: int = 0
        self.bytes_scanned: int = 0
        self.skipped_count: int = 0
        self.current_path: str = ""
        self.started_at: float = 0.0
        self.finished_at: float = 0.0

        self._nodes: dict[str, DirNode] = {}
        self._largest_files: list[dict] = []
        self._dev_artifacts: list[dict] = []
        self.scan_engine: str = "fast_scandir"
        self.is_cached: bool = False
        self._scan_cache: dict[str, dict] = {}
        self._summary: dict | None = None

    def start_scan(self, root_path: str, *, force: bool = False) -> dict:
        norm_root = os.path.abspath(os.path.normpath(root_path))
        if not os.path.exists(to_os_path(norm_root)):
            raise FileNotFoundError(f"Path does not exist: {norm_root}")

        cache_key = os.path.normcase(norm_root)
        self.cancel_scan()

        with self._lock:
            # Every scan owns its cancel event. A scan that is still winding down keeps its own,
            # already set, and can see from it that its results are no longer wanted.
            cancel_event = threading.Event()
            self._cancel_event = cancel_event
            self._summary = None
            if not force and cache_key in self._scan_cache:
                snap = self._scan_cache.pop(cache_key)
                self._scan_cache[cache_key] = snap  # most recently used last
                self.status = "done"
                self.error_message = ""
                self.root_path = snap["root_path"]
                self.files_scanned = snap["files_scanned"]
                self.dirs_scanned = snap["dirs_scanned"]
                self.bytes_scanned = snap["bytes_scanned"]
                self.skipped_count = snap["skipped_count"]
                self.current_path = snap["root_path"]
                self.started_at = 0.0
                self.finished_at = snap["elapsed_sec"]
                self._nodes = snap["nodes"]
                self._largest_files = snap["largest_files"]
                self._dev_artifacts = snap["dev_artifacts"]
                self.scan_engine = snap.get("scan_engine", "fast_scandir")
                self.is_cached = True
                return self.get_status()

            self.status = "scanning"
            self.error_message = ""
            self.root_path = norm_root
            self.files_scanned = 0
            self.dirs_scanned = 0
            self.bytes_scanned = 0
            self.skipped_count = 0
            self.current_path = norm_root
            self.started_at = time.monotonic()
            self.finished_at = 0.0
            self.scan_engine = "fast_scandir"
            self.is_cached = False
            self._nodes = {}
            self._largest_files = []
            self._dev_artifacts = []

        self._thread = threading.Thread(target=self._run_scan, args=(norm_root, cancel_event), daemon=True)
        self._thread.start()
        return self.get_status()

    def cancel_scan(self) -> None:
        self._cancel_event.set()

    def get_status(self) -> dict:
        with self._lock:
            if self.is_cached:
                elapsed = self.finished_at
            else:
                elapsed = (
                    (self.finished_at - self.started_at)
                    if self.finished_at > 0
                    else (time.monotonic() - self.started_at if self.started_at > 0 else 0.0)
                )
            return {
                "status": self.status,
                "error": self.error_message,
                "root_path": self.root_path,
                "files_scanned": self.files_scanned,
                "dirs_scanned": self.dirs_scanned,
                "bytes_scanned": self.bytes_scanned,
                "bytes_human": format_bytes(self.bytes_scanned),
                "skipped_count": self.skipped_count,
                "current_path": self.current_path,
                "elapsed_sec": round(max(0.0, elapsed), 2),
                "dev_artifacts_count": len(self._dev_artifacts),
                "largest_files_count": len(self._largest_files),
                "scan_engine": self.scan_engine,
                "cached": self.is_cached,
            }

    @staticmethod
    def _is_real_dev_bloat(nodes: dict[str, DirNode], node: DirNode) -> bool:
        """Check folders whose name alone does not prove they can be rebuilt."""
        name = node.name.lower()
        inside = _PROOF_INSIDE.get(name)
        if inside is None:
            return True
        if any(f[0].lower() in inside for f in node.files):
            return True
        if any(os.path.basename(c).lower() in inside for c in node.child_dirs):
            return True
        parent = nodes.get(node.parent_path or "")
        beside = _PROOF_BESIDE.get(name, set())
        return bool(parent and any(f[0].lower() in beside for f in parent.files))

    @staticmethod
    def _inside_dev_bloat(nodes: dict[str, DirNode], node: DirNode) -> bool:
        parent = nodes.get(node.parent_path or "")
        while parent is not None:
            if parent.is_dev_bloat:
                return True
            parent = nodes.get(parent.parent_path or "")
        return False

    def _rebuild_derived_views(
        self,
        nodes: dict[str, DirNode],
        dev_paths: list[str] | None = None,
    ) -> tuple[list[dict], list[dict]]:
        """Recompute bottom-up sizes, latest_mtime, largest files, and dev artifacts."""
        sorted_paths = sorted(nodes.keys(), key=lambda p: p.count(os.sep), reverse=True)
        for p in sorted_paths:
            node = nodes[p]
            node.total_size = node.own_size
            node.total_file_count = node.own_file_count
            if node.files:
                max_f = max(f[2] for f in node.files)
                if max_f > node.latest_mtime:
                    node.latest_mtime = max_f

        for p in sorted_paths:
            node = nodes[p]
            if node.parent_path and node.parent_path in nodes:
                parent = nodes[node.parent_path]
                parent.total_size += node.total_size
                parent.total_file_count += node.total_file_count
                if node.latest_mtime > parent.latest_mtime:
                    parent.latest_mtime = node.latest_mtime

        # Collect top 300 largest files using a single pass without duplicating full file list
        top_heap: list[tuple[int, str, str, float, str]] = []
        for dpath, node in nodes.items():
            for fname, fsize, fmtime, fext in node.files:
                if len(top_heap) < 300:
                    heapq.heappush(top_heap, (fsize, dpath, fname, fmtime, fext))
                elif fsize > top_heap[0][0]:
                    heapq.heapreplace(top_heap, (fsize, dpath, fname, fmtime, fext))

        top_heap.sort(key=lambda x: x[0], reverse=True)
        largest_files: list[dict] = []
        for fsize, dpath, fname, fmtime, fext in top_heap:
            fpath = os.path.join(dpath, fname)
            dnode = nodes.get(dpath)
            mtime_str, age_days = _format_mtime(fmtime)
            risk = classify_path_risk(
                fpath, is_dir=False, age_days=age_days, is_dev_bloat=bool(dnode and dnode.is_dev_bloat)
            )
            largest_files.append({
                "path": fpath,
                "dir_path": dpath,
                "name": fname,
                "size_bytes": fsize,
                "size_human": format_bytes(fsize),
                "mtime": fmtime,
                "mtime_str": mtime_str,
                "age_days": age_days,
                "ext": fext,
                "is_protected": (dnode.is_protected if dnode else False) or is_os_protected_path(fpath),
                "is_personal": dnode.is_personal if dnode else is_personal_guarded_path(dpath),
                "risk_level": risk["risk_level"],
                "risk_reason": risk["risk_reason"],
            })

        target_dev_paths = dev_paths if dev_paths is not None else [p for p, n in nodes.items() if n.is_dev_bloat]
        for dp in target_dev_paths:
            dnode = nodes.get(dp)
            if dnode and dnode.is_dev_bloat and not self._is_real_dev_bloat(nodes, dnode):
                dnode.is_dev_bloat = False
        dev_artifacts: list[dict] = []
        for dp in target_dev_paths:
            dnode = nodes.get(dp)
            if not dnode or not dnode.is_dev_bloat or dnode.total_size <= 0:
                continue
            if self._inside_dev_bloat(nodes, dnode):
                continue  # already counted by the outer folder
            mtime_str, age_days = _format_mtime(dnode.latest_mtime)
            risk = classify_path_risk(dnode.path, is_dir=True, age_days=age_days, is_dev_bloat=True)
            dev_artifacts.append({
                "path": dnode.path,
                "name": dnode.name,
                "parent_name": Path(dnode.parent_path).name if dnode.parent_path else "",
                "size_bytes": dnode.total_size,
                "size_human": format_bytes(dnode.total_size),
                "file_count": dnode.total_file_count,
                "mtime": dnode.latest_mtime,
                "mtime_str": mtime_str,
                "age_days": age_days,
                "is_protected": dnode.is_protected,
                "is_personal": dnode.is_personal,
                "risk_level": risk["risk_level"],
                "risk_reason": risk["risk_reason"],
            })
        dev_artifacts.sort(key=lambda x: x["size_bytes"], reverse=True)
        return largest_files, dev_artifacts

    def _run_scan(self, root_path: str, cancel_event: threading.Event) -> None:
        started_at = time.monotonic()
        guard = ScanGuard()
        root_name = Path(root_path).name or root_path
        root_name_lower = root_name.lower()
        root_prot, root_pers = guard.check_dir(root_path, root_name_lower)
        try:
            root_mtime = os.stat(to_os_path(root_path), follow_symlinks=False).st_mtime
        except OSError:
            root_mtime = 0.0

        root_node = DirNode(
            path=root_path,
            name=root_name,
            parent_path=None,
            latest_mtime=root_mtime,
            is_protected=root_prot,
            is_personal=root_pers,
            is_dev_bloat=root_name_lower in DEV_BLOAT_NAMES,
        )
        nodes: dict[str, DirNode] = {root_path: root_node}
        dev_paths: list[str] = [root_path] if root_node.is_dev_bloat else []

        work_queue: deque[DirNode] = deque([root_node])
        queue_lock = threading.Lock()
        stats_lock = threading.Lock()
        active_workers = 0
        condition = threading.Condition(queue_lock)

        local_files_scanned = 0
        local_dirs_scanned = 0
        local_bytes_scanned = 0
        local_skipped = 0
        worker_outputs: list[tuple[dict[str, DirNode], list[str]]] = []

        is_nt = os.name == "nt"
        skip_win_attrs = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400) | 0x400000
        s_islnk = stat.S_ISLNK
        s_isdir = stat.S_ISDIR
        s_isreg = stat.S_ISREG
        splitext = os.path.splitext
        sep = os.sep
        dev_bloat_names = DEV_BLOAT_NAMES

        def worker() -> None:
            nonlocal active_workers, local_files_scanned, local_dirs_scanned, local_bytes_scanned, local_skipped
            w_nodes: dict[str, DirNode] = {}
            w_dev_paths: list[str] = []
            b_dirs = 0
            b_files = 0
            b_bytes = 0
            b_skipped = 0
            last_dir = ""

            while not cancel_event.is_set():
                with condition:
                    while not work_queue and active_workers > 0 and not cancel_event.is_set():
                        condition.wait(timeout=0.05)
                    if cancel_event.is_set():
                        break
                    if not work_queue and active_workers == 0:
                        break
                    parent_node = work_queue.popleft()
                    active_workers += 1

                current_dir = parent_node.path
                parent_protected = parent_node.is_protected
                parent_personal = parent_node.is_personal
                base_prefix = current_dir if current_dir.endswith(sep) else (current_dir + sep)

                child_dirs: list[str] = []
                child_nodes: list[DirNode] = []
                dir_files: list[tuple[str, int, float, str]] = []
                own_size = 0
                own_count = 0
                skipped_here = 0
                dir_mtime = parent_node.latest_mtime

                try:
                    os_dir = to_os_path(current_dir) if (is_nt and len(current_dir) >= 240) else current_dir
                    with os.scandir(os_dir) as it:
                        for entry in it:
                            if cancel_event.is_set():
                                break
                            try:
                                st = entry.stat(follow_symlinks=False)
                                mode = st.st_mode
                                if s_islnk(mode):
                                    continue
                                if is_nt and (getattr(st, "st_file_attributes", 0) & skip_win_attrs):
                                    continue

                                if s_isdir(mode):
                                    cname = entry.name
                                    cpath = base_prefix + cname
                                    cname_lower = cname.lower()
                                    is_dev = cname_lower in dev_bloat_names
                                    c_prot, c_pers = guard.check_dir(
                                        cpath,
                                        cname_lower,
                                        parent_protected,
                                        parent_personal,
                                    )
                                    cnode = DirNode(
                                        path=cpath,
                                        name=cname,
                                        parent_path=current_dir,
                                        latest_mtime=st.st_mtime,
                                        is_protected=c_prot,
                                        is_personal=c_pers,
                                        is_dev_bloat=is_dev,
                                    )
                                    w_nodes[cpath] = cnode
                                    child_dirs.append(cpath)
                                    child_nodes.append(cnode)
                                    if is_dev:
                                        w_dev_paths.append(cpath)
                                elif s_isreg(mode):
                                    fsize = st.st_size
                                    fmtime = st.st_mtime
                                    fname = entry.name
                                    ext = splitext(fname)[1].lower()
                                    dir_files.append((fname, fsize, fmtime, ext))
                                    own_size += fsize
                                    own_count += 1
                                    if fmtime > dir_mtime:
                                        dir_mtime = fmtime
                            except OSError:
                                skipped_here += 1
                except Exception:
                    # Not only OSError: a worker that dies here would leave the others waiting
                    # for it forever.
                    skipped_here += 1

                parent_node.own_size = own_size
                parent_node.own_file_count = own_count
                parent_node.latest_mtime = dir_mtime
                parent_node.files = dir_files
                parent_node.child_dirs = child_dirs

                b_dirs += 1
                b_files += own_count
                b_bytes += own_size
                b_skipped += skipped_here
                last_dir = current_dir

                if b_dirs >= 32:
                    with stats_lock:
                        local_dirs_scanned += b_dirs
                        local_files_scanned += b_files
                        local_bytes_scanned += b_bytes
                        local_skipped += b_skipped
                        if self._cancel_event is cancel_event:
                            self.dirs_scanned = local_dirs_scanned
                            self.files_scanned = local_files_scanned
                            self.bytes_scanned = local_bytes_scanned
                            self.skipped_count = local_skipped
                            self.current_path = last_dir
                    b_dirs = 0
                    b_files = 0
                    b_bytes = 0
                    b_skipped = 0

                with condition:
                    if child_nodes:
                        work_queue.extend(child_nodes)
                    active_workers -= 1
                    condition.notify_all()

            with stats_lock:
                local_dirs_scanned += b_dirs
                local_files_scanned += b_files
                local_bytes_scanned += b_bytes
                local_skipped += b_skipped
                worker_outputs.append((w_nodes, w_dev_paths))

        try:
            engine_used = "fast_scandir"
            mft_result = None
            if is_nt and not cancel_event.is_set():
                def _mft_progress(d_cnt: int, f_cnt: int, b_cnt: int, cur_p: str) -> None:
                    with self._lock:
                        if self._cancel_event is not cancel_event:
                            return
                        self.dirs_scanned = d_cnt
                        self.files_scanned = f_cnt
                        self.bytes_scanned = b_cnt
                        self.current_path = cur_p

                mft_result = try_ntfs_mft_scan(
                    root_path,
                    guard=guard,
                    dev_bloat_names=dev_bloat_names,
                    dir_node_cls=DirNode,
                    cancel_event=cancel_event,
                    progress_cb=_mft_progress,
                )

            if mft_result is not None and not cancel_event.is_set():
                nodes, dev_paths, local_files_scanned, local_dirs_scanned, local_bytes_scanned = mft_result
                engine_used = "ntfs_mft"
            else:
                worker_count = min(20, max(10, (os.cpu_count() or 4) * 2))
                workers = [threading.Thread(target=worker, daemon=True) for _ in range(worker_count)]
                for w in workers:
                    w.start()
                for w in workers:
                    w.join()

                for w_nodes, w_dev_paths in worker_outputs:
                    nodes.update(w_nodes)
                    if w_dev_paths:
                        dev_paths.extend(w_dev_paths)

            if self._cancel_event is not cancel_event:
                return  # another scan has started since
            largest_files, dev_artifacts = self._rebuild_derived_views(nodes, dev_paths)
            finished_mono = time.monotonic()

            with self._lock:
                if self._cancel_event is not cancel_event:
                    return
                self._nodes = nodes
                self._largest_files = largest_files
                self._dev_artifacts = dev_artifacts
                self.dirs_scanned = local_dirs_scanned
                self.files_scanned = local_files_scanned
                self.bytes_scanned = local_bytes_scanned
                self.skipped_count = local_skipped
                self.scan_engine = engine_used
                self.finished_at = finished_mono
                cancelled = cancel_event.is_set()
                self.status = "cancelled" if cancelled else "done"
                if not cancelled:
                    cache_key = os.path.normcase(root_path)
                    self._scan_cache.pop(cache_key, None)
                    self._scan_cache[cache_key] = {
                        "root_path": root_path,
                        "nodes": nodes,
                        "largest_files": largest_files,
                        "dev_artifacts": dev_artifacts,
                        "files_scanned": local_files_scanned,
                        "dirs_scanned": local_dirs_scanned,
                        "bytes_scanned": local_bytes_scanned,
                        "skipped_count": local_skipped,
                        "scan_engine": engine_used,
                        "elapsed_sec": max(0.0, finished_mono - started_at),
                    }
                    self._trim_scan_cache(keep=cache_key)
        except Exception as exc:
            get_logger().exception("Scan of %s failed", root_path)
            with self._lock:
                if self._cancel_event is not cancel_event:
                    return
                self.error_message = str(exc)
                self.finished_at = time.monotonic()
                self.status = "error"

    def _trim_scan_cache(self, keep: str) -> None:
        """Drop the least recently used scans until the rest fit. The newest one always stays."""
        while len(self._scan_cache) > 1:
            total = sum(int(snap["files_scanned"]) for snap in self._scan_cache.values())
            if len(self._scan_cache) <= _MAX_CACHED_SCANS and total <= _MAX_CACHED_FILES:
                return
            oldest = next((key for key in self._scan_cache if key != keep), None)
            if oldest is None:
                return
            del self._scan_cache[oldest]

    def _find_node(self, raw_path: str) -> DirNode | None:
        """Look a folder up, also when its letters have a different case than the scan recorded."""
        norm = os.path.normpath(raw_path)
        node = self._nodes.get(norm)
        if node is not None:
            return node
        root = self._nodes.get(self.root_path)
        if root is None or os.path.normcase("A") == "A":
            return None  # case matters on this system
        wanted = os.path.normcase(norm)
        current: DirNode | None = root
        while current is not None:
            here = os.path.normcase(current.path)
            if here == wanted:
                return current
            if not wanted.startswith(here.rstrip("\\/") + os.sep):
                return None
            following = None
            for cpath in current.child_dirs:
                cnorm = os.path.normcase(cpath)
                if wanted == cnorm or wanted.startswith(cnorm + os.sep):
                    following = self._nodes.get(cpath)
                    break
            current = following
        return None

    def browse_folder(
        self,
        folder_path: str | None = None,
        *,
        sort_by: str = "size",
        query: str = "",
        offset: int = 0,
        limit: int = 250,
    ) -> dict:
        with self._lock:
            target = os.path.normpath(folder_path) if folder_path else self.root_path
            node = self._nodes.get(target)
            if not node:
                return {"error": f"Folder not indexed: {target}", "items": [], "total_items": 0}

            q = query.strip().lower()
            # Light rows first. Working out the safety text is the slow part, so only the rows
            # of the requested page go through it.
            rows: list[tuple[str, int, float, DirNode | None, str]] = []
            for cpath in node.child_dirs:
                cnode = self._nodes.get(cpath)
                if cnode and (not q or q in cnode.name.lower()):
                    rows.append((cnode.name, cnode.total_size, cnode.latest_mtime, cnode, ""))
            for fname, fsize, fmtime, ext in node.files:
                if not q or q in fname.lower():
                    rows.append((fname, fsize, fmtime, None, ext))

            if sort_by == "name":
                rows.sort(key=lambda e: (0 if e[3] else 1, e[0].lower()))
            elif sort_by == "mtime":
                rows.sort(key=lambda e: e[2], reverse=True)
            elif sort_by == "oldest":
                rows.sort(key=lambda e: e[2] or float("inf"))
            else:
                rows.sort(key=lambda e: e[1], reverse=True)

            total_items = len(rows)
            page: list[dict] = []
            for name, size, mtime, cnode, ext in rows[offset : offset + limit]:
                path = cnode.path if cnode else os.path.join(node.path, name)
                is_dev = bool(cnode and cnode.is_dev_bloat)
                mtime_str, age_days = _format_mtime(mtime)
                risk = classify_path_risk(path, is_dir=cnode is not None, age_days=age_days, is_dev_bloat=is_dev)
                page.append({
                    "kind": "dir" if cnode else "file",
                    "path": path,
                    "name": name,
                    "size_bytes": size,
                    "size_human": format_bytes(size),
                    "file_count": cnode.total_file_count if cnode else 1,
                    "mtime": mtime,
                    "mtime_str": mtime_str,
                    "age_days": age_days,
                    "ext": ext,
                    "is_protected": cnode.is_protected if cnode else (node.is_protected or is_os_protected_path(path)),
                    "is_personal": (cnode or node).is_personal,
                    "is_dev_bloat": is_dev,
                    "risk_level": risk["risk_level"],
                    "risk_reason": risk["risk_reason"],
                })

            breadcrumbs: list[dict] = []
            cur: str | None = node.path
            while cur and cur in self._nodes:
                n = self._nodes[cur]
                breadcrumbs.append({"name": n.name, "path": n.path})
                cur = n.parent_path
            breadcrumbs.reverse()

            return {
                "path": node.path,
                "parent_path": node.parent_path,
                "total_size": node.total_size,
                "total_size_human": format_bytes(node.total_size),
                "total_file_count": node.total_file_count,
                "breadcrumbs": breadcrumbs,
                "total_items": total_items,
                "offset": offset,
                "limit": limit,
                "items": page,
            }

    def search_all_files(
        self,
        *,
        query: str = "",
        min_size_mb: float = 0.0,
        min_age_days: int = 0,
        ext: str = "",
        sort_by: str = "size",
        offset: int = 0,
        limit: int = 200,
        category: str = "",
    ) -> dict:
        """Search and paginate across ALL scanned files without duplicating file storage."""
        with self._lock:
            q = query.strip().lower()
            ext_norm = ext.strip().lower()
            if ext_norm and not ext_norm.startswith("."):
                ext_norm = "." + ext_norm
            cat_name = str(category or "").strip()
            cat_map, all_known_exts = _category_extensions_map()
            cat_exts = cat_map.get(cat_name) if cat_name and cat_name != "Other Files" else None
            match_other_cat = cat_name == "Other Files"
            min_bytes = int(max(0.0, min_size_mb) * 1024 * 1024)
            cutoff_ts = (time.time() - (min_age_days * 86400)) if min_age_days > 0 else None

            matched: list[tuple[str, str, int, float, str]] = []
            for dpath, node in self._nodes.items():
                d_lower = dpath.lower() if q else ""
                for fname, fsize, fmtime, fext in node.files:
                    if fsize < min_bytes:
                        continue
                    if ext_norm and fext != ext_norm:
                        continue
                    if match_other_cat and fext in all_known_exts:
                        continue
                    if cat_exts is not None and fext not in cat_exts:
                        continue
                    if cutoff_ts is not None and (not fmtime or fmtime > cutoff_ts):
                        continue
                    if q and (q not in fname.lower() and q not in d_lower):
                        continue
                    matched.append((dpath, fname, fsize, fmtime, fext))

            if sort_by == "name":
                matched.sort(key=lambda f: f[1].lower())
            elif sort_by == "mtime":
                matched.sort(key=lambda f: f[3], reverse=True)
            elif sort_by == "oldest":
                matched.sort(key=lambda f: f[3] or float("inf"))
            else:
                matched.sort(key=lambda f: f[2], reverse=True)

            total_matches = len(matched)
            total_matched_bytes = sum(f[2] for f in matched)
            page = matched[offset : offset + limit]

            items = []
            for dpath, fname, fsize, fmtime, fext in page:
                fpath = os.path.join(dpath, fname)
                dnode = self._nodes.get(dpath)
                mtime_str, age_days = _format_mtime(fmtime)
                risk = classify_path_risk(
                    fpath, is_dir=False, age_days=age_days, is_dev_bloat=bool(dnode and dnode.is_dev_bloat)
                )
                items.append({
                    "kind": "file",
                    "path": fpath,
                    "dir_path": dpath,
                    "name": fname,
                    "size_bytes": fsize,
                    "size_human": format_bytes(fsize),
                    "mtime": fmtime,
                    "mtime_str": mtime_str,
                    "age_days": age_days,
                    "ext": fext,
                    "is_protected": (dnode.is_protected if dnode else False) or is_os_protected_path(fpath),
                    "is_personal": dnode.is_personal if dnode else is_personal_guarded_path(dpath),
                    "risk_level": risk["risk_level"],
                    "risk_reason": risk["risk_reason"],
                })

            return {
                "total_matches": total_matches,
                "total_matched_bytes": total_matched_bytes,
                "total_matched_human": format_bytes(total_matched_bytes),
                "offset": offset,
                "limit": limit,
                "items": items,
            }

    def get_largest_files(self, limit: int = 200) -> list[dict]:
        with self._lock:
            return list(self._largest_files[:limit])

    def get_largest_folders(
        self,
        limit: int = 200,
        min_size_mb: float = 50.0,
        include_protected: bool = False,
    ) -> list[dict]:
        """Return top largest non-root folders across the entire scanned drive."""
        min_bytes = int(max(0.0, float(min_size_mb)) * 1024 * 1024)
        home_norm = os.path.normcase(os.path.abspath(str(Path.home())))
        app_data_norms = {
            os.path.normcase(os.path.abspath(str(Path.home() / "AppData"))),
            os.path.normcase(os.path.abspath(str(Path.home() / "AppData" / "Local"))),
            os.path.normcase(os.path.abspath(str(Path.home() / "AppData" / "Roaming"))),
        }
        with self._lock:
            root_norm = os.path.normcase(os.path.normpath(self.root_path)) if self.root_path else ""
            out: list[dict] = []
            for dpath, node in self._nodes.items():
                norm_d = os.path.normcase(os.path.normpath(dpath))
                if norm_d == root_norm or norm_d == home_norm or norm_d in app_data_norms:
                    continue
                if node.total_size < min_bytes:
                    continue
                if node.is_protected and not include_protected:
                    continue
                mtime_str, age_days = _format_mtime(node.latest_mtime)
                risk = classify_path_risk(
                    node.path,
                    is_dir=True,
                    age_days=age_days,
                    is_dev_bloat=node.is_dev_bloat,
                )
                out.append({
                    "kind": "dir",
                    "path": node.path,
                    "dir_path": node.parent_path or node.path,
                    "name": node.name,
                    "size_bytes": node.total_size,
                    "size_human": format_bytes(node.total_size),
                    "file_count": node.total_file_count,
                    "mtime": node.latest_mtime,
                    "mtime_str": mtime_str,
                    "age_days": age_days,
                    "is_protected": node.is_protected,
                    "is_personal": node.is_personal,
                    "is_dev_bloat": node.is_dev_bloat,
                    "risk_level": risk["risk_level"],
                    "risk_reason": risk["risk_reason"],
                })
            out.sort(key=lambda item: item["size_bytes"], reverse=True)
            return out[:limit]

    def get_dev_artifacts(self, limit: int = 200, min_age_days: int = 0) -> list[dict]:
        with self._lock:
            if min_age_days <= 0:
                return list(self._dev_artifacts[:limit])
            return [a for a in self._dev_artifacts if a.get("age_days", 0) >= min_age_days][:limit]

    def get_analytics(self, folder_path: str | None = None) -> dict:
        """Compute visual chart datasets: top folders, file type categories, age buckets, and risk totals."""
        with self._lock:
            root = os.path.normpath(folder_path) if folder_path else self.root_path
            root_node = self._nodes.get(root)
            if not root_node:
                return {"top_folders": [], "by_category": [], "by_age": [], "risk_summary": {}}

            total_root_bytes = max(1, root_node.total_size)
            top_folders = []
            for cpath in root_node.child_dirs:
                cnode = self._nodes.get(cpath)
                if not cnode or cnode.total_size <= 0:
                    continue
                _, age_days = _format_mtime(cnode.latest_mtime)
                risk = classify_path_risk(
                    cnode.path,
                    is_dir=True,
                    age_days=age_days,
                    is_dev_bloat=cnode.is_dev_bloat,
                )
                top_folders.append({
                    "name": cnode.name,
                    "path": cnode.path,
                    "size_bytes": cnode.total_size,
                    "size_human": format_bytes(cnode.total_size),
                    "file_count": cnode.total_file_count,
                    "percent": round((cnode.total_size / total_root_bytes) * 100, 1),
                    "risk_level": risk["risk_level"],
                })
            top_folders.sort(key=lambda x: x["size_bytes"], reverse=True)
            top_folders = top_folders[:12]

            # Category and age rollups across all indexed files
            ext_lookup: dict[str, tuple[str, str]] = {}
            for cat_name, exts, color in FILE_CATEGORIES:
                for e in exts:
                    ext_lookup[e] = (cat_name, color)

            cat_stats: dict[str, list] = {
                cat_name: [0, 0, color] for cat_name, _, color in FILE_CATEGORIES
            }
            cat_stats["Other Files"] = [0, 0, "#64748b"]

            age_buckets = [
                ("< 30 days", 0, 0, "#3b82f6"),
                ("30 to 90 days", 0, 0, "#06b6d4"),
                ("90 to 365 days", 0, 0, "#f59e0b"),
                ("> 1 year", 0, 0, "#ef4444"),
            ]
            age_counts = [[0, 0] for _ in age_buckets]

            risk_bytes = {"critical": 0, "caution": 0, "safe": 0}
            risk_files = {"critical": 0, "caution": 0, "safe": 0}

            now = time.time()
            total_all_bytes = 0
            for _dpath, node in self._nodes.items():
                for fname, fsize, fmtime, fext in node.files:
                    total_all_bytes += fsize
                    cat_name, _color = ext_lookup.get(fext, ("Other Files", "#64748b"))
                    cat_stats[cat_name][0] += fsize
                    cat_stats[cat_name][1] += 1

                    age_days = max(0, int((now - fmtime) // 86400)) if fmtime > 0 else 0
                    if age_days < 30:
                        idx = 0
                    elif age_days < 90:
                        idx = 1
                    elif age_days < 365:
                        idx = 2
                    else:
                        idx = 3
                    age_counts[idx][0] += fsize
                    age_counts[idx][1] += 1

                    if node.is_protected:
                        rk = "critical"
                    elif node.is_personal or not (node.is_dev_bloat or fext in DISPOSABLE_EXTENSIONS):
                        rk = "caution"
                    else:
                        rk = "safe"
                    risk_bytes[rk] += fsize
                    risk_files[rk] += 1

            denom = max(1, total_all_bytes)
            by_category = [
                {
                    "name": name,
                    "size_bytes": vals[0],
                    "size_human": format_bytes(vals[0]),
                    "file_count": vals[1],
                    "percent": round((vals[0] / denom) * 100, 1),
                    "color": vals[2],
                }
                for name, vals in cat_stats.items()
                if vals[0] > 0
            ]
            by_category.sort(key=lambda x: x["size_bytes"], reverse=True)

            by_age = [
                {
                    "name": age_buckets[i][0],
                    "size_bytes": age_counts[i][0],
                    "size_human": format_bytes(age_counts[i][0]),
                    "file_count": age_counts[i][1],
                    "percent": round((age_counts[i][0] / denom) * 100, 1),
                    "color": age_buckets[i][3],
                }
                for i in range(len(age_buckets))
            ]

            risk_summary = {
                k: {
                    "size_bytes": risk_bytes[k],
                    "size_human": format_bytes(risk_bytes[k]),
                    "file_count": risk_files[k],
                    "percent": round((risk_bytes[k] / denom) * 100, 1),
                }
                for k in ("critical", "caution", "safe")
            }

            return {
                "root_path": root,
                "total_bytes": total_all_bytes,
                "total_human": format_bytes(total_all_bytes),
                "top_folders": top_folders,
                "by_category": by_category,
                "by_age": by_age,
                "risk_summary": risk_summary,
            }

    def get_treemap_data(self, folder_path: str | None = None, limit: int = 28) -> dict:
        """Return hierarchical treemap rectangles & breadcrumbs for any indexed folder."""
        with self._lock:
            target = os.path.normpath(folder_path) if folder_path else self.root_path
            node = self._nodes.get(target)
            if not node:
                node = self._nodes.get(self.root_path)
                target = self.root_path
            if not node:
                return {
                    "root_path": self.root_path,
                    "current_path": target or "",
                    "total_bytes": 0,
                    "total_human": "0 B",
                    "breadcrumbs": [],
                    "items": [],
                }

            breadcrumbs: list[dict] = []
            cur = node
            while cur is not None:
                breadcrumbs.append({"name": cur.name, "path": cur.path})
                cur = self._nodes.get(cur.parent_path) if cur.parent_path else None
            breadcrumbs.reverse()

            total = max(1, node.total_size)
            items: list[dict] = []
            for cpath in node.child_dirs:
                cnode = self._nodes.get(cpath)
                if not cnode or cnode.total_size <= 0:
                    continue
                mtime_str, age_days = _format_mtime(cnode.latest_mtime)
                risk = classify_path_risk(
                    cnode.path,
                    is_dir=True,
                    age_days=age_days,
                    is_dev_bloat=cnode.is_dev_bloat,
                )
                items.append({
                    "kind": "dir",
                    "name": cnode.name,
                    "path": cnode.path,
                    "size_bytes": cnode.total_size,
                    "size_human": format_bytes(cnode.total_size),
                    "percent": round((cnode.total_size / total) * 100.0, 1),
                    "file_count": cnode.total_file_count,
                    "has_children": bool(cnode.child_dirs) or cnode.own_file_count > 0,
                    "risk_level": risk["risk_level"],
                    "mtime_str": mtime_str,
                })

            if node.own_size > 0:
                items.append({
                    "kind": "files",
                    "name": f"Direct Files ({node.own_file_count:,})",
                    "path": node.path,
                    "size_bytes": node.own_size,
                    "size_human": format_bytes(node.own_size),
                    "percent": round((node.own_size / total) * 100.0, 1),
                    "file_count": node.own_file_count,
                    "has_children": False,
                    "risk_level": "caution" if node.is_personal else ("critical" if node.is_protected else "caution"),
                    "mtime_str": "",
                })

            items.sort(key=lambda x: x["size_bytes"], reverse=True)
            if len(items) > limit:
                head = items[: limit - 1]
                tail = items[limit - 1 :]
                tail_bytes = sum(t["size_bytes"] for t in tail)
                tail_files = sum(t["file_count"] for t in tail)
                head.append({
                    "kind": "other",
                    "name": f"{len(tail)} Smaller Items",
                    "path": node.path,
                    "size_bytes": tail_bytes,
                    "size_human": format_bytes(tail_bytes),
                    "percent": round((tail_bytes / total) * 100.0, 1),
                    "file_count": tail_files,
                    "has_children": False,
                    "risk_level": "caution",
                    "mtime_str": "",
                })
                items = head

            return {
                "root_path": self.root_path,
                "current_path": node.path,
                "total_bytes": node.total_size,
                "total_human": format_bytes(node.total_size),
                "breadcrumbs": breadcrumbs,
                "items": items,
            }

    def get_nodes_snapshot(self) -> dict[str, DirNode]:
        """Return a shallow dict copy of currently indexed DirNodes."""
        with self._lock:
            return dict(self._nodes)

    def export_scan_report(self, output_path: str, fmt: str = "csv") -> dict:
        """Export indexed folder summary and largest files to CSV or JSON."""
        with self._lock:
            if not self._nodes or not self.root_path:
                return {"ok": False, "error": "No scan results are available to export."}
            norm_fmt = str(fmt or "csv").strip().lower()
            if norm_fmt not in ("csv", "json"):
                return {"ok": False, "error": f"Unsupported export format: {norm_fmt}"}

            root_node = self._nodes.get(self.root_path)
            total_bytes = root_node.total_size if root_node else self.bytes_scanned
            folders_sorted = sorted(
                (n for n in self._nodes.values() if n.total_size > 0),
                key=lambda n: n.total_size,
                reverse=True,
            )[:500]
            largest_snapshot = list(self._largest_files)
            dev_snapshot = list(self._dev_artifacts)

        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        generated_at = datetime.now().isoformat(timespec="seconds")

        if norm_fmt == "json":
            payload = {
                "generated_at": generated_at,
                "root_path": self.root_path,
                "scan_engine": self.scan_engine,
                "files_scanned": self.files_scanned,
                "dirs_scanned": self.dirs_scanned,
                "total_bytes": total_bytes,
                "total_human": format_bytes(total_bytes),
                "top_folders": [
                    {
                        "path": n.path,
                        "name": n.name,
                        "total_bytes": n.total_size,
                        "total_human": format_bytes(n.total_size),
                        "file_count": n.total_file_count,
                    }
                    for n in folders_sorted
                ],
                "largest_files": largest_snapshot,
                "dev_artifacts": dev_snapshot,
            }
            dest.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        else:
            with dest.open("w", newline="", encoding="utf-8-sig") as fh:
                writer = _SafeCsvWriter(csv.writer(fh))
                writer.writerow(["Type", "Name", "Path", "Size (Bytes)", "Size", "Files / Age", "Safety"])
                for n in folders_sorted:
                    writer.writerow([
                        "Folder",
                        n.name,
                        n.path,
                        n.total_size,
                        format_bytes(n.total_size),
                        f"{n.total_file_count} files",
                        "Protected" if n.is_protected else ("Personal" if n.is_personal else "Standard"),
                    ])
                for item in largest_snapshot:
                    writer.writerow([
                        "Largest File",
                        item.get("name", ""),
                        item.get("path", ""),
                        item.get("size_bytes", 0),
                        item.get("size_human", ""),
                        f"{item.get('age_days', 0)}d old",
                        item.get("risk_level", ""),
                    ])

        return {
            "ok": True,
            "path": str(dest),
            "format": norm_fmt,
            "folders_exported": len(folders_sorted),
            "files_exported": len(largest_snapshot),
        }

    def remove_deleted_paths(
        self,
        deleted_paths: list[str],
        cleared_contents_paths: list[str] | None = None,
    ) -> None:
        """Update the in-memory index after full deletions and contents-only cleanups."""
        deleted_set = {os.path.normcase(os.path.normpath(p)) for p in deleted_paths}
        cleared_set = {os.path.normcase(os.path.normpath(p)) for p in (cleared_contents_paths or [])}
        if not deleted_set and not cleared_set:
            return

        with self._lock:
            self._summary = None
            root_norm = os.path.normcase(os.path.normpath(self.root_path)) if self.root_path else ""

            def drop_subtree(paths: list[str]) -> None:
                stack = list(paths)
                while stack:
                    gone = self._nodes.pop(stack.pop(), None)
                    if gone is not None:
                        stack.extend(gone.child_dirs)

            files_by_parent: dict[str, set[str]] = {}
            for raw in deleted_paths:
                norm = os.path.normcase(os.path.normpath(raw))
                if root_norm and (root_norm == norm or root_norm.startswith(norm.rstrip("\\/") + os.sep)):
                    self._nodes.clear()
                    break
                node = self._find_node(raw)
                if node is not None:
                    parent = self._nodes.get(node.parent_path or "")
                    if parent is not None:
                        parent.child_dirs = [c for c in parent.child_dirs if c != node.path]
                    drop_subtree([node.path])
                    continue
                parent = self._find_node(os.path.dirname(os.path.normpath(raw)))
                if parent is not None:
                    files_by_parent.setdefault(parent.path, set()).add(os.path.basename(norm))

            for dpath, gone_names in files_by_parent.items():
                node = self._nodes.get(dpath)
                if node is None:
                    continue
                node.files = [tup for tup in node.files if os.path.normcase(tup[0]) not in gone_names]
                node.own_size = sum(tup[1] for tup in node.files)
                node.own_file_count = len(node.files)

            for raw in cleared_contents_paths or []:
                node = self._find_node(raw)
                if node is None:
                    continue
                drop_subtree(node.child_dirs)
                node.child_dirs = []
                node.files = []
                node.own_size = 0
                node.own_file_count = 0

            largest_files, dev_artifacts = self._rebuild_derived_views(self._nodes)
            self._largest_files = largest_files
            self._dev_artifacts = dev_artifacts
            self.bytes_scanned = sum(n.own_size for n in self._nodes.values())
            self.files_scanned = sum(n.own_file_count for n in self._nodes.values())
            self.dirs_scanned = len(self._nodes)

            active_key = os.path.normcase(self.root_path) if self.root_path else ""
            if active_key and active_key in self._scan_cache:
                snap = self._scan_cache[active_key]
                snap["largest_files"] = largest_files
                snap["dev_artifacts"] = dev_artifacts
                snap["bytes_scanned"] = self.bytes_scanned
                snap["files_scanned"] = self.files_scanned
                snap["dirs_scanned"] = self.dirs_scanned

            for ckey in list(self._scan_cache.keys()):
                if ckey == active_key:
                    continue
                croot_prefix = ckey.rstrip("\\/") + os.sep
                if any(
                    d == ckey or d.startswith(croot_prefix) or ckey.startswith(d.rstrip("\\/") + os.sep)
                    for d in (deleted_set | cleared_set)
                ):
                    del self._scan_cache[ckey]

    def get_storage_tree(
        self,
        folder_path: str | None = None,
        *,
        max_depth: int = 4,
        max_children: int = 80,
        max_nodes: int = 6000,
    ) -> dict:
        """Serialize the indexed tree as a StorageNode hierarchy for the Treemap/Sunburst UI."""
        ext_to_cat = _ext_to_storage_category()

        with self._lock:
            node = self._find_node(folder_path or self.root_path) if self.root_path else None
            if node is None:
                return {"error": "No scanned folder available."}

            def dir_out(node: DirNode) -> dict:
                mtime_str, age_days = _format_mtime(node.latest_mtime)
                risk = classify_path_risk(
                    node.path, is_dir=True, age_days=age_days, is_dev_bloat=node.is_dev_bloat
                )
                return {
                    "id": node.path,
                    "name": node.name or node.path,
                    "path": node.path,
                    "kind": "dir",
                    "size": node.total_size,
                    "itemCount": node.total_file_count,
                    "modifiedAt": mtime_str,
                    "ageDays": age_days,
                    "ext": "",
                    "category": "system" if node.is_protected else ("dev" if node.is_dev_bloat else "other"),
                    "safety": _storage_safety(risk["risk_level"], node.is_protected),
                    "riskReason": risk["risk_reason"],
                    "isDevBloat": node.is_dev_bloat,
                    "hasMore": node.total_size > 0,
                    "children": [],
                }

            def file_out(node: DirNode, tup: tuple[str, int, float, str]) -> dict:
                fname, fsize, fmtime, ext = tup
                fpath = os.path.join(node.path, fname)
                fm_str, f_age = _format_mtime(fmtime)
                f_prot = node.is_protected or is_os_protected_path(fpath)
                f_risk = classify_path_risk(
                    fpath, is_dir=False, age_days=f_age, is_dev_bloat=node.is_dev_bloat
                )
                return {
                    "id": fpath,
                    "name": fname,
                    "path": fpath,
                    "kind": "file",
                    "size": fsize,
                    "itemCount": 1,
                    "modifiedAt": fm_str,
                    "ageDays": f_age,
                    "ext": ext,
                    "category": "system" if f_prot else ("dev" if node.is_dev_bloat else ext_to_cat.get(ext, "other")),
                    "safety": _storage_safety(f_risk["risk_level"], f_prot),
                    "riskReason": f_risk["risk_reason"],
                    "isDevBloat": False,
                }

            # Open the biggest folders first until the node budget is used up, so a drive with
            # very many folders still answers fast and what is left out is always the smallest.
            tree = dir_out(node)
            opened: list[dict] = []
            budget = max_nodes
            queue: list[tuple[int, int, int, DirNode, dict]] = [(-node.total_size, 0, 0, node, tree)]
            order = 0
            while queue and budget > 0:
                _neg, _order, depth, current, out = heapq.heappop(queue)
                children: list[tuple[int, DirNode | None, tuple | None]] = []
                for cpath in current.child_dirs:
                    cnode = self._nodes.get(cpath)
                    if cnode and cnode.total_size > 0:
                        children.append((cnode.total_size, cnode, None))
                children.extend((tup[1], None, tup) for tup in current.files if tup[1] > 0)
                children.sort(key=lambda child: child[0], reverse=True)
                shown = children[: min(max_children, budget)]
                budget -= len(shown)
                for _size, cnode, tup in shown:
                    if cnode is None:
                        out["children"].append(file_out(current, tup))
                        continue
                    child = dir_out(cnode)
                    out["children"].append(child)
                    if depth + 1 < max_depth:
                        order += 1
                        heapq.heappush(queue, (-cnode.total_size, order, depth + 1, cnode, child))
                out["hasMore"] = len(shown) < len(children)
                opened.append(out)

            # Name each plain folder after the kind of data that fills it, innermost first.
            for out in reversed(opened):
                if out["category"] != "other" or not out["children"]:
                    continue
                sizes: dict[str, int] = {}
                for child in out["children"]:
                    sizes[child["category"]] = sizes.get(child["category"], 0) + child["size"]
                out["category"] = max(sizes.items(), key=lambda kv: kv[1])[0]

            result = {"root_path": self.root_path, "scan_engine": self.scan_engine, "tree": tree}
            if node.path == self.root_path:
                result["summary"] = self._scan_summary()
            return result

    def _scan_summary(self) -> dict:
        """Totals over every scanned file. The map holds only the largest items, so adding it up
        would report too little."""
        if self._summary is not None:
            return self._summary
        ext_to_cat = _ext_to_storage_category()
        by_category: dict[str, int] = {}
        reclaimable = 0
        inside: dict[str, bool] = {}
        # Parents come before children, so each folder can ask its parent.
        for dpath in sorted(self._nodes, key=lambda p: p.count(os.sep)):
            node = self._nodes[dpath]
            in_bloat = node.is_dev_bloat or inside.get(node.parent_path or "", False)
            inside[dpath] = in_bloat
            for _name, size, _mtime, ext in node.files:
                if node.is_protected:
                    category = "system"
                elif in_bloat:
                    category = "dev"
                else:
                    category = ext_to_cat.get(ext, "other")
                by_category[category] = by_category.get(category, 0) + size
                if not node.is_protected and not node.is_personal and (
                    in_bloat or (category == "cache" and ext not in (".bak", ".old"))
                ):
                    reclaimable += size
        self._summary = {
            "totalBytes": sum(by_category.values()),
            "byCategory": by_category,
            "reclaimableBytes": reclaimable,
        }
        return self._summary

    def get_explorer_items(self, file_limit: int = 1000, folder_limit: int = 400) -> dict:
        """Largest files and rebuildable cache folders across the WHOLE scan, in the same shape
        as get_storage_tree nodes. The map only keeps the biggest items four levels deep, so
        Explorer & Bloat reads its lists from here to find big files wherever they are."""
        ext_to_cat = _ext_to_storage_category()
        with self._lock:
            if not self.root_path:
                return {"files": [], "bloatDirs": []}
            top_files: list[tuple[int, str, str, float, str, bool, bool]] = []
            bloat_nodes: list = []
            for dpath, node in self._nodes.items():
                if node.is_dev_bloat and node.total_size > 0:
                    # list only the outermost cache, not caches nested inside it
                    if not self._inside_dev_bloat(self._nodes, node):
                        bloat_nodes.append(node)
                for fname, fsize, fmtime, ext in node.files:
                    if fsize <= 0:
                        continue
                    item = (fsize, dpath, fname, fmtime, ext, node.is_protected, node.is_dev_bloat)
                    if len(top_files) < file_limit:
                        heapq.heappush(top_files, item)
                    elif fsize > top_files[0][0]:
                        heapq.heapreplace(top_files, item)
            bloat_nodes.sort(key=lambda n: n.total_size, reverse=True)
            bloat_nodes = bloat_nodes[:folder_limit]
            bloat_rows = [
                (n.path, n.name, n.total_size, n.total_file_count, n.latest_mtime, n.is_protected)
                for n in bloat_nodes
            ]

        files_out = []
        for fsize, dpath, fname, fmtime, ext, d_prot, d_dev in sorted(top_files, reverse=True):
            fpath = os.path.join(dpath, fname)
            fm_str, f_age = _format_mtime(fmtime)
            f_prot = d_prot or is_os_protected_path(fpath)
            f_risk = classify_path_risk(fpath, is_dir=False, age_days=f_age, is_dev_bloat=d_dev)
            files_out.append({
                "id": fpath, "name": fname, "path": fpath, "kind": "file", "size": fsize,
                "itemCount": 1, "modifiedAt": fm_str, "ageDays": f_age, "ext": ext,
                "category": "system" if f_prot else ("dev" if d_dev else ext_to_cat.get(ext, "other")),
                "safety": _storage_safety(f_risk["risk_level"], f_prot),
                "riskReason": f_risk["risk_reason"], "isDevBloat": False,
            })
        dirs_out = []
        for path, name, size, count, mtime, prot in bloat_rows:
            m_str, age = _format_mtime(mtime)
            risk = classify_path_risk(path, is_dir=True, age_days=age, is_dev_bloat=True)
            dirs_out.append({
                "id": path, "name": name or path, "path": path, "kind": "dir", "size": size,
                "itemCount": count, "modifiedAt": m_str, "ageDays": age, "ext": "",
                "category": "system" if prot else "dev",
                "safety": _storage_safety(risk["risk_level"], prot),
                "riskReason": risk["risk_reason"], "isDevBloat": True,
            })
        return {"files": files_out, "bloatDirs": dirs_out}

    def get_dev_projects(self, limit: int = 200) -> list[dict]:
        """Group coding projects across the entire indexed drive with rebuildable caches and idle age."""
        cache_hints: dict[str, tuple[str, str]] = {
            "node_modules": ("node", "npm install / pnpm install"),
            ".next": ("node", "npm run build"),
            ".nuxt": ("node", "npm run build"),
            ".svelte-kit": ("node", "npm run build"),
            ".angular": ("node", "ng build"),
            ".turbo": ("node", "turbo run build"),
            ".parcel-cache": ("node", "parcel build"),
            "target": ("rust", "cargo build"),
            ".venv": ("python", "python -m venv .venv && pip install -r requirements.txt"),
            "venv": ("python", "python -m venv venv && pip install -r requirements.txt"),
            "__pycache__": ("python", "Rebuilt automatically by Python"),
            ".pytest_cache": ("python", "Rebuilt on next pytest run"),
            ".mypy_cache": ("python", "Rebuilt on next mypy run"),
            ".ruff_cache": ("python", "Rebuilt on next ruff check"),
            ".gradle": ("java", "./gradlew build"),
            "dist": ("web", "Rebuild via project build script"),
            "build": ("web", "Rebuild via project build script"),
            "coverage": ("web", "Rebuilt on next test coverage run"),
            ".cache": ("other", "Rebuilt automatically by tool"),
        }
        # Everyday folder names: only a build output when the project file is next to them.
        generic_names = {"dist", "build", "coverage", ".cache"}
        manifests: dict[str, tuple[str, str]] = {
            "package.json": ("node", "Node.js / TypeScript"),
            "package-lock.json": ("node", "Node.js / TypeScript"),
            "pnpm-lock.yaml": ("node", "Node.js / TypeScript"),
            "yarn.lock": ("node", "Node.js / TypeScript"),
            "cargo.toml": ("rust", "Rust / Cargo"),
            "pyproject.toml": ("python", "Python"),
            "requirements.txt": ("python", "Python"),
            "go.mod": ("go", "Go"),
            "pom.xml": ("java", "Java / Maven"),
            "build.gradle": ("java", "Java / Gradle"),
            "build.gradle.kts": ("java", "Kotlin / Gradle"),
        }
        eco_labels = {
            "node": "Node.js / TypeScript",
            "rust": "Rust / Cargo",
            "python": "Python",
            "java": "Java / Gradle",
            "go": "Go",
            "web": "Web Build",
            "other": "Dev Workspace",
        }

        projects: list[dict] = []
        with self._lock:
            for dpath, node in self._nodes.items():
                if node.is_protected or node.name.lower() in cache_hints:
                    continue
                if not node.child_dirs or node.is_dev_bloat or self._inside_dev_bloat(self._nodes, node):
                    continue  # a package inside node_modules is not a project of its own

                manifest_eco: str | None = None
                manifest_label = ""
                manifest_marker = ""
                newest_src_mtime = 0.0

                for fname, _fsize, fmtime, _ext in node.files:
                    low = fname.lower()
                    if not manifest_eco and low in manifests:
                        manifest_eco, manifest_label = manifests[low]
                        manifest_marker = fname
                    if fmtime > newest_src_mtime:
                        newest_src_mtime = fmtime

                direct_caches: list[dict] = []
                for cpath in node.child_dirs:
                    cnode = self._nodes.get(cpath)
                    if not cnode or cnode.total_size <= 0:
                        continue
                    clow = cnode.name.lower()
                    if clow in DEV_BLOAT_NAMES and not cnode.is_dev_bloat:
                        continue
                    if clow in generic_names and not manifest_eco:
                        continue
                    if clow in cache_hints:
                        hint_eco, rebuild_cmd = cache_hints[clow]
                        _mstr, cage = _format_mtime(cnode.latest_mtime)
                        direct_caches.append(
                            {
                                "id": cnode.path,
                                "name": cnode.name,
                                "path": cnode.path,
                                "sizeBytes": cnode.total_size,
                                "fileCount": cnode.total_file_count,
                                "ageDays": cage,
                                "rebuildCmd": rebuild_cmd,
                                "_eco": hint_eco,
                            }
                        )
                    elif cnode.latest_mtime > newest_src_mtime:
                        newest_src_mtime = cnode.latest_mtime

                if not direct_caches:
                    continue
                if not manifest_eco and not any(c["name"].lower() in ("node_modules", ".venv", "venv", "target", ".next") for c in direct_caches):
                    continue

                cache_bytes = sum(c["sizeBytes"] for c in direct_caches)
                source_bytes = max(0, node.total_size - cache_bytes)
                ratio_pct = round((cache_bytes / node.total_size) * 100, 1) if node.total_size > 0 else 0.0
                src_mtime_str, idle_days = _format_mtime(newest_src_mtime or node.latest_mtime)

                eco = manifest_eco or direct_caches[0]["_eco"]
                eco_label = manifest_label or eco_labels.get(eco, "Dev Workspace")
                for c in direct_caches:
                    c.pop("_eco", None)
                direct_caches.sort(key=lambda c: c["sizeBytes"], reverse=True)

                projects.append(
                    {
                        "id": node.path,
                        "name": node.name or node.path,
                        "path": node.path,
                        "ecosystem": eco,
                        "ecosystemLabel": eco_label,
                        "manifestMarker": manifest_marker or direct_caches[0]["name"],
                        "totalBytes": node.total_size,
                        "cacheBytes": cache_bytes,
                        "sourceBytes": source_bytes,
                        "cacheRatioPct": ratio_pct,
                        "idleDays": idle_days,
                        "lastModified": src_mtime_str,
                        "caches": direct_caches,
                    }
                )

        projects.sort(key=lambda p: p["cacheBytes"], reverse=True)
        return projects[:limit]

    def get_fuzzy_duplicates(self, min_size_mb: float = 1.0, limit: int = 120) -> list[dict]:
        """Find likely copies of the same file by name: browser copies ("setup (1).exe"),
        backups ("report_backup.pdf") and several versions of one installer ("tool_v2.1.exe").

        Files that merely share a name are only grouped when they are also the same size, so
        two different files called ``data.bin`` in different apps are never offered for cleanup.
        Files inside rebuildable caches (node_modules, .venv and so on) are left out.
        """
        min_bytes = max(1, int(min_size_mb * 1024 * 1024))
        # Copy the candidate list under the lock, then work without holding it, so a slow
        # search never stalls the map or other scans.
        candidates: list[tuple[str, str, int, float]] = []
        with self._lock:
            for dpath, node in self._nodes.items():
                if node.is_protected or node.is_dev_bloat:
                    continue
                for fname, fsize, fmtime, _ext in node.files:
                    if fsize >= min_bytes:
                        candidates.append((dpath, fname, fsize, fmtime))
        return group_fuzzy_duplicates(candidates, limit=limit)


_RE_COPY_PAREN = re.compile(r"\s*\(\d+\)\s*$")
_RE_BACKUP = re.compile(r"[\s._-]+(copy|backup|bak|archive|old|duplicate)(\s*\d*)?$", re.I)
_RE_VERSION = re.compile(r"([\s._-]?v\d+(?:\.\d+)*)$", re.I)
_RE_SEP = re.compile(r"[\s._-]+")
_COPY_TAGS = ("Copy suffix", "Backup / Copy")


def fuzzy_name_key(name: str) -> tuple[str, str, str] | None:
    """(group key, extension, tag) for a file name, or None when the name is too short."""
    dot = name.rfind(".")
    if dot <= 0:
        return None
    ext = name[dot:].lower()
    cleaned = name[:dot].lower()
    tag = "Original"
    if _RE_COPY_PAREN.search(cleaned):
        cleaned = _RE_COPY_PAREN.sub("", cleaned)
        tag = "Copy suffix"
    if _RE_BACKUP.search(cleaned):
        cleaned = _RE_BACKUP.sub("", cleaned)
        tag = "Backup / Copy"
    ver = _RE_VERSION.search(cleaned)
    if ver:
        cleaned = cleaned[: len(cleaned) - len(ver.group(1))]
        tag = ver.group(1).lstrip(" ._-").upper()
    cleaned = _RE_SEP.sub(" ", cleaned.rstrip(" ._-")).strip()
    if len(cleaned) < 3:
        return None
    return f"{cleaned}|{ext}", ext, tag


def _is_version_tag(tag: str) -> bool:
    return len(tag) > 1 and tag[0] == "V" and tag[1].isdigit()


def _in_dev_cache(path: str) -> bool:
    return any(part.lower() in DEV_BLOAT_NAMES for part in re.split(r"[\\/]", path))


def group_fuzzy_duplicates(candidates, limit: int = 120) -> list[dict]:
    """Group (folder, name, size, mtime) tuples into likely copies. See get_fuzzy_duplicates."""
    buckets: dict[str, list[dict]] = {}
    labels: dict[str, tuple[str, str]] = {}
    for dpath, fname, fsize, fmtime in candidates:
        parsed = fuzzy_name_key(fname)
        if not parsed:
            continue
        key, ext, tag = parsed
        buckets.setdefault(key, []).append(
            {"dir": dpath, "name": fname, "sizeBytes": int(fsize), "mtime": fmtime, "matchTag": tag}
        )
        labels[key] = (key.split("|", 1)[0], ext)

    # Split each name bucket into real groups.
    raw_groups: list[tuple[str, str, list[dict]]] = []
    for key, entries in buckets.items():
        if len(entries) < 2:
            continue
        versions = [e for e in entries if _is_version_tag(e["matchTag"])]
        if len({e["matchTag"] for e in versions}) >= 2:
            # Several versions of one installer or archive: sizes differ by nature.
            raw_groups.append((key, "Multiple versions of the same installer or archive", versions))
        # Everything else must also match in size to count as a copy.
        by_size: dict[int, list[dict]] = {}
        for e in entries:
            if not _is_version_tag(e["matchTag"]):
                by_size.setdefault(e["sizeBytes"], []).append(e)
        for size, same in by_size.items():
            if len(same) < 2:
                continue
            has_copy = any(e["matchTag"] in _COPY_TAGS for e in same)
            reason = "Duplicate download or backup copy" if has_copy else "Same name and size in different folders"
            raw_groups.append((f"{key}|{size}", reason, same))

    groups: list[dict] = []
    for gid, reason, entries in raw_groups:
        items = []
        for e in entries:
            fpath = os.path.join(e["dir"], e["name"])
            if _in_dev_cache(fpath) or is_os_protected_path(fpath):
                continue
            mtime_str, age_days = _format_mtime(e["mtime"])
            items.append({**e, "path": fpath, "ageDays": age_days, "modifiedAt": mtime_str})
        if len(items) < 2:
            continue
        if reason.startswith("Multiple versions"):
            items.sort(key=lambda e: (e["ageDays"], e["name"]))  # keep the newest version
        else:
            # keep the original: a name without a copy marker, then the oldest file
            items.sort(key=lambda e: (e["matchTag"] in _COPY_TAGS, -e["ageDays"], len(e["name"])))
        out = []
        for idx, e in enumerate(items):
            risk = classify_path_risk(e["path"], is_dir=False, age_days=e["ageDays"])
            safety = "protected" if risk["risk_level"] == "critical" else ("safe" if risk["risk_level"] == "safe" else "review")
            out.append(
                {
                    "path": e["path"],
                    "name": e["name"],
                    "sizeBytes": e["sizeBytes"],
                    "ageDays": e["ageDays"],
                    "modifiedAt": e["modifiedAt"],
                    "safety": safety,
                    "matchTag": e["matchTag"],
                    "keepRecommended": idx == 0,
                    "excluded": False,
                }
            )
        base, ext = labels[gid.split("|")[0] + "|" + gid.split("|")[1]]
        groups.append(
            {
                "id": gid,
                "baseLabel": base,
                "ext": ext,
                "reason": reason,
                "reclaimableBytes": sum(e["sizeBytes"] for e in out[1:]),
                "items": out,
            }
        )
    groups.sort(key=lambda g: g["reclaimableBytes"], reverse=True)
    return groups[: max(1, int(limit))]
