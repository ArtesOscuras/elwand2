"""Cookie inventory integration for webfetch and browser.

Provides the ``manage_cookies`` tool and the helpers used by ``webfetch`` and
``browser`` to:

* enforce that the agent inspects cookie activation state before using cookies
  or activating/deactivating them for a channel;
* persist cookies seen by ``webfetch`` as inventory objects active for webfetch;
* synchronise inventory cookies active for browser with Chromium (and import
  cookies generated in Chromium back into the inventory).
"""

from __future__ import annotations

import json
from pathlib import Path

from .inventory_tool import (
    _append_connections,
    _clip,
    _error,
    _page,
    _page_header,
    _session_dir,
    _try_import,
)

DEFAULT_LIMIT = 20
MAX_LIMIT = 50

# Fallback used when a tool is invoked without a HeadlessContext/App context.
_FALLBACK_CHECKS: dict[str, set[str]] = {}


def _cookie_mod():
    return _try_import("cookie_store")


def _normalize_host(value) -> str:
    store = _cookie_mod()
    if store is not None:
        try:
            return store.normalize_host(value)
        except Exception:
            pass
    return str(value or "").strip().lower().strip("/")


def _host_from_url(url: str) -> str:
    text = str(url or "").strip()
    if not text:
        return ""
    return _normalize_host(text)


def _is_consultor(ctx) -> bool:
    try:
        return (
            getattr(ctx.service, "_state")(ctx.session_id).mode == "consultor"
        )
    except Exception:
        return False


def _check_bag(ctx) -> set[str]:
    if ctx is not None:
        bag = getattr(ctx, "_cookie_checks", None)
        if bag is None:
            bag = set()
            try:
                ctx._cookie_checks = bag
            except Exception:
                return _FALLBACK_CHECKS.setdefault(str(_session_dir()), set())
        return bag
    return _FALLBACK_CHECKS.setdefault(str(_session_dir()), set())


def _mark_checked(ctx, host: str = "", cookie_id: str = "") -> None:
    bag = _check_bag(ctx)
    if host:
        bag.add(_normalize_host(host))
    if cookie_id:
        bag.add(str(cookie_id).strip().lower())


def _is_checked(ctx, host: str = "", cookie_id: str = "") -> bool:
    bag = _check_bag(ctx)
    if "*" in bag:
        return True
    if host and _normalize_host(host) in bag:
        return True
    if cookie_id and str(cookie_id).strip().lower() in bag:
        return True
    return False


def record_all_checked(ctx) -> None:
    _check_bag(ctx).add("*")


def require_activation_check(ctx, host_or_url: str, cookie_id: str = "") -> str:
    if _is_consultor(ctx):
        return ""
    host = _normalize_host(host_or_url)
    if _is_checked(ctx, host, cookie_id):
        return ""
    target = host_or_url if "://" in str(host_or_url) else (
        f"https://{host}/" if host else str(host_or_url)
    )
    return _error(
        "cookie state check required before activating or deactivating. "
        f'Call manage_cookies(action="status", url="{target}") or '
        "manage_cookies(action=\"get\", target=...) first to inspect which "
        "cookies are active for webfetch and browser, then retry."
    )


def short_cookie_value(value, limit: int = 5) -> str:
    text = str(value if value is not None else "")
    if len(text) <= limit:
        return text
    return text[:limit] + "…"


def _active_cookie_text(cookies: list[dict], limit: int = 15) -> str:
    if not cookies:
        return "none"
    shown = []
    for item in cookies[:limit]:
        ref = item.get("entity_id") or item.get("id")
        shown.append(
            f"{ref} {item.get('name') or ''}="
            f"{short_cookie_value(item.get('value'))}"
        )
    if len(cookies) > limit:
        shown.append(f"+{len(cookies) - limit} more")
    return ", ".join(shown)


