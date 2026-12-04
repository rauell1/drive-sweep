"""Windows RAM & Performance Optimizer: live memory telemetry, safe working-set trim, standby purge, and startup manager."""

from __future__ import annotations

import ctypes
import os
import struct
from collections import defaultdict
from ctypes import wintypes

import psutil

from app.safety import format_bytes, is_admin

if os.name == "nt":
    import winreg
else:  # pragma: no cover
    winreg = None

_CRITICAL_TRIM_SKIP = {
    "system",
    "system idle process",
    "registry",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "lsm.exe",
    "winlogon.exe",
    "dwm.exe",
    "fontdrvhost.exe",
    "memory compression",
    "svchost.exe",
    "drivesweep.exe",
}

_CRITICAL_CLOSE_SKIP = _CRITICAL_TRIM_SKIP | {
    "explorer.exe",
    "sihost.exe",
    "taskhostw.exe",
    "ctfmon.exe",
    "searchindexer.exe",
    "msmpeng.exe",
    "securityhealthservice.exe",
    "shellexperiencehost.exe",
    "startmenuexperiencehost.exe",
    "runtimebroker.exe",
    "conhost.exe",
    "python.exe",
    "pythonw.exe",
}

_FRIENDLY_APP_NAMES = {
    "chrome.exe": "Google Chrome",
    "msedge.exe": "Microsoft Edge",
    "brave.exe": "Brave Browser",
    "firefox.exe": "Mozilla Firefox",
    "opera.exe": "Opera Browser",
    "vivaldi.exe": "Vivaldi Browser",
    "code.exe": "Visual Studio Code",
    "docker desktop.exe": "Docker Desktop",
    "com.docker.backend.exe": "Docker Backend",
    "vmmem": "WSL / Virtual Machine (vmmem)",
    "vmmemwsl": "WSL2 Memory (vmmemWSL)",
    "discord.exe": "Discord",
    "slack.exe": "Slack",
    "spotify.exe": "Spotify",
    "ms-teams.exe": "Microsoft Teams",
    "teams.exe": "Microsoft Teams",
    "steam.exe": "Steam",
    "steamwebhelper.exe": "Steam WebHelper",
    "antigravity.exe": "Antigravity",
    "notion.exe": "Notion",
    "onedrive.exe": "Microsoft OneDrive",
}


def _display_app_name(proc_name: str) -> str:
    low = proc_name.lower()
    if low in _FRIENDLY_APP_NAMES:
        return _FRIENDLY_APP_NAMES[low]
    base = proc_name[:-4] if low.endswith(".exe") else proc_name
    return base


def get_memory_status() -> dict:
    """Return physical RAM, pagefile/swap stats, and top RAM-consuming app groups."""
    vm = psutil.virtual_memory()
    sm = psutil.swap_memory()
    my_pid = os.getpid()

    groups: dict[str, dict] = defaultdict(
        lambda: {"name": "", "display_name": "", "process_count": 0, "rss_bytes": 0, "pids": []}
    )
    for proc in psutil.process_iter(["pid", "name", "memory_info"]):
        try:
            info = proc.info
            pid = int(info.get("pid") or 0)
            name = str(info.get("name") or "").strip()
            mem = info.get("memory_info")
            if not name or mem is None:
                continue
            rss = int(getattr(mem, "rss", 0) or 0)
            key = name.lower()
            g = groups[key]
            if not g["name"]:
                g["name"] = name
                g["display_name"] = _display_app_name(name)
            g["process_count"] += 1
            g["rss_bytes"] += rss
            g["pids"].append(pid)
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    top_apps = []
    username = _current_username()
    for key, g in sorted(groups.items(), key=lambda kv: kv[1]["rss_bytes"], reverse=True)[:25]:
        # Offer Close only for apps running under this user's own account, never services or SYSTEM.
        owned = False
        if key not in _CRITICAL_CLOSE_SKIP and my_pid not in g["pids"]:
            for pid in g["pids"][:5]:
                try:
                    if _owned_by(psutil.Process(pid), username):
                        owned = True
                        break
                except (psutil.Error, OSError):
                    continue
        can_close = owned
        top_apps.append(
            {
                "name": g["name"],
                "display_name": g["display_name"],
                "process_count": g["process_count"],
                "rss_bytes": g["rss_bytes"],
                "rss_human": format_bytes(g["rss_bytes"]),
                "can_close": can_close,
            }
        )

    total_b = int(vm.total)
    avail_b = int(vm.available)
    used_b = max(0, total_b - avail_b)
    return {
        "total_bytes": total_b,
        "available_bytes": avail_b,
        "used_bytes": used_b,
        "used_pct": round(float(vm.percent), 1),
        "total_human": format_bytes(total_b),
        "available_human": format_bytes(avail_b),
        "used_human": format_bytes(used_b),
        "swap_total_bytes": int(sm.total),
        "swap_used_bytes": int(sm.used),
        "swap_pct": round(float(sm.percent), 1),
        "swap_total_human": format_bytes(int(sm.total)),
        "swap_used_human": format_bytes(int(sm.used)),
        "is_admin": is_admin(),
        "top_apps": top_apps,
    }


