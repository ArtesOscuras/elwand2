"""Helpers for Chromium's persistent profile process locks."""

import os
import socket
import stat


def _pid_alive(pid):
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def clear_stale_profile_locks(profile):
    """Remove Chromium Singleton* files left by a dead/previous host.

    Chromium refuses to start when SingletonLock names another hostname,
    which happens when a persistent profile is reused after changing host or
    recreating a container with a new hostname. Live locks are preserved.
    """
    profile = str(profile)
    lock = os.path.join(profile, "SingletonLock")
    try:
        if not os.path.islink(lock):
            return
        target = os.readlink(lock)
    except OSError:
        return
    host, sep, pid_text = target.rpartition("-")
    pid = int(pid_text) if sep and pid_text.isdigit() else None
    same_host = bool(host) and host == socket.gethostname()
    sock_link = os.path.join(profile, "SingletonSocket")
    try:
        sock_target = os.readlink(sock_link)
    except OSError:
        sock_target = ""
    sock_live = False
    if sock_target:
        try:
            sock_live = stat.S_ISSOCK(os.stat(sock_target).st_mode)
        except OSError:
            pass
    if same_host and pid is not None:
        active = _pid_alive(pid) and sock_live
    else:
        active = sock_live
    if active:
        return
    for name in ("SingletonLock", "SingletonCookie", "SingletonSocket"):
        path = os.path.join(profile, name)
        try:
            if os.path.lexists(path):
                os.unlink(path)
        except OSError:
            pass
