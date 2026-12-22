"""Headless execution for the main Elwand tools.

The original ``view tools`` exposes seven workflows: scanner, fuzzer,
webrecorder, bruteforce, hashcat, dicma and the wifi operator. This service
runs those workflows against the active session and streams their output over
SSE so the React UI can present real tool forms instead of console shortcuts.
"""

from __future__ import annotations

import os
import re
import shutil
import socket
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

from agent_service import AgentEventHub
from console_service import ConsoleService


def _line(text, tone="muted"):
    return {"text": str(text), "tone": tone}


def _tone(color):
    return {
        "success": "ok",
        "error": "err",
        "warning": "warn",
        "warn": "warn",
        "info": "muted",
    }.get(str(color or ""), "muted")


class ToolState:
    def __init__(self):
        self.hub = AgentEventHub()
        self.running = ""
        self.job = ""
        self.last_job = ""
        self.lines: list[dict] = []
        self.history_lock = threading.Lock()
        self.stop_event = threading.Event()
        self.engine = None
        self.timeouts = 0
        self.lock = threading.Lock()


class ToolService:
    TOOLS = {
        "scanner",
        "fuzzer",
        "webrecorder",
        "bruteforce",
        "hashcat",
        "dicma",
        "wifioperator",
    }

    def __init__(self, store, engine_lock=None):
        self.store = store
        self._states: dict[str, ToolState] = {}
        self._state_lock = threading.Lock()
        self._engine_lock = engine_lock or threading.RLock()
        self._fuzz_lock = threading.Lock()
        self._fuzz_results: dict[str, list[dict]] = {}
        self.console = ConsoleService(store, engine_lock=engine_lock)

    def _state(self, session_id: str) -> ToolState:
        with self._state_lock:
            state = self._states.get(session_id)
            if state is None:
                state = ToolState()
                self._states[session_id] = state
            return state

    def hub(self, session_id: str) -> AgentEventHub:
        return self._state(session_id).hub

    def status(self, session_id: str) -> dict:
        state = self._state(session_id)
        with state.lock:
            running = state.running
            job = state.job
            last_job = state.last_job
            timeouts = state.timeouts
        with state.history_lock:
            lines = list(state.lines)
        return {
            "running": running,
            "job": job,
            "last_job": last_job,
            "timeouts": timeouts,
            "lines": lines,
            "last_seq": state.hub.head(),
        }

    def stop(self, session_id: str) -> dict:
        state = self._state(session_id)
        with state.lock:
            job = state.running
            engine = state.engine
        if not job:
            return {"ok": True, "lines": [_line("No tool is running.", "muted")]}
        state.stop_event.set()
        if engine is not None:
            for name in ("stop", "kill_browser"):
                method = getattr(engine, name, None)
                if callable(method):
                    try:
                        method()
                    except Exception:
                        pass
        return {"ok": True, "lines": [_line(f"Stopping {job}...", "muted")]}

    def resolve_target(self, session_id: str, target: str) -> dict:
        """Resolve a machine/domain target to the IPv4 used by the tests."""
        with self._engine_lock:
            self._prepare(session_id)
        ip = self.console._lookup_scan_ip(target)
        return {"ok": bool(ip), "ip": ip}

    def clear(self, session_id: str) -> dict:
        state = self._state(session_id)
        with state.history_lock:
            state.lines = []
        return {"ok": True, "lines": []}

    def save_results(self, session_id: str) -> dict:
        with self._fuzz_lock:
            results = list(self._fuzz_results.get(session_id) or [])
        if not results:
            return {
                "ok": True,
                "saved": 0,
                "lines": [_line("No fuzzer results to save.", "muted")],
            }
        try:
            with self._engine_lock:
                self._prepare(session_id)
                session_dir = self.store.session_dir(session_id)
                saved, detail = self._persist_fuzz_results(
                    session_dir, results
                )
                try:
                    from src.machines import store as machine_store

                    machine_store.load()
                except Exception:
                    pass
        except Exception as exc:
            return {
                "ok": False,
                "saved": 0,
                "lines": [_line(f"Save failed: {exc}", "err")],
            }
        self.store.invalidate(session_id)
        state = self._state(session_id)
        self._publish(state, "tool_refresh", session=session_id)
        lines = [_line(f"Saved {saved} results to inventory.", "muted")]
        lines.extend(_line(text, "muted") for text in detail[:200])
        return {"ok": True, "saved": saved, "lines": lines}

    @staticmethod
    def _persist_fuzz_results(
        session_dir, results: list[dict]
    ) -> tuple[int, list[str]]:
        import re
        import socket
        from urllib.parse import urlparse

        from inventory_store import add_domain, add_machine
        from src.machines import domain_db, machine_db

        def resolve_ip(host: str) -> str:
            try:
                info = socket.getaddrinfo(
                    host, None, socket.AF_INET, socket.SOCK_STREAM
                )
                return info[0][4][0] if info else ""
            except Exception:
                return ""

        saved = 0
        detail: list[str] = []
        seen: set[tuple] = set()
        roots: dict[str, str] = {}

        def ensure_root(target: str) -> str:
            key = target.strip().lower()
            if key in roots:
                return roots[key]
            root = key
            try:
                registered = add_domain(session_dir, {"domain": key})
                root = str(registered.get("root") or key)
            except Exception:
                pass
            roots[key] = root
            return root

        for record in results:
            method = str(record.get("method") or "")
            if method == "directory":
                parsed = urlparse(str(record.get("url") or ""))
                host = (parsed.hostname or "").strip().lower()
                if not host:
                    continue
                scheme = (parsed.scheme or "https").lower()
                port = parsed.port or (443 if scheme == "https" else 80)
                path = parsed.path or "/"
                key = (method, host, path, port, scheme)
                if key in seen:
                    continue
                seen.add(key)
                if re.match(r"^\d+\.\d+\.\d+\.\d+$", host):
                    machine = add_machine(session_dir, {"ip": host})
                    machine_id = int(machine.get("id") or 0)
                    machine_db.save_directory(
                        machine_id, path, port, scheme, source="fuzzer"
                    )
                    detail.append(
                        f"  [+] {path} -> machine #{machine_id} ({host})"
                    )
                else:
                    ip = resolve_ip(host)
                    try:
                        registered = add_domain(
                            session_dir,
                            {
                                "domain": host,
                                "ip": ip,
                                "protocol": scheme,
                            },
                        )
                    except Exception as exc:
                        detail.append(f"  [!] {host}: {exc}")
                        continue
                    root = str(registered.get("root") or host)
                    subdomain = "" if host == root else host
                    domain_db.save_directory(
                        root,
                        path,
                        port,
                        scheme,
                        source="fuzzer",
                        subdomain=subdomain,
                    )
                    detail.append(f"  [+] {path} -> {host}")
                saved += 1
            else:
                word = str(record.get("word") or "")
                target = str(record.get("target") or "").strip().lower()
                if not word or not target:
                    continue
                if method == "passive":
                    subdomain = str(
                        record.get("subdomain") or word
                    ).strip().lower()
                    if not subdomain:
                        continue
                    key = (method, subdomain)
                    if key in seen:
                        continue
                    seen.add(key)
                    root = ensure_root(target)
                    domain_db.save_subdomain(
                        root,
                        subdomain,
                        "passive",
                        str(record.get("ip") or "") or None,
                    )
                    detail.append(f"  [+] {subdomain} -> domain {root}")
                    saved += 1
                    continue
                subdomain = f"{word}.{target}"
                key = (method, subdomain)
                if key in seen:
                    continue
                seen.add(key)
                root = ensure_root(target)
                domain_db.save_subdomain(root, subdomain, method)
                detail.append(f"  [+] {subdomain} -> domain {root}")
                saved += 1
        return saved, detail

    def interfaces(self) -> list[dict]:
        from src.network_iface import AF_INET, ifaddresses, interfaces

        result = []
        for name in interfaces():
            if name in ("lo", "lo0"):
                continue
            addrs = ifaddresses(name).get(AF_INET)
            if addrs:
                result.append(
                    {
                        "name": name,
                        "ip": addrs[0].get("addr", ""),
                        "netmask": addrs[0].get("netmask", ""),
                    }
                )
        return result

    def wordlists(self, session_id: str | None = None) -> list[str]:
        """Return the dictionaries available to a session.

        Uses the same resolution as the fuzzer: session ``lst/`` first, then
        the shared directory and the bundled stock lists. This is a live view
        of the filesystem and does not depend on a previous
        ``check_inventory`` result.
        """
        from src import elwand_paths

        if session_id:
            directory = self.store.session_dir(session_id)
            if directory.is_dir():
                elwand_paths.set_session_dir(directory)
        try:
            return sorted(elwand_paths.list_lst())
        except Exception:
            return []

    def browsers(self) -> list[dict]:
        try:
            from src.tools.webrecorder import find_browsers

            items = sorted(
                find_browsers().items(),
                key=lambda item: (0 if item[1] == "Google Chrome" else 1, item[0]),
            )
            return [{"path": path, "label": label} for path, label in items]
        except Exception:
            return []

    def wifi_interfaces(self) -> list[dict]:
        try:
            from src.tools.scanner import wifi_monitor

            names = wifi_monitor.wifi_interfaces()
        except Exception:
            names = []
        if not names:
            names = [item["name"] for item in self.interfaces()]
        return [{"name": name} for name in names]

    def execute(self, session_id: str, tool: str, options: dict) -> dict:
        tool = str(tool or "").strip().lower()
        options = options if isinstance(options, dict) else {}
        if tool not in self.TOOLS:
            return {"ok": False, "lines": [_line(f"Unknown tool: {tool}", "err")]}
        state = self._state(session_id)
        with state.lock:
            if state.running:
                return {
                    "ok": False,
                    "lines": [_line(f"{state.running} is already running.", "warn")],
                }
            usage = self._validate(tool, options)
            if usage:
                return {"ok": True, "lines": [_line(usage, "warn")]}
            state.running = tool
            state.job = tool
            state.last_job = tool
            state.engine = None
            state.timeouts = 0
            state.stop_event.clear()
            with state.history_lock:
                state.lines = []
            thread = threading.Thread(
                target=self._run_job,
                args=(session_id, tool, options),
                name=f"elwand-tool-{tool}",
                daemon=True,
            )
            thread.start()
        return {
            "ok": True,
            "running": True,
            "job": tool,
            "lines": [_line(self._initial(tool, options), "muted")],
        }

    @staticmethod
    def _validate(tool: str, options: dict) -> str:
        if tool == "scanner":
            mode = str(options.get("mode") or "host").lower()
            if mode not in {"host", "tcp", "udp", "port", "network"}:
                return "Scanner mode must be host, tcp, udp, port or network."
            if mode == "network":
                if not str(options.get("interface") or "").strip():
                    return "Choose a network interface."
                range_value = str(options.get("range") or "").strip()
                if range_value:
                    import ipaddress

                    try:
                        network = ipaddress.ip_network(range_value, strict=False)
                    except ValueError:
                        return (
                            "Scan range must be a valid IPv4 CIDR, "
                            "e.g. 192.168.1.0/24."
                        )
                    if network.version != 4:
                        return "Scan range must be IPv4."
            if mode != "network" and not str(options.get("target") or "").strip():
                return "Enter a target IP, machine ID or domain."
            if mode == "port" and not str(options.get("port") or "").strip():
                return "Enter a port for the port inspector (1-65535)."
        elif tool == "fuzzer":
            mode = str(options.get("mode") or "directory").lower()
            if mode not in {
                "dir",
                "directory",
                "vhost",
                "dns",
                "passive",
            }:
                return "Fuzzer mode must be directory, vhost, dns or passive."
            if not str(options.get("target") or "").strip():
                return "Enter a fuzzer target."
            if mode != "passive" and not str(
                options.get("wordlist") or ""
            ).strip():
                return "Enter a wordlist name or path."
        elif tool == "webrecorder":
            if not str(options.get("target") or "").strip():
                return "Enter a URL or target for the recorder."
        elif tool == "bruteforce":
            if str(options.get("protocol") or "").lower() == "kerberos":
                return "Kerberos bruteforce is not exposed in this tool panel yet."
            if not str(options.get("target") or "").strip():
                return "Enter a bruteforce target."
        elif tool == "hashcat":
            if not str(options.get("mode") or "").strip():
                return "Enter a hashcat mode."
            if not str(options.get("hash") or "").strip():
                return "Enter a hash value."
            if not str(options.get("wordlist") or "").strip() and not str(
                options.get("mask") or ""
            ).strip():
                return "Enter a wordlist or a mask."
        elif tool == "dicma":
            mode = str(options.get("mode") or "").lower()
            if mode not in {"users", "related", "passwords", "rules"}:
                return "DICMA mode must be users, related, passwords or rules."
            if mode != "rules" and not str(options.get("input") or "").strip():
                return "Enter the DICMA input names, words, or dictionary path."
        elif tool == "wifioperator":
            mode = str(options.get("mode") or "scan").lower()
            if mode not in {"scan", "deauth", "csa"}:
                return "WiFi mode must be scan, deauth or csa."
            if mode in {"deauth", "csa"}:
                if not str(options.get("interface") or "").strip():
                    return "Enter the monitor-mode interface."
                if not str(options.get("bssid") or "").strip():
                    return "Enter the target BSSID."
            if mode == "csa" and not str(options.get("channel") or "").strip():
                return "Enter the target channel for the CSA attack."
        return ""

    @staticmethod
    def _initial(tool: str, options: dict) -> str:
        if tool == "scanner":
            mode = str(options.get("mode") or "host").lower()
            if mode == "network":
                return f"Starting network scan on {options.get('interface')}..."
            if mode == "port":
                return f"Inspecting {options.get('target')}:{options.get('port')}..."
            return f"Scanning {options.get('target')} ({mode})..."
        if tool == "fuzzer":
            return f"Starting {options.get('mode') or 'directory'} fuzzer..."
        if tool == "webrecorder":
            return f"Starting webrecorder for {options.get('target')}..."
        if tool == "bruteforce":
            return f"Starting {options.get('protocol')} bruteforce..."
        if tool == "hashcat":
            return f"Preparing hashcat mode {options.get('mode')}..."
        if tool == "dicma":
            return f"Generating DICMA {options.get('mode')} output..."
        if tool == "wifioperator":
            return f"WiFi operator: {options.get('mode') or 'scan'}..."
        return f"Starting {tool}..."

    def _run_job(self, session_id: str, tool: str, options: dict) -> None:
        state = self._state(session_id)
        try:
            with self._engine_lock:
                self._prepare(session_id)
            from src.machines import store as machine_store

            try:
                method = getattr(self, f"_job_{tool}")
                method(state, session_id, options)
            finally:
                with self._engine_lock:
                    try:
                        machine_store.save()
                    except Exception:
                        pass
        except Exception as exc:
            self._emit(state, f"{tool} error: {exc}", "err")
        finally:
            with state.lock:
                state.running = ""
                state.job = ""
                state.last_job = tool
                state.engine = None
            self._publish(state, "tool_done", job=tool)
            self._publish(state, "tool_refresh", session=session_id)
            self.store.invalidate(session_id)

    def _prepare(self, session_id: str) -> None:
        from src import elwand_paths
        from src.machines import store as machine_store

        directory = self.store.session_dir(session_id)
        if not directory.is_dir():
            raise ValueError(f"Session not found: {session_id}")
        elwand_paths.set_session_dir(directory)
        machine_store.load()

    def _emit(self, state: ToolState, text: str, tone: str = "muted") -> None:
        line = {"text": str(text), "tone": tone}
        with state.history_lock:
            state.lines.append(line)
            if len(state.lines) > 2000:
                state.lines = state.lines[-2000:]
        state.hub.publish("tool_line", text=str(text), tone=tone)

    def _publish(self, state: ToolState, event_type: str, **data) -> None:
        state.hub.publish(event_type, **data)

    def _emit_block(self, state: ToolState, text: str, color=None) -> None:
        tone = _tone(color)
        for line in str(text or "").splitlines():
            if line.strip():
                self._emit(state, line, tone)

    def _wait(self, state: ToolState, done: threading.Event) -> bool:
        while not done.wait(0.4):
            if state.stop_event.is_set():
                return False
        return True

    def _wordlist(self, session_id: str, value: str) -> str | None:
        from src.elwand_paths import resolve_lst

        value = str(value or "").strip()
        if not value:
            return None
        candidate = Path(value)
        if candidate.is_file():
            return str(candidate)
        session_candidate = (
            self.store.session_dir(session_id) / "workingdirectory" / "lst" / value
        )
        if session_candidate.is_file():
            return str(session_candidate)
        resolved = resolve_lst(value)
        if resolved:
            return str(resolved)
        # Tolerate values copied from the workspace tree, e.g.
        # ``dictionaries/common.txt`` or ``lst/common.txt``. Wordlists are
        # always resolved by name inside the dictionary directories.
        name = Path(value).name
        if name != value:
            resolved = resolve_lst(name)
            if resolved:
                return str(resolved)
        return None

    def _file(self, session_id: str, value: str) -> str | None:
        return self._wordlist(session_id, value)

    def _job_scanner(self, state: ToolState, session_id: str, options: dict) -> None:
        mode = str(options.get("mode") or "host").lower()
        if mode in {"tcp", "udp", "port"}:
            target = str(options.get("target") or "").strip()
            if mode == "tcp":
                self.console._job_tcpscan(state, session_id, target)
            elif mode == "udp":
                self.console._job_udpscan(state, session_id, target)
            else:
                self.console._job_port_inspector(
                    state, session_id, target, str(options.get("port") or "80")
                )
            return

        if mode == "network":
            self._scanner_network(
                state,
                session_id,
                str(options.get("interface") or ""),
                str(options.get("range") or ""),
            )
            return

        from src.gui.app import _do_scan_ip

        target = str(options.get("target") or "").strip()
        ip, _machine = self.console._resolve_scan_target(target)
        if not ip:
            self._emit(state, f"Could not resolve scan target: {target}", "err")
            return
        # Same process entry the original GUI creates in _scan_ip().
        with self.console._tracked("Host identify", ip):
            info = _do_scan_ip(ip)
            if info is None:
                self._emit(state, f"No device detected at {ip}", "warn")
                return
            self._emit(state, f"Device at {ip}:", "ok")
            for label, key in (
                ("Type", "device_type"),
                ("OS", "os"),
                ("Hostname", "hostname"),
                ("Domain", "domain"),
                ("Model", "model"),
                ("TTL", "ttl"),
            ):
                value = info.get(key)
                if value:
                    self._emit(state, f"  {label}: {value}", "muted")
            self._publish(state, "tool_refresh", session=session_id)

    def _scanner_network(
        self,
        state: ToolState,
        session_id: str,
        interface: str,
        range_value: str = "",
    ) -> None:
        import ipaddress

        from src.network_iface import AF_INET, ifaddresses
        from src.services.scanner_service import ScannerService
        from src.tools.scanner.active import ActiveScanner, effective_scan_network

        interface = interface.strip()
        if not interface:
            choices = self.interfaces()
            if not choices:
                self._emit(state, "No active network interface found.", "err")
                return
            interface = choices[0]["name"]

        addrs = ifaddresses(interface).get(AF_INET)
        if not addrs:
            self._emit(
                state,
                f"Interface '{interface}' not found or has no IPv4 address.",
                "err",
            )
            return
        iface_ip = addrs[0]["addr"]
        netmask = addrs[0]["netmask"]
        cidr_len = sum(bin(int(octet)).count("1") for octet in netmask.split("."))
        network = ipaddress.ip_network(f"{iface_ip}/{cidr_len}", strict=False)
        if range_value.strip():
            try:
                scan_network = ipaddress.ip_network(
                    range_value.strip(), strict=False
                )
            except ValueError:
                self._emit(state, f"Invalid scan range: {range_value}", "err")
                return
        else:
            scan_network = effective_scan_network(iface_ip, netmask)

        import src.machines

        src.machines.interface_name = interface
        src.machines.interface_ip = iface_ip

        self._emit(state, f"Active scan on {interface}...", "muted")
        last_refresh = 0.0

        def emit_event(event):
            nonlocal last_refresh
            kind = event.get("type")
            if kind == "scan_error":
                self._emit(state, str(event.get("message") or ""), "err")
                return
            if kind == "scan_info":
                self._emit(state, str(event.get("message") or ""), "muted")
                return
            if kind == "discovery":
                machine = event.get("machine")
                if machine is None or not event.get("is_new"):
                    return
                label = f"  {machine.ip}"
                if machine.hostname:
                    label += f"  {machine.hostname}"
                if machine.mac:
                    label += f"  {machine.mac}"
                self._emit(state, label, "ok")
                if time.monotonic() - last_refresh > 2.0:
                    last_refresh = time.monotonic()
                    self._publish(state, "tool_refresh", session=session_id)
                return
            if kind == "identify_result":
                machine = event.get("machine")
                if machine is None:
                    return
                result = event.get("result") or machine.device_type
                tone = "muted" if result == "device unknown" else "ok"
                self._emit(
                    state, f"  {machine.ip} identified as: {result}", tone
                )
                self._publish(state, "tool_refresh", session=session_id)

        service = ScannerService(
            emit=emit_event,
            allowed_network=scan_network,
            identify_once=True,
        )

        passive = None
        try:
            scanner = ActiveScanner(
                on_host_callback=service.on_host_discovered,
                interface_name=interface,
                scan_network=scan_network,
            )
            state.engine = scanner
            self._emit(
                state,
                f"Interface: {interface}  Network: {network}  "
                f"Scan: {scan_network}  "
                f"Nmap: {'enabled' if scanner.has_nmap else 'disabled'}",
                "muted",
            )
            scanner.start()
            # The original active scan also enables the passive mDNS listener.
            try:
                from src.tools.scanner import PassiveMDNSScanner
                from src.tools.scanner.mdns import _check_permission

                if _check_permission():
                    passive = PassiveMDNSScanner(
                        on_host_callback=service.on_host_discovered
                    )
                    passive.start()
                    self._emit(state, "Passive listening mDNS started", "muted")
            except Exception:
                passive = None
        except Exception as exc:
            self._emit(state, f"Could not start network scan: {exc}", "err")
            return
        while not state.stop_event.wait(0.4):
            pass
        if passive is not None:
            try:
                passive.stop()
            except Exception:
                pass
        try:
            scanner.stop()
        except Exception:
            pass
        self._emit(state, "scanner stopped.", "muted")
        self._publish(state, "tool_refresh", session=session_id)

    def _job_fuzzer(self, state: ToolState, session_id: str, options: dict) -> None:
        from src.tools.fuzz import FuzzEngine
        from src.tools.fuzz.results_db import save_result

        method = str(options.get("mode") or "directory").lower()
        method = {"dir": "directory"}.get(method, method)
        with self._fuzz_lock:
            self._fuzz_results[session_id] = []
        target = str(options.get("target") or "").strip()
        if method == "passive":
            self._job_passive_subdomains(state, session_id, target, options)
            return
        wordlist = self._wordlist(session_id, str(options.get("wordlist") or ""))
        if not wordlist:
            self._emit(state, "Wordlist not found.", "err")
            return
        default_threads = 20 if method == "dns" else 100
        try:
            workers = int(options.get("threads") or default_threads)
        except (TypeError, ValueError):
            workers = default_threads
        workers = max(1, min(200, workers))
        default_scheme = "http" if method == "vhost" else "https"
        scheme = str(options.get("scheme") or default_scheme).lower()
        if scheme not in {"http", "https"}:
            scheme = default_scheme
        port_value = options.get("port")
        if port_value in (None, ""):
            port = 443 if scheme == "https" else 80
        else:
            try:
                port = int(port_value)
            except (TypeError, ValueError):
                port = 443 if scheme == "https" else 80
            if not 1 <= port <= 65535:
                port = 443 if scheme == "https" else 80
        http_method = str(options.get("method") or "GET").upper()
        if http_method not in {"GET", "HEAD"}:
            http_method = "GET"
        follow = bool(options.get("follow")) and method != "vhost"
        profile = str(options.get("impersonate_profile") or "").strip().lower()
        if not profile:
            profile = "chrome" if bool(options.get("impersonate", True)) else "none"
        impersonate = profile not in {"", "none", "urllib", "off"}
        dns_only = bool(options.get("dns_only", False)) and method == "dns"
        timeout = 5.0
        if method in {"dns", "directory", "vhost"}:
            default_timeout = 1.0 if method == "dns" else 5.0
            try:
                timeout = float(
                    options.get("timeout") or default_timeout
                )
            except (TypeError, ValueError):
                timeout = default_timeout
            timeout = max(0.05, min(timeout, 120.0))
        show_codes = self._parse_codes(options.get("show_codes"))
        hide_range = self._parse_range(options.get("hide_range"))
        wildcard = bool(options.get("wildcard", True))

        target_ip = None
        url_template = str(options.get("url") or "").strip() or None
        url_path = None
        url_query = ""
        if method in {"directory", "vhost"} and "://" in target:
            parsed = urlparse(target)
            if parsed.hostname:
                if parsed.scheme in ("http", "https"):
                    if parsed.scheme != scheme and not parsed.port:
                        old_default = 443 if scheme == "https" else 80
                        if port == old_default:
                            port = 443 if parsed.scheme == "https" else 80
                    scheme = parsed.scheme
                if parsed.port:
                    port = parsed.port
                target = parsed.hostname
                if method == "directory":
                    url_path = parsed.path or ""
                    if "FUZZ" not in url_path:
                        url_path = (
                            f"{url_path.rstrip('/')}/FUZZ"
                            if url_path
                            else "/FUZZ"
                        )
                    if parsed.query:
                        url_query = f"?{parsed.query}"
        if method in {"directory", "vhost"}:
            target_ip = self.console._lookup_scan_ip(target)
            if not target_ip:
                self._emit(state, f"Could not resolve fuzzer target: {target}", "err")
                return
        if method == "directory":
            host = target or target_ip
            default_port = 443 if scheme == "https" else 80
            authority = host if port == default_port else f"{host}:{port}"
            path = url_path if url_path is not None else "/FUZZ"
            if "FUZZ" not in path:
                path = f"{path.rstrip('/')}/FUZZ"
            url_template = f"{scheme}://{authority}{path}{url_query}"
        if method == "vhost" and scheme == "https":
            self._emit(
                state,
                "Warning: scheme https not recommended for VHOST brute; "
                "use http when possible.",
                "warn",
            )

        done = threading.Event()

        def on_result(text, color=None):
            self._emit_block(state, text, color)

        def on_found(word, display):
            try:
                save_result(method, target, word, display)
            except Exception:
                pass
            record = {
                "method": method,
                "target": target,
                "word": word,
                "display": display,
            }
            if method == "directory" and url_template:
                record["url"] = url_template.replace("FUZZ", word)
            with self._fuzz_lock:
                self._fuzz_results.setdefault(session_id, []).append(record)

        def on_progress_detail(cur, total, found, timeouts):
            with state.lock:
                state.timeouts = int(timeouts or 0)
            self._publish(
                state,
                "tool_progress",
                job="fuzzer",
                current=cur,
                total=total,
                found=found,
                timeouts=int(timeouts or 0),
            )

        def on_done(found):
            done.set()

        engine = FuzzEngine(
            target=target if method != "directory" else (target_ip or target),
            wordlist_path=wordlist,
            method=method,
            target_ip=target_ip,
            url_template=url_template,
            scheme=scheme,
            workers=workers,
            http_method=http_method,
            follow_redirects=follow,
            show_codes=show_codes,
            hide_size_range=hide_range,
            impersonate=impersonate,
            impersonate_profile=profile,
            dns_only=dns_only,
            timeout=timeout,
            port=port if method in {"directory", "vhost"} else None,
            on_result=on_result,
            on_found=on_found,
            on_progress_detail=on_progress_detail,
            on_done=on_done,
        )
        # Expose the engine before the wildcard probe so Stop can interrupt
        # the DNS resolution instead of waiting for its timeout.
        state.engine = engine
        if state.stop_event.is_set():
            self._emit(state, "Fuzzer stopped", "muted")
            return
        if wildcard:
            self._emit(state, "Checking wildcard…", "muted")
            hit, info = engine.check_wildcard()
            if state.stop_event.is_set():
                self._emit(state, "Fuzzer stopped", "muted")
                return
            if info.get("error"):
                self._emit(state, f"Wildcard test skipped: {info['error']}", "warn")
            elif hit:
                if dns_only:
                    addresses = ", ".join(info.get("addresses") or []) or "(none)"
                    self._emit(
                        state,
                        f"Wildcard DNS detected ({addresses}); "
                        "results matching those IPs will be filtered.",
                        "warn",
                    )
                elif method == "vhost":
                    self._emit(
                        state,
                        "Wildcard vhost detected: random Host returned "
                        f"status {info.get('status')} / "
                        f"{info.get('length', 0)} bytes. "
                        "Adjust Show codes or Hide size range so that "
                        "response is excluded, then retry.",
                        "warn",
                    )
                    return
                else:
                    self._emit(
                        state,
                        "Wildcard detected: random request returned "
                        f"status {info.get('status')} / {info.get('length', 0)} bytes. "
                        "Adjust Show codes or Hide size range and retry.",
                        "err",
                    )
                    return
            else:
                self._emit(state, "Wildcard test passed.", "muted")
        engine.start()
        if not self._wait(state, done):
            engine.stop()
            self._emit(state, "Fuzzer stopped", "muted")
        self._publish(state, "tool_refresh", session=session_id)

    def _job_passive_subdomains(
        self,
        state: ToolState,
        session_id: str,
        target: str,
        options: dict,
    ) -> None:
        from passive_recon import collect

        groups = (
            ("ct", "source_ct"),
            ("pdns", "source_pdns"),
            ("archives", "source_archives"),
            ("dns", "source_dns"),
            ("tls", "source_tls"),
            ("reverse", "source_reverse"),
        )
        enabled = {
            group
            for group, key in groups
            if bool(options.get(key, True))
        }
        if not enabled:
            self._emit(state, "Select at least one passive source.", "warn")
            return

        def short_error(error: str) -> str:
            text = str(error or "")
            match = re.search(r"\b(\d{3})\s+(?:Client|Server) Error", text)
            if match:
                return match.group(1)
            lowered = text.lower()
            if "timed out" in lowered or "timeout" in lowered:
                return "timeout"
            if "ssl" in lowered or "certificate" in lowered:
                return "TLS error"
            return text[:100]

        def on_source(label: str, entries, error: str, total: int) -> None:
            if state.stop_event.is_set():
                return
            if error:
                self._emit(
                    state,
                    f"  [{label}] unavailable ({short_error(error)})",
                    "warn",
                )
                return
            if entries:
                header = f"  [{label}] {total}"
                if len(entries) != total:
                    header += f" ({len(entries)} new)"
                self._emit(state, header, "muted")
                for item in entries:
                    ip = item.get("ip") or "—"
                    self._emit(
                        state, f"    {item['name']}  {ip}", "ok"
                    )
            else:
                self._emit(state, f"  [{label}] 0", "muted")

        with self.console._tracked("Subdomains", target):
            root, results, errors = collect(
                target,
                enabled,
                stop_event=state.stop_event,
                on_source=on_source,
            )
        if state.stop_event.is_set():
            self._emit(state, "subdomains stopped.", "muted")
            return
        if not results:
            self._emit(state, "No passive subdomains found.", "warn")
            return

        for item in results:
            record = {
                "method": "passive",
                "target": root,
                "subdomain": item["name"],
                "word": item["name"],
                "display": item["name"],
                "ip": item.get("ip") or "",
                "sources": item["sources"],
            }
            with self._fuzz_lock:
                self._fuzz_results.setdefault(session_id, []).append(record)

        self._emit(
            state,
            f"[+] Passive: {len(results)} subdomains.",
            "muted",
        )
        self._publish(state, "tool_refresh", session=session_id)

    def _job_webrecorder(self, state: ToolState, session_id: str, options: dict) -> None:
        from src.tools.webrecorder import Recorder, find_browsers

        target = str(options.get("url") or options.get("target") or "").strip()
        name = str(options.get("name") or "").strip() or target
        scope = str(options.get("scope") or "").strip() or None
        browser = str(options.get("browser") or "").strip()
        browsers = find_browsers()
        if not browsers:
            self._emit(state, "No supported Chromium browser found.", "err")
            return
        if not browser or not os.path.isfile(browser):
            browser = next(
                (
                    path
                    for path, label in browsers.items()
                    if label == "Google Chrome"
                ),
                None,
            ) or sorted(browsers.keys())[0]
        if (
            hasattr(os, "geteuid")
            and os.geteuid() == 0
            and browser.startswith("/snap/")
        ):
            chrome = next(
                (
                    path
                    for path, label in browsers.items()
                    if label == "Google Chrome"
                ),
                None,
            )
            if chrome:
                browser = chrome

        def on_log(text, color=None):
            self._emit_block(state, text, color)

        recorder = Recorder(
            target,
            browser,
            on_log=on_log,
            navigation_name=name,
            scope=scope,
        )
        state.engine = recorder
        recorder.start()
        while recorder.is_running() and not state.stop_event.wait(0.4):
            pass
        if state.stop_event.is_set():
            try:
                recorder.stop()
                recorder.kill_browser()
            except Exception:
                pass
            self._emit(state, "Webrecorder stopped", "muted")
        self._publish(state, "tool_refresh", session=session_id)

    def _job_bruteforce(self, state: ToolState, session_id: str, options: dict) -> None:
        protocol = str(options.get("protocol") or "ssh").lower()
        if protocol == "kerberos":
            self._bruteforce_kerberos(state, session_id, options)
            return

        from src.machines import credential_db
        from src.tools.bruteforce import BruteForceEngine
        from src.tools.bruteforce.people_users import usernames_from_people

        target = str(options.get("target") or "").strip()
        ip, _machine = self.console._resolve_scan_target(target)
        if not ip:
            self._emit(state, f"Could not resolve bruteforce target: {target}", "err")
            return
        defaults = {
            "ftp": 21,
            "ssh": 22,
            "smb": 445,
            "rdp": 3389,
            "ldap": 389,
            "mssql": 1433,
            "mysql": 3306,
            "pgsql": 5432,
        }
        port = int(options.get("port") or defaults.get(protocol, 0))
        user_src = str(options.get("user_src") or "inventory").lower()
        pass_src = str(options.get("pass_src") or "inventory").lower()
        users = userlist = None
        passwords = passlist = None

        if user_src == "inventory":
            try:
                users = credential_db.load_usernames()
            except Exception:
                users = []
        elif user_src == "people":
            users = usernames_from_people()
        else:
            userlist = self._wordlist(session_id, str(options.get("user_file") or ""))
        if not users and not userlist:
            self._emit(state, "No users available.", "err")
            return

        if pass_src == "inventory":
            try:
                passwords = credential_db.load_passwords()
            except Exception:
                passwords = []
        else:
            passlist = self._wordlist(session_id, str(options.get("pass_file") or ""))
        if not passwords and not passlist:
            self._emit(state, "No passwords available.", "err")
            return

        user_desc = userlist or f"{len(users or [])} from inventory"
        pass_desc = passlist or f"{len(passwords or [])} from inventory"
        if user_src == "people":
            user_desc = f"{len(users or [])} from people/DICMA"
        self._emit(state, f"{protocol.upper()} {ip}:{port}  users={user_desc} passwords={pass_desc}", "muted")
        done = threading.Event()

        def on_result(text, color=None):
            self._emit_block(state, text, color)
            if "Done." in str(text):
                done.set()

        def on_progress(cur, total):
            self._publish(state, "tool_progress", job="bruteforce", current=cur, total=total)

        def on_found(proto, tgt, p, user, pwd):
            try:
                credential_db.save_credential(
                    user,
                    pwd,
                    domain="",
                    password_origin=f"{proto} bruteforce",
                )
                credential_db.save_user(user)
            except Exception:
                pass
            self._emit(state, f"[+] {proto.upper()} {tgt}:{p} — {user}:{pwd}", "ok")
            self._publish(state, "tool_refresh", session=session_id)

        engine = BruteForceEngine(
            target=ip,
            port=port,
            protocol=protocol,
            userlist=userlist,
            passlist=passlist,
            users=users,
            passwords=passwords,
            on_result=on_result,
            on_progress=on_progress,
            on_found=on_found,
            workers=max(1, min(50, int(options.get("threads") or 10))),
        )
        state.engine = engine
        engine.start()
        if not self._wait(state, done):
            engine.stop()
            self._emit(state, "Bruteforce stopped", "muted")
        self._publish(state, "tool_refresh", session=session_id)

    def _bruteforce_kerberos(self, state: ToolState, session_id: str, options: dict) -> None:
        from src.machines import credential_db
        from src.tools.bruteforce import KerberosEngine
        from src.tools.bruteforce.people_users import usernames_from_people

        target = str(options.get("target") or "").strip()
        kdc, _machine = self.console._resolve_scan_target(target)
        if not kdc:
            kdc = target
        domain = str(options.get("kerb_domain") or "").strip().upper()
        mode = str(options.get("kerb_mode") or "userenum").lower()
        if not domain:
            self._emit(state, "Kerberos realm is required.", "err")
            return
        if not kdc:
            self._emit(state, "Select a DC / KDC.", "err")
            return

        users = userlist = None
        passwords = passlist = None
        single_user = ""
        if mode == "userenum":
            src = str(options.get("kerb_user_src") or "inventory").lower()
            if src == "inventory":
                users = credential_db.load_usernames()
            elif src == "people":
                users = usernames_from_people()
            else:
                userlist = self._wordlist(
                    session_id, str(options.get("kerb_user_file") or "")
                )
            if not users and not userlist:
                self._emit(state, "No Kerberos users available.", "err")
                return
        else:
            single_user = str(options.get("kerb_user") or "").strip()
            if not single_user:
                self._emit(state, "Enter the username to brute force.", "err")
                return
            src = str(options.get("kerb_pass_src") or "inventory").lower()
            if src == "inventory":
                passwords = credential_db.load_passwords()
            else:
                passlist = self._wordlist(
                    session_id, str(options.get("kerb_pass_file") or "")
                )
            if not passwords and not passlist:
                self._emit(state, "No Kerberos passwords available.", "err")
                return

        done = threading.Event()

        def on_result(text, color=None):
            self._emit_block(state, text, color)
            if "Done." in str(text):
                done.set()

        def on_progress(cur, total):
            self._publish(state, "tool_progress", job="bruteforce", current=cur, total=total)

        def on_found(user, pwd):
            try:
                credential_db.save_credential(
                    user,
                    pwd,
                    domain=domain,
                    password_origin="kerberos bruteforce",
                )
                credential_db.save_user(user, origin="kerberos bruteforce", domain=domain)
            except Exception:
                pass
            self._emit(state, f"[+] VALID LOGIN: {user}@{domain}:{pwd}", "ok")
            self._publish(state, "tool_refresh", session=session_id)

        def on_valid_user(username, state_name, detail):
            try:
                credential_db.save_user(
                    username, origin="kerberos userenum", domain=domain
                )
            except Exception:
                pass
            self._emit(state, f"[+] VALID USERNAME: {username} ({detail})", "ok")
            self._publish(state, "tool_refresh", session=session_id)

        self._emit(
            state,
            f"Kerberos {mode} · realm {domain} · KDC {kdc}",
            "muted",
        )
        engine = KerberosEngine(
            domain=domain,
            kdc=kdc,
            mode=mode,
            users=users,
            userlist=userlist,
            user=single_user,
            passwords=passwords,
            passlist=passlist,
            workers=max(1, min(500, int(options.get("kerb_threads") or 200))),
            safe=bool(options.get("kerb_safe")),
            on_result=on_result,
            on_progress=on_progress,
            on_found=on_found,
            on_valid_user=on_valid_user,
        )
        state.engine = engine
        engine.start()
        if not self._wait(state, done):
            engine.stop()
            self._emit(state, "Kerberos bruteforce stopped", "muted")
        self._publish(state, "tool_refresh", session=session_id)

    @staticmethod
    def _split_words(value: str) -> list[str]:
        return [
            part.strip()
            for part in re.split(r"[\n,;]+", str(value or ""))
            if part.strip()
        ]

    @staticmethod
    def _parse_codes(value):
        codes = set()
        for part in re.split(r"[\s,]+", str(value or "")):
            try:
                code = int(part)
            except (TypeError, ValueError):
                continue
            if 100 <= code <= 599:
                codes.add(code)
        return codes or None

    @staticmethod
    def _parse_range(value):
        text = str(value or "").strip()
        if not text:
            return None
        if re.fullmatch(r"\d+", text):
            number = int(text)
            return (number, number)
        match = re.match(r"^\s*(\d+)\s*[-:,\s]\s*(\d+)\s*$", text)
        if not match:
            return None
        low, high = int(match.group(1)), int(match.group(2))
        return (min(low, high), max(low, high))

    def _job_hashcat(self, state: ToolState, session_id: str, options: dict) -> None:
        from src.machines.credential_db import save_password
        from src.tools.hashcat import HashcatEngine

        binary = shutil.which("hashcat")
        if not binary:
            self._emit(state, "hashcat binary not found in PATH.", "err")
            return
        mode = str(options.get("mode") or "").strip()
        hash_value = str(options.get("hash") or "").strip()
        wordlist = self._wordlist(session_id, str(options.get("wordlist") or ""))
        mask = str(options.get("mask") or "").strip() or None
        rules = self._file(session_id, str(options.get("rules") or "")) or None
        backend = str(options.get("device") or "").strip()
        if backend not in {"1", "2"}:
            backend = None
        charsets = {
            key: str(options.get(f"cs{key}") or "").strip()
            for key in ("1", "2", "3", "4")
            if str(options.get(f"cs{key}") or "").strip()
        }
        if not hash_value:
            self._emit(state, "No hash supplied.", "err")
            return
        if not wordlist and not mask:
            self._emit(state, "No wordlist or mask supplied.", "err")
            return
        done = threading.Event()

        def on_output(text, color=None):
            self._emit_block(state, text, color)

        def on_status(st):
            self._publish(
                state,
                "tool_progress",
                job="hashcat",
                current=st.get("progress", (0, 0))[0],
                total=st.get("progress", (0, 0))[1],
                speed=st.get("speed", 0),
            )

        def on_cracked(h, plain):
            try:
                save_password(plain)
            except Exception:
                pass
            self._emit(state, f"[+] cracked: {plain}", "ok")

        def on_done(cracked, failed=False):
            if failed:
                self._emit(state, "Hashcat failed.", "err")
            elif cracked:
                self._emit(state, f"Hashcat done. {len(cracked)} cracked.", "muted")
            else:
                self._emit(state, "Hashcat done. No passwords found.", "muted")
            done.set()

        engine = HashcatEngine(
            mode=mode,
            hash_value=hash_value,
            wordlist=wordlist,
            mask=mask,
            rules_file=rules,
            backend=backend,
            custom_charsets=charsets,
            on_output=on_output,
            on_status=on_status,
            on_cracked=on_cracked,
            on_done=on_done,
        )
        state.engine = engine
        engine.start()
        if not self._wait(state, done):
            engine.stop()
            self._emit(state, "Hashcat stopped", "muted")
        self._publish(state, "tool_refresh", session=session_id)

    def _job_dicma(self, state: ToolState, session_id: str, options: dict) -> None:
        mode = str(options.get("mode") or "users").lower()
        detail = "related words" if mode == "related" else mode
        with self.console._tracked("DICMA", detail):
            self._dicma_run(state, session_id, options)

    def _dicma_run(self, state: ToolState, session_id: str, options: dict) -> None:
        from src import elwand_paths
        from src.tools.dicma import engine as dicma

        mode = str(options.get("mode") or "users").lower()
        raw_input = str(options.get("input") or "").strip()
        output = Path(str(options.get("output") or "")).name or "dicma.txt"
        strength = str(options.get("strength") or "normal").lower()
        if bool(options.get("light")):
            strength = "light"
        elif bool(options.get("full")):
            strength = "full"
        light = strength == "light"
        full = strength == "full"

        if mode == "rules":
            out_path = Path(str(elwand_paths.rules_dir())) / output
            source = self._wordlist(
                session_id, str(options.get("dict") or raw_input)
            )
            try:
                if source:
                    suffixes, prefixes, numbers, symbols = dicma.extract_patterns(source)
                    all_suf = list(dict.fromkeys(suffixes + numbers + symbols))
                    all_pre = list(dict.fromkeys(prefixes + numbers + symbols))
                else:
                    all_suf = list(
                        dict.fromkeys(dicma.BASIC_SUFIXS + dicma.NUMERIC_PATTERNS + dicma.SYMBOLIC_PATTERNS)
                    )
                    all_pre = list(
                        dict.fromkeys(dicma.BASIC_PREFIXS + dicma.NUMERIC_PATTERNS + dicma.SYMBOLIC_PATTERNS)
                    )
                rules = dicma.generate_rules(all_suf, all_pre, light=light, full=full)
                dicma.save_list_to_file(rules, str(out_path))
                self._emit(state, f"{len(rules)} rules saved to {out_path}", "muted")
            except Exception as exc:
                self._emit(state, f"DICMA rules failed: {exc}", "err")
            self._publish(state, "tool_refresh", session=session_id)
            return

        out_path = Path(str(elwand_paths.lst_dir())) / output
        try:
            if mode == "users":
                names = self._split_words(raw_input)
                dicma.LIGHT_MODE = light
                dicma.OUTPUT_FILE_BULEAN = True
                dicma.VERBOSE = False
                dicma.RAISE_ON_ERROR = True
                dicma.process_input_user(", ".join(names), str(out_path))
                self._emit(state, f"Users dictionary saved to {out_path}", "muted")
            elif mode == "passwords":
                words = self._split_words(raw_input)
                dict_value = self._wordlist(
                    session_id, str(options.get("dict") or "")
                )
                if dict_value:
                    try:
                        with open(dict_value, encoding="utf-8", errors="replace") as handle:
                            for line in handle:
                                word = line.strip()
                                if word and word not in words:
                                    words.append(word)
                    except OSError:
                        pass
                if not words:
                    self._emit(state, "DICMA passwords need words or a dictionary.", "err")
                    return
                dicma.LIGHT_MODE = light
                dicma.FULL_MODE = full
                dicma.OUTPUT_FILE_BULEAN = True
                dicma.VERBOSE = False
                dicma._NO_MULTIPROC = True
                dicma.RAISE_ON_ERROR = True
                dicma.process_passwd(words, str(out_path))
                self._emit(state, f"Passwords dictionary saved to {out_path}", "muted")
            elif mode == "related":
                from src.llm.client import LLMClient
                from src.llm.config import get_active_model, get_provider, load

                config = load()
                provider = get_provider(config)
                model = get_active_model(config)
                if not provider or not model:
                    self._emit(state, "No LLM provider configured for related words.", "err")
                    return
                words = self._split_words(raw_input)
                parts = [int(x.strip()) for x in str(options.get("n") or "30,10,2").split(",")]
                n1 = parts[0] if len(parts) > 0 else 30
                n2 = parts[1] if len(parts) > 1 else 10
                n3 = parts[2] if len(parts) > 2 else 2
                client = LLMClient(config=config)
                complete = lambda messages, **kw: client.raw_complete(messages, model=model, **kw)
                dicma.RAISE_ON_ERROR = True
                dicma.VERBOSE = False
                expanded = dicma.ml_expand_words(complete, words, n1, n2, n3)
                result = dicma.merge_with_inputs(expanded, words)
                dicma.save_list_to_file(result, str(out_path))
                self._emit(state, f"Related words ({len(result)}) saved to {out_path}", "muted")
        except Exception as exc:
            self._emit(state, f"DICMA failed: {exc}", "err")
        self._publish(state, "tool_refresh", session=session_id)

    def _job_wifioperator(self, state: ToolState, session_id: str, options: dict) -> None:
        from src.tools.scanner import wifi_monitor

        mode = str(options.get("mode") or "scan").lower()
        interface = str(options.get("interface") or "").strip() or None
        if mode == "scan":
            self._emit(state, "Scanning WiFi networks...", "muted")
            try:
                nets = wifi_monitor.scan_networks(interface)
            except Exception as exc:
                self._emit(state, f"WiFi scan failed: {exc}", "err")
                return
            if isinstance(nets, dict):
                values = nets.values()
            elif isinstance(nets, list):
                values = nets
            else:
                values = []
            count = 0
            for net in values:
                if not isinstance(net, dict):
                    continue
                count += 1
                ssid = net.get("ssid") or net.get("essid") or ""
                bssid = net.get("bssid") or ""
                channel = net.get("chan") or net.get("channel") or net.get("freq") or ""
                signal = net.get("signal") or net.get("signal_pct") or ""
                self._emit(
                    state,
                    f"  {ssid or '<hidden>':<28} {bssid:<18} ch {channel}  {signal}",
                    "muted",
                )
            self._emit(state, f"{count} networks", "ok")
            return

        if mode == "deauth":
            bssid = str(options.get("bssid") or "").strip()
            client = str(options.get("client") or "").strip() or None
            count = max(1, min(500, int(options.get("count") or 64)))
            reason = max(1, min(99, int(options.get("reason") or 7)))
            try:
                interval = max(0.0, float(options.get("interval") or 0.005))
            except (TypeError, ValueError):
                interval = 0.005
            rate = max(1, int(options.get("rate") or 2))
            self._emit(
                state,
                f"Deauth {bssid} -> {client or 'broadcast'} on {interface}...",
                "muted",
            )
            try:
                result = wifi_monitor.deauth(
                    bssid,
                    client=client,
                    iface=interface,
                    count=count,
                    reason=reason,
                    interval=interval,
                    rate=rate,
                    channel=int(options.get("channel") or 0) or None,
                )
                if isinstance(result, tuple):
                    ok, message = result
                    self._emit(state, str(message), "muted" if ok else "err")
                else:
                    self._emit(state, str(result or "deauth completed"), "muted")
            except Exception as exc:
                self._emit(state, f"WiFi deauth failed: {exc}", "err")
            return

        from src.tools.scanner import csa_attack

        bssid = str(options.get("bssid") or "").strip()
        client = str(options.get("client") or "").strip() or None
        ssid = str(options.get("ssid") or "").strip()
        channel = int(options.get("channel") or 0)
        opts = {
            "target_chan": int(options.get("target_chan") or 0),
            "attack_window": float(options.get("attack_window") or 8.0),
            "observe_window": float(options.get("observe_window") or 4.0),
            "csa_interval": float(options.get("csa_interval") or 0.02),
            "beacons": int(options.get("beacons") or 1),
            "actions": int(options.get("actions") or 1),
            "count": int(options.get("count") or 3),
            "tx_rate": int(options.get("tx_rate") or 2),
            "duration": float(options.get("duration") or 60.0),
        }
        self._emit(
            state,
            f"CSA pulse {bssid} ch {channel} on {interface}...",
            "muted",
        )
        reserved = False
        try:
            wifi_monitor.reserve_iface(interface)
            reserved = True
            wifi_monitor.wait_iface_released(interface, timeout=20.0)
            summary = csa_attack.csa_pulse(
                interface,
                bssid=bssid,
                client=client,
                ssid=ssid,
                channel=channel,
                targets=[(bssid, channel)] if bssid and channel else None,
                on_log=lambda message, color="info": self._emit(
                    state, message, _tone(color)
                ),
                stop_event=state.stop_event,
                **opts,
            )
            if summary.get("handshakes"):
                self._emit(
                    state,
                    f"[+] Handshake captured -> {summary.get('hc22000') or 'handshakes'}",
                    "ok",
                )
            elif not summary.get("ok"):
                self._emit(
                    state,
                    f"[!] {summary.get('reason') or 'CSA attack failed'}",
                    "err",
                )
            else:
                self._emit(state, "CSA attack done. No handshake captured.", "muted")
        except Exception as exc:
            self._emit(state, f"CSA attack failed: {exc}", "err")
        finally:
            if reserved:
                try:
                    wifi_monitor.release_iface(interface)
                except Exception:
                    pass
