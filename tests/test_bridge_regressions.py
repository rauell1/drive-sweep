"""Regression tests for the page to Python bridge, the all-drives scan and the AI advisor."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

import app.api as api_mod
from app import ai_advisor, bloat_scanner, presets, scheduler
from app.bloat_scanner import scan_all_drives_bloat
from app.duplicates import find_duplicates

MB = 1024 * 1024


@pytest.fixture(autouse=True)
def _data_dir(tmp_path_factory, monkeypatch):
    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path_factory.mktemp("data")))


@pytest.fixture
def api():
    return api_mod.DriveSweepAPI()


def _write(path: Path, data: bytes, age_days: int = 0) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    if age_days:
        stamp = path.stat().st_mtime - age_days * 86400
        os.utime(path, (stamp, stamp))
    return path


def test_the_page_can_reach_only_methods_of_the_api(api):
    """pywebview walks public attributes, so a public scanner would expose its file writer."""
    public_state = [n for n in vars(api) if not n.startswith("_")]
    assert public_state == []


def test_destructive_calls_need_confirmation(api, tmp_path):
    victim = _write(tmp_path / "a.tmp", b"x")
    target = [{"path": str(victim)}]
    assert "confirmation" in api.start_cleanup(target, "permanent")["error"]
    assert "confirmation" in api.run_winsxs_cleanup()["error"]
    assert "confirmation" in api.set_hibernation_enabled(False)["error"]
    assert "confirmation" in api.compact_virtual_disk("C:\\x.vhdx")["error"]
    assert victim.exists()


@pytest.mark.parametrize("targets", [None, "C:\\", [], [None, {"path": 5}, {"path": " "}]])
def test_malformed_cleanup_requests_do_nothing(api, targets):
    assert api.start_cleanup(targets, "recycle")["status"] == "error"
    assert api.get_cleanup_status()["status"] == "idle"


def test_scanning_a_missing_drive_reports_an_error(api, tmp_path):
    assert api.start_drive_scan(str(tmp_path / "gone"))["status"] == "error"


def test_odd_numbers_from_the_page_do_not_raise(api):
    api.search_all_files(min_size_mb="abc", min_age_days=None, offset="x", limit=-5)
    api.get_storage_tree(None, "deep", None)
    api.get_explorer_items("many")


def test_bloat_items_carry_a_real_risk_level(tmp_path):
    _write(tmp_path / "old.tmp", b"t" * 100, age_days=30)
    _write(tmp_path / "new.tmp", b"t" * 100)
    _write(tmp_path / "notes.bak", b"t" * 100, age_days=300)
    _write(tmp_path / "desktop.ini", b"[x]")
    _write(tmp_path / "range" / "target" / "photo.raw", b"x" * 2 * MB)
    res = scan_all_drives_bloat(drive_roots=[tmp_path], exclusions=[], include_duplicates=False)
    by_name = {i["name"]: i for i in res["items"]}
    assert set(by_name) == {"old.tmp", "new.tmp", "notes.bak"}
    assert {n: i["risk_level"] for n, i in by_name.items()} == {"old.tmp": "safe", "new.tmp": "safe", "notes.bak": "caution"}
    assert [n for n, i in by_name.items() if i["default_checked"]] == ["old.tmp"]


def test_large_files_that_differ_in_one_byte_are_not_duplicates(tmp_path):
    data = bytearray(40 * MB)
    _write(tmp_path / "a" / "one.bin", bytes(data))
    data[10 * MB] = 1  # not in the head, middle or tail
    _write(tmp_path / "b" / "two.bin", bytes(data))
    res = scan_all_drives_bloat(drive_roots=[tmp_path], exclusions=[])
    assert res["items"] == []


def test_hard_links_are_not_duplicates(tmp_path):
    first = _write(tmp_path / "one.bin", b"z" * 2 * MB)
    try:
        os.link(first, tmp_path / "two.bin")
    except OSError:
        pytest.skip("hard links are not available here")
    assert scan_all_drives_bloat(drive_roots=[tmp_path], exclusions=[])["items"] == []
    node = SimpleNamespace(is_protected=False, files=[(n, 2 * MB, 1.0, ".bin") for n in ("one.bin", "two.bin")])
    assert find_duplicates({str(tmp_path): node}, exclusions=[])["groups"] == []


def test_the_users_folder_is_searched_even_though_it_is_protected(tmp_path, monkeypatch):
    home = tmp_path / "Users" / "me"
    _write(home / "AppData" / "Local" / "app" / "old.dmp", b"d" * 100, age_days=30)
    monkeypatch.setattr(bloat_scanner.Path, "home", lambda: home)
    protected = {str(p) for p in (tmp_path / "Users", home, home / "AppData", home / "AppData" / "Local")}
    monkeypatch.setattr(bloat_scanner, "is_os_protected_path", lambda p: str(p) in protected)
    res = scan_all_drives_bloat(drive_roots=[tmp_path], exclusions=[], include_duplicates=False)
    assert [i["name"] for i in res["items"]] == ["old.dmp"]


def test_saved_bloat_totals_follow_files_that_are_gone(tmp_path):
    kept = _write(tmp_path / "kept.tmp", b"1" * 10)
    items = [
        {"path": str(kept), "category": "temp_logs", "size_bytes": 10},
        {"path": str(tmp_path / "gone.tmp"), "category": "temp_logs", "size_bytes": 90},
    ]
    bloat_scanner.save_bloat_cache(items, {"total_items": 2, "total_bytes": 100}, "2026-01-01T00:00:00+00:00")
    summary = bloat_scanner.load_bloat_cache()["summary"]
    assert (summary["total_items"], summary["total_bytes"]) == (1, 10)
    assert summary["categories"]["temp_logs"]["count"] == 1


@pytest.mark.parametrize(
    ("names", "prefix", "running"),
    [
        ({"msedgewebview2.exe"}, "msedge", False),
        ({"msedge.exe"}, "msedge", True),
        ({"slack helper"}, "slack", True),
        ({"com.docker.backend.exe"}, "com.docker.backend", True),
    ],
)
def test_running_app_detection(names, prefix, running):
    assert bool(presets._is_process_running(names, prefix)) is running


def test_the_newest_app_version_is_never_offered():
    names = ["app-3.4.9", "app-3.4.10", "app-3.10.0"]
    assert max(names, key=presets._version_key) == "app-3.10.0"


@pytest.mark.parametrize(
    ("url", "local"),
    [
        ("http://localhost:11434", True),
        ("http://127.0.0.1:11434", True),
        ("http://[::1]:11434", True),
        ("http://localhost.evil.com", False),
        ("http://127.0.0.1.evil.com", False),
        ("http://localhost@evil.com", False),
        ("http://localhost:x", False),
        ("https://example.com", False),
    ],
)
def test_ollama_address_must_be_this_pc(url, local):
    assert ai_advisor._is_local_url(url) is local


def test_the_model_cannot_promote_items(monkeypatch, tmp_path):
    review, safe = str(tmp_path / "review"), str(tmp_path / "safe")
    answer = {"summary": "s", "recommendations": [{"path": p, "tier": "quick_win"} for p in (review, safe)]}
    monkeypatch.setattr(ai_advisor, "_call_llm_json", lambda *a, **k: (json.dumps(answer), "m"))
    plan = ai_advisor.generate_batch_cleanup_plan(
        [
            {"path": review, "sizeBytes": 5, "safety": "review"},
            {"path": safe, "sizeBytes": 7, "safety": "safe"},
            {"path": os.path.abspath(os.sep), "sizeBytes": 9, "safety": "safe"},
        ],
        "C:", "scan", {},
    )
    assert [r["tier"] for r in plan["recommendations"]] == ["review", "quick_win"]
    assert plan["estimatedSafeSavingsBytes"] == 7
    advice = ai_advisor.advise_storage_item({"path": os.path.abspath(os.sep)}, {})
    assert advice["verdict"] != "safe"


@pytest.mark.parametrize("text", ["[1, 2]", "no json here", '"text"'])
def test_unusable_model_answers_give_a_readable_error(text):
    with pytest.raises(RuntimeError, match="could not read"):
        ai_advisor._extract_json(text)


def test_scheduled_task_details_are_read_in_any_language(monkeypatch):
    monkeypatch.setattr(scheduler, "os", SimpleNamespace(name="nt"))

    def fake(cmd, **_kwargs):
        assert "/NH" in cmd
        return SimpleNamespace(returncode=0, stdout='"\\DriveSweep","27.12.2026 10:00:00","Bereit"\n', stderr="")

    monkeypatch.setattr(scheduler, "run_hidden", fake)
    assert scheduler.query_scheduled_task()["next_run"] == "27.12.2026 10:00:00"


@pytest.mark.parametrize(
    "path, is_dir, level",
    [
        ("D:/Photos/holiday.mp4", False, "caution"),
        ("D:/Work/report.pdf", False, "caution"),
        ("D:/Temp/thesis.docx", False, "caution"),
        ("D:/Photos", True, "caution"),
        ("D:/Work/unknown.dat", False, "caution"),
        ("D:/Work/debug.log", False, "safe"),
        ("D:/App/GPUCache", True, "safe"),
        ("D:/App/GPUCache/data_1", False, "safe"),
        ("D:/web/node_modules/lib/index.js", False, "safe"),
    ],
)
def test_only_recognised_items_are_called_safe(path, is_dir, level):
    from app.safety import classify_path_risk

    assert classify_path_risk(path, is_dir=is_dir, age_days=90)["risk_level"] == level


def test_ai_prompts_hide_the_windows_account_name(monkeypatch):
    import json

    from app import ai_advisor

    home = "C:\\Users\\Alex"
    monkeypatch.setattr(ai_advisor.os.path, "expanduser", lambda _p: home)
    sent = []

    def fake_post(_opener, req, timeout):
        prompt = json.loads(req.data)["messages"][0]["content"]
        sent.append(prompt)
        path = "%USERPROFILE%\\\\cache"
        answer = '{"summary": "ok", "recommendations": [{"path": "' + path + '", "tier": "quick_win", "reason": "x"}]}'
        return {"message": {"content": answer}}

    monkeypatch.setattr(ai_advisor, "_post_json", fake_post)
    settings = {"ai_advisor_enabled": True, "ai_provider": "ollama"}
    item = {"path": home + "\\cache", "name": "cache", "kind": "dir", "sizeBytes": 10}
    plan = ai_advisor.generate_batch_cleanup_plan([item], "C:", "scan", settings)
    assert plan["recommendations"][0]["path"] == home + "\\cache"

    ai_advisor.advise_storage_item({"path": home, "name": "Alex", "siblingNames": ["Sam", "Public"]}, settings)
    ai_advisor.advise_storage_item({"path": "C:\\Users\\Alexandra\\x", "name": "x"}, settings)
    assert all("Alex\\" not in p and "Alex\n" not in p and "Sam" not in p for p in sent)
    assert "Alexandra" in sent[2]  # only this account's own folder is replaced


@pytest.mark.skipif(sys.platform != "win32", reason="Windows registry")
def test_startup_list_covers_the_startup_folder_and_toggles_reversibly(tmp_path, monkeypatch):
    import winreg

    from app import memory_tools

    folder = tmp_path / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
    folder.mkdir(parents=True)
    name = "DriveSweep test entry.lnk"
    (folder / name).write_bytes(b"x")
    (folder / "desktop.ini").write_bytes(b"x")
    monkeypatch.setenv("APPDATA", str(tmp_path))

    def state():
        found = [i for i in memory_tools.get_startup_items() if i["scope"] == "folder"]
        assert [i["name"] for i in found] == ["DriveSweep test entry"]
        return found[0]["enabled"]

    try:
        assert state() is True
        assert memory_tools.set_startup_item_enabled(f"folder:{name}", False)["ok"]
        assert state() is False
        assert memory_tools.set_startup_item_enabled(f"folder:{name}", True)["ok"]
        assert state() is True
        assert (folder / name).exists()
        assert not memory_tools.set_startup_item_enabled("folder:not there.lnk", False)["ok"]
    finally:
        approved = f"{memory_tools._APPROVED}\\StartupFolder"
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, approved, 0, winreg.KEY_SET_VALUE) as key:
            try:
                winreg.DeleteValue(key, name)
            except OSError:
                pass
