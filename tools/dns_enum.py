#!/usr/bin/env python3
"""Standalone async DNS enumerator for Elwand experiments.

This is intentionally not wired into Elwand yet. It uses dnspython directly
against upstream DNS servers, never through the systemd-resolved stub, so it
has its own timeout, retry, concurrency and rate-limit policy.

Examples:
    python3 tools/dns_enum.py -d example.com -w subdomains.txt
    python3 tools/dns_enum.py -d example.com -w subdomains.txt --wildcard
    python3 tools/dns_enum.py -d example.com -w - --resolver 1.1.1.1 --verbose
"""

from __future__ import annotations

import argparse
import asyncio
import ipaddress
import math
import os
import random
import sys
import time
import uuid
from collections import OrderedDict, deque
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Iterable

try:
    import dns.asyncresolver
    import dns.exception
    import dns.resolver
except ImportError:  # pragma: no cover - environment error
    print(
        "dnspython is required. Run this with the Elwand Python environment, "
        "for example:\n"
        "  python3 tools/dns_enum.py ...",
        file=sys.stderr,
    )
    raise SystemExit(2)


DEFAULT_TIMEOUT = 1.0
DEFAULT_MAX_TIMEOUT = 5.0
DEFAULT_RETRIES = 2
DEFAULT_CONCURRENCY = 64
DEFAULT_RATE = 75.0
DEFAULT_SERVER_RATE = 7.5
DEFAULT_SERVER_INFLIGHT = 2
DEFAULT_CACHE_SIZE = 8192
DEFAULT_NEGATIVE_TTL = 60
DEFAULT_PORT = 53
RETRYABLE = {"timeout", "servfail", "refused", "error"}
PUBLIC_PROVIDERS: dict[str, list[str]] = {
    # Unfiltered variants only. Filtering resolvers can hide subdomains or
    # return block-page IPs, so they are deliberately avoided here.
    "Google": ["8.8.8.8", "8.8.4.4"],
    "Cloudflare": ["1.1.1.1", "1.0.0.1"],
    "Quad9": ["9.9.9.10", "149.112.112.10"],
    "OpenDNS": ["208.67.222.2", "208.67.220.2"],
    "AdGuard": ["94.140.14.140", "94.140.14.141"],
    "Verisign": ["64.6.64.6", "64.6.65.6"],
    "HurricaneElectric": ["74.82.42.42"],
    "ControlD": ["76.76.2.0", "76.76.10.0"],
}
# Per-provider safe budgets in queries per minute. These are ceilings, never
# targets: losing providers lowers the total capacity instead of redirecting
# their quota to the remaining providers.
#
# Conservative defaults from isolated calibration runs (120 s per provider,
# fresh random labels): 600 q/min aggregate for two-endpoint providers and
# 450 q/min for single-endpoint providers. Endpoint caps still apply inside
# each provider, so losing one IP reduces that provider's capacity too.
DEFAULT_PROVIDER_RATES_QPM: dict[str, float] = {
    "ISP": 600.0,
    "Google": 600.0,
    "Cloudflare": 600.0,
    "Quad9": 600.0,
    "OpenDNS": 600.0,
    "AdGuard": 600.0,
    "Verisign": 600.0,
    "HurricaneElectric": 450.0,
    "ControlD": 600.0,
}
# Optional per-server rate overrides in queries/second. Empty means use the
# global --server-rate value. Can be extended with --server-rate-map.
DEFAULT_SERVER_RATES: dict[str, float] = {}


@dataclass
class DnsResult:
    status: str
    addresses: tuple[str, ...] = ()
    error: str = ""
    attempts: int = 0
    rtt_ms: float = 0.0
    cached: bool = False
    ttl: int = 0
    server: str = ""


@dataclass
class Stats:
    processed: int = 0
    found: int = 0
    filtered: int = 0
    nxdomain: int = 0
    noanswer: int = 0
    timeouts: int = 0
    servfail: int = 0
    refused: int = 0
    errors: int = 0
    retries: int = 0
    pending: int = 0
    recovered: int = 0
    cache_hits: int = 0
    query_attempts: int = 0
    rtt_sum: float = 0.0
    rtt_count: int = 0
    started: float = field(default_factory=time.monotonic)

    @property
    def elapsed(self) -> float:
        return max(0.0, time.monotonic() - self.started)

    @property
    def avg_rtt_ms(self) -> float:
        return self.rtt_sum / self.rtt_count if self.rtt_count else 0.0

    @property
    def qps(self) -> float:
        elapsed = self.elapsed
        return self.processed / elapsed if elapsed else 0.0


class TTLCache:
    def __init__(self, max_size: int):
        self.max_size = max(1, max_size)
        self._data: OrderedDict[tuple[str, str], tuple[float, DnsResult]] = (
            OrderedDict()
        )

    def get(self, key: tuple[str, str]) -> DnsResult | None:
        item = self._data.get(key)
        if item is None:
            return None
        expires, result = item
        if time.monotonic() >= expires:
            self._data.pop(key, None)
            return None
        self._data.move_to_end(key)
        return replace(result, cached=True)

    def set(self, key: tuple[str, str], result: DnsResult, ttl: int) -> None:
        if len(self._data) >= self.max_size:
            self._data.popitem(last=False)
        self._data[key] = (time.monotonic() + max(1, ttl), result)


class TokenBucket:
    """Ordered leaky-bucket rate limiter. rate <= 0 means unlimited.

    Each caller reserves its own send time while holding the lock, then
    sleeps until that time. This avoids waking every waiter on each token.
    """

    def __init__(self, rate: float):
        self.rate = max(0.0, float(rate))
        self._next = time.monotonic()
        self._lock = asyncio.Lock()

    @property
    def qpm(self) -> float:
        return self.rate * 60.0

    async def acquire(self) -> None:
        rate = self.rate
        if rate <= 0:
            return
        async with self._lock:
            now = time.monotonic()
            if self._next < now:
                self._next = now
            wait = self._next - now
            self._next = max(self._next, now) + 1.0 / rate
        if wait > 0:
            await asyncio.sleep(wait)


