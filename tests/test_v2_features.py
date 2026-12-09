"""Tests for v2 backend features: StorageNode tree, Dev Projects, Fuzzy Duplicates, Snapshots, and opt-in AI settings."""

from __future__ import annotations

import time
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
    saved = api.set_ai_settings(True, "ollama", "", "gemini-2.5-flash", "http://localhost:11434", "llama3.2")
    assert saved["ok"] is True
    assert saved["ai_advisor_enabled"] is True
    assert saved["ai_provider"] == "ollama"
