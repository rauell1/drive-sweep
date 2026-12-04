"""Tests for All-Drives Bloat Hunter and RAM & Startup Optimizer."""

from __future__ import annotations

from pathlib import Path

from app.api import DriveSweepAPI
from app.bloat_scanner import classify_large_item_bloat, scan_all_drives_bloat
from app.memory_tools import close_app_group, get_memory_status, get_startup_items


def test_classify_large_item_bloat():
    assert classify_large_item_bloat(r"D:\Softwares\setup.exe")["bloat_tag"] == "bloat"
    assert classify_large_item_bloat(r"C:\Program Files\App\app.exe")["bloat_tag"] == "other"
    assert classify_large_item_bloat(r"D:\Temp\crash.dmp")["bloat_tag"] == "bloat"
    assert classify_large_item_bloat(r"D:\Movies\film.mkv")["bloat_tag"] == "media"
    assert classify_large_item_bloat(r"D:\proj\node_modules", is_dir=True)["bloat_tag"] == "bloat"


def test_scan_all_drives_bloat_finds_cross_drive_junk_and_duplicates(tmp_path: Path):
    drive_c = tmp_path / "DriveC"
    drive_d = tmp_path / "DriveD"
    (drive_c / "Downloads").mkdir(parents=True)
    (drive_c / "Program Files" / "RealApp").mkdir(parents=True)
    (drive_d / "Projects" / "web" / "node_modules").mkdir(parents=True)
    (drive_d / "Backups").mkdir(parents=True)

    # Leftover installer in Downloads (should be found)
    (drive_c / "Downloads" / "old_setup.exe").write_bytes(b"A" * 2048)
    # Installed binary in Program Files (should be skipped)
    (drive_c / "Program Files" / "RealApp" / "app.exe").write_bytes(b"B" * 2048)
    # Temp / partial download file (should be found)
    (drive_d / "Backups" / "partial.crdownload").write_bytes(b"C" * 1024)
    # Stale dev cache (should be found)
    (drive_d / "Projects" / "web" / "node_modules" / "bundle.js").write_bytes(b"D" * 4096)
    # Cross-drive exact duplicate (non-installer extension)
    dup_payload = b"XYZW" * 512
    (drive_c / "Downloads" / "archive.bin").write_bytes(dup_payload)
    (drive_d / "Backups" / "archive_copy.bin").write_bytes(dup_payload)

    res = scan_all_drives_bloat(
        include_duplicates=True,
        min_installer_bytes=1024,
        min_dev_bytes=1024,
        min_dup_bytes=1024,
        drive_roots=[drive_c, drive_d],
        exclusions=[],
    )
    assert res["cancelled"] is False
    paths = {it["path"] for it in res["items"]}
    cats = {it["category"] for it in res["items"]}

    assert str(drive_c / "Downloads" / "old_setup.exe") in paths
    assert str(drive_c / "Program Files" / "RealApp" / "app.exe") not in paths
    assert str(drive_d / "Backups" / "partial.crdownload") in paths
    assert str(drive_d / "Projects" / "web" / "node_modules") in paths
    assert {"installers", "temp_logs", "dev_caches", "duplicates"} <= cats

    dup_items = [it for it in res["items"] if it["category"] == "duplicates"]
    assert len(dup_items) == 1
    assert dup_items[0]["keep_path"] != dup_items[0]["path"]


def test_memory_status_trim_and_safety_guards():
    status = get_memory_status()
    assert status["total_bytes"] > 0
    assert 0.0 <= status["used_pct"] <= 100.0
    assert isinstance(status["top_apps"], list)

    # Protected OS processes must never be closed
    guard_res = close_app_group("explorer.exe")
    assert guard_res["ok"] is False
    assert "protected" in (guard_res.get("error") or "").lower()

    csrss_res = close_app_group("csrss.exe")
    assert csrss_res["ok"] is False

    # Memory is reported, not "boosted": there is no trimming API any more.
    import app.memory_tools as mt

    assert not hasattr(mt, "trim_ram") and not hasattr(DriveSweepAPI, "trim_ram")
    assert status["verdict"]["level"] in {"ok", "busy", "tight"}
    assert status["used_bytes"] + status["available_bytes"] == status["total_bytes"]
    assert status["cached_bytes"] + status["free_bytes"] == status["available_bytes"]

    startup = get_startup_items()
    assert isinstance(startup, list)


