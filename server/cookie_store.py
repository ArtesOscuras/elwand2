"""Persistent cookie inventory for Elwand sessions.

Cookies are first-class inventory objects stored in
``<session>/databases/cookies.dbs``. They carry optional inventory metadata
(domain, subdomain, user, type, notes) and explicit connections handled by
``social.dbs``. Every cookie has two independent activation flags:

* ``active_webfetch`` — injected into automatic ``webfetch`` calls.
* ``active_browser`` — synchronised into the persistent Chromium profile.

The store is deliberately self-contained and defensive so it can be imported
from both the UI server and the vendored Elwand tool runtime.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit


try:
    from elwand_source import SOURCE  # noqa: F401
except ImportError:
    pass

from src import entity_ids


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _connect(session_dir: Path):
    path = Path(session_dir) / "databases" / "cookies.dbs"
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(path), timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS cookies (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            value TEXT NOT NULL DEFAULT '',
            domain TEXT NOT NULL DEFAULT '',
            subdomain TEXT NOT NULL DEFAULT '',
            host_only INTEGER NOT NULL DEFAULT 0,
            path TEXT NOT NULL DEFAULT '/',
            secure INTEGER NOT NULL DEFAULT 0,
            http_only INTEGER NOT NULL DEFAULT 0,
            same_site TEXT NOT NULL DEFAULT '',
            expires REAL NOT NULL DEFAULT 0,
            user TEXT NOT NULL DEFAULT '',
            type TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            active_webfetch INTEGER NOT NULL DEFAULT 0,
            active_browser INTEGER NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'manual',
            created_at TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT '',
            last_used_at TEXT NOT NULL DEFAULT ''
        )
        """
    )
    return connection


def cookie_entity_id(session_dir: str | Path, row_id) -> str:
    number = int(row_id)
    return entity_ids.ensure(
        Path(session_dir),
        "cookie",
        entity_ids.cookie_key(number),
        (f"cookie-{number}",),
    )


def _as_bool(value) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value or "").strip().lower()
    return text in {"1", "true", "yes", "on", "active"}


def normalize_host(value) -> str:
    """Normalise a URL, host or domain into a lowercase hostname."""
    text = str(value or "").strip().lower()
    if not text:
        return ""
    try:
        if "://" in text:
            host = urlsplit(text).hostname or ""
        elif "/" in text or "?" in text:
            host = urlsplit("http://" + text).hostname or ""
        else:
            host = text
    except ValueError:
        host = text
    return host.strip().strip(".").lstrip(".").lower()


def parse_expires(value) -> float:
    """Return a Unix timestamp; 0 means session cookie / no expiry."""
    if value in (None, ""):
        return 0.0
    if isinstance(value, (int, float)):
        number = float(value)
        return number if number > 0 else 0.0
    text = str(value).strip()
    if not text or text.lower() in {"session", "none", "-", "—"}:
        return 0.0
    try:
        number = float(text)
        return number if number > 0 else 0.0
    except ValueError:
        pass
    try:
        candidate = text.replace("Z", "+00:00")
        parsed = datetime.fromisoformat(candidate)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return float(parsed.timestamp())
    except ValueError:
        return 0.0


def format_expires(value) -> str:
    try:
        number = float(value or 0)
    except (TypeError, ValueError):
        number = 0.0
    if number <= 0:
        return "session"
    try:
        return datetime.fromtimestamp(number, tz=timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        )
    except (OverflowError, OSError, ValueError):
        return str(int(number))


def _normalize_same_site(value) -> str:
    text = str(value or "").strip().lower()
    return {"strict": "Strict", "lax": "Lax", "none": "None"}.get(text, "")


def infer_type(name: str) -> str:
    low = str(name or "").lower()
    if any(token in low for token in ("csrf", "xsrf")):
        return "csrf"
    if any(token in low for token in ("sess", "sid", "auth", "token", "jwt")):
        return "session"
    if any(token in low for token in ("pref", "theme", "lang", "consent", "cookie")):
        return "preference"
    if any(token in low for token in ("_ga", "_gid", "_fbp", "track", "analytics")):
        return "tracking"
    return ""


