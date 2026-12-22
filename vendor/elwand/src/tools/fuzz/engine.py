import asyncio
import random
import socket
import ssl
import string
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, FIRST_COMPLETED, wait
from urllib.parse import urlparse

try:
    import dns.exception
    import dns.resolver

    _HAS_DNSPYTHON = True
except Exception:  # pragma: no cover - optional dependency
    _HAS_DNSPYTHON = False

from .wordlist import load_wordlist
from src import process_registry

TIMEOUT = 5
MAX_WORKERS = 20
_DNS_LOCAL = threading.local()
# How much of a response body we read when the server does not send a
# Content-Length. The reported size is still the real one when the header is
# present.
MAX_BODY = 64 * 1024
SHOW_CODES = {200, 201, 204, 301, 302, 307, 400, 401, 403, 405, 500, 502, 503}
SHOW_CODES_VHOST = {200, 301, 302, 400, 401, 403}
ALL_CODES = list(SHOW_CODES)
USER_AGENT = "Elwand/1.0"
HTTP_METHODS = ("GET", "HEAD")

_ssl_context = ssl.create_default_context()
_ssl_context.check_hostname = False
_ssl_context.verify_mode = ssl.CERT_NONE


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Turn 3xx into HTTPError instead of following the Location header."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_NO_REDIRECT_OPENER = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    _NoRedirectHandler(),
    urllib.request.HTTPSHandler(context=_ssl_context),
)

# The fuzzer must never go through the Elwand traffic proxy: every probe is an
# intentional (often non-existent) path and recording it would flood the
# inventory with phantom endpoints.
_DIRECT_OPENER = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    urllib.request.HTTPSHandler(context=_ssl_context),
)
_NO_PROXY = {"http": "", "https": ""}


def _content_length(headers):
    try:
        value = headers.get("Content-Length") or headers.get("content-length")
        if value is None:
            return None
        return int(value)
    except (TypeError, ValueError, AttributeError):
        return None


def _result(status=None, length=0, location="", content_type="",
            final_url="", addresses=None, error=""):
    return {
        "status": status,
        "length": length,
        "location": location,
        "content_type": content_type,
        "final_url": final_url,
        "addresses": addresses or [],
        "error": error,
    }


def _dns_resolver(timeout):
    resolver = getattr(_DNS_LOCAL, "resolver", None)
    if resolver is None:
        resolver = dns.resolver.Resolver(configure=True)
        _DNS_LOCAL.resolver = resolver
    resolver.timeout = min(timeout, 2.0)
    resolver.lifetime = timeout
    return resolver


def _resolve_with_dnspython(host, timeout, stop_event):
    if stop_event is not None and stop_event.is_set():
        return []
    resolver = _dns_resolver(timeout)
    addresses = set()
    try:
        answer = resolver.resolve(
            host, "A", lifetime=timeout, search=False,
            raise_on_no_answer=False,
        )
        addresses.update(str(item) for item in answer)
    except dns.resolver.NXDOMAIN:
        return []
    except dns.exception.DNSException:
        return []
    if addresses:
        return sorted(addresses)
    if stop_event is not None and stop_event.is_set():
        return []
    try:
        answer = resolver.resolve(
            host, "AAAA", lifetime=timeout, search=False,
            raise_on_no_answer=False,
        )
        addresses.update(str(item) for item in answer)
    except dns.resolver.NXDOMAIN:
        return []
    except dns.exception.DNSException:
        return []
    return sorted(addresses)


def _resolve_with_getaddrinfo(host, timeout, stop_event):
    """Fallback when dnspython is unavailable."""
    found = {}

    def _work():
        try:
            infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
        except OSError:
            return
        for info in infos:
            try:
                family, addr = info[0], info[4][0]
            except (IndexError, TypeError):
                continue
            if family in (socket.AF_INET, socket.AF_INET6):
                found[addr] = family

    if stop_event is not None and stop_event.is_set():
        return []
    thread = threading.Thread(target=_work, daemon=True)
    thread.start()
    deadline = time.monotonic() + timeout
    while thread.is_alive():
        if stop_event is not None and stop_event.is_set():
            return []
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return []
        thread.join(min(0.1, remaining))
    return sorted(found)


