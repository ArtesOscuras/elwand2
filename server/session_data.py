"""Parse an Elwand session (session.json) into data for the prototype UI.

The parser is read-only. It accepts either a session directory (with
``session.json`` and ``meta.json``) or the zip that contains them.

The goal is not to reimplement Elwand, but to expose the real session to the
React prototype: messages, tools, inventory snapshots, reconstructed reports
and the generated-file catalogue.
"""

from __future__ import annotations

import json
import re
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote

try:
    from elwand_source import SOURCE  # noqa: F401
except ImportError:
    pass

from src import entity_ids


# ─── helpers ────────────────────────────────────────────────────────────────

def human_size(size: int) -> str:
    value = float(size)
    for unit in ("B", "KB", "MB", "GB"):
        if value < 1024 or unit == "GB":
            if unit == "B":
                return f"{int(value)} B"
            return f"{value:.1f} {unit}"
        value /= 1024
    return f"{value:.1f} GB"


def file_kind(path: str) -> str:
    lower = path.lower()
    if lower.endswith(".md"):
        return "markdown"
    if lower.endswith(".py"):
        return "python"
    if lower.endswith((".json", ".jsonl")):
        return "json"
    if lower.endswith(".rule"):
        return "rule"
    if lower.endswith((".raw", ".http", ".txt")):
        return "raw" if lower.endswith(".raw") else "text"
    if lower.endswith((".dex", ".apk", ".bin", ".xapk", ".zip")):
        return "binary"
    return "text"


def file_tags(path: str) -> list[str]:
    tags: list[str] = []
    if path.startswith("reports/"):
        tags.append("report")
    if path.startswith("pocs/"):
        tags.append("poc")
    if path.startswith("apk/"):
        tags.append("apk")
    if path.startswith("cache/"):
        tags.append("cache")
    if path.startswith("dictionaries/"):
        tags.append("dictionary")
    if path.startswith("rules/"):
        tags.append("rule")
    if path.startswith("navigations/"):
        tags.append("navigation")
    if path in ("session.json", "meta.json"):
        tags.append("session")
    return tags


def clean_user_text(text: str) -> str:
    text = re.sub(r"\n*\[progress\].*$", "", text, flags=re.S)
    text = re.sub(r"\n*\[style\].*$", "", text, flags=re.S)
    text = re.sub(r"\n*\[MODE: .*$", "", text, flags=re.S)
    return text.strip()