def _derive_scope(data: dict) -> tuple[str, str, int]:
    """Return (domain, subdomain, host_only) from loose cookie fields."""
    url = str(data.get("url") or "").strip()
    url_host = ""
    if url:
        url_host = normalize_host(url)
    explicit_domain = normalize_host(data.get("domain"))
    raw_subdomain = str(data.get("subdomain") or "").strip()
    subdomain = normalize_host(raw_subdomain)
    if subdomain and "." not in subdomain and explicit_domain:
        subdomain = f"{subdomain}.{explicit_domain}"
    domain = explicit_domain or normalize_host(data.get("host")) or ""
    if not domain and subdomain:
        domain = subdomain
    if not domain and url_host:
        domain = url_host
    if not domain:
        return "", "", 0
    if subdomain == domain:
        subdomain = ""
    if "host_only" in data and data.get("host_only") is not None:
        host_only = _as_bool(data.get("host_only"))
    elif subdomain:
        host_only = True
    elif not explicit_domain and url_host:
        host_only = True
    elif not explicit_domain and domain:
        host_only = True
    else:
        host_only = False
    if host_only and not subdomain:
        subdomain = domain
    return domain, subdomain, 1 if host_only else 0


def _row_to_dict(row, session_dir) -> dict:
    item = dict(row)
    item["entity_id"] = cookie_entity_id(session_dir, item["id"])
    for key in ("host_only", "secure", "http_only", "active_webfetch", "active_browser"):
        item[key] = bool(item.get(key))
    expires = item.get("expires") or 0
    try:
        item["expires"] = float(expires)
    except (TypeError, ValueError):
        item["expires"] = 0.0
    return item


def _key_clause(name: str, domain: str, subdomain: str, path: str, host_only: bool):
    return (
        "name = ? AND domain = ? AND subdomain = ? AND path = ? AND host_only = ?",
        (name, domain, subdomain, path, 1 if host_only else 0),
    )


def _find_row(connection, name: str, domain: str, subdomain: str,
              path: str, host_only: bool):
    clause, params = _key_clause(name, domain, subdomain, path, host_only)
    row = connection.execute(
        f"SELECT * FROM cookies WHERE {clause} ORDER BY id LIMIT 1", params
    ).fetchone()
    if row is not None:
        return row
    # Be tolerant with legacy/manual rows that did not distinguish host_only.
    return connection.execute(
        "SELECT * FROM cookies WHERE name = ? AND domain = ? AND path = ? "
        "AND (subdomain = ? OR subdomain = '') ORDER BY id LIMIT 1",
        (name, domain, path or "/", subdomain or ""),
    ).fetchone()


def _get_cookie_by_id(connection, session_dir, cookie_id: int):
    row = connection.execute(
        "SELECT * FROM cookies WHERE id = ?", (int(cookie_id),)
    ).fetchone()
    return _row_to_dict(row, session_dir) if row is not None else None


def _apply_connections(session_dir: Path, ref: str, data: dict) -> None:
    try:
        try:
            from . import social_store
        except ImportError:
            import social_store
        social_store.apply_connection_changes(session_dir, ref, data)
    except Exception:
        pass


