"""Which OS and backend combinations the project commits to, and what this machine is.

Pure and tiny on purpose: the engine resolver on the start path (engine_component.py) needs these answers, and the
start path must not import the component fetcher (components.py) to get them.
"""

from __future__ import annotations

import platform  # noqa: F401 - kept: tests replace targets.platform's functions

from strata_control import sysinfo


class ComponentError(RuntimeError):
    """A component could not be used. The message names the reason and nothing was changed."""

    def __init__(self, message: str, code: int = 6) -> None:
        super().__init__(message)
        self.code = code


#: The OS × backend families the handoff commits to. A component may only be activated where its
#: family is listed here, so an unqualified combination is refused rather than attempted: the packet
#: is explicit that Windows SYCL and Intel Macs are not supported rather than merely untested.
BACKEND_MATRIX: dict[str, tuple[str, ...]] = {
    "metal": ("macos-arm64",),
    "cuda": ("windows-x86_64", "linux-x86_64", "linux-aarch64"),   # linux-aarch64: the NVIDIA DGX Spark (GB10, sm_121) only
    "hip": ("windows-x86_64", "linux-x86_64"),
    "sycl": ("linux-x86_64",),
    "cpu": ("macos-arm64", "macos-x86_64", "windows-x86_64", "linux-x86_64"),
}

def _sycl_ling_ships() -> bool:
    """THE Intel switch of Ling-3.2-Air (ling32_family.SYCL_ENGINE_SHIPPED).  Off: Intel Arc is a Linux-only family as before.  On: the Windows Ling SYCL engine (Level Zero) is a combination
    the project commits to, so a `sycl` component may be activated on windows-x86_64.  One word flips both (the ship flip)."""
    try:
        from strata_control import ling32_family
        return bool(ling32_family.SYCL_ENGINE_SHIPPED)
    except Exception:                                  # noqa: BLE001 - the matrix must always load
        return False


def sycl_platforms(shipped: bool | None = None) -> tuple[str, ...]:
    """Where a `sycl` component may be activated: Linux, and Windows once the Ling Intel engine ships."""
    return ("linux-x86_64", "windows-x86_64") if (_sycl_ling_ships() if shipped is None else shipped) else ("linux-x86_64",)


BACKEND_MATRIX["sycl"] = sycl_platforms()


#: Device-tree files Linux exposes on Apple Silicon (Asahi Linux and other Apple device-tree kernels).
APPLE_LINUX_FILES = (
    "/proc/device-tree/compatible",
    "/sys/firmware/devicetree/base/compatible",
    "/proc/device-tree/model",
    "/sys/firmware/devicetree/base/model",
)
APPLE_LINUX_MARKERS = ("apple,", "asahi", "apple m")

#: Why setup cannot install an engine on Linux running on Apple Silicon; the host-only web server is the way to run it.
HOST_ONLY_REASON = (
    "Asahi Linux (Linux on Apple Silicon) has no Strata inference engine yet: the Metal engine runs only on macOS, "
    "and the Linux ARM64 engine package is for NVIDIA DGX Spark (GB10). The Strata web host, Server tab and MCP "
    "endpoint can run host-only (see docs/ASAHI_LINUX.md); model loading and inference are disabled."
)


def _read_small_text(path: str, limit: int = 8192) -> str:
    try:
        with open(path, "rb") as handle:
            return handle.read(limit).decode("utf-8", "ignore").replace("\x00", " ")
    except OSError:
        return ""


def apple_silicon_linux(*, system: str | None = None, machine: str | None = None, read=None) -> bool:
    """Whether this is Linux on Apple Silicon (Asahi): Linux + arm64 + an Apple device-tree / CPU marker.

    Pure apart from reading those small files. A generic Linux arm64 machine (DGX Spark) stays a CUDA platform; this
    check only identifies the Apple GPU machines that have no engine backend, so setup can refuse clearly instead of
    trying the NVIDIA Spark package.
    """
    sys_name = sysinfo.system() if system is None else system
    if sys_name != "Linux":
        return False
    arch = (sysinfo.machine() if machine is None else machine).lower()
    if arch not in ("arm64", "aarch64"):
        return False
    reader = read or _read_small_text
    for path in APPLE_LINUX_FILES:
        try:
            text = str(reader(path) or "").lower()
        except Exception:                              # noqa: BLE001 - an absent or unreadable file is simply no marker
            text = ""
        if any(marker in text for marker in APPLE_LINUX_MARKERS):
            return True
    try:
        cpu = str(reader("/proc/cpuinfo") or "")
    except Exception:                                  # noqa: BLE001
        cpu = ""
    return bool(cpu and (("hardware" in cpu.lower() and "apple" in cpu.lower())
                         or ("model" in cpu.lower() and "apple" in cpu.lower())
                         or ("apple m" in cpu.lower())))


def host_only_reason() -> str | None:
    """The plain refusal for setup on Asahi Linux, or None on systems that may have an engine."""
    return HOST_ONLY_REASON if apple_silicon_linux() else None


# `strata launch` sub-actions that only read or manage local launch state. They stay usable on a
# host-only machine; actually starting/planning an engine is refused by host_only_launch_reason().
HOST_ONLY_LAUNCH_SAFE_FLAGS = ("status", "list_presets", "delete_preset", "stop", "show_key")


def host_only_launch_reason(flags: dict | None = None) -> str | None:
    """Refuse an engine launch on Asahi Linux, but allow status/list/stop/key management commands."""
    reason = host_only_reason()
    if not reason:
        return None
    flags = flags or {}
    if any(bool(flags.get(name)) for name in HOST_ONLY_LAUNCH_SAFE_FLAGS):
        return None
    return reason


def host_platform() -> str:
    """This machine as an `os-arch` key, matching `BACKEND_MATRIX`."""
    # sysinfo, not platform: on Windows `platform.system()` and `.machine()` query WMI with no timeout, and a stuck winmgmt
    # froze every command that resolves the engine (#4975)
    system = {"Darwin": "macos", "Linux": "linux", "Windows": "windows"}.get(sysinfo.system())
    if system is None:
        raise ComponentError(f"unsupported operating system: {sysinfo.system()}")
    machine = sysinfo.machine().lower()
    arch = {"arm64": "arm64", "aarch64": "arm64",
            "x86_64": "x86_64", "amd64": "x86_64"}.get(machine, machine)
    if system == "linux" and arch == "arm64":
        return "linux-aarch64"         # Linux names its ARM64 machines as uname does (the Tauri target and the Python build too); a Mac stays macos-arm64
    return f"{system}-{arch}"


def backend_supported(backend: str, target: str | None = None) -> tuple[bool, str]:
    """Whether a backend family is committed to on a platform, with the reason if not."""
    target = target or host_platform()
    if backend not in BACKEND_MATRIX:
        return False, f"unknown backend family {backend!r}"
    platforms = BACKEND_MATRIX[backend]
    if target in platforms:
        return True, ""
    return False, (f"{backend} is not a supported combination on {target}; it is supported on "
                   f"{', '.join(platforms)}. Unsupported combinations are not attempted.")


