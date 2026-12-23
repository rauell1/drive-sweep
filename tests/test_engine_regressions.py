"""Regression tests for the scan index, deletion engine and settings file."""

from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

import pytest

from app import safety, scanner, storage
from app.scanner import DriveScanner


@pytest.fixture(autouse=True)
def _data_dir(tmp_path_factory, monkeypatch):
    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path_factory.mktemp("data")))


def _write(path: Path, size: int = 10) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    return path


def _scan(root: Path, engine: DriveScanner | None = None, **kwargs) -> DriveScanner:
    engine = engine or DriveScanner()
    engine.start_scan(str(root), **kwargs)
    deadline = time.monotonic() + 10
    while engine.get_status()["status"] == "scanning":
        assert time.monotonic() < deadline, "scan did not finish"
        time.sleep(0.01)
    return engine


def test_ordinary_target_and_venv_folders_are_not_rebuildable(tmp_path):
    _write(tmp_path / "shooting" / "target" / "scores.xlsx")
    _write(tmp_path / "rustapp" / "Cargo.toml")
    _write(tmp_path / "rustapp" / "target" / "debug" / "app")
    _write(tmp_path / "py" / ".venv" / "pyvenv.cfg")
    _write(tmp_path / "notes" / "venv" / "diary.txt")
    found = {Path(a["path"]).relative_to(tmp_path).as_posix() for a in _scan(tmp_path).get_dev_artifacts()}
    assert found == {"rustapp/target", "py/.venv"}


def test_nested_caches_are_counted_once_and_packages_are_not_projects(tmp_path):
    web = tmp_path / "web"
    _write(web / "package.json")
    _write(web / "node_modules" / "a" / "package.json", 50)
    _write(web / "node_modules" / "a" / "dist" / "a.js", 50)
    _write(web / "node_modules" / "a" / "node_modules" / "b" / "b.js", 50)
    engine = _scan(tmp_path)
    assert [a["name"] for a in engine.get_dev_artifacts()] == ["node_modules"]
    assert [p["name"] for p in engine.get_dev_projects()] == ["web"]


def test_storage_tree_respects_node_budget_and_keeps_the_largest(tmp_path):
    for i in range(30):
        _write(tmp_path / f"d{i:02}" / "f.bin", 100 + i)
        _write(tmp_path / f"d{i:02}" / "g.bin", 10)
    engine = _scan(tmp_path)
    res = engine.get_storage_tree(max_nodes=40)

    def count(node):
        return 1 + sum(count(c) for c in node.get("children", []))

    assert count(res["tree"]) <= 41
    assert res["tree"]["children"][0]["name"] == "d29"
    assert res["tree"]["children"][0]["children"], "the largest folder is opened first"
    assert res["tree"]["children"][-1]["hasMore"] is True
    assert res["summary"]["totalBytes"] == engine.get_status()["bytes_scanned"]


def test_summary_counts_files_the_map_leaves_out(tmp_path):
    _write(tmp_path / "a" / "b" / "c" / "d" / "e" / "f" / "deep.log", 500)
    res = _scan(tmp_path).get_storage_tree(max_depth=2)
    assert res["summary"]["reclaimableBytes"] == 500


def test_remove_deleted_paths_updates_folders_files_and_contents(tmp_path):
    _write(tmp_path / "a" / "x" / "1.bin", 100)
    _write(tmp_path / "a" / "2.bin", 20)
    _write(tmp_path / "a" / "3.bin", 3)
    _write(tmp_path / "cache" / "deep" / "4.bin", 1000)
    engine = _scan(tmp_path)
    engine.remove_deleted_paths(
        [str(tmp_path / "a" / "x"), str(tmp_path / "a" / "2.bin")], [str(tmp_path / "cache")]
    )
    assert engine.get_status()["bytes_scanned"] == 3
    names = {i["name"]: i["size_bytes"] for i in engine.browse_folder(str(tmp_path))["items"]}
    assert names == {"a": 3, "cache": 0}
    engine.remove_deleted_paths([str(tmp_path)])
    assert engine.get_status()["bytes_scanned"] == 0


def test_a_superseded_scan_cannot_overwrite_the_new_one(tmp_path, monkeypatch):
    slow, fast = tmp_path / "slow", tmp_path / "fast"
    _write(slow / "s.bin", 5)
    _write(fast / "f.bin", 7)
    release = threading.Event()
    original = DriveScanner._rebuild_derived_views

    def rebuild(self, nodes, dev_paths=None):
        if str(slow) in nodes:
            release.wait(5)
        return original(self, nodes, dev_paths)

    monkeypatch.setattr(DriveScanner, "_rebuild_derived_views", rebuild)
    engine = DriveScanner()
    engine.start_scan(str(slow))
    old_thread = engine._thread
    time.sleep(0.05)
    _scan(fast, engine)
    release.set()
    old_thread.join(5)
    status = engine.get_status()
    assert (status["status"], status["root_path"], status["bytes_scanned"]) == ("done", str(fast), 7)