@dataclass
class ProviderState:
    """Independent rate budget and rolling stats for one DNS provider."""

    name: str
    rate: TokenBucket
    qpm_cap: float = 0.0
    servers: list["ServerState"] = field(default_factory=list)
    attempts: int = 0
    successes: int = 0
    timeouts: int = 0
    errors: int = 0
    rtt_sum: float = 0.0
    rtt_count: int = 0
    started: float = field(default_factory=time.monotonic)
    recent: deque[float] = field(default_factory=deque)
    peak_qpm_1m: float = 0.0

    def active_servers(self, now: float) -> list["ServerState"]:
        return [s for s in self.servers if s.cooldown_until <= now]

    def capacity_qps(self, now: float) -> float:
        active = self.active_servers(now)
        if not active:
            return 0.0
        endpoint_rates = [s.rate.rate for s in active]
        if any(rate <= 0 for rate in endpoint_rates):
            endpoint_capacity = math.inf
        else:
            endpoint_capacity = sum(endpoint_rates)
        if self.qpm_cap > 0:
            provider_capacity = self.qpm_cap / 60.0
            return min(provider_capacity, endpoint_capacity)
        return endpoint_capacity

    def configured_qpm(self, now: float) -> float:
        if self.qpm_cap > 0:
            return self.qpm_cap
        capacity = self.capacity_qps(now)
        return capacity * 60.0 if math.isfinite(capacity) else 0.0

    @property
    def observed_qpm(self) -> float:
        elapsed = max(0.001, time.monotonic() - self.started)
        return self.attempts * 60.0 / elapsed

    @property
    def error_count(self) -> int:
        return self.timeouts + self.errors

    def reset_stats(self) -> None:
        self.attempts = 0
        self.successes = 0
        self.timeouts = 0
        self.errors = 0
        self.rtt_sum = 0.0
        self.rtt_count = 0
        self.started = time.monotonic()
        self.recent.clear()
        self.peak_qpm_1m = 0.0

    def observe(self, status: str, rtt_ms: float, now: float) -> None:
        self.attempts += 1
        self.rtt_sum += rtt_ms
        self.rtt_count += 1
        if status in {"ok", "nxdomain", "noanswer"}:
            self.successes += 1
        elif status == "timeout":
            self.timeouts += 1
        else:
            self.errors += 1
        self.recent.append(now)
        cutoff = now - 60.0
        while self.recent and self.recent[0] < cutoff:
            self.recent.popleft()
        if len(self.recent) > self.peak_qpm_1m:
            self.peak_qpm_1m = float(len(self.recent))


@dataclass
class ServerState:
    provider: str
    address: str
    rate: TokenBucket
    provider_state: ProviderState | None = None
    inflight: int = 0
    failures: int = 0
    successes: int = 0
    cooldown_until: float = 0.0
    last_rtt_ms: float = 0.0


class ServerPool:
    """Track health, per-provider budgets and per-endpoint rate limits.

    Provider budgets are absolute ceilings. Removing a provider never raises
    the budget of the remaining providers: the effective global rate is capped
    by the sum of the active provider budgets.
    """

    def __init__(
        self,
        specs: list[tuple[str, str]],
        server_rate: float,
        server_rates: dict[str, float] | None = None,
        provider_rates_qpm: dict[str, float] | None = None,
        max_inflight: int = DEFAULT_SERVER_INFLIGHT,
    ):
        self.servers: list[ServerState] = []
        self.provider_states: dict[str, ProviderState] = {}
        self.max_inflight = max(1, int(max_inflight))
        rates = dict(DEFAULT_SERVER_RATES)
        if server_rates:
            rates.update(server_rates)
        provider_rates = {
            str(name).strip().lower(): float(qpm)
            for name, qpm in DEFAULT_PROVIDER_RATES_QPM.items()
        }
        if provider_rates_qpm:
            provider_rates.update(
                {
                    str(name).strip().lower(): float(qpm)
                    for name, qpm in provider_rates_qpm.items()
                }
            )
        seen: set[str] = set()
        for provider, address in specs:
            if address in seen:
                continue
            seen.add(address)
            pstate = self.provider_states.get(provider)
            if pstate is None:
                qpm = provider_rates.get(provider.lower())
                if qpm is not None and qpm > 0:
                    provider_bucket = TokenBucket(qpm / 60.0)
                    provider_qpm = qpm
                else:
                    provider_bucket = TokenBucket(0.0)
                    provider_qpm = 0.0
                pstate = ProviderState(
                    name=provider,
                    rate=provider_bucket,
                    qpm_cap=provider_qpm,
                )
                self.provider_states[provider] = pstate
            rate = rates.get(address, server_rate)
            server = ServerState(
                provider=provider,
                address=address,
                rate=TokenBucket(rate),
                provider_state=pstate,
            )
            pstate.servers.append(server)
            self.servers.append(server)
        self._rr = 0
        self.server_rate = server_rate
        self._cond = asyncio.Condition()

    def providers(self) -> dict[str, list[ServerState]]:
        return {
            name: list(state.servers)
            for name, state in self.provider_states.items()
        }

    def active_count(self) -> int:
        now = time.monotonic()
        return sum(1 for s in self.servers if s.cooldown_until <= now)

    def capacity_qps(self, now: float | None = None) -> float:
        now = time.monotonic() if now is None else now
        total = 0.0
        for state in self.provider_states.values():
            cap = state.capacity_qps(now)
            if math.isinf(cap):
                return math.inf
            total += cap
        return total

    def effective_capacity_qps(
        self, global_rate: float, now: float | None = None
    ) -> float:
        pool_cap = self.capacity_qps(now)
        if global_rate > 0:
            return min(float(global_rate), pool_cap)
        return pool_cap

    async def acquire(
        self,
        exclude: set[str] | None = None,
        stop_event: asyncio.Event | None = None,
    ) -> ServerState | None:
        """Wait until a server has a slot, then reserve it.

        Waiting here avoids turning temporary saturation with fewer providers
        into retries or bursts against the remaining servers.
        """
        exclude = exclude or set()
        async with self._cond:
            while True:
                if stop_event is not None and stop_event.is_set():
                    return None
                now = time.monotonic()
                healthy = [
                    s
                    for s in self.servers
                    if s.cooldown_until <= now
                    and s.inflight < self.max_inflight
                ]
                preferred = [
                    s for s in healthy if s.address not in exclude
                ]
                candidates = preferred or healthy
                if candidates:
                    self._rr += 1
                    start = self._rr % len(candidates)
                    rotated = candidates[start:] + candidates[:start]
                    server = min(
                        rotated,
                        key=lambda s: (
                            s.inflight,
                            s.failures,
                            s.last_rtt_ms,
                        ),
                    )
                    server.inflight += 1
                    return server
                future = [
                    s.cooldown_until
                    for s in self.servers
                    if s.cooldown_until > now
                ]
                delay = 0.25
                if future:
                    delay = max(
                        0.01, min(0.25, min(future) - now)
                    )
                try:
                    await asyncio.wait_for(
                        self._cond.wait(), timeout=delay
                    )
                except asyncio.TimeoutError:
                    pass

    async def release(
        self, server: ServerState, status: str, rtt_ms: float
    ) -> bool:
        async with self._cond:
            server.inflight = max(0, server.inflight - 1)
            if status in {"cancelled", "stopped"}:
                self._cond.notify_all()
                return False
            server.last_rtt_ms = rtt_ms
            if server.provider_state is not None:
                server.provider_state.observe(
                    status, rtt_ms, time.monotonic()
                )
            cooled = False
            if status in {"ok", "nxdomain", "noanswer"}:
                server.successes += 1
                server.failures = 0
                server.cooldown_until = 0.0
            elif status in RETRYABLE:
                server.failures += 1
                if server.failures >= 2:
                    cooldown = min(
                        30.0, float(2 ** min(server.failures, 4))
                    )
                    server.cooldown_until = time.monotonic() + cooldown
                    cooled = True
            self._cond.notify_all()
            return cooled

    def earliest_cooldown(self) -> float | None:
        now = time.monotonic()
        future = [
            s.cooldown_until
            for s in self.servers
            if s.cooldown_until > now
        ]
        return min(future) if future else None

    def status_line(self) -> str:
        parts = []
        now = time.monotonic()
        for provider, servers in self.providers().items():
            active = sum(1 for s in servers if s.cooldown_until <= now)
            parts.append(f"{provider}:{active}/{len(servers)}")
        return " ".join(parts)

    def reset_stats(self) -> None:
        for state in self.provider_states.values():
            state.reset_stats()

    def budget_line(self) -> str:
        parts = []
        now = time.monotonic()
        for name, state in self.provider_states.items():
            active = len(state.active_servers(now))
            cap = state.configured_qpm(now)
            cap_label = f"{cap:.0f}/min" if cap > 0 else "unlimited"
            parts.append(
                f"{name}:{cap_label}({active}/{len(state.servers)})"
            )
        return " ".join(parts)

    def provider_summary_lines(self) -> list[str]:
        lines = []
        now = time.monotonic()
        for name, state in self.provider_states.items():
            cap = state.configured_qpm(now)
            cap_label = f"{cap:.0f}" if cap > 0 else "inf"
            avg_rtt = (
                state.rtt_sum / state.rtt_count
                if state.rtt_count
                else 0.0
            )
            lines.append(
                f"{name}: observed={state.observed_qpm:.0f}/min "
                f"peak_1m={state.peak_qpm_1m:.0f} cap={cap_label}/min "
                f"requests={state.attempts} ok={state.successes} "
                f"timeouts={state.timeouts} errors={state.errors} "
                f"rtt={avg_rtt:.0f}ms"
            )
        return lines


