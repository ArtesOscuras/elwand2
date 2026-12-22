"""Opaque persistent entity identifiers for Elwand inventory objects.

Every registered object receives a random 128-bit identifier (MD5 hex of 16
random bytes).  The identifier is generated once when the object is first
registered, checked for global uniqueness inside the session, persisted in a
central registry, and never derived from mutable display fields.

This module is intentionally standard-library only so every store, graph
builder and vendored tool can import it.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import sqlite3
import threading
from datetime import datetime
from pathlib import Path

_LOCK = threading.RLock()
_REGISTRY_NAME = "entity_ids.db"
_MIGRATION_VERSION = "1"

_ALIAS_ROWS_CACHE: dict[str, tuple[float, set[str]]] = {}


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _registry_path(session_dir: str | Path) -> Path:
    return Path(session_dir) / "databases" / _REGISTRY_NAME


def _connect(session_dir: str | Path) -> sqlite3.Connection:
    path = _registry_path(session_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(path), timeout=20)
    connection.row_factory = sqlite3.Row
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS entities (
            entity_id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            object_key TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT '',
            UNIQUE(category, object_key)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS aliases (
            alias TEXT NOT NULL,
            category TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            PRIMARY KEY(alias, category)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL DEFAULT ''
        )
        """
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_entities_entity_id ON entities(entity_id)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_aliases_entity_id ON aliases(entity_id)"
    )
    return connection


def _new_entity_id(connection: sqlite3.Connection) -> str:
    while True:
        candidate = hashlib.md5(secrets.token_bytes(16)).hexdigest()
        row = connection.execute(
            "SELECT 1 FROM entities WHERE entity_id = ?", (candidate,)
        ).fetchone()
        if row is None:
            return candidate


def _normalize_key(category: str, object_key: str) -> str:
    return f"{str(category or '').strip().lower()}:{str(object_key or '').strip()}"


def ensure(
    session_dir: str | Path,
    category: str,
    object_key: str,
    legacy_aliases: tuple[str, ...] | list[str] = (),
) -> str:
    """Return the persistent random ID for an object, creating it once.

    ``category`` + ``object_key`` identify the durable row/object.  The entity
    ID is never regenerated for an existing object.  Legacy aliases are stored
    only for resolving old references and are never used for new writes.
    """
    category = str(category or "").strip().lower()
    object_key = str(object_key or "").strip()
    if not category or not object_key:
        raise ValueError("category and object_key are required")
    aliases_norm = sorted(
        {
            str(alias or "").strip().lower()
            for alias in (legacy_aliases or ())
            if str(alias or "").strip()
        }
    )
    with _LOCK:
        connection = _connect(session_dir)
        try:
            row = connection.execute(
                "SELECT entity_id FROM entities WHERE category = ? AND object_key = ?",
                (category, object_key),
            ).fetchone()
            if row is not None:
                entity_id = str(row["entity_id"])
                missing_alias = False
                for alias_norm in aliases_norm:
                    existing_alias = connection.execute(
                        "SELECT 1 FROM aliases WHERE alias = ? AND category = ?",
                        (alias_norm, category),
                    ).fetchone()
                    if existing_alias is None:
                        missing_alias = True
                        break
                if not missing_alias:
                    connection.close()
                    return entity_id
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT entity_id FROM entities WHERE category = ? AND object_key = ?",
                (category, object_key),
            ).fetchone()
            if row is not None:
                entity_id = str(row["entity_id"])
            else:
                entity_id = _new_entity_id(connection)
                connection.execute(
                    "INSERT INTO entities (entity_id, category, object_key, created_at) "
                    "VALUES (?, ?, ?, ?)",
                    (entity_id, category, object_key, _now()),
                )
            for alias_norm in aliases_norm:
                connection.execute(
                    "INSERT OR IGNORE INTO aliases (alias, category, entity_id) "
                    "VALUES (?, ?, ?)",
                    (alias_norm, category, entity_id),
                )
            connection.commit()
            return entity_id
        except Exception:
            connection.rollback()
            raise
        finally:
            try:
                connection.close()
            except Exception:
                pass