def _enable_privilege(priv_name: str) -> bool:
    """Enable a Windows token privilege (used for Standby List purge when elevated)."""
    if os.name != "nt":
        return False
    try:
        advapi32 = ctypes.windll.advapi32
        kernel32 = ctypes.windll.kernel32
        TOKEN_ADJUST_PRIVILEGES = 0x0020
        TOKEN_QUERY = 0x0008
        SE_PRIVILEGE_ENABLED = 0x00000002

        class LUID(ctypes.Structure):
            _fields_ = [("LowPart", wintypes.DWORD), ("HighPart", wintypes.LONG)]

        class LUID_AND_ATTRIBUTES(ctypes.Structure):
            _fields_ = [("Luid", LUID), ("Attributes", wintypes.DWORD)]

        class TOKEN_PRIVILEGES(ctypes.Structure):
            _fields_ = [("PrivilegeCount", wintypes.DWORD), ("Privileges", LUID_AND_ATTRIBUTES * 1)]

        token = wintypes.HANDLE()
        if not advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, ctypes.byref(token)):
            return False
        try:
            luid = LUID()
            if not advapi32.LookupPrivilegeValueW(None, priv_name, ctypes.byref(luid)):
                return False
            tp = TOKEN_PRIVILEGES(1, (LUID_AND_ATTRIBUTES(luid, SE_PRIVILEGE_ENABLED),))
            return bool(advapi32.AdjustTokenPrivileges(token, False, ctypes.byref(tp), ctypes.sizeof(tp), None, None))
        finally:
            kernel32.CloseHandle(token)
    except Exception:
        return False


def _purge_standby_list() -> bool:
    """Flush Windows Standby List via NtSetSystemInformation (requires Admin)."""
    if os.name != "nt" or not is_admin():
        return False
    try:
        _enable_privilege("SeProfileSingleProcessPrivilege")
        ntdll = ctypes.windll.ntdll
        SystemMemoryListInformation = 80
        MemoryPurgeStandbyList = ctypes.c_int(4)
        status = ntdll.NtSetSystemInformation(
            SystemMemoryListInformation,
            ctypes.byref(MemoryPurgeStandbyList),
            ctypes.sizeof(MemoryPurgeStandbyList),
        )
        return status == 0
    except Exception:
        return False


