"""Persistent compact storage snapshots for Trends & Scan-to-Scan Diffing."""

from __future__ import annotations

import json
import os
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from app.storage import get_app_data_dir

MAX_SNAPSHOTS_PER_SOURCE = 30
MAX_TOP_NODES = 160

_CAT_MAP = {
    "Code & Packages": "dev",
    "Logs, Cache & Temp": "cache",
    "Media & Video": "media",
    "Archives & Images": "archive",
    "Documents & Data": "documents",
}


def _snapshots_path() -> Path:
    return get_app_data_dir() / "snapshots.json"


def normalize_source_id(root_path: str) -> str:
    cleaned = os.path.normpath(root_path or "").strip()
    if not cleaned:
        return "drive:unknown"
    drive_match = re.match(r"^([a-zA-Z]):\\?$", cleaned)
    if drive_match:
        return f"drive:{drive_match.group(1).lower()}"
    return f"folder:{os.path.normcase(cleaned)}"


def load_snapshots() -> list[dict]:
    path = _snapshots_path()
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return [s for s in data if isinstance(s, dict)] if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def _save_all_snapshots(snapshots: list[dict]) -> list[dict]:
    by_source: dict[str, list[dict]] = {}
    for snap in snapshots:
        if not isinstance(snap, dict):
            continue
        sid = str(snap.get("sourceId", ""))
        if not sid:
            continue
        by_source.setdefault(sid, []).append(snap)

    pruned: list[dict] = []
    for _sid, items in by_source.items():
        items.sort(key=lambda s: str(s.get("capturedAt", "")))
        pruned.extend(items[-MAX_SNAPSHOTS_PER_SOURCE:])

    pruned.sort(key=lambda s: str(s.get("capturedAt", "")))
    path = _snapshots_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(pruned, indent=2), encoding="utf-8")
    tmp.replace(path)
    return pruned


def create_snapshot_from_scanner(scanner, custom_label: str = "") -> dict | None:
    """Capture a compact StorageSnapshot from the scanner's currently indexed tree."""
    root_path = getattr(scanner, "root_path", None)
    if not root_path:
        return None

    with scanner._lock:
        root_node = scanner._nodes.get(root_path)
        if not root_node:
            return None

        source_id = normalize_source_id(root_path)
        source_label = root_node.name or root_path
        now_iso = datetime.now(timezone.utc).isoformat()
        label = (custom_label or "").strip() or f"Scan · {datetime.now().strftime('%b %d, %H:%M')}"

        category_totals: dict[str, int] = {
            "dev": 0,
            "cache": 0,
            "media": 0,
            "archive": 0,
            "system": 0,
            "documents": 0,
            "other": 0,
        }

        from app.scanner import _category_extensions_map, _format_mtime

        cat_exts, _ = _category_extensions_map()
        ext_to_cat: dict[str, str] = {}
        for display_cat, exts in cat_exts.items():
            mapped = _CAT_MAP.get(display_cat, "other")
            for ext in exts:
                ext_to_cat[ext] = mapped

        candidates: list[dict] = []
        root_norm = os.path.normcase(root_path)

        for npath, node in scanner._nodes.items():
            # Aggregate file categories
            for fname, fsize, fmtime, ext in node.files:
                if node.is_protected:
                    category_totals["system"] += fsize
                elif node.is_dev_bloat:
                    category_totals["dev"] += fsize
                else:
                    c = ext_to_cat.get(ext, "other")
                    category_totals[c] += fsize

                if fsize >= 5 * 1024 * 1024:
                    fpath = os.path.join(npath, fname)
                    mtime_str, _ = _format_mtime(fmtime)
                    candidates.append(
                        {
                            "path": fpath,
                            "name": fname,
                            "kind": "file",
                            "size": fsize,
                            "category": "system" if node.is_protected else ext_to_cat.get(ext, "other"),
                            "modifiedAt": mtime_str,
                        }
                    )

            if os.path.normcase(npath) != root_norm and node.total_size > 0:
                # Only keep reasonably shallow or sizeable directories so snapshots stay compact
                rel = os.path.relpath(npath, root_path)
                depth = rel.count(os.sep) + 1 if rel != "." else 0
                if depth <= 4 or node.is_dev_bloat or node.total_size >= 50 * 1024 * 1024:
                    mtime_str, _ = _format_mtime(node.latest_mtime)
                    cat = "system" if node.is_protected else ("dev" if node.is_dev_bloat else "other")
                    candidates.append(
                        {
                            "path": npath,
                            "name": node.name,
                            "kind": "dir",
                            "size": node.total_size,
                            "category": cat,
                            "modifiedAt": mtime_str,
                        }
                    )

        candidates.sort(key=lambda c: c["size"], reverse=True)
        top_nodes: dict[str, dict] = {}
        for item in candidates[:MAX_TOP_NODES]:
            top_nodes[item["path"]] = {
                "name": item["name"],
                "kind": item["kind"],
                "size": item["size"],
                "category": item["category"],
                "safety": "protected" if item["category"] == "system" else ("safe" if item["category"] in ("dev", "cache") else "review"),
            }

        return {
            "id": f"snap-{int(time.time() * 1000):x}-{uuid.uuid4().hex[:6]}",
            "sourceId": source_id,
            "sourceLabel": source_label,
            "label": label[:80],
            "capturedAt": now_iso,
            "totalBytes": root_node.total_size,
            "fileCount": root_node.total_file_count,
            "categoryTotals": category_totals,
            "topNodes": top_nodes,
        }


def record_snapshot(snapshot: dict) -> list[dict]:
    existing = load_snapshots()
    existing.append(snapshot)
    return _save_all_snapshots(existing)


def delete_snapshot(snapshot_id: str) -> list[dict]:
    existing = load_snapshots()
    filtered = [s for s in existing if s.get("id") != snapshot_id]
    return _save_all_snapshots(filtered)