def get(session_dir: str | Path, category: str, object_key: str) -> str | None:
    path = _registry_path(session_dir)
    if not path.is_file():
        return None
    try:
        with _connect(session_dir) as connection:
            row = connection.execute(
                "SELECT entity_id FROM entities WHERE category = ? AND object_key = ?",
                (str(category or "").strip().lower(), str(object_key or "").strip()),
            ).fetchone()
            return str(row["entity_id"]) if row is not None else None
    except sqlite3.Error:
        return None


def lookup(session_dir: str | Path, entity_id: str) -> dict | None:
    entity_id = str(entity_id or "").strip().lower()
    if not entity_id:
        return None
    path = _registry_path(session_dir)
    if not path.is_file():
        return None
    try:
        with _connect(session_dir) as connection:
            row = connection.execute(
                "SELECT entity_id, category, object_key, created_at "
                "FROM entities WHERE entity_id = ?",
                (entity_id,),
            ).fetchone()
            return dict(row) if row is not None else None
    except sqlite3.Error:
        return None


def exists(session_dir: str | Path, entity_id: str) -> bool:
    entity_id = str(entity_id or "").strip().lower()
    if not entity_id:
        return False
    path = _registry_path(session_dir)
    if not path.is_file():
        return False
    try:
        with _connect(session_dir) as connection:
            row = connection.execute(
                "SELECT 1 FROM entities WHERE entity_id = ?", (entity_id,)
            ).fetchone()
            return row is not None
    except sqlite3.Error:
        return False


def resolve_alias(
    session_dir: str | Path,
    alias: str,
    category: str | None = None,
) -> str | None:
    """Resolve a legacy alias to its canonical entity ID, when unambiguous."""
    alias_norm = str(alias or "").strip().lower()
    if not alias_norm:
        return None
    path = _registry_path(session_dir)
    if not path.is_file():
        return None
    try:
        with _connect(session_dir) as connection:
            if category:
                row = connection.execute(
                    "SELECT entity_id FROM aliases WHERE alias = ? AND category = ?",
                    (alias_norm, str(category).strip().lower()),
                ).fetchone()
                if row is not None:
                    return str(row["entity_id"])
            rows = connection.execute(
                "SELECT DISTINCT entity_id FROM aliases WHERE alias = ?",
                (alias_norm,),
            ).fetchall()
            ids = {str(row["entity_id"]) for row in rows}
            if len(ids) == 1:
                return next(iter(ids))
            return None
    except sqlite3.Error:
        return None


def resolve_alias_any(session_dir: str | Path, alias: str) -> list[str]:
    alias_norm = str(alias or "").strip().lower()
    if not alias_norm:
        return []
    path = _registry_path(session_dir)
    if not path.is_file():
        return []
    try:
        with _connect(session_dir) as connection:
            rows = connection.execute(
                "SELECT DISTINCT entity_id FROM aliases WHERE alias = ?",
                (alias_norm,),
            ).fetchall()
            return sorted({str(row["entity_id"]) for row in rows})
    except sqlite3.Error:
        return []


def canonical(session_dir: str | Path, ref: str, category: str | None = None) -> str | None:
    """Return a canonical entity ID if ``ref`` is a valid entity or alias."""
    value = str(ref or "").strip()
    if not value:
        return None
    low = value.lower()
    if exists(session_dir, low):
        return low
    return resolve_alias(session_dir, value, category)


