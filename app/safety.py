"""Safety guards, Windows long-path helpers, elevation check, and deletion execution."""

from __future__ import annotations

import ctypes
import os
import shutil
import stat
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Callable, Iterable, NamedTuple

from send2trash import send2trash

from .proc import is_pyinstaller_env_key, run_hidden, system_exe

_KNOWN_FOLDER_GUIDS: dict[str, tuple[str, str]] = {
    "downloads": ("{374DE290-123F-4565-9164-39C4925E467B}", "Downloads"),
    "documents": ("{FDD39AD0-238F-46AF-ADB4-6C85480369C7}", "Documents"),
    "desktop": ("{B4BFCC3A-DB2C-424C-B029-7FE99A87C641}", "Desktop"),
    "pictures": ("{33E28130-4E1E-4676-835A-98395C3BC3BB}", "Pictures"),
    "music": ("{4BD8D571-6D19-48D3-BE97-422220080E43}", "Music"),
    "videos": ("{18989B1D-99B5-455B-841C-AB7C74E4DDFC}", "Videos"),
}


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_uint32),
        ("Data2", ctypes.c_uint16),
        ("Data3", ctypes.c_uint16),
        ("Data4", ctypes.c_ubyte * 8),
    ]


@lru_cache(maxsize=16)
def get_known_folder_path(folder_key: str) -> Path:
    """Resolve redirected Windows Known Folders (e.g., D:\\Downloads or OneDrive\\Desktop)."""
    key = folder_key.lower()
    guid_str, default_name = _KNOWN_FOLDER_GUIDS.get(key, ("", folder_key))
    fallback = Path.home() / default_name
    if os.name != "nt" or not guid_str:
        return fallback
    try:
        u = uuid.UUID(guid_str)
        guid = _GUID(u.time_low, u.time_mid, u.time_hi_version, (ctypes.c_ubyte * 8)(*u.bytes[8:]))
        ptr = ctypes.c_wchar_p()
        hr = ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(ptr))
        try:
            if hr == 0 and ptr.value:
                resolved = Path(ptr.value)
                if resolved.exists():
                    return resolved
        finally:
            if ptr.value:
                ctypes.windll.ole32.CoTaskMemFree(ptr)
    except Exception:
        pass
    return fallback


def get_all_personal_roots() -> list[tuple[str, Path]]:
    """Return unique (space_label, path) pairs for all user personal/cloud folders."""
    seen: set[str] = set()
    roots: list[tuple[str, Path]] = []

    def _add(label: str, cand: Path) -> None:
        try:
            if not cand or not cand.exists():
                return
            norm = os.path.normcase(os.path.abspath(str(cand)))
            if norm in seen:
                return
            seen.add(norm)
            roots.append((label, cand))
        except OSError:
            pass

    for key, label in (
        ("downloads", "Downloads"),
        ("desktop", "Desktop"),
        ("documents", "Documents"),
        ("videos", "Videos"),
        ("pictures", "Pictures"),
        ("music", "Music"),
    ):
        _add(label, get_known_folder_path(key))
        _add(label, Path.home() / label)

    for env_key in ("OneDrive", "OneDriveConsumer", "OneDriveCommercial"):
        val = os.environ.get(env_key)
        if val:
            _add("OneDrive", Path(val))
    _add("OneDrive", Path.home() / "OneDrive")
    return roots


def format_bytes(num_bytes: int | float) -> str:
    """Format a byte count into a human-readable string."""
    size = float(max(0, num_bytes))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024.0 or unit == "TB":
            if unit == "B":
                return f"{int(size)} B"
            return f"{size:.2f} {unit}"
        size /= 1024.0
    return f"{size:.2f} TB"


def to_os_path(raw_path: str | Path) -> str:
    """Return an OS-safe path string, applying Windows \\\\?\\ prefix for long paths."""
    p = os.path.abspath(os.path.normpath(str(raw_path)))
    if os.name == "nt" and len(p) >= 240 and not p.startswith("\\\\?\\"):
        if p.startswith("\\\\"):
            return "\\\\?\\UNC\\" + p.lstrip("\\")
        return "\\\\?\\" + p
    return p


def strip_long_prefix(path_str: str) -> str:
    """Remove Windows \\\\?\\ extended prefix for clean display and normpath."""
    if path_str.startswith("\\\\?\\UNC\\"):
        return "\\\\" + path_str[8:]
    if path_str.startswith("\\\\?\\"):
        return path_str[4:]
    return path_str


def _normalize(path: str | Path) -> Path:
    return Path(os.path.abspath(os.path.normpath(strip_long_prefix(str(path)))))


def _is_same_or_child(path: Path, parent: Path) -> bool:
    try:
        path_norm = os.path.normcase(str(path))
        parent_norm = os.path.normcase(str(parent))
        if path_norm == parent_norm:
            return True
        return path_norm.startswith(parent_norm.rstrip("\\/") + os.sep)
    except Exception:
        return False


def is_admin() -> bool:
    """Return True if the current process has Administrator/root privileges."""
    try:
        if os.name == "nt":
            return bool(ctypes.windll.shell32.IsUserAnAdmin())
        return os.geteuid() == 0
    except Exception:
        return False


def relaunch_as_admin() -> dict:
    """Prompt UAC elevation to restart DriveSweep with Administrator rights on Windows."""
    if os.name != "nt":
        return {"ok": False, "error": "Elevation prompt is only implemented for Windows."}
    if is_admin():
        return {"ok": True, "already_admin": True}
    removed: dict[str, str] = {}
    for key in list(os.environ.keys()):
        if is_pyinstaller_env_key(key):
            removed[key] = os.environ.pop(key)
    try:
        if getattr(sys, "frozen", False):
            exe = sys.executable
            params = subprocess.list2cmdline(sys.argv[1:])
        else:
            exe = sys.executable
            params = subprocess.list2cmdline(sys.argv)
        rc = ctypes.windll.shell32.ShellExecuteW(None, "runas", exe, params, None, 1)
        if rc <= 32:
            os.environ.update(removed)
            return {"ok": False, "error": f"Elevation cancelled or failed (code {rc})."}
        return {"ok": True, "launching": True}
    except Exception as exc:
        os.environ.update(removed)
        return {"ok": False, "error": str(exc)}