def trim_ram(purge_standby: bool = True) -> dict:
    """Safely trim working sets of non-critical processes and optionally purge Standby List."""
    before = psutil.virtual_memory()
    before_avail = int(before.available)
    before_used = max(0, int(before.total) - before_avail)
    my_pid = os.getpid()

    if os.name != "nt":
        return {
            "ok": True,
            "trimmed_count": 0,
            "standby_purged": False,
            "before_used_human": format_bytes(before_used),
            "after_used_human": format_bytes(before_used),
            "freed_bytes": 0,
            "freed_human": "0 B",
            "message": "Working-set trim is Windows-only.",
        }

    kernel32 = ctypes.windll.kernel32
    psapi = ctypes.windll.psapi
    PROCESS_SET_QUOTA = 0x0100
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    trimmed_count = 0

    for proc in psutil.process_iter(["pid", "name"]):
        try:
            pid = int(proc.info.get("pid") or 0)
            name = str(proc.info.get("name") or "").lower()
            if pid <= 4 or pid == my_pid or name in _CRITICAL_TRIM_SKIP:
                continue
            handle = kernel32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not handle:
                continue
            try:
                if psapi.EmptyWorkingSet(handle):
                    trimmed_count += 1
            finally:
                kernel32.CloseHandle(handle)
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    standby_purged = bool(purge_standby and _purge_standby_list())

    after = psutil.virtual_memory()
    after_avail = int(after.available)
    after_used = max(0, int(after.total) - after_avail)
    freed = max(0, after_avail - before_avail)
    return {
        "ok": True,
        "trimmed_count": trimmed_count,
        "standby_purged": standby_purged,
        "before_used_bytes": before_used,
        "after_used_bytes": after_used,
        "before_used_human": format_bytes(before_used),
        "after_used_human": format_bytes(after_used),
        "freed_bytes": freed,
        "freed_human": format_bytes(freed),
        "used_pct": round(float(after.percent), 1),
    }


def _current_username() -> str:
    try:
        return str(psutil.Process().username() or "").lower()
    except (psutil.Error, OSError):
        return ""


def _owned_by(proc: psutil.Process, username: str) -> bool:
    """True when the process runs under this user's account (not SYSTEM, a service or someone else)."""
    if not username:
        return False
    try:
        return str(proc.username() or "").lower() == username
    except (psutil.Error, OSError):
        return False


def _post_close_to_windows(pids: set[int]) -> int:
    """Send WM_CLOSE to the top-level windows of these processes, like clicking their X button.

    The app decides what happens next: it can ask to save, minimize to the tray, or exit.
    Returns how many windows were asked to close.
    """
    if os.name != "nt" or not pids:
        return 0
    user32 = ctypes.windll.user32
    wm_close = 0x0010
    asked = 0
    enum_proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def _callback(hwnd, _lparam):
        nonlocal asked
        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and user32.IsWindowVisible(hwnd):
            if user32.PostMessageW(hwnd, wm_close, 0, 0):
                asked += 1
        return True

    user32.EnumWindows(enum_proc(_callback), 0)
    return asked


def close_app_group(process_name: str, confirmed: bool = False, wait_seconds: float = 6.0) -> dict:
    """Ask every window of an app to close, as if the user clicked its X button.

    Only the current user's own processes are touched, never SYSTEM, services or other accounts,
    and nothing is force-killed: an app can ask to save, and anything that stays open is reported.
    The interface must confirm first (confirmed=True).
    """
    target = (process_name or "").strip().lower()
    if not target:
        return {"ok": False, "error": "No process name specified."}
    if target in _CRITICAL_CLOSE_SKIP:
        return {"ok": False, "error": f"{process_name} is a protected system process and cannot be closed."}
    if confirmed is not True:
        return {"ok": False, "error": "Closing an app needs your confirmation first."}
    if os.name != "nt":
        return {"ok": False, "error": "Closing apps is only available on Windows."}

    my_pid = os.getpid()
    username = _current_username()
    rss_by_pid: dict[int, int] = {}
    targets: list[psutil.Process] = []
    skipped_other_owner = 0
    for proc in psutil.process_iter(["pid", "name", "memory_info"]):
        try:
            pid = int(proc.info.get("pid") or 0)
            name = str(proc.info.get("name") or "").lower()
            if pid == my_pid or name != target:
                continue
            if not _owned_by(proc, username):
                skipped_other_owner += 1
                continue
            mem = proc.info.get("memory_info")
            rss_by_pid[pid] = int(getattr(mem, "rss", 0) or 0) if mem is not None else 0
            targets.append(proc)
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    if not targets:
        error = (
            f"{process_name} runs under another account or as a Windows service, so DriveSweep leaves it alone."
            if skipped_other_owner
            else f"{process_name} is not running."
        )
        return {"ok": False, "process_name": process_name, "closed_count": 0, "still_open_count": 0, "error": error}

    asked = _post_close_to_windows({p.pid for p in targets})
    gone, alive = psutil.wait_procs(targets, timeout=max(0.0, float(wait_seconds)))
    freed_est = sum(rss_by_pid.get(p.pid, 0) for p in gone)
    still_open = len(alive)
    result = {
        "ok": not alive,
        "process_name": process_name,
        "windows_asked": asked,
        "closed_count": len(gone),
        "still_open_count": still_open,
        "freed_estimate_bytes": freed_est,
        "freed_estimate_human": format_bytes(freed_est),
        "error": None,
    }
    if alive:
        result["error"] = (
            f"{process_name} did not close all the way. It may be asking you to save, running in the tray, "
            "or have no window to close. Close it yourself if you want it gone."
        )
    return result