def forget(session_dir: str | Path, category: str, object_key: str) -> None:
    """Remove an object's ID mapping after deletion so re-adding gets a new ID."""
    category = str(category or "").strip().lower()
    object_key = str(object_key or "").strip()
    if not category or not object_key:
        return
    with _LOCK:
        connection = _connect(session_dir)
        try:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT entity_id FROM entities WHERE category = ? AND object_key = ?",
                (category, object_key),
            ).fetchone()
            if row is not None:
                entity_id = str(row["entity_id"])
                dependent_rows = connection.execute(
                    "SELECT category, object_key FROM entities "
                    "WHERE (category = 'service' AND object_key LIKE ?) "
                    "OR (category = 'directory' AND object_key LIKE ?)",
                    (f"service:{entity_id}:%", f"directory:{entity_id}:%"),
                ).fetchall()
                dependents = [
                    (str(dep["category"]), str(dep["object_key"]))
                    for dep in dependent_rows
                ]
                connection.execute(
                    "DELETE FROM entities WHERE category = ? AND object_key = ?",
                    (category, object_key),
                )
                connection.execute(
                    "DELETE FROM aliases WHERE entity_id = ?", (entity_id,)
                )
            else:
                dependents = []
            connection.commit()
            if row is not None:
                try:
                    social_path = Path(session_dir) / "databases" / "social.dbs"
                    if social_path.is_file():
                        with sqlite3.connect(str(social_path), timeout=20) as social_conn:
                            tables = {
                                str(r[0])
                                for r in social_conn.execute(
                                    "SELECT name FROM sqlite_master WHERE type='table'"
                                ).fetchall()
                            }
                            for table in ("connections", "hidden_connections"):
                                if table in tables:
                                    social_conn.execute(
                                        f'DELETE FROM "{table}" '
                                        "WHERE from_ref = ? OR to_ref = ?",
                                        (entity_id, entity_id),
                                    )
                            social_conn.commit()
                except sqlite3.Error:
                    pass
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()
    for dep_category, dep_key in dependents:
        forget(session_dir, dep_category, dep_key)


def forget_domain_tree(session_dir: str | Path, domain: str) -> None:
    """Forget a root domain plus all of its subdomains and derived objects."""
    root = str(domain or "").strip().lower().rstrip(".")
    if not root:
        return
    keys: list[tuple[str, str]] = []
    path = _registry_path(session_dir)
    if path.is_file():
        try:
            with _connect(session_dir) as connection:
                domain_row = connection.execute(
                    "SELECT category, object_key FROM entities "
                    "WHERE category = 'domain' AND object_key = ?",
                    (domain_key(root),),
                ).fetchone()
                if domain_row is not None:
                    keys.append(
                        (str(domain_row["category"]), str(domain_row["object_key"]))
                    )
                rows = connection.execute(
                    "SELECT category, object_key FROM entities "
                    "WHERE category = 'subdomain'"
                ).fetchall()
                for row in rows:
                    key = str(row["object_key"] or "")
                    value = key.split(":", 1)[1] if ":" in key else key
                    if (
                        value == f"self:{root}"
                        or value == root
                        or value.endswith("." + root)
                    ):
                        keys.append((str(row["category"]), key))
        except sqlite3.Error:
            pass
    for category, key in dict.fromkeys(keys):
        forget(session_dir, category, key)


def rebind(
    session_dir: str | Path,
    category: str,
    object_key: str,
    entity_id: str,
) -> str:
    """Attach an existing canonical entity ID to a new/existing object key."""
    category = str(category or "").strip().lower()
    object_key = str(object_key or "").strip()
    entity_id = str(entity_id or "").strip().lower()
    if not category or not object_key or not entity_id:
        raise ValueError("category, object_key and entity_id are required")
    with _LOCK:
        connection = _connect(session_dir)
        try:
            connection.execute("BEGIN IMMEDIATE")
            existing = connection.execute(
                "SELECT entity_id FROM entities WHERE entity_id = ?", (entity_id,)
            ).fetchone()
            if existing is None:
                raise ValueError(f"Unknown entity ID: {entity_id}")
            conflict = connection.execute(
                "SELECT entity_id FROM entities WHERE category = ? AND object_key = ?",
                (category, object_key),
            ).fetchone()
            if conflict is not None and str(conflict["entity_id"]) != entity_id:
                connection.execute(
                    "DELETE FROM entities WHERE entity_id = ?",
                    (str(conflict["entity_id"]),),
                )
                connection.execute(
                    "DELETE FROM aliases WHERE entity_id = ?",
                    (str(conflict["entity_id"]),),
                )
            connection.execute(
                "UPDATE entities SET category = ?, object_key = ? WHERE entity_id = ?",
                (category, object_key, entity_id),
            )
            connection.commit()
            return entity_id
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()


