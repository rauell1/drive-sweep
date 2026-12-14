"""Tests for v2 backend features: StorageNode tree, Dev Projects, Fuzzy Duplicates, Snapshots, and opt-in AI settings."""

from __future__ import annotations

import time
import os
from pathlib import Path

from app.api import DriveSweepAPI


def _wait_scan(api: DriveSweepAPI) -> dict:
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        st = api.get_scan_status()
        if st.get("status") != "scanning":
            return st
        time.sleep(0.02)
    return api.get_scan_status()


def test_storage_tree_dev_projects_fuzzy_dups_and_snapshots(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path / "appdata"))

    root = tmp_path / "workspace"
    # Node project with node_modules cache
    proj = root / "web-app"
    (proj / "node_modules" / "pkg").mkdir(parents=True)
    (proj / "package.json").write_text('{"name":"web-app"}', encoding="utf-8")
    (proj / "node_modules" / "pkg" / "bundle.js").write_bytes(b"A" * 200_000)

    # Fuzzy duplicate installers
    dl = root / "installers"
    dl.mkdir(parents=True)
    (dl / "MyApp_v1.0.exe").write_bytes(b"B" * (1_100_000))
    (dl / "MyApp_v2.0.exe").write_bytes(b"C" * (1_200_000))

    api = DriveSweepAPI()
    api.start_drive_scan(str(root), force=True)
    assert _wait_scan(api)["status"] == "done"

    # 1. Storage tree for SquarifiedTreemap / Sunburst
    tree_res = api.get_storage_tree()
    assert "tree" in tree_res
    tree = tree_res["tree"]
    assert tree["kind"] == "dir"
    assert tree["size"] >= 2_500_000
    assert any(c["name"] == "web-app" for c in tree["children"])

    # 2. Dev Projects detection
    projects = api.get_dev_projects()
    assert len(projects) == 1
    assert projects[0]["name"] == "web-app"
    assert projects[0]["ecosystem"] == "node"
    assert projects[0]["cacheBytes"] >= 200_000
    assert projects[0]["caches"][0]["name"] == "node_modules"

    # 3. Fuzzy duplicate detection
    fuzzy = api.get_fuzzy_duplicates(min_size_mb=1.0)
    assert len(fuzzy) == 1
    assert len(fuzzy[0]["items"]) == 2
    assert fuzzy[0]["reclaimableBytes"] >= 1_100_000

    # 4. Snapshots persistence & deletion
    saved = api.save_snapshot("Baseline")
    assert saved["ok"] is True
    snap_id = saved["snapshot"]["id"]
    assert len(api.get_snapshots()) == 1
    assert isinstance(saved["snapshot"]["topNodes"], dict)
    assert len(saved["snapshot"]["topNodes"]) >= 2

    deleted = api.delete_snapshot(snap_id)
    assert deleted["ok"] is True
    assert len(api.get_snapshots()) == 0