def add_cookie(session_dir: str | Path, data: dict) -> dict:
    session_dir = Path(session_dir)
    name = str(data.get("name") or data.get("cookie_name") or "").strip()
    if not name:
        raise ValueError("Cookie name is required.")
    domain, subdomain, host_only = _derive_scope(data)
    if not domain:
        raise ValueError("Cookie domain, subdomain or url is required.")
    value = str(data.get("value") if data.get("value") is not None else "")
    path = str(data.get("path") or "/").strip() or "/"
    if not path.startswith("/"):
        path = "/" + path
    secure = 1 if _as_bool(data.get("secure")) else 0
    http_only = 1 if _as_bool(data.get("http_only", data.get("httpOnly"))) else 0
    same_site = _normalize_same_site(data.get("same_site", data.get("sameSite")))
    expires = parse_expires(data.get("expires", data.get("expires_at")))
    user = str(data.get("user") or "").strip()
    cookie_type = str(data.get("type") or data.get("cookie_type") or "").strip()
    if not cookie_type:
        cookie_type = infer_type(name)
    notes = str(data.get("notes") or "").strip()
    source = str(data.get("source") or "manual").strip() or "manual"
    active_webfetch = 1 if _as_bool(data.get("active_webfetch")) else 0
    active_browser = 1 if _as_bool(data.get("active_browser")) else 0
    now = _now()
    with _connect(session_dir) as connection:
        existing = _find_row(
            connection, name, domain, subdomain, path, bool(host_only)
        )
        if existing is not None:
            existing_id = int(existing["id"])
            existing_dict = _row_to_dict(existing, session_dir)
            if "active_webfetch" not in data:
                active_webfetch = 1 if existing_dict.get("active_webfetch") else 0
            if "active_browser" not in data:
                active_browser = 1 if existing_dict.get("active_browser") else 0
            if data.get("user") in (None, ""):
                user = str(existing_dict.get("user") or "")
            if data.get("type") in (None, ""):
                cookie_type = str(existing_dict.get("type") or "")
            if data.get("notes") in (None, ""):
                notes = str(existing_dict.get("notes") or "")
            connection.execute(
                "UPDATE cookies SET value = ?, domain = ?, subdomain = ?, "
                "host_only = ?, path = ?, secure = ?, http_only = ?, "
                "same_site = ?, expires = ?, user = ?, type = ?, notes = ?, "
                "active_webfetch = ?, active_browser = ?, updated_at = ? "
                "WHERE id = ?",
                (
                    value, domain, subdomain, host_only, path, secure,
                    http_only, same_site, expires, user, cookie_type, notes,
                    active_webfetch, active_browser, now, existing_id,
                ),
            )
            cookie_id = existing_id
            created = False
        else:
            cursor = connection.execute(
                "INSERT INTO cookies "
                "(name, value, domain, subdomain, host_only, path, secure, "
                "http_only, same_site, expires, user, type, notes, "
                "active_webfetch, active_browser, source, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    name, value, domain, subdomain, host_only, path, secure,
                    http_only, same_site, expires, user, cookie_type, notes,
                    active_webfetch, active_browser, source, now, now,
                ),
            )
            cookie_id = int(cursor.lastrowid)
            created = True
        connection.commit()
    ref = cookie_entity_id(session_dir, cookie_id)
    _apply_connections(session_dir, ref, data)
    cookie = get_cookie(session_dir, ref) or {}
    if active_browser:
        push_cookie_to_browser(cookie, launch=False)
    elif not created:
        remove_cookie_from_browser(cookie, launch=False)
    return {
        "ok": True,
        "kind": "cookie",
        "id": ref,
        "entity_id": ref,
        "created": created,
        "cookie": cookie,
        "message": (
            f"Cookie {ref} {'added' if created else 'updated'}: {name}"
            f" ({domain}{path})"
        ),
    }


def update_cookie(session_dir: str | Path, data: dict) -> dict:
    session_dir = Path(session_dir)
    reference = str(
        data.get("id") or data.get("cookie") or data.get("target") or ""
    ).strip()
    cookie = get_cookie(session_dir, reference)
    if cookie is None:
        raise ValueError(f"Cookie not found: {reference}")
    merged = dict(cookie)
    for field in (
        "name", "value", "domain", "subdomain", "path", "secure",
        "http_only", "same_site", "expires", "user", "type", "notes", "source",
    ):
        if field in data:
            merged[field] = data[field]
    if "httpOnly" in data:
        merged["http_only"] = data["httpOnly"]
    if "sameSite" in data:
        merged["same_site"] = data["sameSite"]
    if "url" in data and "domain" not in data and "subdomain" not in data:
        host = normalize_host(data.get("url"))
        if host:
            merged["domain"] = host
            merged["host_only"] = True
            merged["subdomain"] = host if not data.get("subdomain") else data["subdomain"]
    domain, subdomain, host_only = _derive_scope({**merged, "host_only": merged.get("host_only")})
    if not domain:
        raise ValueError("Cookie domain, subdomain or url is required.")
    name = str(merged.get("name") or "").strip()
    if not name:
        raise ValueError("Cookie name is required.")
    path = str(merged.get("path") or "/").strip() or "/"
    if not path.startswith("/"):
        path = "/" + path
    value = str(merged.get("value") if merged.get("value") is not None else "")
    secure = 1 if _as_bool(merged.get("secure")) else 0
    http_only = 1 if _as_bool(merged.get("http_only")) else 0
    same_site = _normalize_same_site(merged.get("same_site"))
    expires = parse_expires(merged.get("expires"))
    user = str(merged.get("user") or "").strip()
    cookie_type = str(merged.get("type") or "").strip()
    notes = str(merged.get("notes") or "").strip()
    old_browser = bool(cookie.get("active_browser"))
    new_browser = (
        _as_bool(data.get("active_browser"))
        if "active_browser" in data
        else old_browser
    )
    new_webfetch = (
        _as_bool(data.get("active_webfetch"))
        if "active_webfetch" in data
        else bool(cookie.get("active_webfetch"))
    )
    now = _now()
    with _connect(session_dir) as connection:
        connection.execute(
            "UPDATE cookies SET name = ?, value = ?, domain = ?, subdomain = ?, "
            "host_only = ?, path = ?, secure = ?, http_only = ?, same_site = ?, "
            "expires = ?, user = ?, type = ?, notes = ?, active_webfetch = ?, "
            "active_browser = ?, updated_at = ? WHERE id = ?",
            (
                name, value, domain, subdomain, host_only, path, secure,
                http_only, same_site, expires, user, cookie_type, notes,
                1 if new_webfetch else 0, 1 if new_browser else 0, now,
                int(cookie["id"]),
            ),
        )
        connection.commit()
    ref = cookie_entity_id(session_dir, cookie["id"])
    _apply_connections(session_dir, ref, data)
    updated = get_cookie(session_dir, ref) or {}
    identity_changed = any(
        cookie.get(key) != updated.get(key)
        for key in ("name", "domain", "subdomain", "host_only", "path")
    )
    if old_browser or new_browser:
        if old_browser and (not new_browser or identity_changed):
            remove_cookie_from_browser(cookie, launch=False)
        if new_browser:
            push_cookie_to_browser(updated, launch=False)
    return {
        "ok": True,
        "kind": "cookie",
        "id": ref,
        "entity_id": ref,
        "cookie": updated,
        "message": f"Cookie {ref} updated: {name}",
    }