def rename_key(
    session_dir: str | Path,
    category: str,
    old_key: str,
    new_key: str,
) -> str:
    """Preserve an object's entity ID when its durable key changes (rename)."""
    category = str(category or "").strip().lower()
    old_key = str(old_key or "").strip()
    new_key = str(new_key or "").strip()
    if not category or not new_key:
        raise ValueError("category and key are required")
    with _LOCK:
        connection = _connect(session_dir)
        try:
            connection.execute("BEGIN IMMEDIATE")
            existing_new = connection.execute(
                "SELECT entity_id FROM entities WHERE category = ? AND object_key = ?",
                (category, new_key),
            ).fetchone()
            existing_old = connection.execute(
                "SELECT entity_id FROM entities WHERE category = ? AND object_key = ?",
                (category, old_key),
            ).fetchone()
            if existing_new is not None:
                connection.commit()
                return str(existing_new["entity_id"])
            if existing_old is not None:
                rowid = connection.execute(
                    "SELECT rowid FROM entities WHERE category = ? AND object_key = ?",
                    (category, old_key),
                ).fetchone()
                entity_id = str(existing_old["entity_id"])
                connection.execute(
                    "UPDATE entities SET object_key = ? WHERE rowid = ?",
                    (new_key, rowid["rowid"]),
                )
                connection.commit()
                return entity_id
            entity_id = _new_entity_id(connection)
            connection.execute(
                "INSERT INTO entities (entity_id, category, object_key, created_at) "
                "VALUES (?, ?, ?, ?)",
                (entity_id, category, new_key, _now()),
            )
            connection.commit()
            return entity_id
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()


# ─── object key conventions ────────────────────────────────────────────────

def _norm(value) -> str:
    return str(value or "").strip().lower()


def machine_key(ip) -> str:
    return f"machine:{_norm(ip).strip('.')}"


def domain_key(domain) -> str:
    return f"domain:{_norm(domain).rstrip('.')}"


def subdomain_key(fqdn, root=None) -> str:
    name = _norm(fqdn).rstrip(".")
    if not name or name == "[self]" or name == _norm(root).rstrip("."):
        return f"subdomain:self:{_norm(root).rstrip('.')}"
    return f"subdomain:{name}"


def user_key(username) -> str:
    return f"user:{_norm(username)}"


def credential_key(row_id) -> str:
    return f"credential:{int(row_id)}"


def password_key(row_id) -> str:
    return f"password:{int(row_id)}"


def hash_key(row_id) -> str:
    return f"hash:{int(row_id)}"


def person_key(row_id) -> str:
    return f"person:{int(row_id)}"


def social_key(row_id) -> str:
    return f"social:{int(row_id)}"


def cookie_key(row_id) -> str:
    return f"cookie:{int(row_id)}"


def user_group_key(name) -> str:
    return f"usergroup:{_norm(name)}"


def service_key(parent_entity_id, port, proto) -> str:
    try:
        port_value = int(port)
    except (TypeError, ValueError):
        port_value = 0
    return f"service:{parent_entity_id}:{port_value}:{_norm(proto)}"


def directory_key(host_entity_id, path, port, scheme) -> str:
    try:
        port_value = int(port)
    except (TypeError, ValueError):
        port_value = 0
    return (
        f"directory:{host_entity_id}:{port_value}:{_norm(scheme)}:"
        f"{str(path or '/').strip().lower() or '/'}"
    )