def test_ai_advisor_is_opt_in_by_default(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path / "appdata"))
    api = DriveSweepAPI()
    info = api.get_app_info()
    assert info["ai_advisor_enabled"] is False
    assert info["ai_api_key_set"] is False

    # Calling advisor while disabled returns a clear error and never hits the network
    res = api.ai_advise_item({"path": "C:\\Temp\\foo.log", "name": "foo.log", "sizeBytes": 1024})
    assert res["ok"] is False
    assert "off" in res["error"].lower()

    # Saving AI settings updates state cleanly
    saved = api.set_ai_settings(True, "ollama", "", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", "http://localhost:11434", "llama3.2")
    assert saved["ok"] is True
    assert saved["ai_advisor_enabled"] is True
    assert saved["ai_provider"] == "ollama"


def test_fuzzy_duplicates_need_matching_size_unless_versions():
    from app.scanner import group_fuzzy_duplicates

    mb = 1024 * 1024
    old, new = 1_600_000_000.0, 1_700_000_000.0
    # Use this account's own folders: other accounts' profiles are protected and left out.
    home = os.path.expanduser("~")
    dl = os.path.join(home, "Downloads")
    code = os.path.join(home, "code")
    groups = group_fuzzy_duplicates(
        [
            # Same name, different size: different files, never grouped.
            (os.path.join(home, "AppA", "resources"), "app.asar", 5 * mb, old),
            (os.path.join(home, "AppB", "resources"), "app.asar", 7 * mb, new),
            # Browser copy with the same size: grouped, the original is kept.
            (dl, "setup.exe", 3 * mb, old),
            (dl, "setup (1).exe", 3 * mb, new),
            # Two versions of one installer: grouped, the newest is kept.
            (dl, "Tool_v1.0.exe", 4 * mb, old),
            (dl, "Tool_v2.0.exe", 6 * mb, new),
            # Files inside rebuildable caches are left alone.
            (os.path.join(code, "web", "node_modules", "x"), "bundle.js", 2 * mb, old),
            (os.path.join(code, "api", "node_modules", "x"), "bundle.js", 2 * mb, new),
        ]
    )
    by_label = {g["baseLabel"]: g for g in groups}
    assert set(by_label) == {"setup", "tool"}
    setup = by_label["setup"]
    assert [i["name"] for i in setup["items"] if i["keepRecommended"]] == ["setup.exe"]
    assert setup["reclaimableBytes"] == 3 * mb
    tool = by_label["tool"]
    assert [i["name"] for i in tool["items"] if i["keepRecommended"]] == ["Tool_v2.0.exe"]


def test_explorer_items_cover_the_whole_scan(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("DRIVESWEEP_DATA_DIR", str(tmp_path / "appdata"))
    root = tmp_path / "drive"
    deep = root / "a" / "b" / "c" / "d" / "e" / "f"
    deep.mkdir(parents=True)
    (deep / "huge_video.mp4").write_bytes(b"V" * 3_000_000)
    for i in range(120):  # crowd the top level so the map's 80-item cut leaves the deep file out
        (root / f"small{i}.txt").write_bytes(b"s" * (5000 + i))
    cache = root / "proj" / "node_modules" / "dep" / "node_modules"
    cache.mkdir(parents=True)
    (cache / "x.js").write_bytes(b"j" * 10_000)

    api = DriveSweepAPI()
    api.start_drive_scan(str(root), force=True)
    assert _wait_scan(api)["status"] == "done"
    items = api.get_explorer_items(file_limit=50)
    assert items["files"][0]["name"] == "huge_video.mp4"
    assert items["files"][0]["category"] == "media"
    assert len(items["files"]) == 50
    # Only the outer node_modules is listed, not the one nested inside it.
    assert [d["name"] for d in items["bloatDirs"]] == ["node_modules"]
    assert items["bloatDirs"][0]["path"].endswith(os.path.join("proj", "node_modules"))


def test_ai_key_is_sealed_on_disk_and_plain_keys_still_load(tmp_path, monkeypatch):
    import json

    from app import storage

    monkeypatch.setattr(storage, "get_app_data_dir", lambda: tmp_path)
    # A plain key from an older version still loads.
    (tmp_path / "settings.json").write_text(json.dumps({"ai_api_key": "AIza-old"}), encoding="utf-8")
    assert storage.load_settings()["ai_api_key"] == "AIza-old"

    # Saving seals it with DPAPI when available; reading gives the key back either way.
    monkeypatch.setattr(storage, "_dpapi", lambda data, protect: data[::-1])
    storage.set_ai_settings(True, "nvidia", "nvapi-new")
    on_disk = json.loads((tmp_path / "settings.json").read_text(encoding="utf-8"))["ai_api_key"]
    assert on_disk.startswith("dpapi:") and "nvapi-new" not in on_disk
    assert storage.load_settings()["ai_api_key"] == "nvapi-new"

    # A key sealed for another Windows user cannot be opened and reads as not set.
    monkeypatch.setattr(storage, "_dpapi", lambda data, protect: None)
    assert storage.load_settings()["ai_api_key"] == ""


def test_nvidia_nim_reasoning_think_strip_and_json_extract():
    from app.ai_advisor import _extract_json, _strip_thinking

    raw = '<think>Considering whether C:\\Temp\\foo.log is safe to delete...</think>\n```json\n{"verdict": "safe", "title": "Temp Log"}\n```'
    assert _strip_thinking(raw).startswith("```json")
    parsed = _extract_json(raw)
    assert parsed["verdict"] == "safe"
    assert parsed["title"] == "Temp Log"


def test_real_dpapi_round_trip_on_windows():
    import pytest

    from app import storage

    if os.name != "nt":
        pytest.skip("DPAPI is Windows only")
    sealed = storage._protect_secret("AIza-test")
    assert sealed.startswith("dpapi:")
    assert storage._unprotect_secret(sealed) == "AIza-test"