def active_cookies_summary(session_dir, url_or_host: str, channel: str) -> str:
    store = _cookie_mod()
    host = _normalize_host(url_or_host)
    if store is None:
        return f"active_{channel}({host or '-'}): none"
    try:
        active = store.query_cookies(
            session_dir,
            host=host,
            channel=channel,
            include_inactive=False,
            include_expired=False,
        )
    except Exception:
        active = []
    return f"active_{channel}({host or '-'}): {_active_cookie_text(active)}"


# ─── webfetch integration ───────────────────────────────────────────────────

def prepare_webfetch_cookies(ctx, url: str):
    """Return (error, session_dir, store, active_cookies).

    webfetch always runs; active_webfetch cookies matching the URL are loaded
    automatically and their state is shown in every call's output.
    """
    store = _cookie_mod()
    session_dir = _session_dir()
    if store is None:
        return "", session_dir, None, []
    try:
        active = store.active_webfetch_cookies(session_dir, url)
    except Exception:
        active = []
    return "", session_dir, store, active


def apply_cookies_to_curl(session, cookies) -> None:
    """Load inventory cookies into a curl_cffi session preserving scope."""
    for cookie in cookies or []:
        try:
            domain = _normalize_host(cookie.get("subdomain") or cookie.get("domain"))
            raw_domain = str(cookie.get("domain") or "").lower().lstrip(".")
            if not cookie.get("host_only") and not cookie.get("subdomain") and raw_domain:
                domain = "." + raw_domain
            session.cookies.set(
                str(cookie.get("name") or ""),
                str(cookie.get("value") if cookie.get("value") is not None else ""),
                domain=domain,
                path=str(cookie.get("path") or "/") or "/",
                secure=bool(cookie.get("secure")),
            )
        except Exception:
            continue


def _jar_snapshot(session) -> dict:
    snapshot = {}
    try:
        for cookie in session.cookies.jar:
            name = str(getattr(cookie, "name", "") or "")
            if not name:
                continue
            domain = str(getattr(cookie, "domain", "") or "").lower()
            path = str(getattr(cookie, "path", "/") or "/")
            key = (name, domain, path)
            snapshot[key] = {
                "name": name,
                "value": str(getattr(cookie, "value", "") or ""),
                "domain": domain,
                "path": path,
                "secure": bool(getattr(cookie, "secure", False)),
                "expires": getattr(cookie, "expires", None),
                "discard": bool(getattr(cookie, "discard", True)),
                "rest": dict(getattr(cookie, "_rest", {}) or {}),
            }
    except Exception:
        pass
    return snapshot


def _parse_set_cookie_headers(values) -> dict:
    parsed = {}
    for raw in values or []:
        try:
            parts = [part.strip() for part in str(raw).split(";")]
            if not parts or "=" not in parts[0]:
                continue
            name, value = parts[0].split("=", 1)
            item = {
                "name": name.strip(),
                "value": value.strip(),
                "domain_attr": "",
                "path": "/",
                "secure": False,
                "http_only": False,
                "same_site": "",
                "max_age": None,
                "expires": None,
            }
            for part in parts[1:]:
                if "=" in part:
                    attr, attr_value = part.split("=", 1)
                    attr = attr.strip().lower()
                    attr_value = attr_value.strip()
                    if attr == "domain":
                        item["domain_attr"] = attr_value
                    elif attr == "path":
                        item["path"] = attr_value or "/"
                    elif attr == "samesite":
                        item["same_site"] = attr_value
                    elif attr == "max-age":
                        try:
                            item["max_age"] = int(attr_value)
                        except ValueError:
                            pass
                    elif attr == "expires":
                        item["expires"] = attr_value
                elif part.lower() == "secure":
                    item["secure"] = True
                elif part.lower() == "httponly":
                    item["http_only"] = True
            parsed[item["name"]] = item
        except Exception:
            continue
    return parsed


def _http_only_from_rest(rest: dict) -> bool:
    for key in ("http_only", "HttpOnly", "httponly"):
        if key in rest:
            value = rest.get(key)
            if isinstance(value, bool):
                return value
            if str(value).strip().lower() in {"true", "1", "yes"}:
                return True
            if value is None:
                return True
    return False