_IO_REPARSE_TAG_MOUNT_POINT = 0xA0000003
_IO_REPARSE_TAG_SYMLINK = 0xA000000C


@lru_cache(maxsize=256)
def _profile_is_current_user(profile_norm: str, home_norm: str) -> bool:
    """Return True if a profile folder is the current user's home (8.3 short names included)."""
    if profile_norm == home_norm:
        return True
    try:
        return os.path.samefile(profile_norm, home_norm)
    except OSError:
        return False


def _users_root_norm() -> str:
    """Return the normalized parent folder of user profiles (usually C:\\Users), or '' if unknown."""
    home = _normalize(Path.home())
    users = home.parent
    if users == users.parent:
        return ""
    return os.path.normcase(str(users))


def other_user_profile_status(norm_path: str, users: str | None = None, home_norm: str | None = None) -> str:
    """Classify a normcased absolute Windows path against the user profiles folder.

    Returns "root" for the profiles folder itself (C:\\Users), "other" for anything inside a
    profile that is not the current user's (other accounts, Public, Default), or "" otherwise.
    """
    if users is None:
        users = _users_root_norm()
    if not users:
        return ""
    if norm_path == users:
        return "root"
    prefix = users.rstrip("\\/") + os.sep
    if not norm_path.startswith(prefix):
        return ""
    first = norm_path[len(prefix):].split(os.sep, 1)[0]
    if not first:
        return ""
    if home_norm is None:
        home_norm = os.path.normcase(str(_normalize(Path.home())))
    if _profile_is_current_user(prefix + first, home_norm):
        return ""
    return "other"


def _stat_is_link(st: os.stat_result) -> bool:
    if stat.S_ISLNK(st.st_mode):
        return True
    return getattr(st, "st_reparse_tag", 0) in (_IO_REPARSE_TAG_MOUNT_POINT, _IO_REPARSE_TAG_SYMLINK)


def entry_is_link(entry: os.DirEntry) -> bool:
    """Same test as is_link_entry for a scandir entry, using the data Windows already returned.

    DirEntry.is_symlink() alone is False for junctions, so a folder walk that relies on it
    leaves the folder it was asked to look at.
    """
    if entry.is_symlink():
        return True
    if os.name != "nt":
        return False
    try:
        return _stat_is_link(entry.stat(follow_symlinks=False))
    except OSError:
        return False


def is_link_entry(raw_path: str | Path) -> bool:
    """Return True if the entry itself is a symbolic link, junction, or volume mount point.

    Cloud placeholder files (OneDrive) are reparse points too but are not links, so only
    name surrogate tags that redirect to another location are treated as links.
    """
    try:
        st = os.lstat(to_os_path(raw_path))
    except OSError:
        return False
    return _stat_is_link(st)


def find_link_in_path(raw_path: str | Path) -> str | None:
    """Return the first path component (from the drive root down) that is a link, else None."""
    target = _normalize(raw_path)
    parts = target.parts
    if not parts:
        return None
    cur = Path(parts[0])
    for part in parts[1:]:
        cur = cur / part
        if is_link_entry(cur):
            return str(cur)
    return None


def _remove_link_only(target: Path) -> None:
    """Remove a symlink or junction itself without touching the folder it points to."""
    os_target = to_os_path(target)
    try:
        os.unlink(os_target)
    except (IsADirectoryError, PermissionError, OSError):
        os.rmdir(os_target)


def _norm_key(raw_path: str | Path) -> str:
    return os.path.normcase(str(_normalize(raw_path)))


def _is_within(child_norm: str, parent_norm: str) -> bool:
    return child_norm == parent_norm or child_norm.startswith(parent_norm.rstrip("\\/") + os.sep)


def own_file_roots() -> list[str]:
    """Normalized paths DriveSweep itself is running from or keeps its data in.

    The portable exe unpacks its interface into the user's Temp folder (_MEIxxxxx), so
    "clean Temp" would otherwise delete the window the user is looking at.
    """
    from .storage import get_app_data_dir

    roots = [str(getattr(sys, "_MEIPASS", "") or "")]
    if getattr(sys, "frozen", False):
        roots.append(sys.executable)
    try:
        roots.append(str(get_app_data_dir()))
    except OSError:
        pass
    return [_norm_key(root) for root in roots if root]


def _exclusion_conflict(target: Path, exclusion_norms: list[str]) -> str:
    """Return 'excluded' if target is on Always Keep, 'contains' if it holds an Always Keep item."""
    t = _norm_key(target)
    for ex in exclusion_norms:
        if _is_within(t, ex):
            return "excluded"
    for ex in exclusion_norms:
        if _is_within(ex, t):
            return "contains"
    return ""


def recycle_bin_supported(raw_path: str | Path) -> bool:
    """Return False for network and removable drives, where Windows has no Recycle Bin."""
    if os.name != "nt":
        return True
    p = str(_normalize(raw_path))
    if p.startswith("\\\\"):
        return False
    drive = os.path.splitdrive(p)[0]
    if not drive:
        return True
    try:
        dtype = ctypes.windll.kernel32.GetDriveTypeW(drive + "\\")
    except Exception:
        return True
    # DRIVE_FIXED = 3. External USB hard disks also report as fixed and keep a Recycle Bin.
    return dtype == 3


_SECURE_DIR_ACL = ("*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F")


def _lock_down_dir_for_admins(folder: Path) -> bool:
    """Make Administrators the owner and the only writers (with SYSTEM) of folder and its contents."""
    icacls = system_exe("icacls.exe")
    try:
        own = run_hidden([icacls, str(folder), "/setowner", "*S-1-5-32-544", "/T", "/C", "/Q"], timeout=60)
        acl = run_hidden(
            [icacls, str(folder), "/inheritance:r", "/grant:r", *_SECURE_DIR_ACL, "/T", "/C", "/Q"], timeout=60
        )
        return own.returncode == 0 and acl.returncode == 0
    except Exception:
        return False


