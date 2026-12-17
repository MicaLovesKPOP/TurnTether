# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run only a disposable Windows Codex Desktop instance. Never select its desktop."""
import ctypes as C
from ctypes import wintypes as W
from pathlib import Path
import os
import subprocess
import sys
import time
import re
import uuid

kernel = C.WinDLL('kernel32', use_last_error=True)
user = C.WinDLL('user32', use_last_error=True)
H, D, P, S = W.HANDLE, W.DWORD, C.c_void_p, W.LPWSTR


def api(dll, name, result, *args):
    f = getattr(dll, name)
    f.restype, f.argtypes = result, args
    return f


def checked(value):
    if not value:
        raise C.WinError(C.get_last_error())
    return value


class Startup(C.Structure):
    _fields_ = [('size', D), ('reserved', S), ('desktop', S), ('title', S),
                ('display', D * 8), ('show', W.WORD), ('length', W.WORD),
                ('extra', P), ('handles', H * 3)]


class Process(C.Structure):
    _fields_ = [('process', H), ('thread', H), ('pid', D), ('tid', D)]


class Limits(C.Structure):
    _fields_ = [('times', C.c_int64 * 2), ('flags', D),
                ('working_set', C.c_size_t * 2), ('active', D),
                ('affinity', C.c_size_t), ('priority', D), ('scheduling', D),
                ('io', C.c_uint64 * 6), ('memory', C.c_size_t * 4)]


def run():
    root = Path.cwd().resolve()
    app = Path(sys.argv[1]).resolve(strict=True)
    if (app.name.lower() not in ('chatgpt.exe', 'codex.exe')
            or not app.parent.parent.name.lower().startswith('openai.codex_')
            or not root.name.startswith('turntether-')
            or Path(os.environ['CODEX_HOME']).resolve() != root / 'home'
            or Path(os.environ['CODEX_ELECTRON_USER_DATA_PATH']).resolve() != root / 'profile'
            or not os.environ['CODEX_APP_SERVER_WS_URL'].startswith('ws://127.0.0.1:')):
        raise RuntimeError('invalid fixture environment')
    assert re.fullmatch(r"[a-f0-9-]{36}", sys.argv[2])
    profile = root / 'profile'
    profile.mkdir()
    desk = 'TurnTether-' + uuid.uuid4().hex
    create = api(user, 'CreateDesktopW', H, S, S, P, D, D, P)
    desktop = checked(create(desk, None, None, 0, 0x01ff, None))
    job = checked(api(kernel, 'CreateJobObjectW', H, P, S)(None, None))
    close = api(kernel, 'CloseHandle', W.BOOL, H)
    info = Process()
    assigned = False
    try:
        limits = Limits()
        limits.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        checked(api(kernel, 'SetInformationJobObject', W.BOOL, H, D, P, D)(
            job, 9, C.byref(limits), C.sizeof(limits)))
        startup = Startup()
        startup.size = C.sizeof(startup)
        startup.desktop = desk
        cmd = subprocess.list2cmdline([str(app), '--user-data-dir=' + str(profile),
            '--force-renderer-accessibility', '--disable-gpu', '--disable-background-networking', '--no-first-run',
            '--proxy-server=http://127.0.0.1:1', 'codex://threads/' + sys.argv[2]])
        launch = api(kernel, 'CreateProcessW', W.BOOL, S, S, P, P, W.BOOL, D, P, S, P, P)
        checked(launch(str(app), C.create_unicode_buffer(cmd), None, None, False,
                       0x4 | 0x4000, None, str(root), C.byref(startup), C.byref(info)))
        checked(api(kernel, 'AssignProcessToJobObject', W.BOOL, H, H)(job, info.process))
        assigned = True
        if api(kernel, 'ResumeThread', D, H)(info.thread) == 0xffffffff:
            raise C.WinError(C.get_last_error())
        wait = api(kernel, 'WaitForSingleObject', D, H, D)
        # Inspect only the fixture window from the same private desktop.
        ps = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        probe = Process()
        args = subprocess.list2cmdline([str(ps), '-NoProfile', '-NonInteractive',
            '-File', str(Path(__file__).with_name('observe.ps1')), str(info.pid)])
        checked(launch(str(ps), C.create_unicode_buffer(args), None, None, False,
                       0x08000004, None, str(root), C.byref(startup), C.byref(probe)))
        if not api(kernel, 'AssignProcessToJobObject', W.BOOL, H, H)(job, probe.process):
            api(kernel, 'TerminateProcess', W.BOOL, H, D)(probe.process, 1)
            raise RuntimeError('cannot contain observer')
        api(kernel, 'ResumeThread', D, H)(probe.thread)
        close(probe.thread)
        close(probe.process)
        end = time.monotonic() + (235 if os.environ.get("TURNTETHER_PHYSICAL_LAB") == "1" else 82)
        while not (root / 'stop-desktop').exists() and time.monotonic() < end:
            if (root / 'crash-desktop').exists():
                checked(api(kernel, 'TerminateProcess', W.BOOL, H, D)(info.process, 73))
                if wait(info.process, 3000) != 0:
                    raise RuntimeError('test crash failed')
                return 73
            if wait(info.process, 150) != 258:
                raise RuntimeError('test Desktop exited early')
        if (root / 'stop-desktop').exists():
            # Address only windows owned by our still-open process handle on our private desktop.
            callback = C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
            visible = api(user, 'IsWindowVisible', W.BOOL, W.HWND)
            owner = api(user, 'GetWindowThreadProcessId', D, W.HWND, C.POINTER(D))
            post = api(user, 'PostMessageW', W.BOOL, W.HWND, W.UINT, W.WPARAM, W.LPARAM)
            enum = api(user, 'EnumDesktopWindows', W.BOOL, H, callback, W.LPARAM)
            windows = []

            @callback
            def collect(hwnd, unused):
                pid = D()
                if owner(hwnd, C.byref(pid)) and pid.value == info.pid and visible(hwnd):
                    windows.append(hwnd)
                return True

            enum(desktop, collect, 0)
            for hwnd in windows:
                post(hwnd, 0x0010, 0, 0)  # WM_CLOSE
            exited = wait(info.process, 3000) == 0
            if exited:
                (root / 'window-exited').touch()
            if windows:
                windows.clear()
                enum(desktop, collect, 0)
                if exited or not windows:
                    (root / 'window-closed').touch()
    finally:
        if info.process and not assigned:
            api(kernel, 'TerminateProcess', W.BOOL, H, D)(info.process, 1)
        close(job)
        if info.thread:
            close(info.thread)
        if info.process:
            close(info.process)
        api(user, 'CloseDesktop', W.BOOL, H)(desktop)


if __name__ == '__main__':
    sys.exit(run())