def test_api_exposes_bloat_and_memory_methods(tmp_path, monkeypatch):
    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path / "appdata"))
    api = DriveSweepAPI()
    assert api.get_bloat_status()["state"] == "idle"
    assert api.get_memory_status()["total_bytes"] > 0
    assert isinstance(api.get_startup_items(), list)


def test_close_app_needs_confirmation_and_never_touches_other_accounts(monkeypatch):
    import app.memory_tools as mt

    res = close_app_group("chrome.exe")
    assert res["ok"] is False and "confirmation" in res["error"].lower()
    # Protected names are refused before anything else.
    assert "protected" in close_app_group("explorer.exe", confirmed=True)["error"].lower()
    # Processes owned by another account (or SYSTEM) are never targeted.
    monkeypatch.setattr(mt.os, "name", "nt")

    class FakeProc:
        def __init__(self, pid, name, user):
            self.pid, self.info, self._user = pid, {"pid": pid, "name": name, "memory_info": None}, user

        def username(self):
            return self._user

    monkeypatch.setattr(mt.psutil, "process_iter", lambda attrs=None: [FakeProc(9001, "Service.exe", "NT AUTHORITY\\SYSTEM")])
    monkeypatch.setattr(mt, "_current_username", lambda: "pc\\alex")
    posted = []
    monkeypatch.setattr(mt, "_post_close_to_windows", lambda pids: posted.append(pids) or 0)
    res = mt.close_app_group("service.exe", confirmed=True)
    assert res["ok"] is False and "another account" in res["error"] and posted == []


def test_startup_item_id_scope_is_validated():
    from app.memory_tools import set_startup_item_enabled

    res = set_startup_item_enabled("hkxx:Something", False)
    assert res["ok"] is False


def test_close_app_asks_a_real_window_to_close(tmp_path):
    """Windows only: Notepad closes when asked, without being force-killed."""
    import shutil
    import subprocess
    import sys
    import time

    import pytest

    if sys.platform != "win32":
        pytest.skip("needs Windows")
    notepad = shutil.which("notepad.exe")
    if not notepad:
        pytest.skip("Notepad is not available")
    proc = subprocess.Popen([notepad])
    try:
        deadline = time.time() + 15
        res = None
        while time.time() < deadline:
            time.sleep(1.0)
            res = close_app_group("notepad.exe", confirmed=True, wait_seconds=5)
            if res.get("windows_asked"):
                break
        if not res or not res.get("windows_asked"):
            pytest.skip("Notepad opened no visible window in this session")
        assert res["ok"] is True, res
        assert proc.wait(timeout=10) is not None
    finally:
        if proc.poll() is None:
            proc.kill()


def test_memory_verdict_follows_available_memory_and_commit():
    from app.memory_tools import _memory_verdict

    assert _memory_verdict(40, 50)["level"] == "ok"
    assert _memory_verdict(10, 50)["level"] == "busy"
    assert _memory_verdict(40, 90)["level"] == "busy"  # page file nearly full counts too
    assert _memory_verdict(3, 50)["level"] == "tight"
    assert _memory_verdict(40, 97)["level"] == "tight"
    assert _memory_verdict(40, None)["level"] == "ok"


def test_apps_are_grouped_and_counted_by_private_memory(monkeypatch):
    """A program with many processes appears once, sized by private memory (shared memory is
    not counted once per process), and only this user's apps can be closed."""
    import app.memory_tools as mt

    class Mem:
        def __init__(self, rss):
            self.rss = rss

    class Full:
        def __init__(self, uss):
            self.uss = uss

    class P:
        def __init__(self, pid, name, rss, uss, user):
            self.pid, self.info, self._uss, self._user = pid, {"pid": pid, "name": name, "memory_info": Mem(rss)}, uss, user

        def memory_full_info(self):
            return Full(self._uss)

        def username(self):
            return self._user

    procs = [P(10 + i, "chrome.exe", 300, 100, "pc\\alex") for i in range(5)]
    procs.append(P(50, "svchost.exe", 900, 200, "NT AUTHORITY\\SYSTEM"))
    procs.append(P(60, "OtherUser.exe", 100, 90, "pc\\sam"))
    by_pid = {p.pid: p for p in procs}
    monkeypatch.setattr(mt.psutil, "process_iter", lambda attrs=None: procs)
    monkeypatch.setattr(mt.psutil, "Process", lambda pid=None: by_pid.get(pid) if pid else P(1, "drivesweep.exe", 1, 1, "pc\\alex"))
    monkeypatch.setattr(mt, "_current_username", lambda: "pc\\alex")
    status = mt.get_memory_status()
    apps = {a["name"]: a for a in status["top_apps"]}
    chrome = apps["chrome.exe"]
    assert chrome["process_count"] == 5 and chrome["private_bytes"] == 500 and chrome["working_set_bytes"] == 1500
    assert chrome["display_name"] == "Google Chrome" and chrome["kind"] == "mine" and chrome["can_close"]
    assert apps["svchost.exe"]["kind"] == "windows" and not apps["svchost.exe"]["can_close"]
    assert apps["OtherUser.exe"]["kind"] == "other" and not apps["OtherUser.exe"]["can_close"]
    assert [a["name"] for a in status["top_apps"]][0] == "chrome.exe"  # ranked by private memory


