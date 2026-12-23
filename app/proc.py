"""One safe way to start other programs: absolute paths, clean environment, tolerant decoding."""

from __future__ import annotations

import ctypes
import os
import subprocess
from functools import lru_cache

_CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0
_PYI_ENV_EXACT = {"_MEIPASS2"}


def is_pyinstaller_env_key(key: str) -> bool:
    """Return True for environment markers the PyInstaller onefile bootloader sets."""
    return key.startswith("_PYI_") or key in _PYI_ENV_EXACT


def sanitized_subprocess_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Return a copy of os.environ without PyInstaller onefile bootloader markers.

    PyInstaller 6+ onefile executables fail with 'invalid originating onefile parent
    process (PID not found)' if spawned by a child of an already-exited onefile app
    that inherited _PYI_PARENT_PROCESS_LEVEL / _PYI_* environment variables.
    """
    env = {k: v for k, v in os.environ.items() if not is_pyinstaller_env_key(k)}
    if extra:
        env.update(extra)
    return env


@lru_cache(maxsize=2)
def _windows_dir(system32: bool) -> str:
    """Ask Windows for its folder. Environment variables can be changed by the user, this cannot."""
    buf = ctypes.create_unicode_buffer(1024)
    kernel32 = ctypes.windll.kernel32
    getter = kernel32.GetSystemDirectoryW if system32 else kernel32.GetSystemWindowsDirectoryW
    if not getter(buf, len(buf)):
        return "C:\\Windows\\System32" if system32 else "C:\\Windows"
    return buf.value


def system_exe(name: str) -> str:
    """Return the absolute path of a program that ships with Windows.

    Starting "powershell.exe" by bare name lets a file with that name next to DriveSweep
    (for example in Downloads) run instead, with Administrator rights when elevated.
    """
    if os.name != "nt":
        return name
    lower = name.lower()
    if lower == "explorer.exe":
        return os.path.join(_windows_dir(False), name)
    if lower == "powershell.exe":
        return os.path.join(_windows_dir(True), "WindowsPowerShell", "v1.0", name)
    return os.path.join(_windows_dir(True), name)


def run_hidden(
    cmd: list[str],
    *,
    timeout: float,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess:
    """Run a console program without a window and capture its text output.

    Windows console tools answer in the OEM code page, so a message with an umlaut or accent
    must never raise while it is being decoded.
    """
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="oem" if os.name == "nt" else "utf-8",
        errors="replace",
        stdin=subprocess.DEVNULL,
        timeout=timeout,
        env=sanitized_subprocess_env() if env is None else env,
        creationflags=_CREATE_NO_WINDOW,
    )