class AdaptiveGate:
    """Concurrency and rate limiter with AIMD feedback.

    Concurrency is reduced when queries fail and increased slowly after
    sustained success. The upstream defines the real capacity; this gate only
    avoids flooding it.
    """

    def __init__(
        self,
        max_concurrency: int,
        max_rate: float,
        min_concurrency: int = 1,
        adaptive: bool = True,
    ):
        self.max_concurrency = max(1, int(max_concurrency))
        self.min_concurrency = max(1, min(int(min_concurrency), self.max_concurrency))
        self.adaptive = adaptive
        self.limit = (
            min(self.max_concurrency, 16)
            if adaptive
            else self.max_concurrency
        )
        self.active = 0
        self.successes = 0
        self.recent: deque[bool] = deque(maxlen=200)
        self.cond = asyncio.Condition()
        initial_rate = max_rate
        if adaptive and max_rate > 0:
            initial_rate = max(1.0, max_rate * 0.5)
        self.rate = TokenBucket(initial_rate)
        self.max_rate = max(0.0, max_rate)
        self.min_rate = 1.0 if max_rate > 0 else 0.0
        self.last_adjust = 0.0
        self.adjust_interval = 0.5

    async def acquire(self) -> None:
        await self.rate.acquire()
        async with self.cond:
            await self.cond.wait_for(lambda: self.active < self.limit)
            self.active += 1

    async def release(self, status: str) -> None:
        async with self.cond:
            self.active = max(0, self.active - 1)
            if not self.adaptive:
                self.cond.notify_all()
                return
            retryable = status in RETRYABLE
            self.recent.append(not retryable)

            now = time.monotonic()
            if (
                len(self.recent) >= 50
                and now - self.last_adjust >= self.adjust_interval
            ):
                self.last_adjust = now
                error_rate = 1.0 - (
                    sum(self.recent) / len(self.recent)
                )
                if error_rate >= 0.20:
                    self.successes = 0
                    factor = 0.75 if error_rate >= 0.50 else 0.90
                    self.limit = max(
                        self.min_concurrency, int(self.limit * factor)
                    )
                    if self.max_rate > 0:
                        self.rate.rate = max(
                            self.min_rate, self.rate.rate * factor
                        )
                elif error_rate <= 0.05:
                    self.successes += 1
                    if self.successes >= 50:
                        self.successes = 0
                        self.limit = min(
                            self.max_concurrency, self.limit + 1
                        )
                        if self.max_rate > 0:
                            self.rate.rate = min(
                                self.max_rate, self.rate.rate + 5.0
                            )
            elif not retryable:
                self.successes += 1
                if self.successes >= 50:
                    self.successes = 0
                    self.limit = min(
                        self.max_concurrency, self.limit + 1
                    )
                    if self.max_rate > 0:
                        self.rate.rate = min(
                            self.max_rate, self.rate.rate + 5.0
                        )

            self.cond.notify_all()

    async def penalize(self, factor: float = 0.85) -> None:
        """Back off when a pool server enters cooldown."""
        if not self.adaptive:
            return
        async with self.cond:
            self.limit = max(self.min_concurrency, int(self.limit * factor))
            if self.max_rate > 0:
                self.rate.rate = max(self.min_rate, self.rate.rate * factor)
            self.cond.notify_all()


def _loopback(address: str) -> bool:
    try:
        return ipaddress.ip_address(address).is_loopback
    except ValueError:
        return address in {"localhost", "localhost."}


