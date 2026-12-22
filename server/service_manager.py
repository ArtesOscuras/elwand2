"""Background service manager for the UI bridge.

Mirrors the original Elwand Services view: passive mDNS listener, reverse shell
listener and one monitor-mode switch per wireless interface.
"""

from __future__ import annotations

import os
import threading
import time


class ServiceManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._mdns = None
        self._shell_listener = None
        self._shell_port = 8443
        self._mdns_hosts: set[str] = set()
        self._mdns_last = ""
        self._mdns_error = ""
        self._scanner_service = None
        self._shell_sessions = 0
        self._shell_last = ""
        self._shell_error = ""

    # ── helpers ────────────────────────────────────────────────────────
    @staticmethod
    def _wifi():
        from src.tools.scanner import wifi_monitor

        return wifi_monitor

    @staticmethod
    def _is_root() -> bool:
        try:
            return os.geteuid() == 0
        except AttributeError:
            return False

    def _on_mdns_host(self, ip: str, hostname: str, method: str = "") -> None:
        with self._lock:
            self._mdns_hosts.add(str(ip))
            self._mdns_last = f"{ip} {hostname}".strip()
            self._mdns_error = ""
            scanner = self._scanner_service
        if scanner is not None:
            try:
                scanner.on_host_discovered(ip, hostname, method or "mDNS-Passive")
            except Exception as exc:
                with self._lock:
                    self._mdns_error = str(exc)

    def _on_shell_event(self, **event) -> None:
        with self._lock:
            if event.get("error"):
                self._shell_error = str(event["error"])
                return
            session = event.get("session") or {}
            if session:
                self._shell_sessions += 1
                self._shell_last = str(
                    session.get("remote") or session.get("ip") or "new session"
                )

    # ── inventory of services ──────────────────────────────────────────
    def services(self) -> list[dict]:
        with self._lock:
            mdns_running = bool(self._mdns and self._mdns.is_running)
            shell_running = bool(
                self._shell_listener and self._shell_listener.is_running
            )
            mdns_detail = (
                f"{len(self._mdns_hosts)} discovered"
                + (f" · last {self._mdns_last}" if self._mdns_last else "")
                if mdns_running
                else "Requires root or CAP_NET_RAW"
            )
            if mdns_running and self._mdns_error:
                mdns_detail = self._mdns_error
            shell_detail = (
                f"Listening on port {self._shell_port}"
                + (
                    f" · {self._shell_sessions} session(s)"
                    if self._shell_sessions
                    else ""
                )
                if shell_running
                else f"Port {self._shell_port} when enabled"
            )
            if shell_running and self._shell_error:
                shell_detail = self._shell_error
            services = [
                {
                    "key": "mdns",
                    "name": "mDNS Listener",
                    "description": "Passive listener for local device discovery",
                    "kind": "mdns",
                    "on": mdns_running,
                    "available": self._mdns_permission(),
                    "detail": mdns_detail,
                },
                {
                    "key": "revershell",
                    "name": "Revershell Listener",
                    "description": "Listener for incoming reverse shell connections",
                    "kind": "revershell",
                    "on": shell_running,
                    "available": True,
                    "detail": shell_detail,
                },
            ]
        try:
            wifi = self._wifi()
            for iface in wifi.wifi_interfaces():
                usb = wifi.is_usb_iface(iface)
                enabled = bool(wifi.is_iface_enabled(iface))
                available = bool(wifi.capture_supported(iface))
                services.append(
                    {
                        "key": f"wifi:{iface}",
                        "name": f"{iface} Monitor mode",
                        "description": (
                            "USB RT2800: capture + injection"
                            if usb
                            else "Captures nearby networks and client probes"
                        ),
                        "kind": "wifi",
                        "on": enabled,
                        "available": available,
                        "detail": (
                            "Monitor mode active"
                            if enabled
                            else (
                                "Ready"
                                if available
                                else "Monitor mode not available"
                            )
                        ),
                    }
                )
        except Exception as exc:
            services.append(
                {
                    "key": "wifi:error",
                    "name": "WiFi monitor",
                    "description": "Wireless monitor-mode services",
                    "kind": "wifi",
                    "on": False,
                    "available": False,
                    "detail": str(exc),
                }
            )
        return services

    def _mdns_permission(self) -> bool:
        try:
            from src.tools.scanner.mdns import _check_permission

            return bool(_check_permission())
        except Exception:
            return False

    # ── toggle ─────────────────────────────────────────────────────────
    def toggle(self, key: str, enable: bool) -> dict:
        if key == "mdns":
            return self._toggle_mdns(enable)
        if key == "revershell":
            return self._toggle_revershell(enable)
        if key.startswith("wifi:"):
            return self._toggle_wifi(key.split(":", 1)[1], enable)
        raise ValueError(f"Unknown service: {key}")

    def _toggle_mdns(self, enable: bool) -> dict:
        if enable:
            if not self._mdns_permission():
                raise ValueError(
                    "mDNS passive scanning requires root or CAP_NET_RAW."
                )
            with self._lock:
                if self._mdns and self._mdns.is_running:
                    return self._result("mDNS listener already running")
                from src.machines import start_autosave, store as machine_store
                from src.services.scanner_service import ScannerService
                from src.tools.scanner.mdns import PassiveMDNSScanner

                machine_store.load()
                start_autosave(machine_store)
                self._scanner_service = ScannerService(
                    emit=lambda event: None,
                    identify_once=False,
                )
                self._mdns = PassiveMDNSScanner(
                    on_host_callback=self._on_mdns_host
                )
                self._mdns.start()
            return self._result("mDNS listener started")
        with self._lock:
            if self._mdns:
                self._mdns.stop()
                self._mdns = None
            self._scanner_service = None
        try:
            from src.machines import stop_autosave, store as machine_store

            stop_autosave()
            machine_store.save()
        except Exception:
            pass
        return self._result("mDNS listener stopped")

    def _toggle_revershell(self, enable: bool) -> dict:
        if enable:
            with self._lock:
                if self._shell_listener and self._shell_listener.is_running:
                    return self._result(
                        f"Revershell listener already running on port {self._shell_port}"
                    )
                from src.shells.listener import ShellListener

                port = 443 if self._is_root() else 8443
                self._shell_port = port
                self._shell_error = ""
                self._shell_listener = ShellListener(
                    port=port, on_new_session=self._on_shell_event
                )
                self._shell_listener.start()
            time.sleep(0.25)
            with self._lock:
                if self._shell_error:
                    error = self._shell_error
                    self._shell_listener = None
                    raise ValueError(error)
                if not self._shell_listener or not self._shell_listener.is_running:
                    self._shell_listener = None
                    raise ValueError(f"Could not bind revershell port {port}")
            return self._result(f"Revershell listener started on port {port}")
        with self._lock:
            if self._shell_listener:
                self._shell_listener.stop()
                self._shell_listener = None
        return self._result("Revershell listener stopped")

    def _toggle_wifi(self, iface: str, enable: bool) -> dict:
        wifi = self._wifi()
        if enable:
            if not wifi.capture_supported(iface):
                raise ValueError(
                    "WiFi capture is not available for this interface."
                )
            wifi.enable_iface(iface)
            return self._result(f"Monitor mode ON on {iface}")
        wifi.disable_iface(iface)
        return self._result(f"Monitor mode OFF on {iface}")

    def _result(self, message: str) -> dict:
        return {"ok": True, "message": message, "services": self.services()}


manager = ServiceManager()
