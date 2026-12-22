"""Social-misc objects and their connections.

Elwand already stores machines, domains, users, people, credentials, hashes,
dictionaries and rules in their own databases. Social-misc covers the objects
that do not fit those tables (groups, social profiles, phone numbers, bank
accounts, companies and documents). Connections are stored separately so any
object, old or new, can be linked to any other with a human-readable reason.

Identifiers are the canonical entity ids used by the UI and the agent:
``db-machine-10.0.0.1``, ``db-person-xavier-valle``, ``social-7``...
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

SOCIAL_CLASSES = {
    "group",
    "social-profile",
    "phone",
    "bank-account",
    "company",
    "document",
    "property",
}

SOCIAL_LABELS = {
    "group": "Group",
    "social-profile": "Social profile",
    "phone": "Phone number",
    "bank-account": "Bank account",
    "company": "Company",
    "document": "Document",
    "property": "Property",
}


def _db(session_dir: Path) -> Path:
    return session_dir / "databases" / "social.dbs"


def _connect(session_dir: Path):
    path = _db(session_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(path), timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS social_objects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            object_class TEXT NOT NULL,
            object_type TEXT DEFAULT '',
            name TEXT NOT NULL,
            value TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            metadata TEXT DEFAULT '{}',
            source TEXT DEFAULT 'manual',
            created_at TEXT DEFAULT '',
            updated_at TEXT DEFAULT ''
        )
        """
    )
    try:
        columns = {
            str(row[1])
            for row in connection.execute(
                "PRAGMA table_info(social_objects)"
            ).fetchall()
        }
        if "metadata" not in columns:
            connection.execute(
                "ALTER TABLE social_objects ADD COLUMN metadata TEXT DEFAULT '{}'"
            )
    except sqlite3.Error:
        pass
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS connections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            from_ref TEXT NOT NULL,
            to_ref TEXT NOT NULL,
            reason TEXT DEFAULT '',
            source TEXT DEFAULT 'manual',
            created_at TEXT DEFAULT '',
            UNIQUE(from_ref, to_ref, reason)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS hidden_connections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            from_ref TEXT NOT NULL,
            to_ref TEXT NOT NULL,
            reason TEXT DEFAULT '',
            created_at TEXT DEFAULT '',
            UNIQUE(from_ref, to_ref, reason)
        )
        """
    )
    return connection


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


try:
    from elwand_source import SOURCE  # noqa: F401
except ImportError:
    pass

from src import entity_ids


def _canonical_ref(session_dir: Path, reference, *, required: bool = True) -> str:
    raw = str(reference or "").strip()
    if not raw:
        return ""
    canon = entity_ids.canonical(session_dir, raw)
    if canon:
        return canon
    if required:
        raise ValueError(
            f"Unknown inventory Entity ID: {raw}. Use the canonical Entity ID "
            "shown by inventory get/list."
        )
    return raw


def _resolve_object_id(session_dir: Path, reference) -> int:
    raw = str(reference or "").strip()
    if not raw:
        raise ValueError("Unknown social object")
    value = raw
    if value.startswith("social-"):
        value = value[len("social-") :]
    if value.isdigit():
        return int(value)
    canon = entity_ids.canonical(session_dir, raw)
    info = entity_ids.lookup(session_dir, canon or raw)
    if info and info.get("category") == "social":
        key = str(info.get("object_key") or "")
        if key.startswith("social:"):
            return int(key.split(":", 1)[1])
    raise ValueError(f"Unknown social object: {reference}")


def object_entity_id(session_dir: Path, row_id: int) -> str:
    number = int(row_id)
    return entity_ids.ensure(
        session_dir,
        "social",
        entity_ids.social_key(number),
        (f"social-{number}",),
    )


METADATA_FIELDS = (
    "url",
    "number",
    "iban",
    "holder",
    "bank",
    "swift",
    "address",
    "network",
    "registration",
    "company_name",
    "filename",
    "extension",
    "path",
    "address",
    "tenant",
    "owner",
)


def _metadata_from(data: dict) -> dict:
    metadata = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    metadata = {str(key): str(value) for key, value in metadata.items() if value not in (None, "")}
    for key in METADATA_FIELDS:
        value = data.get(key)
        if value not in (None, ""):
            metadata[key] = str(value)
    return metadata


def _load_metadata(row: dict) -> dict:
    raw = row.get("metadata")
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(str(raw or "{}"))
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def profile_handle(url: str) -> str:
    text = str(url or "").strip()
    if not text:
        return ""
    try:
        parts = urlsplit(text if "://" in text else f"https://{text}")
    except ValueError:
        return text
    segments = [item for item in (parts.path or "").split("/") if item]
    handle = segments[-1] if segments else (parts.hostname or text)
    return handle.lstrip("@") or text


def primary_value(object_class: str, object_type: str, metadata: dict, fallback: str = "") -> str:
    object_type = str(object_type or "").lower()
    if object_class == "social-profile":
        return str(metadata.get("url") or fallback).strip()
    if object_class == "phone":
        return str(metadata.get("number") or fallback).strip()
    if object_class == "bank-account":
        if object_type in ("crypto-wallet", "crypto", "wallet"):
            return str(metadata.get("address") or fallback).strip()
        return str(metadata.get("iban") or fallback).strip()
    if object_class == "company":
        return str(metadata.get("company_name") or fallback).strip()
    if object_class == "document":
        return str(metadata.get("filename") or fallback).strip()
    if object_class == "property":
        return str(metadata.get("address") or fallback).strip()
    return str(fallback).strip()


def node_label(row: dict) -> str:
    object_class = str(row.get("object_class") or "")
    object_type = str(row.get("object_type") or "")
    metadata = _load_metadata(row)
    fallback = str(row.get("value") or row.get("name") or "").strip()
    primary = primary_value(object_class, object_type, metadata, fallback)
    if object_class == "social-profile":
        handle = profile_handle(primary)
        if handle:
            return handle
    if object_class == "company":
        return str(metadata.get("company_name") or row.get("name") or primary).strip()
    if object_class == "document":
        return str(metadata.get("filename") or row.get("name") or primary).strip()
    if object_class == "property":
        label = str(object_type or "property").replace("-", " ").title()
        return f"{label} · {primary}" if primary else label
    return primary or str(row.get("name") or "").strip()


def _insert_connection(
    connection,
    from_ref: str,
    to_ref: str,
    reason: str,
) -> None:
    if not from_ref or not to_ref or from_ref == to_ref:
        return
    reason = reason.strip() or "add by user"
    pair = tuple(sorted((from_ref, to_ref)))
    connection.execute(
        "DELETE FROM hidden_connections "
        "WHERE from_ref = ? AND to_ref = ? AND reason = ?",
        (pair[0], pair[1], reason),
    )
    connection.execute(
        "INSERT OR IGNORE INTO connections "
        "(from_ref, to_ref, reason, source, created_at) VALUES (?, ?, ?, ?, ?)",
        (from_ref, to_ref, reason, "manual", _now()),
    )


def add_object(session_dir: Path, data: dict) -> dict:
    object_class = str(data.get("object_class") or data.get("class") or "").strip().lower()
    if object_class not in SOCIAL_CLASSES:
        raise ValueError(
            "Usage: add social <group|social-profile|phone|bank-account|company|document> "
            "<name> [subtype] [value]"
        )
    object_type = str(data.get("object_type") or data.get("type") or "").strip()
    metadata = _metadata_from(data)
    fallback = str(data.get("value") or data.get("name") or "").strip()
    primary = primary_value(object_class, object_type, metadata, fallback)
    derived = ""
    if object_class == "social-profile":
        derived = profile_handle(primary)
    elif object_class == "property":
        label = (object_type or "property").replace("-", " ").title()
        derived = f"{label} · {primary}" if primary else label
    elif object_class in ("company", "document", "phone", "bank-account"):
        derived = primary
    provided_name = str(data.get("name") or "").strip()
    # Preserve a human-readable name supplied by the agent/UI; derive one only
    # when the caller did not provide it.
    name = provided_name or derived
    if not name:
        raise ValueError("Social object identifier is required.")
    value = primary or str(data.get("value") or "").strip()
    notes = str(data.get("notes") or "").strip()
    source = str(data.get("source") or "manual").strip() or "manual"
    now = _now()
    with _connect(session_dir) as connection:
        cursor = connection.execute(
            "INSERT INTO social_objects "
            "(object_class, object_type, name, value, notes, metadata, source, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                object_class,
                object_type,
                name,
                value,
                notes,
                json.dumps(metadata, ensure_ascii=False),
                source,
                now,
                now,
            ),
        )
        object_id = int(cursor.lastrowid)
        object_ref = object_entity_id(session_dir, object_id)
        raw_connections = data.get("connections")
        if isinstance(raw_connections, list):
            for item in raw_connections:
                if not isinstance(item, dict):
                    continue
                to_ref = _canonical_ref(session_dir, item.get("id"), required=False)
                if not to_ref or to_ref == object_ref:
                    continue
                _insert_connection(
                    connection,
                    object_ref,
                    to_ref,
                    str(item.get("reason") or "add by user"),
                )
        connection.commit()
    return {
        "ok": True,
        "kind": "social",
        "id": object_ref,
        "object_class": object_class,
        "object_type": object_type,
        "name": name,
        "value": value,
        "message": f"Social object '{name}' added",
    }


def update_object(session_dir: Path, data: dict) -> dict:
    reference = str(
        data.get("id") or data.get("social") or data.get("social_id") or ""
    ).strip()
    object_id = _resolve_object_id(session_dir, reference)
    with _connect(session_dir) as connection:
        row = connection.execute(
            "SELECT * FROM social_objects WHERE id = ?", (object_id,)
        ).fetchone()
        if row is None:
            raise ValueError(f"Unknown social object: {reference}")
        existing = dict(row)
        object_class = str(existing.get("object_class") or "social")
        object_type = str(
            data.get("object_type")
            if data.get("object_type") is not None
            else existing.get("object_type") or ""
        ).strip()
        metadata = _metadata_from(data)
        if not metadata:
            metadata = _load_metadata(existing)
        fallback = str(
            data.get("value") or data.get("name") or existing.get("value") or ""
        ).strip()
        primary = primary_value(object_class, object_type, metadata, fallback)
        derived = ""
        if object_class == "social-profile":
            derived = profile_handle(primary)
        elif object_class == "property":
            label = (object_type or "property").replace("-", " ").title()
            derived = f"{label} · {primary}" if primary else label
        elif object_class in ("company", "document", "phone", "bank-account"):
            derived = primary
        provided_name = str(data.get("name") or "").strip()
        raw_metadata = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
        has_primary_input = bool(
            data.get("value")
            or any(data.get(key) not in (None, "") for key in METADATA_FIELDS)
            or any(raw_metadata.get(key) not in (None, "") for key in METADATA_FIELDS)
        )
        if provided_name:
            name = provided_name
        elif derived and (has_primary_input or not existing.get("name")):
            name = derived
        else:
            name = str(existing.get("name") or derived or "").strip()
        if not name:
            raise ValueError("Social object identifier is required.")
        value = primary or str(data.get("value") or existing.get("value") or "").strip()
        notes = str(
            data.get("notes")
            if data.get("notes") is not None
            else existing.get("notes") or ""
        ).strip()
        connection.execute(
            "UPDATE social_objects SET object_type = ?, name = ?, value = ?, "
            "notes = ?, metadata = ?, updated_at = ? WHERE id = ?",
            (
                object_type,
                name,
                value,
                notes,
                json.dumps(metadata, ensure_ascii=False),
                _now(),
                object_id,
            ),
        )
        connection.commit()
    apply_connection_changes(
        session_dir, object_entity_id(session_dir, object_id), data
    )
    return {
        "ok": True,
        "kind": "social",
        "id": object_entity_id(session_dir, object_id),
        "object_class": object_class,
        "object_type": object_type,
        "name": name,
        "value": value,
        "message": f"Social object '{name}' updated",
    }


def add_connection(session_dir: Path, data: dict) -> dict:
    from_ref = _canonical_ref(
        session_dir, data.get("from") or data.get("from_ref") or ""
    )
    to_ref = _canonical_ref(
        session_dir, data.get("to") or data.get("to_ref") or ""
    )
    reason = str(data.get("reason") or "").strip()
    source = str(data.get("source") or "manual").strip() or "manual"
    if not from_ref or not to_ref:
        raise ValueError("Usage: connect <from-id> <to-id> <reason>")
    if from_ref == to_ref:
        raise ValueError("A connection needs two different objects.")
    if not reason:
        raise ValueError("A connection reason is required.")
    with _connect(session_dir) as connection:
        _insert_connection(connection, from_ref, to_ref, reason)
        connection.commit()
        row = connection.execute(
            "SELECT id, source, created_at FROM connections "
            "WHERE from_ref = ? AND to_ref = ? AND reason = ? "
            "ORDER BY id LIMIT 1",
            (from_ref, to_ref, reason),
        ).fetchone()
    connection_id = f"sc-{row['id']}" if row else ""
    return {
        "ok": True,
        "kind": "connection",
        "id": connection_id,
        "connectionId": connection_id,
        "from_ref": from_ref,
        "to_ref": to_ref,
        "reason": reason,
        "source": (row["source"] if row else source) or source,
        "created_at": (row["created_at"] if row else ""),
        "message": f"Connected {from_ref} → {to_ref}",
    }


def list_objects(session_dir: Path) -> list[dict]:
    path = _db(session_dir)
    if not path.is_file():
        return []
    try:
        with _connect(session_dir) as connection:
            rows = connection.execute(
                "SELECT * FROM social_objects ORDER BY object_class, name"
            ).fetchall()
    except sqlite3.Error:
        return []
    items = []
    for row in rows:
        item = dict(row)
        item["metadata"] = _load_metadata(item)
        items.append(item)
    return items


def list_connections(session_dir: Path) -> list[dict]:
    path = _db(session_dir)
    if not path.is_file():
        return []
    try:
        with _connect(session_dir) as connection:
            rows = connection.execute(
                "SELECT * FROM connections ORDER BY id"
            ).fetchall()
    except sqlite3.Error:
        return []
    return [dict(row) for row in rows]


def list_hidden_connections(session_dir: Path) -> list[dict]:
    path = _db(session_dir)
    if not path.is_file():
        return []
    try:
        with _connect(session_dir) as connection:
            rows = connection.execute(
                "SELECT * FROM hidden_connections ORDER BY id"
            ).fetchall()
    except sqlite3.Error:
        return []
    return [dict(row) for row in rows]


def delete_connection(session_dir: Path, data: dict) -> dict:
    connection_id = str(data.get("connectionId") or data.get("id") or "").strip()
    from_ref = _canonical_ref(
        session_dir,
        data.get("from") or data.get("from_ref") or "",
        required=False,
    )
    to_ref = _canonical_ref(
        session_dir,
        data.get("to") or data.get("to_ref") or "",
        required=False,
    )
    reason = str(data.get("reason") or "").strip()
    with _connect(session_dir) as connection:
        if connection_id.startswith("sc-"):
            try:
                numeric_id = int(connection_id[3:])
            except ValueError as exc:
                raise ValueError(f"Unknown connection: {connection_id}") from exc
            cursor = connection.execute(
                "DELETE FROM connections WHERE id = ?", (numeric_id,)
            )
            connection.commit()
            if cursor.rowcount == 0:
                raise ValueError(f"Unknown connection: {connection_id}")
            return {"ok": True, "message": "Connection deleted"}
        if not from_ref or not to_ref or not reason:
            raise ValueError("Connection details are required.")
        pair = tuple(sorted((from_ref, to_ref)))
        connection.execute(
            "INSERT OR IGNORE INTO hidden_connections "
            "(from_ref, to_ref, reason, created_at) VALUES (?, ?, ?, ?)",
            (pair[0], pair[1], reason, _now()),
        )
        connection.commit()
    return {"ok": True, "message": "Connection deleted"}


def update_connection(session_dir: Path, data: dict) -> dict:
    connection_id = str(data.get("connectionId") or data.get("id") or "").strip()
    from_ref = _canonical_ref(
        session_dir,
        data.get("from") or data.get("from_ref") or "",
        required=False,
    )
    to_ref = _canonical_ref(
        session_dir,
        data.get("to") or data.get("to_ref") or "",
        required=False,
    )
    old_reason = str(data.get("old_reason") or data.get("oldReason") or "").strip()
    new_reason = str(data.get("reason") or "").strip()
    if not new_reason:
        raise ValueError("A connection reason is required.")
    with _connect(session_dir) as connection:
        if connection_id.startswith("sc-"):
            try:
                numeric_id = int(connection_id[3:])
            except ValueError as exc:
                raise ValueError(f"Unknown connection: {connection_id}") from exc
            cursor = connection.execute(
                "UPDATE connections SET reason = ? WHERE id = ?",
                (new_reason, numeric_id),
            )
            connection.commit()
            if cursor.rowcount == 0:
                raise ValueError(f"Unknown connection: {connection_id}")
            return {"ok": True, "message": "Connection updated"}
        if not from_ref or not to_ref:
            raise ValueError("Connection details are required.")
        pair = tuple(sorted((from_ref, to_ref)))
        if old_reason and old_reason != new_reason:
            connection.execute(
                "INSERT OR IGNORE INTO hidden_connections "
                "(from_ref, to_ref, reason, created_at) VALUES (?, ?, ?, ?)",
                (pair[0], pair[1], old_reason, _now()),
            )
        _insert_connection(connection, from_ref, to_ref, new_reason)
        connection.commit()
    return {"ok": True, "message": "Connection updated"}


def delete_connections_for_ref(session_dir: Path, ref: str) -> None:
    """Remove every explicit/hidden connection involving an inventory object."""
    if not ref:
        return
    ref = entity_ids.canonical(session_dir, ref) or ref
    with _connect(session_dir) as connection:
        connection.execute(
            "DELETE FROM connections WHERE from_ref = ? OR to_ref = ?",
            (ref, ref),
        )
        connection.execute(
            "DELETE FROM hidden_connections WHERE from_ref = ? OR to_ref = ?",
            (ref, ref),
        )
        connection.commit()


def move_connections(session_dir: Path, old_ref: str, new_ref: str) -> None:
    if not old_ref or not new_ref or old_ref == new_ref:
        return
    with _connect(session_dir) as connection:
        connection.execute(
            "UPDATE connections SET from_ref = ? WHERE from_ref = ?",
            (new_ref, old_ref),
        )
        connection.execute(
            "UPDATE connections SET to_ref = ? WHERE to_ref = ?",
            (new_ref, old_ref),
        )
        connection.execute(
            "UPDATE hidden_connections SET from_ref = ? WHERE from_ref = ?",
            (new_ref, old_ref),
        )
        connection.execute(
            "UPDATE hidden_connections SET to_ref = ? WHERE to_ref = ?",
            (new_ref, old_ref),
        )
        connection.commit()


def apply_connection_changes(session_dir: Path, from_ref: str, data: dict) -> None:
    if not from_ref:
        return
    from_ref = _canonical_ref(session_dir, from_ref)
    raw_new = data.get("connections")
    if isinstance(raw_new, list):
        for item in raw_new:
            if not isinstance(item, dict):
                continue
            raw_to = str(item.get("id") or "").strip()
            reason = str(item.get("reason") or "add by user").strip()
            if not raw_to or not reason:
                continue
            to_ref = _canonical_ref(session_dir, raw_to, required=False)
            if not to_ref or to_ref == from_ref:
                continue
            add_connection(
                session_dir,
                {"from": from_ref, "to": to_ref, "reason": reason},
            )
    raw_updates = data.get("connection_updates")
    if isinstance(raw_updates, list):
        for item in raw_updates:
            if not isinstance(item, dict):
                continue
            raw_to = str(item.get("id") or "").strip()
            reason = str(item.get("reason") or "").strip()
            old_reason = str(
                item.get("old_reason") or item.get("oldReason") or reason
            ).strip()
            connection_id = str(
                item.get("connectionId") or item.get("connection_id") or ""
            ).strip()
            if not raw_to or not reason:
                continue
            to_ref = _canonical_ref(session_dir, raw_to, required=False)
            if not to_ref:
                continue
            update_connection(
                session_dir,
                {
                    "from": from_ref,
                    "to": to_ref,
                    "old_reason": old_reason,
                    "reason": reason,
                    "connectionId": connection_id,
                },
            )
    raw_removals = data.get("connection_removals")
    if isinstance(raw_removals, list):
        for item in raw_removals:
            if not isinstance(item, dict):
                continue
            raw_to = str(item.get("id") or "").strip()
            reason = str(item.get("reason") or item.get("old_reason") or "").strip()
            connection_id = str(
                item.get("connectionId") or item.get("connection_id") or ""
            ).strip()
            if not raw_to and not connection_id:
                continue
            to_ref = (
                _canonical_ref(session_dir, raw_to, required=False)
                if raw_to
                else ""
            )
            delete_connection(
                session_dir,
                {
                    "from": from_ref,
                    "to": to_ref,
                    "reason": reason,
                    "connectionId": connection_id,
                },
            )


def delete_objects_by_class(session_dir: Path, object_class: str) -> dict:
    label = str(object_class or "").strip()
    if not label:
        raise ValueError("A social object class is required.")
    with _connect(session_dir) as connection:
        rows = connection.execute(
            "SELECT id FROM social_objects WHERE object_class = ?", (label,)
        ).fetchall()
        object_ids = [int(row["id"]) for row in rows]
        if not object_ids:
            return {
                "ok": True,
                "kind": "social",
                "message": f"No {label} objects deleted",
            }
        refs = [object_entity_id(session_dir, object_id) for object_id in object_ids]
        placeholders = ",".join("?" for _ in refs)
        connection.execute(
            "DELETE FROM social_objects WHERE object_class = ?", (label,)
        )
        connection.execute(
            f"DELETE FROM connections WHERE from_ref IN ({placeholders}) "
            f"OR to_ref IN ({placeholders})",
            (*refs, *refs),
        )
        connection.execute(
            f"DELETE FROM hidden_connections WHERE from_ref IN ({placeholders}) "
            f"OR to_ref IN ({placeholders})",
            (*refs, *refs),
        )
        connection.commit()
    for object_id in object_ids:
        entity_ids.forget(
            session_dir, "social", entity_ids.social_key(object_id)
        )
    return {
        "ok": True,
        "kind": "social",
        "message": f"Deleted {len(object_ids)} {label} objects",
    }


def delete_object(session_dir: Path, reference: str) -> dict:
    object_id = _resolve_object_id(session_dir, reference)
    object_ref = object_entity_id(session_dir, object_id)
    with _connect(session_dir) as connection:
        cursor = connection.execute(
            "DELETE FROM social_objects WHERE id = ?", (object_id,)
        )
        connection.execute(
            "DELETE FROM connections WHERE from_ref = ? OR to_ref = ?",
            (object_ref, object_ref),
        )
        connection.execute(
            "DELETE FROM hidden_connections WHERE from_ref = ? OR to_ref = ?",
            (object_ref, object_ref),
        )
        connection.commit()
        if cursor.rowcount == 0:
            raise ValueError(f"Unknown social object: {reference}")
    entity_ids.forget(session_dir, "social", entity_ids.social_key(object_id))
    return {"ok": True, "message": f"Social object {object_ref} deleted"}
