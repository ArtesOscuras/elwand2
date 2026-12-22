"""``manage_object_connections`` tool implementation.

Manages explicit directed inventory connections (``from_ref -> to_ref`` with a
reason) relative to inventory objects. Connections live in ``social.dbs``.
Supported actions: list (connections involving one object), add (one link;
reason defaults to ``added by agent``) and delete (one exact ``sc-<n>`` id).
"""

from __future__ import annotations

from pathlib import Path

from .inventory_tool import (
    _clip,
    _domain_tree,
    _error,
    _find_machine,
    _load_passwords_full,
    _page,
    _page_header,
    _resolve_credential,
    _resolve_hash,
    _resolve_person,
    _resolve_social,
    _resolve_user,
    _session_dir,
    _social_mod,
    _try_import,
)
from .. import entity_ids

DEFAULT_REASON = "added by agent"


def _canonical_ref(session_dir, reference):
    raw = str(reference or "").strip()
    if not raw:
        return "", "an inventory Entity ID is required."
    canon = entity_ids.canonical(session_dir, raw)
    if canon:
        return canon, ""
    candidates: list[str] = []
    # Resolve legacy row-number aliases and human names through the same
    # inventory resolvers used by the inventory tool.  Only canonical hashes
    # are ever written to social.dbs.
    try:
        resolved = _resolve_person(raw)
        if len(resolved) == 1:
            candidates.append(
                entity_ids.ensure(
                    session_dir,
                    "person",
                    entity_ids.person_key(resolved[0].get("id")),
                    (
                        entity_ids.legacy_id(
                            "person",
                            " ".join(
                                x
                                for x in (
                                    resolved[0].get("first_name"),
                                    resolved[0].get("last_name"),
                                )
                                if x
                            ),
                        ),
                    ),
                )
            )
    except Exception:
        pass
    try:
        machine = _find_machine(raw)
        if machine is not None:
            ip = str(getattr(machine, "ip", "") or "")
            if ip:
                candidates.append(
                    entity_ids.ensure(
                        session_dir,
                        "machine",
                        entity_ids.machine_key(ip),
                        (entity_ids.legacy_id("machine", ip),),
                    )
                )
    except Exception:
        pass
    try:
        users = _resolve_user(raw)
        if len(users) == 1 and users[0].get("username"):
            username = str(users[0].get("username"))
            candidates.append(
                entity_ids.ensure(
                    session_dir,
                    "user",
                    entity_ids.user_key(username),
                    (entity_ids.legacy_id("user", username),),
                )
            )
    except Exception:
        pass
    try:
        creds = _resolve_credential(raw)
        if len(creds) == 1 and creds[0].get("id") is not None:
            candidates.append(
                entity_ids.ensure(
                    session_dir,
                    "credential",
                    entity_ids.credential_key(creds[0].get("id")),
                )
            )
    except Exception:
        pass
    try:
        hashes = _resolve_hash(raw)
        if len(hashes) == 1 and hashes[0].get("id") is not None:
            candidates.append(
                entity_ids.ensure(
                    session_dir,
                    "hash",
                    entity_ids.hash_key(hashes[0].get("id")),
                    (f"db-hash-{hashes[0].get('id')}",),
                )
            )
    except Exception:
        pass
    try:
        matches, err = _resolve_social(session_dir, raw, "")
        if not err and len(matches) == 1 and matches[0].get("id") is not None:
            candidates.append(
                entity_ids.ensure(
                    session_dir,
                    "social",
                    entity_ids.social_key(matches[0].get("id")),
                    (f"social-{matches[0].get('id')}",),
                )
            )
    except Exception:
        pass
    try:
        cookie_mod = _try_import("cookie_store")
        if cookie_mod is not None:
            cookie = cookie_mod.resolve_cookie(session_dir, raw)
            if cookie and cookie.get("id") is not None:
                candidates.append(
                    entity_ids.ensure(
                        session_dir,
                        "cookie",
                        entity_ids.cookie_key(cookie.get("id")),
                        (f"cookie-{cookie.get('id')}",),
                    )
                )
    except Exception:
        pass
    try:
        roots, _infos, subdomains = _domain_tree()
        low = raw.lower()
        if low in roots:
            candidates.append(
                entity_ids.ensure(
                    session_dir,
                    "domain",
                    entity_ids.domain_key(low),
                    (entity_ids.legacy_id("domain", low),),
                )
            )
        elif low in subdomains:
            row = subdomains[low]
            candidates.append(
                entity_ids.ensure(
                    session_dir,
                    "subdomain",
                    entity_ids.subdomain_key(low, row.get("root")),
                    (entity_ids.legacy_id("subdomain", low),),
                )
            )
    except Exception:
        pass
    unique = list(dict.fromkeys(candidates))
    if len(unique) == 1:
        return unique[0], ""
    if len(unique) > 1:
        return "", (
            f"Ambiguous inventory reference '{raw}'. Use the canonical "
            "Entity ID shown by inventory get/list."
        )
    return "", (
        f"Unknown inventory Entity ID: {raw}. Use the canonical Entity ID "
        "shown by inventory get/list."
    )


def _connection_line(row: dict) -> str:
    return (
        f"  sc-{row.get('id')}: {row.get('from_ref')} -> "
        f"{row.get('to_ref')} — "
        f"{_clip(row.get('reason') or 'Connected', 180)}"
    )


