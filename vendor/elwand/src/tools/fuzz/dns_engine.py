"""Async DNS resolver pool used by the Elwand DNS brute-force mode.

The DNS-only engine talks directly to unfiltered upstream resolvers with
dnspython. Each provider and each endpoint has its own absolute budget, so
losing a provider lowers the effective global capacity instead of pushing its
share onto the remaining providers.
"""

from __future__ import annotations

import asyncio
import ipaddress
import math
import random
import time
import uuid
from collections import OrderedDict, deque
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Callable

try:
    import dns.asyncresolver
    import dns.exception
    import dns.resolver
except ImportError as exc:  # pragma: no cover - environment error
    raise RuntimeError(
        "dnspython is required for Elwand DNS brute-force mode"
    ) from exc


DEFAULT_TIMEOUT = 1.0
DEFAULT_MAX_TIMEOUT = 5.0
DEFAULT_RETRIES = 2
DEFAULT_CONCURRENCY = 64
DEFAULT_RATE = 75.0
DEFAULT_SERVER_RATE = 7.5
DEFAULT_SERVER_INFLIGHT = 2
DEFAULT_RETRY_DELAY = 5.0
DEFAULT_RETRY_CONCURRENCY = 16
DEFAULT_CACHE_SIZE = 8192
DEFAULT_NEGATIVE_TTL = 60
DEFAULT_PORT = 53
RETRYABLE = {"timeout", "servfail", "refused", "error"}
PUBLIC_PROVIDERS: dict[str, list[str]] = {
    # Unfiltered variants only. Filtering resolvers can hide subdomains or
    # return block-page IPs.
    "Google": ["8.8.8.8", "8.8.4.4"],
    "Cloudflare": ["1.1.1.1", "1.0.0.1"],
    "Quad9": ["9.9.9.10", "149.112.112.10"],
    "OpenDNS": ["208.67.222.2", "208.67.220.2"],
    "AdGuard": ["94.140.14.140", "94.140.14.141"],
    "Verisign": ["64.6.64.6", "64.6.65.6"],
    "HurricaneElectric": ["74.82.42.42"],
    "ControlD": ["76.76.2.0", "76.76.10.0"],
}
# Measured conservative provider ceilings in queries per minute. Endpoint caps
# still apply inside each provider.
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
    """Ordered leaky-bucket limiter. rate <= 0 means unlimited."""

    def __init__(self, rate: float):
        self.rate = max(0.0, float(rate))
        self._next = time.monotonic()
        self._lock = asyncio.Lock()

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
            return min(self.qpm_cap / 60.0, endpoint_capacity)
        return endpoint_capacity

    def configured_qpm(self, now: float) -> float:
        if self.qpm_cap > 0:
            return self.qpm_cap
        capacity = self.capacity_qps(now)
        return capacity * 60.0 if math.isfinite(capacity) else 0.0

    @property
    def observed_qpm(self) -> float:
        elapsed = max(1.0, time.monotonic() - self.started)
        return self.attempts * 60.0 / elapsed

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
        window_qpm = float(len(self.recent))
        if window_qpm > self.peak_qpm_1m:
            self.peak_qpm_1m = window_qpm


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
    """Provider and endpoint budgets with independent health state."""

    def __init__(
        self,
        specs: list[tuple[str, str]],
        server_rate: float = DEFAULT_SERVER_RATE,
        *,
        provider_rates_qpm: dict[str, float] | None = None,
        max_inflight: int = DEFAULT_SERVER_INFLIGHT,
    ):
        self.servers: list[ServerState] = []
        self.provider_states: dict[str, ProviderState] = {}
        self.max_inflight = max(1, int(max_inflight))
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
            server = ServerState(
                provider=provider,
                address=address,
                rate=TokenBucket(server_rate),
                provider_state=pstate,
            )
            pstate.servers.append(server)
            self.servers.append(server)
        self._rr = 0
        self._cond = asyncio.Condition()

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
        stop_event=None,
    ) -> ServerState | None:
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
                    delay = max(0.01, min(0.25, min(future) - now))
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

    def reset_stats(self) -> None:
        for state in self.provider_states.values():
            state.reset_stats()

    def health_line(self) -> str:
        parts = []
        now = time.monotonic()
        for provider, state in self.provider_states.items():
            active = len(state.active_servers(now))
            parts.append(f"{provider}:{active}/{len(state.servers)}")
        return " ".join(parts)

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
            if state.attempts <= 0:
                continue
            cap = state.configured_qpm(now)
            cap_label = f"{cap:.0f}" if cap > 0 else "inf"
            avg_rtt = (
                state.rtt_sum / state.rtt_count
                if state.rtt_count
                else 0.0
            )
            lines.append(
                f"[dns] provider {name}: observed={state.observed_qpm:.0f}/min "
                f"peak_1m={state.peak_qpm_1m:.0f} cap={cap_label}/min "
                f"requests={state.attempts} ok={state.successes} "
                f"timeouts={state.timeouts} errors={state.errors} "
                f"rtt={avg_rtt:.0f}ms"
            )
        return lines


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
    # systemd-resolved's uplink file has the real upstream servers; never use
    # 127.0.0.53 (the stub that saturates under brute-force load).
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