def finalize_webfetch_cookies(ctx, session_dir, store, url: str,
                              final_url: str, before: dict, session,
                              sent_cookies=None, set_cookie_headers=None):
    """Persist cookies set/updated/removed by a webfetch call.

    Returns a compact summary string (always safe to append to tool output).
    """
    if store is None:
        return ""
    after = _jar_snapshot(session)
    final_host = _host_from_url(final_url or url)
    initial_host = _host_from_url(url)
    parsed_headers = _parse_set_cookie_headers(set_cookie_headers)

    created = 0
    updated = 0
    unchanged = 0
    changed_for_summary = []
    for key, cookie in after.items():
        old = before.get(key)
        if old is not None and old.get("value") == cookie.get("value") and old.get("expires") == cookie.get("expires"):
            unchanged += 1
            continue
        name = cookie["name"]
        raw_domain = str(cookie.get("domain") or "").lower()
        header = parsed_headers.get(name) or {}
        domain_attr = str(header.get("domain_attr") or "").strip().lower()
        host_for_cookie = final_host if raw_domain in ("", final_host) else raw_domain.lstrip(".")
        if domain_attr:
            domain = _normalize_host(domain_attr)
            host_only = False
            subdomain = ""
        elif raw_domain.startswith("."):
            domain = _normalize_host(raw_domain)
            host_only = False
            subdomain = ""
        elif raw_domain and final_host and final_host.endswith("." + raw_domain.lstrip(".")):
            domain = _normalize_host(raw_domain)
            host_only = False
            subdomain = ""
        elif raw_domain and raw_domain.lstrip(".") not in (final_host, initial_host):
            domain = _normalize_host(raw_domain)
            host_only = False
            subdomain = ""
        else:
            domain = _normalize_host(raw_domain or host_for_cookie)
            host_only = True
            subdomain = domain
        if not domain:
            continue
        expires = cookie.get("expires")
        if header.get("max_age") is not None:
            try:
                expires = (
                    __import__("time").time() + int(header["max_age"])
                    if int(header["max_age"]) > 0 else 0
                )
            except Exception:
                pass
        if header.get("expires") and expires in (None, 0):
            expires = header["expires"]
        http_only = bool(header.get("http_only")) or _http_only_from_rest(cookie.get("rest") or {})
        record = {
            "name": name,
            "value": cookie.get("value", ""),
            "domain": domain,
            "subdomain": subdomain,
            "host_only": host_only,
            "path": str(header.get("path") or cookie.get("path") or "/"),
            "secure": bool(cookie.get("secure") or header.get("secure")),
            "http_only": http_only,
            "same_site": header.get("same_site") or "",
            "expires": expires or 0,
            "source": "webfetch",
        }
        try:
            result = store.upsert_network_cookie(session_dir, record, "webfetch")
            if result.get("created"):
                created += 1
            elif result.get("changed"):
                updated += 1
            changed_for_summary.append(name)
        except Exception:
            continue

    # Cookies present before and gone after the request were expired/invalidated.
    removed = 0
    for key, old in before.items():
        if key in after:
            continue
        try:
            if store.delete_network_cookie(
                session_dir,
                old.get("name") or "",
                old.get("domain") or "",
                old.get("path") or "/",
                host_only=not str(old.get("domain") or "").startswith("."),
            ):
                removed += 1
        except Exception:
            continue

    sent = list(sent_cookies or [])
    if sent:
        try:
            store.mark_used(session_dir, [item.get("id") for item in sent])
        except Exception:
            pass
    active_line = active_cookies_summary(
        session_dir, final_url or url, "webfetch"
    )
    sent_names = ", ".join(
        f"{item.get('name')} ({item.get('entity_id')})" for item in sent[:8]
    )
    if len(sent) > 8:
        sent_names += f", +{len(sent) - 8} more"
    bits = [
        active_line,
        f"sent={len(sent)}" + (f" [{sent_names}]" if sent_names else ""),
        f"stored={created}",
        f"updated={updated}",
        f"removed={removed}",
    ]
    if changed_for_summary:
        bits.append("changed=" + ",".join(changed_for_summary[:8]))
    return "[cookies] " + " | ".join(bits)