def test_a_failing_worker_does_not_hang_the_scan(tmp_path, monkeypatch):
    _write(tmp_path / "ok" / "a.bin")
    monkeypatch.setattr(
        scanner.ScanGuard, "check_dir", lambda *a, **k: (_ for _ in ()).throw(ValueError("odd name"))
        if a[2] == "ok" else (False, False)
    )
    engine = _scan(tmp_path)
    assert engine.get_status()["status"] == "done"
    assert engine.get_status()["skipped_count"] == 1


def test_finished_scans_are_bounded_by_total_files(monkeypatch):
    monkeypatch.setattr(scanner, "_MAX_CACHED_FILES", 100)
    engine = DriveScanner()
    engine._scan_cache = {"a": {"files_scanned": 60}, "b": {"files_scanned": 30}, "c": {"files_scanned": 50}}
    engine._trim_scan_cache(keep="c")
    assert list(engine._scan_cache) == ["b", "c"]


def test_browse_pages_match_the_sorted_list(tmp_path):
    for i in range(7):
        _write(tmp_path / f"{i}.bin", i + 1)
    engine = _scan(tmp_path)
    page = engine.browse_folder(offset=2, limit=3)
    assert [i["size_bytes"] for i in page["items"]] == [5, 4, 3]
    assert page["total_items"] == 7


def test_temp_cleanup_never_deletes_the_running_app(tmp_path, monkeypatch):
    temp = tmp_path / "Temp"
    own = _write(temp / "_MEI123" / "app" / "ui" / "index.html")
    junk = _write(temp / "junk.tmp")
    monkeypatch.setattr(safety.sys, "_MEIPASS", str(temp / "_MEI123"), raising=False)
    res = safety.delete_targets([{"path": str(temp), "contents_only": True}], mode="permanent")
    assert own.exists() and not junk.exists()
    assert res.failed == []
    res = safety.delete_targets([{"path": str(temp), "contents_only": False}], mode="permanent")
    assert own.exists()
    assert "DriveSweep is running" in res.failed[0]["error"]


def test_permanent_delete_continues_past_a_locked_file(tmp_path, monkeypatch):
    folder = tmp_path / "cache"
    for name in ("a.bin", "locked.bin", "z.bin"):
        _write(folder / name, 100)
    real_unlink = os.unlink

    def unlink(path, *args, **kwargs):
        if str(path).endswith("locked.bin"):
            raise PermissionError(13, "being used by another process")
        return real_unlink(path, *args, **kwargs)

    monkeypatch.setattr(os, "unlink", unlink)
    res = safety.delete_targets([{"path": str(folder)}], mode="permanent")
    assert [p.name for p in folder.iterdir()] == ["locked.bin"]
    assert res.freed_bytes == 200
    assert res.deleted[0]["partial"] is True
    assert "In use" in res.failed[0]["error"]


def test_many_targets_are_deduplicated_quickly(tmp_path):
    targets = [{"path": str(tmp_path / f"d{i}" / "f")} for i in range(20000)] + [{"path": str(tmp_path / "d1")}]
    start = time.monotonic()
    assert len(safety.deduplicate_targets(targets)) == 20000
    assert time.monotonic() - start < 5


def test_damaged_settings_file_keeps_the_always_keep_list(tmp_path):
    storage.add_exclusion(str(tmp_path / "keep"))
    storage._settings_path().write_text("{ broken", encoding="utf-8")
    assert storage.get_exclusions() == [str(tmp_path / "keep")]


def test_settings_changed_from_many_threads_are_all_kept(tmp_path):
    threads = [threading.Thread(target=storage.add_exclusion, args=(str(tmp_path / str(i)),)) for i in range(25)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(storage.get_exclusions()) == 25


def test_ai_key_is_never_written_when_it_cannot_be_sealed(monkeypatch):
    monkeypatch.setattr(storage, "_dpapi", lambda data, protect: None)
    storage.set_ai_settings(True, api_key="nvapi-secret")
    folder = storage.get_app_data_dir()
    assert all("nvapi-secret" not in p.read_text(encoding="utf-8") for p in folder.iterdir())
    assert storage.load_settings()["ai_api_key"] == "nvapi-secret", "still usable until the app closes"
    storage.set_ai_settings(True, api_key="")
    assert storage.load_settings()["ai_api_key"] == ""


def test_history_skips_damaged_lines():
    storage.append_history({"freed_bytes": 5})
    with storage._history_path().open("a", encoding="utf-8") as fh:
        fh.write('[1]\n{"half\n')
    storage.append_history({"freed_bytes": 7})
    assert [e["freed_bytes"] for e in storage.get_history()] == [7, 5]
    assert storage.get_lifetime_stats()["lifetime_freed_bytes"] == 12


def test_custom_preset_ids_are_the_same_on_every_run(tmp_path):
    first = storage.add_custom_preset(str(tmp_path))[0]["id"]
    assert first == storage.stable_id("custom_", os.path.normcase(str(tmp_path)))
    assert json.loads(storage._settings_path().read_text(encoding="utf-8"))["custom_presets"][0]["id"] == first