def endpoint_key(target, scheme, path) -> str:
    return (
        f"endpoint:{_norm(target)}:{_norm(scheme)}:"
        f"{str(path or '/').strip().lower() or '/'}"
    )


def file_key(kind, path) -> str:
    return f"file:{_norm(kind)}:{str(path or '').strip()}"


# ─── legacy compatibility / migration ──────────────────────────────────────

def legacy_slug(text) -> str:
    return re.sub(r"[^a-zA-Z0-9_.-]+", "-", str(text or "").strip()).strip("-")[:60] or "x"


def legacy_id(kind: str, name) -> str:
    return f"db-{kind}-{legacy_slug(name)}"


def _migration_done(session_dir: Path) -> bool:
    path = _registry_path(session_dir)
    if not path.is_file():
        return False
    try:
        with _connect(session_dir) as connection:
            row = connection.execute(
                "SELECT value FROM meta WHERE key = 'migration_version'"
            ).fetchone()
            return bool(row and str(row["value"]) == _MIGRATION_VERSION)
    except sqlite3.Error:
        return False


def _mark_migration_done(session_dir: Path) -> None:
    with _LOCK:
        connection = _connect(session_dir)
        try:
            connection.execute(
                "INSERT OR REPLACE INTO meta (key, value) VALUES ('migration_version', ?)",
                (_MIGRATION_VERSION,),
            )
            connection.commit()
        finally:
            connection.close()