def _parse_resolv_conf(path: Path) -> list[str]:
    servers: list[str] = []
    try:
        with path.open(encoding="utf-8", errors="replace") as handle:
            for line in handle:
                parts = line.split()
                if len(parts) >= 2 and parts[0] == "nameserver":
                    server = parts[1].split("%", 1)[0]
                    if server and server not in servers:
                        servers.append(server)
    except OSError:
        pass
    return servers


def detect_isp_upstreams() -> list[str]:
    # systemd-resolved's "uplink" file contains the real upstream servers,
    # unlike /etc/resolv.conf which usually points at 127.0.0.53.
    candidates: list[str] = []
    for path in (
        Path("/run/systemd/resolve/resolv.conf"),
        Path("/etc/resolv.conf"),
    ):
        for server in _parse_resolv_conf(path):
            if not _loopback(server) and server not in candidates:
                candidates.append(server)
        if candidates:
            break
    return candidates


def build_server_specs(
    explicit: Iterable[str] | None,
    *,
    include_public: bool,
    exclude_providers: set[str] | None = None,
) -> list[tuple[str, str]]:
    specs: list[tuple[str, str]] = []
    seen: set[str] = set()
    excluded = {
        str(name).strip().lower()
        for name in (exclude_providers or set())
        if str(name).strip()
    }

    def add(provider: str, address: str) -> None:
        address = address.strip()
        if provider.strip().lower() in excluded:
            return
        if not address or address in seen:
            return
        seen.add(address)
        specs.append((provider, address))

    for address in detect_isp_upstreams():
        add("ISP", address)

    if include_public:
        for provider, addresses in PUBLIC_PROVIDERS.items():
            for address in addresses:
                add(provider, address)

    if explicit:
        for value in explicit:
            for item in str(value).split(","):
                if item.strip():
                    add("Custom", item.strip())

    return specs


def parse_server_rate_map(values: Iterable[str] | None) -> dict[str, float]:
    rates: dict[str, float] = {}
    for value in values or []:
        for item in str(value).split(","):
            item = item.strip()
            if not item:
                continue
            if "=" not in item:
                raise ValueError(f"Invalid server rate map entry: {item!r}")
            address, raw_rate = item.split("=", 1)
            address = address.strip()
            if not address:
                raise ValueError(f"Invalid server rate map entry: {item!r}")
            try:
                rate = float(raw_rate)
            except ValueError as exc:
                raise ValueError(f"Invalid rate for {address}: {raw_rate!r}") from exc
            if rate < 0:
                raise ValueError(f"Rate cannot be negative: {item!r}")
            rates[address] = rate
    return rates


def parse_provider_rate_map(
    values: Iterable[str] | None,
) -> dict[str, float]:
    rates: dict[str, float] = {}
    for value in values or []:
        for item in str(value).split(","):
            item = item.strip()
            if not item:
                continue
            if "=" not in item:
                raise ValueError(f"Invalid provider rate entry: {item!r}")
            provider, raw_rate = item.split("=", 1)
            provider = provider.strip().lower()
            if not provider:
                raise ValueError(f"Invalid provider rate entry: {item!r}")
            try:
                rate = float(raw_rate)
            except ValueError as exc:
                raise ValueError(
                    f"Invalid rate for provider {provider}: {raw_rate!r}"
                ) from exc
            if rate < 0:
                raise ValueError(f"Rate cannot be negative: {item!r}")
            rates[provider] = rate
    return rates


def _answer_ttl(answer, default: int) -> int:
    rrset = getattr(answer, "rrset", None)
    if rrset is not None:
        return int(rrset.ttl)
    response = getattr(answer, "response", None)
    if response is not None:
        ttls = [
            int(rrset.ttl)
            for rrset in response.answer
            if getattr(rrset, "ttl", None)
        ]
        if ttls:
            return min(ttls)
    return default