_RUN_LOCATIONS = [
    ("hkcu", "Current User", r"Software\Microsoft\Windows\CurrentVersion\Run", r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"),
    ("hklm", "All Users (Admin)", r"Software\Microsoft\Windows\CurrentVersion\Run", r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"),
]


def _read_approved_map(root_hive, approved_subkey: str) -> dict[str, bool]:
    if winreg is None:
        return {}
    out: dict[str, bool] = {}
    try:
        with winreg.OpenKey(root_hive, approved_subkey, 0, winreg.KEY_READ) as key:
            idx = 0
            while True:
                try:
                    name, val, _ = winreg.EnumValue(key, idx)
                    idx += 1
                    if isinstance(val, bytes) and len(val) >= 1:
                        # 0x02 or 0x06 = enabled; 0x03 or 0x07 = disabled
                        out[name.lower()] = (val[0] & 0x01) == 0
                except OSError:
                    break
    except OSError:
        pass
    return out


def get_startup_items() -> list[dict]:
    """List Windows Startup Run entries and whether each is enabled via StartupApproved."""
    if os.name != "nt" or winreg is None:
        return []
    items: list[dict] = []
    for scope, scope_label, run_subkey, approved_subkey in _RUN_LOCATIONS:
        hive = winreg.HKEY_CURRENT_USER if scope == "hkcu" else winreg.HKEY_LOCAL_MACHINE
        approved = _read_approved_map(hive, approved_subkey)
        try:
            with winreg.OpenKey(hive, run_subkey, 0, winreg.KEY_READ) as key:
                idx = 0
                while True:
                    try:
                        name, command, _ = winreg.EnumValue(key, idx)
                        idx += 1
                        enabled = approved.get(name.lower(), True)
                        items.append(
                            {
                                "id": f"{scope}:{name}",
                                "scope": scope,
                                "scope_label": scope_label,
                                "name": name,
                                "command": str(command),
                                "enabled": bool(enabled),
                            }
                        )
                    except OSError:
                        break
        except OSError:
            continue
    items.sort(key=lambda x: (not x["enabled"], x["name"].lower()))
    return items


def set_startup_item_enabled(item_id: str, enabled: bool) -> dict:
    """Enable or disable a Windows Startup Run entry using StartupApproved\\Run."""
    if os.name != "nt" or winreg is None:
        return {"ok": False, "error": "Startup management is Windows-only."}
    if ":" not in (item_id or ""):
        return {"ok": False, "error": "Invalid startup item ID."}
    scope, name = item_id.split(":", 1)
    if scope not in ("hkcu", "hklm") or not name:
        return {"ok": False, "error": "Invalid startup item ID."}
    hive = winreg.HKEY_CURRENT_USER if scope == "hkcu" else winreg.HKEY_LOCAL_MACHINE
    approved_subkey = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
    # Standard 12-byte Windows StartupApproved binary blob
    blob = struct.pack("<II I", 2 if enabled else 3, 0, 0)
    try:
        with winreg.CreateKeyEx(hive, approved_subkey, 0, winreg.KEY_SET_VALUE) as key:
            winreg.SetValueEx(key, name, 0, winreg.REG_BINARY, blob)
        return {"ok": True, "id": item_id, "enabled": bool(enabled)}
    except PermissionError:
        return {"ok": False, "error": "Changing system-wide startup items requires Administrator privileges (use Restart as Admin)."}
    except OSError as exc:
        return {"ok": False, "error": str(exc)}
