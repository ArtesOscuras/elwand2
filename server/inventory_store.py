"""Inventory mutations for the Elwand UI.

Writes directly to the active Elwand session's SQLite databases and artifact
folders, using the same schemas as the original application.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import shutil
import socket
import sqlite3
import struct
from datetime import datetime
from pathlib import Path

try:
    from elwand_source import SOURCE  # noqa: F401
except ImportError:
    pass

from src import entity_ids


def _now() -> str:
    return datetime.now().isoformat()


def _entity_slug(text: str) -> str:
    return entity_ids.legacy_slug(text)


def _add_entity_connections(session_dir: Path, from_ref: str, data: dict) -> None:
    raw = data.get("connections")
    if not isinstance(raw, list):
        return
    try:
        import social_store
    except ImportError:
        return
    from_ref = entity_ids.canonical(session_dir, str(from_ref or "")) or str(
        from_ref or ""
    ).strip()
    if not from_ref:
        return
    for item in raw:
        if not isinstance(item, dict):
            continue
        to_ref = str(item.get("id") or "").strip()
        reason = str(item.get("reason") or "add by user").strip()
        if not to_ref or not reason:
            continue
        to_ref = entity_ids.canonical(session_dir, to_ref) or to_ref
        if not to_ref or to_ref == from_ref:
            continue
        try:
            social_store.add_connection(
                session_dir,
                {"from": from_ref, "to": to_ref, "reason": reason},
            )
        except Exception:
            continue


def _apply_entity_connection_changes(
    session_dir: Path, from_ref: str, data: dict
) -> None:
    try:
        import social_store
    except ImportError:
        return
    from_ref = entity_ids.canonical(session_dir, str(from_ref or "")) or str(
        from_ref or ""
    ).strip()
    previous = str(data.get("previous_entity_id") or "").strip()
    previous = entity_ids.canonical(session_dir, previous) or previous
    if previous and previous != from_ref:
        social_store.move_connections(session_dir, previous, from_ref)
    social_store.apply_connection_changes(session_dir, from_ref, data)


def _connect(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    return connection


def _layout(session_dir: Path) -> dict[str, Path]:
    working = session_dir / "workingdirectory"
    paths = {
        "session": session_dir,
        "working": working,
        "reports": working / "reports",
        "lst": working / "lst",
        "rules": working / "rules",
        "navigations": working / "navigations",
        "pocs": working / "pocs",
        "cache": working / "cache",
        "databases": session_dir / "databases",
        "credentials": session_dir / "credentials",
        "handshakes": session_dir / "handshakes",
    }
    for path in paths.values():
        path.mkdir(parents=True, exist_ok=True)
    return paths


def _ntlm_hash(password: str) -> str:
    if not password:
        return ""
    data = password.encode("utf-16-le")

    def left_rotate(value: int, amount: int) -> int:
        return ((value << amount) | (value >> (32 - amount))) & 0xFFFFFFFF

    def md4(message: bytes) -> str:
        a, b, c, d = 0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476
        padded = message + b"\x80"
        while len(padded) % 64 != 56:
            padded += b"\x00"
        padded += struct.pack("<Q", len(message) * 8)
        for offset in range(0, len(padded), 64):
            words = list(struct.unpack("<16I", padded[offset : offset + 64]))
            aa, bb, cc, dd = a, b, c, d
            rounds = [
                (
                    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
                    [3, 7, 11, 19] * 4,
                    0,
                    lambda x, y, z: (x & y) | ((~x) & z),
                ),
                (
                    [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15],
                    [3, 5, 9, 13] * 4,
                    0x5A827999,
                    lambda x, y, z: (x & y) | (x & z) | (y & z),
                ),
                (
                    [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15],
                    [3, 9, 11, 15] * 4,
                    0x6ED9EBA1,
                    lambda x, y, z: x ^ y ^ z,
                ),
            ]
            for order, shifts, constant, func in rounds:
                for index in range(16):
                    key = order[index]
                    shift = shifts[index]
                    value = left_rotate(
                        (a + func(b, c, d) + words[key] + constant) & 0xFFFFFFFF,
                        shift,
                    )
                    a, b, c, d = d, value, b, c
            a = (a + aa) & 0xFFFFFFFF
            b = (b + bb) & 0xFFFFFFFF
            c = (c + cc) & 0xFFFFFFFF
            d = (d + dd) & 0xFFFFFFFF
        return struct.pack("<4I", a, b, c, d).hex()

    return md4(data)


# ─── machines ───────────────────────────────────────────────────────────────

def _ensure_machines(connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS machines (
            id INTEGER PRIMARY KEY,
            ip TEXT UNIQUE,
            ipv6 TEXT,
            hostname TEXT,
            mac TEXT,
            device_type TEXT,
            model TEXT,
            os TEXT,
            domain TEXT,
            methods TEXT,
            first_seen TEXT,
            last_seen TEXT
        )
        """
    )


