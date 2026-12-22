"""Repeater: resend an edited HTTP request through the internal proxy."""

from __future__ import annotations

import base64
import time
from typing import Iterable


def _headers(values: Iterable[object]) -> dict[str, str]:
    result: dict[str, str] = {}
    for item in values or []:
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            name = str(item[0] or "").strip()
            value = str(item[1] or "")
        else:
            continue
        if not name:
            continue
        lowered = name.lower()
        if lowered in ("content-length", "host", "connection"):
            continue
        result[name] = value
    return result


def send_request(
    method: str,
    url: str,
    headers: Iterable[object],
    body: str,
    proxy_url: str,
    ca_cert: str,
    timeout: float = 30.0,
    max_body: int = 2 * 1024 * 1024,
) -> dict:
    import requests

    method = str(method or "GET").upper()
    url = str(url or "").strip()
    if not url.lower().startswith(("http://", "https://")):
        return {"ok": False, "error": "URL must start with http:// or https://"}
    if not proxy_url:
        return {"ok": False, "error": "The recording proxy is not available."}

    proxies = {"http": proxy_url, "https": proxy_url}
    verify = ca_cert or True
    started = time.monotonic()
    try:
        response = requests.request(
            method,
            url,
            headers=_headers(headers),
            data=(body or "").encode("utf-8"),
            allow_redirects=False,
            timeout=timeout,
            proxies=proxies,
            verify=verify,
        )
    except requests.RequestException as exc:
        return {"ok": False, "error": str(exc)}
    duration_ms = int((time.monotonic() - started) * 1000)
    raw = response.content or b""
    truncated = len(raw) > max_body
    data = raw[:max_body]
    try:
        text = data.decode("utf-8")
        body_payload = {"text": text, "base64": False, "bytes": len(raw)}
    except UnicodeDecodeError:
        body_payload = {
            "text": base64.b64encode(data).decode("ascii"),
            "base64": True,
            "bytes": len(raw),
        }
    response_headers = [
        [str(name), str(value)]
        for name, value in response.raw.headers.items()
    ]
    return {
        "ok": True,
        "status": response.status_code,
        "reason": response.reason or "",
        "url": response.url,
        "headers": response_headers,
        "body": body_payload,
        "bytes": len(raw),
        "duration_ms": duration_ms,
        "truncated": truncated,
    }