def secure_work_dir(name: str) -> Path:
    """Return a folder for files that an elevated DriveSweep will run or hand to system tools.

    When running as Administrator on Windows this is %ProgramData%\\DriveSweep\\<name>, owned by
    Administrators and writable only by Administrators and SYSTEM. That stops a standard user
    process from swapping a verified installer or a diskpart script before it is used.
    Otherwise (not elevated, or the lock down failed) it falls back to the per user temp folder.
    """
    safe_name = "".join(ch for ch in str(name) if ch.isalnum() or ch in "-_") or "Work"
    if os.name == "nt" and is_admin():
        root = Path(os.environ.get("ProgramData", "C:\\ProgramData")) / "DriveSweep"
        try:
            root.mkdir(parents=True, exist_ok=True)
            if find_link_in_path(root) is None and _lock_down_dir_for_admins(root):
                target = root / safe_name
                target.mkdir(exist_ok=True)
                if not is_link_entry(target) and _lock_down_dir_for_admins(target):
                    return target
        except OSError:
            pass
    import tempfile

    fallback = Path(tempfile.gettempdir()) / f"DriveSweep-{safe_name}"
    fallback.mkdir(parents=True, exist_ok=True)
    return fallback


def _windows_protected_roots() -> list[Path]:
    system_drive = os.environ.get("SystemDrive", "C:") + "\\"
    windir = Path(os.environ.get("WINDIR", os.path.join(system_drive, "Windows")))
    prog_files = Path(os.environ.get("ProgramFiles", os.path.join(system_drive, "Program Files")))
    prog_files_x86 = Path(
        os.environ.get("ProgramFiles(x86)", os.path.join(system_drive, "Program Files (x86)"))
    )
    program_data = Path(os.environ.get("ProgramData", os.path.join(system_drive, "ProgramData")))
    return [
        windir,
        prog_files,
        prog_files_x86,
        program_data / "Microsoft",
    ]


class _OsRoots(NamedTuple):
    home: Path
    safe_caches: tuple[Path, ...]
    protected: tuple[Path, ...]
    exact: frozenset[str]


def _env_signature() -> tuple[str, ...]:
    """Everything the folder lists below depend on, so they are only rebuilt when it changes."""
    get = os.environ.get
    return (
        str(Path.home()),
        get("SystemDrive", ""),
        get("WINDIR", ""),
        get("ProgramFiles", ""),
        get("ProgramFiles(x86)", ""),
        get("ProgramData", ""),
        get("OneDrive", ""),
        get("OneDriveConsumer", ""),
        get("OneDriveCommercial", ""),
    )


@lru_cache(maxsize=8)
def _os_roots(_signature: tuple[str, ...]) -> _OsRoots:
    windir = Path(os.environ.get("WINDIR", "C:\\Windows"))
    program_data = Path(
        os.environ.get("ProgramData", os.path.join(os.environ.get("SystemDrive", "C:") + "\\", "ProgramData"))
    )
    delivery = Path("ServiceProfiles/NetworkService/AppData/Local/Microsoft/Windows/DeliveryOptimization/Cache")
    wer = program_data / "Microsoft" / "Windows" / "WER"
    home = _normalize(Path.home())
    exact = (
        home,
        home / "AppData",
        home / "AppData" / "Local",
        home / "AppData" / "LocalLow",
        home / "AppData" / "Roaming",
        _normalize(program_data),
    )
    return _OsRoots(
        home=home,
        safe_caches=tuple(
            _normalize(folder)
            for folder in (
                windir / "Temp",
                windir / "SoftwareDistribution" / "Download",
                windir / delivery,
                windir / "Minidump",
                windir / "LiveKernelReports",
                windir / "Logs" / "CBS",
                windir / "Logs" / "DISM",
                wer / "ReportArchive",
                wer / "ReportQueue",
            )
        ),
        protected=tuple(_normalize(root) for root in _windows_protected_roots()),
        exact=frozenset(os.path.normcase(str(folder)) for folder in exact),
    )


def is_os_protected_path(raw_path: str | Path, *, allow_temp_contents: bool = False) -> bool:
    """Return True if deleting this path could damage the OS or drive metadata."""
    p = _normalize(raw_path)

    # Never delete filesystem/drive roots (e.g., C:\, D:\, /)
    if p == p.parent or len(p.parts) <= 1:
        return True

    if os.name == "nt":
        roots = _os_roots(_env_signature())

        # Allow cleaning items *inside* safe Windows cache/temp folders (or the folder when contents_only=True)
        for cache_root in roots.safe_caches:
            if allow_temp_contents and p == cache_root:
                return False
            if _is_same_or_child(p, cache_root) and p != cache_root:
                return False

        # Protected drive-root system entries on any drive
        name_lower = p.name.lower()
        if name_lower in {
            "$recycle.bin",
            "system volume information",
            "pagefile.sys",
            "hiberfil.sys",
            "swapfile.sys",
            "bootmgr",
            "bootnxt",
        }:
            return True

        if len(p.parts) == 2 and name_lower in {"recovery", "boot", "$winreagent"}:
            return True

        for root in roots.protected:
            if _is_same_or_child(p, root):
                return True

        if os.path.normcase(str(p)) in roots.exact:
            return True

        # The user's registry hives sit directly in the profile folder
        if name_lower.startswith("ntuser.") and p.parent == roots.home:
            return True

        # The Users folder itself, plus other accounts, Public and Default profiles
        if other_user_profile_status(os.path.normcase(str(p))):
            return True
    else:
        for root in ("/System", "/usr", "/bin", "/sbin", "/etc", "/lib", "/lib64", "/var", "/boot", "/dev", "/proc", "/sys"):
            if _is_same_or_child(p, Path(root)):
                return True
        if p == _normalize(Path.home()):
            return True

    return False