def _ensure_machine_info(connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS machine_info (
            ip TEXT, ipv6 TEXT, hostname TEXT, mac TEXT, device_type TEXT,
            model TEXT, os TEXT, domain TEXT, methods TEXT,
            first_seen TEXT, last_seen TEXT, ttl INTEGER
        )
        """
    )


def add_machine(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    ip = str(data.get("ip") or "").strip()
    if not ip:
        raise ValueError("Usage: add machine <ip>")
    try:
        ipaddress.ip_address(ip)
    except ValueError as exc:
        raise ValueError(f"Invalid IP address: {ip}") from exc
    hostname = str(data.get("hostname") or "").strip()
    device = str(data.get("device_type") or "device unknown").strip() or "device unknown"
    os_name = str(data.get("os") or "").strip()
    domain = str(data.get("domain") or "").strip()
    now = _now()
    with _connect(paths["databases"] / "machines.dbs") as connection:
        _ensure_machines(connection)
        row = connection.execute("SELECT id FROM machines WHERE ip = ?", (ip,)).fetchone()
        if row:
            machine_id = int(row["id"])
            connection.execute(
                "UPDATE machines SET last_seen = ?, hostname = COALESCE(NULLIF(?, ''), hostname), "
                "device_type = COALESCE(NULLIF(?, ''), device_type), os = COALESCE(NULLIF(?, ''), os), "
                "domain = COALESCE(NULLIF(?, ''), domain) WHERE id = ?",
                (now, hostname, device, os_name, domain, machine_id),
            )
            message = f"Machine #{machine_id} ({ip}) updated"
        else:
            cursor = connection.execute(
                "INSERT INTO machines (ip, ipv6, hostname, mac, device_type, model, os, domain, "
                "methods, first_seen, last_seen) VALUES (?, '', ?, '', ?, '', ?, ?, ?, ?, ?)",
                (ip, hostname, device, os_name, domain, json.dumps(["manual"]), now, now),
            )
            machine_id = int(cursor.lastrowid)
            message = f"Machine #{machine_id} ({ip}) added"
        connection.commit()
    with _connect(paths["databases"] / f"machine_{machine_id}.dbs") as connection:
        _ensure_machine_info(connection)
        connection.execute("DELETE FROM machine_info")
        connection.execute(
            "INSERT INTO machine_info VALUES (?, '', ?, '', ?, '', ?, ?, ?, ?, ?, 0)",
            (ip, hostname, device, os_name, domain, json.dumps(["manual"]), now, now),
        )
        connection.commit()
    ref = entity_ids.ensure(
        session_dir,
        "machine",
        entity_ids.machine_key(ip),
        (entity_ids.legacy_id("machine", ip),),
    )
    _add_entity_connections(session_dir, ref, data)
    return {
        "ok": True,
        "message": message,
        "kind": "machine",
        "id": machine_id,
        "entity_id": ref,
        "ip": ip,
    }


# ─── domains ────────────────────────────────────────────────────────────────

def _safe_domain(domain: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_.-]", "_", domain)


_COMMON_SECOND_LEVEL = {
    "co.uk", "org.uk", "ac.uk", "gov.uk", "ltd.uk", "plc.uk",
    "com.au", "net.au", "org.au", "edu.au", "gov.au",
    "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp",
    "co.nz", "net.nz", "org.nz", "govt.nz",
    "com.br", "net.br", "org.br", "com.mx", "com.ar", "com.tr",
    "com.cn", "net.cn", "org.cn", "com.hk", "com.sg", "com.tw",
    "co.in", "co.za", "co.kr", "com.my", "com.ph", "com.vn",
    "com.pl", "com.es", "com.pt", "com.gr", "com.ua", "com.ru",
}


def _domain_db_path(paths: dict[str, Path], domain: str) -> Path:
    return paths["databases"] / f"dom_{_safe_domain(domain)}.dbs"


def _domain_db_names(paths: dict[str, Path]) -> set[str]:
    """Return known root domain names.

    Legacy subdomain DB files carried ``parent`` metadata; they are not roots
    and must not be treated as a parent boundary for newer registrations.
    """
    names: set[str] = set()
    known_subdomains: set[str] = set()
    for db_path in paths["databases"].glob("dom_*.dbs"):
        try:
            connection = _connect(db_path)
            tables = {
                str(row[0])
                for row in connection.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            if "subdomains" in tables:
                for row in connection.execute(
                    "SELECT subdomain FROM subdomains"
                ).fetchall():
                    if row and row[0]:
                        known_subdomains.add(str(row[0]).strip().lower().rstrip("."))
            if "domain_info" not in tables:
                connection.close()
                continue
            columns = {
                str(row[1])
                for row in connection.execute(
                    "PRAGMA table_info(domain_info)"
                ).fetchall()
            }
            query = (
                "SELECT domain, parent FROM domain_info LIMIT 1"
                if "parent" in columns
                else "SELECT domain, '' AS parent FROM domain_info LIMIT 1"
            )
            row = connection.execute(query).fetchone()
            connection.close()
            if row and row["domain"] and not str(row["parent"] or "").strip():
                names.add(str(row["domain"]).lower())
        except sqlite3.Error:
            continue
    return {name for name in names if name not in known_subdomains}


def _domain_db_roots(paths: dict[str, Path]) -> set[str]:
    """Compatibility alias for callers that need root domain names."""
    return _domain_db_names(paths)


def _find_known_parent(host: str, known: set[str]) -> str:
    parts = host.split(".")
    for index in range(1, len(parts) - 1):
        candidate = ".".join(parts[index:])
        if candidate in known:
            return candidate
    return ""


def _infer_root(host: str) -> str:
    parts = host.split(".")
    if len(parts) <= 2:
        return host
    suffix = ".".join(parts[-2:])
    if suffix in _COMMON_SECOND_LEVEL and len(parts) >= 3:
        return ".".join(parts[-3:])
    return suffix


def _ensure_domain_schema(connection, domain: str, now: str) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS domain_info (
            domain TEXT, first_seen TEXT, last_seen TEXT,
            protocol TEXT, parent TEXT
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS domain_machines (
            machine_id INTEGER, machine_ip TEXT, source TEXT, discovered_at TEXT
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS subdomains (
            subdomain TEXT, discovered_at TEXT, method TEXT, ip TEXT, last_seen TEXT
        )
        """
    )
    row = connection.execute(
        "SELECT domain FROM domain_info WHERE domain = ?", (domain,)
    ).fetchone()
    if row is None:
        connection.execute(
            "INSERT INTO domain_info (domain, first_seen, last_seen, protocol, parent) "
            "VALUES (?, ?, ?, ?, ?)",
            (domain, now, now, "", ""),
        )


def _resolve_ip(host: str, required: bool = True) -> str:
    try:
        info = socket.getaddrinfo(host, None, socket.AF_INET, socket.SOCK_STREAM)
        ip = info[0][4][0] if info else ""
    except OSError as exc:
        if required:
            raise ValueError(f"{host} could not be resolved") from exc
        ip = ""
    if required and not ip:
        raise ValueError(f"{host} could not be resolved")
    return ip


def _ensure_root(paths: dict[str, Path], root: str, now: str) -> None:
    """Create the root domain DB/schema without creating unrelated machines."""
    db_path = _domain_db_path(paths, root)
    with _connect(db_path) as connection:
        _ensure_domain_schema(connection, root, now)
        connection.execute(
            "UPDATE domain_info SET last_seen = ? WHERE domain = ?", (now, root)
        )
        connection.commit()


