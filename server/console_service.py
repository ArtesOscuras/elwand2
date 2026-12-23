"""Headless executor for the real Elwand console tools.

The new UI console is not just a text parser: ``use tcpscan`` and the other
active tools must run against the same session databases as the original
engine. This module runs those jobs in background threads and publishes their
output through an SSE hub so the React console can stream results.
"""

from __future__ import annotations

import re
import shlex
import socket
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager
from pathlib import Path

from agent_service import AgentEventHub


def _line(text, tone="muted"):
    return {"text": str(text), "tone": tone}


class ConsoleState:
    def __init__(self):
        self.hub = AgentEventHub()
        self.running = ""
        self.stop_event = threading.Event()
        self.lock = threading.Lock()


class ConsoleService:
    def __init__(self, store, engine_lock=None, agent=None):
        self.store = store
        self.agent = agent
        self._states: dict[str, ConsoleState] = {}
        self._state_lock = threading.Lock()
        self._engine_lock = engine_lock or threading.RLock()

    def _state(self, session_id: str) -> ConsoleState:
        with self._state_lock:
            state = self._states.get(session_id)
            if state is None:
                state = ConsoleState()
                self._states[session_id] = state
            return state

    def hub(self, session_id: str) -> AgentEventHub:
        return self._state(session_id).hub

    def status(self, session_id: str) -> dict:
        state = self._state(session_id)
        with state.lock:
            return {
                "running": state.running,
                "last_seq": state.hub.head(),
            }

    def stop(self, session_id: str) -> dict:
        state = self._state(session_id)
        with state.lock:
            job = state.running
        if not job:
            return {"ok": True, "lines": [_line("Nothing is running.", "muted")]}
        state.stop_event.set()
        return {"ok": True, "lines": [_line(f"{job} stopped.", "muted")]}

    def execute(self, session_id: str, command_line: str) -> dict:
        try:
            parts = shlex.split(command_line)
        except ValueError as exc:
            return {"ok": False, "lines": [_line(f"Invalid command: {exc}", "err")]}
        if not parts:
            return {"ok": True, "lines": []}
        command = parts[0].lower()
        if command == "compact":
            if len(parts) > 1:
                return {"ok": True, "lines": [_line("Usage: compact", "warn")]}
            return self._start_compact(session_id)
        if command == "use":
            if len(parts) < 2:
                return {
                    "ok": True,
                    "lines": [
                        _line(
                            "Usage: use <scanner|port-inspector|fuzzer|browser|"
                            "nslookup|ping|tcpscan|udpscan|bannergrab|whatweb|"
                            "bruteforce|hashcat|dicma|wifioperator> ...",
                            "warn",
                        )
                    ],
                }
            tool = parts[1].lower()
            return self._start_tool(session_id, tool, parts[2:], command_line)
        if command in {
            "tcpscan",
            "udpscan",
            "ping",
            "nslookup",
            "bannergrab",
            "port-inspector",
            "whatweb",
        }:
            return self._start_tool(session_id, command, parts[1:], command_line)
        return {
            "ok": False,
            "lines": [_line(f"{command} is not handled by the active console.", "warn")],
        }

    def _start_compact(self, session_id: str) -> dict:
        state = self._state(session_id)
        if self.agent is not None:
            try:
                agent_status = self.agent.status(session_id)
            except Exception:
                agent_status = {}
            if agent_status.get("running"):
                return {
                    "ok": False,
                    "lines": [
                        _line("Cannot compact while a turn is running.", "warn")
                    ],
                }
            if agent_status.get("compacting"):
                return {
                    "ok": False,
                    "lines": [_line("Compaction already in progress.", "warn")],
                }
        with state.lock:
            if state.running:
                return {
                    "ok": False,
                    "lines": [
                        _line(f"{state.running} is already running.", "warn")
                    ],
                }
            state.running = "compact"
            state.stop_event = threading.Event()
        thread = threading.Thread(
            target=self._run_compaction_job,
            args=(session_id,),
            name="elwand-console-compact",
            daemon=True,
        )
        thread.start()
        return {"ok": True, "running": True, "job": "compact", "lines": []}

    def _run_compaction_job(self, session_id: str) -> None:
        state = self._state(session_id)
        hub = state.hub
        try:
            if self.agent is None:
                raise RuntimeError("Compaction service is not available.")
            try:
                hub = self.agent.hub(session_id)
            except Exception:
                hub = state.hub
            ok = self.agent.compact_now(
                session_id,
                force=True,
                stop_event=state.stop_event,
                hub=hub,
                emit=lambda text, tone: self._emit(state, text, tone),
            )
            if not ok and state.stop_event.is_set():
                self._emit(state, "Compaction stopped.", "muted")
        except Exception as exc:  # noqa: BLE001
            self._emit(state, f"Compaction error: {exc}", "err")
            try:
                hub.publish(
                    "compaction_end",
                    ok=False,
                    error=str(exc),
                    message=f"Compaction error: {exc}",
                )
            except Exception:
                pass
        finally:
            with state.lock:
                state.running = ""
            self._publish(state, "console_done", job="compact")
            self._publish_refresh(state, session_id)
            self.store.invalidate(session_id)

    def _start_tool(self, session_id: str, tool: str, args: list[str], raw: str) -> dict:
        state = self._state(session_id)
        if args and args[0].lower() in {"stop", "cancel"}:
            return self.stop(session_id)

        if tool not in {
            "scanner",
            "tcpscan",
            "udpscan",
            "ping",
            "nslookup",
            "bannergrab",
            "port-inspector",
            "whatweb",
            "browser",
        }:
            return {
                "ok": True,
                "lines": [
                    _line(
                        f"{tool} is not available in this console yet. "
                        "Use the agent prompt for that workflow.",
                        "warn",
                    )
                ],
            }

        if not args and tool != "browser":
            usage = {
                "scanner": "Usage: use scanner ip <ip|id|domain> | use scanner <ip|id|domain>",
                "tcpscan": "Usage: use tcpscan <ip|id|domain> | use tcpscan stop",
                "udpscan": "Usage: use udpscan <ip|id|domain> | use udpscan stop",
                "ping": "Usage: use ping <ip|id|domain>",
                "nslookup": "Usage: use nslookup <domain|ip|id>",
                "bannergrab": "Usage: use bannergrab <ip|id> <port>",
                "port-inspector": "Usage: use port-inspector <ip|id> <port>",
                "whatweb": "Usage: use whatweb <ip|id|domain> [port]",
            }[tool]
            return {"ok": True, "lines": [_line(usage, "warn")]}

        if tool in {"bannergrab", "port-inspector"}:
            if len(args) < 2:
                return {
                    "ok": True,
                    "lines": [_line(f"Usage: use {tool} <ip|id> <port>", "warn")],
                }
            try:
                port = int(args[1])
            except (TypeError, ValueError):
                return {"ok": True, "lines": [_line("Invalid port number.", "err")]}
            if not 1 <= port <= 65535:
                return {"ok": True, "lines": [_line("Port must be 1-65535.", "err")]}
            args = [args[0], str(port)]
        elif tool == "whatweb" and len(args) > 1:
            try:
                port = int(args[1])
            except (TypeError, ValueError):
                return {"ok": True, "lines": [_line("Invalid port number.", "err")]}
            if not 1 <= port <= 65535:
                return {"ok": True, "lines": [_line("Port must be 1-65535.", "err")]}
            args = [args[0], str(port)]

        target = args[0] if args else ""
        state.lock.acquire()
        try:
            if state.running:
                return {
                    "ok": False,
                    "lines": [_line(f"{state.running} is already running.", "warn")],
                }
            state.running = tool
            state.stop_event.clear()
            initial = self._initial_line(tool, target, args)
            thread = threading.Thread(
                target=self._run_job,
                args=(session_id, tool, tool, args),
                name=f"elwand-console-{tool}",
                daemon=True,
            )
            thread.start()
        finally:
            state.lock.release()
        return {
            "ok": True,
            "running": True,
            "job": tool,
            "lines": [_line(initial, "muted")] if initial else [],
        }

    @staticmethod
    def _initial_line(tool: str, target: str, args: list[str]) -> str:
        if tool == "browser":
            return f"Opening shared browser{f' at {target}' if target else ''}..."
        return f"{tool} started"

    def _job_browser(self, state: ConsoleState, session_id: str, target: str = "") -> None:
        from browser_bridge import run_shared_browser_session

        def emit(text: str) -> None:
            self._emit(state, text, "muted")

        run_shared_browser_session(state, target, emit)

    def _run_job(self, session_id: str, job: str, tool: str, args: list[str]) -> None:
        state = self._state(session_id)
        try:
            with self._engine_lock:
                self._prepare(session_id)
            from src.machines import store as machine_store

            try:
                method = getattr(self, "_job_" + tool.replace("-", "_"))
                method(state, session_id, *args)
            finally:
                with self._engine_lock:
                    try:
                        machine_store.save()
                    except Exception:
                        pass
        except Exception as exc:
            self._emit(state, f"{job} error: {exc}", "err")
        finally:
            with state.lock:
                state.running = ""
            self._publish(state, "console_done", job=job)
            self._publish(state, "console_refresh", session=session_id)
            self.store.invalidate(session_id)

    def _prepare(self, session_id: str) -> None:
        from src import elwand_paths
        from src.machines import store as machine_store

        directory = self.store.session_dir(session_id)
        if not directory.is_dir():
            raise ValueError(f"Session not found: {session_id}")
        elwand_paths.set_session_dir(directory)
        machine_store.load()

    def _emit(self, state: ConsoleState, text: str, tone: str = "muted") -> None:
        line = {"text": str(text), "tone": tone}
        # Console jobs can be driven from a ToolState (for example the
        # scanner's TCP/UDP tabs). Keep their history so closing and
        # reopening the tool window restores the output.
        history_lock = getattr(state, "history_lock", None)
        if history_lock is not None:
            with history_lock:
                state.lines.append(line)
                if len(state.lines) > 2000:
                    state.lines = state.lines[-2000:]
        state.hub.publish("console_line", text=str(text), tone=tone)

    @contextmanager
    def _tracked(self, name: str, detail: str):
        """Mirror the original GUI's ``_tracked_thread`` process entry."""
        from src import process_registry

        process_id = process_registry.register(name, detail=detail)
        try:
            yield
        finally:
            process_registry.finish(process_id)

    def _publish(self, state: ConsoleState, event_type: str, **data) -> None:
        state.hub.publish(event_type, **data)

    def _publish_refresh(self, state: ConsoleState, session_id: str) -> None:
        state.hub.publish("console_refresh", session=session_id)

    def _lookup_scan_ip(self, target: str) -> str:
        """Resolve a target to an IPv4 address without creating any entity."""
        from src.machines import domain_db, store as machine_store
        from src import elwand_paths, entity_ids

        target = str(target or "").strip()
        if not target:
            return ""
        try:
            session_dir = Path(elwand_paths.active_session_dir())
            canon = entity_ids.canonical(session_dir, target)
            if canon:
                info = entity_ids.lookup(session_dir, canon)
                if info:
                    category = str(info.get("category") or "")
                    key = str(info.get("object_key") or "")
                    prefix = category + ":"
                    value = key[len(prefix):] if key.startswith(prefix) else key
                    if category in ("machine", "domain", "subdomain") and value:
                        target = value
        except Exception:
            pass
        ipv4 = r"^\d+\.\d+\.\d+\.\d+$"
        if re.match(ipv4, target):
            return target
        if re.match(r"^\d+$", target):
            machine = machine_store.get_by_id(int(target))
            if machine is None:
                for item in machine_store.get_all():
                    if item.id == int(target):
                        machine = item
                        break
            return machine.ip if machine is not None else ""
        try:
            if domain_db.exists(target):
                for row in domain_db.load_domain_machines(target):
                    candidate = str(row.get("machine_ip") or "")
                    if candidate and re.match(ipv4, candidate):
                        return candidate
        except Exception:
            pass
        try:
            info = socket.getaddrinfo(
                target, None, socket.AF_INET, socket.SOCK_STREAM
            )
            return info[0][4][0] if info else ""
        except Exception:
            return ""

    def _resolve_scan_target(self, target: str):
        from src.machines import domain_db, machine_db, store as machine_store
        from src import elwand_paths, entity_ids

        target = str(target or "").strip()
        try:
            session_dir = Path(elwand_paths.active_session_dir())
            canon = entity_ids.canonical(session_dir, target)
            if canon:
                info = entity_ids.lookup(session_dir, canon)
                if info:
                    category = str(info.get("category") or "")
                    key = str(info.get("object_key") or "")
                    prefix = category + ":"
                    value = key[len(prefix):] if key.startswith(prefix) else key
                    if category in ("machine", "domain", "subdomain") and value:
                        target = value
        except Exception:
            pass
        ip = self._lookup_scan_ip(target)
        if not ip:
            return None, None
        machine = machine_store.get(ip)
        if machine is None:
            machine = machine_store.add_or_update(ip=ip, method="scan")
            machine.device_type = "device unknown"
            try:
                machine_db.save_machine_info(machine)
                machine_store.save()
            except Exception:
                pass
        if not re.match(r"^\d+\.\d+\.\d+\.\d+$", target) and not re.match(
            r"^\d+$", target
        ):
            try:
                domain_db.init_or_update(target, machine.id, machine.ip, "scan")
            except Exception:
                pass
        return ip, machine

    def _resolve_machine(self, target: str):
        from src.machines import store as machine_store
        from src import elwand_paths, entity_ids

        target = str(target or "").strip()
        if not target:
            return None
        try:
            session_dir = Path(elwand_paths.active_session_dir())
            canon = entity_ids.canonical(session_dir, target)
            if canon:
                info = entity_ids.lookup(session_dir, canon)
                if info and info.get("category") == "machine":
                    key = str(info.get("object_key") or "")
                    value = key[len("machine:"):] if key.startswith("machine:") else key
                    if value:
                        target = value
        except Exception:
            pass
        if re.match(r"^\d+$", target):
            machine = machine_store.get_by_id(int(target))
            if machine is not None:
                return machine
        machine = machine_store.get(target)
        if machine is not None:
            return machine
        ip, machine = self._resolve_scan_target(target)
        return machine

    def _job_scanner(self, state: ConsoleState, session_id: str, *args) -> None:
        from src.gui.app import _do_scan_ip

        if not args:
            self._emit(
                state,
                "Usage: use scanner <interface|ip|id|domain> | use scanner stop",
                "warn",
            )
            return
        sub = str(args[0]).lower()
        if sub in {"stop", "cancel"}:
            self._emit(state, "No active network scan is running.", "warn")
            return
        if sub == "ip":
            if len(args) < 2:
                self._emit(state, "Usage: use scanner ip <ip|id|domain>", "warn")
                return
            target = args[1]
        else:
            target = args[0]

        if self._scanner_interface(state, session_id, target):
            return

        ip, _machine = self._resolve_scan_target(target)
        if not ip:
            self._emit(state, f"Could not resolve {target}.", "err")
            return
        with self._tracked("Host identify", ip):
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
            self._publish_refresh(state, session_id)

    def _scanner_interface(
        self, state: ConsoleState, session_id: str, interface: str
    ) -> bool:
        # Run a network-wide active scan when target is a local interface.
        try:
            from src.network_iface import AF_INET, ifaddresses
        except Exception:
            return False
        addrs = ifaddresses(interface).get(AF_INET)
        if not addrs:
            return False
        iface_ip = addrs[0]["addr"]
        netmask = addrs[0]["netmask"]

        from src.tools.scanner.active import ActiveScanner, effective_scan_network

        scan_network = effective_scan_network(iface_ip, netmask)

        from src.machines import store as machine_store
        from src.services.scanner_service import ScannerService

        import src.machines

        src.machines.interface_name = interface
        src.machines.interface_ip = iface_ip

        def emit_event(event):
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
                self._emit(state, label, "ok")
                self._publish_refresh(state, session_id)
                return
            if kind == "identify_result":
                machine = event.get("machine")
                if machine is None:
                    return
                result = event.get("result") or machine.device_type
                tone = "muted" if result == "device unknown" else "ok"
                self._emit(state, f"  {machine.ip} identified as: {result}", tone)
                self._publish_refresh(state, session_id)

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
            )
            scanner.start()
            try:
                from src.tools.scanner import PassiveMDNSScanner
                from src.tools.scanner.mdns import _check_permission

                if _check_permission():
                    passive = PassiveMDNSScanner(
                        on_host_callback=service.on_host_discovered
                    )
                    passive.start()
            except Exception:
                passive = None
        except Exception as exc:
            self._emit(state, f"Could not start network scan: {exc}", "err")
            return True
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
        try:
            machine_store.save()
        except Exception:
            pass
        self._publish_refresh(state, session_id)
        return True

    def _job_tcpscan(self, state: ConsoleState, session_id: str, target: str) -> None:
        from src.gui.app import _TCP_SCAN_PORTS, _do_tcp_scan_common
        from src.machines import machine_db

        ip, machine = self._resolve_scan_target(target)
        if not ip or machine is None:
            self._emit(state, f"Could not resolve scan target: {target}", "err")
            return
        with self._tracked("TCP scan", ip):
            all_ports: set[int] = set()

            common = _do_tcp_scan_common(ip)
            if common:
                all_ports.update(common)
                machine_db.save_tcp_ports(machine.id, sorted(common))
                for port in common:
                    self._emit(state, f"  {ip}  port {port} open", "ok")
                self._publish_refresh(state, session_id)

            if state.stop_event.is_set():
                if getattr(state, "history_lock", None) is not None:
                    self._emit(state, "tcpscan stopped.", "muted")
                return

            self._emit(
                state,
                f"TCP common ports ({len(_TCP_SCAN_PORTS)}) done. "
                "Continuing full scan (65535)...",
                "muted",
            )
            remaining = [
                port for port in range(1, 65536) if port not in set(_TCP_SCAN_PORTS)
            ]

            def on_port(port: int) -> None:
                if port not in all_ports:
                    all_ports.add(port)
                    machine_db.save_tcp_port(machine.id, port)
                self._emit(state, f"  {ip}  port {port} open", "ok")

            self._tcp_connect_scan(ip, remaining, state.stop_event, on_port)
            if state.stop_event.is_set():
                if getattr(state, "history_lock", None) is not None:
                    self._emit(state, "tcpscan stopped.", "muted")
            else:
                self._emit(
                    state,
                    f"TCP scan {ip} finished (65535 ports): {len(all_ports)} open",
                    "muted",
                )

    def _tcp_connect_scan(self, ip: str, ports: list[int], stop_event, on_port) -> None:
        def check(port: int) -> None:
            if stop_event.is_set():
                return
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(1.0)
            try:
                if sock.connect_ex((ip, port)) == 0:
                    on_port(port)
            except OSError:
                pass
            finally:
                sock.close()

        executor = ThreadPoolExecutor(max_workers=200)
        try:
            futures = [executor.submit(check, port) for port in ports]
            for future in as_completed(futures):
                if stop_event.is_set():
                    break
                try:
                    future.result()
                except Exception:
                    pass
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    def _job_udpscan(self, state: ConsoleState, session_id: str, target: str) -> None:
        from src.gui.app import _UDP_SCAN_PORTS, _do_udp_scan_common
        from src.machines import machine_db

        ip, machine = self._resolve_scan_target(target)
        if not ip or machine is None:
            self._emit(state, f"Could not resolve scan target: {target}", "err")
            return
        with self._tracked("UDP scan", ip):
            all_ports: set[int] = set()

            common = _do_udp_scan_common(ip)
            if common:
                all_ports.update(common)
                machine_db.save_udp_ports(machine.id, sorted(common))
                for port in common:
                    self._emit(state, f"  {ip}  UDP {port} open", "ok")
                self._publish_refresh(state, session_id)

            if state.stop_event.is_set():
                if getattr(state, "history_lock", None) is not None:
                    self._emit(state, "udpscan stopped.", "muted")
                return

            self._emit(
                state,
                f"UDP common ports ({len(_UDP_SCAN_PORTS)}) done. "
                "Continuing full scan (65535)...",
                "muted",
            )
            remaining = [
                port for port in range(1, 65536) if port not in set(_UDP_SCAN_PORTS)
            ]

            def on_port(port: int) -> None:
                if port not in all_ports:
                    all_ports.add(port)
                    machine_db.save_udp_port(machine.id, port)
                self._emit(state, f"  {ip}  UDP {port} open", "ok")

            self._udp_connect_scan(ip, remaining, state.stop_event, on_port)
            if state.stop_event.is_set():
                if getattr(state, "history_lock", None) is not None:
                    self._emit(state, "udpscan stopped.", "muted")
            else:
                self._emit(
                    state,
                    f"UDP scan {ip} finished (65535 ports): {len(all_ports)} open",
                    "muted",
                )

    def _udp_connect_scan(self, ip: str, ports: list[int], stop_event, on_port) -> None:
        def check(port: int) -> None:
            if stop_event.is_set():
                return
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.settimeout(1.5)
            try:
                sock.sendto(b"", (ip, port))
                sock.recvfrom(1024)
                on_port(port)
            except (socket.timeout, ConnectionRefusedError, OSError):
                pass
            finally:
                sock.close()

        executor = ThreadPoolExecutor(max_workers=100)
        try:
            futures = [executor.submit(check, port) for port in ports]
            for future in as_completed(futures):
                if stop_event.is_set():
                    break
                try:
                    future.result()
                except Exception:
                    pass
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    def _job_ping(self, state: ConsoleState, session_id: str, target: str) -> None:
        from src.gui.app import _do_ping

        ip, _machine = self._resolve_scan_target(target)
        if not ip:
            self._emit(state, f"Could not resolve ping target: {target}", "err")
            return
        with self._tracked("Ping", ip):
            result = _do_ping(ip)
            if result is None:
                self._emit(state, f"{ip}: no response", "warn")
            else:
                rtt_ms, ttl = result
                suffix = f"  ttl={ttl}" if ttl is not None else ""
                self._emit(state, f"{ip}: time={rtt_ms:.1f}ms{suffix}", "muted")

    def _job_nslookup(self, state: ConsoleState, session_id: str, target: str) -> None:
        from src.gui.app import _do_nslookup
        from src.machines import store as machine_store

        value = str(target or "").strip()
        if re.match(r"^\d+$", value):
            machine = machine_store.get_by_id(int(value))
            if machine is None:
                self._emit(state, f"No machine with ID #{value}", "warn")
                return
            value = machine.ip
        with self._tracked("Nslookup", value):
            for line in str(_do_nslookup(value)).splitlines():
                self._emit(state, line, "muted")

    def _job_bannergrab(self, state: ConsoleState, session_id: str, target: str, port: str) -> None:
        from src.gui.app import _do_bannergrab

        machine = self._resolve_machine(target)
        if machine is None:
            self._emit(state, f"No machine found for: {target}", "warn")
            return
        port_number = int(port)
        with self._tracked("Banner grab", f"{machine.ip}:{port_number}"):
            text = _do_bannergrab(machine.ip, port_number)
            if text is None:
                self._emit(state, f"Bannergrab {machine.ip}:{port_number} failed", "err")
                return
            if not str(text).strip():
                self._emit(state, f"Bannergrab {machine.ip}:{port_number}: no response", "warn")
                return
            self._emit(state, f"Bannergrab {machine.ip}:{port_number}:", "ok")
            for line in str(text).splitlines()[:20]:
                self._emit(state, f"  {line}", "muted")

    def _job_port_inspector(self, state: ConsoleState, session_id: str, target: str, port: str) -> None:
        from src.gui.app import _do_port_inspection

        machine = self._resolve_machine(target)
        if machine is None:
            self._emit(state, f"No machine found for: {target}", "warn")
            return
        port_number = int(port)
        with self._tracked("Port inspector", f"{machine.ip}:{port_number}"):
            results = _do_port_inspection(machine.ip, port_number)
            if not results:
                self._emit(state, f"No response from {machine.ip}:{port_number}", "warn")
                return
            nmap_results = [item for item in results if item[0] == "nmap -sCV"]
            probe_results = [item for item in results if item[0] != "nmap -sCV"]
            if nmap_results:
                self._emit(state, "From NMAP:", "cmd")
                for line in str(nmap_results[0][1]).splitlines():
                    if line.strip():
                        self._emit(state, f"  {line}", "muted")
                self._emit(state, " ", "muted")
                self._emit(state, " ", "muted")
            if probe_results:
                self._emit(state, "From Elwand probes:", "cmd")
                for label, text in probe_results:
                    self._emit(state, f"{label}: {text}", "muted")

    def _job_whatweb(self, state: ConsoleState, session_id: str, target: str, port: str = "80") -> None:
        from src.gui.app import (
            ElwandApp,
            _probe_web_internal,
            _run_whatweb,
        )
        from src.machines import machine_db

        machine = self._resolve_machine(target)
        if machine is None:
            self._emit(state, f"Could not resolve {target}.", "warn")
            return
        port_number = int(port)
        scan_target = target if not re.match(r"^\d+$", str(target)) else machine.ip
        with self._tracked("WhatWeb", f"{machine.ip}:{port_number}"):
            found, mode = ElwandApp._has_whatweb()
            if found:
                stdout, stderr = _run_whatweb(scan_target, port_number, mode=mode)
                output = "\n".join(part for part in (stdout, stderr) if part).strip()
                engine = "whatweb"
            else:
                output = _probe_web_internal(scan_target, port_number)
                engine = "internal"
            if not output:
                self._emit(state, f"No web service detected at {target}:{port_number}", "warn")
                return
            try:
                machine_db.save_web_service(machine.id, port_number, output)
            except Exception:
                pass
            self._emit(state, f"Web scan {target}:{port_number} done ({engine})", "muted")
            for line in str(output).splitlines()[:40]:
                self._emit(state, f"  {line}", "muted")