class ScanGuard:
    """Precomputed fast path-prefix guard used during multithreaded drive scans."""

    __slots__ = (
        "is_nt",
        "protected_prefixes",
        "win_temp_exact",
        "win_temp_prefix",
        "home_exact_set",
        "personal_prefixes",
        "users_root",
        "home_norm",
    )

    def __init__(self) -> None:
        self.is_nt = os.name == "nt"
        home = _normalize(Path.home())
        self.home_norm = os.path.normcase(str(home))
        self.users_root = _users_root_norm() if self.is_nt else ""
        if self.is_nt:
            windir = _normalize(os.environ.get("WINDIR", "C:\\Windows"))
            win_temp = _normalize(windir / "Temp")
            self.win_temp_exact = os.path.normcase(str(win_temp))
            self.win_temp_prefix = self.win_temp_exact.rstrip("\\/") + os.sep
            roots = [_normalize(r) for r in _windows_protected_roots()]
            self.protected_prefixes = tuple(
                os.path.normcase(str(r)).rstrip("\\/") + os.sep for r in roots
            )
            protected_exacts = tuple(os.path.normcase(str(r)) for r in roots)
            home_targets = (
                home,
                home / "AppData",
                home / "AppData" / "Local",
                home / "AppData" / "Roaming",
            )
            program_data = _normalize(
                os.environ.get(
                    "ProgramData",
                    os.path.join(os.environ.get("SystemDrive", "C:") + "\\", "ProgramData"),
                )
            )
            self.home_exact_set = frozenset(
                os.path.normcase(str(h)) for h in home_targets
            ) | frozenset(protected_exacts) | frozenset({os.path.normcase(str(program_data))})
        else:
            self.win_temp_exact = ""
            self.win_temp_prefix = ""
            roots = (
                "/System", "/usr", "/bin", "/sbin", "/etc", "/lib",
                "/lib64", "/var", "/boot", "/dev", "/proc", "/sys",
            )
            self.protected_prefixes = tuple(r.rstrip("/") + "/" for r in roots)
            self.home_exact_set = frozenset({str(home), *roots})

        self.personal_prefixes = _personal_prefixes.__wrapped__((), 0)

    def check_dir(
        self,
        raw_path: str,
        name_lower: str,
        parent_protected: bool = False,
        parent_personal: bool = False,
    ) -> tuple[bool, bool]:
        """Return (is_protected, is_personal) using fast string ops and parent inheritance."""
        norm = os.path.normcase(raw_path)

        # Personal folder check (monotonic downward)
        if parent_personal or name_lower in _PERSONAL_PART_NAMES:
            is_personal = True
        else:
            norm_slash = norm + os.sep
            is_personal = norm_slash.startswith(self.personal_prefixes)

        # OS protected check (inherits unless path is inside Windows\Temp)
        if parent_protected and not (
            self.win_temp_exact
            and (
                norm == self.win_temp_exact
                or self.win_temp_exact.startswith(norm + os.sep)
                or norm.startswith(self.win_temp_prefix)
            )
        ):
            return True, is_personal

        if self.is_nt:
            if norm == self.win_temp_exact or norm in self.home_exact_set:
                return True, is_personal
            if norm.startswith(self.win_temp_prefix):
                return False, is_personal
            if name_lower in {
                "$recycle.bin",
                "system volume information",
                "pagefile.sys",
                "hiberfil.sys",
                "swapfile.sys",
                "bootmgr",
                "bootnxt",
            }:
                return True, is_personal
            # Root-level recovery/boot/$winreagent (e.g., C:\Recovery)
            if len(norm) >= 3 and norm[1:3] == ":\\" and norm.count("\\") == 1:
                if name_lower in {"recovery", "boot", "$winreagent"}:
                    return True, is_personal
            if norm.startswith(self.protected_prefixes):
                return True, is_personal
            if self.users_root and other_user_profile_status(norm, self.users_root, self.home_norm):
                return True, is_personal
            return False, is_personal

        if norm in self.home_exact_set or norm.startswith(self.protected_prefixes):
            return True, is_personal
        return False, is_personal


_PERSONAL_PART_NAMES = frozenset({"downloads", "onedrive", "crossdevice"})
_PERSONAL_HOME_NAMES = (
    "Downloads", "OneDrive", "CrossDevice", "Documents", "Desktop", "Pictures", "Music", "Videos",
)


@lru_cache(maxsize=8)
def _personal_prefixes(_signature: tuple[str, ...], _half_minute: int) -> tuple[str, ...]:
    """Personal folder prefixes. Asking Windows for them costs about 15 disk checks, so they
    are kept for half a minute instead of being looked up again for every scanned item."""
    home = _normalize(Path.home())
    roots = [home / name for name in _PERSONAL_HOME_NAMES]
    if os.name == "nt":
        roots += [_normalize(root) for _label, root in get_all_personal_roots()]
    return tuple({os.path.normcase(str(root)).rstrip("\\/") + os.sep for root in roots})


