"""What is using memory, closing apps safely, and the Windows startup programs list.

DriveSweep shows where memory goes and lets you close apps you are not using. It does not
"boost" or trim memory: Windows manages RAM well by itself, and forcing memory out only makes
apps slower while they load it back.
"""

from __future__ import annotations

import ctypes
import os
import struct
from ctypes import wintypes

import psutil

from app.safety import format_bytes, is_admin

if os.name == "nt":
    import winreg
else:  # pragma: no cover
    winreg = None

_CRITICAL_PROCESSES = {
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

_CRITICAL_CLOSE_SKIP = _CRITICAL_PROCESSES | {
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


# Account names Windows uses for its own services. Their processes are shown as "Windows".
_SERVICE_ACCOUNTS = {"system", "local service", "network service"}
# Measuring private memory reads each process's page list, so it is limited to the biggest
# processes, which hold most of the memory (the rest keep their working set size, which is close
# for small processes). This keeps each refresh light enough to run every few seconds.
_PRIVATE_MEASURE_LIMIT = 60


class _PerformanceInfo(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("CommitTotal", ctypes.c_size_t),
        ("CommitLimit", ctypes.c_size_t),
        ("CommitPeak", ctypes.c_size_t),
        ("PhysicalTotal", ctypes.c_size_t),
        ("PhysicalAvailable", ctypes.c_size_t),
        ("SystemCache", ctypes.c_size_t),
        ("KernelTotal", ctypes.c_size_t),
        ("KernelPaged", ctypes.c_size_t),
        ("KernelNonpaged", ctypes.c_size_t),
        ("PageSize", ctypes.c_size_t),
        ("HandleCount", wintypes.DWORD),
        ("ProcessCount", wintypes.DWORD),
        ("ThreadCount", wintypes.DWORD),
    ]


def _performance_info() -> dict | None:
    """Windows' own memory totals (GetPerformanceInfo), in bytes. None outside Windows."""
    if os.name != "nt":
        return None
    info = _PerformanceInfo()
    info.cb = ctypes.sizeof(_PerformanceInfo)
    try:
        if not ctypes.windll.psapi.GetPerformanceInfo(ctypes.byref(info), info.cb):
            return None
    except (AttributeError, OSError):
        return None
    page = int(info.PageSize) or 4096
    return {
        "commit_total": int(info.CommitTotal) * page,
        "commit_limit": int(info.CommitLimit) * page,
        "physical_total": int(info.PhysicalTotal) * page,
        "physical_available": int(info.PhysicalAvailable) * page,
        "system_cache": int(info.SystemCache) * page,
        "kernel_nonpaged": int(info.KernelNonpaged) * page,
    }


def _memory_verdict(available_pct: float, commit_pct: float | None) -> dict:
    """Plain verdict from what actually predicts slowdowns: little memory left to hand out
    (available) or commitments close to the limit (RAM plus page file)."""
    commit = commit_pct if commit_pct is not None else 0.0
    if available_pct < 5 or commit >= 95:
        return {
            "level": "tight",
            "title": "Memory is running low",
            "advice": "Windows is short of memory and may slow down or close apps. Close an app you are not using from the list below, or restart heavy apps that have been open for a long time.",
        }
    if available_pct < 15 or commit >= 85:
        return {
            "level": "busy",
            "title": "Memory is busy",
            "advice": "There is still room, but heavy apps could make Windows slower. The list below shows which apps hold the most memory.",
        }
    return {
        "level": "ok",
        "title": "Memory is fine",
        "advice": "Windows has plenty of room. Memory shown as cached holds recently used files and is handed back instantly when an app needs it, so you do not need to free it.",
    }


def _process_owner_kind(proc: psutil.Process, username: str) -> str:
    """"mine" for this user's processes, "windows" for system services, "other" for other accounts."""
    try:
        owner = str(proc.username() or "").lower()
    except (psutil.Error, OSError):
        return "windows"
    if not owner:
        return "windows"
    if username and owner == username:
        return "mine"
    if owner.split("\\")[-1] in _SERVICE_ACCOUNTS:
        return "windows"
    return "other"


def get_memory_status(top_n: int = 25) -> dict:
    """What is using memory: an overview of the whole PC and the apps holding the most.

    Each app's figure is the memory it uses on its own (private working set), like the Memory
    column in Task Manager, so memory shared between processes is not counted several times.
    Processes are grouped by program, so a browser with 30 processes appears once.
    """
    vm = psutil.virtual_memory()
    sm = psutil.swap_memory()
    my_pid = os.getpid()
    username = _current_username()

    procs: list[tuple[psutil.Process, str, int]] = []
    for proc in psutil.process_iter(["pid", "name", "memory_info"]):
        try:
            name = str(proc.info.get("name") or "").strip()
            mem = proc.info.get("memory_info")
            if not name or mem is None:
                continue
            procs.append((proc, name, int(getattr(mem, "rss", 0) or 0)))
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue

    # Private memory for the biggest processes; the working set for the rest.
    procs.sort(key=lambda t: t[2], reverse=True)
    measured = 0
    groups: dict[str, dict] = {}
    for proc, name, rss in procs:
        private = rss
        exact = False
        if measured < _PRIVATE_MEASURE_LIMIT:
            measured += 1
            try:
                private = int(proc.memory_full_info().uss)
                exact = True
            except (psutil.Error, OSError, AttributeError):
                private = rss
        key = name.lower()
        g = groups.get(key)
        if g is None:
            g = groups[key] = {
                "name": name,
                "display_name": _display_app_name(name),
                "process_count": 0,
                "private_bytes": 0,
                "working_set_bytes": 0,
                "pids": [],
                "exact": True,
            }
        g["process_count"] += 1
        g["private_bytes"] += private
        g["working_set_bytes"] += rss
        g["pids"].append(proc.pid)
        g["exact"] = g["exact"] and exact

    total_b = int(vm.total)
    perf = _performance_info()
    avail_b = int(perf["physical_available"]) if perf else int(vm.available)
    used_b = max(0, total_b - avail_b)
    cached_b = min(int(perf["system_cache"]), avail_b) if perf else 0
    free_b = max(0, avail_b - cached_b)
    commit_pct = None
    if perf and perf["commit_limit"]:
        commit_pct = round(perf["commit_total"] * 100.0 / perf["commit_limit"], 1)
    available_pct = round(avail_b * 100.0 / total_b, 1) if total_b else 0.0

    top_apps = []
    ranked = sorted(groups.items(), key=lambda kv: kv[1]["private_bytes"], reverse=True)
    for key, g in ranked[: max(1, int(top_n))]:
        kind = "windows" if key in _CRITICAL_CLOSE_SKIP else "other"
        if kind != "windows":
            for pid in g["pids"][:5]:
                try:
                    kind = _process_owner_kind(psutil.Process(pid), username)
                except (psutil.Error, OSError):
                    continue
                if kind == "mine":
                    break
        top_apps.append({
            "name": g["name"],
            "display_name": g["display_name"],
            "process_count": g["process_count"],
            "private_bytes": g["private_bytes"],
            "private_human": format_bytes(g["private_bytes"]),
            "working_set_bytes": g["working_set_bytes"],
            "share_pct": round(g["private_bytes"] * 100.0 / total_b, 1) if total_b else 0.0,
            "exact": g["exact"],
            "kind": kind,
            # Close is offered only for this user's own apps, never Windows or other accounts.
            "can_close": kind == "mine" and key not in _CRITICAL_CLOSE_SKIP and my_pid not in g["pids"],
        })

    verdict = _memory_verdict(available_pct, commit_pct)
    return {
        "total_bytes": total_b,
        "available_bytes": avail_b,
        "used_bytes": used_b,
        "cached_bytes": cached_b,
        "free_bytes": free_b,
        "used_pct": round(used_b * 100.0 / total_b, 1) if total_b else 0.0,
        "available_pct": available_pct,
        "total_human": format_bytes(total_b),
        "available_human": format_bytes(avail_b),
        "used_human": format_bytes(used_b),
        "cached_human": format_bytes(cached_b),
        "free_human": format_bytes(free_b),
        "commit_bytes": perf["commit_total"] if perf else None,
        "commit_limit_bytes": perf["commit_limit"] if perf else None,
        "commit_human": format_bytes(perf["commit_total"]) if perf else "",
        "commit_limit_human": format_bytes(perf["commit_limit"]) if perf else "",
        "commit_pct": commit_pct,
        "swap_total_bytes": int(sm.total),
        "swap_used_bytes": int(sm.used),
        "swap_pct": round(float(sm.percent), 1),
        "swap_total_human": format_bytes(int(sm.total)),
        "swap_used_human": format_bytes(int(sm.used)),
        "verdict": verdict,
        "process_count": len(procs),
        "is_admin": is_admin(),
        "top_apps": top_apps,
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


_APPROVED = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved"
_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"

# Scope names shown in the startup list (translated in the interface).
STARTUP_SCOPE_PHRASES = ("Current User", "All Users (Admin)")
_USER, _EVERYONE = STARTUP_SCOPE_PHRASES

# The same four places Task Manager lists. Each has its own on or off list under StartupApproved.
# id prefix: (hive, label, Run key or None, startup folder or None, StartupApproved subkey)
_STARTUP_SOURCES: dict[str, tuple[str, str, str | None, tuple[str, str] | None, str]] = {
    "hkcu": ("HKEY_CURRENT_USER", _USER, _RUN_KEY, None, "Run"),
    "hklm": ("HKEY_LOCAL_MACHINE", _EVERYONE, _RUN_KEY, None, "Run"),
    "hklm32": (
        "HKEY_LOCAL_MACHINE",
        _EVERYONE,
        r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
        None,
        "Run32",
    ),
    "folder": (
        "HKEY_CURRENT_USER",
        _USER,
        None,
        ("APPDATA", r"Microsoft\Windows\Start Menu\Programs\Startup"),
        "StartupFolder",
    ),
    "allfolder": (
        "HKEY_LOCAL_MACHINE",
        _EVERYONE,
        None,
        ("PROGRAMDATA", r"Microsoft\Windows\Start Menu\Programs\Startup"),
        "StartupFolder",
    ),
}


def _enum_values(hive, subkey: str) -> list[tuple[str, object]]:
    """Every (name, value) under a registry key, or nothing when it does not exist."""
    out: list[tuple[str, object]] = []
    try:
        with winreg.OpenKey(hive, subkey, 0, winreg.KEY_READ) as key:
            while True:
                name, value, _kind = winreg.EnumValue(key, len(out))
                out.append((name, value))
    except OSError:  # also how the registry says there are no more values
        pass
    return out


def _read_approved_map(hive, approved_subkey: str) -> dict[str, bool]:
    # First byte: 0x02 or 0x06 means enabled, 0x03 or 0x07 means disabled.
    return {
        name.lower(): (value[0] & 0x01) == 0
        for name, value in _enum_values(hive, approved_subkey)
        if isinstance(value, bytes) and value
    }


def _startup_folder_entries(location: tuple[str, str]) -> list[tuple[str, object]]:
    base = os.environ.get(location[0])
    if not base:
        return []
    try:
        with os.scandir(os.path.join(base, location[1])) as entries:
            return [(e.name, e.path) for e in entries if e.name.lower() != "desktop.ini" and e.is_file()]
    except OSError:
        return []


def get_startup_items() -> list[dict]:
    """Programs that start with Windows (Run keys and Startup folders), and whether each is on."""
    if os.name != "nt" or winreg is None:
        return []
    items: list[dict] = []
    for scope, (hive_name, label, run_key, folder, approved_name) in _STARTUP_SOURCES.items():
        hive = getattr(winreg, hive_name)
        approved = _read_approved_map(hive, f"{_APPROVED}\\{approved_name}")
        entries = _enum_values(hive, run_key) if run_key else _startup_folder_entries(folder)
        for name, command in entries:
            if not name:
                continue  # a key's unnamed default value is not a startup entry
            items.append(
                {
                    "id": f"{scope}:{name}",
                    "scope": scope,
                    "scope_label": label,
                    "name": name[:-4] if folder and name.lower().endswith(".lnk") else name,
                    "command": str(command),
                    "enabled": approved.get(name.lower(), True),
                }
            )
    items.sort(key=lambda x: (not x["enabled"], x["name"].lower()))
    return items


def set_startup_item_enabled(item_id: str, enabled: bool) -> dict:
    """Turn a startup entry on or off the way Task Manager does. Nothing is ever deleted."""
    if os.name != "nt" or winreg is None:
        return {"ok": False, "error": "Startup management is Windows-only."}
    # Only entries that exist now, so a stray id cannot write a new value to the registry.
    item = next((i for i in get_startup_items() if i["id"] == item_id), None)
    if item is None:
        return {"ok": False, "error": "Invalid startup item ID."}
    scope, name = item_id.split(":", 1)
    hive_name, _label, _run, _folder, approved_name = _STARTUP_SOURCES[scope]
    # Standard 12 byte StartupApproved value.
    blob = struct.pack("<III", 2 if enabled else 3, 0, 0)
    try:
        with winreg.CreateKeyEx(
            getattr(winreg, hive_name), f"{_APPROVED}\\{approved_name}", 0, winreg.KEY_SET_VALUE
        ) as key:
            winreg.SetValueEx(key, name, 0, winreg.REG_BINARY, blob)
        return {"ok": True, "id": item_id, "enabled": bool(enabled)}
    except PermissionError:
        return {"ok": False, "error": "Changing system-wide startup items requires Administrator privileges (use Restart as Admin)."}
    except OSError as exc:
        return {"ok": False, "error": str(exc)}