def delete_cookie(session_dir: str | Path, data) -> dict:
    session_dir = Path(session_dir)
    reference = data if isinstance(data, (str, int)) else (
        data.get("id") or data.get("cookie") or data.get("target")
        or data.get("name") or ""
    )
    cookie = get_cookie(session_dir, str(reference))
    if cookie is None:
        raise ValueError(f"Cookie not found: {reference}")
    with _connect(session_dir) as connection:
        connection.execute("DELETE FROM cookies WHERE id = ?", (int(cookie["id"]),))
        connection.commit()
    ref = cookie_entity_id(session_dir, cookie["id"])
    try:
        try:
            from . import social_store
        except ImportError:
            import social_store
        social_store.delete_connections_for_ref(session_dir, ref)
    except Exception:
        pass
    entity_ids.forget(
        session_dir, "cookie", entity_ids.cookie_key(cookie["id"])
    )
    remove_cookie_from_browser(cookie, launch=False)
    return {
        "ok": True,
        "kind": "cookie",
        "id": ref,
        "message": f"Cookie {ref} ({cookie.get('name')}) deleted",
    }


def list_cookies(session_dir: str | Path) -> list[dict]:
    session_dir = Path(session_dir)
    path = session_dir / "databases" / "cookies.dbs"
    if not path.is_file():
        return []
    try:
        with _connect(session_dir) as connection:
            rows = connection.execute(
                "SELECT * FROM cookies ORDER BY domain, name, path, id"
            ).fetchall()
    except sqlite3.Error:
        return []
    return [_row_to_dict(row, session_dir) for row in rows]


def resolve_cookie(session_dir: str | Path, reference) -> dict | None:
    ref = str(reference or "").strip()
    if not ref:
        return None
    session_dir = Path(session_dir)
    items = list_cookies(session_dir)
    canon = entity_ids.canonical(session_dir, ref)
    if canon:
        for item in items:
            if str(item.get("entity_id") or "") == canon:
                return item
    numeric = ref
    if numeric.lower().startswith("cookie-"):
        numeric = numeric[len("cookie-"):]
    elif numeric.startswith("#"):
        numeric = numeric[1:]
    if numeric.isdigit():
        wanted = int(numeric)
        for item in items:
            if int(item["id"]) == wanted:
                return item
    low = ref.lower()
    matches = [
        item for item in items
        if str(item.get("name") or "").lower() == low
        or str(item.get("entity_id") or "").lower() == low
    ]
    if len(matches) == 1:
        return matches[0]
    return None


def get_cookie(session_dir: str | Path, reference) -> dict | None:
    cookie = resolve_cookie(session_dir, reference)
    if cookie is None:
        return None
    session_dir = Path(session_dir)
    try:
        with _connect(session_dir) as connection:
            row = connection.execute(
                "SELECT * FROM cookies WHERE id = ?", (int(cookie["id"]),)
            ).fetchone()
        return _row_to_dict(row, session_dir) if row is not None else cookie
    except sqlite3.Error:
        return cookie


def _cookie_matches_host(cookie: dict, host: str) -> bool:
    host = normalize_host(host)
    if not host:
        return False
    domain = normalize_host(cookie.get("domain"))
    if not domain:
        return False
    subdomain = normalize_host(cookie.get("subdomain"))
    if subdomain:
        return host == subdomain
    if cookie.get("host_only"):
        return host == domain
    return host == domain or host.endswith("." + domain)


