#!/usr/bin/env python3
"""Desktop launcher and server entry point for the packaged Elwand 2 app."""

from __future__ import annotations

import fcntl
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from runtime_paths import resource_root

APP_NAME = "Elwand 2.0"
APP_VERSION = "0.1.0-alpha.1"

BROWSER_CANDIDATES = (
    "google-chrome",
    "google-chrome-stable",
    "google-chrome-beta",
    "google-chrome-unstable",
    "chromium",
    "chromium-browser",
    "microsoft-edge",
    "microsoft-edge-stable",
    "microsoft-edge-beta",
    "microsoft-edge-dev",
    "brave-browser",
    "brave-browser-stable",
    "brave",
    "vivaldi",
    "vivaldi-stable",
    "opera",
    "opera-stable",
    "yandex-browser",
    "chrome",
)


def _app_home() -> Path:
    raw = os.environ.get("ELWAND_HOME", "").strip()
    home = Path(raw) if raw else Path.home() / ".local" / "share" / "elwand"
    home.mkdir(parents=True, exist_ok=True)
    return home


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _find_browser() -> str | None:
    override = os.environ.get("ELWAND_BROWSER", "").strip()
    if override:
        resolved = shutil.which(override)
        if resolved:
            return resolved
        if os.path.isfile(override) and os.access(override, os.X_OK):
            return override
    for name in BROWSER_CANDIDATES:
        path = shutil.which(name)
        if path:
            return path
    return None


def _browser_args(browser: str, url: str, profile: Path) -> list[str]:
    args = [
        browser,
        f"--app={url}",
        f"--user-data-dir={profile}",
        "--no-first-run",
        "--no-default-browser-check",
    ]
    name = os.path.basename(browser).lower()
    if "chromium" in name and os.geteuid() == 0:
        args.append("--no-sandbox")
    return args


def _wait_ready(port: int, token: str, process: subprocess.Popen) -> bool:
    deadline = time.monotonic() + 40
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/health",
        headers={"Cookie": f"elwand_token={token}"},
    )
    while time.monotonic() < deadline:
        if process.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(request, timeout=2) as response:
                if response.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            pass
        time.sleep(0.25)
    return False


def _open_browser(url: str, profile: Path, log_path: Path) -> subprocess.Popen | None:
    browser = _find_browser()
    if browser:
        try:
            return subprocess.Popen(
                _browser_args(browser, url, profile),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=False,
            )
        except OSError as exc:
            with log_path.open("a", encoding="utf-8") as log:
                log.write(f"[launcher] browser launch failed: {exc}\n")
    xdg = shutil.which("xdg-open")
    if xdg:
        try:
            subprocess.Popen(
                [xdg, url],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except OSError:
            pass
    else:
        with log_path.open("a", encoding="utf-8") as log:
            log.write(f"[launcher] no Chromium-based browser found; open {url}\n")
    return None


def _stop_process(process: subprocess.Popen | None) -> None:
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            pass


def _launch_existing(home: Path) -> bool:
    state_path = home / "ui_state.json"
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
        port = int(state["port"])
        token = str(state["token"])
    except Exception:
        return False
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/health",
        headers={"Cookie": f"elwand_token={token}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=2) as response:
            if response.status != 200:
                return False
    except Exception:
        return False
    profile = home / "ui_profile"
    profile.mkdir(parents=True, exist_ok=True)
    url = f"http://127.0.0.1:{port}/?token={token}"
    browser = _open_browser(url, profile, home / "logs" / "elwand2.log")
    if browser is not None:
        try:
            browser.wait(timeout=2)
        except Exception:
            pass
    return True


def run_launcher() -> int:
    def _on_term(signum, frame):  # noqa: ARG001
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, _on_term)
    home = _app_home()
    logs_dir = home / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)
    log_path = logs_dir / "elwand2.log"
    profile = home / "ui_profile"
    profile.mkdir(parents=True, exist_ok=True)

    lock_path = home / "elwand2.lock"
    lock_fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(lock_fd)
        if _launch_existing(home):
            return 0
        return 1

    no_browser = os.environ.get("ELWAND_NO_BROWSER") == "1"
    port_raw = os.environ.get("ELWAND_UI_PORT", "").strip()
    try:
        port = int(port_raw) if port_raw else _free_port()
    except ValueError:
        port = _free_port()
    token = secrets.token_urlsafe(24)
    url = f"http://127.0.0.1:{port}/?token={token}"

    env = os.environ.copy()
    mitmdump = resource_root() / "bin" / "mitmdump"
    if mitmdump.is_file():
        env.setdefault("ELWAND_MITMDUMP", str(mitmdump))
    env["ELWAND_PACKAGED"] = "1"
    env["PYTHONUNBUFFERED"] = "1"

    server_cmd = [
        sys.executable,
        "--serve",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
        "--token",
        token,
        "--import-zip",
        "",
    ]
    server_log = log_path.open("ab", buffering=0)
    server = subprocess.Popen(
        server_cmd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=server_log,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    server_log.close()

    browser = None
    state_path = home / "ui_state.json"
    try:
        if not _wait_ready(port, token, server):
            return 1
        state_path.write_text(
            json.dumps({"port": port, "token": token}),
            encoding="utf-8",
        )
        try:
            os.chmod(state_path, 0o600)
        except OSError:
            pass
        if no_browser:
            print(url, flush=True)
            print(f"Logs: {log_path}", flush=True)
            try:
                while server.poll() is None:
                    time.sleep(0.5)
            except KeyboardInterrupt:
                return 0
            return int(server.returncode or 0)
        browser = _open_browser(url, profile, log_path)
        if browser is not None:
            try:
                browser.wait()
            except KeyboardInterrupt:
                pass
        else:
            print(url, flush=True)
            try:
                while server.poll() is None:
                    time.sleep(0.5)
            except KeyboardInterrupt:
                pass
        return 0
    finally:
        _stop_process(browser)
        _stop_process(server)
        try:
            state_path.unlink()
        except OSError:
            pass
        try:
            os.close(lock_fd)
        except OSError:
            pass


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "--serve":
        sys.argv = [sys.argv[0], *sys.argv[2:]]
        from session_server import main as serve_main

        serve_main()
        return 0
    if "--version" in sys.argv:
        print(f"{APP_NAME} {APP_VERSION}")
        return 0
    if "--help" in sys.argv or "-h" in sys.argv:
        print(
            f"{APP_NAME} {APP_VERSION}\n\n"
            "Usage: elwand2\n\n"
            "Environment:\n"
            "  ELWAND_HOME        Data directory (default ~/.local/share/elwand)\n"
            "  ELWAND_BROWSER     Browser binary override\n"
            "  ELWAND_NO_BROWSER  Set to 1 to run the local server only\n"
            "  ELWAND_UI_PORT     Fixed local UI port (optional)\n"
        )
        return 0
    return run_launcher()


if __name__ == "__main__":
    raise SystemExit(main())
