"""Deterministic passive subdomain collection.

Every source here is queried and parsed with fixed rules: no LLM and no human
interpretation. The module never writes to the inventory; Save is handled by
the tool service after the user explicitly asks for it.
"""

from __future__ import annotations

import json
import re
import socket
import ssl
import threading
import warnings
from concurrent.futures import (
    FIRST_COMPLETED,
    ThreadPoolExecutor,
    wait,
)
from urllib.parse import urlparse

import requests

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json,text/html;q=0.9,*/*;q=0.8",
}
TIMEOUT = 15
MAX_NAMES = 6000
_HOST_RE = re.compile(
    r"(?i)(?:[a-z0-9](?:[a-z0-9-]{0,62})\.)+[a-z]{2,63}"
)

_local = threading.local()


def _resolver():
    resolver = getattr(_local, "resolver", None)
    if resolver is None:
        import dns.resolver

        resolver = dns.resolver.Resolver()
        resolver.timeout = 1.5
        resolver.lifetime = 2.5
        _local.resolver = resolver
    return resolver


def root_domain(value: str) -> str:
    raw = str(value or "").strip()
    if "://" in raw:
        raw = urlparse(raw).hostname or raw
    raw = raw.lower().strip(".")
    try:
        from src.machines import domain_db

        info = domain_db.load_domain_info(raw)
        if info and info.get("parent"):
            return str(info["parent"]).lower().strip(".")
    except Exception:
        pass
    try:
        from inventory_store import _infer_root

        return _infer_root(raw).lower().strip(".")
    except Exception:
        return raw


def _clean(name: str, root: str) -> str:
    name = str(name or "").strip().lower().rstrip(".")
    if name.startswith("*."):
        name = name[2:]
    if not name or "@" in name or "/" in name or " " in name:
        return ""
    if name == root or not name.endswith(f".{root}"):
        return ""
    labels = name.split(".")
    if any(not label or label.startswith("_") for label in labels):
        return ""
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", name):
        return ""
    return name


def _extract_hosts(text: str, root: str) -> set[str]:
    names: set[str] = set()
    for match in _HOST_RE.finditer(str(text or "")):
        name = _clean(match.group(0), root)
        if name:
            names.add(name)
    return names


def _get(url: str, timeout: int = TIMEOUT) -> str:
    kwargs = {
        "headers": HEADERS,
        "timeout": timeout,
        "proxies": {"http": "", "https": ""},
    }
    try:
        response = requests.get(url, **kwargs)
    except (requests.exceptions.SSLError, OSError):
        # Some hosts (and root sessions with a different CA store) reject the
        # default CA bundle. Passive sources are public read-only endpoints,
        # so retry without certificate verification instead of losing the
        # whole source.
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            response = requests.get(url, verify=False, **kwargs)
    response.raise_for_status()
    return response.text


def _get_json(url: str, timeout: int = TIMEOUT):
    return json.loads(_get(url, timeout=timeout))


def _crt_sh(root: str) -> set[str]:
    rows = _get_json(
        f"https://crt.sh/?q=%25.{root}&output=json", timeout=25
    )
    names: set[str] = set()
    for row in rows if isinstance(rows, list) else []:
        for key in ("name_value", "common_name"):
            for value in str(row.get(key) or "").splitlines():
                name = _clean(value, root)
                if name:
                    names.add(name)
    return names


def _certspotter(root: str) -> set[str]:
    rows = _get_json(
        "https://api.certspotter.com/v1/issuances"
        f"?domain={root}&include_subdomains=true&expand=dns_names"
    )
    names: set[str] = set()
    for row in rows if isinstance(rows, list) else []:
        for value in row.get("dns_names") or []:
            name = _clean(value, root)
            if name:
                names.add(name)
    return names


def _otx(root: str) -> set[str]:
    data = _get_json(
        "https://otx.alienvault.com/api/v1/indicators/domain/"
        f"{root}/passive_dns"
    )
    names: set[str] = set()
    for row in data.get("passive_dns") or []:
        name = _clean(row.get("hostname") or "", root)
        if name:
            names.add(name)
    return names


def _rapiddns(root: str) -> set[str]:
    return _extract_hosts(
        _get(f"https://rapiddns.io/subdomain/{root}?full=1"), root
    )


def _hackertarget(root: str) -> set[str]:
    text = _get(f"https://api.hackertarget.com/hostsearch/?q={root}")
    names: set[str] = set()
    for line in text.splitlines():
        if not line or "," not in line:
            continue
        name = _clean(line.split(",", 1)[0], root)
        if name:
            names.add(name)
    return names


def _anubis(root: str) -> set[str]:
    data = _get_json(f"https://jldc.me/anubis/subdomains/{root}")
    names: set[str] = set()
    for value in data if isinstance(data, list) else []:
        name = _clean(value, root)
        if name:
            names.add(name)
    return names


def _wayback(root: str) -> set[str]:
    rows = _get_json(
        "https://web.archive.org/cdx/search/cdx"
        f"?url=*.{root}/*&output=json&fl=original"
        "&collapse=urlkey&limit=2000",
        timeout=20,
    )
    names: set[str] = set()
    for row in rows[1:] if isinstance(rows, list) else []:
        if not row:
            continue
        host = urlparse(str(row[0])).hostname or ""
        name = _clean(host, root)
        if name:
            names.add(name)
    return names


def _commoncrawl(root: str) -> set[str]:
    collections = _get_json(
        "https://index.commoncrawl.org/collinfo.json", timeout=10
    )
    if not isinstance(collections, list) or not collections:
        return set()
    index = str(collections[0].get("id") or "")
    if not index:
        return set()
    text = _get(
        f"https://index.commoncrawl.org/{index}-index"
        f"?url=*.{root}/*&output=json&fl=url&limit=1000",
        timeout=20,
    )
    names: set[str] = set()
    for line in text.splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        host = urlparse(str(row.get("url") or "")).hostname or ""
        name = _clean(host, root)
        if name:
            names.add(name)
    return names


def _dns_records(root: str) -> set[str]:
    names: set[str] = set()
    for record_type in ("NS", "MX", "TXT"):
        try:
            answers = _resolver().resolve(root, record_type)
        except Exception:
            continue
        for answer in answers:
            value = str(answer)
            if record_type == "MX":
                value = value.split()[-1]
            names.update(_extract_hosts(value, root))
    return names


def _tls_names(host: str) -> set[str]:
    try:
        from cryptography import x509

        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        with socket.create_connection((host, 443), timeout=3) as sock:
            with context.wrap_socket(sock, server_hostname=host) as tls:
                certificate = tls.getpeercert(binary_form=True)
        if not certificate:
            return set()
        parsed = x509.load_der_x509_certificate(certificate)
        extension = parsed.extensions.get_extension_for_class(
            x509.SubjectAlternativeName
        )
        return set(extension.value.get_values_for_type(x509.DNSName))
    except Exception:
        return set()


def _resolve(name: str) -> str:
    try:
        answers = _resolver().resolve(name, "A")
        return str(next(iter(answers)))
    except Exception:
        return ""


def _reverse(ip: str) -> str:
    try:
        return socket.gethostbyaddr(ip)[0]
    except Exception:
        return ""


SOURCE_GROUPS = {
    "ct": [("crt.sh", _crt_sh), ("certspotter", _certspotter)],
    "pdns": [
        ("otx", _otx),
        ("rapiddns", _rapiddns),
        ("hackertarget", _hackertarget),
        ("anubis", _anubis),
    ],
    "archives": [("wayback", _wayback), ("commoncrawl", _commoncrawl)],
    "dns": [("dns", _dns_records)],
}


def _parallel(items, function, workers, stop_event):
    """Run ``function`` over items and return ``(item, result, error)`` tuples.

    The wait loop checks ``stop_event`` every 200 ms so Stop returns promptly
    instead of waiting for slow HTTP/DNS workers to time out.
    """
    items = list(items)
    if not items:
        return []
    executor = ThreadPoolExecutor(max_workers=workers)
    future_map = {
        executor.submit(function, item): item for item in items
    }
    pending = set(future_map)
    results = []
    try:
        while pending:
            if stop_event is not None and stop_event.is_set():
                break
            done, pending = wait(
                pending, timeout=0.2, return_when=FIRST_COMPLETED
            )
            for future in done:
                item = future_map[future]
                try:
                    results.append((item, future.result(), None))
                except Exception as exc:  # noqa: BLE001 - isolate task failure
                    results.append((item, None, str(exc)))
    finally:
        executor.shutdown(wait=False, cancel_futures=True)
    return results


def collect(
    domain: str,
    sources: set[str] | list[str] | None = None,
    stop_event=None,
    on_source=None,
):
    """Collect subdomains from deterministic passive sources.

    ``on_source(label, entries, error, total)`` is called as soon as each
    source finishes, where ``entries`` contains only subdomains not emitted
    before (``{"name", "ip"}``).

    Returns ``(root, results, errors)`` where results is a sorted list of
    ``{"name", "ip", "sources"}`` dictionaries.
    """
    root = root_domain(domain)
    enabled = {str(item) for item in (sources or SOURCE_GROUPS.keys())}
    names: dict[str, set[str]] = {}
    ips: dict[str, str] = {}
    emitted: set[str] = set()
    errors: list[str] = []

    def stopped() -> bool:
        return stop_event is not None and stop_event.is_set()

    def resolve_all(pending_names: list[str]) -> dict[str, str]:
        found: dict[str, str] = {}
        if not pending_names or stopped():
            return found
        for name, ip, _error in _parallel(
            pending_names, _resolve, 40, stop_event
        ):
            if ip:
                found[name] = str(ip)
        return found

    def emit_source(label: str, values, error: str = "") -> None:
        if stopped():
            return
        cleaned = sorted(
            {
                name
                for name in (_clean(value, root) for value in (values or set()))
                if name
            }
        )
        for name in cleaned:
            names.setdefault(name, set()).add(label)
        new_names = [name for name in cleaned if name not in emitted]
        emitted.update(new_names)
        if new_names:
            ips.update(resolve_all(new_names))
        if stopped():
            return
        entries = [
            {"name": name, "ip": ips.get(name, "")} for name in new_names
        ]
        if on_source is not None:
            on_source(label, entries, error, len(cleaned))

    tasks: list[tuple[str, object]] = []
    for group, functions in SOURCE_GROUPS.items():
        if group not in enabled:
            continue
        tasks.extend(functions)

    if tasks and not stopped():
        executor = ThreadPoolExecutor(max_workers=6)
        future_map = {
            executor.submit(function, root): label
            for label, function in tasks
        }
        pending = set(future_map)
        try:
            while pending and not stopped():
                done, pending = wait(
                    pending, timeout=0.2, return_when=FIRST_COMPLETED
                )
                for future in done:
                    if stopped():
                        break
                    label = future_map[future]
                    error = ""
                    try:
                        values = future.result()
                    except Exception as exc:  # noqa: BLE001 - source isolation
                        values = set()
                        error = str(exc)
                        errors.append(f"{label}: {error}")
                    emit_source(label, values, error)
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    if "tls" in enabled and names and not stopped():
        tls_hosts = [root] + [
            name for name in names if ips.get(name)
        ][:60]
        tls_values: set[str] = set()
        for _host, values, _error in _parallel(
            tls_hosts, _tls_names, 20, stop_event
        ):
            tls_values.update(values or set())
        emit_source("tls", tls_values, "")

    if "reverse" in enabled and ips and not stopped():
        unique_ips = sorted(set(ips.values()))[:200]
        reverse_values: set[str] = set()
        for _ip, value, _error in _parallel(
            unique_ips, _reverse, 40, stop_event
        ):
            name = _clean(str(value or ""), root)
            if name:
                reverse_values.add(name)
        emit_source("ptr", reverse_values, "")

    results = [
        {
            "name": name,
            "ip": ips.get(name, ""),
            "sources": sorted(names[name]),
        }
        for name in sorted(names)
    ]
    return root, results, errors