def _cookie_matches_path(cookie: dict, path: str) -> bool:
    cpath = str(cookie.get("path") or "/")
    path = str(path or "/")
    if path == cpath:
        return True
    if not path.startswith(cpath):
        return False
    return cpath.endswith("/") or path[len(cpath):len(cpath) + 1] == "/"


def _is_expired(cookie: dict, now: float | None = None) -> bool:
    try:
        expires = float(cookie.get("expires") or 0)
    except (TypeError, ValueError):
        expires = 0.0
    if expires <= 0:
        return False
    current = now if now is not None else datetime.now().timestamp()
    return expires <= current


def query_cookies(session_dir: str | Path, url: str | None = None,
                  host: str | None = None, channel: str | None = None,
                  include_inactive: bool = True,
                  include_expired: bool = False) -> list[dict]:
    items = list_cookies(session_dir)
    target_host = normalize_host(host or url or "")
    path = "/"
    scheme = ""
    if url:
        try:
            parts = urlsplit(url if "://" in url else "http://" + url)
            target_host = (parts.hostname or target_host).lower()
            scheme = (parts.scheme or "").lower()
            path = parts.path or "/"
        except ValueError:
            pass
    out = []
    for cookie in items:
        if target_host and not _cookie_matches_host(cookie, target_host):
            continue
        if target_host and not _cookie_matches_path(cookie, path):
            continue
        if cookie.get("secure") and scheme and scheme != "https":
            continue
        if not include_expired and _is_expired(cookie):
            continue
        if channel == "webfetch" and not cookie.get("active_webfetch"):
            if not include_inactive:
                continue
        if channel == "browser" and not cookie.get("active_browser"):
            if not include_inactive:
                continue
        out.append(cookie)
    out.sort(key=lambda item: (-len(str(item.get("path") or "/")), item.get("name") or ""))
    return out


def host_cookies(session_dir: str | Path, url_or_host: str) -> list[dict]:
    """All cookie objects whose host scope matches the URL/host (any state/path)."""
    host = normalize_host(url_or_host)
    if not host:
        return []
    return query_cookies(
        session_dir, host=host, include_inactive=True, include_expired=True
    )


def active_webfetch_cookies(session_dir: str | Path, url: str) -> list[dict]:
    return query_cookies(
        session_dir, url=url, channel="webfetch", include_inactive=False,
        include_expired=False,
    )


def cookie_header(cookies: list[dict]) -> str:
    return "; ".join(
        f"{item.get('name')}={item.get('value', '')}" for item in cookies
    )


def set_active(session_dir: str | Path, reference, channel: str,
               active: bool) -> dict:
    session_dir = Path(session_dir)
    cookie = get_cookie(session_dir, reference)
    if cookie is None:
        raise ValueError(f"Cookie not found: {reference}")
    channel = str(channel or "").strip().lower()
    if channel not in {"webfetch", "browser"}:
        raise ValueError("channel must be webfetch or browser.")
    column = "active_webfetch" if channel == "webfetch" else "active_browser"
    with _connect(session_dir) as connection:
        connection.execute(
            f"UPDATE cookies SET {column} = ?, updated_at = ? WHERE id = ?",
            (1 if active else 0, _now(), int(cookie["id"])),
        )
        connection.commit()
    updated = get_cookie(session_dir, cookie_entity_id(session_dir, cookie["id"])) or cookie
    browser_note = ""
    if channel == "browser":
        if active:
            browser_note = push_cookie_to_browser(updated, launch=False)
        else:
            browser_note = remove_cookie_from_browser(updated, launch=False)
    return {
        "ok": True,
        "kind": "cookie",
        "id": cookie_entity_id(session_dir, cookie["id"]),
        "cookie": updated,
        "channel": channel,
        "active": bool(active),
        "browser_note": browser_note,
        "message": (
            f"Cookie {cookie_entity_id(session_dir, cookie['id'])} ({cookie.get('name')}) "
            f"{'activated' if active else 'deactivated'} for {channel}"
        ),
    }


def mark_used(session_dir: str | Path, cookie_ids) -> None:
    ids = [int(value) for value in cookie_ids if str(value).isdigit()]
    if not ids:
        return
    try:
        with _connect(session_dir) as connection:
            placeholders = ",".join("?" for _ in ids)
            connection.execute(
                f"UPDATE cookies SET last_used_at = ? WHERE id IN ({placeholders})",
                (_now(), *ids),
            )
            connection.commit()
    except sqlite3.Error:
        pass


