"""Tests for All-Drives Bloat Hunter and RAM & Startup Optimizer."""

from __future__ import annotations

from pathlib import Path

from app.api import DriveSweepAPI
from app.bloat_scanner import classify_large_item_bloat, scan_all_drives_bloat
from app.memory_tools import close_app_group, get_memory_status, get_startup_items, trim_ram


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

    # Safe trim without standby purge works cleanly
    trim_res = trim_ram(purge_standby=False)
    assert trim_res["ok"] is True
    assert "freed_human" in trim_res

    startup = get_startup_items()
    assert isinstance(startup, list)


def test_api_exposes_bloat_and_memory_methods():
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
