"""Read Elwand SQLite inventory databases into prototype entities.

The parser is deliberately defensive: a session may be partial, may use the
legacy root layout or the newer workingdirectory layout, and may miss tables.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
from pathlib import Path


def _slug(text: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_.-]+", "-", str(text or "").strip()).strip("-")[:60] or "x"


def _short(value, limit: int = 500) -> str:
    text = str(value or "").replace("\r", " ").replace("\n", " ").strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _time(value) -> str:
    text = str(value or "").strip()
    if len(text) >= 19 and text[10:11] == "T":
        return text[11:19]
    if len(text) >= 19 and " " in text:
        return text.split(" ", 1)[1][:8]
    return text or "—"


def _risk_for(value: str, default: str = "low") -> str:
    text = str(value or "").lower()
    if any(word in text for word in ("admin", "domain admin", "critical")):
        return "critical"
    if any(word in text for word in ("password", "hash", "ntlm", "credential")):
        return "high"
    if any(word in text for word in ("http", "smb", "ssh", "rdp", "vpn", "kerberos")):
        return "medium"
    return default


def _connect(path: Path):
    try:
        connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        connection.row_factory = sqlite3.Row
        return connection
    except sqlite3.Error:
        return None


_SOURCE_LABELS = {
    "domain directories": "database",
    "machine directories": "database",
    "directory notes": "notes",
    "manage_endpoint": "agent",
    "webfetch": "agent",
    "fuzz": "fuzzer",
    "webrecorder": "proxy",
    "browser": "proxy",
}


def _source_label(value, default: str = "database") -> str:
    text = str(value or "").strip().lower()
    if not text:
        return default
    return _SOURCE_LABELS.get(text, text)


def _db_flag(value) -> bool:
    if isinstance(value, bool):
        return value
    try:
        return bool(int(value))
    except (TypeError, ValueError):
        return str(value or "").strip().lower() in ("1", "true", "yes", "on")


def _tables(connection) -> set[str]:
    try:
        return {
            str(row[0])
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
    except sqlite3.Error:
        return set()


def _rows(connection, table: str) -> list[dict]:
    try:
        return [
            dict(row)
            for row in connection.execute(
                f"SELECT rowid AS _rowid, * FROM \"{table}\""
            )
        ]
    except sqlite3.Error:
        return []


def parse_session_databases(session_dir: str | Path, existing: list[dict]) -> list[dict]:
    from src import entity_ids

    session_dir = Path(session_dir)
    try:
        entity_ids.migrate_session(session_dir)
    except Exception:
        pass
    existing = list(existing)
    out: list[dict] = []

    ids: set[str] = {str(entity.get("id")) for entity in existing}
    by_id: dict[str, dict] = {
        str(entity.get("id")): entity for entity in existing
    }
    by_kind_name: dict[tuple[str, str], dict] = {}
    by_kind_parent_name: dict[tuple[str, str, str], dict] = {}
    machine_by_ip: dict[str, dict] = {}
    domain_by_name: dict[str, dict] = {}
    user_by_name: dict[str, dict] = {}
    directory_by_key: dict[tuple[str, str, int, str], dict] = {}
    service_by_key: dict[tuple[str, int, str], dict] = {}

    for entity in existing:
        kind = str(entity.get("kind") or "")
        name = str(entity.get("name") or "")
        by_kind_name.setdefault((kind, name.lower()), entity)
        parent = str(entity.get("parentId") or "")
        by_kind_parent_name.setdefault((kind, name.lower(), parent), entity)
        if kind == "machine":
            ip = name
            for prop in entity.get("props") or []:
                if prop.get("label") == "IP":
                    ip = str(prop.get("value") or ip)
                    break
            if ip:
                machine_by_ip.setdefault(ip, entity)
        if kind in ("domain", "subdomain"):
            domain_by_name.setdefault(name.lower(), entity)
        if kind == "user":
            user_by_name.setdefault(name.lower(), entity)

    def make(
        kind: str,
        name: str,
        subtitle: str,
        *,
        entity_id: str | None = None,
        entity_category: str | None = None,
        entity_key: str | None = None,
        legacy_aliases: tuple[str, ...] | list[str] = (),
        parent_id: str | None = None,
        props: list[dict] | None = None,
        tags: list[str] | None = None,
        risk: str = "low",
        status: str = "online",
        first_seen: str = "—",
        last_seen: str = "—",
        relations: list[dict] | None = None,
    ) -> dict:
        identifier = entity_id
        if not identifier:
            category = entity_category or kind
            key = entity_key or f"{kind}:{_slug(name).lower()}:{parent_id or ''}"
            identifier = entity_ids.ensure(
                session_dir, category, key, legacy_aliases
            )
        ids.add(identifier)
        entity = {
            "id": identifier,
            "kind": kind,
            "name": name,
            "subtitle": subtitle,
            "status": status,
            "risk": risk,
            "tags": tags or ["db", "live"],
            "firstSeen": first_seen,
            "lastSeen": last_seen,
            "parentId": parent_id,
            "props": props or [],
            "relations": relations or [],
            "connections": [],
        }
        out.append(entity)
        by_id[identifier] = entity
        by_kind_name.setdefault((kind, name.lower()), entity)
        by_kind_parent_name.setdefault((kind, name.lower(), parent_id or ""), entity)
        return entity

    def ensure(
        kind: str,
        name: str,
        subtitle: str,
        *,
        parent_id: str | None = None,
        parent_aware: bool = False,
        **kwargs,
    ) -> dict:
        key = (kind, name.lower(), parent_id or "")
        if parent_aware and key in by_kind_parent_name:
            return by_kind_parent_name[key]
        if not parent_aware and (kind, name.lower()) in by_kind_name:
            return by_kind_name[(kind, name.lower())]
        return make(kind, name, subtitle, parent_id=parent_id, **kwargs)

    def ensure_machine(ip: str, row: dict) -> dict:
        ip = str(ip or "").strip()
        if not ip:
            return make(
                "machine",
                "unknown",
                "machine",
                entity_category="machine",
                entity_key=entity_ids.machine_key(f"unknown:{row.get('id') or ''}"),
                props=[],
            )
        if ip in machine_by_ip:
            return machine_by_ip[ip]
        hostname = str(row.get("hostname") or "").strip()
        os_name = str(row.get("os") or row.get("device_type") or "").strip()
        device = str(row.get("device_type") or "").strip()
        machine_id = str(row.get("id") or row.get("machine_id") or "").strip()
        props = [
            {"label": "IP", "value": ip, "mono": True},
            {"label": "IPv6", "value": str(row.get("ipv6") or "—"), "mono": True},
            {"label": "Hostname", "value": hostname or "—"},
            {"label": "Model", "value": str(row.get("model") or "—")},
            {"label": "OS", "value": os_name or "—"},
            {"label": "Device", "value": device or "—"},
            {"label": "MAC", "value": str(row.get("mac") or "—"), "mono": True},
            {"label": "Domain", "value": str(row.get("domain") or "—")},
            {"label": "Methods", "value": _short(row.get("methods") or "—")},
            {"label": "Source", "value": "machines.dbs"},
        ]
        if machine_id:
            props.insert(0, {"label": "Machine ID", "value": machine_id, "mono": True})
        entity = make(
            "machine",
            ip,
            f"{device or os_name or 'machine'} · inventory db",
            entity_category="machine",
            entity_key=entity_ids.machine_key(ip),
            legacy_aliases=(entity_ids.legacy_id("machine", ip),),
            props=props,
            risk="medium",
            first_seen=_time(row.get("first_seen")),
            last_seen=_time(row.get("last_seen")),
        )
        machine_by_ip[ip] = entity
        return entity

    def ensure_domain(name: str, row: dict | None = None) -> dict:
        name = str(name or "").strip()
        if not name:
            return make(
                "domain",
                "unknown",
                "domain",
                entity_category="domain",
                entity_key=entity_ids.domain_key(f"unknown:{row.get('domain') or ''}"),
            )
        if name.lower() in domain_by_name:
            return domain_by_name[name.lower()]
        row = row or {}
        entity = make(
            "domain",
            name,
            "domain · inventory db",
            entity_category="domain",
            entity_key=entity_ids.domain_key(name),
            legacy_aliases=(entity_ids.legacy_id("domain", name),),
            props=[
                {"label": "FQDN", "value": name, "mono": True},
                {"label": "Protocol", "value": str(row.get("protocol") or "—")},
                {"label": "Source", "value": "domain db"},
            ],
            risk="medium",
            first_seen=_time(row.get("first_seen")),
            last_seen=_time(row.get("last_seen")),
        )
        domain_by_name[name.lower()] = entity
        return entity

    def ensure_service(parent: dict, port, proto: str, label: str = "", output: str = "") -> dict:
        try:
            port_number = int(port)
        except (TypeError, ValueError):
            port_number = 0
        key = (str(parent.get("id")), port_number, proto.lower())
        if key in service_by_key:
            return service_by_key[key]
        name = f"{port_number}/{proto.lower()} {label}".strip()
        subtitle = f"{parent.get('name')} · {label or proto.upper()}"
        props = [
            {"label": "Port", "value": f"{port_number}/{proto.lower()}", "mono": True},
            {"label": "Service", "value": label or proto.upper()},
            {"label": "Source", "value": "inventory db"},
        ]
        if output:
            props.append({"label": "Output", "value": _short(output, 700)})
        entity = ensure(
            "service",
            name,
            subtitle,
            entity_category="service",
            entity_key=entity_ids.service_key(
                str(parent.get("id")), port_number, proto
            ),
            legacy_aliases=(entity_ids.legacy_id("service", name),),
            parent_id=str(parent.get("id")),
            parent_aware=True,
            props=props,
            risk="medium",
            tags=["service", "db"],
            relations=[{"kind": parent.get("kind", "host"), "label": parent.get("name", ""), "id": parent.get("id")}],
        )
        service_by_key[key] = entity
        return entity

    def ensure_directory(
        parent: dict,
        path: str,
        port,
        scheme: str,
        note: str = "",
        source: str = "directories db",
        hot: bool | None = None,
        hot_reason: str | None = None,
    ) -> dict:
        path = str(path or "/").strip() or "/"
        try:
            port_number = int(port)
        except (TypeError, ValueError):
            port_number = 0
        scheme = str(scheme or "https").lower()
        key = (str(parent.get("id")), path.lower(), port_number, scheme)
        if key in directory_by_key:
            entity = directory_by_key[key]
            if note and not any(prop.get("label") == "Note" for prop in entity.get("props") or []):
                entity["props"].append({"label": "Note", "value": note})
            if hot is not None:
                hot_value = "true" if hot else "false"
                hot_prop = next(
                    (prop for prop in entity.get("props") or [] if prop.get("label") == "Hot"),
                    None,
                )
                if hot_prop is None:
                    entity.setdefault("props", []).append(
                        {"label": "Hot", "value": hot_value}
                    )
                else:
                    hot_prop["value"] = hot_value
            if hot_reason is not None:
                reason_prop = next(
                    (
                        prop
                        for prop in entity.get("props") or []
                        if prop.get("label") == "Hot reason"
                    ),
                    None,
                )
                if reason_prop is None:
                    entity.setdefault("props", []).append(
                        {"label": "Hot reason", "value": str(hot_reason or "")}
                    )
                else:
                    reason_prop["value"] = str(hot_reason or "")
            return entity
        target = str(parent.get("name") or "")
        if not (parent.get("kind") == "subdomain" and target != "[self]"):
            for relation in parent.get("relations") or []:
                if relation.get("kind") not in ("domain", "subdomain", "machine"):
                    continue
                label = str(relation.get("label") or target)
                if label == "[self]":
                    host = by_id.get(str(relation.get("id") or ""))
                    for inner in (host or {}).get("relations") or []:
                        if inner.get("kind") == "domain":
                            label = str(inner.get("label") or label)
                            break
                target = label
                break
        authority = (
            target
            if (scheme == "https" and port_number == 443)
            or (scheme == "http" and port_number == 80)
            else f"{target}:{port_number}"
        )
        props = [
            {"label": "Domain", "value": target, "mono": True},
            {"label": "Path", "value": path, "mono": True},
            {"label": "Port", "value": str(port_number), "mono": True},
            {"label": "Scheme", "value": scheme},
            {"label": "Hot", "value": "true" if hot else "false"},
            {"label": "Hot reason", "value": str(hot_reason or "")},
            {"label": "Source", "value": source},
        ]
        if note:
            props.append({"label": "Note", "value": note})
        host_id = str(parent.get("parentId") or parent.get("id") or "")
        entity = ensure(
            "directory",
            path,
            f"{scheme}://{authority}{path}",
            entity_category="directory",
            entity_key=entity_ids.directory_key(
                host_id, path, port_number, scheme
            ),
            legacy_aliases=(entity_ids.legacy_id("directory", path),),
            parent_id=str(parent.get("id")),
            parent_aware=True,
            props=props,
            risk="low",
            tags=["web", "db"],
            relations=[{"kind": parent.get("kind", "host"), "label": target, "id": parent.get("id")}],
        )
        directory_by_key[key] = entity
        return entity

    def ensure_user(username: str, row: dict | None = None) -> dict:
        username = str(username or "").strip()
        if not username:
            return make("user", "unknown", "user")
        if username.lower() in user_by_name:
            return user_by_name[username.lower()]
        row = row or {}
        user_id = str(row.get("id") or row.get("user_id") or "").strip()
        props = []
        if user_id:
            props.append({"label": "User ID", "value": user_id, "mono": True})
        props.extend(
            [
                {"label": "Username", "value": username, "mono": True},
                {"label": "Machine", "value": str(row.get("machine") or "—")},
                {"label": "Domain", "value": str(row.get("domain") or "—")},
                {"label": "Groups", "value": str(row.get("groups") or "—")},
                {"label": "Origin", "value": str(row.get("origin") or "—")},
                {"label": "Notes", "value": str(row.get("notes") or "—")},
                {"label": "Source", "value": str(row.get("source") or "credentials.dbs")},
            ]
        )
        entity = make(
            "user",
            username,
            str(row.get("domain") or "user · inventory db"),
            entity_category="user",
            entity_key=entity_ids.user_key(username),
            legacy_aliases=(entity_ids.legacy_id("user", username),),
            props=props,
            risk="medium",
            tags=["user", "db"],
        )
        user_by_name[username.lower()] = entity
        return entity

    # ── machines.dbs ────────────────────────────────────────────────────
    machines_db = session_dir / "databases" / "machines.dbs"
    if machines_db.is_file():
        connection = _connect(machines_db)
        if connection:
            for row in _rows(connection, "machines"):
                ensure_machine(row.get("ip"), row)
            connection.close()

    # ── domain DBs ──────────────────────────────────────────────────────
    for db_path in sorted((session_dir / "databases").glob("*.dbs")):
        if db_path.name == "machines.dbs" or db_path.name.startswith("machine_"):
            continue
        connection = _connect(db_path)
        if not connection:
            continue
        tables = _tables(connection)
        if "domain_info" not in tables:
            connection.close()
            continue
        domains = _rows(connection, "domain_info")
        for row in domains:
            domain = ensure_domain(row.get("domain"), row)
            domain_machine_rows = _rows(connection, "domain_machines")
            self_ip = ""
            for machine_row in domain_machine_rows:
                candidate = str(machine_row.get("machine_ip") or "").strip()
                if candidate:
                    self_ip = candidate
                    break

            root_name = str(domain.get("name") or "")

            def ensure_subdomain(name: str, sub_row: dict | None = None) -> dict:
                name = str(name or "").strip()
                if not name or name == root_name:
                    name = "[self]"
                if name == "[self]":
                    return ensure(
                        "subdomain",
                        "[self]",
                        f"root domain · {root_name}",
                        entity_category="subdomain",
                        entity_key=entity_ids.subdomain_key("[self]", root_name),
                        legacy_aliases=(
                            entity_ids.legacy_id("subdomain", "[self]"),
                        ),
                        parent_id=str(domain.get("id")),
                        parent_aware=True,
                        props=[
                            {"label": "FQDN", "value": root_name, "mono": True},
                            {"label": "IP", "value": self_ip or "—", "mono": True},
                            {"label": "Parent", "value": root_name or "—"},
                            {"label": "Role", "value": "root domain (self)"},
                            {"label": "Source", "value": "domain db"},
                        ],
                        risk="medium",
                        tags=["subdomain", "self", "db"],
                        relations=[{"kind": "domain", "label": root_name, "id": str(domain.get("id"))}],
                    )
                return ensure(
                    "subdomain",
                    name,
                    f"subdomain of {root_name}",
                    entity_category="subdomain",
                    entity_key=entity_ids.subdomain_key(name),
                    legacy_aliases=(
                        entity_ids.legacy_id("subdomain", name),
                    ),
                    parent_id=str(domain.get("id")),
                    parent_aware=True,
                    props=[
                        {"label": "FQDN", "value": name, "mono": True},
                        {"label": "IP", "value": str((sub_row or {}).get("ip") or "—"), "mono": True},
                        {"label": "Parent", "value": root_name or "—"},
                        {"label": "Method", "value": str((sub_row or {}).get("method") or "—")},
                        {"label": "Source", "value": "domain db"},
                    ],
                    risk="medium",
                    tags=["subdomain", "db"],
                    relations=[{"kind": "domain", "label": root_name, "id": str(domain.get("id"))}],
                )

            self_entity = ensure_subdomain("[self]")
            subdomain_map: dict[str, dict] = {"[self]": self_entity}
            for sub_row in _rows(connection, "subdomains"):
                sub = str(sub_row.get("subdomain") or "").strip()
                if not sub:
                    continue
                subdomain_map[sub.lower()] = ensure_subdomain(sub, sub_row)

            def host_entity(sub_name) -> dict:
                key = str(sub_name or "").strip()
                if not key:
                    return self_entity
                return subdomain_map.get(key.lower()) or ensure_subdomain(key)

            # web services → apex host ([self])
            for service_row in _rows(connection, "web_services"):
                port = service_row.get("port")
                output = str(service_row.get("output") or "")
                label = "HTTPS" if str(port) == "443" else "HTTP" if str(port) == "80" else "HTTP"
                ensure_service(self_entity, port, "tcp", label, output)
            # directories → service (if port known) → directory
            for directory_row in _rows(connection, "directories"):
                port = directory_row.get("port")
                scheme = str(directory_row.get("scheme") or "https")
                label = "HTTPS" if str(port) == "443" else "HTTP"
                parent = host_entity(directory_row.get("subdomain"))
                service = ensure_service(parent, port, "tcp", label)
                ensure_directory(
                    service,
                    directory_row.get("path"),
                    port,
                    scheme,
                    source=_source_label(directory_row.get("source")),
                    hot=_db_flag(directory_row.get("hot")),
                    hot_reason=str(directory_row.get("hot_reason") or ""),
                )
            # notes attach to the directory
            for note_row in _rows(connection, "directory_notes"):
                port = note_row.get("port")
                scheme = str(note_row.get("scheme") or "https")
                label = "HTTPS" if str(port) == "443" else "HTTP"
                service = ensure_service(self_entity, port, "tcp", label)
                ensure_directory(
                    service,
                    note_row.get("path"),
                    port,
                    scheme,
                    note=str(note_row.get("note") or ""),
                    source="notes",
                )
            # domain ↔ machine
            for link in _rows(connection, "domain_machines"):
                machine_ip = str(link.get("machine_ip") or "").strip()
                machine = machine_by_ip.get(machine_ip)
                if not machine:
                    machine = ensure_machine(machine_ip, {})
                if machine:
                    domain.setdefault("relations", []).append(
                        {"kind": "machine", "label": str(machine.get("name") or machine_ip), "id": str(machine.get("id"))}
                    )
        connection.close()

    # ── per-machine DBs ─────────────────────────────────────────────────
    for db_path in sorted((session_dir / "databases").glob("machine_*.dbs")):
        connection = _connect(db_path)
        if not connection:
            continue
        tables = _tables(connection)
        machine = None
        if "machine_info" in tables:
            rows = _rows(connection, "machine_info")
            if rows:
                row = dict(rows[0])
                match = re.match(r"machine_(\d+)\.dbs$", db_path.name)
                if match:
                    row.setdefault("machine_id", match.group(1))
                machine = ensure_machine(row.get("ip"), row)
        if machine is None:
            # fall back to the machine id encoded in the filename
            match = re.match(r"machine_(\d+)\.dbs$", db_path.name)
            if match:
                machine = machine_by_ip.get(str(match.group(1))) or next(iter(machine_by_ip.values()), None)
        if machine is not None:
            for port_row in _rows(connection, "tcp_ports"):
                ensure_service(machine, port_row.get("port"), "tcp", str(port_row.get("service") or "TCP"))
            for port_row in _rows(connection, "udp_ports"):
                ensure_service(machine, port_row.get("port"), "udp", str(port_row.get("service") or "UDP"))
            for web_row in _rows(connection, "web_services"):
                port = web_row.get("port")
                label = "HTTPS" if str(port) == "443" else "HTTP"
                ensure_service(machine, port, "tcp", label, str(web_row.get("output") or ""))
            for directory_row in _rows(connection, "directories"):
                port = directory_row.get("port")
                scheme = str(directory_row.get("scheme") or "https")
                label = "HTTPS" if str(port) == "443" else "HTTP"
                service = ensure_service(machine, port, "tcp", label)
                ensure_directory(
                    service,
                    directory_row.get("path"),
                    port,
                    scheme,
                    source=_source_label(directory_row.get("source")),
                    hot=_db_flag(directory_row.get("hot")),
                    hot_reason=str(directory_row.get("hot_reason") or ""),
                )
            for note_row in _rows(connection, "directory_notes"):
                port = note_row.get("port")
                scheme = str(note_row.get("scheme") or "https")
                label = "HTTPS" if str(port) == "443" else "HTTP"
                service = ensure_service(machine, port, "tcp", label)
                ensure_directory(
                    service,
                    note_row.get("path"),
                    port,
                    scheme,
                    note=str(note_row.get("note") or ""),
                    source="notes",
                )
        connection.close()

    # ── credentials DB ──────────────────────────────────────────────────
    credentials_db = session_dir / "credentials" / "credentials.dbs"
    if credentials_db.is_file():
        connection = _connect(credentials_db)
        if connection:
            tables = _tables(connection)
            for row in _rows(connection, "users") if "users" in tables else []:
                ensure_user(row.get("username"), row)
            for row in _rows(connection, "credentials") if "credentials" in tables else []:
                username = str(row.get("username") or "").strip()
                user = ensure_user(username, {"domain": row.get("domain")})
                domain_name = str(row.get("domain") or "").strip()
                domain = domain_by_name.get(domain_name.lower()) if domain_name else None
                credential_id = str(row.get("id") or "").strip()
                props = []
                if credential_id:
                    props.append(
                        {"label": "Credential ID", "value": credential_id, "mono": True}
                    )
                credential_type = str(row.get("credential_type") or "").strip()
                if not credential_type:
                    if row.get("certificate"):
                        credential_type = "certificate"
                    elif row.get("private_key"):
                        credential_type = "ssh-key"
                    elif row.get("hash_nt") and not row.get("password"):
                        credential_type = "ntlm"
                    elif row.get("password"):
                        credential_type = "password"
                    else:
                        credential_type = "none"
                props.extend(
                    [
                        {"label": "Username", "value": username or "—", "mono": True},
                        {"label": "Type", "value": credential_type},
                        {"label": "Password", "value": str(row.get("password") or "—"), "mono": True},
                        {"label": "Domain", "value": domain_name or "—"},
                        {"label": "NTLM", "value": str(row.get("hash_nt") or "—"), "mono": True},
                        {"label": "Certificate", "value": str(row.get("certificate") or "—"), "mono": True},
                        {"label": "Private key", "value": str(row.get("private_key") or "—"), "mono": True},
                        {"label": "Password origin", "value": str(row.get("password_origin") or "—")},
                        {"label": "Hash origin", "value": str(row.get("hash_nt_origin") or "—")},
                        {"label": "Notes", "value": str(row.get("notes") or "—")},
                        {"label": "Source", "value": "credentials.dbs"},
                    ]
                )
                relations = []
                if user:
                    relations.append({"kind": "user", "label": str(user.get("name") or username), "id": str(user.get("id"))})
                if domain:
                    relations.append({"kind": "domain", "label": str(domain.get("name") or domain_name), "id": str(domain.get("id"))})
                ensure(
                    "credential",
                    username or f"credential-{row.get('id')}",
                    f"credential · {domain_name or 'local'}",
                    entity_category="credential",
                    entity_key=entity_ids.credential_key(row.get("id") or row.get("_rowid")),
                    legacy_aliases=(
                        (entity_ids.legacy_id("credential", username),)
                        if username
                        else ()
                    ),
                    props=props,
                    risk="high",
                    tags=["credential", "db"],
                    relations=relations,
                )
            for row in _rows(connection, "passwords") if "passwords" in tables else []:
                password = str(row.get("password") or "").strip()
                if not password:
                    continue
                ensure(
                    "password",
                    password,
                    "password · inventory db",
                    entity_category="password",
                    entity_key=entity_ids.password_key(
                        row.get("_rowid") if row.get("_rowid") is not None else row.get("id")
                    ),
                    legacy_aliases=(entity_ids.legacy_id("password", password),),
                    props=[
                        {"label": "Value", "value": password, "mono": True},
                        {"label": "Origin", "value": str(row.get("origin") or "—")},
                        {"label": "Notes", "value": str(row.get("notes") or "—")},
                        {"label": "Source", "value": "credentials.dbs"},
                    ],
                    risk="high",
                    tags=["password", "db"],
                )
            for row in _rows(connection, "hashes") if "hashes" in tables else []:
                hash_value = str(row.get("hash") or "").strip()
                if not hash_value:
                    continue
                hash_type = str(row.get("type") or "hash").strip()
                short = hash_value if len(hash_value) <= 24 else hash_value[:24] + "…"
                hash_id = str(row.get("id") or "").strip()
                props = []
                if hash_id:
                    props.append({"label": "Hash ID", "value": hash_id, "mono": True})
                props.extend(
                    [
                        {"label": "Type", "value": hash_type},
                        {"label": "Hash", "value": hash_value, "mono": True},
                        {"label": "Salt", "value": str(row.get("salt") or "—"), "mono": True},
                        {"label": "Peper", "value": str(row.get("peper") or "—"), "mono": True},
                        {"label": "Mode", "value": str(row.get("hascat_mode") or "—"), "mono": True},
                        {"label": "Origin", "value": str(row.get("origin_obteined") or "—")},
                        {"label": "Notes", "value": str(row.get("notes") or "—")},
                        {"label": "Obtained", "value": str(row.get("obtained_date_time") or "—")},
                        {"label": "Source", "value": "credentials.dbs"},
                    ]
                )
                ensure(
                    "hash",
                    f"{hash_type} {short}",
                    f"hash · {hash_type}",
                    entity_category="hash",
                    entity_key=entity_ids.hash_key(hash_id or row.get("_rowid")),
                    legacy_aliases=(
                        (f"db-hash-{hash_id}",)
                        if hash_id
                        else ()
                    ),
                    props=props,
                    risk="high",
                    tags=["hash", "db"],
                )
            connection.close()

    # ── people DB ───────────────────────────────────────────────────────
    people_db = session_dir / "databases" / "people.dbs"
    if people_db.is_file():
        connection = _connect(people_db)
        if connection:
            for row in _rows(connection, "people"):
                first = str(row.get("first_name") or "").strip()
                last = str(row.get("last_name") or "").strip()
                name = f"{first} {last}".strip() or str(row.get("username") or "person")
                user = user_by_name.get(str(row.get("username") or "").lower())
                person_id = str(row.get("id") or "").strip()
                props = []
                if person_id:
                    props.append({"label": "Person ID", "value": person_id, "mono": True})
                props.extend(
                    [
                        {"label": "Name", "value": name},
                        {"label": "Role", "value": str(row.get("role") or "—")},
                        {"label": "Interests", "value": str(row.get("interests") or "—")},
                        {"label": "Notes", "value": str(row.get("notes") or "—")},
                        {"label": "Source", "value": str(row.get("source") or "people.dbs")},
                    ]
                )
                relations = []
                if user:
                    relations.append({"kind": "user", "label": str(user.get("name") or name), "id": str(user.get("id"))})
                ensure(
                    "person",
                    name,
                    str(row.get("role") or "person · inventory db"),
                    entity_category="person",
                    entity_key=entity_ids.person_key(person_id or row.get("_rowid")),
                    legacy_aliases=(
                        entity_ids.legacy_id("person", name),
                        entity_ids.legacy_id("person", name.lower()),
                    ),
                    props=props,
                    risk="low",
                    tags=["person", "db"],
                    relations=relations,
                )
            connection.close()

    # ── cookies inventory ───────────────────────────────────────────────
    try:
        try:
            from . import cookie_store
        except ImportError:
            import cookie_store

        for cookie in cookie_store.list_cookies(session_dir):
            cookie_id = cookie.get("entity_id") or cookie_store.cookie_entity_id(
                cookie["id"]
            )
            name = str(cookie.get("name") or "")
            domain = str(cookie.get("domain") or "")
            subdomain = str(cookie.get("subdomain") or "")
            active_webfetch = bool(cookie.get("active_webfetch"))
            active_browser = bool(cookie.get("active_browser"))
            channels = []
            if active_webfetch:
                channels.append("webfetch")
            if active_browser:
                channels.append("browser")
            subtitle = f"cookie · {domain or subdomain or '—'}"
            if channels:
                subtitle += f" · active {'+'.join(channels)}"
            props = [
                {"label": "Cookie ID", "value": f"#{cookie.get('id')}", "mono": True},
                {"label": "Name", "value": name, "mono": True},
                {
                    "label": "Value",
                    "value": str(cookie.get("value") if cookie.get("value") is not None else ""),
                    "mono": True,
                },
                {"label": "Domain", "value": domain or "—", "mono": True},
                {"label": "Subdomain", "value": subdomain or "—", "mono": True},
                {"label": "User", "value": str(cookie.get("user") or "—")},
                {"label": "Type", "value": str(cookie.get("type") or "—")},
                {"label": "Path", "value": str(cookie.get("path") or "/"), "mono": True},
                {"label": "Secure", "value": "yes" if cookie.get("secure") else "no"},
                {"label": "HttpOnly", "value": "yes" if cookie.get("http_only") else "no"},
                {"label": "SameSite", "value": str(cookie.get("same_site") or "—")},
                {
                    "label": "Expires",
                    "value": cookie_store.format_expires(cookie.get("expires")),
                    "mono": True,
                },
                {"label": "Active webfetch", "value": "yes" if active_webfetch else "no"},
                {"label": "Active browser", "value": "yes" if active_browser else "no"},
                {"label": "Notes", "value": str(cookie.get("notes") or "—")},
                {"label": "Source", "value": str(cookie.get("source") or "manual")},
            ]
            make(
                "cookie",
                f"{name} @ {domain}" if domain else name,
                subtitle,
                entity_id=cookie_id,
                entity_category="cookie",
                entity_key=entity_ids.cookie_key(cookie["id"]),
                legacy_aliases=(f"cookie-{cookie['id']}",),
                props=props,
                risk="high" if cookie.get("value") else "medium",
                tags=["cookie", "cookies", "db"]
                + (["active-webfetch"] if active_webfetch else [])
                + (["active-browser"] if active_browser else []),
                first_seen=str(cookie.get("created_at") or "—"),
                last_seen=str(cookie.get("updated_at") or "—"),
            )
    except Exception:
        pass

    # ── handshake files ─────────────────────────────────────────────────
    handshakes_dir = session_dir / "handshakes"
    if handshakes_dir.is_dir():
        for path in sorted(handshakes_dir.glob("*")):
            if not path.is_file() or path.suffix.lower() not in (".pcap", ".cap"):
                continue
            ensure(
                "handshake",
                path.name,
                "captured handshake · file",
                entity_category="handshake",
                entity_key=entity_ids.file_key("handshake", path.name),
                legacy_aliases=(entity_ids.legacy_id("handshake", path.name),),
                props=[
                    {"label": "File", "value": path.name, "mono": True},
                    {"label": "Size", "value": f"{path.stat().st_size} B"},
                    {"label": "Source", "value": "handshakes/"},
                ],
                risk="medium",
                tags=["handshake", "wifi", "file"],
            )

    # ── Social-misc objects and explicit connections ─────────────────────
    try:
        try:
            from . import social_store
        except ImportError:
            import social_store

        social_label = getattr(social_store, "SOCIAL_LABELS", {})
        for row in social_store.list_objects(session_dir):
            object_class = str(row.get("object_class") or "social").strip()
            object_type = str(row.get("object_type") or "").strip()
            metadata = row.get("metadata") or {}
            kind = "group" if object_class == "group" else "social"
            label = social_label.get(object_class, object_class.replace("-", " ").title())
            subtitle = f"{label.lower()} · social-misc"
            if object_type:
                subtitle = f"{label.lower()} · {object_type}"
            node_label = social_store.node_label(row) or str(row.get("name") or "")
            social_ref = entity_ids.ensure(
                session_dir,
                "social",
                entity_ids.social_key(row["id"]),
                (f"social-{row['id']}",),
            )
            props = [
                {"label": "Class", "value": label},
                {"label": "Type", "value": object_type or "—"},
                {"label": "Social ID", "value": social_ref, "mono": True},
                {"label": "Node label", "value": node_label or "—", "mono": True},
            ]
            if object_class == "social-profile":
                props.extend(
                    [
                        {"label": "URL", "value": str(metadata.get("url") or row.get("value") or "—"), "mono": True},
                        {"label": "Handle", "value": social_store.profile_handle(str(metadata.get("url") or row.get("value") or "")) or "—"},
                    ]
                )
            elif object_class == "phone":
                props.append({"label": "Number", "value": str(metadata.get("number") or row.get("value") or "—"), "mono": True})
            elif object_class == "bank-account":
                if object_type.lower() in ("crypto-wallet", "crypto", "wallet"):
                    props.extend(
                        [
                            {"label": "Network", "value": str(metadata.get("network") or "—")},
                            {"label": "Address", "value": str(metadata.get("address") or row.get("value") or "—"), "mono": True},
                        ]
                    )
                else:
                    props.extend(
                        [
                            {"label": "IBAN", "value": str(metadata.get("iban") or row.get("value") or "—"), "mono": True},
                            {"label": "Holder", "value": str(metadata.get("holder") or "—")},
                            {"label": "Bank", "value": str(metadata.get("bank") or "—")},
                            {"label": "SWIFT", "value": str(metadata.get("swift") or "—"), "mono": True},
                        ]
                    )
            elif object_class == "company":
                props.append({"label": "Registration", "value": str(metadata.get("registration") or "—"), "mono": True})
            elif object_class == "document":
                props.extend(
                    [
                        {"label": "File", "value": str(metadata.get("filename") or row.get("value") or "—"), "mono": True},
                        {"label": "Extension", "value": str(metadata.get("extension") or "—")},
                        {"label": "Path", "value": str(metadata.get("path") or "—"), "mono": True},
                    ]
                )
            elif object_class == "property":
                props.extend(
                    [
                        {"label": "Address", "value": str(metadata.get("address") or row.get("value") or "—"), "mono": True},
                        {"label": "Tenant", "value": str(metadata.get("tenant") or "—")},
                        {"label": "Owner", "value": str(metadata.get("owner") or "—")},
                    ]
                )
            else:
                props.append({"label": "Value", "value": str(row.get("value") or "—"), "mono": True})
            props.extend(
                [
                    {"label": "Notes", "value": str(row.get("notes") or "—")},
                    {"label": "Source", "value": str(row.get("source") or "manual")},
                ]
            )
            make(
                kind,
                node_label or str(row.get("name") or f"social-{row['id']}"),
                subtitle,
                entity_id=social_ref,
                props=props,
                risk="low",
                tags=["social", "social-misc", object_class],
                first_seen=str(row.get("created_at") or "—"),
                last_seen=str(row.get("updated_at") or "—"),
            )

        # Existing users carry their group membership as a comma-separated
        # column. Materialise each group once and connect the user to it.
        for entity in out:
            if entity.get("kind") != "user":
                continue
            raw_groups = ""
            for prop in entity.get("props") or []:
                if prop.get("label") == "Groups":
                    raw_groups = str(prop.get("value") or "")
                    break
            raw_groups = str(raw_groups or "").strip()
            if not raw_groups or raw_groups in ("—", "-"):
                continue
            for group_name in raw_groups.split(","):
                group_name = group_name.strip()
                if not group_name or group_name in ("—", "-"):
                    continue
                group = ensure(
                    "group",
                    group_name,
                    "group · user membership",
                    entity_category="group",
                    entity_key=entity_ids.user_group_key(group_name),
                    legacy_aliases=(entity_ids.legacy_id("group", group_name),),
                    props=[
                        {"label": "Class", "value": "Group"},
                        {"label": "Type", "value": "user group"},
                        {"label": "Source", "value": "credentials.dbs"},
                    ],
                    tags=["social", "social-misc", "group"],
                )
                relations = group.setdefault("relations", [])
                if not any(rel.get("id") == entity["id"] for rel in relations):
                    relations.append(
                        {
                            "kind": "user",
                            "label": str(entity.get("name") or ""),
                            "id": str(entity.get("id") or ""),
                        }
                    )

        all_entities = list(existing) + list(out)
        by_id = {str(item.get("id")): item for item in all_entities}
        try:
            entity_ids.rewrite_legacy_references(session_dir)
        except Exception:
            pass

        hidden_connections: set[tuple[str, str, str]] = set()
        try:
            for hidden in social_store.list_hidden_connections(session_dir):
                pair = tuple(
                    sorted(
                        (
                            str(hidden.get("from_ref") or ""),
                            str(hidden.get("to_ref") or ""),
                        )
                    )
                )
                hidden_connections.add(
                    (pair[0], pair[1], str(hidden.get("reason") or ""))
                )
        except Exception:
            pass

        def add_connection(
            owner: dict,
            other_id: str,
            reason: str,
            direction: str,
            connection_id: str = "",
        ) -> None:
            other = by_id.get(str(other_id))
            if not other or other is owner:
                return
            connections = owner.setdefault("connections", [])
            if any(
                item.get("id") == other["id"] and item.get("reason") == reason
                for item in connections
            ):
                return
            connections.append(
                {
                    "id": other["id"],
                    "name": other.get("name") or "",
                    "kind": other.get("kind") or "",
                    "reason": reason,
                    "direction": direction,
                    "connectionId": connection_id,
                }
            )

        # Existing inventory relations (domain↔machine, person↔user, ...).
        for entity in all_entities:
            for relation in entity.get("relations") or []:
                target = str(relation.get("id") or "")
                if not target or target not in by_id:
                    continue
                label = str(relation.get("kind") or relation.get("label") or "relation")
                reason = f"Inventory {label} link"
                pair = tuple(sorted((str(entity["id"]), target)))
                if (pair[0], pair[1], reason) in hidden_connections:
                    continue
                connection_id = "d-" + hashlib.sha1(
                    f"{pair[0]}|{pair[1]}|{reason}".encode("utf-8", "replace")
                ).hexdigest()[:16]
                add_connection(entity, target, reason, "outgoing", connection_id)
                add_connection(
                    by_id[target], entity["id"], reason, "incoming", connection_id
                )

        for entity in out:
            props = entity.setdefault("props", [])
            existing = next(
                (
                    prop
                    for prop in props
                    if prop.get("label") in ("Notes", "Note")
                ),
                None,
            )
            if existing:
                existing["label"] = "Notes"
            else:
                props.append({"label": "Notes", "value": "—"})

        # Explicit connections from social.dbs, with their user/agent reason.
        for row in social_store.list_connections(session_dir):
            from_ref = str(row.get("from_ref") or "")
            to_ref = str(row.get("to_ref") or "")
            reason = str(row.get("reason") or "").strip() or "Connected"
            if from_ref not in by_id or to_ref not in by_id:
                continue
            connection_id = f"sc-{row.get('id')}"
            add_connection(
                by_id[from_ref], to_ref, reason, "outgoing", connection_id
            )
            add_connection(
                by_id[to_ref], from_ref, reason, "incoming", connection_id
            )
    except Exception:
        # Social data is optional; a malformed database must not hide the rest
        # of the inventory.
        pass

    return out