# ─── webfetch / browser synchronisation ─────────────────────────────────────

def upsert_network_cookie(session_dir: str | Path, data: dict,
                          channel: str) -> dict:
    """Store a cookie observed/used by webfetch or browser.

    Existing inventory metadata (user/type/notes/connections) is preserved.
    """
    session_dir = Path(session_dir)
    name = str(data.get("name") or "").strip()
    if not name:
        raise ValueError("Cookie name is required.")
    domain, subdomain, host_only = _derive_scope(data)
    if not domain:
        raise ValueError("Cookie domain or url is required.")
    path = str(data.get("path") or "/").strip() or "/"
    if not path.startswith("/"):
        path = "/" + path
    source = str(data.get("source") or ("webfetch" if channel == "webfetch" else "browser"))
    now = _now()
    with _connect(session_dir) as connection:
        existing = _find_row(
            connection, name, domain, subdomain, path, bool(host_only)
        )
        if existing is not None:
            existing_id = int(existing["id"])
            existing_dict = _row_to_dict(existing, session_dir)
            # Preserve manual metadata unless the caller explicitly provided it.
            user = (
                str(data.get("user")).strip()
                if data.get("user") not in (None, "")
                else str(existing_dict.get("user") or "")
            )
            cookie_type = (
                str(data.get("type")).strip()
                if data.get("type") not in (None, "")
                else str(existing_dict.get("type") or "") or infer_type(name)
            )
            notes = (
                str(data.get("notes")).strip()
                if data.get("notes") not in (None, "")
                else str(existing_dict.get("notes") or "")
            )
            active_wf = 1 if (channel == "webfetch" or existing_dict.get("active_webfetch")) else 0
            active_br = 1 if (channel == "browser" or existing_dict.get("active_browser")) else 0
            new_value = str(data.get("value") if data.get("value") is not None else "")
            new_secure = 1 if _as_bool(data.get("secure")) else 0
            new_http_only = 1 if _as_bool(data.get("http_only", data.get("httpOnly"))) else 0
            new_same_site = _normalize_same_site(data.get("same_site", data.get("sameSite")))
            new_expires = parse_expires(data.get("expires", data.get("expires_at")))
            old_expires = existing_dict.get("expires") or 0
            try:
                expires_changed = abs(float(old_expires) - float(new_expires)) > 0.5
            except (TypeError, ValueError):
                expires_changed = True
            changed = (
                str(existing_dict.get("value") if existing_dict.get("value") is not None else "") != new_value
                or bool(existing_dict.get("secure")) != bool(new_secure)
                or bool(existing_dict.get("http_only")) != bool(new_http_only)
                or str(existing_dict.get("same_site") or "") != new_same_site
                or expires_changed
                or bool(existing_dict.get("active_webfetch")) != bool(active_wf)
                or bool(existing_dict.get("active_browser")) != bool(active_br)
                or str(existing_dict.get("user") or "") != user
                or str(existing_dict.get("type") or "") != cookie_type
                or str(existing_dict.get("notes") or "") != notes
            )
            if not changed:
                return {
                    "id": cookie_entity_id(session_dir, existing_id),
                    "created": False,
                    "updated": False,
                    "changed": False,
                    "name": name,
                    "domain": domain,
                    "path": path,
                }
            connection.execute(
                "UPDATE cookies SET value = ?, domain = ?, subdomain = ?, "
                "host_only = ?, path = ?, secure = ?, http_only = ?, "
                "same_site = ?, expires = ?, user = ?, type = ?, notes = ?, "
                "active_webfetch = ?, active_browser = ?, source = ?, "
                "updated_at = ?, last_used_at = ? WHERE id = ?",
                (
                    new_value,
                    domain, subdomain, host_only, path,
                    new_secure, new_http_only, new_same_site, new_expires,
                    user, cookie_type, notes, active_wf, active_br,
                    str(existing_dict.get("source") or source) if channel == "webfetch" and existing_dict.get("source") else source,
                    now, now, existing_id,
                ),
            )
            cookie_id = existing_id
            created = False
        else:
            cursor = connection.execute(
                "INSERT INTO cookies "
                "(name, value, domain, subdomain, host_only, path, secure, "
                "http_only, same_site, expires, user, type, notes, "
                "active_webfetch, active_browser, source, created_at, updated_at, "
                "last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    name,
                    str(data.get("value") if data.get("value") is not None else ""),
                    domain, subdomain, host_only, path,
                    1 if _as_bool(data.get("secure")) else 0,
                    1 if _as_bool(data.get("http_only", data.get("httpOnly"))) else 0,
                    _normalize_same_site(data.get("same_site", data.get("sameSite"))),
                    parse_expires(data.get("expires", data.get("expires_at"))),
                    str(data.get("user") or "").strip(),
                    str(data.get("type") or "").strip() or infer_type(name),
                    str(data.get("notes") or "").strip(),
                    1 if channel == "webfetch" else 0,
                    1 if channel == "browser" else 0,
                    source, now, now, now,
                ),
            )
            cookie_id = int(cursor.lastrowid)
            created = True
        connection.commit()
    return {
        "id": cookie_entity_id(session_dir, cookie_id),
        "created": created,
        "updated": not created,
        "changed": True,
        "name": name,
        "domain": domain,
        "path": path,
    }