def _connection_rows(session_dir: Path):
    mod = _social_mod()
    if mod is None:
        return []
    try:
        rows = list(mod.list_connections(session_dir) or [])
    except Exception:
        return []
    rows.sort(key=lambda row: int(row.get("id") or 0))
    return rows


def _resolve_connection(session_dir: Path, target) -> tuple[dict | None, str]:
    raw = str(target or "").strip().lower()
    if not raw:
        return None, "target is required (connection id sc-<n>)."
    if raw in {"all", "*"}:
        return None, "Bulk operations are not allowed; use one exact sc-<n> id."
    numeric = raw
    if numeric.startswith("sc-"):
        numeric = numeric[3:]
    elif numeric.startswith("#"):
        numeric = numeric[1:]
    if not numeric.isdigit():
        return None, f"Connection not found: {target}"
    wanted = int(numeric)
    for row in _connection_rows(session_dir):
        if int(row.get("id") or 0) == wanted:
            return row, ""
    return None, f"Connection not found: {target}"


def _list_connections(args) -> str:
    session_dir = _session_dir()
    ref = str(
        args.get("object")
        or args.get("target")
        or args.get("entity")
        or args.get("ref")
        or ""
    ).strip()
    if not ref:
        return _error(
            "object is required for list (canonical Entity ID shown by "
            "inventory get)."
        )
    session_dir = _session_dir()
    canon, err = _canonical_ref(session_dir, ref)
    if err:
        return _error(err)
    low = canon.lower()
    rows = [
        row for row in _connection_rows(session_dir)
        if str(row.get("from_ref") or "").lower() == low
        or str(row.get("to_ref") or "").lower() == low
    ]
    page, total, offset, limit, has_more = _page(rows, args)
    lines = _page_header(
        f"connections for {ref}", total, offset, limit, has_more
    )
    for row in page:
        lines.append(_connection_line(row))
    if not total:
        lines.append("  (no connections)")
    lines.append(
        "  Add: fields={from:<Entity ID>, to:<Entity ID>, reason?:<text>}; "
        "delete one exact target=sc-<n>."
    )
    return "\n".join(lines)


def _add_connection(args) -> str:
    session_dir = _session_dir()
    mod = _social_mod()
    if mod is None:
        return _error("Connections inventory is not available in this runtime.")
    fields = args.get("fields")
    if not isinstance(fields, dict):
        fields = {
            key: args.get(key)
            for key in (
                "from", "to", "from_ref", "to_ref", "reason", "source",
            )
            if args.get(key) not in (None, "")
        }
    raw_from = str(
        fields.get("from")
        or fields.get("from_ref")
        or fields.get("fromRef")
        or ""
    ).strip()
    raw_to = str(
        fields.get("to")
        or fields.get("to_ref")
        or fields.get("toRef")
        or ""
    ).strip()
    if not raw_from or not raw_to:
        return _error(
            "fields.from and fields.to are required (canonical Entity IDs)."
        )
    from_ref, from_err = _canonical_ref(session_dir, raw_from)
    if from_err:
        return _error(from_err)
    to_ref, to_err = _canonical_ref(session_dir, raw_to)
    if to_err:
        return _error(to_err)
    if from_ref == to_ref:
        return _error("A connection needs two different objects.")
    reason = str(fields.get("reason") or "").strip() or DEFAULT_REASON
    try:
        result = mod.add_connection(
            session_dir,
            {
                "from": from_ref,
                "to": to_ref,
                "reason": reason,
                "source": str(fields.get("source") or "agent"),
            },
        )
    except Exception as exc:  # noqa: BLE001
        return _error(str(exc) or "Could not add connection.")
    cid = str(result.get("id") or "")
    if not cid:
        for row in _connection_rows(session_dir):
            if (
                str(row.get("from_ref") or "") == from_ref
                and str(row.get("to_ref") or "") == to_ref
                and str(row.get("reason") or "") == reason
            ):
                cid = f"sc-{row.get('id')}"
                break
    suffix = f" ({cid})" if cid else ""
    return f"Connection added{suffix}: {from_ref} -> {to_ref} — {reason}"


def _delete_connection(args) -> str:
    session_dir = _session_dir()
    mod = _social_mod()
    if mod is None:
        return _error("Connections inventory is not available in this runtime.")
    target = str(args.get("target") or "").strip()
    raw = target.lower()
    if not raw or raw in {"all", "*", "all:*", "*:*"} or raw.startswith("all "):
        return _error(
            "Bulk deletion is not allowed. List the object's connections and "
            "delete them one by one with their exact sc-<n> target."
        )
    row, err = _resolve_connection(session_dir, target)
    if err:
        return _error(err)
    try:
        mod.delete_connection(
            session_dir, {"connectionId": f"sc-{row.get('id')}"}
        )
    except Exception as exc:  # noqa: BLE001
        return _error(str(exc) or "Could not delete connection.")
    return f"Connection sc-{row.get('id')} deleted."


def run_manage_object_connections(args, ctx=None) -> str:
    if not isinstance(args, dict):
        return _error("Invalid arguments.")
    action = str(args.get("action") or "").strip().lower()
    if action not in {"list", "add", "delete"}:
        return _error("action must be one of: list, add, delete.")
    if action == "list":
        return _list_connections(args)
    if action == "add":
        return _add_connection(args)
    if action == "delete":
        return _delete_connection(args)
    return _error("Unsupported action.")