# ─── browser integration ────────────────────────────────────────────────────

def browser_sync_before_navigation(session_dir, url: str, engine) -> dict:
    store = _cookie_mod()
    if store is None or engine is None:
        return {"set": [], "removed": []}
    try:
        result = store.sync_inventory_to_browser(session_dir, url, engine)
    except Exception:
        result = {"set": [], "removed": []}
    try:
        active = store.active_webfetch_cookies(session_dir, url)
        # Not used for webfetch; mark browser-active cookies as used instead.
        all_matches = store.query_cookies(
            session_dir, url=url, channel="browser", include_inactive=False
        )
        store.mark_used(session_dir, [item.get("id") for item in all_matches])
        del active
    except Exception:
        pass
    return result


def browser_import_after_navigation(session_dir, url: str, engine) -> dict:
    store = _cookie_mod()
    if store is None or engine is None:
        return {"created": [], "updated": [], "total": 0}
    try:
        return store.import_browser_cookies(session_dir, url, engine)
    except Exception:
        return {"created": [], "updated": [], "total": 0}


def run_browser_cookies(args, ctx, engine):
    """Handle browser(action="cookies") through the inventory cookie store."""
    store = _cookie_mod()
    cookie_action = str(args.get("cookie_action") or "get").strip().lower()
    if store is None:
        return engine.cookies(
            cookie_action or "get",
            domain=args.get("domain"),
            all_cookies=bool(args.get("all")),
            cookies=args.get("cookies"),
        )
    session_dir = _session_dir()
    domain = args.get("domain")
    all_cookies = bool(args.get("all"))

    if cookie_action == "get":
        target = str(domain or "").strip()
        if not target:
            try:
                target = str(engine._url() or "").strip()
            except Exception:
                target = ""
        if not target:
            # Inspection of the whole cookie inventory still satisfies the
            # mandatory pre-check.
            return run_manage_cookies(
                {"action": "status", "limit": 50}, ctx
            ) + "\nUse manage_cookies for activation/deactivation details."
        return run_manage_cookies(
            {"action": "status", "url": target, "limit": 50}, ctx
        ) + "\nUse manage_cookies to activate/deactivate cookies for webfetch or browser."

    if cookie_action == "set":
        cookies = args.get("cookies")
        if not isinstance(cookies, list) or not cookies:
            return _error("cookies must be a non-empty array of objects.")
        try:
            page_url = str(engine._url() or "")
        except Exception:
            page_url = ""
        checked_hosts = set()
        for item in cookies:
            if not isinstance(item, dict) or not item.get("name"):
                continue
            host_source = item.get("url") or item.get("domain") or args.get("domain") or page_url
            host = _normalize_host(host_source)
            if not host:
                return _error(f"{item.get('name')}: no url/domain (open a page first).")
            if host in checked_hosts:
                continue
            error = require_activation_check(ctx, host)
            if error:
                return error
            checked_hosts.add(host)
        result = engine.cookies(
            "set", domain=domain, cookies=cookies
        )
        stored = []
        for item in cookies:
            if not isinstance(item, dict) or not item.get("name"):
                continue
            record = dict(item)
            if record.get("url"):
                record.setdefault("source", "browser")
            elif record.get("domain"):
                record["domain"] = _normalize_host(record.get("domain"))
                record["subdomain"] = ""
                record["host_only"] = False
            elif page_url:
                record["url"] = page_url
            record["source"] = "browser"
            try:
                saved = store.upsert_network_cookie(session_dir, record, "browser")
                stored.append(saved.get("id") or saved.get("name"))
            except Exception:
                continue
        if stored:
            return result + "\nInventory browser cookies: " + ", ".join(
                str(item) for item in stored
            ) + " (active_browser=yes)."
        return result

    if cookie_action == "delete":
        try:
            page_url = str(engine._url() or "")
        except Exception:
            page_url = ""
        target_host_for_check = _normalize_host(
            domain or page_url
        )
        if not all_cookies:
            error = require_activation_check(ctx, target_host_for_check)
            if error:
                return error
        else:
            error = require_activation_check(ctx, "")
            if error:
                return error
        result = engine.cookies(
            "delete", domain=domain, all_cookies=all_cookies,
            cookies=args.get("cookies"),
        )
        target_host = _normalize_host(domain or page_url)
        names = set()
        raw_cookies = args.get("cookies")
        if isinstance(raw_cookies, list):
            for item in raw_cookies:
                if isinstance(item, str):
                    names.add(item)
                elif isinstance(item, dict) and item.get("name"):
                    names.add(str(item.get("name")))
        changed = []
        for cookie in store.list_cookies(session_dir):
            if not cookie.get("active_browser"):
                continue
            if names and str(cookie.get("name")) not in names:
                continue
            if not all_cookies and target_host:
                cookie_host = _normalize_host(
                    cookie.get("subdomain") or cookie.get("domain")
                )
                cookie_domain = _normalize_host(cookie.get("domain"))
                matches_host = (
                    target_host == cookie_host
                    or target_host == cookie_domain
                    or target_host.endswith("." + cookie_domain)
                    or cookie_host.endswith("." + target_host)
                )
                if not matches_host:
                    continue
            try:
                store.set_active(session_dir, cookie["entity_id"], "browser", False)
                changed.append(cookie["entity_id"])
            except Exception:
                continue
        if changed:
            result += "\nInventory marked active_browser=no: " + ", ".join(changed)
        return result

    if cookie_action == "clear":
        if all_cookies:
            error = require_activation_check(ctx, "")
        else:
            try:
                page_url = str(engine._url() or "")
            except Exception:
                page_url = ""
            error = require_activation_check(
                ctx, _normalize_host(domain or page_url)
            )
        if error:
            return error
        result = engine.cookies("clear", domain=domain, all_cookies=all_cookies)
        changed = store.deactivate_browser_cookies(
            session_dir, domain, all_cookies=all_cookies
        )
        if changed:
            result += "\nInventory marked active_browser=no: " + ", ".join(changed)
        return result

    return _error("cookie_action must be get, set, delete or clear.")