def test_memory_status_on_real_windows_is_complete_and_fast():
    """Windows only: commit figures come from GetPerformanceInfo, totals add up, private memory
    is measured, and one refresh is quick enough to repeat every few seconds."""
    import sys
    import time

    import pytest

    if sys.platform != "win32":
        pytest.skip("needs Windows")
    get_memory_status()  # warm up
    start = time.perf_counter()
    status = get_memory_status()
    elapsed = time.perf_counter() - start
    assert elapsed < 3.0, f"memory refresh took {elapsed:.2f}s"
    assert status["commit_pct"] is not None and 0 < status["commit_pct"] <= 100
    assert status["commit_limit_bytes"] >= status["total_bytes"] // 2
    assert status["used_bytes"] + status["available_bytes"] == status["total_bytes"]
    assert status["cached_bytes"] + status["free_bytes"] == status["available_bytes"]
    assert status["top_apps"] and any(a["exact"] for a in status["top_apps"])
    # Private memory never exceeds the working set it is part of.
    for app in status["top_apps"]:
        assert app["private_bytes"] <= app["working_set_bytes"] * 1.05 + 1024 * 1024, app


def test_bloat_results_are_saved_reloaded_and_pruned(tmp_path, monkeypatch):
    """A finished scan is saved; the next start shows it at once, without files deleted since,
    and says how old it is."""
    import json as _json
    import threading
    from datetime import datetime, timedelta, timezone

    import app.bloat_scanner as bs

    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path / "appdata"))
    keep = tmp_path / "old_setup.exe"
    keep.write_bytes(b"x" * 10)
    gone = tmp_path / "deleted.iso"
    items = [
        {"path": str(keep), "size_bytes": 10, "name": "old_setup.exe"},
        {"path": str(gone), "size_bytes": 99, "name": "deleted.iso"},
    ]
    seen = {}

    def fake_scan(**kw):
        seen["thread"] = threading.current_thread().name
        return {"items": items, "summary": {"total_bytes": 109, "total_human": "109 B", "count": 2}}

    monkeypatch.setattr(bs, "scan_all_drives_bloat", fake_scan)
    priorities = []
    monkeypatch.setattr(bs, "_set_background_priority", lambda on: priorities.append(on) or True)
    scanner = bs.AllDrivesBloatScanner()
    assert scanner.get_status()["state"] == "idle"  # nothing saved yet
    scanner.start_scan(background=True)
    scanner._thread.join(5)
    st = scanner.get_status()
    assert st["state"] == "done" and st["cached"] is False and st["stale"] is False
    assert priorities == [True, False]  # lowered for the scan, restored afterwards

    # Next start: saved results appear without scanning, minus the file that no longer exists.
    reloaded = bs.AllDrivesBloatScanner().get_status()
    assert reloaded["state"] == "done" and reloaded["cached"] is True
    assert [i["path"] for i in reloaded["items"]] == [str(keep)]
    assert reloaded["summary"]["total_bytes"] == 10

    # Saved results older than six hours are marked stale so the view refreshes them.
    cache = bs._cache_path()
    data = _json.loads(cache.read_text(encoding="utf-8"))
    data["finished_at"] = (datetime.now(timezone.utc) - timedelta(hours=7)).isoformat()
    cache.write_text(_json.dumps(data), encoding="utf-8")
    assert bs.AllDrivesBloatScanner().get_status()["stale"] is True


def test_foreground_bloat_scan_keeps_normal_priority(tmp_path, monkeypatch):
    import app.bloat_scanner as bs

    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path / "appdata"))
    monkeypatch.setattr(bs, "scan_all_drives_bloat", lambda **kw: {"items": [], "summary": {}})
    priorities = []
    monkeypatch.setattr(bs, "_set_background_priority", lambda on: priorities.append(on) or True)
    scanner = bs.AllDrivesBloatScanner()
    scanner.start_scan()
    scanner._thread.join(5)
    assert priorities == []