def is_personal_guarded_path(raw_path: str | Path) -> bool:
    """Return True if path is inside user's personal folders excluded from Smart Scan."""
    p = _normalize(raw_path)
    norm = os.path.normcase(str(p))
    if (norm.rstrip("\\/") + os.sep).startswith(_personal_prefixes(_env_signature(), int(time.monotonic() // 30))):
        return True
    return any(part.lower() in _PERSONAL_PART_NAMES for part in p.parts)


CAUTION_DIR_NAMES = {".git", ".ssh", ".gnupg", ".aws", ".kube"}
CAUTION_EXTENSIONS = {
    ".db",
    ".sqlite",
    ".sqlite3",
    ".pst",
    ".ost",
    ".vhdx",
    ".vhd",
    ".vmdk",
    ".exe",
    ".msi",
    ".dll",
    ".sys",
    ".env",
    ".pem",
    ".key",
}


# "Safe" needs a reason: a file DriveSweep merely knows nothing about is never called safe.
_DISPOSABLE_DIR_NAMES = frozenset({
    "node_modules", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".next", ".nuxt",
    ".svelte-kit", ".angular", ".turbo", ".parcel-cache", ".tox", ".nox", ".dart_tool", "zig-cache",
    "cache", "caches", ".cache", "_cacache", "gpucache", "code cache", "cachestorage", "cacheddata",
    "dawncache", "shadercache", "grshadercache", "dxcache", "glcache", "nv_cache", "d3dscache",
    "npm-cache", "crashdumps", "minidump", "reportarchive", "reportqueue", "temp", "tmp",
})
DISPOSABLE_EXTENSIONS = frozenset({".tmp", ".temp", ".dmp", ".log", ".etl", ".crdownload", ".partial"})
_DISPOSABLE_PATH_PARTS = (
    "\\huggingface\\hub", "\\pip\\cache", "\\uv\\cache", "\\uv\\archive", "\\pnpm\\store",
    "\\.cargo\\registry", "\\.nuget\\packages", "\\steamapps\\downloading", "\\steamapps\\temp",
    "\\softwaredistribution\\download",
)
# Someone's own work can end up in a folder that happens to be called Temp or Cache.
_OWN_WORK_EXTENSIONS = frozenset({
    ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".odp", ".pdf", ".txt", ".md",
    ".rtf", ".csv", ".jpg", ".jpeg", ".png", ".heic", ".raw", ".psd", ".mp4", ".mov", ".mkv", ".avi",
    ".mp3", ".wav", ".flac", ".zip", ".7z", ".rar", ".bak",
})


def _is_disposable(p: Path, *, is_dir: bool) -> bool:
    """True for caches, temporary files and folders a tool rebuilds by itself."""
    parts = [part.lower() for part in p.parts]
    if "node_modules" in parts:
        return True
    ext = "" if is_dir else p.suffix.lower()
    if ext in DISPOSABLE_EXTENSIONS:
        return True
    if ext in _OWN_WORK_EXTENSIONS:
        return False
    if any(part in _DISPOSABLE_DIR_NAMES for part in parts):
        return True
    full = str(p).lower().replace("/", "\\")
    return any(token in full for token in _DISPOSABLE_PATH_PARTS)


def explain_path_human(
    raw_path: str | Path,
    *,
    is_dir: bool = False,
    age_days: int | None = None,
    is_dev_bloat: bool = False,
    base_level: str = "safe",
    base_reason: str = "",
) -> str:
    """Return a concise, plain-English explanation of what a file or folder is and whether removing it is safe."""
    if base_level == "critical":
        return base_reason or "Critical OS or system folder/file. Locked to protect your system."

    p = _normalize(raw_path)
    full_lower = str(p).lower().replace("/", "\\")
    name_lower = p.name.lower()
    ext = "" if is_dir else p.suffix.lower()
    in_downloads = "\\downloads\\" in full_lower or full_lower.endswith("\\downloads")
    parts_lower = [part.lower() for part in p.parts]

    # Virtual disks (never auto-delete; shrink via Windows Tools instead)
    if ext in {".vhdx", ".vhd", ".vmdk", ".vdi"}:
        if "docker" in full_lower or "wsl" in full_lower:
            return "Linux or Docker virtual disk. Do not delete directly; use Windows Tools > Shrink Disk to reclaim unused space."
        return "Virtual machine disk image. Contains a full virtual computer; only delete if you no longer use that VM."

    # Repository / credential guards
    if name_lower in CAUTION_DIR_NAMES or any(part in CAUTION_DIR_NAMES for part in parts_lower):
        if name_lower == ".git" or ".git" in parts_lower:
            return "Git version history folder. Only delete if you do not need local commit history or branches."
        return "Sensitive configuration or credentials folder (.ssh, .aws, etc.). Keep unless you no longer need these keys."

    # Developer dependency & build caches
    if is_dir or is_dev_bloat:
        if name_lower == "node_modules":
            age_note = f" Inactive for {age_days} days." if age_days is not None and age_days >= 30 else ""
            return f"JavaScript packages for a project.{age_note} Safe to delete if inactive; restore anytime with npm or pnpm install."
        if name_lower in {".venv", "venv"}:
            return "Python virtual environment. Safe to delete if inactive; recreate anytime from requirements or pyproject."
        if name_lower in {"__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".nox"}:
            return "Python bytecode or test cache. Safe to delete; Python recreates it automatically."
        if name_lower in {".next", ".nuxt", ".turbo", ".parcel-cache", ".angular", ".svelte-kit"}:
            return "Web framework build cache. Safe to delete; rebuilt automatically on your next build."
        if name_lower in {".gradle", "target"}:
            return "Compiled build cache folder. Safe to delete if inactive; rebuilt on your next project build."
        if is_dev_bloat:
            if age_days is not None and age_days < 30:
                return f"Active project dependency folder (modified {age_days} day(s) ago). Recreated by your package manager if removed."
            return "Project dependency or build cache folder. Safe to delete if inactive; your build tool can reinstall it."

    # Global package & AI model caches
    if "\\huggingface\\hub" in full_lower or full_lower.endswith("\\huggingface\\hub") or "\\huggingface\\" in full_lower:
        return "Downloaded Hugging Face AI models. Safe to delete; models re-download automatically when needed."
    if "\\.ollama\\" in full_lower or "\\ollama\\models" in full_lower:
        return "Downloaded Ollama local AI models. Safe to delete if you no longer run these local models."
    if "\\pip\\cache" in full_lower or "\\uv\\cache" in full_lower or "\\uv\\archive" in full_lower:
        return "Cached Python package downloads. Safe to delete; pip or uv will re-download only when needed."
    if "\\npm-cache" in full_lower or "\\pnpm\\store" in full_lower or "\\yarn\\cache" in full_lower:
        return "Cached JavaScript packages. Safe to delete; your package manager re-fetches packages as needed."
    if "\\.cargo\\registry" in full_lower or "\\.cargo\\git" in full_lower:
        return "Cached Rust crates. Safe to delete; Cargo re-downloads dependencies on your next build."
    if "\\.nuget\\packages" in full_lower:
        return "Cached .NET NuGet packages. Safe to delete; Visual Studio or dotnet restore re-downloads them if needed."

    # GPU & game caches
    if any(tok in full_lower for tok in ("\\nv_cache", "\\dxcache", "\\glcache", "\\d3dscache", "\\shadercache", "\\amd\\dxcache")):
        return "Compiled graphics shader cache. Safe to delete; Windows and games rebuild shaders automatically."
    if "\\steamapps\\downloading" in full_lower or "\\steamapps\\temp" in full_lower:
        return "Incomplete Steam download cache. Safe to delete when Steam is closed."
    if "\\steamapps\\common" in full_lower:
        return "Installed Steam game files. Uninstall via Steam first, or delete if the game was already removed."

    # Windows update & crash logs
    if "\\windows.old" in full_lower or name_lower == "windows.old":
        return "Previous Windows version backup. Safe to remove if your current Windows update is working well."
    if "\\softwaredistribution\\download" in full_lower:
        return "Downloaded Windows Update installers. Safe to delete; Windows re-downloads any pending updates."
    if ext == ".dmp" or any(tok in full_lower for tok in ("\\crashdumps", "\\minidump", "\\reportarchive", "\\reportqueue")):
        return "Diagnostic crash dump or error report. Safe to delete unless troubleshooting a recent crash."

    # Browser & desktop app cache folders
    if is_dir and any(tok in name_lower for tok in ("cache", "gpucache", "code cache", "cachestorage")):
        return "Temporary browser or app cache. Safe to delete; the app regenerates it automatically."

    # File-type friendly hints (especially inside Downloads / user spaces)
    if not is_dir:
        if ext in {".iso", ".img"}:
            if in_downloads:
                return "Downloaded disk image or OS installer. Safe to delete if you no longer need the installer."
            return "Disk image file. Usually an installer or backup; check if you still need it before deleting."
        if ext in {".msi", ".msix", ".msixbundle", ".exe"}:
            if in_downloads:
                return "Downloaded setup installer. Safe to delete if you have already installed this app."
            return "Windows program or installer file. Keep if part of an installed app; delete old downloaded setups."
        if ext in {".zip", ".7z", ".rar", ".tar", ".gz", ".tgz", ".bz2", ".xz"}:
            if in_downloads:
                return "Downloaded archive file. Safe to delete if you have already extracted or moved its contents."
            return "Compressed archive file. Check whether you already extracted or backed up what is inside."
        if ext in {".mp4", ".mkv", ".mov", ".avi", ".webm", ".wmv", ".flv"}:
            return "Video or screen recording file. Review before deleting to make sure you do not want to keep it."
        if ext in {".pst", ".ost"}:
            return "Outlook email archive file. Deleting removes offline cached mail for that profile."
        if ext in {".db", ".sqlite", ".sqlite3", ".mdb"}:
            return "Application database file. Review carefully; deleting may reset local app history or saved data."
        if ext in {".log", ".tmp", ".temp", ".bak", ".old"}:
            return "Temporary, backup, or log file. Safe to remove once related programs are closed."
        if ext in {".pdf", ".docx", ".xlsx", ".pptx", ".doc", ".xls"}:
            return "Personal document or spreadsheet. Keep unless you are sure it is no longer needed."

    if in_downloads:
        return "File or folder inside Downloads. Review first; safe to remove if you already used or saved it elsewhere."

    return base_reason or "Standard file or regenerable folder."


def classify_path_risk(
    raw_path: str | Path,
    *,
    is_dir: bool = False,
    age_days: int | None = None,
    is_dev_bloat: bool = False,
    known_disposable: bool = False,
) -> dict:
    """Classify criticality of a file/folder: 'critical', 'caution', or 'safe'.

    known_disposable is for callers that already recognised the item as a cache or temporary file.
    """
    p = _normalize(raw_path)
    if is_os_protected_path(p):
        return {
            "risk_level": "critical",
            "risk_reason": "Critical OS or system folder/file. Locked to protect your system.",
        }

    name_lower = p.name.lower()
    base_level = "safe"
    base_reason = "Standard file or regenerable folder."

    if is_personal_guarded_path(p):
        base_level = "caution"
        base_reason = "Personal user folder/file (Downloads, OneDrive, Documents, etc.). Confirm before deleting."
    elif name_lower in CAUTION_DIR_NAMES or any(part.lower() in CAUTION_DIR_NAMES for part in p.parts):
        base_level = "caution"
        base_reason = "Contains repository history or credentials (.git, .ssh, etc.)."
    elif not is_dir and (p.suffix.lower() in CAUTION_EXTENSIONS or name_lower.startswith(".env")):
        ext = p.suffix.lower()
        base_level = "caution"
        base_reason = f"Sensitive, executable, database, or virtual disk file ({ext or name_lower})."
    elif is_dev_bloat and age_days is not None and age_days < 30:
        base_level = "caution"
        base_reason = f"Active project dependency folder (modified {age_days} day(s) ago)."
    elif not (is_dev_bloat or known_disposable or _is_disposable(p, is_dir=is_dir)):
        base_level = "caution"
        base_reason = "Not recognised as a cache or temporary item. Check what it is before you delete it."

    return {
        "risk_level": base_level,
        "risk_reason": explain_path_human(
            p,
            is_dir=is_dir,
            age_days=age_days,
            is_dev_bloat=is_dev_bloat,
            base_level=base_level,
            base_reason=base_reason,
        ),
    }


def deduplicate_targets(targets: Iterable[dict]) -> list[dict]:
    """Remove redundant child targets when a parent folder is already selected."""
    normalized: list[tuple[str, dict]] = []
    for item in targets:
        raw_path = item.get("path", "")
        if not raw_path:
            continue
        clean_path = str(_normalize(raw_path))
        norm_key = os.path.normcase(clean_path)
        normalized.append((
            norm_key,
            {"path": clean_path, "contents_only": bool(item.get("contents_only", False))},
        ))

    # Sort shallowest paths first so parents precede children
    normalized.sort(key=lambda pair: (pair[0].count(os.sep), len(pair[0])))

    kept: dict[str, dict] = {}
    for norm_key, payload in normalized:
        current, covered = norm_key, False
        while True:
            if current in kept:
                covered = True
                break
            parent = os.path.dirname(current)
            if parent == current:
                break
            current = parent
        if not covered:
            kept[norm_key] = payload

    return list(kept.values())


def _rmtree(os_target: str) -> None:
    """Delete a folder tree, carrying on past locked files and reporting the first one after.

    shutil.rmtree never follows nested junctions or symlinks; it removes the link itself.
    """
    first_error: list[BaseException] = []

    def _on_error(func, path: str, exc: BaseException) -> None:
        if isinstance(exc, FileNotFoundError):
            return
        try:
            os_path = to_os_path(path)
            os.chmod(os_path, stat.S_IWRITE | stat.S_IREAD | (stat.S_IEXEC if os.path.isdir(os_path) else 0))
            if func in (os.unlink, os.remove, os.rmdir):
                func(os_path)
                return
        except FileNotFoundError:
            return
        except OSError as retry_exc:
            exc = retry_exc
        if not first_error:
            first_error.append(exc)

    if sys.version_info >= (3, 12):
        shutil.rmtree(os_target, onexc=_on_error)
    else:
        shutil.rmtree(os_target, onerror=lambda func, path, info: _on_error(func, path, info[1]))
    if first_error and os.path.lexists(os_target):
        raise first_error[0]


def _permanent_delete_entry(target: Path) -> None:
    os_target = to_os_path(target)
    if os.path.islink(os_target) or os.path.isfile(os_target):
        try:
            os.unlink(os_target)
        except PermissionError:
            os.chmod(os_target, stat.S_IWRITE)
            os.unlink(os_target)
    elif os.path.isdir(os_target):
        _rmtree(os_target)


def _recycle_entry(target: Path) -> None:
    path_str = str(target)
    if os.name == "nt" and len(path_str) >= 255:
        raise OSError(
            "Path exceeds Windows 255-char Recycle Bin limit. Use Permanent Delete for this item."
        )
    send2trash(path_str)


def _recycle_batch(targets: list[Path]) -> None:
    if not targets:
        return
    paths = [str(t) for t in targets]
    if os.name == "nt" and any(len(p) >= 255 for p in paths):
        raise OSError("Batch contains long path (>= 255 chars)")
    send2trash(paths)


def _friendly_delete_error(exc: Exception) -> str:
    msg = str(exc or "").strip()
    lower = msg.lower()
    if "winerror 32" in lower or "used by another process" in lower or "being used" in lower:
        return "In use by another program (skipped safely)"
    if "winerror 161" in lower or "specified path is invalid" in lower:
        return "In use or invalid Windows Shell path (skipped safely)"
    if "winerror 5" in lower or "access is denied" in lower or "permissionerror" in lower:
        return "Locked by Windows or another service (skipped safely)"
    # Strip trailing send2trash path list like ": ['C:\\...']"
    idx = msg.find(": ['")
    if idx != -1:
        return msg[:idx]
    return msg or "Locked or inaccessible"


def get_entry_size(raw_path: str | Path) -> int:
    """Compute byte size of a file or directory safely (supports long Windows paths)."""
    os_p = to_os_path(raw_path)
    if not os.path.lexists(os_p) or is_link_entry(os_p):
        return 0
    if os.path.isfile(os_p):
        try:
            return os.stat(os_p, follow_symlinks=False).st_size
        except OSError:
            return 0

    total = 0
    stack = [os_p]
    while stack:
        current = stack.pop()
        try:
            with os.scandir(current) as it:
                for entry in it:
                    try:
                        if entry_is_link(entry):
                            continue
                        if entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                        elif entry.is_dir(follow_symlinks=False):
                            stack.append(entry.path)
                    except OSError:
                        continue
        except OSError:
            continue
    return total


@dataclass
class DeleteResult:
    mode: str
    freed_bytes: int
    deleted_count: int
    deleted: list[dict]
    failed: list[dict]
    cancelled: bool = False


def delete_targets(
    targets: Iterable[dict],
    mode: str = "recycle",
    progress_cb: Callable[[int, int, str, int], None] | None = None,
    cancel_event: threading.Event | None = None,
    exclusions: Iterable[str] | None = None,
) -> DeleteResult:
    """Delete selected files/directories via Recycle Bin or Permanent Delete.

    Every target is re-checked here, independently of the UI:
    protected OS paths, Always Keep exclusions, and folder links (junctions, symlinks,
    mount points) are enforced so a redirected path can never steer an elevated delete.
    """
    if mode not in ("recycle", "permanent"):
        raise ValueError(f"Invalid delete mode: {mode}")

    exclusion_norms = [_norm_key(ex) for ex in (exclusions or []) if str(ex or "").strip()]
    own_norms = own_file_roots()
    deduped = deduplicate_targets(targets)
    total_items = len(deduped)
    delete_fn = _recycle_entry if mode == "recycle" else _permanent_delete_entry
    deleted: list[dict] = []
    failed: list[dict] = []
    freed_bytes = 0
    cancelled = False

    for idx, item in enumerate(deduped):
        if cancel_event is not None and cancel_event.is_set():
            cancelled = True
            break

        raw_path = item["path"]
        contents_only = item["contents_only"]
        target = _normalize(raw_path)
        os_target = to_os_path(target)
        if progress_cb is not None:
            progress_cb(idx, total_items, str(target), freed_bytes)

        if is_os_protected_path(target, allow_temp_contents=contents_only):
            failed.append({
                "path": str(target),
                "error": "Blocked: protected operating system or root path.",
            })
            continue

        own_conflict = _exclusion_conflict(target, own_norms)
        if own_conflict == "excluded" or (own_conflict and not contents_only):
            failed.append({"path": str(target), "error": "Skipped: DriveSweep is running from this location."})
            continue

        conflict = _exclusion_conflict(target, exclusion_norms)
        if conflict == "excluded":
            failed.append({"path": str(target), "error": "Skipped: this item is on your Always Keep list."})
            continue
        if conflict == "contains" and not contents_only:
            failed.append({
                "path": str(target),
                "error": "Skipped: this folder contains an item on your Always Keep list.",
            })
            continue

        if not os.path.lexists(os_target):
            failed.append({
                "path": str(target),
                "error": "Path no longer exists.",
            })
            continue

        link = find_link_in_path(target)
        if link is not None:
            is_self = os.path.normcase(link) == os.path.normcase(str(target))
            if is_self and not contents_only:
                # Remove only the link; the folder it points to is never touched.
                try:
                    _remove_link_only(target)
                    deleted.append({"path": str(target), "freed_bytes": 0, "partial": False, "link_only": True})
                except Exception as exc:
                    failed.append({"path": str(target), "error": f"Could not remove folder link: {exc}"})
            else:
                failed.append({
                    "path": str(target),
                    "error": (
                        f"Blocked: {link} is a folder link (junction or symbolic link). "
                        "Open the real folder it points to and clean that instead."
                    ),
                })
            if progress_cb is not None:
                progress_cb(idx + 1, total_items, str(target), freed_bytes)
            continue

        if mode == "recycle" and not recycle_bin_supported(target):
            failed.append({
                "path": str(target),
                "error": "This drive has no Recycle Bin (network or removable drive). Use Delete Forever if you are sure.",
            })
            continue

        try:
            if contents_only and os.path.isdir(os_target):
                child_errors: list[str] = []
                reclaimed = 0
                with os.scandir(os_target) as it:
                    children = [Path(strip_long_prefix(e.path)) for e in it]

                total_children = len(children)
                last_prog_ts = time.monotonic()
                safe_batch: list[tuple[Path, int]] = []

                def _flush_individual(chunk: list[tuple[Path, int]]) -> int:
                    chunk_reclaimed = 0
                    for ch, ch_size in chunk:
                        if cancel_event is not None and cancel_event.is_set():
                            break
                        ch_os = to_os_path(ch)
                        if not os.path.lexists(ch_os):
                            # Already removed by partial batch or disappeared mid-scan
                            chunk_reclaimed += ch_size
                            continue
                        try:
                            delete_fn(ch)
                            if os.path.lexists(ch_os):
                                chunk_reclaimed += max(0, ch_size - get_entry_size(ch))
                            else:
                                chunk_reclaimed += ch_size
                        except FileNotFoundError:
                            chunk_reclaimed += ch_size
                        except Exception as exc:
                            # Part of a folder can be gone even when one file in it is locked.
                            chunk_reclaimed += max(0, ch_size - get_entry_size(ch))
                            child_errors.append(f"{ch.name}: {_friendly_delete_error(exc)}")
                    return chunk_reclaimed

                def _flush_batch() -> None:
                    nonlocal reclaimed
                    if not safe_batch:
                        return
                    chunk = list(safe_batch)
                    safe_batch.clear()
                    if mode == "recycle" and len(chunk) > 1:
                        try:
                            _recycle_batch([ch for ch, _sz in chunk])
                            for ch, ch_size in chunk:
                                if os.path.lexists(to_os_path(ch)):
                                    reclaimed += max(0, ch_size - get_entry_size(ch))
                                else:
                                    reclaimed += ch_size
                            return
                        except Exception:
                            pass
                    reclaimed += _flush_individual(chunk)

                for c_idx, child in enumerate(children):
                    if cancel_event is not None and cancel_event.is_set():
                        cancelled = True
                        break
                    if progress_cb is not None and (c_idx % 8 == 0 or (time.monotonic() - last_prog_ts) >= 0.15):
                        last_prog_ts = time.monotonic()
                        progress_cb(
                            idx,
                            total_items,
                            f"{target} ({c_idx + 1}/{total_children}: {child.name})",
                            freed_bytes + reclaimed,
                        )
                    if is_os_protected_path(child, allow_temp_contents=False):
                        child_errors.append(f"Protected child skipped: {child.name}")
                        continue
                    if _exclusion_conflict(child, own_norms):
                        continue
                    if _exclusion_conflict(child, exclusion_norms):
                        child_errors.append(f"Always Keep item skipped: {child.name}")
                        continue
                    try:
                        if is_link_entry(child):
                            _remove_link_only(child)
                            continue
                        child_size = get_entry_size(child)
                        if mode == "recycle" and not os.path.isdir(to_os_path(child)):
                            safe_batch.append((child, child_size))
                            if len(safe_batch) >= 40:
                                _flush_batch()
                        else:
                            reclaimed += _flush_individual([(child, child_size)])
                    except Exception as exc:
                        child_errors.append(f"{child.name}: {_friendly_delete_error(exc)}")

                if not cancelled:
                    _flush_batch()

                freed_bytes += reclaimed
                if reclaimed > 0 or not child_errors:
                    deleted.append({
                        "path": str(target),
                        "freed_bytes": reclaimed,
                        "partial": bool(child_errors) or cancelled,
                    })
                if child_errors:
                    if len(child_errors) <= 2:
                        err_summary = "; ".join(child_errors)
                    else:
                        err_summary = f"{len(child_errors)} locked or in-use items skipped safely ({'; '.join(child_errors[:2])})"
                    failed.append({
                        "path": str(target),
                        "error": err_summary,
                    })
                if cancelled:
                    break
            else:
                before_size = get_entry_size(target)
                partial_error = ""
                try:
                    delete_fn(target)
                except Exception as exc:
                    partial_error = _friendly_delete_error(exc)
                still_there = os.path.lexists(os_target)
                reclaimed = max(0, before_size - (get_entry_size(target) if still_there else 0))
                freed_bytes += reclaimed
                if partial_error or still_there:
                    failed.append({"path": str(target), "error": partial_error or "Locked or inaccessible"})
                if reclaimed > 0 or not (partial_error or still_there):
                    deleted.append({
                        "path": str(target),
                        "freed_bytes": reclaimed,
                        "partial": still_there,
                    })
        except Exception as exc:
            failed.append({
                "path": str(target),
                "error": _friendly_delete_error(exc),
            })

        if progress_cb is not None:
            progress_cb(idx + 1, total_items, str(target), freed_bytes)

    return DeleteResult(
        mode=mode,
        freed_bytes=freed_bytes,
        deleted_count=len(deleted),
        deleted=deleted,
        failed=failed,
        cancelled=cancelled,
    )


def run_docker_builder_prune() -> dict:
    """Run `docker builder prune -f` if Docker CLI and daemon are available."""
    docker_exe = shutil.which("docker")
    if not docker_exe:
        return {"ok": False, "message": "Docker CLI not found on PATH."}
    try:
        # A large build cache takes minutes to delete.
        proc = run_hidden([docker_exe, "builder", "prune", "-f"], timeout=900)
        output = (proc.stdout or proc.stderr or "").strip()
        return {
            "ok": proc.returncode == 0,
            "message": output or ("Docker builder cache pruned." if proc.returncode == 0 else "Docker prune failed."),
        }
    except Exception as exc:
        return {"ok": False, "message": str(exc)}