# ─── manage_cookies tool ────────────────────────────────────────────────────

def _cookie_line(cookie: dict, include_value: bool = True) -> str:
    ref = cookie.get("entity_id") or cookie.get("id")
    parts = [
        ref,
        f"name={cookie.get('name') or ''}",
    ]
    if include_value:
        parts.append(f"value={_clip(cookie.get('value', ''), 180)}")
    parts.extend(
        [
            f"domain={cookie.get('domain') or '-'}",
            f"subdomain={cookie.get('subdomain') or '-'}",
            f"path={cookie.get('path') or '/'}",
            f"webfetch={'yes' if cookie.get('active_webfetch') else 'no'}",
            f"browser={'yes' if cookie.get('active_browser') else 'no'}",
        ]
    )
    if cookie.get("user"):
        parts.append(f"user={_clip(cookie.get('user'), 80)}")
    if cookie.get("type"):
        parts.append(f"type={_clip(cookie.get('type'), 60)}")
    if cookie.get("notes"):
        parts.append(f"notes={_clip(cookie.get('notes'), 100)}")
    if cookie.get("expires"):
        try:
            import time

            if float(cookie.get("expires") or 0) <= time.time():
                parts.append("expired=yes")
        except Exception:
            pass
    return "  " + " ".join(parts)