def build_default_specs() -> list[tuple[str, str]]:
    specs: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(provider: str, address: str) -> None:
        address = address.strip()
        if not address or address in seen:
            return
        seen.add(address)
        specs.append((provider, address))

    for address in detect_isp_upstreams():
        add("ISP", address)
    for provider, addresses in PUBLIC_PROVIDERS.items():
        for address in addresses:
            add(provider, address)
    return specs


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
        *,
        timeout: float = DEFAULT_TIMEOUT,
        max_timeout: float = DEFAULT_MAX_TIMEOUT,
        retries: int = DEFAULT_RETRIES,
        concurrency: int = DEFAULT_CONCURRENCY,
        rate: float = DEFAULT_RATE,
        server_rate: float = DEFAULT_SERVER_RATE,
        server_inflight: int = DEFAULT_SERVER_INFLIGHT,
        provider_rates_qpm: dict[str, float] | None = None,
        cache_size: int = DEFAULT_CACHE_SIZE,
        negative_ttl: int = DEFAULT_NEGATIVE_TTL,
        port: int = DEFAULT_PORT,
        ipv6_fallback: bool = True,
    ):
        self.timeout = max(0.05, float(timeout))
        self.max_timeout = max(self.timeout, float(max_timeout))
        self.retries = max(0, int(retries))
        self.concurrency = max(1, int(concurrency))
        self.negative_ttl = max(1, int(negative_ttl))
        self.port = int(port)
        self.ipv6_fallback = bool(ipv6_fallback)
        self.cache = TTLCache(cache_size)
        self.global_rate = max(0.0, float(rate))
        self.global_bucket = TokenBucket(self.global_rate)
        self.pool = ServerPool(
            build_default_specs(),
            server_rate=server_rate,
            provider_rates_qpm=provider_rates_qpm,
            max_inflight=server_inflight,
        )
        self.stats = Stats()
        self.inflight: dict[tuple[str, str], asyncio.Task[DnsResult]] = {}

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

    async def probe(self, timeout: float | None = None) -> str:
        probe_timeout = max(1.0, timeout or self.timeout)

        async def probe_one(server: ServerState) -> tuple[ServerState, str]:
            resolver = dns.asyncresolver.Resolver(configure=False)
            resolver.nameservers = [server.address]
            resolver.port = self.port
            resolver.timeout = probe_timeout
            resolver.lifetime = probe_timeout
            try:
                await resolver.resolve(
                    "example.com.",
                    "A",
                    lifetime=probe_timeout,
                    search=False,
                    raise_on_no_answer=False,
                )
                return server, "ok"
            except Exception as exc:  # noqa: BLE001 - classify DNS failure
                status, _ = self._classify_error(exc)
                return server, status

        results = await asyncio.gather(
            *(probe_one(server) for server in self.pool.servers)
        )
        now = time.monotonic()
        for server, status in results:
            if status in RETRYABLE:
                server.failures = 2
                server.cooldown_until = now + 30.0
            else:
                server.failures = 0
                server.cooldown_until = 0.0
        return self.pool.health_line()

    async def _lookup_once(
        self,
        name: str,
        qtype: str,
        timeout: float,
        exclude: set[str] | None = None,
        stop_event=None,
    ) -> DnsResult:
        server = await self.pool.acquire(exclude, stop_event)
        if server is None:
            stopped = stop_event is not None and stop_event.is_set()
            return DnsResult(
                status="stopped" if stopped else "no_resolvers",
                error=(
                    "stopped"
                    if stopped
                    else "no DNS server available"
                ),
            )
        status = "error"
        addresses: tuple[str, ...] = ()
        error = ""
        ttl = 0
        rtt = 0.0
        sent = False
        started = time.monotonic()
        try:
            if server.provider_state is not None:
                await server.provider_state.rate.acquire()
            await server.rate.acquire()
            await self.global_bucket.acquire()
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
            addresses = tuple(
                sorted({str(item) for item in answer})
            )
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
            await self.pool.release(
                server,
                status if sent else "cancelled",
                rtt,
            )
        return DnsResult(
            status=status,
            addresses=addresses,
            error=error,
            attempts=1,
            rtt_ms=rtt,
            ttl=ttl,
            server=server.address,
        )

    async def _wait_or_stop(self, delay: float, stop_event) -> bool:
        deadline = time.monotonic() + max(0.0, delay)
        while True:
            if stop_event is not None and stop_event.is_set():
                return False
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return True
            await asyncio.sleep(min(0.1, remaining))

    async def _lookup_with_retries(
        self,
        name: str,
        qtype: str,
        stop_event=None,
    ) -> DnsResult:
        last = DnsResult(status="error", error="not executed")
        excluded: set[str] = set()
        attempt = 0
        wait_deadline: float | None = None
        while True:
            if stop_event is not None and stop_event.is_set():
                return DnsResult(status="stopped", error="stopped")
            timeout = min(
                self.max_timeout,
                self.timeout * (2**attempt),
            )
            result = await self._lookup_once(
                name,
                qtype,
                timeout,
                exclude=excluded,
                stop_event=stop_event,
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
                if not await self._wait_or_stop(delay, stop_event):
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
            attempt += 1
            if not await self._wait_or_stop(delay, stop_event):
                return DnsResult(status="stopped", error="stopped")
        return last

    async def lookup(
        self, name: str, qtype: str, stop_event=None
    ) -> DnsResult:
        key = (name, qtype)
        cached = self.cache.get(key)
        if cached is not None:
            self.stats.cache_hits += 1
            return cached
        task = self.inflight.get(key)
        if task is None:
            task = asyncio.create_task(
                self._lookup_with_retries(name, qtype, stop_event)
            )
            self.inflight[key] = task

            def _done(completed: asyncio.Task[DnsResult]) -> None:
                if self.inflight.get(key) is completed:
                    self.inflight.pop(key, None)

            task.add_done_callback(_done)
        return await task

    async def lookup_name(self, name: str, stop_event=None) -> DnsResult:
        first = await self.lookup(name, "A", stop_event)
        if first.status != "noanswer":
            return first
        if not self.ipv6_fallback:
            return first
        second = await self.lookup(name, "AAAA", stop_event)
        if second.status == "ok":
            return second
        if second.status in {"nxdomain", "noanswer"}:
            return first
        return second


async def probe_wildcard(
    domain: str,
    *,
    timeout: float = DEFAULT_TIMEOUT,
    tests: int = 3,
    stop_event=None,
) -> tuple[set[str], str]:
    """Resolve several random labels through the new direct resolver pool."""
    resolver = DnsResolver(
        timeout=timeout,
        max_timeout=max(timeout, DEFAULT_MAX_TIMEOUT),
        retries=1,
    )
    await resolver.probe(timeout=max(1.0, timeout))
    if resolver.pool.active_count() == 0:
        return set(), "no reachable DNS server in pool"
    tests = max(1, min(int(tests), 20))
    probes = [
        resolver.lookup_name(
            f"{uuid.uuid4().hex[:12]}.{domain}.", stop_event
        )
        for _ in range(tests)
    ]
    results = await asyncio.gather(*probes)
    wildcard_ips: set[str] = set()
    errors: list[DnsResult] = []
    for result in results:
        if result.status == "stopped":
            return set(), "stopped"
        if result.status == "ok":
            wildcard_ips.update(result.addresses)
        elif result.status in RETRYABLE or result.status == "no_resolvers":
            errors.append(result)
    if wildcard_ips:
        return wildcard_ips, ""
    if errors:
        sample = errors[0]
        detail = f" ({sample.error})" if sample.error else ""
        return set(), f"{sample.status}{detail}"
    return set(), ""


def normalize_domain(value: str) -> str:
    domain = value.strip().lower().rstrip(".")
    if not domain or "/" in domain or ":" in domain:
        raise ValueError(f"Invalid domain: {value!r}")
    return domain


def normalize_label(word: str) -> str | None:
    label = word.strip().strip(".")
    if not label or label.startswith("#") or any(c.isspace() for c in label):
        return None
    return label


async def run_enumeration(
    domain: str,
    words: list[str],
    *,
    timeout: float = DEFAULT_TIMEOUT,
    max_timeout: float = DEFAULT_MAX_TIMEOUT,
    retries: int = DEFAULT_RETRIES,
    concurrency: int = DEFAULT_CONCURRENCY,
    rate: float = DEFAULT_RATE,
    server_rate: float = DEFAULT_SERVER_RATE,
    server_inflight: int = DEFAULT_SERVER_INFLIGHT,
    provider_rates_qpm: dict[str, float] | None = None,
    wildcard_ips: set[str] | None = None,
    stop_event=None,
    on_log: Callable[[str, str | None], None] | None = None,
    on_hit: Callable[[str, tuple[str, ...]], None] | None = None,
    on_error: Callable[[str, str, str], None] | None = None,
    on_progress: Callable[[int, int, int], None] | None = None,
) -> tuple[Stats | None, DnsResolver | None]:
    """Run a full DNS brute-force pass with deferred retries."""
    domain = normalize_domain(domain)
    wildcard_ips = set(wildcard_ips or set())
    total = len(words)

    def log(text: str, color: str | None = None) -> None:
        if on_log is not None:
            on_log(text, color)

    resolver = DnsResolver(
        timeout=timeout,
        max_timeout=max_timeout,
        retries=retries,
        concurrency=concurrency,
        rate=rate,
        server_rate=server_rate,
        server_inflight=server_inflight,
        provider_rates_qpm=provider_rates_qpm,
    )
    health = await resolver.probe(timeout=max(1.0, timeout))
    if resolver.pool.active_count() == 0:
        log("[!] DNS pool: no reachable DNS server", "error")
        return None, resolver
    effective = resolver.pool.effective_capacity_qps(rate)
    pool_capacity = resolver.pool.capacity_qps()
    eff_label = (
        f"{effective:.1f} q/s"
        if math.isfinite(effective)
        else "unlimited"
    )
    pool_label = (
        f"{pool_capacity:.1f} q/s"
        if math.isfinite(pool_capacity)
        else "unlimited"
    )
    log(
        f"[*] DNS pool: {health} | effective={eff_label} "
        f"(pool={pool_label})",
        "muted",
    )
    resolver.stats = Stats()
    resolver.pool.reset_stats()
    configured_retries = resolver.retries
    resolver.retries = 0
    retry_names: list[str] = []

    async def run_pass(
        names: list[str],
        *,
        worker_count: int,
        retry_sink: list[str] | None,
        count_processed: bool,
        recovery: bool,
    ) -> None:
        index = 0
        index_lock = asyncio.Lock()

        async def worker() -> None:
            nonlocal index
            while True:
                if stop_event is not None and stop_event.is_set():
                    return
                async with index_lock:
                    if index >= len(names):
                        return
                    word = names[index]
                    index += 1
                label = normalize_label(word)
                if label is None:
                    if count_processed:
                        resolver.stats.processed += 1
                    continue
                fqdn = f"{label}.{domain}."
                result = await resolver.lookup_name(
                    fqdn, stop_event=stop_event
                )
                if result.status == "stopped":
                    return
                if count_processed:
                    resolver.stats.processed += 1
                    if (
                        on_progress is not None
                        and resolver.stats.processed % 50 == 0
                    ):
                        on_progress(
                            resolver.stats.processed,
                            total,
                            resolver.stats.found,
                        )
                if result.status == "ok":
                    if recovery:
                        resolver.stats.recovered += 1
                    if wildcard_ips and any(
                        ip in wildcard_ips for ip in result.addresses
                    ):
                        resolver.stats.filtered += 1
                        continue
                    resolver.stats.found += 1
                    if on_hit is not None:
                        on_hit(label, result.addresses)
                elif result.status == "nxdomain":
                    if recovery:
                        resolver.stats.recovered += 1
                    resolver.stats.nxdomain += 1
                elif result.status == "noanswer":
                    if recovery:
                        resolver.stats.recovered += 1
                    resolver.stats.noanswer += 1
                elif (
                    result.status in RETRYABLE
                    or result.status == "no_resolvers"
                ):
                    if retry_sink is not None:
                        retry_sink.append(word)
                        continue
                    label_text = result.status
                    if result.status == "timeout":
                        resolver.stats.timeouts += 1
                        label_text = "timeout"
                    elif result.status == "servfail":
                        resolver.stats.servfail += 1
                        label_text = "SERVFAIL"
                    elif result.status == "refused":
                        resolver.stats.refused += 1
                        label_text = "REFUSED"
                    else:
                        resolver.stats.errors += 1
                        label_text = result.status
                    if on_error is not None:
                        on_error(label, label_text, result.error)
                else:
                    resolver.stats.errors += 1
                    if on_error is not None:
                        on_error(label, result.status, result.error)

        tasks = [
            asyncio.create_task(worker())
            for _ in range(max(1, worker_count))
        ]
        try:
            await asyncio.gather(*tasks)
        except asyncio.CancelledError:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise

        if on_progress is not None:
            on_progress(
                resolver.stats.processed, total, resolver.stats.found
            )

    await run_pass(
        words,
        worker_count=concurrency,
        retry_sink=retry_names,
        count_processed=True,
        recovery=False,
    )
    if stop_event is not None and stop_event.is_set():
        return resolver.stats, resolver

    if retry_names:
        unique = list(dict.fromkeys(retry_names))
        resolver.stats.pending = len(unique)
        log(
            f"[*] {len(unique)} pending DNS retries; waiting "
            f"{DEFAULT_RETRY_DELAY:.1f}s for resolver cooldowns...",
            "muted",
        )
        wait_until = time.monotonic() + DEFAULT_RETRY_DELAY
        while time.monotonic() < wait_until:
            if stop_event is not None and stop_event.is_set():
                return resolver.stats, resolver
            await asyncio.sleep(0.1)
        resolver.retries = configured_retries
        await run_pass(
            unique,
            worker_count=DEFAULT_RETRY_CONCURRENCY,
            retry_sink=None,
            count_processed=False,
            recovery=True,
        )
    stats = resolver.stats
    log(
        f"[+] Done. {stats.found} results from {total} requests.",
        "success",
    )
    log(
        f"    DNS: nxdomain={stats.nxdomain} "
        f"noanswer={stats.noanswer} filtered={stats.filtered} "
        f"timeouts={stats.timeouts} servfail={stats.servfail} "
        f"refused={stats.refused} errors={stats.errors} "
        f"retries={stats.retries} pending={stats.pending} "
        f"recovered={stats.recovered} cache_hits={stats.cache_hits}",
        "muted",
    )
    effective = resolver.pool.effective_capacity_qps(rate)
    eff_label = (
        f"{effective:.1f}/s" if math.isfinite(effective) else "unlimited"
    )
    log(
        f"    avg_rtt={stats.avg_rtt_ms:.0f}ms qps={stats.qps:.1f} "
        f"capacity={eff_label}",
        "muted",
    )
    log(
        f"    DNS pool={resolver.pool.health_line()}",
        "muted",
    )
    for line in resolver.pool.provider_summary_lines():
        log("    " + line, "muted")
    return stats, resolver
