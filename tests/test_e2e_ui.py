"""End-to-end backend lifecycle, NTFS hardening, diagnostics logger, and React UI bundle smoke tests."""

from __future__ import annotations

import json
import os
import shutil
import struct
import subprocess
import time
from pathlib import Path

from app.api import DriveSweepAPI
from app.logger import get_log_path, read_recent_logs, setup_logging
from app.ntfs_mft import (
    _parse_single_record,
    decode_data_runs,
    parse_ntfs_boot_sector,
    scan_ntfs_mft_with_reader,
)
from app.safety import ScanGuard
from app.scanner import DEV_BLOAT_NAMES, DirNode

REPO_ROOT = Path(__file__).resolve().parent.parent


def _wait_dup(api: DriveSweepAPI) -> dict:
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        st = api.get_duplicate_status()
        if st.get("status") != "running":
            return st
        time.sleep(0.02)
    return api.get_duplicate_status()


def _wait_scan_api(api: DriveSweepAPI) -> dict:
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        st = api.get_scan_status()
        if st.get("status") != "scanning":
            return st
        time.sleep(0.02)
    return api.get_scan_status()


def _wait_cleanup_api(api: DriveSweepAPI) -> dict:
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        st = api.get_cleanup_status()
        if st.get("status") != "running":
            return st
        time.sleep(0.02)
    return api.get_cleanup_status()


def test_diagnostics_logger_and_api_e2e_workflow(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "appdata"))
    setup_logging()

    workspace = tmp_path / "sample_drive"
    cache_dir = workspace / "CustomScratch"
    cache_dir.mkdir(parents=True)
    (cache_dir / "temp1.tmp").write_bytes(b"T" * 4096)

    dup_a = workspace / "FolderA" / "pack.zip"
    dup_b = workspace / "FolderB" / "pack_copy.zip"
    dup_a.parent.mkdir()
    dup_b.parent.mkdir()
    dup_payload = b"PK\x03\x04" + (b"Z" * 16384)
    dup_a.write_bytes(dup_payload)
    time.sleep(0.03)
    dup_b.write_bytes(dup_payload)

    api = DriveSweepAPI()
    assert api.add_custom_preset(str(cache_dir), name="Scratch Cache")["ok"] is True

    info = api.get_app_info()
    assert any(p["name"] == "Scratch Cache" for p in info["custom_presets"])

    # Scan workspace -> drill treemap -> find duplicates -> remove extra copy permanently
    api.start_drive_scan(str(workspace), force=True)
    assert _wait_scan_api(api)["status"] == "done"

    tm = api.get_treemap_data()
    assert tm["total_bytes"] == 4096 + 2 * len(dup_payload)

    dup_st = api.start_duplicate_scan(min_size_kb=4)
    assert dup_st["status"] in ("running", "done")
    dup_done = _wait_dup(api)
    assert dup_done["status"] == "done"
    groups = dup_done["result"]["groups"]
    assert len(groups) == 1
    extra = [c for c in groups[0]["copies"] if not c["keep_recommended"]][0]

    api.start_cleanup([{"path": extra["path"], "contents_only": False}], "permanent", False)
    cleanup_done = _wait_cleanup_api(api)
    assert cleanup_done["status"] == "completed"
    assert not Path(extra["path"]).exists()
    assert Path([c for c in groups[0]["copies"] if c["keep_recommended"]][0]["path"]).exists()

    # Export report fallback into Documents / temp home
    report_csv = tmp_path / "e2e_report.csv"
    exp = api.scanner.export_scan_report(str(report_csv), fmt="csv")
    assert exp["ok"] and report_csv.exists()

    # UI error telemetry written locally only + Windows Tools inspect signature
    sys_info = api.inspect_system_space(30)
    assert "recycle_bin" in sys_info and "old_installers" in sys_info
    assert api.report_ui_error("Synthetic button click test error", "app.js:123", "Error\n at fn")["ok"] is True
    diag = api.get_diagnostics_info()
    assert diag["log_path"] == str(get_log_path())
    assert "Synthetic button click test error" in read_recent_logs(50)


def test_ntfs_sparse_runs_4k_boot_and_extension_record_skip():
    # Sparse cluster run (off_size=0, cluster_len=2) + normal run (len=3, lcn=+100)
    runs = decode_data_runs(bytes([0x01, 0x02, 0x11, 0x03, 0x64, 0x00]))
    assert runs == [(-1, 2), (100, 3)]

    # MFT extension record has non-zero base_file_record at 0x20 -> cleanly skipped
    rec = bytearray(1024)
    rec[0:4] = b"FILE"
    struct.pack_into("<H", rec, 4, 48)
    struct.pack_into("<H", rec, 6, 3)
    struct.pack_into("<H", rec, 20, 56)
    struct.pack_into("<H", rec, 22, 0x0001)
    struct.pack_into("<Q", rec, 0x20, 0x0001000000000010)  # base record ref != 0
    struct.pack_into("<H", rec, 48, 0x2222)
    struct.pack_into("<H", rec, 510, 0x2222)
    struct.pack_into("<H", rec, 1022, 0x2222)
    assert _parse_single_record(rec, 512) is None

    # 4096-byte boot buffer read cleanly by scan_ntfs_mft_with_reader
    boot = bytearray(512)
    boot[3:11] = b"NTFS    "
    struct.pack_into("<H", boot, 0x0B, 512)
    boot[0x0D] = 8
    struct.pack_into("<Q", boot, 0x30, 50)
    boot[0x40] = 0xF6
    geom = parse_ntfs_boot_sector(bytes(boot))
    assert geom is not None and geom.mft_lcn == 50

    seen_reads: list[tuple[int, int]] = []

    def reader(offset: int, length: int) -> bytes:
        seen_reads.append((offset, length))
        if offset == 0:
            return bytes(boot) + (b"\x00" * max(0, length - 512))
        return b"\x00" * length

    res = scan_ntfs_mft_with_reader(
        "Z:\\",
        reader,
        guard=ScanGuard(),
        dev_bloat_names=DEV_BLOAT_NAMES,
        dir_node_cls=DirNode,
    )
    assert res is None
    assert seen_reads[0] == (0, 4096)


def test_headless_ui_i18n_and_interaction_smoke(tmp_path: Path):
    node_exe = shutil.which("node")
    assert node_exe, "Node.js is required to validate frontend JS & i18n integrity"

    ui_dir = REPO_ROOT / "app" / "ui"
    html = (ui_dir / "index.html").read_text(encoding="utf-8")
    assert '<div id="root"></div>' in html
    assert (ui_dir / "app.js").is_file() and (ui_dir / "app.js").stat().st_size > 10_000
    assert (ui_dir / "styles.css").is_file() and (ui_dir / "styles.css").stat().st_size > 1_000
    assert (ui_dir / "i18n.js").is_file()

    script = (
        "global.window = {}; global.document = { querySelectorAll: () => [] };"
        f"require({json.dumps(str(ui_dir / 'i18n.js'))});"
        "const I = window.DriveSweepI18n;"
        "if (Object.keys(I.STRINGS).length !== 5) process.exit(2);"
        "console.log('UI_HARNESS_OK');"
    )
    proc = subprocess.run([node_exe, "-e", script], capture_output=True, text=True, encoding="utf-8", timeout=15)
    assert proc.returncode == 0, f"Node i18n harness failed:\n{proc.stdout}\n{proc.stderr}"
    assert "UI_HARNESS_OK" in proc.stdout