def json_args(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        value = json.loads(raw)
    except Exception:
        return {}
    return value if isinstance(value, dict) else {}


def short_args(raw: str | None) -> str:
    if not raw:
        return ""
    try:
        value = json.loads(raw)
    except Exception:
        return raw.replace("\n", " ")[:300]
    if isinstance(value, dict):
        parts = []
        for key, item in value.items():
            text = str(item).replace("\n", " ")
            if len(text) > 70:
                text = text[:67] + "…"
            parts.append(f"{key}={text}")
        return " ".join(parts)[:300]
    return str(value)[:300]


def tool_status(result: str | None) -> str:
    if result is None:
        return "error"
    value = result.strip()
    if not value:
        return "done"
    if value.startswith("Error") or "Traceback (most recent call last)" in value:
        return "error"
    if value.startswith("Tool '") and "cancelled" in value:
        return "error"
    return "done"


def console_tone(tag: Any) -> str:
    if isinstance(tag, dict):
        if "__user__" in tag:
            return "cmd"
        return "muted"
    if tag == "__user__":
        return "cmd"
    if tag == "__md__":
        return "muted"
    colors = {
        "#00cc66": "ok",
        "#5ba3ec": "muted",
        "#f44747": "err",
        "#ce9178": "warn",
    }
    return colors.get(tag, "muted")


# ─── session parser ─────────────────────────────────────────────────────────

class SessionData:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.raw: dict[str, Any] = {}
        self.meta: dict[str, Any] = {}
        self.working_files: dict[str, bytes] = {}
        self.working_file_disk: dict[str, Path] = {}
        self.messages: list[dict[str, Any]] = []
        self.console_segments: list[Any] = []
        self.files: list[dict[str, Any]] = []
        self.reports: list[dict[str, Any]] = []
        self.entities: list[dict[str, Any]] = []
        self.chat_items: list[dict[str, Any]] = []
        self.terminal_lines: list[dict[str, Any]] = []
        self.tool_items: list[dict[str, Any]] = []
        self.event_items: list[dict[str, Any]] = []
        self.tool_names: list[str] = []
        self.stats: dict[str, Any] = {}
        self._session_bytes = 0
        self._load()
        self._build_files()
        self._build_reports()
        self._build_inventory()
        self._build_chat()
        self._build_terminal()
        self._build_tools()
        self._build_stats()

    # ── load ────────────────────────────────────────────────────────────
    def _load(self) -> None:
        if not self.path.exists():
            raise FileNotFoundError(f"Session not found: {self.path}")

        if self.path.is_dir():
            session_path = self.path / "session.json"
            meta_path = self.path / "meta.json"
            self._session_bytes = session_path.stat().st_size
            self.raw = json.loads(session_path.read_text(encoding="utf-8"))
            if meta_path.exists():
                self.meta = json.loads(meta_path.read_text(encoding="utf-8"))
            working = self.path / "workingdirectory"
            if working.is_dir():
                for file in working.rglob("*"):
                    if file.is_file():
                        rel = file.relative_to(working).as_posix()
                        if rel.startswith("lst/"):
                            rel = "dictionaries/" + rel[4:]
                        elif rel.startswith("evidence/"):
                            rel = "navigations/" + rel[9:]
                        try:
                            self.working_files[rel] = file.read_bytes()
                            self.working_file_disk[rel] = file
                        except OSError:
                            continue
            # Legacy/installed layout keeps artifacts at the session root.
            artifact_map = {
                "reports": "reports",
                "lst": "dictionaries",
                "rules": "rules",
                "navigations": "navigations",
                "evidence": "navigations",
                "pocs": "pocs",
                "cache": "cache",
                "handshakes": "handshakes",
            }
            for source, target in artifact_map.items():
                base = self.path / source
                if not base.is_dir():
                    continue
                for file in base.rglob("*"):
                    if not file.is_file():
                        continue
                    rel = f"{target}/{file.relative_to(base).as_posix()}"
                    try:
                        if rel not in self.working_files:
                            self.working_files[rel] = file.read_bytes()
                            self.working_file_disk[rel] = file
                    except OSError:
                        continue
        else:
            with zipfile.ZipFile(self.path) as archive:
                names = archive.namelist()
                session_name = next(
                    (name for name in names if name.endswith("session.json")),
                    None,
                )
                meta_name = next(
                    (name for name in names if name.endswith("meta.json")),
                    None,
                )
                if not session_name:
                    raise FileNotFoundError("session.json not found inside the archive")
                info = archive.getinfo(session_name)
                self._session_bytes = info.file_size
                self.raw = json.loads(archive.read(session_name).decode("utf-8"))
                if meta_name:
                    self.meta = json.loads(archive.read(meta_name).decode("utf-8"))
                prefix = "workingdirectory/"
                for name in names:
                    if name.startswith(prefix) and not name.endswith("/"):
                        rel = name[len(prefix):]
                        if not rel:
                            continue
                        try:
                            self.working_files[rel] = archive.read(name)
                        except (KeyError, OSError):
                            continue

        self.messages = list(self.raw.get("messages") or [])
        self.console_segments = list(self.raw.get("console_segments") or [])

    # ── files ───────────────────────────────────────────────────────────
    def _iter_tool_calls(self):
        for index, message in enumerate(self.messages):
            for call in message.get("tool_calls") or []:
                function = call.get("function") or {}
                yield index, call, function.get("name"), function.get("arguments") or ""

    def _build_files(self) -> None:
        """List real files from the session working directory.

        The viewer no longer reconstructs virtual files from transcript tool
        calls or session metadata. Only files that actually exist on disk (or
        inside the imported workingdirectory/) are listed.
        """
        updated = str(self.raw.get("updated") or self.meta.get("updated") or "")
        updated_label = updated[11:16] if len(updated) >= 16 else "—"
        session_created = (
            updated[:19].replace("T", " ") if len(updated) >= 19 else updated
        )

        files: list[dict[str, Any]] = []
        for path in sorted(self.working_files):
            data = self.working_files[path]
            size_bytes = len(data)
            kind = file_kind(path)
            binary = kind == "binary"
            if binary:
                content = ""
                line_count = 0
            else:
                # Keep text previews bounded while downloading full bytes from
                # the real file on disk through /api/file-raw.
                if size_bytes > 200_000:
                    text = data[:200_000].decode("utf-8", errors="replace")
                    line_count = data.count(b"\n") + (
                        1 if data and not data.endswith(b"\n") else 0
                    )
                else:
                    text = data.decode("utf-8", errors="replace")
                    line_count = (
                        max(1, text.count("\n") + 1) if text else 0
                    )
                content = text

            disk_path = self.working_file_disk.get(path)
            absolute_path = str(disk_path.resolve()) if disk_path else ""
            created = session_created
            if disk_path is not None:
                try:
                    stat = disk_path.stat()
                    stamp = getattr(stat, "st_birthtime", stat.st_mtime)
                    created = datetime.fromtimestamp(stamp).strftime(
                        "%Y-%m-%d %H:%M:%S"
                    )
                except OSError:
                    pass
            raw_url = ""
            if absolute_path and self.path.is_dir():
                raw_url = (
                    "/api/file-raw?session="
                    + quote(self.path.name, safe="")
                    + "&path="
                    + quote(path, safe="")
                )
            files.append(
                {
                    "path": path,
                    "absolutePath": absolute_path,
                    "rawUrl": raw_url,
                    "name": path.rsplit("/", 1)[-1],
                    "kind": kind,
                    "size": human_size(size_bytes),
                    "bytes": size_bytes,
                    "lines": line_count,
                    "updated": updated_label,
                    "created": created,
                    "generatedBy": "workingdirectory",
                    "tags": file_tags(path),
                    "content": content,
                    "missing": False,
                }
            )

        self.files = files
        self.file_reconstruction = {
            "writes": 0,
            "editsApplied": 0,
            "editsFailed": 0,
            "reconstructed": 0,
            "missing": 0,
        }

    def _inventory_names(self) -> tuple[list[str], list[str]]:
        inventory = self._last_tool_result("check_inventory")
        if not inventory:
            return [], []
        dictionaries: list[str] = []
        rules: list[str] = []
        section = None
        for line in inventory.splitlines():
            if line.startswith("Dictionaries ("):
                section = "dict"
                continue
            if line.startswith("Hashcat rules ("):
                section = "rule"
                continue
            if line.startswith("Reports ("):
                section = "report"
                continue
            if line.startswith("  ") and line.strip():
                name = re.split(r"\s{2,}", line.strip())[0]
                if section == "dict":
                    dictionaries.append(name)
                elif section == "rule":
                    rules.append(name)
        return dictionaries, rules

    def _last_tool_result(self, wanted: str) -> str:
        names: dict[str, str] = {}
        for message in self.messages:
            for call in message.get("tool_calls") or []:
                function = call.get("function") or {}
                names[call.get("id")] = function.get("name")
        result = ""
        for message in self.messages:
            if message.get("role") != "tool":
                continue
            if names.get(message.get("tool_call_id")) == wanted:
                result = str(message.get("content") or "")
        return result

    # ── reports ─────────────────────────────────────────────────────────
    def _build_reports(self) -> None:
        reports: list[dict[str, Any]] = []
        for file in self.files:
            if not file["path"].startswith("reports/") or file["kind"] != "markdown":
                continue
            content = file["content"]
            title = file["name"]
            for line in content.splitlines():
                if line.startswith("# "):
                    title = line[2:].strip()
                    break
            summary = ""
            for line in content.splitlines():
                stripped = line.strip()
                if not stripped or stripped.startswith(("#", "|", "-", ">", "```")):
                    continue
                summary = re.sub(r"[*_`]", "", stripped)
                break
            reports.append(
                {
                    "id": file["path"],
                    "title": title,
                    "type": "Markdown",
                    "updated": file["updated"],
                    "summary": summary[:180],
                    "content": content,
                }
            )
        reports.sort(key=lambda item: item["title"].lower())
        self.reports = reports

    # ── inventory ───────────────────────────────────────────────────────
    def _build_inventory(self) -> None:
        status = self._last_tool_result("check_status")
        machines: list[tuple[int, str, str]] = []
        domains: list[str] = []
        counts: dict[str, int] = {}

        in_machines = False
        in_domains = False
        for line in status.splitlines():
            if line.startswith("Machines ("):
                in_machines, in_domains = True, False
                continue
            if line.startswith("Domains ("):
                in_machines, in_domains = False, True
                continue
            if in_machines:
                match = re.match(r"\s*#(\d+)\s+(\S+)\s+device:\s*(.*)", line)
                if match:
                    machines.append(
                        (int(match.group(1)), match.group(2), match.group(3).strip())
                    )
                    continue
                if line.strip() and not line.startswith("  "):
                    in_machines = False
            if in_domains:
                if line.startswith("  ") and line.strip():
                    domains.append(line.strip())
                    continue
                if line.strip() and not line.startswith("  "):
                    in_domains = False
            for key in ("Navigations", "Dictionaries", "Hashcat rules", "Reports"):
                match = re.match(rf"{key}:\s*(\d+)", line)
                if match:
                    counts[key] = int(match.group(1))

        entities: list[dict[str, Any]] = []
        machine_ids: dict[str, str] = {}
        machine_by_id: dict[int, str] = {}

        for number, ip, device in machines:
            entity_id = entity_ids.ensure(
                self.path,
                "machine",
                entity_ids.machine_key(ip),
                (
                    entity_ids.legacy_id("machine", ip),
                    f"lvm{number}",
                ),
            )
            machine_ids[ip] = entity_id
            machine_by_id[number] = entity_id
            entities.append(
                {
                    "id": entity_id,
                    "kind": "machine",
                    "name": ip,
                    "subtitle": f"{device or 'device unknown'} · live inventory",
                    "status": "online",
                    "risk": "medium",
                    "tags": ["live", "recon"],
                    "firstSeen": "—",
                    "lastSeen": "—",
                    "parentId": None,
                    "props": [
                        {"label": "IP", "value": ip, "mono": True},
                        {"label": "Device", "value": device or "device unknown"},
                        {"label": "Inventory ID", "value": f"#{number}", "mono": True},
                        {"label": "Source", "value": "check_status"},
                    ],
                    "relations": [],
                }
            )

        hosts = sorted({host for host in domains if host})
        known_domains = set(hosts)

        def root_for(host: str) -> str:
            # Nest under the deepest other domain registered in this session
            # that is a suffix of the host; otherwise treat it as a root.
            matches = [
                candidate
                for candidate in known_domains
                if candidate != host and host.endswith("." + candidate)
            ]
            return max(matches, key=len) if matches else host

        roots: dict[str, str] = {}
        domain_ids: dict[str, str] = {}

        def ensure_root(name: str) -> str:
            if name in roots:
                return roots[name]
            entity_id = entity_ids.ensure(
                self.path,
                "domain",
                entity_ids.domain_key(name),
                (
                    entity_ids.legacy_id("domain", name),
                    f"lvd-root-{re.sub(r'[^a-z0-9]+', '-', name)}",
                ),
            )
            roots[name] = entity_id
            entities.append(
                {
                    "id": entity_id,
                    "kind": "domain",
                    "name": name,
                    "subtitle": "root domain · live inventory",
                    "status": "online",
                    "risk": "medium",
                    "tags": ["root-domain", "live"],
                    "firstSeen": "—",
                    "lastSeen": "—",
                    "parentId": None,
                    "props": [
                        {"label": "FQDN", "value": name, "mono": True},
                        {"label": "Source", "value": "check_status"},
                    ],
                    "relations": [],
                }
            )
            return entity_id

        for host in hosts:
            root = root_for(host)
            root_id = ensure_root(root)
            if host == root:
                domain_ids[host] = root_id
                continue
            entity_id = entity_ids.ensure(
                self.path,
                "subdomain",
                entity_ids.subdomain_key(host),
                (
                    entity_ids.legacy_id("subdomain", host),
                    f"lvd-{re.sub(r'[^a-z0-9]+', '-', host)}",
                ),
            )
            domain_ids[host] = entity_id
            tags = ["live"]
            name = host.split(".")[0]
            if len(name) == 2:
                tags.append("country-local")
            if "api" in host:
                tags.append("api")
            if any(word in host for word in ("pass", "secure", "vdp", "account", "org-")):
                tags.append("sensitive")
            risk = "high" if any(word in host for word in ("api", "pass", "secure", "vdp", "org-", "account")) else "low"
            entities.append(
                {
                    "id": entity_id,
                    "kind": "subdomain",
                    "name": host,
                    "subtitle": "subdomain · live inventory",
                    "status": "online",
                    "risk": risk,
                    "tags": tags,
                    "firstSeen": "—",
                    "lastSeen": "—",
                    "parentId": root_id,
                    "props": [
                        {"label": "FQDN", "value": host, "mono": True},
                        {"label": "Parent", "value": root},
                        {"label": "Source", "value": "check_status"},
                    ],
                    "relations": [
                        {"kind": "domain", "label": root, "id": root_id}
                    ],
                }
            )

        # Dictionaries / rules from the last check_inventory.
        dictionaries, rules = self._inventory_names()
        for index, name in enumerate(dictionaries, 1):
            dictionary_path = next(
                (
                    candidate
                    for candidate in (
                        self.path / "workingdirectory" / "lst" / name,
                        self.path / "lst" / name,
                    )
                    if candidate.is_file()
                ),
                None,
            )
            is_custom = (
                dictionary_path is not None
                or f"lst/{name}" in self.working_files
                or f"dictionaries/{name}" in self.working_files
            )
            dictionary_kind = "custom" if is_custom else "stock"
            created = ""
            if dictionary_path is not None:
                try:
                    stat = dictionary_path.stat()
                    stamp = getattr(stat, "st_birthtime", stat.st_mtime)
                    created = datetime.fromtimestamp(stamp).strftime(
                        "%Y-%m-%d %H:%M:%S"
                    )
                except OSError:
                    created = ""
            props = [
                {"label": "Path", "value": f"lst/{name}", "mono": True},
                {"label": "Type", "value": dictionary_kind},
                {"label": "Source", "value": "check_inventory"},
            ]
            if created:
                props.append({"label": "Created", "value": created, "mono": True})
            entities.append(
                {
                    "id": entity_ids.ensure(
                        self.path,
                        "dictionary",
                        entity_ids.file_key("dictionary", name),
                        (f"lvdict{index}", entity_ids.legacy_id("dictionary", name)),
                    ),
                    "kind": "dictionary",
                    "name": name,
                    "subtitle": f"{dictionary_kind} wordlist",
                    "status": "online",
                    "risk": "low",
                    "tags": [dictionary_kind, "dictionary"],
                    "firstSeen": created or "—",
                    "lastSeen": "—",
                    "parentId": None,
                    "props": props,
                    "relations": [],
                }
            )
        for index, name in enumerate(rules, 1):
            rule_path = next(
                (
                    candidate
                    for candidate in (
                        self.path / "workingdirectory" / "rules" / name,
                        self.path / "rules" / name,
                    )
                    if candidate.is_file()
                ),
                None,
            )
            is_custom = (
                rule_path is not None
                or f"rules/{name}" in self.working_files
            )
            rule_kind = "custom" if is_custom else "stock"
            created = ""
            if rule_path is not None:
                try:
                    stat = rule_path.stat()
                    stamp = getattr(stat, "st_birthtime", stat.st_mtime)
                    created = datetime.fromtimestamp(stamp).strftime(
                        "%Y-%m-%d %H:%M:%S"
                    )
                except OSError:
                    created = ""
            props = [
                {"label": "Path", "value": f"rules/{name}", "mono": True},
                {"label": "Type", "value": rule_kind},
                {"label": "Source", "value": "check_inventory"},
            ]
            if created:
                props.append({"label": "Created", "value": created, "mono": True})
            entities.append(
                {
                    "id": entity_ids.ensure(
                        self.path,
                        "rule",
                        entity_ids.file_key("rule", name),
                        (f"lvrule{index}", entity_ids.legacy_id("rule", name)),
                    ),
                    "kind": "rule",
                    "name": name,
                    "subtitle": f"{rule_kind} hashcat rule",
                    "status": "online",
                    "risk": "low",
                    "tags": [rule_kind, "rule"],
                    "firstSeen": created or "—",
                    "lastSeen": "—",
                    "parentId": None,
                    "props": props,
                    "relations": [],
                }
            )

        # Endpoints from manage_endpoint calls.
        endpoints: dict[tuple[str, str, str], dict[str, Any]] = {}
        for index, call, name, raw in self._iter_tool_calls():
            if name != "manage_endpoint":
                continue
            args = json_args(raw)
            target = args.get("target")
            path = args.get("path") or "/"
            scheme = args.get("scheme") or "https"
            action = args.get("action")
            note = args.get("note")
            if not target:
                continue
            key = (scheme, str(target), str(path))
            item = endpoints.setdefault(
                key,
                {
                    "scheme": scheme,
                    "target": str(target),
                    "path": str(path),
                    "note": "",
                    "hot": False,
                    "hot_reason": "",
                    "actions": set(),
                },
            )
            if "note" in args and note is not None:
                item["note"] = str(note) if note else ""
            elif note:
                item["note"] = str(note)
            if "hot" in args:
                raw_hot = args.get("hot")
                if isinstance(raw_hot, bool):
                    item["hot"] = raw_hot
                elif isinstance(raw_hot, str):
                    item["hot"] = raw_hot.strip().lower() in (
                        "true",
                        "1",
                        "yes",
                        "on",
                    )
                else:
                    item["hot"] = bool(raw_hot)
            if "hot_reason" in args:
                item["hot_reason"] = str(args.get("hot_reason") or "").strip()
            if action:
                item["actions"].add(str(action))

        endpoint_entities = []
        for index, item in enumerate(
            sorted(endpoints.values(), key=lambda value: (value["target"], value["path"])),
            1,
        ):
            target = item["target"]
            parent_id = None
            if target in domain_ids:
                parent_id = domain_ids[target]
            elif target in machine_ids:
                parent_id = machine_ids[target]
            risk = "medium" if any(word in item["note"] for word in ("403", "401", "invalid", "internal")) else "low"
            endpoint_entities.append(
                {
                    "id": entity_ids.ensure(
                        self.path,
                        "endpoint",
                        entity_ids.endpoint_key(
                            target, item["scheme"], item["path"]
                        ),
                        (f"lve{index}",),
                    ),
                    "kind": "endpoint",
                    "name": item["path"],
                    "subtitle": f"{item['scheme']}://{target}{item['path']}",
                    "status": "online",
                    "risk": risk,
                    "tags": ["endpoint", "live"] + (["api"] if "api" in target else []),
                    "firstSeen": "—",
                    "lastSeen": "—",
                    "parentId": parent_id,
                    "props": [
                        {"label": "Target", "value": target, "mono": True},
                        {"label": "Path", "value": item["path"], "mono": True},
                        {"label": "Scheme", "value": item["scheme"]},
                        {"label": "Hot", "value": "true" if item.get("hot") else "false"},
                        {"label": "Hot reason", "value": item.get("hot_reason") or ""},
                        {"label": "Note", "value": item["note"] or "—"},
                        {"label": "Source", "value": "manage_endpoint"},
                    ],
                    "relations": [],
                }
            )
        entities.extend(endpoint_entities)

        # Directories from check_machine results (the session has one).
        directory_index = 1
        name_by_call: dict[str, str] = {}
        for message in self.messages:
            for call in message.get("tool_calls") or []:
                name_by_call[call.get("id")] = (call.get("function") or {}).get("name")
        for message in self.messages:
            if message.get("role") != "tool":
                continue
            if name_by_call.get(message.get("tool_call_id")) != "check_machine":
                continue
            text = str(message.get("content") or "")
            match = re.search(r"Machine #(\d+):\s*(\S+)", text)
            if not match:
                continue
            number = int(match.group(1))
            machine_id = machine_by_id.get(number)
            if not machine_id:
                continue
            for path_match in re.finditer(r"\[Port (\d+) \(([^)]+)\)\]\s*([^\n]+)", text):
                port, scheme, paths = path_match.groups()
                for path in [item.strip() for item in paths.split(",") if item.strip()]:
                    entities.append(
                        {
                            "id": entity_ids.ensure(
                                self.path,
                                "directory",
                                entity_ids.directory_key(
                                    machine_id, path, int(port), scheme
                                ),
                                (f"lvm{number}-dir{directory_index}",),
                            ),
                            "kind": "directory",
                            "name": path,
                            "subtitle": f"{scheme}://{match.group(2)}:{port}{path}",
                            "status": "online",
                            "risk": "low",
                            "tags": ["directory", "live"],
                            "firstSeen": "—",
                            "lastSeen": "—",
                            "parentId": machine_id,
                            "props": [
                                {"label": "Path", "value": path, "mono": True},
                                {"label": "Port", "value": port, "mono": True},
                                {"label": "Source", "value": "check_machine"},
                            ],
                            "relations": [],
                        }
                    )
                    directory_index += 1

        # Report entities from the reconstructed report files.
        for index, report in enumerate(self.reports, 1):
            report_file = next(
                (item for item in self.files if item["path"] == report["id"]),
                None,
            )
            report_created = (
                (report_file or {}).get("created") or report["updated"]
            )
            report_props = [
                {"label": "Path", "value": report["id"], "mono": True},
                {"label": "Type", "value": "Markdown"},
                {"label": "Updated", "value": report["updated"]},
            ]
            if report_created:
                report_props.append(
                    {"label": "Created", "value": report_created, "mono": True}
                )
            entities.append(
                {
                    "id": entity_ids.ensure(
                        self.path,
                        "report",
                        entity_ids.file_key("report", report["id"]),
                        (f"lvreport{index}",),
                    ),
                    "kind": "report",
                    "name": report["title"],
                    "subtitle": f"Markdown · updated {report['updated']}",
                    "status": "online",
                    "risk": "medium",
                    "tags": ["report", "live"],
                    "firstSeen": report_created or "—",
                    "lastSeen": "—",
                    "parentId": None,
                    "props": report_props,
                    "relations": [],
                }
            )

        # Navigation entities from the navigation files.
        navigation_files = [
            file for file in self.files if file["path"].startswith("navigations/")
        ]
        for index, file in enumerate(navigation_files[:4], 1):
            entities.append(
                {
                    "id": entity_ids.ensure(
                        self.path,
                        "navigation",
                        entity_ids.file_key("navigation", file["path"]),
                        (f"lvnav{index}",),
                    ),
                    "kind": "navigation",
                    "name": file["path"].split("/")[-1],
                    "subtitle": file["path"],
                    "status": "online",
                    "risk": "low",
                    "tags": ["navigation", "browser"],
                    "firstSeen": "—",
                    "lastSeen": "—",
                    "parentId": None,
                    "props": [
                        {"label": "Path", "value": file["path"], "mono": True},
                        {"label": "Source", "value": "browser recorder"},
                    ],
                    "relations": [],
                }
            )

        # File-backed inventory categories.
        existing_keys = {(entity["kind"], entity["name"].lower()) for entity in entities}
        file_categories = [
            ("dictionary", "dictionaries/", "Dictionary · file"),
            ("rule", "rules/", "Hashcat rule · file"),
            ("poc", "pocs/", "Proof of concept · file"),
            ("handshake", "handshakes/", "Handshake · file"),
        ]
        file_index = 0
        for kind, prefix, description in file_categories:
            for file in self.files:
                if not file["path"].startswith(prefix):
                    continue
                name = file["path"].rsplit("/", 1)[-1]
                key = (kind, name.lower())
                if key in existing_keys:
                    continue
                file_index += 1
                props = [
                    {"label": "Path", "value": file["path"], "mono": True},
                    {"label": "Size", "value": file["size"]},
                    {"label": "Source", "value": "working directory"},
                ]
                if file.get("lines"):
                    props.insert(2, {"label": "Lines", "value": f"{file['lines']:,}"})
                if file.get("created"):
                    props.append(
                        {"label": "Created", "value": file["created"], "mono": True}
                    )
                entities.append(
                    {
                        "id": entity_ids.ensure(
                            self.path,
                            kind,
                            entity_ids.file_key(kind, name),
                            (f"file-{kind}-{file_index}",),
                        ),
                        "kind": kind,
                        "name": name,
                        "subtitle": f"{description} · {file['size']}",
                        "status": "online",
                        "risk": "medium" if kind in ("poc", "handshake") else "low",
                        "tags": [kind, "file"],
                        "firstSeen": file.get("created") or "—",
                        "lastSeen": "—",
                        "parentId": None,
                        "props": props,
                        "relations": [],
                    }
                )
                existing_keys.add(key)

        # Real Elwand SQLite inventory (databases/, credentials/).
        try:
            try:
                from .session_db import parse_session_databases
            except ImportError:
                from session_db import parse_session_databases
            entities.extend(parse_session_databases(self.path, entities))
        except Exception:
            # A partial/corrupt database must not hide the session.json data.
            pass

        for entity in entities:
            entity.setdefault("connections", [])
            props = entity.setdefault("props", [])
            existing_note = next(
                (
                    prop
                    for prop in props
                    if prop.get("label") in ("Notes", "Note")
                ),
                None,
            )
            if existing_note:
                existing_note["label"] = "Notes"
            else:
                props.append({"label": "Notes", "value": "—"})

        # Update root domain counts.
        for entity in entities:
            if entity["kind"] == "domain":
                subdomains = [
                    item for item in entities if item.get("parentId") == entity["id"]
                ]
                entity["props"].append(
                    {"label": "Subdomains", "value": str(len(subdomains))}
                )
                entity["subtitle"] = (
                    f"root domain · {len(subdomains)} subdomains · live inventory"
                )

        self.entities = entities

    # ── chat ────────────────────────────────────────────────────────────
    def _build_chat(self) -> None:
        result_by_call: dict[str, str | None] = {}
        result_index: dict[str, int] = {}
        for index, message in enumerate(self.messages):
            if message.get("role") == "tool":
                call_id = message.get("tool_call_id")
                result_by_call[call_id] = message.get("content")
                result_index[call_id] = index

        items: list[dict[str, Any]] = []
        for index, message in enumerate(self.messages):
            role = message.get("role")
            if role == "user":
                text = clean_user_text(str(message.get("content") or ""))
                if not text:
                    continue
                items.append(
                    {
                        "kind": "message",
                        "message": {
                            "id": f"msg-{index}",
                            "role": "user",
                            "text": text,
                            "time": f"#{index}",
                        },
                    }
                )
            elif role == "assistant":
                content = str(message.get("content") or "").strip()
                if content:
                    items.append(
                        {
                            "kind": "message",
                            "message": {
                                "id": f"msg-{index}",
                                "role": "assistant",
                                "text": content,
                                "time": f"#{index}",
                            },
                        }
                    )
                for call_index, call in enumerate(message.get("tool_calls") or []):
                    function = call.get("function") or {}
                    call_id = call.get("id") or f"{index}-{call_index}"
                    result = result_by_call.get(call_id)
                    output = result or ""
                    truncated = False
                    if len(output) > 8000:
                        output = output[:8000] + f"\n… [{len(result or '') - 8000} chars truncated]"
                        truncated = True
                    items.append(
                        {
                            "kind": "tool",
                            "tool": {
                                "id": f"tool-{call_id}",
                                "name": function.get("name") or "tool",
                                "args": short_args(function.get("arguments")),
                                "output": output,
                                "status": tool_status(result),
                                "duration": "—",
                                "truncated": truncated,
                            },
                        }
                    )
            # tool messages are represented by the tool items above

        self.chat_items = items
        self._tool_call_results = result_by_call
        self._tool_call_result_index = result_index

    def chat_page(self, before: int | None, limit: int | None = None) -> dict[str, Any]:
        total = len(self.chat_items)
        if before is None:
            end = total
        else:
            end = max(0, min(total, int(before)))
        if limit is None or int(limit) <= 0:
            start = 0
        else:
            start = max(0, end - int(limit))
        return {
            "items": self.chat_items[start:end],
            "total": total,
            "nextBefore": start if start > 0 else None,
        }

    # ── terminal ────────────────────────────────────────────────────────
    def _build_terminal(self) -> None:
        lines: list[tuple[str, str]] = []
        for segment in self.console_segments:
            if not isinstance(segment, (list, tuple)) or len(segment) < 2:
                continue
            text = str(segment[0] or "")
            tone = console_tone(segment[1])
            for part in text.split("\n"):
                if part:
                    lines.append((part, tone))
        recent = lines[-160:]
        self.terminal_lines = [
            {
                "id": f"term-{index}",
                "ts": "",
                "text": text,
                "tone": tone,
            }
            for index, (text, tone) in enumerate(recent, 1)
        ]
        self._terminal_total = len(self.console_segments)

    # ── tools / events ──────────────────────────────────────────────────
    def _build_tools(self) -> None:
        tools: list[dict[str, Any]] = []
        names: set[str] = set()
        for index, call, name, raw in self._iter_tool_calls():
            if not name:
                continue
            names.add(name)
            call_id = call.get("id")
            result = self._tool_call_results.get(call_id)
            tools.append(
                {
                    "id": f"log-{call_id or index}",
                    "name": name,
                    "args": short_args(raw),
                    "duration": "—",
                    "status": "ok" if tool_status(result) == "done" else "error",
                }
            )
        self.tool_items = tools[-60:]
        self._tool_total = len(tools)
        self.tool_names = sorted(names)

        events = []
        for offset, tool in enumerate(tools[-20:], 1):
            events.append(
                {
                    "seq": len(tools) - 20 + offset,
                    "type": "tool_result",
                    "name": tool["name"],
                    "at": "",
                }
            )
        self.event_items = events

    # ── stats / bundle ──────────────────────────────────────────────────
    def _build_stats(self) -> None:
        roles = {}
        for message in self.messages:
            role = message.get("role")
            roles[role] = roles.get(role, 0) + 1
        tool_calls = sum(len(message.get("tool_calls") or []) for message in self.messages)
        api_tokens = int(self.raw.get("total_api_tokens") or 0)
        try:
            try:
                from context_service import compute_context_usage
            except ImportError:
                from server.context_service import compute_context_usage

            usage = compute_context_usage(self.messages, api_tokens)
        except Exception:
            usage = {
                "context_pct": None,
                "context_limit": 0,
                "tokens": api_tokens,
                "estimated_tokens": 0,
                "used_tokens": 0,
            }
        self.stats = {
            "messages": len(self.messages),
            "assistant": roles.get("assistant", 0),
            "toolMessages": roles.get("tool", 0),
            "userPrompts": roles.get("user", 0),
            "toolCalls": tool_calls,
            "consoleSegments": len(self.console_segments),
            "apiTokens": api_tokens,
            "contextPct": usage.get("context_pct"),
            "contextLimit": usage.get("context_limit"),
            "contextUsedTokens": usage.get("used_tokens"),
            "estimatedTokens": usage.get("estimated_tokens"),
            "sessionBytes": self._session_bytes,
            "files": len(self.files),
        }
        self.meta_view = {
            "name": self.meta.get("name") or "live-session",
            "id": self.meta.get("id") or "",
            "created": self.meta.get("created") or "",
            "updated": self.raw.get("updated") or self.meta.get("updated") or "",
            "target": self.meta.get("target") or "",
            "notes": self.meta.get("notes") or "",
            "mode": self.raw.get("mode") or "agent",
            "graphOrigin": str(self.meta.get("graph_origin") or ""),
        }

    def bundle(self, limit: int | None = None) -> dict[str, Any]:
        page = self.chat_page(None, limit)
        tombstones: list[str] = []
        try:
            raw = json.loads(
                (self.path / "tombstones.json").read_text(encoding="utf-8")
            )
            values = raw.get("ids") if isinstance(raw, dict) else raw
            if isinstance(values, list):
                tombstones = sorted(
                    {
                        str(value).strip()
                        for value in values
                        if str(value).strip()
                    }
                )
        except (OSError, ValueError):
            pass
        return {
            "source": "live",
            "meta": self.meta_view,
            "stats": self.stats,
            "entities": self.entities,
            "tombstones": tombstones,
            "reports": self.reports,
            "files": self.files,
            "chat": page,
            "terminal": {
                "lines": self.terminal_lines,
                "total": self._terminal_total,
            },
            "tools": {
                "items": self.tool_items,
                "total": self._tool_total,
            },
            "events": self.event_items,
            "toolNames": self.tool_names,
            "reconstruction": self.file_reconstruction,
        }

    def summary(self) -> dict[str, Any]:
        return {
            "meta": self.meta_view,
            "stats": self.stats,
            "inventory": {
                "machines": sum(1 for item in self.entities if item["kind"] == "machine"),
                "domains": sum(1 for item in self.entities if item["kind"] in ("domain", "subdomain")),
                "endpoints": sum(1 for item in self.entities if "endpoint" in item["tags"]),
                "directories": sum(1 for item in self.entities if item["kind"] == "directory"),
                "users": sum(1 for item in self.entities if item["kind"] == "user"),
                "groups": 0,
                "people": sum(1 for item in self.entities if item["kind"] == "person"),
                "passwords": sum(1 for item in self.entities if item["kind"] == "password"),
                "hashes": sum(1 for item in self.entities if item["kind"] == "hash"),
                "handshakes": sum(1 for item in self.entities if item["kind"] == "handshake"),
                "tickets": 0,
                "credentials": sum(1 for item in self.entities if item["kind"] == "credential"),
                "dictionaries": sum(1 for item in self.entities if item["kind"] == "dictionary"),
                "rules": sum(1 for item in self.entities if item["kind"] == "rule"),
                "pocs": sum(1 for item in self.entities if item["kind"] == "poc"),
                "navigations": sum(1 for item in self.entities if item["kind"] == "navigation"),
                "shells": sum(1 for item in self.entities if item["kind"] == "shell"),
                "reports": sum(1 for item in self.entities if item["kind"] == "report"),
            },
            "files": self.file_reconstruction,
            "chatItems": len(self.chat_items),
            "toolItems": len(self.tool_items),
        }