def resolve_host(host, timeout=TIMEOUT, stop_event=None):
    """Resolve A/AAAA records without spawning a thread per lookup.

    dnspython performs the query directly in the caller thread, so the
    fuzzer's ``threads``/``workers`` setting is the actual DNS concurrency.
    """
    if _HAS_DNSPYTHON:
        try:
            return _resolve_with_dnspython(host, timeout, stop_event)
        except Exception:
            pass
    return _resolve_with_getaddrinfo(host, timeout, stop_event)


class FuzzEngine:
    # All running engines (console-, dialog- and agent-started), so the
    # `stop fuzzer` command can stop them without holding their reference.
    _active = set()
    _active_lock = threading.Lock()

    @classmethod
    def stop_all(cls):
        """Stop every running fuzz engine; return how many were signalled."""
        with cls._active_lock:
            engines = list(cls._active)
        for engine in engines:
            engine.stop()
        return len(engines)

    @classmethod
    def active_count(cls):
        with cls._active_lock:
            return len(cls._active)

    def __init__(self, target, wordlist_path, method, target_ip=None,
                 on_result=None, workers=None, on_progress=None, on_found=None,
                 on_done=None, url_template=None, show_codes=None,
                 hide_size_range=None, scheme="http", impersonate=True,
                 impersonate_profile="chrome",
                 follow_redirects=False, http_method="GET", dns_only=False,
                 timeout=TIMEOUT, dns_rate=None, dns_server_rate=None,
                 dns_concurrency=None, dns_provider_rates_qpm=None,
                 port=None, on_progress_detail=None):
        self._target = target
        self._wordlist_path = wordlist_path
        self._method = method
        self._target_ip = target_ip
        self._url_template = url_template
        self._scheme = scheme
        try:
            self._port = int(port) if port not in (None, "") else None
        except (TypeError, ValueError):
            self._port = None
        if self._port is not None and not 1 <= self._port <= 65535:
            self._port = None
        if show_codes is not None:
            self._show_codes = show_codes
        elif method == "vhost":
            self._show_codes = SHOW_CODES_VHOST
        else:
            self._show_codes = SHOW_CODES
        self._hide_size_range = self._normalize_hide_range(hide_size_range)
        self._on_result = on_result
        self._on_progress = on_progress
        self._on_progress_detail = on_progress_detail
        self._on_found = on_found
        self._on_done = on_done
        self._stop_flag = threading.Event()
        self._executor = None
        self._workers = workers or MAX_WORKERS
        try:
            timeout_value = float(timeout)
        except (TypeError, ValueError):
            timeout_value = TIMEOUT
        self._timeout = max(0.05, min(timeout_value, 120.0))
        self._impersonate = bool(impersonate)
        self._impersonate_profile = str(
            impersonate_profile or "chrome"
        ).strip().lower()
        if self._impersonate:
            try:
                import curl_cffi  # noqa: F401
            except Exception:
                self._impersonate = False
                self._impersonate_profile = ""
        self._follow_redirects = (
            bool(follow_redirects) and method != "vhost"
        )
        verb = str(http_method or "GET").upper()
        self._http_method = verb if verb in HTTP_METHODS else "GET"
        if method == "vhost" and self._http_method not in {"GET", "HEAD"}:
            self._http_method = "GET"
        self._dns_only = bool(dns_only) and method == "dns"
        self._dns_rate = dns_rate
        self._dns_server_rate = dns_server_rate
        self._dns_concurrency = dns_concurrency
        self._dns_provider_rates_qpm = dns_provider_rates_qpm
        self._dns_wildcard_ips: set[str] = set()
        self._local = threading.local()

    @staticmethod
    def _normalize_hide_range(value):
        if value is None or value == "":
            return None
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            number = int(value)
            return (number, number)
        if isinstance(value, (list, tuple)):
            if len(value) == 1:
                number = int(value[0])
                return (number, number)
            if len(value) >= 2:
                low, high = int(value[0]), int(value[1])
                return (min(low, high), max(low, high))
            return None
        text = str(value).strip()
        if not text:
            return None
        if text.isdigit():
            number = int(text)
            return (number, number)
        parts = text.replace(":", "-").replace(",", "-").split("-")
        try:
            nums = [int(part.strip()) for part in parts if part.strip()]
        except ValueError:
            return None
        if len(nums) == 1:
            return (nums[0], nums[0])
        if len(nums) >= 2:
            return (min(nums[0], nums[1]), max(nums[0], nums[1]))
        return None

    def start(self):
        self._stop_flag.clear()
        with FuzzEngine._active_lock:
            FuzzEngine._active.add(self)
        pid = process_registry.register(
            "Fuzzer", detail=f"{self._method}  {self._target}")

        def _wrap():
            try:
                self._run()
            finally:
                with FuzzEngine._active_lock:
                    FuzzEngine._active.discard(self)
                process_registry.finish(pid)

        threading.Thread(target=_wrap, daemon=True).start()

    def stop(self):
        self._stop_flag.set()

    def _emit(self, text, color=None):
        if self._on_result:
            self._on_result(text, color)

    def _report_progress(self, done, total, found, timeouts=0):
        if self._on_progress_detail:
            self._on_progress_detail(done, total, found, timeouts)
        elif self._on_progress:
            self._on_progress(done, total, found)

    @staticmethod
    def _is_timeout_error(message):
        text = str(message or "").lower()
        return (
            "timed out" in text
            or "timeout" in text
            or "curl: (28)" in text
        )

    def _display_word(self, word):
        if self._method == "directory" and self._url_template:
            return self._url_template.replace("FUZZ", word).rsplit("/", 1)[-1]
        return word

    def _error_label(self, word):
        if self._method == "directory":
            if self._url_template:
                url = self._url_template.replace("FUZZ", word)
                parsed = urlparse(url)
                display = parsed.path or "/"
                if parsed.query:
                    display += f"?{parsed.query}"
                return display
            return f"/{word}/"
        if self._method in {"vhost", "dns"}:
            return f"{word}.{self._target}"
        return self._display_word(word)

    # ─── request engine ───────────────────────────────────────

    def _session(self):
        session = getattr(self._local, "session", None)
        if session is None:
            from curl_cffi import requests as curl_requests
            profile = self._impersonate_profile or "chrome"
            try:
                session = curl_requests.Session(impersonate=profile)
            except Exception:
                self._impersonate_profile = "chrome"
                session = curl_requests.Session(impersonate="chrome")
            self._local.session = session
        return session

    def _build_request(self, word):
        if self._method == "directory":
            if self._url_template:
                url = self._url_template.replace("FUZZ", word)
            else:
                url = f"{self._scheme}://{self._target}/{word}/"
            headers = {}
        elif self._method == "vhost":
            ip = self._target_ip or self._target
            default_port = 443 if self._scheme == "https" else 80
            authority = ip
            if self._port is not None and self._port != default_port:
                authority = f"{ip}:{self._port}"
            url = f"{self._scheme}://{authority}/"
            headers = {"Host": f"{word}.{self._target}"}
        else:
            url = f"{self._scheme}://{word}.{self._target}/"
            headers = {}
        if not self._impersonate:
            headers["User-Agent"] = USER_AGENT
        return url, headers

    def _do_request(self, word):
        if self._method == "dns" and self._dns_only:
            return _result(addresses=resolve_host(
                f"{word}.{self._target}", timeout=self._timeout,
                stop_event=self._stop_flag))
        url, headers = self._build_request(word)
        if self._impersonate:
            return self._curl_request(url, headers)
        return self._urllib_request(url, headers)

    def _curl_request(self, url, headers):
        try:
            session = self._session()
            resp = session.request(
                self._http_method, url, headers=headers,
                allow_redirects=self._follow_redirects,
                timeout=self._timeout, verify=False, stream=True,
                proxies=_NO_PROXY,
            )
            status = resp.status_code
            response_headers = resp.headers
            length = _content_length(response_headers)
            if length is None:
                length = 0
                try:
                    for chunk in resp.iter_content(8192):
                        length += len(chunk)
                        if length >= MAX_BODY:
                            break
                except Exception:
                    pass
            elif length <= MAX_BODY:
                # Consume the body so the connection can be reused.
                try:
                    for _chunk in resp.iter_content(8192):
                        pass
                except Exception:
                    pass
            location = response_headers.get("Location", "") or ""
            content_type = response_headers.get("Content-Type", "") or ""
            final_url = getattr(resp, "url", url) or url
            try:
                resp.close()
            except Exception:
                pass
            return _result(status, length, location, content_type, final_url)
        except Exception as e:
            return _result(error=str(e))

    def _urllib_request(self, url, headers):
        req = urllib.request.Request(url, headers=headers,
                                     method=self._http_method)
        try:
            if self._follow_redirects:
                resp = _DIRECT_OPENER.open(req, timeout=self._timeout)
            else:
                resp = _NO_REDIRECT_OPENER.open(req, timeout=self._timeout)
            status = resp.status
            response_headers = resp.headers
            length = _content_length(response_headers)
            try:
                body = resp.read(MAX_BODY)
            except Exception:
                body = b""
            if length is None:
                length = len(body)
            location = response_headers.get("Location", "") or ""
            content_type = response_headers.get("Content-Type", "") or ""
            final_url = resp.geturl() or url
            try:
                resp.close()
            except Exception:
                pass
            return _result(status, length, location, content_type, final_url)
        except urllib.error.HTTPError as e:
            response_headers = e.headers
            length = _content_length(response_headers)
            try:
                body = e.read(MAX_BODY)
            except Exception:
                body = b""
            if length is None:
                length = len(body)
            location = response_headers.get("Location", "") or ""
            content_type = response_headers.get("Content-Type", "") or ""
            final_url = e.geturl() or url
            try:
                e.close()
            except Exception:
                pass
            return _result(e.code, length, location, content_type, final_url)
        except Exception as e:
            return _result(error=str(e))

    # ─── wildcard and results ─────────────────────────────────

    def check_wildcard(self):
        """Probe random names and detect/filter DNS wildcard answers."""
        word = "".join(random.choices(string.ascii_lowercase, k=10))
        if self._method == "dns" and self._dns_only:
            return self._check_dns_wildcard()
        if self._method == "dns":
            # A random subdomain that does not resolve is the expected result
            # when there is no wildcard. Decide that with DNS directly, even
            # when the scan itself also probes HTTP; otherwise curl's "Could
            # not resolve host" would be reported as a skipped test.
            addresses = resolve_host(
                f"{word}.{self._target}", timeout=self._timeout,
                stop_event=self._stop_flag)
            if self._stop_flag.is_set():
                return False, {"addresses": [], "error": "stopped"}
            if not addresses:
                if not resolve_host(
                        self._target, timeout=self._timeout,
                        stop_event=self._stop_flag):
                    if self._stop_flag.is_set():
                        return False, {"addresses": [], "error": "stopped"}
                    return False, {
                        "addresses": [],
                        "error": "could not resolve target",
                    }
                return False, {"addresses": []}
            if self._dns_only:
                return True, {"addresses": addresses}
        if self._stop_flag.is_set():
            return False, {"addresses": [], "error": "stopped"}
        res = self._do_request(word)
        status = res.get("status")
        detected = bool(status and status in self._show_codes)
        if detected and self._hide_size_range:
            lo, hi = self._hide_size_range
            if lo <= res.get("length", 0) <= hi:
                detected = False
        return detected, res

    def _check_dns_wildcard(self):
        from . import dns_engine

        if self._stop_flag.is_set():
            return False, {"addresses": [], "error": "stopped"}
        try:
            wildcard_ips, error = asyncio.run(
                dns_engine.probe_wildcard(
                    self._target,
                    timeout=self._timeout,
                    tests=3,
                    stop_event=self._stop_flag,
                )
            )
        except Exception as exc:  # noqa: BLE001 - surface DNS failures
            return False, {"addresses": [], "error": str(exc)}
        if self._stop_flag.is_set():
            return False, {"addresses": [], "error": "stopped"}
        if error:
            return False, {"addresses": [], "error": error}
        if wildcard_ips:
            self._dns_wildcard_ips = set(wildcard_ips)
            return True, {"addresses": sorted(wildcard_ips)}
        self._dns_wildcard_ips = set()
        return False, {"addresses": []}

    def _run_dns(self, words, total):
        from . import dns_engine

        def on_log(text, color=None):
            output = str(text or "")
            if output and not output.endswith("\n"):
                output += "\n"
            self._emit(output, color)

        def on_hit(label, addresses):
            res = _result(addresses=list(addresses))
            self._emit(self._result_line(label, res), "success")
            if self._on_found:
                self._on_found(label, self._display_word(label))

        def on_error(label, status, error):
            detail = f" ({error})" if error else ""
            self._emit(
                f"  [!] {label}.{self._target}: {status}{detail}\n",
                "error",
            )

        def on_progress(done, total_words, found):
            self._report_progress(done, total_words, found, 0)

        kwargs = {
            "timeout": self._timeout,
            "max_timeout": max(5.0, self._timeout),
            "concurrency": (
                self._dns_concurrency
                if self._dns_concurrency is not None
                else dns_engine.DEFAULT_CONCURRENCY
            ),
            "rate": (
                self._dns_rate
                if self._dns_rate is not None
                else dns_engine.DEFAULT_RATE
            ),
            "server_rate": (
                self._dns_server_rate
                if self._dns_server_rate is not None
                else dns_engine.DEFAULT_SERVER_RATE
            ),
            "provider_rates_qpm": self._dns_provider_rates_qpm,
            "wildcard_ips": self._dns_wildcard_ips,
            "stop_event": self._stop_flag,
            "on_log": on_log,
            "on_hit": on_hit,
            "on_error": on_error,
            "on_progress": on_progress,
        }
        try:
            stats, _resolver = asyncio.run(
                dns_engine.run_enumeration(
                    self._target,
                    words,
                    **kwargs,
                )
            )
        except Exception as exc:  # noqa: BLE001 - surface DNS failures
            if self._stop_flag.is_set():
                self._emit("\n[*] Stopped.\n")
                return None
            self._emit(f"\n[!] DNS error: {exc}\n", "error")
            return 0
        if self._stop_flag.is_set():
            self._emit("\n[*] Stopped.\n")
            return None
        if stats is None:
            self._emit(
                "\n[!] DNS brute-force aborted: no usable DNS provider.\n",
                "error",
            )
            return 0
        return stats.found

    def _is_hit(self, res):
        if self._method == "dns" and self._dns_only:
            return bool(res.get("addresses"))
        status = res.get("status")
        if not status or status not in self._show_codes:
            return False
        if self._hide_size_range:
            lo, hi = self._hide_size_range
            if lo <= res.get("length", 0) <= hi:
                return False
        return True

    def _result_line(self, word, res):
        if self._method == "dns" and self._dns_only:
            label = f"{word}.{self._target}"
            addresses = ", ".join(res.get("addresses") or [])
            return f"  [dns] {label:<34} {addresses}\n"
        if self._method == "directory" and self._url_template:
            final_url = self._url_template.replace("FUZZ", word)
            parsed = urlparse(final_url)
            display = parsed.path or "/"
            if parsed.query:
                display = f"{display}?{parsed.query}"
        elif self._method in {"vhost", "dns"}:
            display = f"{word}.{self._target}"
        else:
            display = self._display_word(word)
        if len(display) > 15:
            display = f"{display[:14]}…"
        status = res.get("status")
        length = res.get("length", 0)
        redirect = ""
        location = str(res.get("location") or "")
        if location:
            parsed_location = urlparse(location)
            if (
                parsed_location.netloc
                and parsed_location.hostname
                and parsed_location.hostname.lower()
                == str(self._target or "").lower()
            ):
                redirect = parsed_location.path or "/"
                if parsed_location.query:
                    redirect = f"{redirect}?{parsed_location.query}"
            else:
                redirect = location
        line = f"  [{status}] {display:<15} {length:>6} bytes"
        if redirect:
            line += f"  -> {redirect}"
        return line + "\n"

    # ─── runner ───────────────────────────────────────────────

    def _run(self):
        words = load_wordlist(self._wordlist_path)
        total = len(words)
        self._emit(f"\n[*] Loaded {total} words\n")

        if self._method == "dns" and self._dns_only:
            found = self._run_dns(words, total)
            if found is not None and self._on_done:
                self._on_done(found)
            return

        self._executor = ThreadPoolExecutor(max_workers=self._workers)
        source = iter(words)
        futures = {}
        max_inflight = max(1, self._workers * 2)

        def _submit_next():
            try:
                word = next(source)
            except StopIteration:
                return False
            futures[self._executor.submit(self._do_request, word)] = word
            return True

        for _ in range(min(total, max_inflight)):
            _submit_next()

        done = 0
        found = 0
        timeout_count = 0
        error_counts = {}
        while futures:
            if self._stop_flag.is_set():
                self._executor.shutdown(wait=False, cancel_futures=True)
                self._emit("\n[*] Stopped.\n")
                if timeout_count:
                    self._emit(
                        f"[!] Request timeouts: {timeout_count}\n",
                        "warn",
                    )
                return
            finished, _ = wait(
                futures, timeout=0.2, return_when=FIRST_COMPLETED
            )
            if not finished:
                continue
            for fut in finished:
                word = futures.pop(fut)
                done += 1
                try:
                    res = fut.result()
                except Exception as e:
                    res = _result(error=str(e))
                if res.get("error"):
                    message = str(res.get("error"))
                    if self._is_timeout_error(message):
                        timeout_count += 1
                    else:
                        if message not in error_counts:
                            self._emit(
                                f"  [!] {self._error_label(word)}: "
                                f"{message}\n",
                                "error",
                            )
                        error_counts[message] = (
                            error_counts.get(message, 0) + 1
                        )
                if self._is_hit(res):
                    found += 1
                    self._emit(self._result_line(word, res), "success")
                    if self._on_found:
                        self._on_found(word, self._display_word(word))
                _submit_next()
            if done % 50 == 0:
                self._report_progress(
                    done, total, found, timeout_count
                )

        self._executor.shutdown(wait=False)
        self._report_progress(total, total, found, timeout_count)
        if error_counts:
            total_errors = sum(error_counts.values())
            sample = next(iter(error_counts))
            self._emit(
                f"\n[!] {total_errors} request errors (e.g. {sample})\n",
                "error",
            )
        self._emit(f"\n[+] Done. {found} results from {total} requests.\n")
        self._emit(
            f"[{'!' if timeout_count else '*'}] Request timeouts: "
            f"{timeout_count}\n",
            "warn" if timeout_count else "muted",
        )
        if self._on_done:
            self._on_done(found)
