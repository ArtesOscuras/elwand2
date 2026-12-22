"""Context-window usage calculation, ported from the original Elwand app.

The original GUI shows ``Agent (N%)>`` / ``Consultor (N%)>`` in the prompt
label:

* ``N`` is ``used * 100 // limit`` (integer floor), forced to at least 1 when
  there is any usage and capped at 99.
* ``used`` is the last API ``prompt_tokens`` value when the provider reports
  it; otherwise it is estimated from the conversation JSON as ``len // 4``
  (minimum 1).
* ``limit`` comes from the active provider's ``context_limit`` override, the
  model context catalog / known-model table, or the real Ollama server
  context (with a 15s background-refreshed cache).
"""

from __future__ import annotations

import json
import threading
import time


_MODEL_CONTEXT_LIMITS = {
    "gpt-4o": 128000, "gpt-4o-mini": 128000, "gpt-4-turbo": 128000,
    "gpt-4": 8192, "gpt-3.5-turbo": 16385, "o1": 200000,
    "o1-mini": 128000, "o3-mini": 200000,
    "claude-3-opus": 200000, "claude-3-sonnet": 200000,
    "claude-3-haiku": 200000, "claude-3.5-sonnet": 200000,
    "claude-3.5-haiku": 200000, "claude-3.7-sonnet": 200000,
    "deepseek-chat": 1000000, "deepseek-v3": 200000,
    "deepseek-r1": 200000, "deepseek-v4": 1000000,
    "deepseek-v4-flash": 1000000, "deepseek-v4-pro": 1000000,
    "gemini-pro": 128000, "gemini-1.5-pro": 2097152,
    "gemini-1.5-flash": 1048576, "gemini-2.0-flash": 1048576,
    "llama3": 8192, "llama3.1": 128000, "llama3.2": 128000,
    "llama3.3": 128000, "llama4": 128000,
    "mistral": 32768, "mixtral": 32768,
    "qwen": 128000, "qwen2": 128000, "qwen2.5": 128000,
}
_DEFAULT_CONTEXT_LIMIT = 128000
_OLLAMA_CTX_TTL = 15

_ollama_lock = threading.Lock()
_ollama_ctx_cache: dict[str, tuple[int, float]] = {}
_ollama_ctx_refreshing: set[str] = set()


def _positive_int(value):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def estimate_tokens(messages) -> int:
    """Same approximation as the original Elwand app."""
    try:
        text = json.dumps(messages, default=str)
    except Exception:
        text = str(messages)
    return max(1, len(text) // 4)


def _active_model():
    try:
        from src.llm import config as llm_config

        config = llm_config.load()
        pid = str(config.get("active_provider") or "")
        active_models = config.get("active_models") or {}
        providers = config.get("providers") or {}
        provider = providers.get(pid) or {}
        name = active_models.get(pid) or None
        if not name:
            models = provider.get("models") or []
            name = models[0] if models else None
        override = provider.get("context_limit")
        base_url = str(provider.get("base_url") or "")
        return pid, name, override, base_url
    except Exception:
        return "", None, None, ""


def _refresh_ollama_context(key: str, base_url: str, name: str) -> None:
    with _ollama_lock:
        if key in _ollama_ctx_refreshing:
            return
        _ollama_ctx_refreshing.add(key)

    def _run():
        from src.llm import ollama

        try:
            _source, value = ollama.resolve_context(base_url, name)
        except Exception:
            value = None
        if not value:
            value = ollama.DEFAULT_CONTEXT
        with _ollama_lock:
            _ollama_ctx_cache[key] = (int(value), time.time())
            _ollama_ctx_refreshing.discard(key)

    threading.Thread(target=_run, daemon=True).start()


def _ollama_context(base_url: str, name: str):
    """Cached server-side context for an Ollama model (refresh in background)."""
    if not name:
        return None
    key = f"{base_url}|{name}"
    now = time.time()
    with _ollama_lock:
        entry = _ollama_ctx_cache.get(key)
        if entry is not None and now - entry[1] < _OLLAMA_CTX_TTL:
            return entry[0]
    _refresh_ollama_context(key, base_url, name)
    return entry[0] if entry is not None else None


def get_model_context_limit() -> int:
    pid, name, override, base_url = _active_model()
    try:
        from src.llm import ollama

        if ollama.is_ollama_base(base_url, pid):
            # A context_limit override is enforced by a context-pinned model
            # (see LLMClient._apply_ollama_context), so it takes precedence.
            value = _positive_int(override)
            if value:
                return value
            # Otherwise use the context the server will really apply; Ollama's
            # OpenAI endpoint ignores num_ctx and defaults to a smaller window.
            context = _ollama_context(base_url, name)
            if context:
                return int(context)
            return int(getattr(ollama, "DEFAULT_CONTEXT", 4096))
    except Exception:
        pass
    value = _positive_int(override)
    if value:
        return value
    if name:
        try:
            from src.llm import models_catalog

            limit = models_catalog.lookup_context_limit(name)
            if limit:
                return int(limit)
        except Exception:
            pass
        name_lower = str(name).lower()
        if name_lower in _MODEL_CONTEXT_LIMITS:
            return _MODEL_CONTEXT_LIMITS[name_lower]
        for key, limit in _MODEL_CONTEXT_LIMITS.items():
            if key in name_lower:
                return limit
    return _DEFAULT_CONTEXT_LIMIT


def compute_context_usage(messages, total_api_tokens=0) -> dict:
    limit = get_model_context_limit()
    api = _positive_int(total_api_tokens) or 0
    estimated = estimate_tokens(messages or [])
    used = api if api > 0 else estimated
    if limit <= 0:
        pct = None
    else:
        pct = (used * 100) // limit
        if used > 0 and pct == 0:
            pct = 1
        pct = min(99, pct)
    return {
        "context_pct": pct,
        "context_limit": limit,
        "tokens": api,
        "estimated_tokens": estimated,
        "used_tokens": used,
    }