def add_domain(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    domain = str(data.get("domain") or "").strip().lower()
    if not domain:
        raise ValueError("Usage: add domain <domain>")
    domain = re.sub(r"^https?://", "", domain).rstrip("/")
    domain = domain.split("/", 1)[0].rstrip(".")
    if domain.count(":") == 1:
        head, _, port = domain.rpartition(":")
        if head and port.isdigit():
            domain = head
    if not domain:
        raise ValueError("Usage: add domain <domain>")
    ip = str(data.get("ip") or "").strip()
    if ip:
        try:
            ipaddress.ip_address(ip)
        except ValueError:
            ip = ""
    if not ip:
        try:
            ip = _resolve_ip(domain, required=True)
        except ValueError:
            if not data.get("allow_unresolved"):
                raise
            ip = ""
    machine_id = 0
    if ip:
        machine = add_machine(session_dir, {"ip": ip})
        machine_id = int(machine.get("id") or 0)
    now = _now()
    protocol = str(data.get("protocol") or "")
    source = str(data.get("source") or "manual").strip() or "manual"
    known = _domain_db_names(paths)
    parent = _find_known_parent(domain, known)
    root = parent or _infer_root(domain)
    if root == domain:
        # Adding a root domain (including a single-label/apex hostname).
        db_path = _domain_db_path(paths, domain)
        with _connect(db_path) as connection:
            _ensure_domain_schema(connection, domain, now)
            connection.execute(
                "UPDATE domain_info SET last_seen = ?, protocol = COALESCE(NULLIF(?, ''), protocol) "
                "WHERE domain = ?",
                (now, protocol, domain),
            )
            if machine_id:
                exists = connection.execute(
                    "SELECT 1 FROM domain_machines WHERE machine_id = ?", (machine_id,)
                ).fetchone()
                if exists is None:
                    connection.execute(
                        "INSERT INTO domain_machines VALUES (?, ?, ?, ?)",
                        (machine_id, ip, source, now),
                    )
            connection.commit()
        suffix = f" (machine #{machine_id})" if machine_id else ""
        ref = entity_ids.ensure(
            session_dir,
            "domain",
            entity_ids.domain_key(domain),
            (entity_ids.legacy_id("domain", domain),),
        )
        _add_entity_connections(session_dir, ref, data)
        return {
            "ok": True,
            "message": f"{domain} → {ip or '-'}{suffix} added as root domain",
            "kind": "domain",
            "entity_id": ref,
            "domain": domain,
            "root": domain,
            "ip": ip,
            "machine_id": machine_id,
        }

    # A subdomain is only a row in its root domain DB; it must not create a
    # separate root-domain database of its own.
    _ensure_root(paths, root, now)
    root_db = _domain_db_path(paths, root)
    with _connect(root_db) as connection:
        _ensure_domain_schema(connection, root, now)
        existing = connection.execute(
            "SELECT 1 FROM subdomains WHERE subdomain = ?", (domain,)
        ).fetchone()
        if existing:
            connection.execute(
                "UPDATE subdomains SET last_seen = ?, method = COALESCE(NULLIF(?, ''), method), "
                "ip = COALESCE(?, ip) WHERE subdomain = ?",
                (now, source, ip, domain),
            )
        else:
            connection.execute(
                "INSERT INTO subdomains (subdomain, discovered_at, method, ip, last_seen) "
                "VALUES (?, ?, ?, ?, ?)",
                (domain, now, source, ip, now),
            )
        connection.execute(
            "UPDATE domain_info SET last_seen = ? WHERE domain = ?", (now, root)
        )
        if machine_id:
            exists = connection.execute(
                "SELECT 1 FROM domain_machines WHERE machine_id = ?", (machine_id,)
            ).fetchone()
            if exists is None:
                connection.execute(
                    "INSERT INTO domain_machines VALUES (?, ?, ?, ?)",
                    (machine_id, ip, source, now),
                )
        connection.commit()
    # Mark a legacy per-subdomain DB with its parent so it is never presented
    # as an independent root domain.
    legacy_db = _domain_db_path(paths, domain)
    if legacy_db.is_file():
        try:
            with _connect(legacy_db) as connection:
                columns = {
                    str(row[1])
                    for row in connection.execute(
                        "PRAGMA table_info(domain_info)"
                    ).fetchall()
                }
                if "parent" in columns:
                    connection.execute(
                        "UPDATE domain_info SET parent = ? WHERE domain = ?",
                        (root, domain),
                    )
                    connection.commit()
        except sqlite3.Error:
            pass
    ref = entity_ids.ensure(
        session_dir,
        "subdomain",
        entity_ids.subdomain_key(domain),
        (entity_ids.legacy_id("subdomain", domain),),
    )
    _add_entity_connections(session_dir, ref, data)
    return {
        "ok": True,
        "message": f"{domain} → subdomain of {root} ({ip or '-'}) added",
        "kind": "domain",
        "entity_id": ref,
        "domain": domain,
        "root": root,
        "parent": root,
        "ip": ip,
        "machine_id": machine_id,
    }


# ─── credentials / users / hashes / people ──────────────────────────────────

def _ensure_credentials(connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS credentials (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT,
            password TEXT,
            domain TEXT,
            hash_nt TEXT,
            password_origin TEXT,
            hash_nt_origin TEXT,
            credential_type TEXT DEFAULT '',
            certificate TEXT DEFAULT '',
            private_key TEXT DEFAULT '',
            notes TEXT DEFAULT ''
        )
        """
    )
    try:
        credential_columns = {
            str(row[1])
            for row in connection.execute(
                "PRAGMA table_info(credentials)"
            ).fetchall()
        }
        for column in ("credential_type", "certificate", "private_key", "notes"):
            if column not in credential_columns:
                connection.execute(
                    f"ALTER TABLE credentials ADD COLUMN {column} TEXT DEFAULT ''"
                )
    except Exception:
        pass
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            origin TEXT DEFAULT '',
            type TEXT DEFAULT '',
            machine TEXT DEFAULT '',
            domain TEXT DEFAULT '',
            groups TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            source TEXT DEFAULT 'credentials.dbs'
        )
        """
    )
    try:
        user_columns = {
            str(row[1])
            for row in connection.execute("PRAGMA table_info(users)").fetchall()
        }
        if "notes" not in user_columns:
            connection.execute(
                "ALTER TABLE users ADD COLUMN notes TEXT DEFAULT ''"
            )
        if "source" not in user_columns:
            connection.execute(
                "ALTER TABLE users ADD COLUMN source TEXT DEFAULT 'credentials.dbs'"
            )
    except Exception:
        pass
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS passwords (
            password TEXT UNIQUE,
            origin TEXT DEFAULT '',
            notes TEXT DEFAULT ''
        )
        """
    )
    try:
        columns = {
            str(row[1])
            for row in connection.execute("PRAGMA table_info(passwords)").fetchall()
        }
        if "origin" not in columns:
            connection.execute(
                "ALTER TABLE passwords ADD COLUMN origin TEXT DEFAULT ''"
            )
        if "notes" not in columns:
            connection.execute(
                "ALTER TABLE passwords ADD COLUMN notes TEXT DEFAULT ''"
            )
    except Exception:
        pass
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS hashes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT,
            hash TEXT,
            salt TEXT,
            peper TEXT,
            hascat_mode TEXT,
            origin_obteined TEXT,
            obtained_date_time TEXT,
            notes TEXT DEFAULT ''
        )
        """
    )
    try:
        hash_columns = {
            str(row[1])
            for row in connection.execute("PRAGMA table_info(hashes)").fetchall()
        }
        if "notes" not in hash_columns:
            connection.execute(
                "ALTER TABLE hashes ADD COLUMN notes TEXT DEFAULT ''"
            )
    except Exception:
        pass


