"""Deterministic XXH3 hashing of the effective model context.

The hash covers what the model would receive for the accumulated context:
the base system prompt, the active profile's skills block, and the canonical
conversation messages (internal ``_`` metadata is ignored). It intentionally
does not include the transient consultor/agent mode marker, so toggling the
secondary mode does not alter the accumulated context hash.
"""

from __future__ import annotations

import json

try:
    import xxhash
except Exception as exc:  # pragma: no cover - runtime dependency check
    xxhash = None
    _xxhash_error = exc


def xxh3_hex(data) -> str:
    if xxhash is None:  # pragma: no cover
        raise RuntimeError(
            "The 'xxhash' Python package is required for XXH3 context hashing"
        ) from _xxhash_error
    if isinstance(data, str):
        data = data.encode("utf-8", errors="replace")
    return xxhash.xxh3_64(data).hexdigest()


def canonical_messages(messages) -> list[dict]:
    out = []
    for message in messages or []:
        if not isinstance(message, dict):
            continue
        clean = {
            str(key): value
            for key, value in message.items()
            if not str(key).startswith("_")
        }
        out.append(clean)
    return out


def build_context_payload(messages, system_prompt: str, skills_block: str) -> dict:
    prompt = str(system_prompt or "").rstrip()
    block = str(skills_block or "").strip()
    if block:
        prompt = f"{prompt}\n\n{block}" if prompt else block
    return {
        "system_prompt": prompt,
        "messages": canonical_messages(messages),
    }


def hash_payload(payload: dict) -> str:
    raw = json.dumps(
        payload,
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
        default=str,
    )
    return xxh3_hex(raw)


def compute_context_hash(messages, system_prompt: str, skills_block: str) -> str:
    return hash_payload(build_context_payload(messages, system_prompt, skills_block))