class DnsResolver:
    def __init__(
        self,
        server_specs: list[tuple[str, str]],
        *,
        port: int,
        timeout: float,
        max_timeout: float,
        retries: int,
        concurrency: int,
        rate: float,
        server_rate: float,
        server_inflight: int,
        server_rates: dict[str, float] | None = None,
        provider_rates_qpm: dict[str, float] | None = None,
        cache_size: int = 8192,
        negative_ttl: int = 60,
        ipv6_fallback: bool = True,
        verbose: bool = False,
        adaptive: bool = True,
    ):
        self.port = port
        self.timeout = max(0.05, timeout)
        self.max_timeout = max(self.timeout, max_timeout)
        self.retries = max(0, retries)
        self.negative_ttl = max(1, negative_ttl)
        self.ipv6_fallback = ipv6_fallback
        self.verbose = verbose
        self.cache = TTLCache(cache_size)
        self.gate = AdaptiveGate(concurrency, rate, adaptive=adaptive)
        self.pool = ServerPool(
            server_specs,
            server_rate,
            server_rates=server_rates,
            provider_rates_qpm=provider_rates_qpm,
            max_inflight=server_inflight,
        )
        self.stats = Stats()
        self.inflight: dict[tuple[str, str], asyncio.Task[DnsResult]] = {}
        self.stop_event = asyncio.Event()

    @property
    def nameservers(self) -> list[str]:
        return [server.address for server in self.pool.servers]

    def _resolver(self, server: ServerState, timeout: float):
        resolver = dns.asyncresolver.Resolver(configure=False)
        resolver.nameservers = [server.address]
        resolver.port = self.port
        resolver.timeout = min(timeout, 2.0)
        resolver.lifetime = timeout
        return resolver

    @staticmethod
    def _classify_error(exc: BaseException) -> tuple[str, str]:
        if isinstance(exc, dns.resolver.NXDOMAIN):
            return "nxdomain", ""
        if isinstance(exc, dns.resolver.NoAnswer):
            return "noanswer", ""
        if isinstance(exc, dns.exception.Timeout):
            return "timeout", str(exc)
        if isinstance(exc, dns.resolver.NoNameservers):
            text = str(exc)
            if "REFUSED" in text.upper():
                return "refused", text
            return "servfail", text
        if isinstance(exc, dns.exception.DNSException):
            return "error", str(exc)
        if isinstance(exc, OSError):
            return "error", str(exc)
        return "error", f"{type(exc).__name__}: {exc}"

    async def _lookup_once(
        self,
        name: str,
        qtype: str,
        timeout: float,
        exclude: set[str] | None = None,
    ) -> DnsResult:
        server = await self.pool.acquire(exclude, self.stop_event)
        if server is None:
            status = "stopped" if self.stop_event.is_set() else "no_resolvers"
            return DnsResult(
                status=status,
                error=(
                    "stopped"
                    if status == "stopped"
                    else "no DNS server available"
                ),
            )

        status = "error"
        addresses: tuple[str, ...] = ()
        error = ""
        ttl = 0
        rtt = 0.0
        gate_acquired = False
        sent = False
        started = time.monotonic()
        try:
            if server.provider_state is not None:
                await server.provider_state.rate.acquire()
            await server.rate.acquire()
            await self.gate.acquire()
            gate_acquired = True
            started = time.monotonic()
            sent = True
            resolver = self._resolver(server, timeout)
            answer = await resolver.resolve(
                name,
                qtype,
                lifetime=timeout,
                search=False,
                raise_on_no_answer=False,
            )
            addresses = tuple(sorted({str(item) for item in answer}))
            if addresses:
                status = "ok"
                ttl = _answer_ttl(answer, 60)
            else:
                status = "noanswer"
                ttl = self.negative_ttl
        except asyncio.CancelledError:
            status = "stopped"
            raise
        except Exception as exc:  # noqa: BLE001 - classify DNS failure
            status, error = self._classify_error(exc)
            if status in {"nxdomain", "noanswer"}:
                ttl = self.negative_ttl
        finally:
            if sent:
                rtt = (time.monotonic() - started) * 1000.0
                self.stats.query_attempts += 1
                self.stats.rtt_sum += rtt
                self.stats.rtt_count += 1
            if gate_acquired:
                await self.gate.release(status)
            cooled = await self.pool.release(
                server,
                status if sent else "cancelled",
                rtt,
            )
            if gate_acquired and cooled:
                await self.gate.penalize()
        return DnsResult(
            status=status,
            addresses=addresses,
            error=error,
            attempts=1,
            rtt_ms=rtt,
            ttl=ttl,
            server=server.address,
        )

    async def _wait_or_stop(self, delay: float) -> bool:
        if self.stop_event.is_set():
            return False
        try:
            await asyncio.wait_for(self.stop_event.wait(), timeout=delay)
        except asyncio.TimeoutError:
            pass
        return not self.stop_event.is_set()

    async def _lookup_with_retries(self, name: str, qtype: str) -> DnsResult:
        last = DnsResult(status="error", error="not executed")
        excluded: set[str] = set()
        attempt = 0
        wait_deadline: float | None = None
        while True:
            if self.stop_event.is_set():
                return DnsResult(status="stopped", error="stopped")
            timeout = min(
                self.max_timeout,
                self.timeout * (2**attempt),
            )
            result = await self._lookup_once(
                name, qtype, timeout, exclude=excluded
            )
            if result.status == "stopped":
                return result
            if result.status == "no_resolvers":
                if wait_deadline is None:
                    wait_deadline = time.monotonic() + max(
                        5.0, self.max_timeout * 2
                    )
                if time.monotonic() >= wait_deadline:
                    return result
                excluded.clear()
                earliest = self.pool.earliest_cooldown()
                delay = 0.25
                if earliest is not None:
                    delay = max(
                        0.05, min(2.0, earliest - time.monotonic())
                    )
                if self.verbose:
                    print(
                        f"[wait] {name} {qtype}: no resolver available "
                        f"({delay:.2f}s)",
                        file=sys.stderr,
                    )
                if not await self._wait_or_stop(delay):
                    return DnsResult(status="stopped", error="stopped")
                continue

            wait_deadline = None
            result.attempts = attempt + 1
            last = result
            if result.status in {"ok", "nxdomain", "noanswer"}:
                self.cache.set((name, qtype), result, result.ttl)
                return result
            if result.server:
                excluded.add(result.server)
            if attempt >= self.retries:
                break
            self.stats.retries += 1
            delay = min(4.0, 0.20 * (2**attempt))
            delay += random.uniform(0.0, 0.05)
            if self.verbose:
                print(
                    f"[retry] {name} {qtype} {result.status} "
                    f"({attempt + 1}/{self.retries + 1}) in {delay:.2f}s",
                    file=sys.stderr,
                )
            attempt += 1
            if not await self._wait_or_stop(delay):
                return DnsResult(status="stopped", error="stopped")
        return last

    async def lookup(self, name: str, qtype: str) -> DnsResult:
        key = (name, qtype)
        cached = self.cache.get(key)
        if cached is not None:
            self.stats.cache_hits += 1
            return cached

        task = self.inflight.get(key)
        if task is None:
            task = asyncio.create_task(
                self._lookup_with_retries(name, qtype)
            )
            self.inflight[key] = task

            def _done(completed: asyncio.Task[DnsResult]) -> None:
                if self.inflight.get(key) is completed:
                    self.inflight.pop(key, None)

            task.add_done_callback(_done)
        return await asyncio.shield(task)

    async def lookup_name(self, name: str) -> DnsResult:
        first = await self.lookup(name, "A")
        if first.status != "noanswer":
            return first
        if not self.ipv6_fallback:
            return first
        second = await self.lookup(name, "AAAA")
        if second.status == "ok":
            return second
        if second.status in {"nxdomain", "noanswer"}:
            return first
        return second


async def probe_pool(
    resolver: DnsResolver,
    *,
    timeout: float,
    port: int,
    verbose: bool,
) -> None:
    async def probe(server: ServerState) -> tuple[ServerState, str]:
        r = dns.asyncresolver.Resolver(configure=False)
        r.nameservers = [server.address]
        r.port = port
        r.timeout = timeout
        r.lifetime = timeout
        try:
            await r.resolve(
                "example.com.",
                "A",
                lifetime=timeout,
                search=False,
                raise_on_no_answer=False,
            )
            return server, "ok"
        except Exception as exc:  # noqa: BLE001 - probe classification
            status, _ = DnsResolver._classify_error(exc)
            return server, status

    results = await asyncio.gather(
        *(probe(server) for server in resolver.pool.servers)
    )
    now = time.monotonic()
    for server, status in results:
        if status in RETRYABLE:
            server.failures = 2
            server.cooldown_until = now + 30.0
            if verbose:
                print(
                    f"[!] Probe {server.provider} {server.address}: {status}",
                    file=sys.stderr,
                )
        else:
            server.failures = 0
            server.cooldown_until = 0.0
    print(
        f"[*] Pool health: {resolver.pool.status_line()}",
        file=sys.stderr,
    )