def delete_network_cookie(session_dir: str | Path, name: str, domain: str,
                          path: str, host_only: bool = False) -> str | None:
    session_dir = Path(session_dir)
    with _connect(session_dir) as connection:
        row = _find_row(
            connection, name, normalize_host(domain), "", path or "/", host_only
        )
        if row is None:
            row = _find_row(
                connection, name, normalize_host(domain),
                normalize_host(domain) if host_only else "",
                path or "/", host_only,
            )
        if row is None:
            return None
        cookie_id = int(row["id"])
        connection.execute("DELETE FROM cookies WHERE id = ?", (cookie_id,))
        connection.commit()
    ref = cookie_entity_id(session_dir, cookie_id)
    try:
        try:
            from . import social_store
        except ImportError:
            import social_store
        social_store.delete_connections_for_ref(session_dir, ref)
    except Exception:
        pass
    return ref


def _browser_engine(launch: bool = False):
    try:
        from src.tools.browser import get_engine
        engine = get_engine()
        alive = bool(getattr(engine, "_alive", lambda: False)())
        if not alive and not launch:
            return None
        if not alive and launch:
            engine._ensure()
        return engine
    except Exception:
        return None


def browser_cookie_params(cookie: dict) -> dict:
    """Build CDP Network.setCookie parameters from an inventory cookie."""
    host = normalize_host(cookie.get("subdomain") or cookie.get("domain"))
    domain = normalize_host(cookie.get("domain"))
    path = str(cookie.get("path") or "/") or "/"
    params = {
        "name": str(cookie.get("name") or ""),
        "value": str(cookie.get("value") if cookie.get("value") is not None else ""),
        "path": path,
        "secure": bool(cookie.get("secure")),
        "httpOnly": bool(cookie.get("http_only")),
    }
    if cookie.get("subdomain") or cookie.get("host_only"):
        params["url"] = f"https://{host}{path}"
    else:
        params["domain"] = "." + domain if domain else ""
    same_site = _normalize_same_site(cookie.get("same_site"))
    if same_site:
        params["sameSite"] = same_site
    expires = parse_expires(cookie.get("expires"))
    if expires > 0:
        params["expires"] = expires
    return params


def _browser_delete_cookie(engine, cookie: dict) -> None:
    name = str(cookie.get("name") or "")
    if not name:
        return
    path = str(cookie.get("path") or "/") or "/"
    domain = normalize_host(cookie.get("domain"))
    subdomain = normalize_host(cookie.get("subdomain"))
    targets = []
    if subdomain:
        targets.append({"name": name, "path": path, "domain": subdomain})
        if not cookie.get("host_only") and domain and domain != subdomain:
            targets.append({"name": name, "path": path, "domain": "." + domain})
    elif cookie.get("host_only"):
        targets.append({"name": name, "path": path, "domain": domain})
    elif domain:
        targets.append({"name": name, "path": path, "domain": "." + domain})
        targets.append({"name": name, "path": path, "domain": domain})
    for params in targets:
        try:
            engine._call("Network.deleteCookies", params)
        except Exception:
            pass


def push_cookie_to_browser(cookie: dict, launch: bool = False) -> str:
    engine = _browser_engine(launch=launch)
    if engine is None:
        return "browser not running; cookie will be applied on next browser launch"
    params = browser_cookie_params(cookie)
    try:
        res = engine._call("Network.setCookie", params)
        if res and res.get("success") is False:
            return "browser rejected cookie"
        return "browser cookie set"
    except Exception as exc:  # noqa: BLE001
        return f"browser cookie error: {exc}"


