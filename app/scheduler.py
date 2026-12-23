"""Optional scheduled low-disk space check and Windows Task Scheduler integration."""

from __future__ import annotations

import csv
import ctypes
import os
import shutil
import string
import sys
from pathlib import Path

from .phrases import phrase
from .proc import run_hidden, sanitized_subprocess_env, system_exe
from .safety import format_bytes
from .storage import clamp_int

TASK_NAME = "DriveSweepLowDiskReminder"
_VALID_FREQUENCIES = ("daily", "weekly", "monthly")


def list_local_drive_usage() -> list[dict]:
    """Return disk capacity and free percentage for fixed local Windows drives."""
    drives: list[dict] = []
    if os.name == "nt":
        letters = []
        for letter in string.ascii_uppercase:
            root = f"{letter}:\\"
            if os.path.exists(root):
                try:
                    dtype = ctypes.windll.kernel32.GetDriveTypeW(root)
                except Exception:
                    dtype = 0
                if dtype == 3:  # DRIVE_FIXED
                    letters.append(root)
    else:
        letters = ["/"]

    for root in letters:
        try:
            usage = shutil.disk_usage(root)
            total = max(1, int(usage.total))
            free = max(0, int(usage.free))
            used = max(0, int(usage.used))
            free_pct = round((free / total) * 100.0, 1)
            used_pct = round((used / total) * 100.0, 1)
            drives.append(
                {
                    "drive": root,
                    "total_bytes": total,
                    "free_bytes": free,
                    "used_bytes": used,
                    "total_human": format_bytes(total),
                    "free_human": format_bytes(free),
                    "free_pct": free_pct,
                    "used_pct": used_pct,
                }
            )
        except OSError:
            continue
    return drives


def evaluate_low_disk_alerts(
    threshold_free_pct: int | float = 15,
    drives: list[dict] | None = None,
) -> dict:
    """Identify local fixed drives whose free space is at or below threshold_free_pct."""
    threshold = clamp_int(threshold_free_pct, 5, 50, 15)
    items = drives if drives is not None else list_local_drive_usage()
    alerts: list[dict] = []
    for item in items:
        total = max(1, int(item.get("total_bytes", 0) or 0))
        free = max(0, int(item.get("free_bytes", 0) or 0))
        free_pct = item.get("free_pct")
        if free_pct is None:
            free_pct = round((free / total) * 100.0, 1)
        if float(free_pct) <= float(threshold):
            alerts.append(
                {
                    "drive": str(item.get("drive", "")),
                    "free_bytes": free,
                    "total_bytes": total,
                    "free_human": item.get("free_human") or format_bytes(free),
                    "total_human": item.get("total_human") or format_bytes(total),
                    "free_pct": float(free_pct),
                    "severity": "critical" if float(free_pct) <= 8.0 else "warning",
                }
            )
    return {
        "threshold_free_pct": threshold,
        "has_alerts": len(alerts) > 0,
        "alerts": alerts,
    }


def _resolve_task_command() -> str:
    """Build the command string invoked by Windows Task Scheduler."""
    if getattr(sys, "frozen", False):
        exe = os.path.abspath(sys.executable)
        return f'"{exe}" --low-disk-check --no-elevate'
    main_py = os.path.abspath(str(Path(__file__).resolve().parent.parent / "main.py"))
    py_exe = os.path.abspath(sys.executable)
    # Prefer pythonw.exe when present so scheduled background checks do not flash a console
    pyw = os.path.join(os.path.dirname(py_exe), "pythonw.exe")
    runner = pyw if os.path.exists(pyw) else py_exe
    return f'"{runner}" "{main_py}" --low-disk-check --no-elevate'


def build_schtasks_create_command(
    task_name: str = TASK_NAME,
    command_str: str | None = None,
    frequency: str = "weekly",
    start_time: str = "10:00",
) -> list[str]:
    """Build argument list for schtasks.exe /Create."""
    freq = str(frequency or "weekly").strip().lower()
    if freq not in _VALID_FREQUENCIES:
        freq = "weekly"
    cmd_target = command_str or _resolve_task_command()
    args = [
        system_exe("schtasks.exe"),
        "/Create",
        "/F",
        "/TN",
        task_name,
        "/TR",
        cmd_target,
        "/SC",
        freq.upper(),
        "/ST",
        start_time,
    ]
    if freq == "weekly":
        args.extend(["/D", "SUN"])
    elif freq == "monthly":
        args.extend(["/D", "1"])
    return args


