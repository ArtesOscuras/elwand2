"""Headless agent bridge for the new Elwand UI.

Reuses the original Python engine from ``projects/elwand`` (or
``ELWAND_SOURCE``): LLMClient, tools, session paths and the real inventory
databases. One turn at a time is executed in a background thread; the UI
consumes SSE events.
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
import traceback
from collections import deque
from datetime import datetime
from pathlib import Path

from elwand_source import SOURCE  # noqa: F401 - inserts the engine path

ROOT = Path(__file__).resolve().parent.parent


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _format_args(args) -> str:
    if not isinstance(args, dict):
        return str(args)[:500]
    parts = []
    for key, value in args.items():
        text = str(value).replace("\n", " ")
        if len(text) > 80:
            text = text[:79] + "…"
        parts.append(f"{key}={text}")
    return " ".join(parts)[:600]


def _truncate_body_preview(value, max_lines: int = 4, max_chars: int = 360) -> str:
    text = str(value if value is not None else "").replace("\r\n", "\n")
    lines = text.split("\n")
    preview = "\n".join(lines[:max_lines])
    truncated = len(lines) > max_lines
    if len(preview) > max_chars:
        preview = preview[:max_chars]
        truncated = True
    if truncated:
        preview = preview.rstrip() + "…"
    return preview


def _tool_graph_fields(name, args, session_dir=None, result=None) -> dict:
    if not isinstance(args, dict):
        return {}
    tool = str(name or "")
    if tool == "websearch":
        raw_limit = args.get("num_results", 20)
        try:
            num_results = int(raw_limit if raw_limit is not None else 20)
        except (TypeError, ValueError):
            num_results = 20
        return {
            "engine": str(args.get("engine") or ""),
            "query": str(args.get("query") or ""),
            "num_results": max(0, num_results),
        }
    if tool == "webfetch":
        try:
            from urllib.parse import urlsplit
        except Exception:
            return {}
        raw_url = str(args.get("url") or "").strip()
        url = raw_url if raw_url.startswith(("http://", "https://")) else f"https://{raw_url}"
        fields: dict = {}
        try:
            parts = urlsplit(url)
            scheme = (parts.scheme or "https").lower()
            host = parts.hostname or ""
            port = parts.port
            host_display = host
            if port and not (
                (scheme == "http" and port == 80)
                or (scheme == "https" and port == 443)
            ):
                host_display = f"{host}:{port}"
            fields["origin"] = f"{scheme}://{host_display}/" if host else ""
            path = parts.path or "/"
            if not path.startswith("/"):
                path = "/" + path
            if parts.query:
                path = f"{path}?{parts.query}"
            fields["path"] = path
        except Exception:
            fields["origin"] = url
            fields["path"] = "/"
        fields["method"] = str(args.get("method") or "GET").upper()
        fields["browser"] = "chrome"
        cookie_names: list[str] = []
        if session_dir is not None:
            try:
                import cookie_store

                active = cookie_store.active_webfetch_cookies(session_dir, url)
                cookie_names = [
                    str(item.get("name") or "").strip()
                    for item in active
                    if str(item.get("name") or "").strip()
                ]
            except Exception:
                cookie_names = []
        fields["cookies"] = cookie_names
        body = args.get("body")
        if fields["method"] == "POST" and body:
            fields["content_type"] = str(
                args.get("content_type") or "application/x-www-form-urlencoded"
            )
            fields["body_preview"] = _truncate_body_preview(body)
        return fields
    if tool == "read" or tool == "write":
        raw = str(args.get("filePath") or args.get("path") or "").strip()
        if not raw:
            return {}
        try:
            expanded = os.path.expanduser(raw)
            if os.path.isabs(expanded):
                resolved = os.path.realpath(expanded)
            elif session_dir is not None:
                resolved = os.path.realpath(
                    str(Path(session_dir) / "workingdirectory" / expanded)
                )
            else:
                resolved = os.path.abspath(expanded)
        except Exception:
            resolved = raw
        return {"file_path": resolved}
    if tool == "bash":
        return {"command": str(args.get("command") or "")}
    if tool == "progress_append":
        return {"progress_text": "Updating progress.md file..."}
    if tool == "browser":
        raw_url = str(args.get("url") or "").strip()
        if raw_url and not raw_url.startswith(("http://", "https://", "file://")):
            raw_url = "https://" + raw_url
        if not raw_url:
            raw_url = _browser_current_url()
        return {
            "browser": _browser_display_name(),
            "browser_url": raw_url,
        }
    if tool == "inventory":
        return _inventory_event_fields(args, result)
    if tool == "manage_endpoint":
        return _manage_endpoint_event_fields(args, result)
    return {}


def _browser_display_name() -> str:
    try:
        from src.tools.browser import get_engine

        path = str(get_engine()._browser_path() or "")
        name = os.path.basename(path).lower()
        if "edge" in name:
            return "edge"
        if "brave" in name:
            return "brave"
        if "chromium" in name:
            return "chromium"
        if "chrome" in name or "google" in name:
            return "chrome"
    except Exception:
        pass
    return "chrome"


def _browser_current_url() -> str:
    try:
        from src.tools.browser import get_engine

        engine = get_engine()
        if engine._alive():
            return str(engine._url() or "")
    except Exception:
        pass
    return ""


_INVENTORY_CORE_ORDER = (
    "machines",
    "domains",
    "subdomains",
    "users",
    "credentials",
    "passwords",
    "hashes",
    "people",
    "social",
    "cookies",
)

_INVENTORY_CATEGORY_ALIASES = {
    "machine": "machines",
    "host": "machines",
    "hosts": "machines",
    "domain": "domains",
    "root_domain": "domains",
    "root_domains": "domains",
    "rootdomains": "domains",
    "subdomain": "subdomains",
    "user": "users",
    "credential": "credentials",
    "password": "passwords",
    "hash": "hashes",
    "person": "people",
    "cookie": "cookies",
    "group": "social",
    "groups": "social",
    "social_object": "social",
    "social_objects": "social",
}


def _inventory_clip(value, limit=120) -> str:
    text = " ".join(str(value if value is not None else "").split())
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)] + "…"


def _inventory_category(args) -> str:
    raw = str(args.get("category") or "").strip().lower()
    return _INVENTORY_CATEGORY_ALIASES.get(raw, raw)


def _inventory_fields_from_args(category: str, fields) -> tuple[str, str]:
    if not isinstance(fields, dict):
        return "", ""
    obj = ""
    if category == "people":
        obj = " ".join(
            str(fields.get(key) or "").strip()
            for key in ("first_name", "last_name")
        ).strip()
    elif category == "social":
        for key in ("name", "value", "company_name", "object_type"):
            candidate = str(fields.get(key) or "").strip()
            if candidate:
                obj = candidate
                break
    elif category == "machines":
        obj = str(fields.get("ip") or "")
    elif category == "domains":
        obj = str(fields.get("domain") or "")
    elif category == "subdomains":
        sub = str(fields.get("subdomain") or fields.get("host") or "").strip()
        root = str(fields.get("domain") or fields.get("root") or "").strip()
        if sub and root and sub != root and not sub.lower().endswith("." + root.lower()):
            obj = f"{sub}.{root}"
        else:
            obj = sub or root
    elif category in ("users", "credentials"):
        obj = str(fields.get("username") or "")
    elif category == "passwords":
        obj = str(fields.get("password") or "")
    elif category == "hashes":
        hash_value = str(
            fields.get("hash_value") or fields.get("hash") or ""
        ).strip()
        hash_type = str(fields.get("hash_type") or fields.get("type") or "").strip()
        if hash_value:
            obj = hash_value[:32] + ("…" if len(hash_value) > 32 else "")
        else:
            obj = hash_type
    elif category == "cookies":
        obj = str(fields.get("name") or "")
    else:
        for value in fields.values():
            if isinstance(value, (str, int, float)) and str(value).strip():
                obj = str(value)
                break
    parts: list[str] = []
    for key, value in fields.items():
        if key == "id" or value in (None, ""):
            continue
        if isinstance(value, (dict, list)):
            try:
                text = json.dumps(value, ensure_ascii=False)
            except Exception:
                text = str(value)
        else:
            text = str(value)
        text = _inventory_clip(text, 90)
        if text:
            parts.append(f"{key}={text}")
        if len(parts) >= 6:
            break
    return _inventory_clip(obj, 120), _inventory_clip(" · ".join(parts), 420)


def _inventory_list_item(category: str, line: str) -> tuple[str, str]:
    text = " ".join(str(line or "").split())
    if not text:
        return "", ""
    text = re.sub(r"^[0-9a-f]{32}\s+", "", text)
    text = re.sub(r"\sid=\S+", "", text)
    if category in ("people", "users", "credentials"):
        match = re.match(r"^#\d+\s+(.*)$", text)
        body = match.group(1) if match else text
        parts = re.split(r"\s+(?=[a-z_]+=)", body, maxsplit=1)
        obj = parts[0].strip()
        details = parts[1].strip() if len(parts) > 1 else ""
        return _inventory_clip(obj, 120), _inventory_clip(details, 420)
    if category == "machines":
        match = re.match(r"^#\d+\s+(\S+)\s*(.*)$", text)
        if match:
            return _inventory_clip(match.group(1), 120), _inventory_clip(match.group(2), 420)
    if category == "hashes":
        match = re.match(r"^#\d+\s+(.*)$", text)
        body = match.group(1) if match else text
        parts = re.split(r"\s+(?=[a-z_]+=)", body, maxsplit=1)
        return _inventory_clip(parts[0], 120), _inventory_clip(
            parts[1] if len(parts) > 1 else "", 420
        )
    if category in ("domains", "subdomains"):
        parts = text.split(None, 1)
        return _inventory_clip(parts[0], 120), _inventory_clip(
            parts[1] if len(parts) > 1 else "", 420
        )
    if category == "cookies":
        name_match = re.search(r"\bname=(\S+)", text)
        obj = name_match.group(1) if name_match else ""
        details = re.sub(r"^name=\S+\s*", "", text)
        return _inventory_clip(obj, 120), _inventory_clip(details, 420)
    if category == "social":
        match = re.match(r"^\[([^\]]+)\]\s+(.*)$", text)
        if match:
            obj_class = match.group(1)
            tail = match.group(2)
            extra: list[str] = []
            if " notes=" in tail:
                tail, notes = tail.split(" notes=", 1)
                extra.append("notes=" + notes)
            if " value=" in tail:
                tail, value = tail.split(" value=", 1)
                extra.append("value=" + value)
            details = " · ".join([f"object_class={obj_class}", *extra])
            return _inventory_clip(tail, 120), _inventory_clip(details, 420)
    if category == "passwords":
        match = re.match(r"^(.*?)(?:\s+\((.+)\))?$", text)
        if match:
            return _inventory_clip(match.group(1), 120), _inventory_clip(
                match.group(2) or "", 420
            )
    parts = text.split(None, 1)
    return _inventory_clip(parts[0], 120), _inventory_clip(
        parts[1] if len(parts) > 1 else "", 420
    )


def _inventory_get_object(category: str, lines: list[str]) -> str:
    first = lines[0].strip() if lines else ""
    for prefix in ("Domain root:", "Subdomain:", "Password:"):
        if first.startswith(prefix):
            return _inventory_clip(first[len(prefix) :], 120)
    match = re.match(r"^(?:Machine|User|Credential|Hash|Person)\s+#\d+:\s*(.+)$", first)
    if match:
        return _inventory_clip(match.group(1), 120)
    if first.startswith("Cookie "):
        if ":" in first:
            return _inventory_clip(first.split(":", 1)[1], 120)
    if first.startswith("Social object"):
        for line in lines[1:]:
            match = re.match(r"^\s{2}name:\s*(.+)$", line)
            if match:
                return _inventory_clip(match.group(1), 120)
    return _inventory_clip(first, 120)


def _inventory_get_details(category: str, lines: list[str]) -> str:
    pairs: list[tuple[str, str]] = []
    skip = {
        "entity id",
        "first seen",
        "last seen",
        "endpoint groups",
        "connections",
    }
    for line in lines[1:]:
        match = re.match(r"^  (\S[^:]*?):\s*(.*)$", line)
        if not match:
            continue
        label = match.group(1).strip()
        value = match.group(2).strip()
        low = label.lower()
        if low in skip or low.startswith("connection"):
            continue
        count_match = re.match(r"^(.*?)\s*\((\d+)", label)
        if count_match:
            base = count_match.group(1).strip().lower()
            count = count_match.group(2)
            if base == "tcp ports":
                pairs.append(("ports", _inventory_clip(value, 60)))
            elif base == "udp ports":
                pairs.append(("udp_ports", count))
            elif base == "web services":
                pairs.append(("web", count))
            elif base == "associated domains":
                pairs.append(("domains", count))
            elif base == "associated machines":
                pairs.append(("machines", count))
            elif base == "banners":
                pairs.append(("banners", count))
            elif base == "directories":
                pairs.append(("directories", count))
            elif base == "users":
                pairs.append(("users", count))
            else:
                pairs.append((base.replace(" ", "_"), count))
            continue
        if low == "directories/endpoints":
            key = "endpoints"
        else:
            key = low.replace(" ", "_")
        pairs.append((key, _inventory_clip(value, 90)))
    priorities = {
        "machines": (
            "os",
            "device_type",
            "ports",
            "web",
            "domains",
            "directories",
            "users",
            "banners",
            "hostname",
        ),
        "domains": (
            "protocol",
            "endpoints",
            "web",
            "machines",
            "subdomains",
            "directories",
        ),
        "subdomains": ("root", "ip", "method", "endpoints", "web"),
        "people": ("company", "domain", "username", "role", "source", "interests"),
        "users": ("type", "origin", "machine", "domain", "groups"),
        "credentials": ("domain", "password", "hash_nt", "secret"),
        "cookies": ("domain", "subdomain", "path", "user", "type", "source"),
    }
    priority = priorities.get(category)
    if priority:
        by_key = {key: value for key, value in pairs}
        ordered: list[tuple[str, str]] = []
        seen: set[str] = set()
        for key in priority:
            if key in by_key:
                ordered.append((key, by_key[key]))
                seen.add(key)
        for key, value in pairs:
            if key not in seen:
                ordered.append((key, value))
                seen.add(key)
        pairs = ordered
    return _inventory_clip(
        " · ".join(f"{key}={value}" for key, value in pairs[:6]), 420
    )


def _inventory_event_fields(args, result=None) -> dict:
    action = str(args.get("action") or "").strip().lower()
    category = _inventory_category(args)
    fields: dict = {
        "inventory_action": action,
        "inventory_param": "",
        "inventory_object": "",
        "inventory_details": "",
        "inventory_footer": "",
    }
    if category and action in ("list", "get", "add", "delete"):
        fields["inventory_param"] = category
    if action == "add":
        obj, details = _inventory_fields_from_args(category, args.get("fields"))
        fields["inventory_object"] = obj
        fields["inventory_details"] = details
    if result is None:
        return fields
    text = str(result or "").strip()
    if not text:
        return fields
    if text.startswith("Error:") or text.startswith("Tool error"):
        fields["inventory_details"] = _inventory_clip(text, 420)
        return fields
    lines = text.splitlines()
    if action == "categories":
        counts: dict[str, int] = {}
        for line in lines:
            match = re.match(r"^- (\w+):\s*(\d+)", line.strip())
            if match:
                counts[match.group(1)] = int(match.group(2))
        fields["inventory_details"] = " · ".join(
            f"{name} {counts[name]}"
            for name in _INVENTORY_CORE_ORDER
            if name in counts
        )
        total = sum(counts.get(name, 0) for name in _INVENTORY_CORE_ORDER)
        fields["inventory_footer"] = f"{total} objects"
        return fields
    if action == "list":
        header = re.search(
            r"total=(\d+)\s+showing=(\d+)-(\d+)\s+offset=(\d+)\s+limit=(\d+)",
            lines[0] if lines else "",
        )
        if header:
            fields["inventory_footer"] = (
                f"total {header.group(1)} · showing {header.group(2)}–{header.group(3)}"
            )
        for line in lines[1:]:
            stripped = line.strip()
            if not stripped or not line.startswith("  ") or line.startswith("    "):
                continue
            if stripped.startswith(("...", "Use ", "Connections")):
                continue
            obj, details = _inventory_list_item(category, stripped)
            fields["inventory_object"] = obj
            fields["inventory_details"] = details
            break
        return fields
    if action == "get":
        fields["inventory_object"] = _inventory_get_object(category, lines)
        fields["inventory_details"] = _inventory_get_details(category, lines)
        detail = str(args.get("detail") or "summary").strip().lower() or "summary"
        fields["inventory_footer"] = f"detail {detail}"
        return fields
    if action == "add":
        if "added" in text.lower():
            fields["inventory_footer"] = "added"
        return fields
    if action == "delete":
        raw_target = str(args.get("target") or "").strip()
        if (
            raw_target
            and not re.fullmatch(r"[0-9a-fA-F]{32}", raw_target)
            and not raw_target.startswith("#")
        ):
            fields["inventory_object"] = _inventory_clip(raw_target, 120)
        singular = {
            "machines": "machine",
            "domains": "domain",
            "subdomains": "subdomain",
            "users": "user",
            "credentials": "credential",
            "passwords": "password",
            "hashes": "hash",
            "people": "person",
            "social": "social object",
            "cookies": "cookie",
        }.get(category, category or "object")
        fields["inventory_footer"] = f"{singular} deleted"
        return fields
    if action == "set_origin":
        raw_target = str(args.get("target") or "").strip()
        if (
            raw_target
            and not re.fullmatch(r"[0-9a-fA-F]{32}", raw_target)
        ):
            fields["inventory_object"] = _inventory_clip(raw_target, 120)
        fields["inventory_details"] = "social origin"
        fields["inventory_footer"] = "origin updated"
        return fields
    fields["inventory_details"] = _inventory_clip(text, 420)
    return fields


def _bash_exit_code(result) -> int | None:
    matches = re.findall(r"\[exit code (-?\d+)\]", str(result or ""))
    if not matches:
        return None
    try:
        return int(matches[-1])
    except ValueError:
        return None


def _bash_proxy_requests(session_dir, started_at, finished_at=None) -> list[dict]:
    if session_dir is None or started_at is None:
        return []
    try:
        import traffic_store

        result = traffic_store.list_exchanges(session_dir, limit=1000)
    except Exception:
        return []
    requests: list[dict] = []
    seen: set[str] = set()
    for item in result.get("items") or []:
        try:
            ts = float(item.get("ts"))
        except (TypeError, ValueError):
            continue
        if ts < float(started_at) - 0.02:
            continue
        if finished_at is not None and ts > float(finished_at) + 0.25:
            continue
        exchange_id = str(item.get("id") or "")
        key = exchange_id or f"{ts}:{item.get('method')}:{item.get('url')}"
        if key in seen:
            continue
        seen.add(key)
        requests.append(
            {
                "id": exchange_id,
                "method": str(item.get("method") or "GET").upper(),
                "url": str(item.get("url") or ""),
                "ts": ts,
            }
        )
    requests.sort(key=lambda entry: (entry["ts"], entry["id"]))
    return requests[-200:]


def _normalize_endpoint_path(value) -> str:
    text = str(value or "").strip()
    if not text:
        return "/"
    if not text.startswith("/"):
        text = "/" + text
    text = re.sub(r"/+", "/", text)
    if text != "/":
        text = text.rstrip("/") or "/"
    return text


def _manage_endpoint_event_fields(args, result=None) -> dict:
    action = str(args.get("action") or "").strip().lower()
    scheme = str(args.get("scheme") or "").strip().lower()
    raw_port = args.get("port")
    if not scheme and raw_port not in (None, ""):
        try:
            port_number = int(raw_port)
        except (TypeError, ValueError):
            port_number = 0
        if port_number == 80:
            scheme = "http"
        elif port_number in (443, 8443):
            scheme = "https"
    raw_note = args.get("note")
    note = (
        _inventory_clip(str(raw_note).strip(), 600)
        if raw_note not in (None, "")
        else ""
    )
    fields = {
        "endpoint_action": action,
        "endpoint_scheme": scheme,
        "endpoint_path": _normalize_endpoint_path(args.get("path")),
        "endpoint_note": note,
        "endpoint_footer": "",
    }
    if result is None:
        return fields
    text = str(result or "").strip()
    if not text:
        return fields
    if text.startswith("Error:") or text.startswith("Tool error"):
        fields["endpoint_note"] = _inventory_clip(text, 600)
        fields["endpoint_footer"] = "Error"
        return fields
    first = text.splitlines()[0].strip()
    scheme_match = re.search(r"\[Port \d+ \(([^)]+)\)\]", first)
    if scheme_match and not fields["endpoint_scheme"]:
        fields["endpoint_scheme"] = scheme_match.group(1).strip().lower()
    footer = first
    for separator in (" on ", " from "):
        if separator in footer:
            footer = footer.split(separator, 1)[0]
            break
    if action == "delete":
        fields["endpoint_note"] = ""
    fields["endpoint_footer"] = _inventory_clip(footer, 120)
    return fields


def _websearch_result_fields(result) -> dict:
    from urllib.parse import urlsplit

    text = str(result or "")
    entries: list[dict] = []
    if text and not text.lstrip().startswith("Error"):
        blocks = re.split(r"(?m)^(?=\d+\.\s)", text)[1:]
        for block in blocks:
            lines = [line.strip() for line in block.splitlines() if line.strip()]
            if not lines:
                continue
            match = re.match(r"^\d+\.\s*(.*)$", lines[0])
            if not match:
                continue
            title = match.group(1).strip()
            url = lines[-1].strip()
            if not url.startswith(("http://", "https://")):
                url = ""
            domain = ""
            if url:
                try:
                    host = (urlsplit(url).hostname or "").lower()
                    domain = host[4:] if host.startswith("www.") else host
                except Exception:
                    domain = ""
            entries.append(
                {
                    "domain": domain or "—",
                    "title": title or url or domain or "—",
                    "url": url,
                }
            )
    return {"results": entries[:3], "result_count": len(entries)}


def _tool_status(result) -> str:
    text = str(result or "")
    if text.startswith("Error") or "Tool error" in text:
        return "error"
    return "done"


class AgentEventHub:
    def __init__(self, listeners=None):
        self._events: deque[dict] = deque(maxlen=2000)
        self._seq = 0
        self._cond = threading.Condition()
        self._listeners = list(listeners or [])

    def add_listener(self, callback) -> None:
        if callback not in self._listeners:
            self._listeners.append(callback)

    def publish(self, event_type: str, **data) -> dict:
        with self._cond:
            self._seq += 1
            event = {"seq": self._seq, "type": event_type, **data}
            self._events.append(event)
            self._cond.notify_all()
        for listener in list(self._listeners):
            try:
                listener(event_type, dict(event))
            except Exception:
                pass
        return event

    def head(self) -> int:
        with self._cond:
            return self._seq

    def wait(self, since: int | None, timeout: float = 15.0) -> list[dict]:
        with self._cond:
            if since is None:
                since = self._seq
            if self._seq <= since:
                self._cond.wait(timeout)
            return [event for event in self._events if event["seq"] > since]


class HeadlessConsole:
    def __init__(self, hub: AgentEventHub):
        self.hub = hub

    def after(self, _ms, fn, *args):
        try:
            fn(*args)
        except Exception:
            pass

    def _emit(self, level, message):
        self.hub.publish("log", level=level, text=str(message))

    def success(self, message):
        self._emit("success", message)

    def error(self, message):
        self._emit("error", message)

    def info(self, message):
        self._emit("info", message)

    def warning(self, message):
        self._emit("warning", message)

    def body(self, message):
        self._emit("info", message)


class HeadlessContext:
    def __init__(self, service, session_id, messages, stop_event, hub,
                 initial_tokens=0):
        self.service = service
        self.session_id = session_id
        self.messages = messages
        self._agent_stop_event = stop_event
        self.console = HeadlessConsole(hub)
        self._closing = False
        self._total_api_tokens = int(initial_tokens or 0)
        self._poc_reads = {}
        self._report_reads = {}
        self._file_reads = {}
        self._cookie_checks = set()
        self._hub = hub

    def after(self, ms, fn, *args):
        try:
            fn(*args)
        except Exception:
            pass

    def browser_activity(self, action, detail="", url=None):
        payload = {
            "id": getattr(self, "_active_tool_call_id", None),
            "action": str(action or ""),
            "detail": str(detail or ""),
        }
        if url:
            payload["url"] = str(url)
        try:
            self._hub.publish("browser_step", **payload)
        except Exception:
            pass

    def _update_mode_prompt(self):
        try:
            tokens = int(getattr(self, "_total_api_tokens", 0) or 0)
            if tokens:
                self.service._state(self.session_id).total_tokens = tokens
            self.service._publish_context(
                self.session_id, self.messages, tokens, hub=self._hub
            )
        except Exception:
            pass

    def _save_session(self):
        self.service._persist(
            self.session_id,
            self.messages,
            mode=self.service._state(self.session_id).mode,
        )

    def _compact_if_needed(self, force=False):
        try:
            return self.service._compact_context(
                self.session_id, self, force=bool(force), hub=self._hub
            )
        except Exception:
            return False


class AgentState:
    def __init__(self, listeners=None):
        self.hub = AgentEventHub(listeners)
        self.running = False
        self.compacting = False
        self.stop_event = threading.Event()
        self.client = None
        self.context = None
        self.mode = "agent"
        self.total_tokens = 0
        self.context_hash = ""
        self.context_warning = False
        self._context_state_loaded = False
        self.lock = threading.Lock()


class AgentService:
    def __init__(self, store):
        self.store = store
        self._states: dict[str, AgentState] = {}
        self._state_lock = threading.Lock()
        self._engine_lock = threading.RLock()
        self._imports = None
        self._event_listeners = []

    def add_event_listener(self, callback) -> None:
        if callback not in self._event_listeners:
            self._event_listeners.append(callback)
        with self._state_lock:
            for state in self._states.values():
                state.hub.add_listener(callback)

    def _state(self, session_id: str) -> AgentState:
        with self._state_lock:
            state = self._states.get(session_id)
            if state is None:
                state = AgentState(self._event_listeners)
                self._states[session_id] = state
        self._ensure_context_state(state, session_id)
        return state

    def hub(self, session_id: str) -> AgentEventHub:
        return self._state(session_id).hub

    # ── deterministic XXH3 context hash / cache-miss warning ────────────

    def _context_state_path(self, session_id: str) -> Path:
        return self.store.session_dir(session_id) / "databases" / "agent_context.json"

    def _read_context_state(self, session_id: str) -> dict:
        path = self._context_state_path(session_id)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _write_context_state(
        self, session_id: str, context_hash: str, warning: bool
    ) -> None:
        path = self._context_state_path(session_id)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "context_hash": str(context_hash or ""),
                "context_warning": bool(warning),
            }
            tmp = path.with_suffix(path.suffix + ".tmp")
            tmp.write_text(
                json.dumps(payload, indent=2, ensure_ascii=False),
                encoding="utf-8",
            )
            os.replace(tmp, path)
        except OSError:
            pass

    def _ensure_context_state(self, state: AgentState, session_id: str) -> None:
        if getattr(state, "_context_state_loaded", False):
            return
        data = self._read_context_state(session_id)
        state.context_hash = str(data.get("context_hash") or "")
        state.context_warning = bool(data.get("context_warning"))
        state._context_state_loaded = True

    def _compute_context_hash(self, session_id: str, messages=None, config=None) -> str:
        from src.llm import skills

        try:
            if config is None:
                config = self._import_engine()["config"].load()
            system_prompt = (config.get("prompts") or {}).get("system", "") or ""
            skills_block = skills.render_prompt()
            if messages is None:
                raw = self._load_raw(session_id)
                messages = raw.get("messages") or []
            try:
                from context_hash import compute_context_hash
            except ImportError:
                from server.context_hash import compute_context_hash

            return compute_context_hash(messages, system_prompt, skills_block)
        except Exception:
            return ""

    def ensure_context_baseline(self, session_id: str | None = None) -> str:
        sid = session_id or self.store.active_id()
        if not sid or not self.store.session_dir(sid).is_dir():
            return ""
        state = self._state(sid)
        if state.context_hash:
            return state.context_hash
        context_hash = self._compute_context_hash(sid)
        if context_hash:
            state.context_hash = context_hash
            self._write_context_state(sid, context_hash, state.context_warning)
        return context_hash

    def _publish_context_warning(
        self, state: AgentState, changed: bool = False
    ) -> None:
        try:
            state.hub.publish(
                "context_warning",
                warning=bool(state.context_warning),
                context_hash=state.context_hash,
                changed=bool(changed),
            )
        except Exception:
            pass

    def _update_context_baseline(
        self, session_id: str, messages=None, warning: bool = False
    ) -> str:
        state = self._state(session_id)
        self._ensure_context_state(state, session_id)
        context_hash = self._compute_context_hash(session_id, messages=messages)
        if context_hash:
            state.context_hash = context_hash
        state.context_warning = bool(warning)
        self._write_context_state(
            session_id, state.context_hash, state.context_warning
        )
        self._publish_context_warning(state, changed=True)
        return state.context_hash

    def on_skills_changed(self) -> None:
        """Recalculate every session's context hash in a separate thread."""
        threading.Thread(
            target=self._recompute_context_warnings,
            name="elwand-context-hash",
            daemon=True,
        ).start()

    def _recompute_context_warnings(self) -> None:
        try:
            session_ids = [
                str(meta.get("id"))
                for meta in self.store.list_sessions()
                if meta.get("id")
            ]
        except Exception:
            session_ids = []
        active = self.store.active_id()
        if active and active not in session_ids:
            session_ids.append(active)
        for sid in session_ids:
            try:
                if not self.store.session_dir(sid).is_dir():
                    continue
                state = self._state(sid)
                self._ensure_context_state(state, sid)
                if not state.context_hash:
                    if sid != active:
                        continue
                    # Bootstrap an absent baseline with the current context;
                    # ensure_context_baseline before skills edits normally
                    # already created it with the previous context.
                    self.ensure_context_baseline(sid)
                    continue
                new_hash = self._compute_context_hash(sid)
                if not new_hash:
                    continue
                changed = new_hash != state.context_hash
                if changed:
                    state.context_warning = True
                    self._write_context_state(sid, state.context_hash, True)
                self._publish_context_warning(state, changed=changed)
            except Exception:
                continue

    def _import_engine(self):
        if self._imports is not None:
            return self._imports
        try:
            from src.llm import config as llm_config
            from src.llm import tools as tools_mod
            from src.llm.client import LLMClient
            from src.machines import store as machine_store
            from src.settings import recurrent_prompt
            import src.elwand_paths as elwand_paths
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(
                "The original Elwand engine is not importable. "
                "Run the backend with the project environment "
                "(ELWAND_PYTHON or the pipx Elwand venv). "
                f"Details: {exc}"
            ) from exc
        self._imports = {
            "config": llm_config,
            "tools": tools_mod,
            "client": LLMClient,
            "store": machine_store,
            "recurrent": recurrent_prompt,
            "paths": elwand_paths,
        }
        return self._imports

    def _session_path(self, session_id: str) -> Path:
        return self.store.session_dir(session_id) / "session.json"

    def _load_raw(self, session_id: str) -> dict:
        path = self._session_path(session_id)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _load_messages(self, session_id: str) -> list[dict]:
        raw = self._load_raw(session_id)
        messages = raw.get("messages") or []
        cleaned = []
        for message in messages:
            if not isinstance(message, dict):
                continue
            role = message.get("role")
            if role == "system" and message.get("_is_context"):
                continue
            # Preserve compaction/progress metadata (_is_compaction, _recent,
            # _is_progress, ...) exactly like the original session protocol.
            clean = dict(message)
            if (
                clean.get("role") == "assistant"
                and not clean.get("content")
                and not clean.get("tool_calls")
            ):
                continue
            cleaned.append(clean)
        try:
            from src.llm.client import validate_messages

            validate_messages(cleaned)
        except Exception:
            pass
        return cleaned

    def _persist(self, session_id: str, messages: list[dict], *, mode: str = "agent"):
        raw = self._load_raw(session_id)
        clean = []
        for message in messages:
            if not isinstance(message, dict):
                continue
            # Keep internal protocol keys: compaction summaries carry
            # _is_compaction/_recent and the progress block carries
            # _is_progress; the engine relies on them across turns.
            clean.append(dict(message))
        raw["messages"] = clean
        raw["mode"] = mode
        raw["updated"] = datetime.now().isoformat()
        raw["total_api_tokens"] = int(getattr(self._state(session_id), "total_tokens", 0) or 0)
        path = self._session_path(session_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(raw, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
        self.store.invalidate(session_id)

    @staticmethod
    def _compute_context_usage(messages, total_api_tokens) -> dict:
        try:
            try:
                from context_service import compute_context_usage
            except ImportError:
                from server.context_service import compute_context_usage

            return compute_context_usage(messages, total_api_tokens)
        except Exception:
            return {
                "context_pct": None,
                "context_limit": 0,
                "tokens": int(total_api_tokens or 0),
                "estimated_tokens": 0,
                "used_tokens": 0,
            }

    def _context_snapshot(self, session_id: str) -> dict:
        state = self._state(session_id)
        if state.running and getattr(state, "context", None) is not None:
            context = state.context
            messages = list(getattr(context, "messages", []) or [])
            tokens = int(getattr(context, "_total_api_tokens", 0) or 0)
            if not tokens:
                tokens = int(getattr(state, "total_tokens", 0) or 0)
        else:
            raw = self._load_raw(session_id)
            messages = raw.get("messages") or []
            tokens = int(raw.get("total_api_tokens") or 0)
            if not tokens:
                tokens = int(getattr(state, "total_tokens", 0) or 0)
        return self._compute_context_usage(messages, tokens)

    def _publish_context(
        self,
        session_id: str,
        messages,
        total_api_tokens=0,
        hub=None,
    ) -> dict:
        usage = self._compute_context_usage(messages, total_api_tokens)
        try:
            state = self._state(session_id)
            if total_api_tokens:
                state.total_tokens = int(total_api_tokens or 0)
            (hub or state.hub).publish("context", **usage)
        except Exception:
            pass
        return usage

    # ── context compaction (same protocol as original Elwand) ──────────
    def _compact_messages_locked(
        self,
        session_id: str,
        messages: list[dict],
        *,
        force: bool = False,
        stop_event=None,
        context=None,
        current_tokens=None,
        hub=None,
        persist_session: bool = True,
        emit=None,
        mode: str | None = None,
    ) -> bool:
        from src.llm import compaction as compaction_mod

        state = self._state(session_id)
        hub = hub or state.hub

        def _emit(text: str, tone: str = "muted") -> None:
            if emit is not None:
                try:
                    emit(text, tone)
                except Exception:
                    pass

        tokens = int(current_tokens or 0)
        usage = self._compute_context_usage(messages, tokens)
        limit = int(usage.get("context_limit") or 0)
        used = int(usage.get("used_tokens") or 0)
        overflow = compaction_mod.is_overflow(used, limit)
        if not force and not overflow:
            return False
        if stop_event is not None and stop_event.is_set():
            return False

        before = len(messages)
        hub.publish("compaction_start", force=bool(force))
        _emit("Compacting context...", "warn")
        previous_client = getattr(state, "client", None)
        try:
            engine = self._import_engine()
            config = engine["config"].load()
            compaction_client = engine["client"](config, purpose="agent")
            state.client = compaction_client
            try:
                ok = compaction_mod.compact_messages(
                    messages,
                    compaction_client,
                    limit,
                    stop_event=stop_event,
                )
            finally:
                state.client = previous_client
        except Exception as exc:  # noqa: BLE001
            message = f"Compaction error: {exc}"
            _emit(message, "err")
            hub.publish(
                "compaction_end",
                ok=False,
                error=str(exc),
                before=before,
                after=len(messages),
                message=message,
            )
            return False

        if ok:
            after = len(messages)
            state.total_tokens = 0
            if context is not None:
                context._total_api_tokens = 0
            if previous_client is not None:
                try:
                    previous_client.last_prompt_tokens = 0
                except Exception:
                    pass
            if persist_session:
                self._persist(
                    session_id,
                    messages,
                    mode=mode or state.mode,
                )
            self._update_context_baseline(session_id, messages=messages, warning=False)
            self._publish_context(session_id, messages, 0, hub=hub)
            message = f"Context compacted ({before} → {after} messages)"
            _emit(message, "muted")
            hub.publish(
                "compaction_end",
                ok=True,
                before=before,
                after=after,
                message=message,
            )
            return True

        after = len(messages)
        stopped = bool(stop_event is not None and stop_event.is_set())
        if stopped:
            hub.publish(
                "compaction_end",
                ok=False,
                before=before,
                after=after,
                stopped=True,
                message="Compaction stopped.",
            )
        else:
            message = "Compaction skipped."
            _emit(message, "warn")
            hub.publish(
                "compaction_end",
                ok=False,
                before=before,
                after=after,
                skipped=True,
                message=message,
            )
        return False

    def _compact_context(
        self,
        session_id: str,
        context,
        *,
        force: bool = False,
        hub=None,
    ) -> bool:
        state = self._state(session_id)
        tokens = int(getattr(context, "_total_api_tokens", 0) or 0)
        if not tokens:
            tokens = int(getattr(state, "total_tokens", 0) or 0)
        with self._engine_lock:
            try:
                return self._compact_messages_locked(
                    session_id,
                    context.messages,
                    force=force,
                    stop_event=getattr(context, "_agent_stop_event", None),
                    context=context,
                    current_tokens=tokens,
                    hub=hub or getattr(context, "_hub", None),
                )
            except Exception:
                return False

    def _compact_manual_locked(
        self,
        session_id: str,
        *,
        force: bool = True,
        stop_event=None,
        hub=None,
        emit=None,
    ) -> bool:
        state = self._state(session_id)
        hub = hub or state.hub
        with self._engine_lock:
            engine = self._import_engine()
            session_dir = self.store.session_dir(session_id)
            engine["paths"].set_session_dir(session_dir)
            try:
                engine["store"].load()
            except Exception:
                pass
            raw = self._load_raw(session_id)
            messages = self._load_messages(session_id)
            tokens = int(raw.get("total_api_tokens") or 0)
            if not tokens:
                tokens = int(getattr(state, "total_tokens", 0) or 0)
            state.total_tokens = tokens
            ok = self._compact_messages_locked(
                session_id,
                messages,
                force=force,
                stop_event=stop_event,
                context=None,
                current_tokens=tokens,
                hub=hub,
                persist_session=True,
                emit=emit,
                mode=str(raw.get("mode") or state.mode or "agent"),
            )
            if not ok:
                self._publish_context(session_id, messages, tokens, hub=hub)
            return ok

    def compact_now(
        self,
        session_id: str,
        *,
        force: bool = True,
        stop_event=None,
        hub=None,
        emit=None,
    ) -> bool:
        """Synchronous manual compaction (used by the terminal command)."""
        state = self._state(session_id)
        with state.lock:
            if state.running:
                raise ValueError("Cannot compact while a turn is running.")
            if getattr(state, "compacting", False):
                raise ValueError("Compaction already in progress.")
            state.compacting = True
        try:
            return self._compact_manual_locked(
                session_id,
                force=force,
                stop_event=stop_event,
                hub=hub or state.hub,
                emit=emit,
            )
        finally:
            with state.lock:
                state.compacting = False

    def compact(self, session_id: str) -> dict:
        """Asynchronous manual compaction (HTTP/remote usage)."""
        state = self._state(session_id)
        with state.lock:
            if state.running:
                raise ValueError("Cannot compact while a turn is running.")
            if getattr(state, "compacting", False):
                raise ValueError("Compaction already in progress.")
            state.compacting = True

        def _run():
            try:
                self._compact_manual_locked(
                    session_id, force=True, stop_event=None, hub=state.hub
                )
            except Exception as exc:  # noqa: BLE001
                state.hub.publish(
                    "compaction_end",
                    ok=False,
                    error=str(exc),
                    message=f"Compaction error: {exc}",
                )
            finally:
                with state.lock:
                    state.compacting = False

        threading.Thread(
            target=_run,
            name=f"elwand-compact-{session_id[:8]}",
            daemon=True,
        ).start()
        return {"ok": True, "session": session_id, "compacting": True}

    def status(self, session_id: str) -> dict:
        state = self._state(session_id)
        provider = ""
        model = ""
        try:
            engine = self._import_engine()
            config = engine["config"].load()
            provider = str(config.get("active_provider") or "")
            model = str(engine["config"].get_active_model(config, provider) or "")
            try:
                from src.llm import op_big_pickle

                if provider == op_big_pickle.PROVIDER_ID:
                    model = op_big_pickle.MODEL
            except Exception:
                pass
        except Exception:
            pass
        usage = self._context_snapshot(session_id)
        self._ensure_context_state(state, session_id)
        return {
            "running": state.running,
            "compacting": bool(getattr(state, "compacting", False)),
            "mode": state.mode,
            "last_seq": state.hub.head(),
            "provider": provider,
            "model": model,
            "context_pct": usage.get("context_pct"),
            "context_limit": usage.get("context_limit"),
            "tokens": usage.get("tokens"),
            "estimated_tokens": usage.get("estimated_tokens"),
            "used_tokens": usage.get("used_tokens"),
            "context_warning": bool(state.context_warning),
            "context_hash": state.context_hash,
        }

    def chat(self, session_id: str, text: str, mode: str = "agent") -> dict:
        text = str(text or "").strip()
        if not text:
            raise ValueError("Prompt is empty.")
        state = self._state(session_id)
        with state.lock:
            if state.running:
                raise ValueError("A turn is already running in this session.")
            state.running = True
            state.mode = mode if mode in ("agent", "consultor") else "agent"
            state.stop_event = threading.Event()
        self._ensure_context_state(state, session_id)
        if state.context_warning:
            state.context_warning = False
            self._write_context_state(
                session_id, state.context_hash, False
            )
        self._publish_context_warning(state, changed=False)
        thread = threading.Thread(
            target=self._run_turn,
            args=(session_id, text, state.mode),
            name=f"elwand-agent-{session_id[:8]}",
            daemon=True,
        )
        thread.start()
        return {"ok": True, "session": session_id, "mode": state.mode}

    def stop(self, session_id: str) -> dict:
        state = self._state(session_id)
        state.stop_event.set()
        if state.client is not None:
            try:
                state.client.cancel()
            except Exception:
                pass
        return {"ok": True, "session": session_id}

    def _run_turn(self, session_id: str, text: str, mode: str):
        state = self._state(session_id)
        hub = state.hub
        session_dir = self.store.session_dir(session_id)
        total_tokens = 0
        try:
            engine = self._import_engine()
            with self._engine_lock:
                engine["paths"].set_session_dir(session_dir)
                try:
                    engine["store"].load()
                except Exception:
                    pass
                raw = self._load_raw(session_id)
                stored_tokens = int(raw.get("total_api_tokens") or 0)
                if not stored_tokens:
                    stored_tokens = int(getattr(state, "total_tokens", 0) or 0)
                messages = self._load_messages(session_id)
                recurrent = ""
                try:
                    recurrent = engine["recurrent"]() or ""
                except Exception:
                    recurrent = ""
                user_text = text + (f"\n\n{recurrent}" if recurrent else "")
                messages.append({"role": "user", "content": user_text})
                state.total_tokens = stored_tokens
                self._persist(session_id, messages, mode=mode)
                context = HeadlessContext(
                    self,
                    session_id,
                    messages,
                    state.stop_event,
                    hub,
                    initial_tokens=stored_tokens,
                )
                state.context = context
                hub.publish("turn_start", mode=mode, text=text)
                # Same automatic trigger as the original app: before the
                # request, using the last known prompt_tokens (or estimate).
                if not state.stop_event.is_set():
                    self._compact_messages_locked(
                        session_id,
                        messages,
                        force=False,
                        stop_event=state.stop_event,
                        context=context,
                        current_tokens=stored_tokens,
                        hub=hub,
                    )
                current_tokens = int(
                    getattr(context, "_total_api_tokens", 0) or 0
                )
                if current_tokens:
                    state.total_tokens = current_tokens
                self._publish_context(
                    session_id, messages, current_tokens, hub=hub
                )
                config = engine["config"].load()
                client = engine["client"](config, purpose=mode)
                state.client = client
                tools_mod = engine["tools"]
                all_names = {
                    item["function"]["name"]
                    for item in tools_mod.TOOLS
                    if isinstance(item, dict) and item.get("function")
                }
                allowed = set(all_names)
                if mode == "consultor":
                    # Tool definitions stay identical in normal and consultor
                    # mode; consultor only disables execution of non-read-only
                    # tools for the new request. Context/history is untouched.
                    allowed &= set(tools_mod.CONSULTOR_TOOLS)

                def on_text(delta):
                    hub.publish("assistant_delta", text=delta)

                tool_started_at: dict[str, float] = {}
                tool_started_wall: dict[str, float] = {}

                def on_tool_start(name, args, call_id):
                    started_wall = time.time()
                    if call_id:
                        tool_started_at[call_id] = time.perf_counter()
                        tool_started_wall[call_id] = started_wall
                    context._active_tool_call_id = call_id
                    fields = _tool_graph_fields(name, args, session_dir)
                    if str(name or "") == "bash":
                        fields["started_at"] = started_wall
                    hub.publish(
                        "tool_start",
                        id=call_id,
                        name=name,
                        args=_format_args(args),
                        **fields,
                    )

                def on_tool(name, args, result, call_id):
                    context._active_tool_call_id = None
                    started = (
                        tool_started_at.pop(call_id, None) if call_id else None
                    )
                    started_wall = (
                        tool_started_wall.pop(call_id, None) if call_id else None
                    )
                    fields = _tool_graph_fields(name, args, session_dir, result=result)
                    if str(name or "") == "websearch":
                        engine = str(args.get("engine") or "").strip().lower()
                        if engine == "list_engines":
                            fields["results"] = []
                            fields["result_count"] = 0
                        else:
                            fields.update(_websearch_result_fields(result))
                    if str(name or "") == "bash":
                        if started_wall is not None:
                            fields["started_at"] = started_wall
                            fields["proxy_requests"] = _bash_proxy_requests(
                                session_dir, started_wall, time.time()
                            )
                        exit_code = _bash_exit_code(result)
                        if exit_code is not None:
                            fields["exit_code"] = exit_code
                    if str(name or "") == "browser":
                        current_url = _browser_current_url()
                        if current_url:
                            fields["browser_url"] = current_url
                    if started is not None:
                        fields["duration_ms"] = max(
                            0, int(round((time.perf_counter() - started) * 1000))
                        )
                    hub.publish(
                        "tool_result",
                        id=call_id,
                        name=name,
                        args=_format_args(args),
                        output=str(result or ""),
                        status=_tool_status(result),
                        **fields,
                    )

                def on_flush():
                    hub.publish("assistant_flush")

                content = client.chat_with_tools(
                    messages,
                    on_tool=on_tool,
                    tool_context=context,
                    on_text=on_text,
                    stop_event=state.stop_event,
                    allowed_tools=allowed,
                    on_flush=on_flush,
                    on_tool_start=on_tool_start,
                )
                if not state.stop_event.is_set() and content is not None:
                    final_text = str(content)
                    # The streaming client returns the final assistant text
                    # without appending it to the conversation; persist it so
                    # the reply survives a UI refresh/backend restart.
                    already_stored = bool(
                        messages
                        and messages[-1].get("role") == "assistant"
                        and not messages[-1].get("tool_calls")
                        and str(messages[-1].get("content") or "") == final_text
                    )
                    if not already_stored:
                        messages.append({
                            "role": "assistant",
                            "content": final_text,
                            "_elwand_mode": mode,
                        })
                total_tokens = int(getattr(client, "last_prompt_tokens", 0) or 0)
                state.total_tokens = total_tokens
                self._persist(session_id, messages, mode=mode)
                self._publish_context(
                    session_id, messages, total_tokens, hub=hub
                )
                if state.stop_event.is_set() or content is None:
                    hub.publish("turn_stopped")
                else:
                    self._update_context_baseline(
                        session_id, messages=messages, warning=False
                    )
                    hub.publish("turn_end", content=content or "")
        except Exception as exc:  # noqa: BLE001
            hub.publish(
                "turn_error",
                error=str(exc),
                trace=traceback.format_exc()[-4000:],
            )
        finally:
            state.running = False
            state.client = None
            state.context = None
            hub.publish("status", running=False)