def _cookie_detail(cookie: dict) -> str:
    ref = cookie.get("entity_id") or cookie.get("id")
    lines = [
        f"Cookie {ref}: {cookie.get('name')}",
        f"  Entity ID: {ref}",
        f"  value: {cookie.get('value', '')}",
        f"  domain: {cookie.get('domain') or '-'}",
        f"  subdomain: {cookie.get('subdomain') or '-'}",
        f"  user: {cookie.get('user') or '-'}",
        f"  type: {cookie.get('type') or '-'}",
        f"  domain/path: {cookie.get('domain') or '-'}{cookie.get('path') or '/'}",
        f"  path: {cookie.get('path') or '/'}",
        f"  secure: {'yes' if cookie.get('secure') else 'no'}",
        f"  httpOnly: {'yes' if cookie.get('http_only') else 'no'}",
        f"  sameSite: {cookie.get('same_site') or '-'}",
    ]
    try:
        store = _cookie_mod()
        lines.append(
            f"  expires: {store.format_expires(cookie.get('expires')) if store else cookie.get('expires')}"
        )
    except Exception:
        lines.append(f"  expires: {cookie.get('expires')}")
    lines.extend(
        [
            f"  active_webfetch: {'yes' if cookie.get('active_webfetch') else 'no'}",
            f"  active_browser: {'yes' if cookie.get('active_browser') else 'no'}",
            f"  notes: {cookie.get('notes') or '-'}",
            f"  source: {cookie.get('source') or 'manual'}",
            f"  created_at: {cookie.get('created_at') or '-'}",
            f"  updated_at: {cookie.get('updated_at') or '-'}",
            f"  last_used_at: {cookie.get('last_used_at') or '-'}",
        ]
    )
    _append_connections(lines, ref)
    return "\n".join(lines)


def _status(args, ctx) -> str:
    store = _cookie_mod()
    if store is None:
        return _error("Cookie inventory is not available in this runtime.")
    session_dir = _session_dir()
    url = str(args.get("url") or "").strip()
    domain = str(args.get("domain") or "").strip()
    subdomain = str(args.get("subdomain") or args.get("host") or "").strip()
    query = str(args.get("query") or "").strip().lower()
    channel = str(args.get("channel") or "").strip().lower()

    if url:
        items = store.host_cookies(session_dir, url)
    else:
        items = store.list_cookies(session_dir)
        host_filter = subdomain or domain
        if host_filter:
            target = _normalize_host(host_filter)
            items = [
                item for item in items
                if target
                and (
                    _normalize_host(item.get("domain")) == target
                    or _normalize_host(item.get("subdomain")) == target
                    or _normalize_host(item.get("domain")).endswith("." + target)
                    or _normalize_host(item.get("subdomain")).endswith("." + target)
                    or target.endswith("." + _normalize_host(item.get("domain")))
                )
            ]
    if query:
        items = [
            item for item in items
            if query in json.dumps(item, ensure_ascii=False).lower()
        ]
    if channel in ("webfetch", "browser"):
        key = "active_webfetch" if channel == "webfetch" else "active_browser"
        items = [item for item in items if item.get(key)]

    # Successful inspection satisfies the mandatory pre-check for this host
    # (or for every host when the model requested the full inventory).
    if url or subdomain or domain:
        host = _normalize_host(url or subdomain or domain)
        _mark_checked(ctx, host)
    else:
        record_all_checked(ctx)
    for item in items:
        _mark_checked(ctx, "", item.get("entity_id") or "")

    page, total, offset, limit, has_more = _page(items, args)
    lines = _page_header("cookies", total, offset, limit, has_more)
    active_wf = sum(1 for item in items if item.get("active_webfetch"))
    active_br = sum(1 for item in items if item.get("active_browser"))
    lines.append(
        f"  active_webfetch={active_wf} active_browser={active_br} "
        f"inactive_both={sum(1 for item in items if not item.get('active_webfetch') and not item.get('active_browser'))}"
    )
    for item in page:
        lines.append(_cookie_line(item))
    if not total:
        lines.append("  (no cookies)")
    lines.append(
        "  Actions: add, update, activate/deactivate (channel=webfetch|browser|both), "
        "delete (one exact Entity ID only), import_browser (sync browser profile cookies)."
    )
    return "\n".join(lines)