def query_scheduled_task(task_name: str = TASK_NAME) -> dict:
    """Query whether the DriveSweep Windows scheduled reminder currently exists."""
    if os.name != "nt":
        return {"supported": False, "installed": False, "task_name": task_name}
    try:
        # CSV without a header row has the same column order on every Windows language.
        proc = run_hidden(
            [system_exe("schtasks.exe"), "/Query", "/TN", task_name, "/FO", "CSV", "/NH"], timeout=15
        )
        installed = proc.returncode == 0
        next_run = ""
        if installed:
            row = next((r for r in csv.reader((proc.stdout or "").splitlines()) if len(r) >= 2), [])
            next_run = row[1].strip() if row else ""
            if not any(ch.isdigit() for ch in next_run):  # "N/A" in any language
                next_run = ""
        return {
            "supported": True,
            "installed": installed,
            "task_name": task_name,
            "next_run": next_run,
        }
    except Exception as exc:
        return {
            "supported": False,
            "installed": False,
            "task_name": task_name,
            "error": str(exc),
        }


def _allow_late_and_battery_runs(task_name: str) -> None:
    """Best effort: run a missed check when the PC is next on, and also on battery power.

    schtasks.exe has no switches for this, and its defaults skip both, so on a laptop that is
    asleep or unplugged on Sunday morning the reminder would never appear.
    """
    script = (
        "Set-ScheduledTask -TaskName $env:DS_TASK_NAME -Settings (New-ScheduledTaskSettingsSet "
        "-StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries)"
    )
    try:
        run_hidden(
            [system_exe("powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", script],
            timeout=30,
            env=sanitized_subprocess_env({"DS_TASK_NAME": task_name}),
        )
    except Exception:
        pass


def configure_windows_reminder_task(
    enabled: bool,
    frequency: str = "weekly",
    *,
    task_name: str = TASK_NAME,
) -> dict:
    """Create or delete the DriveSweep low-disk scheduled task in Windows Task Scheduler."""
    if os.name != "nt":
        return {"ok": False, "error": "Scheduled reminders are only supported on Windows."}
    try:
        if enabled:
            cmd = build_schtasks_create_command(task_name=task_name, frequency=frequency)
            proc = run_hidden(cmd, timeout=20)
            if proc.returncode != 0:
                err = (proc.stderr or proc.stdout or f"schtasks exited with code {proc.returncode}").strip()
                return {"ok": False, "error": err, "installed": False}
            _allow_late_and_battery_runs(task_name)
            status = query_scheduled_task(task_name)
            return {"ok": True, "installed": True, **status}

        proc = run_hidden([system_exe("schtasks.exe"), "/Delete", "/F", "/TN", task_name], timeout=20)
        # Deleting a task that is already gone also fails. Ask again rather than reading the
        # error text, which is in the language of Windows.
        if proc.returncode != 0 and query_scheduled_task(task_name).get("installed"):
            err = (proc.stderr or proc.stdout or f"schtasks exited with code {proc.returncode}").strip()
            return {"ok": False, "error": err}
        return {"ok": True, "installed": False, "task_name": task_name, "next_run": ""}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def show_low_disk_notification(alerts: list[dict]) -> dict:
    """Display a non-blocking Windows tray balloon notification when drives run low on free space."""
    if not alerts:
        return {"ok": True, "notified": False, "reason": "No low-disk alerts."}
    drives = ", ".join(
        phrase(
            "{drive} ({free} free, {pct}%)",
            drive=a["drive"].rstrip(chr(92)),
            free=a["free_human"],
            pct=a["free_pct"],
        )
        for a in alerts[:3]
    )
    message = phrase("Low free space on: {drives}. Open DriveSweep to reclaim space.", drives=drives)
    return show_notification(phrase("DriveSweep Low Disk Alert"), message, icon="Warning")


def show_notification(title: str, message: str, icon: str = "Information") -> dict:
    """Display a non-blocking Windows tray balloon notification."""
    if os.name != "nt":
        return {"ok": False, "notified": False, "reason": "Notifications only supported on Windows."}
    if icon not in ("Information", "Warning"):
        icon = "Information"
    # The text travels in environment variables, never inside the script, so no quote
    # character in a translation or drive name can change the command.
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "Add-Type -AssemblyName System.Drawing; "
        "$n = New-Object System.Windows.Forms.NotifyIcon; "
        "$n.Icon = [System.Drawing.SystemIcons]::" + icon + "; "
        "$n.BalloonTipTitle = $env:DS_NOTE_TITLE; "
        "$n.BalloonTipText = $env:DS_NOTE_TEXT; "
        "$n.Visible = $true; "
        "$n.ShowBalloonTip(7000); "
        "Start-Sleep -Milliseconds 7000; "
        "$n.Dispose()"
    )
    try:
        proc = run_hidden(
            [system_exe("powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", ps_script],
            timeout=40,
            env=sanitized_subprocess_env({"DS_NOTE_TITLE": title, "DS_NOTE_TEXT": message}),
        )
        return {"ok": proc.returncode == 0, "notified": proc.returncode == 0, "message": message}
    except Exception as exc:
        return {"ok": False, "notified": False, "error": str(exc), "message": message}