def _table_names(connection: sqlite3.Connection) -> set[str]:
    try:
        return {
            str(row[0])
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
    except sqlite3.Error:
        return set()


def _read_rows(path: Path, table: str, order: str = "rowid") -> list[dict]:
    if not path.is_file():
        return []
    try:
        connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        connection.row_factory = sqlite3.Row
        if table not in _table_names(connection):
            connection.close()
            return []
        rows = connection.execute(
            f'SELECT rowid AS _rowid, * FROM "{table}" ORDER BY {order}'
        ).fetchall()
        result = [dict(row) for row in rows]
        connection.close()
        return result
    except sqlite3.Error:
        return []


def _rewrite_connections(
    session_dir: Path,
    resolve_ref,
) -> None:
    import sqlite3 as _sqlite3

    social_path = session_dir / "databases" / "social.dbs"
    if not social_path.is_file():
        return
    try:
        connection = _sqlite3.connect(str(social_path), timeout=20)
        connection.row_factory = _sqlite3.Row
        tables = _table_names(connection)
        for table in ("connections", "hidden_connections"):
            if table not in tables:
                continue
            rows = connection.execute(
                f'SELECT * FROM "{table}" ORDER BY id'
            ).fetchall()
            rewritten = []
            changed = False
            for row in rows:
                item = dict(row)
                from_ref = str(item.get("from_ref") or "")
                to_ref = str(item.get("to_ref") or "")
                new_from = resolve_ref(from_ref)
                new_to = resolve_ref(to_ref)
                if new_from and new_from != from_ref:
                    item["from_ref"] = new_from
                    changed = True
                if new_to and new_to != to_ref:
                    item["to_ref"] = new_to
                    changed = True
                rewritten.append(item)
            if not changed:
                continue
            if table == "connections":
                columns = [
                    "id", "from_ref", "to_ref", "reason", "source", "created_at"
                ]
            else:
                columns = ["id", "from_ref", "to_ref", "reason", "created_at"]
            connection.execute(f'DELETE FROM "{table}"')
            for item in rewritten:
                values = [item.get(col) for col in columns]
                placeholders = ", ".join("?" for _ in columns)
                cols_sql = ", ".join(f'"{col}"' for col in columns)
                try:
                    connection.execute(
                        f'INSERT OR IGNORE INTO "{table}" ({cols_sql}) VALUES ({placeholders})',
                        values,
                    )
                except _sqlite3.Error:
                    continue
            connection.commit()
        connection.close()
    except _sqlite3.Error:
        return


def rewrite_legacy_references(session_dir: str | Path) -> None:
    """Rewrite persisted references that still use legacy aliases."""
    session_dir = Path(session_dir)
    if not session_dir.is_dir():
        return
    if not _registry_path(session_dir).is_file():
        return

    def resolve_ref(ref: str) -> str | None:
        value = str(ref or "").strip()
        if not value:
            return None
        low = value.lower()
        if exists(session_dir, low):
            return low
        return resolve_alias(session_dir, value)

    try:
        _rewrite_connections(session_dir, resolve_ref)
        _rewrite_session_meta(session_dir, resolve_ref)
    except Exception:
        pass


def _rewrite_session_meta(session_dir: Path, resolve_ref) -> None:
    meta_path = session_dir / "meta.json"
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if isinstance(meta, dict):
                origin = str(meta.get("graph_origin") or "").strip()
                if origin:
                    resolved = resolve_ref(origin)
                    if resolved and resolved != origin:
                        meta["graph_origin"] = resolved
                        tmp = meta_path.with_suffix(".json.tmp")
                        tmp.write_text(
                            json.dumps(meta, indent=2, ensure_ascii=False),
                            encoding="utf-8",
                        )
                        os.replace(tmp, meta_path)
        except (OSError, ValueError):
            pass
    tombstones_path = session_dir / "tombstones.json"
    if tombstones_path.is_file():
        try:
            payload = json.loads(tombstones_path.read_text(encoding="utf-8"))
            raw = payload.get("ids") if isinstance(payload, dict) else None
            if isinstance(raw, list):
                changed = False
                result = []
                for value in raw:
                    ref = str(value or "").strip()
                    if not ref:
                        continue
                    resolved = resolve_ref(ref) or ref
                    if resolved != ref:
                        changed = True
                    if resolved not in result:
                        result.append(resolved)
                if changed:
                    tmp = tombstones_path.with_suffix(".json.tmp")
                    tmp.write_text(
                        json.dumps({"ids": sorted(result)}, indent=2),
                        encoding="utf-8",
                    )
                    os.replace(tmp, tombstones_path)
        except (OSError, ValueError):
            pass


def migrate_session(session_dir: str | Path) -> None:
    """Backfill IDs/aliases and rewrite legacy references once per session."""
    session_dir = Path(session_dir)
    databases = session_dir / "databases"
    credentials = session_dir / "credentials"
    if not session_dir.is_dir():
        return
    if _migration_done(session_dir):
        return
    with _LOCK:
        if _migration_done(session_dir):
            return
        numeric: dict[str, dict[int, str]] = {}
        def remember(category: str, row_id, entity_id: str) -> None:
            try:
                number = int(row_id)
            except (TypeError, ValueError):
                return
            numeric.setdefault(category, {})[number] = entity_id

        # Machines
        for row in _read_rows(databases / "machines.dbs", "machines", "id"):
            ip = str(row.get("ip") or "").strip()
            if not ip:
                continue
            eid = ensure(
                session_dir,
                "machine",
                machine_key(ip),
                [legacy_id("machine", ip)],
            )
            remember("machine", row.get("id"), eid)

        # Domains and subdomains
        if databases.is_dir():
            for db_path in sorted(databases.glob("dom_*.dbs")):
                for row in _read_rows(db_path, "domain_info", "rowid"):
                    domain = str(row.get("domain") or "").strip()
                    if not domain:
                        continue
                    ensure(
                        session_dir,
                        "domain",
                        domain_key(domain),
                        [legacy_id("domain", domain)],
                    )
                for row in _read_rows(db_path, "subdomains", "rowid"):
                    sub = str(row.get("subdomain") or "").strip()
                    if not sub:
                        continue
                    ensure(
                        session_dir,
                        "subdomain",
                        subdomain_key(sub),
                        [legacy_id("subdomain", sub)],
                    )

        # Credentials / users / passwords / hashes
        cred_db = credentials / "credentials.dbs"
        for row in _read_rows(cred_db, "users", "id"):
            username = str(row.get("username") or "").strip()
            if not username:
                continue
            eid = ensure(
                session_dir,
                "user",
                user_key(username),
                [legacy_id("user", username)],
            )
            remember("user", row.get("id"), eid)
        for row in _read_rows(cred_db, "credentials", "id"):
            row_id = row.get("id")
            if row_id is None:
                continue
            username = str(row.get("username") or "").strip()
            aliases = [legacy_id("credential", username)] if username else []
            eid = ensure(
                session_dir,
                "credential",
                credential_key(row_id),
                aliases,
            )
            remember("credential", row_id, eid)
        for row in _read_rows(cred_db, "passwords", "rowid"):
            row_id = row.get("rowid") if row.get("rowid") is not None else row.get("_rowid")
            password = str(row.get("password") or "").strip()
            if row_id is None or not password:
                continue
            eid = ensure(
                session_dir,
                "password",
                password_key(row_id),
                [legacy_id("password", password)],
            )
            remember("password", row_id, eid)
        for row in _read_rows(cred_db, "hashes", "id"):
            row_id = row.get("id")
            if row_id is None:
                continue
            eid = ensure(
                session_dir,
                "hash",
                hash_key(row_id),
                [f"db-hash-{row_id}"],
            )
            remember("hash", row_id, eid)

        # People
        for row in _read_rows(databases / "people.dbs", "people", "id"):
            row_id = row.get("id")
            if row_id is None:
                continue
            first = str(row.get("first_name") or "").strip()
            last = str(row.get("last_name") or "").strip()
            full_name = f"{first} {last}".strip()
            username = str(row.get("username") or "").strip()
            aliases = []
            if full_name:
                aliases.append(legacy_id("person", full_name))
                aliases.append(legacy_id("person", full_name.lower()))
            if username:
                aliases.append(legacy_id("person", username))
            eid = ensure(
                session_dir,
                "person",
                person_key(row_id),
                aliases,
            )
            remember("person", row_id, eid)

        # Social objects / cookies
        for row in _read_rows(databases / "social.dbs", "social_objects", "id"):
            row_id = row.get("id")
            if row_id is None:
                continue
            eid = ensure(
                session_dir,
                "social",
                social_key(row_id),
                [f"social-{row_id}"],
            )
            remember("social", row_id, eid)
        for row in _read_rows(databases / "cookies.dbs", "cookies", "id"):
            row_id = row.get("id")
            if row_id is None:
                continue
            eid = ensure(
                session_dir,
                "cookie",
                cookie_key(row_id),
                [f"cookie-{row_id}"],
            )
            remember("cookie", row_id, eid)

        # Legacy #<row-id> references: prefer person > machine > user >
        # credential > password > hash > cookie > social when ambiguous.
        numeric_priority = (
            "person",
            "machine",
            "user",
            "credential",
            "password",
            "hash",
            "cookie",
            "social",
        )

        def resolve_ref(ref: str) -> str | None:
            value = str(ref or "").strip()
            if not value:
                return None
            low = value.lower()
            if exists(session_dir, low):
                return low
            alias = resolve_alias(session_dir, value)
            if alias:
                return alias
            if value.startswith("#") and value[1:].isdigit():
                number = int(value[1:])
                candidates = [
                    (category, numeric.get(category, {}).get(number))
                    for category in numeric_priority
                ]
                existing = [
                    (category, eid)
                    for category, eid in candidates
                    if eid
                ]
                if len(existing) == 1:
                    return existing[0][1]
                if existing:
                    return existing[0][1]
            return None

        _rewrite_connections(session_dir, resolve_ref)
        _rewrite_session_meta(session_dir, resolve_ref)
        _mark_migration_done(session_dir)