def _get(args, ctx) -> str:
    store = _cookie_mod()
    if store is None:
        return _error("Cookie inventory is not available in this runtime.")
    target = str(args.get("target") or args.get("cookie") or "").strip()
    if not target:
        return _error("target (canonical cookie Entity ID) is required for get.")
    cookie = store.get_cookie(_session_dir(), target)
    if cookie is None:
        return _error(f"Cookie not found: {target}")
    ref = cookie.get("entity_id") or cookie.get("id")
    _mark_checked(ctx, cookie.get("subdomain") or cookie.get("domain") or "", ref)
    return _cookie_detail(cookie)


def _fields(args) -> dict:
    fields = args.get("fields")
    if isinstance(fields, dict):
        return dict(fields)
    return {
        key: args.get(key)
        for key in (
            "name", "value", "domain", "subdomain", "url", "user", "type",
            "notes", "path", "secure", "http_only", "httpOnly", "same_site",
            "sameSite", "expires", "connections", "source",
        )
        if args.get(key) not in (None, "")
    }


def _add(args, ctx) -> str:
    store = _cookie_mod()
    if store is None:
        return _error("Cookie inventory is not available in this runtime.")
    fields = _fields(args)
    if not fields.get("name"):
        return _error("fields.name (cookie name) is required.")
    if fields.get("active_webfetch") or fields.get("active_browser") or fields.get("active"):
        return _error(
            "New cookies start inactive for safety. Add it, then call "
            'manage_cookies(action="status", url=...) to inspect state and '
            "activate the desired channel."
        )
    fields["source"] = str(fields.get("source") or "agent")
    try:
        result = store.add_cookie(_session_dir(), fields)
    except Exception as exc:  # noqa: BLE001
        return _error(str(exc) or "Could not add cookie.")
    cookie = result.get("cookie") or {}
    ref = result.get("id") or result.get("entity_id")
    return (
        f"Cookie {ref} added: name={cookie.get('name')} "
        f"domain={cookie.get('domain')} path={cookie.get('path') or '/'} "
        "(inactive for webfetch and browser). "
        f'Inspect with manage_cookies(action="status", url="https://{cookie.get("domain")}/") '
        "then activate with action=activate, target=" + str(ref) + "."
    )


def _update(args, ctx) -> str:
    store = _cookie_mod()
    if store is None:
        return _error("Cookie inventory is not available in this runtime.")
    target = str(
        args.get("target") or args.get("cookie") or args.get("id") or ""
    ).strip()
    fields = _fields(args)
    if not target:
        target = str(fields.pop("id", "") or fields.pop("cookie", "") or "").strip()
    if not target:
        return _error("target (canonical cookie Entity ID) is required for update.")
    if any(key in fields for key in ("active", "active_webfetch", "active_browser")):
        return _error(
            "Use manage_cookies actions activate/deactivate to change channel activation."
        )
    cookie = store.get_cookie(_session_dir(), target)
    if cookie is None:
        return _error(f"Cookie not found: {target}")
    data = dict(fields)
    data["id"] = cookie.get("entity_id") or target
    try:
        result = store.update_cookie(_session_dir(), data)
    except Exception as exc:  # noqa: BLE001
        return _error(str(exc) or "Could not update cookie.")
    updated = result.get("cookie") or {}
    return f"Cookie {result.get('id')} updated.\n{_cookie_line(updated)}"