def remove_cookie_from_browser(cookie: dict, launch: bool = False) -> str:
    engine = _browser_engine(launch=launch)
    if engine is None:
        return "browser not running; cookie will be removed on next browser launch"
    try:
        _browser_delete_cookie(engine, cookie)
        return "browser cookie removed"
    except Exception as exc:  # noqa: BLE001
        return f"browser cookie error: {exc}"


def sync_inventory_to_browser(session_dir: str | Path, url: str, engine) -> dict:
    """Apply active_browser inventory state to Chromium for a URL before nav."""
    session_dir = Path(session_dir)
    host = normalize_host(url)
    if not host or engine is None:
        return {"set": [], "removed": []}
    all_matches = query_cookies(
        session_dir, url=url, include_inactive=True, include_expired=True
    )
    set_names = []
    removed_names = []
    for cookie in all_matches:
        active = bool(cookie.get("active_browser")) and not _is_expired(cookie)
        if active:
            try:
                res = engine._call("Network.setCookie", browser_cookie_params(cookie))
                if not (res and res.get("success") is False):
                    set_names.append(cookie.get("name") or "")
            except Exception:
                pass
        else:
            try:
                _browser_delete_cookie(engine, cookie)
                removed_names.append(cookie.get("name") or "")
            except Exception:
                pass
    return {"set": set_names, "removed": removed_names}


def _cdp_cookie_to_record(raw: dict, host: str) -> dict:
    raw_domain = str(raw.get("domain") or "").lower()
    domain_cookie = raw_domain.startswith(".")
    domain = raw_domain.lstrip(".").strip(".") or normalize_host(host)
    if domain_cookie:
        subdomain = ""
        host_only = False
    else:
        subdomain = domain
        host_only = True
    expires = raw.get("expires")
    try:
        expires_num = float(expires or 0)
    except (TypeError, ValueError):
        expires_num = 0.0
    if expires_num < 0:
        expires_num = 0.0
    return {
        "name": str(raw.get("name") or ""),
        "value": str(raw.get("value") if raw.get("value") is not None else ""),
        "domain": domain,
        "subdomain": subdomain,
        "host_only": host_only,
        "path": str(raw.get("path") or "/"),
        "secure": bool(raw.get("secure")),
        "http_only": bool(raw.get("httpOnly")),
        "same_site": _normalize_same_site(raw.get("sameSite")),
        "expires": expires_num,
        "source": "browser",
    }


def _cdp_cookie_matches_host(raw: dict, host: str) -> bool:
    domain = str(raw.get("domain") or "").lower().lstrip(".").strip(".")
    host = normalize_host(host)
    if not domain or not host:
        return False
    return host == domain or host.endswith("." + domain)


def import_browser_cookies(session_dir: str | Path, url_or_host: str | None = None,
                           engine=None, all_cookies: bool = False) -> dict:
    """Copy browser profile cookies for the host (or all) into inventory."""
    session_dir = Path(session_dir)
    engine = engine or _browser_engine(launch=False)
    if engine is None:
        return {"created": [], "updated": [], "total": 0}
    host = normalize_host(url_or_host or "")
    try:
        raws = engine._all_cookies()
    except Exception:
        raws = []
    created = []
    updated = []
    for raw in raws:
        if not raw.get("name"):
            continue
        if not all_cookies:
            if not host or not _cdp_cookie_matches_host(raw, host):
                continue
        record = _cdp_cookie_to_record(raw, host)
        if not record["domain"]:
            continue
        result = upsert_network_cookie(session_dir, record, "browser")
        if result.get("created"):
            created.append(result["id"])
        elif result.get("changed"):
            updated.append(result["id"])
    return {"created": created, "updated": updated, "total": len(created) + len(updated)}


def deactivate_browser_cookies(session_dir: str | Path, domain: str | None = None,
                               all_cookies: bool = False) -> list[str]:
    """Mark inventory cookies as inactive for browser; returns entity ids."""
    session_dir = Path(session_dir)
    host = normalize_host(domain or "")
    changed = []
    for cookie in list_cookies(session_dir):
        if not cookie.get("active_browser"):
            continue
        if not all_cookies and host and not _cookie_matches_host(cookie, host):
            continue
        try:
            with _connect(session_dir) as connection:
                connection.execute(
                    "UPDATE cookies SET active_browser = 0, updated_at = ? WHERE id = ?",
                    (_now(), int(cookie["id"])),
                )
                connection.commit()
            changed.append(cookie_entity_id(session_dir, cookie["id"]))
        except sqlite3.Error:
            pass
    return changed
