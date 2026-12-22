"""Headless scanner service extracted from ``src/gui/app.py``.

The original host-discovery handler and the per-machine identification step
lived inside the Tk ``App`` class. Keeping them there meant any other frontend
had to reimplement them. This service is the single implementation used by the
Tk GUI and by the Nice Elwand HTTP/SSE bridge.
"""

from __future__ import annotations

import ipaddress
import threading

from src import event_bus
from src.machines import domain_db, machine_db, store
from src.tools.scanner.identifier import (
    _dbg,
    _identify_linux_distro,
    _probe_smb_info,
    _probe_ssh_banner,
    extract_model_for_ip,
    get_gateway_ip,
    identify_device,
)


class ScannerService:
    """Own machine discovery, merging and identification.

    ``emit`` receives the same event dictionaries that the original GUI sent
    through ``event_bus``. The Tk app passes ``event_bus.submit``; the HTTP
    bridge passes a callback that publishes SSE messages.

    ``allowed_network`` is an optional ``ipaddress`` network. The Tk scanner
    leaves it as ``None`` (the original behaviour); the bridge uses it to keep
    mDNS results inside the selected interface.
    """

    def __init__(self, emit=None, allowed_network=None, identify_once=False):
        self._emit = emit or event_bus.submit
        self.allowed_network = allowed_network
        self.identify_once = identify_once
        self._identifying_ips: set[str] = set()
        self._identified_ips: set[str] = set()
        self._lock = threading.Lock()

    # ── discovery ─────────────────────────────────────────────────────────

    def on_host_discovered(self, ip, hostname, method, mac=""):
        if ip == "ERROR":
            self._publish({"type": "scan_error", "message": hostname})
            return

        ip = str(ip)
        if ip in ("127.0.0.1", "::1", "localhost") or ip.startswith("127."):
            return

        # A machine is always keyed by its IPv4 address. An IPv6 (mDNS AAAA or
        # the active scanner's 16-byte address) only enriches the matching
        # machine; it must never become the `ip`.
        if ":" in ip:
            existing = (
                store.get_by_ipv6(ip)
                or store.get_by_mac(mac)
                or (store.get_by_hostname(hostname) if hostname else None)
            )
            if existing is None:
                return
            existing.update(hostname=hostname, mac=mac, method=method)
            if not existing.ipv6:
                existing.ipv6 = ip
            machine_db.save_machine_info(existing)
            _dbg(
                f"[discovery] ipv6={ip} hostname={hostname} method={method} "
                f"merged into #{existing.id} ({existing.ip})"
            )
            return

        if self.allowed_network is not None:
            try:
                if ipaddress.ip_address(ip) not in self.allowed_network:
                    return
            except ValueError:
                return

        # A machine deleted by the user must stay deleted during the current
        # scan even if ARP/mDNS keeps announcing it. The block list is reset
        # when a new scan starts.
        if store.is_ignored(ip):
            return

        existing = store.get(ip)
        if existing is None and hostname:
            existing = store.get_by_hostname(hostname)

        is_new = existing is None

        if existing is not None:
            existing.update(hostname=hostname, mac=mac, method=method)
            machine_db.save_machine_info(existing)
            machine = existing
            _dbg(
                f"[discovery] ip={ip} hostname={hostname} method={method} "
                f"merged into #{existing.id}" + (" (new)" if is_new else "")
            )
        else:
            machine = store.add_or_update(
                ip=ip, hostname=hostname, mac=mac, method=method
            )
            _dbg(
                f"[discovery] ip={ip} hostname={hostname} method={method} "
                f"new machine #{machine.id}"
            )

        with self._lock:
            if ip in self._identifying_ips:
                return
            should_identify = (
                existing is None
                or existing.device_type
                in ("", "device unknown", "iOS device", "Android probable")
            )
            if should_identify and self.identify_once and ip in self._identified_ips:
                should_identify = False
            if should_identify:
                self._identifying_ips.add(ip)

        self._publish(
            {
                "type": "discovery",
                "machine": machine,
                "is_new": is_new,
            }
        )
        if should_identify:
            threading.Thread(
                target=self._identify, args=(machine,), daemon=True
            ).start()

    # ── identification ───────────────────────────────────────────────────

    def _identify(self, machine):
        _dbg(f"[identify-start] {machine.ip}  hostname={machine.hostname}")
        old_type = machine.device_type
        try:
            gateway = get_gateway_ip()
            details = {}
            result = identify_device(
                machine.ip,
                gateway_ip=gateway,
                hostname=machine.hostname,
                details=details,
            )
            ttl = details.get("ttl")
            if ttl is not None:
                machine.ttl = ttl
            for port in details.get("tcp_ports", []):
                try:
                    machine_db.save_tcp_port(machine.id, port)
                except Exception:
                    pass
            _dbg(
                f"[identify-done]  {machine.ip}  result={result!r} "
                f"ttl={ttl} ports={details.get('tcp_ports')}"
            )
            if result:
                machine.device_type = result
                model = extract_model_for_ip(machine.ip, resolve=True)
                if model:
                    machine.model = model
                if result == "Windows machine":
                    os_info, domain, server_name = _probe_smb_info(machine.ip)
                    if os_info:
                        machine.device_type = os_info
                        machine.os = os_info
                    if domain:
                        machine.domain = domain
                        domain_db.init_or_update(
                            domain, machine.id, machine.ip, "smb"
                        )
                        machine_db.save_domain(machine.id, domain, "smb")
                        machine.hostname = server_name
                if result == "Linux device":
                    banner = _probe_ssh_banner(machine.ip)
                    if banner:
                        distro = _identify_linux_distro(banner)
                        if distro:
                            machine.device_type = distro
                            machine.os = distro
                machine_db.save_machine_info(machine)
                if result != old_type:
                    self._publish(
                        {
                            "type": "identify_result",
                            "machine": machine,
                            "result": machine.device_type,
                        }
                    )
        finally:
            with self._lock:
                self._identifying_ips.discard(machine.ip)
                self._identified_ips.add(machine.ip)

    # ── events ───────────────────────────────────────────────────────────

    def _publish(self, event):
        try:
            self._emit(event)
        except Exception:
            pass