def _activation(args, ctx, active: bool) -> str:
    store = _cookie_mod()
    if store is None:
        return _error("Cookie inventory is not available in this runtime.")
    target = str(
        args.get("target") or args.get("cookie") or args.get("id") or ""
    ).strip()
    if not target:
        return _error("target (canonical cookie Entity ID) is required.")
    cookie = store.get_cookie(_session_dir(), target)
    if cookie is None:
        return _error(f"Cookie not found: {target}")
    raw_channel = str(args.get("channel") or args.get("for") or "").strip().lower()
    if raw_channel in ("", "both", "all"):
        channels = ["webfetch", "browser"] if raw_channel in ("both", "all") else []
    elif raw_channel in ("webfetch", "browser"):
        channels = [raw_channel]
    else:
        return _error("channel must be webfetch, browser or both.")
    if not channels:
        return _error("channel is required: webfetch, browser or both.")
    ref = cookie.get("entity_id") or cookie.get("id")
    host = cookie.get("subdomain") or cookie.get("domain") or ""
    error = require_activation_check(ctx, host, ref)
    if error:
        return error
    lines = []
    updated = cookie
    for channel in channels:
        try:
            result = store.set_active(_session_dir(), ref, channel, active)
            updated = result.get("cookie") or updated
            line = result.get("message") or f"{ref} {channel} updated"
            note = result.get("browser_note") or ""
            if note:
                line += f" ({note})"
            lines.append(line)
        except Exception as exc:  # noqa: BLE001
            lines.append(f"Error: {exc}")
    lines.append(_cookie_line(updated))
    return "\n".join(lines)


def _delete(args, ctx) -> str:
    store = _cookie_mod()
    if store is None:
        return _error("Cookie inventory is not available in this runtime.")
    target = str(args.get("target") or args.get("cookie") or "").strip()
    low = target.lower()
    if not target or low in {"all", "*", "all:*", "*:*"} or low.startswith("all "):
        return _error(
            "Bulk deletion is not allowed. List cookies and delete one exact "
            "cookie Entity ID target at a time."
        )
    try:
        result = store.delete_cookie(_session_dir(), {"id": target})
    except Exception as exc:  # noqa: BLE001
        return _error(str(exc) or "Could not delete cookie.")
    return result.get("message") or f"Cookie {target} deleted"


def _import_browser(args, ctx) -> str:
    store = _cookie_mod()
    if store is None:
        return _error("Cookie inventory is not available in this runtime.")
    all_cookies = bool(args.get("all"))
    target = str(args.get("url") or args.get("domain") or args.get("subdomain") or "").strip()
    if not target and not all_cookies:
        return _error("url/domain is required for import_browser (or all=true).")
    try:
        from src.tools.browser import get_engine

        engine = get_engine()
        engine._ensure()
        result = store.import_browser_cookies(
            _session_dir(), target or None, engine, all_cookies=all_cookies
        )
    except Exception as exc:  # noqa: BLE001
        return _error(f"Could not import browser cookies: {exc}")
    created = result.get("created") or []
    updated = result.get("updated") or []
    lines = [
        f"Browser cookies imported: created={len(created)} updated={len(updated)} total={result.get('total', 0)}"
    ]
    if created:
        lines.append("  created: " + ", ".join(str(item) for item in created[:40]))
    if updated:
        lines.append("  updated: " + ", ".join(str(item) for item in updated[:40]))
    lines.append(
        "  Imported cookies are active_browser=yes (active_webfetch unchanged)."
    )
    if target:
        _mark_checked(ctx, target)
    else:
        record_all_checked(ctx)
    return "\n".join(lines)


def run_manage_cookies(args, ctx=None) -> str:
    if not isinstance(args, dict):
        return _error("Invalid arguments.")
    action = str(args.get("action") or "").strip().lower()
    aliases = {
        "list": "status",
        "show": "status",
        "enable": "activate",
        "disable": "deactivate",
        "remove": "delete",
        "create": "add",
        "set": "update",
        "sync_browser": "import_browser",
    }
    action = aliases.get(action, action)
    if action == "status":
        return _status(args, ctx)
    if action == "get":
        return _get(args, ctx)
    if action == "add":
        return _add(args, ctx)
    if action == "update":
        return _update(args, ctx)
    if action == "activate":
        return _activation(args, ctx, True)
    if action == "deactivate":
        return _activation(args, ctx, False)
    if action == "delete":
        return _delete(args, ctx)
    if action == "import_browser":
        return _import_browser(args, ctx)
    return _error(
        "action must be one of: status (list), get, add, update, activate, "
        "deactivate, delete, import_browser."
    )