async def collect_wildcard(
    resolver: DnsResolver,
    domain: str,
    *,
    force: bool,
    verbose: bool,
    tests: int = 3,
) -> set[str]:
    tests = max(1, min(int(tests), 50))
    probes = [
        resolver.lookup_name(f"{uuid.uuid4()}.{domain}.") for _ in range(tests)
    ]
    results = await asyncio.gather(*probes)
    wildcard_ips: set[str] = set()
    errors: list[DnsResult] = []
    for result in results:
        if result.status == "ok":
            wildcard_ips.update(result.addresses)
        elif result.status in RETRYABLE:
            errors.append(result)
    if wildcard_ips:
        print(
            f"[!] Wildcard DNS detected ({tests} probes): "
            f"{', '.join(sorted(wildcard_ips))}",
            file=sys.stderr,
        )
        if errors and verbose:
            print(
                f"[!] {len(errors)} wildcard probes failed; using successful ones.",
                file=sys.stderr,
            )
        if not force:
            print(
                "[-] Aborting. Use --wildcard to continue and filter these IPs.",
                file=sys.stderr,
            )
            raise SystemExit(1)
        print(
            "[*] Continuing; results matching wildcard IPs will be filtered.",
            file=sys.stderr,
        )
        return wildcard_ips
    if errors:
        sample = errors[0]
        print(
            f"[!] Wildcard probe failed: {sample.status}"
            f"{' (' + sample.error + ')' if sample.error else ''}",
            file=sys.stderr,
        )
        if not force:
            print(
                "[-] Cannot safely enumerate. Use --wildcard to continue anyway.",
                file=sys.stderr,
            )
            raise SystemExit(1)
        print("[!] Continuing despite failed wildcard probe.", file=sys.stderr)
        return set()
    if verbose:
        print("[*] No wildcard DNS detected.", file=sys.stderr)
    return set()


def normalize_domain(value: str) -> str:
    domain = value.strip().lower().rstrip(".")
    if not domain or "/" in domain or ":" in domain:
        raise ValueError(f"Invalid domain: {value!r}")
    return domain


def normalize_word(word: str, domain: str) -> str | None:
    label = word.strip().strip(".")
    if not label or label.startswith("#") or any(c.isspace() for c in label):
        return None
    return f"{label}.{domain}."


async def produce_words(
    source: str,
    domain: str,
    queue: asyncio.Queue,
    stop_event: asyncio.Event,
    limit: int | None,
) -> None:
    handle = None
    try:
        if source == "-":
            handle = sys.stdin
        else:
            handle = open(source, encoding="utf-8", errors="replace")
        count = 0
        for line in handle:
            if stop_event.is_set():
                break
            name = normalize_word(line, domain)
            if name is None:
                continue
            if limit is not None and count >= limit:
                break
            await queue.put(name)
            count += 1
    finally:
        if handle is not None and handle is not sys.stdin:
            handle.close()


async def worker(
    resolver: DnsResolver,
    queue: asyncio.Queue,
    domain: str,
    wildcard_ips: set[str],
    *,
    quiet: bool,
    retry_sink: list[str] | None = None,
    count_processed: bool = True,
    recovery: bool = False,
) -> None:
    while True:
        name = await queue.get()
        try:
            if name is None:
                return
            result = await resolver.lookup_name(name)
            if result.status == "stopped":
                return
            if count_processed:
                resolver.stats.processed += 1
            if result.status == "ok":
                if recovery:
                    resolver.stats.recovered += 1
                if wildcard_ips and any(ip in wildcard_ips for ip in result.addresses):
                    resolver.stats.filtered += 1
                    continue
                resolver.stats.found += 1
                print(
                    f"{name.rstrip('.')}\t{','.join(result.addresses)}",
                    flush=True,
                )
            elif result.status == "nxdomain":
                if recovery:
                    resolver.stats.recovered += 1
                resolver.stats.nxdomain += 1
            elif result.status == "noanswer":
                if recovery:
                    resolver.stats.recovered += 1
                resolver.stats.noanswer += 1
            elif result.status in RETRYABLE or result.status == "no_resolvers":
                if retry_sink is not None:
                    retry_sink.append(name)
                    continue
                if result.status == "timeout":
                    resolver.stats.timeouts += 1
                    label = "timeout"
                elif result.status == "servfail":
                    resolver.stats.servfail += 1
                    label = "SERVFAIL"
                elif result.status == "refused":
                    resolver.stats.refused += 1
                    label = "REFUSED"
                else:
                    resolver.stats.errors += 1
                    label = result.status
                if not quiet:
                    detail = f" ({result.error})" if result.error else ""
                    print(f"[!] {name.rstrip('.')}: {label}{detail}", file=sys.stderr)
            else:
                resolver.stats.errors += 1
                if not quiet:
                    print(
                        f"[!] {name.rstrip('.')}: {result.status}"
                        f"{' (' + result.error + ')' if result.error else ''}",
                        file=sys.stderr,
                    )
        finally:
            queue.task_done()


async def progress_reporter(
    resolver: DnsResolver, stop_event: asyncio.Event, interval: float
) -> None:
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            return
        except asyncio.TimeoutError:
            pass
        stats = resolver.stats
        effective = resolver.pool.effective_capacity_qps(
            resolver.gate.max_rate
        )
        cap_label = (
            f"{effective:.1f}q/s"
            if math.isfinite(effective)
            else "unlimited"
        )
        print(
            f"[*] {stats.processed} processed | {stats.found} found | "
            f"{stats.filtered} wildcard-filtered | "
            f"qps={stats.qps:.1f} | rtt={stats.avg_rtt_ms:.0f}ms | "
            f"inflight={resolver.gate.active}/{resolver.gate.limit} | "
            f"capacity={cap_label} | "
            f"{resolver.pool.status_line()}",
            file=sys.stderr,
        )


