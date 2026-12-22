"""Pool of configurable web search engines for Elwand.

Search engines are configured globally in ``settings.json`` under
``search_engines.engines``. The tool schema is static: every supported engine
is always listed; settings only decide which engines are enabled and ready.

Supported engines:
  keyless/optional key: exa, firecrawl, parallel, tavily, tinyfish, keenable, ddgs
  required API key:     brave
  provider accounts:    deepseek (DeepSeek API), opencode (OpenCode Console)
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import urllib.parse

import requests


DEFAULT_TIMEOUT = 30
DEEPSEEK_TIMEOUT = 120
USER_AGENT = "Elwand/0.1"
SETTINGS_KEY = "search_engines"
SEARCH_ENGINE_IDS = (
    "exa",
    "firecrawl",
    "parallel",
    "tavily",
    "tinyfish",
    "keenable",
    "ddgs",
    "brave",
    "deepseek",
    "opencode",
)
LIST_ENGINES_ID = "list_engines"


class SearchError(Exception):
    """Error surfaced by the websearch tool; message explains the cause."""


def _clip(value, limit: int = 800) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= limit else text[: max(0, limit - 1)] + "…"


@dataclass(frozen=True)
class EngineDef:
    id: str
    name: str
    category: str  # keyless | optional_key | required_key | provider
    description: str
    default_enabled: bool = False
    key_required: bool = False
    key_optional: bool = False
    docs_url: str = ""


ENGINE_DEFS: tuple[EngineDef, ...] = (
    EngineDef(
        "exa", "Exa", "optional_key",
        "Exa MCP search. Keyless endpoint works with free rate limits; an Exa API key gives your own quota.",
        True, key_optional=True, docs_url="https://dashboard.exa.ai/api-keys",
    ),
    EngineDef(
        "firecrawl", "Firecrawl", "optional_key",
        "Firecrawl MCP web search. Works keyless; a Firecrawl API key is optional.",
        True, key_optional=True, docs_url="https://firecrawl.dev",
    ),
    EngineDef(
        "parallel", "Parallel", "optional_key",
        "Parallel MCP web search. Works keyless; a Parallel API key is optional.",
        True, key_optional=True, docs_url="https://parallel.ai",
    ),
    EngineDef(
        "tavily", "Tavily", "optional_key",
        "Tavily Search API. Works in keyless mode; a Tavily API key is optional.",
        True, key_optional=True, docs_url="https://tavily.com",
    ),
    EngineDef(
        "tinyfish", "TinyFish", "optional_key",
        "TinyFish MCP search. Works keyless; a TinyFish API key is optional.",
        True, key_optional=True, docs_url="https://tinyfish.ai",
    ),
    EngineDef(
        "keenable", "Keenable", "optional_key",
        "Keenable Search API. Public keyless endpoint works per-IP; a Keenable API key is optional.",
        True, key_optional=True, docs_url="https://keenable.ai",
    ),
    EngineDef(
        "ddgs", "DuckDuckGo (ddgs)", "keyless",
        "DuckDuckGo HTML scraping endpoint. No API key; unofficial and prone to rate limits/blocks.",
        True, docs_url="https://html.duckduckgo.com/html/",
    ),
    EngineDef(
        "brave", "Brave Search", "required_key",
        "Brave Search API. Requires a Brave Search API key (free tier available, ~2,000 queries/month).",
        False, key_required=True, docs_url="https://brave.com/search/api/",
    ),
    EngineDef(
        "deepseek", "DeepSeek (account)", "provider",
        "DeepSeek server-side web search (web_search_20250305). Reuses the configured DeepSeek provider API key/model; one model call per search.",
        False, docs_url="https://api-docs.deepseek.com",
    ),
    EngineDef(
        "opencode", "OpenCode Web Search (account)", "provider",
        "OpenCode hosted web search via OpenCode Console. Reuses the configured OpenCode provider token; requires Hosted Web Search enabled in the workspace.",
        False, docs_url="https://opencode.ai/docs/websearch",
    ),
)
ENGINE_DEF_MAP = {item.id: item for item in ENGINE_DEFS}


def default_config() -> dict:
    return {
        "engines": {
            item.id: {
                "enabled": item.default_enabled,
                "api_key": "",
            }
            for item in ENGINE_DEFS
        }
    }


def _bool(value, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value or "").strip().lower()
    if text in {"1", "true", "yes", "on"}:
        return True
    if text in {"0", "false", "no", "off"}:
        return False
    return default


def _normalize_config(raw) -> dict:
    base = default_config()
    raw = raw if isinstance(raw, dict) else {}
    raw_engines = raw.get("engines") if isinstance(raw.get("engines"), dict) else {}
    for item in ENGINE_DEFS:
        entry = raw_engines.get(item.id) if isinstance(raw_engines.get(item.id), dict) else {}
        target = base["engines"][item.id]
        target["enabled"] = _bool(entry.get("enabled", item.default_enabled), item.default_enabled)
        target["api_key"] = str(entry.get("api_key") or "").strip()
        if item.id == "opencode":
            target["org_id"] = str(entry.get("org_id") or "").strip()
            target["console_url"] = str(entry.get("console_url") or "").strip()
    return base


def load_config() -> dict:
    try:
        from src import settings as app_settings

        app_settings.load()
        raw = app_settings.get(SETTINGS_KEY)
    except Exception:
        raw = None
    return _normalize_config(raw)


def save_config(updates: dict) -> dict:
    """Merge engine updates into settings.json and persist."""
    from src import settings as app_settings

    app_settings.load()
    current = _normalize_config(app_settings.get(SETTINGS_KEY))
    updates = updates if isinstance(updates, dict) else {}
    for engine_id, patch in updates.items():
        if engine_id not in ENGINE_DEF_MAP or not isinstance(patch, dict):
            continue
        entry = current["engines"][engine_id]
        if "enabled" in patch:
            entry["enabled"] = _bool(patch.get("enabled"), entry["enabled"])
        if "api_key" in patch and engine_id not in ("deepseek", "opencode"):
            entry["api_key"] = str(patch.get("api_key") or "").strip()
        if engine_id == "opencode":
            if "org_id" in patch:
                entry["org_id"] = str(patch.get("org_id") or "").strip()
            if "console_url" in patch:
                entry["console_url"] = str(patch.get("console_url") or "").strip()
    app_settings.set(SETTINGS_KEY, current)
    app_settings.save()
    return current


def _provider_host(provider: dict) -> str:
    base = str(provider.get("base_url") or "")
    try:
        return (urllib.parse.urlsplit(base).hostname or "").lower()
    except ValueError:
        return ""


def _provider_models(provider: dict, config: dict, pid: str) -> list[str]:
    models = provider.get("models") or []
    if not isinstance(models, list):
        models = []
    active = (config.get("active_models") or {}).get(pid)
    out: list[str] = []
    if active:
        out.append(str(active))
    for item in models:
        text = str(item)
        if text and text not in out:
            out.append(text)
    return out


def find_deepseek_profile(llm_config: dict) -> dict:
    providers = (llm_config or {}).get("providers") or {}
    candidates = []
    for pid, provider in providers.items():
        if not isinstance(provider, dict):
            continue
        key = str(provider.get("api_key") or "").strip()
        if not key:
            continue
        host = _provider_host(provider)
        pid_low = str(pid).lower()
        if host == "api.deepseek.com" or "deepseek" in pid_low or "deepseek" in host:
            candidates.append((str(pid), provider, key))
    if not candidates:
        return {}
    active_pid = str((llm_config or {}).get("active_provider") or "")
    chosen = (
        next((c for c in candidates if c[0].lower() == "deepseek"), None)
        or next((c for c in candidates if c[0] == active_pid), None)
        or candidates[0]
    )
    pid, provider, key = chosen
    models = _provider_models(provider, llm_config or {}, pid)
    return {
        "provider_id": pid,
        "base_url": str(provider.get("base_url") or "https://api.deepseek.com"),
        "api_key": key,
        "model": models[0] if models else "deepseek-chat",
    }


def find_opencode_profile(llm_config: dict, entry: dict | None = None) -> dict:
    entry = entry or {}
    providers = (llm_config or {}).get("providers") or {}
    candidates = []
    for pid, provider in providers.items():
        if not isinstance(provider, dict):
            continue
        key = str(provider.get("api_key") or "").strip()
        if not key:
            continue
        host = _provider_host(provider)
        pid_low = str(pid).lower()
        if host.endswith("opencode.ai") or "opencode" in pid_low:
            candidates.append((str(pid), provider, key))
    if not candidates:
        return {}
    active_pid = str((llm_config or {}).get("active_provider") or "")
    chosen = (
        next((c for c in candidates if c[0].lower() == "opencode"), None)
        or next((c for c in candidates if c[0] == active_pid), None)
        or candidates[0]
    )
    pid, provider, key = chosen
    console = (
        str(entry.get("console_url") or "").strip()
        or str(provider.get("console_url") or "").strip()
        or "https://opencode.ai/console"
    )
    org_id = (
        str(entry.get("org_id") or "").strip()
        or str(provider.get("org_id") or "").strip()
    )
    return {
        "provider_id": pid,
        "base_url": str(provider.get("base_url") or ""),
        "console_url": console.rstrip("/"),
        "api_key": key,
        "org_id": org_id,
    }


def engine_status(engine_id: str, config: dict, llm_config: dict) -> dict:
    info = ENGINE_DEF_MAP[engine_id]
    entry = ((config or {}).get("engines") or {}).get(engine_id) or {}
    enabled = _bool(entry.get("enabled", info.default_enabled), info.default_enabled)
    api_key = str(entry.get("api_key") or "").strip()
    ready = True
    mode = "keyless"
    detail = ""
    if info.category == "optional_key":
        mode = "api_key" if api_key else "keyless"
        detail = "API key configured" if api_key else "Keyless mode (optional API key not set)"
    elif info.category == "required_key":
        mode = "api_key"
        ready = bool(api_key)
        detail = "API key configured" if api_key else "API key required"
    elif engine_id == "ddgs":
        mode = "keyless"
        detail = "Unofficial DuckDuckGo HTML endpoint; rate limits possible"
    elif engine_id == "deepseek":
        mode = "provider"
        profile = find_deepseek_profile(llm_config)
        if not profile:
            ready = False
            detail = "No DeepSeek provider configured in Settings > Models"
        else:
            detail = (
                f"Uses DeepSeek provider '{profile.get('provider_id')}' "
                f"(model: {profile.get('model')})"
            )
    elif engine_id == "opencode":
        mode = "provider"
        profile = find_opencode_profile(llm_config, entry)
        if not profile:
            ready = False
            detail = "No OpenCode provider configured in Settings > Models"
        else:
            detail = f"Uses OpenCode provider '{profile.get('provider_id')}'"
    out = {
        "id": info.id,
        "name": info.name,
        "category": info.category,
        "description": info.description,
        "default_enabled": info.default_enabled,
        "docs_url": info.docs_url,
        "enabled": enabled,
        "api_key": "" if info.category == "provider" else api_key,
        "key_required": info.key_required,
        "key_optional": info.key_optional,
        "ready": ready,
        "mode": mode,
        "detail": detail,
    }
    if engine_id == "opencode":
        out["org_id"] = str(entry.get("org_id") or "").strip()
    return out


def settings_payload(llm_config: dict) -> dict:
    config = load_config()
    return {
        "engines": [
            engine_status(item.id, config, llm_config) for item in ENGINE_DEFS
        ]
    }


def available_engines(config: dict, llm_config: dict) -> list[dict]:
    out = []
    for item in ENGINE_DEFS:
        status = engine_status(item.id, config, llm_config)
        if status.get("enabled") and status.get("ready"):
            out.append(status)
    return out


def _session_json_path(session_dir=None) -> Path:
    if session_dir is None:
        from src import elwand_paths

        session_dir = elwand_paths.active_session_dir()
    return Path(session_dir) / "session.json"


def session_listed(session_dir=None) -> bool:
    """Whether the model already called websearch(engine='list_engines') in this session."""
    path = _session_json_path(session_dir)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    return bool(isinstance(data, dict) and data.get("websearch_engines_listed"))


def mark_session_listed(session_dir=None) -> None:
    path = _session_json_path(session_dir)
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
        else:
            data = {}
        if not isinstance(data, dict):
            data = {}
        if data.get("websearch_engines_listed"):
            return
        data["websearch_engines_listed"] = True
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
    except (OSError, ValueError):
        pass


def format_available_engines(engines: list[dict]) -> str:
    if not engines:
        return (
            "No search engines are enabled and ready. Configure or enable engines in "
            "Settings > Search engine, then call websearch(engine=\"list_engines\") again."
        )
    lines = ["Available search engines (enabled and ready):"]
    for status in engines:
        mode = status.get("mode") or status.get("category") or ""
        detail = status.get("detail") or ""
        name = status.get("name") or status.get("id")
        line = f"- {status.get('id')}: {name} [{mode}]"
        if detail:
            line += f" — {detail}"
        lines.append(line)
    lines.append(
        'Use websearch(engine="<id>", query="...", num_results=...) to search. '
        "The engine parameter is mandatory."
    )
    return "\n".join(lines)


# ─── provider adapters ──────────────────────────────────────────────────────

def _parse_jsonrpc_body(text: str):
    text = (text or "").strip()
    if text.startswith("{"):
        try:
            return json.loads(text)
        except ValueError:
            pass
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line.startswith("data:"):
            continue
        payload = line[len("data:"):].strip()
        if not payload or payload == "[DONE]":
            continue
        try:
            msg = json.loads(payload)
        except ValueError:
            continue
        if isinstance(msg, dict) and ("result" in msg or "error" in msg):
            return msg
    return None


def _mcp_result_text(data: dict) -> str:
    result = data.get("result") if isinstance(data, dict) else None
    if not isinstance(result, dict):
        return ""
    for item in result.get("content") or []:
        if isinstance(item, dict) and item.get("type") == "text" and item.get("text"):
            return str(item["text"])
    return ""


def _mcp_error_message(data: dict) -> str:
    if not isinstance(data, dict):
        return ""
    err = data.get("error")
    if isinstance(err, dict):
        return str(err.get("message") or err.get("code") or "MCP error")
    result = data.get("result")
    if isinstance(result, dict) and result.get("isError"):
        return _mcp_result_text(data).strip() or "MCP tool returned an error"
    return ""


def _mcp_call(
    engine_id: str,
    url: str,
    tool: str,
    arguments: dict,
    headers: dict | None = None,
    timeout: int = DEFAULT_TIMEOUT,
) -> dict:
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": tool, "arguments": arguments},
    }
    hdrs = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "User-Agent": USER_AGENT,
    }
    if headers:
        hdrs.update(headers)
    try:
        response = requests.post(url, json=payload, headers=hdrs, timeout=timeout)
    except requests.RequestException as exc:
        raise SearchError(f"network error contacting {engine_id}: {exc}") from exc
    data = _parse_jsonrpc_body(response.text)
    if response.status_code != 200:
        detail = _mcp_error_message(data) if data else ""
        if not detail:
            detail = (response.text or "").strip()[:300]
        if response.status_code == 429:
            raise SearchError(
                f"rate limited by {engine_id} (HTTP 429)"
                + (f": {detail}" if detail else "")
            )
        raise SearchError(
            f"{engine_id} returned HTTP {response.status_code}"
            + (f": {detail}" if detail else "")
        )
    if data is None:
        raise SearchError(f"{engine_id} returned an unreadable response")
    err = _mcp_error_message(data)
    if err:
        raise SearchError(f"{engine_id} error: {err}")
    return data


def search_exa(query: str, limit: int, api_key: str = "") -> list[dict]:
    url = "https://mcp.exa.ai/mcp"
    key = (api_key or "").strip()
    if key:
        url += "?" + urllib.parse.urlencode({"exaApiKey": key})
    data = _mcp_call(
        "exa", url, "web_search_exa",
        {"query": query, "numResults": limit},
    )
    text = _mcp_result_text(data)
    results = []
    if not text:
        return results
    for block in text.split("\n\n---\n\n"):
        block = block.strip()
        if not block:
            continue
        title = url_value = published = ""
        snippet_parts: list[str] = []
        in_content = False
        for line in block.splitlines():
            stripped = line.strip()
            if stripped.startswith("Title:"):
                title = stripped[6:].strip()
            elif stripped.startswith("URL:"):
                url_value = stripped[4:].strip()
            elif stripped.startswith("Published:"):
                published = stripped[10:].strip()
                if published == "N/A":
                    published = ""
            elif stripped.startswith(("Highlights:", "Text:")):
                in_content = True
            elif in_content:
                value = stripped[1:].strip() if stripped.startswith(">") else stripped
                if value and value != "...":
                    snippet_parts.append(value)
        if not url_value:
            continue
        content = "\n".join(snippet_parts)
        results.append({
            "title": title or url_value,
            "url": url_value,
            "description": _clip(content, 800),
            "content": _clip(content, 4000),
            "published": published,
            "engine": "exa",
        })
        if len(results) >= limit:
            break
    return results


def search_firecrawl(query: str, limit: int, api_key: str = "") -> list[dict]:
    headers = {"Authorization": f"Bearer {api_key.strip()}"} if (api_key or "").strip() else {}
    data = _mcp_call(
        "firecrawl", "https://mcp.firecrawl.dev/v2/mcp", "firecrawl_search",
        {"query": query, "limit": limit}, headers=headers,
    )
    text = _mcp_result_text(data)
    if not text:
        return []
    try:
        payload = json.loads(text)
    except ValueError as exc:
        raise SearchError(f"firecrawl returned invalid JSON: {exc}") from exc
    items = ((payload.get("data") or {}).get("web") or []) if isinstance(payload, dict) else []
    results = []
    for item in items:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        content = _clip(item.get("description"), 4000)
        results.append({
            "title": str(item.get("title") or item.get("url")),
            "url": str(item.get("url")),
            "description": _clip(content, 800),
            "content": content,
            "published": "",
            "engine": "firecrawl",
        })
        if len(results) >= limit:
            break
    return results


def search_parallel(query: str, limit: int, api_key: str = "") -> list[dict]:
    headers = {"Authorization": f"Bearer {api_key.strip()}"} if (api_key or "").strip() else {}
    data = _mcp_call(
        "parallel", "https://search.parallel.ai/mcp", "web_search",
        {"objective": query, "search_queries": [query]}, headers=headers,
    )
    result = data.get("result") if isinstance(data, dict) else {}
    structured = result.get("structuredContent") if isinstance(result, dict) else {}
    items = (structured or {}).get("results") if isinstance(structured, dict) else None
    if not items:
        text = _mcp_result_text(data)
        try:
            parsed = json.loads(text) if text else {}
        except ValueError:
            parsed = {}
        items = parsed.get("results") if isinstance(parsed, dict) else []
    results = []
    for item in items or []:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        excerpts = item.get("excerpts") or []
        if isinstance(excerpts, str):
            excerpts = [excerpts]
        content = _clip("\n\n".join(str(x) for x in excerpts if x), 4000)
        results.append({
            "title": str(item.get("title") or item.get("url")),
            "url": str(item.get("url")),
            "description": _clip(content, 800),
            "content": content,
            "published": str(item.get("publish_date") or ""),
            "engine": "parallel",
        })
        if len(results) >= limit:
            break
    return results


def search_tavily(query: str, limit: int, api_key: str = "") -> list[dict]:
    key = (api_key or "").strip()
    headers = {
        "User-Agent": USER_AGENT,
        "X-Client-Name": "opencode2",
        "Accept": "application/json",
    }
    if key:
        headers["Authorization"] = f"Bearer {key}"
    else:
        headers["X-Tavily-Access-Mode"] = "keyless"
    try:
        response = requests.post(
            "https://api.tavily.com/search",
            json={
                "query": query,
                "search_depth": "basic",
                "chunks_per_source": 3,
                "max_results": limit,
            },
            headers=headers,
            timeout=DEFAULT_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise SearchError(f"network error contacting tavily: {exc}") from exc
    try:
        data = response.json()
    except ValueError:
        data = None
    if response.status_code != 200:
        detail = ""
        if isinstance(data, dict):
            detail = str(data.get("detail") or data.get("error") or "")
        if not detail:
            detail = (response.text or "").strip()[:300]
        if response.status_code == 429:
            raise SearchError(f"rate limited by tavily (HTTP 429): {detail}")
        raise SearchError(f"tavily returned HTTP {response.status_code}: {detail}")
    results = []
    for item in (data or {}).get("results") or []:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        content = _clip(item.get("content"), 4000)
        results.append({
            "title": str(item.get("title") or item.get("url")),
            "url": str(item.get("url")),
            "description": _clip(content, 800),
            "content": content,
            "published": "",
            "engine": "tavily",
        })
        if len(results) >= limit:
            break
    return results


def search_tinyfish(query: str, limit: int, api_key: str = "") -> list[dict]:
    key = (api_key or "").strip()
    endpoint = "https://agent.tinyfish.ai/mcp"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "User-Agent": USER_AGENT,
    }
    if key:
        headers["X-API-Key"] = key
        init_payload = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "elwand", "version": "1.0"},
            },
        }
        try:
            init = requests.post(
                endpoint, json=init_payload, headers=headers, timeout=DEFAULT_TIMEOUT
            )
        except requests.RequestException as exc:
            raise SearchError(f"network error initializing tinyfish: {exc}") from exc
        if init.status_code != 200:
            raise SearchError(
                f"tinyfish initialize returned HTTP {init.status_code}: "
                f"{(init.text or '')[:300]}"
            )
        session_id = init.headers.get("Mcp-Session-Id") or init.headers.get("mcp-session-id")
        if session_id:
            headers["Mcp-Session-Id"] = session_id
        try:
            requests.post(
                endpoint,
                json={"jsonrpc": "2.0", "method": "notifications/initialized"},
                headers=headers,
                timeout=DEFAULT_TIMEOUT,
            )
        except requests.RequestException:
            pass
    else:
        headers["X-TinyFish-Access-Mode"] = "keyless"
    data = _mcp_call("tinyfish", endpoint, "search", {"query": query}, headers=headers)
    text = _mcp_result_text(data)
    if not text:
        return []
    try:
        payload = json.loads(text)
    except ValueError as exc:
        raise SearchError(f"tinyfish returned invalid JSON: {exc}") from exc
    results = []
    for item in payload.get("results") or []:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        results.append({
            "title": str(item.get("title") or item.get("url")),
            "url": str(item.get("url")),
            "description": _clip(item.get("snippet"), 800),
            "content": _clip(item.get("snippet"), 4000),
            "published": "",
            "engine": "tinyfish",
        })
        if len(results) >= limit:
            break
    return results


def search_keenable(query: str, limit: int, api_key: str = "") -> list[dict]:
    key = (api_key or "").strip()
    endpoint = (
        "https://api.keenable.ai/v1/search"
        if key else "https://api.keenable.ai/v1/search/public"
    )
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
        "X-Keenable-Title": "Elwand",
    }
    if key:
        headers["X-API-Key"] = key
    try:
        response = requests.post(
            endpoint,
            json={
                "query": query,
                "mode": "pro",
                "max_results": limit,
                "snippet_max_length": 2000,
            },
            headers=headers,
            timeout=DEFAULT_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise SearchError(f"network error contacting keenable: {exc}") from exc
    if response.status_code == 429:
        retry = (response.headers.get("Retry-After") or "").strip()
        raise SearchError(
            "rate limited by keenable (HTTP 429)"
            + (f", Retry-After: {retry}" if retry else " (keyless calls are limited per IP)")
        )
    try:
        data = response.json()
    except ValueError:
        data = None
    if response.status_code != 200:
        raise SearchError(
            f"keenable returned HTTP {response.status_code}: "
            f"{(response.text or '').strip()[:300]}"
        )
    results = []
    for item in (data or {}).get("results") or []:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        snippet = str(item.get("snippet") or item.get("description") or "")
        results.append({
            "title": str(item.get("title") or item.get("url")),
            "url": str(item.get("url")),
            "description": _clip(snippet, 800),
            "content": _clip(snippet, 4000),
            "published": "",
            "engine": "keenable",
        })
        if len(results) >= limit:
            break
    return results


class _DDGParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hits: list[dict] = []
        self._current: dict | None = None
        self._in_link = False
        self._in_snippet = False
        self._buf: list[str] = []

    @staticmethod
    def _classes(attrs) -> set[str]:
        for key, value in attrs:
            if key == "class" and value:
                return set(str(value).split())
        return set()

    @staticmethod
    def _attr(attrs, wanted: str) -> str:
        for key, value in attrs:
            if key == wanted:
                return str(value or "")
        return ""

    def handle_starttag(self, tag, attrs):
        classes = self._classes(attrs)
        if tag == "a" and "result__a" in classes:
            self._current = {
                "title": "",
                "url": self._attr(attrs, "href"),
                "description": "",
            }
            self.hits.append(self._current)
            self._in_link = True
            self._buf = []
        elif "result__snippet" in classes:
            self._in_snippet = True
            self._buf = []
            if self.hits:
                self._current = self.hits[-1]

    def handle_endtag(self, tag):
        if self._in_link and tag == "a":
            if self._current is not None:
                self._current["title"] = " ".join("".join(self._buf).split())
            self._in_link = False
            self._buf = []
        elif self._in_snippet and tag in ("a", "div", "td", "span"):
            if self._current is not None:
                self._current["description"] = " ".join("".join(self._buf).split())
            self._in_snippet = False
            self._buf = []

    def handle_data(self, data):
        if self._in_link or self._in_snippet:
            self._buf.append(data)


def _unwrap_ddg_href(href: str) -> str:
    if not href:
        return ""
    if href.startswith("//"):
        href = "https:" + href
    try:
        parts = urllib.parse.urlsplit(href)
    except ValueError:
        return href
    target = urllib.parse.parse_qs(parts.query).get("uddg", [""])[0]
    if target:
        return target
    if href.startswith(("http://", "https://")):
        return href
    return ""


def search_ddgs(query: str, limit: int, api_key: str = "") -> list[dict]:
    endpoint = "https://html.duckduckgo.com/html/"
    headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) "
            "Gecko/20100101 Firefox/128.0"
        ),
        "Referer": "https://html.duckduckgo.com/",
    }
    try:
        response = requests.post(
            endpoint,
            data={"q": query, "kl": "wt-wt"},
            headers=headers,
            timeout=DEFAULT_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise SearchError(f"network error contacting ddgs: {exc}") from exc
    if response.status_code in (202, 429):
        raise SearchError(
            f"DuckDuckGo is rate-limiting (HTTP {response.status_code}); "
            "try again later or use another search engine"
        )
    if response.status_code != 200:
        raise SearchError(f"DuckDuckGo returned HTTP {response.status_code}")
    parser = _DDGParser()
    parser.feed(response.text)
    parser.close()
    results = []
    for hit in parser.hits:
        url_value = _unwrap_ddg_href(str(hit.get("url") or ""))
        if not url_value:
            continue
        results.append({
            "title": str(hit.get("title") or url_value),
            "url": url_value,
            "description": _clip(hit.get("description"), 800),
            "content": _clip(hit.get("description"), 4000),
            "published": "",
            "engine": "ddgs",
        })
        if len(results) >= limit:
            break
    return results


def search_brave(query: str, limit: int, api_key: str = "") -> list[dict]:
    key = (api_key or "").strip()
    if not key:
        raise SearchError(
            "Brave Search requires a Brave Search API key. Configure it in Settings > Search engine."
        )
    params = urllib.parse.urlencode({"q": query, "count": min(limit, 20)})
    url = "https://api.search.brave.com/res/v1/web/search?" + params
    try:
        response = requests.get(
            url,
            headers={"Accept": "application/json", "X-Subscription-Token": key},
            timeout=DEFAULT_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise SearchError(f"network error contacting brave: {exc}") from exc
    if response.status_code != 200:
        raise SearchError(
            f"Brave Search returned HTTP {response.status_code}: "
            f"{(response.text or '')[:200]}"
        )
    try:
        data = response.json()
    except ValueError:
        data = {}
    results = []
    for item in ((data.get("web") or {}).get("results") or []):
        if not isinstance(item, dict) or not item.get("url"):
            continue
        results.append({
            "title": str(item.get("title") or item.get("url")),
            "url": str(item.get("url")),
            "description": _clip(item.get("description"), 800),
            "content": _clip(item.get("description"), 4000),
            "published": "",
            "engine": "brave",
        })
        if len(results) >= limit:
            break
    return results


def _deepseek_messages_url(base: str) -> str:
    b = (base or "https://api.deepseek.com").strip().rstrip("/")
    if b.endswith("/v1/messages"):
        return b
    if b.endswith("/anthropic/v1"):
        return b + "/messages"
    if b.endswith("/anthropic"):
        return b + "/v1/messages"
    if b.endswith("/v1"):
        root = b[:-3]
        try:
            host = (urllib.parse.urlsplit(root).hostname or "").lower()
        except ValueError:
            host = ""
        if host.endswith("deepseek.com"):
            return root + "/anthropic/v1/messages"
        return root + "/v1/messages"
    try:
        host = (urllib.parse.urlsplit(b).hostname or "").lower()
    except ValueError:
        host = ""
    if host.endswith("deepseek.com"):
        return b + "/anthropic/v1/messages"
    return b + "/v1/messages"


def _host_of_url(raw: str) -> str:
    try:
        return urllib.parse.urlsplit(raw).hostname or raw
    except ValueError:
        return raw


def search_deepseek(
    query: str, limit: int, api_key: str = "", profile: dict | None = None
) -> list[dict]:
    profile = profile or {}
    key = (api_key or profile.get("api_key") or "").strip()
    if not key:
        raise SearchError(
            "DeepSeek search requires a configured DeepSeek provider. "
            "Configure it in Settings > Models."
        )
    base = str(profile.get("base_url") or "https://api.deepseek.com")
    model = str(profile.get("model") or "deepseek-chat")
    endpoint = _deepseek_messages_url(base)
    max_uses = max(1, min(3, (limit + 9) // 10))
    body = {
        "model": model,
        "max_tokens": 1024,
        "stream": True,
        "messages": [
            {
                "role": "user",
                "content": (
                    "Search the web for: " + query + "\n\nUse the web_search tool. "
                    "Do not answer from memory; reply with at most one short sentence "
                    "once the search is done."
                ),
            }
        ],
        "tools": [
            {
                "type": "web_search_20250305",
                "name": "web_search",
                "max_uses": max_uses,
            }
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "User-Agent": USER_AGENT,
    }
    try:
        response = requests.post(
            endpoint, json=body, headers=headers,
            timeout=DEEPSEEK_TIMEOUT, stream=True,
        )
    except requests.RequestException as exc:
        raise SearchError(f"network error contacting deepseek: {exc}") from exc
    if response.status_code != 200:
        raw = (response.text or "")[:400]
        if response.status_code == 401:
            raise SearchError(
                "DeepSeek rejected the configured provider API key (HTTP 401); "
                "check the DeepSeek provider in Settings > Models."
            )
        raise SearchError(f"DeepSeek search returned HTTP {response.status_code}: {raw}")
    results = []
    seen = set()
    tool_error = ""
    try:
        for raw_line in response.iter_lines(decode_unicode=True):
            if not raw_line:
                continue
            line = raw_line.strip()
            if not line.startswith("data:"):
                continue
            payload = line[len("data:"):].strip()
            if not payload or payload == "[DONE]":
                continue
            try:
                frame = json.loads(payload)
            except ValueError:
                continue
            if frame.get("type") == "error":
                message = (frame.get("error") or {}).get("message")
                if message:
                    raise SearchError(f"DeepSeek search stream error: {message}")
            if frame.get("type") != "content_block_start":
                continue
            block = frame.get("content_block") or {}
            if block.get("type") != "web_search_tool_result":
                continue
            for hit in block.get("content") or []:
                if hit.get("error_code"):
                    tool_error = tool_error or str(hit.get("error_code"))
                    continue
                url_value = str(hit.get("url") or "")
                if not url_value or url_value in seen:
                    continue
                seen.add(url_value)
                results.append({
                    "title": str(hit.get("title") or "").strip() or _host_of_url(url_value),
                    "url": url_value,
                    "description": "",
                    "content": "",
                    "published": "",
                    "engine": "deepseek",
                })
                if len(results) >= limit:
                    return results
    finally:
        try:
            response.close()
        except Exception:
            pass
    if not results and tool_error:
        raise SearchError(f"DeepSeek web search failed: {tool_error}")
    return results


def search_opencode(
    query: str, limit: int, api_key: str = "", profile: dict | None = None
) -> list[dict]:
    profile = profile or {}
    key = (api_key or profile.get("api_key") or "").strip()
    if not key:
        raise SearchError(
            "OpenCode Web Search requires a configured OpenCode provider. "
            "Configure it in Settings > Models."
        )
    console = str(profile.get("console_url") or "https://opencode.ai/console").rstrip("/")
    endpoint = console + "/api/websearch"
    headers = {
        "Authorization": f"Bearer {key}",
        "Accept": "application/json",
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
    }
    org_id = str(profile.get("org_id") or "").strip()
    if org_id:
        headers["x-org-id"] = org_id
    try:
        response = requests.post(
            endpoint,
            json={"query": query, "providerID": "opencode"},
            headers=headers,
            timeout=DEFAULT_TIMEOUT,
        )
    except requests.RequestException as exc:
        raise SearchError(f"network error contacting opencode console: {exc}") from exc
    try:
        data = response.json()
    except ValueError:
        data = None
    if response.status_code != 200:
        detail = ""
        if isinstance(data, dict):
            detail = str(data.get("message") or data.get("error") or "")
        if not detail:
            detail = (response.text or "").strip()[:300]
        if response.status_code in (401, 403):
            raise SearchError(
                f"OpenCode Console rejected the configured provider token "
                f"(HTTP {response.status_code}): {detail}"
            )
        if response.status_code == 404:
            raise SearchError(
                "OpenCode Console returned HTTP 404: hosted web search is not enabled "
                "for this OpenCode account/workspace (or the Console endpoint is unavailable). "
                "Enable Hosted Web Search in OpenCode Console and test again."
            )
        if response.status_code == 429:
            raise SearchError(f"OpenCode Web Search rate limited (HTTP 429): {detail}")
        raise SearchError(
            f"OpenCode Web Search returned HTTP {response.status_code}: {detail}"
        )
    if not isinstance(data, dict):
        raise SearchError("OpenCode Web Search returned an invalid response")
    if data.get("providerID") not in (None, "opencode"):
        raise SearchError(
            f"OpenCode Web Search answered with provider {data.get('providerID')} "
            "instead of opencode"
        )
    results = []
    for item in data.get("results") or []:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        published = ""
        time_info = item.get("time")
        if isinstance(time_info, dict) and time_info.get("published"):
            try:
                published = datetime.fromtimestamp(
                    float(time_info["published"]) / 1000, tz=timezone.utc
                ).isoformat()
            except (TypeError, ValueError, OverflowError, OSError):
                published = str(time_info.get("published"))
        content = _clip(item.get("content"), 4000)
        results.append({
            "title": str(item.get("title") or item.get("url")),
            "url": str(item.get("url")),
            "description": _clip(content, 800),
            "content": content,
            "published": published,
            "engine": "opencode",
        })
        if len(results) >= limit:
            break
    return results


ADAPTERS = {
    "exa": search_exa,
    "firecrawl": search_firecrawl,
    "parallel": search_parallel,
    "tavily": search_tavily,
    "tinyfish": search_tinyfish,
    "keenable": search_keenable,
    "ddgs": search_ddgs,
    "brave": search_brave,
}


def execute_engine(
    engine_id: str,
    query: str,
    limit: int,
    config: dict | None = None,
    llm_config: dict | None = None,
    *,
    key_override: str | None = None,
) -> list[dict]:
    """Run one engine without checking enabled; useful for Settings > Test."""
    engine_id = str(engine_id or "").strip().lower()
    if engine_id not in ENGINE_DEF_MAP:
        raise SearchError(f"unknown search engine '{engine_id}'")
    query = str(query or "").strip()
    if not query:
        raise SearchError("query is required")
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = 5
    limit = max(1, min(20, limit))
    config = config or load_config()
    entry = ((config.get("engines") or {}).get(engine_id) or {})
    api_key = (
        str(key_override).strip()
        if key_override is not None
        else str(entry.get("api_key") or "").strip()
    )
    if engine_id == "deepseek":
        profile = find_deepseek_profile(llm_config or {})
        if not profile:
            raise SearchError(
                "DeepSeek search requires a configured DeepSeek provider in Settings > Models "
                "(API key and base URL)."
            )
        return search_deepseek(query, limit, api_key=profile["api_key"], profile=profile)
    if engine_id == "opencode":
        profile = find_opencode_profile(llm_config or {}, entry)
        if not profile:
            raise SearchError(
                "OpenCode Web Search requires a configured OpenCode provider in "
                "Settings > Models."
            )
        return search_opencode(query, limit, api_key=profile["api_key"], profile=profile)
    if engine_id == "brave" and not api_key:
        raise SearchError(
            "Brave Search requires a Brave Search API key. Configure it in Settings > Search engine."
        )
    return ADAPTERS[engine_id](query, limit, api_key=api_key)


def search_enabled(
    engine_id: str,
    query: str,
    limit: int,
    config: dict | None = None,
    llm_config: dict | None = None,
) -> list[dict]:
    engine_id = str(engine_id or "").strip().lower()
    if engine_id not in ENGINE_DEF_MAP:
        raise SearchError(f"unknown search engine '{engine_id}'")
    config = config or load_config()
    status = engine_status(engine_id, config, llm_config or {})
    if not status.get("enabled"):
        raise SearchError(
            f"search engine '{engine_id}' is disabled. "
            "Enable it in Settings > Search engine or choose another available engine."
        )
    if not status.get("ready"):
        raise SearchError(
            f"search engine '{engine_id}' is not available: {status.get('detail') or 'not ready'}"
        )
    return execute_engine(
        engine_id, query, limit, config=config, llm_config=llm_config or {}
    )


def format_results(engine_id: str, query: str, results: list[dict]) -> str:
    if not results:
        return (
            f"No web search results for '{query}' using {engine_id}. "
            "Try a different query or call websearch(engine=\"list_engines\") "
            "to choose another enabled engine."
        )
    lines = [f"Web search results for '{query}' using {engine_id}:"]
    for index, item in enumerate(results, 1):
        lines.append(f"\n{index}. {item.get('title') or item.get('url')}")
        if item.get("description"):
            lines.append(f"   {item['description']}")
        if item.get("published"):
            lines.append(f"   Published: {item['published']}")
        lines.append(f"   {item['url']}")
    return "\n".join(lines)
