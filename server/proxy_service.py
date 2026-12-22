"""Internal recording HTTP(S) proxy for Elwand.

Every Elwand outbound HTTP client, user tool and agent bash command is routed
through this proxy. It is a mitmproxy process with a session-scoped SQLite
recorder (``proxy/recorder_addon.py``), modelled on ARTEX's traffic recorder:
full request/response capture, bodies, headers, status, duration and errors.

The proxy is mandatory while the server runs. Each active session gets its own
recording database and blob directory; switching sessions restarts the proxy so
captures always land in the session the operator is looking at.
"""

from __future__ import annotations

import atexit
import base64
import hashlib
import os
import socket
import subprocess
import threading
import time
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import serialization


from runtime_paths import resource_root

ROOT = resource_root()
ADDON = ROOT / "proxy" / "recorder_addon.py"
LOCAL_HOST = "127.0.0.1"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((LOCAL_HOST, 0))
        return int(sock.getsockname()[1])


def _port_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.25):
            return True
    except OSError:
        return False


class ProxyService:
    def __init__(self, store):
        self.store = store
        self.ca_dir = store.home / "proxy"
        self.ca_cert_path = self.ca_dir / "mitmproxy-ca-cert.pem"
        self._lock = threading.RLock()
        self._session_id: str | None = None
        self._port: int | None = None
        self._process: subprocess.Popen | None = None
        self._spki: str = ""
        self._log_path: Path | None = None
        atexit.register(self.stop)
        override = os.environ.get("ELWAND_MITMDUMP", "").strip()
        if override:
            self.mitmdump = Path(override)
        else:
            candidates = [
                ROOT / "bin" / "mitmdump",
                ROOT / ".venv-proxy" / "bin" / "mitmdump",
            ]
            self.mitmdump = next(
                (path for path in candidates if path.is_file()), candidates[-1]
            )

    # ── lifecycle ───────────────────────────────────────────────────────

    def _py_exists(self) -> bool:
        return self.mitmdump.is_file() and os.access(self.mitmdump, os.X_OK)

    def _proxy_env(self) -> dict[str, str]:
        env = os.environ.copy()
        for key in (
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "http_proxy",
            "https_proxy",
            "all_proxy",
        ):
            env.pop(key, None)
        env["NO_PROXY"] = "127.0.0.1,localhost,::1"
        env["no_proxy"] = "127.0.0.1,localhost,::1"
        return env

    def start(self, session_id: str) -> None:
        with self._lock:
            if not session_id:
                raise RuntimeError("No active session for the traffic proxy.")
            directory = self.store.session_dir(session_id)
            if not directory.is_dir():
                raise FileNotFoundError(f"Session not found: {session_id}")
            if (
                self._process is not None
                and self._process.poll() is None
                and self._session_id == session_id
            ):
                self._apply_environment()
                return

            self._stop_locked()
            if not self._py_exists():
                raise RuntimeError(
                    "mitmdump is not installed. Run: "
                    "python3 -m venv .venv-proxy && "
                    ".venv-proxy/bin/pip install -r proxy/requirements.txt"
                )
            if not ADDON.is_file():
                raise RuntimeError(f"Traffic addon not found: {ADDON}")

            self.ca_dir.mkdir(parents=True, exist_ok=True)
            traffic_dir = directory / "traffic"
            traffic_dir.mkdir(parents=True, exist_ok=True)
            blobs = traffic_dir / "blobs"
            blobs.mkdir(parents=True, exist_ok=True)
            log_dir = directory / "logs"
            log_dir.mkdir(parents=True, exist_ok=True)
            self._log_path = log_dir / "traffic_proxy.log"

            self._port = _free_port()
            self._session_id = session_id
            env = self._proxy_env()
            env.update(
                {
                    "ELWAND_TRAFFIC_DB": str(traffic_dir / "traffic.dbs"),
                    "ELWAND_TRAFFIC_BLOBS": str(blobs),
                    "ELWAND_SESSION_ID": session_id,
                }
            )
            command = [
                str(self.mitmdump),
                "-q",
                "--listen-host",
                LOCAL_HOST,
                "--listen-port",
                str(self._port),
                "--set",
                f"confdir={self.ca_dir}",
                "-s",
                str(ADDON),
            ]
            log = self._log_path.open("ab", buffering=0)
            try:
                self._process = subprocess.Popen(
                    command,
                    cwd=str(ROOT),
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
            finally:
                log.close()

            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                if self._process.poll() is not None:
                    raise RuntimeError(
                        f"Traffic proxy exited with {self._process.returncode}; "
                        f"see {self._log_path}"
                    )
                if _port_open(LOCAL_HOST, self._port) and self.ca_cert_path.is_file():
                    break
                time.sleep(0.15)
            else:
                self._stop_locked()
                raise RuntimeError(
                    f"Traffic proxy did not start; see {self._log_path}"
                )

            self._spki = self._ca_spki()
            self._apply_environment()

    def switch(self, session_id: str) -> None:
        with self._lock:
            self.start(session_id)

    def stop(self) -> None:
        with self._lock:
            self._stop_locked()

    def _stop_locked(self) -> None:
        process = self._process
        self._process = None
        if process is not None and process.poll() is None:
            try:
                process.terminate()
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                try:
                    process.kill()
                except OSError:
                    pass
        self._session_id = None
        self._port = None
        self._spki = ""

    # ── environment for tools / agent / bash ────────────────────────────

    @property
    def proxy_url(self) -> str:
        if not self._port:
            return ""
        return f"http://{LOCAL_HOST}:{self._port}"

    @property
    def ca_cert(self) -> str:
        return str(self.ca_cert_path) if self.ca_cert_path.is_file() else ""

    @property
    def ca_spki(self) -> str:
        return self._spki

    def _ca_spki(self) -> str:
        try:
            data = self.ca_cert_path.read_bytes()
            cert = x509.load_pem_x509_certificate(data)
            public = cert.public_key().public_bytes(
                serialization.Encoding.DER,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            )
            return base64.b64encode(hashlib.sha256(public).digest()).decode()
        except Exception:
            return ""

    def _apply_environment(self) -> None:
        proxy = self.proxy_url
        ca = self.ca_cert
        if not proxy:
            return
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
            os.environ[key] = proxy
            os.environ[key.lower()] = proxy
        os.environ["NO_PROXY"] = "127.0.0.1,localhost,::1"
        os.environ["no_proxy"] = "127.0.0.1,localhost,::1"
        os.environ["NODE_USE_ENV_PROXY"] = "1"
        os.environ["ELWAND_PROXY_URL"] = proxy
        os.environ["ELWAND_PROXY_CA"] = ca
        os.environ["ELWAND_PROXY_CA_SPKI"] = self._spki
        if ca:
            for key in (
                "SSL_CERT_FILE",
                "CURL_CA_BUNDLE",
                "REQUESTS_CA_BUNDLE",
                "GIT_SSL_CAINFO",
                "NODE_EXTRA_CA_CERTS",
            ):
                os.environ[key] = ca

    def status(self) -> dict:
        return {
            "running": bool(
                self._process is not None and self._process.poll() is None
            ),
            "session": self._session_id,
            "port": self._port,
            "proxy": self.proxy_url,
            "ca": self.ca_cert,
            "ca_spki": self._spki,
            "log": str(self._log_path) if self._log_path else "",
        }