async def run(args: argparse.Namespace) -> int:
    try:
        domain = normalize_domain(args.domain)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    exclude_providers = {
        item.strip().lower()
        for value in (args.exclude_provider or [])
        for item in str(value).split(",")
        if item.strip()
    }
    specs = build_server_specs(
        args.resolver,
        include_public=not args.no_public,
        exclude_providers=exclude_providers,
    )
    if not specs:
        print(
            "error: no DNS servers found. Use --resolver IP[,IP...] or check "
            "/etc/resolv.conf.",
            file=sys.stderr,
        )
        return 2

    if args.wordlist != "-":
        path = Path(args.wordlist)
        if not path.is_file():
            print(f"error: wordlist not found: {path}", file=sys.stderr)
            return 2
        if not os.access(path, os.R_OK):
            print(f"error: wordlist is not readable: {path}", file=sys.stderr)
            return 2

    grouped: dict[str, int] = {}
    for provider, _address in specs:
        grouped[provider] = grouped.get(provider, 0) + 1
    print(f"[*] Domain: {domain}", file=sys.stderr)
    print(
        "[*] Pool: "
        + ", ".join(f"{name}({count})" for name, count in grouped.items()),
        file=sys.stderr,
    )
    print(
        f"[*] Timeout: {args.timeout}s (max {args.max_timeout}s), "
        f"retries: {args.retries}, concurrency: {args.concurrency}, "
        f"rate: {args.rate if args.rate > 0 else 'unlimited'} q/s, "
        f"server-rate: {args.server_rate if args.server_rate > 0 else 'unlimited'} q/s",
        file=sys.stderr,
    )
    print(f"[*] Wordlist: {args.wordlist}", file=sys.stderr)

    try:
        server_rates = parse_server_rate_map(args.server_rate_map)
        provider_rates_qpm = parse_provider_rate_map(
            args.provider_rate_map
        )
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    if server_rates:
        print(
            "[*] Per-server rates: "
            + ", ".join(
                f"{address}={rate:g}/s"
                for address, rate in sorted(server_rates.items())
            ),
            file=sys.stderr,
        )
    if provider_rates_qpm:
        print(
            "[*] Per-provider rates (q/min): "
            + ", ".join(
                f"{name}={rate:g}"
                for name, rate in sorted(provider_rates_qpm.items())
            ),
            file=sys.stderr,
        )
    if exclude_providers:
        print(
            "[*] Excluded providers: "
            + ", ".join(sorted(exclude_providers)),
            file=sys.stderr,
        )

    resolver = DnsResolver(
        specs,
        port=args.port,
        timeout=args.timeout,
        max_timeout=args.max_timeout,
        retries=args.retries,
        concurrency=args.concurrency,
        rate=args.rate,
        server_rate=args.server_rate,
        server_inflight=args.server_inflight,
        server_rates=server_rates,
        provider_rates_qpm=provider_rates_qpm,
        cache_size=args.cache_size,
        negative_ttl=args.negative_ttl,
        ipv6_fallback=not args.no_ipv6,
        verbose=args.verbose,
        adaptive=bool(args.adaptive and not args.no_adaptive),
    )

    if not args.no_probe:
        await probe_pool(
            resolver,
            timeout=max(1.0, args.timeout),
            port=args.port,
            verbose=args.verbose,
        )
        if resolver.pool.active_count() == 0:
            print(
                "error: no reachable DNS server in the pool after probing.",
                file=sys.stderr,
            )
            return 2

    effective = resolver.pool.effective_capacity_qps(args.rate)
    effective_label = (
        f"{effective:.1f} q/s" if math.isfinite(effective) else "unlimited"
    )
    pool_capacity = resolver.pool.capacity_qps()
    pool_capacity_label = (
        f"{pool_capacity:.1f} q/s"
        if math.isfinite(pool_capacity)
        else "unlimited"
    )
    print(
        f"[*] Capacity: effective={effective_label} "
        f"(pool={pool_capacity_label}) | budgets: "
        f"{resolver.pool.budget_line()}",
        file=sys.stderr,
    )

    wildcard_ips: set[str] = set()
    if not args.no_wildcard_check:
        wildcard_ips = await collect_wildcard(
            resolver,
            domain,
            force=args.wildcard,
            verbose=args.verbose,
            tests=args.wildcard_tests,
        )
    # The wildcard probe is not part of the enumeration stats.
    resolver.stats = Stats()
    resolver.pool.reset_stats()
    configured_retries = resolver.retries
    deferred = bool(args.deferred_retries)
    if deferred:
        # First pass: one attempt per name. Transient failures are queued and
        # retried after a cooldown, when providers have recovered.
        resolver.retries = 0

    queue: asyncio.Queue = asyncio.Queue(
        maxsize=max(1, args.concurrency * 8)
    )
    stop_event = asyncio.Event()
    retry_names: list[str] = []
    workers = [
        asyncio.create_task(
            worker(
                resolver,
                queue,
                domain,
                wildcard_ips,
                quiet=args.quiet,
                retry_sink=retry_names if deferred else None,
            )
        )
        for _ in range(max(1, args.concurrency))
    ]
    producer = asyncio.create_task(
        produce_words(
            args.wordlist,
            domain,
            queue,
            stop_event,
            args.limit,
        )
    )
    progress = None
    if not args.no_progress:
        progress = asyncio.create_task(
            progress_reporter(resolver, stop_event, args.progress_interval)
        )

    try:
        try:
            await producer
            await queue.join()
            for _ in workers:
                await queue.put(None)
            await asyncio.gather(*workers)
        except asyncio.CancelledError:
            stop_event.set()
            resolver.stop_event.set()
            for task in [producer, progress, *workers]:
                if task is not None:
                    task.cancel()
            await asyncio.gather(
                *[task for task in [producer, progress, *workers] if task],
                return_exceptions=True,
            )
            raise

        if deferred and retry_names:
            unique = list(dict.fromkeys(retry_names))
            resolver.stats.pending = len(unique)
            print(
                f"[*] {len(unique)} pending DNS retries; waiting "
                f"{args.retry_delay:.1f}s for resolver cooldowns...",
                file=sys.stderr,
            )
            try:
                await asyncio.wait_for(
                    stop_event.wait(), timeout=max(0.0, args.retry_delay)
                )
            except asyncio.TimeoutError:
                pass
            if not stop_event.is_set() and not resolver.stop_event.is_set():
                resolver.retries = configured_retries
                retry_queue: asyncio.Queue = asyncio.Queue(
                    maxsize=max(1, args.retry_concurrency * 8)
                )
                retry_workers = [
                    asyncio.create_task(
                        worker(
                            resolver,
                            retry_queue,
                            domain,
                            wildcard_ips,
                            quiet=args.quiet,
                            retry_sink=None,
                            count_processed=False,
                            recovery=True,
                        )
                    )
                    for _ in range(max(1, args.retry_concurrency))
                ]
                try:
                    for name in unique:
                        await retry_queue.put(name)
                    await retry_queue.join()
                    for _ in retry_workers:
                        await retry_queue.put(None)
                    await asyncio.gather(*retry_workers)
                except asyncio.CancelledError:
                    stop_event.set()
                    resolver.stop_event.set()
                    for task in retry_workers:
                        task.cancel()
                    await asyncio.gather(
                        *retry_workers, return_exceptions=True
                    )
                    raise
    finally:
        stop_event.set()
        if progress is not None:
            progress.cancel()
            await asyncio.gather(progress, return_exceptions=True)

    stats = resolver.stats
    print(
        f"[+] Done in {stats.elapsed:.1f}s: "
        f"{stats.processed} processed, {stats.found} found, "
        f"{stats.filtered} wildcard-filtered",
        file=sys.stderr,
    )
    print(
        f"    nxdomain={stats.nxdomain} noanswer={stats.noanswer} "
        f"timeouts={stats.timeouts} servfail={stats.servfail} "
        f"refused={stats.refused} errors={stats.errors} "
        f"retries={stats.retries} pending={stats.pending} "
        f"recovered={stats.recovered} cache_hits={stats.cache_hits}",
        file=sys.stderr,
    )
    effective = resolver.pool.effective_capacity_qps(args.rate)
    effective_label = (
        f"{effective:.1f}/s" if math.isfinite(effective) else "unlimited"
    )
    print(
        f"    avg_rtt={stats.avg_rtt_ms:.0f}ms qps={stats.qps:.1f} "
        f"limit={resolver.gate.limit}/{resolver.gate.max_concurrency} "
        f"rate={resolver.gate.rate.rate:.1f}/s "
        f"capacity={effective_label}",
        file=sys.stderr,
    )
    print(f"    pool={resolver.pool.status_line()}", file=sys.stderr)
    for line in resolver.pool.provider_summary_lines():
        print(f"    provider {line}", file=sys.stderr)
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Standalone async DNS enumerator (dnspython, no systemd-resolved).",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("-d", "--domain", required=True, help="Target domain")
    parser.add_argument("-w", "--wordlist", required=True, help="Wordlist path or -")
    parser.add_argument(
        "-r",
        "--resolver",
        action="append",
        help="Add custom DNS server(s) to the pool, comma-separated; repeatable",
    )
    parser.add_argument(
        "--no-public",
        action="store_true",
        help="Do not add public provider resolvers to the pool",
    )
    parser.add_argument(
        "--no-probe",
        action="store_true",
        help="Do not health-check pool servers at startup",
    )
    parser.add_argument(
        "--port", type=int, default=DEFAULT_PORT, help="Upstream DNS port"
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT,
        help="Timeout per attempt in seconds",
    )
    parser.add_argument(
        "--max-timeout",
        type=float,
        default=DEFAULT_MAX_TIMEOUT,
        help="Maximum timeout after retry escalation",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=DEFAULT_RETRIES,
        help="Retries per type after the first attempt",
    )
    parser.add_argument(
        "--deferred-retries",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="Queue transient failures and retry them after a cooldown",
    )
    parser.add_argument(
        "--retry-delay",
        type=float,
        default=5.0,
        help="Seconds to wait before the deferred retry pass",
    )
    parser.add_argument(
        "--retry-concurrency",
        type=int,
        default=16,
        help="Concurrency for the deferred retry pass",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=DEFAULT_CONCURRENCY,
        help="Maximum concurrent DNS queries",
    )
    parser.add_argument(
        "--rate",
        type=float,
        default=DEFAULT_RATE,
        help="Maximum global queries per second (0 = unlimited)",
    )
    parser.add_argument(
        "--server-rate",
        type=float,
        default=DEFAULT_SERVER_RATE,
        help="Maximum queries per second per DNS server (0 = unlimited)",
    )
    parser.add_argument(
        "--server-inflight",
        type=int,
        default=DEFAULT_SERVER_INFLIGHT,
        help="Maximum in-flight queries per DNS server",
    )
    parser.add_argument(
        "--server-rate-map",
        action="append",
        help="Per-server rate override(s) in q/s, e.g. 94.140.14.140=3,8.8.8.8=10",
    )
    parser.add_argument(
        "--provider-rate-map",
        action="append",
        help=(
            "Per-provider budget override(s) in q/min, "
            "e.g. Google=600,AdGuard=480"
        ),
    )
    parser.add_argument(
        "--exclude-provider",
        action="append",
        help=(
            "Remove one or more providers from the pool for this run "
            "(name or comma-separated names, repeatable)"
        ),
    )
    parser.add_argument(
        "--adaptive",
        action="store_true",
        help="Enable experimental global adaptive concurrency/rate",
    )
    parser.add_argument(
        "--no-adaptive",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--cache-size",
        type=int,
        default=DEFAULT_CACHE_SIZE,
        help="Maximum cached DNS entries",
    )
    parser.add_argument(
        "--negative-ttl",
        type=int,
        default=DEFAULT_NEGATIVE_TTL,
        help="TTL for NXDOMAIN/NoAnswer cache entries",
    )
    parser.add_argument(
        "--wildcard",
        action="store_true",
        help="Continue on wildcard DNS and filter matching IPs",
    )
    parser.add_argument(
        "--wildcard-tests",
        type=int,
        default=3,
        help="Number of random probes for wildcard detection",
    )
    parser.add_argument(
        "--no-wildcard-check",
        action="store_true",
        help="Do not probe for wildcard DNS",
    )
    parser.add_argument(
        "--no-ipv6",
        action="store_true",
        help="Do not query AAAA when A has no answer",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Process at most N wordlist entries (debugging)",
    )
    parser.add_argument(
        "--quiet",
        action="store_true",
        help="Do not print per-name DNS errors",
    )
    parser.add_argument(
        "--no-progress",
        action="store_true",
        help="Disable periodic progress output",
    )
    parser.add_argument(
        "--progress-interval",
        type=float,
        default=1.0,
        help="Seconds between progress lines",
    )
    parser.add_argument(
        "-v", "--verbose", action="store_true", help="Verbose retry output"
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        return asyncio.run(run(args))
    except KeyboardInterrupt:
        print("\n[!] Interrupted", file=sys.stderr)
        return 130
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 1


if __name__ == "__main__":
    raise SystemExit(main())
