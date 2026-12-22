"""Unified ``inventory`` tool implementation.

Provides bounded, paginated inspection and single-object management of the
session inventory. File-backed categories are list-only; bulk deletion is
never exposed to the model.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
from pathlib import Path

from src import elwand_paths, entity_ids

DEFAULT_LIMIT = 20
MAX_LIMIT = 50
MAX_STRING = 220

FILE_CATEGORIES = (
    "dictionaries",
    "rules",
    "pocs",
    "reports",
    "handshakes",
    "navigations",
)
CORE_CATEGORIES = (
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
CATEGORY_ALIASES = {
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
    "people": "people",
    "social": "social",
    "social_object": "social",
    "social_objects": "social",
    "cookie": "cookies",
    "http_cookie": "cookies",
    "http_cookies": "cookies",
    "web_cookie": "cookies",
    "web_cookies": "cookies",
    "group": "social",
    "groups": "social",
    "dictionary": "dictionaries",
    "dictionaries": "dictionaries",
    "rule": "rules",
    "rules": "rules",
    "poc": "pocs",
    "pocs": "pocs",
    "report": "reports",
    "reports": "reports",
    "handshake": "handshakes",
    "handshakes": "handshakes",
    "navigation": "navigations",
    "navigations": "navigations",
}
GROUP_ALIASES = {"group", "groups"}


def _error(message: str) -> str:
    return f"Error: {message}"


def _clip(value, limit: int = MAX_STRING) -> str:
    text = " ".join(str(value or "").split())
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)] + "…"


def _page(items, args):
    try:
        offset = int(args.get("offset") or 1)
    except (TypeError, ValueError):
        offset = 1
    try:
        limit = int(args.get("limit") or DEFAULT_LIMIT)
    except (TypeError, ValueError):
        limit = DEFAULT_LIMIT
    offset = max(1, offset)
    limit = max(1, min(MAX_LIMIT, limit))
    total = len(items)
    start = offset - 1
    page_items = items[start : start + limit]
    has_more = start + limit < total
    return page_items, total, offset, limit, has_more


def _page_header(label: str, total: int, offset: int, limit: int, has_more: bool):
    shown_end = 0 if not total else min(total, offset - 1 + limit)
    shown_start = 0 if not total else offset
    lines = [
        f"Inventory {label}: total={total} "
        f"showing={shown_start}-{shown_end} offset={offset} limit={limit}"
    ]
    if has_more:
        lines.append(f"  ... more: use offset={shown_end + 1}")
    return lines


def _normalize_category(raw, args):
    original = str(raw or "").strip().lower()
    if not original:
        return "", False
    group_only = original in GROUP_ALIASES
    category = CATEGORY_ALIASES.get(original, original)
    if category not in CORE_CATEGORIES and category not in FILE_CATEGORIES:
        return "", group_only
    return category, group_only


def _is_bulk_target(target) -> bool:
    text = str(target or "").strip().lower()
    if not text:
        return True
    return text in {"all", "*", "all:*", "*:*"} or text.startswith("all ")


def _session_dir() -> Path:
    session_dir = Path(elwand_paths.active_session_dir())
    try:
        entity_ids.migrate_session(session_dir)
    except Exception:
        pass
    return session_dir


def _entity_ref(session_dir: Path, category: str, key: str, aliases=()) -> str:
    return entity_ids.ensure(session_dir, category, key, aliases)


def _entity_key_value(
    session_dir: Path, target, category: str, prefixes=()
) -> str | None:
    raw = str(target or "").strip()
    if not raw:
        return None
    canon = entity_ids.canonical(session_dir, raw)
    if not canon:
        return None
    info = entity_ids.lookup(session_dir, canon)
    if not info or str(info.get("category") or "") != category:
        return None
    key = str(info.get("object_key") or "")
    for prefix in prefixes:
        if key.startswith(prefix):
            return key[len(prefix) :]
    return None


def _try_import(name):
    import importlib

    try:
        return importlib.import_module(name)
    except Exception:
        try:
            return importlib.import_module(f"server.{name}")
        except Exception:
            return None


def _reload_machines() -> None:
    try:
        from src.machines import store as machine_store
        machine_store.load()
    except Exception:
        pass


# ─── canonical entity refs / explicit connections ───────────────────────────

def _connections_rows(session_dir: Path):
    mod = _social_mod()
    if mod is None:
        return []
    try:
        return list(mod.list_connections(session_dir) or [])
    except Exception:
        return []


def _connections_for_ref(session_dir: Path, ref: str):
    ref = str(ref or "").strip()
    if not ref:
        return []
    rows = [
        row for row in _connections_rows(session_dir)
        if str(row.get("from_ref") or "") == ref
        or str(row.get("to_ref") or "") == ref
    ]
    rows.sort(key=lambda row: int(row.get("id") or 0))
    return rows


def _append_connections(lines, ref: str, indent: str = "  ", limit: int = 30) -> None:
    conns = _connections_for_ref(_session_dir(), ref)
    if not conns:
        return
    lines.append(f"{indent}Connections ({len(conns)}):")
    for row in conns[:limit]:
        cid = f"sc-{row.get('id')}"
        reason = _clip(row.get("reason") or "Connected", 160)
        lines.append(
            f"{indent}  {cid}: {row.get('from_ref')} -> "
            f"{row.get('to_ref')}: {reason}"
        )
    if len(conns) > limit:
        lines.append(f"{indent}  ... +{len(conns) - limit} more connections")


# ─── domain tree helpers ────────────────────────────────────────────────────

def _domain_tree():
    from src.machines import domain_db

    names = sorted(set(domain_db.list_all()))
    infos = {}
    sub_rows_by_root = {}
    sub_parent = {}
    for name in names:
        try:
            infos[name] = domain_db.load_domain_info(name) or {}
        except Exception:
            infos[name] = {}
        try:
            rows = list(domain_db.load_subdomains(name) or [])
        except Exception:
            rows = []
        sub_rows_by_root[name] = rows
        for row in rows:
            sub_name = str(row[0] or "").strip().lower()
            if sub_name and sub_name != name.lower():
                sub_parent[sub_name] = name

    roots = []
    for name in names:
        info = infos.get(name) or {}
        parent = str(info.get("parent") or "").strip().lower()
        if parent and parent in {n.lower() for n in names}:
            continue
        if name.lower() in sub_parent and sub_parent[name.lower()] != name:
            continue
        roots.append(name)
    roots = sorted(dict.fromkeys(roots))

    subdomains = {}
    for root in roots:
        for row in sub_rows_by_root.get(root, []):
            sub_name, discovered, method, ip, last_seen = (
                list(row) + [None] * 5
            )[:5]
            sub_name = str(sub_name or "").strip().lower()
            if not sub_name:
                continue
            existing = subdomains.get(sub_name)
            if existing is None:
                subdomains[sub_name] = {
                    "subdomain": sub_name,
                    "root": root,
                    "discovered_at": discovered or "",
                    "method": method or "",
                    "ip": ip or "",
                    "last_seen": last_seen or "",
                }
    # Include subdomain DBs that carry parent info but are missing from rows.
    root_set = set(roots)
    for name in names:
        info = infos.get(name) or {}
        parent = str(info.get("parent") or "").strip()
        if parent in root_set:
            key = name.lower()
            if key not in subdomains:
                subdomains[key] = {
                    "subdomain": key,
                    "root": parent,
                    "discovered_at": info.get("first_seen") or "",
                    "method": "",
                    "ip": "",
                    "last_seen": info.get("last_seen") or "",
                }
    return roots, infos, subdomains


def _subdomain_endpoint_count(subdomain: str) -> int:
    try:
        from src.machines import domain_db
        if domain_db.exists(subdomain):
            return len(domain_db.load_directories(subdomain) or [])
    except Exception:
        pass
    return 0


# ─── machine helpers ────────────────────────────────────────────────────────

def _machine_list():
    from src.machines import store as machine_store
    machines = list(machine_store.get_all())
    return sorted(machines, key=lambda item: (int(getattr(item, "id", 0) or 0), str(getattr(item, "ip", ""))))


def _find_machine(target: str):
    from src.machines import store as machine_store
    session_dir = _session_dir()
    ref = str(target or "").strip()
    if not ref:
        return None
    key_ip = _entity_key_value(session_dir, ref, "machine", ("machine:",))
    if key_ip:
        machine = machine_store.get(key_ip)
        if machine is not None:
            return machine
    machine = machine_store.get(ref)
    if machine is not None:
        return machine
    numeric = ref.lstrip("#")
    if numeric.isdigit():
        mid = int(numeric)
        for item in machine_store.get_all():
            if int(getattr(item, "id", 0)) == mid:
                return item
    for item in machine_store.get_all():
        if str(getattr(item, "ipv6", "") or "") == ref:
            return item
    return None


def _machine_counts(machine) -> dict:
    from src.machines import machine_db
    counts = {"tcp": 0, "udp": 0, "web": 0, "directories": 0, "domains": 0}
    for key, loader in (
        ("tcp", machine_db.load_tcp_ports),
        ("udp", machine_db.load_udp_ports),
        ("web", machine_db.load_web_services),
        ("directories", machine_db.load_directories),
        ("domains", machine_db.load_domains),
    ):
        try:
            counts[key] = len(loader(machine.id) or [])
        except Exception:
            pass
    return counts


def _machine_summary_line(machine) -> str:
    counts = _machine_counts(machine)
    session_dir = _session_dir()
    ref = entity_ids.ensure(
        session_dir,
        "machine",
        entity_ids.machine_key(str(machine.ip)),
        (entity_ids.legacy_id("machine", str(machine.ip)),),
    )
    parts = [f"#{machine.id} {machine.ip} id={ref}"]
    if getattr(machine, "hostname", ""):
        parts.append(f"hostname={_clip(machine.hostname, 80)}")
    if getattr(machine, "device_type", ""):
        parts.append(f"device={_clip(machine.device_type, 60)}")
    if getattr(machine, "os", ""):
        parts.append(f"os={_clip(machine.os, 60)}")
    if getattr(machine, "domain", ""):
        parts.append(f"domain={_clip(machine.domain, 80)}")
    parts.append(
        f"ports(tcp={counts['tcp']},udp={counts['udp']},web={counts['web']})"
    )
    parts.append(
        f"directories={counts['directories']} domains={counts['domains']}"
    )
    return "  " + " ".join(parts)


def _machine_detail(machine, detail: str) -> str:
    from src.machines import machine_db
    from src.machines.credential_db import load_users
    from src.dirutil import group_directories, port_label

    session_dir = _session_dir()
    ref = entity_ids.ensure(
        session_dir,
        "machine",
        entity_ids.machine_key(str(machine.ip)),
        (entity_ids.legacy_id("machine", str(machine.ip)),),
    )
    lines = [f"Machine #{machine.id}: {machine.ip}", f"  Entity ID: {ref}"]
    for label, attr in (
        ("Hostname", "hostname"),
        ("IPv6", "ipv6"),
        ("MAC", "mac"),
        ("TTL", "ttl"),
        ("Device type", "device_type"),
        ("Model", "model"),
        ("OS", "os"),
        ("Domain", "domain"),
    ):
        value = getattr(machine, attr, "")
        if value not in ("", None, 0):
            lines.append(f"  {label}: {value}")
    methods = getattr(machine, "methods", set()) or set()
    if methods:
        lines.append(f"  Methods: {', '.join(sorted(str(m) for m in methods))}")
    if getattr(machine, "first_seen", None):
        lines.append(f"  First seen: {machine.first_seen}")
    if getattr(machine, "last_seen", None):
        lines.append(f"  Last seen: {machine.last_seen}")

    def _ports(loader, label):
        try:
            ports = sorted(int(p) for p in (loader(machine.id) or []))
        except Exception:
            ports = []
        if ports:
            shown = ", ".join(str(p) for p in ports[:100])
            more = f" (+{len(ports) - 100} more)" if len(ports) > 100 else ""
            lines.append(f"  {label} ({len(ports)}): {shown}{more}")

    _ports(machine_db.load_tcp_ports, "TCP ports")
    _ports(machine_db.load_udp_ports, "UDP ports")

    try:
        banners = machine_db.load_banners(machine.id) or []
    except Exception:
        banners = []
    if banners:
        lines.append(f"  Banners ({len(banners)}):")
        for port, output, probe in banners[: (5 if detail != "full" else 10)]:
            if detail == "summary":
                lines.append(f"    {port} [{probe or 'probe'}]")
            else:
                lines.append(f"    {port} [{probe or 'probe'}] {_clip(output, 200)}")
        if len(banners) > (5 if detail != "full" else 10):
            lines.append("    ... more banners omitted")

    try:
        webs = machine_db.load_web_services(machine.id) or []
    except Exception:
        webs = []
    if webs:
        lines.append(f"  Web services ({len(webs)}):")
        for port, output in webs[: (5 if detail != "full" else 10)]:
            if detail == "summary":
                lines.append(f"    port {port}")
            else:
                lines.append(f"    port {port}: {_clip(output, 200)}")
        if len(webs) > (5 if detail != "full" else 10):
            lines.append("    ... more web services omitted")

    try:
        domains = machine_db.load_domains(machine.id) or []
    except Exception:
        domains = []
    if domains:
        names = []
        for row in domains[:30]:
            name = str(row[0] or "")
            proto = str(row[2] if len(row) > 2 else "" or "")
            names.append(f"{name} ({proto})" if proto else name)
        more = f" (+{len(domains) - 30} more)" if len(domains) > 30 else ""
        lines.append(f"  Associated domains ({len(domains)}): {', '.join(names)}{more}")

    try:
        dirs = machine_db.load_directories(machine.id) or []
    except Exception:
        dirs = []
    if dirs:
        notes = {}
        try:
            notes = machine_db.load_directory_notes(machine.id) or {}
        except Exception:
            pass
        groups = group_directories(dirs)
        max_paths = 15 if detail != "full" else 30
        lines.append(f"  Directories ({len(dirs)} across {len(groups)} port(s)):")
        for scheme, port, paths in groups[:10]:
            shown = []
            for path in paths[:max_paths]:
                note = notes.get((path, port or -1, scheme or "")) or notes.get((path, port, scheme))
                shown.append(f"{path} ({_clip(note, 80)})" if note else path)
            more = f" (+{len(paths) - max_paths} more)" if len(paths) > max_paths else ""
            lines.append(f"    [{port_label(scheme, port)}] {', '.join(shown)}{more}")

    try:
        users = [u for u in load_users() if str(u.get("machine") or "") == str(machine.ip)]
    except Exception:
        users = []
    if users:
        names = [str(u.get("username") or "") for u in users[:20]]
        more = f" (+{len(users) - 20} more)" if len(users) > 20 else ""
        lines.append(f"  Users ({len(users)}): {', '.join(names)}{more}")
    _append_connections(lines, ref)
    return "\n".join(lines)


# ─── users / credentials / passwords / hashes / people ─────────────────────

def _load_users():
    from src.machines.credential_db import load_users
    return list(load_users() or [])


def _load_credentials():
    from src.machines.credential_db import load_credentials
    return list(load_credentials() or [])


def _load_passwords_full():
    path = elwand_paths.credentials_dir() / "credentials.dbs"
    if path.is_file():
        try:
            with sqlite3.connect(str(path)) as conn:
                conn.row_factory = sqlite3.Row
                cols = {row[1] for row in conn.execute("PRAGMA table_info(passwords)").fetchall()}
                if cols:
                    origin_sql = "origin" if "origin" in cols else "''"
                    notes_sql = "notes" if "notes" in cols else "''"
                    rows = conn.execute(
                        f"SELECT rowid, password, {origin_sql}, {notes_sql} "
                        "FROM passwords ORDER BY password"
                    ).fetchall()
                    return [
                        {
                            "id": int(r[0]),
                            "password": r[1],
                            "origin": r[2] or "",
                            "notes": r[3] or "",
                        }
                        for r in rows
                    ]
        except Exception:
            pass
    try:
        from src.machines.credential_db import load_passwords
        return [
            {"id": index, "password": p, "origin": "", "notes": ""}
            for index, p in enumerate(load_passwords() or [], 1)
        ]
    except Exception:
        return []


def _load_hashes():
    from src.machines.credential_db import load_hashes
    return list(load_hashes() or [])


def _load_people():
    from src.machines.people_db import load_people
    return list(load_people() or [])


def _resolve_user(target):
    ref = str(target or "").strip()
    users = _load_users()
    session_dir = _session_dir()
    username = _entity_key_value(session_dir, ref, "user", ("user:",))
    if username is not None:
        return [u for u in users if str(u.get("username") or "").lower() == username.lower()]
    if ref.startswith("#") and ref[1:].isdigit():
        uid = int(ref[1:])
        matches = [u for u in users if int(u.get("id") or 0) == uid]
        return matches
    if ref.isdigit():
        matches = [u for u in users if int(u.get("id") or 0) == int(ref)]
        if matches:
            return matches
    return [u for u in users if str(u.get("username") or "") == ref]


def _resolve_credential(target):
    ref = str(target or "").strip()
    creds = _load_credentials()
    session_dir = _session_dir()
    cid_key = _entity_key_value(
        session_dir, ref, "credential", ("credential:",)
    )
    if cid_key is not None and cid_key.isdigit():
        return [c for c in creds if int(c.get("id") or 0) == int(cid_key)]
    if ref.startswith("#") and ref[1:].isdigit():
        cid = int(ref[1:])
        return [c for c in creds if int(c.get("id") or 0) == cid]
    if ref.isdigit():
        matches = [c for c in creds if int(c.get("id") or 0) == int(ref)]
        if matches:
            return matches
    return [c for c in creds if str(c.get("username") or "") == ref]


def _resolve_hash(target):
    ref = str(target or "").strip()
    hashes = _load_hashes()
    session_dir = _session_dir()
    hid_key = _entity_key_value(session_dir, ref, "hash", ("hash:",))
    if hid_key is not None and hid_key.isdigit():
        return [h for h in hashes if int(h.get("id") or 0) == int(hid_key)]
    if ref.startswith("#") and ref[1:].isdigit():
        hid = int(ref[1:])
        return [h for h in hashes if int(h.get("id") or 0) == hid]
    if ref.isdigit():
        matches = [h for h in hashes if int(h.get("id") or 0) == int(ref)]
        if matches:
            return matches
    return [h for h in hashes if str(h.get("hash") or "").startswith(ref)]


def _resolve_person(target):
    ref = str(target or "").strip()
    people = _load_people()
    session_dir = _session_dir()
    pid_key = _entity_key_value(session_dir, ref, "person", ("person:",))
    if pid_key is not None and pid_key.isdigit():
        return [p for p in people if int(p.get("id") or 0) == int(pid_key)]
    if ref.startswith("#") and ref[1:].isdigit():
        pid = int(ref[1:])
        return [p for p in people if int(p.get("id") or 0) == pid]
    if ref.isdigit():
        matches = [p for p in people if int(p.get("id") or 0) == int(ref)]
        if matches:
            return matches
    low = ref.lower()
    return [
        p for p in people
        if " ".join([str(p.get("first_name") or ""), str(p.get("last_name") or "")]).strip().lower() == low
        or str(p.get("username") or "").lower() == low
    ]


# ─── social helpers ─────────────────────────────────────────────────────────

def _cookie_mod():
    return _try_import("cookie_store")


def _cookie_rows(session_dir: Path):
    mod = _cookie_mod()
    if mod is None:
        return []
    try:
        return list(mod.list_cookies(session_dir) or [])
    except Exception:
        return []


def _cookie_summary_line(row: dict) -> str:
    session_dir = _session_dir()
    ref = row.get("entity_id")
    if not ref and row.get("id") is not None:
        ref = entity_ids.ensure(
            session_dir,
            "cookie",
            entity_ids.cookie_key(row.get("id")),
            (f"cookie-{row.get('id')}",),
        )
    flags = [
        f"webfetch={'yes' if row.get('active_webfetch') else 'no'}",
        f"browser={'yes' if row.get('active_browser') else 'no'}",
    ]
    parts = [
        ref,
        f"name={_clip(row.get('name'), 80)}",
        f"domain={_clip(row.get('domain') or '-', 100)}",
    ]
    if row.get("subdomain"):
        parts.append(f"subdomain={_clip(row.get('subdomain'), 100)}")
    parts.append(f"path={_clip(row.get('path') or '/', 80)}")
    parts.extend(flags)
    if row.get("user"):
        parts.append(f"user={_clip(row.get('user'), 80)}")
    if row.get("type"):
        parts.append(f"type={_clip(row.get('type'), 60)}")
    value = str(row.get("value") if row.get("value") is not None else "")
    parts.append(f"value={_clip(value, 140)}")
    if row.get("notes"):
        parts.append(f"notes={_clip(row.get('notes'), 100)}")
    return "  " + " ".join(parts)


def _social_mod():
    return _try_import("social_store")


def _social_objects(session_dir: Path):
    mod = _social_mod()
    if mod is None:
        return []
    try:
        return mod.list_objects(session_dir) or []
    except Exception:
        return []


def _social_summary_line(row: dict) -> str:
    session_dir = _session_dir()
    ref = entity_ids.ensure(
        session_dir,
        "social",
        entity_ids.social_key(row.get("id")),
        (f"social-{row.get('id')}",),
    )
    return (
        f"  {ref} [{row.get('object_class') or 'social'}"
        f"{'/' + str(row.get('object_type')) if row.get('object_type') else ''}] "
        f"{_clip(row.get('name') or row.get('value') or '', 100)}"
        + (f" value={_clip(row.get('value'), 100)}" if row.get('value') and row.get('value') != row.get('name') else "")
        + (f" notes={_clip(row.get('notes'), 100)}" if row.get('notes') else "")
    )


def _resolve_social(session_dir: Path, target: str, class_filter: str = ""):
    mod = _social_mod()
    if mod is None:
        return [], "Social inventory is not available in this runtime."
    objects = _social_objects(session_dir)
    ref = str(target or "").strip()
    matches = []
    social_id = _entity_key_value(session_dir, ref, "social", ("social:",))
    if social_id is not None and social_id.isdigit():
        matches = [o for o in objects if int(o.get("id") or 0) == int(social_id)]
    if not matches and (ref.startswith("social-") or ref.isdigit()):
        numeric = ref[len("social-"):] if ref.startswith("social-") else ref
        if numeric.isdigit():
            matches = [o for o in objects if int(o.get("id") or 0) == int(numeric)]
    if not matches:
        low = ref.lower()
        matches = [
            o for o in objects
            if str(o.get("name") or "").strip().lower() == low
            or str(o.get("value") or "").strip().lower() == low
        ]
    if class_filter:
        matches = [o for o in matches if str(o.get("object_class") or "") == class_filter]
    if not matches:
        return [], f"Social object not found: {target}"
    if len(matches) > 1:
        ids = ", ".join(
            entity_ids.ensure(
                session_dir,
                "social",
                entity_ids.social_key(o.get("id")),
                (f"social-{o.get('id')}",),
            )
            for o in matches[:10]
        )
        return [], f"Ambiguous social target '{target}'. Use one Entity ID: {ids}"
    return matches, ""


# ─── file categories (list-only) ───────────────────────────────────────────

def _file_items(category: str):
    if category == "dictionaries":
        try:
            merged = elwand_paths.list_lst() or {}
        except Exception:
            merged = {}
        return [
            {"name": name, "origin": origin, "kind": origin}
            for name, origin in sorted(merged.items())
        ]
    if category == "rules":
        try:
            merged = elwand_paths.list_rules() or {}
        except Exception:
            merged = {}
        return [
            {"name": name, "origin": origin, "kind": origin}
            for name, origin in sorted(merged.items())
        ]
    dirs = {
        "pocs": elwand_paths.pocs_dir,
        "reports": elwand_paths.reports_dir,
        "handshakes": elwand_paths.handshakes_dir,
        "navigations": elwand_paths.navigations_dir,
    }
    if category not in dirs:
        return []
    try:
        base = Path(dirs[category]())
    except Exception:
        return []
    if not base.is_dir():
        return []
    items = []
    for entry in sorted(base.iterdir(), key=lambda p: p.name.lower()):
        if category == "navigations" and not entry.is_dir():
            continue
        if category != "navigations" and not entry.is_file():
            continue
        try:
            size = entry.stat().st_size
        except OSError:
            size = 0
        items.append({"name": entry.name, "size": size, "dir": entry.is_dir()})
    return items


def _list_file_category(category: str, args) -> str:
    items = _file_items(category)
    query = str(args.get("query") or "").strip().lower()
    if query:
        items = [i for i in items if query in str(i.get("name") or "").lower()]
    page, total, offset, limit, has_more = _page(items, args)
    lines = _page_header(category, total, offset, limit, has_more)
    for item in page:
        if category in ("dictionaries", "rules"):
            lines.append(f"  {item['name']}  ({item.get('origin') or 'stock'})")
        elif item.get("dir"):
            lines.append(f"  {item['name']}/")
        else:
            lines.append(f"  {item['name']}  ({item.get('size', 0)} bytes)")
    lines.append("  (file category: list only; use bash/read tools to inspect files)")
    return "\n".join(lines)


# ─── categories action ──────────────────────────────────────────────────────

def _categories(session_dir: Path) -> str:
    roots, _infos, subdomains = _domain_tree()
    counts = {
        "machines": len(_machine_list()),
        "domains": len(roots),
        "subdomains": len(subdomains),
        "users": len(_load_users()),
        "credentials": len(_load_credentials()),
        "passwords": len(_load_passwords_full()),
        "hashes": len(_load_hashes()),
        "people": len(_load_people()),
    }
    social = _social_objects(session_dir)
    cookies = _cookie_rows(session_dir)
    lines = ["Inventory categories:"]
    for cat in (
        "machines", "domains", "subdomains", "users",
        "credentials", "passwords", "hashes", "people",
    ):
        lines.append(
            f"- {cat}: {counts[cat]}  [list/get/add/delete]"
        )
    lines.append(
        f"- cookies: {len(cookies)}  [list/get/add/delete] "
        f"(active webfetch={sum(1 for c in cookies if c.get('active_webfetch'))}, "
        f"browser={sum(1 for c in cookies if c.get('active_browser'))}; "
        "use manage_cookies to activate/deactivate, edit or sync with browser)"
    )
    lines.append(
        f"- social: {len(social)}  [list/get/add/delete]"
    )
    if social:
        by_class = {}
        for item in social:
            key = str(item.get("object_class") or "social")
            by_class[key] = by_class.get(key, 0) + 1
        lines.append(
            "    classes: "
            + ", ".join(f"{k}={v}" for k, v in sorted(by_class.items()))
        )
    for cat in FILE_CATEGORIES:
        lines.append(
            f"- {cat}: {len(_file_items(cat))}  [list only]"
        )
    lines.append(
        "Use action=list (offset/limit, optional query/root/object_class), "
        "action=get, action=add, or action=delete. Delete accepts one exact "
        "target only; bulk deletion is forbidden."
    )
    return "\n".join(lines)


# ─── list action ────────────────────────────────────────────────────────────

def _list_machines(args) -> str:
    machines = _machine_list()
    query = str(args.get("query") or "").strip().lower()
    if query:
        def match(m):
            hay = " ".join(
                str(getattr(m, attr, "") or "")
                for attr in ("ip", "ipv6", "hostname", "domain", "os", "device_type", "model")
            ).lower()
            return query in hay or query == f"#{getattr(m, 'id', '')}" or query == str(getattr(m, "id", ""))
        machines = [m for m in machines if match(m)]
    page, total, offset, limit, has_more = _page(machines, args)
    lines = _page_header("machines", total, offset, limit, has_more)
    for machine in page:
        lines.append(_machine_summary_line(machine))
    return "\n".join(lines)


def _list_domains(args) -> str:
    roots, infos, subdomains = _domain_tree()
    rows = []
    for root in roots:
        info = infos.get(root) or {}
        subs = [s for s in subdomains.values() if s.get("root") == root]
        try:
            from src.machines import domain_db
            endpoints = len(domain_db.load_directories(root) or [])
            machines = len([
                m for m in (domain_db.load_domain_machines(root) or [])
                if m.get("machine_id")
            ])
        except Exception:
            endpoints = 0
            machines = 0
        rows.append({
            "domain": root,
            "protocol": info.get("protocol") or "",
            "first_seen": info.get("first_seen") or "",
            "last_seen": info.get("last_seen") or "",
            "subdomains": len(subs),
            "endpoints": endpoints,
            "machines": machines,
        })
    query = str(args.get("query") or "").strip().lower()
    if query:
        rows = [r for r in rows if query in r["domain"].lower()]
    page, total, offset, limit, has_more = _page(rows, args)
    session_dir = _session_dir()
    lines = _page_header("domains", total, offset, limit, has_more)
    for row in page:
        ref = entity_ids.ensure(
            session_dir,
            "domain",
            entity_ids.domain_key(row["domain"]),
            (entity_ids.legacy_id("domain", row["domain"]),),
        )
        lines.append(
            f"  {row['domain']} id={ref} protocol={row['protocol'] or '-'} "
            f"subdomains={row['subdomains']} endpoints={row['endpoints']} "
            f"machines={row['machines']}"
        )
    return "\n".join(lines)


def _list_subdomains(args) -> str:
    roots, infos, subdomains = _domain_tree()
    root_filter = str(args.get("root") or "").strip().lower()
    rows = list(subdomains.values())
    if root_filter:
        rows = [r for r in rows if str(r.get("root") or "").lower() == root_filter]
    query = str(args.get("query") or "").strip().lower()
    if query:
        rows = [
            r for r in rows
            if query in str(r.get("subdomain") or "").lower()
            or query in str(r.get("ip") or "").lower()
        ]
    rows.sort(key=lambda r: (str(r.get("root") or ""), str(r.get("subdomain") or "")))
    page, total, offset, limit, has_more = _page(rows, args)
    session_dir = _session_dir()
    lines = _page_header("subdomains", total, offset, limit, has_more)
    for row in page:
        endpoints = _subdomain_endpoint_count(row["subdomain"])
        ref = entity_ids.ensure(
            session_dir,
            "subdomain",
            entity_ids.subdomain_key(row["subdomain"], row.get("root")),
            (entity_ids.legacy_id("subdomain", row["subdomain"]),),
        )
        lines.append(
            f"  {row['subdomain']} id={ref} root={row['root']} "
            f"ip={row.get('ip') or '-'} method={row.get('method') or '-'} "
            f"endpoints={endpoints}"
        )
    return "\n".join(lines)


def _list_users(args) -> str:
    users = _load_users()
    query = str(args.get("query") or "").strip().lower()
    if query:
        users = [
            u for u in users
            if query in " ".join(str(u.get(k) or "") for k in (
                "username", "type", "origin", "machine", "domain", "groups"
            )).lower()
        ]
    page, total, offset, limit, has_more = _page(users, args)
    session_dir = _session_dir()
    lines = _page_header("users", total, offset, limit, has_more)
    for u in page:
        username = str(u.get("username") or "")
        ref = entity_ids.ensure(
            session_dir,
            "user",
            entity_ids.user_key(username),
            (entity_ids.legacy_id("user", username),),
        )
        lines.append(
            f"  #{u.get('id')} {username} id={ref} "
            f"type={u.get('type') or '-'} "
            f"origin={u.get('origin') or '-'} machine={u.get('machine') or '-'} "
            f"domain={u.get('domain') or '-'} groups={u.get('groups') or '-'}"
        )
    return "\n".join(lines)


def _list_credentials(args) -> str:
    creds = _load_credentials()
    query = str(args.get("query") or "").strip().lower()
    if query:
        creds = [
            c for c in creds
            if query in " ".join(str(c.get(k) or "") for k in (
                "username", "domain"
            )).lower() or query == f"#{c.get('id')}"
        ]
    page, total, offset, limit, has_more = _page(creds, args)
    session_dir = _session_dir()
    lines = _page_header("credentials", total, offset, limit, has_more)
    for c in page:
        flags = []
        if c.get("password"):
            flags.append("password")
        if c.get("hash_nt"):
            flags.append("NT")
        username = str(c.get("username") or "")
        ref = entity_ids.ensure(
            session_dir,
            "credential",
            entity_ids.credential_key(c.get("id") or 0),
            (entity_ids.legacy_id("credential", username),) if username else (),
        )
        lines.append(
            f"  #{c.get('id')} {username} id={ref} "
            f"domain={c.get('domain') or '-'} "
            f"secret={','.join(flags) or 'none'}"
        )
    return "\n".join(lines)


def _list_passwords(args) -> str:
    rows = _load_passwords_full()
    query = str(args.get("query") or "")
    if query:
        rows = [r for r in rows if query in str(r.get("password") or "")]
    page, total, offset, limit, has_more = _page(rows, args)
    session_dir = _session_dir()
    lines = _page_header("passwords", total, offset, limit, has_more)
    for row in page:
        extra = []
        ref = entity_ids.ensure(
            session_dir,
            "password",
            entity_ids.password_key(row.get("id") or 0),
            (entity_ids.legacy_id("password", row.get("password") or ""),),
        )
        extra.append(f"id={ref}")
        if row.get("origin"):
            extra.append(f"origin={row['origin']}")
        if row.get("notes"):
            extra.append(f"notes={_clip(row['notes'], 80)}")
        lines.append(
            f"  {row['password']}" + (f"  ({' '.join(extra)})" if extra else "")
        )
    return "\n".join(lines)


def _list_hashes(args) -> str:
    rows = _load_hashes()
    query = str(args.get("query") or "").strip().lower()
    if query:
        rows = [
            h for h in rows
            if query in str(h.get("type") or "").lower()
            or query in str(h.get("hash") or "").lower()
            or query == f"#{h.get('id')}"
        ]
    page, total, offset, limit, has_more = _page(rows, args)
    session_dir = _session_dir()
    lines = _page_header("hashes", total, offset, limit, has_more)
    for h in page:
        ref = entity_ids.ensure(
            session_dir,
            "hash",
            entity_ids.hash_key(h.get("id") or 0),
            (f"db-hash-{h.get('id')}",) if h.get("id") is not None else (),
        )
        lines.append(
            f"  #{h.get('id')} id={ref} [{h.get('type') or '?'}] "
            f"{_clip(h.get('hash') or '', 80)} mode={h.get('hascat_mode') or '-'}"
        )
    return "\n".join(lines)


def _list_people(args) -> str:
    rows = _load_people()
    query = str(args.get("query") or "").strip().lower()
    if query:
        rows = [
            p for p in rows
            if query in " ".join(str(p.get(k) or "") for k in (
                "first_name", "last_name", "company", "domain", "username", "role"
            )).lower()
        ]
    page, total, offset, limit, has_more = _page(rows, args)
    session_dir = _session_dir()
    lines = _page_header("people", total, offset, limit, has_more)
    for p in page:
        name = " ".join(x for x in (p.get("first_name"), p.get("last_name")) if x).strip()
        ref = entity_ids.ensure(
            session_dir,
            "person",
            entity_ids.person_key(p.get("id") or 0),
            (
                entity_ids.legacy_id("person", name or "person"),
                entity_ids.legacy_id("person", (name or "person").lower()),
            ),
        )
        lines.append(
            f"  #{p.get('id')} {name or '-'} id={ref} "
            f"company={p.get('company') or '-'} "
            f"domain={p.get('domain') or '-'} username={p.get('username') or '-'} "
            f"role={p.get('role') or '-'}"
        )
    return "\n".join(lines)


def _list_cookies(args, session_dir: Path) -> str:
    if _cookie_mod() is None:
        return _error("Cookie inventory is not available in this runtime.")
    rows = _cookie_rows(session_dir)
    query = str(args.get("query") or "").strip().lower()
    if query:
        rows = [
            row for row in rows
            if query in json.dumps(row, ensure_ascii=False).lower()
        ]
    page, total, offset, limit, has_more = _page(rows, args)
    lines = _page_header("cookies", total, offset, limit, has_more)
    for row in page:
        lines.append(_cookie_summary_line(row))
    if total:
        lines.append(
            "  Use manage_cookies(action=\"status\"|get|activate|deactivate|"
            "update|import_browser) to inspect and change channel activation."
        )
    return "\n".join(lines)


def _list_social(args, session_dir: Path, group_only: bool) -> str:
    objects = _social_objects(session_dir)
    if _social_mod() is None:
        return _error("Social inventory is not available in this runtime.")
    class_filter = "group" if group_only else str(args.get("object_class") or "").strip().lower()
    if class_filter:
        objects = [o for o in objects if str(o.get("object_class") or "") == class_filter]
    query = str(args.get("query") or "").strip().lower()
    if query:
        objects = [
            o for o in objects
            if query in json.dumps(o, ensure_ascii=False).lower()
        ]
    page, total, offset, limit, has_more = _page(objects, args)
    lines = _page_header("social", total, offset, limit, has_more)
    for row in page:
        lines.append(_social_summary_line(row))
    return "\n".join(lines)


def _list_category(category, args, group_only) -> str:
    session_dir = _session_dir()
    if category == "machines":
        return _list_machines(args)
    if category == "domains":
        return _list_domains(args)
    if category == "subdomains":
        return _list_subdomains(args)
    if category == "users":
        return _list_users(args)
    if category == "credentials":
        return _list_credentials(args)
    if category == "passwords":
        return _list_passwords(args)
    if category == "hashes":
        return _list_hashes(args)
    if category == "people":
        return _list_people(args)
    if category == "social":
        return _list_social(args, session_dir, group_only)
    if category == "cookies":
        return _list_cookies(args, session_dir)
    if category in FILE_CATEGORIES:
        return _list_file_category(category, args)
    return _error(f"Unknown category: {category}")


# ─── get action ─────────────────────────────────────────────────────────────

def _get_domain(args) -> str:
    from src.machines import domain_db
    session_dir = _session_dir()
    raw_target = str(args.get("target") or "").strip().lower()
    resolved = _entity_key_value(session_dir, raw_target, "domain", ("domain:",))
    target = resolved if resolved is not None else raw_target
    roots, infos, subdomains = _domain_tree()
    if not target:
        return _error("target is required for get.")
    if target not in roots:
        return _error(f"Root domain not found: {raw_target}")
    info = infos.get(target) or {}
    ref = entity_ids.ensure(
        session_dir,
        "domain",
        entity_ids.domain_key(target),
        (entity_ids.legacy_id("domain", target),),
    )
    lines = [f"Domain root: {target}", f"  Entity ID: {ref}"]
    if info.get("protocol"):
        lines.append(f"  Protocol: {info['protocol']}")
    if info.get("first_seen"):
        lines.append(f"  First seen: {info['first_seen']}")
    if info.get("last_seen"):
        lines.append(f"  Last seen: {info['last_seen']}")
    try:
        dirs = domain_db.load_directories(target) or []
        lines.append(f"  Directories/endpoints: {len(dirs)}")
        groups = {}
        for row in dirs:
            key = (row[3] or "", row[2] or None)
            groups[key] = groups.get(key, 0) + 1
        if groups:
            lines.append(
                "  Endpoint groups: "
                + ", ".join(
                    f"{scheme or '-'}:{port or '-'}={count}"
                    for (scheme, port), count in sorted(groups.items(), key=lambda kv: str(kv[0]))
                )
            )
    except Exception:
        pass
    try:
        webs = domain_db.load_web_services(target) or []
        if webs:
            lines.append(f"  Web services ({len(webs)}):")
            for port, output in webs[:10]:
                lines.append(f"    port {port}: {_clip(output, 200)}")
    except Exception:
        pass
    try:
        machines = domain_db.load_domain_machines(target) or []
        valid = [m for m in machines if m.get("machine_id")]
        if valid:
            lines.append(f"  Associated machines ({len(valid)}):")
            for m in valid[:20]:
                lines.append(f"    #{m.get('machine_id')} {m.get('machine_ip') or '-'}")
            if len(valid) > 20:
                lines.append(f"    ... +{len(valid) - 20} more")
    except Exception:
        pass
    subs = sorted(
        (s for s in subdomains.values() if s.get("root") == target),
        key=lambda s: s["subdomain"],
    )
    page, total, offset, limit, has_more = _page(subs, args)
    lines.append(f"  Subdomains: {total}")
    for row in page:
        lines.append(
            f"    {row['subdomain']} ip={row.get('ip') or '-'} "
            f"method={row.get('method') or '-'} "
            f"endpoints={_subdomain_endpoint_count(row['subdomain'])}"
        )
    if has_more:
        lines.append(f"    ... more: use action=list category=subdomains root={target} offset={offset + len(page)}")
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_subdomain(args) -> str:
    from src.machines import domain_db
    session_dir = _session_dir()
    raw_target = str(args.get("target") or "").strip().lower()
    resolved = _entity_key_value(
        session_dir, raw_target, "subdomain", ("subdomain:",)
    )
    target = resolved if resolved is not None else raw_target
    if target.startswith("self:"):
        target = target.split(":", 1)[1]
    if not target:
        return _error("target is required for get.")
    roots, infos, subdomains = _domain_tree()
    row = subdomains.get(target)
    if row is None:
        # Allow querying a subdomain DB directly if it has parent metadata.
        if target in infos and infos[target].get("parent"):
            root = infos[target]["parent"]
            row = {
                "subdomain": target,
                "root": root,
                "ip": "",
                "method": "",
                "discovered_at": infos[target].get("first_seen") or "",
                "last_seen": infos[target].get("last_seen") or "",
            }
        else:
            return _error(f"Subdomain not found: {raw_target}")
    ref = entity_ids.ensure(
        session_dir,
        "subdomain",
        entity_ids.subdomain_key(row["subdomain"], row.get("root")),
        (entity_ids.legacy_id("subdomain", row["subdomain"]),),
    )
    lines = [f"Subdomain: {row['subdomain']}", f"  Entity ID: {ref}"]
    lines.append(f"  Root domain: {row.get('root') or '-'}")
    lines.append(f"  IP: {row.get('ip') or '-'}")
    lines.append(f"  Method: {row.get('method') or '-'}")
    lines.append(f"  First seen: {row.get('discovered_at') or '-'}")
    lines.append(f"  Last seen: {row.get('last_seen') or '-'}")
    if domain_db.exists(target):
        try:
            dirs = domain_db.load_directories(target) or []
            lines.append(f"  Endpoints/directories ({len(dirs)}):")
            for path, _disc, port, scheme, hot, hot_reason in dirs[:25]:
                if hot:
                    suffix = f" [hot: {hot_reason}]" if hot_reason else " [hot]"
                elif hot_reason:
                    suffix = f" [hot_reason: {hot_reason}]"
                else:
                    suffix = ""
                lines.append(f"    [{scheme or '-'}:{port or '-'}] {path}{suffix}")
            if len(dirs) > 25:
                lines.append(f"    ... +{len(dirs) - 25} more (total={len(dirs)})")
        except Exception:
            pass
        try:
            webs = domain_db.load_web_services(target) or []
            if webs:
                lines.append(f"  Web services ({len(webs)}):")
                for port, output in webs[:10]:
                    lines.append(f"    port {port}: {_clip(output, 200)}")
        except Exception:
            pass
    else:
        lines.append("  Endpoints/directories: 0")
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_users(args) -> str:
    matches = _resolve_user(args.get("target"))
    if not matches:
        return _error(f"User not found: {args.get('target')}")
    if len(matches) > 1:
        return _error(f"Ambiguous user target: {args.get('target')}")
    u = matches[0]
    session_dir = _session_dir()
    username = str(u.get("username") or "")
    ref = entity_ids.ensure(
        session_dir,
        "user",
        entity_ids.user_key(username),
        (entity_ids.legacy_id("user", username),),
    )
    lines = [
        f"User #{u.get('id')}: {u.get('username')}",
        f"  Entity ID: {ref}",
    ]
    for key in ("type", "origin", "machine", "domain", "groups"):
        if u.get(key):
            lines.append(f"  {key}: {u[key]}")
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_credentials(args) -> str:
    matches = _resolve_credential(args.get("target"))
    if not matches:
        return _error(f"Credential not found: {args.get('target')}")
    if len(matches) > 1:
        ids = ", ".join(f"#{c.get('id')}" for c in matches[:10])
        return _error(f"Ambiguous credential target '{args.get('target')}'; use one id: {ids}")
    c = matches[0]
    session_dir = _session_dir()
    username = str(c.get("username") or "")
    ref = entity_ids.ensure(
        session_dir,
        "credential",
        entity_ids.credential_key(c.get("id") or 0),
        (entity_ids.legacy_id("credential", username),) if username else (),
    )
    lines = [
        f"Credential #{c.get('id')}: {c.get('username')}",
        f"  Entity ID: {ref}",
    ]
    if c.get("domain"):
        lines.append(f"  domain: {c['domain']}")
    if c.get("password"):
        lines.append(f"  password: {c['password']}")
    if c.get("hash_nt"):
        lines.append(f"  hash_nt: {c['hash_nt']}")
    if c.get("password_origin"):
        lines.append(f"  password_origin: {c['password_origin']}")
    if c.get("hash_nt_origin"):
        lines.append(f"  hash_nt_origin: {c['hash_nt_origin']}")
    if not c.get("password") and not c.get("hash_nt"):
        lines.append("  secret: none")
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_passwords(args) -> str:
    target = str(args.get("target") or "")
    if not target:
        return _error("target is required for get.")
    session_dir = _session_dir()
    password_id = _entity_key_value(
        session_dir, target, "password", ("password:",)
    )
    if password_id is not None and password_id.isdigit():
        rows = [
            r
            for r in _load_passwords_full()
            if int(r.get("id") or 0) == int(password_id)
        ]
    else:
        rows = [r for r in _load_passwords_full() if r.get("password") == target]
    if not rows:
        return _error(f"Password not found: {target}")
    row = rows[0]
    ref = entity_ids.ensure(
        session_dir,
        "password",
        entity_ids.password_key(row.get("id") or 0),
        (entity_ids.legacy_id("password", row["password"]),),
    )
    lines = [f"Password: {row['password']}", f"  Entity ID: {ref}"]
    if row.get("origin"):
        lines.append(f"  origin: {row['origin']}")
    if row.get("notes"):
        lines.append(f"  notes: {row['notes']}")
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_hashes(args) -> str:
    matches = _resolve_hash(args.get("target"))
    if not matches:
        return _error(f"Hash not found: {args.get('target')}")
    if len(matches) > 1:
        ids = ", ".join(f"#{h.get('id')}" for h in matches[:10])
        return _error(f"Ambiguous hash target '{args.get('target')}'; use one id: {ids}")
    h = matches[0]
    session_dir = _session_dir()
    ref = entity_ids.ensure(
        session_dir,
        "hash",
        entity_ids.hash_key(h.get("id") or 0),
        (f"db-hash-{h.get('id')}",) if h.get("id") is not None else (),
    )
    lines = [f"Hash #{h.get('id')}: {h.get('hash')}", f"  Entity ID: {ref}"]
    if h.get("type"):
        lines.append(f"  type: {h['type']}")
    if h.get("hascat_mode"):
        lines.append(f"  hascat_mode: {h['hascat_mode']}")
    if h.get("origin_obteined"):
        lines.append(f"  origin: {h['origin_obteined']}")
    if h.get("obtained_date_time"):
        lines.append(f"  obtained: {h['obtained_date_time']}")
    if h.get("salt"):
        lines.append(f"  salt: {h['salt']}")
    if h.get("peper"):
        lines.append(f"  peper: {h['peper']}")
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_people(args) -> str:
    matches = _resolve_person(args.get("target"))
    if not matches:
        return _error(f"Person not found: {args.get('target')}")
    if len(matches) > 1:
        ids = ", ".join(f"#{p.get('id')}" for p in matches[:10])
        return _error(f"Ambiguous person target '{args.get('target')}'; use one id: {ids}")
    p = matches[0]
    session_dir = _session_dir()
    name = " ".join(x for x in (p.get("first_name"), p.get("last_name")) if x).strip()
    ref = entity_ids.ensure(
        session_dir,
        "person",
        entity_ids.person_key(p.get("id") or 0),
        (
            entity_ids.legacy_id("person", name or p.get("username") or "person"),
            entity_ids.legacy_id("person", (name or p.get("username") or "person").lower()),
        ),
    )
    lines = [f"Person #{p.get('id')}: {name or '-'}", f"  Entity ID: {ref}"]
    for key in ("company", "domain", "username", "role", "linkedin_url", "source", "interests"):
        if p.get(key):
            lines.append(f"  {key}: {p[key]}")
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_social(args, session_dir: Path, group_only: bool) -> str:
    matches, err = _resolve_social(
        session_dir,
        str(args.get("target") or ""),
        "group" if group_only else str(args.get("object_class") or "").strip().lower(),
    )
    if err:
        return _error(err)
    obj = matches[0]
    ref = entity_ids.ensure(
        session_dir,
        "social",
        entity_ids.social_key(obj.get("id")),
        (f"social-{obj.get('id')}",),
    )
    lines = [f"Social object {ref}:", f"  Entity ID: {ref}"]
    for key in ("object_class", "object_type", "name", "value", "notes", "source", "created_at", "updated_at"):
        if obj.get(key) not in (None, ""):
            lines.append(f"  {key}: {_clip(obj[key], 500)}")
    metadata = obj.get("metadata")
    if isinstance(metadata, dict) and metadata:
        lines.append(
            "  metadata: "
            + _clip(json.dumps(metadata, ensure_ascii=False, sort_keys=True), 700)
        )
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_cookies(args, session_dir: Path) -> str:
    mod = _cookie_mod()
    if mod is None:
        return _error("Cookie inventory is not available in this runtime.")
    target = str(args.get("target") or "").strip()
    if not target:
        return _error("target (canonical cookie Entity ID) is required for get.")
    cookie = mod.get_cookie(session_dir, target)
    if cookie is None:
        return _error(f"Cookie not found: {target}")
    ref = cookie.get("entity_id") or entity_ids.ensure(
        session_dir,
        "cookie",
        entity_ids.cookie_key(cookie.get("id")),
        (f"cookie-{cookie.get('id')}",),
    )
    lines = [
        f"Cookie {ref}: {cookie.get('name')}",
        f"  Entity ID: {ref}",
        f"  name: {cookie.get('name') or '-'}",
        f"  value: {_clip(cookie.get('value') if cookie.get('value') is not None else '', 500)}",
        f"  domain: {cookie.get('domain') or '-'}",
        f"  subdomain: {cookie.get('subdomain') or '-'}",
        f"  user: {cookie.get('user') or '-'}",
        f"  type: {cookie.get('type') or '-'}",
        f"  path: {cookie.get('path') or '/'}",
        f"  secure: {'yes' if cookie.get('secure') else 'no'}",
        f"  httpOnly: {'yes' if cookie.get('http_only') else 'no'}",
        f"  sameSite: {cookie.get('same_site') or '-'}",
        f"  expires: {mod.format_expires(cookie.get('expires'))}",
        f"  active_webfetch: {'yes' if cookie.get('active_webfetch') else 'no'}",
        f"  active_browser: {'yes' if cookie.get('active_browser') else 'no'}",
        f"  notes: {cookie.get('notes') or '-'}",
        f"  source: {cookie.get('source') or 'manual'}",
        f"  created_at: {cookie.get('created_at') or '-'}",
        f"  updated_at: {cookie.get('updated_at') or '-'}",
        f"  last_used_at: {cookie.get('last_used_at') or '-'}",
    ]
    _append_connections(lines, ref)
    return "\n".join(lines)


def _get_category(category, args, group_only) -> str:
    session_dir = _session_dir()
    target = str(args.get("target") or "").strip()
    if not target:
        return _error("target is required for get.")
    if category == "machines":
        machine = _find_machine(target)
        if machine is None:
            return _error(f"Machine not found: {target}")
        return _machine_detail(machine, str(args.get("detail") or "summary"))
    if category == "domains":
        return _get_domain(args)
    if category == "subdomains":
        return _get_subdomain(args)
    if category == "users":
        return _get_users(args)
    if category == "credentials":
        return _get_credentials(args)
    if category == "passwords":
        return _get_passwords(args)
    if category == "hashes":
        return _get_hashes(args)
    if category == "people":
        return _get_people(args)
    if category == "social":
        return _get_social(args, session_dir, group_only)
    if category == "cookies":
        return _get_cookies(args, session_dir)
    if category in FILE_CATEGORIES:
        return _error(
            f"Category '{category}' is file-based and only supports action=list; "
            "use bash/read tools to inspect files."
        )
    return _error(f"Unknown category: {category}")


# ─── add action ─────────────────────────────────────────────────────────────

def _add_category(category, args, group_only, session_dir: Path) -> str:
    fields = args.get("fields")
    if not isinstance(fields, dict):
        return _error("fields object is required for add.")
    if category in FILE_CATEGORIES:
        return _error(
            f"Category '{category}' is file-based and only supports action=list; "
            "use bash/write tools to manage files."
        )
    inv = _try_import("inventory_store")
    try:
        if category == "machines":
            ip = str(fields.get("ip") or "").strip()
            if not ip:
                return _error("fields.ip is required for machines.")
            if inv is not None:
                result = inv.add_machine(session_dir, {"ip": ip})
                _reload_machines()
                return str(result.get("message") or f"Machine {ip} added")
            from src.machines import store, machine_db
            if ":" in ip or not ip.count(".") == 3:
                return _error("machines require an IPv4 address in fields.ip.")
            machine = store.add_or_update(ip=ip, method="agent")
            machine.device_type = "device unknown"
            machine_db.save_machine_info(machine)
            return f"Machine #{machine.id} ({ip}) added."
        if category == "domains":
            domain = str(fields.get("domain") or "").strip().lower()
            if not domain:
                return _error("fields.domain is required for domains.")
            if inv is None:
                return _error("Domain inventory store is not available in this runtime.")
            data = dict(fields)
            data["domain"] = domain
            data["source"] = str(fields.get("source") or "agent")
            result = inv.add_domain(session_dir, data)
            _reload_machines()
            return str(result.get("message") or f"Domain {domain} added")
        if category == "subdomains":
            root = str(fields.get("domain") or fields.get("root") or "").strip().lower()
            sub = str(fields.get("subdomain") or fields.get("host") or "").strip().lower()
            if not root or not sub:
                return _error("fields.domain (root) and fields.subdomain are required.")
            full = sub if sub.endswith("." + root) or sub == root else f"{sub}.{root}"
            if full == root:
                return _error("subdomain must be different from its root domain.")
            if inv is None:
                return _error("Domain inventory store is not available in this runtime.")
            result = inv.add_domain(
                session_dir,
                {
                    "domain": full,
                    "ip": fields.get("ip") or "",
                    "protocol": fields.get("protocol") or "",
                    "source": str(fields.get("source") or "agent"),
                },
            )
            _reload_machines()
            return str(result.get("message") or f"Subdomain {full} added")
        if category == "users":
            username = str(fields.get("username") or "").strip()
            if not username:
                return _error("fields.username is required for users.")
            if inv is not None:
                data = dict(fields)
                data["type"] = fields.get("type") or fields.get("utype") or ""
                data["origin"] = fields.get("origin") or "agent"
                result = inv.add_user(session_dir, data)
                return str(result.get("message") or f"User '{username}' added")
            from src.machines.credential_db import save_user
            save_user(
                username=username,
                origin=str(fields.get("origin") or "agent"),
                utype=str(fields.get("type") or fields.get("utype") or ""),
                machine=str(fields.get("machine") or ""),
                domain=str(fields.get("domain") or ""),
                groups=str(fields.get("groups") or ""),
            )
            return f"User '{username}' added."
        if category == "credentials":
            username = str(fields.get("username") or "").strip()
            secret = str(
                fields.get("secret")
                or fields.get("password")
                or fields.get("hash_nt")
                or fields.get("hash")
                or ""
            ).strip()
            if not username:
                return _error("fields.username is required for credentials.")
            if inv is not None:
                data = dict(fields)
                data["username"] = username
                data["secret"] = secret
                result = inv.add_credential(session_dir, data)
                return str(result.get("message") or f"Credential for '{username}' added")
            from src.machines.credential_db import save_credential, save_user
            import re
            if re.fullmatch(r"[a-fA-F0-9]{32}", secret):
                cid = save_credential(username, "", hash_nt=secret, hash_nt_origin="agent")
            else:
                cid = save_credential(username, secret, password_origin="agent")
            save_user(username, origin="agent")
            return f"Credential #{cid}: {username} added."
        if category == "passwords":
            password = str(fields.get("password") or "").strip()
            if not password:
                return _error("fields.password is required for passwords.")
            if inv is not None:
                result = inv.add_password(session_dir, dict(fields))
                return str(result.get("message") or "Password added")
            from src.machines.credential_db import save_password
            save_password(password)
            return "Password added."
        if category == "hashes":
            hash_type = str(fields.get("hash_type") or fields.get("type") or "").strip()
            hash_value = str(fields.get("hash_value") or fields.get("hash") or "").strip()
            if not hash_type or not hash_value:
                return _error("fields.hash_type and fields.hash_value are required for hashes.")
            if inv is not None:
                data = dict(fields)
                data["type"] = hash_type
                data["hash"] = hash_value
                data["hascat_mode"] = fields.get("hascat_mode") or fields.get("mode") or ""
                result = inv.add_hash(session_dir, data)
                return str(result.get("message") or "Hash added")
            from src.machines.credential_db import save_hash_entry
            hid = save_hash_entry(
                hash_type=hash_type,
                hash_value=hash_value,
                hascat_mode=str(fields.get("hascat_mode") or fields.get("mode") or ""),
                origin="agent",
            )
            return f"Hash #{hid} added."
        if category == "people":
            if not (str(fields.get("first_name") or "").strip() or str(fields.get("last_name") or "").strip()):
                return _error("fields.first_name or fields.last_name is required for people.")
            if inv is not None:
                result = inv.add_person(session_dir, dict(fields))
                return str(result.get("message") or "Person added")
            from src.machines.people_db import save_person
            pid = save_person(
                first_name=str(fields.get("first_name") or ""),
                last_name=str(fields.get("last_name") or ""),
                company=str(fields.get("company") or ""),
                domain=str(fields.get("domain") or ""),
                username=str(fields.get("username") or ""),
                role=str(fields.get("role") or ""),
                linkedin_url=str(fields.get("linkedin_url") or fields.get("linkedin") or ""),
                source=str(fields.get("source") or "agent"),
                interests=str(fields.get("interests") or ""),
            )
            return f"Person #{pid} added."
        if category == "cookies":
            mod = _cookie_mod()
            if mod is None:
                return _error("Cookie inventory is not available in this runtime.")
            data = dict(fields)
            if not str(data.get("name") or "").strip():
                return _error("fields.name is required for cookies.")
            if data.get("active") or data.get("active_webfetch") or data.get("active_browser"):
                return _error(
                    "New cookies start inactive. Add it, then inspect it with "
                    "manage_cookies(action=\"status\", url=...) and activate it "
                    "with manage_cookies(action=\"activate\")."
                )
            data["source"] = str(data.get("source") or "agent")
            result = mod.add_cookie(session_dir, data)
            cookie = result.get("cookie") or {}
            ref = result.get("id") or result.get("entity_id")
            return (
                f"Cookie {ref} added (name={_clip(cookie.get('name'), 80)}, "
                f"domain={_clip(cookie.get('domain'), 100)}, "
                f"path={cookie.get('path') or '/'}; inactive for webfetch and browser). "
                f'Use manage_cookies(action="status", url="https://{cookie.get("domain")}/") '
                f"then activate if needed; target={ref}."
            )
        if category == "social":
            mod = _social_mod()
            if mod is None:
                return _error("Social inventory is not available in this runtime.")
            data = dict(fields)
            if group_only:
                data["object_class"] = "group"
            elif not data.get("object_class") and data.get("class"):
                data["object_class"] = data.get("class")
            if not data.get("object_class"):
                return _error(
                    "fields.object_class is required for social objects "
                    "(group, social-profile, phone, bank-account, company, document, property)."
                )
            result = mod.add_object(session_dir, data)
            obj_ref = str(result.get("id") or "")
            if not obj_ref:
                return str(result.get("message") or "Social object added")
            name = str(result.get("name") or fields.get("name") or "").strip()
            value = str(result.get("value") or fields.get("value") or "").strip()
            details = []
            if name:
                details.append(f'name="{_clip(name, 120)}"')
            if value and value != name:
                details.append(f'value="{_clip(value, 120)}"')
            suffix = f" ({', '.join(details)})" if details else ""
            return (
                f"Social object {obj_ref} added{suffix}. "
                f"Use target={obj_ref} for inventory get/delete."
            )
    except Exception as exc:  # noqa: BLE001
        return _error(str(exc) or f"Could not add {category}.")
    return _error(f"Unknown category: {category}")


# ─── delete action ──────────────────────────────────────────────────────────

def _delete_category(category, args, group_only, session_dir: Path) -> str:
    target = str(args.get("target") or "").strip()
    if _is_bulk_target(target):
        return _error(
            "Bulk deletion is not allowed. Use action=list to enumerate objects "
            "and delete them one by one with their exact target."
        )
    if category in FILE_CATEGORIES:
        return _error(
            f"Category '{category}' is file-based and only supports action=list; "
            "files cannot be deleted with the inventory tool."
        )
    inv = _try_import("inventory_store")
    try:
        if category == "machines":
            machine = _find_machine(target)
            if machine is None:
                return _error(f"Machine not found: {target}")
            mid, ip = int(machine.id), str(machine.ip)
            if inv is not None:
                result = inv.delete_machine(session_dir, {"machine": f"#{mid}"})
                _reload_machines()
                return str(result.get("message") or f"Machine #{mid} ({ip}) deleted")
            from src.machines import store, machine_db
            machine_db.delete_machine_db(mid)
            store.remove(ip)
            return f"Machine #{mid} ({ip}) deleted."
        if category == "domains":
            from src.machines import domain_db
            current_session = _session_dir()
            raw_target = str(target or "").strip()
            resolved = _entity_key_value(
                current_session, raw_target, "domain", ("domain:",)
            )
            if resolved is None:
                resolved = _entity_key_value(
                    current_session, raw_target, "subdomain", ("subdomain:",)
                )
            domain = (resolved if resolved is not None else raw_target).lower()
            roots, _infos, _subs = _domain_tree()
            if domain not in roots and not domain_db.exists(domain):
                return _error(f"Root domain not found: {target}")
            if inv is not None:
                result = inv.delete_domain(current_session, {"domain": domain})
                return str(result.get("message") or f"Domain '{domain}' deleted")
            domain_db.delete_domain(domain)
            entity_ids.forget_domain_tree(current_session, domain)
            return f"Domain '{domain}' deleted."
        if category == "subdomains":
            from src.machines import domain_db
            session_dir = _session_dir()
            raw_target = str(target or "").strip()
            resolved = _entity_key_value(
                session_dir, raw_target, "subdomain", ("subdomain:",)
            )
            sub = (resolved if resolved is not None else raw_target).lower()
            roots, _infos, subdomains = _domain_tree()
            row = subdomains.get(sub)
            if row is None:
                return _error(f"Subdomain not found: {raw_target}")
            root = row["root"]
            path = Path(domain_db._get_path(root))
            deleted = False
            if path.is_file():
                with sqlite3.connect(str(path)) as conn:
                    cur = conn.execute(
                        "DELETE FROM subdomains WHERE lower(subdomain) = ?",
                        (sub,),
                    )
                    conn.commit()
                    deleted = cur.rowcount > 0
            if domain_db.exists(sub) and sub != root.lower():
                domain_db.delete_domain(sub)
                deleted = True
            if not deleted:
                return _error(f"Subdomain not found: {raw_target}")
            ref = entity_ids.ensure(
                session_dir,
                "subdomain",
                entity_ids.subdomain_key(sub, root),
                (entity_ids.legacy_id("subdomain", sub),),
            )
            entity_ids.forget(
                session_dir,
                "subdomain",
                entity_ids.subdomain_key(sub, root),
            )
            return f"Subdomain '{sub}' ({ref}) deleted from root '{root}'."
        if category == "users":
            matches = _resolve_user(target)
            if not matches:
                return _error(f"User not found: {target}")
            if len(matches) > 1:
                return _error(f"Ambiguous user target: {target}")
            username = str(matches[0].get("username") or "")
            if inv is not None:
                result = inv._delete_credential_row(
                    session_dir, {"user": username}, "user"
                )
                return str(result.get("message") or f"User '{username}' deleted")
            from src.machines.credential_db import delete_user
            delete_user(username)
            return f"User '{username}' deleted."
        if category == "credentials":
            matches = _resolve_credential(target)
            if not matches:
                return _error(f"Credential not found: {target}")
            if len(matches) > 1:
                ids = ", ".join(f"#{c.get('id')}" for c in matches[:10])
                return _error(f"Ambiguous credential target '{target}'; use one id: {ids}")
            cid = int(matches[0].get("id") or 0)
            if inv is not None:
                result = inv._delete_credential_row(
                    session_dir, {"credential": f"#{cid}"}, "credential"
                )
                return str(result.get("message") or f"Credential #{cid} deleted.")
            from src.machines.credential_db import delete_credential
            delete_credential(cid)
            entity_ids.forget(
                session_dir, "credential", entity_ids.credential_key(cid)
            )
            return f"Credential #{cid} deleted."
        if category == "passwords":
            session_dir = _session_dir()
            raw_target = str(target or "")
            password = raw_target
            password_id = None
            lookup = _entity_key_value(
                session_dir, raw_target, "password", ("password:",)
            )
            if lookup is not None and lookup.isdigit():
                password_id = int(lookup)
                row = next(
                    (
                        r
                        for r in _load_passwords_full()
                        if int(r.get("id") or 0) == password_id
                    ),
                    None,
                )
                if row is None:
                    return _error(f"Password not found: {target}")
                password = str(row.get("password") or "")
            elif not any(r.get("password") == password for r in _load_passwords_full()):
                return _error(f"Password not found: {target}")
            if inv is not None:
                result = inv._delete_credential_row(
                    session_dir, {"password": password}, "password"
                )
                return str(result.get("message") or "Password deleted.")
            from src.machines.credential_db import delete_password
            delete_password(password)
            if password_id is not None:
                entity_ids.forget(
                    session_dir,
                    "password",
                    entity_ids.password_key(password_id),
                )
            return "Password deleted."
        if category == "hashes":
            matches = _resolve_hash(target)
            if not matches:
                return _error(f"Hash not found: {target}")
            if len(matches) > 1:
                ids = ", ".join(f"#{h.get('id')}" for h in matches[:10])
                return _error(f"Ambiguous hash target '{target}'; use one id: {ids}")
            hid = int(matches[0].get("id") or 0)
            if inv is not None:
                result = inv._delete_credential_row(
                    session_dir, {"hash": f"#{hid}"}, "hash"
                )
                return str(result.get("message") or f"Hash #{hid} deleted.")
            from src.machines.credential_db import delete_hash_entry
            delete_hash_entry(hid)
            entity_ids.forget(
                session_dir, "hash", entity_ids.hash_key(hid)
            )
            return f"Hash #{hid} deleted."
        if category == "people":
            matches = _resolve_person(target)
            if not matches:
                return _error(f"Person not found: {target}")
            if len(matches) > 1:
                ids = ", ".join(f"#{p.get('id')}" for p in matches[:10])
                return _error(f"Ambiguous person target '{target}'; use one id: {ids}")
            pid = int(matches[0].get("id") or 0)
            from src.machines.people_db import delete_person
            delete_person(pid)
            entity_ids.forget(
                session_dir, "person", entity_ids.person_key(pid)
            )
            return f"Person #{pid} deleted."
        if category == "social":
            class_filter = "group" if group_only else str(args.get("object_class") or "").strip().lower()
            matches, err = _resolve_social(session_dir, target, class_filter)
            if err:
                return _error(err)
            mod = _social_mod()
            obj = matches[0]
            ref = entity_ids.ensure(
                session_dir,
                "social",
                entity_ids.social_key(obj.get("id")),
                (f"social-{obj.get('id')}",),
            )
            result = mod.delete_object(session_dir, ref)
            return str(result.get("message") or f"Social object {ref} deleted")
        if category == "cookies":
            mod = _cookie_mod()
            if mod is None:
                return _error("Cookie inventory is not available in this runtime.")
            result = mod.delete_cookie(session_dir, {"id": target})
            return str(result.get("message") or f"Cookie {target} deleted")
    except Exception as exc:  # noqa: BLE001
        return _error(str(exc) or f"Could not delete {category}.")
    return _error(f"Unknown category: {category}")


def _set_graph_origin(args) -> str:
    target = str(args.get("target") or args.get("entity") or "").strip()
    if not target or _is_bulk_target(target):
        return _error(
            "target is required and must be one exact canonical Entity ID."
        )
    session_dir = _session_dir()
    canon = entity_ids.canonical(session_dir, target)
    if canon:
        target = canon
    # Best-effort validation against the current session inventory. If the
    # server-side bundle reader is not importable in this runtime, still store
    # the target; the UI ignores IDs that do not exist.
    try:
        sd = _try_import("session_data")
        if sd is not None:
            entities = sd.SessionData(session_dir).entities
            ids = {
                str(item.get("id"))
                for item in entities
                if isinstance(item, dict) and item.get("id")
            }
            if ids and target not in ids:
                return _error(
                    f"Unknown inventory Entity ID: {target}. "
                    "Use inventory list/get to confirm the canonical Entity ID "
                    "before setting the graph origin."
                )
    except Exception:
        pass
    meta_path = session_dir / "meta.json"
    try:
        raw = json.loads(meta_path.read_text(encoding="utf-8"))
        meta = raw if isinstance(raw, dict) else {}
    except (OSError, ValueError):
        meta = {}
    meta["graph_origin"] = target
    try:
        tmp = meta_path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        os.replace(tmp, meta_path)
    except OSError as exc:
        return _error(f"Could not save graph origin: {exc}")
    return (
        f"Social Graph origin set to {target}. "
        f"The Social Graph is now centered on {target}."
    )


# ─── main entry point ───────────────────────────────────────────────────────

def run_inventory(args, ctx=None) -> str:
    if not isinstance(args, dict):
        return _error("Invalid arguments.")
    action = str(args.get("action") or "").strip().lower()
    if action not in {"categories", "list", "get", "add", "delete", "set_origin"}:
        return _error(
            "action must be one of: categories, list, get, add, delete, set_origin."
        )
    session_dir = _session_dir()
    if action == "categories":
        return _categories(session_dir)
    if action == "set_origin":
        return _set_graph_origin(args)

    category, group_only = _normalize_category(args.get("category"), args)
    if not category:
        available = ", ".join(CORE_CATEGORIES + FILE_CATEGORIES)
        return _error(
            f"category is required and must be one of: {available}."
        )
    if action == "list":
        return _list_category(category, args, group_only)
    if action == "get":
        return _get_category(category, args, group_only)
    if action == "add":
        return _add_category(category, args, group_only, session_dir)
    if action == "delete":
        return _delete_category(category, args, group_only, session_dir)
    return _error("Unsupported action.")