def add_user(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    username = str(data.get("username") or "").strip()
    if not username:
        raise ValueError("Usage: add user <username> [local|domain] [origin] [machine_or_domain] [groups]")
    utype = str(data.get("type") or "").strip()
    origin = str(data.get("origin") or "manual").strip()
    extra = str(data.get("extra") or "").strip()
    groups = str(data.get("groups") or "").strip()
    machine = str(data.get("machine") or (extra if utype == "local" else "")).strip()
    domain = str(data.get("domain") or (extra if utype == "domain" else "")).strip()
    notes = str(data.get("notes") or "").strip()
    source = str(data.get("source") or "credentials.dbs").strip() or "credentials.dbs"
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        connection.execute(
            "INSERT OR IGNORE INTO users "
            "(username, origin, type, machine, domain, groups, notes, source) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (username, origin, utype, machine, domain, groups, notes, source),
        )
        connection.commit()
    ref = entity_ids.ensure(
        session_dir,
        "user",
        entity_ids.user_key(username),
        (entity_ids.legacy_id("user", username),),
    )
    _add_entity_connections(session_dir, ref, data)
    return {
        "ok": True,
        "message": f"User '{username}' added",
        "kind": "user",
        "username": username,
        "entity_id": ref,
    }


def add_credential(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    username = str(data.get("username") or "").strip()
    secret = str(
        data.get("secret")
        or data.get("password")
        or data.get("hash")
        or ""
    ).strip()
    credential_type = str(
        data.get("credential_type") or data.get("type") or ""
    ).strip().lower()
    if not username:
        raise ValueError("Usage: add credential <username> [password|hash_nt]")
    if credential_type in ("kerberos", "kerberos-ticket", "ticket"):
        raise ValueError("Kerberos tickets are not implemented yet.")
    domain = str(data.get("domain") or "").strip()
    notes = str(data.get("notes") or "").strip()
    password = ""
    hash_nt = ""
    certificate = ""
    private_key = ""
    password_origin = ""
    hash_origin = ""
    if credential_type in ("", "auto"):
        if not secret:
            credential_type = "none"
        elif re.fullmatch(r"[a-fA-F0-9]{32}", secret):
            credential_type = "ntlm"
        else:
            credential_type = "password"
    if credential_type == "none":
        label = "no password"
    elif credential_type == "ntlm":
        hash_nt = secret
        hash_origin = "manual"
        label = "NT hash"
    elif credential_type == "certificate":
        certificate = secret
        password_origin = "manual"
        label = "certificate"
    elif credential_type in ("ssh-key", "ssh_key", "key"):
        credential_type = "ssh-key"
        private_key = secret
        password_origin = "manual"
        label = "SSH key"
    else:
        credential_type = "password"
        password = secret
        password_origin = "manual"
        hash_nt = _ntlm_hash(secret) if secret else ""
        hash_origin = "manual" if hash_nt else ""
        label = "password"
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        if not domain:
            row = connection.execute(
                "SELECT domain FROM users WHERE username = ?", (username,)
            ).fetchone()
            if row:
                domain = str(row["domain"] or "")
        cursor = connection.execute(
            "INSERT INTO credentials (username, password, domain, hash_nt, "
            "password_origin, hash_nt_origin, credential_type, certificate, "
            "private_key, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                username,
                password,
                domain,
                hash_nt,
                password_origin,
                hash_origin,
                credential_type,
                certificate,
                private_key,
                notes,
            ),
        )
        credential_id = int(cursor.lastrowid)
        connection.execute(
            "INSERT OR IGNORE INTO users (username, origin) VALUES (?, 'manual')",
            (username,),
        )
        connection.commit()
    ref = entity_ids.ensure(
        session_dir,
        "credential",
        entity_ids.credential_key(credential_id),
        (entity_ids.legacy_id("credential", username),),
    )
    _add_entity_connections(session_dir, ref, data)
    return {
        "ok": True,
        "message": f"Credential #{credential_id}: {username} ({label}) added",
        "kind": "credential",
        "id": credential_id,
        "entity_id": ref,
        "username": username,
    }


def add_password(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    password = str(data.get("password") or "").strip()
    if not password:
        raise ValueError("Usage: add password <password> [origin] [notes]")
    origin = str(data.get("origin") or "manual").strip() or "manual"
    notes = str(data.get("notes") or "").strip()
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        connection.execute(
            "INSERT OR IGNORE INTO passwords (password, origin, notes) VALUES (?, ?, ?)",
            (password, origin, notes),
        )
        row = connection.execute(
            "SELECT rowid FROM passwords WHERE password = ?", (password,)
        ).fetchone()
        password_rowid = int(row[0]) if row is not None else 0
        connection.commit()
    ref = entity_ids.ensure(
        session_dir,
        "password",
        entity_ids.password_key(password_rowid),
        (entity_ids.legacy_id("password", password),),
    )
    _add_entity_connections(session_dir, ref, data)
    return {
        "ok": True,
        "message": "Password added",
        "kind": "password",
        "entity_id": ref,
    }


def add_hash(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    hash_type = str(data.get("type") or "").strip()
    hash_value = str(data.get("hash") or "").strip()
    if not hash_type or not hash_value:
        raise ValueError("Usage: add hash <type> <hash>")
    now = _now()
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        cursor = connection.execute(
            "INSERT INTO hashes (type, hash, salt, peper, hascat_mode, "
            "origin_obteined, obtained_date_time, notes) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                hash_type,
                hash_value,
                str(data.get("salt") or ""),
                str(data.get("peper") or ""),
                str(data.get("hascat_mode") or data.get("hashcat_mode") or ""),
                str(data.get("origin") or data.get("origin_obteined") or "manual"),
                now,
                str(data.get("notes") or ""),
            ),
        )
        hash_id = int(cursor.lastrowid)
        connection.commit()
    ref = entity_ids.ensure(
        session_dir,
        "hash",
        entity_ids.hash_key(hash_id),
        (f"db-hash-{hash_id}",),
    )
    _add_entity_connections(session_dir, ref, data)
    return {
        "ok": True,
        "message": f"Hash #{hash_id} added",
        "kind": "hash",
        "id": hash_id,
        "entity_id": ref,
    }


def update_hash(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    hash_id = str(data.get("id") or data.get("hash_id") or "").strip()
    hash_type = str(data.get("type") or "").strip()
    hash_value = str(data.get("hash") or "").strip()
    if not hash_id.isdigit():
        raise ValueError("A valid hash id is required.")
    if not hash_type or not hash_value:
        raise ValueError("Hash type and value are required.")
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        cursor = connection.execute(
            "UPDATE hashes SET type = ?, hash = ?, salt = ?, peper = ?, "
            "hascat_mode = ?, origin_obteined = ?, notes = ? WHERE id = ?",
            (
                hash_type,
                hash_value,
                str(data.get("salt") or ""),
                str(data.get("peper") or ""),
                str(data.get("hascat_mode") or data.get("hashcat_mode") or ""),
                str(data.get("origin") or data.get("origin_obteined") or "manual"),
                str(data.get("notes") or ""),
                int(hash_id),
            ),
        )
        connection.commit()
        if cursor.rowcount == 0:
            raise ValueError("Hash not found.")
    ref = entity_ids.ensure(
        session_dir,
        "hash",
        entity_ids.hash_key(int(hash_id)),
        (f"db-hash-{hash_id}",),
    )
    _apply_entity_connection_changes(session_dir, ref, data)
    return {
        "ok": True,
        "message": f"Hash #{hash_id} updated",
        "kind": "hash",
        "entity_id": ref,
    }


def add_person(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    first = str(data.get("first_name") or "").strip()
    last = str(data.get("last_name") or "").strip()
    if not first and not last:
        raise ValueError(
            "Usage: add people <first_name> <last_name> [company] [domain] "
            "[username] [role] [linkedin] [source] [interests]"
        )
    with _connect(paths["databases"] / "people.dbs") as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS people (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                first_name TEXT DEFAULT '', last_name TEXT DEFAULT '',
                company TEXT DEFAULT '', domain TEXT DEFAULT '',
                username TEXT DEFAULT '', role TEXT DEFAULT '',
                linkedin_url TEXT DEFAULT '', source TEXT DEFAULT '',
                interests TEXT DEFAULT '', notes TEXT DEFAULT ''
            )
            """
        )
        try:
            columns = {
                str(row[1])
                for row in connection.execute("PRAGMA table_info(people)").fetchall()
            }
            if "notes" not in columns:
                connection.execute(
                    "ALTER TABLE people ADD COLUMN notes TEXT DEFAULT ''"
                )
        except Exception:
            pass
        cursor = connection.execute(
            "INSERT INTO people (first_name, last_name, company, domain, username, "
            "role, linkedin_url, source, interests, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                first,
                last,
                str(data.get("company") or ""),
                str(data.get("domain") or ""),
                str(data.get("username") or ""),
                str(data.get("role") or ""),
                str(data.get("linkedin") or ""),
                str(data.get("source") or "manual"),
                str(data.get("interests") or ""),
                str(data.get("notes") or ""),
            ),
        )
        person_id = int(cursor.lastrowid)
        connection.commit()
    ref = entity_ids.ensure(
        session_dir,
        "person",
        entity_ids.person_key(person_id),
        (
            entity_ids.legacy_id("person", f"{first} {last}".strip()),
            entity_ids.legacy_id("person", f"{first} {last}".strip().lower()),
        ),
    )
    _add_entity_connections(session_dir, ref, data)
    return {
        "ok": True,
        "message": f"Person #{person_id} added",
        "kind": "person",
        "id": person_id,
        "entity_id": ref,
    }


# ─── files ──────────────────────────────────────────────────────────────────

FILE_DIRS = {
    "dictionary": ("lst", "lst"),
    "rule": ("rules", "rules"),
    "poc": ("pocs", "pocs"),
    "report": ("reports", "reports"),
    "navigation": ("navigations", "navigations"),
    "handshake": ("handshakes", "handshakes"),
}


def _file_locations(session_dir: Path, kind: str) -> list[Path]:
    paths = _layout(session_dir)
    working_name, root_name = FILE_DIRS[kind]
    locations = [paths[working_name]]
    root = session_dir / root_name
    if root != paths[working_name]:
        locations.append(root)
    return locations


def add_file(session_dir: Path, kind: str, data: dict) -> dict:
    paths = _layout(session_dir)
    source_raw = str(data.get("path") or "").strip()
    if not source_raw:
        raise ValueError(f"Usage: add {kind} <path>")
    source = Path(source_raw).expanduser()
    if not source.is_absolute():
        source = (Path.cwd() / source).resolve()
    if not source.is_file():
        raise ValueError(f"File not found: {source}")
    working_name, _ = FILE_DIRS[kind]
    destination_dir = paths[working_name]
    destination = destination_dir / source.name
    shutil.copy2(source, destination)
    return {
        "ok": True,
        "message": f"{kind.capitalize()} '{source.name}' added",
        "kind": kind,
        "path": str(destination),
    }


def delete_file(session_dir: Path, kind: str, data: dict) -> dict:
    value = str(data.get("name") or data.get("path") or "").strip()
    if not value:
        raise ValueError(f"Usage: delete {kind} <name>")
    target_name = Path(value).name
    removed = []
    for location in _file_locations(session_dir, kind):
        candidate = location / target_name
        if candidate.is_file():
            candidate.unlink()
            removed.append(candidate)
        else:
            for path in location.glob("*"):
                if path.is_file() and path.name == target_name:
                    path.unlink()
                    removed.append(path)
    if not removed:
        raise ValueError(f"{kind.capitalize()} not found: {value}")
    return {"ok": True, "message": f"{kind.capitalize()} '{target_name}' deleted", "kind": kind}


# ─── deletes ────────────────────────────────────────────────────────────────

def delete_machine(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    value = str(data.get("machine") or data.get("ip") or "").strip()
    if not value:
        raise ValueError("Usage: delete machine <ip|#id|all>")
    if value.lower() == "all":
        with _connect(paths["databases"] / "machines.dbs") as connection:
            _ensure_machines(connection)
            rows = connection.execute("SELECT id, ip FROM machines").fetchall()
            connection.execute("DELETE FROM machines")
            connection.commit()
        for row in rows:
            machine_db = paths["databases"] / f"machine_{int(row['id'])}.dbs"
            if machine_db.is_file():
                machine_db.unlink()
            entity_ids.forget(
                session_dir,
                "machine",
                entity_ids.machine_key(str(row["ip"] or "")),
            )
        for domain_db in paths["databases"].glob("dom_*.dbs"):
            try:
                with sqlite3.connect(domain_db) as connection:
                    connection.execute("DELETE FROM domain_machines")
                    connection.commit()
            except sqlite3.Error:
                continue
        return {
            "ok": True,
            "message": f"{len(rows)} machines deleted",
            "kind": "machine",
        }
    with _connect(paths["databases"] / "machines.dbs") as connection:
        _ensure_machines(connection)
        row = None
        if value.startswith("#") and value[1:].isdigit():
            row = connection.execute(
                "SELECT id, ip FROM machines WHERE id = ?", (int(value[1:]),)
            ).fetchone()
        else:
            row = connection.execute(
                "SELECT id, ip FROM machines WHERE ip = ?", (value,)
            ).fetchone()
        if not row:
            raise ValueError(f"Machine not found: {value}")
        machine_id = int(row["id"])
        ip = str(row["ip"])
        connection.execute("DELETE FROM machines WHERE id = ?", (machine_id,))
        connection.commit()
    machine_db = paths["databases"] / f"machine_{machine_id}.dbs"
    if machine_db.is_file():
        machine_db.unlink()
    for domain_db in paths["databases"].glob("dom_*.dbs"):
        try:
            with sqlite3.connect(domain_db) as connection:
                connection.execute(
                    "DELETE FROM domain_machines WHERE machine_id = ? OR machine_ip = ?",
                    (machine_id, ip),
                )
                connection.commit()
        except sqlite3.Error:
            continue
    entity_ids.forget(
        session_dir, "machine", entity_ids.machine_key(ip)
    )
    return {"ok": True, "message": f"Machine #{machine_id} ({ip}) deleted", "kind": "machine"}


def delete_domain(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    domain = str(data.get("domain") or "").strip().lower()
    if not domain:
        raise ValueError("Usage: delete domain <domain|all>")
    if domain == "all":
        files = list(paths["databases"].glob("dom_*.dbs"))
        for path in files:
            try:
                path.unlink()
            except OSError:
                pass
        return {
            "ok": True,
            "message": f"{len(files)} domains deleted",
            "kind": "domain",
        }
    candidate = paths["databases"] / f"dom_{_safe_domain(domain)}.dbs"
    if candidate.is_file():
        candidate.unlink()
        entity_ids.forget_domain_tree(session_dir, domain)
        return {"ok": True, "message": f"Domain '{domain}' deleted", "kind": "domain"}
    for db_path in paths["databases"].glob("dom_*.dbs"):
        try:
            with sqlite3.connect(db_path) as connection:
                row = connection.execute(
                    "SELECT domain FROM domain_info WHERE domain = ?", (domain,)
                ).fetchone()
                if row:
                    connection.close()
                    db_path.unlink()
                    entity_ids.forget_domain_tree(session_dir, domain)
                    return {
                        "ok": True,
                        "message": f"Domain '{domain}' deleted",
                        "kind": "domain",
                    }
        except sqlite3.Error:
            continue
    raise ValueError(f"Domain not found: {domain}")


def _delete_credential_row(session_dir: Path, data: dict, kind: str) -> dict:
    paths = _layout(session_dir)
    value = str(data.get(kind) or data.get("name") or data.get("value") or "").strip()
    if not value:
        raise ValueError(f"Usage: delete {kind} <value>")
    forgotten: list[tuple[str, str]] = []
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        if kind == "user":
            cursor = connection.execute("DELETE FROM users WHERE username = ?", (value,))
            forgotten.append(
                ("user", entity_ids.user_key(value))
            )
        elif kind == "password":
            row = connection.execute(
                "SELECT rowid FROM passwords WHERE password = ?", (value,)
            ).fetchone()
            cursor = connection.execute("DELETE FROM passwords WHERE password = ?", (value,))
            if row is not None:
                forgotten.append(
                    ("password", entity_ids.password_key(int(row[0])))
                )
        elif kind == "credential":
            if value.startswith("#") and value[1:].isdigit():
                rows = connection.execute(
                    "SELECT id FROM credentials WHERE id = ?", (int(value[1:]),)
                ).fetchall()
                cursor = connection.execute(
                    "DELETE FROM credentials WHERE id = ?", (int(value[1:]),)
                )
            else:
                rows = connection.execute(
                    "SELECT id FROM credentials WHERE username = ?", (value,)
                ).fetchall()
                cursor = connection.execute(
                    "DELETE FROM credentials WHERE username = ?", (value,)
                )
            forgotten.extend(
                ("credential", entity_ids.credential_key(int(row[0])))
                for row in rows
            )
        elif kind == "hash":
            if value.startswith("#") and value[1:].isdigit():
                rows = connection.execute(
                    "SELECT id FROM hashes WHERE id = ?", (int(value[1:]),)
                ).fetchall()
                cursor = connection.execute(
                    "DELETE FROM hashes WHERE id = ?", (int(value[1:]),)
                )
            else:
                rows = connection.execute(
                    "SELECT id FROM hashes WHERE hash LIKE ?", (f"{value}%",)
                ).fetchall()
                cursor = connection.execute(
                    "DELETE FROM hashes WHERE hash LIKE ?", (f"{value}%",)
                )
            forgotten.extend(
                ("hash", entity_ids.hash_key(int(row[0])))
                for row in rows
            )
        else:
            raise ValueError(f"Unsupported delete kind: {kind}")
        connection.commit()
        if cursor.rowcount == 0:
            raise ValueError(f"{kind.capitalize()} not found: {value}")
    for category, key in forgotten:
        entity_ids.forget(session_dir, category, key)
    return {"ok": True, "message": f"{kind.capitalize()} '{value}' deleted", "kind": kind}


def delete_person(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    value = str(data.get("name") or data.get("people") or "").strip()
    if not value:
        raise ValueError("Usage: delete people <name>")
    forgotten: list[int] = []
    with _connect(paths["databases"] / "people.dbs") as connection:
        rows = connection.execute(
            "SELECT id FROM people WHERE first_name || ' ' || last_name = ? OR username = ?",
            (value, value),
        ).fetchall()
        cursor = connection.execute(
            "DELETE FROM people WHERE first_name || ' ' || last_name = ? OR username = ?",
            (value, value),
        )
        forgotten.extend(int(row[0]) for row in rows)
        connection.commit()
        if cursor.rowcount == 0:
            raise ValueError(f"Person not found: {value}")
    for person_id in forgotten:
        entity_ids.forget(
            session_dir, "person", entity_ids.person_key(person_id)
        )
    return {"ok": True, "message": f"Person '{value}' deleted", "kind": "person"}


def _person_row_id(session_dir: Path, data: dict) -> int | None:
    raw_entity = str(data.get("entity_id") or "").strip()
    canon = entity_ids.canonical(session_dir, raw_entity) if raw_entity else None
    info = entity_ids.lookup(session_dir, canon or raw_entity) if raw_entity else None
    if info and info.get("category") == "person":
        key = str(info.get("object_key") or "")
        if key.startswith("person:"):
            try:
                return int(key.split(":", 1)[1])
            except ValueError:
                pass
    for key in ("id", "person_id"):
        value = str(data.get(key) or "").strip()
        if value.isdigit():
            return int(value)
    return None


def update_person(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    person_id = _person_row_id(session_dir, data)
    first = str(data.get("first_name") or "").strip()
    last = str(data.get("last_name") or "").strip()
    if not first and not last:
        raise ValueError("Person first and last name are required.")
    with _connect(paths["databases"] / "people.dbs") as connection:
        try:
            columns = {
                str(row[1])
                for row in connection.execute("PRAGMA table_info(people)").fetchall()
            }
            if "notes" not in columns:
                connection.execute(
                    "ALTER TABLE people ADD COLUMN notes TEXT DEFAULT ''"
                )
        except Exception:
            pass
        where = "id = ?" if person_id is not None else "first_name || ' ' || last_name = ?"
        value = person_id if person_id is not None else str(data.get("name") or "")
        cursor = connection.execute(
            "UPDATE people SET first_name = ?, last_name = ?, company = ?, domain = ?, "
            "username = ?, role = ?, linkedin_url = ?, source = ?, interests = ?, "
            f"notes = ? WHERE {where}",
            (
                first,
                last,
                str(data.get("company") or ""),
                str(data.get("domain") or ""),
                str(data.get("username") or ""),
                str(data.get("role") or ""),
                str(data.get("linkedin") or ""),
                str(data.get("source") or "manual"),
                str(data.get("interests") or ""),
                str(data.get("notes") or ""),
                value,
            ),
        )
        connection.commit()
        if cursor.rowcount == 0:
            raise ValueError("Person not found.")
        if person_id is None:
            row = connection.execute(
                "SELECT id FROM people WHERE first_name = ? AND last_name = ? "
                "ORDER BY id DESC LIMIT 1",
                (first, last),
            ).fetchone()
            if row is not None:
                person_id = int(row[0])
    if person_id is None:
        raise ValueError("Person not found.")
    person_ref = entity_ids.ensure(
        session_dir,
        "person",
        entity_ids.person_key(person_id),
        (
            entity_ids.legacy_id("person", f"{first} {last}".strip()),
            entity_ids.legacy_id("person", f"{first} {last}".strip().lower()),
        ),
    )
    data["previous_entity_id"] = str(data.get("entity_id") or "").strip()
    _apply_entity_connection_changes(session_dir, person_ref, data)
    return {
        "ok": True,
        "message": "Person updated",
        "kind": "person",
        "entity_id": person_ref,
    }


def update_user(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    old_username = str(data.get("old_username") or data.get("name") or "").strip()
    username = str(data.get("username") or old_username).strip()
    if not old_username or not username:
        raise ValueError("Username is required.")
    extra = str(data.get("extra") or "").strip()
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        existing = connection.execute(
            "SELECT type FROM users WHERE username = ?", (old_username,)
        ).fetchone()
        utype = str(data.get("type") or (existing["type"] if existing else "") or "").strip()
        machine = str(data.get("machine") or (extra if utype == "local" else "")).strip()
        domain = str(data.get("domain") or (extra if utype == "domain" else "")).strip()
        cursor = connection.execute(
            "UPDATE users SET username = ?, origin = ?, type = ?, machine = ?, "
            "domain = ?, groups = ?, notes = ?, source = ? WHERE username = ?",
            (
                username,
                str(data.get("origin") or "manual"),
                utype,
                machine,
                domain,
                str(data.get("groups") or ""),
                str(data.get("notes") or ""),
                str(data.get("source") or "credentials.dbs"),
                old_username,
            ),
        )
        connection.commit()
        if cursor.rowcount == 0:
            raise ValueError("User not found.")
    old_key = entity_ids.user_key(old_username)
    new_key = entity_ids.user_key(username)
    existing_ref = entity_ids.canonical(
        session_dir, str(data.get("entity_id") or "")
    )
    if existing_ref:
        user_ref = entity_ids.rebind(
            session_dir, "user", new_key, existing_ref
        )
        if old_key != new_key:
            entity_ids.forget(session_dir, "user", old_key)
    elif old_key != new_key and entity_ids.get(session_dir, "user", old_key):
        user_ref = entity_ids.rename_key(session_dir, "user", old_key, new_key)
    else:
        user_ref = entity_ids.ensure(
            session_dir,
            "user",
            new_key,
            (entity_ids.legacy_id("user", username),),
        )
    entity_ids.ensure(
        session_dir,
        "user",
        new_key,
        (entity_ids.legacy_id("user", username),),
    )
    data["previous_entity_id"] = str(data.get("entity_id") or "").strip()
    _apply_entity_connection_changes(session_dir, user_ref, data)
    return {
        "ok": True,
        "message": "User updated",
        "kind": "user",
        "entity_id": user_ref,
    }


def update_password(session_dir: Path, data: dict) -> dict:
    paths = _layout(session_dir)
    old_password = str(data.get("old_password") or data.get("name") or "").strip()
    password = str(data.get("password") or old_password).strip()
    if not old_password or not password:
        raise ValueError("Password is required.")
    password_rowid = None
    with _connect(paths["credentials"] / "credentials.dbs") as connection:
        _ensure_credentials(connection)
        row = connection.execute(
            "SELECT rowid FROM passwords WHERE password = ?", (old_password,)
        ).fetchone()
        if row is not None:
            password_rowid = int(row[0])
        cursor = connection.execute(
            "UPDATE passwords SET password = ?, origin = ?, notes = ? WHERE password = ?",
            (
                password,
                str(data.get("origin") or "manual"),
                str(data.get("notes") or ""),
                old_password,
            ),
        )
        connection.commit()
        if cursor.rowcount == 0:
            raise ValueError("Password not found.")
    if password_rowid is None:
        password_rowid = 0
    password_ref = entity_ids.ensure(
        session_dir,
        "password",
        entity_ids.password_key(password_rowid),
        (entity_ids.legacy_id("password", password),),
    )
    data["previous_entity_id"] = str(data.get("entity_id") or "").strip()
    _apply_entity_connection_changes(session_dir, password_ref, data)
    return {
        "ok": True,
        "message": "Password updated",
        "kind": "password",
        "entity_id": password_ref,
    }


def set_endpoint_hot(session_dir: str | Path, data: dict) -> dict:
    session_dir = Path(session_dir)
    from src import elwand_paths

    elwand_paths.set_session_dir(session_dir)
    from src.llm import tools as elwand_tools

    target = str(
        data.get("target")
        or data.get("domain")
        or data.get("host")
        or ""
    ).strip()
    path = str(data.get("path") or "").strip()
    if not target or not path:
        raise ValueError("Endpoint target and path are required.")
    scheme = str(data.get("scheme") or "").strip().lower()
    raw_port = data.get("port")
    port = None
    if raw_port not in (None, ""):
        try:
            port = int(str(raw_port).split("/")[0])
        except (TypeError, ValueError) as exc:
            raise ValueError("Invalid endpoint port.") from exc
    hot = bool(data.get("hot"))
    args: dict = {
        "action": "note",
        "target": target,
        "path": path,
        "hot": hot,
    }
    if scheme:
        args["scheme"] = scheme
    if port is not None:
        args["port"] = port
    if "hot_reason" in data:
        args["hot_reason"] = str(data.get("hot_reason") or "").strip()
    result = str(elwand_tools.execute("manage_endpoint", args))
    if result.startswith("Error:") or result.startswith("Tool error"):
        add_args = dict(args)
        add_args["action"] = "add"
        result = str(elwand_tools.execute("manage_endpoint", add_args))
    if result.startswith("Error:") or result.startswith("Tool error"):
        raise ValueError(result.split(":", 1)[-1].strip() or result)
    return {
        "ok": True,
        "message": result,
        "kind": "endpoint",
        "entity_id": str(data.get("entity_id") or ""),
    }


def mutate(session_dir: str | Path, action: str, kind: str, data: dict) -> dict:
    session_dir = Path(session_dir)
    action = (action or "").lower()
    kind = (kind or "").lower()
    data = data or {}
    if action == "update":
        import social_store

        if kind in ("endpoint", "endpoints", "directory", "directories"):
            return set_endpoint_hot(session_dir, data)
        if kind in ("social", "group"):
            return social_store.update_object(session_dir, data)
        if kind in ("cookie", "cookies"):
            import cookie_store

            return cookie_store.update_cookie(session_dir, data)
        if kind in ("people", "person"):
            return update_person(session_dir, data)
        if kind == "user":
            return update_user(session_dir, data)
        if kind == "password":
            return update_password(session_dir, data)
        if kind == "hash":
            return update_hash(session_dir, data)
        if kind == "connection":
            return social_store.update_connection(session_dir, data)
        raise ValueError(f"Unknown update target: {kind}")
    if action == "add":
        import social_store

        if kind == "machine":
            return add_machine(session_dir, data)
        if kind == "domain":
            return add_domain(session_dir, data)
        if kind == "user":
            return add_user(session_dir, data)
        if kind == "credential":
            return add_credential(session_dir, data)
        if kind == "password":
            return add_password(session_dir, data)
        if kind == "hash":
            return add_hash(session_dir, data)
        if kind in ("people", "person"):
            return add_person(session_dir, data)
        if kind == "social":
            return social_store.add_object(session_dir, data)
        if kind == "group":
            return social_store.add_object(
                session_dir, {**data, "object_class": "group"}
            )
        if kind in ("cookie", "cookies"):
            import cookie_store

            return cookie_store.add_cookie(session_dir, data)
        if kind in ("connection", "connect"):
            return social_store.add_connection(session_dir, data)
        if kind in FILE_DIRS:
            return add_file(session_dir, kind, data)
        raise ValueError(f"Unknown add target: {kind}")
    if action == "connect":
        import social_store

        return social_store.add_connection(session_dir, data)
    if action == "delete":
        import social_store

        if kind == "machine":
            return delete_machine(session_dir, data)
        if kind == "domain":
            return delete_domain(session_dir, data)
        if kind in ("user", "credential", "password", "hash"):
            return _delete_credential_row(session_dir, data, kind)
        if kind in ("people", "person"):
            return delete_person(session_dir, data)
        if kind == "social":
            if data.get("all"):
                return social_store.delete_objects_by_class(
                    session_dir, str(data.get("object_class") or "")
                )
            return social_store.delete_object(
                session_dir,
                str(data.get("id") or data.get("social") or data.get("name") or ""),
            )
        if kind in ("cookie", "cookies"):
            import cookie_store

            return cookie_store.delete_cookie(session_dir, data)
        if kind in FILE_DIRS:
            return delete_file(session_dir, kind, data)
        raise ValueError(f"Unknown delete target: {kind}")
    raise ValueError(f"Unknown mutation action: {action}")
